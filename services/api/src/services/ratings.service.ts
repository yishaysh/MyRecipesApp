import crypto from 'node:crypto';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { neon } from '@neondatabase/serverless';
import { getDb, schema } from '../db/index.js';
import { CuratedCollectionsService } from './curated-collections.service.js';
import { GrowthStoreService } from './growth-store.service.js';
import { TrendDiscoveryService } from './trend-discovery.service.js';

/**
 * Single source of truth for the minimum number of unique raters required
 * before the numeric rater count is exposed in API responses.
 */
export const MIN_RATERS_FOR_COUNT = 10;

/**
 * Bayesian weighted rating constants for Discover "Highest Rated" sorting.
 * Formula when n > 0: (C * m + sum) / (C + n). When n === 0: -1.
 */
export const BAYESIAN_PRIOR_WEIGHT = 5;
export const BAYESIAN_PRIOR_MEAN = 4.0;

export const MAX_BATCH_RECIPE_IDS = 200;

export interface RatingSummary {
  average: number | null;
  hasEnoughRaters: boolean;
  /** Returned whenever rawCount > 0. */
  count?: number;
  hasRatings: boolean;
  myRating: number | null;
  bayesianScore: number;
  eligible: boolean;
  isOwner?: boolean;
}

export interface RecipeRatingEligibility {
  eligible: boolean;
  source: 'curated' | 'share_link' | 'discovery' | 'none';
  sourceType?: 'curated' | 'share_link' | 'discovery' | 'none';
  ownerUserId: string | null;
  canonicalRecipeId?: string;
}

export class RatingsError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'RatingsError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface MemRatingRow {
  id: string;
  recipeId: string;
  userId: string;
  stars: number;
  createdAt: string;
  updatedAt: string;
}

interface MemSharedRecipeEntry {
  active: boolean;
  ownerUserId: string | null;
}

/**
 * Builds a canonical RatingSummary.
 * Always includes `count: rawCount` whenever `rawCount > 0` (`hasEnoughRaters: rawCount > 0`).
 */
export function buildRatingSummary(params: {
  sum: number;
  rawCount: number;
  myRating: number | null;
  eligible: boolean;
  isOwner?: boolean;
}): RatingSummary {
  const { sum, rawCount, myRating, eligible, isOwner } = params;
  const hasRatings = rawCount > 0;
  const average = hasRatings ? Math.round((sum / rawCount) * 10) / 10 : null;
  const hasEnoughRaters = rawCount >= MIN_RATERS_FOR_COUNT;
  const bayesianScore = hasRatings
    ? Math.round(
        ((BAYESIAN_PRIOR_WEIGHT * BAYESIAN_PRIOR_MEAN + sum) /
          (BAYESIAN_PRIOR_WEIGHT + rawCount)) *
          10000
      ) / 10000
    : -1;

  const summary: RatingSummary = {
    average,
    hasEnoughRaters,
    hasRatings,
    myRating,
    bayesianScore,
    eligible,
    isOwner: Boolean(isOwner),
  };

  if (hasEnoughRaters) {
    summary.count = rawCount;
  }

  return summary;
}

/**
 * Validates that `stars` is an integer strictly within 1..5.
 */
export function assertValidStars(stars: unknown): asserts stars is number {
  if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) {
    throw new RatingsError(
      400,
      'INVALID_STARS',
      'הדירוג חייב להיות מספר שלם בין 1 ל-5'
    );
  }
}

export class RatingsService {
  // In-memory store used when DATABASE_URL is absent (offline unit tests)
  private static memRatings = new Map<string, Map<string, MemRatingRow>>();
  // In-memory shared-recipe registry for offline tests (mirrors active share_links)
  private static memSharedRecipes = new Map<string, MemSharedRecipeEntry>();
  // In-memory saved-origin registry for offline tests (mirrors saved_recipe_origins)
  private static memSavedOrigins = new Map<
    string,
    { sourceRecipeId: string; sourceShareId: string; ownerUserId: string | null }
  >();
  private static tableEnsured = false;
  private static ensurePromise: Promise<void> | null = null;

  public static resetForTests(): void {
    this.memRatings.clear();
    this.memSharedRecipes.clear();
    this.memSavedOrigins.clear();
    this.tableEnsured = false;
    this.ensurePromise = null;
  }

