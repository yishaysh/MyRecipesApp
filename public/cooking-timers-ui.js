/**
 * Cooking Timers UI Controller
 * Wires cooking-timers.js and cooking-timers-alert.js into the MyRecipesApp UI:
 * - Global sticky active-timer bar (#global-timer-bar) + multi-timer popover modal
 * - Foreground completion banner (#global-timer-foreground-banner) on return from background
 * - Per-step inline timer controls in Recipe View (.step-timer-panel)
 * - Kitchen Mode timer card sync
 * - Manual mm:ss edit modal integrated with window.__appNavStack
 * - Profile timer sound settings sync
 */

import * as timersApi from '/cooking-timers.js';
import * as alertApi from '/cooking-timers-alert.js';

let hostDeps = null;
let tickerId = null;
let knownStatuses = new Map();
let backgroundFinishedIds = new Set();
let editingTimerId = null;
let isListModalOpen = false;
let isEditModalOpen = false;
let lifecycleBound = false;

function getNow() {
  return Date.now();
}

function escapeHtmlSafe(str) {
  if (hostDeps && typeof hostDeps.escapeHtml === 'function') {
    return hostDeps.escapeHtml(str);
  }
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToastSafe(msg, type = 'info', icon = '⏱️') {
  if (hostDeps && typeof hostDeps.showToast === 'function') {
    hostDeps.showToast(msg, type, icon);
  }
}

function hasUnacknowledgedFinished(now = getNow()) {
  return timersApi
    .getActiveTimers(now)
    .some((t) => t.status === 'finished' && !t.acknowledged);
}

function maybeStopAlertLoop(now = getNow()) {
  if (!hasUnacknowledgedFinished(now)) {
    alertApi.stopRepeatingAlertLoop();
  }
}

function refreshAllTimerViews(now = getNow()) {
  renderGlobalTimerBar(now);
  syncRecipeStepTimerPanels(now);
  syncKitchenModalTimerCard(now);
  if (isListModalOpen) {
    renderGlobalTimerListModalContent(now);
  }
}

function refreshLibraryBadges() {
  if (hostDeps && typeof hostDeps.updateLibraryUI === 'function') {
    hostDeps.updateLibraryUI();
  }
}

function renderClockSvg() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0;"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`;
}

export function renderGlobalTimerBar(now = getNow()) {
  const bar = document.getElementById('global-timer-bar');
  if (!bar) return;

  const active = timersApi.getActiveTimers(now);
  if (active.length === 0) {
    bar.style.display = 'none';
    bar.classList.remove('is-finished');
    bar.dataset.timerId = '';
    bar.dataset.extraCount = '';
    bar.dataset.isFinished = '';
    bar.__primaryTimer = null;
    bar.innerHTML = '';
    return;
  }

  const primary = active[0];
  const snap = timersApi.getTimerSnapshot(primary, now);
  const isFinished = snap.isFinished;
  const extraCount = active.length > 1 ? active.length - 1 : 0;

  bar.style.display = 'flex';
  bar.classList.toggle('is-finished', isFinished);
  bar.__primaryTimer = primary;

  const titleText = primary.recipeTitle || 'מתכון';
  const statusText = isFinished
    ? `${snap.displayText} • ${snap.elapsedHebrewText}`
    : snap.displayText;

  const sameStructure =
    bar.dataset.timerId === String(primary.id) &&
    bar.dataset.extraCount === String(extraCount) &&
    bar.dataset.isFinished === String(isFinished) &&
    Boolean(bar.querySelector('.global-timer-bar-main'));

  if (sameStructure) {
    const titleEl = bar.querySelector('.global-timer-bar-title');
    const timeEl = bar.querySelector('.global-timer-bar-time');
    if (titleEl && titleEl.textContent !== titleText) {
      titleEl.textContent = titleText;
    }
    if (timeEl && timeEl.textContent !== statusText) {
      timeEl.textContent = statusText;
    }
    return;
  }

  bar.dataset.timerId = String(primary.id);
  bar.dataset.extraCount = String(extraCount);
  bar.dataset.isFinished = String(isFinished);

  bar.innerHTML = `
    <button type="button" class="global-timer-bar-main" data-action="jump-primary" title="מעבר למתכון ולשלב">
      ${renderClockSvg()}
      <span class="global-timer-bar-title">${escapeHtmlSafe(titleText)}</span>
      <span class="global-timer-bar-time">${escapeHtmlSafe(statusText)}</span>
    </button>
    ${extraCount > 0 ? `<button type="button" class="global-timer-bar-more" data-action="open-list" aria-label="עוד ${extraCount} טיימרים פעילים">+${extraCount}</button>` : ''}
  `;

  const mainBtn = bar.querySelector('[data-action="jump-primary"]');
  if (mainBtn) {
    mainBtn.addEventListener('click', () => {
      jumpToTimerRecipeStep(bar.__primaryTimer || primary);
    });
  }

  const moreBtn = bar.querySelector('[data-action="open-list"]');
  if (moreBtn) {
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openGlobalTimerListModal();
    });
  }
}

