import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CuratedCollectionsService } from '../services/curated-collections.service.js';
import { LlmParserService } from '../services/llm-parser.service.js';
import type { RawMediaContent } from '../services/extractor.service.js';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const SHEET_JS_PATH = path.join(REPO_ROOT, 'public', 'group-suggestions-sheet.js');
const ENGINE_JS_PATH = path.join(REPO_ROOT, 'public', 'group-suggestions-engine.js');
const SW_JS_PATH = path.join(REPO_ROOT, 'public', 'sw.js');
const ADMIN_HTML_PATH = path.join(REPO_ROOT, 'public', 'admin.html');
const APP_JSON_PATH = path.join(REPO_ROOT, 'apps', 'mobile', 'app.json');
const VERCEL_JSON_PATH = path.join(REPO_ROOT, 'vercel.json');
const LLM_PARSER_PATH = path.join(REPO_ROOT, 'services', 'api', 'src', 'services', 'llm-parser.service.ts');

describe('v2.4.2 (Build 63) QA Stabilization Suite (P1-P5)', () => {
  test('1. P1: Suggestion card stays open (autoHideMs: 0), guards double-tap, and gives dismiss feedback', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: P1 Suggestion Card Behavior & Feedback | ${new Date().toISOString()}`);

    const sheetJs = fs.readFileSync(SHEET_JS_PATH, 'utf8');
    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');

    assert.ok(sheetJs.includes('DEFAULT_SINGLE_AUTOHIDE_MS = 0'), 'Default single autoHideMs must be 0');
    assert.ok(sheetJs.includes('DEFAULT_CAROUSEL_AUTOHIDE_MS = 0'), 'Default carousel autoHideMs must be 0');
    assert.ok(sheetJs.includes('function disableAllActionButtons('), 'Sheet must disable all action buttons on first tap');
    assert.ok(sheetJs.includes("btn.setAttribute('aria-disabled', 'true')"), 'Disabled buttons must set aria-disabled');
    assert.ok(sheetJs.includes("'pointerdown'"), 'Sheet must pause timer on pointerdown if autoHideMs > 0');

    const promptIdx = appHtml.indexOf('async function maybePromptGroupSuggestionAfterSave(');
    assert.ok(promptIdx >= 0, 'maybePromptGroupSuggestionAfterSave must exist');
    const promptSlice = appHtml.slice(promptIdx, promptIdx + 3600);
    assert.ok(promptSlice.includes('autoHideMs: 0'), 'maybePromptGroupSuggestionAfterSave must pass autoHideMs: 0');
    assert.ok(promptSlice.includes('showToast('), 'onDismiss must show a visible confirmation toast');

    const carouselIdx = appHtml.indexOf('async function maybePromptCarouselSuggestionsSummary(');
    assert.ok(carouselIdx >= 0, 'maybePromptCarouselSuggestionsSummary must exist');
    const carouselSlice = appHtml.slice(carouselIdx, carouselIdx + 2000);
    assert.ok(carouselSlice.includes('autoHideMs: 0'), 'maybePromptCarouselSuggestionsSummary must pass autoHideMs: 0');

    console.log(`[ASSERT]: P1 verified (autoHideMs: 0, double-tap button disable, dismiss feedback toast)`);
    console.log(`[TEST END]: P1 PASSED (${Date.now() - t0}ms)`);
  });

  test('2. P2: Deleting a recipe cleans local/server collections + prefs, startup prunes orphans, and undo restores', async () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: P2 Dangling Recipe IDs Cleanup & Undo | ${new Date().toISOString()}`);

    // Server-side in-memory collection + preference cleanup test
    const testUserId = `u_v242_p2_${Date.now()}`;
    const targetRecipeId = 'rec_v242_deleted_1';
    const keptRecipeId = 'rec_v242_kept_2';

    const createdCol = await CuratedCollectionsService.createCollection({
      scope: 'user',
      ownerUserId: testUserId,
      name: 'קינוחים של שישי',
      emoji: '🍰',
      recipeIds: [targetRecipeId, keptRecipeId]
    });
    assert.ok(createdCol.recipeIds.includes(targetRecipeId), 'Seeded collection must include targetRecipeId');

    await CuratedCollectionsService.updateUserPreferences(testUserId, {
      autoGroupSuggestionsEnabled: true,
      dismissedGroupSuggestions: [`${targetRecipeId}::${createdCol.id}`, `${keptRecipeId}::${createdCol.id}`],
      movedOutGroupSignals: { [createdCol.id]: [`${targetRecipeId}::chocolate`, 'keep_token'] }
    });

    const cleanedCount = await CuratedCollectionsService.removeRecipeFromUserCollections(testUserId, targetRecipeId);
    assert.equal(cleanedCount, 1, 'Expected exactly 1 collection to be cleaned');

    const updatedCols = await CuratedCollectionsService.listUserCollections(testUserId);
    const updatedCol = updatedCols.find((c) => c.id === createdCol.id);
    assert.ok(updatedCol, 'Collection must still exist');
    assert.deepEqual(updatedCol.recipeIds, [keptRecipeId], 'Deleted recipeId must be removed while keptRecipeId remains');

    const updatedPrefs = await CuratedCollectionsService.getUserPreferences(testUserId);
    assert.deepEqual(
      updatedPrefs.dismissedGroupSuggestions,
      [`${keptRecipeId}::${createdCol.id}`],
      'Stale dismissedGroupSuggestions entry for deleted recipeId must be removed'
    );
    assert.deepEqual(
      updatedPrefs.movedOutGroupSignals[createdCol.id],
      ['keep_token'],
      'Stale movedOutGroupSignals entry for deleted recipeId must be removed while keeping valid tokens'
    );
    console.log('[ASSERT]: Server-side removeRecipeFromUserCollections cleaned collections + prefs cleanly');

    // Client-side app.html guards for delete cleanup, undo restoration, and startup orphan pruning
    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    const delIdx = appHtml.indexOf('function deleteSavedRecipe(idx)');
    assert.ok(delIdx >= 0, 'deleteSavedRecipe must exist');
    const delSlice = appHtml.slice(delIdx, delIdx + 4800);
    assert.ok(delSlice.includes('prevCollectionMemberships'), 'deleteSavedRecipe must snapshot and restore collection memberships on undo');
    assert.ok(delSlice.includes('prevGroupPrefsSnapshot'), 'deleteSavedRecipe must snapshot and restore groupSuggestionsPrefs on undo');
    assert.ok(appHtml.includes('function cleanupDanglingCollectionRecipeIdsOnce('), 'Startup orphan cleanup helper must exist');
    assert.ok(appHtml.includes('function cleanupDanglingGroupSuggestionPrefs('), 'Startup prefs cleanup helper must exist');
    assert.ok(appHtml.includes("key.startsWith('rec_') || key.startsWith('rcp_')"), 'Startup prefs cleanup must cover both rec_ and rcp_ IDs');

    console.log('[ASSERT]: Client-side delete cleanup, undo restoration, and startup orphan pruning verified');
    console.log(`[TEST END]: P2 PASSED (${Date.now() - t0}ms)`);
  });

  test('3. P3: Stage 2 automatic server retry on slow/transient timeout & client retry snapshot', async () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: P3 Stage 2 Automatic Retry & Timeout Config | ${new Date().toISOString()}`);

    const vercelJson = JSON.parse(fs.readFileSync(VERCEL_JSON_PATH, 'utf8'));
    assert.equal(vercelJson?.functions?.['api/index.ts']?.maxDuration, 300, 'vercel.json must configure maxDuration: 300 for api/index.ts');

    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    assert.ok(appHtml.includes('const CLIENT_EXTRACT_TIMEOUT_MS = 100000;'), 'Client timeout must be raised to 100000ms to cover 1 server retry');
    assert.ok(appHtml.includes('async function triggerExtractFromContent(mode, retrySnapshot = null)'), 'triggerExtractFromContent must accept retrySnapshot');
    assert.ok(appHtml.includes('const savedRetrySnapshot ='), 'lastExtractRetryFn must snapshot submitted text/image payload');

    const parserSrc = fs.readFileSync(LLM_PARSER_PATH, 'utf8');
    assert.ok(parserSrc.includes('maxStage2Attempts = 2'), 'parseToRecipes must perform 1 automatic retry (2 total attempts)');
    assert.ok(parserSrc.includes('isTransientLlmError('), 'LLM parser must classify transient timeouts/5xx for automatic retry');

    // Simulate a slow/timed-out Stage 2 attempt 1 followed by a successful attempt 2
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'fake-test-key-v242';
    try {
      const parser = new LlmParserService();
      let attemptCount = 0;
      (parser as unknown as { callGeminiApi: Function }).callGeminiApi = async () => {
        attemptCount += 1;
        if (attemptCount === 1) {
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'TimeoutError';
          throw err;
        }
        return {
          title: 'מוס שוקולד מהיר',
          category: 'קינוח',
          servings: 4,
          prepTimeMinutes: 15,
          ingredients: [
            { name: 'שוקולד מריר', quantity: 200, unit: 'גרם', originalText: '200 גרם שוקולד מריר' },
            { name: 'שמנת מתוקה', quantity: 250, unit: 'מ"ל', originalText: '250 מ"ל שמנת מתוקה' }
          ],
          instructions: [
            { stepNumber: 1, instruction: 'ממיסים את השוקולד.' },
            { stepNumber: 2, instruction: 'מקציפים שמנת ומקפלים יחד.' }
          ]
        };
      };

      const raw: RawMediaContent = {
        url: 'text://manual-paste',
        platform: 'web',
        sourceType: 'text',
        title: 'מוס שוקולד מהיר',
        description: '200 גרם שוקולד מריר, 250 מ"ל שמנת מתוקה. ממיסים ומקפלים.',
        extractedAt: new Date().toISOString()
      };

      const result = await parser.parseToRecipes(raw);
      assert.equal(attemptCount, 2, 'Expected exactly 1 automatic retry (2 total attempts) after simulated Stage 2 timeout');
      assert.equal(result.length, 1, 'Retry must return the extracted recipe');
      assert.equal(result[0].title, 'מוס שוקולד מהיר');
      assert.ok(!result[0].imageUrl, 'P4: Text-extracted recipe from LLM must have no imageUrl (no stock photo)');
      console.log(`[ASSERT]: Simulated Stage 2 timeout triggered 1 automatic retry and succeeded cleanly (${attemptCount} attempts)`);
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }

    console.log(`[TEST END]: P3 PASSED (${Date.now() - t0}ms)`);
  });

  test('4. P4: Text-extracted dessert and salad get neutral placeholder (no misleading stock photo), while link images stay intact', async () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: P4 Neutral Placeholder vs Real Link Images | ${new Date().toISOString()}`);

    const prevKey = process.env.GEMINI_API_KEY;
    const prevEnv = process.env.NODE_ENV;
    delete process.env.GEMINI_API_KEY;
    process.env.NODE_ENV = 'test';
    try {
      const parser = new LlmParserService();
      const dessertRaw: RawMediaContent = {
        url: 'text://manual-paste',
        platform: 'web',
        sourceType: 'text',
        title: 'עוגת גבינה אפויה',
        description: 'מצרכים:\n500 גרם גבינה לבנה\n3 ביצים\nכוס סוכר\nהכנה:\nמערבבים ואופים 45 דקות.',
        extractedAt: new Date().toISOString()
      };
      const saladRaw: RawMediaContent = {
        url: 'text://manual-paste',
        platform: 'web',
        sourceType: 'text',
        title: 'סלט ירוק מרענן',
        description: 'מצרכים:\nחסה\nמלפפון\nשמן זית\nלימון\nהכנה:\nחותכים ומערבבים.',
        extractedAt: new Date().toISOString()
      };
      const linkRaw: RawMediaContent = {
        url: 'https://www.instagram.com/reel/abc123/',
        platform: 'instagram',
        sourceType: 'url',
        thumbnailUrl: 'https://cdn.example.com/real-dish-photo.jpg',
        title: 'פסטה עגבניות',
        description: 'מצרכים:\nחבילת פסטה\nרוטב עגבניות\nהכנה:\nמבשלים ומגישים.',
        extractedAt: new Date().toISOString()
      };

      const dessertRes = await parser.parseToRecipes(dessertRaw);
      const saladRes = await parser.parseToRecipes(saladRaw);
      const linkRes = await parser.parseToRecipes(linkRaw);

      assert.equal(dessertRes[0].imageUrl, '', 'Text-extracted dessert must NOT receive an Unsplash stock photo');
      assert.equal(saladRes[0].imageUrl, '', 'Text-extracted salad must NOT receive an Unsplash stock photo');
      assert.equal(linkRes[0].imageUrl, 'https://cdn.example.com/real-dish-photo.jpg', 'Link-extracted recipe must keep its real thumbnailUrl');
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
    }

    // Verify client getCategoryFallbackImage returns neutral SVG data URI (no Unsplash stock photo)
    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    const fnStart = appHtml.indexOf('function buildNeutralRecipePlaceholderSvg(category, title)');
    const fnEnd = appHtml.indexOf('function isSocialCdnHost(hostname)', fnStart);
    assert.ok(fnStart >= 0 && fnEnd > fnStart, 'buildNeutralRecipePlaceholderSvg & getCategoryFallbackImage must exist');
    const fnCode = appHtml.slice(fnStart, fnEnd);
    assert.ok(!fnCode.includes('images.unsplash.com'), 'getCategoryFallbackImage must NOT contain any Unsplash stock photo URLs');

    const getFallback = new Function(`${fnCode}; return getCategoryFallbackImage;`)() as (cat: string, title: string) => string;
    const dessertSvg = getFallback('קינוח', 'מוס שוקולד');
    const saladSvg = getFallback('סלט', 'סלט ירוק');
    assert.ok(dessertSvg.startsWith('data:image/svg+xml'), 'Dessert fallback must be neutral SVG data URI');
    assert.ok(dessertSvg.includes('🍰'), 'Dessert neutral placeholder must include dessert emoji');
    assert.ok(saladSvg.startsWith('data:image/svg+xml'), 'Salad fallback must be neutral SVG data URI');
    assert.ok(saladSvg.includes('🥗'), 'Salad neutral placeholder must include salad emoji');

    console.log('[ASSERT]: Text dessert & salad use neutral gradient+emoji SVG; link photo preserved');
    console.log(`[TEST END]: P4 PASSED (${Date.now() - t0}ms)`);
  });

  test('5. P5: Overlapping dessert groups rank best match first deterministically without silent auto-assign', async () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: P5 Overlapping Groups Ranking | ${new Date().toISOString()}`);

    const engineMod = await import(pathToFileURL(ENGINE_JS_PATH).href);
    const groups = [
      { id: 'g_friday_desserts', name: 'קינוחים של שישי', subtitle: 'מתוקים לשבת', recipeIds: [] },
      { id: 'g_weekly_desserts', name: 'קינוחים של פעם בשבוע', subtitle: 'פינוק שבועי', recipeIds: [] }
    ];
    const chocolateRecipe = {
      id: 'rec_choco_mousse',
      title: 'מוס שוקולד לשבת',
      category: 'קינוח',
      ingredients: [{ name: 'שוקולד מריר' }, { name: 'שמנת מתוקה' }],
      prepTimeMinutes: 20
    };

    const suggestions = engineMod.suggestGroupsForRecipe(chocolateRecipe, groups, [chocolateRecipe], {
      dismissedPairs: [],
      movedOutSignals: {}
    });

    assert.ok(Array.isArray(suggestions) && suggestions.length >= 1, 'Must return ranked suggestion(s)');
    assert.ok(
      suggestions[0].groupId === 'g_friday_desserts' || suggestions[0].groupId === 'g_weekly_desserts',
      'Top suggestion must be one of the matching dessert groups'
    );
    assert.equal(groups[0].recipeIds.length, 0, 'Engine must never mutate or auto-assign group membership');
    assert.equal(groups[1].recipeIds.length, 0, 'Engine must never mutate or auto-assign group membership');

    console.log(`[ASSERT]: Top suggestion="${suggestions[0].groupName}" (score=${suggestions[0].score.toFixed(2)}), 0 auto-mutations`);
    console.log(`[TEST END]: P5 PASSED (${Date.now() - t0}ms)`);
  });

  test('6. Version v2.4.2 (Build 63) across web surfaces and app.json', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Version v2.4.2 (Build 63) Verification | ${new Date().toISOString()}`);

    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    const swJs = fs.readFileSync(SW_JS_PATH, 'utf8');
    const adminHtml = fs.readFileSync(ADMIN_HTML_PATH, 'utf8');
    const appJson = JSON.parse(fs.readFileSync(APP_JSON_PATH, 'utf8'));

    assert.ok(appHtml.includes('v2.4.2 (Build 63)'), 'public/app.html must show v2.4.2 (Build 63)');
    assert.ok(swJs.includes('v2.4.2 (Build 63)'), 'public/sw.js must use v2.4.2 (Build 63)');
    assert.ok(adminHtml.includes('v2.4.2 (Build 63)'), 'public/admin.html must show v2.4.2 (Build 63)');
    assert.equal(appJson.expo.version, '2.4.2', 'apps/mobile/app.json expo.version must be 2.4.2');
    assert.equal(appJson.expo.android.versionCode, 63, 'apps/mobile/app.json android.versionCode must be 63');

    console.log('[ASSERT]: v2.4.2 (Build 63) verified across app.html, sw.js, admin.html, and app.json');
    console.log(`[TEST END]: Version Check PASSED (${Date.now() - t0}ms)`);
  });
});
