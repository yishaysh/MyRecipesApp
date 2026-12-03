import crypto from 'node:crypto';
import { asc, eq, and } from 'drizzle-orm';
import { neon } from '@neondatabase/serverless';
import { getDb, schema } from '../db/index.js';
import { StructuredRecipeSchema } from '../shared/index.js';

export interface CuratedRecipeRecord {
  id: string;
  slug: string;
  recipePayload: any;
  coverImage?: string | null;
  collectionIds: string[];
  tags: string[];
  sortOrder: number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionRecord {
  id: string;
  slug: string;
  scope: 'curated' | 'user';
  ownerUserId?: string | null;
  starterKey?: string | null;
  name: string;
  subtitle?: string | null;
  description?: string | null;
  icon: string;
  coverImage?: string | null;
  colorGradient: string;
  sortOrder: number;
  published: boolean;
  recipeIds: string[];
  recipeCount?: number;
  createdAt: string;
  updatedAt: string;
}

export const STARTER_GROUP_KEYS = [
  'friday-meals',
  'weekly-desserts',
  'my-dear-wife',
  'quick-busy-day',
] as const;

export type StarterGroupKey = (typeof STARTER_GROUP_KEYS)[number];

export const STARTER_GROUP_DEFAULT_NAMES: Record<StarterGroupKey, string> = {
  'friday-meals': 'ארוחות שישי',
  'weekly-desserts': 'קינוחים של פעם בשבוע',
  'my-dear-wife': 'אשתי היקרה',
  'quick-busy-day': 'מהיר ליום עמוס',
};

const STARTER_KEY_BY_NORMALIZED_NAME = new Map<string, StarterGroupKey>(
  (Object.entries(STARTER_GROUP_DEFAULT_NAMES) as Array<[StarterGroupKey, string]>).map(
    ([key, defaultName]) => [defaultName.trim().toLowerCase(), key]
  )
);

export function isValidStarterGroupKey(value: unknown): value is StarterGroupKey {
  return typeof value === 'string' && (STARTER_GROUP_KEYS as readonly string[]).includes(value.trim());
}

export function normalizeStarterKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 64);
  return trimmed.length > 0 ? trimmed : null;
}

export function resolveStarterKeyFromDefaultName(name: unknown): StarterGroupKey | null {
  if (typeof name !== 'string') return null;
  const norm = name.trim().toLowerCase();
  if (!norm) return null;
  return STARTER_KEY_BY_NORMALIZED_NAME.get(norm) || null;
}

/**
 * Determines whether a collection is an unmodified starter group eligible for deduplication.
 * Only groups whose current name still matches one of the 4 exact default Hebrew starter names
 * are treated as starter groups; renamed starter groups and user-created groups return null.
 */
export function getEffectiveStarterKeyForDedup(col: Pick<CollectionRecord, 'scope' | 'name' | 'starterKey'>): StarterGroupKey | null {
  if (col.scope !== 'user') return null;
  const keyFromName = resolveStarterKeyFromDefaultName(col.name);
  if (!keyFromName) return null;
  if (col.starterKey && isValidStarterGroupKey(col.starterKey)) {
    return col.starterKey === keyFromName ? col.starterKey : null;
  }
  return keyFromName;
}

export interface StarterDedupResult {
  collections: CollectionRecord[];
  found: number;
  merged: number;
  removed: number;
  removedIds: string[];
  keptIds: string[];
  updatedCollections: CollectionRecord[];
}

function parseTimestampMs(iso: string | undefined): number {
  if (!iso) return Number.MAX_SAFE_INTEGER;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
}

/**
 * Pure, idempotent deduplication helper for user starter groups.
 * - Identifies starter groups by starterKey or exact unmodified default Hebrew starter name.
 * - Never modifies or removes user-created groups or starter groups renamed by the user.
 * - Keeps ONE group per (ownerUserId, starterKey): prefers MOST recipes, breaking ties by OLDEST createdAt.
 * - Merges all unique recipeIds from duplicate groups into the kept group.
 */
