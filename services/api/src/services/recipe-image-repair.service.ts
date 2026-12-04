import { eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { recipes as recipesTable } from '../db/schema.js';
import { ExtractorService } from './extractor.service.js';
import {
  downloadAndPersistCoverImage,
  getImageStorageProvider,
  isPermanentImageUrl,
  isSocialCdnImageUrl,
} from './image-storage.service.js';

export class MissingCloudinaryConfigError extends Error {
  constructor(
    message = 'Cloudinary storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
  ) {
    super(message);
    this.name = 'MissingCloudinaryConfigError';
  }
}

export interface RepairRecipeRecord {
  id: string;
  title: string;
  imageUrl?: string | null;
  sourceUrl?: string | null;
}

export interface RepairedRecipeItem {
  id: string;
  title: string;
  oldImageUrl: string | null;
  newImageUrl: string;
  strategy: 'direct-download' | 're-resolve-source';
}

export interface UnrecoverableRecipeItem {
  id: string;
  title: string;
  sourceUrl: string | null;
  reason: string;
  strategy?: 'direct-download' | 're-resolve-source';
}

export interface RecipeImageRepairReport {
  dryRun: boolean;
  totalScanned: number;
  alreadyPermanent: number;
  fixable: number;
  notFixable: number;
  breakdown: {
    deadSocialCdn: number;
    aliveSocialCdn: number;
    missingImageUrl: number;
  };
  repaired: number;
  failed: number;
  repairedList: RepairedRecipeItem[];
  unrecoverableList: UnrecoverableRecipeItem[];
}

export interface RunRecipeImageRepairOptions {
  dryRun?: boolean;
  limit?: number;
  recipesOverride?: RepairRecipeRecord[];
}

const PROBE_TIMEOUT_MS = 6000;
const DEFAULT_FOLDER = 'myrecipes/covers';

function isMissingOrPlaceholderImageUrl(rawUrl: string | null | undefined): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return true;
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return true;
  const lower = trimmed.toLowerCase();
  if (lower.includes('placeholder') || lower === 'about:blank') return true;
  return false;
}

function isValidReResolvableSourceUrl(rawUrl: string | null | undefined): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.includes('/manual/')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractPersistedUrl(result: unknown): string | null {
  if (typeof result === 'string') {
    const trimmed = result.trim();
    return trimmed || null;
  }
  if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>;
    for (const key of ['url', 'secureUrl', 'secure_url']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
  }
  return null;
}

async function probeImageUrlAlive(url: string): Promise<boolean> {
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept: 'image/*,*/*;q=0.8',
  };

  try {
    const headRes = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      headers,
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (headRes.ok) {
      return true;
    }
    if (headRes.status !== 403 && headRes.status !== 405 && headRes.status !== 501) {
      return false;
    }
  } catch {
    // Fall through to ranged GET probe on HEAD failure/timeout
  }

  try {
    const getRes = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        ...headers,
        Range: 'bytes=0-0',
      },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return getRes.ok || getRes.status === 206;
  } catch {
    return false;
  }
}

function pickExtractedCoverImage(raw: {
  thumbnailUrl?: string;
  candidateImages?: string[];
  carouselImages?: string[];
  coverImage?: string;
}): string | null {
  const candidates = [
    raw.coverImage,
    raw.thumbnailUrl,
    ...(Array.isArray(raw.candidateImages) ? raw.candidateImages : []),
    ...(Array.isArray(raw.carouselImages) ? raw.carouselImages : []),
  ];

  for (const candidate of candidates) {
    const trimmed = (candidate || '').trim();
    if (trimmed && (trimmed.startsWith('http://') || trimmed.startsWith('https://'))) {
      return trimmed;
    }
  }
  return null;
}

/**
 * Scans recipes in Neon Postgres (or recipesOverride for offline tests) and repairs
 * missing or expiring social-CDN cover images by persisting them to Cloudinary.
 * Already-permanent URLs are never overwritten.
 */
