import crypto from 'node:crypto';
import { eq, and, or, sql, desc, inArray } from 'drizzle-orm';
import { getDb, ensureRecipeTombstonesTable, schema } from '../db/index.js';
import { EntitlementService, isEntitlementProActive, type UserEntitlement } from './entitlement.service.js';
import { GrowthStoreService } from './growth-store.service.js';
import { CuratedCollectionsService } from './curated-collections.service.js';

export interface RecipeTombstone {
  id?: string;
  recipeId: string;
  sourceUrlHash: string | null;
  deletedAt: string;
}

/**
 * Deterministic normalization of a recipe source URL for tombstone hashing:
 * - Trims and lowercases
 * - Strips leading `www.`
 * - Strips tracking query params (`utm_*`, `igsh`, `igshid`, `fbclid`, `si`, `s`, `ref`, etc.)
 * - Strips trailing slash from pathname
 */
export function normalizeSourceUrl(url: string): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const exactTrackingParams = new Set([
      'igsh', 'igshid', 'fbclid', 'si', 's', 'ref', 'source',
      'mibextid', 'dlrf', 'rdid', 'share_app_id', 'is_from_webapp',
      'sender_device', 'xtok', 'rpxt', 'exln', 'srtk', 'share_id',
    ]);

    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || exactTrackingParams.has(lower)) {
        parsed.searchParams.delete(key);
      }
    }

    parsed.searchParams.sort();
    const pathname = parsed.pathname.toLowerCase().replace(/\/+$/, '');
    const search = parsed.searchParams.toString().toLowerCase();
    const protocol = parsed.protocol.toLowerCase() || 'https:';
    return `${protocol}//${host}${pathname}${search ? `?${search}` : ''}`;
  } catch {
    return trimmed
      .toLowerCase()
      .replace(/^https?:\/\/(www\.)?/, 'https://')
      .split('?')[0]
      .replace(/\/+$/, '');
  }
}

export const normalizeRecipeSourceUrl = normalizeSourceUrl;

/**
 * Computes a deterministic SHA-256 hex hash of the normalized recipe source URL,
 * or null if the URL is empty.
 */
export function hashSourceUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const normalized = normalizeSourceUrl(url);
  if (!normalized) return null;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

export const hashRecipeSourceUrl = hashSourceUrl;

/**
 * Sanitizes custom recipe image URLs before storing or returning them in sync payloads.
 * Only permits relative `/api/v1/media/custom/...` paths or `http(s)://` URLs.
 * Explicitly strips `data:` base64 strings so sync payloads are never bloated.
 */
