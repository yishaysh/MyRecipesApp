/**
 * Recipe Ratings UI Module (v2.5.0)
 * Standalone ES module providing:
 * - Bayesian sort score calculation for Discover ("הכי מדורגים")
 * - Compact rating badge for Discover & shared recipe cards
 * - Accessible, RTL-native star rating widget with half-star average display,
 *   optimistic UI updates, error rollback, and dark/light theme support.
 */

export const MIN_RATERS_FOR_COUNT = 10;

const STYLE_ELEMENT_ID = 'recipe-ratings-ui-styles';
const BAYESIAN_PRIOR_MEAN = 3.8;
const HIDDEN_COUNT_EFFECTIVE_WEIGHT = 1;

let widgetInstanceCounter = 0;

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
 * Normalizes a rating summary object or a parent object containing ratingSummary/rating.
 * @param {object|null|undefined} input
 * @returns {object|null}
 */
function normalizeSummary(input) {
  if (!input || typeof input !== 'object') return null;
  let s = input;
  if ('ratingSummary' in input && input.ratingSummary && typeof input.ratingSummary === 'object') {
    s = input.ratingSummary;
  } else if ('rating' in input && input.rating && typeof input.rating === 'object') {
    s = input.rating;
  }
  const resolvedUserRating = s.userRating != null ? s.userRating : (s.myRating != null ? s.myRating : null);
  if (resolvedUserRating !== s.userRating || resolvedUserRating !== s.myRating) {
    return { ...s, userRating: resolvedUserRating, myRating: resolvedUserRating };
  }
  return s;
}

/**
 * Determines whether the rater count is allowed to be shown (>= MIN_RATERS_FOR_COUNT).
 * @param {object|null|undefined} summary
 * @returns {boolean}
 */
function canShowRaterCount(summary) {
  return Boolean(
    summary &&
    summary.hasEnoughRaters === true &&
    typeof summary.count === 'number' &&
    Number.isFinite(summary.count) &&
    summary.count >= MIN_RATERS_FOR_COUNT
  );
}

/**
 * Formats an average star score to one decimal place (e.g. 4.3).
 * @param {number} avg
 * @returns {string}
 */
function formatAverage(avg) {
  const clamped = Math.max(0, Math.min(5, Number(avg)));
  return clamped.toFixed(1);
}

/**
 * Formats Hebrew user rating label for 1..5 stars.
 * @param {number} stars
 * @returns {string}
 */
function formatUserStarsLabel(stars) {
  const n = Math.round(Number(stars));
  if (n === 1) return 'הדירוג שלך: כוכב 1';
  return `הדירוג שלך: ${n} כוכבים`;
}

/**
 * Formats Hebrew aria-label for an individual star radio option (1..5).
 * @param {number} stars
 * @returns {string}
 */
function formatStarAriaLabel(stars) {
  if (stars === 1) return 'כוכב 1 מתוך 5';
  return `${stars} כוכבים מתוך 5`;
}

/**
 * Injects scoped light/dark theme-aware CSS for rating badges and widgets once into document.head.
 */
