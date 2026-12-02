import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { buildApp } from '../app.js';
import { getJwtSecret } from '../services/guest-cookie.util.js';
import {
  CUSTOM_IMAGE_URL_REGEX,
  CustomImageService,
  MAX_FULL_IMAGE_BYTES,
} from '../services/custom-image.service.js';
import { SyncService } from '../services/sync.service.js';
import { RatingsService } from '../services/ratings.service.js';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const SW_JS_PATH = path.join(REPO_ROOT, 'public', 'sw.js');

// Valid minimal image binary payloads with genuine magic bytes
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG signature
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR chunk
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

const WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, // "RIFF"
  0x1a, 0x00, 0x00, 0x00, // chunk size
  0x57, 0x45, 0x42, 0x50, // "WEBP"
  0x56, 0x50, 0x38, 0x4c, // "VP8L"
  0x0d, 0x00, 0x00, 0x00,
  0x2f, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

const THUMB_WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46,
  0x14, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x20,
  0x08, 0x00, 0x00, 0x00,
  0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
]);

function makeUserToken(userId: string, email: string, name = 'QA Chef'): string {
  return jwt.sign(
    { userId, email, name, isPro: false, proTier: 'free' },
    getJwtSecret(),
    { expiresIn: '1h' }
  );
}

function seedInMemoryRecipe(userId: string, recipeId: string, originalImageUrl: string) {
  const existing = SyncService.inMemoryUserRecipes.get(userId) || [];
  const filtered = existing.filter((r) => r && r.id !== recipeId);
  filtered.push({
    id: recipeId,
    title: 'Shakshuka QA Test',
    imageUrl: originalImageUrl,
    ingredients: ['4 eggs', '3 tomatoes'],
    instructions: ['Cook tomatoes', 'Add eggs'],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  SyncService.inMemoryUserRecipes.set(userId, filtered);
}

describe('MyRecipesApp v2.5.5 (Build 69) — Custom Recipe Photo & Startup Speed QA Suite', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let savedDatabaseUrl: string | undefined;

  const userAId = 'usr_b69_owner_a';
  const userBId = 'usr_b69_other_b';
  const userAToken = makeUserToken(userAId, 'owner-a@example.com', 'Owner A');
  const userBToken = makeUserToken(userBId, 'other-b@example.com', 'Other B');

  before(async () => {
    console.log('\n[SETUP]: Booting Fastify app in memory (offline, no DB) for Build 69 QA suite...');
    savedDatabaseUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    CustomImageService.resetForTests();
    RatingsService.resetForTests();
    SyncService.inMemoryUserRecipes.clear();
    app = await buildApp();
    console.log('[SETUP]: Fastify app ready; in-memory stores initialized.');
  });

  after(async () => {
    console.log('[CLEANUP]: Closing Fastify app and resetting in-memory stores...');
    CustomImageService.resetForTests();
    RatingsService.resetForTests();
    SyncService.inMemoryUserRecipes.delete(userAId);
    SyncService.inMemoryUserRecipes.delete(userBId);
    await app.close();
    if (savedDatabaseUrl !== undefined) {
      process.env.DATABASE_URL = savedDatabaseUrl;
    }
    console.log('[CLEANUP]: Teardown complete.');
  });

  // =========================================================================
  // TASK 1: CUSTOM RECIPE PHOTO (Upload, Serve, Security, Ownership, Orphans, Quota)
  // =========================================================================

  test('T1.1: Valid PNG/JPEG/WebP uploads return random unguessable URLs and GET serves exact bytes with immutable + nosniff headers', async () => {
    console.log('[TEST START]: T1.1 Valid PNG, JPEG, and WebP custom photo upload & binary GET');
    const variants: Array<{
      label: string;
      recipeId: string;
      mime: 'image/png' | 'image/jpeg' | 'image/webp';
      bytes: Buffer;
      ext: string;
    }> = [
      { label: 'PNG', recipeId: 'rec_b69_png', mime: 'image/png', bytes: PNG_BYTES, ext: '.png' },
      { label: 'JPEG', recipeId: 'rec_b69_jpeg', mime: 'image/jpeg', bytes: JPEG_BYTES, ext: '.jpg' },
      { label: 'WebP', recipeId: 'rec_b69_webp', mime: 'image/webp', bytes: WEBP_BYTES, ext: '.webp' },
    ];

    for (const v of variants) {
      console.log(`[ARRANGE]: Seeding recipe ${v.recipeId} for ${v.label} upload`);
      seedInMemoryRecipe(userAId, v.recipeId, 'https://cdn.example.com/original-extracted.jpg');

      console.log(`[ACT]: POST /api/v1/recipes/${v.recipeId}/custom-image (${v.mime})`);
      const uploadRes = await app.inject({
        method: 'POST',
        url: `/api/v1/recipes/${v.recipeId}/custom-image`,
        headers: { Authorization: `Bearer ${userAToken}` },
        payload: {
          fullBase64: v.bytes.toString('base64'),
          fullMimeType: v.mime,
          thumbBase64: THUMB_WEBP_BYTES.toString('base64'),
          thumbMimeType: 'image/webp',
        },
      });

      assert.equal(uploadRes.statusCode, 200, `${v.label} upload must return 200 (body: ${uploadRes.body})`);
      const uploadJson = uploadRes.json();
      assert.equal(uploadJson.ok, true);
      assert.match(uploadJson.customImageUrl, CUSTOM_IMAGE_URL_REGEX, `${v.label} customImageUrl must match random key format`);
      assert.match(uploadJson.customThumbUrl, CUSTOM_IMAGE_URL_REGEX, `${v.label} customThumbUrl must match random key format`);
      assert.ok(uploadJson.customImageUrl.endsWith(v.ext), `${v.label} URL must end with ${v.ext}`);
      assert.ok(uploadJson.customThumbUrl.endsWith('.webp'), 'Thumb URL must end with .webp');
      assert.notEqual(uploadJson.customImageUrl, uploadJson.customThumbUrl, 'Full and thumb URLs must be distinct random keys');
      assert.ok(!uploadJson.customImageUrl.includes(userAId), 'URL must not leak userId');
      assert.ok(!uploadJson.customImageUrl.includes(v.recipeId), 'URL must not leak recipeId');

      console.log(`[ACT]: GET ${uploadJson.customImageUrl} & ${uploadJson.customThumbUrl}`);
      const getFull = await app.inject({ method: 'GET', url: uploadJson.customImageUrl });
      assert.equal(getFull.statusCode, 200, `GET ${v.label} full image must return 200`);
      assert.equal(getFull.headers['content-type'], v.mime, `Content-Type must match ${v.mime}`);
      assert.equal(
        getFull.headers['cache-control'],
        'public, max-age=31536000, immutable',
        'Cache-Control must be public, max-age=31536000, immutable'
      );
      assert.equal(getFull.headers['x-content-type-options'], 'nosniff', 'X-Content-Type-Options must be nosniff');
      assert.ok(getFull.rawPayload.equals(v.bytes), `${v.label} GET response must return exact binary bytes`);

      const getThumb = await app.inject({ method: 'GET', url: uploadJson.customThumbUrl });
      assert.equal(getThumb.statusCode, 200, `GET ${v.label} thumb image must return 200`);
      assert.equal(getThumb.headers['content-type'], 'image/webp');
      assert.equal(getThumb.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(getThumb.headers['x-content-type-options'], 'nosniff');
      assert.ok(getThumb.rawPayload.equals(THUMB_WEBP_BYTES), 'Thumb GET response must return exact binary bytes');
    }

    console.log('[ASSERT]: PNG, JPEG, and WebP upload + immutable binary GET verified.');
    console.log('[TEST END]: T1.1 PASS');
  });

  test('T1.2: Security validation rejects SVG, forged magic bytes, oversize (>1MB), and unauthenticated upload (401)', async () => {
    console.log('[TEST START]: T1.2 Upload security rejections (SVG, magic bytes, >1MB, unauthenticated)');
    const recipeId = 'rec_b69_sec';
    seedInMemoryRecipe(userAId, recipeId, 'https://cdn.example.com/orig-sec.jpg');

    // 1. Unauthenticated upload -> 401
    console.log('[ACT]: POST without Authorization header');
    const unauthRes = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      payload: {
        fullBase64: PNG_BYTES.toString('base64'),
        fullMimeType: 'image/png',
      },
    });
    assert.equal(unauthRes.statusCode, 401, 'Unauthenticated upload must return 401');

    // 2. SVG upload -> 400 UNSUPPORTED_MIME_TYPE
    console.log('[ACT]: POST SVG payload (image/svg+xml)');
    const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8');
    const svgRes = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userAToken}` },
      payload: {
        fullBase64: svgPayload.toString('base64'),
        fullMimeType: 'image/svg+xml',
      },
    });
    assert.equal(svgRes.statusCode, 400, 'SVG upload must be rejected with 400');
    assert.equal(svgRes.json().error, 'UNSUPPORTED_MIME_TYPE');

    // 3. Invalid magic bytes (plain text claiming image/webp) -> 400 INVALID_IMAGE_BYTES
    console.log('[ACT]: POST plain text bytes claiming image/webp');
    const fakeWebp = Buffer.from('not-a-real-webp-image-payload-123456', 'utf8');
    const fakeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userAToken}` },
      payload: {
        fullBase64: fakeWebp.toString('base64'),
        fullMimeType: 'image/webp',
      },
    });
    assert.equal(fakeRes.statusCode, 400, 'Forged magic bytes must be rejected with 400');
    assert.equal(fakeRes.json().error, 'INVALID_IMAGE_BYTES');

    // 4. Oversize (> 1MB) -> 413 IMAGE_TOO_LARGE
    console.log('[ACT]: POST >1MB PNG buffer');
    const oversizeBuf = Buffer.concat([PNG_BYTES, Buffer.alloc(MAX_FULL_IMAGE_BYTES + 256, 0x41)]);
    const oversizeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userAToken}` },
      payload: {
        fullBase64: oversizeBuf.toString('base64'),
        fullMimeType: 'image/png',
      },
    });
    assert.equal(oversizeRes.statusCode, 413, 'Image > 1MB must be rejected with 413');
    assert.equal(oversizeRes.json().error, 'IMAGE_TOO_LARGE');

    console.log('[ASSERT]: Unauthenticated (401), SVG (400), magic-byte mismatch (400), and >1MB (413) all rejected.');
    console.log('[TEST END]: T1.2 PASS');
  });

  test('T1.3: Ownership enforcement returns 403 when User B attempts POST or DELETE on User A recipe custom image', async () => {
    console.log('[TEST START]: T1.3 Ownership enforcement (User B -> 403 on User A recipe)');
    const recipeId = 'rec_b69_owned_by_a';
    seedInMemoryRecipe(userAId, recipeId, 'https://cdn.example.com/orig-owner.jpg');

    console.log('[ACT]: User B attempts POST /api/v1/recipes/:id/custom-image on User A recipe');
    const postByB = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userBToken}` },
      payload: {
        fullBase64: PNG_BYTES.toString('base64'),
        fullMimeType: 'image/png',
      },
    });
    assert.equal(postByB.statusCode, 403, 'User B POST on User A recipe must return 403');
    assert.equal(postByB.json().error, 'FORBIDDEN');

    console.log('[ACT]: User B attempts DELETE /api/v1/recipes/:id/custom-image on User A recipe');
    const deleteByB = await app.inject({
      method: 'DELETE',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    assert.equal(deleteByB.statusCode, 403, 'User B DELETE on User A recipe must return 403');
    assert.equal(deleteByB.json().error, 'FORBIDDEN');

    console.log('[ASSERT]: Ownership enforcement verified (403 on both POST and DELETE).');
    console.log('[TEST END]: T1.3 PASS');
  });

  test('T1.4: Replacing custom photo deletes old keys (404 zero orphans) and DELETE restores original imageUrl', async () => {
    console.log('[TEST START]: T1.4 Replace zero-orphan cleanup & DELETE preserves original imageUrl');
    const recipeId = 'rec_b69_replace_delete';
    const originalUrl = 'https://cdn.example.com/original-shakshuka.jpg';
    seedInMemoryRecipe(userAId, recipeId, originalUrl);

    // Upload #1
    console.log('[ACT]: Upload #1 (PNG + WebP thumb)');
    const first = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userAToken}` },
      payload: {
        fullBase64: PNG_BYTES.toString('base64'),
        fullMimeType: 'image/png',
        thumbBase64: THUMB_WEBP_BYTES.toString('base64'),
        thumbMimeType: 'image/webp',
      },
    });
    assert.equal(first.statusCode, 200, `Upload #1 must return 200 (body: ${first.body})`);
    const { customImageUrl: firstFullUrl, customThumbUrl: firstThumbUrl } = first.json();

    // Upload #2 (Replace with JPEG + WebP thumb)
    console.log('[ACT]: Upload #2 replacing existing custom photo');
    const second = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userAToken}` },
      payload: {
        fullBase64: JPEG_BYTES.toString('base64'),
        fullMimeType: 'image/jpeg',
        thumbBase64: THUMB_WEBP_BYTES.toString('base64'),
        thumbMimeType: 'image/webp',
      },
    });
    assert.equal(second.statusCode, 200);
    const { customImageUrl: secondFullUrl, customThumbUrl: secondThumbUrl } = second.json();
    assert.notEqual(secondFullUrl, firstFullUrl, 'Replacement must generate a fresh random full key');
    assert.notEqual(secondThumbUrl, firstThumbUrl, 'Replacement must generate a fresh random thumb key');

    // Verify old keys are 404 (zero orphans) and new keys are 200
    const oldFullGet = await app.inject({ method: 'GET', url: firstFullUrl });
    const oldThumbGet = await app.inject({ method: 'GET', url: firstThumbUrl });
    assert.equal(oldFullGet.statusCode, 404, 'Replaced full image key must return 404 (zero orphans)');
    assert.equal(oldThumbGet.statusCode, 404, 'Replaced thumb image key must return 404 (zero orphans)');

    const newFullGet = await app.inject({ method: 'GET', url: secondFullUrl });
    assert.equal(newFullGet.statusCode, 200, 'Replacement full image must return 200');

    // DELETE custom photo -> removes custom photo and preserves original imageUrl
    console.log('[ACT]: DELETE /api/v1/recipes/:id/custom-image');
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.json().ok, true);
    assert.equal(delRes.json().imageUrl, originalUrl, 'DELETE must preserve and return original imageUrl');

    const afterDelFull = await app.inject({ method: 'GET', url: secondFullUrl });
    const afterDelThumb = await app.inject({ method: 'GET', url: secondThumbUrl });
    assert.equal(afterDelFull.statusCode, 404, 'Deleted custom full image must return 404');
    assert.equal(afterDelThumb.statusCode, 404, 'Deleted custom thumb image must return 404');

    const storedRecipe = (SyncService.inMemoryUserRecipes.get(userAId) || []).find((r) => r.id === recipeId);
    assert.equal(storedRecipe?.imageUrl, originalUrl, 'Stored recipe original imageUrl must remain untouched');
    assert.equal(storedRecipe?.customImageUrl, undefined, 'Stored recipe customImageUrl must be cleared');

    console.log('[ASSERT]: Replace zero-orphan cleanup and DELETE original-image preservation verified.');
    console.log('[TEST END]: T1.4 PASS');
  });

  test('T1.5: Deleting recipe (DELETE /api/v1/sync/recipes/:id) deletes custom image keys (zero orphans) and upload does NOT consume extraction quota', async () => {
    console.log('[TEST START]: T1.5 Recipe deletion cascade cleanup & zero extraction quota consumption');
    const recipeId = 'rec_b69_delete_cascade';
    seedInMemoryRecipe(userAId, recipeId, 'https://cdn.example.com/orig-cascade.jpg');

    // Check extraction quota BEFORE custom photo upload
    console.log('[ARRANGE]: Checking extraction quota before upload');
    const usageBeforeRes = await app.inject({
      method: 'GET',
      url: '/api/v1/sync/usage',
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(usageBeforeRes.statusCode, 200);
    const usageBefore = usageBeforeRes.json();

    // Upload custom photo
    console.log('[ACT]: Uploading custom photo');
    const uploadRes = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/custom-image`,
      headers: { Authorization: `Bearer ${userAToken}` },
      payload: {
        fullBase64: WEBP_BYTES.toString('base64'),
        fullMimeType: 'image/webp',
        thumbBase64: THUMB_WEBP_BYTES.toString('base64'),
        thumbMimeType: 'image/webp',
      },
    });
    assert.equal(uploadRes.statusCode, 200, `Custom photo upload must return 200 (body: ${uploadRes.body})`);
    const { customImageUrl, customThumbUrl } = uploadRes.json();

    // Verify extraction quota AFTER upload is unchanged
    const usageAfterRes = await app.inject({
      method: 'GET',
      url: '/api/v1/sync/usage',
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(usageAfterRes.statusCode, 200);
    const usageAfter = usageAfterRes.json();
    assert.equal(usageAfter.used, usageBefore.used, 'Custom photo upload must NOT increment extraction quota used');
    assert.equal(usageAfter.remaining, usageBefore.remaining, 'Custom photo upload must NOT decrement extraction quota remaining');

    // Delete the recipe via sync route
    console.log(`[ACT]: DELETE /api/v1/sync/recipes/${recipeId}`);
    const delRecipeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/sync/recipes/${recipeId}`,
      headers: { Authorization: `Bearer ${userAToken}` },
      payload: {},
    });
    assert.equal(delRecipeRes.statusCode, 200);
    assert.equal(delRecipeRes.json().success, true);

    // Verify both custom image keys are deleted (404)
    const getFullAfter = await app.inject({ method: 'GET', url: customImageUrl });
    const getThumbAfter = await app.inject({ method: 'GET', url: customThumbUrl });
    assert.equal(getFullAfter.statusCode, 404, 'Recipe deletion must remove custom full image (404)');
    assert.equal(getThumbAfter.statusCode, 404, 'Recipe deletion must remove custom thumb image (404)');

    console.log('[ASSERT]: Zero quota consumption and recipe-delete cascade cleanup verified.');
    console.log('[TEST END]: T1.5 PASS');
  });

  // =========================================================================
  // TASK 2: STARTUP SPEED, BOOTSTRAP, ETAG, SHOWCASE CACHE & BUILD 69 GUARD
  // =========================================================================

  test('T2.1: GET /api/v1/bootstrap returns 200 with { usage, entitlement, collections, preferences, showcase } and Cache-Control: private, no-store', async () => {
    console.log('[TEST START]: T2.1 Unified /api/v1/bootstrap payload & headers');

    console.log('[ACT]: GET /api/v1/bootstrap (authenticated)');
    const authBoot = await app.inject({
      method: 'GET',
      url: '/api/v1/bootstrap',
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(authBoot.statusCode, 200, 'GET /api/v1/bootstrap must return 200');
    assert.equal(
      authBoot.headers['cache-control'],
      'private, no-store',
      'Bootstrap Cache-Control must be private, no-store'
    );
    const body = authBoot.json();
    assert.ok('usage' in body && body.usage !== null, 'Bootstrap must include usage');
    assert.ok('entitlement' in body && body.entitlement !== null, 'Bootstrap must include entitlement');
    assert.ok('collections' in body && Array.isArray(body.collections), 'Bootstrap must include collections array');
    assert.ok('preferences' in body, 'Bootstrap must include preferences key');
    assert.ok('showcase' in body && body.showcase !== null, 'Bootstrap must include showcase object');
    assert.ok(Array.isArray(body.showcase.curatedRecipes), 'Bootstrap showcase must include curatedRecipes array');

    console.log('[ASSERT]: /api/v1/bootstrap shape and private, no-store header verified.');
    console.log('[TEST END]: T2.1 PASS');
  });

  test('T2.2: GET /api/v1/sync/recipes returns ETag and conditional If-None-Match returns 304 Not Modified with empty body', async () => {
    console.log('[TEST START]: T2.2 Conditional ETag / 304 Not Modified on GET /api/v1/sync/recipes');
    seedInMemoryRecipe(userAId, 'rec_b69_etag_1', 'https://cdn.example.com/etag.jpg');

    console.log('[ACT]: Initial GET /api/v1/sync/recipes');
    const firstRes = await app.inject({
      method: 'GET',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(firstRes.statusCode, 200, 'Initial GET /api/v1/sync/recipes must return 200');
    const etag = firstRes.headers['etag'];
    assert.ok(typeof etag === 'string' && etag.length > 0, 'Response must include a non-empty ETag header');

    console.log(`[ACT]: Conditional GET /api/v1/sync/recipes with If-None-Match: ${etag}`);
    const condRes = await app.inject({
      method: 'GET',
      url: '/api/v1/sync/recipes',
      headers: {
        Authorization: `Bearer ${userAToken}`,
        'If-None-Match': etag,
      },
    });
    assert.equal(condRes.statusCode, 304, 'Matching If-None-Match must return 304 Not Modified');
    assert.equal(condRes.body, '', '304 Not Modified response body must be empty');
    assert.equal(condRes.rawPayload.length, 0, '304 Not Modified rawPayload must have 0 bytes');

    console.log('[ASSERT]: ETag generation and 304 Not Modified empty-body response verified.');
    console.log('[TEST END]: T2.2 PASS');
  });

  test('T2.3: Anonymous GET /api/v1/showcase returns Cache-Control with s-maxage=60 and stale-while-revalidate=300', async () => {
    console.log('[TEST START]: T2.3 Anonymous GET /api/v1/showcase CDN Cache-Control');

    console.log('[ACT]: Anonymous GET /api/v1/showcase');
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/showcase',
    });
    assert.equal(res.statusCode, 200, 'Anonymous GET /api/v1/showcase must return 200');
    const cc = String(res.headers['cache-control'] || '');
    assert.ok(cc.includes('s-maxage=60'), `Cache-Control must include s-maxage=60 (got: "${cc}")`);
    assert.ok(
      cc.includes('stale-while-revalidate=300'),
      `Cache-Control must include stale-while-revalidate=300 (got: "${cc}")`
    );

    console.log(`[ASSERT]: Anonymous showcase Cache-Control verified: "${cc}"`);
    console.log('[TEST END]: T2.3 PASS');
  });

  test('T2.4: Build 69 guard — app.html & sw.js carry v2.5.5 (Build 69), startup speed optimizations, and /custom-photo.js serves HTTP 200', async () => {
    console.log('[TEST START]: T2.4 Build 69 version lock, startup speed markers, and /custom-photo.js HTTP 200');

    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    const swJs = fs.readFileSync(SW_JS_PATH, 'utf8');

    // Version guard (must remain v2.5.5 (Build 69) — no bump)
    assert.ok(appHtml.includes('v2.5.5 (Build 69)'), 'public/app.html must carry v2.5.5 (Build 69)');
    assert.ok(swJs.includes('v2.5.5 (Build 69)'), 'public/sw.js must carry v2.5.5 (Build 69)');

    // Startup speed markers in public/app.html
    assert.ok(appHtml.includes('loading="lazy"'), 'public/app.html must include loading="lazy"');
    assert.ok(appHtml.includes('fetchpriority="high"'), 'public/app.html must include fetchpriority="high"');
    assert.ok(
      appHtml.includes('rel="preload" as="style"') &&
        appHtml.includes('fonts.googleapis.com') &&
        appHtml.includes("onload=\"this.onload=null;this.rel='stylesheet'\""),
      'public/app.html must load Google Fonts non-blocking via preload + onload'
    );
    assert.ok(appHtml.includes('__earlyBootstrap'), 'public/app.html must include early __earlyBootstrap');
    assert.ok(
      appHtml.includes('ensureGoogleSignInScriptLoaded') &&
        !appHtml.includes('<script src="https://accounts.google.com/gsi/client"'),
      'public/app.html must use lazy GSI loader (no static render-blocking GSI script tag)'
    );

    // /custom-photo.js must be served with HTTP 200
    console.log('[ACT]: GET /custom-photo.js');
    const customPhotoRes = await app.inject({
      method: 'GET',
      url: '/custom-photo.js',
    });
    assert.equal(
      customPhotoRes.statusCode,
      200,
      'GET /custom-photo.js must return HTTP 200'
    );
    assert.ok(
      String(customPhotoRes.headers['content-type'] || '').includes('javascript'),
      'GET /custom-photo.js must return JavaScript Content-Type'
    );

    console.log('[ASSERT]: Build 69 version lock, startup speed markers, and /custom-photo.js HTTP 200 verified.');
    console.log('[TEST END]: T2.4 PASS');
  });
});
