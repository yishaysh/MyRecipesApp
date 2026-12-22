import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import jwt from 'jsonwebtoken';
import { AdminService } from '../services/admin.service.js';
import {
  CommercialAgreement,
  GrowthStoreError,
  GrowthStoreService,
  isReferralsEnabled,
  MerchantStatus,
} from '../services/growth-store.service.js';
import { ChainCatalogService, SUPPORTED_CHAINS } from '../services/catalog/chain-fetchers.js';
import { AutoMapperService } from '../services/catalog/auto-mapper.service.js';
import { CuratedCollectionsService } from '../services/curated-collections.service.js';
import { getDb } from '../db/index.js';
import { ingredientMappingSuggestions, users as usersTable } from '../db/schema.js';
import { and, desc, eq, ilike, inArray, not, or, SQL, sql } from 'drizzle-orm';
import { Readable } from 'node:stream';
import { isGuestUser } from '../services/auth.service.js';
import { SyncService } from '../services/sync.service.js';
import {
  MissingCloudinaryConfigError,
  runRecipeImageRepair,
} from '../services/recipe-image-repair.service.js';
import { checkGeminiModelsHealth } from '../services/llm-parser.service.js';

type AdminUserFilter = 'all' | 'registered' | 'guests' | 'vip';

function getGuestUserSqlCondition(): SQL {
  return sql`(
    LOWER(${usersTable.id}) LIKE 'usr!_guest!_%' ESCAPE '!'
    OR LOWER(${usersTable.id}) LIKE 'anon!_%' ESCAPE '!'
    OR LOWER(${usersTable.email}) LIKE '%@guest.myrecipes.app'
    OR LOWER(${usersTable.email}) LIKE '%@guest.myrecipes.local'
  )`;
}

function escapeSqlLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function parseAdminUserFilter(raw: unknown): AdminUserFilter {
  const val = String(raw || 'all').trim().toLowerCase();
  if (val === 'registered' || val === 'guests' || val === 'vip') {
    return val;
  }
  return 'all';
}

function getAdminJwtSecret(): string {
  return process.env.JWT_SECRET || 'my-recipes-admin-secret-2026';
}

function verifyAdminAuth(request: FastifyRequest, reply: FastifyReply): boolean {
  const authHeader = request.headers.authorization;
  const adminTokenHeader = request.headers['x-admin-token'] as string;

  const token = adminTokenHeader || (authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null);
  if (!token) {
    reply.status(401).send({ error: 'Missing admin credentials' });
    return false;
  }

  try {
    const decoded = jwt.verify(token, getAdminJwtSecret()) as { role: string };
    if (decoded.role !== 'superadmin') {
      reply.status(403).send({ error: 'Insufficient permissions' });
      return false;
    }
    return true;
  } catch (e) {
    reply.status(401).send({ error: 'Invalid or expired admin session' });
    return false;
  }
}

