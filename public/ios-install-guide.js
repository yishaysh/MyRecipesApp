/**
 * iOS Safari "Add to Home Screen" Visual Step-by-Step Guide Modal.
 * Renders crisp inline SVG illustrations with the app's Sage & Cream UI.
 */

const MODAL_ID = 'ios-install-guide-modal';

function buildStep1Svg() {
  return `
    <svg viewBox="0 0 260 220" width="100%" style="display:block; max-width:260px; margin:0 auto; border-radius:16px; border:1px solid var(--border); background:#F5F2EA;" role="img" aria-label="שלב 1: לחיצה על כפתור השיתוף בסרגל התחתון של Safari">
      <!-- iPhone status bar -->
      <rect x="0" y="0" width="260" height="22" fill="#E8E4D9"/>
      <text x="20" y="15" font-family="Heebo, sans-serif" font-size="9" font-weight="700" fill="#2F332D">9:41</text>
      <rect x="218" y="8" width="22" height="9" rx="2.5" fill="none" stroke="#2F332D" stroke-width="1.2"/>
      <rect x="220" y="10" width="16" height="5" rx="1" fill="#5E7259"/>

      <!-- App top header (Sage & Cream) -->
      <rect x="0" y="22" width="260" height="34" fill="#F5F2EA"/>
      <line x1="0" y1="56" x2="260" y2="56" stroke="#E5E1D8" stroke-width="1"/>
      <circle cx="236" cy="39" r="10" fill="#5E7259"/>
      <text x="236" y="42.5" text-anchor="middle" font-size="10" fill="#FFFFFF">📖</text>
      <text x="220" y="43" text-anchor="end" font-family="Heebo, sans-serif" font-size="11.5" font-weight="800" fill="#2F332D">ספר המתכונים שלי</text>

      <!-- App mini recipe cards -->
      <rect x="14" y="66" width="110" height="88" rx="10" fill="#FFFFFF" stroke="#E5E1D8"/>
      <rect x="14" y="66" width="110" height="44" rx="10" fill="#DCE2D5"/>
      <rect x="14" y="100" width="110" height="10" fill="#DCE2D5"/>
      <text x="69" y="92" text-anchor="middle" font-size="18">🍝</text>
      <text x="116" y="124" text-anchor="end" font-family="Heebo, sans-serif" font-size="8.5" font-weight="700" fill="#2F332D">פסטה שמנת פטריות</text>
      <rect x="78" y="132" width="38" height="14" rx="7" fill="#5E7259"/>
      <text x="97" y="142" text-anchor="middle" font-family="Heebo, sans-serif" font-size="7" font-weight="700" fill="#FFFFFF">לבישול</text>

      <rect x="136" y="66" width="110" height="88" rx="10" fill="#FFFFFF" stroke="#E5E1D8"/>
      <rect x="136" y="66" width="110" height="44" rx="10" fill="#E8DDCD"/>
      <rect x="136" y="100" width="110" height="10" fill="#E8DDCD"/>
      <text x="191" y="92" text-anchor="middle" font-size="18">🍳</text>
      <text x="238" y="124" text-anchor="end" font-family="Heebo, sans-serif" font-size="8.5" font-weight="700" fill="#2F332D">שקשוקה ביתית</text>
      <rect x="200" y="132" width="38" height="14" rx="7" fill="#5E7259"/>
      <text x="219" y="142" text-anchor="middle" font-family="Heebo, sans-serif" font-size="7" font-weight="700" fill="#FFFFFF">לבישול</text>

      <!-- Safari bottom toolbar -->
      <rect x="0" y="164" width="260" height="56" fill="#F8F7F4"/>
      <line x1="0" y1="164" x2="260" y2="164" stroke="#D9D5CC" stroke-width="1"/>
      <rect x="18" y="170" width="224" height="20" rx="8" fill="#EAE7DF"/>
      <text x="130" y="183" text-anchor="middle" font-family="sans-serif" font-size="8.5" fill="#6B5548">myrecipes.app</text>

      <!-- Toolbar icons -->
      <path d="M36 205 L42 199 M36 205 L42 211" stroke="#8C8E87" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      <path d="M76 205 L70 199 M76 205 L70 211" stroke="#C5C4BE" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      <rect x="176" y="199" width="12" height="11" rx="2" stroke="#8C8E87" stroke-width="1.5" fill="none"/>
      <rect x="216" y="199" width="10" height="10" rx="2" stroke="#8C8E87" stroke-width="1.5" fill="none"/>

      <!-- Highlighted Share button -->
      <circle cx="130" cy="204" r="15" fill="rgba(94,114,89,0.18)" stroke="#5E7259" stroke-width="2"/>
      <rect x="123" y="201" width="14" height="11" rx="2" stroke="#2F332D" stroke-width="1.6" fill="none"/>
      <line x1="130" y1="205" x2="130" y2="194" stroke="#2F332D" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M126 198 L130 193.5 L134 198" stroke="#2F332D" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>

      <!-- Callout arrow -->
      <path d="M130 154 L130 184" stroke="#5E7259" stroke-width="2.2" stroke-dasharray="3 2"/>
      <rect x="74" y="140" width="112" height="18" rx="9" fill="#5E7259"/>
      <text x="130" y="152" text-anchor="middle" font-family="Heebo, sans-serif" font-size="8.5" font-weight="800" fill="#FFFFFF">לחצו על כפתור השיתוף ⬆️</text>
    </svg>
  `;
}

