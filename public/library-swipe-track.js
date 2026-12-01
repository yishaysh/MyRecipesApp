/**
 * Library Page-Flip Swipe Track Controller (v2.5.0)
 * Standalone ES module providing a horizontal paged track for the Library view
 * ("קבוצות" on the right <-> "רשימה" on the left) with live finger-following
 * drag, subtle scale/opacity depth, segmented indicator synchronization,
 * velocity-aware snap physics, and animated tab-tap transitions.
 */

const STYLE_ELEMENT_ID = 'library-swipe-track-styles';
const DIRECTION_LOCK_PX = 9;
const SNAP_PROGRESS_THRESHOLD = 0.30;
const SNAP_VELOCITY_THRESHOLD = 0.35; // px/ms
const TRANSITION_DURATION_MS = 270;
const TRANSITION_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const TRANSITION_CURVE = `${TRANSITION_DURATION_MS}ms ${TRANSITION_EASING}`;

const BLOCKED_START_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '.search-section',
  '.collection-detail-header',
  '.collections-carousel',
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
function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Checks whether the user prefers reduced motion.
 * @returns {boolean}
 */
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

/**
 * Triggers a light 10ms haptic tap where supported (safely guarded for iOS / desktop).
 */
function triggerSnapHaptic() {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(10);
  } catch (_err) {
    // Ignore vibration errors on unsupported browsers.
  }
}

/**
 * Default check for open blocking modals using known app modal IDs.
 * @returns {boolean}
 */
function defaultIsModalOpen() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  for (let i = 0; i < DEFAULT_BLOCKING_MODAL_IDS.length; i++) {
    const el = document.getElementById(DEFAULT_BLOCKING_MODAL_IDS[i]);
    if (el && window.getComputedStyle(el).display !== 'none') return true;
  }
  return false;
}

/**
 * Injects scoped layout styles for the paged viewport and track once into document.head.
 */
