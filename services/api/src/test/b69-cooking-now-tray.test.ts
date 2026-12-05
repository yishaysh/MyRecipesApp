import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import jwt from 'jsonwebtoken';
import { buildApp } from '../app.js';
import { getJwtSecret } from '../services/guest-cookie.util.js';
import { SyncService } from '../services/sync.service.js';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const COOKING_TRAY_PATH = path.join(REPO_ROOT, 'public', 'cooking-tray.js');
const SUBSTITUTIONS_PATH = path.join(REPO_ROOT, 'public', 'ingredient-substitutions.js');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const SW_JS_PATH = path.join(REPO_ROOT, 'public', 'sw.js');

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    get length(): number {
      return store.size;
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
  };
}

function createMockDocument() {
  const listeners = new Map<string, Set<Function>>();
  return {
    visibilityState: 'visible',
    addEventListener(type: string, fn: Function) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: Function) {
      listeners.get(type)?.delete(fn);
    },
    dispatchVisibilityChange(state: 'visible' | 'hidden') {
      this.visibilityState = state;
      for (const fn of listeners.get('visibilitychange') || []) {
        fn();
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function makeUserToken(userId: string, email: string, name = 'Test Chef'): string {
  return jwt.sign(
    { userId, email, name, isPro: false, proTier: 'free' },
    getJwtSecret(),
    { expiresIn: '1h' }
  );
}

describe('MyRecipesApp v2.5.5 (Build 69) — Cooking Now Tray & Ingredient Substitutions QA', () => {
  // =========================================================================
  // 1. public/cooking-tray.js (ESM unit & persistence tests)
  // =========================================================================
  describe('1. public/cooking-tray.js — Tray State, Persistence, Reconciliation & Wake Lock', () => {
    let origLocalStorage: PropertyDescriptor | undefined;
    let origDocument: PropertyDescriptor | undefined;
    let origNavigator: PropertyDescriptor | undefined;
    let mockStorage: ReturnType<typeof createMockStorage>;
    let mockDoc: ReturnType<typeof createMockDocument>;
    let trayMod: typeof import('../../../../public/cooking-tray.js');

    before(async () => {
      console.log('[SETUP / FIXTURE]: Importing public/cooking-tray.js with mocked localStorage & document');
      origLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
      origDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
      origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

      mockStorage = createMockStorage();
      mockDoc = createMockDocument();

      Object.defineProperty(globalThis, 'localStorage', {
        value: mockStorage,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'document', {
        value: mockDoc,
        configurable: true,
        writable: true,
      });

      trayMod = await import(pathToFileURL(COOKING_TRAY_PATH).href);
    });

    beforeEach(() => {
      mockStorage.clear();
      trayMod.loadCookingTray();
    });

    after(() => {
      if (origLocalStorage) Object.defineProperty(globalThis, 'localStorage', origLocalStorage);
      else delete (globalThis as any).localStorage;
      if (origDocument) Object.defineProperty(globalThis, 'document', origDocument);
      else delete (globalThis as any).document;
      if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
      console.log('[CLEANUP / TEARDOWN]: Restored global localStorage/document/navigator');
    });

    test('1.1 Add 3 recipes, verify state & activeRecipeId, toggle off/on', () => {
      console.log('[TEST START]: 1.1 Add 3 recipes & toggle off/on');
      console.log('[ARRANGE]: Empty cooking tray');

      console.log('[ACT]: Adding rec_1, rec_2, rec_3');
      trayMod.addRecipeToCookingTray('rec_1');
      trayMod.addRecipeToCookingTray('rec_2');
      const stateAfter3 = trayMod.addRecipeToCookingTray('rec_3');

      console.log('[ASSERT]: 3 items present and activeRecipeId defaults to first (rec_1)');
      assert.equal(stateAfter3.items.length, 3);
      assert.equal(stateAfter3.activeRecipeId, 'rec_1');
      assert.equal(trayMod.isRecipeInCookingTray('rec_2'), true);

      const toggleOff = trayMod.toggleRecipeInCookingTray('rec_2');
      assert.equal(toggleOff.inTray, false);
      assert.equal(trayMod.getCookingTrayState().items.length, 2);
      assert.equal(trayMod.isRecipeInCookingTray('rec_2'), false);

      const toggleOn = trayMod.toggleRecipeInCookingTray('rec_2');
      assert.equal(toggleOn.inTray, true);
      assert.equal(trayMod.getCookingTrayState().items.length, 3);
      console.log('[TEST END]: 1.1 PASS');
    });

    test('1.2 Per-recipe ingredient & step progress isolation across activeRecipeId switches', () => {
      console.log('[TEST START]: 1.2 Per-recipe state isolation');
      trayMod.addRecipeToCookingTray('rec_a', { activate: true });
      trayMod.addRecipeToCookingTray('rec_b');

      console.log('[ACT]: Check ingredients & steps on rec_a, switch to rec_b, check different items');
      trayMod.toggleTrayIngredientChecked('rec_a', 'ing_0');
      trayMod.toggleTrayStepChecked('rec_a', 0);
      trayMod.toggleTrayStepChecked('rec_a', 2);

      trayMod.setActiveCookingRecipe('rec_b');
      trayMod.toggleTrayIngredientChecked('rec_b', 'ing_1');
      trayMod.toggleTrayStepChecked('rec_b', 1);

      const state = trayMod.getCookingTrayState();
      const itemA = state.items.find((i) => i.recipeId === 'rec_a')!;
      const itemB = state.items.find((i) => i.recipeId === 'rec_b')!;

      console.log('[ASSERT]: activeRecipeId is rec_b and progress is isolated per recipe');
      assert.equal(state.activeRecipeId, 'rec_b');
      assert.deepEqual(itemA.checkedIngredients, ['ing_0']);
      assert.deepEqual(itemA.checkedSteps, [0, 2]);
      assert.deepEqual(itemB.checkedIngredients, ['ing_1']);
      assert.deepEqual(itemB.checkedSteps, [1]);
      console.log('[TEST END]: 1.2 PASS');
    });

    test('1.3 Persist to localStorage (myrecipes_cooking_tray_v1) & reload via loadCookingTray()', () => {
      console.log('[TEST START]: 1.3 Persistence & reload via loadCookingTray');
      trayMod.addRecipeToCookingTray('rec_p1', { activate: true });
      trayMod.addRecipeToCookingTray('rec_p2', { activate: true });
      trayMod.toggleTrayIngredientChecked('rec_p1', 'ing_flour');
      trayMod.toggleTrayStepChecked('rec_p2', 3);
      trayMod.setTrayIngredientSubstitution('rec_p2', 'ing_cream', {
        substituteName: 'קרם קוקוס',
        substituteQtyText: '250 מ"ל',
        originalText: '250 מ"ל שמנת מתוקה',
        kosherCategory: 'parve',
        note: 'פרווה ועשיר',
        tags: ['df', 'vegan'],
      });

      const rawSaved = mockStorage.getItem(trayMod.TRAY_STORAGE_KEY);
      assert.ok(rawSaved, 'localStorage must contain TRAY_STORAGE_KEY');
      assert.equal(trayMod.TRAY_STORAGE_KEY, 'myrecipes_cooking_tray_v1');

      console.log('[ACT]: Reloading tray from localStorage via loadCookingTray()');
      const reloaded = trayMod.loadCookingTray();

      console.log('[ASSERT]: Tray items, progress, substitutions, and activeRecipeId restored');
      assert.equal(reloaded.activeRecipeId, 'rec_p2');
      assert.equal(reloaded.items.length, 2);
      const p1 = reloaded.items.find((i) => i.recipeId === 'rec_p1')!;
      const p2 = reloaded.items.find((i) => i.recipeId === 'rec_p2')!;
      assert.deepEqual(p1.checkedIngredients, ['ing_flour']);
      assert.deepEqual(p2.checkedSteps, [3]);
      assert.equal(p2.substitutions['ing_cream'].substituteName, 'קרם קוקוס');
      assert.deepEqual(p2.substitutions['ing_cream'].tags, ['df', 'vegan']);
      console.log('[TEST END]: 1.3 PASS');
    });

    test('1.4 Corrupted localStorage JSON recovers cleanly without throwing', () => {
      console.log('[TEST START]: 1.4 Corrupted localStorage recovery');
      mockStorage.setItem(trayMod.TRAY_STORAGE_KEY, '{corrupted-json:::[[[');

      console.log('[ACT]: Calling loadCookingTray() on corrupted JSON');
      const recovered = trayMod.loadCookingTray();

      console.log('[ASSERT]: Clean default state returned without throwing');
      assert.equal(recovered.version, 1);
      assert.equal(recovered.activeRecipeId, null);
      assert.deepEqual(recovered.items, []);
      console.log('[TEST END]: 1.4 PASS');
    });

    test('1.5 reconcileCookingTray drops deleted recipe and clamps out-of-range checkedSteps without mutating savedRecipes', () => {
      console.log('[TEST START]: 1.5 reconcileCookingTray non-mutating reconciliation');
      trayMod.addRecipeToCookingTray('rec_keep', { activate: true });
      trayMod.addRecipeToCookingTray('rec_deleted');
      trayMod.toggleTrayStepChecked('rec_keep', 0);
      trayMod.toggleTrayStepChecked('rec_keep', 1);
      trayMod.toggleTrayStepChecked('rec_keep', 5); // out-of-range (only 2 steps)

      const savedRecipes = [
        { id: 'rec_keep', title: 'שקשוקה', ingredients: ['ביצים'], instructions: ['שלב 1', 'שלב 2'] },
      ];
      const snapshotBefore = JSON.stringify(savedRecipes);

      console.log('[ACT]: Running reconcileCookingTray(savedRecipes)');
      const reconciled = trayMod.reconcileCookingTray(savedRecipes);

      console.log('[ASSERT]: Deleted recipe dropped, checkedSteps clamped to <2, savedRecipes untouched');
      assert.equal(reconciled.items.length, 1);
      assert.equal(reconciled.items[0].recipeId, 'rec_keep');
      assert.deepEqual(reconciled.items[0].checkedSteps, [0, 1]);
      assert.equal(JSON.stringify(savedRecipes), snapshotBefore);
      console.log('[TEST END]: 1.5 PASS');
    });

    test('1.6 removeRecipeFromCookingTray ("סיימתי") clears state & selects next chip; clearCookingTray empties tray', () => {
      console.log('[TEST START]: 1.6 removeRecipeFromCookingTray & clearCookingTray');
      trayMod.addRecipeToCookingTray('rec_1', { activate: true });
      trayMod.addRecipeToCookingTray('rec_2');
      trayMod.addRecipeToCookingTray('rec_3');
      trayMod.toggleTrayIngredientChecked('rec_1', 'ing_0');
      trayMod.setTrayIngredientSubstitution('rec_1', 'ing_0', { substituteName: 'דבש' });

      console.log('[ACT]: Removing active rec_1 via removeRecipeFromCookingTray');
      const afterRemove = trayMod.removeRecipeFromCookingTray('rec_1');

      console.log('[ASSERT]: rec_1 removed, activeRecipeId moved to rec_2');
      assert.equal(afterRemove.items.length, 2);
      assert.equal(afterRemove.items.some((i) => i.recipeId === 'rec_1'), false);
      assert.equal(afterRemove.activeRecipeId, 'rec_2');

      // Re-adding rec_1 starts completely fresh (progress/substitutions cleared)
      trayMod.addRecipeToCookingTray('rec_1');
      const readded = trayMod.getCookingTrayState().items.find((i) => i.recipeId === 'rec_1')!;
      assert.deepEqual(readded.checkedIngredients, []);
      assert.deepEqual(readded.substitutions, {});

      console.log('[ACT]: Calling clearCookingTray()');
      const cleared = trayMod.clearCookingTray();
      assert.equal(cleared.items.length, 0);
      assert.equal(cleared.activeRecipeId, null);
      console.log('[TEST END]: 1.6 PASS');
    });

    test('1.7 Wake Lock returns unsupported / denied gracefully with zero errors', async () => {
      console.log('[TEST START]: 1.7 Wake Lock unsupported & denied fallback');
      const statuses: string[] = [];

      // Case A: unsupported (no navigator.wakeLock)
      Object.defineProperty(globalThis, 'navigator', {
        value: {},
        configurable: true,
        writable: true,
      });
      const resUnsupported = await trayMod.acquireCookingWakeLock((s) => statuses.push(s));
      assert.equal(resUnsupported, false);
      assert.equal(statuses[statuses.length - 1], 'unsupported');

      // Case B: denied (navigator.wakeLock.request rejects)
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          wakeLock: {
            request: async () => {
              throw new Error('NotAllowedError');
            },
          },
        },
        configurable: true,
        writable: true,
      });
      const resDenied = await trayMod.acquireCookingWakeLock((s) => statuses.push(s));
      assert.equal(resDenied, false);
      assert.equal(statuses[statuses.length - 1], 'denied');

      // Lifecycle bind/unbind works cleanly with mockDoc
      const unbind = trayMod.bindCookingWakeLockLifecycle(() => true, (s) => statuses.push(s));
      assert.equal(mockDoc.listenerCount('visibilitychange'), 1);
      mockDoc.dispatchVisibilityChange('visible');
      await new Promise((r) => setTimeout(r, 10));
      unbind();
      assert.equal(mockDoc.listenerCount('visibilitychange'), 0);
      await trayMod.releaseCookingWakeLock((s) => statuses.push(s));
      assert.equal(statuses[statuses.length - 1], 'idle');
      console.log('[ASSERT]: Wake Lock statuses verified:', statuses.join(' -> '));
      console.log('[TEST END]: 1.7 PASS');
    });
  });

  // =========================================================================
  // 2. public/ingredient-substitutions.js (ESM unit tests)
  // =========================================================================
  describe('2. public/ingredient-substitutions.js — Static Table, Normalization, Kosher & AI Cache', () => {
    let origLocalStorage: PropertyDescriptor | undefined;
    let origFetch: PropertyDescriptor | undefined;
    let mockStorage: ReturnType<typeof createMockStorage>;
    let subMod: typeof import('../../../../public/ingredient-substitutions.js');

    before(async () => {
      console.log('[SETUP / FIXTURE]: Importing public/ingredient-substitutions.js');
      origLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
      origFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
      mockStorage = createMockStorage();

      Object.defineProperty(globalThis, 'localStorage', {
        value: mockStorage,
        configurable: true,
        writable: true,
      });

      subMod = await import(pathToFileURL(SUBSTITUTIONS_PATH).href);
    });

    beforeEach(() => {
      mockStorage.clear();
    });

    after(() => {
      if (origLocalStorage) Object.defineProperty(globalThis, 'localStorage', origLocalStorage);
      else delete (globalThis as any).localStorage;
      if (origFetch) Object.defineProperty(globalThis, 'fetch', origFetch);
      else delete (globalThis as any).fetch;
      console.log('[CLEANUP / TEARDOWN]: Restored localStorage & fetch');
    });

    test('2.1 Static lookup for שמנת מתוקה, חמאה, ביצה, סוכר — <=3 options, clean fractions, x2 & x0.5 scaling', () => {
      console.log('[TEST START]: 2.1 Static substitution table & clean scaled fractions');
      const queries = [
        { ingredientName: 'שמנת מתוקה', amount: 1, unit: 'כוס' },
        { ingredientName: 'חמאה', amount: 100, unit: 'גרם' },
        { ingredientName: 'ביצה', amount: 2, unit: 'יחידות' },
        { ingredientName: 'סוכר', amount: 1, unit: 'כוס' },
      ];

      for (const q of queries) {
        const base = subMod.getStaticSubstitutes(q);
        const scaledX2 = subMod.getStaticSubstitutes({ ...q, amount: q.amount * 2 });
        const scaledHalf = subMod.getStaticSubstitutes({ ...q, amount: q.amount * 0.5 });

        assert.equal(base.matched, true, `${q.ingredientName} must match static table`);
        assert.ok(base.substitutes.length >= 1 && base.substitutes.length <= 3, 'Up to 3 options');

        for (const opt of [...base.substitutes, ...scaledX2.substitutes, ...scaledHalf.substitutes]) {
          assert.ok(opt.name.length > 0, 'Substitute must have name');
          assert.ok(Array.isArray(opt.tags) && opt.tags.length > 0, 'Substitute must have tags');
          assert.ok(typeof opt.note === 'string' && opt.note.length > 0, 'Substitute must have note');
          assert.ok(opt.computedAmount.length > 0, 'Substitute must have computedAmount');
          assert.ok(!/\.\d{2,}/.test(opt.computedAmount), `No ugly decimals in "${opt.computedAmount}"`);
        }

        // Verify scaling actually changes computedAmount
        assert.notEqual(
          scaledX2.substitutes[0].computedAmount,
          scaledHalf.substitutes[0].computedAmount,
          `x2 and x0.5 amounts must differ for ${q.ingredientName}`
        );
      }

      // Specific clean fraction check (no 0.6666...)
      assert.equal(subMod.formatCleanQuantity(2 / 3), '⅔');
      assert.equal(subMod.formatCleanQuantity(1.5), '1 ½');
      console.log('[ASSERT]: All 4 staples, tags, notes, clean fractions & scaling PASS');
      console.log('[TEST END]: 2.1 PASS');
    });

    test('2.2 Hebrew normalization handles nikud, plural ביצים, and שמנת להקצפה', () => {
      console.log('[TEST START]: 2.2 Hebrew normalization');
      assert.equal(subMod.normalizeHebrewIngredientName('בֵּיצִים גדולות'), 'ביצה');
      assert.equal(subMod.normalizeHebrewIngredientName('2 ביצים'), 'ביצה');
      assert.equal(subMod.normalizeHebrewIngredientName('שמנת להקצפה'), 'שמנת מתוקה');
      assert.equal(subMod.normalizeHebrewIngredientName('שַׁמֶּנֶת מְתוּקָה לְהַקְצָפָה'), 'שמנת מתוקה');
      console.log('[ASSERT]: Nikud & plural/synonym normalization PASS');
      console.log('[TEST END]: 2.2 PASS');
    });

    test('2.3 Kosher detection: meat recipe (חזה עוף / בשר) triggers Hebrew warning for dairy substitute', () => {
      console.log('[TEST START]: 2.3 Kosher detection & conflict warning');
      const meatRecipe = {
        title: 'תבשיל בשר וחזה עוף',
        ingredients: [{ name: 'חזה עוף', displayText: '500 גרם חזה עוף' }, { name: 'שמן זית' }],
      };
      const kosherType = subMod.detectRecipeKosherType(meatRecipe);
      assert.equal(kosherType, 'meat');

      const warning = subMod.getKosherWarning(kosherType, 'dairy');
      assert.ok(warning && /בשרי/.test(warning) && /חלבי/.test(warning), 'Must warn about meat + dairy');
      assert.equal(subMod.getKosherWarning(kosherType, 'parve'), null, 'Parve must have no warning');
      console.log('[ASSERT]: Kosher meat detection & dairy warning PASS:', warning);
      console.log('[TEST END]: 2.3 PASS');
    });

    test('2.4 fetchAiSubstitutes caches result in localStorage & fails gracefully with Hebrew message when offline', async () => {
      console.log('[TEST START]: 2.4 fetchAiSubstitutes caching & offline handling');

      let fetchCalls = 0;
      Object.defineProperty(globalThis, 'fetch', {
        value: async () => {
          fetchCalls += 1;
          return {
            ok: true,
            json: async () => ({
              ingredientName: 'מיסו לבן',
              cached: false,
              substitutes: [
                {
                  substitute: 'רוטב סויה בהיר',
                  ratio: 'יחס 1:1',
                  ratioMultiplier: 1,
                  tags: ['closest'],
                  note: 'מעניק אומאמי דומה.',
                  kosherCategory: 'parve',
                },
              ],
            }),
          };
        },
        configurable: true,
        writable: true,
      });

      console.log('[ACT]: First call hits mocked fetch and writes myrecipes_sub_ai_cache_v1');
      const first = await subMod.fetchAiSubstitutes({
        ingredientName: 'מיסו לבן',
        amount: 2,
        unit: 'כפות',
        recipeTitle: 'מרק מיסו',
        recipeKosher: 'parve',
      });
      assert.equal(first.ok, true);
      assert.equal(fetchCalls, 1);
      assert.ok(mockStorage.getItem(subMod.AI_CACHE_STORAGE_KEY), 'AI cache must be written to localStorage');

      console.log('[ACT]: Second call reads from localStorage cache without calling fetch');
      const second = await subMod.fetchAiSubstitutes({
        ingredientName: 'מיסו לבן',
        amount: 2,
        unit: 'כפות',
      });
      assert.equal(second.ok, true);
      assert.equal(second.cached, true);
      assert.equal(fetchCalls, 1);

      console.log('[ACT]: Offline/network failure (fetch rejects) for uncached ingredient');
      Object.defineProperty(globalThis, 'fetch', {
        value: async () => {
          throw new Error('NetworkError: Failed to fetch');
        },
        configurable: true,
        writable: true,
      });
      const offline = await subMod.fetchAiSubstitutes({
        ingredientName: 'כמהין שחורות',
        amount: 1,
        unit: 'כפית',
      });
      assert.equal(offline.ok, false);
      assert.ok(offline.errorHebrew && /[\u0590-\u05FF]/.test(offline.errorHebrew), 'Must return Hebrew error message');
      console.log('[ASSERT]: AI cache & offline Hebrew fallback PASS:', offline.errorHebrew);
      console.log('[TEST END]: 2.4 PASS');
    });
  });

  // =========================================================================
  // 3. Backend POST /api/v1/recipes/ingredient-substitutes & Static Routes
  // =========================================================================
  describe('3. Backend Routes — Static JS & POST /api/v1/recipes/ingredient-substitutes', () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let prevNodeEnv: string | undefined;

    before(async () => {
      console.log('[SETUP / FIXTURE]: Booting Fastify app via buildApp() with NODE_ENV=test');
      prevNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'test';
      app = await buildApp();
    });

    after(async () => {
      await app.close();
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      console.log('[CLEANUP / TEARDOWN]: Closed Fastify app');
    });

    test('3.1 GET /cooking-tray.js & GET /ingredient-substitutions.js return 200 application/javascript', async () => {
      console.log('[TEST START]: 3.1 Static module routes');
      for (const route of ['/cooking-tray.js', '/ingredient-substitutions.js']) {
        const res = await app.inject({ method: 'GET', url: route });
        assert.equal(res.statusCode, 200, `${route} must return 200`);
        assert.ok(
          String(res.headers['content-type'] || '').includes('javascript'),
          `${route} must serve application/javascript`
        );
      }
      console.log('[ASSERT]: Both static JS routes served with 200 application/javascript');
      console.log('[TEST END]: 3.1 PASS');
    });

    test('3.2 POST /api/v1/recipes/ingredient-substitutes: 200, cached:true on 2nd call, 400 on empty, zero quota cost', async () => {
      console.log('[TEST START]: 3.2 ingredient-substitutes endpoint, caching, validation, and zero quota');
      const testUserId = 'usr_b69_sub_quota_' + Date.now();
      const token = makeUserToken(testUserId, 'b69-quota@example.com');
      const quotaBefore = await SyncService.checkUsageLimit(testUserId);

      // Invalid empty body -> 400
      const badRes = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        headers: { Authorization: `Bearer ${token}` },
        payload: { ingredientName: '   ' },
      });
      assert.equal(badRes.statusCode, 400, 'Empty ingredientName must return 400');

      const uniqueIng = 'תבלין_ראס_אל_חנות_' + Date.now();
      const firstRes = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        headers: { Authorization: `Bearer ${token}` },
        payload: {
          ingredientName: uniqueIng,
          recipeTitle: 'קוסקוס ביתי',
          kosherConstraint: 'parve',
        },
      });
      assert.equal(firstRes.statusCode, 200);
      const firstBody = firstRes.json();
      assert.equal(firstBody.cached, false);
      assert.ok(Array.isArray(firstBody.substitutes) && firstBody.substitutes.length >= 1);
      for (const item of firstBody.substitutes) {
        assert.ok(typeof item.substitute === 'string' && item.substitute.length > 0);
        assert.ok(typeof item.ratio === 'string' && item.ratio.length > 0);
        assert.ok(Array.isArray(item.tags));
        assert.ok(typeof item.note === 'string');
        assert.ok(['dairy', 'meat', 'parve', 'unsure'].includes(item.kosherCategory));
      }

      // Second call hits in-memory LRU cache -> cached: true
      const secondRes = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        headers: { Authorization: `Bearer ${token}` },
        payload: {
          ingredientName: uniqueIng,
          recipeTitle: 'קוסקוס ביתי',
          kosherConstraint: 'parve',
        },
      });
      assert.equal(secondRes.statusCode, 200);
      const secondBody = secondRes.json();
      assert.equal(secondBody.cached, true);

      const quotaAfter = await SyncService.checkUsageLimit(testUserId);
      assert.equal(quotaAfter.used, quotaBefore.used, 'Monthly extraction quota must NOT be incremented');
      assert.equal(quotaAfter.remaining, quotaBefore.remaining, 'Remaining quota must remain unchanged');
      console.log('[ASSERT]: 200, cached:true, 400 validation, and zero quota consumption PASS');
      console.log('[TEST END]: 3.2 PASS');
    });
  });

  // =========================================================================
  // 4. UI & Regression Structural Checks (public/app.html & public/sw.js)
  // =========================================================================
  describe('4. UI & Regression Structural Checks (public/app.html & public/sw.js)', () => {
    test('4.1 Required DOM IDs, Hebrew labels, no timers in #cooking-now-view, __appNavStack, sw.js & v2.5.5 (Build 69)', () => {
      console.log('[TEST START]: 4.1 Structural & regression checks on app.html & sw.js');
      const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
      const swJs = fs.readFileSync(SW_JS_PATH, 'utf8');

      const requiredTokens = [
        'id="cooking-tray-bar"',
        'id="cooking-now-view"',
        'id="substitution-sheet-modal"',
        'הוסף לבישול',
        'בבישול',
        'סיימתי',
        'נקה הכל',
        'חסר לי',
        'הוסף לרשימת קניות',
        'מצרכים מרוכזים',
        "window.__appNavStack?.push('cooking-now-view'",
        "window.__appNavStack?.push('substitution-sheet-modal'",
        'v2.5.5 (Build 69)',
      ];
      for (const token of requiredTokens) {
        assert.ok(appHtml.includes(token), `app.html must include "${token}"`);
      }

      // Extract #cooking-now-view markup block and verify zero timer markup/calls
      const viewStart = appHtml.indexOf('<div id="cooking-now-view"');
      const viewEnd = appHtml.indexOf('<!-- INGREDIENT SUBSTITUTION', viewStart);
      assert.ok(viewStart !== -1 && viewEnd > viewStart, 'Must locate #cooking-now-view block');
      const cookingNowMarkup = appHtml.slice(viewStart, viewEnd);
      assert.equal(
        /timer|countdown|setInterval|טיימר|שעון\s*עצר/i.test(cookingNowMarkup),
        false,
        '#cooking-now-view must contain NO timer markup or calls'
      );

      // Verify sw.js precaches both new modules
      assert.ok(swJs.includes("'/cooking-tray.js'"), 'sw.js must precache /cooking-tray.js');
      assert.ok(swJs.includes("'/ingredient-substitutions.js'"), 'sw.js must precache /ingredient-substitutions.js');

      console.log('[ASSERT]: All structural, nav-stack, no-timer, sw.js & v2.5.5 (Build 69) checks PASS');
      console.log('[TEST END]: 4.1 PASS');
    });
  });
});
