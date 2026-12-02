/**
 * Library Card-Stack Swipe Controller (v2.5.2)
 * Standalone ES module providing a Google flashcard-style horizontal card-stack
 * transition for the Library view ("קבוצות" on the right <-> "רשימה" on the left)
 * in RTL:
 * - Outgoing view acts as the top card: follows finger (translate3d + subtle
 *   5-7deg rotation from bottom-center origin + soft pre-rendered shadow) and
 *   flies off-screen on release.
 * - Incoming view is pre-rendered underneath, scaling from 0.95 -> 1.0 and
 *   fading from 0.65 -> 1.0 proportionally as the top card leaves.
 * - Active tab indicator, aria state, and pane content stay synchronized.
 * - Respects prefers-reduced-motion: reduce with instant switching.
 */

const STYLE_ELEMENT_ID = 'library-swipe-track-styles';
const DIRECTION_LOCK_PX = 9;
const SNAP_PROGRESS_THRESHOLD = 0.25;
const SNAP_VELOCITY_THRESHOLD = 0.45; // px/ms
const TRANSITION_DURATION_MS = 270;
const TRANSITION_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const TRANSITION_CURVE = `${TRANSITION_DURATION_MS}ms ${TRANSITION_EASING}`;
const MAX_CARD_ROTATE_DEG = 6.5;

const BLOCKED_START_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '.search-section',
  '.collection-detail-header',
  '.collections-carousel',
  '#owner-showcase-section',
  '#library-filter-pills',
  '[role="dialog"]',
  '.modal',
  '#kitchen-modal',
  '#panel-pantry-search',
  '#welcome-tour-root'
].join(', ');

const DEFAULT_BLOCKING_MODAL_IDS = [
  'kitchen-modal',
  'growth-modal-backdrop',
  'user-col-create-modal',
  'user-col-rename-modal',
  'recipe-assign-col-modal'
];

/**
 * Clamps a numeric value to [min, max].
 * @param {number} val
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Pure RTL swipe resolution helper (exported for unit tests).
 *
 * RTL layout:
 * - 'collections' ("קבוצות") is on the right (progress = 0)
 * - 'grid' ("רשימה") is on the left (progress = 1)
 *
 * @param {object} params
 * @param {'collections'|'grid'} params.startMode
 * @param {number} params.dx
 * @param {number} [params.dy]
 * @param {number} [params.vx]
 * @param {number} [params.dt]
 * @param {number} params.viewportWidth
 * @param {boolean} [params.cancelled]
 * @param {number} [params.threshold]
 * @param {number} [params.velocityThreshold]
 * @returns {{ targetMode: 'collections'|'grid', commit: boolean, fraction: number, directionalVelocity: number, validDirection: boolean }}
 */
export function resolveSwipeTarget({
  startMode,
  dx,
  dy = 0,
  vx = 0,
  dt = 200,
  viewportWidth = 390,
  cancelled = false,
  threshold = SNAP_PROGRESS_THRESHOLD,
  velocityThreshold = SNAP_VELOCITY_THRESHOLD
}) {
  const mode = startMode === 'collections' ? 'collections' : 'grid';
  const oppositeMode = mode === 'collections' ? 'grid' : 'collections';
  const width = Math.max(1, Number(viewportWidth) || 390);
  const absDx = Math.abs(dx || 0);
  const absDy = Math.abs(dy || 0);

  // Vertical-dominant gesture never switches tabs.
  if (absDy > absDx && absDy >= DIRECTION_LOCK_PX) {
    return {
      targetMode: mode,
      commit: false,
      fraction: 0,
      directionalVelocity: 0,
      validDirection: false
    };
  }

  // RTL: collections -> grid requires dx < 0; grid -> collections requires dx > 0.
  const validDirection = mode === 'collections' ? dx < 0 : dx > 0;
  if (!validDirection) {
    return {
      targetMode: mode,
      commit: false,
      fraction: 0,
      directionalVelocity: 0,
      validDirection: false
    };
  }

  const directionalDx = mode === 'collections' ? -dx : dx;
  const fraction = clamp(directionalDx / width, 0, 1);

  let directionalVelocity = 0;
  if (!cancelled) {
    directionalVelocity = mode === 'collections' ? -vx : vx;
    const safeDt = Math.max(1, Number(dt) || 1);
    const avgVel = directionalDx / safeDt;
    if (avgVel > directionalVelocity) {
      directionalVelocity = avgVel;
    }
  }

  const commit = !cancelled && (fraction >= threshold || directionalVelocity >= velocityThreshold);
  return {
    targetMode: commit ? oppositeMode : mode,
    commit,
    fraction,
    directionalVelocity,
    validDirection: true
  };
}