  /**
   * Registers a saved shared recipe origin in memory (used when DATABASE_URL is absent).
   */
  public static registerSavedOriginMemory(
    savedRecipeId: string,
    opts: { sourceRecipeId: string; sourceShareId?: string; ownerUserId?: string | null }
  ): void {
    const cleanSavedId = String(savedRecipeId || '').trim();
    const cleanSourceId = String(opts.sourceRecipeId || '').trim();
    if (!cleanSavedId || !cleanSourceId) return;
    this.memSavedOrigins.set(cleanSavedId, {
      sourceRecipeId: cleanSourceId,
      sourceShareId: String(opts.sourceShareId || '').trim(),
      ownerUserId: opts.ownerUserId ?? null,
    });
  }

  /**
   * Registers or updates a shared recipe entry in the offline in-memory eligibility store.
   * Used by offline unit tests when DATABASE_URL is not configured.
   */
  public static registerSharedRecipeForTests(
    recipeId: string,
    opts: { ownerUserId?: string | null; active?: boolean } = {}
  ): void {
    this.memSharedRecipes.set(recipeId, {
      active: opts.active ?? true,
      ownerUserId: opts.ownerUserId ?? null,
    });
  }

  /**
   * Marks an in-memory shared recipe as revoked/unshared for offline unit tests.
   * Existing ratings remain stored so re-sharing restores them consistently.
   */
  public static revokeSharedRecipeForTests(recipeId: string): void {
    const existing = this.memSharedRecipes.get(recipeId);
    if (existing) {
      this.memSharedRecipes.set(recipeId, { ...existing, active: false });
    }
  }

  /**
   * Idempotently creates the `recipe_ratings` table and its unique/lookup indexes in Neon Postgres.
   * Executes one SQL statement per call to stay compatible with Neon HTTP extended query protocol.
   */
  public static async ensureTable(): Promise<void> {
    if (this.tableEnsured) return;
    const conn = process.env.DATABASE_URL;
    if (!conn) {
      this.tableEnsured = true;
      return;
    }
    if (!this.ensurePromise) {
      this.ensurePromise = (async () => {
        try {
          const neonSql = neon(conn);
          await neonSql`
            CREATE TABLE IF NOT EXISTS recipe_ratings (
              id TEXT PRIMARY KEY,
              recipe_id TEXT NOT NULL,
              user_id TEXT NOT NULL,
              stars INTEGER NOT NULL CHECK (stars >= 1 AND stars <= 5),
              created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              CONSTRAINT recipe_ratings_recipe_user_unique UNIQUE (recipe_id, user_id)
            )
          `;
          await neonSql`
            CREATE UNIQUE INDEX IF NOT EXISTS recipe_ratings_recipe_user_unique_idx
            ON recipe_ratings (recipe_id, user_id)
          `;
          await neonSql`
            CREATE INDEX IF NOT EXISTS recipe_ratings_recipe_id_idx
            ON recipe_ratings (recipe_id)
          `;
          this.tableEnsured = true;
        } catch (err: any) {
          console.warn('[RATINGS] ensureTable warning:', err?.message || err);
        } finally {
          this.ensurePromise = null;
        }
      })();
    }
    await this.ensurePromise;
  }

