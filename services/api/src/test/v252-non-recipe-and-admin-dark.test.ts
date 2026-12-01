import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { buildApp } from '../app.js';
import { getJwtSecret } from '../services/guest-cookie.util.js';
import { SyncService } from '../services/sync.service.js';
import { ExtractorService } from '../services/extractor.service.js';
import {
  classifyRecipePlausibility,
  DiscoveredDish,
  filterCarouselDishesForRecipes,
  isPlausibleFoodIngredient,
  LlmParserService,
  NOT_A_RECIPE_LINK_MESSAGE,
} from '../services/llm-parser.service.js';

function makeUserToken(userId: string, email: string, name = 'Test Chef'): string {
  return jwt.sign(
    { userId, email, name, isPro: false, proTier: 'free' },
    getJwtSecret(),
    { expiresIn: '1h' }
  );
}

describe('MyRecipesApp v2.5.2 (Build 66) — Non-Recipe Rejection & Zero Quota Charge', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let prevNodeEnv: string | undefined;

  before(async () => {
    prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    console.log('\n[SETUP / FIXTURE]: Booting Fastify app in memory for v2.5.2 non-recipe & quota suite...');
    app = await buildApp();
  });

  after(async () => {
    await app.close();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    console.log('[CLEANUP / TEARDOWN]: Closed Fastify app.');
  });

  // =========================================================================
  // SCENARIO 1: Non-recipe carousel reproducing DdOH685o1j6 (9 exercise slides)
  // =========================================================================
  test('Scenario 1: Non-recipe carousel (DdOH685o1j6 9 exercise slides) -> 422 NOT_A_RECIPE, 0 recipes, 0 quota', async () => {
    console.log('[TEST START]: Scenario 1 — DdOH685o1j6 9-slide exercise carousel rejection');
    const exerciseSlides: DiscoveredDish[] = [
      { dishId: 'dish_1', slideIndex: 1, title: 'סיבובי צוואר', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
      { dishId: 'dish_2', slideIndex: 2, title: 'מתיחות צד', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
      { dishId: 'dish_3', slideIndex: 3, title: 'סיבובי אגן', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
      { dishId: 'dish_4', slideIndex: 4, title: 'הרמות ברכיים', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
      { dishId: 'dish_5', slideIndex: 5, title: 'מתיחת גב תחתון', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
      { dishId: 'dish_6', slideIndex: 6, title: 'סיבובי כתפיים', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
      { dishId: 'dish_7', slideIndex: 7, title: 'נשימות עמוקות', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
      { dishId: 'dish_8', slideIndex: 8, title: 'תרגילי גמישות ומוביליטי', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
      { dishId: 'dish_9', slideIndex: 9, title: 'שחרור שרירים לבוקר', summary: 'הושלם ע"י SousChef AI', aiCompleted: true },
    ];

    // 1A: Deterministic carousel filter rejects all 9 exercise slides
    const filterResult = filterCarouselDishesForRecipes(exerciseSlides, {
      groupLabel: '9 תרגילים לבוקר',
      captionText: 'Daily mobility routine',
      sourceUrl: 'https://www.instagram.com/reel/DdOH685o1j6/',
    });
    assert.equal(filterResult.allRejected, true);
    assert.equal(filterResult.kept.length, 0);
    assert.equal(filterResult.dropped.length, 9);
    assert.equal(filterResult.primaryReasonCode, 'fitness_workout');
    console.log('[ASSERT]: filterCarouselDishesForRecipes dropped all 9 exercise slides');

    // 1B: End-to-end HTTP /extract with live discovery returning 9 exercise slides -> 422 NOT_A_RECIPE & 0 quota
    const userId = `usr_v252_s1_${Date.now()}`;
    const token = makeUserToken(userId, `${userId}@example.com`);
    const usageBefore = await SyncService.checkUsageLimit(userId);

    const origExtractRaw = ExtractorService.prototype.extractRawContent;
    const origDiscover = LlmParserService.prototype.discoverMultiDishes;
    try {
      ExtractorService.prototype.extractRawContent = async () => ({
        sourceUrl: 'https://www.instagram.com/reel/DdOH685o1j6/',
        platform: 'instagram',
        titleHint: 'Daily morning routine',
        captionText: '9 moves to start your day',
        hasDirectCaption: true,
        isCarousel: true,
        isListPost: true,
        listDishCountHint: 9,
        carouselImages: exerciseSlides.map((_, i) => `https://cdninstagram.com/slide_${i + 1}.jpg`),
      });
      LlmParserService.prototype.discoverMultiDishes = async () => ({
        isMultiDish: true,
        groupLabel: '9 תנועות לבוקר',
        dishes: exerciseSlides,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/extract',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          url: 'https://www.instagram.com/reel/DdOH685o1j6/',
          forceRefresh: true,
        },
      });

      assert.equal(res.statusCode, 422);
      const body = res.json();
      assert.equal(body.code, 'NOT_A_RECIPE');
      assert.equal(body.message, NOT_A_RECIPE_LINK_MESSAGE);
      assert.equal(body.multiDish, undefined);
      assert.equal(body.recipes, undefined);

      const usageAfter = await SyncService.checkUsageLimit(userId);
      assert.equal(usageAfter.used, usageBefore.used, 'Quota must NOT be incremented on rejected non-recipe carousel');
      console.log(`[ASSERT]: HTTP 422 NOT_A_RECIPE returned, quota unchanged (${usageBefore.used} -> ${usageAfter.used})`);
    } finally {
      ExtractorService.prototype.extractRawContent = origExtractRaw;
      LlmParserService.prototype.discoverMultiDishes = origDiscover;
    }

    // 1C: Even if stale non-recipe carousel was previously cached, /extract MUST reject with 422 & 0 quota
    const origGetCache = SyncService.getFromGlobalCache;
    try {
      SyncService.getFromGlobalCache = async () => ({
        multiDish: true,
        sourceUrl: 'https://www.instagram.com/reel/DdOH685o1j6/',
        platform: 'instagram',
        groupLabel: '9 תנועות לבוקר',
        captionText: 'Daily mobility',
        dishes: exerciseSlides,
        carouselCheckedV199: true,
      });

      const cachedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/extract',
        headers: { authorization: `Bearer ${token}` },
        payload: { url: 'https://www.instagram.com/reel/DdOH685o1j6/' },
      });

      assert.equal(cachedRes.statusCode, 422);
      assert.equal(cachedRes.json().code, 'NOT_A_RECIPE');
      const usageAfterCache = await SyncService.checkUsageLimit(userId);
      assert.equal(usageAfterCache.used, usageBefore.used, 'Quota must NOT be incremented on rejected cached non-recipe carousel');
      console.log('[ASSERT]: Cached non-recipe carousel also blocked with 422 & 0 quota');
    } finally {
      SyncService.getFromGlobalCache = origGetCache;
    }
  });

  // =========================================================================
  // SCENARIO 2: Mixed carousel (2 real food slides + 2 fitness/promo slides)
  // =========================================================================
  test('Scenario 2: Mixed carousel keeps ONLY real recipe slides, drops non-recipe slides, charges quota once', async () => {
    console.log('[TEST START]: Scenario 2 — Mixed carousel filtering & single quota charge');
    const mixedDishes: DiscoveredDish[] = [
      {
        dishId: 'dish_1',
        slideIndex: 1,
        title: 'שקשוקה ירוקה עם תרד וביצים',
        summary: 'שקשוקה חמה במחבת עם תרד, שום וגבינה',
        slideText: 'מצרכים: 4 ביצים, 200 גרם תרד, 2 שיני שום, 2 כפות שמן זית. הכנה: מטגנים שום ותרד ומוסיפים ביצים.',
        aiCompleted: false,
      },
      {
        dishId: 'dish_2',
        slideIndex: 2,
        title: 'מתיחות צד וסיבובי אגן',
        summary: 'אימון מוביליטי מהיר לגב תחתון',
        slideText: 'בצעו 10 סיבובי אגן ומתיחות צד על מזרן יוגה',
        aiCompleted: true,
      },
      {
        dishId: 'dish_3',
        slideIndex: 3,
        title: 'פסטה ברוטב עגבניות ובזיליקום',
        summary: 'פסטה קלאסית ברוטב עגבניות טרי ושום',
        slideText: 'מצרכים: 400 גרם פסטה, 4 עגבניות, 3 שיני שום, שמן זית ומלח. הכנה: מבשלים פסטה ומערבבים ברוטב.',
        aiCompleted: false,
      },
      {
        dishId: 'dish_4',
        slideIndex: 4,
        title: 'קוד קופון 20% הנחה לקרם פנים',
        summary: 'מבצע בלעדי על סרום וטיפוח העור',
        slideText: 'השתמשו בקוד הנחה לרכישה באתר',
        aiCompleted: true,
        isRecipe: false,
        nonRecipeReason: 'פרסומת למוצר טיפוח',
      },
    ];

    const filtered = filterCarouselDishesForRecipes(mixedDishes, {
      groupLabel: 'רעיונות לארוחת ערב',
      sourceUrl: 'https://www.instagram.com/p/MixedCarouselTest/',
    });
    assert.equal(filtered.allRejected, false);
    assert.equal(filtered.kept.length, 2);
    assert.equal(filtered.dropped.length, 2);
    assert.equal(filtered.kept[0].title, 'שקשוקה ירוקה עם תרד וביצים');
    assert.equal(filtered.kept[1].title, 'פסטה ברוטב עגבניות ובזיליקום');
    assert.equal(filtered.kept[0].dishId, 'dish_1');
    assert.equal(filtered.kept[1].dishId, 'dish_2');

    // HTTP flow: discovery returns ONLY 2 surviving recipes (0 quota charged on discovery),
    // then extracting both dishes charges quota ONCE.
    const userId = `usr_v252_s2_${Date.now()}`;
    const token = makeUserToken(userId, `${userId}@example.com`);
    const usageBefore = await SyncService.checkUsageLimit(userId);

    const origExtractRaw = ExtractorService.prototype.extractRawContent;
    const origDiscover = LlmParserService.prototype.discoverMultiDishes;
    try {
      ExtractorService.prototype.extractRawContent = async () => ({
        sourceUrl: 'https://www.instagram.com/p/MixedCarouselTest/',
        platform: 'instagram',
        titleHint: 'רעיונות לארוחת ערב',
        captionText: 'מתכונים מהירים לערב',
        hasDirectCaption: true,
        isCarousel: true,
        carouselImages: ['https://cdninstagram.com/1.jpg', 'https://cdninstagram.com/2.jpg', 'https://cdninstagram.com/3.jpg', 'https://cdninstagram.com/4.jpg'],
      });
      LlmParserService.prototype.discoverMultiDishes = async () => ({
        isMultiDish: true,
        groupLabel: 'רעיונות לארוחת ערב',
        dishes: mixedDishes,
      });

      const discRes = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/extract',
        headers: { authorization: `Bearer ${token}` },
        payload: { url: 'https://www.instagram.com/p/MixedCarouselTest/', forceRefresh: true },
      });
      assert.equal(discRes.statusCode, 200);
      const discJson = discRes.json();
      assert.equal(discJson.multiDish, true);
      assert.equal(discJson.dishes.length, 2, 'Only the 2 real food dishes must survive');

      const usageAfterDiscovery = await SyncService.checkUsageLimit(userId);
      assert.equal(usageAfterDiscovery.used, usageBefore.used, 'Discovery step alone must not charge quota');

      // Extract both surviving dishes using the same batchId
      for (const dish of discJson.dishes) {
        const dishRes = await app.inject({
          method: 'POST',
          url: '/api/v1/recipes/extract-dish',
          headers: { authorization: `Bearer ${token}` },
          payload: {
            batchId: discJson.batchId,
            sourceUrl: discJson.sourceUrl,
            platform: 'instagram',
            groupLabel: discJson.groupLabel,
            totalDishes: discJson.dishes.length,
            totalSelected: discJson.dishes.length,
            allDishIds: discJson.dishes.map((d: any) => d.dishId),
            dish,
          },
        });
        assert.equal(dishRes.statusCode, 200);
        assert.ok(dishRes.json().recipe?.title);
      }

      const usageAfterBatch = await SyncService.checkUsageLimit(userId);
      assert.equal(usageAfterBatch.used, usageBefore.used + 1, 'Mixed carousel batch must charge quota exactly once');
      console.log(`[ASSERT]: Mixed carousel kept 2/4 dishes and charged quota once (${usageBefore.used} -> ${usageAfterBatch.used})`);
    } finally {
      ExtractorService.prototype.extractRawContent = origExtractRaw;
      LlmParserService.prototype.discoverMultiDishes = origDiscover;
    }
  });

  // =========================================================================
  // SCENARIO 3: Single non-recipe video -> 422 NOT_A_RECIPE & zero quota charge
  // =========================================================================
  test('Scenario 3: Single non-recipe video link -> 422 NOT_A_RECIPE & zero quota charge', async () => {
    console.log('[TEST START]: Scenario 3 — Single non-recipe video rejection');
    const userId = `usr_v252_s3_${Date.now()}`;
    const token = makeUserToken(userId, `${userId}@example.com`);
    const usageBefore = await SyncService.checkUsageLimit(userId);

    const origExtractRaw = ExtractorService.prototype.extractRawContent;
    try {
      ExtractorService.prototype.extractRawContent = async () => ({
        sourceUrl: 'https://www.instagram.com/reel/SingleWorkoutVideo/',
        platform: 'instagram',
        titleHint: '10 Minute Morning Pilates & Neck Circles',
        captionText: 'Follow this quick pilates mobility workout with neck circles, pelvic circles, and side stretches on your yoga mat!',
        hasDirectCaption: true,
        isCarousel: false,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/extract',
        headers: { authorization: `Bearer ${token}` },
        payload: { url: 'https://www.instagram.com/reel/SingleWorkoutVideo/', forceRefresh: true },
      });

      assert.equal(res.statusCode, 422);
      const json = res.json();
      assert.equal(json.code, 'NOT_A_RECIPE');
      assert.equal(json.message, NOT_A_RECIPE_LINK_MESSAGE);

      const usageAfter = await SyncService.checkUsageLimit(userId);
      assert.equal(usageAfter.used, usageBefore.used, 'Quota must NOT be incremented on rejected single video');
      console.log(`[ASSERT]: Single non-recipe video rejected with 422, quota unchanged (${usageBefore.used} -> ${usageAfter.used})`);
    } finally {
      ExtractorService.prototype.extractRawContent = origExtractRaw;
    }
  });

  // =========================================================================
  // SCENARIO 4: Model says isRecipe: true but returns 0 or garbage/non-food ingredients
  // =========================================================================
  test('Scenario 4: Server-side sanity check rejects even if model says isRecipe: true with 0 or non-food/garbage ingredients', async () => {
    console.log('[TEST START]: Scenario 4 — Server-side sanity check overrides hallucinated isRecipe: true');

    // 4A: isPlausibleFoodIngredient unit assertions
    assert.equal(isPlausibleFoodIngredient('מזרן יוגה'), false);
    assert.equal(isPlausibleFoodIngredient('סיבובי צוואר'), false);
    assert.equal(isPlausibleFoodIngredient('---'), false);
    assert.equal(isPlausibleFoodIngredient('aaa'), false);
    assert.equal(isPlausibleFoodIngredient('12345'), false);
    assert.equal(isPlausibleFoodIngredient('עגבניות שרי'), true);
    assert.equal(isPlausibleFoodIngredient('שמן זית'), true);

    // 4B: Model claims isRecipe: true with ZERO ingredients
    const zeroIngCheck = classifyRecipePlausibility({
      llmVerdict: true,
      recipe: {
        title: 'משהו מיוחד',
        ingredients: [],
        instructions: [{ stepNumber: 1, instruction: 'עשו את הפעולה במשך 5 דקות' }],
      },
    });
    assert.equal(zeroIngCheck.verdict, 'not_a_recipe');

    // 4C: Model claims isRecipe: true with equipment/non-food ingredients
    const equipmentCheck = classifyRecipePlausibility({
      llmVerdict: true,
      recipe: {
        title: 'שגרת בוקר מרעננת',
        ingredients: [
          { name: 'מזרן יוגה' },
          { name: 'נעלי התעמלות' },
          { name: 'נשימות עמוקות' },
        ],
        instructions: [{ stepNumber: 1, instruction: 'מבצעים 10 חזרות בעמידה' }],
      },
    });
    assert.equal(equipmentCheck.verdict, 'not_a_recipe');

    // 4D: Model claims isRecipe: true with garbage/placeholder ingredients
    const garbageCheck = classifyRecipePlausibility({
      llmVerdict: true,
      recipe: {
        title: 'טיפ יומי',
        ingredients: [{ name: '---' }, { name: 'aaa' }],
        instructions: [{ stepNumber: 1, instruction: 'שומרים על גב ישר' }],
      },
    });
    assert.equal(garbageCheck.verdict, 'not_a_recipe');

    // 4E: /extract-content with non-recipe pasted text -> 422 NOT_A_RECIPE & 0 quota
    const userId = `usr_v252_s4_${Date.now()}`;
    const token = makeUserToken(userId, `${userId}@example.com`);
    const usageBefore = await SyncService.checkUsageLimit(userId);

    const textRes = await app.inject({
      method: 'POST',
      url: '/api/v1/recipes/extract-content',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        text: 'אימון מתיחות בוקר: סיבובי צוואר 30 שניות, מתיחות צד, סיבובי אגן והרמות ברכיים על מזרן יוגה.',
      },
    });
    assert.equal(textRes.statusCode, 422);
    assert.equal(textRes.json().code, 'NOT_A_RECIPE');

    const usageAfter = await SyncService.checkUsageLimit(userId);
    assert.equal(usageAfter.used, usageBefore.used, 'Quota must NOT be incremented on rejected /extract-content');
    console.log('[ASSERT]: Server-side sanity check rejected all hallucinated/garbage/non-food cases with 0 quota');
  });

  // =========================================================================
  // SCENARIO 5: Valid recipe (link & paste-text) succeeds and increments quota by 1
  // =========================================================================
  test('Scenario 5: Valid recipe (link & paste-text) succeeds normally and increments quota by 1 each', async () => {
    console.log('[TEST START]: Scenario 5 — Valid recipe link & paste-text succeed + increment quota by 1');
    const userId = `usr_v252_s5_${Date.now()}`;
    const token = makeUserToken(userId, `${userId}@example.com`);
    const usage0 = await SyncService.checkUsageLimit(userId);

    // 5A: Valid recipe link
    const linkRes = await app.inject({
      method: 'POST',
      url: '/api/v1/recipes/extract',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        url: 'https://www.instagram.com/reel/test-recipe-shakshuka/',
        forceRefresh: true,
      },
    });
    assert.equal(linkRes.statusCode, 200);
    const linkJson = linkRes.json();
    assert.equal(linkJson.success, true);
    assert.ok(linkJson.recipe?.title, 'Valid link must return a structured recipe');
    assert.ok(Array.isArray(linkJson.recipe?.ingredients) && linkJson.recipe.ingredients.length >= 2);

    const usage1 = await SyncService.checkUsageLimit(userId);
    assert.equal(usage1.used, usage0.used + 1, 'Valid link extraction must increment quota by exactly 1');

    // 5B: Valid pasted recipe text
    const pasteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/recipes/extract-content',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        text: 'שקשוקה ביתית מהירה\nמצרכים:\n4 ביצים\n4 עגבניות קצוצות\n2 שיני שום כתושות\n2 כפות שמן זית\nמלח ופלפל\nהוראות הכנה:\n1. מחממים שמן זית במחבת ומטגנים שום ועגבניות 10 דקות.\n2. שוברים פנימה את הביצים, מתבלים במלח ופלפל ומבשלים 6 דקות עד להתייצבות.',
      },
    });
    assert.equal(pasteRes.statusCode, 200);
    const pasteJson = pasteRes.json();
    assert.equal(pasteJson.success, true);
    assert.ok(pasteJson.recipe?.title, 'Valid pasted text must return a structured recipe');

    const usage2 = await SyncService.checkUsageLimit(userId);
    assert.equal(usage2.used, usage1.used + 1, 'Valid paste-text extraction must increment quota by exactly 1');
    console.log(`[ASSERT]: Valid link + paste-text both succeeded, quota incremented cleanly (${usage0.used} -> ${usage1.used} -> ${usage2.used})`);
  });
});