export function jumpToTimerRecipeStep(timer) {
  if (!timer) return;
  closeGlobalTimerListModal();
  if (hostDeps && typeof hostDeps.openRecipeByIdOrTitle === 'function') {
    hostDeps.openRecipeByIdOrTitle(timer.recipeId, timer.recipeTitle, timer.stepIndex, timer);
  }
}

function renderGlobalTimerListModalContent(now = getNow()) {
  const listEl = document.getElementById('global-timer-list-items');
  if (!listEl) return;

  const active = timersApi.getActiveTimers(now);
  if (active.length === 0) {
    closeGlobalTimerListModal();
    return;
  }

  listEl.innerHTML = active
    .map((t) => {
      const snap = timersApi.getTimerSnapshot(t, now);
      const timeLabel = snap.isFinished
        ? `${snap.displayText} (${snap.elapsedHebrewText})`
        : snap.status === 'paused'
          ? `${snap.displayText} (מושהה)`
          : snap.displayText;

      return `
        <div class="global-timer-list-item ${snap.isFinished ? 'is-finished' : ''}" data-timer-id="${escapeHtmlSafe(t.id)}">
          <button type="button" class="global-timer-list-jump" data-action="jump" data-timer-id="${escapeHtmlSafe(t.id)}">
            <span class="global-timer-list-recipe">${escapeHtmlSafe(t.recipeTitle || 'מתכון')}</span>
            <span class="global-timer-list-step">${escapeHtmlSafe(t.stepLabel || `שלב ${t.stepIndex + 1}`)}</span>
          </button>
          <div class="global-timer-list-right">
            <span class="global-timer-list-time">${escapeHtmlSafe(timeLabel)}</span>
            ${snap.isFinished ? `<button type="button" class="global-timer-list-stop" data-action="ack" data-timer-id="${escapeHtmlSafe(t.id)}">עצור</button>` : ''}
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-action="jump"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-timer-id');
      const found = timersApi.getActiveTimers(getNow()).find((x) => x.id === id);
      if (found) jumpToTimerRecipeStep(found);
    });
  });

  listEl.querySelectorAll('[data-action="ack"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-timer-id');
      if (id) acknowledgeTimerAction(id);
    });
  });
}

export function openGlobalTimerListModal() {
  const modal = document.getElementById('global-timer-list-modal');
  if (!modal) return;
  if (!isListModalOpen) {
    window.__appNavStack?.push('global-timer-list-modal', () =>
      closeGlobalTimerListModal({ fromPopstate: true })
    );
  }
  isListModalOpen = true;
  renderGlobalTimerListModalContent(getNow());
  modal.style.display = 'flex';
}

export function closeGlobalTimerListModal(opts = {}) {
  const modal = document.getElementById('global-timer-list-modal');
  if (!opts || !opts.fromPopstate) {
    window.__appNavStack?.remove('global-timer-list-modal');
  }
  isListModalOpen = false;
  if (modal) modal.style.display = 'none';
}

export function showForegroundTimerBanner(timer) {
  const banner = document.getElementById('global-timer-foreground-banner');
  if (!banner || !timer) return;

  const textEl = document.getElementById('global-timer-fg-text');
  if (textEl) {
    textEl.textContent = `⏰ הטיימר של ${timer.recipeTitle || 'המתכון'} הסתיים!`;
  }
  banner.dataset.timerId = timer.id;
  banner.style.display = 'flex';
}

export function hideForegroundTimerBanner() {
  const banner = document.getElementById('global-timer-foreground-banner');
  if (banner) {
    banner.style.display = 'none';
    delete banner.dataset.timerId;
  }
}

function syncForegroundBannerVisibility(now = getNow()) {
  const banner = document.getElementById('global-timer-foreground-banner');
  if (!banner || banner.style.display === 'none') return;
  const currentId = banner.dataset.timerId;
  const activeFinished = timersApi
    .getActiveTimers(now)
    .filter((t) => t.status === 'finished' && !t.acknowledged);
  if (activeFinished.length === 0) {
    hideForegroundTimerBanner();
    return;
  }
  if (!activeFinished.some((t) => t.id === currentId)) {
    showForegroundTimerBanner(activeFinished[0]);
  }
}

export function renderStepTimerPanelHtml(recipe, stepIndex, durationMinutes) {
  const recipeId = recipe && recipe.id ? String(recipe.id) : null;
  const recipeTitle = recipe && recipe.title ? String(recipe.title) : '';
  const timerId = timersApi.buildTimerId(recipeId, recipeTitle, stepIndex);
  const now = getNow();
  const active = timersApi.getActiveTimers(now).find((t) => t.id === timerId);

  if (!active) {
    if (!durationMinutes) return '';
    return `
      <button type="button" class="timer-btn" onclick="startTimerForStep(${Number(durationMinutes)}, this, ${Number(stepIndex)})">
        ⏱️ ${Number(durationMinutes)} דק'
      </button>
    `;
  }

  const snap = timersApi.getTimerSnapshot(active, now);
  const isFinished = snap.isFinished;
  const isPaused = snap.status === 'paused';
  const safeId = escapeHtmlSafe(active.id);

  if (isFinished) {
    return `
      <div class="step-timer-panel is-finished" data-step-timer-id="${safeId}" data-step-timer-state="finished">
        <div class="step-timer-head">
          <button type="button" class="step-timer-digits is-finished" onclick="window.__cookingTimersUi.openManualEdit('${safeId}')" title="לחיצה לעריכת זמן">${escapeHtmlSafe(snap.displayText)}</button>
          <span class="step-timer-elapsed">${escapeHtmlSafe(snap.elapsedHebrewText)}</span>
        </div>
        <div class="step-timer-actions">
          <button type="button" class="step-timer-action-btn primary" onclick="window.__cookingTimersUi.addFiveMinutes('${safeId}')">הוסף 5 דקות</button>
          <button type="button" class="step-timer-action-btn danger" onclick="window.__cookingTimersUi.acknowledge('${safeId}')">עצור/אישור</button>
          <button type="button" class="step-timer-action-btn outline" onclick="window.__cookingTimersUi.reset('${safeId}')">איפוס לזמן המקורי</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="step-timer-panel ${isPaused ? 'is-paused' : 'is-running'}" data-step-timer-id="${safeId}" data-step-timer-state="${isPaused ? 'paused' : 'running'}">
      <div class="step-timer-head">
        <button type="button" class="step-timer-digits" onclick="window.__cookingTimersUi.openManualEdit('${safeId}')" title="לחיצה לעריכת זמן">⏱️ ${escapeHtmlSafe(snap.displayText)}</button>
        <div class="step-timer-adjust-row">
          <button type="button" class="step-timer-nudge-btn" onclick="window.__cookingTimersUi.adjust('${safeId}', -300)">-5 דק'</button>
          <button type="button" class="step-timer-nudge-btn" onclick="window.__cookingTimersUi.adjust('${safeId}', -60)">-1 דק'</button>
          <button type="button" class="step-timer-nudge-btn" onclick="window.__cookingTimersUi.adjust('${safeId}', 60)">+1 דק'</button>
          <button type="button" class="step-timer-nudge-btn" onclick="window.__cookingTimersUi.adjust('${safeId}', 300)">+5 דק'</button>
        </div>
      </div>
      <div class="step-timer-actions">
        <button type="button" class="step-timer-action-btn primary" onclick="window.__cookingTimersUi.togglePause('${safeId}')">${isPaused ? '▶️ המשך' : '⏸️ השהה'}</button>
        <button type="button" class="step-timer-action-btn outline" onclick="window.__cookingTimersUi.reset('${safeId}')">איפוס לזמן המקורי</button>
      </div>
    </div>
  `;
}

export function syncRecipeStepTimerPanels(now = getNow()) {
  const recipeTab = document.getElementById('panel-recipe');
  const isRecipeTabActive = Boolean(recipeTab && recipeTab.classList.contains('active'));
  const panels = document.querySelectorAll('.step-timer-panel[data-step-timer-id]');
  if (panels.length === 0 && !isRecipeTabActive) return;

  const activeList = timersApi.getActiveTimers(now);
  let needsFullRecipeRender = false;
  const mountedIds = new Set();

  panels.forEach((panel) => {
    const id = panel.getAttribute('data-step-timer-id');
    if (id) mountedIds.add(id);
    const prevState = panel.getAttribute('data-step-timer-state');
    const timer = activeList.find((t) => t.id === id);
    if (!timer) {
      needsFullRecipeRender = true;
      return;
    }
    const snap = timersApi.getTimerSnapshot(timer, now);
    const nextState = snap.isFinished ? 'finished' : snap.status;
    if (nextState !== prevState) {
      needsFullRecipeRender = true;
      return;
    }
    const digitsEl = panel.querySelector('.step-timer-digits');
    if (digitsEl) {
      digitsEl.textContent = snap.isFinished ? snap.displayText : `⏱️ ${snap.displayText}`;
    }
    if (snap.isFinished) {
      const elapsedEl = panel.querySelector('.step-timer-elapsed');
      if (elapsedEl) {
        elapsedEl.textContent = snap.elapsedHebrewText;
      }
    } else {
      const toggleBtn = panel.querySelector('.step-timer-actions .step-timer-action-btn.primary');
      if (toggleBtn) {
        const expectedLabel = snap.status === 'paused' ? '▶️ המשך' : '⏸️ השהה';
        if (toggleBtn.textContent !== expectedLabel) {
          toggleBtn.textContent = expectedLabel;
        }
      }
    }
  });

  if (!needsFullRecipeRender && isRecipeTabActive && hostDeps && typeof hostDeps.getCurrentRecipe === 'function') {
    const recipe = hostDeps.getCurrentRecipe();
    if (recipe && Array.isArray(recipe.instructions)) {
      const recipeId = recipe.id ? String(recipe.id) : null;
      const recipeTitle = recipe.title ? String(recipe.title) : '';
      for (let i = 0; i < recipe.instructions.length; i += 1) {
        const timerId = timersApi.buildTimerId(recipeId, recipeTitle, i);
        if (activeList.some((t) => t.id === timerId) && !mountedIds.has(timerId)) {
          needsFullRecipeRender = true;
          break;
        }
      }
    }
  }

  if (needsFullRecipeRender && isRecipeTabActive && hostDeps && typeof hostDeps.renderRecipe === 'function') {
    hostDeps.renderRecipe();
  }
}

export function syncKitchenModalTimerCard(now = getNow()) {
  const modal = document.getElementById('kitchen-modal');
  if (!modal || modal.style.display !== 'flex') return;
  if (!hostDeps) return;

  const recipe = hostDeps.getCurrentRecipe();
  const stepIndex = hostDeps.getKitchenStepIndex();
  if (!recipe || !Array.isArray(recipe.instructions)) return;
  const step = recipe.instructions[stepIndex];
  if (!step) return;

  const timerId = timersApi.buildTimerId(recipe.id || null, recipe.title || '', stepIndex);
  const timer = timersApi.getActiveTimers(now).find((t) => t.id === timerId);

  const timerWrap = document.getElementById('kitchen-step-timer-wrap');
  const triggerWrap = document.getElementById('kitchen-step-timer-trigger-wrap');
  const activeCard = document.getElementById('kitchen-step-timer-active-card');
  const digitsEl = document.getElementById('kitchen-step-timer-digits');
  const btn = document.getElementById('kitchen-step-timer-btn');
  const nudgeRow = document.getElementById('kitchen-step-timer-nudge-row');
  const finishedRow = document.getElementById('kitchen-step-timer-finished-row');
  const elapsedEl = document.getElementById('kitchen-step-timer-elapsed');
  const resetBtn = document.getElementById('kitchen-step-timer-reset-btn');

  if (!timerWrap || !triggerWrap || !activeCard || !digitsEl || !btn) return;
  if (!timer) return;

  timerWrap.style.display = 'block';
  triggerWrap.style.display = 'none';
  activeCard.style.display = 'block';

  const snap = timersApi.getTimerSnapshot(timer, now);
  activeCard.classList.toggle('is-finished', snap.isFinished);

  if (snap.isFinished) {
    digitsEl.style.color = '#fca5a5';
    digitsEl.textContent = snap.displayText;
    if (elapsedEl) {
      elapsedEl.style.display = 'block';
      elapsedEl.textContent = snap.elapsedHebrewText;
    }
    if (nudgeRow) nudgeRow.style.display = 'none';
    if (finishedRow) finishedRow.style.display = 'flex';
    btn.style.display = 'none';
    if (resetBtn) resetBtn.textContent = 'איפוס לזמן המקורי';
  } else {
    digitsEl.style.color = '#ffffff';
    digitsEl.textContent = snap.displayText;
    if (elapsedEl) elapsedEl.style.display = 'none';
    if (nudgeRow) nudgeRow.style.display = 'flex';
    if (finishedRow) finishedRow.style.display = 'none';
    btn.style.display = 'inline-flex';
    if (resetBtn) resetBtn.textContent = 'איפוס לזמן המקורי';
    if (snap.status === 'paused') {
      btn.style.background = '#5E7259';
      btn.textContent = '▶️ המשך טיימר';
    } else {
      btn.style.background = '#f59e0b';
      btn.textContent = '⏸️ השהה';
    }
  }
}

export function openManualEditModal(timerId) {
  const timer = timersApi.getActiveTimers(getNow()).find((t) => t.id === timerId);
  if (!timer) return;
  const modal = document.getElementById('timer-manual-edit-modal');
  const input = document.getElementById('timer-manual-edit-input');
  const errEl = document.getElementById('timer-manual-edit-error');
  if (!modal || !input) return;

  const snap = timersApi.getTimerSnapshot(timer, getNow());
  editingTimerId = timerId;
  input.value = snap.isFinished ? '05:00' : snap.displayText;
  if (errEl) {
    errEl.style.display = 'none';
    errEl.textContent = '';
  }
  if (!isEditModalOpen) {
    window.__appNavStack?.push('timer-manual-edit-modal', () =>
      closeManualEditModal({ fromPopstate: true })
    );
  }
  isEditModalOpen = true;
  modal.style.display = 'flex';
  setTimeout(() => {
    input.focus();
    input.select();
  }, 40);
}

export function closeManualEditModal(opts = {}) {
  const modal = document.getElementById('timer-manual-edit-modal');
  if (!opts || !opts.fromPopstate) {
    window.__appNavStack?.remove('timer-manual-edit-modal');
  }
  isEditModalOpen = false;
  editingTimerId = null;
  if (modal) modal.style.display = 'none';
}

export function submitManualEditModal() {
  if (!editingTimerId) return;
  const input = document.getElementById('timer-manual-edit-input');
  const errEl = document.getElementById('timer-manual-edit-error');
  if (!input) return;

  const parsedSec = timersApi.parseManualMmSs(input.value);
  if (parsedSec === null) {
    if (errEl) {
      errEl.textContent = 'יש להזין זמן תקין בפורמט mm:ss או דקות שלמות (למשל 07:30 או 10)';
      errEl.style.display = 'block';
    }
    return;
  }

  const now = getNow();
  const updated = timersApi.setStepTimerRemaining(editingTimerId, parsedSec, now);
  if (updated) {
    knownStatuses.set(updated.id, updated.status);
    if (updated.status === 'finished') {
      handleTimerFinishedTransition(updated, now);
    } else {
      maybeStopAlertLoop(now);
      syncForegroundBannerVisibility(now);
    }
  }
  closeManualEditModal();
  tickCookingTimers(now);
  refreshLibraryBadges();
}

export function adjustTimerAction(timerId, deltaSec) {
  const now = getNow();
  const updated = timersApi.adjustStepTimer(timerId, deltaSec, now);
  if (!updated) return;
  knownStatuses.set(updated.id, updated.status);
  if (updated.status === 'finished') {
    handleTimerFinishedTransition(updated, now);
  } else {
    maybeStopAlertLoop(now);
    syncForegroundBannerVisibility(now);
  }
  tickCookingTimers(now);
  refreshLibraryBadges();
}

export function togglePauseResumeTimerAction(timerId) {
  const now = getNow();
  const current = timersApi.getActiveTimers(now).find((t) => t.id === timerId);
  if (!current) return;
  alertApi.unlockTimerAudio();
  const updated =
    current.status === 'paused'
      ? timersApi.resumeStepTimer(timerId, now)
      : timersApi.pauseStepTimer(timerId, now);
  if (updated) {
    knownStatuses.set(updated.id, updated.status);
  }
  tickCookingTimers(now);
  refreshLibraryBadges();
}

export function addFiveMinutesAction(timerId) {
  const now = getNow();
  alertApi.unlockTimerAudio();
  const updated = timersApi.addFiveMinutesToTimer(timerId, now);
  if (updated) {
    knownStatuses.set(updated.id, updated.status);
    backgroundFinishedIds.delete(updated.id);
  }
  maybeStopAlertLoop(now);
  syncForegroundBannerVisibility(now);
  tickCookingTimers(now);
  refreshLibraryBadges();
}

export function acknowledgeTimerAction(timerId) {
  const now = getNow();
  timersApi.acknowledgeStepTimer(timerId);
  knownStatuses.delete(timerId);
  backgroundFinishedIds.delete(timerId);
  maybeStopAlertLoop(now);
  syncForegroundBannerVisibility(now);
  tickCookingTimers(now);
  refreshLibraryBadges();
  if (hostDeps && typeof hostDeps.renderRecipe === 'function') {
    const recipeTab = document.getElementById('panel-recipe');
    if (recipeTab && recipeTab.classList.contains('active')) {
      hostDeps.renderRecipe();
    }
  }
  if (hostDeps && typeof hostDeps.updateKitchenStepDisplay === 'function' && hostDeps.isKitchenModalOpen()) {
    hostDeps.updateKitchenStepDisplay();
  }
}

export function resetTimerAction(timerId) {
  const now = getNow();
  const updated = timersApi.resetStepTimer(timerId);
  if (updated) {
    knownStatuses.set(updated.id, updated.status);
    backgroundFinishedIds.delete(updated.id);
  }
  maybeStopAlertLoop(now);
  syncForegroundBannerVisibility(now);
  tickCookingTimers(now);
  refreshLibraryBadges();
}

function handleTimerFinishedTransition(timer, now = getNow()) {
  const isVisible = typeof document !== 'undefined' && document.visibilityState === 'visible';
  if (!isVisible) {
    backgroundFinishedIds.add(timer.id);
  } else {
    showToastSafe(`הטיימר של ${timer.recipeTitle || 'המתכון'} הסתיים! ⏰`, 'info', '⏰');
  }

  alertApi.startRepeatingAlertLoop(() => hasUnacknowledgedFinished(getNow()));
  alertApi.sendTimerNotification(
    `⏰ ${timer.recipeTitle || 'טיימר הסתיים'}`,
    timer.stepLabel ? `${timer.stepLabel} הסתיים!` : 'הזמן הסתיים!'
  );
  refreshLibraryBadges();
}

export function tickCookingTimers(now = getNow()) {
  const rawTimers = timersApi.loadTimers(now);
  let changed = false;
  const settings = alertApi.loadTimerSettings();

  for (let i = 0; i < rawTimers.length; i += 1) {
    const t = rawTimers[i];
    const prevStatus = knownStatuses.get(t.id);

    if (t.status === 'finished' && !t.acknowledged) {
      if (prevStatus && prevStatus !== 'finished') {
        changed = true;
        handleTimerFinishedTransition(t, now);
      } else if (!prevStatus) {
        // First time seeing an already-finished unacknowledged timer (e.g. page reload or background finish)
        backgroundFinishedIds.add(t.id);
        alertApi.startRepeatingAlertLoop(() => hasUnacknowledgedFinished(getNow()));
      }

      if (settings.repeatReminderEnabled) {
        const lastRef = t.lastReminderAt || t.endTime || now;
        if (now - lastRef >= alertApi.REPEAT_REMINDER_MS) {
          t.lastReminderAt = now;
          changed = true;
          if (typeof document === 'undefined' || document.visibilityState === 'visible') {
            alertApi.playTimerAlertOnce();
          }
        }
      }
    }

    knownStatuses.set(t.id, t.status);
  }

  if (changed) {
    timersApi.saveTimers(rawTimers);
  }

  refreshAllTimerViews(now);
}

function handleVisibilityOrFocus() {
  const now = getNow();
  tickCookingTimers(now);
  const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
  if (!isVisible) return;

  const activeFinished = timersApi
    .getActiveTimers(now)
    .filter((t) => t.status === 'finished' && !t.acknowledged);

  if (activeFinished.length > 0 && backgroundFinishedIds.size > 0) {
    const target = activeFinished.find((t) => backgroundFinishedIds.has(t.id)) || activeFinished[0];
    showForegroundTimerBanner(target);
    backgroundFinishedIds.clear();
  }
}

export function syncTimerSettingsUI() {
  const settings = alertApi.loadTimerSettings();
  const enabledEl = document.getElementById('timer-sound-enabled-toggle');
  const typeEl = document.getElementById('timer-sound-type-select');
  const volEl = document.getElementById('timer-sound-volume-slider');
  const volLabelEl = document.getElementById('timer-sound-volume-label');

  if (enabledEl) enabledEl.checked = Boolean(settings.soundEnabled);
  if (typeEl) typeEl.value = settings.soundType || 'chime';
  if (volEl) volEl.value = String(settings.volume ?? 0.8);
  if (volLabelEl) volLabelEl.textContent = `${Math.round((settings.volume ?? 0.8) * 100)}%`;

  const notifStatusEl = document.getElementById('timer-notification-status');
  const notifToggleEl = document.getElementById('timer-notification-toggle');
  const notifHelpEl = document.getElementById('timer-notification-help');
  const notifIosHintEl = document.getElementById('timer-notification-ios-hint');

  const permState = alertApi.getNotificationPermissionState();
  const statusLabels = {
    granted: 'מופעל',
    denied: 'חסום',
    default: 'לא התבקש',
    unsupported: 'לא נתמך',
  };

  if (notifStatusEl) {
    notifStatusEl.textContent = statusLabels[permState] || 'לא נתמך';
  }
  if (notifToggleEl) {
    notifToggleEl.checked = permState === 'granted';
    notifToggleEl.disabled = permState === 'unsupported';
  }
  if (notifHelpEl) {
    if (permState === 'denied') {
      notifHelpEl.textContent =
        'ההתראות חסומות. באייפון: הגדרות ← ספר המתכונים (או Safari) ← עדכונים ← אפשר עדכונים.';
      notifHelpEl.style.display = 'block';
    } else {
      notifHelpEl.style.display = 'none';
    }
  }
  if (notifIosHintEl) {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const isIos = /iPad|iPhone|iPod/.test(ua);
    const isStandalone =
      (typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches) ||
      (typeof navigator !== 'undefined' && Boolean(navigator.standalone));
    if (isIos && !isStandalone) {
      notifIosHintEl.textContent =
        'באייפון: התראות פועלות רק כשהאפליקציה מותקנת למסך הבית (ואינן מובטחות כשהאפליקציה סגורה).';
      notifIosHintEl.style.display = 'block';
    } else {
      notifIosHintEl.style.display = 'none';
    }
  }
}

export async function handleNotificationToggleClick() {
  const permState = alertApi.getNotificationPermissionState();
  const notifToggleEl = document.getElementById('timer-notification-toggle');
  const notifHelpEl = document.getElementById('timer-notification-help');

  if (permState === 'default') {
    await alertApi.requestTimerNotificationPermission();
    syncTimerSettingsUI();
    return;
  }

  if (permState === 'denied') {
    if (notifToggleEl) notifToggleEl.checked = false;
    if (notifHelpEl) notifHelpEl.style.display = 'block';
    showToastSafe('ההתראות חסומות בהגדרות הדפדפן', 'warning', '🔕');
    syncTimerSettingsUI();
    return;
  }

  if (permState === 'granted') {
    if (notifToggleEl) notifToggleEl.checked = true;
    showToastSafe('התראות כבר מופעלות בדפדפן', 'info', '🔔');
    syncTimerSettingsUI();
    return;
  }

  syncTimerSettingsUI();
}

export function updateTimerSetting(partial) {
  const next = alertApi.saveTimerSettings(partial);
  syncTimerSettingsUI();
  return next;
}

export function testTimerSoundAction() {
  alertApi.unlockTimerAudio();
  const current = alertApi.loadTimerSettings();
  alertApi.playTimerAlertOnce({ ...current, soundEnabled: true });
}

export function initCookingTimersUi(deps) {
  hostDeps = deps || {};
  window.__cookingTimersApi = timersApi;
  window.__cookingTimersAlertApi = alertApi;
  window.__cookingTimersUi = {
    renderGlobalTimerBar,
    openGlobalTimerListModal,
    closeGlobalTimerListModal,
    showForegroundTimerBanner,
    hideForegroundTimerBanner,
    renderStepTimerPanelHtml,
    syncRecipeStepTimerPanels,
    syncKitchenModalTimerCard,
    openManualEdit: openManualEditModal,
    closeManualEdit: closeManualEditModal,
    submitManualEdit: submitManualEditModal,
    adjust: adjustTimerAction,
    togglePause: togglePauseResumeTimerAction,
    addFiveMinutes: addFiveMinutesAction,
    acknowledge: acknowledgeTimerAction,
    reset: resetTimerAction,
    syncTimerSettingsUI,
    updateTimerSetting,
    testTimerSound: testTimerSoundAction,
    toggleNotifications: handleNotificationToggleClick,
    tick: tickCookingTimers,
    markKnownStatus: (id, status) => knownStatuses.set(id, status),
  };

  if (!lifecycleBound) {
    lifecycleBound = true;
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
  }

  if (tickerId !== null) {
    clearInterval(tickerId);
  }

  // Initial seed of knownStatuses before first tick
  const initialTimers = timersApi.loadTimers(getNow());
  initialTimers.forEach((t) => {
    knownStatuses.set(t.id, t.status);
    if (t.status === 'finished' && !t.acknowledged) {
      backgroundFinishedIds.add(t.id);
    }
  });

  syncTimerSettingsUI();
  tickCookingTimers(getNow());

  // If page loaded with a finished unacknowledged timer, surface foreground banner
  const initialFinished = timersApi
    .getActiveTimers(getNow())
    .find((t) => t.status === 'finished' && !t.acknowledged);
  if (initialFinished) {
    showForegroundTimerBanner(initialFinished);
  }

  tickerId = setInterval(() => {
    tickCookingTimers(getNow());
  }, 1000);
}
