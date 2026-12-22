import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildApp } from '../app.js';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const DATA_PATH = path.join(REPO_ROOT, 'public', 'ingredient-substitutions-data.js');
const SUBSTITUTIONS_PATH = path.join(REPO_ROOT, 'public', 'ingredient-substitutions.js');
const MERGE_PATH = path.join(REPO_ROOT, 'public', 'cooking-ingredients-merge.js');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');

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

describe('MyRecipesApp v2.5.5 (Build 69) — Substitutions AI Fallback, Static Integrity & True Merge QA', () => {
  // =========================================================================
  // 1. Static Table Integrity & Normalization
  // =========================================================================
  describe('1. Static Table Integrity & Normalization (ingredient-substitutions-data.js & ingredient-substitutions.js)', () => {
    let dataMod: typeof import('../../../../public/ingredient-substitutions-data.js');
    let subMod: typeof import('../../../../public/ingredient-substitutions.js');

    before(async () => {
      console.log('[SETUP / FIXTURE]: Importing ingredient-substitutions-data.js and ingredient-substitutions.js');
      dataMod = await import(pathToFileURL(DATA_PATH).href);
      subMod = await import(pathToFileURL(SUBSTITUTIONS_PATH).href);
    });

    test('1.1 STATIC_SUBSTITUTIONS has >= 150 entries and every entry passes schema & tag/kosher invariants', () => {
      console.log('[TEST START]: 1.1 STATIC_SUBSTITUTIONS full integrity audit');
      const entries = Object.entries(dataMod.STATIC_SUBSTITUTIONS);
      console.log(`[ARRANGE]: Loaded ${entries.length} entries from STATIC_SUBSTITUTIONS`);

      assert.ok(entries.length >= 150, `Expected >= 150 static entries, got ${entries.length}`);

      const validTags = new Set(['closest', 'healthy', 'gf', 'df', 'vegan']);
      const validKosher = new Set(['parve', 'dairy', 'meat', 'unsure']);

      console.log('[ACT]: Iterating every entry in STATIC_SUBSTITUTIONS');
      for (const [key, entry] of entries as Array<[string, any]>) {
        assert.ok(
          typeof entry.category === 'string' && entry.category.trim().length > 0,
          `Entry "${key}" missing valid category`
        );
        assert.ok(
          Array.isArray(entry.substitutes) &&
            entry.substitutes.length >= 2 &&
            entry.substitutes.length <= 4,
          `Entry "${key}" substitutes.length must be 2..4, got ${entry.substitutes?.length}`
        );

        for (const [idx, sub] of entry.substitutes.entries()) {
          assert.ok(
            typeof sub.name === 'string' && sub.name.trim().length > 0,
            `Entry "${key}" sub[${idx}] missing non-empty name`
          );
          assert.ok(
            Array.isArray(sub.components) && sub.components.length > 0,
            `Entry "${key}" sub[${idx}] missing non-empty components`
          );
          for (const [cIdx, comp] of sub.components.entries()) {
            const ratioVal = comp.multiplier ?? comp.ratio;
            assert.equal(
              typeof ratioVal,
              'number',
              `Entry "${key}" sub[${idx}].components[${cIdx}] ratio/multiplier must be numeric`
            );
            assert.ok(
              Number.isFinite(ratioVal) && ratioVal > 0,
              `Entry "${key}" sub[${idx}].components[${cIdx}] ratio/multiplier must be > 0, got ${ratioVal}`
            );
          }
          assert.ok(
            typeof sub.note === 'string' && sub.note.trim().length > 0,
            `Entry "${key}" sub[${idx}] missing non-empty note`
          );
          assert.ok(
            Array.isArray(sub.tags) && sub.tags.every((t: string) => validTags.has(t)),
            `Entry "${key}" sub[${idx}] has invalid tags: ${JSON.stringify(sub.tags)}`
          );
          assert.ok(
            validKosher.has(sub.kosherCategory),
            `Entry "${key}" sub[${idx}] has invalid kosherCategory: ${sub.kosherCategory}`
          );
        }
      }

      console.log(`[ASSERT]: All ${entries.length} STATIC_SUBSTITUTIONS entries passed integrity invariants`);
      console.log('[TEST END]: 1.1 passed');
    });

    test('1.2 normalizeHebrewIngredientName & getStaticSubstitutes for עדשים אדומות יבשות and פלפל אדום', () => {
      console.log('[TEST START]: 1.2 Normalization and static lookup');
      const norm1 = subMod.normalizeHebrewIngredientName('עדשים אדומות יבשות');
      const norm2 = subMod.normalizeHebrewIngredientName('פלפל אדום');
      console.log(`[ACT]: Normalized -> "${norm1}", "${norm2}"`);

      assert.equal(norm1, 'עדשים אדומות');
      assert.equal(norm2, 'פלפל אדום');

      const res1 = subMod.getStaticSubstitutes({ ingredientName: 'עדשים אדומות יבשות', amount: 1, unit: 'כוס' });
      const res2 = subMod.getStaticSubstitutes({ ingredientName: 'פלפל אדום', amount: 2, unit: "יח'" });
      assert.equal(res1.matched, true);
      assert.ok(res1.substitutes.length >= 2);
      assert.equal(res2.matched, true);
      assert.ok(res2.substitutes.length >= 2);
      console.log('[ASSERT]: Both normalized keys and getStaticSubstitutes matched=true');
      console.log('[TEST END]: 1.2 passed');
    });

    test('1.3 getCategoryFallbackSubstitutes returns category-level static substitutes for עדשים צרפתיות', () => {
      console.log('[TEST START]: 1.3 Category fallback substitutes');
      const fb = subMod.getCategoryFallbackSubstitutes({
        ingredientName: 'עדשים צרפתיות',
        amount: 1,
        unit: 'כוס',
      });
      console.log(`[ACT]: category=${fb.category}, count=${fb.substitutes.length}`);
      assert.equal(fb.matched, true);
      assert.equal(fb.category, 'legumes');
      assert.ok(fb.substitutes.length >= 1 && fb.substitutes.length <= 3);
      assert.equal(fb.substitutes[0].isCategoryFallback, true);
      console.log('[ASSERT]: Category fallback returned legumes substitutes');
      console.log('[TEST END]: 1.3 passed');
    });
  });

  // =========================================================================
  // 2. True Merge Logic (public/cooking-ingredients-merge.js)
  // =========================================================================
  describe('2. True Merge Logic (public/cooking-ingredients-merge.js)', () => {
    let mergeMod: typeof import('../../../../public/cooking-ingredients-merge.js');

    before(async () => {
      console.log('[SETUP / FIXTURE]: Importing public/cooking-ingredients-merge.js');
      mergeMod = await import(pathToFileURL(MERGE_PATH).href);
    });

    test('2.1 Same unit sum: 200 גרם עדשים אדומות + 150 גרם עדשים אדומות = 350 גרם', () => {
      console.log('[TEST START]: 2.1 Same unit sum');
      const recipes = [
        { id: 'r1', title: 'מרק עדשים', servings: 4, ingredients: ['200 גרם עדשים אדומות'] },
        { id: 'r2', title: 'דאל עדשים', servings: 4, ingredients: ['150 גרם עדשים אדומות'] },
      ];
      const merged = mergeMod.mergeCookingIngredients(recipes);
      assert.equal(merged.length, 1);
      assert.equal(merged[0].quantityText, '350 גרם');
      assert.equal(merged[0].sources.length, 2);
      console.log(`[ASSERT]: Merged quantityText="${merged[0].quantityText}"`);
      console.log('[TEST END]: 2.1 passed');
    });

    test('2.2 Unit conversion: 800 גרם + 0.5 ק"ג -> 1.3 ק"ג; 200 מ"ל + 1 כוס חלב -> 440 מ"ל', () => {
      console.log('[TEST START]: 2.2 Unit conversion across weight and liquid volume');
      const recipes = [
        {
          id: 'r1',
          title: 'לחם',
          servings: 4,
          ingredients: ['800 גרם קמח', '200 מ"ל חלב'],
        },
        {
          id: 'r2',
          title: 'עוגה',
          servings: 4,
          ingredients: ['0.5 ק"ג קמח', '1 כוס חלב'],
        },
      ];
      const merged = mergeMod.mergeCookingIngredients(recipes);
      const flour = merged.find((m: any) => m.name === 'קמח');
      const milk = merged.find((m: any) => m.name === 'חלב');
      assert.ok(flour, 'Expected flour row');
      assert.ok(milk, 'Expected milk row');
      assert.equal(flour.quantityText, '1.3 ק"ג');
      assert.equal(milk.quantityText, '440 מ"ל');
      console.log(`[ASSERT]: flour="${flour.quantityText}", milk="${milk.quantityText}"`);
      console.log('[TEST END]: 2.2 passed');
    });

    test('2.3 Mixed incompatible units & synonyms/plurals: 2 יח\' עגבנייה + 100 גרם עגבניות', () => {
      console.log('[TEST START]: 2.3 Mixed incompatible units and plural synonym merge');
      const recipes = [
        { id: 'r1', title: 'סלט', servings: 2, ingredients: ["2 יח' עגבנייה"] },
        { id: 'r2', title: 'רוטב', servings: 2, ingredients: ['100 גרם עגבניות'] },
      ];
      const merged = mergeMod.mergeCookingIngredients(recipes);
      assert.equal(merged.length, 1);
      assert.equal(merged[0].sources.length, 2);
      assert.ok(
        merged[0].quantityText.includes("2 יח'") && merged[0].quantityText.includes('100 גרם'),
        `Expected both buckets in "${merged[0].quantityText}"`
      );
      assert.equal(merged[0].quantityText, "2 יח' + 100 גרם");
      console.log(`[ASSERT]: Merged mixed units="${merged[0].quantityText}", sources=${merged[0].sources.length}`);
      console.log('[TEST END]: 2.3 passed');
    });

    test('2.4 Scaling by servings (servingMultipliersByRecipeId)', () => {
      console.log('[TEST START]: 2.4 Scaling by servingMultipliersByRecipeId');
      const recipes = [
        { id: 'r1', title: 'שקשוקה', servings: 4, ingredients: ['200 גרם עגבניות'] },
        { id: 'r2', title: 'סלט', servings: 4, ingredients: ['100 גרם עגבנייה'] },
      ];
      const trayState = {
        items: [],
        servingMultipliersByRecipeId: { r1: 2, r2: 1.5 },
      };
      const merged = mergeMod.mergeCookingIngredients(recipes, trayState);
      assert.equal(merged.length, 1);
      assert.equal(merged[0].quantityText, '550 גרם');
      console.log(`[ASSERT]: Scaled sum = "${merged[0].quantityText}" (200*2 + 100*1.5 = 550)`);
      console.log('[TEST END]: 2.4 passed');
    });

    test('2.5 "לפי הטעם" items merge without numeric sum & unknown ingredient stays separate', () => {
      console.log('[TEST START]: 2.5 לפי הטעם merge and unknown ingredient isolation');
      const recipes = [
        { id: 'r1', title: 'אורז', servings: 4, ingredients: ['מלח לפי הטעם', '100 גרם זעפרן נדיר'] },
        { id: 'r2', title: 'מרק', servings: 4, ingredients: ['מלח לפי הטעם'] },
      ];
      const merged = mergeMod.mergeCookingIngredients(recipes);
      const salt = merged.find((m: any) => m.name === 'מלח');
      const saffron = merged.find((m: any) => m.name.includes('זעפרן נדיר'));
      assert.ok(salt, 'Expected salt row');
      assert.equal(salt.toTaste, true);
      assert.equal(salt.quantityText, 'לפי הטעם');
      assert.equal(salt.sources.length, 2);
      assert.ok(saffron, 'Expected unknown ingredient row');
      assert.equal(saffron.sources.length, 1);
      console.log('[ASSERT]: לפי הטעם merged cleanly and unknown ingredient stayed in its own row');
      console.log('[TEST END]: 2.5 passed');
    });
  });

  // =========================================================================
  // 3. Backend AI Fallback Endpoint (MOCK_GEMINI_IN_TEST=1)
  // =========================================================================
  describe('3. Backend POST /api/v1/recipes/ingredient-substitutes (MOCK_GEMINI_IN_TEST=1)', { concurrency: 1 }, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let origFetch: typeof globalThis.fetch;
    let origMockFlag: string | undefined;
    let origGeminiKey: string | undefined;
    let origOpenAiKey: string | undefined;

    before(async () => {
      console.log('[SETUP / FIXTURE]: Building Fastify app for ingredient-substitutes AI fallback tests');
      app = await buildApp();
      await app.ready();
    });

    beforeEach(() => {
      origFetch = globalThis.fetch;
      origMockFlag = process.env.MOCK_GEMINI_IN_TEST;
      origGeminiKey = process.env.GEMINI_API_KEY;
      origOpenAiKey = process.env.OPENAI_API_KEY;

      process.env.MOCK_GEMINI_IN_TEST = '1';
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      delete process.env.OPENAI_API_KEY;
    });

    afterEach(() => {
      globalThis.fetch = origFetch;
      if (origMockFlag === undefined) delete process.env.MOCK_GEMINI_IN_TEST;
      else process.env.MOCK_GEMINI_IN_TEST = origMockFlag;
      if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = origGeminiKey;
      if (origOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = origOpenAiKey;
    });

    after(async () => {
      await app.close();
      console.log('[CLEANUP / TEARDOWN]: Fastify app closed');
    });

    test('3.1 Success (mocked Gemini 200): 200, cached:false then cached:true, respects kosherConstraint=parve, works for guest', async () => {
      console.log('[TEST START]: 3.1 Mocked Gemini 200 + parve kosher filtering + cache hit + guest access');
      let fetchCalls = 0;
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        substitutes: [
                          {
                            substitute: 'חמאת קוקוס',
                            ratio: 'יחס 1:1',
                            ratioMultiplier: 1,
                            tags: ['closest', 'df', 'vegan'],
                            note: 'מתאים לאפייה פרווה.',
                            kosherCategory: 'parve',
                          },
                          {
                            substitute: 'גבינת מסקרפונה',
                            ratio: 'יחס 1:1',
                            ratioMultiplier: 1,
                            tags: ['closest'],
                            note: 'חלבי - אמור להיות מסונן בפרווה.',
                            kosherCategory: 'dairy',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const payload = {
        ingredientName: `מרכיב_ייחודי_בדיקה_200_${Date.now()}`,
        recipeTitle: 'עוגה פרווה',
        kosherConstraint: 'parve',
      };

      const res1 = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload,
      });
      assert.equal(res1.statusCode, 200);
      const body1 = res1.json();
      assert.equal(body1.cached, false);
      assert.ok(Array.isArray(body1.substitutes) && body1.substitutes.length === 1);
      assert.equal(body1.substitutes[0].substitute, 'חמאת קוקוס');
      assert.ok(body1.substitutes.every((s: any) => s.kosherCategory !== 'dairy'));
      assert.equal(fetchCalls, 1);

      const res2 = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload,
      });
      assert.equal(res2.statusCode, 200);
      const body2 = res2.json();
      assert.equal(body2.cached, true);
      assert.equal(fetchCalls, 1, 'Second identical call must hit cache without calling fetch');

      console.log('[ASSERT]: Guest call succeeded, dairy filtered out in parve mode, second call cached without fetch');
      console.log('[TEST END]: 3.1 passed');
    });

    test('3.2 429 Rate Limit: returns 429 AI_RATE_LIMITED with numeric retryAfter and is NOT cached', async () => {
      console.log('[TEST START]: 3.2 Mocked Gemini 429 rate limit and no-cache behavior');
      let mode: 'rate_limit' | 'ok' = 'rate_limit';
      globalThis.fetch = (async () => {
        if (mode === 'rate_limit') {
          return new Response('Too Many Requests', {
            status: 429,
            headers: { 'Retry-After': '15' },
          });
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        substitutes: [
                          {
                            substitute: 'תחליף תקין אחרי 429',
                            ratio: 'יחס 1:1',
                            ratioMultiplier: 1,
                            tags: ['closest'],
                            note: 'הצלחה אחרי שגיאת 429.',
                            kosherCategory: 'parve',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const payload = { ingredientName: `מרכיב_429_${Date.now()}` };
      const res429 = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload,
      });
      assert.equal(res429.statusCode, 429);
      const errBody = res429.json();
      assert.equal(errBody.error, 'AI_RATE_LIMITED');
      assert.equal(typeof errBody.retryAfter, 'number');
      assert.ok(errBody.retryAfter > 0);

      mode = 'ok';
      const resRecovery = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload,
      });
      assert.equal(resRecovery.statusCode, 200);
      assert.equal(resRecovery.json().cached, false);
      console.log('[ASSERT]: 429 returned AI_RATE_LIMITED + numeric retryAfter and was not cached');
      console.log('[TEST END]: 3.2 passed');
    });

    test('3.3 Timeout: mocked fetch throwing AbortError returns 504 AI_TIMEOUT and is NOT cached', async () => {
      console.log('[TEST START]: 3.3 Mocked fetch AbortError -> 504 AI_TIMEOUT');
      let shouldTimeout = true;
      globalThis.fetch = (async () => {
        if (shouldTimeout) {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          throw err;
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        substitutes: [
                          {
                            substitute: 'תחליף אחרי timeout',
                            ratio: 'יחס 1:1',
                            ratioMultiplier: 1,
                            tags: ['closest'],
                            note: 'שוחזר בהצלחה.',
                            kosherCategory: 'parve',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const payload = { ingredientName: `מרכיב_timeout_${Date.now()}` };
      const resTimeout = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload,
      });
      assert.equal(resTimeout.statusCode, 504);
      assert.equal(resTimeout.json().error, 'AI_TIMEOUT');

      shouldTimeout = false;
      const resRecovery = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload,
      });
      assert.equal(resRecovery.statusCode, 200);
      assert.equal(resRecovery.json().cached, false);
      console.log('[ASSERT]: Timeout returned 504 AI_TIMEOUT and was not cached');
      console.log('[TEST END]: 3.3 passed');
    });

    test('3.4 Bad JSON: mocked Gemini invalid JSON returns 502 AI_BAD_RESPONSE and is NOT cached', async () => {
      console.log('[TEST START]: 3.4 Mocked Gemini invalid JSON -> 502 AI_BAD_RESPONSE');
      let badJson = true;
      globalThis.fetch = (async () => {
        if (badJson) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: '{ invalid json :::' }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        substitutes: [
                          {
                            substitute: 'תחליף אחרי JSON שגוי',
                            ratio: 'יחס 1:1',
                            ratioMultiplier: 1,
                            tags: ['closest'],
                            note: 'שוחזר בהצלחה.',
                            kosherCategory: 'parve',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const payload = { ingredientName: `מרכיב_badjson_${Date.now()}` };
      const resBad = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload,
      });
      assert.equal(resBad.statusCode, 502);
      assert.equal(resBad.json().error, 'AI_BAD_RESPONSE');

      badJson = false;
      const resRecovery = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload,
      });
      assert.equal(resRecovery.statusCode, 200);
      assert.equal(resRecovery.json().cached, false);
      console.log('[ASSERT]: Bad JSON returned 502 AI_BAD_RESPONSE and was not cached');
      console.log('[TEST END]: 3.4 passed');
    });

    test('3.5 Missing API keys: returns 503 AI_NOT_CONFIGURED', async () => {
      console.log('[TEST START]: 3.5 Missing GEMINI_API_KEY and OPENAI_API_KEY -> 503 AI_NOT_CONFIGURED');
      delete process.env.GEMINI_API_KEY;
      delete process.env.OPENAI_API_KEY;

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload: { ingredientName: `מרכיב_ללא_מפתח_${Date.now()}` },
      });
      assert.equal(res.statusCode, 503);
      assert.equal(res.json().error, 'AI_NOT_CONFIGURED');
      console.log('[ASSERT]: Missing keys returned 503 AI_NOT_CONFIGURED');
      console.log('[TEST END]: 3.5 passed');
    });
  });

  // =========================================================================
  // 4. Client Error Mapping & Sheet UI Checks
  // =========================================================================
  describe('4. Client Error Mapping (fetchAiSubstitutes) & Sheet UI Checks (public/app.html)', () => {
    let subMod: typeof import('../../../../public/ingredient-substitutions.js');
    let origStorage: PropertyDescriptor | undefined;
    let origNavigator: PropertyDescriptor | undefined;
    let origFetch: typeof globalThis.fetch;
    let mockStorage: ReturnType<typeof createMockStorage>;

    before(async () => {
      origStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
      origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      mockStorage = createMockStorage();
      Object.defineProperty(globalThis, 'localStorage', {
        value: mockStorage,
        configurable: true,
        writable: true,
      });
      subMod = await import(pathToFileURL(SUBSTITUTIONS_PATH).href);
    });

    beforeEach(() => {
      origFetch = globalThis.fetch;
      mockStorage.clear();
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
        writable: true,
      });
    });

    afterEach(() => {
      globalThis.fetch = origFetch;
    });

    after(() => {
      if (origStorage) Object.defineProperty(globalThis, 'localStorage', origStorage);
      else delete (globalThis as any).localStorage;
      if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
      else delete (globalThis as any).navigator;
    });

    test('4.1 fetchAiSubstitutes maps AI_RATE_LIMITED, AI_TIMEOUT, AI_NOT_CONFIGURED, AI_UPSTREAM_ERROR, AI_BAD_RESPONSE, and OFFLINE', async () => {
      console.log('[TEST START]: 4.1 Client error code -> Hebrew message mapping');

      // 1. AI_RATE_LIMITED
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'AI_RATE_LIMITED', retryAfter: 12 }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const rRate = await subMod.fetchAiSubstitutes({ ingredientName: 'מרכיב_1' });
      assert.equal(rRate.ok, false);
      assert.equal(rRate.errorCode, 'AI_RATE_LIMITED');
      assert.ok(rRate.errorHebrew.includes('12'));

      // 2. AI_TIMEOUT (via AbortError)
      globalThis.fetch = (async () => {
        const err = new Error('Timed out');
        err.name = 'TimeoutError';
        throw err;
      }) as typeof fetch;
      const rTimeout = await subMod.fetchAiSubstitutes({ ingredientName: 'מרכיב_2' });
      assert.equal(rTimeout.ok, false);
      assert.equal(rTimeout.errorCode, 'AI_TIMEOUT');
      assert.equal(rTimeout.errorHebrew, 'ה-AI לקח יותר מדי זמן, נסו שוב');

      // 3. AI_NOT_CONFIGURED
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'AI_NOT_CONFIGURED' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const rNotCfg = await subMod.fetchAiSubstitutes({ ingredientName: 'מרכיב_3' });
      assert.equal(rNotCfg.ok, false);
      assert.equal(rNotCfg.errorCode, 'AI_NOT_CONFIGURED');
      assert.equal(rNotCfg.errorHebrew, 'שירות ה-AI אינו זמין כרגע');

      // 4. AI_UPSTREAM_ERROR
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'AI_UPSTREAM_ERROR' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const rUpstream = await subMod.fetchAiSubstitutes({ ingredientName: 'מרכיב_4' });
      assert.equal(rUpstream.ok, false);
      assert.equal(rUpstream.errorCode, 'AI_UPSTREAM_ERROR');
      assert.equal(rUpstream.errorHebrew, 'שירות ה-AI אינו זמין כרגע');

      // 5. AI_BAD_RESPONSE
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'AI_BAD_RESPONSE' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const rBad = await subMod.fetchAiSubstitutes({ ingredientName: 'מרכיב_5' });
      assert.equal(rBad.ok, false);
      assert.equal(rBad.errorCode, 'AI_BAD_RESPONSE');
      assert.equal(rBad.errorHebrew, 'שירות ה-AI אינו זמין כרגע');

      // 6. OFFLINE
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: false },
        configurable: true,
        writable: true,
      });
      const rOffline = await subMod.fetchAiSubstitutes({ ingredientName: 'מרכיב_6' });
      assert.equal(rOffline.ok, false);
      assert.equal(rOffline.errorCode, 'OFFLINE');
      assert.equal(rOffline.errorHebrew, 'אין חיבור לאינטרנט');

      // Ensure failures were not cached
      assert.equal(mockStorage.getItem(subMod.AI_CACHE_STORAGE_KEY), null);
      console.log('[ASSERT]: All 6 error codes mapped accurately and none were cached');
      console.log('[TEST END]: 4.1 passed');
    });

    test('4.2 public/app.html contains required UI strings and v2.5.5 (Build 69) badge unchanged', () => {
      console.log('[TEST START]: 4.2 Sheet UI & version badge verification in public/app.html');
      const html = fs.readFileSync(APP_HTML_PATH, 'utf8');
      assert.ok(html.includes('נסה שוב'), 'Missing "נסה שוב" in app.html');
      assert.ok(
        html.includes('הצעות כלליות מקטגוריה דומה'),
        'Missing "הצעות כלליות מקטגוריה דומה" in app.html'
      );
      assert.ok(html.includes('קוד:'), 'Missing "קוד:" in app.html');
      assert.ok(html.includes('v2.5.5 (Build 69)'), 'Missing "v2.5.5 (Build 69)" in app.html');
      console.log('[ASSERT]: All required UI strings and version badge verified in public/app.html');
      console.log('[TEST END]: 4.2 passed');
    });
  });
});
