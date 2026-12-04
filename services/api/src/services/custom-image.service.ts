import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { neon } from '@neondatabase/serverless';
import { getDb, schema } from '../db/index.js';
import { SyncService } from './sync.service.js';
import { getImageStorageProvider } from './image-storage.service.js';

export type AllowedImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';
export type CustomImageVariant = 'full' | 'thumb';

export const CUSTOM_IMAGE_URL_PREFIX = '/api/v1/media/custom/';
export const CUSTOM_IMAGE_KEY_REGEX = /^[A-Za-z0-9_-]{16,64}\.(webp|jpg|png)$/;
export const CUSTOM_IMAGE_URL_REGEX = /^\/api\/v1\/media\/custom\/[A-Za-z0-9_-]{16,64}\.(webp|jpg|png)$/;

export const MAX_FULL_IMAGE_BYTES = 1048576; // 1 MB
export const MAX_THUMB_IMAGE_BYTES = 262144; // 256 KB
export const MAX_UPLOADS_PER_HOUR = 20;
export const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

const MIME_TO_EXT: Record<AllowedImageMimeType, '.jpg' | '.png' | '.webp'> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const ALLOWED_MIME_SET = new Set<string>(Object.keys(MIME_TO_EXT));

export class CustomImageError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'CustomImageError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface StoredCustomImageRecord {
  imageKey: string;
  userId: string;
  recipeId: string;
  variant: CustomImageVariant;
  mimeType: AllowedImageMimeType;
  byteSize: number;
  dataBase64: string;
  createdAt: string;
}

export interface CustomImageBinary {
  imageKey: string;
  mimeType: AllowedImageMimeType;
  byteSize: number;
  buffer: Buffer;
}

export interface DecodedValidatedImage {
  buffer: Buffer;
  base64: string;
  mimeType: AllowedImageMimeType;
  byteSize: number;
  ext: '.jpg' | '.png' | '.webp';
}

export interface UploadCustomImageInput {
  userId: string;
  recipeId: string;
  fullBase64: unknown;
  fullMimeType: unknown;
  thumbBase64?: unknown;
  thumbMimeType?: unknown;
}

export interface UploadCustomImageResult {
  customImageUrl: string;
  customThumbUrl: string;
}

export interface DeleteCustomImageResult {
  imageUrl: string | null;
}

/**
 * Inspects real magic bytes of a decoded image buffer.
 * Supports only JPEG, PNG, and WebP.
 */
