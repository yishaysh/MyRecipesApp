import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { AuthService, UserSession } from '../services/auth.service.js';
import {
  MAX_BATCH_RECIPE_IDS,
  RatingsError,
  RatingsService,
} from '../services/ratings.service.js';

const WRITE_LIMIT_PER_USER_PER_MIN = 30;
const WRITE_LIMIT_PER_USER_RECIPE_PER_MIN = 15;
const RATE_WINDOW_MS = 60_000;

const userWriteBuckets = new Map<string, { count: number; resetAt: number }>();
const userRecipeWriteBuckets = new Map<string, { count: number; resetAt: number }>();

export function resetRatingRateLimitsForTests(): void {
  userWriteBuckets.clear();
  userRecipeWriteBuckets.clear();
}

function consumeBucket(
  buckets: Map<string, { count: number; resetAt: number }>,
  key: string,
  limit: number,
  now: number
): boolean {
  const bucket = buckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  bucket.count++;
  return bucket.count <= limit;
}

function checkRatingWriteRateLimit(userId: string, recipeId: string, reply: FastifyReply): boolean {
  const now = Date.now();
  const withinUserLimit = consumeBucket(userWriteBuckets, userId, WRITE_LIMIT_PER_USER_PER_MIN, now);
  const withinPairLimit = consumeBucket(
    userRecipeWriteBuckets,
    `${userId}:${recipeId}`,
    WRITE_LIMIT_PER_USER_RECIPE_PER_MIN,
    now
  );

  if (!withinUserLimit || !withinPairLimit) {
    reply.status(429).send({
      error: 'RATE_LIMITED',
      message: 'בוצעו יותר מדי פעולות דירוג בדקה האחרונה. נסו שוב בעוד רגע.',
    });
    return false;
  }
  return true;
}

function isGuestOrAnonymousSession(session: UserSession | null): boolean {
  if (!session || !session.userId) return true;
  const email = String(session.email || '').toLowerCase();
  return (
    session.userId.startsWith('usr_guest_') ||
    session.userId.startsWith('guest_') ||
    session.userId.startsWith('anon_') ||
    email.endsWith('@guest.myrecipes.app') ||
    email.endsWith('@guest.myrecipes.local')
  );
}

/**
 * Extracts a verified non-guest user session from the Authorization Bearer JWT.
 * Never trusts client-supplied userId fields in request body or query params.
 */
function extractOptionalRegisteredUserId(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const session = AuthService.verifySessionToken(authHeader.substring(7));
  if (isGuestOrAnonymousSession(session)) {
    return null;
  }
  return session!.userId;
}

function requireGoogleRegisteredUser(request: FastifyRequest, reply: FastifyReply): UserSession | null {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    reply.status(401).send({
      error: 'AUTH_REQUIRED',
      message: 'יש להתחבר עם חשבון Google כדי לדרג מתכונים',
    });
    return null;
  }
  const session = AuthService.verifySessionToken(authHeader.substring(7));
  if (isGuestOrAnonymousSession(session)) {
    reply.status(401).send({
      error: 'AUTH_REQUIRED',
      message: 'יש להתחבר עם חשבון Google כדי לדרג מתכונים',
    });
    return null;
  }
  return session!;
}

function handleRatingsError(reply: FastifyReply, err: unknown) {
  if (err instanceof RatingsError) {
    return reply.status(err.statusCode).send({
      error: err.code,
      message: err.message,
    });
  }
  console.error('[RatingsRouteError]', err);
  return reply.status(500).send({
    error: 'INTERNAL_ERROR',
    message: 'אירעה שגיאה בשמירת הדירוג. נסו שוב בעוד רגע.',
  });
}

export const ratingsRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // POST /api/v1/recipes/ratings/batch - Batched rating summaries (max 200 IDs, zero N+1)
  fastify.post('/api/v1/recipes/ratings/batch', async (request, reply) => {
    const body = (request.body || {}) as { recipeIds?: unknown };
    if (!Array.isArray(body.recipeIds)) {
      return reply.status(400).send({
        error: 'INVALID_RECIPE_IDS',
        message: 'יש לשלוח מערך של מזהי מתכונים',
      });
    }
    if (body.recipeIds.length > MAX_BATCH_RECIPE_IDS) {
      return reply.status(400).send({
        error: 'BATCH_LIMIT_EXCEEDED',
        message: `ניתן לבקש עד ${MAX_BATCH_RECIPE_IDS} מתכונים בבקשה אחת`,
      });
    }

    const recipeIds = body.recipeIds
      .filter((id): id is string => typeof id === 'string')
      .map((id) => id.trim())
      .filter((id) => id.length > 0);

    const viewerUserId = extractOptionalRegisteredUserId(request);

    try {
      const ratings = await RatingsService.getBatchRatingSummaries(recipeIds, viewerUserId);
      return reply.send({ ratings });
    } catch (err) {
      return handleRatingsError(reply, err);
    }
  });

  // GET /api/v1/recipes/:id/rating - Public/guest-readable rating summary for shared recipes
  fastify.get('/api/v1/recipes/:id/rating', async (request, reply) => {
    const { id } = request.params as { id: string };
    const viewerUserId = extractOptionalRegisteredUserId(request);

    try {
      const summary = await RatingsService.getRatingSummary(id, viewerUserId);
      if (!summary.eligible) {
        return reply.status(403).send({
          error: 'RECIPE_NOT_SHARED',
          message: 'ניתן לדרג רק מתכונים משותפים',
        });
      }
      return reply.send(summary);
    } catch (err) {
      return handleRatingsError(reply, err);
    }
  });

  // Shared upsert handler for POST and PUT /api/v1/recipes/:id/rating
  const handleUpsertRating = async (request: FastifyRequest, reply: FastifyReply) => {
    const session = requireGoogleRegisteredUser(request, reply);
    if (!session) return;

    const { id } = request.params as { id: string };
    if (!checkRatingWriteRateLimit(session.userId, id, reply)) return;

    const body = (request.body || {}) as { stars?: unknown };

    try {
      const result = await RatingsService.upsertRating({
        recipeId: id,
        userId: session.userId,
        stars: body.stars,
      });
      return reply.send({
        success: true,
        isUpdate: result.isUpdate,
        rating: result.rating,
      });
    } catch (err) {
      return handleRatingsError(reply, err);
    }
  };

  fastify.post('/api/v1/recipes/:id/rating', handleUpsertRating);
  fastify.put('/api/v1/recipes/:id/rating', handleUpsertRating);

  // DELETE /api/v1/recipes/:id/rating - Remove caller's own rating
  fastify.delete('/api/v1/recipes/:id/rating', async (request, reply) => {
    const session = requireGoogleRegisteredUser(request, reply);
    if (!session) return;

    const { id } = request.params as { id: string };
    if (!checkRatingWriteRateLimit(session.userId, id, reply)) return;

    try {
      const rating = await RatingsService.deleteRating({
        recipeId: id,
        userId: session.userId,
      });
      return reply.send({
        success: true,
        rating,
      });
    } catch (err) {
      return handleRatingsError(reply, err);
    }
  });
};
