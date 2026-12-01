import crypto from 'node:crypto';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { neon } from '@neondatabase/serverless';
import { getDb, schema } from '../db/index.js';
import { CuratedCollectionsService } from './curated-collections.service.js';
import { GrowthStoreService } from './growth-store.service.js';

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
  /** Strictly omitted when rawCount < MIN_RATERS_FOR_COUNT to prevent scraping. */
  count?: number;
  hasRatings: boolean;
  myRating: number | null;
  bayesianScore: number;
  eligible: boolean;
}

export interface RecipeRatingEligibility {
  eligible: boolean;
  source: 'curated' | 'share_link' | 'none';
  ownerUserId: string | null;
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
 * Builds a canonical RatingSummary while enforcing the server-side `< MIN_RATERS_FOR_COUNT`
 * privacy rule (the `count` property is completely omitted when below threshold).
 */
export function buildRatingSummary(params: {
  sum: number;
  rawCount: number;
  myRating: number | null;
  eligible: boolean;
}): RatingSummary {
  const { sum, rawCount, myRating, eligible } = params;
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
  private static tableEnsured = false;
  private static ensurePromise: Promise<void> | null = null;

  public static resetForTests(): void {
    this.memRatings.clear();
    this.memSharedRecipes.clear();
    this.tableEnsured = false;
    this.ensurePromise = null;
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
  public static async checkRecipeRatingEligibility(recipeId: string): Promise<RecipeRatingEligibility> {
    const cleanId = String(recipeId || '').trim();
    if (!cleanId) {
      return { eligible: false, source: 'none', ownerUserId: null };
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
        return { eligible: true, source: 'curated', ownerUserId: payloadOwner };
      }

      // 2. Check in-memory shared recipe registry
      const memShared = this.memSharedRecipes.get(cleanId);
      if (memShared?.active) {
        return { eligible: true, source: 'share_link', ownerUserId: memShared.ownerUserId };
      }

      // 3. Check active share link by shareId in GrowthStoreService memory store
      const directShare = await GrowthStoreService.getShareById(cleanId).catch(() => null);
      if (directShare && directShare.status === 'active') {
        return { eligible: true, source: 'share_link', ownerUserId: directShare.ownerUserId || null };
      }

      return { eligible: false, source: 'none', ownerUserId: null };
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
        return { eligible: true, source: 'curated', ownerUserId: payloadOwner };
      }
    } catch (err: any) {
      console.warn('[RATINGS] curated eligibility check warning:', err?.message || err);
    }

    // DB mode: 2. Check active single-recipe share link (by source_recipe_id or share id)
    try {
      const activeShares = await db
        .select({
          ownerUserId: schema.shareLinks.ownerUserId,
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
          ownerUserId: activeShares[0].ownerUserId || null,
        };
      }

      // DB mode: 3. Check active book share snapshots containing this recipe ID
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
          ownerUserId: typeof bookRows[0].owner_user_id === 'string' ? bookRows[0].owner_user_id : null,
        };
      }
    } catch (err: any) {
      console.warn('[RATINGS] share_links eligibility check warning:', err?.message || err);
    }

    return { eligible: false, source: 'none', ownerUserId: null };
  }

  /**
   * Batched eligibility check across up to MAX_BATCH_RECIPE_IDS recipe IDs (zero N+1 queries).
   */
  private static async checkBatchEligibility(recipeIds: string[]): Promise<Set<string>> {
    const eligibleSet = new Set<string>();
    if (recipeIds.length === 0) return eligibleSet;

    const db = getDb();
    if (!db) {
      const curatedList = await CuratedCollectionsService.listCuratedRecipes({ publishedOnly: true });
      const curatedIds = new Set<string>();
      for (const r of curatedList) {
        curatedIds.add(r.id);
        curatedIds.add(r.slug);
      }
      for (const id of recipeIds) {
        if (curatedIds.has(id) || this.memSharedRecipes.get(id)?.active) {
          eligibleSet.add(id);
        } else {
          const share = await GrowthStoreService.getShareById(id).catch(() => null);
          if (share && share.status === 'active') {
            eligibleSet.add(id);
          }
        }
      }
      return eligibleSet;
    }

    // Query 1: published curated recipes matching any ID or slug
    try {
      const curatedRows = await db
        .select({ id: schema.curatedRecipes.id, slug: schema.curatedRecipes.slug })
        .from(schema.curatedRecipes)
        .where(
          and(
            eq(schema.curatedRecipes.published, true),
            or(
              inArray(schema.curatedRecipes.id, recipeIds),
              inArray(schema.curatedRecipes.slug, recipeIds)
            )
          )
        );
      for (const row of curatedRows) {
        eligibleSet.add(row.id);
        eligibleSet.add(row.slug);
      }
    } catch (err: any) {
      console.warn('[RATINGS] batch curated eligibility warning:', err?.message || err);
    }

    // Query 2: active share_links matching remaining recipe IDs
    const remaining = recipeIds.filter((id) => !eligibleSet.has(id));
    if (remaining.length > 0) {
      try {
        const shareRows = await db
          .select({
            id: schema.shareLinks.id,
            sourceRecipeId: schema.shareLinks.sourceRecipeId,
          })
          .from(schema.shareLinks)
          .where(
            and(
              eq(schema.shareLinks.status, 'active'),
              or(
                inArray(schema.shareLinks.sourceRecipeId, remaining),
                inArray(schema.shareLinks.id, remaining)
              )
            )
          );
        for (const row of shareRows) {
          if (row.sourceRecipeId) eligibleSet.add(row.sourceRecipeId);
          eligibleSet.add(row.id);
        }
      } catch (err: any) {
        console.warn('[RATINGS] batch share_links eligibility warning:', err?.message || err);
      }
    }

    return eligibleSet;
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

    await this.ensureTable();
    const db = getDb();

    if (!db) {
      let recipeMap = this.memRatings.get(recipeId);
      if (!recipeMap) {
        recipeMap = new Map<string, MemRatingRow>();
        this.memRatings.set(recipeId, recipeMap);
      }
      const existing = recipeMap.get(userId);
      const isUpdate = Boolean(existing);
      const nowIso = new Date().toISOString();
      recipeMap.set(userId, {
        id: existing?.id || `rat_${crypto.randomUUID()}`,
        recipeId,
        userId,
        stars: input.stars,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      });

      const rating = await this.getRatingSummary(recipeId, userId, { precheckedEligible: true });
      return { isUpdate, rating };
    }

    const newId = `rat_${crypto.randomUUID()}`;
    const upsertResult = await db.execute(sql`
      INSERT INTO recipe_ratings (id, recipe_id, user_id, stars, created_at, updated_at)
      VALUES (${newId}, ${recipeId}, ${userId}, ${input.stars}, NOW(), NOW())
      ON CONFLICT (recipe_id, user_id)
      DO UPDATE SET stars = EXCLUDED.stars, updated_at = NOW()
      RETURNING (xmax <> 0) AS is_update
    `);

    const rows = (upsertResult as any)?.rows || [];
    const isUpdate = Boolean(rows[0]?.is_update);
    const rating = await this.getRatingSummary(recipeId, userId, { precheckedEligible: true });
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

    await this.ensureTable();
    const db = getDb();

    if (!db) {
      const recipeMap = this.memRatings.get(recipeId);
      if (recipeMap) {
        recipeMap.delete(userId);
      }
      return this.getRatingSummary(recipeId, userId, { precheckedEligible: true });
    }

    await db
      .delete(schema.recipeRatings)
      .where(
        and(
          eq(schema.recipeRatings.recipeId, recipeId),
          eq(schema.recipeRatings.userId, userId)
        )
      );

    return this.getRatingSummary(recipeId, userId, { precheckedEligible: true });
  }

  /**
   * Returns the RatingSummary for a single recipe.
   * When `opts.precheckedEligible` is false/omitted, verifies shared-recipe eligibility first.
   */
  public static async getRatingSummary(
    recipeId: string,
    viewerUserId?: string | null,
    opts: { precheckedEligible?: boolean } = {}
  ): Promise<RatingSummary> {
    const cleanId = String(recipeId || '').trim();
    if (!opts.precheckedEligible) {
      const eligibility = await this.checkRecipeRatingEligibility(cleanId);
      if (!eligibility.eligible) {
        return buildRatingSummary({ sum: 0, rawCount: 0, myRating: null, eligible: false });
      }
    }

    await this.ensureTable();
    const db = getDb();

    if (!db) {
      const recipeMap = this.memRatings.get(cleanId);
      if (!recipeMap || recipeMap.size === 0) {
        return buildRatingSummary({ sum: 0, rawCount: 0, myRating: null, eligible: true });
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
      return buildRatingSummary({ sum, rawCount, myRating, eligible: true });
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
      .where(eq(schema.recipeRatings.recipeId, cleanId));

    const agg = rows[0];
    return buildRatingSummary({
      sum: Number(agg?.sumStars || 0),
      rawCount: Number(agg?.totalCount || 0),
      myRating: agg?.myRating != null ? Number(agg.myRating) : null,
      eligible: true,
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

    const eligibleSet = opts.skipEligibilityCheck
      ? new Set(uniqueIds)
      : await this.checkBatchEligibility(uniqueIds);

    const eligibleIds = uniqueIds.filter((id) => eligibleSet.has(id));

    // Pre-fill ineligible IDs
    for (const id of uniqueIds) {
      if (!eligibleSet.has(id)) {
        result[id] = buildRatingSummary({ sum: 0, rawCount: 0, myRating: null, eligible: false });
      }
    }

    if (eligibleIds.length === 0) {
      return result;
    }

    await this.ensureTable();
    const db = getDb();

    if (!db) {
      for (const id of eligibleIds) {
        const recipeMap = this.memRatings.get(id);
        if (!recipeMap || recipeMap.size === 0) {
          result[id] = buildRatingSummary({ sum: 0, rawCount: 0, myRating: null, eligible: true });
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
        result[id] = buildRatingSummary({ sum, rawCount, myRating, eligible: true });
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
      .where(inArray(schema.recipeRatings.recipeId, eligibleIds))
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
      const agg = aggById.get(id);
      result[id] = buildRatingSummary({
        sum: agg?.sum ?? 0,
        rawCount: agg?.rawCount ?? 0,
        myRating: agg?.myRating ?? null,
        eligible: true,
      });
    }

    return result;
  }
}
