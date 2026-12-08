import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../app.js';

type TimersMod = typeof import('../../../../public/cooking-timers.js');
type AlertMod = typeof import('../../../../public/cooking-timers-alert.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

function createMockLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

describe('MyRecipesApp v2.5.5 (Build 69) — Cooking Timers v2', () => {
  let mockStorage: ReturnType<typeof createMockLocalStorage>;
  let timersMod: TimersMod;
  let alertMod: AlertMod;

  before(async () => {
    timersMod = await import('../../../../public/cooking-timers.js');
    alertMod = await import('../../../../public/cooking-timers-alert.js');
  });

  beforeEach(() => {
    mockStorage = createMockLocalStorage();
    (globalThis as unknown as { localStorage: ReturnType<typeof createMockLocalStorage> }).localStorage =
      mockStorage;
  });

  it('1. Absolute endTime (Date.now()) & localStorage persistence across loadTimers()', () => {
    console.log('[TEST START]: 1. Absolute endTime & localStorage persistence across loadTimers()');
    const t0 = 1_700_000_000_000;
    const record = timersMod.startStepTimer({
      recipeId: 'rec-1',
      recipeTitle: 'פסטה רוזה',
      stepIndex: 2,
      stepLabel: 'בישול הפסטה',
      durationMinutes: 10,
      now: t0,
    });

    assert.equal(record.endTime, t0 + 10 * 60 * 1000);
    assert.equal(record.status, 'running');
    assert.ok(mockStorage.getItem(timersMod.TIMERS_STORAGE_KEY), 'Expected timers persisted in localStorage');

    const stillRunning = timersMod.loadTimers(t0 + 60_000);
    assert.equal(stillRunning.length, 1);
    assert.equal(stillRunning[0].status, 'running');

    const reconciledFinished = timersMod.loadTimers(t0 + 10 * 60 * 1000 + 5_000);
    assert.equal(reconciledFinished.length, 1);
    assert.equal(reconciledFinished[0].status, 'finished');
    console.log('[ASSERT]: Absolute endTime and loadTimers() reconciliation verified');
    console.log('[TEST END]: 1. PASS');
  });

  it('2. Edit controls: adjustStepTimer, clamp <= 0, parseManualMmSs + setStepTimerRemaining, addFiveMinutesToTimer, resetStepTimer', () => {
    console.log('[TEST START]: 2. Edit controls and manual mm:ss parsing');
    const t0 = 1_700_000_100_000;
    const timer = timersMod.startStepTimer({
      recipeId: 'rec-2',
      recipeTitle: 'אורז בסמטי',
      stepIndex: 0,
      stepLabel: 'בישול מכוסה',
      durationMinutes: 10,
      now: t0,
    });

    const plus60 = timersMod.adjustStepTimer(timer.id, 60, t0);
    assert.equal(plus60?.endTime, t0 + 660_000);

    const minus60 = timersMod.adjustStepTimer(timer.id, -60, t0);
    assert.equal(minus60?.endTime, t0 + 600_000);

    const plus300 = timersMod.adjustStepTimer(timer.id, 300, t0);
    assert.equal(plus300?.endTime, t0 + 900_000);

    const minus300 = timersMod.adjustStepTimer(timer.id, -300, t0);
    assert.equal(minus300?.endTime, t0 + 600_000);

    const clamped = timersMod.adjustStepTimer(timer.id, -10_000, t0);
    assert.equal(clamped?.status, 'finished');
    assert.equal(clamped?.endTime, t0);

    assert.equal(timersMod.parseManualMmSs('05:30'), 330);
    assert.equal(timersMod.parseManualMmSs('12'), 720);
    assert.equal(timersMod.parseManualMmSs('0:00'), 0);
    assert.equal(timersMod.parseManualMmSs('1:75'), null);
    assert.equal(timersMod.parseManualMmSs('abc'), null);

    const manualSet = timersMod.setStepTimerRemaining(timer.id, timersMod.parseManualMmSs('05:30')!, t0);
    assert.equal(manualSet?.status, 'running');
    assert.equal(manualSet?.endTime, t0 + 330_000);

    const manualZero = timersMod.setStepTimerRemaining(timer.id, timersMod.parseManualMmSs('0:00')!, t0);
    assert.equal(manualZero?.status, 'finished');

    const addedFive = timersMod.addFiveMinutesToTimer(timer.id, t0);
    assert.equal(addedFive?.status, 'running');
    assert.equal(addedFive?.endTime, t0 + 300_000);

    const reset = timersMod.resetStepTimer(timer.id);
    assert.equal(reset?.status, 'paused');
    assert.equal(reset?.pausedRemainingSec, 600);
    assert.equal(reset?.endTime, null);
    assert.equal(reset?.acknowledged, true);

    console.log('[ASSERT]: adjustStepTimer, clamp <= 0, parseManualMmSs, setStepTimerRemaining, addFiveMinutesToTimer, and resetStepTimer verified');
    console.log('[TEST END]: 2. PASS');
  });

  it('3. Count-up after finishing (+03:20, Hebrew elapsed text) and acknowledgeStepTimer', () => {
    console.log('[TEST START]: 3. Count-up snapshots after finishing and acknowledgeStepTimer');
    const t0 = 1_700_000_200_000;
    const timer = timersMod.startStepTimer({
      recipeId: 'rec-3',
      recipeTitle: 'עוגת שוקולד',
      stepIndex: 1,
      stepLabel: 'אפייה',
      durationMinutes: 1,
      now: t0,
    });
    const endTime = t0 + 60_000;

    const snapNow = timersMod.getTimerSnapshot(timer, endTime + 10_000);
    assert.equal(snapNow.isFinished, true);
    assert.equal(snapNow.displayText, '+00:10');
    assert.equal(snapNow.elapsedHebrewText, 'הסתיים כעת');

    const snapOneMin = timersMod.getTimerSnapshot(timer, endTime + 75_000);
    assert.equal(snapOneMin.displayText, '+01:15');
    assert.equal(snapOneMin.elapsedHebrewText, 'הסתיים לפני דקה');

    const snapThreeMins = timersMod.getTimerSnapshot(timer, endTime + 200_000);
    assert.equal(snapThreeMins.displayText, '+03:20');
    assert.equal(snapThreeMins.elapsedHebrewText, 'הסתיים לפני 3 דקות');

    const acked = timersMod.acknowledgeStepTimer(timer.id);
    assert.equal(acked?.acknowledged, true);
    assert.equal(timersMod.loadTimers(endTime + 200_000).length, 0);

    console.log('[ASSERT]: getTimerSnapshot count-up (+03:20, Hebrew strings) and acknowledgeStepTimer verified');
    console.log('[TEST END]: 3. PASS');
  });

  it('4. Multiple timers urgency sorting (getActiveTimers) and hasActiveTimerForRecipe', () => {
    console.log('[TEST START]: 4. Urgency sorting and hasActiveTimerForRecipe');
    const t0 = 1_700_000_300_000;

    // Paused timer
    const pausedRec = timersMod.startStepTimer({
      recipeId: 'r-paused',
      recipeTitle: 'מרק',
      stepIndex: 0,
      stepLabel: 'הרתחה',
      durationMinutes: 15,
      now: t0,
    });
    timersMod.pauseStepTimer(pausedRec.id, t0);

    // Running later (endTime = t0 + 20m)
    timersMod.startStepTimer({
      recipeId: 'r-run-later',
      recipeTitle: 'לחם',
      stepIndex: 0,
      stepLabel: 'תפיחה',
      durationMinutes: 20,
      now: t0,
    });

    // Running soonest (endTime = t0 + 8m)
    timersMod.startStepTimer({
      recipeId: 'r-run-soon',
      recipeTitle: 'לחם',
      stepIndex: 1,
      stepLabel: 'חימום תנור',
      durationMinutes: 8,
      now: t0,
    });

    // Finished newer (endTime = t0 + 5m)
    timersMod.startStepTimer({
      recipeId: 'r-fin-new',
      recipeTitle: 'סלט',
      stepIndex: 0,
      stepLabel: 'קלייה',
      durationMinutes: 5,
      now: t0,
    });

    // Finished oldest (endTime = t0 + 2m)
    timersMod.startStepTimer({
      recipeId: 'r-fin-old',
      recipeTitle: 'סלט',
      stepIndex: 1,
      stepLabel: 'צינון',
      durationMinutes: 2,
      now: t0,
    });

    const checkNow = t0 + 6 * 60_000;
    const sorted = timersMod.getActiveTimers(checkNow);
    assert.deepEqual(
      sorted.map((t) => t.id),
      [
        timersMod.buildTimerId('r-fin-old', 'סלט', 1),
        timersMod.buildTimerId('r-fin-new', 'סלט', 0),
        timersMod.buildTimerId('r-run-soon', 'לחם', 1),
        timersMod.buildTimerId('r-run-later', 'לחם', 0),
        timersMod.buildTimerId('r-paused', 'מרק', 0),
      ]
    );

    const breadStatus = timersMod.hasActiveTimerForRecipe('r-run-soon', 'לחם', checkNow);
    assert.deepEqual(breadStatus, { active: true, hasFinished: false, count: 1 });

    const saladStatus = timersMod.hasActiveTimerForRecipe('r-fin-old', 'סלט', checkNow);
    assert.deepEqual(saladStatus, { active: true, hasFinished: true, count: 1 });

    const noneStatus = timersMod.hasActiveTimerForRecipe('r-none', 'לא קיים', checkNow);
    assert.deepEqual(noneStatus, { active: false, hasFinished: false, count: 0 });

    console.log('[ASSERT]: getActiveTimers urgency order and hasActiveTimerForRecipe verified');
    console.log('[TEST END]: 4. PASS');
  });

  it('5. cooking-timers-alert.js settings persistence (loadTimerSettings, saveTimerSettings)', () => {
    console.log('[TEST START]: 5. Alert settings persistence');
    const defaults = alertMod.loadTimerSettings();
    assert.deepEqual(defaults, alertMod.DEFAULT_TIMER_SETTINGS);

    const saved = alertMod.saveTimerSettings({
      soundEnabled: false,
      soundType: 'bell',
      volume: 0.45,
      repeatReminderEnabled: false,
    });
    assert.deepEqual(saved, {
      soundEnabled: false,
      soundType: 'bell',
      volume: 0.45,
      repeatReminderEnabled: false,
    });

    assert.ok(mockStorage.getItem(alertMod.TIMER_SETTINGS_KEY), 'Expected settings persisted in localStorage');
    const reloaded = alertMod.loadTimerSettings();
    assert.deepEqual(reloaded, saved);

    const clamped = alertMod.saveTimerSettings({ volume: 2.5, soundType: 'invalid' as 'chime' });
    assert.equal(clamped.volume, 1);
    assert.equal(clamped.soundType, 'chime');

    console.log('[ASSERT]: loadTimerSettings and saveTimerSettings persistence & sanitization verified');
    console.log('[TEST END]: 5. PASS');
  });

  it('6. Fastify buildApp() serves /cooking-timers.js, /cooking-timers-alert.js, /cooking-timers-ui.js (HTTP 200)', async () => {
    console.log('[TEST START]: 6. Fastify serves cooking-timers modules (HTTP 200)');
    const app = buildApp();
    try {
      for (const route of ['/cooking-timers.js', '/cooking-timers-alert.js', '/cooking-timers-ui.js']) {
        const res = await app.inject({ method: 'GET', url: route });
        assert.equal(res.statusCode, 200, `Expected HTTP 200 for ${route}`);
        assert.match(String(res.headers['content-type'] || ''), /application\/javascript/);
        assert.ok(res.body.length > 0, `Expected non-empty body for ${route}`);
      }
      console.log('[ASSERT]: All 3 cooking-timers JS modules served with HTTP 200');
      console.log('[TEST END]: 6. PASS');
    } finally {
      await app.close();
    }
  });

  it('7. public/app.html contains timer UI elements and preserves v2.5.5 (Build 69)', () => {
    console.log('[TEST START]: 7. Verify public/app.html timer DOM IDs and version');
    const appHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'app.html'), 'utf8');

    for (const id of [
      'global-timer-bar',
      'global-timer-foreground-banner',
      'global-timer-list-modal',
      'timer-manual-edit-modal',
      'timer-sound-enabled-toggle',
    ]) {
      assert.ok(appHtml.includes(`id="${id}"`), `Expected public/app.html to contain id="${id}"`);
    }
    assert.ok(appHtml.includes('v2.5.5 (Build 69)'), 'Expected public/app.html to preserve v2.5.5 (Build 69)');

    console.log('[ASSERT]: All 5 timer DOM IDs and v2.5.5 (Build 69) verified in public/app.html');
    console.log('[TEST END]: 7. PASS');
  });
});
