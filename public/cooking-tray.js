/**
 * Cooking Tray & Screen Wake Lock Platform Module
 * Standalone, zero-dependency ESM module for MyRecipesApp's temporary
 * "Cooking Now" tray (localStorage persistence, reconciliation, subscribers)
 * and Screen Wake Lock + PWA visibilitychange lifecycle management.
 */

export const TRAY_STORAGE_KEY = 'myrecipes_cooking_tray_v1';
const TRAY_SCHEMA_VERSION = 1;

/**
 * @typedef {Object} TraySubstitution
 * @property {string} substituteName
 * @property {string} substituteQtyText
 * @property {string} originalText
 * @property {string} kosherCategory
 * @property {string} note
 * @property {string[]} tags
 */

/**
 * @typedef {Object} CookingTrayItem
 * @property {string} recipeId
 * @property {number} addedAt
 * @property {string[]} checkedIngredients
 * @property {number[]} checkedSteps
 * @property {Record<string, TraySubstitution>} substitutions
 */

/**
 * @typedef {Object} CookingTrayState
 * @property {number} version
 * @property {string | null} activeRecipeId
 * @property {CookingTrayItem[]} items
 */

/** @type {CookingTrayState | null} */
let inMemoryState = null;

/** @type {Set<(state: CookingTrayState) => void>} */
const subscribers = new Set();

/** @type {WakeLockSentinel | null} */
let wakeLockSentinel = null;

/** @type {(() => void) | null} */
let wakeLockReleaseListener = null;

/** @type {(() => void) | null} */
let activeVisibilityUnbind = null;

/**
 * Creates a clean default tray state.
 * @returns {CookingTrayState}
 */
function createDefaultState() {
  return {
    version: TRAY_SCHEMA_VERSION,
    activeRecipeId: null,
    items: [],
  };
}

/**
 * Returns a deep clone of a tray state so callers/subscribers cannot mutate internal state.
 * @param {CookingTrayState} state
 * @returns {CookingTrayState}
 */
function cloneState(state) {
  return {
    version: TRAY_SCHEMA_VERSION,
    activeRecipeId: state.activeRecipeId,
    items: state.items.map((item) => {
      /** @type {Record<string, TraySubstitution>} */
      const subsCopy = {};
      for (const [key, sub] of Object.entries(item.substitutions)) {
        subsCopy[key] = {
          substituteName: sub.substituteName,
          substituteQtyText: sub.substituteQtyText,
          originalText: sub.originalText,
          kosherCategory: sub.kosherCategory,
          note: sub.note,
          tags: [...sub.tags],
        };
      }
      return {
        recipeId: item.recipeId,
        addedAt: item.addedAt,
        checkedIngredients: [...item.checkedIngredients],
        checkedSteps: [...item.checkedSteps],
        substitutions: subsCopy,
      };
    }),
  };
}

/**
 * Normalizes a substitution payload into the canonical shape.
 * @param {unknown} raw
 * @returns {TraySubstitution}
 */
function normalizeSubstitution(raw) {
  const src = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const rawTags = Array.isArray(src.tags) ? src.tags : [];
  return {
    substituteName: typeof src.substituteName === 'string' ? src.substituteName : '',
    substituteQtyText: typeof src.substituteQtyText === 'string' ? src.substituteQtyText : '',
    originalText: typeof src.originalText === 'string' ? src.originalText : '',
    kosherCategory: typeof src.kosherCategory === 'string' ? src.kosherCategory : '',
    note: typeof src.note === 'string' ? src.note : '',
    tags: rawTags.filter((t) => typeof t === 'string'),
  };
}

/**
 * Validates and sanitizes an unknown parsed JSON value into a valid CookingTrayState.
 * @param {unknown} raw
 * @returns {CookingTrayState}
 */
