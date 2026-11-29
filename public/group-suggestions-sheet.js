/**
 * Non-blocking floating save-flow suggestion sheet & carousel summary bar.
 * Pure ES module with zero network calls and full RTL + dark-mode support.
 */

const SHEET_ELEMENT_ID = 'group-suggestion-sheet';
const STYLE_ELEMENT_ID = 'group-suggestions-sheet-styles';
const DEFAULT_SINGLE_AUTOHIDE_MS = 8000;
const DEFAULT_CAROUSEL_AUTOHIDE_MS = 10000;
const EXIT_ANIMATION_MS = 170;

let activeSheetState = null;

/**
 * Escapes HTML special characters to prevent XSS in rendered strings.
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Checks whether the user prefers reduced motion.
 * @returns {boolean}
 */
function prefersReducedMotion() {
  try {
    return typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Injects scoped component styles into document.head once.
 */
function ensureStylesInjected() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const styleEl = document.createElement('style');
  styleEl.id = STYLE_ELEMENT_ID;
  styleEl.textContent = `
    #${SHEET_ELEMENT_ID} {
      position: fixed;
      inset-block-end: calc(74px + env(safe-area-inset-bottom, 0px));
      left: 50%;
      right: auto;
      transform: translate3d(-50%, 10px, 0);
      width: min(calc(100vw - 24px), 460px);
      max-width: calc(100vw - 24px);
      z-index: 9500;
      pointer-events: auto;
      direction: rtl;
      text-align: start;
      font-family: 'Heebo', -apple-system, BlinkMacSystemFont, sans-serif;
      color: var(--text, #0f172a);
      background: var(--surface, #ffffff);
      background: color-mix(in srgb, var(--surface, #ffffff) 88%, transparent);
      -webkit-backdrop-filter: blur(18px) saturate(150%);
      backdrop-filter: blur(18px) saturate(150%);
      border: 1px solid color-mix(in srgb, var(--border, #e2e8f0) 75%, transparent);
      border-radius: 22px;
      box-shadow:
        0 12px 32px rgba(15, 23, 42, 0.14),
        0 2px 8px rgba(15, 23, 42, 0.06);
      padding-block: 14px;
      padding-inline: 16px;
      opacity: 0;
      transition:
        opacity 180ms cubic-bezier(0.22, 1, 0.36, 1),
        transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
      box-sizing: border-box;
    }

    #${SHEET_ELEMENT_ID}.gs-sheet--visible {
      opacity: 1;
      transform: translate3d(-50%, 0, 0);
    }

    #${SHEET_ELEMENT_ID}.gs-sheet--leaving {
      opacity: 0;
      transform: translate3d(-50%, 8px, 0);
      pointer-events: none;
    }

    body.dark-theme #${SHEET_ELEMENT_ID},
    html.dark-theme #${SHEET_ELEMENT_ID} {
      background: var(--surface-card, #1e293b);
      background: color-mix(in srgb, var(--surface-card, #1e293b) 88%, transparent);
      border-color: color-mix(in srgb, var(--border, #334155) 85%, transparent);
      box-shadow:
        0 14px 36px rgba(0, 0, 0, 0.45),
        0 2px 10px rgba(0, 0, 0, 0.25);
    }

    #${SHEET_ELEMENT_ID} .gs-sheet-header {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      margin-block-end: 10px;
    }

    #${SHEET_ELEMENT_ID} .gs-sheet-icon {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border-radius: 12px;
      background: color-mix(in srgb, var(--primary, #064e3b) 10%, var(--surface-card, #f8fafc));
      font-size: 1.15rem;
      line-height: 1;
    }

    body.dark-theme #${SHEET_ELEMENT_ID} .gs-sheet-icon,
    html.dark-theme #${SHEET_ELEMENT_ID} .gs-sheet-icon {
      background: color-mix(in srgb, var(--primary, #34d399) 16%, var(--surface, #0f172a));
    }

    #${SHEET_ELEMENT_ID} .gs-sheet-copy {
      flex: 1 1 auto;
      min-width: 0;
    }

    #${SHEET_ELEMENT_ID} .gs-sheet-title {
      margin: 0;
      font-size: 0.98rem;
      font-weight: 700;
      line-height: 1.35;
      color: var(--text, #0f172a);
      word-break: break-word;
    }

    #${SHEET_ELEMENT_ID} .gs-sheet-reason {
      margin: 2px 0 0;
      font-size: 0.82rem;
      font-weight: 400;
      line-height: 1.4;
      color: var(--text-muted, #64748b);
      word-break: break-word;
    }

    #${SHEET_ELEMENT_ID} .gs-sheet-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    #${SHEET_ELEMENT_ID} .gs-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 44px;
      padding-block: 8px;
      padding-inline: 16px;
      border-radius: 999px;
      font-family: inherit;
      font-size: 0.9rem;
      font-weight: 600;
      line-height: 1.2;
      cursor: pointer;
      border: 1px solid transparent;
      white-space: nowrap;
      transition:
        background-color 150ms ease,
        opacity 150ms ease,
        transform 120ms ease;
    }

    #${SHEET_ELEMENT_ID} .gs-btn:active {
      transform: scale(0.98);
    }

    #${SHEET_ELEMENT_ID} .gs-btn:focus-visible {
      outline: 2px solid var(--primary, #064e3b);
      outline-offset: 2px;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--primary {
      background: var(--primary, #064e3b);
      color: #ffffff;
      padding-inline: 20px;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--primary:hover {
      opacity: 0.92;
    }

    body.dark-theme #${SHEET_ELEMENT_ID} .gs-btn--primary,
    html.dark-theme #${SHEET_ELEMENT_ID} .gs-btn--primary {
      background: var(--primary, #34d399);
      color: #052e22;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--secondary {
      background: var(--surface-card, #f8fafc);
      color: var(--text, #0f172a);
      border-color: var(--border, #e2e8f0);
    }

    #${SHEET_ELEMENT_ID} .gs-btn--secondary:hover {
      background: color-mix(in srgb, var(--surface-card, #f8fafc) 82%, var(--border, #e2e8f0));
    }

    body.dark-theme #${SHEET_ELEMENT_ID} .gs-btn--secondary,
    html.dark-theme #${SHEET_ELEMENT_ID} .gs-btn--secondary {
      background: color-mix(in srgb, var(--surface, #0f172a) 72%, transparent);
      color: var(--text, #f8fafc);
      border-color: var(--border, #334155);
    }

    #${SHEET_ELEMENT_ID} .gs-btn--link {
      background: transparent;
      color: var(--text-muted, #64748b);
      padding-inline: 10px;
      font-size: 0.85rem;
      font-weight: 500;
      margin-inline-start: auto;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--link:hover {
      color: var(--text, #0f172a);
    }

    #${SHEET_ELEMENT_ID}.gs-sheet--carousel {
      border-radius: 20px;
      padding-block: 10px;
      padding-inline: 12px;
    }

    #${SHEET_ELEMENT_ID} .gs-carousel-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    #${SHEET_ELEMENT_ID} .gs-carousel-text {
      flex: 1 1 auto;
      min-width: 0;
      font-size: 0.9rem;
      font-weight: 600;
      line-height: 1.35;
      color: var(--text, #0f172a);
      margin: 0;
    }

    #${SHEET_ELEMENT_ID} .gs-carousel-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 0 0 auto;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--close {
      min-width: 44px;
      min-height: 44px;
      padding: 0;
      border-radius: 999px;
      background: transparent;
      color: var(--text-muted, #64748b);
      font-size: 1rem;
      font-weight: 600;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--close:hover {
      background: color-mix(in srgb, var(--border, #e2e8f0) 45%, transparent);
      color: var(--text, #0f172a);
    }

    @media (max-width: 400px) {
      #${SHEET_ELEMENT_ID} {
        padding-block: 12px;
        padding-inline: 14px;
      }

      #${SHEET_ELEMENT_ID} .gs-carousel-row {
        flex-wrap: wrap;
      }

      #${SHEET_ELEMENT_ID} .gs-carousel-actions {
        width: 100%;
        justify-content: flex-end;
      }

      #${SHEET_ELEMENT_ID} .gs-btn--link {
        margin-inline-start: 0;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      #${SHEET_ELEMENT_ID},
      #${SHEET_ELEMENT_ID} .gs-btn {
        transition: none;
      }

      #${SHEET_ELEMENT_ID} {
        transform: translate3d(-50%, 0, 0);
      }

      #${SHEET_ELEMENT_ID}.gs-sheet--leaving {
        transform: translate3d(-50%, 0, 0);
      }
    }
  `;

  document.head.appendChild(styleEl);
}

/**
 * Safely invokes an optional callback without throwing into UI handlers.
 * @param {Function | undefined} fn
 * @param {...unknown} args
 */
function safeInvoke(fn, ...args) {
  if (typeof fn !== 'function') return;
  try {
    fn(...args);
  } catch (err) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[group-suggestions-sheet] Callback error:', err);
    }
  }
}

