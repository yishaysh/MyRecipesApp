import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const RATINGS_UI_PATH = path.join(REPO_ROOT, 'public', 'recipe-ratings-ui.js');

/**
 * Lightweight mock DOM environment sufficient to mount and interact with
 * mountRecipeRatingWidget without requiring jsdom.
 */
function createMockDom() {
  const headChildren: Array<{ id?: string; textContent?: string }> = [];
  const doc = {
    head: {
      appendChild(el: { id?: string; textContent?: string }) {
        headChildren.push(el);
      },
    },
    getElementById(id: string) {
      return headChildren.find((c) => c.id === id) || null;
    },
    createElement(tag: string) {
      return { tagName: tag.toUpperCase(), id: '', textContent: '' };
    },
  };

  class MockElement {
    private _html = '';
    private _listeners = new Map<string, Array<(e: unknown) => void>>();

    get innerHTML() {
      return this._html;
    }

    set innerHTML(val: string) {
      this._html = String(val);
    }

    addEventListener(type: string, fn: (e: unknown) => void) {
      const list = this._listeners.get(type) || [];
      list.push(fn);
      this._listeners.set(type, list);
    }

    removeEventListener(type: string, fn: (e: unknown) => void) {
      const list = this._listeners.get(type) || [];
      this._listeners.set(
        type,
        list.filter((item) => item !== fn)
      );
    }

    contains(node: unknown) {
      return Boolean(node);
    }

    querySelectorAll(selector: string) {
      if (selector === '.rr-star-btn') {
        const matches = [...this._html.matchAll(/data-star="(\d)"/g)];
        return matches.map((m) => ({
          getAttribute: (attr: string) => (attr === 'data-star' ? m[1] : null),
          classList: { toggle() {} },
          querySelector: () => ({ setAttribute() {} }),
        }));
      }
      return [];
    }

    querySelector(selector: string) {
      const starMatch = selector.match(/\.rr-star-btn\[data-star="(\d)"\]/);
      if (starMatch) {
        const star = starMatch[1];
        if (!this._html.includes(`data-star="${star}"`)) return null;
        return {
          getAttribute: (attr: string) => (attr === 'data-star' ? star : null),
          focus() {},
        };
      }
      return null;
    }

    clickStar(star: number) {
      const starBtn = {
        getAttribute: (attr: string) => (attr === 'data-star' ? String(star) : null),
        closest: (sel: string) => (sel === '.rr-star-btn' ? starBtn : null),
      };
      const handlers = this._listeners.get('click') || [];
      handlers.forEach((fn) => fn({ target: starBtn }));
    }

    clickRemove() {
      const removeBtn = {
        closest: (sel: string) => (sel === '[data-action="remove-rating"]' ? removeBtn : null),
      };
      const handlers = this._listeners.get('click') || [];
      handlers.forEach((fn) => fn({ target: removeBtn }));
    }
  }

  return { doc, container: new MockElement() };
}