export function detectImageMimeFromMagicBytes(buf: Buffer): AllowedImageMimeType | null {
  if (!Buffer.isBuffer(buf)) return null;

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" (0..3) and "WEBP" (8..11)
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Validates declared MIME type, base64 encoding, decoded byte size, and magic bytes.
 */
export function decodeAndValidateImage(
  rawBase64: unknown,
  declaredMimeType: unknown,
  variant: CustomImageVariant
): DecodedValidatedImage {
  const normalizedMime = String(declaredMimeType ?? '').trim().toLowerCase();
  if (!ALLOWED_MIME_SET.has(normalizedMime)) {
    throw new CustomImageError(
      400,
      'UNSUPPORTED_MIME_TYPE',
      'סוג הקובץ אינו נתמך. מותר להעלות JPEG, PNG או WebP בלבד.'
    );
  }
  const allowedMime = normalizedMime as AllowedImageMimeType;

  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    throw new CustomImageError(400, 'MISSING_IMAGE_DATA', 'חסר תוכן תמונה להעלאה.');
  }

  let payload = rawBase64.trim();
  if (payload.startsWith('data:')) {
    const dataUrlMatch = payload.match(/^data:([^;,]+);base64,(.+)$/i);
    if (!dataUrlMatch) {
      throw new CustomImageError(400, 'INVALID_DATA_URL', 'פורמט התמונה אינו תקין.');
    }
    const embeddedMime = dataUrlMatch[1].trim().toLowerCase();
    if (!ALLOWED_MIME_SET.has(embeddedMime) || embeddedMime !== allowedMime) {
      throw new CustomImageError(
        400,
        'MIME_MISMATCH',
        'סוג הקובץ אינו תואם לפורמט התמונה.'
      );
    }
    payload = dataUrlMatch[2];
  }

  const cleanBase64 = payload.replace(/\s+/g, '');
  if (!cleanBase64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
    throw new CustomImageError(400, 'INVALID_BASE64', 'קידוד התמונה אינו תקין.');
  }

  const maxBytes = variant === 'full' ? MAX_FULL_IMAGE_BYTES : MAX_THUMB_IMAGE_BYTES;
  const maxBase64Chars = Math.ceil(maxBytes / 3) * 4 + 4;
  if (cleanBase64.length > maxBase64Chars) {
    throw new CustomImageError(
      413,
      'IMAGE_TOO_LARGE',
      variant === 'full'
        ? 'התמונה גדולה מדי (מקסימום 1MB).'
        : 'התמונה המוקטנת גדולה מדי (מקסימום 256KB).'
    );
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0) {
    throw new CustomImageError(400, 'EMPTY_IMAGE', 'קובץ התמונה ריק.');
  }

  if (buffer.length > maxBytes) {
    throw new CustomImageError(
      413,
      'IMAGE_TOO_LARGE',
      variant === 'full'
        ? 'התמונה גדולה מדי (מקסימום 1MB).'
        : 'התמונה המוקטנת גדולה מדי (מקסימום 256KB).'
    );
  }

  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (!detectedMime || detectedMime !== allowedMime) {
    throw new CustomImageError(
      400,
      'INVALID_IMAGE_BYTES',
      'תוכן הקובץ אינו תמונה תקינה בפורמט JPEG, PNG או WebP.'
    );
  }

  return {
    buffer,
    base64: buffer.toString('base64'),
    mimeType: allowedMime,
    byteSize: buffer.length,
    ext: MIME_TO_EXT[allowedMime],
  };
}

export function generateCustomImageKey(mimeType: AllowedImageMimeType): string {
  const token = crypto.randomBytes(18).toString('base64url');
  return `${token}${MIME_TO_EXT[mimeType]}`;
}

export class CustomImageService {
  private static tableEnsured = false;
  private static ensuredConnectionString: string | undefined = undefined;
  private static ensurePromise: Promise<void> | null = null;

  /** In-memory image store fallback when `!getDb()` (used in offline tests). */
  public static inMemoryImages = new Map<string, StoredCustomImageRecord>();

  /** Sliding-window upload timestamps per userId for rate limiting. */
  private static uploadRateWindows = new Map<string, number[]>();

  public static resetForTests(): void {
    this.inMemoryImages.clear();
    this.uploadRateWindows.clear();
    this.tableEnsured = false;
    this.ensuredConnectionString = undefined;
    this.ensurePromise = null;
  }

  /**
   * Idempotently creates the `recipe_custom_images` table and lookup index in Neon Postgres.
   * Deduplicates concurrent callers via a single in-flight `ensurePromise`.
   */
  public static async ensureTable(): Promise<void> {
    const conn = process.env.DATABASE_URL;
    if (!conn) {
      this.tableEnsured = true;
      return;
    }
    if (this.tableEnsured && this.ensuredConnectionString === conn) {
      return;
    }
    if (!this.ensurePromise) {
      this.ensurePromise = (async () => {
        try {
          const neonSql = neon(conn);
          await neonSql`
            CREATE TABLE IF NOT EXISTS recipe_custom_images (
              image_key TEXT PRIMARY KEY,
              user_id TEXT NOT NULL,
              recipe_id TEXT NOT NULL,
              variant TEXT NOT NULL,
              mime_type TEXT NOT NULL,
              byte_size INTEGER NOT NULL,
              data_base64 TEXT NOT NULL,
              created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
          `;
          await neonSql`
            CREATE INDEX IF NOT EXISTS recipe_custom_images_user_recipe_idx
            ON recipe_custom_images (user_id, recipe_id)
          `;
          this.tableEnsured = true;
          this.ensuredConnectionString = conn;
        } catch (err: any) {
          console.warn('[CUSTOM_IMAGE] ensureTable warning:', err?.message || err);
          throw err;
        } finally {
          this.ensurePromise = null;
        }
      })();
    }
    await this.ensurePromise;
  }

