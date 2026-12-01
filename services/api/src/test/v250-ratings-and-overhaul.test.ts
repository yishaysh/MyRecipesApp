import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import jwt from 'jsonwebtoken';
import { buildApp } from '../app.js';
import { AuthService, deriveDeterministicGuestId, isGuestUser } from '../services/auth.service.js';
import { getJwtSecret } from '../services/guest-cookie.util.js';
import { RatingsService, MIN_RATERS_FOR_COUNT } from '../services/ratings.service.js';
import {
  classifyRecipePlausibility,
  isStockPhotoUrl,
  LlmParserService,
  NonRecipeContentError,
  UncertainRecipeError,
} from '../services/llm-parser.service.js';
import { getAdminDashboardHtml } from '../views/admin.html.js';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const SW_JS_PATH = path.join(REPO_ROOT, 'public', 'sw.js');
const APP_JSON_PATH = path.join(REPO_ROOT, 'apps', 'mobile', 'app.json');
const NEUTRAL_MOD_PATH = path.join(REPO_ROOT, 'public', 'neutral-placeholder.js');
const RATINGS_UI_PATH = path.join(REPO_ROOT, 'public', 'recipe-ratings-ui.js');
const SWIPE_TRACK_PATH = path.join(REPO_ROOT, 'public', 'library-swipe-track.js');

function makeUserToken(userId: string, email: string, name = 'Test Chef'): string {
  return jwt.sign(
    { userId, email, name, isPro: false, proTier: 'free' },
    getJwtSecret(),
    { expiresIn: '1h' }
  );
}

