import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../app.js';

type FirstRunMod = typeof import('../../../../public/first-run-install-prompt.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

class MockElement {
  tagName: string;
  id = '';
  disabled = false;
  style = { cssText: '' };
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(e?: any) => any>>();
  childrenMap = new Map<string, MockElement>();
  imgNodes: MockElement[] = [];
  removed = false;
  private _innerHTML = '';

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(html: string) {
    this._innerHTML = String(html);
    this.childrenMap.clear();
    this.imgNodes = [];

    const idMatches = this._innerHTML.matchAll(/id="([^"]+)"/g);
    for (const match of idMatches) {
      const childId = match[1];
      if (!this.childrenMap.has(childId)) {
        const el = new MockElement('div');
        el.id = childId;
        this.childrenMap.set(childId, el);
      }
    }

    const imgMatches = this._innerHTML.matchAll(/<img\b[^>]*data-ios-step="(\d+)"[^>]*>/g);
    for (const match of imgMatches) {
      const img = new MockElement('img');
      img.setAttribute('data-ios-step', match[1]);
      const srcMatch = match[0].match(/src="([^"]+)"/);
      if (srcMatch) img.setAttribute('src', srcMatch[1]);
      const altMatch = match[0].match(/alt="([^"]+)"/);
      if (altMatch) img.setAttribute('alt', altMatch[1]);
      this.imgNodes.push(img);
    }
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string) {
    return this.attributes.has(name) ? this.attributes.get(name)! : null;
  }

  addEventListener(type: string, fn: (e?: any) => any) {
    const arr = this.listeners.get(type) || [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }

  removeEventListener(type: string, fn: (e?: any) => any) {
    const arr = this.listeners.get(type) || [];
    this.listeners.set(
      type,
      arr.filter((item) => item !== fn)
    );
  }

  async click() {
    const handlers = this.listeners.get('click') || [];
    for (const fn of handlers) {
      await fn({ target: this });
    }
  }

  querySelector(selector: string): MockElement | null {
    if (selector.startsWith('#')) {
      const targetId = selector.slice(1);
      return this.childrenMap.get(targetId) || null;
    }
    return null;
  }

  querySelectorAll(selector: string): MockElement[] {
    if (selector === 'img[data-ios-step]') {
      return [...this.imgNodes];
    }
    return [];
  }

  remove() {
    this.removed = true;
  }
}