export function injectLibrarySwipeStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .lib-swipe-viewport {
      width: 100%;
      overflow-x: hidden;
      overflow-y: visible;
      position: relative;
      direction: ltr;
      touch-action: pan-y;
    }

    .lib-swipe-track {
      display: flex;
      flex-direction: row;
      align-items: flex-start;
      width: 200%;
      direction: ltr;
      transform: translate3d(0%, 0, 0);
      backface-visibility: hidden;
      -webkit-backface-visibility: hidden;
    }

    .lib-swipe-pane {
      flex: 0 0 50%;
      width: 50%;
      min-width: 0;
      direction: rtl;
      box-sizing: border-box;
      transform-origin: center top;
      backface-visibility: hidden;
      -webkit-backface-visibility: hidden;
    }

    .lib-swipe-pane.is-collapsed {
      height: 0 !important;
      overflow: hidden !important;
      pointer-events: none;
      visibility: hidden;
    }
  `;
  document.head.appendChild(style);
}

/**
 * Creates and binds the Library Page-Flip Swipe Controller.
 *
 * Track geometry (direction: ltr for cross-browser transform consistency, RTL inside each pane):
 * - Child 0 (left, 0..50%): grid pane ("רשימה")
 * - Child 1 (right, 50..100%): collections pane ("קבוצות")
 *
 * Normalized progress p in [0, 1]:
 * - p = 0 -> collections ("קבוצות", right pane visible, track at translate3d(-50%, 0, 0))
 * - p = 1 -> grid ("רשימה", left pane visible, track at translate3d(0%, 0, 0))
 * - Track transform: translate3d((p - 1) * 50%, 0, 0)
 * - Segmented indicator transform: translate3d(-p * 100%, 0, 0)
 *
 * @param {object} [opts]
 * @param {HTMLElement} [opts.panelEl]
 * @param {HTMLElement} [opts.toggleEl]
 * @param {HTMLElement} [opts.collectionsEl]
 * @param {HTMLElement} [opts.filterPillsEl]
 * @param {HTMLElement} [opts.listEl]
 * @param {'collections'|'grid'} [opts.initialMode]
 * @param {() => 'collections'|'grid'} [opts.getMode]
 * @param {(mode: 'collections'|'grid', meta: { fromSwipe: boolean, persist: boolean }) => void} [opts.onModeChange]
 * @param {(targetMode: 'collections'|'grid') => void} [opts.onBeforeModeEnter]
 * @param {() => boolean} [opts.isLibraryTabActive]
 * @param {() => boolean} [opts.isCollectionOpen]
 * @param {() => boolean} [opts.isModalOpen]
 * @returns {{ goToMode: (mode: 'collections'|'grid', options?: { animate?: boolean }) => void, syncMode: (mode: 'collections'|'grid') => void, getMode: () => 'collections'|'grid', destroy: () => void }}
 */
export function createLibrarySwipeController(opts = {}) {
  const noopApi = {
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

  // Build or reuse the paged viewport + track + panes around existing DOM nodes.
  let viewportEl = panelEl.querySelector('.lib-swipe-viewport');
  let trackEl;
  let gridPaneEl;
  let collectionsPaneEl;

  if (viewportEl) {
    trackEl = viewportEl.querySelector('.lib-swipe-track');
    gridPaneEl = viewportEl.querySelector('.lib-swipe-pane--grid');
    collectionsPaneEl = viewportEl.querySelector('.lib-swipe-pane--collections');
  }

  if (!viewportEl || !trackEl || !gridPaneEl || !collectionsPaneEl) {
    viewportEl = document.createElement('div');
    viewportEl.className = 'lib-swipe-viewport';

    trackEl = document.createElement('div');
    trackEl.className = 'lib-swipe-track';

    gridPaneEl = document.createElement('div');
    gridPaneEl.className = 'lib-swipe-pane lib-swipe-pane--grid';
    gridPaneEl.setAttribute('data-pane', 'grid');

    collectionsPaneEl = document.createElement('div');
    collectionsPaneEl.className = 'lib-swipe-pane lib-swipe-pane--collections';
    collectionsPaneEl.setAttribute('data-pane', 'collections');

    // Insert viewport at collectionsEl's original position in the DOM.
    const parent = collectionsEl.parentNode;
    parent.insertBefore(viewportEl, collectionsEl);

    // Move existing nodes into their panes without losing IDs or listeners.
    if (filterPillsEl) {
      gridPaneEl.appendChild(filterPillsEl);
    }
    gridPaneEl.appendChild(listEl);
    collectionsPaneEl.appendChild(collectionsEl);

    // Order in LTR track: [grid (left), collections (right)].
    trackEl.appendChild(gridPaneEl);
    trackEl.appendChild(collectionsPaneEl);
    viewportEl.appendChild(trackEl);
  }

  // Ensure inner nodes are never hidden by legacy display:none styles.
  function ensureInnerVisible() {
    if (collectionsEl.style.display === 'none') collectionsEl.style.display = '';
    if (filterPillsEl && filterPillsEl.style.display === 'none') filterPillsEl.style.display = '';
    if (listEl.style.display === 'none') listEl.style.display = '';
  }
  ensureInnerVisible();

  const isLibraryTabActive =
    typeof opts.isLibraryTabActive === 'function' ? opts.isLibraryTabActive : () => true;
  const isCollectionOpen =
    typeof opts.isCollectionOpen === 'function' ? opts.isCollectionOpen : () => false;
  const isModalOpen =
    typeof opts.isModalOpen === 'function'
      ? () => Boolean(opts.isModalOpen() || defaultIsModalOpen())
      : defaultIsModalOpen;
  const onModeChange = typeof opts.onModeChange === 'function' ? opts.onModeChange : null;
  const onBeforeModeEnter =
    typeof opts.onBeforeModeEnter === 'function' ? opts.onBeforeModeEnter : null;

  function readInitialMode() {
    if (opts.initialMode === 'collections' || opts.initialMode === 'grid') {
      return opts.initialMode;
    }
    if (typeof opts.getMode === 'function') {
      return opts.getMode() === 'collections' ? 'collections' : 'grid';
    }
    const attr = toggleEl ? toggleEl.getAttribute('data-active-tab') : null;
    return attr === 'collections' ? 'collections' : 'grid';
  }

  let currentMode = readInitialMode();
  let destroyed = false;
  let rafId = 0;
  let settleTimer = 0;
  let isAnimating = false;

  // Touch tracking state.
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
    return toggleEl ? toggleEl.querySelector('.segmented-indicator') : null;
  }

  function hasHorizontalScrollAncestor(target) {
    let el = target && target.nodeType === 1 ? target : target ? target.parentElement : null;
    while (el && el !== panelEl && el !== document.body) {
      if (el !== viewportEl && el !== trackEl && el.scrollWidth > el.clientWidth + 2) {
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

  function setPaneCollapsedState(activeMode) {
    const isGrid = activeMode === 'grid';
    gridPaneEl.classList.toggle('is-collapsed', !isGrid);
    collectionsPaneEl.classList.toggle('is-collapsed', isGrid);
    gridPaneEl.setAttribute('aria-hidden', isGrid ? 'false' : 'true');
    collectionsPaneEl.setAttribute('aria-hidden', isGrid ? 'true' : 'false');
  }

  function expandBothPanes() {
    ensureInnerVisible();
    gridPaneEl.classList.remove('is-collapsed');
    collectionsPaneEl.classList.remove('is-collapsed');
    gridPaneEl.setAttribute('aria-hidden', 'false');
    collectionsPaneEl.setAttribute('aria-hidden', 'false');
  }

  function setWillChange(active) {
    const val = active ? 'transform' : '';
    const paneVal = active ? 'transform, opacity' : '';
    trackEl.style.willChange = val;
    gridPaneEl.style.willChange = paneVal;
    collectionsPaneEl.style.willChange = paneVal;
    const indicatorEl = getIndicatorEl();
    if (indicatorEl) indicatorEl.style.willChange = val;
  }

  function setTransitions(enabled) {
    const trackTransition = enabled ? `transform ${TRANSITION_CURVE}` : 'none';
    const paneTransition = enabled
      ? `transform ${TRANSITION_CURVE}, opacity ${TRANSITION_CURVE}`
      : 'none';
    trackEl.style.transition = trackTransition;
    gridPaneEl.style.transition = paneTransition;
    collectionsPaneEl.style.transition = paneTransition;

    const indicatorEl = getIndicatorEl();
    if (indicatorEl) {
      indicatorEl.style.transition = enabled ? `transform ${TRANSITION_CURVE}` : 'none';
    }
  }

  /**
   * Applies track transform, depth scale/opacity on both panes, and segmented indicator position.
   * @param {number} progress 0 = collections, 1 = grid
   * @param {'collections'|'grid'} fromMode
   */
  function applyVisualProgress(progress, fromMode) {
    const p = clamp(progress, 0, 1);
    const trackPercent = (p - 1) * 50; // 0 -> -50%, 1 -> 0%
    trackEl.style.transform = `translate3d(${trackPercent}%, 0, 0)`;

    // Drag fraction t in [0, 1] moving away from fromMode toward the opposite pane.
    const t = fromMode === 'collections' ? p : 1 - p;
    const incomingScale = 0.96 + 0.04 * t;
    const incomingOpacity = 0.6 + 0.4 * t;
    const outgoingScale = 1 - 0.03 * t;
    const outgoingOpacity = 1 - 0.15 * t;

    const incomingPane = fromMode === 'collections' ? gridPaneEl : collectionsPaneEl;
    const outgoingPane = fromMode === 'collections' ? collectionsPaneEl : gridPaneEl;

    incomingPane.style.transform = `scale(${incomingScale.toFixed(4)})`;
    incomingPane.style.opacity = incomingOpacity.toFixed(4);
    outgoingPane.style.transform = `scale(${outgoingScale.toFixed(4)})`;
    outgoingPane.style.opacity = outgoingOpacity.toFixed(4);

    const indicatorEl = getIndicatorEl();
    if (indicatorEl) {
      indicatorEl.style.transform = `translate3d(${(-p * 100).toFixed(3)}%, 0, 0)`;
    }
  }

  function finalizeRestState(mode) {
    clearSettleTimer();
    isAnimating = false;
    setTransitions(false);

    const targetProgress = mode === 'grid' ? 1 : 0;
    trackEl.style.transform = `translate3d(${(targetProgress - 1) * 50}%, 0, 0)`;

    const activePane = mode === 'grid' ? gridPaneEl : collectionsPaneEl;
    const inactivePane = mode === 'grid' ? collectionsPaneEl : gridPaneEl;
    activePane.style.transform = 'scale(1)';
    activePane.style.opacity = '1';
    inactivePane.style.transform = 'scale(1)';
    inactivePane.style.opacity = '1';

    setPaneCollapsedState(mode);
    setWillChange(false);

    const indicatorEl = getIndicatorEl();
    if (indicatorEl) {
      indicatorEl.style.transition = '';
      indicatorEl.style.transform = '';
    }
  }

  function scheduleSettle(mode) {
    clearSettleTimer();
    let settled = false;
    const done = () => {
      if (settled || destroyed) return;
      settled = true;
      trackEl.removeEventListener('transitionend', onEnd);
      finalizeRestState(mode);
    };
    const onEnd = (e) => {
      if (e.target === trackEl && e.propertyName === 'transform') {
        done();
      }
    };
    trackEl.addEventListener('transitionend', onEnd);
    settleTimer = setTimeout(done, TRANSITION_DURATION_MS + 50);
  }

  /**
   * Transitions to the requested mode, optionally playing the smooth page-flip animation.
   * Respects prefers-reduced-motion: reduce.
   *
   * @param {'collections'|'grid'} mode
   * @param {{ animate?: boolean }} [options]
   */
  function goToMode(mode, { animate = true } = {}) {
    if (destroyed) return;
    const target = mode === 'collections' ? 'collections' : 'grid';
    const shouldAnimate = Boolean(animate) && !prefersReducedMotion() && target !== currentMode;

    cancelPendingRaf();
    clearSettleTimer();

    if (!shouldAnimate) {
      currentMode = target;
      ensureInnerVisible();
      finalizeRestState(target);
      return;
    }

    const fromMode = currentMode;
    currentMode = target;
    isAnimating = true;

    if (onBeforeModeEnter) {
      try {
        onBeforeModeEnter(target);
      } catch (_err) {
        // Ignore hook errors.
      }
    }

    expandBothPanes();
    setWillChange(true);
    setTransitions(false);

    // Set exact start frame (t = 0) before enabling transition.
    const startProgress = fromMode === 'grid' ? 1 : 0;
    applyVisualProgress(startProgress, fromMode);

    // Force layout reflow so the browser commits the start frame.
    void trackEl.offsetWidth;

    setTransitions(true);
    const endProgress = target === 'grid' ? 1 : 0;
    applyVisualProgress(endProgress, fromMode);
    scheduleSettle(target);
  }

  function onTouchStart(e) {
    tracking = false;
    lock = 'none';
    vx = 0;

    if (destroyed) return;
    if (!e.touches || e.touches.length !== 1) return;
    if (!isLibraryTabActive()) return;
    if (isCollectionOpen()) return;
    if (isModalOpen()) return;

    const target = e.target;
    if (target && typeof target.closest === 'function' && target.closest(BLOCKED_START_SELECTOR)) {
      return;
    }
    if (hasHorizontalScrollAncestor(target)) return;

    // Sync currentMode with host getter if provided.
    if (typeof opts.getMode === 'function') {
      currentMode = opts.getMode() === 'collections' ? 'collections' : 'grid';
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

      // Vertical scroll wins immediately on tie or greater vertical delta.
      if (absDy >= absDx) {
        lock = 'vertical';
        tracking = false;
        return;
      }

      // Guard invalid edge directions (no bounce past ends):
      // RTL: collections (right) -> grid (left) requires dx < 0;
      //      grid (left) -> collections (right) requires dx > 0.
      if ((dragStartMode === 'collections' && dx > 0) || (dragStartMode === 'grid' && dx < 0)) {
        lock = 'vertical';
        tracking = false;
        return;
      }

      lock = 'horizontal';
      clearSettleTimer();
      isAnimating = false;

      if (onBeforeModeEnter) {
        try {
          onBeforeModeEnter(dragTargetMode);
        } catch (_err) {
          // Ignore hook errors.
        }
      }

      expandBothPanes();
      setWillChange(true);
      setTransitions(false);
    }

    // Horizontal drag active: compute instantaneous velocity and normalized progress.
    const now = Date.now();
    const dt = now - lastTime;
    if (dt > 0) {
      const instantVx = (t.clientX - lastX) / dt;
      vx = vx === 0 ? instantVx : vx * 0.65 + instantVx * 0.35;
      lastX = t.clientX;
      lastTime = now;
    }

    const viewportWidth = Math.max(1, viewportEl.clientWidth || window.innerWidth || 360);
    if (dragStartMode === 'collections') {
      // Swipe left (dx < 0) moves progress 0 -> 1.
      pendingProgress = clamp(-dx / viewportWidth, 0, 1);
    } else {
      // Swipe right (dx > 0) moves progress 1 -> 0.
      pendingProgress = clamp(1 - dx / viewportWidth, 0, 1);
    }

    if (!rafId) {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (destroyed || lock !== 'horizontal') return;
        applyVisualProgress(pendingProgress, dragStartMode);
      });
    }
  }

  function finishDrag(cancelled, changedTouch) {
    const wasHorizontal = lock === 'horizontal';
    tracking = false;
    lock = 'none';
    cancelPendingRaf();

    if (!wasHorizontal || destroyed) return;

    const dragFraction =
      dragStartMode === 'collections' ? pendingProgress : 1 - pendingProgress;

    let directionalVelocity = 0;
    if (!cancelled) {
      directionalVelocity = dragStartMode === 'collections' ? -vx : vx;
      if (changedTouch) {
        const totalDt = Math.max(1, Date.now() - startTime);
        const totalDx = changedTouch.clientX - startX;
        const avgVel = (dragStartMode === 'collections' ? -totalDx : totalDx) / totalDt;
        if (avgVel > directionalVelocity) {
          directionalVelocity = avgVel;
        }
      }
    }

    const shouldCommit =
      !cancelled &&
      (dragFraction >= SNAP_PROGRESS_THRESHOLD || directionalVelocity >= SNAP_VELOCITY_THRESHOLD);

    const finalMode = shouldCommit ? dragTargetMode : dragStartMode;
    const finalProgress = finalMode === 'grid' ? 1 : 0;
    const reduced = prefersReducedMotion();

    currentMode = finalMode;

    if (reduced) {
      finalizeRestState(finalMode);
    } else {
      isAnimating = true;
      setTransitions(true);
      applyVisualProgress(finalProgress, dragStartMode);
      scheduleSettle(finalMode);
    }

    if (shouldCommit) {
      triggerSnapHaptic();
      if (onModeChange) {
        try {
          onModeChange(finalMode, { fromSwipe: true, persist: true });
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
  panelEl.addEventListener('touchmove', onTouchMove, { passive: true });
  panelEl.addEventListener('touchend', onTouchEnd, { passive: true });
  panelEl.addEventListener('touchcancel', onTouchCancel, { passive: true });

  // Initialize resting state without animation.
  finalizeRestState(currentMode);

  return {
    goToMode,
    syncMode(mode) {
      goToMode(mode, { animate: false });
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