function sanitizeTrayState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultState();
  }
  const obj = /** @type {Record<string, unknown>} */ (raw);
  if (obj.version !== TRAY_SCHEMA_VERSION || !Array.isArray(obj.items)) {
    return createDefaultState();
  }

  /** @type {CookingTrayItem[]} */
  const items = [];
  const seenIds = new Set();

  for (const rawItem of obj.items) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      continue;
    }
    const item = /** @type {Record<string, unknown>} */ (rawItem);
    const recipeId = typeof item.recipeId === 'string' ? item.recipeId.trim() : '';
    if (!recipeId || seenIds.has(recipeId)) {
      continue;
    }
    seenIds.add(recipeId);

    const addedAt =
      typeof item.addedAt === 'number' && Number.isFinite(item.addedAt)
        ? item.addedAt
        : Date.now();

    const checkedIngredients = Array.isArray(item.checkedIngredients)
      ? Array.from(
          new Set(
            item.checkedIngredients.filter((k) => typeof k === 'string' && k.length > 0)
          )
        )
      : [];

    const checkedSteps = Array.isArray(item.checkedSteps)
      ? Array.from(
          new Set(
            item.checkedSteps.filter((idx) => Number.isInteger(idx) && idx >= 0)
          )
        )
      : [];

    /** @type {Record<string, TraySubstitution>} */
    const substitutions = {};
    if (item.substitutions && typeof item.substitutions === 'object' && !Array.isArray(item.substitutions)) {
      for (const [ingKey, subVal] of Object.entries(item.substitutions)) {
        if (typeof ingKey === 'string' && ingKey.length > 0 && subVal && typeof subVal === 'object') {
          substitutions[ingKey] = normalizeSubstitution(subVal);
        }
      }
    }

    items.push({
      recipeId,
      addedAt,
      checkedIngredients,
      checkedSteps,
      substitutions,
    });
  }

  const rawActiveId = typeof obj.activeRecipeId === 'string' ? obj.activeRecipeId.trim() : null;
  const activeRecipeId =
    rawActiveId && seenIds.has(rawActiveId)
      ? rawActiveId
      : items[0]?.recipeId || null;

  return {
    version: TRAY_SCHEMA_VERSION,
    activeRecipeId,
    items,
  };
}

/**
 * Safely reads from localStorage without throwing.
 * @returns {Storage | null}
 */
function getSafeStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch (_err) {
    // Ignore SecurityError / restricted storage access
  }
  return null;
}

/**
 * Persists the current in-memory state to localStorage safely.
 */
function persistState() {
  if (!inMemoryState) return;
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(TRAY_STORAGE_KEY, JSON.stringify(inMemoryState));
  } catch (_err) {
    // Ignore QuotaExceededError or private-mode storage errors
  }
}

/**
 * Notifies all registered tray subscribers with a read-safe state copy.
 */
function notifySubscribers() {
  if (!inMemoryState) return;
  const snapshot = cloneState(inMemoryState);
  for (const listener of Array.from(subscribers)) {
    try {
      listener(cloneState(snapshot));
    } catch (_err) {
      // Isolate subscriber errors so other listeners still run
    }
  }
}

/**
 * Ensures in-memory state is initialized.
 * @returns {CookingTrayState}
 */
function ensureState() {
  if (!inMemoryState) {
    loadCookingTray();
  }
  return /** @type {CookingTrayState} */ (inMemoryState);
}

/**
 * Loads the cooking tray state from localStorage safely.
 * Resets to a clean default if missing, malformed, or corrupted.
 * @returns {CookingTrayState}
 */
export function loadCookingTray() {
  const storage = getSafeStorage();
  if (!storage) {
    inMemoryState = createDefaultState();
    return cloneState(inMemoryState);
  }

  try {
    const raw = storage.getItem(TRAY_STORAGE_KEY);
    if (!raw) {
      inMemoryState = createDefaultState();
      return cloneState(inMemoryState);
    }
    const parsed = JSON.parse(raw);
    inMemoryState = sanitizeTrayState(parsed);
  } catch (_err) {
    inMemoryState = createDefaultState();
    try {
      storage.setItem(TRAY_STORAGE_KEY, JSON.stringify(inMemoryState));
    } catch (_writeErr) {
      // Ignore storage write errors
    }
  }

  return cloneState(inMemoryState);
}

/**
 * Returns a read-safe copy of the current in-memory cooking tray state.
 * @returns {CookingTrayState}
 */
export function getCookingTrayState() {
  return cloneState(ensureState());
}

/**
 * Registers a listener invoked whenever the cooking tray state changes.
 * @param {(state: CookingTrayState) => void} listener
 * @returns {() => void} Unsubscribe function
 */