export async function runRecipeImageRepair(
  options: RunRecipeImageRepairOptions = {}
): Promise<RecipeImageRepairReport> {
  const dryRun = options.dryRun !== false;
  const limit = Math.max(1, Math.min(Number(options.limit) || 200, 1000));
  const usingOverride = Array.isArray(options.recipesOverride);

  if (!dryRun && !getImageStorageProvider().isConfigured()) {
    throw new MissingCloudinaryConfigError();
  }

  const db = usingOverride ? null : getDb();
  if (!usingOverride && !db) {
    throw new Error('Database connection is not configured (DATABASE_URL missing).');
  }

  const rows: RepairRecipeRecord[] = usingOverride
    ? options.recipesOverride!
    : await db!
        .select({
          id: recipesTable.id,
          title: recipesTable.title,
          imageUrl: recipesTable.imageUrl,
          sourceUrl: recipesTable.sourceUrl,
        })
        .from(recipesTable);

  let alreadyPermanent = 0;
  const targets: RepairRecipeRecord[] = [];

  for (const row of rows) {
    const trimmedImage = (row.imageUrl || '').trim();
    const isMissing = isMissingOrPlaceholderImageUrl(trimmedImage);
    const isSocial = !isMissing && isSocialCdnImageUrl(trimmedImage);

    if (!isMissing && !isSocial && isPermanentImageUrl(trimmedImage)) {
      alreadyPermanent++;
      continue;
    }

    if (isSocial || isMissing) {
      targets.push(row);
      continue;
    }

    // Fallback safety: if neither recognized as permanent nor social, treat as target only if missing
    alreadyPermanent++;
  }

  const boundedTargets = targets.slice(0, limit);
  const totalScanned = rows.length;

  let fixable = 0;
  let notFixable = 0;
  let deadSocialCdn = 0;
  let aliveSocialCdn = 0;
  let missingImageUrl = 0;
  let repaired = 0;
  let failed = 0;
  const repairedList: RepairedRecipeItem[] = [];
  const unrecoverableList: UnrecoverableRecipeItem[] = [];

  const extractor = dryRun ? null : new ExtractorService();

  for (const recipe of boundedTargets) {
    const trimmedImage = (recipe.imageUrl || '').trim();
    const isMissing = isMissingOrPlaceholderImageUrl(trimmedImage);
    const hasValidSource = isValidReResolvableSourceUrl(recipe.sourceUrl);

    if (dryRun) {
      let isAliveSocial = false;
      if (isMissing) {
        missingImageUrl++;
      } else {
        isAliveSocial = await probeImageUrlAlive(trimmedImage);
        if (isAliveSocial) {
          aliveSocialCdn++;
        } else {
          deadSocialCdn++;
        }
      }

      if (isAliveSocial) {
        fixable++;
      } else if (hasValidSource) {
        fixable++;
      } else {
        notFixable++;
        unrecoverableList.push({
          id: recipe.id,
          title: recipe.title,
          sourceUrl: recipe.sourceUrl ?? null,
          reason: isMissing
            ? 'Missing imageUrl and no valid non-manual sourceUrl'
            : 'Dead social CDN imageUrl and no valid non-manual sourceUrl',
        });
      }
      continue;
    }

    // Real repair run (dryRun === false)
    let persistedUrl: string | null = null;
    let strategy: 'direct-download' | 're-resolve-source' = 'direct-download';
    let failureReason = 'Unable to recover cover image';

    if (isMissing) {
      missingImageUrl++;
    }

    // Step 1: Try direct download if imageUrl is present
    if (!isMissing) {
      try {
        const directResult = await downloadAndPersistCoverImage(trimmedImage, {
          folder: DEFAULT_FOLDER,
        });
        persistedUrl = extractPersistedUrl(directResult);
        if (persistedUrl) {
          aliveSocialCdn++;
          strategy = 'direct-download';
        } else {
          deadSocialCdn++;
          failureReason = 'Direct download returned no permanent URL';
        }
      } catch (err: any) {
        deadSocialCdn++;
        failureReason = err?.message || 'Direct download failed';
      }
    }

    // Step 2: Re-resolve from sourceUrl if direct download failed or imageUrl was missing
    if (!persistedUrl && hasValidSource && extractor) {
      try {
        const raw = await extractor.extractRawContent(recipe.sourceUrl!);
        const candidateCover = pickExtractedCoverImage(raw as any);
        if (candidateCover) {
          const resolvedResult = await downloadAndPersistCoverImage(candidateCover, {
            folder: DEFAULT_FOLDER,
          });
          persistedUrl = extractPersistedUrl(resolvedResult);
          if (persistedUrl) {
            strategy = 're-resolve-source';
          } else {
            failureReason = 'Re-resolved cover upload returned no permanent URL';
          }
        } else {
          failureReason = 'Source extraction returned no cover image';
        }
      } catch (err: any) {
        failureReason = err?.message || 'Source re-extraction failed';
      }
    } else if (!persistedUrl && !hasValidSource) {
      failureReason = isMissing
        ? 'Missing imageUrl and no valid non-manual sourceUrl'
        : `${failureReason}; no valid non-manual sourceUrl`;
    }

    if (persistedUrl) {
      if (db) {
        await db
          .update(recipesTable)
          .set({
            imageUrl: persistedUrl,
            updatedAt: new Date(),
          })
          .where(eq(recipesTable.id, recipe.id));
      }
      fixable++;
      repaired++;
      repairedList.push({
        id: recipe.id,
        title: recipe.title,
        oldImageUrl: recipe.imageUrl ?? null,
        newImageUrl: persistedUrl,
        strategy,
      });
    } else {
      notFixable++;
      failed++;
      unrecoverableList.push({
        id: recipe.id,
        title: recipe.title,
        sourceUrl: recipe.sourceUrl ?? null,
        reason: failureReason,
      });
    }
  }

  return {
    dryRun,
    totalScanned,
    alreadyPermanent,
    fixable,
    notFixable,
    breakdown: {
      deadSocialCdn,
      aliveSocialCdn,
      missingImageUrl,
    },
    repaired,
    failed,
    repairedList,
    unrecoverableList,
  };
}
