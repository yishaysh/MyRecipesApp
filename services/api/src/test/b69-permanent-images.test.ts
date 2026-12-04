import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { buildApp } from '../app.js';
import {
  CloudinaryImageStorageProvider,
  MissingCloudinaryConfigError,
  isPermanentImageUrl,
  isSocialCdnImageUrl,
  setImageStorageProviderForTests,
  downloadAndPersistCoverImage,
  type PermanentImageStorageProvider,
} from '../services/image-storage.service.js';
import { runRecipeImageRepair, type RepairRecipeRecord } from '../services/recipe-image-repair.service.js';
import type { FastifyInstance } from 'fastify';

// Minimal valid 1x1 PNG buffer
const VALID_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

describe('MyRecipesApp v2.5.5 (Build 69) — Permanent Recipe Images (Cloudinary) & Proxy Hardening', () => {
  let app: FastifyInstance;
  const originalFetch = globalThis.fetch;

  before(async () => {
    console.log('# [SETUP]: Booting Fastify app in memory for permanent-images QA suite...');
    app = await buildApp();
    await app.ready();
  });

  after(async () => {
    console.log('# [CLEANUP]: Closing Fastify app and restoring fetch/storage provider...');
    setImageStorageProviderForTests(null);
    globalThis.fetch = originalFetch;
    await app.close();
  });

  afterEach(() => {
    setImageStorageProviderForTests(null);
    globalThis.fetch = originalFetch;
  });

  test('P1: Cloudinary provider fails with clear MissingCloudinaryConfigError when env vars are missing (no secret leakage)', async () => {
    console.log('# [TEST START]: P1 Cloudinary env var validation');
    const prevName = process.env.CLOUDINARY_CLOUD_NAME;
    const prevKey = process.env.CLOUDINARY_API_KEY;
    const prevSecret = process.env.CLOUDINARY_API_SECRET;
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;

    try {
      const provider = new CloudinaryImageStorageProvider();
      assert.equal(provider.isConfigured(), false);
      await assert.rejects(
        () => provider.upload(VALID_PNG_BYTES),
        (err: unknown) => {
          assert.ok(err instanceof MissingCloudinaryConfigError);
          assert.ok(err.message.includes('CLOUDINARY_CLOUD_NAME'));
          assert.ok(err.message.includes('CLOUDINARY_API_KEY'));
          assert.ok(err.message.includes('CLOUDINARY_API_SECRET'));
          return true;
        }
      );
      console.log('# [ASSERT]: MissingCloudinaryConfigError verified');
    } finally {
      if (prevName !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prevName;
      if (prevKey !== undefined) process.env.CLOUDINARY_API_KEY = prevKey;
      if (prevSecret !== undefined) process.env.CLOUDINARY_API_SECRET = prevSecret;
    }
    console.log('# [TEST END]: P1 PASS');
  });

  test('P2: URL classifiers & downloadAndPersistCoverImage store permanent Cloudinary URL via provider abstraction', async () => {
    console.log('# [TEST START]: P2 URL classification & cover persistence');
    assert.equal(isSocialCdnImageUrl('https://scontent.cdninstagram.com/v/t51.2885-15/abc.jpg'), true);
    assert.equal(isSocialCdnImageUrl('https://p16-sign.tiktokcdn-us.com/obj/tos-useast5/cover.jpg'), true);
    assert.equal(isSocialCdnImageUrl('https://scontent.xx.fbcdn.net/v/t39/img.jpg'), true);
    assert.equal(isSocialCdnImageUrl('https://res.cloudinary.com/demo/image/upload/v1/myrecipes/covers/x.webp'), false);

    assert.equal(isPermanentImageUrl('https://res.cloudinary.com/demo/image/upload/v1/myrecipes/covers/x.webp'), true);
    assert.equal(isPermanentImageUrl('/api/v1/media/custom/abc1234567890123.webp'), true);
    assert.equal(isPermanentImageUrl('https://scontent.cdninstagram.com/v/t51.2885-15/abc.jpg'), false);

    let uploadedCount = 0;
    const mockProvider: PermanentImageStorageProvider = {
      name: 'mock-cloudinary',
      isConfigured: () => true,
      isPermanentUrl: (u) => Boolean(u && u.includes('res.cloudinary.com')),
      async upload(buf, opts) {
        uploadedCount += 1;
        assert.ok(buf.byteLength > 0);
        assert.equal(opts?.folder, 'myrecipes/covers');
        return `https://res.cloudinary.com/demo/image/upload/v1700000000/myrecipes/covers/perm_${uploadedCount}.webp`;
      },
    };
    setImageStorageProviderForTests(mockProvider);

    globalThis.fetch = (async () =>
      new Response(VALID_PNG_BYTES, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })) as typeof fetch;

    const permUrl = await downloadAndPersistCoverImage('https://scontent.cdninstagram.com/v/t51.2885-15/ephemeral.jpg');
    assert.equal(permUrl, 'https://res.cloudinary.com/demo/image/upload/v1700000000/myrecipes/covers/perm_1.webp');
    assert.equal(uploadedCount, 1);
    console.log('# [ASSERT]: downloadAndPersistCoverImage uploaded and returned Cloudinary URL');
    console.log('# [TEST END]: P2 PASS');
  });

  test('P3: Image-proxy caches successful upstream fetches and returns real 404/502 (never 200 SVG) on failure', async () => {
    console.log('# [TEST START]: P3 Image-proxy hardening');
    let upstreamFetchCount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      upstreamFetchCount += 1;
      if (u.includes('expired.jpg')) {
        return new Response('Gone', { status: 404 });
      }
      if (u.includes('error500.jpg')) {
        return new Response('Upstream error', { status: 500 });
      }
      return new Response(VALID_PNG_BYTES, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }) as typeof fetch;

    // 1. Successful fetch + cache hit
    const okUrl = '/api/v1/recipes/image-proxy?url=' + encodeURIComponent('https://scontent.cdninstagram.com/v/ok_cache_test.jpg');
    const res1 = await app.inject({ method: 'GET', url: okUrl });
    assert.equal(res1.statusCode, 200);
    assert.ok(String(res1.headers['cache-control'] || '').includes('max-age=86400'));
    assert.equal(upstreamFetchCount, 1);

    const res2 = await app.inject({ method: 'GET', url: okUrl });
    assert.equal(res2.statusCode, 200);
    assert.equal(upstreamFetchCount, 1, 'Second proxy fetch must be served from in-memory cache');

    // 2. Upstream 404 -> returns 404 (not 200 SVG)
    const deadUrl = '/api/v1/recipes/image-proxy?url=' + encodeURIComponent('https://scontent.cdninstagram.com/v/expired.jpg');
    const res404 = await app.inject({ method: 'GET', url: deadUrl });
    assert.equal(res404.statusCode, 404);
    assert.ok(!String(res404.headers['content-type'] || '').includes('svg'));

    // 3. Upstream 500 -> returns 502 (not 200 SVG)
    const errUrl = '/api/v1/recipes/image-proxy?url=' + encodeURIComponent('https://scontent.cdninstagram.com/v/error500.jpg');
    const res502 = await app.inject({ method: 'GET', url: errUrl });
    assert.equal(res502.statusCode, 502);
    assert.ok(!String(res502.headers['content-type'] || '').includes('svg'));
    console.log('# [ASSERT]: Image-proxy caching and 404/502 error semantics verified');
    console.log('# [TEST END]: P3 PASS');
  });

  test('P4: Owner-triggered repair dry-run & real run report exact counts and never overwrite already-permanent images', async () => {
    console.log('# [TEST START]: P4 Repair migration dry-run & real run');
    const mockProvider: PermanentImageStorageProvider = {
      name: 'mock-cloudinary',
      isConfigured: () => true,
      isPermanentUrl: (u) => Boolean(u && u.includes('res.cloudinary.com')),
      async upload() {
        return 'https://res.cloudinary.com/demo/image/upload/v1700000000/myrecipes/covers/repaired.webp';
      },
    };
    setImageStorageProviderForTests(mockProvider);

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('alive_ig.jpg')) {
        return new Response(VALID_PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const sampleRecipes: RepairRecipeRecord[] = [
      {
        id: 'rec_perm_1',
        title: 'שקשוקה קבועה',
        sourceUrl: 'https://www.instagram.com/p/perm1/',
        imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/myrecipes/covers/existing.webp',
      },
      {
        id: 'rec_alive_ig',
        title: 'פסטה שמנת',
        sourceUrl: 'https://www.instagram.com/p/alive1/',
        imageUrl: 'https://scontent.cdninstagram.com/v/alive_ig.jpg',
      },
      {
        id: 'rec_dead_manual',
        title: 'מתכון ידני חסר תמונה',
        sourceUrl: 'https://my-recipes.app/manual/123',
        imageUrl: null,
      },
    ];

    const dryReport = await runRecipeImageRepair({ dryRun: true, recipesOverride: sampleRecipes });
    assert.equal(dryReport.dryRun, true);
    assert.equal(dryReport.totalScanned, 3);
    assert.equal(dryReport.alreadyPermanent, 1);
    assert.equal(dryReport.fixable, 1);
    assert.equal(dryReport.notFixable, 1);
    assert.equal(dryReport.breakdown.aliveSocialCdn, 1);
    assert.equal(dryReport.breakdown.missingImageUrl, 1);
    assert.equal(dryReport.unrecoverableList.length, 1);
    assert.equal(dryReport.unrecoverableList[0].id, 'rec_dead_manual');

    const realReport = await runRecipeImageRepair({ dryRun: false, recipesOverride: sampleRecipes });
    assert.equal(realReport.dryRun, false);
    assert.equal(realReport.alreadyPermanent, 1);
    assert.equal(realReport.repaired, 1);
    assert.equal(realReport.failed, 1);
    assert.equal(realReport.repairedList[0].id, 'rec_alive_ig');
    assert.equal(realReport.repairedList[0].newImageUrl, 'https://res.cloudinary.com/demo/image/upload/v1700000000/myrecipes/covers/repaired.webp');
    assert.equal(sampleRecipes[0].imageUrl, 'https://res.cloudinary.com/demo/image/upload/v1/myrecipes/covers/existing.webp', 'Already-permanent URL must never be overwritten');

    // Admin endpoint auth check
    const unauthAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/repair-recipe-images',
      payload: { dryRun: true },
    });
    assert.equal(unauthAdmin.statusCode, 401);

    const adminToken = jwt.sign(
      { role: 'superadmin' },
      process.env.JWT_SECRET || 'my-recipes-admin-secret-2026',
      { expiresIn: '1h' }
    );
    const authAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/repair-recipe-images',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { dryRun: true },
    });
    const adminBody = authAdmin.json();
    if (process.env.DATABASE_URL) {
      assert.equal(authAdmin.statusCode, 200);
      assert.equal(adminBody.dryRun, true);
    } else {
      // Auth succeeded (not 401/403) and handler reached the DATABASE_URL guard in offline test mode
      assert.equal(authAdmin.statusCode, 500);
      assert.match(String(adminBody.error || ''), /DATABASE_URL/i);
    }

    console.log('# [ASSERT]: Repair dry-run, real run, permanence guard, and admin endpoint auth verified');
    console.log('# [TEST END]: P4 PASS');
  });
});
