import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import { z } from 'zod';
import { ParseRecipeRequestSchema } from '../shared/index.js';
import { JobQueueService } from '../services/job-queue.service.js';
import { RecipeStorageService } from '../services/recipe-storage.service.js';
import { ExtractorService } from '../services/extractor.service.js';
import {
  classifyRecipePlausibility,
  filterCarouselDishesForRecipes,
  IngredientSubstituteAiError,
  LlmParserService,
  NonRecipeContentError,
  NOT_A_RECIPE_LINK_MESSAGE,
  NOT_A_RECIPE_PRIMARY_MESSAGE,
  UncertainRecipeError,
} from '../services/llm-parser.service.js';
import { TrendDiscoveryService } from '../services/trend-discovery.service.js';
import { RatingsService } from '../services/ratings.service.js';
import { AuthService } from '../services/auth.service.js';
import { SyncService } from '../services/sync.service.js';
import { EntitlementService } from '../services/entitlement.service.js';
import { extractVerifiedGuestIdFromRequest } from '../services/guest-cookie.util.js';
import { GrowthStoreService } from '../services/growth-store.service.js';
import { CuratedCollectionsService } from '../services/curated-collections.service.js';
import { ExtractionJobService } from '../services/extraction-job.service.js';
import { cropImageBuffer, parseCropParam, validateNormalizedCropBox } from '../services/image-crop.util.js';
import {
  downloadAndPersistCoverImage,
  getImageStorageProvider,
  isPermanentImageUrl,
  isSocialCdnImageUrl,
} from '../services/image-storage.service.js';

async function persistExtractedRecipeImages(recipes: any[]): Promise<void> {
  if (!Array.isArray(recipes) || recipes.length === 0) return;
  const storage = getImageStorageProvider();
  if (!storage.isConfigured()) return;

  for (const recipe of recipes) {
    if (!recipe || typeof recipe !== 'object') continue;
    const rawUrl = typeof recipe.imageUrl === 'string' ? recipe.imageUrl.trim() : '';
    if (!rawUrl || isPermanentImageUrl(rawUrl)) continue;

    try {
      const permUrl = await downloadAndPersistCoverImage(rawUrl, { folder: 'myrecipes/covers' });
      if (permUrl) {
        recipe.imageUrl = permUrl;
      } else if (isSocialCdnImageUrl(rawUrl)) {
        recipe.imageUrl = undefined;
      }
    } catch (err) {
      console.warn('[RECIPES_ROUTES] Failed to persist cover image:', err);
      if (isSocialCdnImageUrl(rawUrl)) {
        recipe.imageUrl = undefined;
      }
    }
  }
}

async function persistRecipesForAuthenticatedUser(effectiveUserId: string, recipes: any[]): Promise<boolean> {
  if (!ExtractionJobService.isAuthenticatedUserId(effectiveUserId)) return false;
  if (!Array.isArray(recipes) || recipes.length === 0) return false;
  try {
    const nowIso = new Date().toISOString();
    const explicitlyExtracted = recipes.map((r) => ({
      ...r,
      explicitlyRestored: true,
      updatedAt: r?.updatedAt || nowIso,
    }));
    await SyncService.pushRecipes(effectiveUserId, explicitlyExtracted);
    return true;
  } catch (err) {
    console.error('[RECIPES_ROUTES] Failed durable cloud persistence for authenticated user:', err);
    return false;
  }
}

// In-flight extraction deduplication lock keyed by `${effectiveUserId}:${normalizedInput}`
// Prevents duplicate concurrent extractions from charging double quota (A7).
const inFlightExtractions = new Map<string, Promise<any>>();

// Tracks multi-dish picker batches that already consumed their single quota unit (FIX 3)
const chargedMultiDishBatches = new Map<string, number>();

function cleanupChargedBatches() {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [k, ts] of chargedMultiDishBatches.entries()) {
    if (ts < cutoff) chargedMultiDishBatches.delete(k);
  }
}

function resolveUserId(request: FastifyRequest, bodyUserId?: string): string {
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const session = AuthService.verifySessionToken(token);
    if (session) return session.userId;
  }

  // Fallback 1: Persistent signed HttpOnly guest cookie (survives localStorage clears)
  const cookieGuestId = extractVerifiedGuestIdFromRequest(request.headers as Record<string, string | string[] | undefined>);
  if (cookieGuestId) {
    return cookieGuestId;
  }

  // In automated test environment, permit explicit test user ID from payload
  if (process.env.NODE_ENV === 'test' && bodyUserId) {
    return bodyUserId;
  }

  // Fallback 2: Derive guest ID from client IP to prevent quota bypass and victim quota depletion IDOR
  const rawIp = request.ip || (request.headers['x-forwarded-for'] as string) || '127.0.0.1';
  const ipHash = crypto.createHash('md5').update(String(rawIp)).digest('hex').substring(0, 16);
  return `anon_${ipHash}`;
}

async function enforceExtractionQuota(reply: FastifyReply, effectiveUserId: string): Promise<boolean> {
  if (!effectiveUserId) return true;
  const usage = await SyncService.checkUsageLimit(effectiveUserId);
  if (usage.allowed) return true;

  const entitlement = await EntitlementService.getEntitlement(effectiveUserId);
  reply.status(402).send({
    error: 'QUOTA_EXCEEDED',
    message: 'מיצית את מכסת 5 החילוצים החודשית החינמית. שדרג ל-Chef Pro לחילוצים ללא הגבלה!',
    usage,
    entitlement,
    upgradeUrl: '/paywall',
  });
  return false;
}

