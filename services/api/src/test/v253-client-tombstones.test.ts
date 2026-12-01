import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');
const SW_JS_PATH = path.join(REPO_ROOT, 'public', 'sw.js');

function createMockLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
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
    dump(): Record<string, string> {
      return Object.fromEntries(store.entries());
    },
  };
}

function loadClientTombstoneHarness(initialStorage: Record<string, string> = {}) {
  const html = fs.readFileSync(APP_HTML_PATH, 'utf8');
  const startMarker = "const TOMBSTONES_STORAGE_KEY = 'my_recipes_deleted_tombstones_v1';";
  const endMarker = 'function loadPendingServerDeletesQueue()';
  const startIdx = html.indexOf(startMarker);
  const endIdx = html.indexOf(endMarker);
  assert.ok(startIdx !== -1 && endIdx !== -1 && endIdx > startIdx, 'Could not locate tombstone block in public/app.html');

  const cleanupStart = html.indexOf('function runOneTimeTombstoneCleanupV253()');
  const cleanupEnd = html.indexOf('function runOneTimeTombstoneSafetyMigration()', cleanupStart);
  assert.ok(cleanupStart !== -1 && cleanupEnd !== -1 && cleanupEnd > cleanupStart, 'Could not locate runOneTimeTombstoneCleanupV253 in public/app.html');

  const snippet = [
    "const STORAGE_KEY = 'my_recipes_app_library';",
    html.slice(startIdx, endIdx),
    html.slice(cleanupStart, cleanupEnd),
  ].join('\n');

  const localStorage = createMockLocalStorage(initialStorage);
  let uiUpdatedCount = 0;

  const sandbox: Record<string, any> = {
    URL,
    URLSearchParams,
    TextEncoder,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Date,
    Math,
    JSON,
    Uint8Array,
    Int32Array,
    localStorage,
    savedRecipes: [],
    updateLibraryUI: () => {
      uiUpdatedCount++;
    },
    encodeURIComponent,
    unescape,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);

  return {
    sandbox,
    localStorage,
    getUiUpdatedCount: () => uiUpdatedCount,
    html,
  };
}