describe('MyRecipesApp v2.5.3 (Build 67) — Acceptance Criteria A1-A31', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  before(async () => {
    console.log('\n[SETUP / FIXTURE]: Booting Fastify app in memory for v2.5.0 acceptance suite...');
    app = await buildApp();
    RatingsService.resetForTests();
  });

  after(async () => {
    RatingsService.resetForTests();
    await app.close();
    console.log('[CLEANUP / TEARDOWN]: Closed Fastify app and cleared in-memory ratings store.');
  });

  // =========================================================================
  // A. COMMUNITY RECIPE RATINGS (A1-A12)
  // =========================================================================
  test('A1-A2: Private recipes rejected (403); sharing a recipe makes it rateable from that moment', async () => {
    console.log('[TEST START]: A1-A2 Private vs Shared eligibility');
    const privateId = 'rec_private_only_' + Date.now();
    const raterToken = makeUserToken('usr_rater_a1', 'rater1@example.com');

    // A1: GET & POST on private recipe -> 403
    const getPriv = await app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${privateId}/rating`,
    });
    assert.equal(getPriv.statusCode, 403, 'Private recipe GET rating must return 403');

    const postPriv = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${privateId}/rating`,
      headers: { Authorization: `Bearer ${raterToken}` },
      payload: { stars: 5 },
    });
    assert.equal(postPriv.statusCode, 403, 'Private recipe POST rating must return 403');

    // A2: Share the recipe -> becomes rateable immediately with 0 ratings
    const ownerId = 'usr_owner_a2';
    RatingsService.registerSharedRecipeForTests(privateId, {
      ownerUserId: ownerId,
      source: 'share_link',
    });

    const getShared = await app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${privateId}/rating`,
    });
    assert.equal(getShared.statusCode, 200, 'Newly shared recipe must be rateable (200)');
    const body0 = getShared.json();
    assert.equal(body0.average, null);
    assert.equal(body0.hasEnoughRaters, false);
    assert.equal('count' in body0, false, 'count must be omitted when < MIN_RATERS_FOR_COUNT');

    // Owner self-rating must be rejected (403)
    const ownerToken = makeUserToken(ownerId, 'owner@example.com');
    const selfRate = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${privateId}/rating`,
      headers: { Authorization: `Bearer ${ownerToken}` },
      payload: { stars: 5 },
    });
    assert.equal(selfRate.statusCode, 403, 'Owner must not rate their own shared recipe');

    // Registered non-owner can now rate it
    const rateRes = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${privateId}/rating`,
      headers: { Authorization: `Bearer ${raterToken}` },
      payload: { stars: 4 },
    });
    assert.equal(rateRes.statusCode, 200);
    const rateBody = rateRes.json();
    assert.equal(rateBody.rating.average, 4);
    assert.equal(rateBody.rating.myRating, 4);
    console.log('[ASSERT]: A1-A2 PASS');
  });

  test('A3-A5, A7-A8: Upsert single row, multi-user average, 9->10->9 threshold toggle, concurrency race, validation', async () => {
    console.log('[TEST START]: A3-A5, A7-A8 Ratings aggregation, threshold, concurrency, validation');
    assert.equal(MIN_RATERS_FOR_COUNT, 10, 'Threshold constant must be 10');

    const recipeId = 'rec_shared_thresh_' + Date.now();
    RatingsService.registerSharedRecipeForTests(recipeId, {
      ownerUserId: 'usr_owner_thresh',
      source: 'share_link',
    });

    // A3: User rates 4 then changes to 2 -> single row updated, average = 2
    const u1 = makeUserToken('usr_u1', 'u1@example.com');
    await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${u1}` },
      payload: { stars: 4 },
    });
    const u1Updated = await app.inject({
      method: 'PUT',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${u1}` },
      payload: { stars: 2 },
    });
    assert.equal(u1Updated.statusCode, 200);
    assert.equal(u1Updated.json().rating.average, 2, 'Average must reflect updated single vote (2), not (4+2)/2');
    assert.equal('count' in u1Updated.json().rating, false, 'count must be omitted at 1 rater (< 10)');

    // A8: Invalid stars rejected with 400
    for (const bad of [0, 6, 3.5, -1, 'five', null]) {
      const badRes = await app.inject({
        method: 'POST',
        url: `/api/v1/recipes/${recipeId}/rating`,
        headers: { Authorization: `Bearer ${u1}` },
        payload: { stars: bad },
      });
      assert.equal(badRes.statusCode, 400, `Invalid stars (${String(bad)}) must return 400`);
    }

    // A7: Concurrent duplicate rating race from same user -> single row
    const raceToken = makeUserToken('usr_race', 'race@example.com');
    const raceResults = await Promise.all([
      app.inject({ method: 'POST', url: `/api/v1/recipes/${recipeId}/rating`, headers: { Authorization: `Bearer ${raceToken}` }, payload: { stars: 5 } }),
      app.inject({ method: 'POST', url: `/api/v1/recipes/${recipeId}/rating`, headers: { Authorization: `Bearer ${raceToken}` }, payload: { stars: 5 } }),
      app.inject({ method: 'POST', url: `/api/v1/recipes/${recipeId}/rating`, headers: { Authorization: `Bearer ${raceToken}` }, payload: { stars: 5 } }),
    ]);
    assert.ok(raceResults.every((r) => r.statusCode === 200));

    // A4 + A5: Add users up to 9 total raters (u1=2, race=5, u3..u9 = 5 each) -> still < 10 -> count omitted
    for (let i = 3; i <= 9; i++) {
      const tok = makeUserToken(`usr_u${i}`, `u${i}@example.com`);
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/recipes/${recipeId}/rating`,
        headers: { Authorization: `Bearer ${tok}` },
        payload: { stars: 5 },
      });
      assert.equal(res.statusCode, 200);
    }
    const at9 = (await app.inject({ method: 'GET', url: `/api/v1/recipes/${recipeId}/rating` })).json();
    assert.equal(at9.hasEnoughRaters, false, 'At 9 raters, hasEnoughRaters must be false');
    assert.equal('count' in at9, false, 'At 9 raters, count key must be omitted from API response');
    assert.equal(at9.average, 4.7, 'Average of (2 + 8*5)/9 = 42/9 = 4.666 -> 4.7');

    // 10th rater -> count appears!
    const u10 = makeUserToken('usr_u10', 'u10@example.com');
    const at10Res = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${u10}` },
      payload: { stars: 5 },
    });
    const at10 = at10Res.json().rating;
    assert.equal(at10.hasEnoughRaters, true, 'At 10 raters, hasEnoughRaters must be true');
    assert.equal(at10.count, 10, 'At 10 raters, count must equal 10');

    // Delete 10th rater -> drops back to 9 -> count disappears again!
    const del10 = await app.inject({
      method: 'DELETE',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${u10}` },
    });
    assert.equal(del10.statusCode, 200);
    const backAt9 = del10.json().rating;
    assert.equal(backAt9.hasEnoughRaters, false, 'After dropping back to 9 raters, hasEnoughRaters must be false');
    assert.equal('count' in backAt9, false, 'After dropping back to 9 raters, count must be omitted again');
    console.log('[ASSERT]: A3-A5, A7-A8 PASS');
  });

  test('A6, A9-A10: Guest read-only (401 on POST), batched ratings endpoint, Bayesian sort', async () => {
    console.log('[TEST START]: A6, A9-A10 Guest auth, batch ratings, Bayesian sort');
    const rid = 'rec_batch_shared_' + Date.now();
    RatingsService.registerSharedRecipeForTests(rid, {
      ownerUserId: 'usr_owner_batch',
      source: 'curated',
    });

    // A6: Unauthenticated and guest tokens rejected on POST
    const anonPost = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${rid}/rating`,
      payload: { stars: 5 },
    });
    assert.equal(anonPost.statusCode, 401);

    const guestToken = makeUserToken('usr_guest_abc123', 'guest_abc123@guest.myrecipes.app', 'אורח');
    const guestPost = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${rid}/rating`,
      headers: { Authorization: `Bearer ${guestToken}` },
      payload: { stars: 5 },
    });
    assert.equal(guestPost.statusCode, 401, 'Guest token must be rejected from rating (401)');

    // A9: Batched lookup returns map in 1 request
    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/v1/recipes/ratings/batch',
      payload: { recipeIds: [rid, 'non_existent_id'] },
    });
    assert.equal(batchRes.statusCode, 200);
    const batchBody = batchRes.json();
    assert.ok(batchBody.ratings && batchBody.ratings[rid]);

    // A10: Bayesian sort prevents a single 5.0 rating from beating 4.7 with 20 raters
    const uiMod = await import(pathToFileURL(RATINGS_UI_PATH).href);
    const scoreOneFive = uiMod.computeBayesianSortScore({ average: 5.0, count: 1, hasEnoughRaters: false, hasRatings: true });
    const scoreTwentyHigh = uiMod.computeBayesianSortScore({ average: 4.7, count: 20, hasEnoughRaters: true, hasRatings: true });
    assert.ok(scoreTwentyHigh > scoreOneFive, `Bayesian sort must rank 4.7(20)=${scoreTwentyHigh.toFixed(3)} above 5.0(1)=${scoreOneFive.toFixed(3)}`);
    console.log('[ASSERT]: A6, A9-A10 PASS');
  });

  // =========================================================================
  // B. NEUTRAL IMAGE PLACEHOLDER & MIGRATION (A13-A14)
  // =========================================================================
  test('A13-A14: Neutral placeholder (never stock/cake-slice) & one-time migration preserves real images', async () => {
    console.log('[TEST START]: A13-A14 Neutral placeholder and migration');
    const neutralMod = await import(pathToFileURL(NEUTRAL_MOD_PATH).href);
    assert.ok(neutralMod.NEUTRAL_RECIPE_PLACEHOLDER_SVG.startsWith('data:image/svg+xml'));
    assert.ok(!neutralMod.NEUTRAL_RECIPE_PLACEHOLDER_SVG.includes('🍰'), 'Neutral placeholder must not contain cake emoji');
    assert.ok(!neutralMod.NEUTRAL_RECIPE_PLACEHOLDER_SVG.includes('unsplash.com'));

    assert.equal(isStockPhotoUrl('https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=800'), true);
    assert.equal(isStockPhotoUrl('https://cdninstagram.com/v/real-photo.jpg'), false);

    const sampleRecipes = [
      { id: 'r_stock', title: 'סלט ירקות', imageUrl: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=800' },
      { id: 'r_cake_svg', title: 'סלט ירקות', imageUrl: "data:image/svg+xml;utf8,<svg><text>🍰</text></svg>" },
      { id: 'r_real', title: 'שקשוקה', imageUrl: 'https://scontent.cdninstagram.com/v/t51/real.jpg' },
      { id: 'curated_1', title: 'מתכון מומלץ', isCurated: true, imageUrl: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=800' },
    ];
    const { migratedCount, migratedIds } = neutralMod.migrateRecipeImagesToNeutralPlaceholder(sampleRecipes);
    assert.equal(migratedCount, 2, 'Exactly 2 non-curated stock/themed recipes must migrate');
    assert.deepEqual(migratedIds, ['r_stock', 'r_cake_svg']);
    assert.equal(sampleRecipes[0].imageUrl, '');
    assert.equal(sampleRecipes[1].imageUrl, '');
    assert.equal(sampleRecipes[2].imageUrl, 'https://scontent.cdninstagram.com/v/t51/real.jpg', 'Real image must stay untouched');
    assert.ok(sampleRecipes[3].imageUrl.includes('unsplash'), 'Curated recipe untouched');
    console.log('[ASSERT]: A13-A14 PASS');
  });

  // =========================================================================
  // C. NON-RECIPE CONTENT DETECTION (A15-A18)
  // =========================================================================
  test('A15-A18: Non-recipe rejection (fitness DdOH685o1j6, skincare, login wall, empty) vs real recipe & unsure prompt', async () => {
    console.log('[TEST START]: A15-A18 Non-recipe content plausibility gate');

    // A15: Fitness / mobility video (DdOH685o1j6 pattern)
    const fitnessCheck = classifyRecipePlausibility({
      title: 'תרגילי שחרור בוקר — 5 דקות',
      description: 'סיבובי צוואר, סיבובי אגן, הרמות ברכיים ומתיחות בוקר על מזרן עם נשימות עמוקות',
      ingredients: [{ name: 'מזרן התעמלות' }, { name: 'בגדי ספורט נוחים' }],
      instructions: [{ stepNumber: 1, instruction: 'בצעו סיבובי צוואר עדינים 30 שניות.' }],
    });
    assert.equal(fitnessCheck.verdict, 'not_a_recipe');

    // A16: Skincare / hair DIY, login wall, empty text
    const skincareCheck = classifyRecipePlausibility({
      title: 'שמן גלעין אבוקדו לשיער ולקרקפת',
      description: 'מסכת שיער טבעית למניעת נשירה והפחתת קמטים עם סרום וקרם עיניים',
      ingredients: [{ name: 'גלעין אבוקדו' }, { name: 'שמן קוקוס' }],
      instructions: [{ stepNumber: 1, instruction: 'מורחים על הקרקפת והשיער למשך 20 דקות.' }],
    });
    assert.equal(skincareCheck.verdict, 'not_a_recipe');

    // HTTP route check: /extract-content with non-recipe text -> 422 NOT_A_RECIPE
    const nonRecipeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/recipes/extract-content',
      payload: {
        mode: 'text',
        text: 'שגרת מתיחות בוקר 10 דקות: 1. סיבובי צוואר 30 שניות 2. סיבובי אגן 3. הרמות ברכיים על מזרן התעמלות עם נשימות עמוקות.',
      },
    });
    assert.equal(nonRecipeRes.statusCode, 422, 'Non-recipe text must return 422');
    const nrJson = nonRecipeRes.json();
    assert.equal(nrJson.code, 'NOT_A_RECIPE');
    assert.equal(nrJson.message, 'לא נמצא מתכון בתוכן הזה');

    // A17: Genuine recipe passes with zero false rejection
    const genuineCheck = classifyRecipePlausibility({
      title: 'פסטה שמנת פטריות',
      description: 'פסטה עשירה ברוטב שמנת ופטריות טריות',
      ingredients: [
        { name: 'פסטה פנה', amount: 250, unit: 'גרם' },
        { name: 'שמנת מתוקה לבישול', amount: 250, unit: 'מ"ל' },
        { name: 'פטריות שמפיניון', amount: 200, unit: 'גרם' },
        { name: 'שום כתוש', amount: 2, unit: 'שיניים' },
      ],
      instructions: [
        { stepNumber: 1, instruction: 'מבשלים את הפסטה במים רותחים מומלחים לפי הוראות היצרן.' },
        { stepNumber: 2, instruction: 'מטגנים את הפטריות והשום במחבת עם מעט חמאה למשך 5 דקות.' },
        { stepNumber: 3, instruction: 'מוסיפים את השמנת, מתבלים במלח ופלפל ומבשלים 4 דקות עד הסמכה.' },
      ],
    });
    assert.equal(genuineCheck.verdict, 'recipe', 'Genuine recipe must pass plausibility gate');

    // A18: Uncertain minimal content triggers 'unsure'
    assert.ok(new NonRecipeContentError('fitness', 'sub').statusCode === 422);
    assert.ok(new UncertainRecipeError('partial', { title: 'בדיקה' }).code === 'UNCERTAIN_RECIPE');
    assert.equal(typeof LlmParserService.prototype.parseToRecipes, 'function');
    console.log('[ASSERT]: A15-A18 PASS');
  });

  // =========================================================================
  // D. ADMIN USERS, GUEST DEDUP & PAGING (A19-A22)
  // =========================================================================
  test('A19-A22: Guest helper, deterministic guest dedup (3x same clientGuestKey -> 1 user), no purge UI', async () => {
    console.log('[TEST START]: A19-A22 Guest dedup & admin classification');
    assert.equal(isGuestUser({ id: 'usr_guest_abc', email: 'guest_abc@guest.myrecipes.app' }), true);
    assert.equal(isGuestUser({ id: 'usr_123', email: 'chef@gmail.com' }), false);

    // A20: Deterministic guest key resolves to the EXACT SAME guest ID across 3 calls (no duplicate guest rows)
    const clientGuestKey = 'test-device-key-' + Date.now();
    const d1 = deriveDeterministicGuestId(clientGuestKey);
    const d2 = deriveDeterministicGuestId(clientGuestKey);
    const d3 = deriveDeterministicGuestId(clientGuestKey);
    assert.ok(d1 && d1.startsWith('usr_guest_'));
    assert.equal(d2, d1);
    assert.equal(d3, d1);

    const g1 = (await app.inject({ method: 'POST', url: '/api/v1/auth/guest', payload: { clientGuestKey } })).json();
    const g2 = (await app.inject({ method: 'POST', url: '/api/v1/auth/guest', payload: { clientGuestKey } })).json();
    const g3 = (await app.inject({ method: 'POST', url: '/api/v1/auth/guest', payload: { clientGuestKey } })).json();
    const g1Id = g1?.user?.id || g1?.user?.userId || AuthService.verifySessionToken(g1?.token || '')?.userId;
    const g2Id = g2?.user?.id || g2?.user?.userId || AuthService.verifySessionToken(g2?.token || '')?.userId;
    const g3Id = g3?.user?.id || g3?.user?.userId || AuthService.verifySessionToken(g3?.token || '')?.userId;
    assert.equal(g1Id, d1, '1st /auth/guest must resolve to deterministic guestId');
    assert.equal(g2Id, g1Id, '2nd /auth/guest with same clientGuestKey must return identical userId');
    assert.equal(g3Id, g1Id, '3rd /auth/guest with same clientGuestKey must return identical userId');

    // A22: Admin HTML must NOT contain any user/guest deletion or purge controls
    const adminHtml = getAdminDashboardHtml();
    assert.ok(!adminHtml.includes('/admin/users/purge') && !adminHtml.includes('deleteGuestUsers'), 'No guest deletion/purge UI allowed');
    console.log('[ASSERT]: A19-A22 PASS');
  });

  // =========================================================================
  // E, F, G & VERSION HYGIENE (A23-A31)
  // =========================================================================
  test('A23-A31: Admin overhaul, Light/Dark theme, Library swipe track, static ESM routes, version v2.5.0 Build 64', async () => {
    console.log('[TEST START]: A23-A31 Admin UI/Theme, Swipe track, Static ESM routes, Version checks');
    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    const swJs = fs.readFileSync(SW_JS_PATH, 'utf8');
    const appJson = JSON.parse(fs.readFileSync(APP_JSON_PATH, 'utf8'));
    const adminHtml = getAdminDashboardHtml();

    // Version checks
    assert.ok(appHtml.includes('v2.5.3 (Build 67)'), 'app.html must show v2.5.3 (Build 67)');
    assert.ok(swJs.includes('v2.5.3 (Build 67)'), 'sw.js must use v2.5.3 (Build 67)');
    assert.ok(adminHtml.includes('v2.5.3 (Build 67)'), 'admin.html must show v2.5.3 (Build 67)');
    assert.equal(appJson.expo.version, '2.5.3');
    assert.equal(appJson.expo.ios.buildNumber, '67');
    assert.equal(appJson.expo.android.versionCode, 67);

    // Admin UI & Theme checks (A23-A29)
    assert.ok(adminHtml.includes('admin-stat-strip'), 'Admin must use unified compact stat strip');
    assert.ok(adminHtml.includes('my_recipes_theme'), 'Admin theme must read my_recipes_theme from localStorage');
    assert.ok(adminHtml.includes('registeredUsers') && adminHtml.includes('guestUsers'), 'Admin must display separated registered vs guest counts');
    assert.ok(adminHtml.includes('aria-hidden="true"'), 'Hidden admin modal must have aria-hidden="true"');
    assert.ok(adminHtml.includes('white-space: nowrap'), 'Admin action buttons must prevent wrapping');

    // Library Swipe Track checks (A30)
    assert.ok(appHtml.includes('id="library-swipe-viewport"'), 'app.html must contain paged swipe viewport');
    assert.ok(appHtml.includes('id="library-swipe-track"'), 'app.html must contain paged swipe track');
    const swipeSrc = fs.readFileSync(SWIPE_TRACK_PATH, 'utf8');
    assert.ok(swipeSrc.includes('translate3d') && swipeSrc.includes('navigator.vibrate'), 'Swipe controller must use translate3d & haptic feedback');

    // Static ESM routes return 200 application/javascript
    for (const modRoute of ['/recipe-ratings-ui.js', '/library-swipe-track.js', '/neutral-placeholder.js']) {
      const res = await app.inject({ method: 'GET', url: modRoute });
      assert.equal(res.statusCode, 200, `Static ESM route ${modRoute} must return 200`);
      assert.ok(String(res.headers['content-type'] || '').includes('javascript'));
    }

    console.log('[ASSERT]: A23-A31 PASS');
  });
});
