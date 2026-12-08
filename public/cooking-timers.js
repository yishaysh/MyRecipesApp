/**
 * Cooking Timers Engine Module
 * Standalone, zero-dependency ESM module for MyRecipesApp's step-level
 * cooking timers with localStorage persistence and timestamp reconciliation.
 * Also runnable in Node tests with a mocked global `localStorage`.
 */

export const TIMERS_STORAGE_KEY = 'myrecipes_timers_v2';

/**
 * @typedef {'running' | 'paused' | 'finished'} TimerStatus
 */

/**
 * @typedef {Object} CookingTimerRecord
 * @property {string} id
 * @property {string | null} recipeId
 * @property {string} recipeTitle
 * @property {number} stepIndex
 * @property {string} stepLabel
 * @property {number} originalDurationSec
 * @property {number | null} endTime
 * @property {number | null} pausedRemainingSec
 * @property {TimerStatus} status
 * @property {boolean} acknowledged
 * @property {number | null} lastReminderAt
 * @property {{ type: 'saved' | 'curated' | 'discover', id: string | null, slug: string | null, title: string } | null} [recipeRoute]
 * @property {Object | null} [recipeFallback]
 */

/**
 * @typedef {Object} TimerSnapshot
 * @property {string} id
 * @property {TimerStatus} status
 * @property {boolean} isFinished
 * @property {number} remainingSec
 * @property {number} elapsedSinceEndSec
 * @property {string} displayText
 * @property {string} elapsedHebrewText
 */

function getStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage !== null) {
      return localStorage;
    }
    if (typeof globalThis !== 'undefined' && globalThis.localStorage != null) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return null;
}

/**
 * Builds the canonical timer ID for a recipe step.
 * @param {string | null | undefined} recipeId
 * @param {string | null | undefined} recipeTitle
 * @param {number} stepIndex
 * @returns {string}
 */
export function buildTimerId(recipeId, recipeTitle, stepIndex) {
  const recipeKey = recipeId || recipeTitle || '';
  return `${recipeKey}__step_${stepIndex}`;
}

