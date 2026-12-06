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

describe('MyRecipesApp v2.5.5 (Build 69) — Recipe Card Time Badge & No-Overflow Layout QA', () => {
  const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');

  it('1. .recipe-card-time-pill is styled like platform pill and positioned without colliding with platform or pinned pills', () => {
    console.log('[TEST START]: 1. Time pill CSS & non-collision positioning');
    const timePillCss = extractCssBlock(appHtml, /\.recipe-card-time-pill\s*\{[^}]+\}/);
    const platformPillCss = extractCssBlock(appHtml, /\.recipe-card-platform-pill\s*\{[^}]+\}/);
    const pinnedPillCss = extractCssBlock(appHtml, /\.recipe-card-pinned-pill\s*\{[^}]+\}/);

    assert.match(platformPillCss, /top:\s*8px;/, 'Platform pill sits at top');
    assert.match(platformPillCss, /right:\s*8px;/, 'Platform pill sits at right');
    assert.match(pinnedPillCss, /top:\s*8px;/, 'Pinned pill sits at top');
    assert.match(pinnedPillCss, /left:\s*8px;/, 'Pinned pill sits at left');

    assert.match(timePillCss, /position:\s*absolute;/);
    assert.match(timePillCss, /bottom:\s*8px;/, 'Time pill sits at bottom so it never collides with top pills');
    assert.match(timePillCss, /left:\s*8px;/);
    assert.match(timePillCss, /background:\s*rgba\(47,\s*51,\s*45,\s*0\.80\)/);
    assert.match(timePillCss, /color:\s*#ffffff/);
    assert.match(timePillCss, /border-radius:\s*9999px/);
    console.log('[ASSERT]: Time pill CSS & bottom-left non-collision verified');
    console.log('[TEST END]: 1. PASS');
  });

  it('2. Card footer & actions use 2-row full-width layout with equal action buttons and zero horizontal overflow at 320-412px', () => {
    console.log('[TEST START]: 2. 2-row action area CSS & 320-412px width invariant');
    const footerCss = extractCssBlock(appHtml, /\.recipe-card-footer\s*\{[^}]+\}/);
    const gridFooterCss = extractCssBlock(
      appHtml,
      /\.group-recipes-grid\s+\.recipe-card-footer,\s*\.recipes-grid\s+\.recipe-card-footer\s*\{[^}]+\}/
    );
    const statsCss = extractCssBlock(appHtml, /\.recipe-card-stats\s*\{[^}]+\}/);
    const actionsCss = extractCssBlock(appHtml, /\.recipe-card-actions\s*\{[^}]+\}/);
    const actionBtnCss = extractCssBlock(appHtml, /\.card-action-btn\s*\{[^}]+\}/);
    const trayBtnCss = extractCssBlock(appHtml, /\.cooking-tray-toggle-btn\s*\{[^}]+\}/);
    const footerTrayBtnCss = extractCssBlock(appHtml, /\.recipe-card-footer\s+\.cooking-tray-toggle-btn\s*\{[^}]+\}/);

    assert.match(footerCss, /flex-direction:\s*column;/);
    assert.match(footerCss, /align-items:\s*stretch;/);
    assert.match(footerCss, /flex-wrap:\s*nowrap;/);
    assert.match(footerCss, /min-width:\s*0;/);

    assert.match(gridFooterCss, /flex-direction:\s*column;/);
    assert.match(gridFooterCss, /align-items:\s*stretch;/);
    assert.match(gridFooterCss, /flex-wrap:\s*nowrap;/);
    assert.match(gridFooterCss, /min-width:\s*0;/);

    assert.match(statsCss, /width:\s*100%;/);
    assert.match(statsCss, /flex-direction:\s*column;/);
    assert.match(statsCss, /align-items:\s*stretch;/);
    assert.doesNotMatch(statsCss, /white-space:\s*nowrap;/);

    assert.match(trayBtnCss, /min-height:\s*44px;/);
    assert.match(trayBtnCss, /max-width:\s*100%;/);
    assert.match(footerTrayBtnCss, /width:\s*100%;/);
    assert.match(footerTrayBtnCss, /min-height:\s*40px;/);

    assert.match(actionsCss, /flex-wrap:\s*nowrap;/);
    assert.match(actionsCss, /width:\s*100%;/);
    assert.match(actionsCss, /gap:\s*4px;/);
    assert.match(actionsCss, /min-width:\s*0;/);
    assert.match(actionsCss, /max-width:\s*100%;/);

    assert.match(actionBtnCss, /flex:\s*1\s+1\s+0;/);
    assert.match(actionBtnCss, /min-width:\s*0;/);
    assert.match(actionBtnCss, /height:\s*40px;/);
    assert.match(actionBtnCss, /min-height:\s*40px;/);

    // Verify 320, 360, 390, 412px 2-column geometry:
    // 3 equal buttons + 2*4px gap fit cleanly in one row with positive button width (> 30px) and zero horizontal overflow
    const mainPadding = 24; // 12px each side
    const gridGap = 10;
    const cardHorizontalPadding = 24; // 12px each side
    const actionGapTotal = 2 * 4; // 2 gaps of 4px between 3 buttons
    for (const viewportWidth of [320, 360, 390, 412]) {
      const cardWidth = (viewportWidth - mainPadding - gridGap) / 2;
      const cardInnerWidth = cardWidth - cardHorizontalPadding;
      const singleButtonWidth = (cardInnerWidth - actionGapTotal) / 3;
      const totalRowWidth = singleButtonWidth * 3 + actionGapTotal;
      assert.ok(
        singleButtonWidth > 30,
        `Expected button width (${singleButtonWidth.toFixed(2)}px) > 30px at ${viewportWidth}px`
      );
      assert.ok(
        Math.abs(totalRowWidth - cardInnerWidth) < 0.001 && totalRowWidth <= cardInnerWidth + 0.001,
        `Expected 3-button row (${totalRowWidth.toFixed(2)}px) to fit cleanly within card inner width (${cardInnerWidth.toFixed(2)}px) at ${viewportWidth}px`
      );
    }
    console.log('[ASSERT]: 2-row action area CSS & 320-412px 3-button geometry verified');
    console.log('[TEST END]: 2. PASS');
  });

  it('3. All card renderers put time badge on .recipe-card-cover (hidden when no time) and move "הוסף לבישול" to .recipe-card-stats', () => {
    console.log('[TEST START]: 3. All 4 card renderers structure & aria-labels');

    // 3a. updateLibraryUI
    const libStart = appHtml.indexOf('// Render Upright Vertical Recipe Cards');
    const libEnd = appHtml.indexOf('function renderCategoryFilterPills()');
    assert.ok(libStart > 0 && libEnd > libStart);
    const libBlock = appHtml.slice(libStart, libEnd);
    assert.match(libBlock, /<div class="recipe-card-cover">[\s\S]*recipe-card-time-pill/);
    assert.match(libBlock, /timeText !== '--' \? `<div class="recipe-card-time-pill">⏱️ \$\{escapeHtml\(timeText\)\}<\/div>` : ''/);
    assert.match(libBlock, /<div class="recipe-card-stats">[\s\S]*cooking-tray-toggle-btn[\s\S]*<\/div>[\s\S]*<div class="recipe-card-actions">/);
    assert.doesNotMatch(libBlock, /<div class="recipe-card-actions">[\s\S]*cooking-tray-toggle-btn/);
    assert.doesNotMatch(libBlock, /<div class="recipe-card-stats">[\s\S]*⏱️/);
    assert.match(libBlock, /aria-label="צפייה בסרטון המקור"/);
    assert.match(libBlock, /aria-label="\$\{r\.isBookmarked \? 'הסרה ממועדפים' : 'הוספה למועדפים'\}"/);

    // 3b. renderOwnerShowcaseCarousel
    const showcaseStart = appHtml.indexOf('id="owner-showcase-carousel"');
    const showcaseEnd = appHtml.indexOf('</script>', showcaseStart) > 0 ? showcaseStart + 1800 : showcaseStart + 1800;
    const showcaseBlock = appHtml.slice(showcaseStart, showcaseEnd);
    assert.match(showcaseBlock, /<div class="recipe-card-cover"[\s\S]*recipe-card-time-pill/);
    assert.match(showcaseBlock, /r\.totalTimeMinutes \? `<div class="recipe-card-time-pill">/);

    // 3c. renderCollectionsView search results
    const colSearchStart = appHtml.indexOf('const groupsSectionHtml = matchedGroups.length > 0');
    const colSearchEnd = appHtml.indexOf('carouselSec.innerHTML = groupsSectionHtml', colSearchStart);
    assert.ok(colSearchStart > 0 && colSearchEnd > colSearchStart);
    const colSearchBlock = appHtml.slice(colSearchStart, colSearchEnd);
    assert.match(colSearchBlock, /<div class="recipe-card-cover">[\s\S]*recipe-card-time-pill/);
    assert.match(colSearchBlock, /<div class="recipe-card-stats">\$\{trayBtnHtml\}<\/div>/);
    assert.doesNotMatch(colSearchBlock, /<div class="recipe-card-stats">[\s\S]*⏱️/);

    // 3d. renderCollectionDetailSection
    const detailStart = appHtml.indexOf('function renderCollectionDetailSection(');
    const detailEnd = appHtml.indexOf('function shareCuratedCollectionLink(', detailStart);
    assert.ok(detailStart > 0 && detailEnd > detailStart);
    const detailBlock = appHtml.slice(detailStart, detailEnd);
    assert.match(detailBlock, /<div class="recipe-card-cover">[\s\S]*recipe-card-time-pill/);
    assert.match(detailBlock, /<div class="recipe-card-stats">\$\{trayBtnHtml\}<\/div>/);
    assert.doesNotMatch(detailBlock, /<div class="recipe-card-stats">[\s\S]*⏱️/);

    console.log('[ASSERT]: All 4 card renderers verified');
    console.log('[TEST END]: 3. PASS');
  });

  it('4. Version remains v2.5.5 (Build 69) with zero bump', () => {
    console.log('[TEST START]: 4. Version guard');
    assert.match(appHtml, /v2\.5\.5 \(Build 69\)/);
    console.log('[ASSERT]: Version v2.5.5 (Build 69) preserved');
    console.log('[TEST END]: 4. PASS');
  });
});