/**
 * Pure card-stack visual math helper (exported for unit tests).
 *
 * @param {object} params
 * @param {'collections'|'grid'} params.fromMode
 * @param {number} params.progress Normalized global progress in [0, 1] (0 = collections, 1 = grid)
 * @param {boolean} [params.flyOff] True when animating the top card fully off-screen on commit
 * @returns {{
 *   t: number,
 *   outgoingTranslatePercent: number,
 *   outgoingRotateDeg: number,
 *   outgoingShadowOpacity: number,
 *   incomingScale: number,
 *   incomingOpacity: number,
 *   indicatorPercent: number
 * }}
 */
export function computeDragVisuals({ fromMode, progress, flyOff = false }) {
  const p = clamp(Number(progress) || 0, 0, 1);
  const t = fromMode === 'collections' ? p : 1 - p;
  const dirSign = fromMode === 'collections' ? -1 : 1;
  const travelPercent = flyOff && t >= 0.999 ? 112 : t * 100;

  return {
    t,
    outgoingTranslatePercent: dirSign * travelPercent,
    outgoingRotateDeg: dirSign * t * MAX_CARD_ROTATE_DEG,
    outgoingShadowOpacity: clamp(0.14 + 0.16 * (1 - t * 0.5), 0, 0.3),
    incomingScale: 0.95 + 0.05 * t,
    incomingOpacity: 0.65 + 0.35 * t,
    indicatorPercent: -p * 100
  };
}

/**
 * Pure guard helper to check whether a touchstart should be ignored.
 *
 * @param {object} params
 * @returns {boolean}
 */
export function shouldIgnoreSwipeStart({
  isLibraryTabActive = true,
  isCollectionOpen = false,
  isModalOpen = false,
  touchCount = 1,
  isBlockedTarget = false,
  hasHorizontalScrollAncestor = false
}) {
  if (touchCount !== 1) return true;
  if (!isLibraryTabActive) return true;
  if (isCollectionOpen) return true;
  if (isModalOpen) return true;
  if (isBlockedTarget) return true;
  if (hasHorizontalScrollAncestor) return true;
  return false;
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (_err) {
    return false;
  }
}

function triggerSnapHaptic() {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(10);
  } catch (_err) {
    // Ignore vibration errors on unsupported browsers.
  }
}

function defaultIsModalOpen() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  for (let i = 0; i < DEFAULT_BLOCKING_MODAL_IDS.length; i++) {
    const el = document.getElementById(DEFAULT_BLOCKING_MODAL_IDS[i]);
    if (el && window.getComputedStyle(el).display !== 'none') return true;
  }
  return false;
}

/**
 * Injects scoped card-stack layout styles once into document.head.
 */
