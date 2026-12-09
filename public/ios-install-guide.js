/**
 * iOS Safari "Add to Home Screen" Visual Step-by-Step Guide Modal.
 * Displays real iOS Safari screenshots with automatic light/dark theme switching and lightbox zoom.
 */

const MODAL_ID = 'ios-install-guide-modal';
const LIGHTBOX_ID = 'ios-install-guide-lightbox';

function isDarkTheme() {
  if (typeof document === 'undefined') return false;
  return (
    document.body?.classList.contains('dark-theme') ||
    document.documentElement?.classList.contains('dark-theme')
  );
}

function getStepImageSrc(stepNumber, dark) {
  const theme = dark ? 'dark' : 'light';
  return `/img/ios-install/ios-install-step${stepNumber}-${theme}.png`;
}

function buildShareIconSvg() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline-block; margin-inline:4px; vertical-align:-3px; color:var(--primary);"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`;
}

const GUIDE_STEPS = [
  {
    step: 1,
    headingHtml: `1. לחצו על כפתור השיתוף ${buildShareIconSvg()} בתחתית הדפדפן`,
    alt: 'שלב 1: לחיצה על כפתור השיתוף בסרגל התחתון של Safari'
  },
  {
    step: 2,
    headingHtml: '2. גללו בתפריט ובחרו ב־"הוספה למסך הבית"',
    alt: 'שלב 2: גלילה בתפריט השיתוף ובחירה באפשרות הוספה למסך הבית'
  },
  {
    step: 3,
    headingHtml: '3. לחצו על "הוספה" בפינה העליונה לסיום',
    alt: 'שלב 3: לחיצה על כפתור הוספה בפינה העליונה לסיום'
  }
];

function openImageLightbox(stepNumber, alt, lightboxState = null) {
  const existing = document.getElementById(LIGHTBOX_ID);
  if (existing) existing.remove();

  const lightbox = document.createElement('div');
  lightbox.id = LIGHTBOX_ID;
  lightbox.setAttribute('role', 'dialog');
  lightbox.setAttribute('aria-modal', 'true');
  lightbox.setAttribute('aria-label', alt);
  lightbox.style.cssText =
    'position:fixed; inset:0; background:rgba(0, 0, 0, 0.88); backdrop-filter:blur(4px); z-index:9980; display:flex; align-items:center; justify-content:center; padding:16px; cursor:zoom-out; direction:rtl;';

  const img = document.createElement('img');
  img.setAttribute('data-ios-step', String(stepNumber));
  img.src = getStepImageSrc(stepNumber, isDarkTheme());
  img.alt = alt;
  img.style.cssText =
    'max-width:100%; max-height:92vh; width:auto; height:auto; border-radius:16px; box-shadow:0 12px 40px rgba(0, 0, 0, 0.5); object-fit:contain;';

  lightbox.appendChild(img);
  document.body.appendChild(lightbox);

  const closeLightbox = (opts = {}) => {
    if (!opts || !opts.fromPopstate) {
      window.__appNavStack?.remove?.(LIGHTBOX_ID);
    }
    document.removeEventListener('keydown', onLightboxKeyDown);
    lightbox.remove();
    if (lightboxState) {
      lightboxState.lightboxEl = null;
      lightboxState.close = null;
    }
  };

  if (lightboxState) {
    lightboxState.lightboxEl = lightbox;
    lightboxState.close = closeLightbox;
  }

  const onLightboxKeyDown = (e) => {
    if (e.key === 'Escape') {
      closeLightbox();
    }
  };

  window.__appNavStack?.push?.(LIGHTBOX_ID, () => closeLightbox({ fromPopstate: true }));
  document.addEventListener('keydown', onLightboxKeyDown);
  lightbox.addEventListener('click', () => closeLightbox());
}

/**
 * Render the 3-step illustrated iOS Safari "Add to Home Screen" guide cards.
 * @param {{ dark?: boolean }} [options]
 * @returns {string}
 */
export function renderIosInstallGuideStepsHtml(options = {}) {
  const dark = typeof options.dark === 'boolean' ? options.dark : isDarkTheme();
  return GUIDE_STEPS.map(
    ({ step, headingHtml, alt }) => `
        <div style="background:var(--surface); border:1px solid var(--border); border-radius:14px; padding:12px;">
          <div style="font-weight:800; font-size:0.9rem; margin-bottom:8px; color:var(--text);">${headingHtml}</div>
          <img
            data-ios-step="${step}"
            src="${getStepImageSrc(step, dark)}"
            alt="${alt}"
            width="473"
            height="1024"
            loading="lazy"
            decoding="async"
            style="max-width: 320px; width: 100%; height: auto; display:block; margin:0 auto; border-radius: 16px; border:1px solid var(--border); box-shadow:0 4px 16px rgba(0, 0, 0, 0.12); cursor:zoom-in;"
          />
        </div>
    `
  ).join('');
}

