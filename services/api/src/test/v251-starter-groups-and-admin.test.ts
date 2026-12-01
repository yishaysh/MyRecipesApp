import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { buildApp } from '../app.js';
import { getJwtSecret } from '../services/guest-cookie.util.js';
import {
  CuratedCollectionsService,
  CollectionRecord,
  STARTER_GROUP_DEFAULT_NAMES,
  STARTER_GROUP_KEYS,
  deduplicateStarterGroups,
  deduplicateStarterGroupsForUser,
  deduplicateAllStarterGroups,
} from '../services/curated-collections.service.js';

function makeUserToken(userId: string, email: string, name = 'Test User'): string {
  return jwt.sign(
    { userId, email, name, isPro: false, proTier: 'free' },
    getJwtSecret(),
    { expiresIn: '1h' }
  );
}

const STARTER_SEED_PAYLOADS = [
  {
    starterKey: 'friday-meals',
    name: STARTER_GROUP_DEFAULT_NAMES['friday-meals'],
    subtitle: 'השולחן שכולם מחכים לו',
    icon: '🍽️',
    colorGradient: 'linear-gradient(135deg, #065f46 0%, #10b981 100%)',
  },
  {
    starterKey: 'weekly-desserts',
    name: STARTER_GROUP_DEFAULT_NAMES['weekly-desserts'],
    subtitle: 'מתוק בלי רגשי אשמה',
    icon: '🍰',
    colorGradient: 'linear-gradient(135deg, #9d174d 0%, #ec4899 100%)',
  },
  {
    starterKey: 'my-dear-wife',
    name: STARTER_GROUP_DEFAULT_NAMES['my-dear-wife'],
    subtitle: 'בריאות במקסימום',
    icon: '🥗',
    colorGradient: 'linear-gradient(135deg, #1d4ed8 0%, #3b82f6 100%)',
  },
  {
    starterKey: 'quick-busy-day',
    name: STARTER_GROUP_DEFAULT_NAMES['quick-busy-day'],
    subtitle: '15 דקות ואתה גיבור',
    icon: '⚡',
    colorGradient: 'linear-gradient(135deg, #9a3412 0%, #f59e0b 100%)',
  },
] as const;