  /**
   * Enforces per-user upload rate limit (20 uploads/hour sliding window).
   */
  private static checkAndRecordRateLimit(userId: string): void {
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const existing = this.uploadRateWindows.get(userId) || [];
    const recent = existing.filter((ts) => ts > cutoff);
    if (recent.length >= MAX_UPLOADS_PER_HOUR) {
      this.uploadRateWindows.set(userId, recent);
      throw new CustomImageError(
        429,
        'RATE_LIMITED',
        'הגעת למגבלת העלאת התמונות לשעה (20). נסו שוב מאוחר יותר.'
      );
    }
    recent.push(now);
    this.uploadRateWindows.set(userId, recent);
  }

  /**
   * Verifies that `recipeId` exists in the `recipes` table (or in-memory store)
   * and belongs to `userId`. Throws 404 if missing or 403 if owned by another user.
   */
  private static async verifyRecipeOwnership(
    userId: string,
    recipeId: string
  ): Promise<{ imageUrl: string | null; nutrition: Record<string, any> | null }> {
    const db = getDb();
    if (!db) {
      const ownRecipes = SyncService.inMemoryUserRecipes.get(userId) || [];
      const owned = ownRecipes.find((r) => r && r.id === recipeId);
      if (owned) {
        return {
          imageUrl: typeof owned.imageUrl === 'string' ? owned.imageUrl : null,
          nutrition: owned.nutrition && typeof owned.nutrition === 'object' ? owned.nutrition : null,
        };
      }
      for (const [otherUserId, list] of SyncService.inMemoryUserRecipes.entries()) {
        if (otherUserId === userId) continue;
        if (Array.isArray(list) && list.some((r) => r && r.id === recipeId)) {
          throw new CustomImageError(403, 'FORBIDDEN', 'אין לך הרשאה לערוך תמונה של מתכון זה.');
        }
      }
      throw new CustomImageError(404, 'RECIPE_NOT_FOUND', 'המתכון לא נמצא.');
    }

    const rows = await db
      .select({
        id: schema.recipes.id,
        userId: schema.recipes.userId,
        imageUrl: schema.recipes.imageUrl,
        nutrition: schema.recipes.nutrition,
      })
      .from(schema.recipes)
      .where(eq(schema.recipes.id, recipeId))
      .limit(1);

    if (rows.length === 0) {
      throw new CustomImageError(404, 'RECIPE_NOT_FOUND', 'המתכון לא נמצא.');
    }
    const row = rows[0];
    if (!row.userId || row.userId !== userId) {
      throw new CustomImageError(403, 'FORBIDDEN', 'אין לך הרשאה לערוך תמונה של מתכון זה.');
    }

    return {
      imageUrl: row.imageUrl ?? null,
      nutrition: row.nutrition && typeof row.nutrition === 'object' ? (row.nutrition as Record<string, any>) : null,
    };
  }