export const recipesRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  const jobQueue = JobQueueService.getInstance();
  const storage = RecipeStorageService.getInstance();
  const extractor = new ExtractorService();
  const parser = new LlmParserService();

  // POST /api/v1/recipes/parse (Asynchronous Ingestion Endpoint per Spec)
  fastify.post('/parse', async (request, reply) => {
    const parseResult = ParseRecipeRequestSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        error: 'Validation failed',
        details: parseResult.error.format()
      });
    }

    const { sourceUrl: rawSourceUrl, userId: bodyUserId } = parseResult.data;
    const sourceUrl = SyncService.normalizeSocialUrl(rawSourceUrl);
    const effectiveUserId = resolveUserId(request, bodyUserId);

    // Freemium Quota Enforcement
    if (!(await enforceExtractionQuota(reply, effectiveUserId))) {
      return;
    }

    // On Vercel / serverless runtime, process synchronously so it completes before response closes
    if (process.env.VERCEL) {
      const completedJob = await jobQueue.createJobAsync(sourceUrl, effectiveUserId);
      const httpStatus = completedJob.status === 'failed' ? ((completedJob as any).statusCode || 422) : 200;
      return reply.status(httpStatus).send(completedJob);
    }

    const job = jobQueue.createJob(sourceUrl, effectiveUserId);
    return reply.status(202).send(job);
  });

  // GET /api/v1/recipes/jobs/:jobId (Poll legacy async job status)
  fastify.get('/jobs/:jobId', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const job = jobQueue.getJob(jobId);

    if (!job) {
      return reply.status(404).send({ error: 'Job not found' });
    }

    return reply.send(job);
  });

  // GET /api/v1/recipes/extraction-jobs/:jobId (FIX 1: Durable resumable extraction job lookup)
  fastify.get('/extraction-jobs/:jobId', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const query = (request.query || {}) as { token?: string };
    const headerToken = typeof request.headers['x-job-token'] === 'string' ? request.headers['x-job-token'] : undefined;
    const providedToken = query.token || headerToken;
    const requesterUserId = resolveUserId(request);

    const lookup = await ExtractionJobService.getJob(jobId);
    if (lookup.state === 'not_found') {
      return reply.status(404).send({ status: 'not_found', jobId, error: 'Extraction job not found' });
    }
    if (lookup.state === 'expired') {
      return reply.status(404).send({ status: 'expired', jobId, error: 'Extraction job expired' });
    }

    const job = lookup.job;
    if (!ExtractionJobService.verifyJobAccess(job, requesterUserId, providedToken)) {
      return reply.status(403).send({ status: 'forbidden', error: 'Access denied for this extraction job' });
    }

    return reply.send({
      status: job.status,
      jobId: job.jobId,
      mode: job.mode,
      persistedToCloud: job.persistedToCloud,
      quotaCharged: job.quotaCharged,
      sourceUrl: job.sourceUrl,
      groupLabel: job.groupLabel,
      totalExpected: job.totalExpected,
      completedDishIds: job.completedDishIds,
      pendingDishIds: job.pendingDishIds,
      recipe: job.recipes.length > 0 ? job.recipes[0] : null,
      recipes: job.recipes,
      multiDish: Boolean(job.multiDish),
      multiDishPayload: job.multiDishPayload || null,
      error: job.error || null,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      expiresAt: job.expiresAt,
    });
  });

  // Synchronous fast extraction handler (supports /fast-parse and /extract alias)
  const handleFastExtraction = async (
    request: FastifyRequest<{ Body: { sourceUrl?: string; url?: string; userId?: string; forceRefresh?: boolean; jobId?: string; confirmSaveAnyway?: boolean } }>,
    reply: FastifyReply
  ) => {
    const body = (request.body || {}) as { sourceUrl?: string; url?: string; userId?: string; forceRefresh?: boolean; jobId?: string; confirmSaveAnyway?: boolean };
    const confirmSaveAnyway = Boolean(body.confirmSaveAnyway);
    const rawUrl = body.sourceUrl || body.url;
    if (!rawUrl || typeof rawUrl !== 'string') {
      return reply.status(400).send({
        error: 'Validation failed',
        message: 'Missing sourceUrl or url in request body'
      });
    }

    const urlMatch = rawUrl.match(/https?:\/\/[^\s"'<>]+/i);
    if (!urlMatch) {
      return reply.status(400).send({
        error: 'Validation failed',
        message: 'Must provide a valid http or https URL'
      });
    }

    const sourceUrl = SyncService.normalizeSocialUrl(urlMatch[0]);
    const bodyUserId = body.userId;
    const forceRefresh = Boolean(body.forceRefresh);
    const effectiveUserId = resolveUserId(request, bodyUserId);

    // Idempotent job initialization (FIX 1): if this exact jobId already completed, return stored result with 0 extra quota
    const { job: trackedJob, jobToken, alreadyExisted } = await ExtractionJobService.initJob({
      jobId: body.jobId,
      ownerUserId: effectiveUserId,
      mode: 'url',
      sourceUrl,
    });

    if (alreadyExisted && trackedJob.status === 'completed') {
      const latestUsage = effectiveUserId ? await SyncService.checkUsageLimit(effectiveUserId) : undefined;
      if (trackedJob.multiDish && trackedJob.multiDishPayload) {
        return reply.send({
          success: true,
          idempotentReplay: true,
          jobId: trackedJob.jobId,
          jobToken,
          ...trackedJob.multiDishPayload,
          usage: latestUsage,
        });
      }
      const primary = trackedJob.recipes[0] || null;
      return reply.send({
        success: true,
        idempotentReplay: true,
        jobId: trackedJob.jobId,
        jobToken,
        persistedToCloud: trackedJob.persistedToCloud,
        recipe: primary,
        recipes: trackedJob.recipes,
        usage: latestUsage,
        ...(primary || {}),
      });
    }

    // Freemium Quota Enforcement (skip if this jobId already paid)
    if (!trackedJob.quotaCharged) {
      if (!(await enforceExtractionQuota(reply, effectiveUserId))) {
        await ExtractionJobService.saveJob({ ...trackedJob, status: 'failed', error: 'QUOTA_EXCEEDED' });
        return;
      }
    }

    const lockKey = `${effectiveUserId}:${SyncService.canonicalUrlKey(sourceUrl) || sourceUrl}`;
    let extractionPromise = inFlightExtractions.get(lockKey);
    const isInitiator = !extractionPromise;

    if (!extractionPromise) {
      extractionPromise = (async () => {
        try {
          // Check Global Recipe Cache (bypass legacy single-recipe cache for Instagram /p/ carousel URLs or explicit forceRefresh)
          const isInstagramPostUrl = /instagram\.com\/p\//i.test(sourceUrl);
          const cachedData = forceRefresh ? null : await SyncService.getFromGlobalCache(sourceUrl);
          if (cachedData) {
            if (cachedData.multiDish === true && Array.isArray(cachedData.dishes) && cachedData.dishes.length > 0) {
              const filteredCached = filterCarouselDishesForRecipes(cachedData.dishes, {
                groupLabel: cachedData.groupLabel,
                captionText: cachedData.captionText,
                sourceUrl,
              });
              if (filteredCached.allRejected) {
                throw new NonRecipeContentError(
                  filteredCached.primaryReasonCode || 'non_culinary_content',
                  filteredCached.primaryReason || 'התוכן אינו מתאר מתכון אוכל או הוראות בישול',
                  NOT_A_RECIPE_LINK_MESSAGE
                );
              }
              if (filteredCached.kept.length > 1) {
                const batchId = `batch_${crypto.randomBytes(6).toString('hex')}`;
                const multiPayload = {
                  multiDish: true,
                  batchId,
                  sourceUrl,
                  platform: cachedData.platform || 'instagram',
                  groupLabel: cachedData.groupLabel || 'מתכוני קרוסלה',
                  captionText: cachedData.captionText || '',
                  dishes: filteredCached.kept,
                  quotaCost: 1,
                };
                await ExtractionJobService.saveJob({
                  ...trackedJob,
                  status: 'completed',
                  multiDish: true,
                  multiDishPayload: multiPayload,
                });
                return { ...multiPayload, primary: null, recipes: [], persistedToCloud: false };
              }
              if (filteredCached.kept.length === 1) {
                const singleDish = filteredCached.kept[0];
                const singleRecipe = await parser.extractSingleDishFromMultiPost({
                  sourceUrl,
                  platform: cachedData.platform || ExtractorService.detectPlatform(sourceUrl),
                  groupLabel: cachedData.groupLabel || 'מתכוני קרוסלה',
                  captionText: cachedData.captionText || '',
                  totalDishes: 1,
                  confirmSaveAnyway,
                  dish: singleDish,
                });
                await persistExtractedRecipeImages([singleRecipe]);
                storage.save(singleRecipe);
                const persistedToCloud = await persistRecipesForAuthenticatedUser(effectiveUserId, [singleRecipe]);
                let quotaCharged = trackedJob.quotaCharged;
                if (effectiveUserId && !quotaCharged) {
                  await SyncService.incrementUsage(effectiveUserId);
                  quotaCharged = true;
                }
                await ExtractionJobService.saveJob({
                  ...trackedJob,
                  status: 'completed',
                  recipes: [singleRecipe],
                  quotaCharged,
                  persistedToCloud,
                });
                return { primary: singleRecipe, recipes: [singleRecipe], persistedToCloud };
              }
            }

            const shouldBypassLegacyIgPost = isInstagramPostUrl && !cachedData.carouselCheckedV199;
            if (!shouldBypassLegacyIgPost) {
              const rawCachedRecipes = Array.isArray(cachedData.recipes) ? cachedData.recipes : [cachedData];
              const cachedRecipes = await parser.postProcessCachedRecipes(rawCachedRecipes);
              // Guard against previously cached hallucinated non-recipes
              if (cachedRecipes.length > 0) {
                const cachePlausibility = classifyRecipePlausibility({ recipe: cachedRecipes[0] });
                if (cachePlausibility.verdict === 'not_a_recipe') {
                  throw new NonRecipeContentError(
                    cachePlausibility.reasonCode || 'non_culinary_content',
                    cachePlausibility.subMessage || 'התוכן אינו מתאר מתכון אוכל או הוראות בישול',
                    cachePlausibility.message || NOT_A_RECIPE_PRIMARY_MESSAGE
                  );
                }
              }
              await persistExtractedRecipeImages(cachedRecipes);
              for (const r of cachedRecipes) {
                storage.save(r);
              }
              if (cachedRecipes.length > 0 && JSON.stringify(cachedRecipes) !== JSON.stringify(rawCachedRecipes)) {
                void SyncService.saveToGlobalCache(sourceUrl, {
                  recipes: cachedRecipes,
                  primary: cachedRecipes[0],
                  carouselCheckedV199: true,
                });
              }
              const persistedToCloud = await persistRecipesForAuthenticatedUser(effectiveUserId, cachedRecipes);
              let quotaCharged = trackedJob.quotaCharged;
              if (cachedRecipes.length > 0 && effectiveUserId && !quotaCharged) {
                await SyncService.incrementUsage(effectiveUserId);
                quotaCharged = true;
              }
              await ExtractionJobService.saveJob({
                ...trackedJob,
                status: 'completed',
                recipes: cachedRecipes,
                quotaCharged,
                persistedToCloud,
              });
              return { primary: cachedRecipes[0] || cachedData.primary, recipes: cachedRecipes, persistedToCloud };
            }
          }

          const raw = await extractor.extractRawContent(sourceUrl);

          // FIX 1 & 2 & 3: Detect carousels and multi-dish list posts and return dish picker candidates
          const maybeMultiDish = Boolean(
            raw.isCarousel ||
            raw.isListPost ||
            (raw.carouselSlides && raw.carouselSlides.length > 1) ||
            (raw.carouselImages && raw.carouselImages.length > 1)
          );

          if (maybeMultiDish) {
            const discovery = await parser.discoverMultiDishes(raw);
            if (Array.isArray(discovery.dishes) && discovery.dishes.length > 0) {
              const filteredDiscovery = filterCarouselDishesForRecipes(discovery.dishes, {
                groupLabel: discovery.groupLabel,
                captionText: raw.captionText,
                sourceUrl: raw.sourceUrl,
              });
              if (filteredDiscovery.allRejected) {
                throw new NonRecipeContentError(
                  filteredDiscovery.primaryReasonCode || 'non_culinary_content',
                  filteredDiscovery.primaryReason || 'התוכן אינו מתאר מתכון אוכל או הוראות בישול',
                  NOT_A_RECIPE_LINK_MESSAGE
                );
              }
              if (filteredDiscovery.kept.length > 1) {
                const batchId = `batch_${crypto.randomBytes(6).toString('hex')}`;
                const multiPayload = {
                  multiDish: true,
                  batchId,
                  sourceUrl: raw.sourceUrl,
                  platform: raw.platform,
                  groupLabel: discovery.groupLabel,
                  captionText: raw.captionText,
                  dishes: filteredDiscovery.kept,
                  quotaCost: 1,
                };
                await SyncService.saveToGlobalCache(sourceUrl, {
                  ...multiPayload,
                  carouselCheckedV199: true,
                });
                await ExtractionJobService.saveJob({
                  ...trackedJob,
                  status: 'completed',
                  multiDish: true,
                  multiDishPayload: multiPayload,
                });
                return { ...multiPayload, primary: null, recipes: [], persistedToCloud: false };
              }
              if (filteredDiscovery.kept.length === 1) {
                const singleDish = filteredDiscovery.kept[0];
                const singleRecipe = await parser.extractSingleDishFromMultiPost({
                  sourceUrl: raw.sourceUrl,
                  platform: raw.platform,
                  groupLabel: discovery.groupLabel,
                  captionText: raw.captionText,
                  totalDishes: 1,
                  confirmSaveAnyway,
                  dish: singleDish,
                });
                await persistExtractedRecipeImages([singleRecipe]);
                storage.save(singleRecipe);
                await SyncService.saveToGlobalCache(sourceUrl, {
                  recipes: [singleRecipe],
                  primary: singleRecipe,
                  carouselCheckedV199: true,
                });
                const persistedToCloud = await persistRecipesForAuthenticatedUser(effectiveUserId, [singleRecipe]);
                let quotaCharged = trackedJob.quotaCharged;
                if (effectiveUserId && !quotaCharged) {
                  await SyncService.incrementUsage(effectiveUserId);
                  quotaCharged = true;
                }
                await ExtractionJobService.saveJob({
                  ...trackedJob,
                  status: 'completed',
                  recipes: [singleRecipe],
                  quotaCharged,
                  persistedToCloud,
                });
                return { primary: singleRecipe, recipes: [singleRecipe], persistedToCloud };
              }
            }
          }

          const recipes = await parser.parseToRecipes(raw, { confirmSaveAnyway });
          // Cap cover image persistence at 4s so slow external image hosts / Cloudinary never stall extraction
          await Promise.race([
            persistExtractedRecipeImages(recipes),
            new Promise<void>((resolve) => setTimeout(resolve, 4000)),
          ]);
          for (const r of recipes) {
            storage.save(r);
          }

          let persistedToCloud = false;
          let quotaCharged = trackedJob.quotaCharged;
          if (recipes.length > 0) {
            const shouldChargeQuota = Boolean(effectiveUserId && !quotaCharged);
            const [, cloudResult] = await Promise.all([
              SyncService.saveToGlobalCache(sourceUrl, {
                recipes,
                primary: recipes[0],
                carouselCheckedV199: true,
              }),
              persistRecipesForAuthenticatedUser(effectiveUserId, recipes),
              shouldChargeQuota ? SyncService.incrementUsage(effectiveUserId) : Promise.resolve(),
            ]);
            persistedToCloud = cloudResult;
            if (shouldChargeQuota) {
              quotaCharged = true;
            }
          }

          await ExtractionJobService.saveJob({
            ...trackedJob,
            status: 'completed',
            recipes,
            quotaCharged,
            persistedToCloud,
          });

          return { primary: recipes.length > 0 ? recipes[0] : null, recipes, persistedToCloud };
        } catch (err: any) {
          await ExtractionJobService.saveJob({
            ...trackedJob,
            status: 'failed',
            error: err?.message || 'Extraction failed',
          });
          throw err;
        } finally {
          inFlightExtractions.delete(lockKey);
        }
      })();
      inFlightExtractions.set(lockKey, extractionPromise);
    }

    try {
      const result = await extractionPromise;
      const latestUsage = effectiveUserId ? await SyncService.checkUsageLimit(effectiveUserId) : undefined;
      if (result.multiDish) {
        return reply.send({
          success: true,
          jobId: trackedJob.jobId,
          jobToken,
          multiDish: true,
          batchId: result.batchId,
          sourceUrl: result.sourceUrl,
          platform: result.platform,
          groupLabel: result.groupLabel,
          captionText: result.captionText,
          dishes: result.dishes,
          quotaCost: 1,
          usage: latestUsage,
        });
      }
      const { primary, recipes, persistedToCloud } = result;
      const reqAvailableCols = Array.isArray((body as any).availableCollections) ? (body as any).availableCollections : [];
      const suggestedCollections = primary && reqAvailableCols.length > 0
        ? parser.suggestCollectionsFromRecipe(primary, reqAvailableCols)
        : [];
      return reply.send({
        success: true,
        deduplicatedInFlight: !isInitiator,
        jobId: trackedJob.jobId,
        jobToken,
        persistedToCloud: Boolean(persistedToCloud),
        suggestedCollections,
        recipe: primary,
        recipes,
        usage: latestUsage,
        ...(primary || {}),
      });
    } catch (err: any) {
      if (err instanceof UncertainRecipeError) {
        return reply.status(200).send({
          success: true,
          needsConfirmation: true,
          uncertainRecipe: true,
          message: err.message,
          reason: err.reason,
          candidateRecipe: err.candidateRecipe,
          persistedToCloud: false,
          jobId: trackedJob.jobId,
          jobToken,
        });
      }
      if (err instanceof NonRecipeContentError) {
        return reply.status(422).send({
          statusCode: 422,
          error: 'NOT_A_RECIPE',
          code: 'NOT_A_RECIPE',
          reasonCode: err.reasonCode,
          message: NOT_A_RECIPE_LINK_MESSAGE,
          subMessage: err.subMessage,
          jobId: trackedJob.jobId,
        });
      }
      const rawMessage = err?.message || '';
      const isUpstreamBusy = /\b(503|429)\b|high demand|UNAVAILABLE|overloaded/i.test(rawMessage);
      if (isUpstreamBusy) {
        return reply.status(503).send({
          statusCode: 503,
          error: 'AI_TEMPORARILY_UNAVAILABLE',
          code: 'AI_TEMPORARILY_UNAVAILABLE',
          message: 'שירות ה-AI עמוס זמנית כרגע. נסו שוב בעוד מספר שניות.',
          jobId: trackedJob.jobId,
        });
      }
      const message = rawMessage || 'לא הצלחנו לחלץ את המתכון מהקישור הזה — ייתכן שהפוסט פרטי, חסום לגישה או שאין בו טקסט מתכון.';
      const statusCode = err?.statusCode === 400 ? 400 : 422;
      return reply.status(statusCode).send({
        statusCode,
        error: statusCode === 400 ? 'Bad Request' : 'Unprocessable Entity',
        message,
        jobId: trackedJob.jobId,
      });
    }
  };

  // POST /api/v1/recipes/fast-parse
  fastify.post('/fast-parse', handleFastExtraction);

  // POST /api/v1/recipes/extract (Web client alias)
  fastify.post('/extract', handleFastExtraction);

  // POST /api/v1/recipes/extract-dish (FIX 1, 2 & 3: Extract a single chosen dish from a multi-dish carousel/list post)
  fastify.post('/extract-dish', async (
    request: FastifyRequest<{
      Body: {
        batchId?: string;
        sourceUrl?: string;
        platform?: string;
        groupLabel?: string;
        captionText?: string;
        totalDishes?: number;
        totalSelected?: number;
        allDishIds?: string[];
        dish?: {
          dishId?: string;
          slideIndex?: number;
          title?: string;
          summary?: string;
          imageUrl?: string;
          videoUrl?: string;
          slideText?: string;
          aiCompleted?: boolean;
          cropBox?: { x: number; y: number; w: number; h: number } | null;
          sharedSlideCount?: number;
        };
        userId?: string;
        confirmSaveAnyway?: boolean;
      };
    }>,
    reply: FastifyReply
  ) => {
    const body = request.body || {};
    const dish = body.dish;
    if (!dish || typeof dish.title !== 'string' || !dish.title.trim()) {
      return reply.status(400).send({
        error: 'Validation failed',
        message: 'Missing dish title for carousel extraction'
      });
    }

    const rawSourceUrl = typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : '';
    const sourceUrl = rawSourceUrl ? SyncService.normalizeSocialUrl(rawSourceUrl) : '';
    const effectiveUserId = resolveUserId(request, body.userId);
    const batchId = typeof body.batchId === 'string' && body.batchId.trim()
      ? body.batchId.trim()
      : ExtractionJobService.createJobId('batch');
    const dishId = dish.dishId || `dish_${dish.slideIndex || 1}`;
    const jobToken = ExtractionJobService.signJobToken(batchId, effectiveUserId);

    cleanupChargedBatches();
    const batchQuotaKey = `${effectiveUserId}:${batchId}`;
    const existingBatchLookup = await ExtractionJobService.getJob(batchId);
    const existingBatchJob = existingBatchLookup.state === 'found' && existingBatchLookup.job.ownerUserId === effectiveUserId
      ? existingBatchLookup.job
      : null;

    // Idempotent replay: if this exact dishId was already completed in this batch, return it with 0 extra quota & 0 duplicate save
    if (existingBatchJob && existingBatchJob.completedDishIds.includes(dishId)) {
      const existingRecipe = existingBatchJob.recipes.find(
        (r) => r.slideIndex === (Number(dish.slideIndex) || 1) && r.title === dish.title!.trim()
      ) || existingBatchJob.recipes.find((r) => r.title === dish.title!.trim());
      if (existingRecipe) {
        const latestUsage = effectiveUserId ? await SyncService.checkUsageLimit(effectiveUserId) : undefined;
        return reply.send({
          success: true,
          idempotentReplay: true,
          jobId: batchId,
          jobToken,
          recipe: existingRecipe,
          persistedToCloud: existingBatchJob.persistedToCloud,
          quotaCharged: false,
          usage: latestUsage,
        });
      }
    }

    const alreadyChargedForBatch = Boolean(
      chargedMultiDishBatches.has(batchQuotaKey) || existingBatchJob?.quotaCharged
    );

    // Only enforce quota if this multi-dish batch has not already paid its 1 extraction unit
    if (!alreadyChargedForBatch) {
      if (!(await enforceExtractionQuota(reply, effectiveUserId))) {
        return;
      }
    }

    try {
      const platform = (['instagram', 'tiktok', 'facebook', 'youtube', 'web'].includes(body.platform || '')
        ? body.platform
        : ExtractorService.detectPlatform(sourceUrl || 'https://instagram.com')) as any;

      const recipe = await parser.extractSingleDishFromMultiPost({
        sourceUrl,
        platform,
        groupLabel: typeof body.groupLabel === 'string' && body.groupLabel.trim() ? body.groupLabel.trim() : 'מתכוני קרוסלה',
        captionText: typeof body.captionText === 'string' ? body.captionText : undefined,
        totalDishes: Math.max(2, Number(body.totalDishes) || 2),
        confirmSaveAnyway: Boolean(body.confirmSaveAnyway),
        dish: {
          dishId,
          slideIndex: Math.max(1, Number(dish.slideIndex) || 1),
          title: dish.title.trim(),
          summary: typeof dish.summary === 'string' ? dish.summary : '',
          imageUrl: typeof dish.imageUrl === 'string' ? dish.imageUrl : undefined,
          videoUrl: typeof dish.videoUrl === 'string' ? dish.videoUrl : undefined,
          slideText: typeof dish.slideText === 'string' ? dish.slideText : undefined,
          aiCompleted: Boolean(dish.aiCompleted),
          cropBox: validateNormalizedCropBox(dish.cropBox),
          sharedSlideCount: Number(dish.sharedSlideCount) || 1,
        }
      });

      await Promise.race([
        persistExtractedRecipeImages([recipe]),
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]);
      storage.save(recipe);

      // Durable server-side cloud save & quota charge in parallel (FIX 1A & 1D)
      const shouldChargeQuota = Boolean(effectiveUserId && !alreadyChargedForBatch);
      const [persistedToCloud] = await Promise.all([
        persistRecipesForAuthenticatedUser(effectiveUserId, [recipe]),
        shouldChargeQuota
          ? SyncService.incrementUsage(effectiveUserId!).then(() => {
              chargedMultiDishBatches.set(batchQuotaKey, Date.now());
            })
          : Promise.resolve(),
      ]);
      const quotaCharged = shouldChargeQuota;

      // Incrementally record completed & pending dishes + fetch latest usage in parallel
      const [, latestUsage] = await Promise.all([
        ExtractionJobService.appendCarouselDishResult({
          jobId: batchId,
          ownerUserId: effectiveUserId,
          dishId,
          recipe,
          totalExpected: body.totalSelected || (Array.isArray(body.allDishIds) ? body.allDishIds.length : undefined),
          allDishIds: Array.isArray(body.allDishIds) ? body.allDishIds : undefined,
          persistedToCloud,
          quotaCharged: quotaCharged || alreadyChargedForBatch,
          sourceUrl,
          groupLabel: body.groupLabel,
        }),
        effectiveUserId ? SyncService.checkUsageLimit(effectiveUserId) : Promise.resolve(undefined),
      ]);
      return reply.send({
        success: true,
        jobId: batchId,
        jobToken,
        recipe,
        persistedToCloud,
        quotaCharged,
        usage: latestUsage,
      });
    } catch (err: any) {
      if (err instanceof UncertainRecipeError) {
        return reply.status(200).send({
          success: true,
          needsConfirmation: true,
          uncertainRecipe: true,
          message: err.message,
          reason: err.reason,
          candidateRecipe: err.candidateRecipe,
          persistedToCloud: false,
          jobId: batchId,
          jobToken,
        });
      }
      if (err instanceof NonRecipeContentError) {
        return reply.status(422).send({
          statusCode: 422,
          error: 'NOT_A_RECIPE',
          code: 'NOT_A_RECIPE',
          reasonCode: err.reasonCode,
          message: err.message,
          subMessage: err.subMessage,
          jobId: batchId,
        });
      }
      const rawMessage = err?.message || '';
      if (/\b(503|429)\b|high demand|UNAVAILABLE|overloaded/i.test(rawMessage)) {
        return reply.status(503).send({
          statusCode: 503,
          error: 'AI_TEMPORARILY_UNAVAILABLE',
          code: 'AI_TEMPORARILY_UNAVAILABLE',
          message: 'שירות ה-AI עמוס זמנית כרגע. נסו שוב בעוד מספר שניות.',
          jobId: batchId,
        });
      }
      const message = rawMessage || 'לא הצלחנו לחלץ את המתכון מהשקופית הזו.';
      return reply.status(422).send({
        statusCode: 422,
        error: 'Unprocessable Entity',
        message,
        jobId: batchId,
      });
    }
  });

  // POST /api/v1/recipes/extract-content (P9 & FIX 1: Extract recipe from pasted text or uploaded screenshot/photo)
  fastify.post('/extract-content', { bodyLimit: 10 * 1024 * 1024 }, async (
    request: FastifyRequest<{ Body: { text?: string; imageBase64?: string; mimeType?: string; userId?: string; jobId?: string; confirmSaveAnyway?: boolean } }>,
    reply: FastifyReply
  ) => {
    const body = (request.body || {}) as { text?: string; imageBase64?: string; mimeType?: string; userId?: string; jobId?: string; confirmSaveAnyway?: boolean };
    const confirmSaveAnyway = Boolean(body.confirmSaveAnyway);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim() : '';
    const mimeType = typeof body.mimeType === 'string' && body.mimeType.startsWith('image/') ? body.mimeType : 'image/jpeg';

    if (!text && !imageBase64) {
      return reply.status(400).send({
        error: 'Validation failed',
        message: 'נא להדביק טקסט של מתכון או להעלות תמונה / צילום מסך.'
      });
    }

    const effectiveUserId = resolveUserId(request, body.userId);
    const { job: trackedJob, jobToken, alreadyExisted } = await ExtractionJobService.initJob({
      jobId: body.jobId,
      ownerUserId: effectiveUserId,
      mode: imageBase64 ? 'image' : 'text',
    });

    if (alreadyExisted && trackedJob.status === 'completed') {
      const latestUsage = effectiveUserId ? await SyncService.checkUsageLimit(effectiveUserId) : undefined;
      const primary = trackedJob.recipes[0] || null;
      return reply.send({
        success: true,
        idempotentReplay: true,
        jobId: trackedJob.jobId,
        jobToken,
        persistedToCloud: trackedJob.persistedToCloud,
        recipe: primary,
        recipes: trackedJob.recipes,
        usage: latestUsage,
        ...(primary || {}),
      });
    }

    if (!trackedJob.quotaCharged) {
      if (!(await enforceExtractionQuota(reply, effectiveUserId))) {
        await ExtractionJobService.saveJob({ ...trackedJob, status: 'failed', error: 'QUOTA_EXCEEDED' });
        return;
      }
    }

    const raw = {
      sourceUrl: '', // No external social link for manually pasted text or screenshots
      sourceType: (imageBase64 ? 'image' : 'text') as 'image' | 'text',
      platform: 'web' as const,
      titleHint: 'מתכון מיובא',
      captionText: text || 'מתכון מתמונה / צילום מסך שהועלה על ידי המשתמש',
      hasDirectCaption: Boolean(text),
      inlineImageBase64: imageBase64 || undefined,
      inlineImageMimeType: imageBase64 ? mimeType : undefined,
    };

    const extractStartedAt = Date.now();
    let recipes;
    try {
      recipes = await parser.parseToRecipes(raw, { confirmSaveAnyway });
    } catch (err: any) {
      const elapsedMs = Date.now() - extractStartedAt;
      const errMsg = err?.message ? String(err.message) : 'Extraction failed';
      await ExtractionJobService.saveJob({
        ...trackedJob,
        status: 'failed',
        error: errMsg,
      });
      if (err instanceof UncertainRecipeError) {
        return reply.status(200).send({
          success: true,
          needsConfirmation: true,
          uncertainRecipe: true,
          message: err.message,
          reason: err.reason,
          candidateRecipe: err.candidateRecipe,
          persistedToCloud: false,
          jobId: trackedJob.jobId,
          jobToken,
        });
      }
      if (err instanceof NonRecipeContentError) {
        return reply.status(422).send({
          statusCode: 422,
          error: 'NOT_A_RECIPE',
          code: 'NOT_A_RECIPE',
          reasonCode: err.reasonCode,
          message: err.message,
          subMessage: err.subMessage,
          jobId: trackedJob.jobId,
        });
      }
      const isTimeout = err?.name === 'AbortError' || err?.name === 'TimeoutError' || /abort|timeout|timed out|ETIMEDOUT/i.test(errMsg);
      if (isTimeout) {
        request.log.error(
          { err, message: errMsg, errName: err?.name, elapsedMs, mode: imageBase64 ? 'image' : 'text', jobId: trackedJob.jobId },
          '[EXTRACT_CONTENT_TIMEOUT] Recipe extraction timed out or was aborted after automatic retry'
        );
        return reply.status(504).send({
          error: 'EXTRACTION_TIMEOUT',
          retryable: true,
          message: 'חילוץ המתכון לקח יותר מדי זמן. הטקסט נשמר — נסו שוב בלחיצה על נסה שוב.',
          detail: errMsg,
          jobId: trackedJob.jobId,
        });
      }
      request.log.error(
        { err, message: errMsg, errName: err?.name, elapsedMs, mode: imageBase64 ? 'image' : 'text', jobId: trackedJob.jobId, stack: err?.stack },
        '[EXTRACT_CONTENT] Failed to extract recipe from text/image'
      );
      const isUpstreamBusy = /\b(503|429)\b|high demand|UNAVAILABLE|overloaded/i.test(errMsg);
      if (isUpstreamBusy) {
        return reply.status(503).send({
          statusCode: 503,
          error: 'AI_TEMPORARILY_UNAVAILABLE',
          code: 'AI_TEMPORARILY_UNAVAILABLE',
          retryable: true,
          message: 'שירות ה-AI עמוס זמנית כרגע. נסו שוב בעוד מספר שניות.',
          jobId: trackedJob.jobId,
        });
      }
      const isMissingKey = /GEMINI_API_KEY|מפתח ה-AI/i.test(errMsg);
      return reply.status(500).send({
        error: isMissingKey ? 'MISSING_AI_API_KEY' : 'Extraction failed',
        message: isMissingKey
          ? 'מפתח ה-AI (GEMINI_API_KEY) אינו מוגדר בסביבת השרת. יש להגדיר אותו בהגדרות Vercel.'
          : 'אירעה תקלה זמנית בשרת העיבוד. ניתן לנסות שוב בעוד רגע.',
        detail: errMsg,
        jobId: trackedJob.jobId,
      });
    }
    await persistExtractedRecipeImages(recipes);
    for (const r of recipes) {
      storage.save(r);
    }

    const persistedToCloud = await persistRecipesForAuthenticatedUser(effectiveUserId, recipes);

    let latestUsage = undefined;
    let quotaCharged = trackedJob.quotaCharged;
    if (recipes.length > 0 && effectiveUserId) {
      if (!quotaCharged) {
        await SyncService.incrementUsage(effectiveUserId);
        quotaCharged = true;
      }
      latestUsage = await SyncService.checkUsageLimit(effectiveUserId);
    }

    await ExtractionJobService.saveJob({
      ...trackedJob,
      status: 'completed',
      recipes,
      quotaCharged,
      persistedToCloud,
    });

    const primary = recipes.length > 0 ? recipes[0] : null;
    const reqAvailableCols = Array.isArray((body as any).availableCollections) ? (body as any).availableCollections : [];
    const suggestedCollections = primary && reqAvailableCols.length > 0
      ? parser.suggestCollectionsFromRecipe(primary, reqAvailableCols)
      : [];
    return reply.send({
      success: true,
      jobId: trackedJob.jobId,
      jobToken,
      persistedToCloud,
      suggestedCollections,
      recipe: primary,
      recipes,
      usage: latestUsage,
      ...(primary || {}),
    });
  });

  // GET /api/v1/recipes/trends (Live Culinary Social Media Trends)
  fastify.get('/trends', async (request, reply) => {
    const { category, platform, search, sort } = request.query as {
      category?: string;
      platform?: string;
      search?: string;
      sort?: string;
    };
    const trendService = TrendDiscoveryService.getInstance();
    const trendsResponse = await trendService.getTrends(category, platform, search);

    let viewerUserId: string | null = null;
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const session = AuthService.verifySessionToken(authHeader.substring(7));
      if (
        session &&
        session.userId &&
        !session.userId.startsWith('guest_') &&
        !session.userId.startsWith('usr_guest_') &&
        !session.userId.startsWith('anon_')
      ) {
        viewerUserId = session.userId;
      }
    }

    const trendIds = trendsResponse.trends
      .map((t) => t.recipe?.id || t.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    const ratingsById =
      trendIds.length > 0
        ? await RatingsService.getBatchRatingSummaries(trendIds, viewerUserId)
        : {};

    let enrichedTrends = trendsResponse.trends.map((t) => {
      const ratingKey = t.recipe?.id || t.id;
      const rating = ratingsById[ratingKey];
      return {
        ...t,
        rating,
        ...(t.recipe ? { recipe: { ...t.recipe, rating } } : {}),
      };
    });

    if (sort === 'top_rated') {
      enrichedTrends = [...enrichedTrends]
        .sort((a, b) => {
          const scoreDiff = (b.rating?.bayesianScore ?? -1) - (a.rating?.bayesianScore ?? -1);
          if (scoreDiff !== 0) return scoreDiff;
          return (a.rank ?? 0) - (b.rank ?? 0);
        })
        .map((t, idx) => ({ ...t, rank: idx + 1 }));
    }

    return reply
      .header(
        'Cache-Control',
        viewerUserId ? 'private, no-store' : 'public, s-maxage=60, stale-while-revalidate=300'
      )
      .send({
        ...trendsResponse,
        trends: enrichedTrends,
      });
  });

  // GET /api/v1/recipes (List all stored recipes)
  fastify.get('/', async (_request, reply) => {
    const recipes = storage.getAll();
    return reply.send({
      recipes,
      total: recipes.length
    });
  });

  // GET /api/v1/recipes/:id (Get single recipe)
  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const recipe = storage.getById(id);

    if (!recipe) {
      return reply.status(404).send({ error: 'Recipe not found' });
    }

    return reply.send(recipe);
  });

  // DELETE /api/v1/recipes/:id (Delete recipe, auto-revoke single-recipe share & clean user collections if authenticated)
  fastify.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const success = storage.delete(id);
    const effectiveUserId = resolveUserId(request);
    if (effectiveUserId && !effectiveUserId.startsWith('anon_')) {
      await GrowthStoreService.revokeSharesForDeletedRecipe(effectiveUserId, id);
      await CuratedCollectionsService.removeRecipeFromUserCollections(effectiveUserId, id);
    }

    if (!success) {
      return reply.status(404).send({ error: 'Recipe not found' });
    }

    return reply.send({ success: true, message: 'Recipe deleted' });
  });

  // GET /api/v1/recipes/image-proxy (Safe server-side proxy for expiring / hotlink-protected social thumbnails)
  const ALLOWED_CDN_DOMAINS = [
    'cdninstagram.com',
    'fbcdn.net',
    'instagram.com',
    'tiktokcdn.com',
    'tiktokcdn-us.com',
    'tiktokcdn-eu.com',
    'tiktokcdn-in.com',
    'byteoversea.com',
    'ibyteimg.com',
    'muscdn.com',
    'tiktokv.com',
    'ytimg.com',
    'ggpht.com',
    'res.cloudinary.com',
  ];

  const IMAGE_PROXY_CACHE_MAX_ENTRIES = 100;
  const IMAGE_PROXY_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
  interface ImageProxyCacheEntry {
    buffer: Buffer;
    contentType: string;
    expiresAt: number;
  }
  const imageProxyCache = new Map<string, ImageProxyCacheEntry>();

  function getCachedProxyImage(key: string): ImageProxyCacheEntry | null {
    const entry = imageProxyCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      imageProxyCache.delete(key);
      return null;
    }
    imageProxyCache.delete(key);
    imageProxyCache.set(key, entry);
    return entry;
  }

  function setCachedProxyImage(key: string, buffer: Buffer, contentType: string): void {
    if (imageProxyCache.has(key)) {
      imageProxyCache.delete(key);
    } else if (imageProxyCache.size >= IMAGE_PROXY_CACHE_MAX_ENTRIES) {
      const oldestKey = imageProxyCache.keys().next().value;
      if (oldestKey !== undefined) {
        imageProxyCache.delete(oldestKey);
      }
    }
    imageProxyCache.set(key, {
      buffer,
      contentType,
      expiresAt: Date.now() + IMAGE_PROXY_CACHE_TTL_MS,
    });
  }

  fastify.get('/image-proxy', async (request: FastifyRequest<{ Querystring: { url?: string; category?: string; title?: string; crop?: string } }>, reply: FastifyReply) => {
    const targetUrl = request.query?.url;
    const cropParam = request.query?.crop;
    const sendProxyError = (status: number, error: string) =>
      reply
        .status(status)
        .header('Cache-Control', 'no-store')
        .header('Access-Control-Allow-Origin', '*')
        .send({ error });

    // If a crop was requested for a multi-dish slide, validate strictly; never serve an uncropped multi-dish slide on malformed crop!
    const requestedCropBox = cropParam ? parseCropParam(cropParam) : null;
    if (cropParam && !requestedCropBox) {
      return sendProxyError(400, 'Malformed crop parameter');
    }

    if (!targetUrl || typeof targetUrl !== 'string') {
      return sendProxyError(400, 'Missing image URL');
    }

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return sendProxyError(400, 'Invalid image URL');
    }

    // Validate protocol - strictly HTTPS
    if (parsed.protocol !== 'https:') {
      return sendProxyError(400, 'Invalid image URL protocol');
    }

    // Domain Whitelist: only permitted social media / storage CDNs
    const hostname = parsed.hostname.toLowerCase();
    const isAllowedDomain = ALLOWED_CDN_DOMAINS.some(
      domain => hostname === domain || hostname.endsWith('.' + domain)
    );

    if (!isAllowedDomain) {
      return sendProxyError(400, 'Disallowed image host');
    }

    // Prevent SSRF to internal/private IPs
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname === '::1' ||
      hostname === '169.254.169.254' ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.local')
    ) {
      return sendProxyError(400, 'Disallowed internal image host');
    }

    const cacheKey = `${targetUrl}|${cropParam || ''}`;
    const cached = getCachedProxyImage(cacheKey);
    if (cached) {
      return reply
        .header('Content-Type', cached.contentType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Disposition', 'inline')
        .header('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800')
        .header('Access-Control-Allow-Origin', '*')
        .send(cached.buffer);
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      let safeContentType = 'image/jpeg';
      let buffer: Buffer;

      try {
        const response = await fetch(targetUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          },
        });

        if (!response.ok) {
          const status = response.status === 404 || response.status === 410 ? 404 : 502;
          return sendProxyError(status, `Upstream image fetch failed (${response.status})`);
        }

        const rawContentType = (response.headers.get('content-type') || '').toLowerCase();
        // Whitelist only safe raster image content types (prevent SVG XSS)
        if (rawContentType.includes('image/webp')) safeContentType = 'image/webp';
        else if (rawContentType.includes('image/png')) safeContentType = 'image/png';
        else if (rawContentType.includes('image/avif')) safeContentType = 'image/avif';
        else if (rawContentType.includes('image/gif')) safeContentType = 'image/gif';
        else if (rawContentType.includes('image/jpeg') || rawContentType.includes('image/jpg')) safeContentType = 'image/jpeg';
        else {
          // Disallowed image type (e.g. svg or html masquerading)
          return sendProxyError(502, 'Invalid upstream image content type');
        }

        const contentLength = Number(response.headers.get('content-length') || 0);
        if (contentLength > 5 * 1024 * 1024) { // Max 5MB
          return sendProxyError(502, 'Upstream image exceeds 5MB limit');
        }

        const arrayBuffer = await response.arrayBuffer();
        buffer = Buffer.from(arrayBuffer);
        if (buffer.byteLength > 5 * 1024 * 1024) {
          return sendProxyError(502, 'Upstream image exceeds 5MB limit');
        }

        if (requestedCropBox) {
          const cropped = cropImageBuffer(buffer, safeContentType, requestedCropBox);
          if (!cropped) {
            // Never return an uncropped multi-dish slide when per-dish crop fails
            return sendProxyError(502, 'Failed to crop upstream image');
          }
          buffer = cropped.buffer;
          safeContentType = cropped.contentType;
        }
      } finally {
        clearTimeout(timeoutId);
      }

      setCachedProxyImage(cacheKey, buffer, safeContentType);

      return reply
        .header('Content-Type', safeContentType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Disposition', 'inline')
        .header('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800')
        .header('Access-Control-Allow-Origin', '*')
        .send(buffer);
    } catch {
      return sendProxyError(502, 'Failed to fetch upstream image');
    }
  });

  // POST /api/v1/recipes/ingredient-substitutes (AI fallback for missing static substitutes; zero quota cost)
  const IngredientSubstitutesRequestSchema = z.object({
    ingredientName: z.string().trim().min(1, 'Ingredient name is required').max(120),
    recipeTitle: z.string().trim().max(200).optional(),
    kosherConstraint: z.string().trim().max(40).optional(),
    activeFilter: z.enum(['all', 'closest', 'healthy', 'gf', 'df', 'vegan']).optional(),
  });

  const SUBSTITUTE_CACHE_MAX_ENTRIES = 200;
  const SUBSTITUTE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
  interface SubstituteCacheEntry {
    substitutes: Awaited<ReturnType<LlmParserService['suggestIngredientSubstitutes']>>;
    expiresAt: number;
  }
  const substituteLruCache = new Map<string, SubstituteCacheEntry>();

  function getCachedSubstitute(key: string): SubstituteCacheEntry['substitutes'] | null {
    const entry = substituteLruCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      substituteLruCache.delete(key);
      return null;
    }
    // Refresh LRU recency
    substituteLruCache.delete(key);
    substituteLruCache.set(key, entry);
    return entry.substitutes;
  }

  function setCachedSubstitute(key: string, substitutes: SubstituteCacheEntry['substitutes']): void {
    if (substituteLruCache.has(key)) {
      substituteLruCache.delete(key);
    } else if (substituteLruCache.size >= SUBSTITUTE_CACHE_MAX_ENTRIES) {
      const oldestKey = substituteLruCache.keys().next().value;
      if (oldestKey !== undefined) {
        substituteLruCache.delete(oldestKey);
      }
    }
    substituteLruCache.set(key, {
      substitutes,
      expiresAt: Date.now() + SUBSTITUTE_CACHE_TTL_MS,
    });
  }

  const SUBSTITUTE_RATE_LIMIT_MAX = 20;
  const SUBSTITUTE_RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
  const substituteRateMap = new Map<string, { count: number; resetAt: number }>();

  function checkSubstituteRateLimit(ip: string): { allowed: boolean; retryAfterSeconds?: number } {
    const now = Date.now();
    if (substituteRateMap.size > 1000) {
      for (const [k, v] of substituteRateMap.entries()) {
        if (now > v.resetAt) substituteRateMap.delete(k);
      }
    }
    const existing = substituteRateMap.get(ip);
    if (!existing || now > existing.resetAt) {
      substituteRateMap.set(ip, { count: 1, resetAt: now + SUBSTITUTE_RATE_LIMIT_WINDOW_MS });
      return { allowed: true };
    }
    if (existing.count >= SUBSTITUTE_RATE_LIMIT_MAX) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    existing.count += 1;
    return { allowed: true };
  }

  fastify.post('/ingredient-substitutes', async (request, reply) => {
    const parsed = IngredientSubstitutesRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Validation failed',
        details: parsed.error.format(),
      });
    }

    const clientIp =
      request.ip ||
      (typeof request.headers['x-forwarded-for'] === 'string'
        ? request.headers['x-forwarded-for'].split(',')[0].trim()
        : '') ||
      '127.0.0.1';

    const rateCheck = checkSubstituteRateLimit(clientIp);
    if (!rateCheck.allowed) {
      if (rateCheck.retryAfterSeconds !== undefined) {
        reply.header('Retry-After', String(rateCheck.retryAfterSeconds));
      }
      return reply.status(429).send({
        error: 'AI_RATE_LIMITED',
        code: 'AI_RATE_LIMITED',
        retryAfter: rateCheck.retryAfterSeconds,
        message: 'בוצעו יותר מדי בקשות לתחליפים בדקה האחרונה. נסו שוב בעוד מספר שניות.',
      });
    }

    const { ingredientName, recipeTitle, kosherConstraint, activeFilter } = parsed.data;
    const effectiveFilter = activeFilter && activeFilter !== 'all' ? activeFilter : undefined;
    const cacheKey = `${ingredientName.toLowerCase()}|${(kosherConstraint || '').toLowerCase()}|${(effectiveFilter || '').toLowerCase()}`;

    const cached = getCachedSubstitute(cacheKey);
    if (cached) {
      return {
        ingredientName,
        substitutes: cached,
        cached: true,
      };
    }

    try {
      const substitutes = await parser.suggestIngredientSubstitutes({
        ingredientName,
        recipeTitle,
        kosherConstraint,
        activeFilter: effectiveFilter,
      });
      if (Array.isArray(substitutes) && substitutes.length > 0) {
        setCachedSubstitute(cacheKey, substitutes);
      }
      return {
        ingredientName,
        substitutes,
        cached: false,
      };
    } catch (err: any) {
      if (err instanceof IngredientSubstituteAiError) {
        const statusMap: Record<IngredientSubstituteAiError['code'], number> = {
          AI_NOT_CONFIGURED: 503,
          AI_UPSTREAM_ERROR: 502,
          AI_TIMEOUT: 504,
          AI_BAD_RESPONSE: 502,
          AI_RATE_LIMITED: 429,
          AUTH_REQUIRED: 401,
        };
        const statusCode = statusMap[err.code] ?? err.statusCode ?? 502;
        if (statusCode === 429 && err.retryAfterSeconds !== undefined) {
          reply.header('Retry-After', String(err.retryAfterSeconds));
        }
        console.warn(`[SubstitutesAI] ingredient="${ingredientName}" code=${err.code} status=${statusCode}`);
        return reply.status(statusCode).send({
          error: err.code,
          code: err.code,
          ...(err.retryAfterSeconds !== undefined ? { retryAfter: err.retryAfterSeconds } : {}),
          message: err.message,
        });
      }

      const isTimeout =
        err?.name === 'TimeoutError' ||
        err?.name === 'AbortError' ||
        (typeof err?.message === 'string' && /timeout|aborted/i.test(err.message));
      if (isTimeout) {
        console.warn(`[SubstitutesAI] ingredient="${ingredientName}" code=AI_TIMEOUT status=504`);
        return reply.status(504).send({
          error: 'AI_TIMEOUT',
          code: 'AI_TIMEOUT',
          message: 'הבקשה להצעת תחליפים ארכה זמן רב מדי. נסו שוב.',
        });
      }
      console.warn(`[SubstitutesAI] ingredient="${ingredientName}" code=AI_UPSTREAM_ERROR status=502`);
      return reply.status(502).send({
        error: 'AI_UPSTREAM_ERROR',
        code: 'AI_UPSTREAM_ERROR',
        message: 'שירות הצעות התחליפים אינו זמין כרגע. נסו שוב מאוחר יותר.',
      });
    }
  });
};
