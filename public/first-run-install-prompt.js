/**
 * First-Run PWA Install Prompt Modal.
 * Guides iOS users with the illustrated 3-step Safari guide and Android users
 * with a native install prompt (or manual browser-menu fallback).
 */

import {
  renderIosInstallGuideStepsHtml,
  attachIosInstallGuideThemeObserver
} from './ios-install-guide.js';

export const INSTALL_PROMPT_SEEN_KEY = 'installPromptSeen';

const MODAL_ID = 'first-run-install-modal';
const LIGHTBOX_ID = 'ios-install-guide-lightbox';

/**
 * Detect the target install platform from a User-Agent string and standalone state.
 * @param {string} [ua='']
 * @param {boolean} [isStandalone=false]
 * @returns {'standalone' | 'ios' | 'android' | 'other'}
 */
export function detectInstallPlatform(ua = '', isStandalone = false) {
  if (isStandalone) return 'standalone';
  const normalizedUa = String(ua || '');
  if (/iphone|ipad|ipod/i.test(normalizedUa)) return 'ios';
  if (/android/i.test(normalizedUa)) return 'android';
  return 'other';
}

/**
 * Determine whether the first-run install prompt should be shown.
 * @param {{ ua?: string, isStandalone?: boolean, storage?: Pick<Storage, 'getItem'> | null }} [options]
 * @returns {boolean}
 */
export function shouldShowFirstRunInstallPrompt({ ua, isStandalone, storage } = {}) {
  const resolvedUa =
    ua !== undefined ? ua : typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const resolvedStandalone =
    isStandalone !== undefined
      ? Boolean(isStandalone)
      : typeof window !== 'undefined' &&
        Boolean(
          window.matchMedia?.('(display-mode: standalone)')?.matches ||
            window.navigator?.standalone === true
        );

  if (resolvedStandalone) return false;

  const resolvedStorage =
    storage !== undefined ? storage : typeof localStorage !== 'undefined' ? localStorage : null;

  try {
    if (resolvedStorage?.getItem?.(INSTALL_PROMPT_SEEN_KEY) === '1') {
      return false;
    }
  } catch {
    // Ignore storage access errors and continue with platform check.
  }

  const platform = detectInstallPlatform(resolvedUa, resolvedStandalone);
  return platform === 'ios' || platform === 'android';
}

function markInstallPromptSeen() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(INSTALL_PROMPT_SEEN_KEY, '1');
    }
  } catch {
    // Ignore storage write errors (e.g. private browsing restrictions).
  }
}

function buildAndroidFallbackHtml() {
  return `
    <div style="background:var(--surface); border:1px solid var(--border); border-radius:16px; padding:14px 16px; text-align:right;">
      <div style="font-weight:800; font-size:0.95rem; color:var(--primary); margin-bottom:6px;">
        התקנה ידנית מהדפדפן
      </div>
      <p style="margin:0; font-size:0.9rem; line-height:1.55; color:var(--text);">
        אפשר להתקין דרך תפריט הדפדפן (⋮) ← 'הוסף למסך הבית'
      </p>
    </div>
  `;
}

/**
 * Open the first-run install prompt modal tailored to iOS or Android.
 * @param {{
 *   getDeferredPrompt?: () => any,
 *   clearDeferredPrompt?: () => void,
 *   onDismiss?: () => void,
 *   onInstalled?: (choice?: any) => void,
 *   platform?: 'ios' | 'android'
 * }} [options]
 */