function buildStep2Svg() {
  return `
    <svg viewBox="0 0 260 220" width="100%" style="display:block; max-width:260px; margin:0 auto; border-radius:16px; border:1px solid var(--border); background:#E8E4D9;" role="img" aria-label="שלב 2: גלילה ובחירה באפשרות הוסף למסך הבית">
      <!-- Dimmed app header in background -->
      <rect x="0" y="0" width="260" height="60" fill="#D5D0C3"/>
      <text x="242" y="34" text-anchor="end" font-family="Heebo, sans-serif" font-size="11" font-weight="800" fill="#6F726A">ספר המתכונים שלי</text>

      <!-- iOS Share Sheet -->
      <path d="M10 48 Q10 34 24 34 L236 34 Q250 34 250 48 L250 220 L10 220 Z" fill="#F5F2EA" stroke="#D5D0C3"/>
      <rect x="112" y="40" width="36" height="4" rx="2" fill="#C9C5BA"/>

      <!-- Sheet site header -->
      <rect x="22" y="52" width="216" height="36" rx="10" fill="#FFFFFF" stroke="#E5E1D8"/>
      <rect x="200" y="58" width="26" height="24" rx="6" fill="#5E7259"/>
      <text x="213" y="74" text-anchor="middle" font-size="12" fill="#FFFFFF">📖</text>
      <text x="192" y="69" text-anchor="end" font-family="Heebo, sans-serif" font-size="9" font-weight="800" fill="#2F332D">ספר המתכונים שלי</text>
      <text x="192" y="80" text-anchor="end" font-family="sans-serif" font-size="7.5" fill="#7D8078">myrecipes.app</text>

      <!-- Action list -->
      <rect x="22" y="96" width="216" height="114" rx="12" fill="#FFFFFF" stroke="#E5E1D8"/>
      <text x="224" y="114" text-anchor="end" font-family="Heebo, sans-serif" font-size="8.5" fill="#7D8078">העתקה</text>
      <line x1="22" y1="124" x2="238" y2="124" stroke="#EFECE4"/>
      <text x="224" y="140" text-anchor="end" font-family="Heebo, sans-serif" font-size="8.5" fill="#7D8078">הוספה לסימניות</text>

      <!-- Highlighted Add to Home Screen row -->
      <rect x="25" y="148" width="210" height="32" rx="8" fill="rgba(94,114,89,0.14)" stroke="#5E7259" stroke-width="1.8"/>
      <rect x="34" y="155" width="18" height="18" rx="4" fill="#5E7259"/>
      <line x1="43" y1="159" x2="43" y2="169" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"/>
      <line x1="38" y1="164" x2="48" y2="164" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"/>
      <text x="224" y="168" text-anchor="end" font-family="Heebo, sans-serif" font-size="9.5" font-weight="800" fill="#2F332D">הוסף למסך הבית</text>

      <line x1="22" y1="186" x2="238" y2="186" stroke="#EFECE4"/>
      <text x="224" y="201" text-anchor="end" font-family="Heebo, sans-serif" font-size="8.5" fill="#7D8078">חיפוש בעמוד</text>
    </svg>
  `;
}

