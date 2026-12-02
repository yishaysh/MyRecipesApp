import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const RATINGS_UI_PATH = path.join(REPO_ROOT, 'public', 'recipe-ratings-ui.js');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');

function createMockContainer() {
  return {
    innerHTML: '',
    listeners: new Map<string, Function[]>(),
    addEventListener(type: string, fn: Function) {
      const arr = this.listeners.get(type) || [];
      arr.push(fn);
      this.listeners.set(type, arr);
    },
    removeEventListener() {},
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
  };
}

describe('MyRecipesApp v2.5.5 (Build 69) — myRating Display & Share Revoke Refresh', () => {
  it('1. mountRecipeRatingWidget honors server myRating=N on initial mount and update(), plus empty state when myRating=null', async () => {
    console.log('[TEST START]: myRating=N mount & update in recipe-ratings-ui.js');
    const mod = await import(pathToFileURL(RATINGS_UI_PATH).href);
    const { mountRecipeRatingWidget, renderCardRatingBadge } = mod;

    // A1: Mount with server payload using myRating=4 (no userRating property)
    const el1 = createMockContainer();
    const handle = mountRecipeRatingWidget(el1, {
      recipeId: 'rec-dubai-choc',
      isLoggedIn: true,
      isOwner: false,
      ratingSummary: {
        eligible: true,
        average: 4.5,
        hasRatings: true,
        hasEnoughRaters: false,
        myRating: 4,
      },
      onRate: async (stars: number) => ({
        eligible: true,
        average: stars,
        hasRatings: true,
        hasEnoughRaters: false,
        myRating: stars,
      }),
      onRemove: async () => ({
        eligible: true,
        average: null,
        hasRatings: false,
        hasEnoughRaters: false,
        myRating: null,
      }),
    });

    assert.ok(el1.innerHTML.includes('הדירוג שלך: 4 כוכבים'), 'Must show "הדירוג שלך: 4 כוכבים" from myRating=4');
    assert.ok(el1.innerHTML.includes('data-action="remove-rating"'), 'Must show remove button when myRating=4');
    const activeCount4 = (el1.innerHTML.match(/rr-star-btn is-active/g) || []).length;
    assert.equal(activeCount4, 4, 'Must render exactly 4 filled stars');

    // A4: Update with server response myRating=2
    handle.update({
      eligible: true,
      average: 3.3,
      hasRatings: true,
      hasEnoughRaters: false,
      myRating: 2,
    });
    assert.ok(el1.innerHTML.includes('הדירוג שלך: 2 כוכבים'), 'Must update to 2 stars');
    assert.equal((el1.innerHTML.match(/rr-star-btn is-active/g) || []).length, 2);

    // A2 / A3: Update with myRating=null (removed)
    handle.update({
      eligible: true,
      average: null,
      hasRatings: false,
      hasEnoughRaters: false,
      myRating: null,
    });
    assert.equal((el1.innerHTML.match(/rr-star-btn is-active/g) || []).length, 0, 'Must show 0 filled stars when myRating=null');
    assert.ok(!el1.innerHTML.includes('data-action="remove-rating"'), 'Must hide remove button when myRating=null');
    assert.ok(el1.innerHTML.includes('היו הראשונים לדרג'), 'Must show prompt text when unrated');

    // Under-10-raters rule: count omitted -> score only, no count
    const under10Badge = renderCardRatingBadge({
      eligible: true,
      hasRatings: true,
      average: 4.5,
      hasEnoughRaters: false,
    });
    assert.ok(under10Badge.includes('4.5'), 'Under-10 badge must show score');
    assert.ok(!under10Badge.includes('rr-card-badge-count'), 'Under-10 badge must NOT show count');

    console.log('[ASSERT]: myRating=N, empty state, and under-10-raters rule PASS');
    console.log('[TEST END]');
  });

  it('2. app.html revokeMyShare updates __mySharesCache & DOM immediately before async refetch with cache:no-store', () => {
    console.log('[TEST START]: Finding 2 immediate share revoke UI update in app.html');
    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');
    assert.ok(appHtml.includes('v2.5.5 (Build 69)'), 'app.html must show v2.5.5 (Build 69)');
    assert.ok(appHtml.includes("cache: 'no-store'"), 'renderMySharesSection must use cache: no-store');
    assert.ok(
      appHtml.includes("status: 'revoked'") && appHtml.includes('renderMySharesList('),
      'revokeMyShare must immediately update status to revoked and re-render list'
    );
    assert.ok(
      appHtml.includes('t.id === targetRecipeId || (t.recipe && t.recipe.id === targetRecipeId)'),
      'applyUpdatedRatingSummary must match trend by t.id or t.recipe.id'
    );
    console.log('[ASSERT]: Finding 2 & version wiring PASS');
    console.log('[TEST END]');
  });
});