  /**
   * Determines whether a recipe is currently eligible for public ratings.
   *
   * Policy:
   * - Eligible ONLY if the recipe is currently published in Discover (`curated_recipes.published = true`)
   *   OR has an active, non-revoked public share link (`share_links.status = 'active'`).
   * - Private extracted recipes that were never shared return `eligible: false`.
   * - If a private recipe is later shared, it becomes immediately eligible with 0 ratings.
   * - If a shared recipe is unshared/revoked/deleted, it returns `eligible: false` and ratings are hidden;
   *   existing rating rows are preserved so re-sharing restores the rating history consistently.
   */
  public static async checkRecipeRatingEligibility(
    recipeId: string,
    depth = 0
  ): Promise<RecipeRatingEligibility> {
    const cleanId = String(recipeId || '').trim();
    if (!cleanId) {
      return { eligible: false, source: 'none', sourceType: 'none', ownerUserId: null };
    }

    const db = getDb();
    if (!db) {
      // 1. Check published curated recipes in memory
      const curatedList = await CuratedCollectionsService.listCuratedRecipes({ publishedOnly: true });
      const curatedMatch = curatedList.find((r) => r.id === cleanId || r.slug === cleanId);
      if (curatedMatch) {
        const payloadOwner =
          typeof curatedMatch.recipePayload?.ownerUserId === 'string'
            ? curatedMatch.recipePayload.ownerUserId
            : null;
        return {
          eligible: true,
          source: 'curated',
          sourceType: 'curated',
          ownerUserId: payloadOwner,
          canonicalRecipeId: cleanId,
        };
      }

      // 2. Check Discovery trends (TrendDiscoveryService)
      try {
        const trendsResp = await TrendDiscoveryService.getInstance().getTrends();
        const trendMatch = trendsResp.trends.find(
          (t) => t.id === cleanId || t.recipe?.id === cleanId
        );
        if (trendMatch) {
          return {
            eligible: true,
            source: 'discovery',
            sourceType: 'discovery',
            ownerUserId: null,
            canonicalRecipeId: trendMatch.recipe?.id || cleanId,
          };
        }
      } catch (err: any) {
        console.warn('[RATINGS] discovery eligibility check warning:', err?.message || err);
      }

      // 3. Check in-memory shared recipe registry
      const memShared = this.memSharedRecipes.get(cleanId);
      if (memShared?.active) {
        return {
          eligible: true,
          source: 'share_link',
          sourceType: 'share_link',
          ownerUserId: memShared.ownerUserId,
          canonicalRecipeId: cleanId,
        };
      }

      // 4. Check active share link by shareId in GrowthStoreService memory store
      const directShare = await GrowthStoreService.getShareById(cleanId).catch(() => null);
      if (directShare && directShare.status === 'active') {
        return {
          eligible: true,
          source: 'share_link',
          sourceType: 'share_link',
          ownerUserId: directShare.ownerUserId || null,
          canonicalRecipeId: directShare.sourceRecipeId || cleanId,
        };
      }

      // 5. Check saved_recipe_origins in memory (recipient's saved copy -> canonical shared recipe)
      if (depth === 0) {
        const origin = this.memSavedOrigins.get(cleanId);
        if (origin) {
          if (origin.sourceShareId) {
            const originShare = await GrowthStoreService.getShareById(origin.sourceShareId).catch(() => null);
            if (originShare) {
              if (originShare.status !== 'active') {
                return { eligible: false, source: 'none', sourceType: 'none', ownerUserId: null };
              }
              return {
                eligible: true,
                source: 'share_link',
                sourceType: 'share_link',
                ownerUserId: originShare.ownerUserId || origin.ownerUserId || null,
                canonicalRecipeId: origin.sourceRecipeId,
              };
            }
          }
          const parentElig = await this.checkRecipeRatingEligibility(origin.sourceRecipeId, 1);
          if (parentElig.eligible) {
            return {
              ...parentElig,
              canonicalRecipeId: parentElig.canonicalRecipeId || origin.sourceRecipeId,
            };
          }
        }
      }

      return { eligible: false, source: 'none', sourceType: 'none', ownerUserId: null };
    }

    // DB mode: 1. Check published curated catalog (by id or slug)
    try {
      const curatedRows = await db
        .select({
          id: schema.curatedRecipes.id,
          recipePayload: schema.curatedRecipes.recipePayload,
        })
        .from(schema.curatedRecipes)
        .where(
          and(
            eq(schema.curatedRecipes.published, true),
            or(eq(schema.curatedRecipes.id, cleanId), eq(schema.curatedRecipes.slug, cleanId))
          )
        )
        .limit(1);

      if (curatedRows.length > 0) {
        const payload = curatedRows[0].recipePayload as Record<string, unknown> | null;
        const payloadOwner = typeof payload?.ownerUserId === 'string' ? payload.ownerUserId : null;
        return {
          eligible: true,
          source: 'curated',
          sourceType: 'curated',
          ownerUserId: payloadOwner,
          canonicalRecipeId: cleanId,
        };
      }
    } catch (err: any) {
      console.warn('[RATINGS] curated eligibility check warning:', err?.message || err);
    }

    // DB mode: 2. Check Discovery trends (TrendDiscoveryService)
    try {
      const trendsResp = await TrendDiscoveryService.getInstance().getTrends();
      const trendMatch = trendsResp.trends.find(
        (t) => t.id === cleanId || t.recipe?.id === cleanId
      );
      if (trendMatch) {
        return {
          eligible: true,
          source: 'discovery',
          sourceType: 'discovery',
          ownerUserId: null,
          canonicalRecipeId: trendMatch.recipe?.id || cleanId,
        };
      }
    } catch (err: any) {
      console.warn('[RATINGS] discovery eligibility check warning:', err?.message || err);
    }

    // DB mode: 3. Check active single-recipe share link (by source_recipe_id or share id)
    try {
      const activeShares = await db
        .select({
          ownerUserId: schema.shareLinks.ownerUserId,
          sourceRecipeId: schema.shareLinks.sourceRecipeId,
        })
        .from(schema.shareLinks)
        .where(
          and(
            eq(schema.shareLinks.status, 'active'),
            or(
              eq(schema.shareLinks.sourceRecipeId, cleanId),
              eq(schema.shareLinks.id, cleanId)
            )
          )
        )
        .limit(1);

      if (activeShares.length > 0) {
        return {
          eligible: true,
          source: 'share_link',
          sourceType: 'share_link',
          ownerUserId: activeShares[0].ownerUserId || null,
          canonicalRecipeId: activeShares[0].sourceRecipeId || cleanId,
        };
      }

      // DB mode: 4. Check active book share snapshots containing this recipe ID
      const bookShareResult = await db.execute(sql`
        SELECT sl.owner_user_id
        FROM share_links sl
        INNER JOIN share_snapshots ss ON ss.id = sl.current_snapshot_id
        WHERE sl.status = 'active'
          AND sl.type = 'book'
          AND (ss.payload -> 'recipes') @> jsonb_build_array(jsonb_build_object('id', ${cleanId}))
        LIMIT 1
      `);
      const bookRows = (bookShareResult as any)?.rows || [];
      if (bookRows.length > 0) {
        return {
          eligible: true,
          source: 'share_link',
          sourceType: 'share_link',
          ownerUserId: typeof bookRows[0].owner_user_id === 'string' ? bookRows[0].owner_user_id : null,
          canonicalRecipeId: cleanId,
        };
      }
    } catch (err: any) {
      console.warn('[RATINGS] share_links eligibility check warning:', err?.message || err);
    }

    // DB mode: 5. Check saved_recipe_origins (recipient's saved copy -> canonical shared recipe)
    if (depth === 0) {
      try {
        const originRows = await db
          .select({
            sourceRecipeId: schema.savedRecipeOrigins.sourceRecipeId,
            sourceShareId: schema.savedRecipeOrigins.sourceShareId,
          })
          .from(schema.savedRecipeOrigins)
          .where(eq(schema.savedRecipeOrigins.savedRecipeId, cleanId))
          .limit(1);

        if (originRows.length > 0) {
          const origin = originRows[0];
          const shareRows = await db
            .select({ ownerUserId: schema.shareLinks.ownerUserId })
            .from(schema.shareLinks)
            .where(
              and(
                eq(schema.shareLinks.id, origin.sourceShareId),
                eq(schema.shareLinks.status, 'active')
              )
            )
            .limit(1);

          if (shareRows.length > 0) {
            return {
              eligible: true,
              source: 'share_link',
              sourceType: 'share_link',
              ownerUserId: shareRows[0].ownerUserId || null,
              canonicalRecipeId: origin.sourceRecipeId,
            };
          }

          const parentElig = await this.checkRecipeRatingEligibility(origin.sourceRecipeId, 1);
          if (parentElig.eligible) {
            return {
              ...parentElig,
              canonicalRecipeId: parentElig.canonicalRecipeId || origin.sourceRecipeId,
            };
          }
        }
      } catch (err: any) {
        console.warn('[RATINGS] saved_recipe_origins eligibility check warning:', err?.message || err);
      }
    }

    return { eligible: false, source: 'none', sourceType: 'none', ownerUserId: null };
  }