function formatMmSs(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function reconcileTimer(timer, now) {
  if (!timer || typeof timer !== 'object') return null;
  if (
    timer.status === 'running' &&
    typeof timer.endTime === 'number' &&
    now >= timer.endTime
  ) {
    return { ...timer, status: 'finished' };
  }
  return { ...timer };
}

/**
 * Loads all timers from localStorage and reconciles any running timers
 * whose endTime has passed to `status: 'finished'`.
 * @param {number} [now=Date.now()]
 * @returns {CookingTimerRecord[]}
 */
export function loadTimers(now = Date.now()) {
  const storage = getStorage();
  if (!storage) return [];

  try {
    const raw = storage.getItem(TIMERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((t) => reconcileTimer(t, now)).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Persists the given timer array to localStorage.
 * @param {CookingTimerRecord[]} timers
 * @returns {CookingTimerRecord[]}
 */
export function saveTimers(timers) {
  const list = Array.isArray(timers) ? timers : [];
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(TIMERS_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // Ignore quota or serialization errors
    }
  }
  return list;
}

/**
 * Creates or restarts a timer for a specific recipe step.
 * @param {Object} params
 * @param {string | null} [params.recipeId]
 * @param {string} params.recipeTitle
 * @param {number} params.stepIndex
 * @param {string} params.stepLabel
 * @param {number} params.durationMinutes
 * @param {{ type?: 'saved' | 'curated' | 'discover', id?: string | null, slug?: string | null, title?: string } | null} [params.recipeRoute]
 * @param {Object | null} [params.recipeFallback]
 * @param {number} [params.now=Date.now()]
 * @returns {CookingTimerRecord}
 */
export function startStepTimer({
  recipeId = null,
  recipeTitle,
  stepIndex,
  stepLabel,
  durationMinutes,
  recipeRoute = null,
  recipeFallback = null,
  now = Date.now(),
}) {
  const normalizedRecipeId = recipeId ? String(recipeId) : null;
  const normalizedTitle = String(recipeTitle ?? '');
  const id = buildTimerId(normalizedRecipeId, normalizedTitle, stepIndex);
  const durationSec = Math.max(0, Math.round(Number(durationMinutes) * 60));
  const endTime = now + durationSec * 1000;

  const normalizedRoute =
    recipeRoute && typeof recipeRoute === 'object'
      ? {
          type:
            recipeRoute.type === 'curated' || recipeRoute.type === 'discover'
              ? recipeRoute.type
              : 'saved',
          id: recipeRoute.id != null ? String(recipeRoute.id) : normalizedRecipeId,
          slug: recipeRoute.slug != null ? String(recipeRoute.slug) : null,
          title:
            recipeRoute.title != null
              ? String(recipeRoute.title)
              : normalizedTitle,
        }
      : {
          type: 'saved',
          id: normalizedRecipeId,
          slug: null,
          title: normalizedTitle,
        };

  /** @type {CookingTimerRecord} */
  const record = {
    id,
    recipeId: normalizedRecipeId,
    recipeTitle: normalizedTitle,
    stepIndex: Number(stepIndex),
    stepLabel: String(stepLabel ?? ''),
    originalDurationSec: durationSec,
    endTime,
    pausedRemainingSec: null,
    status: durationSec > 0 ? 'running' : 'finished',
    acknowledged: false,
    lastReminderAt: null,
    recipeRoute: normalizedRoute,
    ...(recipeFallback && typeof recipeFallback === 'object'
      ? { recipeFallback }
      : {}),
  };

  const timers = loadTimers(now).filter((t) => t.id !== id);
  timers.push(record);
  saveTimers(timers);
  return record;
}

/**
 * Pauses a running timer and freezes its remaining seconds.
 * @param {string} id
 * @param {number} [now=Date.now()]
 * @returns {CookingTimerRecord | null}
 */
export function pauseStepTimer(id, now = Date.now()) {
  const timers = loadTimers(now);
  const index = timers.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const timer = timers[index];
  if (timer.status !== 'running') {
    return timer;
  }

  const remaining = Math.max(0, Math.ceil((timer.endTime - now) / 1000));
  const updated = {
    ...timer,
    endTime: null,
    pausedRemainingSec: remaining,
    status: /** @type {const} */ ('paused'),
  };

  timers[index] = updated;
  saveTimers(timers);
  return updated;
}

/**
 * Resumes a paused timer from its frozen remaining seconds.
 * @param {string} id
 * @param {number} [now=Date.now()]
 * @returns {CookingTimerRecord | null}
 */
export function resumeStepTimer(id, now = Date.now()) {
  const timers = loadTimers(now);
  const index = timers.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const timer = timers[index];
  if (timer.status !== 'paused') {
    return timer;
  }

  const remaining = Math.max(0, Number(timer.pausedRemainingSec ?? 0));
  const updated =
    remaining <= 0
      ? {
          ...timer,
          endTime: now,
          pausedRemainingSec: null,
          status: /** @type {const} */ ('finished'),
        }
      : {
          ...timer,
          endTime: now + remaining * 1000,
          pausedRemainingSec: null,
          status: /** @type {const} */ ('running'),
        };

  timers[index] = updated;
  saveTimers(timers);
  return updated;
}

/**
 * Adjusts remaining time by `deltaSec` (-60, +60, -300, +300, etc.).
 * Clamps at 0 and transitions immediately to `'finished'` if `newRemaining <= 0`.
 * @param {string} id
 * @param {number} deltaSec
 * @param {number} [now=Date.now()]
 * @returns {CookingTimerRecord | null}
 */
export function adjustStepTimer(id, deltaSec, now = Date.now()) {
  const timers = loadTimers(now);
  const index = timers.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const timer = timers[index];
  let currentRemaining = 0;
  if (timer.status === 'running' && typeof timer.endTime === 'number') {
    currentRemaining = Math.max(0, Math.ceil((timer.endTime - now) / 1000));
  } else if (timer.status === 'paused') {
    currentRemaining = Math.max(0, Number(timer.pausedRemainingSec ?? 0));
  }

  const newRemaining = currentRemaining + Number(deltaSec);
  let updated;

  if (newRemaining <= 0) {
    updated = {
      ...timer,
      endTime: now,
      pausedRemainingSec: null,
      status: /** @type {const} */ ('finished'),
      acknowledged: false,
    };
  } else if (timer.status === 'paused') {
    updated = {
      ...timer,
      endTime: null,
      pausedRemainingSec: newRemaining,
      status: /** @type {const} */ ('paused'),
    };
  } else {
    updated = {
      ...timer,
      endTime: now + newRemaining * 1000,
      pausedRemainingSec: null,
      status: /** @type {const} */ ('running'),
      acknowledged: false,
    };
  }

  timers[index] = updated;
  saveTimers(timers);
  return updated;
}

/**
 * Sets remaining seconds directly (for manual `mm:ss` edits).
 * If `targetSec <= 0`, transitions immediately to `status: 'finished'`.
 * @param {string} id
 * @param {number} targetSec
 * @param {number} [now=Date.now()]
 * @returns {CookingTimerRecord | null}
 */
export function setStepTimerRemaining(id, targetSec, now = Date.now()) {
  const timers = loadTimers(now);
  const index = timers.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const sec = Math.round(Number(targetSec));
  if (Number.isNaN(sec)) return null;

  const timer = timers[index];
  let updated;

  if (sec <= 0) {
    updated = {
      ...timer,
      endTime: now,
      pausedRemainingSec: null,
      status: /** @type {const} */ ('finished'),
      acknowledged: false,
    };
  } else if (timer.status === 'paused') {
    updated = {
      ...timer,
      endTime: null,
      pausedRemainingSec: sec,
      status: /** @type {const} */ ('paused'),
    };
  } else {
    updated = {
      ...timer,
      endTime: now + sec * 1000,
      pausedRemainingSec: null,
      status: /** @type {const} */ ('running'),
      acknowledged: false,
    };
  }

  timers[index] = updated;
  saveTimers(timers);
  return updated;
}

/**
 * Sets a finished or active timer to run for 5 minutes (300000 ms) from `now`.
 * @param {string} id
 * @param {number} [now=Date.now()]
 * @returns {CookingTimerRecord | null}
 */
export function addFiveMinutesToTimer(id, now = Date.now()) {
  const timers = loadTimers(now);
  const index = timers.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const updated = {
    ...timers[index],
    endTime: now + 300000,
    pausedRemainingSec: null,
    status: /** @type {const} */ ('running'),
    acknowledged: false,
  };

  timers[index] = updated;
  saveTimers(timers);
  return updated;
}

/**
 * Resets a timer back to its `originalDurationSec` in paused state.
 * @param {string} id
 * @returns {CookingTimerRecord | null}
 */
export function resetStepTimer(id) {
  const timers = loadTimers();
  const index = timers.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const timer = timers[index];
  const updated = {
    ...timer,
    endTime: null,
    pausedRemainingSec: timer.originalDurationSec,
    status: /** @type {const} */ ('paused'),
    acknowledged: true,
    lastReminderAt: null,
  };

  timers[index] = updated;
  saveTimers(timers);
  return updated;
}

/**
 * Removes a timer completely from storage.
 * @param {string} id
 * @returns {boolean}
 */
export function removeStepTimer(id) {
  const timers = loadTimers();
  const next = timers.filter((t) => t.id !== id);
  if (next.length === timers.length) return false;
  saveTimers(next);
  return true;
}

/**
 * Marks a timer as acknowledged and removes it from the active list.
 * @param {string} id
 * @returns {CookingTimerRecord | null}
 */
export function acknowledgeStepTimer(id) {
  const timers = loadTimers();
  const timer = timers.find((t) => t.id === id);
  if (!timer) return null;

  const acknowledgedTimer = { ...timer, acknowledged: true };
  saveTimers(timers.filter((t) => t.id !== id));
  return acknowledgedTimer;
}

/**
 * Computes a display snapshot for a timer at timestamp `now`.
 * @param {CookingTimerRecord} timer
 * @param {number} [now=Date.now()]
 * @returns {TimerSnapshot}
 */
export function getTimerSnapshot(timer, now = Date.now()) {
  const isFinished =
    timer.status === 'finished' ||
    (timer.status === 'running' &&
      typeof timer.endTime === 'number' &&
      now >= timer.endTime);

  if (isFinished) {
    const endTime = typeof timer.endTime === 'number' ? timer.endTime : now;
    const elapsedSinceEndSec = Math.max(0, Math.floor((now - endTime) / 1000));
    let elapsedHebrewText = 'הסתיים כעת';
    if (elapsedSinceEndSec >= 120) {
      const mins = Math.floor(elapsedSinceEndSec / 60);
      elapsedHebrewText = `הסתיים לפני ${mins} דקות`;
    } else if (elapsedSinceEndSec >= 60) {
      elapsedHebrewText = 'הסתיים לפני דקה';
    }

    return {
      id: timer.id,
      status: 'finished',
      isFinished: true,
      remainingSec: 0,
      elapsedSinceEndSec,
      displayText: `+${formatMmSs(elapsedSinceEndSec)}`,
      elapsedHebrewText,
    };
  }

  let remainingSec = 0;
  if (timer.status === 'paused') {
    remainingSec = Math.max(0, Math.round(Number(timer.pausedRemainingSec ?? 0)));
  } else if (typeof timer.endTime === 'number') {
    remainingSec = Math.max(0, Math.ceil((timer.endTime - now) / 1000));
  }

  return {
    id: timer.id,
    status: timer.status,
    isFinished: false,
    remainingSec,
    elapsedSinceEndSec: 0,
    displayText: formatMmSs(remainingSec),
    elapsedHebrewText: '',
  };
}

/**
 * Returns all active timers (running, paused, or finished & unacknowledged),
 * sorted by urgency: finished unacknowledged (oldest endTime first),
 * then running (soonest endTime first), then paused.
 * @param {number} [now=Date.now()]
 * @returns {CookingTimerRecord[]}
 */
export function getActiveTimers(now = Date.now()) {
  const timers = loadTimers(now).filter(
    (t) =>
      t.status === 'running' ||
      t.status === 'paused' ||
      (t.status === 'finished' && !t.acknowledged)
  );

  const rank = (status) => {
    if (status === 'finished') return 0;
    if (status === 'running') return 1;
    return 2;
  };

  return timers.sort((a, b) => {
    const rankDiff = rank(a.status) - rank(b.status);
    if (rankDiff !== 0) return rankDiff;

    if (a.status === 'finished' || a.status === 'running') {
      return (a.endTime ?? 0) - (b.endTime ?? 0);
    }

    return (a.pausedRemainingSec ?? 0) - (b.pausedRemainingSec ?? 0);
  });
}

/**
 * Checks whether a recipe currently has any active or finished unacknowledged timers.
 * @param {string | null | undefined} recipeId
 * @param {string | null | undefined} recipeTitle
 * @param {number} [now=Date.now()]
 * @returns {{ active: boolean, hasFinished: boolean, count: number }}
 */
export function hasActiveTimerForRecipe(recipeId, recipeTitle, now = Date.now()) {
  const activeTimers = getActiveTimers(now);
  const matching = activeTimers.filter((t) => {
    if (recipeId) {
      return t.recipeId === recipeId || (!t.recipeId && recipeTitle && t.recipeTitle === recipeTitle);
    }
    return Boolean(recipeTitle) && t.recipeTitle === recipeTitle;
  });

  return {
    active: matching.length > 0,
    hasFinished: matching.some((t) => t.status === 'finished'),
    count: matching.length,
  };
}

/**
 * Parses manual `mm:ss` or whole-minute strings into total seconds.
 * Returns `null` if invalid, `0` for `"0:00"` or `"0"`.
 * @param {string} input
 * @returns {number | null}
 */
export function parseManualMmSs(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.includes(':')) {
    const match = /^(\d+):(\d{1,2})$/.exec(trimmed);
    if (!match) return null;
    const mins = parseInt(match[1], 10);
    const secs = parseInt(match[2], 10);
    if (secs >= 60) return null;
    return mins * 60 + secs;
  }

  if (!/^\d+$/.test(trimmed)) return null;
  return parseInt(trimmed, 10) * 60;
}
