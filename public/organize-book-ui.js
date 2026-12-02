/**
 * Organize My Book ("סדר לי את הספר") Bulk Review & Confirmation UI.
 * Standalone ES module with zero network calls, delegated DOM events,
 * full RTL & dark-mode support, and single-pass rendering for 300+ recipes.
 */

const STYLE_ELEMENT_ID = 'organize-book-ui-styles';
const SKIP_VALUE = '__skip__';
const FALLBACK_GROUP_ICON = '🗂️';

/**
 * Escapes HTML special characters to prevent XSS in string-rendered markup.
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
 * Injects scoped RTL styles for the Organize Book view once into document.head.
 */
function injectStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .ob-root {
      direction: rtl;
      text-align: start;
      color: var(--text, #1f2937);
      background: var(--surface, #f8fafc);
      display: flex;
      flex-direction: column;
      min-height: 100%;
      width: 100%;
      max-width: 920px;
      margin-inline: auto;
      padding-block-start: 12px;
      padding-inline: 14px;
      gap: 12px;
      box-sizing: border-box;
      position: relative;
    }

    .ob-root *,
    .ob-root *::before,
    .ob-root *::after {
      box-sizing: border-box;
    }

    .ob-header {
      display: flex;
      flex-direction: column;
      gap: 10px;
      background: var(--surface-card, var(--surface, #ffffff));
      border: 1px solid var(--border, rgba(148, 163, 184, 0.3));
      border-radius: 16px;
      padding: 14px 16px;
    }

    .ob-header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .ob-back-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 44px;
      padding-inline: 14px;
      border-radius: 12px;
      border: 1px solid var(--border, rgba(148, 163, 184, 0.35));
      background: var(--surface, transparent);
      color: var(--text, inherit);
      font-family: inherit;
      font-size: 0.92rem;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease, transform 0.12s ease;
    }

    .ob-back-btn:hover {
      border-color: var(--primary, #e07a5f);
    }

    .ob-back-btn:active {
      transform: scale(0.98);
    }

    .ob-title {
      margin: 0;
      font-size: 1.3rem;
      font-weight: 700;
      line-height: 1.3;
      color: var(--text, inherit);
    }

    .ob-subtitle {
      margin: 0;
      font-size: 0.9rem;
      line-height: 1.45;
      color: var(--text-muted, #64748b);
    }

    .ob-filter-chip {
      display: inline-flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      padding: 4px 12px 4px 6px;
      border-radius: 12px;
      background: color-mix(in srgb, var(--primary, #e07a5f) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--primary, #e07a5f) 32%, var(--border, rgba(148, 163, 184, 0.3)));
      font-size: 0.86rem;
      color: var(--text, inherit);
      align-self: flex-start;
    }

    .ob-filter-clear-btn {
      min-height: 44px;
      padding-inline: 12px;
      border-radius: 10px;
      border: 1px solid var(--border, rgba(148, 163, 184, 0.35));
      background: var(--surface-card, var(--surface, #ffffff));
      color: var(--primary, #e07a5f);
      font-family: inherit;
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease;
    }

    .ob-filter-clear-btn:hover {
      border-color: var(--primary, #e07a5f);
    }

    .ob-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      background: var(--surface-card, var(--surface, #ffffff));
      border: 1px solid var(--border, rgba(148, 163, 184, 0.3));
      border-radius: 14px;
      padding: 8px 12px;
    }

    .ob-toolbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .ob-tool-btn {
      min-height: 44px;
      padding-inline: 14px;
      border-radius: 10px;
      border: 1px solid var(--border, rgba(148, 163, 184, 0.35));
      background: var(--surface, transparent);
      color: var(--text, inherit);
      font-family: inherit;
      font-size: 0.88rem;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease;
    }

    .ob-tool-btn:hover {
      border-color: var(--primary, #e07a5f);
    }

    .ob-counter {
      font-size: 0.88rem;
      font-weight: 600;
      color: var(--text-muted, #64748b);
      padding-inline: 4px;
    }

    .ob-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding-bottom: calc(130px + env(safe-area-inset-bottom, 0px));
    }

    .ob-row {
      display: grid;
      grid-template-columns: auto 48px minmax(0, 1fr);
      grid-template-areas:
        "check thumb info"
        "select select select";
      align-items: center;
      gap: 10px 12px;
      padding: 12px;
      border-radius: 14px;
      background: var(--surface-card, var(--surface, #ffffff));
      border: 1px solid var(--border, rgba(148, 163, 184, 0.3));
      transition: border-color 0.16s ease, background-color 0.16s ease, opacity 0.16s ease;
    }

    .ob-row.is-checked {
      border-color: color-mix(in srgb, var(--primary, #e07a5f) 55%, var(--border, rgba(148, 163, 184, 0.3)));
    }

    .ob-row.is-skipped {
      opacity: 0.72;
    }

    .ob-check-wrap {
      grid-area: check;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 44px;
      min-height: 44px;
      margin-inline: -6px;
      cursor: pointer;
      border-radius: 10px;
    }

    .ob-row-check {
      min-width: 22px;
      min-height: 22px;
      width: 22px;
      height: 22px;
      margin: 0;
      accent-color: var(--primary, #e07a5f);
      cursor: pointer;
    }

    .ob-thumb-wrap {
      grid-area: thumb;
      width: 48px;
      height: 48px;
      border-radius: 10px;
      overflow: hidden;
      background: var(--surface, rgba(148, 163, 184, 0.14));
      border: 1px solid var(--border, rgba(148, 163, 184, 0.2));
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .ob-thumb {
      width: 48px;
      height: 48px;
      object-fit: cover;
      display: block;
      border-radius: 10px;
    }

    .ob-thumb-fallback {
      font-size: 1.25rem;
      line-height: 1;
      opacity: 0.75;
    }

    .ob-info {
      grid-area: info;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .ob-recipe-title {
      font-size: 0.96rem;
      font-weight: 700;
      line-height: 1.3;
      color: var(--text, inherit);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }

    .ob-meta-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 0.8rem;
      line-height: 1.35;
      color: var(--text-muted, #64748b);
    }

    .ob-reason {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .ob-confidence {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 600;
      white-space: nowrap;
      border: 1px solid var(--border, rgba(148, 163, 184, 0.3));
      background: var(--surface, transparent);
      color: var(--text-muted, #64748b);
    }

    .ob-confidence.is-high {
      border-color: color-mix(in srgb, var(--primary, #e07a5f) 45%, var(--border, rgba(148, 163, 184, 0.3)));
      background: color-mix(in srgb, var(--primary, #e07a5f) 12%, transparent);
      color: var(--primary, #e07a5f);
    }

    .ob-select-wrap {
      grid-area: select;
      width: 100%;
    }

    .ob-group-select {
      width: 100%;
      min-height: 44px;
      padding: 8px 12px;
      border-radius: 10px;
      border: 1px solid var(--border, rgba(148, 163, 184, 0.35));
      background: var(--surface, #ffffff);
      color: var(--text, inherit);
      font-family: inherit;
      font-size: 0.9rem;
      font-weight: 500;
      cursor: pointer;
      transition: border-color 0.16s ease;
    }

    .ob-group-select:focus {
      outline: 2px solid color-mix(in srgb, var(--primary, #5E7259) 45%, transparent);
      outline-offset: 1px;
      border-color: var(--primary, #5E7259);
    }

    .ob-sticky-bar {
      position: sticky;
      bottom: calc(64px + env(safe-area-inset-bottom, 0px));
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 10px 12px;
      margin-top: auto;
      border-radius: 16px;
      background: color-mix(in srgb, var(--surface-card, var(--surface, #ffffff)) 94%, transparent);
      border: 1px solid var(--border, rgba(148, 163, 184, 0.35));
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
    }

    .ob-confirm-btn {
      width: 100%;
      min-height: 48px;
      padding: 10px 18px;
      border-radius: 12px;
      border: none;
      background: var(--primary, #5E7259);
      color: #ffffff;
      font-family: inherit;
      font-size: 0.98rem;
      font-weight: 700;
      cursor: pointer;
      transition: opacity 0.16s ease, transform 0.12s ease, filter 0.16s ease;
    }

    .ob-confirm-btn:hover:not(:disabled) {
      filter: brightness(1.05);
    }

    .ob-confirm-btn:active:not(:disabled) {
      transform: scale(0.99);
    }

    .ob-confirm-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .ob-empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 10px;
      padding: 36px 20px;
      border-radius: 16px;
      background: var(--surface-card, var(--surface, #ffffff));
      border: 1px solid var(--border, rgba(148, 163, 184, 0.3));
    }

    .ob-empty-title {
      margin: 0;
      font-size: 1.2rem;
      font-weight: 700;
      color: var(--text, inherit);
    }

    .ob-empty-desc {
      margin: 0;
      font-size: 0.92rem;
      line-height: 1.5;
      color: var(--text-muted, #64748b);
      max-width: 38ch;
    }

    .ob-empty-btn {
      margin-top: 6px;
      min-height: 44px;
      padding-inline: 20px;
      border-radius: 12px;
      border: none;
      background: var(--primary, #5E7259);
      color: #ffffff;
      font-family: inherit;
      font-size: 0.94rem;
      font-weight: 600;
      cursor: pointer;
    }

    @media (min-width: 720px) {
      .ob-root {
        padding-inline: 24px;
        padding-block-start: 18px;
      }

      .ob-row {
        grid-template-columns: auto 48px minmax(0, 1fr) minmax(190px, 240px);
        grid-template-areas: "check thumb info select";
        gap: 12px 14px;
        padding: 12px 16px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .ob-root *,
      .ob-root *::before,
      .ob-root *::after {
        transition: none !important;
        animation: none !important;
      }
    }
  `;

  document.head.appendChild(style);
}

/**
 * Normalizes a group ID to a stable string key.
 * @param {unknown} id
 * @returns {string}
 */
function toKey(id) {
  return id === null || id === undefined ? '' : String(id);
}

/**
 * Safely calls a hook function and returns a fallback value on error.
 * @template T
 * @param {unknown} fn
 * @param {T} fallback
 * @param {...unknown} args
 * @returns {T}
 */
function safeCall(fn, fallback, ...args) {
  if (typeof fn !== 'function') return fallback;
  try {
    const result = fn(...args);
    return result === undefined ? fallback : result;
  } catch {
    return fallback;
  }
}

/**
 * Mounts the "Organize My Book" bulk review screen into the given container element.
 *
 * @param {HTMLElement} containerEl
 * @param {{
 *   getPlan?: (filterRecipeIds: string[] | null) => Array<{
 *     recipe: Record<string, any>,
 *     suggestion: Record<string, any> | null,
 *     allSuggestions?: Array<Record<string, any>>,
 *     preChecked?: boolean
 *   }>,
 *   getUserGroups?: () => Array<{ id: string | number, name: string, icon?: string }>,
 *   resolveImage?: (recipe: Record<string, any>) => string,
 *   onApplyBatch?: (assignments: Array<{ recipeId: string | number, groupId: string | number }>) => Promise<void> | void,
 *   onBack?: () => void
 * }} hooks
 * @returns {{
 *   open: (options?: { filterRecipeIds?: string[] | null }) => void,
 *   refresh: () => void,
 *   getCheckedCount: () => number
 * }}
 */
export function mountOrganizeBook(containerEl, hooks = {}) {
  if (!containerEl) {
    return {
      open() {},
      refresh() {},
      getCheckedCount() {
        return 0;
      }
    };
  }

  injectStyles();

  /** @type {string[] | null} */
  let activeFilterIds = null;

  /** @type {Array<{ recipeKey: string, recipeId: any, recipe: any, suggestion: any, allSuggestions: any[], preChecked: boolean, defaultGroupKey: string }>} */
  let currentRows = [];

  /** @type {Map<string, { checked: boolean, groupKey: string }>} */
  let rowStates = new Map();

  /** @type {Array<{ key: string, rawId: any, name: string, icon: string }>} */
  let currentGroups = [];

  /** @type {Map<string, any>} */
  let groupRawIdMap = new Map();

  let isApplying = false;

  // Root wrapper owned by this mounted instance
  const rootEl = document.createElement('section');
  rootEl.className = 'ob-root';
  rootEl.setAttribute('dir', 'rtl');
  rootEl.setAttribute('aria-label', 'סדר לי את הספר');

  containerEl.innerHTML = '';
  containerEl.appendChild(rootEl);

  /**
   * Computes the number of currently checked rows with a valid non-skip group.
   * @returns {number}
   */
  function getCheckedCount() {
    let count = 0;
    for (const row of currentRows) {
      const state = rowStates.get(row.recipeKey);
      if (state && state.checked && state.groupKey && state.groupKey !== SKIP_VALUE) {
        count += 1;
      }
    }
    return count;
  }

  /**
   * Updates only the summary counter and sticky confirm button state in place.
   */
  function syncSummaryAndConfirm() {
    const checkedCount = getCheckedCount();
    const totalCount = currentRows.length;

    const counterEl = rootEl.querySelector('.ob-counter');
    if (counterEl) {
      counterEl.textContent = `נבחרו ${checkedCount} מתוך ${totalCount}`;
    }

    const confirmBtn = rootEl.querySelector('#ob-confirm-btn');
    if (confirmBtn) {
      if (isApplying) {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'מעדכן...';
      } else if (checkedCount > 0) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = `אשר ${checkedCount} שינויים`;
      } else {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'בחרו מתכונים לאישור';
      }
    }
  }

  /**
   * Builds the `<option>` HTML for a row's group dropdown.
   * @param {string} selectedKey
   * @returns {string}
   */
  function buildSelectOptionsHtml(selectedKey) {
    const parts = new Array(currentGroups.length + 1);
    for (let i = 0; i < currentGroups.length; i += 1) {
      const group = currentGroups[i];
      const isSelected = group.key === selectedKey ? ' selected' : '';
      const label = `${group.icon || FALLBACK_GROUP_ICON} ${group.name}`;
      parts[i] = `<option value="${escapeHtml(group.key)}"${isSelected}>${escapeHtml(label)}</option>`;
    }
    const skipSelected = selectedKey === SKIP_VALUE ? ' selected' : '';
    parts[currentGroups.length] = `<option value="${SKIP_VALUE}"${skipSelected}>דלג</option>`;
    return parts.join('');
  }

  /**
   * Renders the full view in a single innerHTML pass for fast 300+ row rendering.
   */
  function render() {
    const hasFilter = Array.isArray(activeFilterIds) && activeFilterIds.length > 0;
    const totalCount = currentRows.length;
    const checkedCount = getCheckedCount();

    const filterChipHtml = hasFilter
      ? `<div class="ob-filter-chip" role="status">
           <span>מציג רק מתכונים חדשים</span>
           <button type="button" class="ob-filter-clear-btn" data-action="clear-filter">הצג הכל</button>
         </div>`
      : '';

    const headerHtml = `
      <header class="ob-header">
        <div class="ob-header-top">
          <button type="button" class="ob-back-btn" data-action="back" aria-label="חזרה לספר המתכונים">→ חזרה למתכונים</button>
        </div>
        <h2 class="ob-title">✨ סדר לי את הספר</h2>
        <p class="ob-subtitle">בדקו את ההצעות ואשרו בלחיצה אחת — שום דבר לא זז בלי האישור שלכם</p>
        ${filterChipHtml}
      </header>
    `;

    if (totalCount === 0) {
      rootEl.innerHTML = `
        ${headerHtml}
        <div class="ob-empty" role="status">
          <h3 class="ob-empty-title">🎉 הספר שלך כבר מסודר!</h3>
          <p class="ob-empty-desc">אין כרגע מתכונים לא משויכים עם הצעות לסידור.</p>
          <button type="button" class="ob-empty-btn" data-action="back">חזרה למתכונים</button>
        </div>
      `;
      return;
    }

    const toolbarHtml = `
      <div class="ob-toolbar">
        <div class="ob-toolbar-actions">
          <button type="button" id="ob-select-all-btn" class="ob-tool-btn" data-action="select-all">בחר הכל</button>
          <button type="button" id="ob-clear-all-btn" class="ob-tool-btn" data-action="clear-all">נקה הכל</button>
        </div>
        <span class="ob-counter" aria-live="polite">נבחרו ${checkedCount} מתוך ${totalCount}</span>
      </div>
    `;

    const rowsHtmlParts = new Array(totalCount);
    for (let i = 0; i < totalCount; i += 1) {
      const row = currentRows[i];
      const state = rowStates.get(row.recipeKey) || { checked: false, groupKey: row.defaultGroupKey };
      const titleText = String(row.recipe?.title || 'מתכון ללא שם');
      const escapedTitle = escapeHtml(titleText);
      const escapedKey = escapeHtml(row.recipeKey);
      const reasonText = String(row.suggestion?.reason || '').trim();
      const isHighConfidence = row.preChecked === true || row.suggestion?.confidence === 'high';
      const confidenceLabel = isHighConfidence ? 'התאמה גבוהה' : 'הצעה';
      const confidenceClass = isHighConfidence ? 'ob-confidence is-high' : 'ob-confidence';

      const imgSrc = String(safeCall(hooks.resolveImage, '', row.recipe) || '').trim();
      const thumbHtml = imgSrc
        ? `<img class="ob-thumb" src="${escapeHtml(imgSrc)}" alt="" width="48" height="48" loading="lazy" decoding="async">`
        : `<span class="ob-thumb-fallback" aria-hidden="true">🍽️</span>`;

      const rowClasses = [
        'ob-row',
        state.checked ? 'is-checked' : '',
        state.groupKey === SKIP_VALUE ? 'is-skipped' : ''
      ].filter(Boolean).join(' ');

      const checkedAttr = state.checked ? ' checked' : '';
      const reasonHtml = reasonText
        ? `<span class="ob-reason">${escapeHtml(reasonText)}</span>`
        : '';

      rowsHtmlParts[i] = `
        <div class="${rowClasses}" data-recipe-key="${escapedKey}">
          <label class="ob-check-wrap">
            <input
              type="checkbox"
              class="ob-row-check"
              data-recipe-key="${escapedKey}"
              aria-label="בחר ${escapedTitle}"${checkedAttr}
            >
          </label>
          <div class="ob-thumb-wrap">${thumbHtml}</div>
          <div class="ob-info">
            <div class="ob-recipe-title"><bdi>${escapedTitle}</bdi></div>
            <div class="ob-meta-row">
              <span class="${confidenceClass}">${confidenceLabel}</span>
              ${reasonHtml}
            </div>
          </div>
          <div class="ob-select-wrap">
            <select
              class="ob-group-select"
              data-recipe-key="${escapedKey}"
              aria-label="בחירת קבוצה עבור ${escapedTitle}"
            >${buildSelectOptionsHtml(state.groupKey)}</select>
          </div>
        </div>
      `;
    }

    const confirmDisabled = isApplying || checkedCount === 0 ? ' disabled' : '';
    const confirmText = isApplying
      ? 'מעדכן...'
      : (checkedCount > 0 ? `אשר ${checkedCount} שינויים` : 'בחרו מתכונים לאישור');

    const stickyBarHtml = `
      <div class="ob-sticky-bar">
        <button type="button" id="ob-confirm-btn" class="ob-confirm-btn" data-action="confirm"${confirmDisabled}>${confirmText}</button>
      </div>
    `;

    rootEl.innerHTML = `
      ${headerHtml}
      ${toolbarHtml}
      <div class="ob-list" role="list">${rowsHtmlParts.join('')}</div>
      ${stickyBarHtml}
    `;
  }

  /**
   * Reloads groups and suggestions from hooks and resets per-row UI state.
   */
  function refresh() {
    const rawGroups = safeCall(hooks.getUserGroups, []);
    const safeGroups = Array.isArray(rawGroups) ? rawGroups : [];

    currentGroups = [];
    groupRawIdMap = new Map();
    for (const g of safeGroups) {
      if (!g || typeof g !== 'object') continue;
      const key = toKey(g.id);
      if (!key || groupRawIdMap.has(key)) continue;
      groupRawIdMap.set(key, g.id);
      currentGroups.push({
        key,
        rawId: g.id,
        name: String(g.name || ''),
        icon: String(g.icon || FALLBACK_GROUP_ICON)
      });
    }

    const rawPlan = safeCall(hooks.getPlan, [], activeFilterIds);
    const safePlan = Array.isArray(rawPlan) ? rawPlan : [];

    currentRows = [];
    rowStates = new Map();
    const seenRecipes = new Set();

    for (const item of safePlan) {
      if (!item || !item.recipe) continue;
      const recipeKey = toKey(item.recipe.id);
      if (!recipeKey || seenRecipes.has(recipeKey)) continue;
      seenRecipes.add(recipeKey);

      const suggestedKey = toKey(item.suggestion?.groupId);
      let defaultGroupKey = SKIP_VALUE;
      if (suggestedKey && groupRawIdMap.has(suggestedKey)) {
        defaultGroupKey = suggestedKey;
      } else if (Array.isArray(item.allSuggestions)) {
        const fallbackSuggestion = item.allSuggestions.find((s) => groupRawIdMap.has(toKey(s?.groupId)));
        if (fallbackSuggestion) {
          defaultGroupKey = toKey(fallbackSuggestion.groupId);
        }
      }

      const preChecked = item.preChecked === true;
      const initialChecked = preChecked && defaultGroupKey !== SKIP_VALUE;

      currentRows.push({
        recipeKey,
        recipeId: item.recipe.id,
        recipe: item.recipe,
        suggestion: item.suggestion || null,
        allSuggestions: Array.isArray(item.allSuggestions) ? item.allSuggestions : [],
        preChecked,
        defaultGroupKey
      });

      rowStates.set(recipeKey, {
        checked: initialChecked,
        groupKey: defaultGroupKey
      });
    }

    render();
  }

  /**
   * Opens the Organize Book screen with optional recipe ID filtering.
   * @param {{ filterRecipeIds?: string[] | null }} [options]
   */
  function open(options = {}) {
    if (options && Array.isArray(options.filterRecipeIds) && options.filterRecipeIds.length > 0) {
      activeFilterIds = options.filterRecipeIds.map((id) => toKey(id)).filter(Boolean);
      if (activeFilterIds.length === 0) {
        activeFilterIds = null;
      }
    } else {
      activeFilterIds = null;
    }

    isApplying = false;
    refresh();

    if (typeof containerEl.scrollTop === 'number') {
      containerEl.scrollTop = 0;
    }
  }

  /**
   * Applies bulk selection or deselection across all rows without rebuilding the DOM.
   * @param {boolean} shouldCheck
   */
  function setAllChecked(shouldCheck) {
    for (const row of currentRows) {
      const state = rowStates.get(row.recipeKey);
      if (!state) continue;

      if (shouldCheck) {
        if (state.groupKey === SKIP_VALUE && row.defaultGroupKey !== SKIP_VALUE) {
          state.groupKey = row.defaultGroupKey;
        }
        state.checked = state.groupKey !== SKIP_VALUE;
      } else {
        state.checked = false;
      }
    }

    const rowEls = rootEl.querySelectorAll('.ob-row');
    for (let i = 0; i < rowEls.length; i += 1) {
      const rowEl = rowEls[i];
      const key = rowEl.getAttribute('data-recipe-key') || '';
      const state = rowStates.get(key);
      if (!state) continue;

      const checkEl = rowEl.querySelector('.ob-row-check');
      const selectEl = rowEl.querySelector('.ob-group-select');
      if (checkEl) checkEl.checked = state.checked;
      if (selectEl && selectEl.value !== state.groupKey) selectEl.value = state.groupKey;
      rowEl.classList.toggle('is-checked', state.checked);
      rowEl.classList.toggle('is-skipped', state.groupKey === SKIP_VALUE);
    }

    syncSummaryAndConfirm();
  }

  /**
   * Executes batch confirmation once for all checked non-skip rows, then refreshes.
   */
  async function handleConfirm() {
    if (isApplying) return;

    const assignments = [];
    for (const row of currentRows) {
      const state = rowStates.get(row.recipeKey);
      if (!state || !state.checked || !state.groupKey || state.groupKey === SKIP_VALUE) {
        continue;
      }
      const resolvedGroupId = groupRawIdMap.has(state.groupKey)
        ? groupRawIdMap.get(state.groupKey)
        : state.groupKey;
      assignments.push({
        recipeId: row.recipeId,
        groupId: resolvedGroupId
      });
    }

    if (assignments.length === 0) return;

    isApplying = true;
    syncSummaryAndConfirm();

    try {
      if (typeof hooks.onApplyBatch === 'function') {
        await hooks.onApplyBatch(assignments);
      }
    } finally {
      isApplying = false;
      refresh();
    }
  }

  // Single delegated click listener for header, toolbar, empty state, and confirm bar
  rootEl.addEventListener('click', (event) => {
    const target = event.target instanceof Element
      ? event.target.closest('[data-action]')
      : null;
    if (!target) return;

    const action = target.getAttribute('data-action');
    if (action === 'back') {
      safeCall(hooks.onBack, undefined);
    } else if (action === 'clear-filter') {
      activeFilterIds = null;
      refresh();
    } else if (action === 'select-all') {
      setAllChecked(true);
    } else if (action === 'clear-all') {
      setAllChecked(false);
    } else if (action === 'confirm') {
      handleConfirm();
    }
  });

  // Single delegated change listener for all row checkboxes and group dropdowns
  rootEl.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const recipeKey = target.getAttribute('data-recipe-key');
    if (!recipeKey) return;

    const state = rowStates.get(recipeKey);
    if (!state) return;

    const rowEl = target.closest('.ob-row');

    if (target.classList.contains('ob-row-check')) {
      const isChecked = Boolean(/** @type {HTMLInputElement} */ (target).checked);
      if (isChecked && state.groupKey === SKIP_VALUE) {
        const rowMeta = currentRows.find((r) => r.recipeKey === recipeKey);
        if (rowMeta && rowMeta.defaultGroupKey !== SKIP_VALUE) {
          state.groupKey = rowMeta.defaultGroupKey;
          const selectEl = rowEl ? rowEl.querySelector('.ob-group-select') : null;
          if (selectEl) selectEl.value = state.groupKey;
        }
      }
      state.checked = isChecked && state.groupKey !== SKIP_VALUE;
      if (/** @type {HTMLInputElement} */ (target).checked !== state.checked) {
        /** @type {HTMLInputElement} */ (target).checked = state.checked;
      }
      if (rowEl) {
        rowEl.classList.toggle('is-checked', state.checked);
        rowEl.classList.toggle('is-skipped', state.groupKey === SKIP_VALUE);
      }
      syncSummaryAndConfirm();
      return;
    }

    if (target.classList.contains('ob-group-select')) {
      const nextGroupKey = String(/** @type {HTMLSelectElement} */ (target).value || SKIP_VALUE);
      state.groupKey = nextGroupKey;
      state.checked = nextGroupKey !== SKIP_VALUE;

      if (rowEl) {
        const checkEl = rowEl.querySelector('.ob-row-check');
        if (checkEl) checkEl.checked = state.checked;
        rowEl.classList.toggle('is-checked', state.checked);
        rowEl.classList.toggle('is-skipped', state.groupKey === SKIP_VALUE);
      }
      syncSummaryAndConfirm();
    }
  });

  // Fallback for broken thumbnail images without attaching per-image listeners
  rootEl.addEventListener('error', (event) => {
    const target = event.target;
    if (!(target instanceof Element) || !target.classList.contains('ob-thumb')) return;
    const wrap = target.parentElement;
    if (wrap) {
      wrap.innerHTML = '<span class="ob-thumb-fallback" aria-hidden="true">🍽️</span>';
    }
  }, true);

  return {
    open,
    refresh,
    getCheckedCount
  };
}
