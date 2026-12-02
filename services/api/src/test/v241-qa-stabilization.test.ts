process.env.NODE_ENV = 'test';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const SW_JS_PATH = path.join(REPO_ROOT, 'public', 'sw.js');
const ADMIN_HTML_PATH = path.join(REPO_ROOT, 'public', 'admin.html');
const SHEET_JS_PATH = path.join(REPO_ROOT, 'public', 'group-suggestions-sheet.js');
const RECIPES_ROUTES_PATH = path.join(REPO_ROOT, 'services', 'api', 'src', 'routes', 'recipes.routes.ts');

function sliceFunctionBody(source: string, fnName: string, maxLen = 4000): string {
  const patterns = [
    `async function ${fnName}(`,
    `function ${fnName}(`,
    `${fnName} = async (`,
    `${fnName} = (`,
  ];
  for (const marker of patterns) {
    const idx = source.indexOf(marker);
    if (idx !== -1) {
      return source.slice(idx, idx + maxLen);
    }
  }
  return '';
}

describe('v2.4.1 (Build 60) QA Stabilization & Regression Suite', () => {
  const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
  const swJs = fs.readFileSync(SW_JS_PATH, 'utf8');
  const adminHtml = fs.readFileSync(ADMIN_HTML_PATH, 'utf8');
  const sheetJs = fs.readFileSync(SHEET_JS_PATH, 'utf8');
  const recipesRoutes = fs.readFileSync(RECIPES_ROUTES_PATH, 'utf8');

  test('1. Post-Save UI Coordination & Lifecycle', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Post-Save UI Coordination & Lifecycle | ${new Date().toISOString()}`);

    // group-suggestions-sheet.js lifecycle & coordination exports
    assert.ok(
      /export\s+function\s+isSaveSuggestionSheetOpen\s*\(/.test(sheetJs),
      'public/group-suggestions-sheet.js must export isSaveSuggestionSheetOpen'
    );
    assert.ok(
      sheetJs.includes('has-group-suggestion-sheet') && sheetJs.includes('document.body.classList'),
      'public/group-suggestions-sheet.js must toggle has-group-suggestion-sheet on document.body'
    );
    assert.ok(
      sheetJs.includes('pointerenter') && sheetJs.includes('focusin'),
      'public/group-suggestions-sheet.js must pause auto-dismiss on pointerenter and focusin'
    );
    assert.ok(
      sheetJs.includes('onClose'),
      'public/group-suggestions-sheet.js must accept and invoke onClose callback'
    );
    console.log('[ASSERT]: group-suggestions-sheet.js exports isSaveSuggestionSheetOpen, toggles body class, pauses on pointerenter/focusin, and supports onClose');

    // app.html lifts #toast-container under body.has-group-suggestion-sheet
    const toastLiftIdx = appHtml.indexOf('body.has-group-suggestion-sheet');
    assert.ok(toastLiftIdx !== -1, 'public/app.html must style body.has-group-suggestion-sheet');
    const toastLiftSlice = appHtml.slice(toastLiftIdx, toastLiftIdx + 500);
    assert.ok(
      toastLiftSlice.includes('#toast-container'),
      'public/app.html must lift #toast-container under body.has-group-suggestion-sheet'
    );
    console.log('[ASSERT]: public/app.html lifts #toast-container under body.has-group-suggestion-sheet');

    // app.html queues maybeShowCloudNudge when suggestion sheet is active
    const cloudNudgeSlice = sliceFunctionBody(appHtml, 'maybeShowCloudNudge', 2000);
    assert.ok(cloudNudgeSlice.length > 0, 'public/app.html must define maybeShowCloudNudge(');
    assert.ok(
      cloudNudgeSlice.includes('isGroupSuggestionSheetActive') || cloudNudgeSlice.includes('isSaveSuggestionSheetOpen'),
      'maybeShowCloudNudge( must check suggestion sheet active state and defer while suggestion sheet is open'
    );
    console.log('[ASSERT]: maybeShowCloudNudge defers when suggestion sheet is active');

    // app.html suppresses #post-extract-collection-bar when floating suggestion sheet is shown and retires stale grouping UI
    assert.ok(
      appHtml.includes('post-extract-collection-bar'),
      'public/app.html must manage #post-extract-collection-bar'
    );
    const promptAfterSaveSlice = sliceFunctionBody(appHtml, 'maybePromptGroupSuggestionAfterSave', 5000);
    assert.ok(promptAfterSaveSlice.length > 0, 'public/app.html must define maybePromptGroupSuggestionAfterSave(');
    assert.ok(
      promptAfterSaveSlice.includes('post-extract-collection-bar') ||
      promptAfterSaveSlice.includes('renderPostExtractCollectionBar') ||
      appHtml.includes('retirePostSaveGroupingUI'),
      'public/app.html must suppress/retire #post-extract-collection-bar when floating suggestion sheet is shown or settled'
    );
    assert.ok(
      appHtml.includes('hideSaveSuggestionSheet'),
      'public/app.html must retire active suggestion sheets via hideSaveSuggestionSheet on new extraction or settlement'
    );
    console.log('[ASSERT]: #post-extract-collection-bar suppression and stale grouping UI retirement verified');

    console.log(`[TEST END]: Post-Save UI Coordination & Lifecycle PASSED (${Date.now() - t0}ms)`);
  });

  test('2. Authoritative Library Synchronization', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Authoritative Library Synchronization | ${new Date().toISOString()}`);

    const syncFnSlice = sliceFunctionBody(appHtml, 'syncAllLibraryViews', 1500);
    assert.ok(syncFnSlice.length > 0, 'public/app.html must define syncAllLibraryViews(');
    assert.ok(syncFnSlice.includes('updateLibraryUI('), 'syncAllLibraryViews( must call updateLibraryUI()');
    assert.ok(syncFnSlice.includes('renderCollectionsView('), 'syncAllLibraryViews( must call renderCollectionsView()');
    assert.ok(
      syncFnSlice.includes('refreshOrganizeBookEntryButton('),
      'syncAllLibraryViews( must call refreshOrganizeBookEntryButton()'
    );
    console.log('[ASSERT]: syncAllLibraryViews( invokes updateLibraryUI(), renderCollectionsView(), and refreshOrganizeBookEntryButton()');

    const callers = [
      { name: 'saveRecipeToStorage', maxLen: 5000 },
      { name: 'assignRecipeToUserCollections', maxLen: 4000 },
      { name: 'assignRecipeToSingleGroupWithUndo', maxLen: 4000 },
      { name: 'applyBulkGroupAssignments', maxLen: 4500 },
    ];
    for (const caller of callers) {
      const fnSlice = sliceFunctionBody(appHtml, caller.name, caller.maxLen);
      assert.ok(fnSlice.length > 0, `public/app.html must define ${caller.name}(`);
      assert.ok(
        fnSlice.includes('syncAllLibraryViews('),
        `${caller.name}( must invoke syncAllLibraryViews() for authoritative library synchronization`
      );
      console.log(`[ASSERT]: ${caller.name}( invokes syncAllLibraryViews()`);
    }

    console.log(`[TEST END]: Authoritative Library Synchronization PASSED (${Date.now() - t0}ms)`);
  });

  test('3. Stale Extraction-Complete Banner Retirement', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Stale Extraction-Complete Banner Retirement | ${new Date().toISOString()}`);

    // bgExtractReadyState tracks both jobId and recipeId
    const stateIdx = appHtml.indexOf('bgExtractReadyState = {');
    assert.ok(stateIdx !== -1, 'public/app.html must populate bgExtractReadyState');
    const stateWindow = appHtml.slice(stateIdx, stateIdx + 400);
    assert.ok(
      stateWindow.includes('jobId') && stateWindow.includes('recipeId'),
      'bgExtractReadyState must track both jobId and recipeId'
    );
    console.log('[ASSERT]: bgExtractReadyState tracks jobId and recipeId');

    const clearFnSlice = sliceFunctionBody(appHtml, 'clearBackgroundExtractReadyBanner', 1500);
    assert.ok(clearFnSlice.length > 0, 'public/app.html must define clearBackgroundExtractReadyBanner(');

    const callMatches = appHtml.match(/clearBackgroundExtractReadyBanner\s*\(/g) || [];
    assert.ok(
      callMatches.length >= 3,
      `clearBackgroundExtractReadyBanner( must be called when starting/completing extractions or retiring banners (found ${callMatches.length} occurrences including definition)`
    );
    console.log(`[ASSERT]: clearBackgroundExtractReadyBanner( defined and referenced ${callMatches.length} times`);

    assert.ok(
      /bgExtractReadyState\??\.recipeId|state\s*&&\s*state\.recipeId/.test(appHtml),
      'Banner click/open handler must open the exact recipeId stored in bgExtractReadyState'
    );
    console.log('[ASSERT]: Banner open handler targets exact bgExtractReadyState.recipeId');

    console.log(`[TEST END]: Stale Extraction-Complete Banner Retirement PASSED (${Date.now() - t0}ms)`);
  });

  test('4. Text-Extraction Timeout 504 & Safe Retry', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Text-Extraction Timeout 504 & Safe Retry | ${new Date().toISOString()}`);

    const extractContentIdx = recipesRoutes.indexOf("fastify.post('/extract-content'");
    assert.ok(extractContentIdx !== -1, 'services/api/src/routes/recipes.routes.ts must define POST /extract-content');

    const routeSlice = recipesRoutes.slice(extractContentIdx, extractContentIdx + 5500);
    assert.ok(
      routeSlice.includes("err?.name === 'AbortError'") || routeSlice.includes('AbortError'),
      '/extract-content must detect AbortError / timeout errors'
    );
    assert.ok(
      routeSlice.includes('reply.status(504)'),
      '/extract-content must return HTTP 504 on extraction timeout'
    );
    assert.ok(
      routeSlice.includes("'EXTRACTION_TIMEOUT'") || routeSlice.includes('"EXTRACTION_TIMEOUT"'),
      '/extract-content 504 response must include error code EXTRACTION_TIMEOUT'
    );
    assert.ok(
      /retryable\s*:\s*true/.test(routeSlice),
      '/extract-content 504 response must include retryable: true'
    );
    console.log('[ASSERT]: /extract-content returns HTTP 504 with EXTRACTION_TIMEOUT and retryable: true on AbortError/timeout');

    console.log(`[TEST END]: Text-Extraction Timeout 504 & Safe Retry PASSED (${Date.now() - t0}ms)`);
  });

  test('5. Kitchen Mode Timer Suppression vs Optional Waiting Timer', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Kitchen Mode Timer Suppression vs Optional Waiting Timer | ${new Date().toISOString()}`);

    const timerInfoSlice = sliceFunctionBody(appHtml, 'getKitchenStepTimerInfo', 3500);
    assert.ok(timerInfoSlice.length > 0, 'public/app.html must define getKitchenStepTimerInfo(');
    assert.ok(
      timerInfoSlice.includes("category = 'baking'") &&
      timerInfoSlice.includes("category = 'proofing'") &&
      timerInfoSlice.includes("category = 'cooling'"),
      'getKitchenStepTimerInfo( must classify baking, proofing/waiting, and cooling steps'
    );
    assert.ok(
      timerInfoSlice.includes('isPreheatOnly') && timerInfoSlice.includes('if (!category)'),
      'getKitchenStepTimerInfo( must suppress timers for preheat-only and ordinary prep steps (returning null when !category)'
    );
    console.log('[ASSERT]: getKitchenStepTimerInfo( classifies baking/proofing/cooling and suppresses ordinary prep steps');

    const updateStepSlice = sliceFunctionBody(appHtml, 'updateKitchenStepDisplay', 3000);
    assert.ok(updateStepSlice.length > 0, 'public/app.html must define updateKitchenStepDisplay(');
    assert.ok(
      updateStepSlice.includes('stopKitchenModalTimer(true)') &&
      updateStepSlice.includes("activeCard.style.display = 'none'") &&
      updateStepSlice.includes("triggerWrap.style.display = 'block'"),
      'updateKitchenStepDisplay( must show optional timer trigger without auto-starting the countdown'
    );
    assert.ok(
      !updateStepSlice.includes('activateKitchenModalTimer(') && !updateStepSlice.includes('toggleKitchenModalTimer('),
      'updateKitchenStepDisplay( must NEVER auto-start timers on step entry'
    );
    console.log('[ASSERT]: updateKitchenStepDisplay( renders optional trigger only and never auto-starts timers');

    console.log(`[TEST END]: Kitchen Mode Timer Suppression vs Optional Waiting Timer PASSED (${Date.now() - t0}ms)`);
  });

  test('6. Version v2.5.5 (Build 69) across web surfaces', () => {
    const t0 = Date.now();
    console.log(`\n[TEST START]: Version v2.5.5 (Build 69) Across Web Surfaces | ${new Date().toISOString()}`);

    assert.ok(appHtml.includes('v2.5.5 (Build 69)'), 'public/app.html must contain v2.5.5 (Build 69)');
    assert.ok(swJs.includes('v2.5.5 (Build 69)'), 'public/sw.js must contain v2.5.5 (Build 69)');
    assert.ok(adminHtml.includes('v2.5.5 (Build 69)'), 'public/admin.html must contain v2.5.5 (Build 69)');
    console.log('[ASSERT]: v2.5.5 (Build 69) verified across public/app.html, public/sw.js, and public/admin.html');

    console.log(`[TEST END]: Version v2.5.5 (Build 69) Across Web Surfaces PASSED (${Date.now() - t0}ms)`);
  });
});