/**
 * Tears down a specific sheet state instance and removes its DOM node.
 * @param {object | null} state
 * @param {boolean} immediate
 */
function teardownSheetState(state, immediate) {
  if (!state) return;

  if (state.autoHideTimer !== null) {
    clearTimeout(state.autoHideTimer);
    state.autoHideTimer = null;
  }

  if (state.exitTimer !== null) {
    clearTimeout(state.exitTimer);
    state.exitTimer = null;
  }

  if (activeSheetState === state) {
    activeSheetState = null;
  }

  const el = state.element;
  if (!el) return;

  if (immediate || prefersReducedMotion()) {
    if (el.parentNode) {
      el.parentNode.removeChild(el);
    }
    return;
  }

  el.classList.remove('gs-sheet--visible');
  el.classList.add('gs-sheet--leaving');
  state.exitTimer = setTimeout(() => {
    state.exitTimer = null;
    if (el.parentNode) {
      el.parentNode.removeChild(el);
    }
  }, EXIT_ANIMATION_MS);
}

/**
 * Mounts a sheet element into document.body, replacing any existing sheet.
 * @param {HTMLElement} element
 * @param {number} autoHideMs
 * @returns {{ state: object, close: (immediate?: boolean) => void }}
 */
function mountSheetElement(element, autoHideMs) {
  hideSaveSuggestionSheet();

  // Remove any stray node with the same ID if one exists outside active state.
  const existingNode = document.getElementById(SHEET_ELEMENT_ID);
  if (existingNode && existingNode.parentNode) {
    existingNode.parentNode.removeChild(existingNode);
  }

  const state = {
    element,
    autoHideTimer: null,
    exitTimer: null,
    settled: false
  };

  activeSheetState = state;
  document.body.appendChild(element);

  if (prefersReducedMotion()) {
    element.classList.add('gs-sheet--visible');
  } else if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (activeSheetState === state) {
        element.classList.add('gs-sheet--visible');
      }
    });
  } else {
    element.classList.add('gs-sheet--visible');
  }

  const close = (immediate = false) => {
    if (state.settled) return;
    state.settled = true;
    teardownSheetState(state, immediate);
  };

  if (typeof autoHideMs === 'number' && Number.isFinite(autoHideMs) && autoHideMs > 0) {
    state.autoHideTimer = setTimeout(() => {
      state.autoHideTimer = null;
      close(false);
    }, autoHideMs);
  }

  return { state, close };
}