describe('v2.5.3 Client-Side Durable Tombstones (public/app.html & public/sw.js)', () => {
  it('sha256Hex and computeSourceUrlHash match Node crypto.createHash("sha256") byte-for-byte', () => {
    console.log('[TEST START]: sha256Hex and computeSourceUrlHash byte-for-byte parity');
    const { sandbox } = loadClientTombstoneHarness();

    const rawStrings = ['', 'abc', 'https://instagram.com/reel/bulk-health-1', 'שייק-ירוק-לניקוי-רעלים'];
    for (const s of rawStrings) {
      const expected = crypto.createHash('sha256').update(s, 'utf8').digest('hex');
      const actual = sandbox.sha256Hex(s);
      assert.equal(actual, expected, `sha256Hex mismatch for "${s}"`);
    }

    const equivalentUrls = [
      'https://www.instagram.com/reel/Bulk-Health-1/?igsh=xyz&utm_source=ig_web&fbclid=123',
      'https://instagram.com/reel/bulk-health-1/?igshid=abc&ref=share&s=1',
      'https://WWW.INSTAGRAM.COM/reel/bulk-health-1///',
    ];
    const normalizedSet = new Set(equivalentUrls.map((u) => sandbox.normalizeRecipeSourceUrl(u)));
    assert.equal(normalizedSet.size, 1, 'All tracking/www/trailing-slash variants must normalize identically');
    const [canonicalUrl] = Array.from(normalizedSet);
    assert.equal(canonicalUrl, 'https://instagram.com/reel/bulk-health-1');

    const expectedUrlHash = crypto.createHash('sha256').update(canonicalUrl, 'utf8').digest('hex');
    for (const u of equivalentUrls) {
      assert.equal(sandbox.computeSourceUrlHash(u), expectedUrlHash);
    }
    console.log('[ASSERT]: Normalized URL and SHA-256 hash match Node crypto byte-for-byte');
    console.log('[TEST END]: sha256Hex parity passed');
  });

  it('3 recipes imported -> delete 2 -> version bump + boot cleanup + stale syncCloudRecipes response -> 2 stay deleted, 3rd remains (guest & signed-in)', () => {
    console.log('[TEST START]: Durable tombstone survival across version bump, boot cleanup, and stale sync');
    const bulkImported = [
      {
        id: 'rec_bulk_1',
        title: 'שייק ירוק',
        sourceUrl: 'https://www.instagram.com/reel/bulk-1/?igsh=aaa',
        updatedAt: '2026-11-20T10:00:00.000Z',
      },
      {
        id: 'rec_bulk_2',
        title: 'חליטת ג׳ינג׳ר',
        sourceUrl: 'https://www.instagram.com/reel/bulk-2/?utm_source=ig',
        updatedAt: '2026-11-20T10:01:00.000Z',
      },
      {
        id: 'rec_bulk_3',
        title: 'מרק עדשים',
        sourceUrl: 'https://www.instagram.com/reel/bulk-3/',
        updatedAt: '2026-11-20T10:02:00.000Z',
      },
    ];

    // Phase 1: User imports 3 recipes and deletes 2 (guest or signed-in)
    const session1 = loadClientTombstoneHarness({
      my_recipes_app_library: JSON.stringify(bulkImported),
    });
    session1.sandbox.savedRecipes = JSON.parse(JSON.stringify(bulkImported));

    const delTime = '2026-11-20T12:00:00.000Z';
    session1.sandbox.recordRecipeTombstone({
      id: 'rec_bulk_1',
      sourceUrl: bulkImported[0].sourceUrl,
      deletedAt: delTime,
    });
    session1.sandbox.recordRecipeTombstone({
      id: 'rec_bulk_2',
      sourceUrl: bulkImported[1].sourceUrl,
      deletedAt: delTime,
    });

    const persistedTombstones = session1.localStorage.getItem('my_recipes_deleted_tombstones_v1');
    assert.ok(persistedTombstones, 'Tombstones must be persisted in localStorage');
    assert.equal(JSON.parse(persistedTombstones).length, 2);

    // Phase 2: Simulate stale localStorage / version bump to v2.5.4 (Build 68) & new-build boot
    const session2 = loadClientTombstoneHarness({
      my_recipes_app_library: JSON.stringify(bulkImported),
      my_recipes_deleted_tombstones_v1: persistedTombstones,
    });
    session2.sandbox.savedRecipes = JSON.parse(JSON.stringify(bulkImported));

    const stripped = session2.sandbox.runOneTimeTombstoneCleanupV253();
    console.log('[ACT]: runOneTimeTombstoneCleanupV253 stripped =', stripped);
    assert.equal(stripped, 2, 'One-time boot cleanup must remove the 2 tombstoned recipes');
    assert.equal(session2.sandbox.savedRecipes.length, 1);
    assert.equal(session2.sandbox.savedRecipes[0].id, 'rec_bulk_3');
    assert.equal(session2.localStorage.getItem('myrecipes_tombstone_cleanup_v253'), '1');

    // Second run is a safe no-op
    assert.equal(session2.sandbox.runOneTimeTombstoneCleanupV253(), 0);

    // Phase 3: Simulate stale syncCloudRecipes response returning all 3 recipes (e.g. before server delete flushed)
    // Plus a server tombstone for rec_bulk_1
    session2.sandbox.mergeRecipeTombstones([
      { recipeId: 'rec_bulk_1', sourceUrlHash: session2.sandbox.computeSourceUrlHash(bulkImported[0].sourceUrl), deletedAt: delTime },
    ]);
    const filteredAfterStaleSync = session2.sandbox.filterOutTombstonedRecipes(
      bulkImported.map((r) => ({ ...r })),
      session2.sandbox.loadRecipeTombstones()
    );
    assert.deepEqual(
      filteredAfterStaleSync.map((r: any) => r.id),
      ['rec_bulk_3'],
      'Stale sync response must NOT resurrect rec_bulk_1 or rec_bulk_2 (matched by id or sourceUrlHash)'
    );

    // Phase 4: Re-import with different tracking params & new ID must still be blocked by sourceUrlHash
    const reimportedWithNewId = [
      {
        id: 'rec_new_id_999',
        title: 'שייק ירוק',
        sourceUrl: 'https://instagram.com/reel/bulk-1?fbclid=newtracker&ref=copy',
        updatedAt: '2026-11-20T11:00:00.000Z', // older than delTime
      },
      bulkImported[2],
    ];
    const filteredByUrlHash = session2.sandbox.filterOutTombstonedRecipes(
      reimportedWithNewId,
      session2.sandbox.loadRecipeTombstones()
    );
    assert.deepEqual(filteredByUrlHash.map((r: any) => r.id), ['rec_bulk_3']);
    console.log('[TEST END]: Durable tombstone survival passed');
  });

  it('respects explicit restore conflict rule (explicitlyRestored === true && updatedAt > deletedAt)', () => {
    console.log('[TEST START]: Explicit restore conflict rule');
    const { sandbox } = loadClientTombstoneHarness();
    const deletedAt = '2026-11-20T12:00:00.000Z';
    sandbox.recordRecipeTombstone({
      id: 'rec_undo_1',
      sourceUrl: 'https://www.instagram.com/reel/undo-1/',
      deletedAt,
    });

    // Case A: explicitlyRestored true and updatedAt strictly newer than deletedAt -> kept
    const restoredNewer = {
      id: 'rec_undo_1',
      title: 'Restored',
      sourceUrl: 'https://instagram.com/reel/undo-1',
      explicitlyRestored: true,
      updatedAt: '2026-11-20T12:00:05.000Z',
    };
    assert.equal(sandbox.filterOutTombstonedRecipes([restoredNewer]).length, 1);

    // Case B: explicitlyRestored true but updatedAt older than deletedAt -> filtered
    const restoredOlder = {
      ...restoredNewer,
      updatedAt: '2026-11-20T11:59:59.000Z',
    };
    assert.equal(sandbox.filterOutTombstonedRecipes([restoredOlder]).length, 0);

    // Case C: removeRecipeTombstone clears tombstone on Undo
    sandbox.removeRecipeTombstone({
      id: 'rec_undo_1',
      sourceUrlHash: sandbox.computeSourceUrlHash('https://instagram.com/reel/undo-1'),
    });
    assert.equal(sandbox.loadRecipeTombstones().length, 0);
    console.log('[TEST END]: Explicit restore conflict rule passed');
  });

  it('verifies public/app.html and public/sw.js wiring for v2.5.4 (Build 68)', () => {
    console.log('[TEST START]: Verify public/app.html & public/sw.js wiring');
    const html = fs.readFileSync(APP_HTML_PATH, 'utf8');
    const sw = fs.readFileSync(SW_JS_PATH, 'utf8');

    assert.match(sw, /CACHE_VERSION\s*=\s*'v2\.5\.4 \(Build 68\)'/);
    assert.match(html, /tombstones:\s*localTombstones/);
    assert.match(html, /addLocalRecipeTombstone\(deletedCopy\)/);
    assert.match(html, /entry\.payload\.explicitlyRestored\s*=\s*true/);
    assert.match(html, /applyServiceWorkerUpdate\(\)[\s\S]*flushPendingServerDeletes/);
    assert.match(html, /controllerchange[\s\S]*flushPendingServerDeletes/);
    assert.match(html, /runOneTimeTombstoneCleanupV253\(\)/);
    assert.match(html, /options\.skipIfTombstoned/);
    console.log('[TEST END]: Wiring verification passed');
  });
});
