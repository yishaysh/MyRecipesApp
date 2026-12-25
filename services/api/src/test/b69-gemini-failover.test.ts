import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkGeminiModelsHealth,
  discoverGeminiFlashModels,
  LlmParserService,
  resetGeminiModelDiscoveryCacheForTest,
  resolveGeminiModelsToTry,
} from '../services/llm-parser.service.js';
import { buildApp } from '../app.js';

describe('MyRecipesApp v2.5.5 (Build 69) — Gemini 503 High-Demand Failover QA', () => {
  const originalFetch = globalThis.fetch;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalOpenaiKey = process.env.OPENAI_API_KEY;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    if (originalOpenaiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenaiKey;
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('1. LlmParserService fails over from 503 high-demand model to gemini-2.5-flash-lite / gemini-2.0-flash', async () => {
    console.log('[TEST START]: 1. Gemini 503 failover across models');
    process.env.NODE_ENV = 'development';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    delete process.env.OPENAI_API_KEY;

    const calledModels: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      const m = url.match(/models\/([^:]+):generateContent/);
      if (m) calledModels.push(m[1]);

      if (m && m[1] === 'gemini-2.5-flash') {
        return new Response(
          JSON.stringify({
            error: { code: 503, message: 'This model is currently experiencing high demand.', status: 'UNAVAILABLE' },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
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
                      isRecipe: true,
                      title: 'פסטה רוטב עגבניות',
                      description: 'מתכון מהיר',
                      difficulty: 'קל',
                      timeEstimated: false,
                      servings: 2,
                      prepTimeMinutes: 5,
                      cookTimeMinutes: 15,
                      ingredients: [
                        { id: 'ing_1', name: 'פסטה', amount: 250, unit: 'גרם', category: 'pantry', group: null, originalText: '250 גרם פסטה' },
                        { id: 'ing_2', name: 'רוטב עגבניות', amount: 200, unit: 'מ"ל', category: 'pantry', group: null, originalText: '200 מ"ל רוטב עגבניות' },
                        { id: 'ing_3', name: 'שמן זית', amount: 2, unit: 'כפות', category: 'pantry', group: null, originalText: '2 כפות שמן זית' },
                      ],
                      instructions: [
                        { stepNumber: 1, instruction: 'מבשלים את הפסטה במים רותחים 10 דקות ומסננים.', durationMinutes: 10, tip: null },
                        { stepNumber: 2, instruction: 'מחממים את רוטב העגבניות עם שמן הזית ומערבבים עם הפסטה.', durationMinutes: 5, tip: null },
                      ],
                      tags: ['פסטה'],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as any;

    const parser = new LlmParserService();
    const recipe = await parser.parseToRecipe({
      platform: 'web',
      sourceUrl: 'https://example.com/pasta',
      captionText: '250 גרם פסטה, מבשלים 10 דקות',
    });

    assert.equal(recipe.title, 'פסטה רוטב עגבניות');
    assert.ok(calledModels.includes('gemini-2.5-flash'), 'Expected gemini-2.5-flash to be tried first');
    assert.ok(calledModels.includes('gemini-2.5-flash-lite'), 'Expected failover to gemini-2.5-flash-lite on 503');
    console.log('[ASSERT]: Failover succeeded via models:', calledModels.join(' -> '));
    console.log('[TEST END]: 1. PASS');
  });

  it('2. POST /api/v1/recipes/fast-parse returns clean Hebrew 503 when all Gemini models return 503 UNAVAILABLE', async () => {
    console.log('[TEST START]: 2. Clean Hebrew 503 when all Gemini models are overloaded');
    process.env.NODE_ENV = 'development';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    delete process.env.OPENAI_API_KEY;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: { code: 503, message: 'This model is currently experiencing high demand.', status: 'UNAVAILABLE' },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      )) as any;

    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/extract-content',
        payload: {
          text: 'שקשוקה עם 4 ביצים, 3 עגבניות, שום ושמן זית. מבשלים במחבת 15 דקות.',
        },
      });
      assert.equal(res.statusCode, 503);
      const body = res.json();
      assert.equal(body.code, 'AI_TEMPORARILY_UNAVAILABLE');
      assert.match(body.message, /שירות ה-AI עמוס זמנית/);
      console.log('[ASSERT]: Clean Hebrew 503 returned:', body.message);
      console.log('[TEST END]: 2. PASS');
    } finally {
      await app.close();
    }
  });

  it('3. POST /api/v1/recipes/ingredient-substitutes accepts activeFilter="all" without 400 validation error', async () => {
    console.log('[TEST START]: 3. ingredient-substitutes activeFilter="all" acceptance');
    process.env.NODE_ENV = 'test';
    delete process.env.MOCK_GEMINI_IN_TEST;
    delete process.env.FORCE_LIVE_SUBSTITUTES_IN_TEST;

    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/recipes/ingredient-substitutes',
        payload: {
          ingredientName: 'עדשים ירוקות',
          activeFilter: 'all',
        },
      });
      assert.equal(res.statusCode, 200);
      const body = res.json();
      assert.ok(Array.isArray(body.substitutes) && body.substitutes.length > 0);
      console.log('[ASSERT]: activeFilter="all" accepted with HTTP 200');
      console.log('[TEST END]: 3. PASS');
    } finally {
      await app.close();
    }
  });

  it('4. GEMINI_MODELS env var override puts custom models first in resolveGeminiModelsToTry', async () => {
    console.log('[TEST START]: 4. GEMINI_MODELS env override');
    const origEnv = process.env.GEMINI_MODELS;
    process.env.GEMINI_MODELS = 'gemini-custom-flash, gemini-2.5-flash';
    try {
      const models = await resolveGeminiModelsToTry('test-key');
      assert.equal(models[0], 'gemini-custom-flash');
      assert.equal(models[1], 'gemini-2.5-flash');
      assert.ok(models.includes('gemini-flash-latest'));
      console.log('[ASSERT]: GEMINI_MODELS priority verified:', models.slice(0, 4).join(', '));
      console.log('[TEST END]: 4. PASS');
    } finally {
      if (origEnv === undefined) delete process.env.GEMINI_MODELS;
      else process.env.GEMINI_MODELS = origEnv;
    }
  });

  it('5. Dynamic ListModels discovery caches and prioritizes newer Gemini Flash models + health check detects missing', async () => {
    console.log('[TEST START]: 5. Dynamic ListModels discovery & health check');
    resetGeminiModelDiscoveryCacheForTest();

    let listModelsCalls = 0;
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('/v1beta/models?')) {
        listModelsCalls++;
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.0-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash-tts', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-1.5-flash', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as any;

    try {
      const first = await discoverGeminiFlashModels('test-key', { allowInTest: true });
      const second = await discoverGeminiFlashModels('test-key', { allowInTest: true });
      assert.equal(listModelsCalls, 1, 'Expected ListModels response to be cached for 6h');
      assert.equal(first[0], 'gemini-3.0-flash', 'Expected newer gemini-3.0-flash to sort first');
      assert.ok(!first.includes('gemini-2.5-flash-tts'), 'Expected TTS model to be filtered out');
      assert.ok(!first.includes('gemini-1.5-flash'), 'Expected legacy 1.5 model to be filtered out');
      assert.deepEqual(first, second);

      const health = await checkGeminiModelsHealth('test-key', { allowInTest: true });
      assert.equal(health.ok, false);
      assert.ok(health.missingModels.includes('gemini-2.0-flash'));
      console.log('[ASSERT]: Discovery & health check verified; missingModels=', health.missingModels.join(', '));
      console.log('[TEST END]: 5. PASS');
    } finally {
      resetGeminiModelDiscoveryCacheForTest();
    }
  });

  it('6. Stable GA Flash models rank ahead of preview models (e.g. gemini-2.5-flash beats gemini-3-flash-preview)', async () => {
    console.log('[TEST START]: 6. Stable GA Flash models rank ahead of preview models');
    resetGeminiModelDiscoveryCacheForTest();

    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('/v1beta/models?')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.1-flash-lite-preview', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as any;

    try {
      const models = await discoverGeminiFlashModels('test-key', { allowInTest: true });
      assert.equal(models[0], 'gemini-2.5-flash', 'Expected stable gemini-2.5-flash to rank ahead of preview models');
      assert.equal(models[1], 'gemini-2.5-flash-lite', 'Expected stable gemini-2.5-flash-lite to rank ahead of preview models');
      assert.ok(
        models.indexOf('gemini-2.5-flash') < models.indexOf('gemini-3-flash-preview'),
        'Preview model must not preempt stable GA model'
      );
      console.log('[ASSERT]: Stable models prioritized:', models.join(' > '));
      console.log('[TEST END]: 6. PASS');
    } finally {
      resetGeminiModelDiscoveryCacheForTest();
    }
  });
});
