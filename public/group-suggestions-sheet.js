/**
 * Non-blocking floating save-flow suggestion sheet & carousel summary bar.
 * Pure ES module with zero network calls and full RTL + dark-mode support.
 */

const SHEET_ELEMENT_ID = 'group-suggestion-sheet';
const STYLE_ELEMENT_ID = 'group-suggestions-sheet-styles';
const ACTIVE_BODY_CLASS = 'has-group-suggestion-sheet';
const BLOCKING_MODAL_SELECTOR =
  '.app-dialog-backdrop[style*="flex"], [role="dialog"]:not(#group-suggestion-sheet)';
const DEFAULT_SINGLE_AUTOHIDE_MS = 0;
const DEFAULT_CAROUSEL_AUTOHIDE_MS = 0;
const MIN_RESUME_GRACE_MS = 2000;
const MODAL_CHECK_POLL_MS = 400;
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
      bottom: calc(74px + env(safe-area-inset-bottom, 0px));
      left: 50%;
      right: auto;
      transform: translate3d(-50%, 10px, 0);
      width: min(calc(100vw - 24px), 460px);
      max-width: calc(100vw - 24px);
      max-height: calc(100vh - 100px - env(safe-area-inset-bottom, 0px));
      overflow-y: auto;
      z-index: 9850;
      pointer-events: auto;
      direction: rtl;
      text-align: start;
      font-family: 'Heebo', -apple-system, BlinkMacSystemFont, sans-serif;
      color: var(--text, #393A35);
      background: var(--surface, #ffffff);
      background: color-mix(in srgb, var(--surface, #ffffff) 88%, transparent);
      -webkit-backdrop-filter: blur(18px) saturate(150%);
      backdrop-filter: blur(18px) saturate(150%);
      border: 1px solid color-mix(in srgb, var(--border, #E5E1D8) 75%, transparent);
      border-radius: 22px;
      box-shadow:
        0 12px 32px rgba(47, 51, 45, 0.14),
        0 2px 8px rgba(47, 51, 45, 0.06);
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
      background: var(--surface-card, #2B2F28);
      background: color-mix(in srgb, var(--surface-card, #2B2F28) 88%, transparent);
      border-color: color-mix(in srgb, var(--border, #3D4239) 85%, transparent);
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
      background: color-mix(in srgb, var(--primary, #5E7259) 10%, var(--surface-card, #F5F2EA));
      font-size: 1.15rem;
      line-height: 1;
    }

    body.dark-theme #${SHEET_ELEMENT_ID} .gs-sheet-icon,
    html.dark-theme #${SHEET_ELEMENT_ID} .gs-sheet-icon {
      background: color-mix(in srgb, var(--primary, #879783) 16%, var(--surface, #232621));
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
      color: var(--text, #393A35);
      word-break: break-word;
    }

    #${SHEET_ELEMENT_ID} .gs-sheet-reason {
      margin: 2px 0 0;
      font-size: 0.82rem;
      font-weight: 400;
      line-height: 1.4;
      color: var(--text-muted, #6B5548);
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
      max-width: 100%;
      box-sizing: border-box;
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

    #${SHEET_ELEMENT_ID} .gs-btn:disabled {
      opacity: 0.65;
      cursor: default;
      pointer-events: none;
    }

    #${SHEET_ELEMENT_ID} .gs-btn:focus-visible {
      outline: 2px solid var(--primary, #5E7259);
      outline-offset: 2px;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--primary {
      background: var(--primary, #5E7259);
      color: #ffffff;
      padding-inline: 20px;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--primary:hover {
      opacity: 0.92;
    }

    body.dark-theme #${SHEET_ELEMENT_ID} .gs-btn--primary,
    html.dark-theme #${SHEET_ELEMENT_ID} .gs-btn--primary {
      background: var(--primary, #879783);
      color: #2F332D;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--secondary {
      background: var(--surface-card, #FFFFFF);
      color: var(--text, #393A35);
      border-color: var(--border, #E5E1D8);
    }

    #${SHEET_ELEMENT_ID} .gs-btn--secondary:hover {
      background: color-mix(in srgb, var(--surface-card, #FFFFFF) 82%, var(--border, #E5E1D8));
    }

    body.dark-theme #${SHEET_ELEMENT_ID} .gs-btn--secondary,
    html.dark-theme #${SHEET_ELEMENT_ID} .gs-btn--secondary {
      background: color-mix(in srgb, var(--surface, #232621) 72%, transparent);
      color: var(--text, #F5F2EA);
      border-color: var(--border, #3D4239);
    }

    #${SHEET_ELEMENT_ID} .gs-btn--link {
      background: transparent;
      color: var(--text-muted, #6B5548);
      padding-inline: 10px;
      font-size: 0.85rem;
      font-weight: 500;
      margin-inline-start: auto;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--link:hover {
      color: var(--text, #393A35);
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
      color: var(--text, #393A35);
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
      color: var(--text-muted, #6B5548);
      font-size: 1rem;
      font-weight: 600;
    }

    #${SHEET_ELEMENT_ID} .gs-btn--close:hover {
      background: color-mix(in srgb, var(--border, #E5E1D8) 45%, transparent);
      color: var(--text, #393A35);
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
 * Checks whether any blocking modal or dialog (other than this sheet) is currently visible.
 * @returns {boolean}
 */
function isBlockingModalOpen() {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
    return false;
  }

  try {
    const candidates = document.querySelectorAll(BLOCKING_MODAL_SELECTOR);
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (!el || el.hidden || el.getAttribute('aria-hidden') === 'true') {
        continue;
      }
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const style = window.getComputedStyle(el);
        if (style && (style.display === 'none' || style.visibility === 'hidden')) {
          continue;
        }
      }
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Syncs the active body class reflecting whether the suggestion sheet is mounted.
 * @param {boolean} isActive
 */
function setBodyActiveClass(isActive) {
  if (typeof document === 'undefined' || !document.body || !document.body.classList) {
    return;
  }
  if (isActive) {
    document.body.classList.add(ACTIVE_BODY_CLASS);
  } else {
    document.body.classList.remove(ACTIVE_BODY_CLASS);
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

  if (state.modalCheckTimer !== null) {
    clearInterval(state.modalCheckTimer);
    state.modalCheckTimer = null;
  }

  if (state.exitTimer !== null) {
    clearTimeout(state.exitTimer);
    state.exitTimer = null;
  }

  state.timerStartedAt = null;

  if (typeof state.cleanupListeners === 'function') {
    state.cleanupListeners();
    state.cleanupListeners = null;
  }

  if (activeSheetState === state) {
    activeSheetState = null;
    setBodyActiveClass(false);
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
 * Immediately disables all action buttons inside the sheet to prevent double-taps
 * and close-race interactions.
 * @param {HTMLElement | null} container
 */
function disableAllActionButtons(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return;
  const buttons = container.querySelectorAll('button');
  for (let i = 0; i < buttons.length; i += 1) {
    const btn = buttons[i];
    btn.disabled = true;
    btn.setAttribute('aria-disabled', 'true');
  }
}

/**
 * Closes any currently active sheet immediately with the given lifecycle reason.
 * @param {'accept' | 'dismiss' | 'other' | 'timeout' | 'close' | 'replace'} reason
 */
function closeActiveSheet(reason) {
  if (activeSheetState) {
    if (typeof activeSheetState.close === 'function') {
      activeSheetState.close(true, reason);
    } else {
      const prev = activeSheetState;
      prev.settled = true;
      disableAllActionButtons(prev.element);
      teardownSheetState(prev, true);
      safeInvoke(prev.onClose, reason);
    }
  }

  if (typeof document !== 'undefined') {
    const stray = document.getElementById(SHEET_ELEMENT_ID);
    if (stray && stray.parentNode) {
      stray.parentNode.removeChild(stray);
    }
  }

  setBodyActiveClass(false);
}

/**
 * Mounts a sheet element into document.body, replacing any existing sheet.
 * Supports pause/resume auto-dismiss on pointer, touch, focus, and blocking modals.
 *
 * @param {HTMLElement} element
 * @param {number} autoHideMs
 * @param {(reason: 'accept' | 'dismiss' | 'other' | 'timeout' | 'close' | 'replace') => void} [onClose]
 * @returns {{ state: object, close: (immediate?: boolean, reason?: 'accept' | 'dismiss' | 'other' | 'timeout' | 'close' | 'replace') => void }}
 */
function mountSheetElement(element, autoHideMs, onClose) {
  closeActiveSheet('replace');

  const hasAutoHide =
    typeof autoHideMs === 'number' && Number.isFinite(autoHideMs) && autoHideMs > 0;

  const state = {
    element,
    autoHideTimer: null,
    modalCheckTimer: null,
    exitTimer: null,
    settled: false,
    onClose,
    remainingMs: hasAutoHide ? autoHideMs : 0,
    timerStartedAt: null,
    pointerInside: false,
    focusInside: false,
    pausedForModal: false,
    cleanupListeners: null,
    close: null
  };

  activeSheetState = state;
  document.body.appendChild(element);
  setBodyActiveClass(true);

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

  const close = (immediate = false, reason = 'close') => {
    if (state.settled) return;
    state.settled = true;
    if (typeof window !== 'undefined') window.__appNavStack?.remove('group-suggestion-sheet');
    disableAllActionButtons(state.element);
    teardownSheetState(state, immediate);
    safeInvoke(state.onClose, reason);
  };
  state.close = close;
  if (typeof window !== 'undefined') {
    window.__appNavStack?.push('group-suggestion-sheet', () => close(false, 'close'));
  }

  if (hasAutoHide) {
    const pauseTimer = () => {
      if (state.settled || !hasAutoHide) return;
      if (state.autoHideTimer !== null) {
        clearTimeout(state.autoHideTimer);
        state.autoHideTimer = null;
        if (state.timerStartedAt !== null) {
          const elapsed = Math.max(0, Date.now() - state.timerStartedAt);
          state.remainingMs = Math.max(0, state.remainingMs - elapsed);
          state.timerStartedAt = null;
        }
      }
    };

    const resumeTimer = (afterInteraction = false) => {
      if (state.settled || !hasAutoHide) return;
      if (state.pointerInside || state.focusInside || isBlockingModalOpen()) {
        return;
      }
      if (state.autoHideTimer !== null) {
        return;
      }

      if (afterInteraction) {
        state.remainingMs = Math.max(state.remainingMs, MIN_RESUME_GRACE_MS);
      }

      if (state.remainingMs <= 0) {
        close(false, 'timeout');
        return;
      }

      state.timerStartedAt = Date.now();
      state.autoHideTimer = setTimeout(() => {
        state.autoHideTimer = null;
        state.timerStartedAt = null;
        if (state.settled) return;

        if (state.pointerInside || state.focusInside || isBlockingModalOpen()) {
          state.remainingMs = MIN_RESUME_GRACE_MS;
          state.pausedForModal = isBlockingModalOpen();
          return;
        }

        state.remainingMs = 0;
        close(false, 'timeout');
      }, state.remainingMs);
    };

    const handlePointerEnter = () => {
      state.pointerInside = true;
      pauseTimer();
    };

    const handlePointerDown = () => {
      state.pointerInside = true;
      pauseTimer();
    };

    const handlePointerLeave = () => {
      state.pointerInside = false;
      resumeTimer(true);
    };

    const handleTouchStart = () => {
      state.pointerInside = true;
      pauseTimer();
    };

    const handleTouchEnd = () => {
      state.pointerInside = false;
      resumeTimer(true);
    };

    const handleFocusIn = () => {
      state.focusInside = true;
      pauseTimer();
    };

    const handleFocusOut = (event) => {
      const nextFocused = event && event.relatedTarget;
      if (nextFocused && element.contains(nextFocused)) {
        return;
      }
      state.focusInside = false;
      resumeTimer(true);
    };

    element.addEventListener('pointerenter', handlePointerEnter);
    element.addEventListener('pointerdown', handlePointerDown);
    element.addEventListener('pointerleave', handlePointerLeave);
    element.addEventListener('touchstart', handleTouchStart, { passive: true });
    element.addEventListener('touchend', handleTouchEnd, { passive: true });
    element.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    element.addEventListener('focusin', handleFocusIn);
    element.addEventListener('focusout', handleFocusOut);

    state.cleanupListeners = () => {
      element.removeEventListener('pointerenter', handlePointerEnter);
      element.removeEventListener('pointerdown', handlePointerDown);
      element.removeEventListener('pointerleave', handlePointerLeave);
      element.removeEventListener('touchstart', handleTouchStart);
      element.removeEventListener('touchend', handleTouchEnd);
      element.removeEventListener('touchcancel', handleTouchEnd);
      element.removeEventListener('focusin', handleFocusIn);
      element.removeEventListener('focusout', handleFocusOut);
    };

    if (isBlockingModalOpen()) {
      state.pausedForModal = true;
    } else {
      resumeTimer(false);
    }

    state.modalCheckTimer = setInterval(() => {
      if (state.settled) {
        clearInterval(state.modalCheckTimer);
        state.modalCheckTimer = null;
        return;
      }

      const modalOpen = isBlockingModalOpen();
      if (modalOpen) {
        if (!state.pausedForModal) {
          state.pausedForModal = true;
          pauseTimer();
        }
      } else if (state.pausedForModal) {
        state.pausedForModal = false;
        resumeTimer(true);
      }
    }, MODAL_CHECK_POLL_MS);
  }

  return { state, close };
}

/**
 * Returns whether the post-save suggestion sheet is currently mounted in the DOM.
 * @returns {boolean}
 */
export function isSaveSuggestionSheetOpen() {
  return typeof document !== 'undefined' && Boolean(document.getElementById(SHEET_ELEMENT_ID));
}

/**
 * Immediately closes any active suggestion sheet and cancels its auto-hide timer.
 */
export function hideSaveSuggestionSheet() {
  closeActiveSheet('close');
}

/**
 * Displays a non-blocking floating suggestion sheet after saving a single recipe.
 * Stays visible until the user acts, navigates away, or starts a new extraction
 * unless a positive `autoHideMs` is explicitly provided. Auto-hide never invokes `onDismiss`.
 *
 * @param {object} options
 * @param {{ id: string, title?: string }} options.recipe
 * @param {{ groupId: string, groupName: string, groupIcon?: string, confidence?: number, reason?: string }} options.suggestion
 * @param {number} [options.autoHideMs=0]
 * @param {(recipe: object, suggestion: object) => void} [options.onAccept]
 * @param {(recipe: object, suggestion: object) => void} [options.onDismiss]
 * @param {(recipe: object) => void} [options.onPickOther]
 * @param {(recipe: object, suggestion: object) => void} [options.onShown]
 * @param {(reason: 'accept' | 'dismiss' | 'other' | 'timeout' | 'close' | 'replace') => void} [options.onClose]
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
    onShown,
    onClose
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

  const { state, close } = mountSheetElement(sheet, autoHideMs, onClose);

  const acceptBtn = sheet.querySelector('#gs-sheet-accept-btn');
  const dismissBtn = sheet.querySelector('#gs-sheet-dismiss-btn');
  const otherBtn = sheet.querySelector('#gs-sheet-other-btn');

  if (acceptBtn) {
    acceptBtn.addEventListener('click', () => {
      if (state.settled) return;
      disableAllActionButtons(sheet);
      close(false, 'accept');
      safeInvoke(onAccept, recipe, suggestion);
    });
  }

  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      if (state.settled) return;
      disableAllActionButtons(sheet);
      close(false, 'dismiss');
      safeInvoke(onDismiss, recipe, suggestion);
    });
  }

  if (otherBtn) {
    otherBtn.addEventListener('click', () => {
      if (state.settled) return;
      disableAllActionButtons(sheet);
      close(false, 'other');
      safeInvoke(onPickOther, recipe);
    });
  }

  safeInvoke(onShown, recipe, suggestion);

  return {
    close: () => close(true, 'close')
  };
}

/**
 * Displays a single non-blocking floating summary bar for carousel multi-recipe saves.
 * Stays visible until the user acts, navigates away, or starts a new extraction
 * unless a positive `autoHideMs` is explicitly provided. Auto-hide never modifies
 * any recipe or records dismissals.
 *
 * @param {object} options
 * @param {number} options.count
 * @param {string[]} [options.recipeIds]
 * @param {(recipeIds: string[]) => void} [options.onOpenBulk]
 * @param {number} [options.autoHideMs=0]
 * @param {(reason: 'accept' | 'dismiss' | 'other' | 'timeout' | 'close' | 'replace') => void} [options.onClose]
 * @returns {{ close: () => void }}
 */
export function showCarouselSuggestionsSummary(options = {}) {
  const {
    count,
    recipeIds = [],
    onOpenBulk,
    autoHideMs = DEFAULT_CAROUSEL_AUTOHIDE_MS,
    onClose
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

  const { state, close } = mountSheetElement(bar, autoHideMs, onClose);

  const openBulkBtn = bar.querySelector('#gs-carousel-open-bulk-btn');
  const closeBtn = bar.querySelector('.gs-btn--close');

  if (openBulkBtn) {
    openBulkBtn.addEventListener('click', () => {
      if (state.settled) return;
      disableAllActionButtons(bar);
      close(false, 'accept');
      safeInvoke(onOpenBulk, safeIds);
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      if (state.settled) return;
      disableAllActionButtons(bar);
      close(false, 'close');
    });
  }

  return {
    close: () => close(true, 'close')
  };
}
