process.env.NODE_ENV = 'test';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const SW_JS_PATH = path.join(REPO_ROOT, 'public', 'sw.js');
const ADMIN_HTML_PATH = path.join(REPO_ROOT, 'public', 'admin.html');

const ENGINE_URL = new URL('../../../../public/group-suggestions-engine.js', import.meta.url).href;

interface SuggestionItem {
  groupId: string;
  groupName: string;
  groupIcon: string;
  score: number;
  confidence: 'high' | 'medium';
  reason: string;
}

interface BulkPlanEntry {
  recipe: any;
  suggestion: SuggestionItem;
  allSuggestions: SuggestionItem[];
  preChecked: boolean;
}

interface SuggestionMemoizer {
  getSuggestions: (recipe: any, groups: any[], allRecipes?: any[], context?: any) => SuggestionItem[];
  getBulkPlan: (recipes: any[], groups: any[], context?: any) => BulkPlanEntry[];
  invalidateRecipe: (recipeId: string) => void;
  clear: () => void;
}

interface GroupSuggestionsEngineModule {
  SUGGESTION_CONFIG: {
    ruleWeight: number;
    similarityWeight: number;
    timeProximityWeight: number;
    minConfidenceThreshold: number;
    highConfidenceThreshold: number;
    maxSuggestions: number;
    movedOutPenaltyPerHit: number;
    defaultQuickMaxMinutes: number;
  };
  GROUP_KEYWORD_RULES: Record<
    string,
    {
      id: string;
      keywords: string[];
      hardConstraint: boolean;
      allowSimilarityFallback: boolean;
      evaluate: (profile: any, groupMeta?: any) => { score: number; reason: string };
    }
  >;
  normalizeHebrewToken: (raw: unknown) => string;
  extractRecipeTokens: (recipe: any) => string[];
  suggestGroupsForRecipe: (recipe: any, groups: any[], allRecipes?: any[], context?: any) => SuggestionItem[];
  createSuggestionMemoizer: () => SuggestionMemoizer;
}