describe('MyRecipesApp v2.5.5 (Build 69) — Client-Side Ratings Fix', () => {
  test('renderCardRatingBadge shows both average and count (N) whenever count > 0', async () => {
    console.log('[TEST START]: renderCardRatingBadge count visibility');
    const uiMod = await import(pathToFileURL(RATINGS_UI_PATH).href);

    // Count < 10 must still display (N)
    const badgeSmall = uiMod.renderCardRatingBadge({
      eligible: true,
      hasRatings: true,
      average: 4.8,
      count: 3,
      hasEnoughRaters: false,
    });
    assert.ok(badgeSmall.includes('4.8'), 'Badge must include average 4.8');
    assert.ok(badgeSmall.includes('(3)'), 'Badge must include count (3) even when < 10');

    // Single rating (count = 1) must display (1)
    const badgeOne = uiMod.renderCardRatingBadge({
      eligible: true,
      hasRatings: true,
      average: 5.0,
      count: 1,
    });
    assert.ok(badgeOne.includes('5.0'), 'Badge must include average 5.0');
    assert.ok(badgeOne.includes('(1)'), 'Badge must include count (1)');

    // Ineligible or unrated must return empty string
    assert.equal(
      uiMod.renderCardRatingBadge({ eligible: false, hasRatings: true, average: 4.5, count: 5 }),
      ''
    );
    assert.equal(
      uiMod.renderCardRatingBadge({ eligible: true, hasRatings: false, average: null, count: 0 }),
      ''
    );
    console.log('[ASSERT]: renderCardRatingBadge PASS');
  });

  test('mountRecipeRatingWidget: rate, change, remove callbacks, guest prompt, and owner summary', async () => {
    console.log('[TEST START]: mountRecipeRatingWidget interactions & owner view');
    const { doc, container } = createMockDom();
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = doc;

    try {
      const uiMod = await import(pathToFileURL(RATINGS_UI_PATH).href);

      // 1. Logged-in rater: rate -> change -> remove
      const ratedCalls: number[] = [];
      let removedCalls = 0;
      const toasts: Array<{ msg: string; type?: string }> = [];

      const handle = uiMod.mountRecipeRatingWidget(container, {
        recipeId: 'rec_widget_test_1',
        ratingSummary: {
          eligible: true,
          hasRatings: false,
          average: null,
          count: 0,
          userRating: null,
        },
        isLoggedIn: true,
        isOwner: false,
        onRate: async (stars: number) => {
          ratedCalls.push(stars);
          return {
            eligible: true,
            hasRatings: true,
            average: stars,
            count: 1,
            userRating: stars,
          };
        },
        onRemove: async () => {
          removedCalls += 1;
          return {
            eligible: true,
            hasRatings: false,
            average: null,
            count: 0,
            userRating: null,
          };
        },
        onToast: (msg: string, type?: string) => {
          toasts.push({ msg, type });
        },
      });

      assert.ok(container.innerHTML.includes('היו הראשונים לדרג'), 'Initial unrated prompt shown');

      container.clickStar(4);
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(ratedCalls, [4], 'onRate(4) must be called');
      assert.ok(container.innerHTML.includes('הדירוג שלך: 4 כוכבים'), 'User rating label updated to 4');
      assert.ok(container.innerHTML.includes('data-action="remove-rating"'), 'Remove button shown');

      container.clickStar(5);
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(ratedCalls, [4, 5], 'onRate(5) must be called on rating change');
      assert.ok(container.innerHTML.includes('הדירוג שלך: 5 כוכבים'), 'User rating label updated to 5');

      container.clickRemove();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(removedCalls, 1, 'onRemove must be called');
      assert.ok(container.innerHTML.includes('היו הראשונים לדרג'), 'Reverted to unrated state after removal');
      assert.ok(toasts.length >= 3, 'Toasts emitted for save, update, and remove');
      handle.destroy();

      // 2. Guest user: sees login prompt and triggers onPromptLogin
      let loginPromptCount = 0;
      const guestHandle = uiMod.mountRecipeRatingWidget(container, {
        recipeId: 'rec_widget_guest',
        ratingSummary: { eligible: true, hasRatings: true, average: 4.5, count: 2 },
        isLoggedIn: false,
        isOwner: false,
        onPromptLogin: () => {
          loginPromptCount += 1;
        },
        onRate: async () => {
          throw new Error('onRate must not be called for guest');
        },
      });
      assert.ok(container.innerHTML.includes('התחברו עם Google כדי לדרג'), 'Guest sign-in affordance shown');
      container.clickStar(5);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(loginPromptCount, 1, 'Clicking star as guest must invoke onPromptLogin');
      guestHandle.destroy();

      // 3. Owner view with count > 0 and count === 0
      const ownerRatedHandle = uiMod.mountRecipeRatingWidget(container, {
        recipeId: 'rec_owner_rated',
        ratingSummary: { eligible: true, hasRatings: true, average: 4.8, count: 3, isOwner: true },
        isLoggedIn: true,
        isOwner: true,
      });
      assert.ok(
        container.innerHTML.includes('★ 4.8 (3 דירוגים) • המתכון שפרסמת'),
        `Owner rated view must display average + count; got: ${container.innerHTML}`
      );
      assert.equal(container.querySelectorAll('.rr-star-btn').length, 0, 'Owner must not see interactive star buttons');
      ownerRatedHandle.destroy();

      const ownerEmptyHandle = uiMod.mountRecipeRatingWidget(container, {
        recipeId: 'rec_owner_empty',
        ratingSummary: { eligible: true, hasRatings: false, average: null, count: 0, isOwner: true },
        isLoggedIn: true,
        isOwner: true,
      });
      assert.ok(
        container.innerHTML.includes('המתכון שפרסמת • עדיין אין דירוגים'),
        `Owner unrated view must display empty summary; got: ${container.innerHTML}`
      );
      assert.equal(container.querySelectorAll('.rr-star-btn').length, 0, 'Owner must not see interactive star buttons');
      ownerEmptyHandle.destroy();

      console.log('[ASSERT]: mountRecipeRatingWidget PASS');
    } finally {
      if (prevDoc === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = prevDoc;
      }
    }
  });

  test('public/app.html wiring: widget options, eligibility, curated rating, library batch, Discover sort', () => {
    console.log('[TEST START]: Static wiring assertions on public/app.html');
    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');

    // mountRecipeRatingIfEligible options
    const mountFnStart = appHtml.indexOf('async function mountRecipeRatingIfEligible(recipe)');
    assert.ok(mountFnStart !== -1, 'mountRecipeRatingIfEligible must exist');
    const mountFnSlice = appHtml.slice(mountFnStart, mountFnStart + 7000);

    for (const key of ['ratingSummary', 'isLoggedIn', 'isOwner', 'onRate:', 'onRemove:', 'onPromptLogin:', 'onToast:']) {
      assert.ok(mountFnSlice.includes(key), `mountRecipeRatingIfEligible must pass ${key}`);
    }
    assert.ok(!mountFnSlice.includes('initialSummary:'), 'Legacy broken key initialSummary must be removed');
    assert.ok(!mountFnSlice.includes('onRequireLogin:'), 'Legacy broken key onRequireLogin must be removed');
    assert.match(
      mountFnSlice,
      /\/rating'[^)]*method:\s*'GET'/,
      'mountRecipeRatingIfEligible must fetch fresh GET /rating when recipe.rating is missing'
    );

    // isRecipeEligibleForRatingUI checks recipe.rating && recipe.rating.eligible
    const eligStart = appHtml.indexOf('function isRecipeEligibleForRatingUI(recipe)');
    assert.ok(eligStart !== -1);
    const eligSlice = appHtml.slice(eligStart, eligStart + 400);
    assert.ok(
      eligSlice.includes('recipe.rating && recipe.rating.eligible'),
      'isRecipeEligibleForRatingUI must check recipe.rating && recipe.rating.eligible'
    );

    // openCuratedRecipe preserves rating
    const curatedStart = appHtml.indexOf('function openCuratedRecipe(slug)');
    assert.ok(curatedStart !== -1);
    const curatedSlice = appHtml.slice(curatedStart, curatedStart + 500);
    assert.ok(curatedSlice.includes('rating: item.rating'), 'openCuratedRecipe must preserve rating on currentRecipe');

    // Library batch fetch + card badge
    assert.ok(appHtml.includes('async function batchFetchLibraryRatings('), 'batchFetchLibraryRatings helper must exist');
    assert.ok(appHtml.includes('libraryRatingBadgeHtml'), 'updateLibraryUI must render libraryRatingBadgeHtml on cards');
    assert.ok(appHtml.includes('batchFetchLibraryRatings(true)'), 'syncCloudRecipes must refresh library ratings');

    // Discover sort & card badge
    const discStart = appHtml.indexOf('function renderDiscoverTrends()');
    assert.ok(discStart !== -1);
    const discSlice = appHtml.slice(discStart, discStart + 2500);
    assert.ok(discSlice.includes('computeBayesianSortScore'), 'renderDiscoverTrends must use computeBayesianSortScore');
    assert.ok(discSlice.includes('renderCardRatingBadge'), 'renderDiscoverTrends must render renderCardRatingBadge');

    console.log('[ASSERT]: public/app.html static wiring PASS');
  });
});