/**
 * Attach live dark-theme image swapping and tap-to-zoom lightbox behavior
 * to a container rendered with `renderIosInstallGuideStepsHtml()`.
 * @param {HTMLElement} containerEl
 * @param {{ lightboxEl?: HTMLElement|null, close?: Function|null }} [lightboxState]
 * @returns {() => void} cleanup function
 */
export function attachIosInstallGuideThemeObserver(containerEl, lightboxState = {}) {
  if (!containerEl || typeof document === 'undefined') {
    return () => {};
  }

  const syncThemeImages = () => {
    const dark = isDarkTheme();
    const imgs = [...containerEl.querySelectorAll('img[data-ios-step]')];
    const lightboxEl = document.getElementById(LIGHTBOX_ID);
    if (lightboxEl) {
      imgs.push(...lightboxEl.querySelectorAll('img[data-ios-step]'));
    }
    imgs.forEach((img) => {
      const stepNum = img.getAttribute('data-ios-step');
      if (!stepNum) return;
      const nextSrc = getStepImageSrc(stepNum, dark);
      if (img.getAttribute('src') !== nextSrc) {
        img.setAttribute('src', nextSrc);
      }
    });
  };

  syncThemeImages();

  const themeObserver = new MutationObserver(syncThemeImages);
  if (document.body) {
    themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  if (document.documentElement) {
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }

  const clickHandlers = [];
  containerEl.querySelectorAll('img[data-ios-step]').forEach((img) => {
    const onClick = () => {
      const stepNum = Number(img.getAttribute('data-ios-step'));
      openImageLightbox(stepNum, img.alt, lightboxState);
    };
    img.addEventListener('click', onClick);
    clickHandlers.push({ img, onClick });
  });

  return function cleanup() {
    themeObserver.disconnect();
    clickHandlers.forEach(({ img, onClick }) => {
      img.removeEventListener('click', onClick);
    });
    if (lightboxState?.close) {
      lightboxState.close();
    } else {
      const activeLightbox = document.getElementById(LIGHTBOX_ID);
      if (activeLightbox) {
        window.__appNavStack?.remove?.(LIGHTBOX_ID);
        activeLightbox.remove();
      }
    }
  };
}

export function openIosInstallGuideModal() {
  const existing = document.getElementById(MODAL_ID);
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = MODAL_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'ios-install-guide-title');
  overlay.style.cssText =
    'position:fixed; inset:0; background:rgba(27, 29, 25, 0.6); backdrop-filter:blur(4px); z-index:9960; display:flex; align-items:center; justify-content:center; padding:16px; direction:rtl;';

  const stepsHtml = renderIosInstallGuideStepsHtml();

  overlay.innerHTML = `
    <div style="background:var(--surface-card); color:var(--text); border:1px solid var(--border); border-radius:20px; width:min(440px, 100%); max-height:88vh; display:flex; flex-direction:column; overflow:hidden; box-shadow:0 18px 48px rgba(0,0,0,0.28);">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:14px 18px; border-bottom:1px solid var(--border); background:var(--surface);">
        <h3 id="ios-install-guide-title" style="margin:0; font-size:1.02rem; font-weight:800; color:var(--primary);">📲 הוספת ספר המתכונים למסך הבית (iPhone)</h3>
        <button type="button" id="ios-guide-close-x" aria-label="סגירה" style="background:transparent; border:1px solid var(--border); color:var(--text-muted); width:32px; height:32px; border-radius:999px; font-size:1rem; cursor:pointer; display:inline-flex; align-items:center; justify-content:center;">✕</button>
      </div>

      <div style="padding:16px 18px; overflow-y:auto; display:flex; flex-direction:column; gap:16px; text-align:right;">
        ${stepsHtml}
      </div>

      <div style="padding:12px 18px; border-top:1px solid var(--border); background:var(--surface);">
        <button type="button" id="ios-guide-done-btn" class="btn-primary" style="width:100%;">הבנתי, סגור</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const lightboxState = {};
  const cleanupGuide = attachIosInstallGuideThemeObserver(overlay, lightboxState);

  const closeModal = (opts = {}) => {
    cleanupGuide();
    if (!opts || !opts.fromPopstate) {
      window.__appNavStack?.remove?.(MODAL_ID);
    }
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (document.getElementById(LIGHTBOX_ID)) return;
      closeModal();
    }
  };

  window.__appNavStack?.push?.(MODAL_ID, () => closeModal({ fromPopstate: true }));
  document.addEventListener('keydown', onKeyDown);

  overlay.querySelector('#ios-guide-close-x')?.addEventListener('click', () => closeModal());
  overlay.querySelector('#ios-guide-done-btn')?.addEventListener('click', () => closeModal());
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });
}