export function deduplicateStarterGroups(inputCollections: CollectionRecord[]): StarterDedupResult {
  const buckets = new Map<string, { starterKey: StarterGroupKey; items: CollectionRecord[] }>();
  const nonStarterIds = new Set<string>();

  for (const col of inputCollections) {
    const effectiveKey = getEffectiveStarterKeyForDedup(col);
    if (!effectiveKey) {
      nonStarterIds.add(col.id);
      continue;
    }
    const bucketKey = `${col.ownerUserId || ''}::${effectiveKey}`;
    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.items.push(col);
    } else {
      buckets.set(bucketKey, { starterKey: effectiveKey, items: [col] });
    }
  }

  let found = 0;
  let merged = 0;
  let removed = 0;
  const removedIds: string[] = [];
  const keptIds: string[] = [];
  const updatedById = new Map<string, CollectionRecord>();
  const removedSet = new Set<string>();

  for (const { starterKey, items } of buckets.values()) {
    if (items.length <= 1) {
      continue;
    }

    const sorted = [...items].sort((a, b) => {
      const countDiff = (Array.isArray(b.recipeIds) ? b.recipeIds.length : 0) - (Array.isArray(a.recipeIds) ? a.recipeIds.length : 0);
      if (countDiff !== 0) return countDiff;
      const timeDiff = parseTimestampMs(a.createdAt) - parseTimestampMs(b.createdAt);
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

    const winner = sorted[0];
    const losers = sorted.slice(1);

    const mergedRecipeIds: string[] = [];
    const seenRecipes = new Set<string>();
    for (const col of sorted) {
      const ids = Array.isArray(col.recipeIds) ? col.recipeIds : [];
      for (const rid of ids) {
        if (typeof rid === 'string' && rid.length > 0 && !seenRecipes.has(rid)) {
          seenRecipes.add(rid);
          mergedRecipeIds.push(rid);
        }
      }
    }

    const updatedWinner: CollectionRecord = {
      ...winner,
      starterKey,
      recipeIds: mergedRecipeIds,
      updatedAt: new Date().toISOString(),
    };

    updatedById.set(winner.id, updatedWinner);
    keptIds.push(winner.id);
    merged += 1;
    found += losers.length;
    removed += losers.length;
    for (const loser of losers) {
      removedSet.add(loser.id);
      removedIds.push(loser.id);
    }
  }

  const nextCollections: CollectionRecord[] = [];
  for (const col of inputCollections) {
    if (removedSet.has(col.id)) continue;
    if (updatedById.has(col.id)) {
      nextCollections.push(updatedById.get(col.id)!);
    } else {
      nextCollections.push(col);
    }
  }

  return {
    collections: nextCollections,
    found,
    merged,
    removed,
    removedIds,
    keptIds,
    updatedCollections: Array.from(updatedById.values()),
  };
}

export interface CuratedOwnerSettings {
  ownerName: string;
  ownerLogoText: string;
  ownerBadgeEmoji: string;
  updatedAt: string;
}

export interface UserPreferencesRecord {
  userId: string;
  viewMode: 'collections' | 'grid';
  onboardingCompleted: boolean;
  onboardingStep: number;
  autoGroupSuggestionsEnabled: boolean;
  dismissedGroupSuggestions: string[];
  movedOutGroupSignals: Record<string, string[]>;
  updatedAt: string;
}

export const EARTHY_GROUP_GRADIENTS = [
  'linear-gradient(135deg, #5E7259 0%, #4A5D46 100%)', // Sage
  'linear-gradient(135deg, #5C6342 0%, #484E33 100%)', // Olive
  'linear-gradient(135deg, #8F5442 0%, #754233 100%)', // Dusty Terracotta
  'linear-gradient(135deg, #6B5548 0%, #574439 100%)', // Warm Coffee / Sand
  'linear-gradient(135deg, #7D5E4F 0%, #654B3E 100%)', // Muted Clay
  'linear-gradient(135deg, #4E645D 0%, #3E504A 100%)', // Soft Slate-Green
  'linear-gradient(135deg, #86575C 0%, #6E454A 100%)', // Dusty Rose
  'linear-gradient(135deg, #7C6438 0%, #64502B 100%)', // Muted Ochre
] as const;

export const DEFAULT_EARTHY_GROUP_GRADIENT = EARTHY_GROUP_GRADIENTS[0];

const EARTHY_GRADIENT_BY_LOWER = new Map<string, string>(
  EARTHY_GROUP_GRADIENTS.map((g) => [g.toLowerCase(), g])
);

export const SEEDED_CURATED_COLLECTIONS: Array<{
  id: string;
  slug: string;
  name: string;
  subtitle: string;
  icon: string;
  colorGradient: string;
  sortOrder: number;
}> = [
  {
    id: 'col_seed_dear_wife',
    slug: 'dear-wife',
    name: 'אשתי היקרה',
    subtitle: 'בריאות במקסימום',
    icon: '💚',
    colorGradient: EARTHY_GROUP_GRADIENTS[0],
    sortOrder: 1,
  },
  {
    id: 'col_seed_for_my_wife',
    slug: 'my-recipes-for-wife',
    name: 'המתכונים שלי לאשתי',
    subtitle: 'אהבה בכל ביס',
    icon: '❤️',
    colorGradient: EARTHY_GROUP_GRADIENTS[6],
    sortOrder: 2,
  },
  {
    id: 'col_seed_home_soul',
    slug: 'home-soul-food',
    name: 'מתכוני רוח ביתי',
    subtitle: 'כמו אצל סבתא, רק יותר טוב',
    icon: '🍲',
    colorGradient: EARTHY_GROUP_GRADIENTS[2],
    sortOrder: 3,
  },
  {
    id: 'col_seed_shabbat',
    slug: 'shabbat-table',
    name: 'כמה טוב שהגיע שבת',
    subtitle: 'שולחן שבת שאי אפשר לפספס',
    icon: '🕯️',
    colorGradient: EARTHY_GROUP_GRADIENTS[7],
    sortOrder: 4,
  },
  {
    id: 'col_seed_happy_kids',
    slug: 'happy-kids',
    name: 'ילדים מרוצים',
    subtitle: 'מנות שנעלמות מהצלחת',
    icon: '😋',
    colorGradient: EARTHY_GROUP_GRADIENTS[4],
    sortOrder: 5,
  },
  {
    id: 'col_seed_20min_dinner',
    slug: 'dinner-20-min',
    name: 'ארוחת ערב ב-20 דקות',
    subtitle: 'מהיר, פשוט, בלי ויתורים',
    icon: '⚡',
    colorGradient: EARTHY_GROUP_GRADIENTS[5],
    sortOrder: 6,
  },
  {
    id: 'col_seed_late_night',
    slug: 'after-kids-sleep',
    name: 'בלילה אחרי שהילדים נרדמו',
    subtitle: 'קינוחים וקטנים לנשמה',
    icon: '🌙',
    colorGradient: EARTHY_GROUP_GRADIENTS[3],
    sortOrder: 7,
  },
  {
    id: 'col_seed_fire_grill',
    slug: 'fire-and-smoke',
    name: 'האש בוערת',
    subtitle: 'על האש, בגריל ובעשן',
    icon: '🔥',
    colorGradient: EARTHY_GROUP_GRADIENTS[2],
    sortOrder: 8,
  },
  {
    id: 'col_seed_home_bakery',
    slug: 'home-bakery',
    name: 'מאפייה ביתית',
    subtitle: 'בצק, התפחה וריח של לחם',
    icon: '🥖',
    colorGradient: EARTHY_GROUP_GRADIENTS[7],
    sortOrder: 9,
  },
  {
    id: 'col_seed_impressive_guests',
    slug: 'impressive-guests',
    name: 'לאורחים מרשימים',
    subtitle: 'שמרגישים כמו מסעדה',
    icon: '✨',
    colorGradient: EARTHY_GROUP_GRADIENTS[5],
    sortOrder: 10,
  },
  {
    id: 'col_seed_light_green',
    slug: 'light-and-green',
    name: 'קלילים וירוקים',
    subtitle: 'קל, רענן ובריא',
    icon: '🥗',
    colorGradient: EARTHY_GROUP_GRADIENTS[1],
    sortOrder: 11,
  },
];

const SEEDED_GRADIENT_BY_KEY = new Map<string, string>(
  SEEDED_CURATED_COLLECTIONS.flatMap((item) => [
    [item.id.toLowerCase(), item.colorGradient],
    [item.slug.toLowerCase(), item.colorGradient],
  ])
);

/**
 * Deterministically maps any group/collection gradient to the curated Sage & Cream
 * muted earthy palette (>= 4.5:1 contrast with white text), preserving valid earthy
 * gradients and replacing legacy saturated or low-contrast gradients at read/render time.
 */
export function normalizeEarthyGroupGradient(
  idOrSlug: string | null | undefined,
  existingGradient?: string | null
): string {
  if (typeof existingGradient === 'string') {
    const trimmed = existingGradient.trim();
    if (trimmed) {
      const canonical = EARTHY_GRADIENT_BY_LOWER.get(trimmed.toLowerCase());
      if (canonical) return canonical;
    }
  }

  const key = String(idOrSlug || '').trim().toLowerCase();
  if (!key) return DEFAULT_EARTHY_GROUP_GRADIENT;

  const seeded = SEEDED_GRADIENT_BY_KEY.get(key);
  if (seeded) return seeded;

  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return EARTHY_GROUP_GRADIENTS[(hash >>> 0) % EARTHY_GROUP_GRADIENTS.length];
}

export function makeSlug(input: string, fallbackPrefix = 'item'): string {
  const cleaned = String(input || '')
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9\u0590-\u05ff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  if (cleaned.length >= 2) return cleaned;
  return `${fallbackPrefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export class CuratedCollectionsService {
  private static memCuratedRecipes = new Map<string, CuratedRecipeRecord>();
  private static memCollections = new Map<string, CollectionRecord>();
  private static memSettings: CuratedOwnerSettings = {
    ownerName: 'מהמטבח של הבעלים',
    ownerLogoText: 'מהמטבח של הבעלים',
    ownerBadgeEmoji: '👨‍🍳',
    updatedAt: new Date().toISOString(),
  };
  private static memUserPrefs = new Map<string, UserPreferencesRecord>();
  private static starterUpsertLocks = new Map<string, Promise<unknown>>();
  private static tablesEnsured = false;
  private static ensurePromise: Promise<void> | null = null;
  private static seededOnce = false;

  public static resetForTests(): void {
    this.memCuratedRecipes.clear();
    this.memCollections.clear();
    this.memUserPrefs.clear();
    this.starterUpsertLocks.clear();
    this.ensurePromise = null;
    this.memSettings = {
      ownerName: 'מהמטבח של הבעלים',
      ownerLogoText: 'מהמטבח של הבעלים',
      ownerBadgeEmoji: '👨‍🍳',
      updatedAt: new Date().toISOString(),
    };
    this.seededOnce = false;
  }

  /**
   * Test-only helper to seed raw collections (including legacy duplicate starter rows)
   * directly into the in-memory store without passing through the concurrency guard.
   */
  public static insertRawCollectionForTests(record: CollectionRecord): void {
    this.memCollections.set(record.id, { ...record, recipeIds: [...(record.recipeIds || [])] });
  }

  /**
   * Idempotently ensures the v2.1.0 tables exist in Neon DB so production deployments
   * work immediately with zero manual migration blockers.
   * Deduplicates concurrent cold-start calls with a single shared in-flight promise.
   */
  public static async ensureTables(): Promise<void> {
    if (this.tablesEnsured) return;
    const conn = process.env.DATABASE_URL;
    if (!conn) {
      this.tablesEnsured = true;
      return;
    }
    if (!this.ensurePromise) {
      this.ensurePromise = (async () => {
        try {
          const sql = neon(conn);
          await sql`
            CREATE TABLE IF NOT EXISTS curated_recipes (
              id VARCHAR(128) PRIMARY KEY,
              slug VARCHAR(255) NOT NULL UNIQUE,
              recipe_payload JSONB NOT NULL,
              cover_image TEXT,
              collection_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
              tags JSONB NOT NULL DEFAULT '[]'::jsonb,
              sort_order INTEGER NOT NULL DEFAULT 0,
              published BOOLEAN NOT NULL DEFAULT FALSE,
              created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
          `;
          await sql`
            CREATE TABLE IF NOT EXISTS collections (
              id VARCHAR(128) PRIMARY KEY,
              slug VARCHAR(255) NOT NULL UNIQUE,
              scope VARCHAR(32) NOT NULL DEFAULT 'curated',
              owner_user_id VARCHAR(128),
              name VARCHAR(120) NOT NULL,
              subtitle VARCHAR(80),
              description TEXT,
              icon VARCHAR(64) NOT NULL DEFAULT '🍽️',
              cover_image TEXT,
              color_gradient VARCHAR(160) NOT NULL DEFAULT 'linear-gradient(135deg, #5E7259 0%, #4A5D46 100%)',
              sort_order INTEGER NOT NULL DEFAULT 0,
              published BOOLEAN NOT NULL DEFAULT FALSE,
              recipe_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
              created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
          `;
          await sql`
            ALTER TABLE collections
            ADD COLUMN IF NOT EXISTS starter_key TEXT
          `;
          await sql`
            CREATE UNIQUE INDEX IF NOT EXISTS collections_owner_starter_key_unique_idx
            ON collections (owner_user_id, starter_key)
            WHERE scope = 'user' AND owner_user_id IS NOT NULL AND starter_key IS NOT NULL
          `;
          await sql`
            CREATE TABLE IF NOT EXISTS curated_settings (
              id VARCHAR(64) PRIMARY KEY,
              owner_name VARCHAR(120) NOT NULL DEFAULT 'מהמטבח של הבעלים',
              owner_logo_text VARCHAR(120) NOT NULL DEFAULT 'מהמטבח של הבעלים',
              owner_badge_emoji VARCHAR(16) NOT NULL DEFAULT '👨‍🍳',
              updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
          `;
          await sql`
            CREATE TABLE IF NOT EXISTS user_preferences (
              user_id VARCHAR(128) PRIMARY KEY,
              view_mode VARCHAR(24) NOT NULL DEFAULT 'collections',
              onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
              onboarding_step INTEGER NOT NULL DEFAULT 0,
              updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
          `;
          await sql`
            ALTER TABLE user_preferences
            ADD COLUMN IF NOT EXISTS auto_group_suggestions_enabled BOOLEAN NOT NULL DEFAULT TRUE
          `;
          await sql`
            ALTER TABLE user_preferences
            ADD COLUMN IF NOT EXISTS dismissed_group_suggestions JSONB NOT NULL DEFAULT '[]'::jsonb
          `;
          await sql`
            ALTER TABLE user_preferences
            ADD COLUMN IF NOT EXISTS moved_out_group_signals JSONB NOT NULL DEFAULT '{}'::jsonb
          `;
          this.tablesEnsured = true;
        } catch (err: any) {
          console.warn('[CURATED] ensureTables warning:', err?.message || err);
        } finally {
          this.ensurePromise = null;
        }
      })();
    }
    await this.ensurePromise;
  }

  /**
   * Idempotently seeds the 11 curated collections (published=false by default so owner reviews first).
   */
  public static async seedCuratedCollections(): Promise<{ inserted: number; total: number }> {
    await this.ensureTables();
    const db = getDb();
    const nowIso = new Date().toISOString();
    let inserted = 0;

    if (!db) {
      for (const item of SEEDED_CURATED_COLLECTIONS) {
        if (!this.memCollections.has(item.id)) {
          this.memCollections.set(item.id, {
            id: item.id,
            slug: item.slug,
            scope: 'curated',
            ownerUserId: null,
            name: item.name,
            subtitle: item.subtitle,
            description: null,
            icon: item.icon,
            coverImage: null,
            colorGradient: item.colorGradient,
            sortOrder: item.sortOrder,
            published: false,
            recipeIds: [],
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          inserted++;
        }
      }
      this.seededOnce = true;
      return { inserted, total: SEEDED_CURATED_COLLECTIONS.length };
    }

    for (const item of SEEDED_CURATED_COLLECTIONS) {
      try {
        const existing = await db.select().from(schema.collections).where(eq(schema.collections.slug, item.slug)).limit(1);
        if (existing.length === 0) {
          await db.insert(schema.collections).values({
            id: item.id,
            slug: item.slug,
            scope: 'curated',
            ownerUserId: null,
            name: item.name,
            subtitle: item.subtitle,
            description: null,
            icon: item.icon,
            coverImage: null,
            colorGradient: item.colorGradient,
            sortOrder: item.sortOrder,
            published: false,
            recipeIds: [],
          }).onConflictDoNothing();
          inserted++;
        }
      } catch (err: any) {
        console.warn(`[CURATED] Seed warning for ${item.slug}:`, err?.message || err);
      }
    }
    this.seededOnce = true;
    return { inserted, total: SEEDED_CURATED_COLLECTIONS.length };
  }

  private static async ensureSeeded(): Promise<void> {
    if (!this.seededOnce) {
      await this.seedCuratedCollections();
    }
  }

  // =========================================================================
  // OWNER BRANDING SETTINGS
  // =========================================================================
  public static async getOwnerSettings(): Promise<CuratedOwnerSettings> {
    await this.ensureTables();
    const db = getDb();
    if (!db) return { ...this.memSettings };
    try {
      const rows = await db.select().from(schema.curatedSettings).where(eq(schema.curatedSettings.id, 'default')).limit(1);
      if (rows.length > 0) {
        return {
          ownerName: rows[0].ownerName,
          ownerLogoText: rows[0].ownerLogoText,
          ownerBadgeEmoji: rows[0].ownerBadgeEmoji,
          updatedAt: rows[0].updatedAt.toISOString(),
        };
      }
    } catch {}
    return { ...this.memSettings };
  }

  public static async updateOwnerSettings(patch: Partial<CuratedOwnerSettings>): Promise<CuratedOwnerSettings> {
    await this.ensureTables();
    const current = await this.getOwnerSettings();
    const next: CuratedOwnerSettings = {
      ownerName: typeof patch.ownerName === 'string' && patch.ownerName.trim() ? patch.ownerName.trim().slice(0, 120) : current.ownerName,
      ownerLogoText: typeof patch.ownerLogoText === 'string' && patch.ownerLogoText.trim() ? patch.ownerLogoText.trim().slice(0, 120) : current.ownerLogoText,
      ownerBadgeEmoji: typeof patch.ownerBadgeEmoji === 'string' && patch.ownerBadgeEmoji.trim() ? patch.ownerBadgeEmoji.trim().slice(0, 16) : current.ownerBadgeEmoji,
      updatedAt: new Date().toISOString(),
    };
    this.memSettings = next;
    const db = getDb();
    if (db) {
      await db.insert(schema.curatedSettings).values({
        id: 'default',
        ownerName: next.ownerName,
        ownerLogoText: next.ownerLogoText,
        ownerBadgeEmoji: next.ownerBadgeEmoji,
        updatedAt: new Date(),
      }).onConflictDoUpdate({
        target: schema.curatedSettings.id,
        set: {
          ownerName: next.ownerName,
          ownerLogoText: next.ownerLogoText,
          ownerBadgeEmoji: next.ownerBadgeEmoji,
          updatedAt: new Date(),
        },
      });
    }
    return next;
  }

  // =========================================================================
  // CURATED RECIPES (CRUD, REORDER, PROMOTE, BULK IMPORT)
  // =========================================================================
  private static mapCuratedRow(row: any): CuratedRecipeRecord {
    return {
      id: row.id,
      slug: row.slug,
      recipePayload: row.recipePayload,
      coverImage: row.coverImage || row.recipePayload?.imageUrl || null,
      collectionIds: Array.isArray(row.collectionIds) ? row.collectionIds : [],
      tags: Array.isArray(row.tags) ? row.tags : (Array.isArray(row.recipePayload?.tags) ? row.recipePayload.tags : []),
      sortOrder: Number(row.sortOrder) || 0,
      published: Boolean(row.published),
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || new Date().toISOString()),
      updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || new Date().toISOString()),
    };
  }

  public static async listCuratedRecipes(opts: { publishedOnly?: boolean } = {}): Promise<CuratedRecipeRecord[]> {
    await this.ensureTables();
    const db = getDb();
    let list: CuratedRecipeRecord[];
    if (!db) {
      list = Array.from(this.memCuratedRecipes.values());
      if (opts.publishedOnly) list = list.filter((r) => r.published);
      return list.sort((a, b) => a.sortOrder - b.sortOrder || b.createdAt.localeCompare(a.createdAt));
    }
    const rows = opts.publishedOnly
      ? await db.select().from(schema.curatedRecipes).where(eq(schema.curatedRecipes.published, true)).orderBy(asc(schema.curatedRecipes.sortOrder))
      : await db.select().from(schema.curatedRecipes).orderBy(asc(schema.curatedRecipes.sortOrder));
    return rows.map((r) => this.mapCuratedRow(r));
  }

  public static async getCuratedRecipeBySlug(slug: string, publishedOnly = true): Promise<CuratedRecipeRecord | null> {
    await this.ensureTables();
    const db = getDb();
    if (!db) {
      const found = Array.from(this.memCuratedRecipes.values()).find((r) => r.slug === slug || r.id === slug);
      if (!found || (publishedOnly && !found.published)) return null;
      return found;
    }
    const rows = await db.select().from(schema.curatedRecipes).where(eq(schema.curatedRecipes.slug, slug)).limit(1);
    if (rows.length === 0) return null;
    const mapped = this.mapCuratedRow(rows[0]);
    if (publishedOnly && !mapped.published) return null;
    return mapped;
  }

  public static async createCuratedRecipe(input: {
    recipePayload: any;
    slug?: string;
    coverImage?: string | null;
    collectionIds?: string[];
    tags?: string[];
    sortOrder?: number;
    published?: boolean;
  }): Promise<CuratedRecipeRecord> {
    await this.ensureTables();
    const parsed = StructuredRecipeSchema.safeParse(input.recipePayload);
    if (!parsed.success) {
      throw new Error(`Invalid recipe payload: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    }
    const payload = parsed.data;
    const id = `cur_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const baseSlug = makeSlug(input.slug || payload.title, 'recipe');
    const existingAll = await this.listCuratedRecipes({ publishedOnly: false });
    const slugTaken = existingAll.some((r) => r.slug === baseSlug);
    const slug = slugTaken ? `${baseSlug}-${crypto.randomBytes(2).toString('hex')}` : baseSlug;
    const nowIso = new Date().toISOString();
    const record: CuratedRecipeRecord = {
      id,
      slug,
      recipePayload: { ...payload, id },
      coverImage: input.coverImage ?? payload.imageUrl ?? null,
      collectionIds: Array.isArray(input.collectionIds) ? Array.from(new Set(input.collectionIds)) : [],
      tags: Array.isArray(input.tags) ? Array.from(new Set(input.tags)) : (payload.tags || []),
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : existingAll.length + 1,
      published: Boolean(input.published),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const db = getDb();
    if (!db) {
      this.memCuratedRecipes.set(id, record);
      return record;
    }
    await db.insert(schema.curatedRecipes).values({
      id: record.id,
      slug: record.slug,
      recipePayload: record.recipePayload,
      coverImage: record.coverImage,
      collectionIds: record.collectionIds,
      tags: record.tags,
      sortOrder: record.sortOrder,
      published: record.published,
    });
    return record;
  }

  public static async updateCuratedRecipe(id: string, patch: Partial<{
    recipePayload: any;
    slug: string;
    coverImage: string | null;
    collectionIds: string[];
    tags: string[];
    sortOrder: number;
    published: boolean;
  }>): Promise<CuratedRecipeRecord | null> {
    await this.ensureTables();
    const db = getDb();
    const all = await this.listCuratedRecipes({ publishedOnly: false });
    const existing = all.find((r) => r.id === id);
    if (!existing) return null;

    let nextPayload = existing.recipePayload;
    if (patch.recipePayload) {
      const mergedPayload = { ...existing.recipePayload, ...patch.recipePayload, id: existing.id };
      const parsed = StructuredRecipeSchema.safeParse(mergedPayload);
      if (!parsed.success) {
        throw new Error(`Invalid recipe payload: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      }
      nextPayload = parsed.data;
    }

    const updated: CuratedRecipeRecord = {
      ...existing,
      slug: typeof patch.slug === 'string' && patch.slug.trim() ? makeSlug(patch.slug, 'recipe') : existing.slug,
      recipePayload: nextPayload,
      coverImage: patch.coverImage !== undefined ? patch.coverImage : (nextPayload.imageUrl ?? existing.coverImage),
      collectionIds: Array.isArray(patch.collectionIds) ? Array.from(new Set(patch.collectionIds)) : existing.collectionIds,
      tags: Array.isArray(patch.tags) ? Array.from(new Set(patch.tags)) : (nextPayload.tags || existing.tags),
      sortOrder: typeof patch.sortOrder === 'number' ? patch.sortOrder : existing.sortOrder,
      published: typeof patch.published === 'boolean' ? patch.published : existing.published,
      updatedAt: new Date().toISOString(),
    };

    if (!db) {
      this.memCuratedRecipes.set(id, updated);
      return updated;
    }
    await db.update(schema.curatedRecipes).set({
      slug: updated.slug,
      recipePayload: updated.recipePayload,
      coverImage: updated.coverImage,
      collectionIds: updated.collectionIds,
      tags: updated.tags,
      sortOrder: updated.sortOrder,
      published: updated.published,
      updatedAt: new Date(),
    }).where(eq(schema.curatedRecipes.id, id));
    return updated;
  }

  public static async deleteCuratedRecipe(id: string): Promise<boolean> {
    await this.ensureTables();
    const db = getDb();
    if (!db) {
      return this.memCuratedRecipes.delete(id);
    }
    await db.delete(schema.curatedRecipes).where(eq(schema.curatedRecipes.id, id));
    return true;
  }

  public static async reorderCuratedRecipes(orderedIds: string[]): Promise<void> {
    await this.ensureTables();
    const db = getDb();
    for (let i = 0; i < orderedIds.length; i++) {
      const id = orderedIds[i];
      if (!db) {
        const rec = this.memCuratedRecipes.get(id);
        if (rec) this.memCuratedRecipes.set(id, { ...rec, sortOrder: i + 1, updatedAt: new Date().toISOString() });
      } else {
        await db.update(schema.curatedRecipes).set({ sortOrder: i + 1, updatedAt: new Date() }).where(eq(schema.curatedRecipes.id, id));
      }
    }
  }

  public static async bulkImportCuratedRecipes(items: any[], dryRun = false): Promise<{
    validCount: number;
    errorCount: number;
    importedIds: string[];
    preview: Array<{ index: number; title: string; valid: boolean; error?: string }>;
  }> {
    const preview: Array<{ index: number; title: string; valid: boolean; error?: string }> = [];
    const validItems: any[] = [];

    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      const payload = raw?.recipePayload || raw;
      const parsed = StructuredRecipeSchema.safeParse(payload);
      if (!parsed.success) {
        preview.push({
          index: i + 1,
          title: String(payload?.title || `פריט #${i + 1}`),
          valid: false,
          error: parsed.error.issues.map((iss) => `${iss.path.join('.')}: ${iss.message}`).join('; '),
        });
      } else {
        preview.push({ index: i + 1, title: parsed.data.title, valid: true });
        validItems.push({
          recipePayload: parsed.data,
          collectionIds: Array.isArray(raw?.collectionIds) ? raw.collectionIds : [],
          published: Boolean(raw?.published),
          coverImage: raw?.coverImage ?? parsed.data.imageUrl ?? null,
        });
      }
    }

    const importedIds: string[] = [];
    if (!dryRun) {
      for (const v of validItems) {
        const created = await this.createCuratedRecipe(v);
        importedIds.push(created.id);
      }
    }

    return {
      validCount: validItems.length,
      errorCount: preview.filter((p) => !p.valid).length,
      importedIds,
      preview,
    };
  }

  // =========================================================================
  // COLLECTIONS (CURATED & USER PERSONAL)
  // =========================================================================
  private static mapCollectionRow(row: any): CollectionRecord {
    return {
      id: row.id,
      slug: row.slug,
      scope: row.scope === 'user' ? 'user' : 'curated',
      ownerUserId: row.ownerUserId || null,
      starterKey: row.starterKey || null,
      name: row.name,
      subtitle: row.subtitle || null,
      description: row.description || null,
      icon: row.icon || '🍽️',
      coverImage: row.coverImage || null,
      colorGradient: normalizeEarthyGroupGradient(row.slug || row.id, row.colorGradient),
      sortOrder: Number(row.sortOrder) || 0,
      published: Boolean(row.published),
      recipeIds: Array.isArray(row.recipeIds) ? row.recipeIds : [],
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt || new Date().toISOString()),
      updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt || new Date().toISOString()),
    };
  }

  public static async listCuratedCollections(opts: { publishedOnly?: boolean } = {}): Promise<CollectionRecord[]> {
    await this.ensureSeeded();
    const db = getDb();
    let list: CollectionRecord[];
    if (!db) {
      list = Array.from(this.memCollections.values())
        .filter((c) => c.scope === 'curated')
        .map((c) => ({
          ...c,
          colorGradient: normalizeEarthyGroupGradient(c.slug || c.id, c.colorGradient),
        }));
      if (opts.publishedOnly) list = list.filter((c) => c.published);
      list.sort((a, b) => a.sortOrder - b.sortOrder);
    } else {
      const rows = opts.publishedOnly
        ? await db.select().from(schema.collections)
          .where(and(eq(schema.collections.scope, 'curated'), eq(schema.collections.published, true)))
          .orderBy(asc(schema.collections.sortOrder))
        : await db.select().from(schema.collections)
          .where(eq(schema.collections.scope, 'curated'))
          .orderBy(asc(schema.collections.sortOrder));
      list = rows.map((r) => this.mapCollectionRow(r));
    }

    // Compute recipe counts from curated recipes (many-to-many via curatedRecipe.collectionIds)
    const recipes = await this.listCuratedRecipes({ publishedOnly: Boolean(opts.publishedOnly) });
    return list.map((c) => {
      const matching = recipes.filter((r) => r.collectionIds.includes(c.id));
      return {
        ...c,
        recipeIds: matching.map((r) => r.id),
        recipeCount: matching.length,
        coverImage: c.coverImage || matching[0]?.coverImage || null,
      };
    });
  }

  public static async getCuratedCollectionBySlug(slug: string, publishedOnly = true): Promise<{
    collection: CollectionRecord;
    recipes: CuratedRecipeRecord[];
  } | null> {
    const allCols = await this.listCuratedCollections({ publishedOnly });
    const col = allCols.find((c) => c.slug === slug || c.id === slug);
    if (!col) return null;
    const allRecipes = await this.listCuratedRecipes({ publishedOnly });
    const recipes = allRecipes.filter((r) => r.collectionIds.includes(col.id));
    return { collection: { ...col, recipeCount: recipes.length }, recipes };
  }

  private static async withStarterUpsertLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.starterUpsertLocks.get(lockKey) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.catch(() => undefined).then(() => gate);
    this.starterUpsertLocks.set(lockKey, tail);

    try {
      await prev.catch(() => undefined);
      return await fn();
    } finally {
      release();
      if (this.starterUpsertLocks.get(lockKey) === tail) {
        this.starterUpsertLocks.delete(lockKey);
      }
    }
  }

  private static mergeUniqueRecipeIds(existingIds: string[], incomingIds: string[]): { merged: string[]; changed: boolean } {
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const id of existingIds) {
      if (typeof id === 'string' && id.length > 0 && !seen.has(id)) {
        seen.add(id);
        merged.push(id);
      }
    }
    let changed = false;
    for (const id of incomingIds) {
      if (typeof id === 'string' && id.length > 0 && !seen.has(id)) {
        seen.add(id);
        merged.push(id);
        changed = true;
      }
    }
    return { merged, changed };
  }

  private static async findExistingStarterCollection(
    ownerUserId: string,
    starterKey: string,
    cleanName: string
  ): Promise<CollectionRecord | null> {
    const db = getDb();
    const expectedDefaultName = isValidStarterGroupKey(starterKey)
      ? STARTER_GROUP_DEFAULT_NAMES[starterKey].trim().toLowerCase()
      : null;
    const normCleanName = cleanName.trim().toLowerCase();

    if (!db) {
      const userCols = Array.from(this.memCollections.values()).filter(
        (c) => c.scope === 'user' && c.ownerUserId === ownerUserId
      );
      const byKey = userCols.find((c) => c.starterKey === starterKey);
      if (byKey) return byKey;
      // Legacy row without starterKey yet whose unmodified name matches this starter group
      if (expectedDefaultName && normCleanName === expectedDefaultName) {
        return (
          userCols.find(
            (c) => !c.starterKey && String(c.name || '').trim().toLowerCase() === expectedDefaultName
          ) || null
        );
      }
      return null;
    }

    const byKeyRows = await db
      .select()
      .from(schema.collections)
      .where(
        and(
          eq(schema.collections.scope, 'user'),
          eq(schema.collections.ownerUserId, ownerUserId),
          eq(schema.collections.starterKey, starterKey)
        )
      )
      .limit(1);
    if (byKeyRows.length > 0) {
      return this.mapCollectionRow(byKeyRows[0]);
    }

    if (expectedDefaultName && normCleanName === expectedDefaultName) {
      const userRows = await db
        .select()
        .from(schema.collections)
        .where(and(eq(schema.collections.scope, 'user'), eq(schema.collections.ownerUserId, ownerUserId)));
      const legacyMatch = userRows.find(
        (r) => !r.starterKey && String(r.name || '').trim().toLowerCase() === expectedDefaultName
      );
      if (legacyMatch) {
        return this.mapCollectionRow(legacyMatch);
      }
    }
    return null;
  }

  /**
   * Idempotently creates or upserts a user collection.
   * When starterKey is present (or inferred via isStarterSeed), enforces atomically that
   * at most one collection exists per (ownerUserId, starterKey), merging any new recipeIds
   * if a concurrent or repeat request arrives.
   */
  public static async upsertUserCollection(input: {
    ownerUserId: string;
    name: string;
    subtitle?: string | null;
    description?: string | null;
    icon?: string;
    coverImage?: string | null;
    colorGradient?: string;
    sortOrder?: number;
    recipeIds?: string[];
    starterKey?: string | null;
    isStarterSeed?: boolean;
  }): Promise<{ collection: CollectionRecord; created: boolean }> {
    await this.ensureTables();
    const cleanName = String(input.name || '').trim().slice(0, 120);
    if (!cleanName) throw new Error('Collection name is required');

    const explicitKey = normalizeStarterKey(input.starterKey);
    const resolvedStarterKey =
      explicitKey || (input.isStarterSeed ? resolveStarterKeyFromDefaultName(cleanName) : null);

    if (!resolvedStarterKey) {
      const collection = await this.createCollection({
        scope: 'user',
        ownerUserId: input.ownerUserId,
        name: cleanName,
        subtitle: input.subtitle,
        description: input.description,
        icon: input.icon,
        coverImage: input.coverImage,
        colorGradient: input.colorGradient,
        sortOrder: input.sortOrder,
        published: true,
        recipeIds: input.recipeIds,
        starterKey: null,
      });
      return { collection, created: true };
    }

    const lockKey = `${input.ownerUserId}::${resolvedStarterKey}`;
    return this.withStarterUpsertLock(lockKey, async () => {
      const incomingRecipeIds = Array.isArray(input.recipeIds) ? Array.from(new Set(input.recipeIds)) : [];
      const existing = await this.findExistingStarterCollection(input.ownerUserId, resolvedStarterKey, cleanName);

      if (existing) {
        const { merged, changed } = this.mergeUniqueRecipeIds(existing.recipeIds || [], incomingRecipeIds);
        const needsBackfillKey = existing.starterKey !== resolvedStarterKey;
        if (changed || needsBackfillKey) {
          const updated = await this.updateCollection(
            existing.id,
            {
              recipeIds: merged,
              starterKey: resolvedStarterKey,
            },
            input.ownerUserId
          );
          return { collection: updated || { ...existing, starterKey: resolvedStarterKey, recipeIds: merged }, created: false };
        }
        return { collection: existing, created: false };
      }

      try {
        const createdRecord = await this.insertCollectionRecord({
          scope: 'user',
          ownerUserId: input.ownerUserId,
          starterKey: resolvedStarterKey,
          name: cleanName,
          subtitle: input.subtitle,
          description: input.description,
          icon: input.icon,
          coverImage: input.coverImage,
          colorGradient: input.colorGradient,
          sortOrder: input.sortOrder,
          published: true,
          recipeIds: incomingRecipeIds,
        });
        return { collection: createdRecord, created: true };
      } catch (err: any) {
        // Handle cross-instance Postgres unique index race (SQLSTATE 23505)
        const pgCode = err?.code || err?.cause?.code;
        const msg = String(err?.message || err?.cause?.message || '');
        if (pgCode === '23505' || msg.includes('collections_owner_starter_key_unique_idx') || msg.includes('duplicate key')) {
          const winner = await this.findExistingStarterCollection(input.ownerUserId, resolvedStarterKey, cleanName);
          if (winner) {
            const { merged, changed } = this.mergeUniqueRecipeIds(winner.recipeIds || [], incomingRecipeIds);
            if (changed) {
              const updated = await this.updateCollection(winner.id, { recipeIds: merged }, input.ownerUserId);
              return { collection: updated || { ...winner, recipeIds: merged }, created: false };
            }
            return { collection: winner, created: false };
          }
        }
        throw err;
      }
    });
  }

  private static async insertCollectionRecord(input: {
    scope: 'curated' | 'user';
    ownerUserId?: string | null;
    starterKey?: string | null;
    name: string;
    subtitle?: string | null;
    description?: string | null;
    icon?: string;
    coverImage?: string | null;
    colorGradient?: string;
    sortOrder?: number;
    published?: boolean;
    recipeIds?: string[];
  }): Promise<CollectionRecord> {
    const cleanName = String(input.name || '').trim().slice(0, 120);
    if (!cleanName) throw new Error('Collection name is required');

    const id = `${input.scope === 'curated' ? 'col_cur' : 'col_usr'}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const slug = `${makeSlug(cleanName, 'col')}-${crypto.randomBytes(2).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const record: CollectionRecord = {
      id,
      slug,
      scope: input.scope,
      ownerUserId: input.scope === 'user' ? (input.ownerUserId || null) : null,
      starterKey: input.scope === 'user' ? normalizeStarterKey(input.starterKey) : null,
      name: cleanName,
      subtitle: typeof input.subtitle === 'string' && input.subtitle.trim() ? input.subtitle.trim().slice(0, 80) : null,
      description: typeof input.description === 'string' && input.description.trim() ? input.description.trim() : null,
      icon: typeof input.icon === 'string' && input.icon.trim() ? input.icon.trim().slice(0, 64) : '🍽️',
      coverImage: typeof input.coverImage === 'string' && input.coverImage.trim() ? input.coverImage.trim() : null,
      colorGradient: normalizeEarthyGroupGradient(slug || id, input.colorGradient),
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : 100,
      published: input.scope === 'user' ? true : Boolean(input.published),
      recipeIds: Array.isArray(input.recipeIds) ? Array.from(new Set(input.recipeIds)) : [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const db = getDb();
    if (!db) {
      this.memCollections.set(id, record);
      return record;
    }
    await db.insert(schema.collections).values({
      id: record.id,
      slug: record.slug,
      scope: record.scope,
      ownerUserId: record.ownerUserId,
      starterKey: record.starterKey,
      name: record.name,
      subtitle: record.subtitle,
      description: record.description,
      icon: record.icon,
      coverImage: record.coverImage,
      colorGradient: record.colorGradient,
      sortOrder: record.sortOrder,
      published: record.published,
      recipeIds: record.recipeIds,
    });
    return record;
  }

  public static async createCollection(input: {
    scope: 'curated' | 'user';
    ownerUserId?: string | null;
    starterKey?: string | null;
    isStarterSeed?: boolean;
    name: string;
    subtitle?: string | null;
    description?: string | null;
    icon?: string;
    coverImage?: string | null;
    colorGradient?: string;
    sortOrder?: number;
    published?: boolean;
    recipeIds?: string[];
  }): Promise<CollectionRecord> {
    await this.ensureTables();
    if (input.scope === 'user' && input.ownerUserId && (normalizeStarterKey(input.starterKey) || input.isStarterSeed)) {
      const { collection } = await this.upsertUserCollection({
        ownerUserId: input.ownerUserId,
        name: input.name,
        subtitle: input.subtitle,
        description: input.description,
        icon: input.icon,
        coverImage: input.coverImage,
        colorGradient: input.colorGradient,
        sortOrder: input.sortOrder,
        recipeIds: input.recipeIds,
        starterKey: input.starterKey,
        isStarterSeed: input.isStarterSeed,
      });
      return collection;
    }
    return this.insertCollectionRecord(input);
  }

  public static async updateCollection(id: string, patch: Partial<{
    name: string;
    subtitle: string | null;
    description: string | null;
    icon: string;
    coverImage: string | null;
    colorGradient: string;
    sortOrder: number;
    published: boolean;
    recipeIds: string[];
    starterKey: string | null;
  }>, ownerUserId?: string): Promise<CollectionRecord | null> {
    await this.ensureTables();
    const db = getDb();
    let existing: CollectionRecord | null = null;
    if (!db) {
      existing = this.memCollections.get(id) || null;
    } else {
      const rows = await db.select().from(schema.collections).where(eq(schema.collections.id, id)).limit(1);
      existing = rows.length > 0 ? this.mapCollectionRow(rows[0]) : null;
    }
    if (!existing) return null;
    if (ownerUserId && existing.scope === 'user' && existing.ownerUserId !== ownerUserId) {
      return null;
    }

    const nextName = typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 120) : existing.name;
    let nextStarterKey: string | null = patch.starterKey !== undefined
      ? normalizeStarterKey(patch.starterKey)
      : (existing.starterKey ?? null);

    // If a user renames a starter group away from its unmodified default name, detach starterKey
    // so it is permanently treated as a user-customized group.
    if (
      existing.scope === 'user' &&
      typeof patch.name === 'string' &&
      patch.name.trim() &&
      nextStarterKey &&
      isValidStarterGroupKey(nextStarterKey)
    ) {
      const defaultName = STARTER_GROUP_DEFAULT_NAMES[nextStarterKey].trim().toLowerCase();
      if (nextName.trim().toLowerCase() !== defaultName) {
        nextStarterKey = null;
      }
    }

    const updated: CollectionRecord = {
      ...existing,
      name: nextName,
      starterKey: existing.scope === 'user' ? nextStarterKey : null,
      subtitle: patch.subtitle !== undefined ? (typeof patch.subtitle === 'string' && patch.subtitle.trim() ? patch.subtitle.trim().slice(0, 80) : null) : existing.subtitle,
      description: patch.description !== undefined ? patch.description : existing.description,
      icon: typeof patch.icon === 'string' && patch.icon.trim() ? patch.icon.trim().slice(0, 64) : existing.icon,
      coverImage: patch.coverImage !== undefined ? patch.coverImage : existing.coverImage,
      colorGradient: normalizeEarthyGroupGradient(
        existing.slug || existing.id,
        typeof patch.colorGradient === 'string' && patch.colorGradient.trim()
          ? patch.colorGradient.trim().slice(0, 160)
          : existing.colorGradient
      ),
      sortOrder: typeof patch.sortOrder === 'number' ? patch.sortOrder : existing.sortOrder,
      published: typeof patch.published === 'boolean' ? patch.published : existing.published,
      recipeIds: Array.isArray(patch.recipeIds) ? Array.from(new Set(patch.recipeIds)) : existing.recipeIds,
      updatedAt: new Date().toISOString(),
    };

    if (!db) {
      this.memCollections.set(id, updated);
    } else {
      await db.update(schema.collections).set({
        name: updated.name,
        starterKey: updated.starterKey,
        subtitle: updated.subtitle,
        description: updated.description,
        icon: updated.icon,
        coverImage: updated.coverImage,
        colorGradient: updated.colorGradient,
        sortOrder: updated.sortOrder,
        published: updated.published,
        recipeIds: updated.recipeIds,
        updatedAt: new Date(),
      }).where(eq(schema.collections.id, id));
    }

    // If admin passed recipeIds for a curated collection, sync many-to-many membership on curated_recipes
    if (existing.scope === 'curated' && Array.isArray(patch.recipeIds)) {
      const targetSet = new Set(patch.recipeIds);
      const allCurated = await this.listCuratedRecipes({ publishedOnly: false });
      for (const rec of allCurated) {
        const has = rec.collectionIds.includes(id);
        const shouldHave = targetSet.has(rec.id);
        if (has !== shouldHave) {
          const nextIds = shouldHave
            ? [...rec.collectionIds, id]
            : rec.collectionIds.filter((cid) => cid !== id);
          await this.updateCuratedRecipe(rec.id, { collectionIds: nextIds });
        }
      }
    }

    return updated;
  }

  public static async deleteCollection(id: string, ownerUserId?: string): Promise<boolean> {
    await this.ensureTables();
    const db = getDb();
    let existing: CollectionRecord | null = null;
    if (!db) {
      existing = this.memCollections.get(id) || null;
      if (!existing) return false;
      if (ownerUserId && existing.scope === 'user' && existing.ownerUserId !== ownerUserId) return false;
      this.memCollections.delete(id);
    } else {
      const rows = await db.select().from(schema.collections).where(eq(schema.collections.id, id)).limit(1);
      existing = rows.length > 0 ? this.mapCollectionRow(rows[0]) : null;
      if (!existing) return false;
      if (ownerUserId && existing.scope === 'user' && existing.ownerUserId !== ownerUserId) return false;
      await db.delete(schema.collections).where(eq(schema.collections.id, id));
    }

    // Deleting a collection NEVER deletes recipes; remove collectionId reference from curated recipes
    if (existing.scope === 'curated') {
      const allCurated = await this.listCuratedRecipes({ publishedOnly: false });
      for (const rec of allCurated) {
        if (rec.collectionIds.includes(id)) {
          await this.updateCuratedRecipe(rec.id, {
            collectionIds: rec.collectionIds.filter((cid) => cid !== id),
          });
        }
      }
    }
    return true;
  }

  public static async reorderCollections(orderedIds: string[]): Promise<void> {
    await this.ensureTables();
    const db = getDb();
    for (let i = 0; i < orderedIds.length; i++) {
      const id = orderedIds[i];
      if (!db) {
        const col = this.memCollections.get(id);
        if (col) this.memCollections.set(id, { ...col, sortOrder: i + 1, updatedAt: new Date().toISOString() });
      } else {
        await db.update(schema.collections).set({ sortOrder: i + 1, updatedAt: new Date() }).where(eq(schema.collections.id, id));
      }
    }
  }

  public static async publishAllCuratedCollections(): Promise<number> {
    await this.ensureSeeded();
    const db = getDb();
    if (!db) {
      let count = 0;
      for (const [id, col] of this.memCollections.entries()) {
        if (col.scope === 'curated' && !col.published) {
          this.memCollections.set(id, { ...col, published: true, updatedAt: new Date().toISOString() });
          count++;
        }
      }
      return count;
    }
    const all = await this.listCuratedCollections({ publishedOnly: false });
    let count = 0;
    for (const col of all) {
      if (!col.published) {
        await db.update(schema.collections).set({ published: true, updatedAt: new Date() }).where(eq(schema.collections.id, col.id));
        count++;
      }
    }
    return count;
  }

  private static async persistStarterDedupResult(
    dedup: StarterDedupResult,
    scopeLabel: string
  ): Promise<StarterDedupResult> {
    if (dedup.removed === 0 && dedup.updatedCollections.length === 0) {
      return dedup;
    }

    const db = getDb();
    if (!db) {
      for (const winner of dedup.updatedCollections) {
        this.memCollections.set(winner.id, winner);
      }
      for (const removedId of dedup.removedIds) {
        this.memCollections.delete(removedId);
      }
    } else {
      // Step 1: Persist merged recipeIds to each kept group BEFORE deleting duplicates (zero recipe loss).
      for (const winner of dedup.updatedCollections) {
        await db
          .update(schema.collections)
          .set({
            recipeIds: winner.recipeIds,
            updatedAt: new Date(),
          })
          .where(eq(schema.collections.id, winner.id));
      }
      // Step 2: Delete redundant duplicate rows (never deletes recipes).
      for (const removedId of dedup.removedIds) {
        await db.delete(schema.collections).where(eq(schema.collections.id, removedId));
      }
      // Step 3: Backfill starterKey on kept groups now that duplicates are removed.
      for (const winner of dedup.updatedCollections) {
        if (winner.starterKey) {
          await db
            .update(schema.collections)
            .set({
              starterKey: winner.starterKey,
              updatedAt: new Date(),
            })
            .where(eq(schema.collections.id, winner.id));
        }
      }
    }

    console.info(
      '[STARTER_DEDUP]',
      JSON.stringify({
        scope: scopeLabel,
        found: dedup.found,
        merged: dedup.merged,
        removed: dedup.removed,
        removedIds: dedup.removedIds,
      })
    );
    return dedup;
  }

  /**
   * Idempotently deduplicates starter groups for a single user.
   * Re-running on an already clean user is a strict no-op (found: 0, merged: 0, removed: 0).
   */
  public static async deduplicateStarterGroupsForUser(userId: string): Promise<StarterDedupResult> {
    await this.ensureTables();
    const db = getDb();
    let userCols: CollectionRecord[];
    if (!db) {
      userCols = Array.from(this.memCollections.values())
        .filter((c) => c.scope === 'user' && c.ownerUserId === userId)
        .sort((a, b) => a.sortOrder - b.sortOrder);
    } else {
      const rows = await db
        .select()
        .from(schema.collections)
        .where(and(eq(schema.collections.scope, 'user'), eq(schema.collections.ownerUserId, userId)))
        .orderBy(asc(schema.collections.sortOrder));
      userCols = rows.map((r) => this.mapCollectionRow(r));
    }

    const dedup = deduplicateStarterGroups(userCols);
    return this.persistStarterDedupResult(dedup, `user:${userId}`);
  }

  /**
   * Idempotently deduplicates starter groups across ALL users in storage.
   * Safe to run repeatedly; subsequent runs are a strict no-op (found: 0, merged: 0, removed: 0).
   */
  public static async deduplicateAllStarterGroups(): Promise<StarterDedupResult> {
    await this.ensureTables();
    const db = getDb();
    let allUserCols: CollectionRecord[];
    if (!db) {
      allUserCols = Array.from(this.memCollections.values())
        .filter((c) => c.scope === 'user')
        .sort((a, b) => a.sortOrder - b.sortOrder);
    } else {
      const rows = await db
        .select()
        .from(schema.collections)
        .where(eq(schema.collections.scope, 'user'))
        .orderBy(asc(schema.collections.sortOrder));
      allUserCols = rows.map((r) => this.mapCollectionRow(r));
    }

    const dedup = deduplicateStarterGroups(allUserCols);
    return this.persistStarterDedupResult(dedup, 'all-users');
  }

  public static async listUserCollections(userId: string): Promise<CollectionRecord[]> {
    await this.ensureTables();
    const db = getDb();
    let list: CollectionRecord[];
    if (!db) {
      list = Array.from(this.memCollections.values())
        .filter((c) => c.scope === 'user' && c.ownerUserId === userId)
        .map((c) => ({
          ...c,
          colorGradient: normalizeEarthyGroupGradient(c.slug || c.id, c.colorGradient),
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder);
    } else {
      const rows = await db.select().from(schema.collections)
        .where(and(eq(schema.collections.scope, 'user'), eq(schema.collections.ownerUserId, userId)))
        .orderBy(asc(schema.collections.sortOrder));
      list = rows.map((r) => this.mapCollectionRow(r));
    }

    // Auto-heal any legacy duplicate starter groups once safely on read without touching user/renamed groups
    const dedup = deduplicateStarterGroups(list);
    if (dedup.removed > 0) {
      await this.persistStarterDedupResult(dedup, `auto-read:${userId}`);
      return dedup.collections;
    }
    return list;
  }

  /**
   * Removes a deleted recipe's ID from every personal collection owned by the user
   * and strips any stale group-suggestion preferences referencing that recipe ID.
   * Returns the number of collections modified.
   */
  public static async removeRecipeFromUserCollections(userId: string, recipeId: string): Promise<number> {
    if (!userId || !recipeId) return 0;
    await this.ensureTables();
    const db = getDb();
    let cleanedCollections = 0;

    try {
      if (!db) {
        const nowIso = new Date().toISOString();
        for (const [id, col] of this.memCollections.entries()) {
          if (col.scope !== 'user' || col.ownerUserId !== userId) continue;
          if (!Array.isArray(col.recipeIds) || !col.recipeIds.includes(recipeId)) continue;
          this.memCollections.set(id, {
            ...col,
            recipeIds: col.recipeIds.filter((rid) => rid !== recipeId),
            updatedAt: nowIso,
          });
          cleanedCollections++;
        }
      } else {
        const rows = await db.select().from(schema.collections)
          .where(and(eq(schema.collections.scope, 'user'), eq(schema.collections.ownerUserId, userId)));
        for (const row of rows) {
          const currentIds = Array.isArray(row.recipeIds) ? (row.recipeIds as string[]) : [];
          if (!currentIds.includes(recipeId)) continue;
          const nextIds = currentIds.filter((rid) => rid !== recipeId);
          await db.update(schema.collections).set({
            recipeIds: nextIds,
            updatedAt: new Date(),
          }).where(and(eq(schema.collections.id, row.id), eq(schema.collections.ownerUserId, userId)));
          cleanedCollections++;
        }
      }

      // Also strip stale dismissedGroupSuggestions / movedOutGroupSignals referencing the deleted recipeId
      const prefs = await this.getUserPreferences(userId);
      const pairPrefix = `${recipeId}::`;
      const nextDismissed = prefs.dismissedGroupSuggestions.filter(
        (pair) => pair !== recipeId && !pair.startsWith(pairPrefix)
      );
      let movedOutChanged = false;
      const nextMovedOut: Record<string, string[]> = {};
      for (const [key, list] of Object.entries(prefs.movedOutGroupSignals || {})) {
        if (key === recipeId) {
          movedOutChanged = true;
          continue;
        }
        const filtered = (Array.isArray(list) ? list : []).filter(
          (val) => val !== recipeId && !val.startsWith(pairPrefix)
        );
        if (filtered.length !== (Array.isArray(list) ? list.length : 0)) {
          movedOutChanged = true;
        }
        if (filtered.length > 0) {
          nextMovedOut[key] = filtered;
        } else if (Array.isArray(list) && list.length > 0) {
          movedOutChanged = true;
        }
      }

      if (nextDismissed.length !== prefs.dismissedGroupSuggestions.length || movedOutChanged) {
        await this.updateUserPreferences(userId, {
          dismissedGroupSuggestions: nextDismissed,
          movedOutGroupSignals: nextMovedOut,
        });
      }
    } catch (err) {
      console.warn('[CURATED] Failed to clean deleted recipe references from user collections:', err);
    }

    return cleanedCollections;
  }

  // =========================================================================
  // USER PREFERENCES (VIEW MODE + CLOUD ONBOARDING + AUTO-GROUP SUGGESTIONS)
  // =========================================================================
  private static sanitizeDismissedGroupSuggestions(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim().slice(0, 200);
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    return out.length > 500 ? out.slice(-500) : out;
  }

  private static sanitizeMovedOutGroupSignals(raw: unknown): Record<string, string[]> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, string[]> = {};
    const entries = Object.entries(raw as Record<string, unknown>).slice(0, 100);
    for (const [groupKey, list] of entries) {
      const cleanGroup = String(groupKey || '').trim().slice(0, 128);
      if (!cleanGroup || !Array.isArray(list)) continue;
      const seen = new Set<string>();
      const signals: string[] = [];
      for (const item of list) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim().slice(0, 200);
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        signals.push(trimmed);
      }
      if (signals.length > 0) {
        out[cleanGroup] = signals.length > 200 ? signals.slice(-200) : signals;
      }
    }
    return out;
  }

  public static async getUserPreferences(userId: string): Promise<UserPreferencesRecord> {
    await this.ensureTables();
    const fallback: UserPreferencesRecord = {
      userId,
      viewMode: 'collections',
      onboardingCompleted: false,
      onboardingStep: 0,
      autoGroupSuggestionsEnabled: true,
      dismissedGroupSuggestions: [],
      movedOutGroupSignals: {},
      updatedAt: new Date().toISOString(),
    };
    const db = getDb();
    if (!db) {
      return this.memUserPrefs.get(userId) || fallback;
    }
    try {
      const rows = await db.select().from(schema.userPreferences).where(eq(schema.userPreferences.userId, userId)).limit(1);
      if (rows.length > 0) {
        return {
          userId: rows[0].userId,
          viewMode: rows[0].viewMode === 'grid' ? 'grid' : 'collections',
          onboardingCompleted: Boolean(rows[0].onboardingCompleted),
          onboardingStep: Number(rows[0].onboardingStep) || 0,
          autoGroupSuggestionsEnabled: typeof rows[0].autoGroupSuggestionsEnabled === 'boolean'
            ? rows[0].autoGroupSuggestionsEnabled
            : true,
          dismissedGroupSuggestions: this.sanitizeDismissedGroupSuggestions(rows[0].dismissedGroupSuggestions),
          movedOutGroupSignals: this.sanitizeMovedOutGroupSignals(rows[0].movedOutGroupSignals),
          updatedAt: rows[0].updatedAt.toISOString(),
        };
      }
    } catch {}
    return fallback;
  }

  public static async updateUserPreferences(
    userId: string,
    patch: Partial<{
      viewMode: 'collections' | 'grid';
      onboardingCompleted: boolean;
      onboardingStep: number;
      autoGroupSuggestionsEnabled: boolean;
      dismissedGroupSuggestions: string[];
      movedOutGroupSignals: Record<string, string[]>;
    }>
  ): Promise<UserPreferencesRecord> {
    await this.ensureTables();
    const current = await this.getUserPreferences(userId);
    const next: UserPreferencesRecord = {
      userId,
      viewMode: patch.viewMode === 'grid' ? 'grid' : (patch.viewMode === 'collections' ? 'collections' : current.viewMode),
      onboardingCompleted: typeof patch.onboardingCompleted === 'boolean' ? patch.onboardingCompleted : current.onboardingCompleted,
      onboardingStep: typeof patch.onboardingStep === 'number' ? Math.max(0, Math.min(20, patch.onboardingStep)) : current.onboardingStep,
      autoGroupSuggestionsEnabled: typeof patch.autoGroupSuggestionsEnabled === 'boolean'
        ? patch.autoGroupSuggestionsEnabled
        : current.autoGroupSuggestionsEnabled,
      dismissedGroupSuggestions: Array.isArray(patch.dismissedGroupSuggestions)
        ? this.sanitizeDismissedGroupSuggestions(patch.dismissedGroupSuggestions)
        : current.dismissedGroupSuggestions,
      movedOutGroupSignals: (patch.movedOutGroupSignals && typeof patch.movedOutGroupSignals === 'object' && !Array.isArray(patch.movedOutGroupSignals))
        ? this.sanitizeMovedOutGroupSignals(patch.movedOutGroupSignals)
        : current.movedOutGroupSignals,
      updatedAt: new Date().toISOString(),
    };
    this.memUserPrefs.set(userId, next);
    const db = getDb();
    if (db) {
      await db.insert(schema.userPreferences).values({
        userId: next.userId,
        viewMode: next.viewMode,
        onboardingCompleted: next.onboardingCompleted,
        onboardingStep: next.onboardingStep,
        autoGroupSuggestionsEnabled: next.autoGroupSuggestionsEnabled,
        dismissedGroupSuggestions: next.dismissedGroupSuggestions,
        movedOutGroupSignals: next.movedOutGroupSignals,
        updatedAt: new Date(),
      }).onConflictDoUpdate({
        target: schema.userPreferences.userId,
        set: {
          viewMode: next.viewMode,
          onboardingCompleted: next.onboardingCompleted,
          onboardingStep: next.onboardingStep,
          autoGroupSuggestionsEnabled: next.autoGroupSuggestionsEnabled,
          dismissedGroupSuggestions: next.dismissedGroupSuggestions,
          movedOutGroupSignals: next.movedOutGroupSignals,
          updatedAt: new Date(),
        },
      });
    }
    return next;
  }
}

export async function deduplicateStarterGroupsForUser(userId: string): Promise<StarterDedupResult> {
  return CuratedCollectionsService.deduplicateStarterGroupsForUser(userId);
}

export async function deduplicateAllStarterGroups(): Promise<StarterDedupResult> {
  return CuratedCollectionsService.deduplicateAllStarterGroups();
}

export async function deduplicateStarterGroupsInDb(): Promise<StarterDedupResult> {
  return CuratedCollectionsService.deduplicateAllStarterGroups();
}