export function injectLibrarySwipeStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .library-swipe-viewport {
      width: 100%;
      overflow-x: hidden;
      overflow-y: visible;
      position: relative;
      direction: ltr;
      touch-action: pan-y;
    }

    .library-swipe-viewport.is-gesturing {
      overflow: hidden;
    }

    .library-swipe-track {
      position: relative;
      width: 100%;
      direction: ltr;
    }

    .library-swipe-page {
      width: 100%;
      min-width: 0;
      direction: rtl;
      box-sizing: border-box;
      backface-visibility: hidden;
      -webkit-backface-visibility: hidden;
      transform-origin: 50% 100%;
    }

    .library-swipe-page::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: 18px;
      pointer-events: none;
      opacity: var(--lib-card-shadow-opacity, 0);
      box-shadow: 0 18px 38px rgba(51, 44, 41, 0.16), 0 6px 14px rgba(51, 44, 41, 0.08);
      transition: none;
    }

    .library-swipe-page.is-resting-active {
      position: relative;
      z-index: 2;
      visibility: visible;
      pointer-events: auto;
      transform: none;
      opacity: 1;
      --lib-card-shadow-opacity: 0;
    }

    .library-swipe-page.is-resting-inactive {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      z-index: 1;
      height: 0;
      overflow: hidden;
      visibility: hidden;
      pointer-events: none;
      transform: none;
      opacity: 1;
      --lib-card-shadow-opacity: 0;
    }

    .library-swipe-page.is-card-outgoing {
      position: relative;
      z-index: 3;
      visibility: visible;
      pointer-events: none;
      transform-origin: 50% 100%;
      background: var(--bg, #F5EFE6);
      border-radius: 18px;
    }

    .library-swipe-page.is-card-incoming {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      z-index: 1;
      visibility: visible;
      pointer-events: none;
      transform-origin: 50% 50%;
      max-height: 100%;
      overflow: hidden;
      --lib-card-shadow-opacity: 0;
    }

    @media (prefers-reduced-motion: reduce) {
      .library-swipe-page,
      .library-swipe-page::after {
        transition: none !important;
      }
    }
  `;
  document.head.appendChild(style);
}

/**
 * Creates and binds the Library Card-Stack Swipe Controller.
 * Supports both host option conventions (getActiveTab/onTabChange/isSwipeAllowed/onBeforeDrag
 * and getMode/onModeChange/isLibraryTabActive/onBeforeModeEnter).
 */
export function createLibrarySwipeController(opts = {}) {
  const noopApi = {
    setTab() {},
    goToMode() {},
    syncMode() {},
    getMode() {
      return opts.initialMode === 'collections' ? 'collections' : 'grid';
    },
    destroy() {}
  };

  if (typeof document === 'undefined') return noopApi;

  const panelEl = opts.panelEl || document.getElementById('panel-library');
  const toggleEl = opts.toggleEl || document.getElementById('library-view-toggle');
  const collectionsEl = opts.collectionsEl || document.getElementById('collections-view-container');
  const filterPillsEl = opts.filterPillsEl || document.getElementById('library-filter-pills');
  const listEl = opts.listEl || document.getElementById('library-list');

  if (!panelEl || !collectionsEl || !listEl) {
    return noopApi;
  }

  injectLibrarySwipeStyles();

  const viewportEl = opts.viewportEl || document.getElementById('library-swipe-viewport');
  const trackEl = opts.trackEl || document.getElementById('library-swipe-track');
  let collectionsPaneEl = trackEl ? trackEl.querySelector('.library-swipe-page[data-page="collections"]') : null;
  let gridPaneEl = trackEl ? trackEl.querySelector('.library-swipe-page[data-page="grid"]') : null;

  if (!viewportEl || !trackEl || !collectionsPaneEl || !gridPaneEl) {
    return noopApi;
  }

  function ensureInnerVisible() {
    if (collectionsEl.style.display === 'none') collectionsEl.style.display = 'block';
    if (filterPillsEl && filterPillsEl.style.display === 'none') filterPillsEl.style.display = '';
    if (listEl.style.display === 'none') listEl.style.display = '';
  }
  ensureInnerVisible();

  const getHostMode =
    typeof opts.getActiveTab === 'function'
      ? opts.getActiveTab
      : typeof opts.getMode === 'function'
        ? opts.getMode
        : null;

  const isSwipeAllowedFn =
    typeof opts.isSwipeAllowed === 'function'
      ? opts.isSwipeAllowed
      : () => {
          const tabOk = typeof opts.isLibraryTabActive === 'function' ? opts.isLibraryTabActive() : true;
          const colOk = typeof opts.isCollectionOpen === 'function' ? !opts.isCollectionOpen() : true;
          const modOk = typeof opts.isModalOpen === 'function' ? !opts.isModalOpen() : !defaultIsModalOpen();
          return tabOk && colOk && modOk;
        };

  const onTabChange =
    typeof opts.onTabChange === 'function'
      ? opts.onTabChange
      : typeof opts.onModeChange === 'function'
        ? opts.onModeChange
        : null;

  const onBeforeDrag =
    typeof opts.onBeforeDrag === 'function'
      ? opts.onBeforeDrag
      : typeof opts.onBeforeModeEnter === 'function'
        ? opts.onBeforeModeEnter
        : null;

  function readInitialMode() {
    if (opts.initialMode === 'collections' || opts.initialMode === 'grid') {
      return opts.initialMode;
    }
    if (getHostMode) {
      return getHostMode() === 'collections' ? 'collections' : 'grid';
    }
    const attr = toggleEl ? toggleEl.getAttribute('data-active-tab') : null;
    return attr === 'collections' ? 'collections' : 'grid';
  }

  let currentMode = readInitialMode();
  let destroyed = false;
  let rafId = 0;
  let settleTimer = 0;
  let isAnimating = false;

  let tracking = false;
  let lock = 'none'; // 'none' | 'horizontal' | 'vertical'
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let lastX = 0;
  let lastTime = 0;
  let vx = 0; // px/ms
  let dragStartMode = currentMode;
  let dragTargetMode = currentMode;
  let pendingProgress = currentMode === 'grid' ? 1 : 0;

  function getIndicatorEl() {
    return opts.indicatorEl || (toggleEl ? toggleEl.querySelector('.segmented-indicator') : null);
  }

  function hasHorizontalScrollAncestor(target) {
    let el = target && target.nodeType === 1 ? target : target ? target.parentElement : null;
    while (el && el !== panelEl && el !== document.body) {
      if (
        el !== viewportEl &&
        el !== trackEl &&
        el !== collectionsPaneEl &&
        el !== gridPaneEl &&
        el.scrollWidth > el.clientWidth + 2
      ) {
        const ox = window.getComputedStyle(el).overflowX;
        if (ox === 'auto' || ox === 'scroll') return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  function clearSettleTimer() {
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = 0;
    }
  }

  function cancelPendingRaf() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function syncToggleUI(mode) {
    const isCollections = mode === 'collections';
    if (toggleEl) toggleEl.setAttribute('data-active-tab', mode);
    const btnCol = document.getElementById('view-btn-collections');
    const btnGrid = document.getElementById('view-btn-grid');
    if (btnCol) {
      btnCol.classList.toggle('active', isCollections);
      btnCol.setAttribute('aria-selected', isCollections ? 'true' : 'false');
      btnCol.setAttribute('tabindex', isCollections ? '0' : '-1');
    }
    if (btnGrid) {
      btnGrid.classList.toggle('active', !isCollections);
      btnGrid.setAttribute('aria-selected', !isCollections ? 'true' : 'false');
      btnGrid.setAttribute('tabindex', !isCollections ? '0' : '-1');
    }
  }

  function setWillChange(active) {
    const paneVal = active ? 'transform, opacity' : '';
    gridPaneEl.style.willChange = paneVal;
    collectionsPaneEl.style.willChange = paneVal;
    const indicatorEl = getIndicatorEl();
    if (indicatorEl) indicatorEl.style.willChange = active ? 'transform' : '';
  }

  function setTransitions(enabled) {
    const paneTransition = enabled
      ? `transform ${TRANSITION_CURVE}, opacity ${TRANSITION_CURVE}`
      : 'none';
    gridPaneEl.style.transition = paneTransition;
    collectionsPaneEl.style.transition = paneTransition;
    const indicatorEl = getIndicatorEl();
    if (indicatorEl) {
      indicatorEl.style.transition = enabled ? `transform ${TRANSITION_CURVE}` : 'none';
    }
  }

  function setupCardStackLayering(fromMode) {
    ensureInnerVisible();
    viewportEl.classList.add('is-gesturing');
    const outgoingPane = fromMode === 'collections' ? collectionsPaneEl : gridPaneEl;
    const incomingPane = fromMode === 'collections' ? gridPaneEl : collectionsPaneEl;

    outgoingPane.classList.remove('is-resting-active', 'is-resting-inactive', 'is-card-incoming');
    outgoingPane.classList.add('is-card-outgoing');
    outgoingPane.setAttribute('aria-hidden', 'false');

    incomingPane.classList.remove('is-resting-active', 'is-resting-inactive', 'is-card-outgoing');
    incomingPane.classList.add('is-card-incoming');
    incomingPane.setAttribute('aria-hidden', 'false');
  }

  function applyCardStackVisuals(progress, fromMode, { flyOff = false } = {}) {
    const visuals = computeDragVisuals({ fromMode, progress, flyOff });
    const outgoingPane = fromMode === 'collections' ? collectionsPaneEl : gridPaneEl;
    const incomingPane = fromMode === 'collections' ? gridPaneEl : collectionsPaneEl;

    outgoingPane.style.transform = `translate3d(${visuals.outgoingTranslatePercent.toFixed(3)}%, 0, 0) rotate(${visuals.outgoingRotateDeg.toFixed(3)}deg)`;
    outgoingPane.style.opacity = '1';
    outgoingPane.style.setProperty('--lib-card-shadow-opacity', visuals.outgoingShadowOpacity.toFixed(3));

    incomingPane.style.transform = `translate3d(0, 0, 0) scale(${visuals.incomingScale.toFixed(4)})`;
    incomingPane.style.opacity = visuals.incomingOpacity.toFixed(4);
    incomingPane.style.setProperty('--lib-card-shadow-opacity', '0');

    const indicatorEl = getIndicatorEl();
    if (indicatorEl) {
      indicatorEl.style.transform = `translate3d(${visuals.indicatorPercent.toFixed(3)}%, 0, 0)`;
    }
  }

  function finalizeRestState(mode) {
    clearSettleTimer();
    isAnimating = false;
    setTransitions(false);
    viewportEl.classList.remove('is-gesturing');
    trackEl.setAttribute('data-active-page', mode);

    const isGrid = mode === 'grid';
    const activePane = isGrid ? gridPaneEl : collectionsPaneEl;
    const inactivePane = isGrid ? collectionsPaneEl : gridPaneEl;

    activePane.classList.remove('is-resting-inactive', 'is-card-outgoing', 'is-card-incoming');
    activePane.classList.add('is-resting-active', 'is-active');
    activePane.style.transform = '';
    activePane.style.opacity = '';
    activePane.style.removeProperty('--lib-card-shadow-opacity');
    activePane.setAttribute('aria-hidden', 'false');

    inactivePane.classList.remove('is-resting-active', 'is-active', 'is-card-outgoing', 'is-card-incoming');
    inactivePane.classList.add('is-resting-inactive');
    inactivePane.style.transform = '';
    inactivePane.style.opacity = '';
    inactivePane.style.removeProperty('--lib-card-shadow-opacity');
    inactivePane.setAttribute('aria-hidden', 'true');

    setWillChange(false);

    const indicatorEl = getIndicatorEl();
    if (indicatorEl) {
      indicatorEl.style.transition = '';
      indicatorEl.style.transform = '';
    }
  }

  function scheduleSettle(mode, watchedPane) {
    clearSettleTimer();
    let settled = false;
    const done = () => {
      if (settled || destroyed) return;
      settled = true;
      watchedPane.removeEventListener('transitionend', onEnd);
      finalizeRestState(mode);
    };
    const onEnd = (e) => {
      if (e.target === watchedPane && e.propertyName === 'transform') {
        done();
      }
    };
    watchedPane.addEventListener('transitionend', onEnd);
    settleTimer = setTimeout(done, TRANSITION_DURATION_MS + 60);
  }

  /**
   * Transitions to the target mode with card-stack animation (unless animate:false or reduced-motion).
   * @param {'collections'|'grid'} mode
   * @param {{ animate?: boolean }} [options]
   */
  function setTab(mode, { animate = true } = {}) {
    if (destroyed) return;
    const target = mode === 'collections' ? 'collections' : 'grid';
    const shouldAnimate = Boolean(animate) && !prefersReducedMotion() && target !== currentMode;

    cancelPendingRaf();
    clearSettleTimer();

    if (!shouldAnimate) {
      currentMode = target;
      ensureInnerVisible();
      syncToggleUI(target);
      finalizeRestState(target);
      return;
    }

    const fromMode = currentMode;
    currentMode = target;
    isAnimating = true;

    if (onBeforeDrag) {
      try {
        onBeforeDrag(target);
      } catch (_err) {
        // Ignore hook errors.
      }
    }

    syncToggleUI(target);
    setupCardStackLayering(fromMode);
    setWillChange(true);
    setTransitions(false);

    const startProgress = fromMode === 'grid' ? 1 : 0;
    applyCardStackVisuals(startProgress, fromMode, { flyOff: false });

    // Force layout reflow so the browser commits the start frame before animating.
    void trackEl.offsetWidth;

    setTransitions(true);
    const endProgress = target === 'grid' ? 1 : 0;
    applyCardStackVisuals(endProgress, fromMode, { flyOff: true });
    const outgoingPane = fromMode === 'collections' ? collectionsPaneEl : gridPaneEl;
    scheduleSettle(target, outgoingPane);
  }

  function onTouchStart(e) {
    tracking = false;
    lock = 'none';
    vx = 0;

    if (destroyed) return;

    const target = e.target;
    const isBlocked = Boolean(
      target && typeof target.closest === 'function' && target.closest(BLOCKED_START_SELECTOR)
    );
    const touchCount = e.touches ? e.touches.length : 0;

    if (
      shouldIgnoreSwipeStart({
        isLibraryTabActive: isSwipeAllowedFn(),
        isCollectionOpen: false,
        isModalOpen: defaultIsModalOpen(),
        touchCount,
        isBlockedTarget: isBlocked,
        hasHorizontalScrollAncestor: hasHorizontalScrollAncestor(target)
      })
    ) {
      return;
    }

    if (getHostMode) {
      currentMode = getHostMode() === 'collections' ? 'collections' : 'grid';
    }

    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    lastX = t.clientX;
    startTime = Date.now();
    lastTime = startTime;
    dragStartMode = currentMode;
    dragTargetMode = currentMode === 'collections' ? 'grid' : 'collections';
    pendingProgress = currentMode === 'grid' ? 1 : 0;
    tracking = true;
  }

  function onTouchMove(e) {
    if (!tracking || destroyed) return;
    if (!e.touches || e.touches.length !== 1) {
      tracking = false;
      return;
    }

    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (lock === 'vertical') return;

    if (lock === 'none') {
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);
      if (Math.max(absDx, absDy) < DIRECTION_LOCK_PX) return;

      if (absDy >= absDx) {
        lock = 'vertical';
        tracking = false;
        return;
      }

      if ((dragStartMode === 'collections' && dx > 0) || (dragStartMode === 'grid' && dx < 0)) {
        lock = 'vertical';
        tracking = false;
        return;
      }

      lock = 'horizontal';
      clearSettleTimer();
      isAnimating = false;

      if (onBeforeDrag) {
        try {
          onBeforeDrag(dragTargetMode);
        } catch (_err) {
          // Ignore hook errors.
        }
      }

      setupCardStackLayering(dragStartMode);
      setWillChange(true);
      setTransitions(false);
    }

    if (e.cancelable) {
      e.preventDefault();
    }

    const now = Date.now();
    const dt = now - lastTime;
    if (dt > 0) {
      const instantVx = (t.clientX - lastX) / dt;
      vx = vx === 0 ? instantVx : vx * 0.65 + instantVx * 0.35;
      lastX = t.clientX;
      lastTime = now;
    }

    const viewportWidth = Math.max(1, viewportEl.clientWidth || window.innerWidth || 390);
    if (dragStartMode === 'collections') {
      pendingProgress = clamp(-dx / viewportWidth, 0, 1);
    } else {
      pendingProgress = clamp(1 - dx / viewportWidth, 0, 1);
    }

    if (!rafId) {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (destroyed || lock !== 'horizontal') return;
        applyCardStackVisuals(pendingProgress, dragStartMode, { flyOff: false });
      });
    }
  }

  function finishDrag(cancelled, changedTouch) {
    const wasHorizontal = lock === 'horizontal';
    tracking = false;
    lock = 'none';
    cancelPendingRaf();

    if (!wasHorizontal || destroyed) return;

    const viewportWidth = Math.max(1, viewportEl.clientWidth || window.innerWidth || 390);
    const dx = changedTouch
      ? changedTouch.clientX - startX
      : dragStartMode === 'collections'
        ? -pendingProgress * viewportWidth
        : (1 - pendingProgress) * viewportWidth;

    const result = resolveSwipeTarget({
      startMode: dragStartMode,
      dx,
      dy: 0,
      vx,
      dt: Date.now() - startTime,
      viewportWidth,
      cancelled
    });

    const finalMode = result.targetMode;
    const finalProgress = finalMode === 'grid' ? 1 : 0;
    const reduced = prefersReducedMotion();

    currentMode = finalMode;
    syncToggleUI(finalMode);

    if (reduced) {
      finalizeRestState(finalMode);
    } else {
      isAnimating = true;
      setTransitions(true);
      applyCardStackVisuals(finalProgress, dragStartMode, { flyOff: result.commit });
      const outgoingPane = dragStartMode === 'collections' ? collectionsPaneEl : gridPaneEl;
      scheduleSettle(finalMode, outgoingPane);
    }

    if (result.commit) {
      triggerSnapHaptic();
      if (onTabChange) {
        try {
          onTabChange(finalMode, { fromSwipe: true, persist: true });
        } catch (_err) {
          // Ignore host callback errors.
        }
      }
    }
  }

  function onTouchEnd(e) {
    const touch = e.changedTouches && e.changedTouches.length > 0 ? e.changedTouches[0] : null;
    finishDrag(false, touch);
  }

  function onTouchCancel() {
    finishDrag(true, null);
  }

  panelEl.addEventListener('touchstart', onTouchStart, { passive: true });
  panelEl.addEventListener('touchmove', onTouchMove, { passive: false });
  panelEl.addEventListener('touchend', onTouchEnd, { passive: true });
  panelEl.addEventListener('touchcancel', onTouchCancel, { passive: true });

  finalizeRestState(currentMode);

  return {
    setTab,
    goToMode: setTab,
    syncMode(mode) {
      setTab(mode, { animate: false });
    },
    getMode() {
      return currentMode;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelPendingRaf();
      clearSettleTimer();
      panelEl.removeEventListener('touchstart', onTouchStart);
      panelEl.removeEventListener('touchmove', onTouchMove);
      panelEl.removeEventListener('touchend', onTouchEnd);
      panelEl.removeEventListener('touchcancel', onTouchCancel);
    }
  };
}
