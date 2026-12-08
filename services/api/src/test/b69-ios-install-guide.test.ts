import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');
const IOS_IMG_DIR = path.join(PUBLIC_DIR, 'img', 'ios-install');

const EXPECTED_IMAGES = [
  'ios-install-step1-light.png',
  'ios-install-step2-light.png',
  'ios-install-step3-light.png',
  'ios-install-step1-dark.png',
  'ios-install-step2-dark.png',
  'ios-install-step3-dark.png',
];

describe('MyRecipesApp v2.5.5 (Build 69) — iOS Install Guide Images & SW Precache', () => {
  it('1. All 6 PNG screenshots exist in public/img/ios-install/', () => {
    console.log('[TEST START]: 1. Verify all 6 iOS install guide PNGs exist');
    for (const filename of EXPECTED_IMAGES) {
      const fullPath = path.join(IOS_IMG_DIR, filename);
      assert.ok(fs.existsSync(fullPath), `Expected PNG to exist: ${fullPath}`);
      const stat = fs.statSync(fullPath);
      assert.ok(stat.size > 0, `Expected PNG to be non-empty: ${filename}`);
    }
    console.log('[ASSERT]: All 6 PNG files exist and are non-empty in public/img/ios-install/');
    console.log('[TEST END]: 1. PASS');
  });

  it('2. public/ios-install-guide.js uses real PNGs, theme observer, lazy attrs, share SVG, lightbox, and close button', () => {
    console.log('[TEST START]: 2. Verify public/ios-install-guide.js implementation');
    const guideJs = fs.readFileSync(path.join(PUBLIC_DIR, 'ios-install-guide.js'), 'utf8');

    assert.equal(/buildStep[123]Svg/.test(guideJs), false, 'Inline step SVG mockups (buildStep1Svg etc.) must be removed');
    assert.match(guideJs, /\/img\/ios-install\/ios-install-step\$\{stepNumber\}-\$\{theme\}\.png/);
    assert.match(guideJs, /step:\s*1/);
    assert.match(guideJs, /step:\s*2/);
    assert.match(guideJs, /step:\s*3/);
    assert.match(guideJs, /'dark'\s*:\s*'light'/);

    assert.match(guideJs, /dark-theme/);
    assert.match(guideJs, /MutationObserver/);
    assert.match(guideJs, /width="473"/);
    assert.match(guideJs, /height="1024"/);
    assert.match(guideJs, /loading="lazy"/);
    assert.match(guideJs, /decoding="async"/);
    assert.match(guideJs, /buildShareIconSvg\(\)/);
    assert.match(guideJs, /<svg\b/);
    assert.match(guideJs, /openImageLightbox/);
    assert.match(guideJs, /הבנתי, סגור/);

    console.log('[ASSERT]: ios-install-guide.js verified with 6-PNG dynamic mapping, MutationObserver, dimensions, lazy/async, share SVG, lightbox, and close CTA');
    console.log('[TEST END]: 2. PASS');
  });

  it('3. public/sw.js bumps SW_REV, keeps CACHE_VERSION, precaches all 6 PNGs, and activates immediately', () => {
    console.log('[TEST START]: 3. Verify public/sw.js revision, version, precache list, and activation');
    const swJs = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');

    assert.match(swJs, /const CACHE_VERSION = 'v2\.5\.5 \(Build 69\)';/);
    assert.equal(/const SW_REV = 'exit3';/.test(swJs), false, 'SW_REV must be bumped from exit3');
    assert.match(swJs, /const SW_REV = '[a-zA-Z0-9_-]+';/);

    for (const filename of EXPECTED_IMAGES) {
      assert.ok(
        swJs.includes(`/img/ios-install/${filename}`),
        `Expected APP_SHELL_URLS in sw.js to include /img/ios-install/${filename}`
      );
    }

    assert.match(swJs, /self\.skipWaiting\(\)/);
    assert.match(swJs, /self\.clients\.claim\(\)/);
    assert.match(swJs, /caches\.delete\(key\)/);

    console.log('[ASSERT]: sw.js SW_REV=iosguide1, CACHE_VERSION=v2.5.5 (Build 69), 6 PNGs precached, skipWaiting + clients.claim verified');
    console.log('[TEST END]: 3. PASS');
  });

  it('4. Fastify serves /ios-install-guide.js (200) and /img/ios-install/*.png (200 image/png) and rejects invalid paths', async () => {
    console.log('[TEST START]: 4. Verify Fastify routes for ios-install-guide.js and /img/ios-install/:file');
    const app = buildApp();
    try {
      const jsRes = await app.inject({ method: 'GET', url: '/ios-install-guide.js' });
      assert.equal(jsRes.statusCode, 200);
      assert.match(String(jsRes.headers['content-type'] || ''), /application\/javascript/);

      const imgRes = await app.inject({
        method: 'GET',
        url: '/img/ios-install/ios-install-step1-light.png',
      });
      assert.equal(imgRes.statusCode, 200);
      assert.equal(imgRes.headers['content-type'], 'image/png');
      assert.match(String(imgRes.headers['cache-control'] || ''), /max-age=86400/);
      assert.ok(imgRes.rawPayload.length > 0);

      const badRes = await app.inject({
        method: 'GET',
        url: '/img/ios-install/not-a-png.txt',
      });
      assert.equal(badRes.statusCode, 404);

      console.log('[ASSERT]: Fastify /ios-install-guide.js (200), /img/ios-install/ios-install-step1-light.png (200 image/png), and invalid filename (404) verified');
      console.log('[TEST END]: 4. PASS');
    } finally {
      await app.close();
    }
  });
});