  /**
   * Updates `customImageUrl` and `customThumbUrl` on the recipe's JSONB metadata
   * without touching the original `imageUrl`.
   */
  private static async updateRecipeCustomImageUrls(
    userId: string,
    recipeId: string,
    existingNutrition: Record<string, any> | null,
    customImageUrl: string | null,
    customThumbUrl: string | null
  ): Promise<void> {
    const baseNutrition = existingNutrition ? { ...existingNutrition } : {};
    const existingMeta =
      baseNutrition.__meta && typeof baseNutrition.__meta === 'object'
        ? { ...baseNutrition.__meta }
        : {};

    if (customImageUrl) {
      existingMeta.customImageUrl = customImageUrl;
    } else {
      delete existingMeta.customImageUrl;
    }

    if (customThumbUrl) {
      existingMeta.customThumbUrl = customThumbUrl;
    } else {
      delete existingMeta.customThumbUrl;
    }

    const nextNutrition = {
      ...baseNutrition,
      __meta: existingMeta,
    };

    const db = getDb();
    if (!db) {
      const ownRecipes = SyncService.inMemoryUserRecipes.get(userId) || [];
      const target = ownRecipes.find((r) => r && r.id === recipeId);
      if (target) {
        if (customImageUrl) {
          target.customImageUrl = customImageUrl;
        } else {
          delete target.customImageUrl;
        }
        if (customThumbUrl) {
          target.customThumbUrl = customThumbUrl;
        } else {
          delete target.customThumbUrl;
        }
        target.nutrition = nextNutrition;
        target.updatedAt = new Date().toISOString();
      }
      return;
    }

    await db
      .update(schema.recipes)
      .set({
        nutrition: nextNutrition,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.recipes.id, recipeId), eq(schema.recipes.userId, userId)));
  }

  /**
   * Validates, stores, and attaches a custom recipe photo (full + optional thumb).
   * Replaces any prior custom image for `(userId, recipeId)` with zero orphans.
   */
  public static async uploadCustomImage(input: UploadCustomImageInput): Promise<UploadCustomImageResult> {
    const cleanUserId = String(input.userId || '').trim();
    const cleanRecipeId = String(input.recipeId || '').trim();
    if (!cleanUserId) {
      throw new CustomImageError(401, 'UNAUTHORIZED', 'יש להתחבר לחשבון כדי להעלות תמונה.');
    }
    if (!cleanRecipeId) {
      throw new CustomImageError(400, 'INVALID_RECIPE_ID', 'מזהה מתכון לא תקין.');
    }

    // 1. Verify recipe exists and belongs to the authenticated user
    const owned = await this.verifyRecipeOwnership(cleanUserId, cleanRecipeId);

    // 2. Validate MIME type, size, and magic bytes
    const fullImg = decodeAndValidateImage(input.fullBase64, input.fullMimeType, 'full');
    const hasThumb = input.thumbBase64 !== undefined && input.thumbBase64 !== null && input.thumbBase64 !== '';
    const thumbImg = hasThumb
      ? decodeAndValidateImage(input.thumbBase64, input.thumbMimeType, 'thumb')
      : null;

    // 3. Enforce per-user sliding-window rate limit (20 uploads / hour)
    this.checkAndRecordRateLimit(cleanUserId);

    const isTestMode = process.env.NODE_ENV === 'test';
    const storageProvider = getImageStorageProvider();

    if (!isTestMode && storageProvider.isConfigured()) {
      const fullHint = `${cleanRecipeId}_full_${crypto.randomBytes(6).toString('hex')}`;
      const customImageUrl = await storageProvider.upload(fullImg.buffer, {
        mimeType: fullImg.mimeType,
        folder: 'myrecipes/custom',
        publicIdHint: fullHint,
      });

      let customThumbUrl = customImageUrl;
      if (thumbImg) {
        const thumbHint = `${cleanRecipeId}_thumb_${crypto.randomBytes(6).toString('hex')}`;
        customThumbUrl = await storageProvider.upload(thumbImg.buffer, {
          mimeType: thumbImg.mimeType,
          folder: 'myrecipes/custom',
          publicIdHint: thumbHint,
        });
      }

      // Remove any legacy DB/in-memory custom image rows for this recipe
      await this.deleteCustomImagesForRecipe(cleanUserId, cleanRecipeId);

      // Persist customImageUrl & customThumbUrl on recipe metadata without touching imageUrl
      await this.updateRecipeCustomImageUrls(
        cleanUserId,
        cleanRecipeId,
        owned.nutrition,
        customImageUrl,
        customThumbUrl
      );

      return { customImageUrl, customThumbUrl };
    }

    // 4. Generate random unguessable keys
    const fullKey = generateCustomImageKey(fullImg.mimeType);
    const thumbKey = thumbImg ? generateCustomImageKey(thumbImg.mimeType) : null;
    const customImageUrl = `${CUSTOM_IMAGE_URL_PREFIX}${fullKey}`;
    const customThumbUrl = thumbKey ? `${CUSTOM_IMAGE_URL_PREFIX}${thumbKey}` : customImageUrl;

    const db = getDb();
    const conn = process.env.DATABASE_URL;
    if (!db || !conn) {
      const nowIso = new Date().toISOString();
      // Remove any previous images for (userId, recipeId) to guarantee zero orphans
      for (const [key, rec] of this.inMemoryImages.entries()) {
        if (rec.userId === cleanUserId && rec.recipeId === cleanRecipeId) {
          this.inMemoryImages.delete(key);
        }
      }
      this.inMemoryImages.set(fullKey, {
        imageKey: fullKey,
        userId: cleanUserId,
        recipeId: cleanRecipeId,
        variant: 'full',
        mimeType: fullImg.mimeType,
        byteSize: fullImg.byteSize,
        dataBase64: fullImg.base64,
        createdAt: nowIso,
      });
      if (thumbImg && thumbKey) {
        this.inMemoryImages.set(thumbKey, {
          imageKey: thumbKey,
          userId: cleanUserId,
          recipeId: cleanRecipeId,
          variant: 'thumb',
          mimeType: thumbImg.mimeType,
          byteSize: thumbImg.byteSize,
          dataBase64: thumbImg.base64,
          createdAt: nowIso,
        });
      }
    } else {
      await this.ensureTable();
      const neonSql = neon(conn);

      // Insert new image rows first so a failed insert never orphans or blanks existing rows
      await neonSql`
        INSERT INTO recipe_custom_images (image_key, user_id, recipe_id, variant, mime_type, byte_size, data_base64)
        VALUES (${fullKey}, ${cleanUserId}, ${cleanRecipeId}, 'full', ${fullImg.mimeType}, ${fullImg.byteSize}, ${fullImg.base64})
      `;
      if (thumbImg && thumbKey) {
        await neonSql`
          INSERT INTO recipe_custom_images (image_key, user_id, recipe_id, variant, mime_type, byte_size, data_base64)
          VALUES (${thumbKey}, ${cleanUserId}, ${cleanRecipeId}, 'thumb', ${thumbImg.mimeType}, ${thumbImg.byteSize}, ${thumbImg.base64})
        `;
        await neonSql`
          DELETE FROM recipe_custom_images
          WHERE user_id = ${cleanUserId}
            AND recipe_id = ${cleanRecipeId}
            AND image_key <> ${fullKey}
            AND image_key <> ${thumbKey}
        `;
      } else {
        await neonSql`
          DELETE FROM recipe_custom_images
          WHERE user_id = ${cleanUserId}
            AND recipe_id = ${cleanRecipeId}
            AND image_key <> ${fullKey}
        `;
      }
    }

    // 5. Persist customImageUrl & customThumbUrl on recipe metadata without touching imageUrl
    await this.updateRecipeCustomImageUrls(
      cleanUserId,
      cleanRecipeId,
      owned.nutrition,
      customImageUrl,
      customThumbUrl
    );

    return { customImageUrl, customThumbUrl };
  }

  /**
   * Deletes a recipe's custom photo and clears customImageUrl/customThumbUrl from the recipe,
   * preserving and returning the original extracted `imageUrl`.
   */
  public static async deleteCustomImage(userId: string, recipeId: string): Promise<DeleteCustomImageResult> {
    const cleanUserId = String(userId || '').trim();
    const cleanRecipeId = String(recipeId || '').trim();
    if (!cleanUserId) {
      throw new CustomImageError(401, 'UNAUTHORIZED', 'יש להתחבר לחשבון כדי למחוק תמונה.');
    }
    if (!cleanRecipeId) {
      throw new CustomImageError(400, 'INVALID_RECIPE_ID', 'מזהה מתכון לא תקין.');
    }

    const owned = await this.verifyRecipeOwnership(cleanUserId, cleanRecipeId);
    await this.deleteCustomImagesForRecipe(cleanUserId, cleanRecipeId);
    await this.updateRecipeCustomImageUrls(cleanUserId, cleanRecipeId, owned.nutrition, null, null);

    return { imageUrl: owned.imageUrl };
  }

  /**
   * Deletes all `recipe_custom_images` rows for `(userId, recipeId)`.
   * Exported for recipe deletion cleanup to ensure zero orphaned image rows.
   */
  public static async deleteCustomImagesForRecipe(userId: string, recipeId: string): Promise<number> {
    const cleanUserId = String(userId || '').trim();
    const cleanRecipeId = String(recipeId || '').trim();
    if (!cleanUserId || !cleanRecipeId) return 0;

    const db = getDb();
    const conn = process.env.DATABASE_URL;
    if (!db || !conn) {
      let removed = 0;
      for (const [key, rec] of this.inMemoryImages.entries()) {
        if (rec.userId === cleanUserId && rec.recipeId === cleanRecipeId) {
          this.inMemoryImages.delete(key);
          removed++;
        }
      }
      return removed;
    }

    await this.ensureTable();
    const neonSql = neon(conn);
    const deleted = await neonSql`
      DELETE FROM recipe_custom_images
      WHERE user_id = ${cleanUserId} AND recipe_id = ${cleanRecipeId}
      RETURNING image_key
    `;
    return Array.isArray(deleted) ? deleted.length : 0;
  }

  /**
   * Fetches decoded binary bytes and MIME type for a custom image key.
   */
  public static async getImageByKey(key: string): Promise<CustomImageBinary | null> {
    const cleanKey = String(key || '').trim();
    if (!CUSTOM_IMAGE_KEY_REGEX.test(cleanKey)) {
      return null;
    }

    const db = getDb();
    const conn = process.env.DATABASE_URL;
    if (!db || !conn) {
      const rec = this.inMemoryImages.get(cleanKey);
      if (!rec) return null;
      const buffer = Buffer.from(rec.dataBase64, 'base64');
      return {
        imageKey: rec.imageKey,
        mimeType: rec.mimeType,
        byteSize: buffer.length,
        buffer,
      };
    }

    await this.ensureTable();
    const neonSql = neon(conn);
    const rows = await neonSql`
      SELECT image_key, mime_type, byte_size, data_base64
      FROM recipe_custom_images
      WHERE image_key = ${cleanKey}
      LIMIT 1
    `;
    if (!Array.isArray(rows) || rows.length === 0) {
      return null;
    }
    const row = rows[0] as {
      image_key: string;
      mime_type: string;
      byte_size: number;
      data_base64: string;
    };
    const mimeType = ALLOWED_MIME_SET.has(row.mime_type)
      ? (row.mime_type as AllowedImageMimeType)
      : 'image/webp';
    const buffer = Buffer.from(row.data_base64, 'base64');
    return {
      imageKey: row.image_key,
      mimeType,
      byteSize: Number(row.byte_size) || buffer.length,
      buffer,
    };
  }
}

export async function deleteCustomImagesForRecipe(userId: string, recipeId: string): Promise<number> {
  return CustomImageService.deleteCustomImagesForRecipe(userId, recipeId);
}