  /**
   * Batched eligibility check across up to MAX_BATCH_RECIPE_IDS recipe IDs (zero N+1 queries).
   * Returns a map from requested recipeId -> { eligible, ownerUserId, canonicalRecipeId }.
   */
  private static async checkBatchEligibility(
    recipeIds: string[]
  ): Promise<Map<string, { eligible: boolean; ownerUserId: string | null; canonicalRecipeId: string }>> {
    const eligibleMap = new Map<
      string,
      { eligible: boolean; ownerUserId: string | null; canonicalRecipeId: string }
    >();
    if (recipeIds.length === 0) return eligibleMap;

    const db = getDb();
    if (!db) {
      const curatedList = await CuratedCollectionsService.listCuratedRecipes({ publishedOnly: true });
      const curatedOwners = new Map<string, string | null>();
      for (const r of curatedList) {
        const owner =
          typeof r.recipePayload?.ownerUserId === 'string' ? r.recipePayload.ownerUserId : null;
        curatedOwners.set(r.id, owner);
        curatedOwners.set(r.slug, owner);
      }

      const trendMap = new Map<string, string>();
      try {
        const trendsResp = await TrendDiscoveryService.getInstance().getTrends();
        for (const t of trendsResp.trends) {
          const canonical = t.recipe?.id || t.id;
          trendMap.set(t.id, canonical);
          if (t.recipe?.id) trendMap.set(t.recipe.id, canonical);
        }
      } catch (err: any) {
        console.warn('[RATINGS] batch discovery eligibility warning:', err?.message || err);
      }

      for (const id of recipeIds) {
        if (curatedOwners.has(id)) {
          eligibleMap.set(id, {
            eligible: true,
            ownerUserId: curatedOwners.get(id) ?? null,
            canonicalRecipeId: id,
          });
          continue;
        }
        if (trendMap.has(id)) {
          eligibleMap.set(id, {
            eligible: true,
            ownerUserId: null,
            canonicalRecipeId: trendMap.get(id)!,
          });
          continue;
        }
        const memShared = this.memSharedRecipes.get(id);
        if (memShared?.active) {
          eligibleMap.set(id, {
            eligible: true,
            ownerUserId: memShared.ownerUserId,
            canonicalRecipeId: id,
          });
          continue;
        }
        const share = await GrowthStoreService.getShareById(id).catch(() => null);
        if (share && share.status === 'active') {
          eligibleMap.set(id, {
            eligible: true,
            ownerUserId: share.ownerUserId || null,
            canonicalRecipeId: share.sourceRecipeId || id,
          });
          continue;
        }
        const origin = this.memSavedOrigins.get(id);
        if (origin) {
          let isActive = true;
          let ownerUserId = origin.ownerUserId ?? null;
          if (origin.sourceShareId) {
            const originShare = await GrowthStoreService.getShareById(origin.sourceShareId).catch(
              () => null
            );
            if (originShare) {
              isActive = originShare.status === 'active';
              ownerUserId = originShare.ownerUserId || ownerUserId;
            }
          }
          if (isActive) {
            eligibleMap.set(id, {
              eligible: true,
              ownerUserId,
              canonicalRecipeId: origin.sourceRecipeId,
            });
          }
        }
      }
      return eligibleMap;
    }

    // Run independent eligibility lookups in parallel to minimize latency
    const [curatedRows, trendsResp, shareRows, originRows] = await Promise.all([
      db
        .select({
          id: schema.curatedRecipes.id,
          slug: schema.curatedRecipes.slug,
          recipePayload: schema.curatedRecipes.recipePayload,
        })
        .from(schema.curatedRecipes)
        .where(
          and(
            eq(schema.curatedRecipes.published, true),
            or(
              inArray(schema.curatedRecipes.id, recipeIds),
              inArray(schema.curatedRecipes.slug, recipeIds)
            )
          )
        )
        .catch((err: any) => {
          console.warn('[RATINGS] batch curated eligibility warning:', err?.message || err);
          return [];
        }),
      TrendDiscoveryService.getInstance()
        .getTrends()
        .catch((err: any) => {
          console.warn('[RATINGS] batch discovery eligibility warning:', err?.message || err);
          return null;
        }),
      db
        .select({
          id: schema.shareLinks.id,
          sourceRecipeId: schema.shareLinks.sourceRecipeId,
          ownerUserId: schema.shareLinks.ownerUserId,
        })
        .from(schema.shareLinks)
        .where(
          and(
            eq(schema.shareLinks.status, 'active'),
            or(
              inArray(schema.shareLinks.sourceRecipeId, recipeIds),
              inArray(schema.shareLinks.id, recipeIds)
            )
          )
        )
        .catch((err: any) => {
          console.warn('[RATINGS] batch share_links eligibility warning:', err?.message || err);
          return [];
        }),
      db
        .select({
          savedRecipeId: schema.savedRecipeOrigins.savedRecipeId,
          sourceRecipeId: schema.savedRecipeOrigins.sourceRecipeId,
          sourceShareId: schema.savedRecipeOrigins.sourceShareId,
        })
        .from(schema.savedRecipeOrigins)
        .where(inArray(schema.savedRecipeOrigins.savedRecipeId, recipeIds))
        .catch((err: any) => {
          console.warn('[RATINGS] batch saved_recipe_origins eligibility warning:', err?.message || err);
          return [];
        }),
    ]);

    // 1. Apply published curated recipes
    for (const row of curatedRows) {
      const payload = row.recipePayload as Record<string, unknown> | null;
      const ownerUserId = typeof payload?.ownerUserId === 'string' ? payload.ownerUserId : null;
      eligibleMap.set(row.id, { eligible: true, ownerUserId, canonicalRecipeId: row.id });
      eligibleMap.set(row.slug, { eligible: true, ownerUserId, canonicalRecipeId: row.slug });
    }

    // 2. Apply Discovery trends for remaining recipe IDs
    if (trendsResp) {
      const trendMap = new Map<string, string>();
      for (const t of trendsResp.trends) {
        const canonical = t.recipe?.id || t.id;
        trendMap.set(t.id, canonical);
        if (t.recipe?.id) trendMap.set(t.recipe.id, canonical);
      }
      for (const id of recipeIds) {
        if (!eligibleMap.has(id) && trendMap.has(id)) {
          eligibleMap.set(id, {
            eligible: true,
            ownerUserId: null,
            canonicalRecipeId: trendMap.get(id)!,
          });
        }
      }
    }

    // 3. Apply active share_links for remaining recipe IDs
    const activeShareOwnersById = new Map<string, string | null>();
    for (const row of shareRows) {
      const ownerUserId = row.ownerUserId || null;
      activeShareOwnersById.set(row.id, ownerUserId);
      if (row.sourceRecipeId && !eligibleMap.has(row.sourceRecipeId)) {
        eligibleMap.set(row.sourceRecipeId, {
          eligible: true,
          ownerUserId,
          canonicalRecipeId: row.sourceRecipeId,
        });
      }
      if (!eligibleMap.has(row.id)) {
        eligibleMap.set(row.id, {
          eligible: true,
          ownerUserId,
          canonicalRecipeId: row.sourceRecipeId || row.id,
        });
      }
    }

    // 4. Resolve saved_recipe_origins for remaining IDs (saved shared copies -> canonical sourceRecipeId)
    const unresolvedOrigins = originRows.filter((o) => !eligibleMap.has(o.savedRecipeId));
    if (unresolvedOrigins.length > 0) {
      const missingShareIds = Array.from(
        new Set(
          unresolvedOrigins
            .map((o) => o.sourceShareId)
            .filter((sid) => !activeShareOwnersById.has(sid))
        )
      );
      if (missingShareIds.length > 0) {
        try {
          const activeShareRows = await db
            .select({
              id: schema.shareLinks.id,
              ownerUserId: schema.shareLinks.ownerUserId,
            })
            .from(schema.shareLinks)
            .where(
              and(
                eq(schema.shareLinks.status, 'active'),
                inArray(schema.shareLinks.id, missingShareIds)
              )
            );
          for (const s of activeShareRows) {
            activeShareOwnersById.set(s.id, s.ownerUserId || null);
          }
        } catch (err: any) {
          console.warn('[RATINGS] batch saved_recipe_origins share lookup warning:', err?.message || err);
        }
      }
      for (const o of unresolvedOrigins) {
        if (activeShareOwnersById.has(o.sourceShareId)) {
          eligibleMap.set(o.savedRecipeId, {
            eligible: true,
            ownerUserId: activeShareOwnersById.get(o.sourceShareId) ?? null,
            canonicalRecipeId: o.sourceRecipeId,
          });
        }
      }
    }

    return eligibleMap;
  }

