import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');

function extractSlice(html: string, startMarker: string, endMarker: string): string {
  const startIdx = html.indexOf(startMarker);
  assert.notEqual(startIdx, -1, `Could not find start marker: ${startMarker}`);
  const endIdx = html.indexOf(endMarker, startIdx);
  assert.notEqual(endIdx, -1, `Could not find end marker: ${endMarker}`);
  return html.slice(startIdx, endIdx);
}

function createRatingsHarness(opts: {
  authToken?: string | null;
  userProfile?: Record<string, any> | null;
  savedRecipes?: any[];
  currentRecipe?: any;
  fetchImpl?: (url: string, init?: any) => Promise<any>;
} = {}) {
  const html = fs.readFileSync(APP_HTML_PATH, 'utf8');

  const ratingsBlock = extractSlice(
    html,
    'function isCurrentUserGuestOrLoggedOut()',
    'function promptUncertainRecipeConfirmation(data)'
  );
  const updateLibBlock = extractSlice(
    html,
    'function updateLibraryUI()',
    'function renderCategoryFilterPills()'
  );
  const openCuratedBlock = extractSlice(
    html,
    'function openCuratedRecipe(slug)',
    'function injectCuratedOwnerBannerOnRecipeView()'
  );

  const mountCalls: Array<{ el: any; opts: any }> = [];
  const updateCalls: Array<{ summary: any; opts: any }> = [];
  let destroyCalls = 0;
  const badgeCalls: any[] = [];
  const toastCalls: Array<{ msg: string; type?: string }> = [];
  let switchedTab: string | null = null;
  let renderRecipeCalled = 0;
  let bannerInjected = 0;

  const mountEl = { innerHTML: '' };
  const libraryListEl = { innerHTML: '' };
  const favBadgeEl = { textContent: '' };

  const elements: Record<string, any> = {
    'recipe-rating-mount': mountEl,
    'library-list': libraryListEl,
    'web-fav-count-badge': favBadgeEl,
  };

  const windowObj: Record<string, any> = {
    __libraryRatingsById: {},
    __v250RatingsUi: {
      injectRecipeRatingsStyles: () => {},
      renderCardRatingBadge: (summary: any) => {
        badgeCalls.push(summary);
        return `<span class="rr-card-badge">${summary.average}</span>`;
      },
      mountRecipeRatingWidget: (el: any, widgetOpts: any) => {
        mountCalls.push({ el, opts: widgetOpts });
        return {
          update: (summary: any, nextOpts: any) => {
            updateCalls.push({ summary, opts: nextOpts });
          },
          destroy: () => {
            destroyCalls++;
          },
        };
      },
    },
  };

  const sandbox: Record<string, any> = {
    window: windowObj,
    document: {
      getElementById: (id: string) => elements[id] || null,
    },
    currentAuthToken: opts.authToken !== undefined ? opts.authToken : 'tok_signed_in',
    currentUserProfile: opts.userProfile !== undefined ? opts.userProfile : { id: 'usr_me', email: 'me@example.com' },
    savedRecipes: opts.savedRecipes || [],
    currentRecipe: opts.currentRecipe !== undefined ? opts.currentRecipe : null,
    cachedDiscoverTrends: [],
    isDiscoverLoaded: false,
    activeCuratedMeta: null,
    showcaseState: { curatedRecipes: [] },
    servingMultiplier: 1,
    showFavoritesOnlyWeb: false,
    activeLibraryTag: 'הכל',
    librarySearchQuery: '',
    renderCategoryFilterPills: () => {},
    resolveSafeRecipeImage: (u: string) => u || '',
    getPlatformBadgeText: () => '🌐',
    escapeHtml: (v: any) => String(v ?? ''),
    isSafeHttpUrl: () => true,
    renderDiscoverTrends: () => {},
    renderRecipe: () => {
      renderRecipeCalled++;
    },
    injectCuratedOwnerBannerOnRecipeView: () => {
      bannerInjected++;
    },
    showToast: (msg: string, type?: string) => {
      toastCalls.push({ msg, type });
    },
    switchTab: (tab: string) => {
      switchedTab = tab;
    },
    fetch: opts.fetchImpl || (async () => ({ ok: true, status: 200, json: async () => ({ rating: { eligible: true, average: 4.5, hasRatings: true, hasEnoughRaters: false } }) })),
    encodeURIComponent,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Set,
    Map,
    Date,
    Math,
    JSON,
    Promise,
    Error,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext([ratingsBlock, updateLibBlock, openCuratedBlock].join('\n'), sandbox);

  return {
    html,
    sandbox,
    windowObj,
    mountEl,
    libraryListEl,
    mountCalls,
    updateCalls,
    getDestroyCalls: () => destroyCalls,
    badgeCalls,
    toastCalls,
    getSwitchedTab: () => switchedTab,
    getRenderRecipeCalled: () => renderRecipeCalled,
    getBannerInjected: () => bannerInjected,
  };
}

describe('v2.5.4 Client-Side Ratings Fixes (public/app.html)', () => {
  it('mountRecipeRatingIfEligible passes ratingSummary/onRate/onRemove/onPromptLogin/isLoggedIn/isOwner and NOT legacy keys', async () => {
    console.log('[TEST START]: mountRecipeRatingIfEligible widget option contract');
    const fetchCalls: Array<{ url: string; method: string; headers: any; body?: string }> = [];
    const recipe = {
      id: 'rec_local_copy',
      savedFromShare: { sourceRecipeId: 'rec_shared_src', sharerUserId: 'usr_other' },
    };

    const h = createRatingsHarness({
      currentRecipe: recipe,
      fetchImpl: async (url: string, init: any = {}) => {
        fetchCalls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
        if ((init.method || 'GET') === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              recipeId: 'rec_shared_src',
              eligible: true,
              average: 4.7,
              hasRatings: true,
              hasEnoughRaters: false,
              userRating: 5,
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            recipeId: 'rec_shared_src',
            eligible: true,
            average: 4.8,
            hasRatings: true,
            hasEnoughRaters: false,
            userRating: init.method === 'DELETE' ? null : 4,
          }),
        };
      },
    });

    await h.sandbox.mountRecipeRatingIfEligible(recipe);

    assert.equal(h.mountCalls.length, 1, 'mountRecipeRatingWidget should be called once');
    const passed = h.mountCalls[0].opts;
    assert.equal(passed.recipeId, 'rec_shared_src', 'Should use savedFromShare.sourceRecipeId');
    assert.ok('ratingSummary' in passed, 'Must pass ratingSummary');
    assert.equal(typeof passed.onRate, 'function', 'Must pass onRate');
    assert.equal(typeof passed.onRemove, 'function', 'Must pass onRemove');
    assert.equal(typeof passed.onPromptLogin, 'function', 'Must pass onPromptLogin');
    assert.equal(passed.isLoggedIn, true, 'Signed-in non-guest user should have isLoggedIn=true');
    assert.equal(passed.isOwner, false, 'Non-sharer viewing savedFromShare should have isOwner=false');

    // Legacy incorrect keys must NOT be passed
    assert.equal('initialSummary' in passed, false, 'Must NOT pass initialSummary');
    assert.equal('onRequireLogin' in passed, false, 'Must NOT pass onRequireLogin');
    assert.equal('onRated' in passed, false, 'Must NOT pass onRated');

    // Immediate GET /rating call
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].method, 'GET');
    assert.equal(fetchCalls[0].url, '/api/v1/recipes/rec_shared_src/rating');
    assert.equal(fetchCalls[0].headers['Authorization'], 'Bearer tok_signed_in');
    assert.equal(h.updateCalls.length, 1, 'Widget should update with fresh GET summary');
    assert.equal(h.updateCalls[0].summary.userRating, 5);

    // onRate -> POST /rating
    const postResult = await passed.onRate(4);
    assert.equal(fetchCalls[1].method, 'POST');
    assert.equal(fetchCalls[1].url, '/api/v1/recipes/rec_shared_src/rating');
    assert.equal(fetchCalls[1].body, JSON.stringify({ stars: 4 }));
    assert.equal(postResult.userRating, 4);
    assert.equal(h.windowObj.__libraryRatingsById['rec_shared_src'].average, 4.8);

    // onRemove -> DELETE /rating
    const delResult = await passed.onRemove();
    assert.equal(fetchCalls[2].method, 'DELETE');
    assert.equal(fetchCalls[2].url, '/api/v1/recipes/rec_shared_src/rating');
    assert.equal(delResult.userRating, null);
    console.log('[TEST END]: mountRecipeRatingIfEligible widget option contract passed');
  });

  it('clears #recipe-rating-mount and destroys widget when GET /rating returns 403', async () => {
    console.log('[TEST START]: 403 handling clears #recipe-rating-mount');
    const recipe = { id: 'rec_unshared', __isSharedPublic: true };
    const h = createRatingsHarness({
      currentRecipe: recipe,
      fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) }),
    });
    h.mountEl.innerHTML = '<div>stale</div>';

    await h.sandbox.mountRecipeRatingIfEligible(recipe);

    assert.equal(h.getDestroyCalls(), 1, 'Widget should be destroyed on 403');
    assert.equal(h.mountEl.innerHTML, '', '#recipe-rating-mount must be cleared on 403');
    console.log('[TEST END]: 403 handling passed');
  });

  it('computes isOwner accurately for curated, discover, savedFromShare, and own recipes', async () => {
    console.log('[TEST START]: isOwner computation across recipe sources');
    const h = createRatingsHarness({
      userProfile: { id: 'usr_owner_1', email: 'owner@example.com' },
    });

    // Curated recipe by someone else -> isOwner false
    const curatedOther = { id: 'rec_cur_1', __isCuratedReadOnly: true, ownerUserId: 'usr_admin' };
    h.sandbox.currentRecipe = curatedOther;
    await h.sandbox.mountRecipeRatingIfEligible(curatedOther);
    assert.equal(h.mountCalls.at(-1)!.opts.isOwner, false);

    // Discover recipe owned by current user -> isOwner true
    const discoverMine = { id: 'rec_disc_1', __isDiscoverShared: true, ownerUserId: 'usr_owner_1' };
    h.sandbox.currentRecipe = discoverMine;
    await h.sandbox.mountRecipeRatingIfEligible(discoverMine);
    assert.equal(h.mountCalls.at(-1)!.opts.isOwner, true);

    // Own shared recipe in book -> isOwner true
    h.windowObj.__libraryRatingsById['rec_mine_1'] = { eligible: true, hasRatings: true, average: 4.9 };
    const ownBookRecipe = { id: 'rec_mine_1', title: 'My Cake' };
    assert.equal(h.sandbox.isRecipeEligibleForRatingUI(ownBookRecipe), true);
    h.sandbox.currentRecipe = ownBookRecipe;
    await h.sandbox.mountRecipeRatingIfEligible(ownBookRecipe);
    assert.equal(h.mountCalls.at(-1)!.opts.isOwner, true);
    console.log('[TEST END]: isOwner computation passed');
  });

  it('refreshLibraryRatingsBatch populates __libraryRatingsById and updateLibraryUI renders renderCardRatingBadge', async () => {
    console.log('[TEST START]: refreshLibraryRatingsBatch & updateLibraryUI owner badge');
    const saved = [{ id: 'rec_own_shared', title: 'Shakshuka', category: 'ארוחת בוקר', tags: [] }];
    const h = createRatingsHarness({
      savedRecipes: saved,
      fetchImpl: async (url: string, init: any = {}) => {
        assert.equal(url, '/api/v1/recipes/ratings/batch');
        assert.equal(init.method, 'POST');
        assert.equal(init.headers['Authorization'], 'Bearer tok_signed_in');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ratings: {
              rec_own_shared: {
                recipeId: 'rec_own_shared',
                eligible: true,
                hasRatings: true,
                hasEnoughRaters: false,
                average: 4.6,
              },
            },
          }),
        };
      },
    });

    await h.sandbox.refreshLibraryRatingsBatch(true);

    assert.equal(h.windowObj.__libraryRatingsById['rec_own_shared'].average, 4.6);
    assert.equal(h.sandbox.isRecipeEligibleForRatingUI({ id: 'rec_own_shared' }), true);
    assert.ok(h.badgeCalls.length >= 1, 'renderCardRatingBadge should be called');
    assert.ok(h.libraryListEl.innerHTML.includes('rr-card-badge'), 'Library card HTML should include rating badge');
    console.log('[TEST END]: refreshLibraryRatingsBatch & updateLibraryUI passed');
  });

  it('openCuratedRecipe preserves item.rating on currentRecipe', () => {
    console.log('[TEST START]: openCuratedRecipe preserves item.rating');
    const h = createRatingsHarness();
    h.sandbox.showcaseState.curatedRecipes = [
      {
        id: 'cur_1',
        slug: 'curated-pasta',
        recipePayload: { id: 'rec_cur_payload', title: 'Pasta' },
        rating: { eligible: true, hasRatings: true, average: 4.9, hasEnoughRaters: false },
      },
    ];

    h.sandbox.openCuratedRecipe('curated-pasta');

    assert.equal(h.getRenderRecipeCalled(), 1);
    assert.equal(h.getBannerInjected(), 1);
    assert.equal(h.getSwitchedTab(), 'recipe');
    assert.equal(h.sandbox.currentRecipe.__isCuratedReadOnly, true);
    assert.equal(h.sandbox.currentRecipe.rating.average, 4.9);
    console.log('[TEST END]: openCuratedRecipe passed');
  });
});
