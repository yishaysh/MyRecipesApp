import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { buildApp } from '../app.js';
import { getJwtSecret } from '../services/guest-cookie.util.js';

function makeUserToken(userId: string, email: string, name = 'Test Chef'): string {
  return jwt.sign(
    { userId, email, name, isPro: false, proTier: 'free' },
    getJwtSecret(),
    { expiresIn: '1h' }
  );
}

describe('v2.5.3 Deleted Recipes Resurrection Bug — Repro & Tombstone Regression', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let prevNodeEnv: string | undefined;
  let token: string;

  before(async () => {
    prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    app = await buildApp();
    token = makeUserToken('usr_v253_repro', 'v253repro@example.com');
  });

  after(async () => {
    await app.close();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  });

  it('REPRO: deleted bulk-imported recipes must NOT reappear when a stale client/reload syncs localRecipes', async () => {
    console.log('[TEST START]: REPRO deleted recipes stay deleted across stale sync');
    const bulkImported = [
      {
        id: 'rec_bulk_1',
        title: 'שייק ירוק לניקוי רעלים',
        sourceUrl: 'https://www.instagram.com/reel/bulk-health-1/',
        platform: 'instagram',
        category: 'משקאות',
        ingredients: ['תרד', 'בננה', 'מים'],
        instructions: ['טוחנים הכל'],
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-20T10:00:00.000Z',
      },
      {
        id: 'rec_bulk_2',
        title: 'חליטת ג׳ינג׳ר וכורכום',
        sourceUrl: 'https://www.instagram.com/reel/bulk-health-2/',
        platform: 'instagram',
        category: 'משקאות',
        ingredients: ['ג׳ינג׳ר', 'כורכום', 'לימון'],
        instructions: ['מרתיחים 5 דקות'],
        createdAt: '2026-11-20T10:01:00.000Z',
        updatedAt: '2026-11-20T10:01:00.000Z',
      },
      {
        id: 'rec_bulk_3',
        title: 'מרק עדשים כתומות',
        sourceUrl: 'https://www.instagram.com/reel/bulk-health-3/',
        platform: 'instagram',
        category: 'מרקים',
        ingredients: ['עדשים כתומות', 'בצל', 'כמון'],
        instructions: ['מבשלים 30 דקות'],
        createdAt: '2026-11-20T10:02:00.000Z',
        updatedAt: '2026-11-20T10:02:00.000Z',
      },
    ];

    // 1. Initial sync pushes all 3 bulk-imported recipes
    const pushRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${token}` },
      payload: { localRecipes: bulkImported },
    });
    assert.equal(pushRes.statusCode, 200);
    assert.equal(pushRes.json().mergedRecipes.length, 3);

    // 2. User deletes 2 of the 3 recipes
    const del1 = await app.inject({
      method: 'DELETE',
      url: '/api/v1/sync/recipes/rec_bulk_1',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(del1.statusCode, 200);

    const del2 = await app.inject({
      method: 'DELETE',
      url: '/api/v1/sync/recipes/rec_bulk_2',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(del2.statusCode, 200);

    // 3. Simulate another device/tab or stale localStorage snapshot syncing after deploy/reload
    const staleSyncRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${token}` },
      payload: { localRecipes: bulkImported },
    });
    assert.equal(staleSyncRes.statusCode, 200);
    const mergedIds = staleSyncRes.json().mergedRecipes.map((r: any) => r.id);
    console.log('[ASSERT]: mergedIds after stale sync =', mergedIds);

    assert.deepEqual(
      mergedIds,
      ['rec_bulk_3'],
      'Deleted recipes rec_bulk_1 and rec_bulk_2 must NOT be resurrected by a stale sync'
    );
    const tombstones = staleSyncRes.json().tombstones || [];
    console.log('[ASSERT]: returned tombstones count =', tombstones.length);
    assert.equal(tombstones.length, 2);
    console.log('[TEST END]: REPRO passed');
  });

  it('a) Re-import / stale sync with a different recipe ID but same normalized sourceUrl is suppressed via sourceUrlHash', async () => {
    console.log('[TEST START]: sourceUrlHash suppression across tracking params and different IDs');
    const urlUserToken = makeUserToken('usr_v253_urlhash', 'urlhash@example.com');
    const original = {
      id: 'rec_orig_1',
      title: 'Roasted Garlic Pasta',
      sourceUrl: 'https://www.instagram.com/reel/CxYz123AbC/?igsh=NTc4MTIwNjQ2YQ==&utm_source=ig_web',
      platform: 'instagram',
      category: 'Pasta',
      ingredients: ['pasta', 'garlic', 'olive oil'],
      instructions: ['boil', 'toss'],
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-20T10:00:00.000Z',
    };

    const pushRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${urlUserToken}` },
      payload: { localRecipes: [original] },
    });
    assert.equal(pushRes.statusCode, 200);
    assert.equal(pushRes.json().mergedRecipes.length, 1);

    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/v1/sync/recipes/rec_orig_1',
      headers: { Authorization: `Bearer ${urlUserToken}` },
    });
    assert.equal(delRes.statusCode, 200);
    assert.ok(delRes.json().tombstone?.sourceUrlHash, 'Tombstone must record sourceUrlHash');

    // Re-import / stale sync with a brand-new recipe ID and different tracking params / no www / no trailing slash
    const reimportedVariant = {
      ...original,
      id: 'rec_reimport_999',
      sourceUrl: 'https://instagram.com/reel/CxYz123AbC?fbclid=IwAR012345&ref=share_sheet',
    };

    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${urlUserToken}` },
      payload: { localRecipes: [reimportedVariant] },
    });
    assert.equal(syncRes.statusCode, 200);
    const merged = syncRes.json().mergedRecipes;
    console.log('[ASSERT]: mergedRecipes after re-import attempt =', merged.length);
    assert.equal(merged.length, 0, 'Recipe with same normalized sourceUrl must be suppressed by sourceUrlHash tombstone');
    console.log('[TEST END]: sourceUrlHash suppression passed');
  });

  it('b) Client-originated tombstones delete stale cloud copies and propagate via GET/POST /sync/tombstones', async () => {
    console.log('[TEST START]: client-originated tombstones purge cloud copy and propagate');
    const offlineUserToken = makeUserToken('usr_v253_offline', 'offline@example.com');
    const cloudRecipe = {
      id: 'rec_offline_1',
      title: 'Overnight Oats',
      sourceUrl: 'https://www.tiktok.com/@chef/video/987654321',
      platform: 'tiktok',
      category: 'Breakfast',
      ingredients: ['oats', 'milk'],
      instructions: ['mix and chill'],
      createdAt: '2026-11-20T08:00:00.000Z',
      updatedAt: '2026-11-20T08:00:00.000Z',
    };

    const seedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${offlineUserToken}` },
      payload: { localRecipes: [cloudRecipe] },
    });
    assert.equal(seedRes.statusCode, 200);
    assert.equal(seedRes.json().mergedRecipes.length, 1);

    // Offline client deleted rec_offline_1 and now syncs its tombstone
    const deletedAt = '2026-11-21T09:00:00.000Z';
    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${offlineUserToken}` },
      payload: {
        localRecipes: [],
        tombstones: [
          {
            recipeId: 'rec_offline_1',
            sourceUrl: 'https://tiktok.com/@chef/video/987654321?is_from_webapp=1',
            deletedAt,
          },
        ],
      },
    });
    assert.equal(syncRes.statusCode, 200);
    assert.equal(syncRes.json().mergedRecipes.length, 0, 'Cloud copy must be purged by client-originated tombstone');
    assert.equal(syncRes.json().tombstones.length, 1);

    // Verify GET /api/v1/sync/tombstones returns it
    const getTombRes = await app.inject({
      method: 'GET',
      url: '/api/v1/sync/tombstones',
      headers: { Authorization: `Bearer ${offlineUserToken}` },
    });
    assert.equal(getTombRes.statusCode, 200);
    assert.equal(getTombRes.json().tombstones[0].recipeId, 'rec_offline_1');
    console.log('[ASSERT]: GET /sync/tombstones returned tombstone for rec_offline_1');
    console.log('[TEST END]: client-originated tombstones passed');
  });

  it('c) Edit-after-delete conflict: unflagged edit stays deleted; explicitlyRestored with newer updatedAt restores and clears tombstone', async () => {
    console.log('[TEST START]: edit-after-delete conflict resolution');
    const conflictToken = makeUserToken('usr_v253_conflict', 'conflict@example.com');
    const baseRecipe = {
      id: 'rec_conflict_1',
      title: 'Crispy Tofu Bowl',
      sourceUrl: 'https://www.instagram.com/reel/tofu123/',
      platform: 'instagram',
      category: 'Dinner',
      ingredients: ['tofu', 'rice'],
      instructions: ['bake tofu'],
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-20T10:00:00.000Z',
    };

    await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${conflictToken}` },
      payload: { localRecipes: [baseRecipe] },
    });

    const deletedAt = '2026-11-21T12:00:00.000Z';
    await app.inject({
      method: 'DELETE',
      url: '/api/v1/sync/recipes/rec_conflict_1',
      headers: { Authorization: `Bearer ${conflictToken}` },
      payload: { deletedAt },
    });

    // 1. Stale/offline edit WITHOUT explicitlyRestored: true (even with newer updatedAt) must stay deleted
    const unflaggedEdit = {
      ...baseRecipe,
      title: 'Crispy Tofu Bowl (Edited Offline)',
      updatedAt: '2026-11-22T12:00:00.000Z',
    };
    const unflaggedSync = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${conflictToken}` },
      payload: { localRecipes: [unflaggedEdit] },
    });
    assert.equal(unflaggedSync.statusCode, 200);
    assert.equal(unflaggedSync.json().mergedRecipes.length, 0, 'Unflagged edit must NOT resurrect deleted recipe');
    console.log('[ASSERT]: unflagged edit stayed deleted');

    // 2. Explicit restore WITH explicitlyRestored: true AND updatedAt > deletedAt must restore and clear tombstone
    const explicitRestore = {
      ...baseRecipe,
      title: 'Crispy Tofu Bowl (Restored)',
      explicitlyRestored: true,
      updatedAt: '2026-11-23T12:00:00.000Z',
    };
    const restoreSync = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${conflictToken}` },
      payload: { localRecipes: [explicitRestore] },
    });
    assert.equal(restoreSync.statusCode, 200);
    assert.equal(restoreSync.json().mergedRecipes.length, 1, 'Explicit restore with newer updatedAt must restore recipe');
    assert.equal(restoreSync.json().mergedRecipes[0].title, 'Crispy Tofu Bowl (Restored)');
    assert.equal(restoreSync.json().tombstones.length, 0, 'Matching tombstone must be cleared after explicit restore');
    console.log('[ASSERT]: explicitlyRestored recipe restored and tombstone cleared');
    console.log('[TEST END]: edit-after-delete conflict passed');
  });

  it('d) Multi-device sync: Device A deletes -> Device B syncs stale list -> Device B receives filtered mergedRecipes + tombstones', async () => {
    console.log('[TEST START]: multi-device sync tombstone propagation');
    const deviceAToken = makeUserToken('usr_v253_multidevice', 'multi@example.com');
    const deviceBToken = makeUserToken('usr_v253_multidevice', 'multi@example.com');

    const sharedLibrary = [
      {
        id: 'rec_md_1',
        title: 'Shakshuka',
        sourceUrl: 'https://www.instagram.com/reel/shakshuka1/',
        platform: 'instagram',
        category: 'Breakfast',
        ingredients: ['eggs', 'tomatoes'],
        instructions: ['simmer'],
        createdAt: '2026-11-20T09:00:00.000Z',
        updatedAt: '2026-11-20T09:00:00.000Z',
      },
      {
        id: 'rec_md_2',
        title: 'Hummus',
        sourceUrl: 'https://www.instagram.com/reel/hummus2/',
        platform: 'instagram',
        category: 'Sides',
        ingredients: ['chickpeas', 'tahini'],
        instructions: ['blend'],
        createdAt: '2026-11-20T09:05:00.000Z',
        updatedAt: '2026-11-20T09:05:00.000Z',
      },
    ];

    // Both devices start with the same 2 recipes
    const initSync = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${deviceAToken}` },
      payload: { localRecipes: sharedLibrary },
    });
    assert.equal(initSync.statusCode, 200);
    assert.equal(initSync.json().mergedRecipes.length, 2);

    // Device A deletes rec_md_1
    const delA = await app.inject({
      method: 'DELETE',
      url: '/api/v1/sync/recipes/rec_md_1',
      headers: { Authorization: `Bearer ${deviceAToken}` },
    });
    assert.equal(delA.statusCode, 200);

    // Device B (still holding stale local copy of both recipes) syncs
    const syncB = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${deviceBToken}` },
      payload: { localRecipes: sharedLibrary },
    });
    assert.equal(syncB.statusCode, 200);
    const bodyB = syncB.json();
    console.log('[ASSERT]: Device B mergedRecipes =', bodyB.mergedRecipes.map((r: any) => r.id));
    console.log('[ASSERT]: Device B tombstones =', bodyB.tombstones.map((t: any) => t.recipeId));
    assert.deepEqual(bodyB.mergedRecipes.map((r: any) => r.id), ['rec_md_2']);
    assert.deepEqual(bodyB.tombstones.map((t: any) => t.recipeId), ['rec_md_1']);
    console.log('[TEST END]: multi-device sync passed');
  });

  it('e) Client deletedTombstones and POST /sync/recipes/:id/restore Undo endpoint work end-to-end', async () => {
    console.log('[TEST START]: deletedTombstones + POST /sync/recipes/:id/restore');
    const restoreToken = makeUserToken('usr_v253_restore_ep', 'v253restore@example.com');
    const r1 = {
      id: 'rec_undo_1',
      title: 'Shakshuka',
      sourceUrl: 'https://www.instagram.com/reel/Shakshuka1/',
      platform: 'instagram',
      category: 'Breakfast',
      ingredients: ['eggs', 'tomatoes'],
      instructions: ['simmer'],
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-20T10:00:00.000Z',
    };

    const syncWithDeleted = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${restoreToken}` },
      payload: {
        localRecipes: [r1],
        deletedTombstones: [
          { id: 'rec_undo_1', sourceUrl: r1.sourceUrl, deletedAt: '2026-11-25T15:00:00.000Z' },
        ],
      },
    });
    assert.equal(syncWithDeleted.statusCode, 200);
    assert.equal(syncWithDeleted.json().mergedRecipes.length, 0);
    console.log('[ASSERT]: deletedTombstones suppressed rec_undo_1');

    const restoreRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes/rec_undo_1/restore',
      headers: { Authorization: `Bearer ${restoreToken}` },
      payload: { sourceUrl: r1.sourceUrl, updatedAt: '2026-11-25T15:05:00.000Z' },
    });
    assert.equal(restoreRes.statusCode, 200);
    assert.equal(restoreRes.json().restored, true);
    console.log('[ASSERT]: POST /sync/recipes/rec_undo_1/restore returned restored=true');

    const afterRestore = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${restoreToken}` },
      payload: { localRecipes: [r1] },
    });
    assert.equal(afterRestore.statusCode, 200);
    assert.equal(afterRestore.json().mergedRecipes.length, 1);
    assert.equal(afterRestore.json().tombstones.length, 0);
    console.log('[TEST END]: deletedTombstones + restore endpoint passed');
  });

  it('f) Guest user path: deleted recipes stay deleted across stale guest syncs', async () => {
    console.log('[TEST START]: Guest user tombstone persistence');
    const guestAuthRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/guest',
    });
    assert.equal(guestAuthRes.statusCode, 200);
    const guestToken = guestAuthRes.json().token;
    assert.ok(guestToken, 'Guest session must issue a token');

    const guestRecipe = {
      id: 'rec_guest_1',
      title: 'Greek Salad',
      sourceUrl: 'https://www.instagram.com/reel/GuestSalad1/',
      platform: 'instagram',
      category: 'Salads',
      ingredients: ['cucumber', 'tomato', 'feta'],
      instructions: ['chop and toss'],
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-20T10:00:00.000Z',
    };

    const pushRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${guestToken}` },
      payload: { localRecipes: [guestRecipe] },
    });
    assert.equal(pushRes.statusCode, 200);
    assert.equal(pushRes.json().mergedRecipes.length, 1);

    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/v1/sync/recipes/rec_guest_1',
      headers: { Authorization: `Bearer ${guestToken}` },
    });
    assert.equal(delRes.statusCode, 200);

    const staleGuestSync = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/recipes',
      headers: { Authorization: `Bearer ${guestToken}` },
      payload: { localRecipes: [guestRecipe] },
    });
    assert.equal(staleGuestSync.statusCode, 200);
    console.log('[ASSERT]: guest mergedRecipes after stale sync =', staleGuestSync.json().mergedRecipes.length);
    assert.equal(staleGuestSync.json().mergedRecipes.length, 0);
    console.log('[TEST END]: Guest user tombstone persistence passed');
  });
});
