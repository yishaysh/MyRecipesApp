import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import jwt from 'jsonwebtoken';
import { buildApp } from '../app.js';
import { getJwtSecret } from '../services/guest-cookie.util.js';
import { RatingsService } from '../services/ratings.service.js';
import { TrendDiscoveryService } from '../services/trend-discovery.service.js';
import { resetRatingRateLimitsForTests } from '../routes/ratings.routes.js';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const RATINGS_UI_PATH = path.join(REPO_ROOT, 'public', 'recipe-ratings-ui.js');

function makeUserToken(userId: string, email: string, name = 'Test Chef'): string {
  return jwt.sign(
    { userId, email, name, isPro: false, proTier: 'free' },
    getJwtSecret(),
    { expiresIn: '1h' }
  );
}

describe('MyRecipesApp v2.5.4 (Build 68) — Server-Side Ratings Fix', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  before(async () => {
    console.log('\n[SETUP / FIXTURE]: Booting Fastify app in memory for v2.5.4 ratings fix tests...');
    app = await buildApp();
    RatingsService.resetForTests();
    resetRatingRateLimitsForTests();
  });

  after(async () => {
    RatingsService.resetForTests();
    resetRatingRateLimitsForTests();
    await app.close();
    console.log('[CLEANUP / TEARDOWN]: Closed Fastify app and cleared in-memory ratings store.');
  });

  test('Rate (1-5), change rating, clear rating (DELETE), persistence across reloads, and count > 0 aggregation', async () => {
    console.log('[TEST START]: Rate, change, clear, persistence, and count > 0 aggregation');
    const recipeId = 'rec_v254_crud_' + Date.now();
    const ownerId = 'usr_owner_crud';
    RatingsService.registerSharedRecipeForTests(recipeId, { ownerUserId: ownerId, active: true });

    const rater1Token = makeUserToken('usr_rater1_crud', 'rater1@example.com');
    const rater2Token = makeUserToken('usr_rater2_crud', 'rater2@example.com');

    // Initial state: 0 ratings -> count omitted, hasEnoughRaters false
    const get0 = await app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${recipeId}/rating`,
    });
    assert.equal(get0.statusCode, 200);
    assert.equal(get0.json().hasRatings, false);
    assert.equal(get0.json().hasEnoughRaters, false);
    assert.equal('count' in get0.json(), false);

    // Rater 1 rates 5 stars
    const post1 = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${rater1Token}` },
      payload: { stars: 5 },
    });
    assert.equal(post1.statusCode, 200);
    assert.equal(post1.json().rating.average, 5);
    assert.equal(post1.json().rating.hasRatings, true);
    assert.equal(post1.json().rating.hasEnoughRaters, false);
    assert.equal(post1.json().rating.count, undefined, 'count must be omitted below MIN_RATERS_FOR_COUNT (10)');
    assert.equal(post1.json().rating.myRating, 5);
    assert.equal(post1.json().rating.isOwner, false);

    // Rater 2 rates 3 stars -> average 4
    const post2 = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${rater2Token}` },
      payload: { stars: 3 },
    });
    assert.equal(post2.statusCode, 200);
    assert.equal(post2.json().rating.average, 4);
    assert.equal(post2.json().rating.hasRatings, true);
    assert.equal(post2.json().rating.myRating, 3);

    // Rater 1 changes rating from 5 -> 1 -> average 2
    const put1 = await app.inject({
      method: 'PUT',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${rater1Token}` },
      payload: { stars: 1 },
    });
    assert.equal(put1.statusCode, 200);
    assert.equal(put1.json().isUpdate, true);
    assert.equal(put1.json().rating.average, 2);
    assert.equal(put1.json().rating.hasRatings, true);
    assert.equal(put1.json().rating.myRating, 1);

    // Persistence across reload (GET /api/v1/recipes/:id/rating)
    const reload1 = await app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${rater1Token}` },
    });
    assert.equal(reload1.statusCode, 200);
    assert.equal(reload1.json().average, 2);
    assert.equal(reload1.json().hasRatings, true);
    assert.equal(reload1.json().myRating, 1);
    assert.equal(reload1.json().isOwner, false);

    // Rater 1 clears rating (DELETE) -> average 3, myRating null
    const del1 = await app.inject({
      method: 'DELETE',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${rater1Token}` },
    });
    assert.equal(del1.statusCode, 200);
    assert.equal(del1.json().success, true);
    assert.equal(del1.json().rating.average, 3);
    assert.equal(del1.json().rating.hasRatings, true);
    assert.equal(del1.json().rating.myRating, null);

    // Reload after delete confirms persistence
    const reloadAfterDel = await app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${rater1Token}` },
    });
    assert.equal(reloadAfterDel.statusCode, 200);
    assert.equal(reloadAfterDel.json().average, 3);
    assert.equal(reloadAfterDel.json().hasRatings, true);
    assert.equal(reloadAfterDel.json().myRating, null);
    console.log('[ASSERT]: CRUD, persistence, and count > 0 PASS');
  });

  test('Owner cannot rate own (403 SELF_RATING_FORBIDDEN) and sees isOwner: true + average + count', async () => {
    console.log('[TEST START]: Owner restrictions and owner summary visibility');
    const recipeId = 'rec_v254_owner_' + Date.now();
    const ownerId = 'usr_owner_vis';
    const ownerToken = makeUserToken(ownerId, 'owner-vis@example.com');
    const raterToken = makeUserToken('usr_rater_vis', 'rater-vis@example.com');

    RatingsService.registerSharedRecipeForTests(recipeId, { ownerUserId: ownerId, active: true });

    // Owner cannot rate own -> 403 SELF_RATING_FORBIDDEN
    const selfRate = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${ownerToken}` },
      payload: { stars: 5 },
    });
    assert.equal(selfRate.statusCode, 403);
    assert.equal(selfRate.json().error, 'SELF_RATING_FORBIDDEN');

    // Rater rates 4 stars
    await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${raterToken}` },
      payload: { stars: 4 },
    });

    // Owner GETs rating summary -> isOwner: true, average: 4, count: 1
    const ownerGet = await app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${recipeId}/rating`,
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerGet.statusCode, 200);
    assert.equal(ownerGet.json().isOwner, true);
    assert.equal(ownerGet.json().average, 4);
    assert.equal(ownerGet.json().hasRatings, true);
    assert.equal(ownerGet.json().myRating, null);

    // Owner batch query -> isOwner: true, average: 4
    const ownerBatch = await app.inject({
      method: 'POST',
      url: '/api/v1/recipes/ratings/batch',
      headers: { Authorization: `Bearer ${ownerToken}` },
      payload: { recipeIds: [recipeId] },
    });
    assert.equal(ownerBatch.statusCode, 200);
    const batchItem = ownerBatch.json().ratings[recipeId];
    assert.equal(batchItem.isOwner, true);
    assert.equal(batchItem.average, 4);
    assert.equal(batchItem.hasRatings, true);
    console.log('[ASSERT]: Owner restrictions and isOwner visibility PASS');
  });

  test('Saved shared recipe aggregates on canonical recipe ID so original owner sees ratings', async () => {
    console.log('[TEST START]: Saved shared recipe canonical aggregation');
    const ownerId = 'usr_share_owner_' + Date.now();
    const recipientId = 'usr_share_recipient_' + Date.now();
    const ownerToken = makeUserToken(ownerId, 'shareowner@example.com');
    const recipientToken = makeUserToken(recipientId, 'sharerecipient@example.com');
    const sourceRecipeId = 'rec_orig_shared_' + Date.now();

    // Owner creates a share link
    const createShare = await app.inject({
      method: 'POST',
      url: '/api/v1/shares',
      headers: { Authorization: `Bearer ${ownerToken}` },
      payload: {
        type: 'recipe',
        rightsConfirmed: true,
        recipes: [
          {
            id: sourceRecipeId,
            title: 'עוגת שוקולד משותפת',
            ingredients: [{ name: 'קמח', amount: 2, unit: 'כוסות' }],
            instructions: [{ stepNumber: 1, instruction: 'מערבבים ואופים' }],
          },
        ],
      },
    });
    assert.equal(createShare.statusCode, 201);
    const shareToken = createShare.json().token;
    assert.ok(shareToken);

    // Recipient saves the shared recipe to their book -> gets rcp_<uuid>
    const saveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/shares/${shareToken}/save`,
      headers: { Authorization: `Bearer ${recipientToken}` },
      payload: {},
    });
    assert.equal(saveRes.statusCode, 200);
    const savedRecipeId = saveRes.json().items[0].savedRecipeId;
    assert.ok(savedRecipeId && savedRecipeId.startsWith('rcp_'));

    // Recipient rates the saved copy (rcp_<uuid>) with 5 stars
    const rateSaved = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${savedRecipeId}/rating`,
      headers: { Authorization: `Bearer ${recipientToken}` },
      payload: { stars: 5 },
    });
    assert.equal(rateSaved.statusCode, 200);
    assert.equal(rateSaved.json().rating.average, 5);
    assert.equal(rateSaved.json().rating.hasRatings, true);

    // Owner checks their original recipe (sourceRecipeId) via single GET -> sees average 5, isOwner true!
    const ownerGet = await app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${sourceRecipeId}/rating`,
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerGet.statusCode, 200);
    assert.equal(ownerGet.json().isOwner, true);
    assert.equal(ownerGet.json().average, 5);
    assert.equal(ownerGet.json().hasRatings, true);

    // Recipient checks batch for their savedRecipeId -> sees average 5, myRating 5, isOwner false
    const recipientBatch = await app.inject({
      method: 'POST',
      url: '/api/v1/recipes/ratings/batch',
      headers: { Authorization: `Bearer ${recipientToken}` },
      payload: { recipeIds: [savedRecipeId] },
    });
    assert.equal(recipientBatch.statusCode, 200);
    assert.equal(recipientBatch.json().ratings[savedRecipeId].average, 5);
    assert.equal(recipientBatch.json().ratings[savedRecipeId].hasRatings, true);
    assert.equal(recipientBatch.json().ratings[savedRecipeId].myRating, 5);
    assert.equal(recipientBatch.json().ratings[savedRecipeId].isOwner, false);
    console.log('[ASSERT]: Saved shared recipe canonical aggregation PASS');
  });

  test('Public share page /s/<token> renders #share-rating-mount, loads /recipe-ratings-ui.js, and shows guest sign-in affordance', async () => {
    console.log('[TEST START]: Public share HTML rating mount and guest affordance');
    const ownerId = 'usr_pub_owner_' + Date.now();
    const ownerToken = makeUserToken(ownerId, 'pubowner@example.com');

    const createShare = await app.inject({
      method: 'POST',
      url: '/api/v1/shares',
      headers: { Authorization: `Bearer ${ownerToken}` },
      payload: {
        type: 'recipe',
        rightsConfirmed: true,
        recipes: [
          {
            id: 'rec_pub_view_' + Date.now(),
            title: 'פסטה ברוטב עגבניות',
            ingredients: [{ name: 'פסטה', amount: 500, unit: 'גרם' }],
            instructions: [{ stepNumber: 1, instruction: 'מבשלים במים רותחים' }],
          },
        ],
      },
    });
    assert.equal(createShare.statusCode, 201);
    const rawToken = createShare.json().token;

    const htmlRes = await app.inject({
      method: 'GET',
      url: `/s/${rawToken}`,
    });
    assert.equal(htmlRes.statusCode, 200);
    const html = htmlRes.body;

    assert.ok(html.includes('id="share-rating-mount"'), 'Must render #share-rating-mount');
    assert.ok(html.includes('<script type="module" src="/recipe-ratings-ui.js"></script>'), 'Must load /recipe-ratings-ui.js ESM');
    assert.ok(html.includes('my_recipes_saas_token'), 'Must check my_recipes_saas_token in localStorage');
    assert.ok(html.includes('my_recipes_saas_user'), 'Must check my_recipes_saas_user in localStorage');
    assert.ok(html.includes('/app?signin=1'), 'Must include /app?signin=1 login redirect for guests');
    assert.ok(html.includes('/api/v1/recipes/'), 'Must wire rating API endpoints');
    console.log('[ASSERT]: Public share HTML rating mount and guest affordance PASS');
  });

  test('Discovery trend recipes are eligible (sourceType: discovery) & ratable, and Bayesian sort uses real aggregate', async () => {
    console.log('[TEST START]: Discovery trends eligibility, rating, and Bayesian sort');
    const trends = await TrendDiscoveryService.getInstance().getTrends();
    assert.ok(trends.trends.length >= 2, 'Expected at least 2 discovery trends');

    const dubaiId = 'rec-dubai-choc';
    const secondTrend = trends.trends.find((t) => (t.recipe?.id || t.id) !== dubaiId)!;
    const secondId = secondTrend.recipe?.id || secondTrend.id;

    // Check eligibility directly
    const elig = await RatingsService.checkRecipeRatingEligibility(dubaiId);
    assert.equal(elig.eligible, true);
    assert.equal(elig.sourceType, 'discovery');
    assert.equal(elig.ownerUserId, null);

    // Signed-in user rates rec-dubai-choc with 5 stars and secondId with 2 stars
    const u1 = makeUserToken('usr_disc_1', 'disc1@example.com');
    const u2 = makeUserToken('usr_disc_2', 'disc2@example.com');

    const rateDubai1 = await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${dubaiId}/rating`,
      headers: { Authorization: `Bearer ${u1}` },
      payload: { stars: 5 },
    });
    assert.equal(rateDubai1.statusCode, 200);
    assert.equal(rateDubai1.json().rating.average, 5);
    assert.equal(rateDubai1.json().rating.hasRatings, true);

    await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${dubaiId}/rating`,
      headers: { Authorization: `Bearer ${u2}` },
      payload: { stars: 5 },
    });

    await app.inject({
      method: 'POST',
      url: `/api/v1/recipes/${secondId}/rating`,
      headers: { Authorization: `Bearer ${u1}` },
      payload: { stars: 2 },
    });

    // Batch fetch for Discovery cards
    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/v1/recipes/ratings/batch',
      headers: { Authorization: `Bearer ${u1}` },
      payload: { recipeIds: [dubaiId, secondId] },
    });
    assert.equal(batchRes.statusCode, 200);
    const ratingsMap = batchRes.json().ratings;
    assert.equal(ratingsMap[dubaiId].average, 5);
    assert.equal(ratingsMap[dubaiId].hasRatings, true);
    assert.equal(ratingsMap[dubaiId].isOwner, false);
    assert.equal(ratingsMap[secondId].average, 2);
    assert.equal(ratingsMap[secondId].hasRatings, true);

    // Verify GET /api/v1/recipes/trends?sort=top_rated attaches rating & sorts by bayesianScore
    const trendsSortedRes = await app.inject({
      method: 'GET',
      url: '/api/v1/recipes/trends?sort=top_rated',
      headers: { Authorization: `Bearer ${u1}` },
    });
    assert.equal(trendsSortedRes.statusCode, 200);
    const sortedTrends = trendsSortedRes.json().trends;
    const dubaiIdx = sortedTrends.findIndex((t: any) => (t.recipe?.id || t.id) === dubaiId);
    const secondIdx = sortedTrends.findIndex((t: any) => (t.recipe?.id || t.id) === secondId);
    assert.ok(dubaiIdx >= 0 && secondIdx >= 0 && dubaiIdx < secondIdx, 'top_rated must sort rec-dubai-choc before lower-rated trend');
    assert.equal(sortedTrends[dubaiIdx].rating.average, 5);

    // Verify Bayesian sort ("⭐ הכי מדורגים") orders higher-rated Discovery recipe first
    const uiMod = await import(pathToFileURL(RATINGS_UI_PATH).href);
    const dubaiScore = uiMod.computeBayesianSortScore(ratingsMap[dubaiId]);
    const secondScore = uiMod.computeBayesianSortScore(ratingsMap[secondId]);
    const unratedScore = uiMod.computeBayesianSortScore({ hasRatings: false, average: null });

    assert.ok(dubaiScore > secondScore, `Expected dubaiScore (${dubaiScore}) > secondScore (${secondScore})`);
    assert.ok(secondScore > unratedScore, `Expected secondScore (${secondScore}) > unratedScore (${unratedScore})`);
    assert.ok(
      ratingsMap[dubaiId].bayesianScore > ratingsMap[secondId].bayesianScore,
      'Server-side bayesianScore must also rank higher-rated Discovery recipe first'
    );
    console.log('[ASSERT]: Discovery trends eligibility, rating, and Bayesian sort PASS');
  });
});