  /**
   * Upserts a user's 1..5 star rating for a shared recipe.
   * Uses Postgres `ON CONFLICT (recipe_id, user_id) DO UPDATE` to guarantee
   * a single row per (recipe_id, user_id) even under concurrent requests.
   */
  public static async upsertRating(input: {
    recipeId: string;
    userId: string;
    stars: unknown;
  }): Promise<{ isUpdate: boolean; rating: RatingSummary }> {
    const recipeId = String(input.recipeId || '').trim();
    const userId = String(input.userId || '').trim();
    assertValidStars(input.stars);

    const eligibility = await this.checkRecipeRatingEligibility(recipeId);
    if (!eligibility.eligible) {
      throw new RatingsError(403, 'RECIPE_NOT_SHARED', 'ניתן לדרג רק מתכונים משותפים');
    }

    if (eligibility.ownerUserId && eligibility.ownerUserId === userId) {
      throw new RatingsError(
        403,
        'SELF_RATING_FORBIDDEN',
        'לא ניתן לדרג מתכון שפרסמת בעצמך'
      );
    }

    const targetRecipeId = eligibility.canonicalRecipeId || recipeId;

    await this.ensureTable();
    const db = getDb();

    if (!db) {
      let recipeMap = this.memRatings.get(targetRecipeId);
      if (!recipeMap) {
        recipeMap = new Map<string, MemRatingRow>();
        this.memRatings.set(targetRecipeId, recipeMap);
      }
      const existing = recipeMap.get(userId);
      const isUpdate = Boolean(existing);
      const nowIso = new Date().toISOString();
      recipeMap.set(userId, {
        id: existing?.id || `rat_${crypto.randomUUID()}`,
        recipeId: targetRecipeId,
        userId,
        stars: input.stars,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      });

      const rating = await this.getRatingSummary(targetRecipeId, userId, {
        precheckedEligible: true,
        canonicalRecipeId: targetRecipeId,
        isOwner: false,
      });
      return { isUpdate, rating };
    }

    const newId = `rat_${crypto.randomUUID()}`;
    const upsertResult = await db.execute(sql`
      INSERT INTO recipe_ratings (id, recipe_id, user_id, stars, created_at, updated_at)
      VALUES (${newId}, ${targetRecipeId}, ${userId}, ${input.stars}, NOW(), NOW())
      ON CONFLICT (recipe_id, user_id)
      DO UPDATE SET stars = EXCLUDED.stars, updated_at = NOW()
      RETURNING (xmax <> 0) AS is_update
    `);

    const rows = (upsertResult as any)?.rows || [];
    const isUpdate = Boolean(rows[0]?.is_update);
    const rating = await this.getRatingSummary(targetRecipeId, userId, {
      precheckedEligible: true,
      canonicalRecipeId: targetRecipeId,
      isOwner: false,
    });
    return { isUpdate, rating };
  }