function buildStep3Svg() {
  return `
    <svg viewBox="0 0 260 220" width="100%" style="display:block; max-width:260px; margin:0 auto; border-radius:16px; border:1px solid var(--border); background:#E8E4D9;" role="img" aria-label="שלב 3: לחיצה על כפתור הוסף לאישור">
      <!-- Dimmed app background -->
      <rect x="0" y="0" width="260" height="220" fill="#D8D3C6"/>

      <!-- iOS Add to Home Screen sheet -->
      <path d="M10 28 Q10 14 24 14 L236 14 Q250 14 250 28 L250 220 L10 220 Z" fill="#F5F2EA" stroke="#D5D0C3"/>

      <!-- Top action bar -->
      <text x="234" y="38" text-anchor="end" font-family="Heebo, sans-serif" font-size="9" font-weight="600" fill="#6B5548">ביטול</text>
      <text x="130" y="38" text-anchor="middle" font-family="Heebo, sans-serif" font-size="9.5" font-weight="800" fill="#2F332D">הוסף למסך הבית</text>

      <!-- Highlighted Add button -->
      <rect x="20" y="22" width="48" height="24" rx="12" fill="#5E7259"/>
      <text x="44" y="37.5" text-anchor="middle" font-family="Heebo, sans-serif" font-size="9.5" font-weight="800" fill="#FFFFFF">הוסף</text>
      <circle cx="44" cy="34" r="19" fill="none" stroke="#5E7259" stroke-width="1.8" stroke-dasharray="3 2"/>

      <!-- App icon + name card -->
      <rect x="22" y="58" width="216" height="66" rx="12" fill="#FFFFFF" stroke="#E5E1D8"/>
      <rect x="182" y="68" width="44" height="44" rx="11" fill="#5E7259"/>
      <text x="204" y="97" text-anchor="middle" font-size="22" fill="#FFFFFF">📖</text>
      <text x="172" y="86" text-anchor="end" font-family="Heebo, sans-serif" font-size="10.5" font-weight="800" fill="#2F332D">ספר המתכונים</text>
      <line x1="32" y1="96" x2="174" y2="96" stroke="#EFECE4"/>
      <text x="172" y="110" text-anchor="end" font-family="sans-serif" font-size="8" fill="#7D8078">https://myrecipes.app</text>

      <!-- Result preview on home screen -->
      <rect x="22" y="138" width="216" height="68" rx="12" fill="rgba(94,114,89,0.10)" stroke="#DCE2D5"/>
      <text x="130" y="156" text-anchor="middle" font-family="Heebo, sans-serif" font-size="8.5" font-weight="800" fill="#51644C">✨ האפליקציה תופיע כאייקון במסך הבית</text>
      <rect x="112" y="164" width="36" height="36" rx="9" fill="#5E7259"/>
      <text x="130" y="187" text-anchor="middle" font-size="18" fill="#FFFFFF">📖</text>
    </svg>
  `;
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

  overlay.innerHTML = `
    <div style="background:var(--surface-card); color:var(--text); border:1px solid var(--border); border-radius:20px; width:min(440px, 100%); max-height:88vh; display:flex; flex-direction:column; overflow:hidden; box-shadow:0 18px 48px rgba(0,0,0,0.28);">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:14px 18px; border-bottom:1px solid var(--border); background:var(--surface);">
        <h3 id="ios-install-guide-title" style="margin:0; font-size:1.02rem; font-weight:800; color:var(--primary);">📲 הוספת ספר המתכונים למסך הבית (iPhone)</h3>
        <button type="button" id="ios-guide-close-x" aria-label="סגירה" style="background:transparent; border:1px solid var(--border); color:var(--text-muted); width:32px; height:32px; border-radius:999px; font-size:1rem; cursor:pointer; display:inline-flex; align-items:center; justify-content:center;">✕</button>
      </div>

      <div style="padding:16px 18px; overflow-y:auto; display:flex; flex-direction:column; gap:16px; text-align:right;">
        <div style="background:var(--surface); border:1px solid var(--border); border-radius:14px; padding:12px;">
          <div style="font-weight:800; font-size:0.9rem; margin-bottom:8px; color:var(--text);">1. לחצו על כפתור השיתוף ⬆️ בתחתית הדפדפן</div>
          ${buildStep1Svg()}
        </div>

        <div style="background:var(--surface); border:1px solid var(--border); border-radius:14px; padding:12px;">
          <div style="font-weight:800; font-size:0.9rem; margin-bottom:8px; color:var(--text);">2. גללו בתפריט ובחרו ב־"הוסף למסך הבית"</div>
          ${buildStep2Svg()}
        </div>

        <div style="background:var(--surface); border:1px solid var(--border); border-radius:14px; padding:12px;">
          <div style="font-weight:800; font-size:0.9rem; margin-bottom:8px; color:var(--text);">3. לחצו על "הוסף" בפינה העליונה לסיום</div>
          ${buildStep3Svg()}
        </div>
      </div>

      <div style="padding:12px 18px; border-top:1px solid var(--border); background:var(--surface);">
        <button type="button" id="ios-guide-done-btn" class="btn-primary" style="width:100%;">הבנתי, סגור</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const closeModal = (opts = {}) => {
    if (!opts || !opts.fromPopstate) {
      window.__appNavStack?.remove?.(MODAL_ID);
    }
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') closeModal();
  };

  window.__appNavStack?.push?.(MODAL_ID, () => closeModal({ fromPopstate: true }));
  document.addEventListener('keydown', onKeyDown);

  overlay.querySelector('#ios-guide-close-x')?.addEventListener('click', () => closeModal());
  overlay.querySelector('#ios-guide-done-btn')?.addEventListener('click', () => closeModal());
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });
}
