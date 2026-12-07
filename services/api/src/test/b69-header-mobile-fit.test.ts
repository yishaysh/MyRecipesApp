import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');

function extractCssBlock(html: string, selectorRegex: RegExp): string {
  const m = html.match(selectorRegex);
  assert.ok(m, `Expected CSS block matching ${selectorRegex}`);
  return m[0];
}

function extractMediaBlock(html: string, maxWidthPx: number): string {
  const needle = `@media (max-width: ${maxWidthPx}px) {`;
  const start = html.indexOf(needle);
  assert.ok(start !== -1, `Expected ${needle} block`);
  let depth = 0;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') {
      depth--;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  assert.fail(`Unclosed ${needle} block`);
}

describe('MyRecipesApp v2.5.5 (Build 69) — Header & Search Bar Mobile Fit QA', () => {
  const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');

  it('1. .top-nav-brand and .top-nav-title prevent flex overflow on narrow viewports', () => {
    console.log('[TEST START]: 1. Top nav brand & title mobile fit');
    const brandCss = extractCssBlock(appHtml, /\.top-nav-brand\s*\{[^}]+\}/);
    const titleCss = extractCssBlock(appHtml, /\.top-nav-title\s*\{[^}]+\}/);

    assert.match(brandCss, /min-width:\s*0;/);
    assert.match(titleCss, /font-size:\s*clamp\([^)]+\);/);
    assert.match(titleCss, /white-space:\s*nowrap;/);
    assert.match(titleCss, /min-width:\s*0;/);
    assert.match(titleCss, /overflow:\s*hidden;/);
    assert.match(titleCss, /text-overflow:\s*ellipsis;/);
    console.log('[ASSERT]: .top-nav-brand min-width:0 and .top-nav-title clamp/ellipsis verified');
    console.log('[TEST END]: 1. PASS');
  });

  it('2. .search-section, .search-bar-wrap, and .search-input enforce min-width: 0 and box-sizing', () => {
    console.log('[TEST START]: 2. Search bar mobile fit');
    const sectionCss = extractCssBlock(appHtml, /\.search-section\s*\{[^}]+\}/);
    const wrapCss = extractCssBlock(appHtml, /\.search-bar-wrap\s*\{[^}]+\}/);
    const inputCss = extractCssBlock(appHtml, /\.search-input\s*\{[^}]+\}/);

    assert.match(sectionCss, /max-width:\s*100%;/);
    assert.match(sectionCss, /box-sizing:\s*border-box;/);
    assert.match(wrapCss, /min-width:\s*0;/);
    assert.match(inputCss, /min-width:\s*0;/);
    console.log('[ASSERT]: .search-section, .search-bar-wrap, and .search-input constraints verified');
    console.log('[TEST END]: 2. PASS');
  });

  it('3. @media (max-width: 380px) tightens header/search controls and v2.5.5 (Build 69) is unchanged', () => {
    console.log('[TEST START]: 3. 380px breakpoint & Build 69 version badge');
    const media380 = extractMediaBlock(appHtml, 380);

    assert.match(media380, /\.top-nav\s*\{[^}]+\}/);
    assert.match(media380, /\.top-nav-badge\s*\{[^}]+\}/);
    assert.match(media380, /\.search-section\s*\{[^}]+\}/);
    assert.match(media380, /\.favorites-toggle-btn\s*\{[^}]+\}/);
    assert.match(appHtml, /<span class="top-nav-badge">v2\.5\.5 \(Build 69\)<\/span>/);
    console.log('[ASSERT]: @media (max-width: 380px) rules and v2.5.5 (Build 69) verified');
    console.log('[TEST END]: 3. PASS');
  });
});
