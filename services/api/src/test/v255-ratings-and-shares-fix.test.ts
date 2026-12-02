import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const RATINGS_UI_PATH = path.join(REPO_ROOT, 'public', 'recipe-ratings-ui.js');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const SW_JS_PATH = path.join(REPO_ROOT, 'public', 'sw.js');

function createMockDom() {
  const createEl = (tag: string) => {
    const attrs: Record<string, string> = {};
    const children: any[] = [];
    const el: any = {
      tagName: tag.toUpperCase(),
      id: '',
      textContent: '',
      innerHTML: '',
      children,
      style: {},
      dataset: {},
      setAttribute(k: string, v: string) { attrs[k] = String(v); },
      getAttribute(k: string) { return attrs[k] ?? null; },
      appendChild(c: any) { children.push(c); return c; },
      querySelectorAll() { return []; },
      querySelector() { return null; },
      addEventListener() {},
      removeEventListener() {},
    };
    return el;
  };
  const head = createEl('head');
  const doc: any = {
    head,
    getElementById(id: string) {
      return head.children.find((c: any) => c.id === id) || null;
    },
    createElement: createEl,
  };
  (globalThis as any).document = doc;
  return () => { delete (globalThis as any).document; };
}

function createInteractiveContainer() {
  let currentHtml = '';
  const listeners: Record<string, Function[]> = {};
  const el: any = {
    set innerHTML(val: string) { currentHtml = String(val); },
    get innerHTML() { return currentHtml; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    addEventListener(type: string, fn: Function) {
      listeners[type] = listeners[type] || [];
      listeners[type].push(fn);
    },
    removeEventListener() {},
  };
  return el;
}

describe('MyRecipesApp v2.5.5 (Build 69) — myRating Display & Share Revoke Refresh', () => {
  test('mountRecipeRatingWidget renders filled stars, label, and remove button from server myRating (and clears on remove)', async () => {
    console.log('[TEST START]: mountRecipeRatingWidget myRating=4 / rate / change / remove');
    const cleanup = createMockDom();
    try {
      const mod = await import(pathToFileURL(RATINGS_UI_PATH).href + '?v=' + Date.now());
      const container = createInteractiveContainer();

      // 1. Mount with server-style myRating=4 (no userRating field)
      const handle = mod.mountRecipeRatingWidget(container, {
        recipeId: 'rec-dubai-choc',
        ratingSummary: {
          eligible: true,
          hasRatings: true,
          average: 4.0,
          hasEnoughRaters: false,
          myRating: 4,
        },
        isLoggedIn: true,
        isOwner: false,
        onRate: async (stars: number) => ({
          eligible: true,
          hasRatings: true,
          average: stars,
          hasEnoughRaters: false,
          myRating: stars,
        }),
        onRemove: async () => ({
          eligible: true,
          hasRatings: false,
          average: null,
          hasEnoughRaters: false,
          myRating: null,
        }),
      });

      const activeStars4 = (container.innerHTML.match(/class="rr-star-btn is-active"/g) || []).length;
      assert.equal(activeStars4, 4, 'myRating=4 must render exactly 4 active stars');
      assert.ok(container.innerHTML.includes('הדירוג שלך: 4 כוכבים'), 'Must show own rating label for 4 stars');
      assert.ok(container.innerHTML.includes('הסר דירוג'), 'Must show remove button when myRating is present');

      // 2. Update with myRating=null (no own rating, but existing ratings)
      handle.update({
        eligible: true,
        hasRatings: true,
        average: 4.5,
        hasEnoughRaters: false,
        myRating: null,
      });
      const activeStars0 = (container.innerHTML.match(/class="rr-star-btn is-active"/g) || []).length;
      assert.equal(activeStars0, 0, 'myRating=null must render 0 active stars');
      assert.ok(container.innerHTML.includes('לחצו על כוכב כדי לדרג'), 'Must show click-to-rate prompt');
      assert.ok(!container.innerHTML.includes('הסר דירוג'), 'Must NOT show remove button when myRating is null');

      // 3. Update to myRating=5
      handle.update({
        eligible: true,
        hasRatings: true,
        average: 5.0,
        hasEnoughRaters: false,
        myRating: 5,
      });
      const activeStars5 = (container.innerHTML.match(/class="rr-star-btn is-active"/g) || []).length;
      assert.equal(activeStars5, 5, 'myRating=5 must render 5 active stars');
      assert.ok(container.innerHTML.includes('הדירוג שלך: 5 כוכבים'));

      // 4. Under-10-raters rule intact on card badge
      const badgeUnder10 = mod.renderCardRatingBadge({
        eligible: true,
        hasRatings: true,
        average: 4.5,
        hasEnoughRaters: false,
      });
      assert.ok(badgeUnder10.includes('4.5') && !badgeUnder10.includes('('), 'Under-10-raters card badge must show score only');
      console.log('[ASSERT]: myRating widget states & under-10-raters rule PASS');
    } finally {
      cleanup();
    }
  });

  test('app.html & sw.js: Finding 2 immediate share revoke refresh + v2.5.5 Build 69 version', () => {
    console.log('[TEST START]: Finding 2 share revoke refresh & v2.5.5 Build 69 checks');
    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    const swJs = fs.readFileSync(SW_JS_PATH, 'utf8');

    assert.ok(appHtml.includes('v2.5.5 (Build 69)'), 'app.html must show v2.5.5 (Build 69)');
    assert.ok(swJs.includes('v2.5.5 (Build 69)'), 'sw.js must use v2.5.5 (Build 69)');
    assert.ok(appHtml.includes("cache: 'no-store'"), 'renderMySharesSection must fetch shares with cache: no-store');
    assert.ok(appHtml.includes('renderMySharesList('), 'revokeMyShare must immediately re-render shares list');
    assert.ok(appHtml.includes("status: 'revoked'"), 'revokeMyShare must mark cached item revoked immediately');
    console.log('[ASSERT]: Finding 2 & version checks PASS');
  });
});
