import crypto from 'node:crypto';
import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { AuthService } from '../services/auth.service.js';
import { SyncService } from '../services/sync.service.js';
import { EntitlementService } from '../services/entitlement.service.js';
import { CuratedCollectionsService } from '../services/curated-collections.service.js';
import { RatingsService } from '../services/ratings.service.js';
import { buildGuestSetCookieHeader, extractVerifiedGuestIdFromRequest } from '../services/guest-cookie.util.js';

function isRegisteredUserId(userId: string | null | undefined, email?: string | null): boolean {
  if (!userId) return false;
  const lowerEmail = String(email || '').toLowerCase();
  if (
    userId.startsWith('usr_guest_') ||
    userId.startsWith('guest_') ||
    userId.startsWith('anon_') ||
    userId === 'guest' ||
    lowerEmail.endsWith('@guest.myrecipes.app') ||
    lowerEmail.endsWith('@guest.myrecipes.local')
  ) {
    return false;
  }
  return true;
}

/**
 * Shared handler for GET /api/v1/bootstrap (and /api/v1/sync/bootstrap).
 * Hydrates usage, entitlement, user collections/preferences, and showcase in one round-trip.
 */
export async function handleBootstrapRequest(request: FastifyRequest, reply: FastifyReply) {
  let session = null;
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    session = AuthService.verifySessionToken(authHeader.substring(7));
  }

  const cookieGuestId = !session
    ? extractVerifiedGuestIdFromRequest(request.headers as Record<string, string | string[] | undefined>)
    : null;
  const effectiveUserId = session?.userId || cookieGuestId || 'guest';
  const viewerUserId = session && isRegisteredUserId(session.userId, session.email) ? session.userId : null;

  const [
    entitlement,
    usage,
    collections,
    preferences,
    ownerBranding,
    curatedRecipes,
    curatedCollections,
  ] = await Promise.all([
    EntitlementService.getEntitlement(effectiveUserId),
    SyncService.checkUsageLimit(effectiveUserId),
    session?.userId ? CuratedCollectionsService.listUserCollections(session.userId) : Promise.resolve([]),
    session?.userId ? CuratedCollectionsService.getUserPreferences(session.userId) : Promise.resolve(null),
    CuratedCollectionsService.getOwnerSettings(),
    CuratedCollectionsService.listCuratedRecipes({ publishedOnly: true }),
    CuratedCollectionsService.listCuratedCollections({ publishedOnly: true }),
  ]);

  const ratingsByRecipeId = curatedRecipes.length > 0
    ? await RatingsService.getBatchRatingSummaries(
        curatedRecipes.map((r) => r.id),
        viewerUserId,
        { skipEligibilityCheck: true }
      )
    : {};

  const enrichedRecipes = curatedRecipes.map((r) => ({
    ...r,
    rating: ratingsByRecipeId[r.id],
  }));

  return reply
    .header('Cache-Control', 'private, no-store')
    .send({
      usage,
      entitlement,
      collections,
      preferences,
      showcase: {
        ownerBranding,
        curatedRecipes: enrichedRecipes,
        collections: curatedCollections,
        totalPublishedRecipes: enrichedRecipes.length,
        totalPublishedCollections: curatedCollections.length,
      },
    });
}

