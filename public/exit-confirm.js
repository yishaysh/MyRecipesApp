/**
 * Exit Confirmation Dialog (ES Module, zero dependencies).
 * Prompts the user before leaving the app with randomized kitchen-themed copy,
 * Sage Green & Cream styling (Light + Dark via CSS variables), and full A11y support.
 */

export const EXIT_CONFIRM_MESSAGES = [
  { title: 'כבר הולכים? 🍳', body: 'הסיר עוד על האש. בטוח שאתה יוצא?' },
  { title: 'רגע, לא אכלת עוד!', body: 'המתכונים יחכו לך, אבל הם יתגעגעו.' },
  { title: 'יציאה מהמטבח', body: 'השף עוזב את המטבח? המרק יתקרר.' },
  { title: 'חבל לשבור את הקערה', body: 'לצאת מהאפליקציה?' }
];

const STYLE_ELEMENT_ID = 'exit-confirm-dialog-styles';
const TITLE_ELEMENT_ID = 'exit-confirm-dialog-title';
const BODY_ELEMENT_ID = 'exit-confirm-dialog-body';

let activeState = null;

function ensureStylesInjected() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .exit-confirm-backdrop {
      position: fixed;
      inset: 0;
      z-index: 10050;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(27, 29, 25, 0.58);
      backdrop-filter: blur(2px);
      -webkit-backdrop-filter: blur(2px);
      animation: exitConfirmBackdropIn 160ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }

    .exit-confirm-card {
      width: min(360px, calc(100vw - 32px));
      background: var(--surface-card, #FFFFFF);
      color: var(--text, #393A35);
      border: 1px solid var(--border, #E5E1D8);
      border-radius: 18px;
      padding: 20px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.24);
      direction: rtl;
      text-align: right;
      font-family: inherit;
      box-sizing: border-box;
      animation: exitConfirmCardIn 160ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }

    .exit-confirm-title {
      margin: 0 0 8px;
      font-size: 1.08rem;
      font-weight: 800;
      line-height: 1.35;
      color: var(--text, #393A35);
    }

    .exit-confirm-body {
      margin: 0 0 18px;
      font-size: 0.94rem;
      line-height: 1.5;
      color: var(--text-muted, #6B5548);
    }

    .exit-confirm-actions {
      display: flex;
      gap: 10px;
      align-items: stretch;
    }

    .exit-confirm-btn {
      flex: 1 1 0;
      min-height: 44px;
      padding: 10px 14px;
      border-radius: 12px;
      font-family: inherit;
      font-size: 0.95rem;
      line-height: 1.2;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background-color 140ms ease, border-color 140ms ease, transform 120ms ease;
    }

    .exit-confirm-btn:focus-visible {
      outline: 2px solid var(--btn, #5E7259);
      outline-offset: 2px;
    }

    .exit-confirm-btn-stay {
      background: var(--btn, #5E7259);
      border: 1px solid transparent;
      color: #FFFFFF;
      font-weight: 700;
    }

    .exit-confirm-btn-stay:hover {
      background: var(--btn-hover, #51644C);
    }

    .exit-confirm-btn-exit {
      background: transparent;
      border: 1px solid var(--border, #E5E1D8);
      color: var(--text-muted, #6B5548);
      font-weight: 600;
    }

    .exit-confirm-btn-exit:hover {
      background: var(--surface-alt, rgba(0, 0, 0, 0.04));
    }

    @keyframes exitConfirmBackdropIn {
      from {
        opacity: 0;
      }
      to {
        opacity: 1;
      }
    }

    @keyframes exitConfirmCardIn {
      from {
        opacity: 0;
        transform: scale(0.95) translateY(6px);
      }
      to {
        opacity: 1;
        transform: scale(1) translateY(0);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .exit-confirm-backdrop,
      .exit-confirm-card,
      .exit-confirm-btn {
        animation: none;
        transition: none;
      }
    }
  `;

  document.head.appendChild(style);
}

function pickRandomMessage() {
  if (!Array.isArray(EXIT_CONFIRM_MESSAGES) || EXIT_CONFIRM_MESSAGES.length === 0) {
    return { title: 'יציאה מהאפליקציה', body: 'בטוח שאתה רוצה לצאת?' };
  }
  const index = Math.floor(Math.random() * EXIT_CONFIRM_MESSAGES.length);
  return EXIT_CONFIRM_MESSAGES[index];
}

/**
 * Returns true if the exit confirmation dialog is currently open.
 * @returns {boolean}
 */
export function isExitConfirmDialogOpen() {
  return Boolean(activeState && !activeState.closed);
}

/**
 * Closes the exit confirmation dialog if open and invokes the matching callback once.
 * @param {'stay' | 'exit'} [reason='stay']
 */
export function closeExitConfirmDialog(reason = 'stay') {
  if (!activeState || activeState.closed) return;

  const state = activeState;
  state.closed = true;
  activeState = null;

  if (typeof document !== 'undefined' && state.onKeyDown) {
    document.removeEventListener('keydown', state.onKeyDown, true);
  }

  if (state.backdrop && state.backdrop.parentNode) {
    state.backdrop.parentNode.removeChild(state.backdrop);
  }

  if (state.previousFocus && typeof state.previousFocus.focus === 'function') {
    try {
      if (state.previousFocus.isConnected !== false) {
        state.previousFocus.focus();
      }
    } catch (_err) {}
  }

  if (reason === 'exit') {
    if (typeof state.onExit === 'function') state.onExit();
  } else {
    if (typeof state.onStay === 'function') state.onStay();
  }
}

/**
 * Opens the exit confirmation dialog. No-op if already open.
 * @param {{ onStay?: () => void, onExit?: () => void }} [options]
 */
export function openExitConfirmDialog(options = {}) {
  if (isExitConfirmDialogOpen()) return;
  if (typeof document === 'undefined' || !document.body) return;

  ensureStylesInjected();

  const { onStay, onExit } = options || {};
  const message = pickRandomMessage();
  const previousFocus = document.activeElement;

  const backdrop = document.createElement('div');
  backdrop.className = 'exit-confirm-backdrop';

  const card = document.createElement('div');
  card.className = 'exit-confirm-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', TITLE_ELEMENT_ID);
  card.setAttribute('aria-describedby', BODY_ELEMENT_ID);

  const titleEl = document.createElement('h2');
  titleEl.id = TITLE_ELEMENT_ID;
  titleEl.className = 'exit-confirm-title';
  titleEl.textContent = message.title;

  const bodyEl = document.createElement('p');
  bodyEl.id = BODY_ELEMENT_ID;
  bodyEl.className = 'exit-confirm-body';
  bodyEl.textContent = message.body;

  const actionsEl = document.createElement('div');
  actionsEl.className = 'exit-confirm-actions';

  const stayBtn = document.createElement('button');
  stayBtn.type = 'button';
  stayBtn.className = 'exit-confirm-btn exit-confirm-btn-stay';
  stayBtn.textContent = 'נשאר לבשל';

  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'exit-confirm-btn exit-confirm-btn-exit';
  exitBtn.textContent = 'יוצא';

  actionsEl.appendChild(stayBtn);
  actionsEl.appendChild(exitBtn);

  card.appendChild(titleEl);
  card.appendChild(bodyEl);
  card.appendChild(actionsEl);
  backdrop.appendChild(card);

  const onKeyDown = (e) => {
    if (!activeState || activeState.closed) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeExitConfirmDialog('stay');
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const next = document.activeElement === stayBtn ? exitBtn : stayBtn;
      next.focus();
    }
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      closeExitConfirmDialog('stay');
    }
  });

  stayBtn.addEventListener('click', () => {
    closeExitConfirmDialog('stay');
  });

  exitBtn.addEventListener('click', () => {
    closeExitConfirmDialog('exit');
  });

  activeState = {
    backdrop,
    onStay,
    onExit,
    previousFocus,
    onKeyDown,
    closed: false
  };

  document.addEventListener('keydown', onKeyDown, true);
  document.body.appendChild(backdrop);
  stayBtn.focus();
}