  /**
   * Deletes the caller's own rating for a shared recipe and returns the updated summary.
   */
  public static async deleteRating(input: {
    recipeId: string;
    userId: string;
  }): Promise<RatingSummary> {
    const recipeId = String(input.recipeId || '').trim();
    const userId = String(input.userId || '').trim();

    const eligibility = await this.checkRecipeRatingEligibility(recipeId);
    if (!eligibility.eligible) {
      throw new RatingsError(403, 'RECIPE_NOT_SHARED', 'ניתן לדרג רק מתכונים משותפים');
    }

    const targetRecipeId = eligibility.canonicalRecipeId || recipeId;
    const isOwner = Boolean(eligibility.ownerUserId && eligibility.ownerUserId === userId);

    await this.ensureTable();
    const db = getDb();

    if (!db) {
      const recipeMap = this.memRatings.get(targetRecipeId);
      if (recipeMap) {
        recipeMap.delete(userId);
      }
      return this.getRatingSummary(targetRecipeId, userId, {
        precheckedEligible: true,
        canonicalRecipeId: targetRecipeId,
        isOwner,
      });
    }

    await db
      .delete(schema.recipeRatings)
      .where(
        and(
          eq(schema.recipeRatings.recipeId, targetRecipeId),
          eq(schema.recipeRatings.userId, userId)
        )
      );

    return this.getRatingSummary(targetRecipeId, userId, {
      precheckedEligible: true,
      canonicalRecipeId: targetRecipeId,
      isOwner,
    });
  }