export const syncRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // Helper to extract session
  const getSession = (request: any, reply: any) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      reply.status(401).send({ error: 'Unauthorized: Missing token' });
      return null;
    }
    const token = authHeader.substring(7);
    const session = AuthService.verifySessionToken(token);
    if (!session) {
      reply.status(401).send({ error: 'Unauthorized: Invalid token' });
      return null;
    }
    return session;
  };

  // Helper to normalize incoming tombstones + legacy deletedIds array
  const normalizeIncomingTombstones = (tombstones?: any[], deletedIds?: string[]) => {
    const combined: Array<{
      recipeId?: string;
      id?: string;
      sourceUrl?: string | null;
      sourceUrlHash?: string | null;
      deletedAt?: string;
    }> = Array.isArray(tombstones) ? [...tombstones] : [];

    if (Array.isArray(deletedIds)) {
      const seenIds = new Set(
        combined
          .map((t) => String(t?.recipeId || t?.id || '').trim())
          .filter(Boolean)
      );
      const nowIso = new Date().toISOString();
      for (const rawId of deletedIds) {
        const id = typeof rawId === 'string' ? rawId.trim() : '';
        if (id && !seenIds.has(id)) {
          seenIds.add(id);
          combined.push({ recipeId: id, deletedAt: nowIso });
        }
      }
    }
    return combined;
  };

  // POST /api/v1/sync/pull (Fetch user's cloud recipes)
  fastify.post('/pull', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;

    await SyncService.cleanupDuplicateRecipes(session.userId);
    const tombstones = await SyncService.getTombstones(session.userId);
    const recipes = SyncService.deduplicateRecipes(await SyncService.pullRecipes(session.userId))
      .filter((r) => !SyncService.isRecipeTombstoned(r, tombstones));
    const usage = await SyncService.checkUsageLimit(session.userId);

    return reply.send({
      recipes,
      tombstones,
      total: recipes.length,
      usage,
    });
  });

  // POST /api/v1/sync/push (Batch upload user's local recipes to cloud)
  fastify.post('/push', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;

    const body = (request.body || {}) as {
      recipes?: any[];
      tombstones?: any[];
      deletedTombstones?: any[];
      deletedIds?: string[];
    };
    const recipesList = body && Array.isArray(body.recipes) ? body.recipes : [];
    const combinedTombstones = [
      ...(Array.isArray(body.deletedTombstones) ? body.deletedTombstones : []),
      ...(Array.isArray(body.tombstones) ? body.tombstones : []),
    ];
    const incomingTombstones = normalizeIncomingTombstones(combinedTombstones, body.deletedIds);
    if (incomingTombstones.length > 0) {
      await SyncService.recordTombstones(session.userId, incomingTombstones);
    }

    const result = await SyncService.pushRecipes(session.userId, recipesList);
    return reply.send({
      success: true,
      savedCount: result.savedCount,
    });
  });

  // GET /api/v1/sync/recipes (Conditional pull with ETag / If-None-Match 304 and optional ?since=<ISO>)
  fastify.get('/recipes', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;

    const query = (request.query || {}) as { since?: string };
    const sinceRaw = typeof query.since === 'string' ? query.since.trim() : '';
    const sinceMs = sinceRaw ? Date.parse(sinceRaw) : NaN;
    const hasValidSince = Number.isFinite(sinceMs);

    const tombstones = await SyncService.getUserTombstones(session.userId);
    const rawRecipes = await SyncService.pullRecipes(session.userId, tombstones);
    const allRecipes = SyncService.deduplicateRecipes(rawRecipes)
      .filter((r) => !SyncService.isRecipeTombstoned(r, tombstones));

    let maxUpdatedMs = 0;
    for (const r of allRecipes) {
      const ts = r?.updatedAt ? Date.parse(String(r.updatedAt)) : 0;
      if (Number.isFinite(ts) && ts > maxUpdatedMs) {
        maxUpdatedMs = ts;
      }
    }
    for (const t of tombstones) {
      const ts = t?.deletedAt ? Date.parse(String(t.deletedAt)) : 0;
      if (Number.isFinite(ts) && ts > maxUpdatedMs) {
        maxUpdatedMs = ts;
      }
    }

    const maxUpdatedAt = maxUpdatedMs > 0 ? new Date(maxUpdatedMs).toISOString() : '0';
    const etagSeed = `${allRecipes.length}:${maxUpdatedAt}:${tombstones.length}:${hasValidSince ? sinceRaw : ''}`;
    const etagHash = crypto.createHash('sha1').update(etagSeed).digest('hex').slice(0, 16);
    const etag = `W/"${allRecipes.length}-${tombstones.length}-${etagHash}"`;

    reply.header('ETag', etag);
    reply.header('Cache-Control', 'private, no-cache');

    const ifNoneMatch = request.headers['if-none-match'];
    const ifNoneMatchStr = Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : (ifNoneMatch || '');
    if (ifNoneMatchStr && ifNoneMatchStr.split(',').some((tag) => tag.trim() === etag || tag.trim() === '*')) {
      return reply.status(304).send();
    }

    const returnedRecipes = hasValidSince
      ? allRecipes.filter((r) => {
          const ts = r?.updatedAt ? Date.parse(String(r.updatedAt)) : NaN;
          return !Number.isFinite(ts) || ts > sinceMs;
        })
      : allRecipes;

    const returnedTombstones = hasValidSince
      ? tombstones.filter((t) => {
          const ts = t?.deletedAt ? Date.parse(String(t.deletedAt)) : NaN;
          return !Number.isFinite(ts) || ts > sinceMs;
        })
      : tombstones;

    return reply.send({
      success: true,
      recipes: returnedRecipes,
      tombstones: returnedTombstones,
      total: allRecipes.length,
      incremental: hasValidSince,
      since: hasValidSince ? sinceRaw : null,
      serverTime: new Date().toISOString(),
    });
  });

  // GET /api/v1/sync/bootstrap (alias for /api/v1/bootstrap)
  fastify.get('/bootstrap', handleBootstrapRequest);

  // POST /api/v1/sync/recipes (Bidirectional cloud sync for web client & mobile)
  fastify.post('/recipes', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;

    const body = (request.body || {}) as {
      localRecipes?: any[];
      recipes?: any[];
      deletedTombstones?: any[];
      tombstones?: any[];
      deletedIds?: string[];
    };
    const rawLocalList = body.localRecipes || body.recipes || [];
    const localList = Array.isArray(rawLocalList) ? rawLocalList : [];

    // 1. Record incoming tombstones (deletedTombstones, tombstones, and legacy deletedIds) FIRST
    const combinedTombstones = [
      ...(Array.isArray(body.deletedTombstones) ? body.deletedTombstones : []),
      ...(Array.isArray(body.tombstones) ? body.tombstones : []),
    ];
    const incomingTombstones = normalizeIncomingTombstones(combinedTombstones, body.deletedIds);
    if (incomingTombstones.length > 0) {
      await SyncService.recordTombstones(session.userId, incomingTombstones);
    }

    // 2. Filter localList against tombstones (also clears tombstones for explicitly restored recipes)
    const serverTombstones = await SyncService.getUserTombstones(session.userId);
    const filteredLocalList = await SyncService.filterRecipesByTombstones(
      session.userId,
      localList,
      serverTombstones
    );

    // 3. Push filtered local recipes to Neon DB (or clean up any pre-existing DB duplicates when local is empty)
    if (filteredLocalList.length > 0) {
      await SyncService.pushRecipes(session.userId, filteredLocalList);
    } else {
      await SyncService.cleanupDuplicateRecipes(session.userId);
    }

    // 4. Refresh active tombstones (in case explicit restore cleared one) and pull cloud recipes
    const activeTombstones = await SyncService.getUserTombstones(session.userId);
    const cloudRecipes = await SyncService.filterRecipesByTombstones(
      session.userId,
      await SyncService.pullRecipes(session.userId),
      activeTombstones
    );

    // 5. Merge cloud + filtered local canonically and filter against active tombstones
    const mergedRecipes = await SyncService.filterRecipesByTombstones(
      session.userId,
      SyncService.deduplicateRecipes([...cloudRecipes, ...filteredLocalList]),
      activeTombstones
    );

    const usage = await SyncService.checkUsageLimit(session.userId);

    return reply.send({
      success: true,
      mergedRecipes,
      tombstones: activeTombstones,
      cloudCount: cloudRecipes.length,
      usage,
    });
  });

  // GET /api/v1/sync/tombstones (Fetch active deletion tombstones for user)
  fastify.get('/tombstones', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;

    const tombstones = await SyncService.getUserTombstones(session.userId);
    return reply.send({
      success: true,
      tombstones,
    });
  });

  // POST /api/v1/sync/tombstones (Merge client-originated tombstones into server)
  fastify.post('/tombstones', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;

    const body = (request.body || {}) as {
      deletedTombstones?: any[];
      tombstones?: any[];
      deletedIds?: string[];
    };
    const combinedTombstones = [
      ...(Array.isArray(body.deletedTombstones) ? body.deletedTombstones : []),
      ...(Array.isArray(body.tombstones) ? body.tombstones : []),
    ];
    const incomingTombstones = normalizeIncomingTombstones(combinedTombstones, body.deletedIds);
    const tombstones = await SyncService.recordTombstones(session.userId, incomingTombstones);

    return reply.send({
      success: true,
      tombstones,
    });
  });

  // POST /api/v1/sync/recipes/:id/restore (Clear tombstone when user explicitly restores / clicks Undo)
  fastify.post('/recipes/:id/restore', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { sourceUrl?: string; updatedAt?: string };
    const result = await SyncService.restoreTombstonedRecipe(session.userId, id, body.sourceUrl);
    return reply.send({
      success: true,
      restored: result.restored,
    });
  });

  // DELETE /api/v1/sync/recipes/:id (Delete recipe, record tombstone, revoke single-recipe shares & clean user collections)
  fastify.delete('/recipes/:id', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { sourceUrl?: string; deletedAt?: string };
    const result = await SyncService.deleteUserRecipe(session.userId, id, {
      sourceUrl: body.sourceUrl,
      deletedAt: body.deletedAt,
    });
    return reply.send({
      success: true,
      deleted: result.deleted,
      revokedShares: result.revokedShares,
      cleanedCollections: result.cleanedCollections,
      tombstone: result.tombstone,
    });
  });

  // GET /api/v1/sync/usage (Check Freemium limit status)
  fastify.get('/usage', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;

    const [usage, entitlement] = await Promise.all([
      SyncService.checkUsageLimit(session.userId),
      EntitlementService.getEntitlement(session.userId),
    ]);
    return reply.send({ ...usage, entitlement });
  });

  // POST /api/v1/sync/promo (Web client alias for redeeming VIP / promo codes)
  fastify.post('/promo', async (request, reply) => {
    let session = null;
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      session = AuthService.verifySessionToken(token);
    }

    if (!session) {
      const existingGuestId = extractVerifiedGuestIdFromRequest(request.headers as Record<string, string | string[] | undefined>);
      const guestSession = await AuthService.createGuestSession(existingGuestId || undefined);
      reply.header('Set-Cookie', buildGuestSetCookieHeader(guestSession.user.userId, request.headers as Record<string, string | string[] | undefined>));
      session = guestSession.user;
    }

    const body = (request.body || {}) as { code?: string; promoCode?: string };
    const rawCode = body.code || body.promoCode;
    if (!rawCode) {
      return reply.status(400).send({ success: false, error: 'נא להזין קוד הטבה', message: 'נא להזין קוד הטבה' });
    }

    const result = await AuthService.redeemPromoCode(session, rawCode);
    if (!result.success) {
      return reply.status(400).send({ success: false, error: result.message, message: result.message });
    }

    const usage = await SyncService.checkUsageLimit(session.userId);
    const entitlement = result.entitlement || await EntitlementService.getEntitlement(session.userId);

    return reply.send({
      success: true,
      message: result.message,
      user: result.user,
      token: result.token,
      usage,
      entitlement,
    });
  });
};

