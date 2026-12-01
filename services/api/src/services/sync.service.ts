import { eq, and, sql, desc } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import { EntitlementService, isEntitlementProActive } from './entitlement.service.js';
import { GrowthStoreService } from './growth-store.service.js';
import { CuratedCollectionsService } from './curated-collections.service.js';

export const FREE_MONTHLY_EXTRACTIONS = 5;

/**
 * Computes YYYY-MM in Asia/Jerusalem timezone so monthly free extraction quotas
 * reset consistently at midnight Israel time regardless of UTC server offset.
 *
 * Anonymous guest quota limitation (A7):
 * Anonymous guests are keyed by a signed HttpOnly cookie (`myrecipes_guest_id`)
 * with client IP fallback (`anon_<hash>`). This blocks casual counter resets
 * (refresh/localStorage clear), though a determined user clearing cookies and
 * switching IP networks can still obtain a fresh guest bucket without sign-in.
 * Signed-in users are always keyed by canonical `session.userId` across devices.
 */
export function getJerusalemYearMonth(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value || String(date.getUTCFullYear());
  const month = parts.find((p) => p.type === 'month')?.value || String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export interface UsageStatus {
  allowed: boolean;
  remaining: number;
  totalLimit: number;
  used: number;
  isPro: boolean;
  tier?: string;
  period: string;
}

export interface InMemoryUserRecord {
  id: string;
  googleId: string | null;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  isPro: boolean;
  proTier: string;
  proExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class SyncService {
  public static inMemoryProUsers = new Set<string>();
  public static inMemoryUsageCounts = new Map<string, number>();
  public static inMemoryUserRecipes = new Map<string, any[]>();
  public static inMemoryUsers = new Map<string, InMemoryUserRecord>();

  public static upsertInMemoryUser(input: {
    id: string;
    googleId?: string | null;
    email: string;
    name?: string | null;
    avatarUrl?: string | null;
    isPro?: boolean;
    proTier?: string;
    proExpiresAt?: Date | null;
  }): InMemoryUserRecord {
    const existing = SyncService.inMemoryUsers.get(input.id);
    const now = new Date();
    const record: InMemoryUserRecord = existing
      ? {
          ...existing,
          googleId: input.googleId !== undefined ? input.googleId : existing.googleId,
          email: input.email || existing.email,
          name: input.name !== undefined ? input.name : existing.name,
          avatarUrl: input.avatarUrl !== undefined ? input.avatarUrl : existing.avatarUrl,
          isPro: input.isPro !== undefined ? input.isPro : existing.isPro,
          proTier: input.proTier !== undefined ? input.proTier : existing.proTier,
          proExpiresAt: input.proExpiresAt !== undefined ? input.proExpiresAt : existing.proExpiresAt,
          updatedAt: now,
        }
      : {
          id: input.id,
          googleId: input.googleId ?? null,
          email: input.email,
          name: input.name ?? null,
          avatarUrl: input.avatarUrl ?? null,
          isPro: Boolean(input.isPro),
          proTier: input.proTier || 'free',
          proExpiresAt: input.proExpiresAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
    SyncService.inMemoryUsers.set(input.id, record);
    return record;
  }

  public static getInMemoryUsers(): InMemoryUserRecord[] {
    return Array.from(SyncService.inMemoryUsers.values());
  }

  static {
    EntitlementService.registerLegacyUsageHooks(
      (userId) => SyncService.inMemoryProUsers.has(userId),
      (userId, isPro) => {
        if (isPro) {
          SyncService.inMemoryProUsers.add(userId);
        } else {
          SyncService.inMemoryProUsers.delete(userId);
        }
        const existing = SyncService.inMemoryUsers.get(userId);
        if (existing) {
          existing.isPro = isPro;
          existing.proTier = isPro ? (existing.proTier === 'free' ? 'pro_vip' : existing.proTier) : 'free';
          existing.updatedAt = new Date();
        }
      },
    );
  }

  /**
   * Normalize social URLs into a clean HTTPS URL by stripping analytics/tracking query params and trailing slashes
   */
  public static normalizeSocialUrl(url: string): string {
    try {
      const parsed = new URL(url.trim());
      const host = parsed.host.toLowerCase();
      const trackingParams = [
        'igsh', 'igshid', 'si', 'exln', 'dlrf', 'rdid', 'share_app_id',
        'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
        'fbclid', 'ref', 'source', 'share_id', 'srtk', 'xtok', 'rpxt',
        'is_from_webapp', 'sender_device'
      ];
      if (host === 'instagram.com' || host === 'www.instagram.com' || host === 'm.instagram.com') {
        // Strip all Instagram share/tracking query params (igsh, xtok, exln, rpxt, etc.) except img_index
        Array.from(parsed.searchParams.keys()).forEach((key) => {
          if (key.toLowerCase() !== 'img_index') {
            parsed.searchParams.delete(key);
          }
        });
      } else {
        for (const p of trackingParams) {
          parsed.searchParams.delete(p);
        }
      }
      let pathname = parsed.pathname;
      if (pathname.length > 1 && pathname.endsWith('/')) {
        pathname = pathname.slice(0, -1);
      }
      parsed.pathname = pathname;
      const search = parsed.searchParams.toString();
      return `${parsed.protocol}//${host}${parsed.pathname}${search ? `?${search}` : ''}`;
    } catch {
      return (url || '').trim();
    }
  }

  /**
   * Canonical identifier for duplicate comparison across Web, Mobile, and Cloud DB.
   * Mirrors mobile `normalizeUrl` semantics (preserving shortcode casing).
   */
  public static canonicalUrlKey(rawUrl: string): string {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const clean = rawUrl.trim();
    if (!clean) return '';

    try {
      const parsed = new URL(clean.startsWith('http') ? clean : `https://${clean}`);
      const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

      // YouTube
      if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
        const v = parsed.searchParams.get('v');
        if (v) return `youtube:video:${v}`;
        const pathMatch = parsed.pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]+)/i);
        if (pathMatch) return `youtube:video:${pathMatch[1]}`;
      } else if (host === 'youtu.be') {
        const v = parsed.pathname.replace(/^\/+/, '').split('/')[0];
        if (v) return `youtube:video:${v}`;
      }

      // Instagram (Reels, Posts, IGTV, /username/reel/ID)
      if (host === 'instagram.com' || host === 'm.instagram.com') {
        const igMatch = parsed.pathname.match(/^(?:\/[a-zA-Z0-9._-]+)?\/(?:reel|reels|p|tv)\/([a-zA-Z0-9_-]+)/i);
        if (igMatch) return `instagram:post:${igMatch[1]}`;
      }

      // TikTok (Video, Photo carousel, Shortlinks)
      if (host === 'tiktok.com' || host === 'm.tiktok.com') {
        const ttMatch = parsed.pathname.match(/(?:video|photo|v)\/(\d+)/i);
        if (ttMatch) return `tiktok:video:${ttMatch[1]}`;
      } else if (host === 'vt.tiktok.com' || host === 'vm.tiktok.com') {
        const code = parsed.pathname.replace(/^\/+/, '').split('/')[0];
        if (code) return `tiktok:short:${code}`;
      }

      const path = parsed.pathname.replace(/\/+$/, '').toLowerCase();
      return `${host}${path}`;
    } catch {
      return clean
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('?')[0]
        .replace(/\/+$/, '');
    }
  }

  /**
   * Normalize recipe title for deduplication comparison (strips emojis, punctuation, whitespace)
   */
  public static normalizeTitle(title: string): string {
    return (title || '')
      .toLowerCase()
      .replace(/[\u200B-\u200F\uFEFF]/g, '')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .trim();
  }

  /**
   * Determines whether two recipe records represent the same recipe,
   * using canonical URL matching + multi-recipe carousel protection.
   */
  public static areRecipesDuplicate(existing: any, incoming: any): boolean {
    if (!existing || !incoming) return false;
    if (existing.id && incoming.id && existing.id === incoming.id) return true;

    // Preserve explicitly re-extracted "create new" recipe entries as distinct recipes across cloud sync & cleanup
    const existingAllowDup = Boolean(existing?.allowDuplicate || existing?.nutrition?.__meta?.allowDuplicate);
    const incomingAllowDup = Boolean(incoming?.allowDuplicate || incoming?.nutrition?.__meta?.allowDuplicate);
    if (existing.id && incoming.id && existing.id !== incoming.id && (existingAllowDup || incomingAllowDup)) {
      return false;
    }

    const existingShared = existing?.savedFromShare || existing?.nutrition?.__meta?.savedFromShare;
    const incomingShared = incoming?.savedFromShare || incoming?.nutrition?.__meta?.savedFromShare;
    const existingNonce = existing?.sharedCopyNonce || existing?.nutrition?.__meta?.sharedCopyNonce;
    const incomingNonce = incoming?.sharedCopyNonce || incoming?.nutrition?.__meta?.sharedCopyNonce;

    if (
      existingShared?.shareId &&
      existingShared?.sourceRecipeId &&
      incomingShared?.shareId === existingShared.shareId &&
      incomingShared?.sourceRecipeId === existingShared.sourceRecipeId
    ) {
      const isExplicitDup =
        (typeof existingNonce === 'string' && existingNonce.startsWith('dup_')) ||
        (typeof incomingNonce === 'string' && incomingNonce.startsWith('dup_'));
      if (isExplicitDup && existingNonce !== incomingNonce) {
        return false;
      }
      return true;
    }

    if ((existingNonce || incomingNonce) && existingNonce !== incomingNonce) {
      return false;
    }

    const existingUrl = typeof existing.sourceUrl === 'string' ? existing.sourceUrl.trim() : '';
    const incomingUrl = typeof incoming.sourceUrl === 'string' ? incoming.sourceUrl.trim() : '';

    if (existingUrl && incomingUrl) {
      const normExisting = this.canonicalUrlKey(existingUrl);
      const normIncoming = this.canonicalUrlKey(incomingUrl);
      const urlsMatch =
        (normExisting && normIncoming && normExisting === normIncoming) ||
        existingUrl.toLowerCase() === incomingUrl.toLowerCase();

      if (urlsMatch) {
        const existingSlide = existing.slideIndex ?? existing?.nutrition?.__meta?.slideIndex;
        const incomingSlide = incoming.slideIndex ?? incoming?.nutrition?.__meta?.slideIndex;
        if (existingSlide && incomingSlide && Number(existingSlide) !== Number(incomingSlide)) {
          return false;
        }
        if (existing.title?.trim() && incoming.title?.trim()) {
          const normExistingTitle = this.normalizeTitle(existing.title);
          const normIncomingTitle = this.normalizeTitle(incoming.title);

          if (normExistingTitle === normIncomingTitle) {
            return true;
          }

          if (normExistingTitle.length >= 4 && normIncomingTitle.length >= 4) {
            if (
              normExistingTitle.includes(normIncomingTitle) ||
              normIncomingTitle.includes(normExistingTitle)
            ) {
              return true;
            }
            return false;
          }
        }
        return true;
      }

      return false;
    }

    if (existing.title && incoming.title) {
      const normExistingTitle = this.normalizeTitle(existing.title);
      const normIncomingTitle = this.normalizeTitle(incoming.title);
      if (normExistingTitle.length >= 4 && normIncomingTitle.length >= 4) {
        return normExistingTitle === normIncomingTitle;
      }
    }

    return false;
  }

  /**
   * Merges two duplicate recipe records using LWW timestamps for user flags and tag union.
   */
  public static mergeRecipeRecords(primary: any, incoming: any): any {
    const incomingTime = incoming?.updatedAt ? new Date(incoming.updatedAt).getTime() : NaN;
    const primaryTime = primary?.updatedAt ? new Date(primary.updatedAt).getTime() : NaN;
    const hasComparableTimes = !Number.isNaN(incomingTime) && !Number.isNaN(primaryTime);
    const incomingIsNewer = hasComparableTimes ? incomingTime >= primaryTime : false;

    const mergedBookmark = hasComparableTimes
      ? (incomingIsNewer ? Boolean(incoming.isBookmarked) : Boolean(primary.isBookmarked))
      : Boolean(primary.isBookmarked || incoming.isBookmarked);
    const mergedPinned = hasComparableTimes
      ? (incomingIsNewer ? Boolean(incoming.isPinned) : Boolean(primary.isPinned))
      : Boolean(primary.isPinned || incoming.isPinned);
    const mergedArchived = hasComparableTimes
      ? (incomingIsNewer ? Boolean(incoming.isArchived) : Boolean(primary.isArchived))
      : Boolean(primary.isArchived || incoming.isArchived);

    const mergedTags = Array.from(new Set([...(primary.tags || []), ...(incoming.tags || [])]));
    const latestIso = hasComparableTimes
      ? (incomingIsNewer ? new Date(incomingTime).toISOString() : new Date(primaryTime).toISOString())
      : (incoming.updatedAt || primary.updatedAt || new Date().toISOString());

    // Protect user-edited fields from being overwritten by unedited extractions
    const primaryEdited = Boolean(primary.isUserEdited);
    const incomingEdited = Boolean(incoming.isUserEdited);
    const preferIncomingContent = incomingEdited !== primaryEdited
      ? incomingEdited
      : incomingIsNewer;

    return {
      ...primary,
      title: preferIncomingContent ? (incoming.title || primary.title) : (primary.title || incoming.title),
      description: preferIncomingContent ? (incoming.description ?? primary.description) : (primary.description ?? incoming.description),
      sourceUrl: primary.sourceUrl || incoming.sourceUrl,
      category: (incoming.category && incoming.category !== 'כללי') ? incoming.category : (primary.category || incoming.category || 'כללי'),
      imageUrl: preferIncomingContent ? (incoming.imageUrl || primary.imageUrl) : (primary.imageUrl || incoming.imageUrl),
      servings: preferIncomingContent ? (incoming.servings || primary.servings) : (primary.servings || incoming.servings),
      prepTimeMinutes: preferIncomingContent ? (incoming.prepTimeMinutes ?? primary.prepTimeMinutes) : (primary.prepTimeMinutes ?? incoming.prepTimeMinutes),
      cookTimeMinutes: preferIncomingContent ? (incoming.cookTimeMinutes ?? primary.cookTimeMinutes) : (primary.cookTimeMinutes ?? incoming.cookTimeMinutes),
      totalTimeMinutes: preferIncomingContent ? (incoming.totalTimeMinutes ?? primary.totalTimeMinutes) : (primary.totalTimeMinutes ?? incoming.totalTimeMinutes),
      difficulty: preferIncomingContent ? (incoming.difficulty || primary.difficulty) : (primary.difficulty || incoming.difficulty),
      timeEstimated: preferIncomingContent ? (incoming.timeEstimated ?? primary.timeEstimated) : (primary.timeEstimated ?? incoming.timeEstimated),
      notes: (incoming.notes ?? primary.notes) || null,
      isUserEdited: primaryEdited || incomingEdited,
      allowDuplicate: Boolean(
        primary.allowDuplicate ||
        primary?.nutrition?.__meta?.allowDuplicate ||
        incoming.allowDuplicate ||
        incoming?.nutrition?.__meta?.allowDuplicate
      ) || undefined,
      cookCount: Math.max(Number(primary.cookCount || 0), Number(incoming.cookCount || 0)) || undefined,
      lastCookedAt: (incoming.lastCookedAt && (!primary.lastCookedAt || incoming.lastCookedAt > primary.lastCookedAt)) ? incoming.lastCookedAt : (primary.lastCookedAt || undefined),
      lastCookedDate: (incoming.lastCookedDate && (!primary.lastCookedDate || incoming.lastCookedDate > primary.lastCookedDate)) ? incoming.lastCookedDate : (primary.lastCookedDate || undefined),
      ingredients: preferIncomingContent
        ? (Array.isArray(incoming.ingredients) && incoming.ingredients.length > 0 ? incoming.ingredients : primary.ingredients)
        : (Array.isArray(primary.ingredients) && primary.ingredients.length > 0 ? primary.ingredients : incoming.ingredients),
      instructions: preferIncomingContent
        ? (Array.isArray(incoming.instructions) && incoming.instructions.length > 0 ? incoming.instructions : primary.instructions)
        : (Array.isArray(primary.instructions) && primary.instructions.length > 0 ? primary.instructions : incoming.instructions),
      tags: mergedTags,
      isBookmarked: mergedBookmark,
      isPinned: mergedPinned,
      isArchived: mergedArchived,
      createdAt: primary.createdAt || incoming.createdAt,
      updatedAt: latestIso,
    };
  }

  /**
   * Deduplicates an array of recipes using canonical URL and title rules.
   */
  public static deduplicateRecipes(recipes: any[]): any[] {
    if (!Array.isArray(recipes)) return [];
    const deduped: any[] = [];
    for (const r of recipes) {
      if (!r || !r.title) continue;
      const idx = deduped.findIndex((existing) => this.areRecipesDuplicate(existing, r));
      if (idx >= 0) {
        deduped[idx] = this.mergeRecipeRecords(deduped[idx], r);
      } else {
        deduped.push({
          ...r,
          isBookmarked: Boolean(r.isBookmarked),
          isPinned: Boolean(r.isPinned),
          isArchived: Boolean(r.isArchived),
        });
      }
    }
    return deduped;
  }

  /**
   * Check if user is allowed to extract a new recipe based on Freemium quota
   */
  public static async checkUsageLimit(userId: string): Promise<UsageStatus> {
    const db = getDb();
    const period = getJerusalemYearMonth();

    const entitlement = await EntitlementService.getEntitlement(userId);
    if (isEntitlementProActive(entitlement) || SyncService.inMemoryProUsers.has(userId)) {
      const effectiveTier = entitlement.plan !== 'free' ? entitlement.plan : 'pro_vip';
      return {
        allowed: true,
        remaining: 9999,
        totalLimit: 9999,
        used: 0,
        isPro: true,
        tier: effectiveTier,
        period,
      };
    }

    if (!db) {
      const memKey = `${userId}_${period}`;
      const used = SyncService.inMemoryUsageCounts.get(memKey) || 0;
      const remaining = Math.max(0, FREE_MONTHLY_EXTRACTIONS - used);
      return {
        allowed: remaining > 0,
        remaining,
        totalLimit: FREE_MONTHLY_EXTRACTIONS,
        used,
        isPro: false,
        tier: 'free',
        period,
      };
    }

    try {
      // Check usage record
      const limitRows = await db.select().from(schema.usageLimits)
        .where(and(eq(schema.usageLimits.userId, userId), eq(schema.usageLimits.periodYearMonth, period)))
        .limit(1);

      const dbUsed = limitRows.length > 0 ? limitRows[0].extractionsCount : 0;
      const memUsed = SyncService.inMemoryUsageCounts.get(`${userId}_${period}`) || 0;
      const used = Math.max(dbUsed, memUsed);
      const remaining = Math.max(0, FREE_MONTHLY_EXTRACTIONS - used);

      return {
        allowed: remaining > 0,
        remaining,
        totalLimit: FREE_MONTHLY_EXTRACTIONS,
        used,
        isPro: false,
        tier: 'free',
        period,
      };
    } catch (err) {
      console.error('[SYNC] checkUsageLimit query error, falling back to in-memory counter:', err);
      const used = SyncService.inMemoryUsageCounts.get(`${userId}_${period}`) || 0;
      const remaining = Math.max(0, FREE_MONTHLY_EXTRACTIONS - used);
      return {
        allowed: remaining > 0,
        remaining,
        totalLimit: FREE_MONTHLY_EXTRACTIONS,
        used,
        isPro: false,
        tier: 'free',
        period,
      };
    }
  }

  /**
   * Increment extraction usage count for user atomically via database upsert
   */
  public static async incrementUsage(userId: string): Promise<void> {
    const period = getJerusalemYearMonth();
    const memKey = `${userId}_${period}`;
    SyncService.inMemoryUsageCounts.set(memKey, (SyncService.inMemoryUsageCounts.get(memKey) || 0) + 1);

    const db = getDb();
    if (!db) return;

    const limitId = `lim_${userId}_${period}`;

    try {
      await EntitlementService.ensureUserExists(userId);
      await db.insert(schema.usageLimits).values({
        id: limitId,
        userId,
        periodYearMonth: period,
        extractionsCount: 1,
      }).onConflictDoUpdate({
        target: [schema.usageLimits.userId, schema.usageLimits.periodYearMonth],
        set: {
          extractionsCount: sql`${schema.usageLimits.extractionsCount} + 1`,
          updatedAt: new Date(),
        },
      });
    } catch (err) {
      console.error('[SYNC] Failed to increment usage atomically in Neon DB:', err);
    }
  }

  /**
   * Refund/decrement usage if an asynchronous extraction failed
   */
  public static async decrementUsage(userId: string): Promise<void> {
    const period = getJerusalemYearMonth();
    const memKey = `${userId}_${period}`;
    const prevMem = SyncService.inMemoryUsageCounts.get(memKey) || 0;
    if (prevMem > 0) {
      SyncService.inMemoryUsageCounts.set(memKey, prevMem - 1);
    }

    const db = getDb();
    if (!db) return;

    try {
      await db.update(schema.usageLimits).set({
        extractionsCount: sql`GREATEST(0, ${schema.usageLimits.extractionsCount} - 1)`,
        updatedAt: new Date(),
      }).where(and(eq(schema.usageLimits.userId, userId), eq(schema.usageLimits.periodYearMonth, period)));
    } catch (err) {
      console.error('[SYNC] Failed to decrement usage in Neon DB:', err);
    }
  }

  private static inMemoryCache: Map<string, any> = new Map();

  /**
   * Check global cache to avoid running Gemini LLM for popular recipes
   */
  public static async getFromGlobalCache(rawUrl: string): Promise<any | null> {
    const normalizedUrl = this.normalizeSocialUrl(rawUrl);
    const memHit = this.inMemoryCache.get(normalizedUrl);
    if (memHit) {
      return memHit;
    }

    const db = getDb();
    if (!db) {
      return null;
    }

    try {
      const cached = await db.select().from(schema.globalRecipesCache)
        .where(eq(schema.globalRecipesCache.normalizedUrl, normalizedUrl))
        .limit(1);

      if (cached.length > 0) {
        this.inMemoryCache.set(normalizedUrl, cached[0].recipeData);
        // Increment hit count asynchronously
        db.update(schema.globalRecipesCache).set({
          hitCount: cached[0].hitCount + 1,
          lastHitAt: new Date(),
        }).where(eq(schema.globalRecipesCache.id, cached[0].id)).catch(() => {});

        return cached[0].recipeData;
      }
    } catch (err) {
      console.error('[CACHE] Error reading from global cache:', err);
    }
    return null;
  }

  /**
   * Store parsed recipe in global cache
   */
  public static async saveToGlobalCache(rawUrl: string, recipeData: any): Promise<void> {
    const normalizedUrl = this.normalizeSocialUrl(rawUrl);
    this.inMemoryCache.set(normalizedUrl, recipeData);

    const db = getDb();
    if (!db) {
      return;
    }

    try {
      await db.insert(schema.globalRecipesCache).values({
        id: `cache_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        normalizedUrl,
        recipeData,
        hitCount: 1,
      }).onConflictDoUpdate({
        target: schema.globalRecipesCache.normalizedUrl,
        set: {
          recipeData,
          hitCount: sql`${schema.globalRecipesCache.hitCount} + 1`,
          lastHitAt: new Date(),
        },
      });
    } catch (err) {
      console.error('[CACHE] Error saving to global cache:', err);
    }
  }

  /**
   * Pull all cloud recipes for user (sorted by pinned first, then newest)
   */
  public static async pullRecipes(userId: string): Promise<any[]> {
    const db = getDb();
    if (!db) {
      return [...(SyncService.inMemoryUserRecipes.get(userId) || [])];
    }

    try {
      const rows = await db.select().from(schema.recipes)
        .where(eq(schema.recipes.userId, userId))
        .orderBy(desc(schema.recipes.isPinned), desc(schema.recipes.createdAt));

      return rows.map((r) => {
        const meta = (r.nutrition && typeof r.nutrition === 'object' ? (r.nutrition as any).__meta : null) || {};
        return {
          id: r.id,
          title: r.title,
          description: r.description,
          sourceUrl: r.sourceUrl,
          sourceCredit: meta.sourceCredit ?? r.sourceUrl ?? null,
          savedFromShare: meta.savedFromShare ?? null,
          sharedCopyNonce: meta.sharedCopyNonce ?? null,
          platform: r.platform,
          category: r.category,
          imageUrl: r.imageUrl,
          servings: r.servings,
          prepTimeMinutes: r.prepTimeMinutes,
          cookTimeMinutes: r.cookTimeMinutes,
          totalTimeMinutes: r.totalTimeMinutes,
          difficulty: r.difficulty,
          timeEstimated: meta.timeEstimated,
          notes: meta.notes ?? null,
          isUserEdited: Boolean(meta.isUserEdited),
          allowDuplicate: Boolean(meta.allowDuplicate),
          cookCount: meta.cookCount,
          lastCookedAt: meta.lastCookedAt ?? null,
          lastCookedDate: meta.lastCookedDate ?? null,
          slideIndex: meta.slideIndex ?? null,
          carouselTotal: meta.carouselTotal ?? null,
          carouselGroupLabel: meta.carouselGroupLabel ?? null,
          aiCompleted: Boolean(meta.aiCompleted),
          nutrition: r.nutrition,
          ingredients: r.ingredients,
          instructions: r.instructions,
          tags: r.tags,
          isBookmarked: Boolean(r.isBookmarked),
          isPinned: Boolean(r.isPinned),
          isArchived: Boolean(r.isArchived),
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        };
      });
    } catch (err) {
      console.error('[SYNC] Error pulling recipes from Neon DB:', err);
      return [];
    }
  }

  /**
   * Actively scans and purges duplicate recipe rows in Neon DB for a user,
   * merging bookmarks, pins, archive flags, and tags onto the primary row.
   */
  public static async cleanupDuplicateRecipes(userId: string): Promise<number> {
    const db = getDb();
    if (!db) return 0;

    try {
      const rows = await db
        .select()
        .from(schema.recipes)
        .where(eq(schema.recipes.userId, userId))
        .orderBy(desc(schema.recipes.isPinned), desc(schema.recipes.updatedAt), desc(schema.recipes.createdAt));

      if (rows.length <= 1) return 0;

      const unpackMeta = (r: any) => {
        const meta = r.nutrition && typeof r.nutrition === 'object' ? (r.nutrition as any).__meta : null;
        return meta ? { ...r, ...meta } : { ...r };
      };

      const keptRows: any[] = [];
      const duplicateIdsToDelete: string[] = [];

      for (const rawRow of rows) {
        const row = unpackMeta(rawRow);
        const primary = keptRows.find((k) => this.areRecipesDuplicate(k, row));
        if (primary) {
          const merged = this.mergeRecipeRecords(primary, row);
          const cleanPrimaryUrl = merged.sourceUrl ? this.normalizeSocialUrl(merged.sourceUrl) : primary.sourceUrl;
          const mergedMeta = {
            ...(merged.isUserEdited ? { isUserEdited: true } : {}),
            ...(merged.allowDuplicate ? { allowDuplicate: true } : {}),
            ...(merged.notes ? { notes: merged.notes } : {}),
            ...(typeof merged.timeEstimated === 'boolean' ? { timeEstimated: merged.timeEstimated } : {}),
            ...(typeof merged.cookCount === 'number' && merged.cookCount > 0 ? { cookCount: merged.cookCount } : {}),
            ...(merged.lastCookedAt ? { lastCookedAt: merged.lastCookedAt } : {}),
            ...(merged.lastCookedDate ? { lastCookedDate: merged.lastCookedDate } : {}),
          };
          const baseNutrition = (merged.nutrition && typeof merged.nutrition === 'object') ? { ...merged.nutrition } : {};
          const mergedNutrition = Object.keys(mergedMeta).length > 0
            ? { ...baseNutrition, __meta: mergedMeta }
            : (merged.nutrition || null);

          const needsUpdate =
            merged.isBookmarked !== Boolean(primary.isBookmarked) ||
            merged.isPinned !== Boolean(primary.isPinned) ||
            merged.isArchived !== Boolean(primary.isArchived) ||
            Boolean(merged.isUserEdited) !== Boolean(primary.isUserEdited) ||
            (merged.notes || null) !== (primary.notes || null) ||
            cleanPrimaryUrl !== primary.sourceUrl ||
            merged.imageUrl !== primary.imageUrl ||
            merged.description !== primary.description ||
            JSON.stringify(merged.tags) !== JSON.stringify(primary.tags || []) ||
            JSON.stringify(merged.ingredients) !== JSON.stringify(primary.ingredients || []) ||
            JSON.stringify(merged.instructions) !== JSON.stringify(primary.instructions || []);

          if (needsUpdate) {
            await db
              .update(schema.recipes)
              .set({
                title: merged.title,
                description: merged.description,
                sourceUrl: cleanPrimaryUrl,
                category: merged.category,
                difficulty: merged.difficulty || primary.difficulty,
                imageUrl: merged.imageUrl,
                servings: merged.servings,
                prepTimeMinutes: merged.prepTimeMinutes,
                cookTimeMinutes: merged.cookTimeMinutes,
                totalTimeMinutes: merged.totalTimeMinutes,
                ingredients: merged.ingredients,
                instructions: merged.instructions,
                nutrition: mergedNutrition,
                isBookmarked: merged.isBookmarked,
                isPinned: merged.isPinned,
                isArchived: merged.isArchived,
                tags: merged.tags,
              })
              .where(and(eq(schema.recipes.id, primary.id), eq(schema.recipes.userId, userId)))
              .catch(() => {});

            Object.assign(primary, merged, { sourceUrl: cleanPrimaryUrl, nutrition: mergedNutrition });
          }

          duplicateIdsToDelete.push(row.id);
        } else {
          keptRows.push(row);
        }
      }

      for (const dupId of duplicateIdsToDelete) {
        await db
          .delete(schema.recipes)
          .where(and(eq(schema.recipes.id, dupId), eq(schema.recipes.userId, userId)))
          .catch(() => {});
      }

      if (duplicateIdsToDelete.length > 0) {
        console.log(`[SYNC] Purged ${duplicateIdsToDelete.length} duplicate recipes for user ${userId}`);
      }

      return duplicateIdsToDelete.length;
    } catch (err) {
      console.error('[SYNC] Error in cleanupDuplicateRecipes:', err);
      return 0;
    }
  }

  /**
   * Push recipes from client to cloud with canonical matching & deduplication:
   * 1. Matches existing recipes by ID, canonical social URL key (multi-recipe carousel aware), or normalized title
   * 2. Resolves bookmarks/pins/archives via updatedAt LWW timestamps (or union fallback)
   * 3. Prevents recipe multiplication across mobile and web devices
   * 4. Cleans up existing DB duplicates for this user
   */
  public static async pushRecipes(userId: string, recipesList: any[]): Promise<{ savedCount: number }> {
    if (!Array.isArray(recipesList) || recipesList.length === 0) {
      return { savedCount: 0 };
    }
    const db = getDb();
    if (!db) {
      const existing = SyncService.inMemoryUserRecipes.get(userId) || [];
      const merged = this.deduplicateRecipes([...existing, ...recipesList]);
      SyncService.inMemoryUserRecipes.set(userId, merged);
      return { savedCount: recipesList.length };
    }

    const validRecipes = recipesList.filter(r => r && r.title);
    if (validRecipes.length === 0) {
      return { savedCount: 0 };
    }

    try {
      // 1. Fetch current user recipes from DB
      const existingRows = await db.select().from(schema.recipes).where(eq(schema.recipes.userId, userId));

      const byId = new Map<string, any>();
      const byCanonicalUrl = new Map<string, any[]>();
      const byTitle = new Map<string, any>();

      const indexRow = (row: any) => {
        byId.set(row.id, row);
        if (row.sourceUrl) {
          const canonUrl = this.canonicalUrlKey(row.sourceUrl);
          if (canonUrl) {
            const bucket = byCanonicalUrl.get(canonUrl) || [];
            bucket.push(row);
            byCanonicalUrl.set(canonUrl, bucket);
          }
        }
        const normTitle = this.normalizeTitle(row.title);
        if (normTitle) byTitle.set(normTitle, row);
      };

      for (const row of existingRows) {
        indexRow(row);
      }

      let saved = 0;
      for (const r of validRecipes) {
        const canonUrl = r.sourceUrl ? this.canonicalUrlKey(r.sourceUrl) : null;
        const normTitle = this.normalizeTitle(r.title);

        // Find existing match by ID, canonical URL (preserving carousels), or Title (only when at least one lacks URL)
        let matched = r.id ? byId.get(r.id) : null;
        if (!matched && canonUrl) {
          const candidates = byCanonicalUrl.get(canonUrl) || [];
          matched = candidates.find((candidate) => this.areRecipesDuplicate(candidate, r)) || null;
        }
        if (!matched && normTitle) {
          const titleCandidate = byTitle.get(normTitle);
          if (titleCandidate && this.areRecipesDuplicate(titleCandidate, r)) {
            matched = titleCandidate;
          }
        }

        if (matched) {
          // Merge with existing record using LWW timestamps + tag union
          const targetId = matched.id;
          const merged = this.mergeRecipeRecords(matched, r);
          const cleanSourceUrl = merged.sourceUrl ? this.normalizeSocialUrl(merged.sourceUrl) : null;

          const mergedMeta = {
            timeEstimated: merged.timeEstimated,
            notes: merged.notes ?? null,
            isUserEdited: Boolean(merged.isUserEdited),
            allowDuplicate: Boolean(merged.allowDuplicate),
            cookCount: merged.cookCount,
            lastCookedAt: merged.lastCookedAt ?? null,
            lastCookedDate: merged.lastCookedDate ?? null,
            slideIndex: merged.slideIndex ?? null,
            carouselTotal: merged.carouselTotal ?? null,
            carouselGroupLabel: merged.carouselGroupLabel ?? null,
            aiCompleted: Boolean(merged.aiCompleted),
            sourceCredit: merged.sourceCredit ?? null,
            savedFromShare: merged.savedFromShare ?? null,
            sharedCopyNonce: merged.sharedCopyNonce ?? null,
          };
          const mergedNutrition = {
            ...(merged.nutrition && typeof merged.nutrition === 'object' ? merged.nutrition : {}),
            __meta: mergedMeta,
          };

          await db.update(schema.recipes).set({
            title: merged.title,
            description: merged.description,
            sourceUrl: cleanSourceUrl,
            category: merged.category,
            imageUrl: merged.imageUrl,
            servings: merged.servings,
            prepTimeMinutes: merged.prepTimeMinutes,
            cookTimeMinutes: merged.cookTimeMinutes,
            totalTimeMinutes: merged.totalTimeMinutes,
            difficulty: merged.difficulty || 'קל',
            nutrition: mergedNutrition,
            ingredients: merged.ingredients,
            instructions: merged.instructions,
            tags: merged.tags,
            isBookmarked: merged.isBookmarked,
            isPinned: merged.isPinned,
            isArchived: merged.isArchived,
            updatedAt: new Date(),
          }).where(and(eq(schema.recipes.id, targetId), eq(schema.recipes.userId, userId)));

          // Update in-memory references so later items in this batch see merged values
          Object.assign(matched, merged, { sourceUrl: cleanSourceUrl });
          saved++;
        } else {
          // Insert new unique recipe
          const newId = r.id || `rcp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          const cleanSourceUrl = r.sourceUrl ? this.normalizeSocialUrl(r.sourceUrl) : null;
          const parsedCreatedAt = r.createdAt ? new Date(r.createdAt) : new Date();
          const parsedUpdatedAt = r.updatedAt ? new Date(r.updatedAt) : parsedCreatedAt;
          const safeCreatedAt = Number.isNaN(parsedCreatedAt.getTime()) ? new Date() : parsedCreatedAt;
          const safeUpdatedAt = Number.isNaN(parsedUpdatedAt.getTime()) ? safeCreatedAt : parsedUpdatedAt;
          const newRow = {
            id: newId,
            userId,
            title: r.title,
            description: r.description || null,
            sourceUrl: cleanSourceUrl,
            platform: r.platform || 'manual',
            category: r.category || 'כללי',
            imageUrl: r.imageUrl || null,
            servings: r.servings || 4,
            prepTimeMinutes: r.prepTimeMinutes || null,
            cookTimeMinutes: r.cookTimeMinutes || null,
            totalTimeMinutes: r.totalTimeMinutes || null,
            difficulty: r.difficulty || 'קל',
            nutrition: {
              ...(r.nutrition && typeof r.nutrition === 'object' ? r.nutrition : {}),
              __meta: {
                timeEstimated: r.timeEstimated,
                notes: r.notes ?? null,
                isUserEdited: Boolean(r.isUserEdited),
                allowDuplicate: Boolean(r.allowDuplicate),
                cookCount: r.cookCount,
                lastCookedAt: r.lastCookedAt ?? null,
                lastCookedDate: r.lastCookedDate ?? null,
                slideIndex: r.slideIndex ?? null,
                carouselTotal: r.carouselTotal ?? null,
                carouselGroupLabel: r.carouselGroupLabel ?? null,
                aiCompleted: Boolean(r.aiCompleted),
                sourceCredit: r.sourceCredit ?? null,
                savedFromShare: r.savedFromShare ?? null,
                sharedCopyNonce: r.sharedCopyNonce ?? null,
              },
            },
            ingredients: r.ingredients || [],
            instructions: r.instructions || [],
            tags: r.tags || [],
            isBookmarked: Boolean(r.isBookmarked),
            isPinned: Boolean(r.isPinned),
            isArchived: Boolean(r.isArchived),
            createdAt: safeCreatedAt,
            updatedAt: safeUpdatedAt,
          };

          await db.insert(schema.recipes).values(newRow);
          indexRow(newRow);
          saved++;
        }
      }

      // 2. Active Cleanup: purge any existing duplicate rows in Neon DB for this user
      await this.cleanupDuplicateRecipes(userId);

      return { savedCount: saved };
    } catch (err) {
      console.error('[SYNC] Error in pushRecipes:', err);
      return { savedCount: 0 };
    }
  }

  /**
   * Inserts an independent copy of a shared recipe into a recipient's library
   * without touching extraction quota. Preserves attribution metadata while
   * allowing intentional second copies when `forceDuplicate` creates a distinct nonce.
   */
  private static async fetchUserSharedCopyRows(
    db: NonNullable<ReturnType<typeof getDb>>,
    userId: string
  ): Promise<Array<{ id: string; nutrition: unknown }>> {
    return db
      .select({
        id: schema.recipes.id,
        nutrition: schema.recipes.nutrition,
      })
      .from(schema.recipes)
      .where(eq(schema.recipes.userId, userId));
  }

  public static async prepareSharedCopyContext(userId: string): Promise<Map<string, any[]>> {
    const existingByShareKey = new Map<string, any[]>();
    const db = getDb();
    if (!db) {
      return existingByShareKey;
    }
    await EntitlementService.ensureUserExists(userId);
    const existingRows = await SyncService.fetchUserSharedCopyRows(db, userId);
    for (const row of existingRows) {
      const meta = (row.nutrition as any)?.__meta?.savedFromShare;
      if (meta?.shareId && meta?.sourceRecipeId) {
        const key = `${meta.shareId}::${meta.sourceRecipeId}`;
        const list = existingByShareKey.get(key) || [];
        list.push(row);
        existingByShareKey.set(key, list);
      }
    }
    return existingByShareKey;
  }

  public static async insertSharedRecipeCopy(
    userId: string,
    recipe: any,
    opts?: { forceDuplicate?: boolean; existingByShareKey?: Map<string, any[]> }
  ): Promise<any> {
    const newId = recipe.id || `rcp_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    const nowIso = new Date().toISOString();
    const copyRecord = {
      ...recipe,
      id: newId,
      isBookmarked: false,
      isPinned: false,
      isArchived: false,
      notes: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const db = getDb();
    if (!db) {
      const existing = SyncService.inMemoryUserRecipes.get(userId) || [];
      existing.unshift(copyRecord);
      SyncService.inMemoryUserRecipes.set(userId, existing);
      return copyRecord;
    }

    if (!opts?.existingByShareKey) {
      await EntitlementService.ensureUserExists(userId);
    }
    const shareId = copyRecord.savedFromShare?.shareId;
    const sourceRecipeId = copyRecord.savedFromShare?.sourceRecipeId;
    if (!opts?.forceDuplicate && shareId && sourceRecipeId) {
      const shareKey = `${shareId}::${sourceRecipeId}`;
      let matchingRows: any[] = [];
      if (opts?.existingByShareKey) {
        matchingRows = opts.existingByShareKey.get(shareKey) || [];
      } else {
        const existingRows = await SyncService.fetchUserSharedCopyRows(db, userId);
        matchingRows = existingRows.filter((row) => {
          const meta = (row.nutrition as any)?.__meta?.savedFromShare;
          return meta && meta.shareId === shareId && meta.sourceRecipeId === sourceRecipeId;
        });
      }
      if (matchingRows.length > 0) {
        const keptRow = matchingRows[0];
        for (const extraRow of matchingRows.slice(1)) {
          await db
            .delete(schema.recipes)
            .where(and(eq(schema.recipes.userId, userId), eq(schema.recipes.id, extraRow.id)));
        }
        if (opts?.existingByShareKey) {
          opts.existingByShareKey.set(shareKey, [keptRow]);
        }
        return { ...copyRecord, id: keptRow.id, reusedExisting: true };
      }
    }

    const cleanSourceUrl = copyRecord.sourceUrl ? this.normalizeSocialUrl(copyRecord.sourceUrl) : null;
    await db.insert(schema.recipes).values({
      id: copyRecord.id,
      userId,
      title: copyRecord.title,
      description: copyRecord.description || null,
      sourceUrl: cleanSourceUrl,
      platform: copyRecord.platform || 'other',
      category: copyRecord.category || 'כללי',
      imageUrl: copyRecord.imageUrl || null,
      servings: copyRecord.servings || 4,
      prepTimeMinutes: copyRecord.prepTimeMinutes || null,
      cookTimeMinutes: copyRecord.cookTimeMinutes || null,
      totalTimeMinutes: copyRecord.totalTimeMinutes || null,
      difficulty: copyRecord.difficulty || 'קל',
      nutrition: {
        __meta: {
          sourceCredit: copyRecord.sourceCredit ?? cleanSourceUrl ?? null,
          savedFromShare: copyRecord.savedFromShare ?? null,
          sharedCopyNonce: copyRecord.sharedCopyNonce ?? null,
        },
      },
      ingredients: copyRecord.ingredients || [],
      instructions: copyRecord.instructions || [],
      tags: copyRecord.tags || [],
      isBookmarked: false,
      isPinned: false,
      isArchived: false,
    });

    if (!opts?.forceDuplicate && shareId && sourceRecipeId && opts?.existingByShareKey) {
      opts.existingByShareKey.set(`${shareId}::${sourceRecipeId}`, [copyRecord]);
    }

    return copyRecord;
  }

  /**
   * Rolls back a freshly inserted shared recipe copy if saving its origin record fails,
   * without touching any shares owned by the user.
   */
  public static async rollbackSharedRecipeCopy(userId: string, recipeId: string): Promise<void> {
    const db = getDb();
    if (!db) {
      const existing = SyncService.inMemoryUserRecipes.get(userId) || [];
      SyncService.inMemoryUserRecipes.set(
        userId,
        existing.filter((r) => r.id !== recipeId)
      );
      return;
    }
    await db.delete(schema.recipes).where(and(eq(schema.recipes.userId, userId), eq(schema.recipes.id, recipeId)));
  }

  /**
   * Deletes a synced recipe from a user's book, immediately revokes any active
   * single-recipe share link referencing that recipe (leaving book snapshots and
   * recipient saved copies intact per deletion policy), and removes the recipe ID
   * from every personal cloud collection owned by the user.
   */
  public static async deleteUserRecipe(
    userId: string,
    recipeId: string
  ): Promise<{ deleted: boolean; revokedShares: number; cleanedCollections: number }> {
    const db = getDb();
    let deleted = false;
    if (!db) {
      const existing = SyncService.inMemoryUserRecipes.get(userId) || [];
      const next = existing.filter((r) => r.id !== recipeId);
      deleted = next.length < existing.length;
      SyncService.inMemoryUserRecipes.set(userId, next);
    } else {
      await db.delete(schema.recipes).where(and(eq(schema.recipes.userId, userId), eq(schema.recipes.id, recipeId)));
      deleted = true;
    }
    const revokedShares = await GrowthStoreService.revokeSharesForDeletedRecipe(userId, recipeId);
    const cleanedCollections = await CuratedCollectionsService.removeRecipeFromUserCollections(userId, recipeId);
    return { deleted, revokedShares, cleanedCollections };
  }
}