describe('MyRecipesApp v2.5.1 (Build 65) — Starter Groups Concurrency & Deduplication Migration', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  before(async () => {
    console.log('\n[SETUP / FIXTURE]: Booting Fastify app in memory for v2.5.1 starter-group tests...');
    app = await buildApp();
    CuratedCollectionsService.resetForTests();
  });

  after(async () => {
    CuratedCollectionsService.resetForTests();
    await app.close();
    console.log('[CLEANUP / TEARDOWN]: Closed Fastify app and reset in-memory collections store.');
  });

  test('Concurrency: 3 parallel seeding waves for all 4 starter groups create exactly 1 group per starterKey', async () => {
    const t0 = Date.now();
    console.log('[TEST START]: Concurrency test — 3 parallel waves x 4 starter groups (12 concurrent POSTs)');
    CuratedCollectionsService.resetForTests();

    // [ARRANGE]
    const userId = 'usr_fresh_concurrent_v251';
    const token = makeUserToken(userId, 'fresh@example.com');
    console.log(`[ARRANGE]: Fresh userId=${userId}, firing 3 concurrent waves for 4 starter keys`);

    // [ACT] Fire 3 concurrent waves of all 4 starter groups (12 simultaneous requests)
    // Wave 2 includes a recipeId on friday-meals to verify concurrent recipeId merging.
    const requests: Array<ReturnType<typeof app.inject>> = [];
    for (let wave = 0; wave < 3; wave++) {
      for (const starter of STARTER_SEED_PAYLOADS) {
        const recipeIds =
          wave === 1 && starter.starterKey === 'friday-meals'
            ? ['rec_concurrent_friday_1']
            : wave === 2 && starter.starterKey === 'friday-meals'
              ? ['rec_concurrent_friday_2']
              : [];
        requests.push(
          app.inject({
            method: 'POST',
            url: '/api/v1/user/collections',
            headers: { Authorization: `Bearer ${token}` },
            payload: {
              ...starter,
              recipeIds,
              isStarterSeed: true,
            },
          })
        );
      }
    }

    const responses = await Promise.all(requests);
    console.log(`[ACT]: Completed ${responses.length} concurrent POST /api/v1/user/collections requests`);

    // [ASSERT] Every request succeeds (201 for first insert, 200 for deduplicated hit)
    for (const res of responses) {
      assert.ok(
        res.statusCode === 201 || res.statusCode === 200,
        `Expected 201 or 200, got ${res.statusCode}: ${res.body}`
      );
      const body = res.json();
      assert.equal(body.success, true);
      assert.ok(body.collection && body.collection.id, 'Response must contain collection with id');
    }

    const getRes = await app.inject({
      method: 'GET',
      url: '/api/v1/user/collections',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(getRes.statusCode, 200);
    const { collections } = getRes.json() as { collections: CollectionRecord[] };

    console.log(
      `[ASSERT]: GET /api/v1/user/collections returned ${collections.length} collections: ${collections
        .map((c) => `${c.starterKey}:${c.id}`)
        .join(', ')}`
    );

    assert.equal(collections.length, 4, 'Must have EXACTLY 4 starter collections total (zero duplicates)');
    const keys = collections.map((c) => c.starterKey).sort();
    assert.deepEqual(keys, [...STARTER_GROUP_KEYS].sort(), 'Must contain exactly one group per starterKey');

    const friday = collections.find((c) => c.starterKey === 'friday-meals');
    assert.ok(friday, 'friday-meals starter group must exist');
    assert.deepEqual(
      [...(friday.recipeIds || [])].sort(),
      ['rec_concurrent_friday_1', 'rec_concurrent_friday_2'],
      'All recipeIds from concurrent calls must be merged into the single kept group'
    );

    console.log(`[TEST END]: Concurrency test passed in ${Date.now() - t0}ms`);
  });

  test('Migration unit test: deduplicateStarterGroups merges duplicates, preserves recipes, ignores user & renamed groups, and is idempotent', () => {
    const t0 = Date.now();
    console.log('[TEST START]: Migration pure unit test — deduplicateStarterGroups');

    // [ARRANGE]
    const userId = 'usr_migration_unit';
    const makeCol = (overrides: Partial<CollectionRecord> & { id: string; name: string }): CollectionRecord => ({
      slug: overrides.id,
      scope: 'user',
      ownerUserId: userId,
      starterKey: null,
      subtitle: null,
      description: null,
      icon: '🍽️',
      coverImage: null,
      colorGradient: 'linear-gradient(135deg, #065f46 0%, #10b981 100%)',
      sortOrder: 10,
      published: true,
      recipeIds: [],
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-01T10:00:00.000Z',
      ...overrides,
    });

    const seedCollections: CollectionRecord[] = [
      // Duplicate starter #1: "ארוחות שישי" x3
      // - dup_friday_oldest: 1 recipe, oldest timestamp
      // - dup_friday_winner: 2 recipes, middle timestamp -> MUST WIN (most recipes, oldest among 2-recipe ties)
      // - dup_friday_newest: 2 recipes, newest timestamp
      makeCol({
        id: 'dup_friday_oldest',
        name: 'ארוחות שישי',
        starterKey: null,
        recipeIds: ['r_3'],
        createdAt: '2026-09-01T08:00:00.000Z',
      }),
      makeCol({
        id: 'dup_friday_winner',
        name: 'ארוחות שישי',
        starterKey: 'friday-meals',
        recipeIds: ['r_1', 'r_2'],
        createdAt: '2026-09-02T08:00:00.000Z',
      }),
      makeCol({
        id: 'dup_friday_newest',
        name: 'ארוחות שישי',
        starterKey: null,
        recipeIds: ['r_2', 'r_4'],
        createdAt: '2026-09-05T08:00:00.000Z',
      }),
      // Duplicate starter #2: "מהיר ליום עמוס" x2
      // - dup_quick_empty: 0 recipes, older
      // - dup_quick_with_recipe: 1 recipe -> MUST WIN (most recipes)
      makeCol({
        id: 'dup_quick_empty',
        name: 'מהיר ליום עמוס',
        starterKey: null,
        recipeIds: [],
        createdAt: '2026-09-01T09:00:00.000Z',
      }),
      makeCol({
        id: 'dup_quick_with_recipe',
        name: 'מהיר ליום עמוס',
        starterKey: null,
        recipeIds: ['r_5'],
        createdAt: '2026-09-03T09:00:00.000Z',
      }),
      // User-created custom group -> MUST BE UNTOUCHED
      makeCol({
        id: 'usr_custom_salads',
        name: 'סלטים של קיץ',
        starterKey: null,
        recipeIds: ['r_6'],
        createdAt: '2026-09-04T09:00:00.000Z',
      }),
      // Renamed starter group (even if legacy starterKey remained attached) -> MUST BE UNTOUCHED
      makeCol({
        id: 'usr_renamed_starter',
        name: 'שולחן שבת של אמא',
        starterKey: 'friday-meals',
        recipeIds: ['r_7'],
        createdAt: '2026-09-01T07:00:00.000Z',
      }),
    ];

    console.log(`[ARRANGE]: Seeded ${seedCollections.length} collections (3x friday, 2x quick, 1x custom, 1x renamed starter)`);

    // [ACT] First migration run
    const firstRun = deduplicateStarterGroups(seedCollections);
    console.log(
      `[ACT]: First run counts: found=${firstRun.found}, merged=${firstRun.merged}, removed=${firstRun.removed}, removedIds=${JSON.stringify(firstRun.removedIds)}`
    );

    // [ASSERT] Counts and winners
    assert.equal(firstRun.found, 3, 'Should find 3 redundant duplicate starter rows');
    assert.equal(firstRun.merged, 2, 'Should merge 2 colliding starter buckets');
    assert.equal(firstRun.removed, 3, 'Should remove 3 duplicate rows');
    assert.deepEqual(
      [...firstRun.removedIds].sort(),
      ['dup_friday_newest', 'dup_friday_oldest', 'dup_quick_empty'],
      'Removed IDs must be the exact non-winning duplicates'
    );
    assert.equal(firstRun.collections.length, 4, 'Result must contain 4 groups: 2 kept starters + 1 custom + 1 renamed');

    const keptFriday = firstRun.collections.find((c) => c.id === 'dup_friday_winner');
    assert.ok(keptFriday, 'dup_friday_winner must be kept (most recipes, tie broken by oldest createdAt)');
    assert.equal(keptFriday.starterKey, 'friday-meals');
    assert.deepEqual(
      [...keptFriday.recipeIds].sort(),
      ['r_1', 'r_2', 'r_3', 'r_4'],
      'All unique recipes from all 3 friday duplicates must be preserved'
    );

    const keptQuick = firstRun.collections.find((c) => c.id === 'dup_quick_with_recipe');
    assert.ok(keptQuick, 'dup_quick_with_recipe must be kept (most recipes)');
    assert.equal(keptQuick.starterKey, 'quick-busy-day');
    assert.deepEqual(keptQuick.recipeIds, ['r_5']);

    const customGroup = firstRun.collections.find((c) => c.id === 'usr_custom_salads');
    assert.ok(customGroup, 'User-created group must remain untouched');
    assert.deepEqual(customGroup.recipeIds, ['r_6']);

    const renamedGroup = firstRun.collections.find((c) => c.id === 'usr_renamed_starter');
    assert.ok(renamedGroup, 'Renamed starter group must remain untouched');
    assert.equal(renamedGroup.name, 'שולחן שבת של אמא');
    assert.deepEqual(renamedGroup.recipeIds, ['r_7']);

    // [ACT] Second migration run (idempotency check)
    const secondRun = deduplicateStarterGroups(firstRun.collections);
    console.log(
      `[ACT]: Second run counts: found=${secondRun.found}, merged=${secondRun.merged}, removed=${secondRun.removed}`
    );

    // [ASSERT] Strict no-op on second run
    assert.equal(secondRun.found, 0, '2nd run must find 0 duplicates');
    assert.equal(secondRun.merged, 0, '2nd run must merge 0 groups');
    assert.equal(secondRun.removed, 0, '2nd run must remove 0 groups');
    assert.deepEqual(secondRun.removedIds, [], '2nd run must have empty removedIds');
    assert.equal(secondRun.collections.length, firstRun.collections.length);

    console.log(`[TEST END]: Migration pure unit test passed in ${Date.now() - t0}ms`);
  });

  test('Service & HTTP: deduplicateStarterGroupsForUser, auto-dedup on GET, rename detachment, and deduplicateAllStarterGroups', async () => {
    const t0 = Date.now();
    console.log('[TEST START]: Service & HTTP auto-dedup + rename safety test');
    CuratedCollectionsService.resetForTests();

    // [ARRANGE] Seed legacy duplicates for two users directly in store
    const u1 = 'usr_service_dedup_1';
    const u2 = 'usr_service_dedup_2';
    const baseRecord = (id: string, ownerUserId: string, name: string, recipeIds: string[], createdAt: string): CollectionRecord => ({
      id,
      slug: id,
      scope: 'user',
      ownerUserId,
      starterKey: null,
      name,
      subtitle: null,
      description: null,
      icon: '🍽️',
      coverImage: null,
      colorGradient: 'linear-gradient(135deg, #065f46 0%, #10b981 100%)',
      sortOrder: 1,
      published: true,
      recipeIds,
      createdAt,
      updatedAt: createdAt,
    });

    CuratedCollectionsService.insertRawCollectionForTests(
      baseRecord('u1_d1', u1, 'קינוחים של פעם בשבוע', ['r_a'], '2026-09-01T10:00:00.000Z')
    );
    CuratedCollectionsService.insertRawCollectionForTests(
      baseRecord('u1_d2', u1, 'קינוחים של פעם בשבוע', ['r_b'], '2026-09-02T10:00:00.000Z')
    );
    CuratedCollectionsService.insertRawCollectionForTests(
      baseRecord('u2_d1', u2, 'אשתי היקרה', ['r_x'], '2026-09-01T10:00:00.000Z')
    );
    CuratedCollectionsService.insertRawCollectionForTests(
      baseRecord('u2_d2', u2, 'אשתי היקרה', ['r_y', 'r_z'], '2026-09-02T10:00:00.000Z')
    );

    // [ACT 1] Targeted per-user migration for u1
    const u1Run1 = await deduplicateStarterGroupsForUser(u1);
    assert.equal(u1Run1.removed, 1, 'u1 should have 1 duplicate removed');
    assert.equal(u1Run1.collections.length, 1);
    assert.equal(u1Run1.collections[0].id, 'u1_d1', 'Tie in recipe count (1 vs 1) must keep oldest createdAt');
    assert.deepEqual([...u1Run1.collections[0].recipeIds].sort(), ['r_a', 'r_b']);

    // Re-run for u1 -> strict no-op
    const u1Run2 = await deduplicateStarterGroupsForUser(u1);
    assert.equal(u1Run2.removed, 0);
    assert.equal(u1Run2.merged, 0);

    // [ACT 2] GET /api/v1/user/collections for u2 auto-heals legacy duplicates safely on first read
    const u2Token = makeUserToken(u2, 'u2@example.com');
    const u2GetRes = await app.inject({
      method: 'GET',
      url: '/api/v1/user/collections',
      headers: { Authorization: `Bearer ${u2Token}` },
    });
    assert.equal(u2GetRes.statusCode, 200);
    const u2Body = u2GetRes.json() as { collections: CollectionRecord[] };
    assert.equal(u2Body.collections.length, 1, 'GET must auto-dedup u2 duplicate starter rows');
    assert.equal(u2Body.collections[0].id, 'u2_d2', 'u2_d2 has more recipes (2 vs 1) so it must win');
    assert.equal(u2Body.collections[0].starterKey, 'my-dear-wife');
    assert.deepEqual([...u2Body.collections[0].recipeIds].sort(), ['r_x', 'r_y', 'r_z']);

    // [ACT 3] Renaming a starter group via PUT detaches starterKey so it is treated as user-customized
    const renameRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/user/collections/${u2Body.collections[0].id}`,
      headers: { Authorization: `Bearer ${u2Token}` },
      payload: { name: 'המתכונים האהובים בבית' },
    });
    assert.equal(renameRes.statusCode, 200);
    const renamedCol = renameRes.json().collection as CollectionRecord;
    assert.equal(renamedCol.name, 'המתכונים האהובים בבית');
    assert.equal(renamedCol.starterKey, null, 'Renaming a starter group must clear starterKey');

    // [ACT 4] Global migration across all users is now a strict no-op
    const globalRun = await deduplicateAllStarterGroups();
    assert.equal(globalRun.found, 0);
    assert.equal(globalRun.merged, 0);
    assert.equal(globalRun.removed, 0);
    assert.deepEqual(globalRun.removedIds, []);

    console.log(`[TEST END]: Service & HTTP test passed in ${Date.now() - t0}ms`);
  });
});