/**
 * Immediately closes any active suggestion sheet and cancels its auto-hide timer.
 */
export function hideSaveSuggestionSheet() {
  if (activeSheetState) {
    activeSheetState.settled = true;
    teardownSheetState(activeSheetState, true);
  }

  if (typeof document !== 'undefined') {
    const stray = document.getElementById(SHEET_ELEMENT_ID);
    if (stray && stray.parentNode) {
      stray.parentNode.removeChild(stray);
    }
  }
}

/**
 * Displays a non-blocking floating suggestion sheet after saving a single recipe.
 * Auto-hides after `autoHideMs` without invoking `onDismiss`.
 *
 * @param {object} options
 * @param {{ id: string, title?: string }} options.recipe
 * @param {{ groupId: string, groupName: string, groupIcon?: string, confidence?: number, reason?: string }} options.suggestion
 * @param {number} [options.autoHideMs=8000]
 * @param {(recipe: object, suggestion: object) => void} [options.onAccept]
 * @param {(recipe: object, suggestion: object) => void} [options.onDismiss]
 * @param {(recipe: object) => void} [options.onPickOther]
 * @param {(recipe: object, suggestion: object) => void} [options.onShown]
 * @returns {{ close: () => void }}
 */
export function showSaveSuggestionSheet(options = {}) {
  const {
    recipe,
    suggestion,
    autoHideMs = DEFAULT_SINGLE_AUTOHIDE_MS,
    onAccept,
    onDismiss,
    onPickOther,
    onShown
  } = options || {};

  if (
    typeof document === 'undefined' ||
    !document.body ||
    !suggestion ||
    !suggestion.groupName
  ) {
    return { close: () => {} };
  }

  ensureStylesInjected();

  const groupName = String(suggestion.groupName).trim();
  const groupIcon = suggestion.groupIcon ? String(suggestion.groupIcon).trim() : '';
  const reason = suggestion.reason ? String(suggestion.reason).trim() : '';

  const sheet = document.createElement('section');
  sheet.id = SHEET_ELEMENT_ID;
  sheet.setAttribute('role', 'status');
  sheet.setAttribute('aria-live', 'polite');
  sheet.setAttribute('aria-label', `הצעת קבוצה: ${groupName}`);
  sheet.setAttribute('dir', 'rtl');

  const iconHtml = groupIcon
    ? `<span class="gs-sheet-icon" aria-hidden="true">${escapeHtml(groupIcon)}</span>`
    : '';
  const reasonHtml = reason
    ? `<p class="gs-sheet-reason">${escapeHtml(reason)}</p>`
    : '';

  sheet.innerHTML = `
    <div class="gs-sheet-header">
      ${iconHtml}
      <div class="gs-sheet-copy">
        <p class="gs-sheet-title">להוסיף ל'${escapeHtml(groupName)}'?</p>
        ${reasonHtml}
      </div>
    </div>
    <div class="gs-sheet-actions">
      <button type="button" id="gs-sheet-accept-btn" class="gs-btn gs-btn--primary">הוסף</button>
      <button type="button" id="gs-sheet-dismiss-btn" class="gs-btn gs-btn--secondary">לא עכשיו</button>
      <button type="button" id="gs-sheet-other-btn" class="gs-btn gs-btn--link">קבוצה אחרת</button>
    </div>
  `;

  const { state, close } = mountSheetElement(sheet, autoHideMs);

  const acceptBtn = sheet.querySelector('#gs-sheet-accept-btn');
  const dismissBtn = sheet.querySelector('#gs-sheet-dismiss-btn');
  const otherBtn = sheet.querySelector('#gs-sheet-other-btn');

  if (acceptBtn) {
    acceptBtn.addEventListener('click', () => {
      if (state.settled) return;
      close(false);
      safeInvoke(onAccept, recipe, suggestion);
    });
  }

  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      if (state.settled) return;
      close(false);
      safeInvoke(onDismiss, recipe, suggestion);
    });
  }

  if (otherBtn) {
    otherBtn.addEventListener('click', () => {
      if (state.settled) return;
      close(false);
      safeInvoke(onPickOther, recipe);
    });
  }

  safeInvoke(onShown, recipe, suggestion);

  return {
    close: () => close(true)
  };
}