function setupDomEnvironment() {
  const prevDocument = (globalThis as any).document;
  const prevWindow = (globalThis as any).window;
  const prevLocalStorage = (globalThis as any).localStorage;
  const prevMutationObserver = (globalThis as any).MutationObserver;

  const storage = createMemoryStorage();
  const appended: MockElement[] = [];

  const mockDocument = {
    body: {
      classList: { contains: () => false },
      appendChild(el: MockElement) {
        appended.push(el);
        return el;
      },
    },
    documentElement: {
      classList: { contains: () => false },
    },
    createElement(tag: string) {
      return new MockElement(tag);
    },
    getElementById(id: string) {
      return appended.find((el) => !el.removed && el.id === id) || null;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  class MockMutationObserver {
    observe() {}
    disconnect() {}
  }

  (globalThis as any).document = mockDocument;
  (globalThis as any).window = { __appNavStack: { push() {}, remove() {} } };
  (globalThis as any).localStorage = storage;
  (globalThis as any).MutationObserver = MockMutationObserver;

  return {
    storage,
    getModal: () => mockDocument.getElementById('first-run-install-modal'),
    restore() {
      (globalThis as any).document = prevDocument;
      (globalThis as any).window = prevWindow;
      (globalThis as any).localStorage = prevLocalStorage;
      (globalThis as any).MutationObserver = prevMutationObserver;
    },
  };
}

describe('MyRecipesApp v2.5.5 (Build 69) — First-Run PWA Install Prompt (Criteria A-F)', () => {
  let firstRunMod: FirstRunMod;

  before(async () => {
    firstRunMod = await import('../../../../public/first-run-install-prompt.js');
  });

  it('Criterion A (iOS Safari): detects ios, shows modal with step1..3 PNGs + dismiss CTA, sets installPromptSeen', async () => {
    const {
      INSTALL_PROMPT_SEEN_KEY,
      detectInstallPlatform,
      shouldShowFirstRunInstallPrompt,
      openFirstRunInstallPrompt,
    } = firstRunMod;
    console.log('[TEST START]: Criterion A — iOS Safari first-run install prompt');
    const env = setupDomEnvironment();
    try {
      assert.equal(detectInstallPlatform(IOS_UA, false), 'ios');
      assert.equal(
        shouldShowFirstRunInstallPrompt({ ua: IOS_UA, isStandalone: false, storage: env.storage }),
        true
      );

      openFirstRunInstallPrompt({ platform: 'ios' });
      const modal = env.getModal();
      assert.ok(modal, 'Expected #first-run-install-modal to be rendered in DOM');
      assert.match(modal.innerHTML, /ios-install-step1-light\.png/);
      assert.match(modal.innerHTML, /ios-install-step2-light\.png/);
      assert.match(modal.innerHTML, /ios-install-step3-light\.png/);
      assert.match(modal.innerHTML, /המשך בדפדפן/);

      const dismissBtn = modal.querySelector('#first-run-install-dismiss');
      assert.ok(dismissBtn, 'Expected #first-run-install-dismiss button');
      await dismissBtn.click();

      assert.equal(env.storage.getItem(INSTALL_PROMPT_SEEN_KEY), '1');
      assert.equal(env.getModal(), null, 'Expected modal to be removed after dismiss');
      assert.equal(
        shouldShowFirstRunInstallPrompt({ ua: IOS_UA, isStandalone: false, storage: env.storage }),
        false
      );
      console.log('[ASSERT]: Criterion A verified (iOS detection, 3 PNGs, dismiss CTA, installPromptSeen=1)');
      console.log('[TEST END]: Criterion A PASS');
    } finally {
      env.restore();
    }
  });

  it('Criterion B (Android Chrome): native deferredPrompt flow and null-prompt manual fallback', async () => {
    const {
      INSTALL_PROMPT_SEEN_KEY,
      detectInstallPlatform,
      shouldShowFirstRunInstallPrompt,
      openFirstRunInstallPrompt,
    } = firstRunMod;
    console.log('[TEST START]: Criterion B — Android Chrome native prompt + null fallback');
    const env = setupDomEnvironment();
    try {
      assert.equal(detectInstallPlatform(ANDROID_UA, false), 'android');
      assert.equal(
        shouldShowFirstRunInstallPrompt({ ua: ANDROID_UA, isStandalone: false, storage: env.storage }),
        true
      );

      let promptCalls = 0;
      let cleared = false;
      let installedChoice: any = null;
      const deferredPrompt = {
        async prompt() {
          promptCalls += 1;
        },
        userChoice: Promise.resolve({ outcome: 'accepted' }),
      };

      openFirstRunInstallPrompt({
        platform: 'android',
        getDeferredPrompt: () => deferredPrompt,
        clearDeferredPrompt: () => {
          cleared = true;
        },
        onInstalled: (choice) => {
          installedChoice = choice;
        },
      });

      const modal = env.getModal();
      assert.ok(modal, 'Expected Android #first-run-install-modal');
      const primaryBtn = modal.querySelector('#first-run-install-primary');
      assert.ok(primaryBtn, 'Expected #first-run-install-primary button');
      await primaryBtn.click();

      assert.equal(promptCalls, 1);
      assert.equal(cleared, true);
      assert.deepEqual(installedChoice, { outcome: 'accepted' });
      assert.equal(env.storage.getItem(INSTALL_PROMPT_SEEN_KEY), '1');
      assert.equal(env.getModal(), null, 'Expected modal to close after native prompt');

      // Fallback branch when deferredPrompt is null
      env.storage.clear();
      openFirstRunInstallPrompt({
        platform: 'android',
        getDeferredPrompt: () => null,
      });

      const fallbackModal = env.getModal();
      assert.ok(fallbackModal, 'Expected Android modal for fallback test');
      assert.match(fallbackModal.innerHTML, /📲 התקן את האפליקציה/);
      const fallbackPrimaryBtn = fallbackModal.querySelector('#first-run-install-primary');
      assert.ok(fallbackPrimaryBtn);
      await fallbackPrimaryBtn.click();

      const bodyEl = fallbackModal.querySelector('#first-run-install-body');
      assert.ok(bodyEl, 'Expected #first-run-install-body');
      assert.match(bodyEl.innerHTML, /הוסף למסך הבית/);
      console.log('[ASSERT]: Criterion B verified (deferredPrompt.prompt() + userChoice + null fallback guide)');
      console.log('[TEST END]: Criterion B PASS');
    } finally {
      env.restore();
    }
  });

  it('Criterion C (Standalone): returns standalone and suppresses prompt', () => {
    const { detectInstallPlatform, shouldShowFirstRunInstallPrompt } = firstRunMod;
    console.log('[TEST START]: Criterion C — Standalone mode suppression');
    const storage = createMemoryStorage();
    assert.equal(detectInstallPlatform(IOS_UA, true), 'standalone');
    assert.equal(shouldShowFirstRunInstallPrompt({ ua: IOS_UA, isStandalone: true, storage }), false);
    console.log('[ASSERT]: Criterion C verified (standalone detection and prompt suppression)');
    console.log('[TEST END]: Criterion C PASS');
  });

  it('Criterion D (Second visit & permanent entry point): suppresses when seen=1 and app.html has permanent buttons', () => {
    const { INSTALL_PROMPT_SEEN_KEY, shouldShowFirstRunInstallPrompt } = firstRunMod;
    console.log('[TEST START]: Criterion D — Second visit suppression & permanent UI entry points');
    const storage = createMemoryStorage();
    storage.setItem(INSTALL_PROMPT_SEEN_KEY, '1');
    assert.equal(shouldShowFirstRunInstallPrompt({ ua: IOS_UA, isStandalone: false, storage }), false);
    assert.equal(shouldShowFirstRunInstallPrompt({ ua: ANDROID_UA, isStandalone: false, storage }), false);

    const appHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'app.html'), 'utf8');
    const cardMatch = appHtml.match(/<div[^>]*id="pwa-install-card"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/);
    assert.ok(cardMatch, 'Expected #pwa-install-card in public/app.html');
    assert.match(cardMatch[0], /id="permanent-install-guide-btn"/);
    assert.match(appHtml, /id="ios-install-read-more-btn"/);
    console.log('[ASSERT]: Criterion D verified (seen=1 suppression, #permanent-install-guide-btn in #pwa-install-card, #ios-install-read-more-btn)');
    console.log('[TEST END]: Criterion D PASS');
  });

  it('Criterion E (Desktop & Build 69): returns other, suppresses prompt, preserves v2.5.5 (Build 69)', () => {
    const { detectInstallPlatform, shouldShowFirstRunInstallPrompt } = firstRunMod;
    console.log('[TEST START]: Criterion E — Desktop suppression & Build 69 label');
    const storage = createMemoryStorage();
    assert.equal(detectInstallPlatform(DESKTOP_UA, false), 'other');
    assert.equal(
      shouldShowFirstRunInstallPrompt({ ua: DESKTOP_UA, isStandalone: false, storage }),
      false
    );

    const appHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'app.html'), 'utf8');
    assert.match(appHtml, /v2\.5\.5 \(Build 69\)/);
    console.log('[ASSERT]: Criterion E verified (desktop=other, prompt=false, app.html has v2.5.5 (Build 69))');
    console.log('[TEST END]: Criterion E PASS');
  });

  it('Backend & SW: Fastify serves /first-run-install-prompt.js (200) and sw.js has SW_REV=firstinstall1 + Build 69', async () => {
    console.log('[TEST START]: Backend & SW — Fastify route and Service Worker revision');
    const swJs = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
    assert.match(swJs, /const SW_REV = 'firstinstall1';/);
    assert.match(swJs, /const CACHE_VERSION = 'v2\.5\.5 \(Build 69\)';/);

    const app = buildApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/first-run-install-prompt.js' });
      assert.equal(res.statusCode, 200);
      assert.match(String(res.headers['content-type'] || ''), /application\/javascript/);
      assert.match(res.body, /openFirstRunInstallPrompt/);
      console.log('[ASSERT]: Fastify /first-run-install-prompt.js (200) and sw.js SW_REV=firstinstall1 + v2.5.5 (Build 69) verified');
      console.log('[TEST END]: Backend & SW PASS');
    } finally {
      await app.close();
    }
  });
});