describe('v2.4.0 (Build 59) Smart Group Suggestions Engine, Organize My Book, API & Integration Suite', () => {
  let app: FastifyInstance;
  let engine: GroupSuggestionsEngineModule;

  before(async () => {
    console.log('[SETUP / FIXTURE] Loading group-suggestions-engine ES module and booting Fastify instance');
    engine = (await import(ENGINE_URL)) as GroupSuggestionsEngineModule;
    app = buildApp();
    await app.ready();
  });

  after(async () => {
    console.log('[CLEANUP / TEARDOWN] Closing Fastify instance');
    await app.close();
  });

  test('1. Hebrew Normalization - Niqqud stripping & final letters (ך/ם/ן/ף/ץ)', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Hebrew Normalization (Niqqud & Final Letters) | ${new Date().toISOString()}`);

    const { normalizeHebrewToken } = engine;

    assert.equal(normalizeHebrewToken('  בָּצָל  '), 'בצל', 'Niqqud and surrounding spaces must be stripped');
    assert.equal(normalizeHebrewToken('עַגְבָנִיָּה'), 'עגבניה', 'Niqqud on עגבניה must be stripped');
    assert.equal(normalizeHebrewToken('דֶּרֶךְ'), 'דרכ', 'Final kaf ך must normalize to כ');
    assert.equal(normalizeHebrewToken('שׁוּם'), 'שומ', 'Final mem ם must normalize to מ');
    assert.equal(normalizeHebrewToken('לִימוֹן'), 'לימונ', 'Final nun ן must normalize to נ');
    assert.equal(normalizeHebrewToken('עוֹף'), 'עופ', 'Final pe ף must normalize to פ');
    assert.equal(normalizeHebrewToken('קָצוּץ'), 'קצוצ', 'Final tsadi ץ must normalize to צ');
    console.log('[ASSERT]: Niqqud stripping and all 5 Hebrew final letters verified');

    console.log(`[TEST END]: Hebrew Normalization (Niqqud & Final Letters) PASSED (${Date.now() - t0}ms)`);
  });

  test('2. Hebrew Normalization - Prefixes (ה/ו/ב/ל/מ/ש) vs protected culinary roots', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Hebrew Normalization (Prefixes vs Protected Roots) | ${new Date().toISOString()}`);

    const { normalizeHebrewToken } = engine;

    // Prefix stripping on non-protected words of length >= 4
    assert.equal(normalizeHebrewToken('הבצל'), 'בצל', 'Definite article ה on הבצל must strip to בצל');
    assert.equal(normalizeHebrewToken('ושוקולד'), 'שוקולד', 'Conjunction ו on ושוקולד must strip to שוקולד');
    assert.equal(normalizeHebrewToken('בגזר'), 'גזר', 'Preposition ב on בגזר must strip to גזר');
    assert.equal(normalizeHebrewToken('לעוגה'), 'עוגה', 'Preposition ל on לעוגה must strip to עוגה');
    assert.equal(normalizeHebrewToken('מלימון'), 'לימונ', 'Preposition מ on מלימון must strip to לימונ');
    assert.equal(normalizeHebrewToken('שקישוא'), 'קישוא', 'Prefix ש on שקישוא must strip to קישוא');

    // Protected culinary roots MUST NOT have their leading letter stripped
    assert.equal(normalizeHebrewToken('מלח'), 'מלח', 'Protected root מלח must not strip מ');
    assert.equal(normalizeHebrewToken('בצל'), 'בצל', 'Protected root בצל must not strip ב');
    assert.equal(normalizeHebrewToken('ביצה'), 'ביצה', 'Protected root ביצה must not strip ב');
    assert.equal(normalizeHebrewToken('שום'), 'שומ', 'Protected root שום must not strip ש');
    assert.equal(normalizeHebrewToken('מרק'), 'מרק', 'Protected root מרק must not strip מ');
    console.log('[ASSERT]: Safe prefix stripping and protected culinary roots verified');

    console.log(`[TEST END]: Hebrew Normalization (Prefixes vs Protected Roots) PASSED (${Date.now() - t0}ms)`);
  });

  test('3. Hebrew Normalization - Plurals & Latin lowercasing', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Hebrew Normalization (Plurals & Latin) | ${new Date().toISOString()}`);

    const { normalizeHebrewToken } = engine;

    assert.equal(normalizeHebrewToken('עגבניות'), 'עגבניה', 'עגבניות must normalize to עגבניה');
    assert.equal(normalizeHebrewToken('ביצים'), 'ביצה', 'ביצים must normalize to ביצה');
    assert.equal(normalizeHebrewToken('עוגיות'), 'עוגיה', 'עוגיות must normalize to עוגיה');
    assert.equal(normalizeHebrewToken('קינוחים'), 'קינוח', 'קינוחים must normalize to קינוח');
    assert.equal(normalizeHebrewToken('סלטים'), 'סלט', 'סלטים must normalize to סלט');
    assert.equal(normalizeHebrewToken('מרקים'), 'מרק', 'מרקים must normalize to מרק');
    assert.equal(normalizeHebrewToken('דגים'), 'דג', 'דגים must normalize to דג');

    // Latin lowercasing and safe plural stripping
    assert.equal(normalizeHebrewToken('  Chocolate  '), 'chocolate', 'Latin uppercase must lowercase');
    assert.equal(normalizeHebrewToken('PASTA'), 'pasta', 'Latin all-caps must lowercase');
    assert.equal(normalizeHebrewToken('Salads'), 'salad', 'Latin plural s must normalize to singular');
    assert.equal(normalizeHebrewToken('Grass'), 'grass', 'Latin words ending in ss must not strip s');
    console.log('[ASSERT]: Hebrew plurals and Latin lowercasing verified');

    console.log(`[TEST END]: Hebrew Normalization (Plurals & Latin) PASSED (${Date.now() - t0}ms)`);
  });

  test('4. Rule: Dessert (קינוחים / מתוק / עוגות) matches chocolate cake and rejects savory chicken', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Dessert Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.dessert, 'GROUP_KEYWORD_RULES must define dessert rule');

    const groups = [
      { id: 'g-dessert-1', name: 'קינוחים', subtitle: 'מתוקים ועוגות', icon: '🍰', recipeIds: [] },
      { id: 'g-dessert-2', name: 'עוגות', subtitle: 'מתוק לשבת', icon: '🎂', recipeIds: [] },
    ];

    const chocolateCake = {
      id: 'rec-choc-cake',
      title: 'עוגת שוקולד עשירה',
      ingredients: ['200 גרם שוקולד מריר', '1 כוס קמח', '1 כוס סוכר', '3 ביצים', 'תמצית וניל'],
      totalTimeMinutes: 45,
    };
    const savoryChicken = {
      id: 'rec-savory-chicken',
      title: 'חזה עוף מוקפץ בדבש ושום',
      ingredients: ['500 גרם חזה עוף', '2 כפות דבש', '3 שיני שום', 'רוטב סויה', 'בצל'],
      totalTimeMinutes: 25,
    };

    const cakeRes = suggestGroupsForRecipe(chocolateCake, groups);
    assert.ok(cakeRes.length >= 1, 'Chocolate cake must match dessert group');
    assert.ok(cakeRes.some((r: any) => r.groupId === 'g-dessert-1'), 'Dessert group g-dessert-1 must be suggested');
    assert.ok(cakeRes[0].reason.length > 0 && /[\u05D0-\u05EA]/.test(cakeRes[0].reason), 'Dessert suggestion must include Hebrew reason');

    const chickenRes = suggestGroupsForRecipe(savoryChicken, groups);
    assert.equal(chickenRes.length, 0, 'Savory chicken recipe must NEVER match dessert groups');
    console.log(`[ASSERT]: Chocolate cake matched (${cakeRes[0].score}, "${cakeRes[0].reason}"), savory chicken rejected`);

    console.log(`[TEST END]: Dessert Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('5. Rule: Quick (מהיר ליום עמוס / 20 דקות / חצי שעה) enforces time threshold strictly', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Quick Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.quick, 'GROUP_KEYWORD_RULES must define quick rule');

    const quickGroups = [
      { id: 'g-quick-20', name: 'מהיר ליום עמוס', subtitle: 'עד 20 דקות', icon: '⚡', recipeIds: [] },
      { id: 'g-quick-30', name: 'חצי שעה', subtitle: 'ארוחות מהירות', icon: '⏱️', recipeIds: [] },
    ];

    const fastRecipe = {
      id: 'rec-fast-15',
      title: 'חביתת ירק זריזה',
      ingredients: ['3 ביצים', 'פטרוזיליה', 'בצל ירוק'],
      totalTimeMinutes: 15,
    };
    const slowRecipe = {
      id: 'rec-slow-45',
      title: 'תבשיל ירקות בתנור',
      ingredients: ['בטטה', 'גזר', 'קישוא', 'שמן זית'],
      totalTimeMinutes: 45,
    };

    const fastRes = suggestGroupsForRecipe(fastRecipe, quickGroups);
    assert.equal(fastRes.length, 2, '15-min recipe must match both 20-min and 30-min quick groups');
    assert.ok(fastRes[0].reason.includes('15 דקות'), `Quick reason must cite time, got "${fastRes[0].reason}"`);

    const slowRes = suggestGroupsForRecipe(slowRecipe, quickGroups);
    assert.equal(slowRes.length, 0, '45-min recipe must NOT match 20-min or 30-min quick groups');
    console.log(`[ASSERT]: 15-min recipe matched with "${fastRes[0].reason}"; 45-min recipe strictly rejected`);

    console.log(`[TEST END]: Quick Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('6. Rule: Healthy (בריאות / אשתי היקרה + בריאות במקסימום) matches salad and rejects heavy cake', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Healthy Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.healthy, 'GROUP_KEYWORD_RULES must define healthy rule');

    const groups = [
      { id: 'g-wife-healthy', name: 'אשתי היקרה', subtitle: 'בריאות במקסימום', icon: '💚', recipeIds: [] },
    ];

    const veggieSalad = {
      id: 'rec-healthy-salad',
      title: 'סלט קינואה ואבוקדו',
      ingredients: ['קינואה', 'אבוקדו', 'מלפפון', 'עגבניות שרי', 'תרד', 'לימון'],
      totalTimeMinutes: 15,
    };
    const heavyFriedCake = {
      id: 'rec-heavy-cake',
      title: 'עוגת שוקולד ושמנת מתוקה בטיגון עמוק',
      ingredients: ['שוקולד', 'חמאה', 'שמנת מתוקה', 'סוכר', 'קמח', 'קצפת'],
      totalTimeMinutes: 50,
    };

    const saladRes = suggestGroupsForRecipe(veggieSalad, groups);
    assert.equal(saladRes.length, 1, 'Veggie salad must match healthy subtitle group');
    assert.equal(saladRes[0].groupId, 'g-wife-healthy');
    assert.ok(saladRes[0].reason.includes('קליל'), `Healthy reason must mention lightness, got "${saladRes[0].reason}"`);

    const heavyRes = suggestGroupsForRecipe(heavyFriedCake, groups);
    assert.equal(heavyRes.length, 0, 'Heavy butter/cream fried cake must NEVER match healthy group');
    console.log(`[ASSERT]: Healthy subtitle group matched salad (${saladRes[0].score}) and rejected heavy cake`);

    console.log(`[TEST END]: Healthy Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('7. Rule: Vegetarian (צמחוני) matches veggie pasta and rejects beef kebab', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Vegetarian Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.vegetarian, 'GROUP_KEYWORD_RULES must define vegetarian rule');

    const groups = [{ id: 'g-veg', name: 'צמחוני', subtitle: 'ללא בשר', icon: '🥦', recipeIds: [] }];

    const veggiePasta = {
      id: 'rec-veg-pasta',
      title: 'פסטה ירקות וגבינה',
      ingredients: ['פסטה', 'עגבניות', 'בזיליקום', 'שום', 'גבינת פרמזן'],
      totalTimeMinutes: 25,
    };
    const beefKebab = {
      id: 'rec-beef-kebab',
      title: 'קבב בקר על האש',
      ingredients: ['500 גרם בשר טחון', 'בצל', 'פטרוזיליה', 'כמון'],
      totalTimeMinutes: 30,
    };

    const vegRes = suggestGroupsForRecipe(veggiePasta, groups);
    assert.equal(vegRes.length, 1, 'Veggie pasta must match vegetarian group');
    assert.equal(vegRes[0].groupId, 'g-veg');

    const kebabRes = suggestGroupsForRecipe(beefKebab, groups);
    assert.equal(kebabRes.length, 0, 'Beef kebab must NOT match vegetarian group');
    console.log(`[ASSERT]: Veggie pasta matched vegetarian (${vegRes[0].score}); beef kebab rejected`);

    console.log(`[TEST END]: Vegetarian Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('8. Rule: Vegan (טבעוני) matches coconut-milk lentil curry and rejects omelet & cheese pasta', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Vegan Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.vegan, 'GROUP_KEYWORD_RULES must define vegan rule');

    const groups = [{ id: 'g-vegan', name: 'טבעוני', subtitle: '100% צמחי', icon: '🌱', recipeIds: [] }];

    const lentilCurry = {
      id: 'rec-lentil-curry',
      title: 'קארי עדשים בחלב קוקוס',
      ingredients: ['עדשים כתומות', 'פחית חלב קוקוס', 'עגבניות', 'בצל', 'שום', 'כמון'],
      totalTimeMinutes: 30,
    };
    const omelet = {
      id: 'rec-omelet',
      title: 'חביתת ירק',
      ingredients: ['3 ביצים', 'בצל ירוק', 'פטרוזיליה'],
      totalTimeMinutes: 10,
    };
    const cheesePasta = {
      id: 'rec-cheese-pasta',
      title: 'פסטה שמנת וגבינות',
      ingredients: ['פסטה', 'גבינת מוצרלה', 'פרמזן', 'שמנת לבישול'],
      totalTimeMinutes: 20,
    };

    const curryRes = suggestGroupsForRecipe(lentilCurry, groups);
    assert.equal(curryRes.length, 1, 'Lentil curry with plant-based coconut milk must match vegan group');
    assert.equal(curryRes[0].groupId, 'g-vegan');

    assert.equal(suggestGroupsForRecipe(omelet, groups).length, 0, 'Omelet with eggs must NOT match vegan');
    assert.equal(suggestGroupsForRecipe(cheesePasta, groups).length, 0, 'Cheese pasta must NOT match vegan');
    console.log(`[ASSERT]: Coconut-milk lentil curry matched vegan (${curryRes[0].score}); omelet & cheese pasta rejected`);

    console.log(`[TEST END]: Vegan Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('9. Rule: Meat (בשרי) matches beef dish and rejects vegan burger', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Meat Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.meat, 'GROUP_KEYWORD_RULES must define meat rule');

    const groups = [{ id: 'g-meat', name: 'בשרי', subtitle: 'בקר ועל האש', icon: '🥩', recipeIds: [] }];

    const beefStew = {
      id: 'rec-beef-stew',
      title: 'צלי בקר ביין אדום',
      ingredients: ['1 קג כתף בקר', 'בצל', 'גזר', 'שום', 'יין אדום'],
      totalTimeMinutes: 120,
    };
    const veganBurger = {
      id: 'rec-vegan-burger',
      title: 'המבורגר טבעוני מעדשים',
      ingredients: ['עדשים שחורות', 'בצל', 'שום', 'פירורי לחם'],
      totalTimeMinutes: 30,
    };

    const meatRes = suggestGroupsForRecipe(beefStew, groups);
    assert.equal(meatRes.length, 1, 'Beef stew must match meat group');
    assert.equal(meatRes[0].groupId, 'g-meat');

    assert.equal(suggestGroupsForRecipe(veganBurger, groups).length, 0, 'Vegan lentil burger must NOT match meat group');
    console.log(`[ASSERT]: Beef stew matched meat (${meatRes[0].score}); vegan burger rejected`);

    console.log(`[TEST END]: Meat Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('10. Rule: Chicken (עוף) matches chicken schnitzel and rejects tofu schnitzel', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Chicken Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.chicken, 'GROUP_KEYWORD_RULES must define chicken rule');

    const groups = [{ id: 'g-chicken', name: 'עוף', subtitle: 'פרגיות ושניצל', icon: '🍗', recipeIds: [] }];

    const chickenSchnitzel = {
      id: 'rec-chicken-schnitzel',
      title: 'שניצל עוף פריך',
      ingredients: ['500 גרם חזה עוף', '2 ביצים', 'פירורי לחם', 'שמן'],
      totalTimeMinutes: 25,
    };
    const tofuSchnitzel = {
      id: 'rec-tofu-schnitzel',
      title: 'שניצל טופו בתנור',
      ingredients: ['300 גרם טופו', 'פירורי לחם', 'שמן זית', 'פפריקה'],
      totalTimeMinutes: 25,
    };

    const res = suggestGroupsForRecipe(chickenSchnitzel, groups);
    assert.equal(res.length, 1, 'Chicken schnitzel must match chicken group');
    assert.equal(res[0].groupId, 'g-chicken');
    assert.equal(suggestGroupsForRecipe(tofuSchnitzel, groups).length, 0, 'Tofu schnitzel must NOT match chicken group');
    console.log(`[ASSERT]: Chicken schnitzel matched (${res[0].score}); tofu schnitzel rejected`);

    console.log(`[TEST END]: Chicken Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('11. Rule: Fish (דגים) matches baked salmon and rejects beef dish', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Fish Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.fish, 'GROUP_KEYWORD_RULES must define fish rule');

    const groups = [{ id: 'g-fish', name: 'דגים', subtitle: 'סלמון ודגי ים', icon: '🐟', recipeIds: [] }];

    const salmon = {
      id: 'rec-salmon',
      title: 'סלמון בתנור עם לימון ועשבי תיבול',
      ingredients: ['פילה סלמון', 'לימון', 'שום', 'שמן זית', 'שמיר'],
      totalTimeMinutes: 25,
    };
    const steak = {
      id: 'rec-steak',
      title: 'סטייק אנטריקוט',
      ingredients: ['אנטריקוט', 'שום', 'רוזמרין'],
      totalTimeMinutes: 15,
    };

    const res = suggestGroupsForRecipe(salmon, groups);
    assert.equal(res.length, 1, 'Baked salmon must match fish group');
    assert.equal(res[0].groupId, 'g-fish');
    assert.equal(suggestGroupsForRecipe(steak, groups).length, 0, 'Beef steak must NOT match fish group');
    console.log(`[ASSERT]: Salmon matched fish (${res[0].score}); steak rejected`);

    console.log(`[TEST END]: Fish Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('12. Rule: Pasta (פסטה) matches spaghetti dish and rejects soup', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Pasta Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.pasta, 'GROUP_KEYWORD_RULES must define pasta rule');

    const groups = [{ id: 'g-pasta', name: 'פסטה', subtitle: 'אוכל איטלקי', icon: '🍝', recipeIds: [] }];

    const spaghetti = {
      id: 'rec-spaghetti',
      title: 'ספגטי ברוטב עגבניות ובזיליקום',
      ingredients: ['500 גרם ספגטי', 'עגבניות מרוסקות', 'שום', 'בזיליקום'],
      totalTimeMinutes: 25,
    };
    const soup = {
      id: 'rec-tomato-soup',
      title: 'מרק עגבניות',
      ingredients: ['עגבניות', 'בצל', 'שום', 'ציר ירקות'],
      totalTimeMinutes: 35,
    };

    const res = suggestGroupsForRecipe(spaghetti, groups);
    assert.equal(res.length, 1, 'Spaghetti must match pasta group');
    assert.equal(res[0].groupId, 'g-pasta');
    assert.equal(suggestGroupsForRecipe(soup, groups).length, 0, 'Tomato soup must NOT match pasta group');
    console.log(`[ASSERT]: Spaghetti matched pasta (${res[0].score}); tomato soup rejected`);

    console.log(`[TEST END]: Pasta Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('13. Rule: Salads (סלטים) matches fresh salad and rejects soup', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Salads Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.salads, 'GROUP_KEYWORD_RULES must define salads rule');

    const groups = [{ id: 'g-salads', name: 'סלטים', subtitle: 'רעננים לכל ארוחה', icon: '🥗', recipeIds: [] }];

    const greekSalad = {
      id: 'rec-greek-salad',
      title: 'סלט יווני קלאסי',
      ingredients: ['עגבניות', 'מלפפון', 'בצל סגול', 'גבינת פטה', 'שמן זית', 'לימון'],
      totalTimeMinutes: 10,
    };
    const soup = {
      id: 'rec-veg-soup',
      title: 'מרק ירקות חם',
      ingredients: ['גזר', 'קישוא', 'סלרי', 'בצל', 'שום'],
      totalTimeMinutes: 40,
    };

    const res = suggestGroupsForRecipe(greekSalad, groups);
    assert.equal(res.length, 1, 'Greek salad must match salads group');
    assert.equal(res[0].groupId, 'g-salads');
    assert.equal(suggestGroupsForRecipe(soup, groups).length, 0, 'Vegetable soup must NOT match salads group');
    console.log(`[ASSERT]: Greek salad matched salads (${res[0].score}); vegetable soup rejected`);

    console.log(`[TEST END]: Salads Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('14. Rule: Soups (מרקים) matches lentil soup and rejects salad', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Soups Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.soups, 'GROUP_KEYWORD_RULES must define soups rule');

    const groups = [{ id: 'g-soups', name: 'מרקים', subtitle: 'מחממים לחורף', icon: '🍲', recipeIds: [] }];

    const lentilSoup = {
      id: 'rec-lentil-soup',
      title: 'מרק עדשים כתומות',
      ingredients: ['עדשים כתומות', 'גזר', 'בצל', 'כמון', 'מים'],
      totalTimeMinutes: 40,
    };
    const salad = {
      id: 'rec-fresh-salad',
      title: 'סלט חסה ואגוזים',
      ingredients: ['חסה', 'אגוזי מלך', 'חמוציות', 'ויניגרט'],
      totalTimeMinutes: 10,
    };

    const res = suggestGroupsForRecipe(lentilSoup, groups);
    assert.equal(res.length, 1, 'Lentil soup must match soups group');
    assert.equal(res[0].groupId, 'g-soups');
    assert.equal(suggestGroupsForRecipe(salad, groups).length, 0, 'Fresh salad must NOT match soups group');
    console.log(`[ASSERT]: Lentil soup matched soups (${res[0].score}); salad rejected`);

    console.log(`[TEST END]: Soups Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('15. Rule: Baking (אפייה) matches yeast challah and rejects fresh salad', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Baking Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.baking, 'GROUP_KEYWORD_RULES must define baking rule');

    const groups = [{ id: 'g-baking', name: 'אפייה', subtitle: 'לחמים ומאפים', icon: '🥖', recipeIds: [] }];

    const challah = {
      id: 'rec-challah',
      title: 'חלה לשבת מבצק שמרים',
      ingredients: ['1 קג קמח', '2 כפות שמרים יבשים', 'סוכר', 'שמן', 'מים'],
      totalTimeMinutes: 90,
    };
    const salad = {
      id: 'rec-cucumber-salad',
      title: 'סלט מלפפונים ושמיר',
      ingredients: ['מלפפון', 'שמיר', 'לימון', 'שמן זית'],
      totalTimeMinutes: 10,
    };

    const res = suggestGroupsForRecipe(challah, groups);
    assert.equal(res.length, 1, 'Yeast challah must match baking group');
    assert.equal(res[0].groupId, 'g-baking');
    assert.equal(suggestGroupsForRecipe(salad, groups).length, 0, 'Cucumber salad must NOT match baking group');
    console.log(`[ASSERT]: Yeast challah matched baking (${res[0].score}); cucumber salad rejected`);

    console.log(`[TEST END]: Baking Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('16. Rule: Shabbat (ארוחות שישי) matches festive challah/cholent and rejects quick toast', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Shabbat Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.shabbat, 'GROUP_KEYWORD_RULES must define shabbat rule');

    const groups = [{ id: 'g-shabbat', name: 'ארוחות שישי', subtitle: 'שבת וחגים', icon: '🕯️', recipeIds: [] }];

    const cholent = {
      id: 'rec-cholent',
      title: 'חמין שבת קלאסי',
      ingredients: ['בשר אסאדו', 'שעועית', 'גריסים', 'תפוחי אדמה', 'בצל'],
      totalTimeMinutes: 240,
    };
    const quickToast = {
      id: 'rec-quick-toast',
      title: 'טוסט אבוקדו בוקר',
      ingredients: ['פרוסת לחם', 'אבוקדו', 'לימון'],
      totalTimeMinutes: 5,
    };

    const res = suggestGroupsForRecipe(cholent, groups);
    assert.equal(res.length, 1, 'Shabbat cholent must match ארוחות שישי group');
    assert.equal(res[0].groupId, 'g-shabbat');
    assert.equal(suggestGroupsForRecipe(quickToast, groups).length, 0, 'Quick toast must NOT match ארוחות שישי');
    console.log(`[ASSERT]: Cholent matched Shabbat (${res[0].score}); quick toast rejected`);

    console.log(`[TEST END]: Shabbat Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('17. Rule: Kids (ילדים) matches pancakes and rejects spicy fish stew', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Kids Rule | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, GROUP_KEYWORD_RULES } = engine;
    assert.ok(GROUP_KEYWORD_RULES.kids, 'GROUP_KEYWORD_RULES must define kids rule');

    const groups = [{ id: 'g-kids', name: 'ילדים', subtitle: 'לכל המשפחה', icon: '🧒', recipeIds: [] }];

    const pancakes = {
      id: 'rec-pancakes',
      title: 'פנקייק אוורירי לארוחת בוקר',
      ingredients: ['1 כוס קמח', '1 כוס חלב', 'ביצה', 'סוכר', 'אבקת אפייה'],
      totalTimeMinutes: 15,
    };
    const spicyFish = {
      id: 'rec-spicy-fish',
      title: 'חריימה חריף אש',
      ingredients: ['דג בורי', 'פלפל חריף', 'שום', 'כמון', 'רסק עגבניות'],
      totalTimeMinutes: 45,
    };

    const res = suggestGroupsForRecipe(pancakes, groups);
    assert.equal(res.length, 1, 'Pancakes must match kids group');
    assert.equal(res[0].groupId, 'g-kids');
    assert.equal(suggestGroupsForRecipe(spicyFish, groups).length, 0, 'Spicy chraime must NOT match kids group');
    console.log(`[ASSERT]: Pancakes matched kids (${res[0].score}); spicy fish rejected`);

    console.log(`[TEST END]: Kids Rule PASSED (${Date.now() - t0}ms)`);
  });

  test('18. Free-form group ("מועדפי המשפחה" / "אורחים") falls back to Jaccard similarity + prep-time proximity', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Free-Form Group Similarity + Time Proximity Fallback | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe } = engine;

    const existingRecipes = [
      {
        id: 'fav-1',
        title: 'שקשוקה קלאסית',
        ingredients: ['עגבניות', 'פלפל אדום', 'שום', 'בצל', 'ביצים', 'פפריקה', 'כמון'],
        totalTimeMinutes: 25,
      },
      {
        id: 'fav-2',
        title: 'שקשוקה פיקנטית במחבת',
        ingredients: ['עגבניות', 'פלפל אדום', 'שום', 'בצל', 'ביצים', 'פפריקה'],
        totalTimeMinutes: 30,
      },
    ];

    const groups = [
      { id: 'g-family-fav', name: 'מועדפי המשפחה', subtitle: 'מתכונים אהובים', icon: '❤️', recipeIds: ['fav-1', 'fav-2'] },
      { id: 'g-guests', name: 'אורחים', subtitle: 'מיוחד', icon: '🥂', recipeIds: [] },
    ];

    const candidate = {
      id: 'rec-new-shakshuka',
      title: 'שקשוקה ביתית',
      ingredients: ['עגבניות', 'פלפל אדום', 'שום', 'בצל', 'ביצים', 'פפריקה'],
      totalTimeMinutes: 25,
    };

    const res = suggestGroupsForRecipe(candidate, groups, existingRecipes);
    assert.equal(res.length, 1, 'Candidate similar to existing recipes must match free-form group');
    assert.equal(res[0].groupId, 'g-family-fav');
    assert.ok(
      res[0].reason.includes('דומה למתכונים שכבר בקבוצה'),
      `Free-form fallback reason must explain similarity, got "${res[0].reason}"`
    );
    console.log(`[ASSERT]: Free-form group matched via Jaccard + time proximity (${res[0].score}, "${res[0].reason}")`);

    console.log(`[TEST END]: Free-Form Group Similarity Fallback PASSED (${Date.now() - t0}ms)`);
  });

  test('19. Confidence threshold: recipe with no matching group yields []', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Confidence Threshold Empty Result | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe } = engine;

    const groups = [
      { id: 'g-dessert', name: 'קינוחים', subtitle: '', icon: '🍰', recipeIds: [] },
      { id: 'g-fish', name: 'דגים', subtitle: '', icon: '🐟', recipeIds: [] },
      { id: 'g-quick', name: 'מהיר 15 דקות', subtitle: '', icon: '⚡', recipeIds: [] },
    ];

    const unrelatedRecipe = {
      id: 'rec-unrelated',
      title: 'אורז לבן מאודה',
      ingredients: ['אורז בסמטי', 'מים', 'מלח'],
      totalTimeMinutes: 40,
    };

    const res = suggestGroupsForRecipe(unrelatedRecipe, groups);
    assert.deepEqual(res, [], 'Recipe matching no group above threshold must return []');
    console.log('[ASSERT]: Unrelated recipe returned []');

    console.log(`[TEST END]: Confidence Threshold Empty Result PASSED (${Date.now() - t0}ms)`);
  });

  test('20. Dismissals (dismissedPairs): "recId::groupId" is never suggested again', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Dismissed Pairs Suppression | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe } = engine;

    const groups = [{ id: 'g-dessert', name: 'קינוחים', subtitle: '', icon: '🍰', recipeIds: [] }];
    const cake = {
      id: 'rec-dismiss-1',
      title: 'עוגת שוקולד',
      ingredients: ['שוקולד', 'קמח', 'סוכר', 'ביצים', 'וניל'],
      totalTimeMinutes: 40,
    };

    const beforeDismiss = suggestGroupsForRecipe(cake, groups);
    assert.equal(beforeDismiss.length, 1, 'Cake must match dessert group before dismissal');

    const afterDismissArray = suggestGroupsForRecipe(cake, groups, [], {
      dismissedPairs: ['rec-dismiss-1::g-dessert'],
    });
    assert.equal(afterDismissArray.length, 0, 'Dismissed pair in array must NEVER be suggested again');

    const afterDismissSet = suggestGroupsForRecipe(cake, groups, [], {
      dismissedPairs: new Set(['rec-dismiss-1::g-dessert']),
    });
    assert.equal(afterDismissSet.length, 0, 'Dismissed pair in Set must NEVER be suggested again');
    console.log('[ASSERT]: Dismissed pair suppressed for both Array and Set formats');

    console.log(`[TEST END]: Dismissed Pairs Suppression PASSED (${Date.now() - t0}ms)`);
  });

  test('21. Moved-out negative signals (movedOutSignals) lower group score for similar recipes', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Moved-Out Negative Signals Penalty | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe } = engine;

    const groups = [{ id: 'g-dessert', name: 'קינוחים', subtitle: '', icon: '🍰', recipeIds: [] }];
    const cake = {
      id: 'rec-moved-test',
      title: 'עוגת שוקולד ווניל',
      ingredients: ['שוקולד מריר', 'קקאו', 'וניל', 'קמח', 'סוכר'],
      totalTimeMinutes: 35,
    };

    const baseline = suggestGroupsForRecipe(cake, groups);
    assert.equal(baseline.length, 1, 'Baseline dessert recipe must match');

    const onePenalty = suggestGroupsForRecipe(cake, groups, [], {
      movedOutSignals: { 'g-dessert': ['שוקולד'] },
    });
    assert.equal(onePenalty.length, 1, 'Single moved-out token should lower score while keeping high-match suggestion');
    assert.ok(
      onePenalty[0].score < baseline[0].score,
      `Moved-out signal must lower score: expected ${onePenalty[0].score} < ${baseline[0].score}`
    );

    const heavyPenalty = suggestGroupsForRecipe(cake, groups, [], {
      movedOutSignals: { 'g-dessert': ['שוקולד', 'קקאו', 'וניל'] },
    });
    assert.equal(heavyPenalty.length, 0, 'Multiple moved-out token hits must push score below threshold');
    console.log(
      `[ASSERT]: Score dropped from ${baseline[0].score} -> ${onePenalty[0].score} (1 hit) -> suppressed (3 hits)`
    );

    console.log(`[TEST END]: Moved-Out Negative Signals Penalty PASSED (${Date.now() - t0}ms)`);
  });

  test('22. Already-assigned group & __uncategorized__ are never suggested', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Assigned Group & __uncategorized__ Exclusion | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe } = engine;

    const groups = [
      { id: '__uncategorized__', name: 'ללא קבוצה', scope: 'uncategorized', icon: '📂', recipeIds: [] },
      { id: 'g-pasta', name: 'פסטה', subtitle: '', icon: '🍝', recipeIds: ['rec-assigned'] },
      { id: 'g-veg', name: 'צמחוני', subtitle: '', icon: '🥦', recipeIds: [] },
    ];

    const recipe = {
      id: 'rec-assigned',
      title: 'פסטה עגבניות ובזיליקום',
      ingredients: ['פסטה', 'עגבניות', 'בזיליקום', 'שום'],
      totalTimeMinutes: 20,
      collectionIds: ['g-pasta'],
    };

    const res = suggestGroupsForRecipe(recipe, groups);
    const ids = res.map((s) => s.groupId);
    assert.ok(!ids.includes('__uncategorized__'), '__uncategorized__ must NEVER be suggested');
    assert.ok(!ids.includes('g-pasta'), 'Already-assigned group g-pasta must NEVER be suggested');
    assert.ok(ids.includes('g-veg'), 'Unassigned matching group g-veg should still be suggested');

    const resViaContext = suggestGroupsForRecipe(
      { ...recipe, id: 'rec-ctx-assigned', collectionIds: [] },
      groups,
      [],
      { alreadyAssignedGroupIds: ['g-veg', 'g-pasta'] }
    );
    assert.equal(resViaContext.length, 0, 'Groups in context.alreadyAssignedGroupIds must be excluded');
    console.log('[ASSERT]: __uncategorized__ and already-assigned groups excluded cleanly');

    console.log(`[TEST END]: Assigned Group & __uncategorized__ Exclusion PASSED (${Date.now() - t0}ms)`);
  });

  test('23. Recipe fitting multiple groups returns up to maxSuggestions = 2 ranked by score', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Multi-Group Cap (maxSuggestions = 2) & Ranking | ${new Date().toISOString()}`);

    const { suggestGroupsForRecipe, SUGGESTION_CONFIG } = engine;
    assert.equal(SUGGESTION_CONFIG.maxSuggestions, 2, 'SUGGESTION_CONFIG.maxSuggestions must be 2');

    const groups = [
      { id: 'g-quick', name: 'מהיר 20 דקות', subtitle: '', icon: '⚡', recipeIds: [] },
      { id: 'g-salads', name: 'סלטים', subtitle: '', icon: '🥗', recipeIds: [] },
      { id: 'g-vegan', name: 'טבעוני', subtitle: '', icon: '🌱', recipeIds: [] },
      { id: 'g-healthy', name: 'בריאות', subtitle: '', icon: '💚', recipeIds: [] },
    ];

    const superSalad = {
      id: 'rec-super-salad',
      title: 'סלט ירקות רענן ומהיר',
      ingredients: ['עגבניות', 'מלפפון', 'חסה', 'אבוקדו', 'לימון', 'שמן זית'],
      totalTimeMinutes: 10,
    };

    const res = suggestGroupsForRecipe(superSalad, groups);
    assert.equal(res.length, 2, 'Result must be capped at maxSuggestions = 2');
    assert.ok(res[0].score >= res[1].score, 'Suggestions must be sorted descending by score');
    console.log(`[ASSERT]: Returned top 2 ranked suggestions: ${res.map((r) => `${r.groupId}(${r.score})`).join(', ')}`);

    console.log(`[TEST END]: Multi-Group Cap & Ranking PASSED (${Date.now() - t0}ms)`);
  });

  test('24. Memoizer (createSuggestionMemoizer): cache hits, single-recipe invalidation & bulk plan', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Memoizer Cache, Invalidation & Bulk Plan | ${new Date().toISOString()}`);

    const { createSuggestionMemoizer } = engine;
    const memo = createSuggestionMemoizer();

    const groups = [
      { id: 'g-dessert', name: 'קינוחים', subtitle: '', icon: '🍰', recipeIds: ['r-already'] },
      { id: 'g-soups', name: 'מרקים', subtitle: '', icon: '🍲', recipeIds: [] },
    ];

    const recipes = [
      { id: 'r-already', title: 'עוגת שוקולד', ingredients: ['שוקולד', 'קמח', 'סוכר'], totalTimeMinutes: 40 },
      { id: 'r-soup', title: 'מרק עדשים', ingredients: ['עדשים', 'גזר', 'בצל'], totalTimeMinutes: 35 },
      { id: 'r-mutable', title: 'אורז לבן', ingredients: ['אורז', 'מים'], totalTimeMinutes: 30 },
    ];

    const plan1 = memo.getBulkPlan(recipes, groups);
    assert.equal(plan1.length, 1, 'Bulk plan must only include unassigned matching recipes');
    assert.equal(plan1[0].recipe.id, 'r-soup');
    assert.equal(plan1[0].suggestion.groupId, 'g-soups');
    assert.equal(plan1[0].preChecked, true, 'High-confidence suggestion must be preChecked = true');

    // Warm cache returns identical reference for same recipe
    const cached1 = memo.getSuggestions(recipes[1], groups, recipes);
    const cached2 = memo.getSuggestions(recipes[1], groups, recipes);
    assert.strictEqual(cached1, cached2, 'Memoizer must return cached suggestion array reference on warm hit');

    // Mutate r-mutable into a chocolate cake and invalidate only that recipe
    recipes[2] = {
      id: 'r-mutable',
      title: 'עוגת שוקולד חמה',
      ingredients: ['שוקולד מריר', 'קמח', 'סוכר', 'וניל'],
      totalTimeMinutes: 30,
    };
    memo.invalidateRecipe('r-mutable');
    const updatedRes = memo.getSuggestions(recipes[2], groups, recipes);
    assert.equal(updatedRes.length, 1, 'Invalidated recipe must recompute and match dessert group');
    assert.equal(updatedRes[0].groupId, 'g-dessert');

    memo.clear();
    const afterClear = memo.getSuggestions(recipes[1], groups, recipes);
    assert.notStrictEqual(afterClear, cached1, 'clear() must evict cached references');
    console.log('[ASSERT]: Memoizer cache hit, invalidateRecipe, getBulkPlan, and clear() verified');

    console.log(`[TEST END]: Memoizer Cache, Invalidation & Bulk Plan PASSED (${Date.now() - t0}ms)`);
  });

  test('25. Performance Benchmark: 350 recipes getBulkPlan cold < 300ms, warm < 30ms, single invalidation < 20ms', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: 350-Recipe Performance Benchmark | ${new Date().toISOString()}`);

    const { createSuggestionMemoizer } = engine;
    const memo = createSuggestionMemoizer();

    const groups = [
      { id: 'g-dessert', name: 'קינוחים', subtitle: 'מתוקים', icon: '🍰', recipeIds: [] as string[] },
      { id: 'g-quick', name: 'מהיר 20 דקות', subtitle: '', icon: '⚡', recipeIds: [] as string[] },
      { id: 'g-healthy', name: 'בריאות', subtitle: 'קליל', icon: '💚', recipeIds: [] as string[] },
      { id: 'g-pasta', name: 'פסטה', subtitle: '', icon: '🍝', recipeIds: [] as string[] },
      { id: 'g-soups', name: 'מרקים', subtitle: '', icon: '🍲', recipeIds: [] as string[] },
      { id: 'g-chicken', name: 'עוף', subtitle: '', icon: '🍗', recipeIds: [] as string[] },
      { id: 'g-fish', name: 'דגים', subtitle: '', icon: '🐟', recipeIds: [] as string[] },
      { id: 'g-favs', name: 'מועדפי המשפחה', subtitle: '', icon: '❤️', recipeIds: [] as string[] },
    ];

    const templates = [
      { title: 'עוגת שוקולד', ingredients: ['שוקולד', 'קמח', 'סוכר', 'ביצים', 'וניל'], time: 45 },
      { title: 'פסטה עגבניות', ingredients: ['פסטה', 'עגבניות', 'שום', 'בזיליקום', 'שמן זית'], time: 18 },
      { title: 'מרק עדשים', ingredients: ['עדשים', 'גזר', 'בצל', 'שום', 'כמון'], time: 40 },
      { title: 'חזה עוף מוקפץ', ingredients: ['חזה עוף', 'ברוקולי', 'גזר', 'שום', 'סויה'], time: 20 },
      { title: 'סלמון בתנור', ingredients: ['סלמון', 'לימון', 'שום', 'שמן זית', 'שמיר'], time: 25 },
      { title: 'סלט קינואה', ingredients: ['קינואה', 'אבוקדו', 'מלפפון', 'עגבניות', 'לימון'], time: 15 },
    ];

    const recipes = Array.from({ length: 350 }, (_, i) => {
      const tpl = templates[i % templates.length];
      return {
        id: `bench-rec-${i}`,
        title: `${tpl.title} ${i}`,
        ingredients: tpl.ingredients,
        totalTimeMinutes: tpl.time,
      };
    });

    // Seed 5 members in free-form group to exercise Jaccard similarity in benchmark
    groups[7].recipeIds = ['bench-rec-0', 'bench-rec-1', 'bench-rec-2', 'bench-rec-3', 'bench-rec-4'];

    const coldStart = performance.now();
    const coldPlan = memo.getBulkPlan(recipes, groups);
    const coldMs = performance.now() - coldStart;

    const warmStart = performance.now();
    const warmPlan = memo.getBulkPlan(recipes, groups);
    const warmMs = performance.now() - warmStart;

    const invStart = performance.now();
    memo.invalidateRecipe('bench-rec-100');
    const singleRes = memo.getSuggestions(recipes[100], groups, recipes);
    const invMs = performance.now() - invStart;

    console.log(
      `[ASSERT]: 350 recipes -> cold=${coldMs.toFixed(2)}ms (${coldPlan.length} planned), warm=${warmMs.toFixed(2)}ms, singleInvalidation=${invMs.toFixed(2)}ms`
    );
    assert.ok(coldPlan.length > 200, 'Bulk plan should produce suggestions for unassigned benchmark recipes');
    assert.equal(warmPlan.length, coldPlan.length, 'Warm plan must match cold plan count');
    assert.ok(singleRes.length > 0, 'Single invalidated recipe must recompute cleanly');
    assert.ok(coldMs < 300, `Cold 350-recipe getBulkPlan must finish in < 300ms, got ${coldMs.toFixed(2)}ms`);
    assert.ok(warmMs < 30, `Warm 350-recipe getBulkPlan must finish in < 30ms, got ${warmMs.toFixed(2)}ms`);
    assert.ok(invMs < 20, `Single-recipe invalidation + recompute must finish in < 20ms, got ${invMs.toFixed(2)}ms`);

    console.log(`[TEST END]: 350-Recipe Performance Benchmark PASSED (${Date.now() - t0}ms)`);
  });

  test('26. Cloud Preferences API: PUT /api/v1/user/preferences persists suggestion prefs & preserves viewMode', async () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Cloud Preferences API Persistence | ${new Date().toISOString()}`);

    const guestRes = await app.inject({ method: 'POST', url: '/api/v1/auth/guest', payload: {} });
    assert.equal(guestRes.statusCode, 200, 'POST /api/v1/auth/guest must return 200');
    const { token } = JSON.parse(guestRes.body);
    assert.ok(token, 'Guest auth must issue a Bearer token');

    // Step 1: Set viewMode first
    const setViewRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/user/preferences',
      headers: { Authorization: `Bearer ${token}` },
      payload: { viewMode: 'collections' },
    });
    assert.equal(setViewRes.statusCode, 200, 'Initial PUT /api/v1/user/preferences must return 200');

    // Step 2: Update smart group suggestion preferences without sending viewMode
    const setSugRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/user/preferences',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        autoGroupSuggestionsEnabled: false,
        dismissedGroupSuggestions: ['r1::g1'],
        movedOutGroupSignals: { g1: ['שוקולד'] },
      },
    });
    assert.equal(setSugRes.statusCode, 200, 'Suggestion prefs PUT /api/v1/user/preferences must return 200');

    // Step 3: Verify GET /api/v1/user/collections returns all persisted preferences intact AND preserves viewMode
    const getRes = await app.inject({
      method: 'GET',
      url: '/api/v1/user/collections',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(getRes.statusCode, 200, 'GET /api/v1/user/collections must return 200');
    const body = JSON.parse(getRes.body);
    assert.equal(body.preferences.viewMode, 'collections', 'Existing viewMode must be preserved across partial updates');
    assert.equal(body.preferences.autoGroupSuggestionsEnabled, false, 'autoGroupSuggestionsEnabled must persist as false');
    assert.deepEqual(body.preferences.dismissedGroupSuggestions, ['r1::g1'], 'dismissedGroupSuggestions must persist');
    assert.deepEqual(body.preferences.movedOutGroupSignals, { g1: ['שוקולד'] }, 'movedOutGroupSignals must persist');
    console.log('[ASSERT]: Cloud preferences persisted intact and preserved viewMode="collections"');

    console.log(`[TEST END]: Cloud Preferences API Persistence PASSED (${Date.now() - t0}ms)`);
  });

  test('27. Static JS Serving: /group-suggestions-engine.js, /group-suggestions-sheet.js, /organize-book-ui.js', async () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Static JS Serving Check | ${new Date().toISOString()}`);

    const urls = [
      '/group-suggestions-engine.js',
      '/group-suggestions-sheet.js',
      '/organize-book-ui.js',
    ];

    for (const url of urls) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, `GET ${url} must return HTTP 200`);
      const ct = String(res.headers['content-type'] || '').toLowerCase();
      assert.ok(ct.includes('javascript'), `GET ${url} must serve javascript content-type, got "${ct}"`);
      console.log(`[ASSERT]: GET ${url} -> 200 (${ct})`);
    }

    console.log(`[TEST END]: Static JS Serving Check PASSED (${Date.now() - t0}ms)`);
  });

  test('28. Integration & Version Guards: v2.4.1 (Build 60) across app.html, sw.js, and admin.html', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Integration & Version v2.4.1 (Build 60) Guards | ${new Date().toISOString()}`);

    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    const swJs = fs.readFileSync(SW_JS_PATH, 'utf8');
    const adminHtml = fs.readFileSync(ADMIN_HTML_PATH, 'utf8');

    const requiredAppTokens = [
      'id="auto-group-suggestions-toggle"',
      'id="organize-book-entry-banner"',
      'id="panel-organize-book"',
      'maybePromptGroupSuggestionAfterSave',
      'maybePromptCarouselSuggestionsSummary',
      'applyBulkGroupAssignments',
      'v2.4.1 (Build 60)',
    ];

    for (const token of requiredAppTokens) {
      assert.ok(appHtml.includes(token), `public/app.html must include "${token}"`);
    }
    assert.ok(swJs.includes('v2.4.1 (Build 60)'), 'public/sw.js must contain v2.4.1 (Build 60)');
    assert.ok(adminHtml.includes('v2.4.1 (Build 60)'), 'public/admin.html must contain v2.4.1 (Build 60)');
    console.log('[ASSERT]: All v2.4.1 (Build 60) UI hooks and version markers verified across app.html, sw.js, and admin.html');

    console.log(`[TEST END]: Integration & Version v2.4.1 (Build 60) Guards PASSED (${Date.now() - t0}ms)`);
  });
});