export function injectRecipeRatingsStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .rr-card-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      direction: rtl;
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--surface-card, #f8fafc);
      border: 1px solid var(--border, #e2e8f0);
      color: var(--text, #0f172a);
      font-size: 0.76rem;
      font-weight: 700;
      line-height: 1.3;
      white-space: nowrap;
      vertical-align: middle;
    }

    body.dark-theme .rr-card-badge,
    html.dark-theme .rr-card-badge {
      background: var(--surface-card, #1e293b);
      border-color: var(--border, #334155);
      color: var(--text, #f8fafc);
    }

    .rr-card-badge-star {
      color: #f59e0b;
      font-size: 0.85em;
      line-height: 1;
      flex-shrink: 0;
    }

    body.dark-theme .rr-card-badge-star,
    html.dark-theme .rr-card-badge-star {
      color: #fbbf24;
    }

    .rr-card-badge-num {
      direction: ltr;
      unicode-bidi: isolate;
      font-variant-numeric: tabular-nums;
    }

    .rr-card-badge-count {
      direction: ltr;
      unicode-bidi: isolate;
      color: var(--text-muted, #64748b);
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    .rr-widget {
      direction: rtl;
      text-align: start;
      background: var(--surface, #ffffff);
      border: 1px solid var(--border, #e2e8f0);
      border-radius: 14px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      color: var(--text, #0f172a);
      box-sizing: border-box;
    }

    body.dark-theme .rr-widget,
    html.dark-theme .rr-widget {
      background: var(--surface, #0f172a);
      border-color: var(--border, #334155);
      color: var(--text, #f8fafc);
    }

    .rr-widget *,
    .rr-widget *::before,
    .rr-widget *::after {
      box-sizing: border-box;
    }

    .rr-summary-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .rr-average-group {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .rr-avg-stars {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      direction: rtl;
    }

    .rr-avg-star-svg {
      width: 18px;
      height: 18px;
      display: block;
      flex-shrink: 0;
    }

    .rr-avg-score {
      direction: ltr;
      unicode-bidi: isolate;
      font-size: 0.96rem;
      font-weight: 800;
      color: var(--text, #0f172a);
      font-variant-numeric: tabular-nums;
    }

    .rr-avg-count {
      direction: ltr;
      unicode-bidi: isolate;
      font-size: 0.84rem;
      font-weight: 600;
      color: var(--text-muted, #64748b);
      font-variant-numeric: tabular-nums;
    }

    .rr-owner-note {
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--text-muted, #64748b);
    }

    .rr-interactive-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    .rr-radiogroup {
      display: inline-flex;
      align-items: center;
      direction: rtl;
      gap: 2px;
    }

    .rr-star-btn {
      appearance: none;
      -webkit-appearance: none;
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      min-width: 44px;
      min-height: 44px;
      width: 44px;
      height: 44px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      color: var(--border, #cbd5e1);
      transition: transform 120ms ease, color 120ms ease, background-color 120ms ease;
    }

    .rr-star-btn:hover {
      background: var(--surface-card, #f8fafc);
    }

    .rr-star-btn:active {
      transform: scale(0.94);
    }

    .rr-star-btn:focus-visible {
      outline: 2px solid var(--primary, #064e3b);
      outline-offset: 2px;
    }

    .rr-star-btn.is-active,
    .rr-star-btn.is-hover {
      color: #f59e0b;
    }

    body.dark-theme .rr-star-btn.is-active,
    html.dark-theme .rr-star-btn.is-active,
    body.dark-theme .rr-star-btn.is-hover,
    html.dark-theme .rr-star-btn.is-hover {
      color: #fbbf24;
    }

    .rr-star-btn[disabled] {
      cursor: default;
      opacity: 0.7;
    }

    .rr-star-btn-svg {
      width: 28px;
      height: 28px;
      display: block;
      pointer-events: none;
    }

    .rr-meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      min-height: 22px;
    }

    .rr-status-text {
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--text-muted, #64748b);
    }

    .rr-status-text.is-own {
      color: var(--primary, #064e3b);
      font-weight: 700;
    }

    .rr-remove-btn {
      appearance: none;
      -webkit-appearance: none;
      background: transparent;
      border: 1px solid var(--border, #e2e8f0);
      border-radius: 8px;
      padding: 4px 10px;
      min-height: 30px;
      font-family: inherit;
      font-size: 0.76rem;
      font-weight: 600;
      color: var(--text-muted, #64748b);
      cursor: pointer;
      transition: color 120ms ease, border-color 120ms ease, background-color 120ms ease;
    }

    .rr-remove-btn:hover {
      color: var(--text, #0f172a);
      border-color: var(--text-muted, #64748b);
      background: var(--surface-card, #f8fafc);
    }

    .rr-remove-btn:focus-visible {
      outline: 2px solid var(--primary, #064e3b);
      outline-offset: 2px;
    }

    .rr-remove-btn[disabled] {
      opacity: 0.6;
      cursor: default;
    }

    @media (prefers-reduced-motion: reduce) {
      .rr-star-btn,
      .rr-remove-btn {
        transition: none;
      }
      .rr-star-btn:active {
        transform: none;
      }
    }
  `;
  document.head.appendChild(style);
}

/**
 * Computes a Bayesian weighted sort score for Discover ("הכי מדורגים") ordering.
 * Unrated, missing, or ineligible items return -1 so they strictly sort after rated items.
 *
 * @param {object|null|undefined} rating
 * @returns {number}
 */
export function computeBayesianSortScore(rating) {
  const r = normalizeSummary(rating);
  if (!r || r.eligible === false) return -1;

  const avg = Number(r.average);
  if (!r.hasRatings || r.average == null || !Number.isFinite(avg) || avg <= 0) {
    return -1;
  }

  if (typeof r.bayesianScore === 'number' && Number.isFinite(r.bayesianScore) && r.bayesianScore > 0) {
    return r.bayesianScore;
  }

  const clampedAvg = Math.max(1, Math.min(5, avg));
  const v =
    typeof r.count === 'number' && Number.isFinite(r.count) && r.count > 0
      ? r.count
      : HIDDEN_COUNT_EFFECTIVE_WEIGHT;
  const m = MIN_RATERS_FOR_COUNT;
  const c = BAYESIAN_PRIOR_MEAN;

  return (v / (v + m)) * clampedAvg + (m / (v + m)) * c;
}

/**
 * Renders a compact HTML rating badge for Discover and shared recipe cards.
 * Returns empty string for private/ineligible recipes or recipes with 0 ratings.
 * Shows both average and rater count (N) whenever count > 0.
 *
 * @param {object|null|undefined} ratingSummary
 * @returns {string}
 */
export function renderCardRatingBadge(ratingSummary) {
  const s = normalizeSummary(ratingSummary);
  if (!s || !s.eligible) return '';
  if (!s.hasRatings || s.average == null) return '';

  const avg = Number(s.average);
  if (!Number.isFinite(avg) || avg <= 0) return '';

  if (typeof document !== 'undefined') {
    injectRecipeRatingsStyles();
  }

  const formattedAvg = formatAverage(avg);
  const rawCount = Number(s.count);
  const showCount = Number.isFinite(rawCount) && rawCount > 0;
  const countVal = showCount ? Math.trunc(rawCount) : null;

  const ariaLabel = showCount
    ? `דירוג ${formattedAvg} מתוך 5, ${countVal} מדרגים`
    : `דירוג ${formattedAvg} מתוך 5`;

  const countHtml = showCount
    ? `<span class="rr-card-badge-count" dir="ltr">(${escapeHtml(countVal)})</span>`
    : '';

  return `<span class="rr-card-badge" aria-label="${escapeHtml(ariaLabel)}"><span class="rr-card-badge-star" aria-hidden="true">★</span><span class="rr-card-badge-num" dir="ltr">${escapeHtml(formattedAvg)}</span>${countHtml}</span>`;
}

/**
 * Renders an RTL-oriented 5-star SVG average display supporting half-star precision.
 * @param {number} average
 * @param {string} gradPrefix
 * @returns {string}
 */
function renderAverageHalfStarsSvg(average, gradPrefix) {
  const roundedHalf = Math.round(Math.max(0, Math.min(5, average)) * 2) / 2;
  const starPath =
    'M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z';

  let html = '<span class="rr-avg-stars" aria-hidden="true">';
  for (let i = 1; i <= 5; i++) {
    const isFull = roundedHalf >= i;
    const isHalf = !isFull && roundedHalf >= i - 0.5;
    if (isFull) {
      html += `<svg class="rr-avg-star-svg" viewBox="0 0 24 24"><path d="${starPath}" fill="#f59e0b" stroke="#f59e0b" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
    } else if (isHalf) {
      const gid = `${gradPrefix}-half-${i}`;
      // RTL fill: fill right half (x1="100%" -> x2="0%") to match RTL star order.
      html += `<svg class="rr-avg-star-svg" viewBox="0 0 24 24"><defs><linearGradient id="${gid}" x1="100%" y1="0%" x2="0%" y2="0%"><stop offset="50%" stop-color="#f59e0b"/><stop offset="50%" stop-color="transparent"/></linearGradient></defs><path d="${starPath}" fill="url(#${gid})" stroke="#f59e0b" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    } else {
      html += `<svg class="rr-avg-star-svg" viewBox="0 0 24 24"><path d="${starPath}" fill="none" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    }
  }
  html += '</span>';
  return html;
}

/**
 * Renders a whole interactive star SVG icon.
 * @param {boolean} filled
 * @returns {string}
 */
function renderInteractiveStarSvg(filled) {
  const starPath =
    'M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z';
  return `<svg class="rr-star-btn-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="${starPath}" fill="${
    filled ? 'currentColor' : 'none'
  }" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;
}

/**
 * Mounts an accessible, RTL-native star rating widget inside containerEl.
 *
 * @param {HTMLElement} containerEl
 * @param {object} opts
 * @param {string} opts.recipeId
 * @param {object|null|undefined} opts.ratingSummary
 * @param {boolean} opts.isLoggedIn
 * @param {boolean} opts.isOwner
 * @param {(stars: number) => Promise<object|null|undefined>} [opts.onRate]
 * @param {() => Promise<object|null|undefined>} [opts.onRemove]
 * @param {() => void} [opts.onPromptLogin]
 * @param {(msg: string, type?: string) => void} [opts.onToast]
 * @returns {{ update: (nextSummary: object, nextOpts?: object) => void, destroy: () => void }}
 */
export function mountRecipeRatingWidget(containerEl, opts = {}) {
  if (!containerEl || typeof containerEl !== 'object') {
    return { update() {}, destroy() {} };
  }

  injectRecipeRatingsStyles();

  const gradPrefix = `rr-grad-${++widgetInstanceCounter}`;

  let state = {
    recipeId: opts.recipeId ?? '',
    summary: normalizeSummary(opts.ratingSummary),
    isLoggedIn: Boolean(opts.isLoggedIn),
    isOwner: Boolean(opts.isOwner),
    onRate: typeof opts.onRate === 'function' ? opts.onRate : null,
    onRemove: typeof opts.onRemove === 'function' ? opts.onRemove : null,
    onPromptLogin: typeof opts.onPromptLogin === 'function' ? opts.onPromptLogin : null,
    onToast: typeof opts.onToast === 'function' ? opts.onToast : null,
    hoveredStar: 0,
    busy: false,
    destroyed: false
  };

  function emitToast(msg, type = 'success') {
    if (state.onToast) {
      try {
        state.onToast(msg, type);
      } catch (_err) {
        // Ignore host toast callback errors.
      }
    }
  }

  function getUserRating() {
    const s = state.summary;
    if (!s) return null;
    const raw = s.userRating != null ? s.userRating : s.myRating;
    if (raw == null) return null;
    const val = Number(raw);
    return Number.isInteger(val) && val >= 1 && val <= 5 ? val : null;
  }

  function buildOptimisticSummary(prev, newStars) {
    const base = prev ? { ...prev } : { eligible: true };
    const rawPrev = base.userRating != null ? base.userRating : base.myRating;
    const hadUser = rawPrev != null && Number(rawPrev) >= 1 && Number(rawPrev) <= 5;
    const oldStars = hadUser ? Number(rawPrev) : 0;

    if (newStars == null) {
      // Optimistic removal
      const next = { ...base, userRating: null, myRating: null };
      if (typeof base.count === 'number' && Number.isFinite(base.count) && hadUser) {
        const nextCount = Math.max(0, base.count - 1);
        next.count = nextCount;
        next.hasEnoughRaters = nextCount >= MIN_RATERS_FOR_COUNT;
        if (nextCount === 0) {
          next.hasRatings = false;
          next.average = null;
        } else if (typeof base.average === 'number' && Number.isFinite(base.average)) {
          const approxSum = Math.max(nextCount, base.average * base.count - oldStars);
          next.average = Math.max(1, Math.min(5, approxSum / nextCount));
        }
      }
      return next;
    }

    const next = {
      ...base,
      eligible: true,
      hasRatings: true,
      userRating: newStars,
      myRating: newStars
    };

    if (!base.hasRatings || base.average == null) {
      next.average = newStars;
    } else if (typeof base.count === 'number' && Number.isFinite(base.count) && base.count > 0) {
      const nextCount = hadUser ? base.count : base.count + 1;
      const approxSum = base.average * base.count - oldStars + newStars;
      next.count = nextCount;
      next.hasEnoughRaters = nextCount >= MIN_RATERS_FOR_COUNT;
      next.average = Math.max(1, Math.min(5, approxSum / nextCount));
    }

    return next;
  }

  function updateHoverVisuals() {
    if (state.destroyed) return;
    const buttons = containerEl.querySelectorAll('.rr-star-btn');
    const activeVal = state.hoveredStar > 0 ? state.hoveredStar : (getUserRating() || 0);
    buttons.forEach((btn) => {
      const starNum = Number(btn.getAttribute('data-star'));
      const filled = starNum <= activeVal;
      btn.classList.toggle('is-hover', state.hoveredStar > 0 && filled);
      btn.classList.toggle('is-active', state.hoveredStar === 0 && filled);
      const path = btn.querySelector('path');
      if (path) {
        path.setAttribute('fill', filled ? 'currentColor' : 'none');
      }
    });
  }

  async function handleSelectStar(stars) {
    if (state.destroyed || state.busy || state.isOwner) return;

    if (!state.isLoggedIn) {
      if (state.onPromptLogin) {
        state.onPromptLogin();
      }
      return;
    }

    const prevUserRating = getUserRating();
    if (prevUserRating === stars) return;
    if (!state.onRate) return;

    const prevSummary = state.summary ? { ...state.summary } : null;
    state.busy = true;
    state.hoveredStar = 0;
    state.summary = buildOptimisticSummary(prevSummary, stars);
    render();

    try {
      const updated = await state.onRate(stars);
      if (state.destroyed) return;
      if (updated && typeof updated === 'object') {
        state.summary = normalizeSummary(updated);
      }
      state.busy = false;
      render();
      emitToast(prevUserRating != null ? 'הדירוג עודכן' : 'הדירוג נשמר', 'success');
    } catch (_err) {
      if (state.destroyed) return;
      state.summary = prevSummary;
      state.busy = false;
      render();
      emitToast('לא ניתן לשמור את הדירוג כרגע', 'error');
    }
  }

  async function handleRemoveRating() {
    if (state.destroyed || state.busy || state.isOwner || !state.isLoggedIn) return;
    if (getUserRating() == null || !state.onRemove) return;

    const prevSummary = state.summary ? { ...state.summary } : null;
    state.busy = true;
    state.hoveredStar = 0;
    state.summary = buildOptimisticSummary(prevSummary, null);
    render();

    try {
      const updated = await state.onRemove();
      if (state.destroyed) return;
      if (updated && typeof updated === 'object') {
        state.summary = normalizeSummary(updated);
      }
      state.busy = false;
      render();
      emitToast('הדירוג הוסר', 'info');
    } catch (_err) {
      if (state.destroyed) return;
      state.summary = prevSummary;
      state.busy = false;
      render();
      emitToast('לא ניתן להסיר את הדירוג כרגע', 'error');
    }
  }

  function render() {
    if (state.destroyed) return;
    const s = state.summary;

    // Never render on private / ineligible recipes.
    if (!s || !s.eligible) {
      containerEl.innerHTML = '';
      return;
    }

    const hasRatings = Boolean(s.hasRatings) && s.average != null && Number.isFinite(Number(s.average)) && Number(s.average) > 0;
    const avgNum = hasRatings ? Number(s.average) : 0;
    const rawCount = Number(s.count);
    const countNum = Number.isFinite(rawCount) && rawCount > 0 ? Math.trunc(rawCount) : 0;
    const showCount = hasRatings && countNum > 0;
    const userRating = state.isLoggedIn ? getUserRating() : null;

    let summaryHtml = '';
    let ownerNoteHtml = '';
    if (state.isOwner) {
      if (hasRatings && countNum > 0) {
        const formattedAvg = formatAverage(avgNum);
        const ratingsWord = countNum === 1 ? 'דירוג' : 'דירוגים';
        summaryHtml = `
          <div class="rr-average-group" aria-label="${escapeHtml(`דירוג ממוצע ${formattedAvg} מתוך 5, ${countNum} ${ratingsWord}`)}">
            ${renderAverageHalfStarsSvg(avgNum, gradPrefix)}
            <span class="rr-owner-note">★ ${escapeHtml(formattedAvg)} (${escapeHtml(countNum)} ${escapeHtml(ratingsWord)}) • המתכון שפרסמת</span>
          </div>
        `;
      } else if (hasRatings) {
        const formattedAvg = formatAverage(avgNum);
        summaryHtml = `
          <div class="rr-average-group" aria-label="${escapeHtml(`דירוג ממוצע ${formattedAvg} מתוך 5`)}">
            ${renderAverageHalfStarsSvg(avgNum, gradPrefix)}
            <span class="rr-owner-note">★ ${escapeHtml(formattedAvg)} • המתכון שפרסמת</span>
          </div>
        `;
      } else {
        summaryHtml = `
          <div class="rr-average-group">
            ${renderAverageHalfStarsSvg(0, gradPrefix)}
            <span class="rr-owner-note">המתכון שפרסמת • עדיין אין דירוגים</span>
          </div>
        `;
      }
    } else if (hasRatings) {
      const formattedAvg = formatAverage(avgNum);
      const countVal = showCount ? countNum : null;
      const ariaLabel = showCount
        ? `דירוג ממוצע ${formattedAvg} מתוך 5, ${countVal} מדרגים`
        : `דירוג ממוצע ${formattedAvg} מתוך 5`;
      summaryHtml = `
        <div class="rr-average-group" aria-label="${escapeHtml(ariaLabel)}">
          ${renderAverageHalfStarsSvg(avgNum, gradPrefix)}
          <span class="rr-avg-score" dir="ltr">${escapeHtml(formattedAvg)}</span>
          ${showCount ? `<span class="rr-avg-count" dir="ltr">(${escapeHtml(countVal)})</span>` : ''}
        </div>
      `;
    }

    let interactiveHtml = '';
    let metaHtml = '';

    if (!state.isOwner) {
      const activeStars = userRating || 0;
      const focusableStar = userRating || 1;
      let buttonsHtml = '';
      for (let star = 1; star <= 5; star++) {
        const isChecked = userRating === star;
        const isFilled = star <= activeStars;
        buttonsHtml += `
          <button
            type="button"
            class="rr-star-btn${isFilled ? ' is-active' : ''}"
            role="radio"
            aria-checked="${isChecked ? 'true' : 'false'}"
            aria-label="${escapeHtml(formatStarAriaLabel(star))}"
            tabindex="${star === focusableStar ? '0' : '-1'}"
            data-star="${star}"
            ${state.busy ? 'disabled' : ''}
          >${renderInteractiveStarSvg(isFilled)}</button>
        `;
      }

      interactiveHtml = `
        <div class="rr-interactive-row">
          <div class="rr-radiogroup" role="radiogroup" aria-label="דירוג מתכון">
            ${buttonsHtml}
          </div>
        </div>
      `;

      let statusText = '';
      let isOwnClass = '';
      if (userRating != null) {
        statusText = formatUserStarsLabel(userRating);
        isOwnClass = ' is-own';
      } else if (!state.isLoggedIn) {
        statusText = 'התחברו עם Google כדי לדרג';
      } else if (!hasRatings) {
        statusText = 'היו הראשונים לדרג';
      } else {
        statusText = 'לחצו על כוכב כדי לדרג';
      }

      const removeBtnHtml =
        userRating != null && state.onRemove
          ? `<button type="button" class="rr-remove-btn" data-action="remove-rating" ${state.busy ? 'disabled' : ''}>הסר דירוג</button>`
          : '';

      metaHtml = `
        <div class="rr-meta-row">
          <span class="rr-status-text${isOwnClass}">${escapeHtml(statusText)}</span>
          ${removeBtnHtml}
        </div>
      `;
    }

    const showSummaryRow = Boolean(summaryHtml || ownerNoteHtml);

    containerEl.innerHTML = `
      <div class="rr-widget" data-recipe-id="${escapeHtml(state.recipeId)}">
        ${showSummaryRow ? `<div class="rr-summary-row">${summaryHtml}${ownerNoteHtml}</div>` : ''}
        ${interactiveHtml}
        ${metaHtml}
      </div>
    `;
  }

  function onClick(e) {
    if (state.destroyed) return;
    const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
    if (!target) return;

    const starBtn = target.closest('.rr-star-btn');
    if (starBtn && containerEl.contains(starBtn)) {
      const starNum = Number(starBtn.getAttribute('data-star'));
      if (starNum >= 1 && starNum <= 5) {
        void handleSelectStar(starNum);
      }
      return;
    }

    const removeBtn = target.closest('[data-action="remove-rating"]');
    if (removeBtn && containerEl.contains(removeBtn)) {
      void handleRemoveRating();
    }
  }

  function onPointerOver(e) {
    if (state.destroyed || state.busy || state.isOwner) return;
    if (e.pointerType === 'touch') return;
    const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
    const starBtn = target ? target.closest('.rr-star-btn') : null;
    if (!starBtn || !containerEl.contains(starBtn)) return;
    const starNum = Number(starBtn.getAttribute('data-star'));
    if (starNum >= 1 && starNum <= 5 && starNum !== state.hoveredStar) {
      state.hoveredStar = starNum;
      updateHoverVisuals();
    }
  }

  function onPointerLeave() {
    if (state.destroyed || state.hoveredStar === 0) return;
    state.hoveredStar = 0;
    updateHoverVisuals();
  }

  function onKeyDown(e) {
    if (state.destroyed || state.busy || state.isOwner) return;
    const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
    const starBtn = target ? target.closest('.rr-star-btn') : null;
    if (!starBtn || !containerEl.contains(starBtn)) return;

    const current = Number(starBtn.getAttribute('data-star'));
    if (!(current >= 1 && current <= 5)) return;

    // RTL radio group: ArrowLeft moves toward higher stars (left), ArrowRight toward lower stars (right).
    let next = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      next = Math.min(5, current + 1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      next = Math.max(1, current - 1);
    } else if (e.key === 'Home') {
      next = 1;
    } else if (e.key === 'End') {
      next = 5;
    } else {
      return;
    }

    e.preventDefault();
    const nextBtn = containerEl.querySelector(`.rr-star-btn[data-star="${next}"]`);
    if (nextBtn && typeof nextBtn.focus === 'function') {
      nextBtn.focus();
    }
    if (state.isLoggedIn) {
      void handleSelectStar(next);
    }
  }

  containerEl.addEventListener('click', onClick);
  containerEl.addEventListener('pointerover', onPointerOver);
  containerEl.addEventListener('pointerleave', onPointerLeave);
  containerEl.addEventListener('keydown', onKeyDown);

  render();

  return {
    update(nextSummary, nextOpts = {}) {
      if (state.destroyed) return;
      if (nextSummary !== undefined) {
        state.summary = normalizeSummary(nextSummary);
      }
      if ('recipeId' in nextOpts) state.recipeId = nextOpts.recipeId ?? '';
      if ('isLoggedIn' in nextOpts) state.isLoggedIn = Boolean(nextOpts.isLoggedIn);
      if ('isOwner' in nextOpts) state.isOwner = Boolean(nextOpts.isOwner);
      if ('onRate' in nextOpts) state.onRate = typeof nextOpts.onRate === 'function' ? nextOpts.onRate : null;
      if ('onRemove' in nextOpts) state.onRemove = typeof nextOpts.onRemove === 'function' ? nextOpts.onRemove : null;
      if ('onPromptLogin' in nextOpts) state.onPromptLogin = typeof nextOpts.onPromptLogin === 'function' ? nextOpts.onPromptLogin : null;
      if ('onToast' in nextOpts) state.onToast = typeof nextOpts.onToast === 'function' ? nextOpts.onToast : null;
      state.hoveredStar = 0;
      render();
    },
    destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      containerEl.removeEventListener('click', onClick);
      containerEl.removeEventListener('pointerover', onPointerOver);
      containerEl.removeEventListener('pointerleave', onPointerLeave);
      containerEl.removeEventListener('keydown', onKeyDown);
      containerEl.innerHTML = '';
    }
  };
}