export async function adminRoutes(fastify: FastifyInstance) {
  // 1. Admin Login with master password
  fastify.post('/login', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { password?: string };
    if (!body?.password || !AdminService.verifyAdminPassword(body.password)) {
      return reply.status(401).send({ error: 'סיסמת ניהול שגויה' });
    }

    const token = jwt.sign({ role: 'superadmin' }, getAdminJwtSecret(), { expiresIn: '7d' });
    return { success: true, token };
  });

  // 2. System Overview Stats (separate registered vs guest counts + VIP/Pro subset without double counting)
  fastify.get('/stats', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const baseStats = await AdminService.getSystemStats();
    const db = getDb();

    if (db) {
      try {
        const guestCond = getGuestUserSqlCondition();
        const [breakdown] = await db
          .select({
            totalUsers: sql<number>`COUNT(*)::int`,
            registeredUsers: sql<number>`COUNT(*) FILTER (WHERE NOT (${guestCond}))::int`,
            guestUsers: sql<number>`COUNT(*) FILTER (WHERE ${guestCond})::int`,
            proUsers: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.isPro} = true)::int`,
            registeredProUsers: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.isPro} = true AND NOT (${guestCond}))::int`,
            guestProUsers: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.isPro} = true AND (${guestCond}))::int`,
          })
          .from(usersTable);

        const registeredUsers = Number(breakdown?.registeredUsers || 0);
        const guestUsers = Number(breakdown?.guestUsers || 0);
        const totalUsers = registeredUsers + guestUsers;
        const proUsers = Number(breakdown?.proUsers || 0);

        return {
          ...baseStats,
          registeredUsers,
          guestUsers,
          totalUsers,
          usersCount: totalUsers,
          proUsers,
          vipProUsers: proUsers,
          proUsersCount: proUsers,
          registeredProUsers: Number(breakdown?.registeredProUsers || 0),
          guestProUsers: Number(breakdown?.guestProUsers || 0),
        };
      } catch (err) {
        console.error('[AdminRoutes] Failed to compute separated user stats:', err);
      }
    }

    // In-memory fallback (used in offline tests when DB is not configured)
    const memUsers = SyncService.getInMemoryUsers();
    let registeredUsers = 0;
    let guestUsers = 0;
    let proUsers = 0;
    let registeredProUsers = 0;
    let guestProUsers = 0;
    for (const u of memUsers) {
      const guest = isGuestUser(u);
      if (guest) {
        guestUsers++;
        if (u.isPro) {
          proUsers++;
          guestProUsers++;
        }
      } else {
        registeredUsers++;
        if (u.isPro) {
          proUsers++;
          registeredProUsers++;
        }
      }
    }
    const totalUsers = registeredUsers + guestUsers;

    return {
      ...baseStats,
      registeredUsers,
      guestUsers,
      totalUsers,
      usersCount: totalUsers,
      proUsers,
      vipProUsers: proUsers,
      proUsersCount: proUsers,
      registeredProUsers,
      guestProUsers,
    };
  });

  // 3. Promo Codes
  fastify.get('/promo-codes', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const codes = await AdminService.listPromoCodes();
    return { codes };
  });

  fastify.post('/promo-codes', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = request.body as { code: string; discountType?: string; maxUses?: number; notes?: string };
    if (!body?.code) return reply.status(400).send({ error: 'Missing promo code' });

    try {
      const result = await AdminService.createPromoCode(body.code, body.discountType, body.maxUses, body.notes);
      return result;
    } catch (e: any) {
      return reply.status(400).send({ error: e.message || 'Failed to create promo code' });
    }
  });

  fastify.put('/promo-codes/:code', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { code } = request.params as { code: string };
    const body = request.body as { isActive: boolean };
    const result = await AdminService.togglePromoCode(code, Boolean(body?.isActive));
    return result;
  });

  fastify.delete('/promo-codes/:code', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { code } = request.params as { code: string };
    const result = await AdminService.deletePromoCode(code);
    return result;
  });

  // 4. VIP Emails Whitelist
  fastify.get('/vip-emails', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const emails = await AdminService.listVipEmails();
    return { emails };
  });

  fastify.post('/vip-emails', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = request.body as { email: string; tier?: string; notes?: string };
    if (!body?.email) return reply.status(400).send({ error: 'Missing email' });

    try {
      const result = await AdminService.addVipEmail(body.email, body.tier, body.notes);
      return result;
    } catch (e: any) {
      return reply.status(400).send({ error: e.message || 'Failed to add VIP email' });
    }
  });

  fastify.delete('/vip-emails/:email', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { email } = request.params as { email: string };
    const result = await AdminService.deleteVipEmail(decodeURIComponent(email));
    return result;
  });

  // 5. Users Management (server-side paging, search & filter; read-only listing, no delete/purge)
  fastify.get('/users', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;

    const query = (request.query || {}) as {
      page?: string;
      pageSize?: string;
      search?: string;
      filter?: string;
    };

    const parsedPage = Number.parseInt(String(query.page ?? '1'), 10);
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

    const parsedPageSize = Number.parseInt(String(query.pageSize ?? '50'), 10);
    const pageSize = Number.isFinite(parsedPageSize)
      ? Math.min(100, Math.max(1, parsedPageSize))
      : 50;

    const search = typeof query.search === 'string' ? query.search.trim() : '';
    const filter = parseAdminUserFilter(query.filter);

    const db = getDb();
    if (db) {
      try {
        const guestCond = getGuestUserSqlCondition();
        const [countsRow] = await db
          .select({
            all: sql<number>`COUNT(*)::int`,
            registered: sql<number>`COUNT(*) FILTER (WHERE NOT (${guestCond}))::int`,
            guests: sql<number>`COUNT(*) FILTER (WHERE ${guestCond})::int`,
            vip: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.isPro} = true)::int`,
          })
          .from(usersTable);

        const whereConditions: SQL[] = [];
        if (filter === 'registered') {
          whereConditions.push(not(guestCond));
        } else if (filter === 'guests') {
          whereConditions.push(guestCond);
        } else if (filter === 'vip') {
          whereConditions.push(eq(usersTable.isPro, true));
        }

        if (search) {
          const pattern = `%${escapeSqlLikePattern(search)}%`;
          const searchCond = or(
            ilike(usersTable.name, pattern),
            ilike(usersTable.email, pattern),
            ilike(usersTable.id, pattern),
          );
          if (searchCond) {
            whereConditions.push(searchCond);
          }
        }

        const whereClause = whereConditions.length > 0 ? and(...whereConditions) : undefined;

        const [filteredCountRow] = await db
          .select({ total: sql<number>`COUNT(*)::int` })
          .from(usersTable)
          .where(whereClause);

        const total = Number(filteredCountRow?.total || 0);
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const offset = (page - 1) * pageSize;

        const rows = await db
          .select()
          .from(usersTable)
          .where(whereClause)
          .orderBy(desc(usersTable.createdAt), desc(usersTable.id))
          .limit(pageSize)
          .offset(offset);

        return {
          users: rows.map((row) => ({
            ...row,
            isGuest: isGuestUser(row),
          })),
          total,
          page,
          pageSize,
          totalPages,
          counts: {
            all: Number(countsRow?.all || 0),
            registered: Number(countsRow?.registered || 0),
            guests: Number(countsRow?.guests || 0),
            vip: Number(countsRow?.vip || 0),
          },
        };
      } catch (err) {
        console.error('[AdminRoutes] Failed paginated users query:', err);
        return {
          users: [],
          total: 0,
          page,
          pageSize,
          totalPages: 1,
          counts: { all: 0, registered: 0, guests: 0, vip: 0 },
        };
      }
    }

    // In-memory fallback (for offline tests when DB is not configured)
    const allMemUsers = SyncService.getInMemoryUsers()
      .slice()
      .sort((a, b) => {
        const diff = b.createdAt.getTime() - a.createdAt.getTime();
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      });

    const counts = {
      all: allMemUsers.length,
      registered: allMemUsers.filter((u) => !isGuestUser(u)).length,
      guests: allMemUsers.filter((u) => isGuestUser(u)).length,
      vip: allMemUsers.filter((u) => u.isPro).length,
    };

    const searchLower = search.toLowerCase();
    const filtered = allMemUsers.filter((u) => {
      if (filter === 'registered' && isGuestUser(u)) return false;
      if (filter === 'guests' && !isGuestUser(u)) return false;
      if (filter === 'vip' && !u.isPro) return false;
      if (searchLower) {
        const nameMatch = String(u.name || '').toLowerCase().includes(searchLower);
        const emailMatch = String(u.email || '').toLowerCase().includes(searchLower);
        const idMatch = String(u.id || '').toLowerCase().includes(searchLower);
        if (!nameMatch && !emailMatch && !idMatch) return false;
      }
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const start = (page - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize);

    return {
      users: paged.map((u) => ({
        ...u,
        isGuest: isGuestUser(u),
      })),
      total,
      page,
      pageSize,
      totalPages,
      counts,
    };
  });

  fastify.post('/users/:userId/pro', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { userId } = request.params as { userId: string };
    const body = request.body as { isPro: boolean; proTier?: string };
    const result = await AdminService.toggleUserPro(userId, Boolean(body?.isPro), body?.proTier);
    return result;
  });

  // 6. Publish Trending Recipe to Discover tab
  fastify.post('/trends', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = request.body as { url: string };
    if (!body?.url) return reply.status(400).send({ error: 'נא להזין קישור לסרטון' });

    try {
      const result = await AdminService.publishTrendingRecipe(body.url);
      return result;
    } catch (e: any) {
      return reply.status(400).send({ error: e.message || 'שגיאה בחילוץ ופרסום המתכון לגילוי' });
    }
  });

  // 7. Growth Engine: Sharing Funnel, Takedown Reports, Merchants & SKU Mappings
  fastify.get('/growth-overview', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    try {
      const [merchants, sampleChecks, auditLogs, mappings, reports, events] = await Promise.all([
        GrowthStoreService.listMerchants(),
        GrowthStoreService.listSampleChecks(),
        GrowthStoreService.listMerchantAuditLogs(100),
        GrowthStoreService.listIngredientMappings(false),
        GrowthStoreService.listShareReports(),
        GrowthStoreService.listAnalyticsEvents(1000),
      ]);

      const humanEvents = events.filter((e) => !e.isBot);
      const countByName = (name: string) => humanEvents.filter((e) => e.eventName === name).length;
      const shareViews = countByName('share_view');
      const saves = countByName('shared_recipe_saved');
      const signupStarted = countByName('signup_started');
      const signupCompleted = countByName('signup_completed');
      const redirects = countByName('affiliate_redirect');
      const redirectFailures = humanEvents.filter((e) => e.eventName === 'affiliate_redirect_failed');

      const funnel = {
        shareCreated: countByName('share_created'),
        shareViews,
        saveCtaClicked: countByName('save_cta_clicked'),
        signupStarted,
        signupCompleted,
        sharedRecipeSaved: saves,
        savesPerViewRatio: shareViews > 0 ? Math.round((saves / shareViews) * 1000) / 1000 : 0,
        signupCompletionRatio: signupStarted > 0 ? Math.round((signupCompleted / signupStarted) * 1000) / 1000 : 0,
        affiliateRedirects: redirects,
        redirectFailuresCount: redirectFailures.length,
        purchases: 'לא זמין',
        revenue: 'לא זמין',
      };

      return {
        referralsEnabled: isReferralsEnabled(),
        globalKillSwitch: GrowthStoreService.getRuntimeGlobalKillSwitch(),
        funnel,
        merchants,
        sampleChecks,
        auditLogs,
        mappings,
        reports,
        redirectFailures: redirectFailures.slice(0, 50),
      };
    } catch (e: any) {
      if (e instanceof GrowthStoreError) {
        return reply.status(e.statusCode).send({ error: e.message, code: e.code });
      }
      throw e;
    }
  });

  fastify.post('/merchants/:merchantId/sample-check', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { merchantId } = request.params as { merchantId: string };
    const body = (request.body || {}) as { testedQueries?: string[]; notes?: string };
    try {
      const check = await GrowthStoreService.recordSampleCheck({
        merchantId,
        testedQueries: Array.isArray(body.testedQueries) ? body.testedQueries : [],
        verifiedBy: 'admin',
        notes: body.notes ?? null,
      });
      return { success: true, check };
    } catch (e: any) {
      if (e instanceof GrowthStoreError) {
        return reply.status(e.statusCode).send({ error: e.message, code: e.code });
      }
      throw e;
    }
  });

  fastify.patch('/merchants/:merchantId', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { merchantId } = request.params as { merchantId: string };
    const body = (request.body || {}) as {
      status?: MerchantStatus;
      killSwitch?: boolean;
      displayOrder?: number;
      commercialAgreement?: CommercialAgreement | null;
    };
    try {
      const updated = await GrowthStoreService.updateMerchant({
        merchantId,
        actor: 'admin',
        status: body.status,
        killSwitch: body.killSwitch,
        displayOrder: body.displayOrder,
        commercialAgreement: body.commercialAgreement,
      });
      return { success: true, merchant: updated };
    } catch (e: any) {
      if (e instanceof GrowthStoreError) {
        return reply.status(e.statusCode).send({ error: e.message, code: e.code });
      }
      throw e;
    }
  });

  fastify.post('/referrals/kill-switch', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { disabled?: boolean };
    const disabled = Boolean(body.disabled);
    GrowthStoreService.setRuntimeGlobalKillSwitch(disabled);
    await GrowthStoreService.writeMerchantAuditLog({
      merchantId: '__global__',
      action: 'global_kill_switch_updated',
      actor: 'admin',
      previousState: { globalKillSwitch: !disabled },
      nextState: { globalKillSwitch: disabled },
    }).catch(() => {});
    return {
      success: true,
      globalKillSwitch: disabled,
      referralsEnabled: isReferralsEnabled(),
    };
  });

  // Compatibility endpoint for listing active mappings
  fastify.get('/ingredient-mappings', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    try {
      const mappings = await GrowthStoreService.listIngredientMappings();
      return { mappings };
    } catch (e: any) {
      return { mappings: [] };
    }
  });

  fastify.post('/ingredient-mappings', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as {
      normalizedName?: string;
      merchantId?: string;
      sku?: string;
      productName?: string;
      productUrl?: string;
      active?: boolean;
    };
    if (!body.normalizedName || !body.merchantId || !body.sku || !body.productName || !body.productUrl) {
      return reply.status(400).send({ error: 'נא למלא את כל שדות מיפוי המצרך (שם, חנות, SKU, שם מוצר, כתובת HTTPS)' });
    }
    try {
      const mapping = await GrowthStoreService.upsertIngredientMapping({
        normalizedName: body.normalizedName,
        merchantId: body.merchantId,
        sku: body.sku,
        productName: body.productName,
        productUrl: body.productUrl,
        active: body.active,
      });
      return { success: true, mapping };
    } catch (e: any) {
      if (e instanceof GrowthStoreError) {
        return reply.status(e.statusCode).send({ error: e.message, code: e.code });
      }
      throw e;
    }
  });

  fastify.delete('/ingredient-mappings/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    const deleted = await GrowthStoreService.deleteIngredientMapping(id);
    return { success: deleted };
  });

  fastify.post('/share-reports/:reportId/resolve', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { reportId } = request.params as { reportId: string };
    const body = (request.body || {}) as { action?: 'revoke' | 'dismiss' };
    const action = body.action === 'dismiss' ? 'dismiss' : 'revoke';
    const resolved = await GrowthStoreService.resolveShareReport(reportId, action);
    if (!resolved) {
      return reply.status(404).send({ error: 'הדיווח לא נמצא' });
    }
    return { success: true, report: resolved };
  });

  // --- Part D: Supermarket Catalog Import & Auto-Mapping Routes ---

  // 1. Get status of all chain catalogs
  fastify.get('/catalog/status', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const status = await ChainCatalogService.getCatalogStatus();
    return { chains: status };
  });

  // 2. Trigger auto-import or direct URL import for a chain (Task A & Task B1)
  fastify.post('/catalog/import/:chainKey', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { chainKey } = request.params as { chainKey: string };
    const body = (request.body || {}) as { storeId?: string; url?: string };
    const chain = SUPPORTED_CHAINS[chainKey];
    if (!chain) {
      return reply.status(400).send({ error: 'רשת מזון לא נתמכת' });
    }

    try {
      if (body.url) {
        // Direct server-side import by URL (Task B1)
        const res = await ChainCatalogService.importFromUrl(chainKey, body.url, body.storeId);
        return { success: true, result: res };
      }

      // Auto-sync from chain transparency portal (Task A)
      const res = await ChainCatalogService.autoSyncChain(chainKey, body.storeId);
      return { success: true, result: res };
    } catch (e: any) {
      return reply.status(500).send({ error: e.message || 'שגיאה בייבוא/סנכרון מחירון' });
    }
  });

  // Alias /catalog/refresh/:chainKey for backward compatibility
  fastify.post('/catalog/refresh/:chainKey', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { chainKey } = request.params as { chainKey: string };
    const body = (request.body || {}) as { storeId?: string; url?: string };
    const chain = SUPPORTED_CHAINS[chainKey];
    if (!chain) {
      return reply.status(400).send({ error: 'רשת מזון לא נתמכת' });
    }

    try {
      if (body.url) {
        const res = await ChainCatalogService.importFromUrl(chainKey, body.url, body.storeId);
        return { success: true, result: res };
      }
      const res = await ChainCatalogService.autoSyncChain(chainKey, body.storeId);
      return { success: true, result: res };
    } catch (e: any) {
      return reply.status(500).send({ error: e.message || 'שגיאה ברענון קטלוג' });
    }
  });

  // 3. Chunked file upload import (Task B2 - beats the ~4.5MB Vercel body limit)
  fastify.post('/catalog/upload/:chainKey/chunk', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { chainKey } = request.params as { chainKey: string };
    const chain = SUPPORTED_CHAINS[chainKey];
    if (!chain) {
      return reply.status(400).send({ error: 'רשת מזון לא נתמכת' });
    }

    const body = (request.body || {}) as {
      uploadId?: string;
      index?: number;
      totalChunks?: number;
      data?: string;
      isGzip?: boolean;
      fileName?: string;
      storeId?: string;
    };

    if (!body.uploadId || body.index === undefined || !body.totalChunks || !body.data) {
      return reply.status(400).send({ error: 'Missing chunk upload parameters (uploadId, index, totalChunks, data)' });
    }

    if (body.totalChunks > 25) {
      return reply.status(400).send({ error: 'Total chunks count exceeds limit of 25' });
    }

    try {
      // Save current chunk into database
      await ChainCatalogService.saveUploadChunk(body.uploadId, body.index, body.totalChunks, body.data);

      // If not the final chunk, acknowledge chunk receipt
      if (body.index < body.totalChunks - 1) {
        return { success: true, receivedChunk: body.index, totalChunks: body.totalChunks };
      }

      // Final chunk arrived: reassemble, stream parse and bulk upsert
      const result = await ChainCatalogService.assembleAndImportChunks(chainKey, body.uploadId, body.totalChunks, {
        isGzip: body.isGzip !== undefined ? Boolean(body.isGzip) : true,
        fileName: body.fileName,
        storeId: body.storeId,
      });

      return { success: true, result };
    } catch (e: any) {
      console.error('[Chunk Upload Error]:', e);
      return reply.status(500).send({ error: e.message || 'שגיאה בעיבוד מקטעי קובץ' });
    }
  });

  // 4. Update chain catalog configuration (e.g., preferred storeId or enabled state)
  fastify.post('/catalog/config/:chainKey', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { chainKey } = request.params as { chainKey: string };
    const body = (request.body || {}) as { preferredStoreId?: string; enabled?: boolean };

    try {
      await ChainCatalogService.updateChainConfig(chainKey, body);
      return { success: true };
    } catch (e: any) {
      return reply.status(400).send({ error: e.message || 'שגיאה בעדכון הגדרות רשת' });
    }
  });

  // 5. Manual XML/GZ file upload import (single small payload fallback)
  fastify.post('/catalog/upload/:chainKey', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { chainKey } = request.params as { chainKey: string };
    if (!SUPPORTED_CHAINS[chainKey]) {
      return reply.status(400).send({ error: 'רשת מזון לא נתמכת' });
    }
    const body = (request.body || {}) as { content?: string; isGzip?: boolean; fileName?: string; storeId?: string };

    if (!body.content) {
      return reply.status(400).send({ error: 'לא התקבל תוכן קובץ להעלאה' });
    }

    try {
      const buffer = Buffer.from(body.content, 'base64');
      const stream = Readable.from([buffer]);
      const res = await ChainCatalogService.importFromStream(chainKey, stream, {
        isGzip: Boolean(body.isGzip),
        source: 'manual_upload',
        fileName: body.fileName || `${chainKey}_manual_upload.xml`,
        storeId: body.storeId,
      });

      return { success: true, result: res };
    } catch (e: any) {
      return reply.status(500).send({ error: e.message || 'שגיאה בייבוא הקובץ' });
    }
  });

  // 6. Cron trigger endpoint for catalog auto-sync
  fastify.get('/cron/catalog-sync', async (request: FastifyRequest, reply: FastifyReply) => {
    const authHeader = request.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null;
    const querySecret = (request.query as any)?.secret;
    const cronSecret = process.env.CRON_SECRET;

    const hasCronSecret = Boolean(cronSecret && (bearerToken === cronSecret || querySecret === cronSecret));
    let hasAdminAuth = false;
    try {
      const adminTokenHeader = request.headers['x-admin-token'] as string;
      const token = adminTokenHeader || bearerToken;
      if (token) {
        const decoded = jwt.verify(token, getAdminJwtSecret()) as { role: string };
        if (decoded.role === 'superadmin') hasAdminAuth = true;
      }
    } catch {}

    if (!hasCronSecret && !hasAdminAuth) {
      return reply.status(401).send({ error: 'Unauthorized: invalid CRON_SECRET credentials' });
    }

    const results = await ChainCatalogService.syncAllEnabledChains();
    let geminiModelsHealth = null;
    try {
      geminiModelsHealth = await checkGeminiModelsHealth();
    } catch {}
    return { success: true, timestamp: new Date().toISOString(), results, geminiModelsHealth };
  });

  // 4. List mapping suggestions queue
  fastify.get('/catalog/suggestions', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const db = getDb();
    if (!db) return { suggestions: [] };

    try {
      const suggestions = await db
        .select()
        .from(ingredientMappingSuggestions)
        .where(
          and(
            eq(ingredientMappingSuggestions.status, 'pending'),
            inArray(ingredientMappingSuggestions.chain, Object.keys(SUPPORTED_CHAINS))
          )
        )
        .orderBy(desc(ingredientMappingSuggestions.confidence))
        .limit(100);

      return { suggestions };
    } catch (e: any) {
      return { suggestions: [] };
    }
  });

  // 5. Approve single or bulk suggestions
  fastify.post('/catalog/suggestions/approve', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { suggestionIds?: string[] };
    const ids = Array.isArray(body.suggestionIds) ? body.suggestionIds : [];

    let approved = 0;
    for (const id of ids) {
      const success = await AutoMapperService.approveSuggestion(id);
      if (success) approved++;
    }

    return { success: true, approvedCount: approved };
  });

  // 6. Reject suggestion
  fastify.post('/catalog/suggestions/reject', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { suggestionId?: string };
    if (!body.suggestionId) {
      return reply.status(400).send({ error: 'Missing suggestionId' });
    }

    await AutoMapperService.rejectSuggestion(body.suggestionId);
    return { success: true };
  });

  // =========================================================================
  // v2.1.0: CURATED RECIPES, CURATED COLLECTIONS & OWNER BRANDING (ADMIN CRUD)
  // =========================================================================

  fastify.get('/curated/settings', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const settings = await CuratedCollectionsService.getOwnerSettings();
    return { settings };
  });

  fastify.put('/curated/settings', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { ownerName?: string; ownerLogoText?: string; ownerBadgeEmoji?: string };
    const settings = await CuratedCollectionsService.updateOwnerSettings(body);
    return { success: true, settings };
  });

  fastify.get('/curated/recipes', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const recipes = await CuratedCollectionsService.listCuratedRecipes({ publishedOnly: false });
    return { recipes };
  });

  fastify.post('/curated/recipes', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as any;
    try {
      const recipe = await CuratedCollectionsService.createCuratedRecipe({
        recipePayload: body.recipePayload || body,
        slug: body.slug,
        coverImage: body.coverImage,
        collectionIds: body.collectionIds,
        tags: body.tags,
        sortOrder: body.sortOrder,
        published: body.published,
      });
      return reply.status(201).send({ success: true, recipe });
    } catch (e: any) {
      return reply.status(400).send({ error: e?.message || 'Invalid curated recipe payload' });
    }
  });

  fastify.post('/curated/recipes/promote', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { recipe?: any; collectionIds?: string[]; published?: boolean };
    if (!body?.recipe) return reply.status(400).send({ error: 'Missing recipe payload to promote' });
    try {
      const recipe = await CuratedCollectionsService.createCuratedRecipe({
        recipePayload: body.recipe,
        coverImage: body.recipe.imageUrl || null,
        collectionIds: Array.isArray(body.collectionIds) ? body.collectionIds : [],
        tags: Array.isArray(body.recipe.tags) ? body.recipe.tags : [],
        published: body.published !== undefined ? Boolean(body.published) : true,
      });
      return reply.status(201).send({ success: true, recipe });
    } catch (e: any) {
      return reply.status(400).send({ error: e?.message || 'Failed to promote recipe' });
    }
  });

  fastify.put('/curated/recipes/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as any;
    try {
      const updated = await CuratedCollectionsService.updateCuratedRecipe(id, body);
      if (!updated) return reply.status(404).send({ error: 'Curated recipe not found' });
      return { success: true, recipe: updated };
    } catch (e: any) {
      return reply.status(400).send({ error: e?.message || 'Failed to update curated recipe' });
    }
  });

  fastify.delete('/curated/recipes/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    const deleted = await CuratedCollectionsService.deleteCuratedRecipe(id);
    return { success: deleted };
  });

  fastify.post('/curated/recipes/reorder', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { orderedIds?: string[] };
    if (!Array.isArray(body.orderedIds)) return reply.status(400).send({ error: 'orderedIds must be an array' });
    await CuratedCollectionsService.reorderCuratedRecipes(body.orderedIds);
    return { success: true };
  });

  fastify.post('/curated/recipes/bulk-import', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { items?: any[]; dryRun?: boolean };
    if (!Array.isArray(body.items)) return reply.status(400).send({ error: 'items must be an array of recipe objects' });
    const report = await CuratedCollectionsService.bulkImportCuratedRecipes(body.items, Boolean(body.dryRun));
    return { success: true, ...report };
  });

  fastify.get('/curated/collections', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const collections = await CuratedCollectionsService.listCuratedCollections({ publishedOnly: false });
    return { collections };
  });

  fastify.post('/curated/collections', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as any;
    if (!body?.name || !String(body.name).trim()) {
      return reply.status(400).send({ error: 'Collection name is required' });
    }
    const collection = await CuratedCollectionsService.createCollection({
      scope: 'curated',
      name: body.name,
      subtitle: body.subtitle,
      description: body.description,
      icon: body.icon,
      coverImage: body.coverImage,
      colorGradient: body.colorGradient,
      sortOrder: body.sortOrder,
      published: Boolean(body.published),
      recipeIds: body.recipeIds,
    });
    return reply.status(201).send({ success: true, collection });
  });

  fastify.put('/curated/collections/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as any;
    const updated = await CuratedCollectionsService.updateCollection(id, body);
    if (!updated) return reply.status(404).send({ error: 'Collection not found' });
    return { success: true, collection: updated };
  });

  fastify.delete('/curated/collections/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    const deleted = await CuratedCollectionsService.deleteCollection(id);
    return { success: deleted };
  });

  fastify.post('/curated/collections/reorder', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { orderedIds?: string[] };
    if (!Array.isArray(body.orderedIds)) return reply.status(400).send({ error: 'orderedIds must be an array' });
    await CuratedCollectionsService.reorderCollections(body.orderedIds);
    return { success: true };
  });

  fastify.post('/curated/collections/publish-all', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const publishedCount = await CuratedCollectionsService.publishAllCuratedCollections();
    return { success: true, publishedCount };
  });

  fastify.post('/curated/collections/seed', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const result = await CuratedCollectionsService.seedCuratedCollections();
    return { success: true, ...result };
  });

  // One-time owner-triggered repair/migration for recipe cover images (Cloudinary)
  fastify.post('/repair-recipe-images', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyAdminAuth(request, reply)) return;
    const body = (request.body || {}) as { dryRun?: boolean; limit?: number };
    const dryRun = body.dryRun !== false;
    const limit = typeof body.limit === 'number' && Number.isFinite(body.limit) ? body.limit : 200;

    try {
      const report = await runRecipeImageRepair({ dryRun, limit });
      return report;
    } catch (err: any) {
      if (err instanceof MissingCloudinaryConfigError) {
        return reply.status(400).send({
          error: err.message,
          code: 'MISSING_CLOUDINARY_CONFIG',
        });
      }
      console.error('[AdminRoutes] Recipe image repair failed:', err);
      return reply.status(500).send({
        error: err?.message || 'Failed to run recipe image repair',
      });
    }
  });
}

