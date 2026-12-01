import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const SWIPE_TRACK_PATH = path.join(REPO_ROOT, 'public', 'library-swipe-track.js');
const APP_HTML_PATH = path.join(REPO_ROOT, 'public', 'app.html');

describe('v2.5.2 Library Card-Stack Swipe Regression Suite', () => {
  it('1. resolveSwipeTarget handles RTL directions, 25% threshold, flick velocity, and vertical/cancel guards', async () => {
    console.log('[TEST START] resolveSwipeTarget RTL & threshold physics');
    const mod = await import(pathToFileURL(SWIPE_TRACK_PATH).href);
    const { resolveSwipeTarget } = mod;
    assert.equal(typeof resolveSwipeTarget, 'function', 'resolveSwipeTarget must be exported');

    // RTL: grid (left) -> collections (right) requires dx > 0
    const commitToCollections = resolveSwipeTarget({
      startMode: 'grid',
      dx: 105,
      dy: 8,
      vx: 0.2,
      dt: 250,
      viewportWidth: 390
    });
    assert.equal(commitToCollections.validDirection, true);
    assert.equal(commitToCollections.commit, true);
    assert.equal(commitToCollections.targetMode, 'collections');

    // Slow short drag (< 25%) snaps back
    const snapBackGrid = resolveSwipeTarget({
      startMode: 'grid',
      dx: 55,
      dy: 5,
      vx: 0.05,
      dt: 400,
      viewportWidth: 390
    });
    assert.equal(snapBackGrid.commit, false);
    assert.equal(snapBackGrid.targetMode, 'grid');

    // Fast flick (< 25% distance but high velocity) commits
    const flickToCollections = resolveSwipeTarget({
      startMode: 'grid',
      dx: 48,
      dy: 4,
      vx: 0.65,
      dt: 70,
      viewportWidth: 390
    });
    assert.equal(flickToCollections.commit, true);
    assert.equal(flickToCollections.targetMode, 'collections');

    // RTL: collections (right) -> grid (left) requires dx < 0
    const commitToGrid = resolveSwipeTarget({
      startMode: 'collections',
      dx: -110,
      dy: 10,
      vx: -0.3,
      dt: 220,
      viewportWidth: 390
    });
    assert.equal(commitToGrid.validDirection, true);
    assert.equal(commitToGrid.commit, true);
    assert.equal(commitToGrid.targetMode, 'grid');

    // Wrong direction is ignored
    const wrongDir = resolveSwipeTarget({
      startMode: 'collections',
      dx: 140,
      dy: 0,
      vx: 0.5,
      dt: 200,
      viewportWidth: 390
    });
    assert.equal(wrongDir.validDirection, false);
    assert.equal(wrongDir.commit, false);
    assert.equal(wrongDir.targetMode, 'collections');

    // Vertical-dominant gesture is ignored
    const verticalDrag = resolveSwipeTarget({
      startMode: 'grid',
      dx: 50,
      dy: 130,
      vx: 0.2,
      dt: 200,
      viewportWidth: 390
    });
    assert.equal(verticalDrag.validDirection, false);
    assert.equal(verticalDrag.commit, false);

    // Cancelled drag always snaps back
    const cancelledDrag = resolveSwipeTarget({
      startMode: 'grid',
      dx: 200,
      dy: 0,
      vx: 0.9,
      dt: 100,
      viewportWidth: 390,
      cancelled: true
    });
    assert.equal(cancelledDrag.commit, false);
    assert.equal(cancelledDrag.targetMode, 'grid');
    console.log('[ASSERT] All resolveSwipeTarget cases passed');
    console.log('[TEST END] resolveSwipeTarget');
  });

  it('2. computeDragVisuals produces card-stack tilt (<= 8deg), incoming scale 0.95->1, and opacity 0.65->1', async () => {
    console.log('[TEST START] computeDragVisuals card-stack math');
    const mod = await import(pathToFileURL(SWIPE_TRACK_PATH).href);
    const { computeDragVisuals } = mod;
    assert.equal(typeof computeDragVisuals, 'function', 'computeDragVisuals must be exported');

    const start = computeDragVisuals({ fromMode: 'grid', progress: 1 });
    assert.equal(start.t, 0);
    assert.equal(start.outgoingTranslatePercent, 0);
    assert.equal(start.outgoingRotateDeg, 0);
    assert.ok(Math.abs(start.incomingScale - 0.95) < 1e-6);
    assert.ok(Math.abs(start.incomingOpacity - 0.65) < 1e-6);

    const mid = computeDragVisuals({ fromMode: 'grid', progress: 0.5 });
    assert.ok(Math.abs(mid.t - 0.5) < 1e-6);
    assert.ok(mid.outgoingTranslatePercent > 0);
    assert.ok(mid.outgoingRotateDeg > 0 && mid.outgoingRotateDeg <= 8);
    assert.ok(mid.incomingScale > 0.95 && mid.incomingScale < 1);
    assert.ok(mid.incomingOpacity > 0.65 && mid.incomingOpacity < 1);

    const endFly = computeDragVisuals({ fromMode: 'collections', progress: 1, flyOff: true });
    assert.equal(endFly.t, 1);
    assert.ok(endFly.outgoingTranslatePercent <= -100);
    assert.ok(Math.abs(endFly.outgoingRotateDeg) <= 8);
    assert.ok(Math.abs(endFly.incomingScale - 1) < 1e-6);
    assert.ok(Math.abs(endFly.incomingOpacity - 1) < 1e-6);
    assert.equal(endFly.indicatorPercent, -100);
    console.log('[ASSERT] Card-stack visual math verified');
    console.log('[TEST END] computeDragVisuals');
  });

  it('3. shouldIgnoreSwipeStart blocks nested scrollers, open collections, modals, and non-library tabs', async () => {
    console.log('[TEST START] shouldIgnoreSwipeStart guards');
    const mod = await import(pathToFileURL(SWIPE_TRACK_PATH).href);
    const { shouldIgnoreSwipeStart } = mod;
    assert.equal(typeof shouldIgnoreSwipeStart, 'function', 'shouldIgnoreSwipeStart must be exported');

    assert.equal(shouldIgnoreSwipeStart({}), false);
    assert.equal(shouldIgnoreSwipeStart({ touchCount: 2 }), true);
    assert.equal(shouldIgnoreSwipeStart({ isLibraryTabActive: false }), true);
    assert.equal(shouldIgnoreSwipeStart({ isCollectionOpen: true }), true);
    assert.equal(shouldIgnoreSwipeStart({ isModalOpen: true }), true);
    assert.equal(shouldIgnoreSwipeStart({ isBlockedTarget: true }), true);
    assert.equal(shouldIgnoreSwipeStart({ hasHorizontalScrollAncestor: true }), true);
    console.log('[ASSERT] All swipe-start guards verified');
    console.log('[TEST END] shouldIgnoreSwipeStart');
  });

  it('4. app.html & library-swipe-track.js wire setTab, pre-render both panes, touch-action: pan-y, and reduced-motion', () => {
    console.log('[TEST START] Static wiring & CSS assertions');
    const swipeSrc = fs.readFileSync(SWIPE_TRACK_PATH, 'utf8');
    const appHtml = fs.readFileSync(APP_HTML_PATH, 'utf8');

    assert.ok(swipeSrc.includes('setTab,'), 'library-swipe-track.js must export setTab on controller API');
    assert.ok(swipeSrc.includes('transform-origin: 50% 100%'), 'Card-stack must rotate from bottom center');
    assert.ok(swipeSrc.includes('prefers-reduced-motion: reduce'), 'Card-stack must respect prefers-reduced-motion');
    assert.ok(swipeSrc.includes('#library-filter-pills'), 'Swipe must ignore #library-filter-pills');
    assert.ok(swipeSrc.includes('touch-action: pan-y'), 'Swipe viewport must set touch-action: pan-y');

    assert.ok(appHtml.includes('touch-action: pan-y'), 'app.html must include touch-action: pan-y');
    assert.ok(
      appHtml.includes('window.__v250SwipeController.getMode() !== activeLibraryViewMode'),
      'applyLibraryViewModeUI must guard against re-entering setTab after swipe commit'
    );
    assert.ok(
      appHtml.includes("if (typeof renderCollectionsView === 'function') renderCollectionsView();"),
      'bootV250Modules must pre-render collections pane'
    );
    console.log('[ASSERT] Static wiring & CSS checks passed');
    console.log('[TEST END] Static wiring & CSS assertions');
  });
});