export function openFirstRunInstallPrompt({
  getDeferredPrompt,
  clearDeferredPrompt,
  onDismiss,
  onInstalled,
  platform
} = {}) {
  if (typeof document === 'undefined') return;

  const existing = document.getElementById(MODAL_ID);
  if (existing) existing.remove();

  const resolvedPlatform =
    platform ||
    detectInstallPlatform(
      typeof navigator !== 'undefined' ? navigator.userAgent : '',
      typeof window !== 'undefined' &&
        Boolean(
          window.matchMedia?.('(display-mode: standalone)')?.matches ||
            window.navigator?.standalone === true
        )
    );

  const isIos = resolvedPlatform === 'ios';

  const overlay = document.createElement('div');
  overlay.id = MODAL_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'first-run-install-title');
  overlay.style.cssText =
    'position:fixed; inset:0; background:rgba(27, 29, 25, 0.52); backdrop-filter:blur(3px); z-index:9970; display:flex; align-items:center; justify-content:center; padding:16px; direction:rtl;';

  const bodyHtml = isIos
    ? `
      <div id="first-run-install-body" style="padding:14px 18px; overflow-y:auto; display:flex; flex-direction:column; gap:14px; text-align:right;">
        ${renderIosInstallGuideStepsHtml()}
      </div>
    `
    : `
      <div id="first-run-install-body" style="padding:14px 18px; overflow-y:auto; display:flex; flex-direction:column; gap:12px; text-align:right;"></div>
    `;

  const footerHtml = isIos
    ? `
      <div id="first-run-install-footer" style="padding:14px 18px; border-top:1px solid var(--border); background:var(--surface); display:flex; flex-direction:column; gap:8px;">
        <button type="button" id="first-run-install-dismiss" style="width:100%; padding:11px 16px; border-radius:12px; border:1px solid var(--border); background:var(--surface-card); color:var(--text); font-weight:700; font-size:0.95rem; cursor:pointer;">המשך בדפדפן</button>
      </div>
    `
    : `
      <div id="first-run-install-footer" style="padding:14px 18px; border-top:1px solid var(--border); background:var(--surface); display:flex; flex-direction:column; gap:10px;">
        <button type="button" id="first-run-install-primary" class="btn-primary" style="width:100%; padding:12px 16px; border-radius:12px; border:none; background:var(--primary); color:#ffffff; font-weight:800; font-size:0.98rem; cursor:pointer;">📲 התקן את האפליקציה</button>
        <button type="button" id="first-run-install-dismiss" style="width:100%; padding:10px 16px; border-radius:12px; border:1px solid var(--border); background:var(--surface-card); color:var(--text-muted); font-weight:700; font-size:0.92rem; cursor:pointer;">המשך בדפדפן</button>
      </div>
    `;

  overlay.innerHTML = `
    <div style="background:var(--surface-card); color:var(--text); border:1px solid var(--border); border-radius:22px; width:min(440px, 100%); max-height:88vh; display:flex; flex-direction:column; overflow:hidden; box-shadow:0 16px 40px rgba(27, 29, 25, 0.22);">
      <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:12px; padding:18px 18px 14px; border-bottom:1px solid var(--border); background:var(--surface);">
        <div style="text-align:right;">
          <h3 id="first-run-install-title" style="margin:0 0 6px; font-size:1.08rem; font-weight:800; line-height:1.35; color:var(--primary);">רוצה להתקין את ספר המתכונים בטלפון?</h3>
          <p style="margin:0; font-size:0.88rem; line-height:1.45; color:var(--text-muted);">גישה מהירה ממסך הבית, מסך מלא ונוחות מקסימלית במטבח.</p>
        </div>
        <button type="button" id="first-run-install-close-x" aria-label="סגירה" style="flex-shrink:0; background:transparent; border:1px solid var(--border); color:var(--text-muted); width:32px; height:32px; border-radius:999px; font-size:1rem; cursor:pointer; display:inline-flex; align-items:center; justify-content:center;">✕</button>
      </div>

      ${bodyHtml}
      ${footerHtml}
    </div>
  `;

  document.body.appendChild(overlay);

  const lightboxState = {};
  const cleanupGuide = isIos
    ? attachIosInstallGuideThemeObserver(overlay, lightboxState)
    : () => {};

  let closed = false;

  const closeModal = (opts = {}) => {
    if (closed) return;
    closed = true;

    cleanupGuide();
    markInstallPromptSeen();

    if (!opts || !opts.fromPopstate) {
      window.__appNavStack?.remove?.(MODAL_ID);
    }
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();

    if (!opts?.skipDismissCallback) {
      onDismiss?.();
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (document.getElementById(LIGHTBOX_ID)) return;
      closeModal();
    }
  };

  window.__appNavStack?.push?.(MODAL_ID, () => closeModal({ fromPopstate: true }));
  document.addEventListener('keydown', onKeyDown);

  overlay.querySelector('#first-run-install-close-x')?.addEventListener('click', () => closeModal());
  overlay.querySelector('#first-run-install-dismiss')?.addEventListener('click', () => closeModal());
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  const primaryBtn = overlay.querySelector('#first-run-install-primary');
  if (primaryBtn) {
    primaryBtn.addEventListener('click', async () => {
      const deferredPrompt = getDeferredPrompt?.();
      if (deferredPrompt && typeof deferredPrompt.prompt === 'function') {
        primaryBtn.disabled = true;
        try {
          await deferredPrompt.prompt();
          const choice = await deferredPrompt.userChoice;
          markInstallPromptSeen();
          clearDeferredPrompt?.();
          closeModal({ skipDismissCallback: true });
          onInstalled?.(choice);
        } catch {
          clearDeferredPrompt?.();
          closeModal();
        }
        return;
      }

      const bodyEl = overlay.querySelector('#first-run-install-body');
      if (bodyEl) {
        bodyEl.innerHTML = buildAndroidFallbackHtml();
      }
      primaryBtn.remove();
    });
  }
}