/**
 * Displays a single non-blocking floating summary bar for carousel multi-recipe saves.
 * Auto-hides after `autoHideMs` without modifying any recipe or recording dismissals.
 *
 * @param {object} options
 * @param {number} options.count
 * @param {string[]} [options.recipeIds]
 * @param {(recipeIds: string[]) => void} [options.onOpenBulk]
 * @param {number} [options.autoHideMs=10000]
 * @returns {{ close: () => void }}
 */
export function showCarouselSuggestionsSummary(options = {}) {
  const {
    count,
    recipeIds = [],
    onOpenBulk,
    autoHideMs = DEFAULT_CAROUSEL_AUTOHIDE_MS
  } = options || {};

  const numericCount = Number(count);
  if (
    typeof document === 'undefined' ||
    !document.body ||
    !Number.isFinite(numericCount) ||
    numericCount <= 0
  ) {
    return { close: () => {} };
  }

  ensureStylesInjected();

  const safeCount = Math.floor(numericCount);
  const safeIds = Array.isArray(recipeIds) ? [...recipeIds] : [];

  const bar = document.createElement('section');
  bar.id = SHEET_ELEMENT_ID;
  bar.className = 'gs-sheet--carousel';
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');
  bar.setAttribute('aria-label', `הצעות לסידור ל-${safeCount} מתכונים`);
  bar.setAttribute('dir', 'rtl');

  bar.innerHTML = `
    <div class="gs-carousel-row">
      <p class="gs-carousel-text">✨ יש הצעות לסידור ל-${escapeHtml(safeCount)} מתכונים</p>
      <div class="gs-carousel-actions">
        <button type="button" id="gs-carousel-open-bulk-btn" class="gs-btn gs-btn--primary">סדר לי את הספר</button>
        <button type="button" class="gs-btn gs-btn--close" aria-label="סגור">✕</button>
      </div>
    </div>
  `;

  const { state, close } = mountSheetElement(bar, autoHideMs);

  const openBulkBtn = bar.querySelector('#gs-carousel-open-bulk-btn');
  const closeBtn = bar.querySelector('.gs-btn--close');

  if (openBulkBtn) {
    openBulkBtn.addEventListener('click', () => {
      if (state.settled) return;
      close(false);
      safeInvoke(onOpenBulk, safeIds);
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      if (state.settled) return;
      close(false);
    });
  }

  return {
    close: () => close(true)
  };
}