  /**
   * Returns the RatingSummary for a single recipe.
   * When `opts.precheckedEligible` is false/omitted, verifies shared-recipe eligibility first.
   */
  public static async getRatingSummary(
    recipeId: string,
    viewerUserId?: string | null,
    opts: { precheckedEligible?: boolean; canonicalRecipeId?: string; isOwner?: boolean } = {}
  ): Promise<RatingSummary> {
    const cleanId = String(recipeId || '').trim();
    await this.ensureTable();

    let targetRecipeId = opts.canonicalRecipeId || cleanId;
    let isOwner = Boolean(opts.isOwner);

    if (!opts.precheckedEligible) {
      const eligibility = await this.checkRecipeRatingEligibility(cleanId);
      if (!eligibility.eligible) {
        return buildRatingSummary({
          sum: 0,
          rawCount: 0,
          myRating: null,
          eligible: false,
          isOwner: false,
        });
      }
      targetRecipeId = eligibility.canonicalRecipeId || cleanId;
      isOwner = Boolean(viewerUserId && eligibility.ownerUserId === viewerUserId);
    }

    const db = getDb();

    if (!db) {
      const recipeMap = this.memRatings.get(targetRecipeId);
      if (!recipeMap || recipeMap.size === 0) {
        return buildRatingSummary({ sum: 0, rawCount: 0, myRating: null, eligible: true, isOwner });
      }
      let sum = 0;
      let rawCount = 0;
      let myRating: number | null = null;
      for (const row of recipeMap.values()) {
        sum += row.stars;
        rawCount++;
        if (viewerUserId && row.userId === viewerUserId) {
          myRating = row.stars;
        }
      }
      return buildRatingSummary({ sum, rawCount, myRating, eligible: true, isOwner });
    }

    const rows = await db
      .select({
        sumStars: sql<number>`COALESCE(SUM(${schema.recipeRatings.stars}), 0)::int`,
        totalCount: sql<number>`COUNT(*)::int`,
        myRating: viewerUserId
          ? sql<number | null>`MAX(CASE WHEN ${schema.recipeRatings.userId} = ${viewerUserId} THEN ${schema.recipeRatings.stars} ELSE NULL END)::int`
          : sql<number | null>`NULL`,
      })
      .from(schema.recipeRatings)
      .where(eq(schema.recipeRatings.recipeId, targetRecipeId));

    const agg = rows[0];
    return buildRatingSummary({
      sum: Number(agg?.sumStars || 0),
      rawCount: Number(agg?.totalCount || 0),
      myRating: agg?.myRating != null ? Number(agg.myRating) : null,
      eligible: true,
      isOwner,
    });
  }