export function subscribeCookingTray(listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

/**
 * Reconciles the tray against the current savedRecipes array without mutating savedRecipes.
 * - Drops items whose recipeId no longer exists in validRecipes.
 * - Prunes out-of-range checkedSteps indexes for surviving items.
 * - Updates activeRecipeId if it is no longer present in items.
 * @param {Array<{ id: string, ingredients?: unknown[], instructions?: unknown[] }>} validRecipes
 * @returns {CookingTrayState}
 */
export function reconcileCookingTray(validRecipes) {
  const state = ensureState();
  if (!Array.isArray(validRecipes)) {
    return cloneState(state);
  }

  /** @type {Map<string, { id: string, instructions?: unknown[] }>} */
  const recipeById = new Map();
  for (const recipe of validRecipes) {
    if (recipe && typeof recipe === 'object' && typeof recipe.id === 'string' && recipe.id.length > 0) {
      recipeById.set(recipe.id, recipe);
    }
  }

  let changed = false;
  /** @type {CookingTrayItem[]} */
  const nextItems = [];

  for (const item of state.items) {
    const recipe = recipeById.get(item.recipeId);
    if (!recipe) {
      changed = true;
      continue;
    }

    const stepCount = Array.isArray(recipe.instructions) ? recipe.instructions.length : 0;
    const prunedSteps = item.checkedSteps.filter((idx) => idx >= 0 && idx < stepCount);
    if (prunedSteps.length !== item.checkedSteps.length) {
      changed = true;
      item.checkedSteps = prunedSteps;
    }

    nextItems.push(item);
  }

  if (nextItems.length !== state.items.length) {
    state.items = nextItems;
  }

  const activeStillExists =
    state.activeRecipeId !== null &&
    state.items.some((item) => item.recipeId === state.activeRecipeId);

  if (!activeStillExists) {
    const nextActiveId = state.items[0]?.recipeId || null;
    if (nextActiveId !== state.activeRecipeId) {
      state.activeRecipeId = nextActiveId;
      changed = true;
    }
  }

  if (changed) {
    persistState();
    notifySubscribers();
  }

  return cloneState(state);
}

/**
 * Checks whether a recipe is currently in the cooking tray.
 * @param {string} recipeId
 * @returns {boolean}
 */
export function isRecipeInCookingTray(recipeId) {
  if (typeof recipeId !== 'string' || !recipeId) return false;
  const state = ensureState();
  return state.items.some((item) => item.recipeId === recipeId);
}

/**
 * Adds a recipe to the cooking tray (or optionally activates it if already present).
 * @param {string} recipeId
 * @param {{ activate?: boolean }} [options]
 * @returns {CookingTrayState}
 */
export function addRecipeToCookingTray(recipeId, { activate = false } = {}) {
  const state = ensureState();
  if (typeof recipeId !== 'string' || !recipeId.trim()) {
    return cloneState(state);
  }
  const normalizedId = recipeId.trim();
  const existing = state.items.find((item) => item.recipeId === normalizedId);

  if (existing) {
    if (activate && state.activeRecipeId !== normalizedId) {
      state.activeRecipeId = normalizedId;
      persistState();
      notifySubscribers();
    }
    return cloneState(state);
  }

  state.items.push({
    recipeId: normalizedId,
    addedAt: Date.now(),
    checkedIngredients: [],
    checkedSteps: [],
    substitutions: {},
  });

  if (activate || !state.activeRecipeId) {
    state.activeRecipeId = normalizedId;
  }

  persistState();
  notifySubscribers();
  return cloneState(state);
}

/**
 * Removes a recipe from the cooking tray, clearing its temporary state.
 * If it was activeRecipeId, selects the next remaining recipe or null if empty.
 * @param {string} recipeId
 * @returns {CookingTrayState}
 */
export function removeRecipeFromCookingTray(recipeId) {
  const state = ensureState();
  if (typeof recipeId !== 'string' || !recipeId) {
    return cloneState(state);
  }

  const index = state.items.findIndex((item) => item.recipeId === recipeId);
  if (index === -1) {
    return cloneState(state);
  }

  state.items.splice(index, 1);

  if (state.activeRecipeId === recipeId) {
    const nextItem = state.items[index] || state.items[index - 1] || state.items[0] || null;
    state.activeRecipeId = nextItem ? nextItem.recipeId : null;
  }

  persistState();
  notifySubscribers();
  return cloneState(state);
}

/**
 * Toggles a recipe's presence in the cooking tray.
 * @param {string} recipeId
 * @returns {{ inTray: boolean }}
 */
export function toggleRecipeInCookingTray(recipeId) {
  if (isRecipeInCookingTray(recipeId)) {
    removeRecipeFromCookingTray(recipeId);
    return { inTray: false };
  }
  addRecipeToCookingTray(recipeId);
  return { inTray: isRecipeInCookingTray(recipeId) };
}

/**
 * Sets the active recipe in the cooking tray.
 * @param {string | null} recipeId
 * @returns {CookingTrayState}
 */
export function setActiveCookingRecipe(recipeId) {
  const state = ensureState();
  if (recipeId === null) {
    if (state.activeRecipeId !== null) {
      state.activeRecipeId = null;
      persistState();
      notifySubscribers();
    }
    return cloneState(state);
  }

  if (typeof recipeId !== 'string' || !recipeId) {
    return cloneState(state);
  }

  const exists = state.items.some((item) => item.recipeId === recipeId);
  if (!exists || state.activeRecipeId === recipeId) {
    return cloneState(state);
  }

  state.activeRecipeId = recipeId;
  persistState();
  notifySubscribers();
  return cloneState(state);
}

/**
 * Clears all recipes and temporary state from the cooking tray.
 * @returns {CookingTrayState}
 */
export function clearCookingTray() {
  const state = ensureState();
  if (state.items.length === 0 && state.activeRecipeId === null) {
    return cloneState(state);
  }

  state.items = [];
  state.activeRecipeId = null;
  persistState();
  notifySubscribers();
  return cloneState(state);
}

/**
 * Toggles the checked state of an ingredient key for a recipe in the tray.
 * @param {string} recipeId
 * @param {string} ingKey
 * @returns {CookingTrayState}
 */
export function toggleTrayIngredientChecked(recipeId, ingKey) {
  const state = ensureState();
  if (typeof recipeId !== 'string' || typeof ingKey !== 'string' || !ingKey) {
    return cloneState(state);
  }

  const item = state.items.find((entry) => entry.recipeId === recipeId);
  if (!item) {
    return cloneState(state);
  }

  const idx = item.checkedIngredients.indexOf(ingKey);
  if (idx === -1) {
    item.checkedIngredients.push(ingKey);
  } else {
    item.checkedIngredients.splice(idx, 1);
  }

  persistState();
  notifySubscribers();
  return cloneState(state);
}

/**
 * Toggles the checked state of a step index for a recipe in the tray.
 * @param {string} recipeId
 * @param {number} stepIndex
 * @returns {CookingTrayState}
 */
export function toggleTrayStepChecked(recipeId, stepIndex) {
  const state = ensureState();
  if (typeof recipeId !== 'string' || !Number.isInteger(stepIndex) || stepIndex < 0) {
    return cloneState(state);
  }

  const item = state.items.find((entry) => entry.recipeId === recipeId);
  if (!item) {
    return cloneState(state);
  }

  const idx = item.checkedSteps.indexOf(stepIndex);
  if (idx === -1) {
    item.checkedSteps.push(stepIndex);
  } else {
    item.checkedSteps.splice(idx, 1);
  }

  persistState();
  notifySubscribers();
  return cloneState(state);
}

/**
 * Stores a temporary ingredient substitution for a recipe in the tray.
 * @param {string} recipeId
 * @param {string} ingKey
 * @param {Partial<TraySubstitution>} subData
 * @returns {CookingTrayState}
 */
export function setTrayIngredientSubstitution(recipeId, ingKey, subData) {
  const state = ensureState();
  if (typeof recipeId !== 'string' || typeof ingKey !== 'string' || !ingKey) {
    return cloneState(state);
  }
  if (!subData || typeof subData !== 'object') {
    return cloneState(state);
  }

  const item = state.items.find((entry) => entry.recipeId === recipeId);
  if (!item) {
    return cloneState(state);
  }

  item.substitutions[ingKey] = normalizeSubstitution(subData);
  persistState();
  notifySubscribers();
  return cloneState(state);
}

/**
 * Clears a temporary ingredient substitution for a recipe in the tray.
 * @param {string} recipeId
 * @param {string} ingKey
 * @returns {CookingTrayState}
 */
export function clearTrayIngredientSubstitution(recipeId, ingKey) {
  const state = ensureState();
  if (typeof recipeId !== 'string' || typeof ingKey !== 'string' || !ingKey) {
    return cloneState(state);
  }

  const item = state.items.find((entry) => entry.recipeId === recipeId);
  if (!item || !Object.prototype.hasOwnProperty.call(item.substitutions, ingKey)) {
    return cloneState(state);
  }

  delete item.substitutions[ingKey];
  persistState();
  notifySubscribers();
  return cloneState(state);
}

/**
 * Safely invokes a Wake Lock status callback.
 * @param {((status: 'active' | 'idle' | 'denied' | 'unsupported') => void) | undefined} onStatus
 * @param {'active' | 'idle' | 'denied' | 'unsupported'} status
 */
function emitWakeLockStatus(onStatus, status) {
  if (typeof onStatus === 'function') {
    try {
      onStatus(status);
    } catch (_err) {
      // Ignore callback errors
    }
  }
}

/**
 * Detaches the internal 'release' listener from the current wakeLockSentinel.
 */
function detachWakeLockReleaseListener() {
  if (wakeLockSentinel && wakeLockReleaseListener) {
    try {
      wakeLockSentinel.removeEventListener('release', wakeLockReleaseListener);
    } catch (_err) {
      // Ignore cleanup errors
    }
  }
  wakeLockReleaseListener = null;
}

/**
 * Requests a Screen Wake Lock for cooking mode.
 * Reports 'unsupported', 'denied', or 'active' via onStatus without throwing or logging errors.
 * @param {(status: 'active' | 'idle' | 'denied' | 'unsupported') => void} [onStatus]
 * @returns {Promise<boolean>}
 */
export async function acquireCookingWakeLock(onStatus) {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  if (!nav || !nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
    emitWakeLockStatus(onStatus, 'unsupported');
    return false;
  }

  if (wakeLockSentinel && !wakeLockSentinel.released) {
    emitWakeLockStatus(onStatus, 'active');
    return true;
  }

  try {
    const sentinel = await nav.wakeLock.request('screen');
    detachWakeLockReleaseListener();
    wakeLockSentinel = sentinel;

    wakeLockReleaseListener = () => {
      if (wakeLockSentinel === sentinel) {
        wakeLockSentinel = null;
        wakeLockReleaseListener = null;
        emitWakeLockStatus(onStatus, 'idle');
      }
    };

    if (typeof sentinel.addEventListener === 'function') {
      sentinel.addEventListener('release', wakeLockReleaseListener);
    }

    emitWakeLockStatus(onStatus, 'active');
    return true;
  } catch (_err) {
    emitWakeLockStatus(onStatus, 'denied');
    return false;
  }
}

/**
 * Releases the currently held Screen Wake Lock sentinel safely.
 * @param {(status: 'active' | 'idle' | 'denied' | 'unsupported') => void} [onStatus]
 * @returns {Promise<void>}
 */
export async function releaseCookingWakeLock(onStatus) {
  const sentinel = wakeLockSentinel;
  detachWakeLockReleaseListener();
  wakeLockSentinel = null;

  if (sentinel && !sentinel.released && typeof sentinel.release === 'function') {
    try {
      await sentinel.release();
    } catch (_err) {
      // Ignore release errors
    }
  }

  emitWakeLockStatus(onStatus, 'idle');
}

/**
 * Binds a single document visibilitychange listener to re-acquire the Screen Wake Lock
 * when returning to a visible tab/PWA while the cooking view is open.
 * @param {() => boolean} isCookingViewOpenFn
 * @param {(status: 'active' | 'idle' | 'denied' | 'unsupported') => void} [onStatus]
 * @returns {() => void} Unbind function
 */
export function bindCookingWakeLockLifecycle(isCookingViewOpenFn, onStatus) {
  if (activeVisibilityUnbind) {
    activeVisibilityUnbind();
    activeVisibilityUnbind = null;
  }

  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
    return () => {};
  }

  const handleVisibilityChange = () => {
    if (
      document.visibilityState === 'visible' &&
      typeof isCookingViewOpenFn === 'function' &&
      isCookingViewOpenFn()
    ) {
      void acquireCookingWakeLock(onStatus);
    }
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);

  const unbind = () => {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (activeVisibilityUnbind === unbind) {
      activeVisibilityUnbind = null;
    }
  };

  activeVisibilityUnbind = unbind;
  return unbind;
}