export function sanitizeCustomImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^data:/i.test(trimmed)) return null;
  if (trimmed.startsWith('/api/v1/media/custom/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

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
  public static inMemoryTombstones = new Map<string, Map<string, RecipeTombstone>>();
  private static tombstonesTableEnsured = false;

  public static normalizeRecipeSourceUrl = normalizeRecipeSourceUrl;
  public static hashRecipeSourceUrl = hashRecipeSourceUrl;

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

    const primaryCustomImageUrl = sanitizeCustomImageUrl(
      primary.customImageUrl ?? primary?.nutrition?.__meta?.customImageUrl
    );
    const incomingCustomImageUrl = sanitizeCustomImageUrl(
      incoming.customImageUrl ?? incoming?.nutrition?.__meta?.customImageUrl
    );
    const primaryCustomThumbUrl = sanitizeCustomImageUrl(
      primary.customThumbUrl ?? primary?.nutrition?.__meta?.customThumbUrl
    );
    const incomingCustomThumbUrl = sanitizeCustomImageUrl(
      incoming.customThumbUrl ?? incoming?.nutrition?.__meta?.customThumbUrl
    );

    const mergedCustomImageUrl =
      incomingIsNewer && incoming.customImageUrl === null
        ? null
        : preferIncomingContent
          ? (incomingCustomImageUrl ?? primaryCustomImageUrl)
          : (primaryCustomImageUrl ?? incomingCustomImageUrl);
    const mergedCustomThumbUrl =
      incomingIsNewer && incoming.customThumbUrl === null
        ? null
        : preferIncomingContent
          ? (incomingCustomThumbUrl ?? primaryCustomThumbUrl)
          : (primaryCustomThumbUrl ?? incomingCustomThumbUrl);

    return {
      ...primary,
      title: preferIncomingContent ? (incoming.title || primary.title) : (primary.title || incoming.title),
      description: preferIncomingContent ? (incoming.description ?? primary.description) : (primary.description ?? incoming.description),
      sourceUrl: primary.sourceUrl || incoming.sourceUrl,
      category: (incoming.category && incoming.category !== 'כללי') ? incoming.category : (primary.category || incoming.category || 'כללי'),
      imageUrl: preferIncomingContent ? (incoming.imageUrl || primary.imageUrl) : (primary.imageUrl || incoming.imageUrl),
      customImageUrl: mergedCustomImageUrl,
      customThumbUrl: mergedCustomThumbUrl,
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
          customImageUrl: sanitizeCustomImageUrl(r.customImageUrl ?? r?.nutrition?.__meta?.customImageUrl),
          customThumbUrl: sanitizeCustomImageUrl(r.customThumbUrl ?? r?.nutrition?.__meta?.customThumbUrl),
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
  public static async checkUsageLimit(userId: string, preloadedEntitlement?: UserEntitlement): Promise<UsageStatus> {
    const db = getDb();
    const period = getJerusalemYearMonth();

    const entitlement = preloadedEntitlement ?? await EntitlementService.getEntitlement(userId);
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
  public static async pullRecipes(userId: string, preloadedTombstones?: RecipeTombstone[]): Promise<any[]> {
    const activeTombstones = preloadedTombstones ?? await this.getTombstones(userId);
    const db = getDb();
    if (!db) {
      const mem = [...(SyncService.inMemoryUserRecipes.get(userId) || [])].map((r) => ({
        ...r,
        customImageUrl: sanitizeCustomImageUrl(r?.customImageUrl ?? r?.nutrition?.__meta?.customImageUrl),
        customThumbUrl: sanitizeCustomImageUrl(r?.customThumbUrl ?? r?.nutrition?.__meta?.customThumbUrl),
      }));
      return activeTombstones.length > 0
        ? mem.filter((r) => !this.isRecipeTombstoned(r, activeTombstones))
        : mem;
    }

    try {
      const rows = await db.select().from(schema.recipes)
        .where(eq(schema.recipes.userId, userId))
        .orderBy(desc(schema.recipes.isPinned), desc(schema.recipes.createdAt));

      const mapped = rows.map((r) => {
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
          customImageUrl: sanitizeCustomImageUrl(meta.customImageUrl),
          customThumbUrl: sanitizeCustomImageUrl(meta.customThumbUrl),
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
      return activeTombstones.length > 0
        ? mapped.filter((r) => !this.isRecipeTombstoned(r, activeTombstones))
        : mapped;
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
            ...(sanitizeCustomImageUrl(merged.customImageUrl) ? { customImageUrl: sanitizeCustomImageUrl(merged.customImageUrl) } : {}),
            ...(sanitizeCustomImageUrl(merged.customThumbUrl) ? { customThumbUrl: sanitizeCustomImageUrl(merged.customThumbUrl) } : {}),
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

    let activeTombstones = await this.getTombstones(userId);
    if (activeTombstones.length > 0) {
      activeTombstones = await this.clearTombstonesForRestoredRecipes(userId, recipesList, activeTombstones);
    }
    const filteredRecipes = activeTombstones.length > 0
      ? recipesList.filter((r) => !this.isRecipeTombstoned(r, activeTombstones))
      : recipesList;

    if (filteredRecipes.length === 0) {
      return { savedCount: 0 };
    }

    const db = getDb();
    if (!db) {
      const existing = SyncService.inMemoryUserRecipes.get(userId) || [];
      const merged = this.deduplicateRecipes([...existing, ...filteredRecipes]);
      SyncService.inMemoryUserRecipes.set(userId, merged);
      return { savedCount: filteredRecipes.length };
    }

    const validRecipes = filteredRecipes.filter(r => r && r.title);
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
            customImageUrl: sanitizeCustomImageUrl(merged.customImageUrl),
            customThumbUrl: sanitizeCustomImageUrl(merged.customThumbUrl),
          };
          const mergedNutrition = {
            ...(merged.nutrition && typeof merged.nutrition === 'object' ? merged.nutrition : {}),
            __meta: mergedMeta,
          };

          const existingComparable = JSON.stringify({
            title: matched.title ?? null,
            description: matched.description ?? null,
            sourceUrl: matched.sourceUrl ?? null,
            category: matched.category ?? 'כללי',
            imageUrl: matched.imageUrl ?? null,
            servings: matched.servings ?? 4,
            prepTimeMinutes: matched.prepTimeMinutes ?? null,
            cookTimeMinutes: matched.cookTimeMinutes ?? null,
            totalTimeMinutes: matched.totalTimeMinutes ?? null,
            difficulty: matched.difficulty || 'קל',
            nutrition: matched.nutrition ?? null,
            ingredients: matched.ingredients ?? [],
            instructions: matched.instructions ?? [],
            tags: matched.tags ?? [],
            isBookmarked: Boolean(matched.isBookmarked),
            isPinned: Boolean(matched.isPinned),
            isArchived: Boolean(matched.isArchived),
          });
          const nextComparable = JSON.stringify({
            title: merged.title ?? null,
            description: merged.description ?? null,
            sourceUrl: cleanSourceUrl ?? null,
            category: merged.category ?? 'כללי',
            imageUrl: merged.imageUrl ?? null,
            servings: merged.servings ?? 4,
            prepTimeMinutes: merged.prepTimeMinutes ?? null,
            cookTimeMinutes: merged.cookTimeMinutes ?? null,
            totalTimeMinutes: merged.totalTimeMinutes ?? null,
            difficulty: merged.difficulty || 'קל',
            nutrition: mergedNutrition ?? null,
            ingredients: merged.ingredients ?? [],
            instructions: merged.instructions ?? [],
            tags: merged.tags ?? [],
            isBookmarked: Boolean(merged.isBookmarked),
            isPinned: Boolean(merged.isPinned),
            isArchived: Boolean(merged.isArchived),
          });

          if (existingComparable !== nextComparable) {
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
            saved++;
          }

          // Update in-memory references so later items in this batch see merged values
          Object.assign(matched, merged, { sourceUrl: cleanSourceUrl });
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
                customImageUrl: sanitizeCustomImageUrl(r.customImageUrl),
                customThumbUrl: sanitizeCustomImageUrl(r.customThumbUrl),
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
   * Ensures the durable `recipe_tombstones` table and indexes exist in Postgres
   * without requiring a manual migration step.
   */
  public static async ensureRecipeTombstonesTable(): Promise<void> {
    if (SyncService.tombstonesTableEnsured) return;
    await ensureRecipeTombstonesTable();
    SyncService.tombstonesTableEnsured = true;
  }

  /**
   * Returns all active deletion tombstones for a user.
   */
  public static async getTombstones(userId: string): Promise<RecipeTombstone[]> {
    const db = getDb();
    if (!db) {
      const map = SyncService.inMemoryTombstones.get(userId);
      return map
        ? Array.from(map.values()).map((t) => ({ ...t, id: t.recipeId }))
        : [];
    }

    try {
      await this.ensureRecipeTombstonesTable();
      const rows = await db
        .select()
        .from(schema.recipeTombstones)
        .where(eq(schema.recipeTombstones.userId, userId));
      return rows.map((r) => ({
        id: r.recipeId,
        recipeId: r.recipeId,
        sourceUrlHash: r.sourceUrlHash || null,
        deletedAt: r.deletedAt.toISOString(),
      }));
    } catch (err) {
      console.error('[SYNC] Failed to load tombstones from Neon DB:', err);
      const map = SyncService.inMemoryTombstones.get(userId);
      return map
        ? Array.from(map.values()).map((t) => ({ ...t, id: t.recipeId }))
        : [];
    }
  }

  /**
   * Alias returning `{ id, recipeId, deletedAt, sourceUrlHash }` for API consumers.
   */
  public static async getUserTombstones(
    userId: string
  ): Promise<Array<{ id: string; recipeId: string; deletedAt: string; sourceUrlHash: string | null }>> {
    const list = await this.getTombstones(userId);
    return list.map((t) => ({
      id: t.recipeId,
      recipeId: t.recipeId,
      deletedAt: t.deletedAt,
      sourceUrlHash: t.sourceUrlHash ?? null,
    }));
  }

  /**
   * Explicitly restores a tombstoned recipe (e.g., user clicked Undo or Restore),
   * clearing any tombstone matching `recipeId` or `sourceUrl`'s hash.
   */
  public static async restoreTombstonedRecipe(
    userId: string,
    recipeId: string,
    sourceUrl?: string | null
  ): Promise<{ restored: boolean }> {
    const cleanId = String(recipeId || '').trim();
    const urlHash = sourceUrl ? hashSourceUrl(sourceUrl) : null;
    if (!cleanId && !urlHash) {
      return { restored: false };
    }

    const db = getDb();
    if (!db) {
      const map = SyncService.inMemoryTombstones.get(userId);
      if (!map || map.size === 0) return { restored: false };
      let removed = false;
      if (cleanId && map.delete(cleanId)) {
        removed = true;
      }
      if (urlHash) {
        for (const [key, t] of Array.from(map.entries())) {
          if (t.sourceUrlHash && t.sourceUrlHash === urlHash) {
            map.delete(key);
            removed = true;
          }
        }
      }
      return { restored: removed };
    }

    try {
      await this.ensureRecipeTombstonesTable();
      const conditions = [];
      if (cleanId) {
        conditions.push(eq(schema.recipeTombstones.recipeId, cleanId));
      }
      if (urlHash) {
        conditions.push(eq(schema.recipeTombstones.sourceUrlHash, urlHash));
      }
      const matchClause = conditions.length > 1 ? or(...conditions) : conditions[0];
      const deletedRows = await db
        .delete(schema.recipeTombstones)
        .where(and(eq(schema.recipeTombstones.userId, userId), matchClause))
        .returning({ id: schema.recipeTombstones.id });
      return { restored: deletedRows.length > 0 };
    } catch (err) {
      console.error('[SYNC] Failed to restore tombstoned recipe in Neon DB:', err);
      return { restored: false };
    }
  }

  /**
   * Filters `recipes` against `tombstones` using the conflict rule:
   * - Delete wins over a stale copy (matching `id` OR `sourceUrlHash`)
   *   UNLESS `recipe.explicitlyRestored === true && Date.parse(recipe.updatedAt) > Date.parse(tombstone.deletedAt)`.
   * - If explicitly restored & edited after deletion, clears that tombstone so it persists.
   */
  public static async filterRecipesByTombstones(
    userId: string,
    recipes: any[],
    tombstones?: RecipeTombstone[]
  ): Promise<any[]> {
    if (!Array.isArray(recipes) || recipes.length === 0) {
      return [];
    }
    let activeTombstones = tombstones ?? (await this.getTombstones(userId));
    if (activeTombstones.length === 0) {
      return recipes;
    }
    activeTombstones = await this.clearTombstonesForRestoredRecipes(userId, recipes, activeTombstones);
    if (activeTombstones.length === 0) {
      return recipes;
    }
    return recipes.filter((r) => !this.isRecipeTombstoned(r, activeTombstones));
  }

  /**
   * Records client-originated tombstones and removes matching recipes unless explicitly restored after deletion.
   */
  public static async recordTombstones(
    userId: string,
    tombstones: Array<
      | string
      | {
          recipeId?: string;
          id?: string;
          sourceUrl?: string | null;
          sourceUrlHash?: string | null;
          deletedAt?: string | Date;
        }
    >
  ): Promise<RecipeTombstone[]> {
    if (!Array.isArray(tombstones) || tombstones.length === 0) {
      return await this.getTombstones(userId);
    }
    const normalizedInput = tombstones
      .map((t) => (typeof t === 'string' ? { recipeId: t } : t))
      .filter((t) => Boolean(t && (t.recipeId || t.id)));

    // Enrich missing sourceUrlHash from existing stored recipes before deleting them
    const existingRecipes = await this.pullRecipes(userId);
    const byId = new Map<string, any>(existingRecipes.map((r) => [r.id, r]));
    const enriched = normalizedInput.map((t) => {
      const rid = String(t.recipeId || t.id || '').trim();
      const existing = byId.get(rid);
      const sourceUrl = t.sourceUrl ?? existing?.sourceUrl ?? null;
      return {
        ...t,
        recipeId: rid,
        sourceUrl,
        sourceUrlHash: t.sourceUrlHash ?? (sourceUrl ? hashSourceUrl(sourceUrl) : null),
      };
    });

    return await this.mergeTombstones(userId, enriched);
  }

  /**
   * Checks whether a recipe is suppressed by any active tombstone.
   * A recipe is NOT tombstoned if `explicitlyRestored === true` AND its
   * `updatedAt` timestamp is strictly newer than the matching tombstone's `deletedAt`.
   */
  public static isRecipeTombstoned(recipe: any, tombstones: RecipeTombstone[]): boolean {
    if (!recipe || !Array.isArray(tombstones) || tombstones.length === 0) {
      return false;
    }

    const recipeId = typeof recipe.id === 'string' ? recipe.id.trim() : '';
    const sourceUrlHash = recipe.sourceUrl ? hashRecipeSourceUrl(recipe.sourceUrl) : null;
    const isExplicitlyRestored = Boolean(
      recipe.explicitlyRestored || recipe?.nutrition?.__meta?.explicitlyRestored
    );
    const updatedAtMs = recipe.updatedAt ? new Date(recipe.updatedAt).getTime() : 0;

    for (const t of tombstones) {
      if (!t) continue;
      const matchesId = Boolean(recipeId && t.recipeId === recipeId);
      const matchesUrl = Boolean(sourceUrlHash && t.sourceUrlHash && sourceUrlHash === t.sourceUrlHash);
      if (!matchesId && !matchesUrl) continue;

      const deletedAtMs = t.deletedAt ? new Date(t.deletedAt).getTime() : 0;
      const restoredAfterDelete =
        isExplicitlyRestored &&
        !Number.isNaN(updatedAtMs) &&
        !Number.isNaN(deletedAtMs) &&
        updatedAtMs > deletedAtMs;

      if (!restoredAfterDelete) {
        return true;
      }
    }

    return false;
  }

  /**
   * Clears matching tombstones for recipes that were explicitly restored
   * (`explicitlyRestored === true` with `updatedAt > deletedAt`) so they remain
   * in the user's library on subsequent syncs.
   */
  public static async clearTombstonesForRestoredRecipes(
    userId: string,
    recipes: any[],
    currentTombstones?: RecipeTombstone[]
  ): Promise<RecipeTombstone[]> {
    const tombstones = currentTombstones ?? (await this.getTombstones(userId));
    if (!Array.isArray(recipes) || recipes.length === 0 || tombstones.length === 0) {
      return tombstones;
    }

    const recipeIdsToClear = new Set<string>();
    for (const recipe of recipes) {
      if (!recipe) continue;
      const isExplicitlyRestored = Boolean(
        recipe.explicitlyRestored || recipe?.nutrition?.__meta?.explicitlyRestored
      );
      if (!isExplicitlyRestored) continue;

      const updatedAtMs = recipe.updatedAt ? new Date(recipe.updatedAt).getTime() : 0;
      if (Number.isNaN(updatedAtMs)) continue;

      const recipeId = typeof recipe.id === 'string' ? recipe.id.trim() : '';
      const sourceUrlHash = recipe.sourceUrl ? hashRecipeSourceUrl(recipe.sourceUrl) : null;

      for (const t of tombstones) {
        const matchesId = Boolean(recipeId && t.recipeId === recipeId);
        const matchesUrl = Boolean(sourceUrlHash && t.sourceUrlHash && sourceUrlHash === t.sourceUrlHash);
        if (!matchesId && !matchesUrl) continue;

        const deletedAtMs = t.deletedAt ? new Date(t.deletedAt).getTime() : 0;
        if (!Number.isNaN(deletedAtMs) && updatedAtMs > deletedAtMs) {
          recipeIdsToClear.add(t.recipeId);
        }
      }
    }

    if (recipeIdsToClear.size === 0) {
      return tombstones;
    }

    const db = getDb();
    if (!db) {
      const map = SyncService.inMemoryTombstones.get(userId);
      if (map) {
        for (const id of recipeIdsToClear) {
          map.delete(id);
        }
      }
    } else {
      try {
        await this.ensureRecipeTombstonesTable();
        await db
          .delete(schema.recipeTombstones)
          .where(
            and(
              eq(schema.recipeTombstones.userId, userId),
              inArray(schema.recipeTombstones.recipeId, Array.from(recipeIdsToClear))
            )
          );
      } catch (err) {
        console.error('[SYNC] Failed to clear restored tombstones in Neon DB:', err);
      }
    }

    return tombstones.filter((t) => !recipeIdsToClear.has(t.recipeId));
  }

  /**
   * Upserts incoming tombstones (keeping the latest `deletedAt` per `recipeId`)
   * and purges any matching recipes from storage unless explicitly restored after `deletedAt`.
   */
  public static async mergeTombstones(
    userId: string,
    incomingTombstones: Array<{
      recipeId?: string;
      id?: string;
      sourceUrl?: string | null;
      sourceUrlHash?: string | null;
      deletedAt?: string | Date;
    }>
  ): Promise<RecipeTombstone[]> {
    const normalized: RecipeTombstone[] = [];
    if (Array.isArray(incomingTombstones)) {
      for (const raw of incomingTombstones) {
        if (!raw) continue;
        const recipeId = String(raw.recipeId || raw.id || '').trim();
        if (!recipeId) continue;

        let sourceUrlHash = typeof raw.sourceUrlHash === 'string' && raw.sourceUrlHash.trim()
          ? raw.sourceUrlHash.trim()
          : null;
        if (!sourceUrlHash && typeof raw.sourceUrl === 'string' && raw.sourceUrl.trim()) {
          sourceUrlHash = hashRecipeSourceUrl(raw.sourceUrl);
        }

        const parsedDate = raw.deletedAt ? new Date(raw.deletedAt) : new Date();
        const deletedAt = Number.isNaN(parsedDate.getTime())
          ? new Date().toISOString()
          : parsedDate.toISOString();

        normalized.push({ recipeId, sourceUrlHash, deletedAt });
      }
    }

    const db = getDb();
    if (!db) {
      let map = SyncService.inMemoryTombstones.get(userId);
      if (!map) {
        map = new Map<string, RecipeTombstone>();
        SyncService.inMemoryTombstones.set(userId, map);
      }

      for (const item of normalized) {
        const existing = map.get(item.recipeId);
        if (!existing) {
          map.set(item.recipeId, item);
        } else {
          const existingMs = new Date(existing.deletedAt).getTime();
          const incomingMs = new Date(item.deletedAt).getTime();
          const latestDeletedAt = incomingMs >= existingMs ? item.deletedAt : existing.deletedAt;
          map.set(item.recipeId, {
            recipeId: item.recipeId,
            sourceUrlHash: item.sourceUrlHash || existing.sourceUrlHash || null,
            deletedAt: latestDeletedAt,
          });
        }
      }

      const allTombstones = Array.from(map.values()).map((t) => ({ ...t, id: t.recipeId }));
      if (allTombstones.length > 0) {
        const existingRecipes = SyncService.inMemoryUserRecipes.get(userId) || [];
        const remainingRecipes = existingRecipes.filter(
          (r) => !this.isRecipeTombstoned(r, allTombstones)
        );
        if (remainingRecipes.length !== existingRecipes.length) {
          SyncService.inMemoryUserRecipes.set(userId, remainingRecipes);
        }
      }

      return allTombstones;
    }

    try {
      await this.ensureRecipeTombstonesTable();
      if (normalized.length > 0) {
        await EntitlementService.ensureUserExists(userId);
      }

      for (const item of normalized) {
        const deletedDate = new Date(item.deletedAt);
        const tombstoneRowId = `tmb_${userId}_${item.recipeId}`.slice(0, 128);
        await db
          .insert(schema.recipeTombstones)
          .values({
            id: tombstoneRowId,
            userId,
            recipeId: item.recipeId,
            sourceUrlHash: item.sourceUrlHash,
            deletedAt: deletedDate,
          })
          .onConflictDoUpdate({
            target: [schema.recipeTombstones.userId, schema.recipeTombstones.recipeId],
            set: {
              deletedAt: sql`GREATEST(${schema.recipeTombstones.deletedAt}, ${deletedDate})`,
              sourceUrlHash: sql`COALESCE(${item.sourceUrlHash}, ${schema.recipeTombstones.sourceUrlHash})`,
            },
          });
      }

      const allTombstones = await this.getTombstones(userId);
      if (allTombstones.length > 0) {
        const existingRows = await db
          .select({
            id: schema.recipes.id,
            sourceUrl: schema.recipes.sourceUrl,
            nutrition: schema.recipes.nutrition,
            updatedAt: schema.recipes.updatedAt,
          })
          .from(schema.recipes)
          .where(eq(schema.recipes.userId, userId));

        const idsToDelete = existingRows
          .filter((row) => this.isRecipeTombstoned(row, allTombstones))
          .map((row) => row.id);

        if (idsToDelete.length > 0) {
          await db
            .delete(schema.recipes)
            .where(and(eq(schema.recipes.userId, userId), inArray(schema.recipes.id, idsToDelete)));
        }
      }

      return allTombstones;
    } catch (err) {
      console.error('[SYNC] Failed to merge tombstones in Neon DB:', err);
      return await this.getTombstones(userId);
    }
  }

  /**
   * Deletes a synced recipe from a user's book, records a durable tombstone
   * (including its normalized `sourceUrlHash`), immediately revokes any active
   * single-recipe share link referencing that recipe (leaving book snapshots and
   * recipient saved copies intact per deletion policy), and removes the recipe ID
   * from every personal cloud collection owned by the user.
   */
  public static async deleteUserRecipe(
    userId: string,
    recipeId: string,
    opts?: { sourceUrl?: string | null; deletedAt?: string | Date }
  ): Promise<{ deleted: boolean; revokedShares: number; cleanedCollections: number; tombstone: RecipeTombstone }> {
    const db = getDb();
    let deleted = false;
    let sourceUrl: string | null = opts?.sourceUrl ?? null;

    if (!db) {
      const existing = SyncService.inMemoryUserRecipes.get(userId) || [];
      const found = existing.find((r) => r.id === recipeId);
      if (!sourceUrl && found?.sourceUrl) {
        sourceUrl = found.sourceUrl;
      }
      const next = existing.filter((r) => r.id !== recipeId);
      deleted = next.length < existing.length;
      SyncService.inMemoryUserRecipes.set(userId, next);
    } else {
      if (!sourceUrl) {
        try {
          const rows = await db
            .select({ sourceUrl: schema.recipes.sourceUrl })
            .from(schema.recipes)
            .where(and(eq(schema.recipes.userId, userId), eq(schema.recipes.id, recipeId)))
            .limit(1);
          if (rows.length > 0 && rows[0].sourceUrl) {
            sourceUrl = rows[0].sourceUrl;
          }
        } catch (err) {
          console.error('[SYNC] Failed to look up sourceUrl before delete:', err);
        }
      }
      await db.delete(schema.recipes).where(and(eq(schema.recipes.userId, userId), eq(schema.recipes.id, recipeId)));
      deleted = true;
    }

    const sourceUrlHash = sourceUrl ? hashRecipeSourceUrl(sourceUrl) : null;
    const deletedAtIso = opts?.deletedAt
      ? (() => {
          const d = new Date(opts.deletedAt);
          return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
        })()
      : new Date().toISOString();

    const tombstone: RecipeTombstone = {
      recipeId,
      sourceUrlHash,
      deletedAt: deletedAtIso,
    };

    await this.mergeTombstones(userId, [tombstone]);

    const revokedShares = await GrowthStoreService.revokeSharesForDeletedRecipe(userId, recipeId);
    const cleanedCollections = await CuratedCollectionsService.removeRecipeFromUserCollections(userId, recipeId);

    // Clean up any custom uploaded images for this recipe to prevent orphan blobs/files
    try {
      const customImageModulePath = './custom-image.service.js';
      const customImageMod = await import(customImageModulePath).catch(() => null);
      const CustomImageSvc = (customImageMod as any)?.CustomImageService;
      if (CustomImageSvc && typeof CustomImageSvc.deleteCustomImagesForRecipe === 'function') {
        await CustomImageSvc.deleteCustomImagesForRecipe(userId, recipeId);
      }
    } catch (err) {
      console.warn('[SYNC] Failed to clean up custom images for deleted recipe:', err);
    }

    return { deleted, revokedShares, cleanedCollections, tombstone };
  }
}