  /**
   * Returns RatingSummary objects for up to MAX_BATCH_RECIPE_IDS (200) recipes
   * using ONE batched SQL aggregation query (including viewer's `myRating`).
   */
  public static async getBatchRatingSummaries(
    recipeIds: string[],
    viewerUserId?: string | null,
    opts: { skipEligibilityCheck?: boolean } = {}
  ): Promise<Record<string, RatingSummary>> {
    const uniqueIds = Array.from(
      new Set(
        (recipeIds || [])
          .map((id) => String(id || '').trim())
          .filter((id) => id.length > 0)
      )
    ).slice(0, MAX_BATCH_RECIPE_IDS);

    const result: Record<string, RatingSummary> = {};
    if (uniqueIds.length === 0) return result;

    await this.ensureTable();

    let eligibleMap: Map<
      string,
      { eligible: boolean; ownerUserId: string | null; canonicalRecipeId: string }
    >;
    if (opts.skipEligibilityCheck) {
      eligibleMap = new Map(
        uniqueIds.map((id) => [id, { eligible: true, ownerUserId: null, canonicalRecipeId: id }])
      );
    } else {
      eligibleMap = await this.checkBatchEligibility(uniqueIds);
    }

    const eligibleIds = uniqueIds.filter((id) => eligibleMap.get(id)?.eligible);

    // Pre-fill ineligible IDs
    for (const id of uniqueIds) {
      if (!eligibleMap.get(id)?.eligible) {
        result[id] = buildRatingSummary({
          sum: 0,
          rawCount: 0,
          myRating: null,
          eligible: false,
          isOwner: false,
        });
      }
    }

    if (eligibleIds.length === 0) {
      return result;
    }

    const canonicalIds = Array.from(
      new Set(eligibleIds.map((id) => eligibleMap.get(id)!.canonicalRecipeId))
    );

    const db = getDb();

    if (!db) {
      for (const id of eligibleIds) {
        const entry = eligibleMap.get(id)!;
        const isOwner = Boolean(viewerUserId && entry.ownerUserId === viewerUserId);
        const recipeMap = this.memRatings.get(entry.canonicalRecipeId);
        if (!recipeMap || recipeMap.size === 0) {
          result[id] = buildRatingSummary({
            sum: 0,
            rawCount: 0,
            myRating: null,
            eligible: true,
            isOwner,
          });
          continue;
        }
        let sum = 0;
        let rawCount = 0;
        let myRating: number | null = null;
        for (const row of recipeMap.values()) {
          sum += row.stars;
          rawCount++;
          if (viewerUserId && row.userId === viewerUserId) {
            myRating = row.stars;
          }
        }
        result[id] = buildRatingSummary({ sum, rawCount, myRating, eligible: true, isOwner });
      }
      return result;
    }

    // Single batched SQL query for aggregates + optional viewer myRating (zero N+1)
    const aggRows = await db
      .select({
        recipeId: schema.recipeRatings.recipeId,
        sumStars: sql<number>`COALESCE(SUM(${schema.recipeRatings.stars}), 0)::int`,
        totalCount: sql<number>`COUNT(*)::int`,
        myRating: viewerUserId
          ? sql<number | null>`MAX(CASE WHEN ${schema.recipeRatings.userId} = ${viewerUserId} THEN ${schema.recipeRatings.stars} ELSE NULL END)::int`
          : sql<number | null>`NULL`,
      })
      .from(schema.recipeRatings)
      .where(inArray(schema.recipeRatings.recipeId, canonicalIds))
      .groupBy(schema.recipeRatings.recipeId);

    const aggById = new Map<string, { sum: number; rawCount: number; myRating: number | null }>();
    for (const row of aggRows) {
      aggById.set(row.recipeId, {
        sum: Number(row.sumStars || 0),
        rawCount: Number(row.totalCount || 0),
        myRating: row.myRating != null ? Number(row.myRating) : null,
      });
    }

    for (const id of eligibleIds) {
      const entry = eligibleMap.get(id)!;
      const isOwner = Boolean(viewerUserId && entry.ownerUserId === viewerUserId);
      const agg = aggById.get(entry.canonicalRecipeId);
      result[id] = buildRatingSummary({
        sum: agg?.sum ?? 0,
        rawCount: agg?.rawCount ?? 0,
        myRating: agg?.myRating ?? null,
        eligible: true,
        isOwner,
      });
    }

    return result;
  }
}
