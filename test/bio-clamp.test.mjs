// Poet biography clamp: pure sizing decisions and the markup rules behind the 展开 / 收起 button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const MP = fileURLToPath(new URL('../miniprogram/', import.meta.url));
const read = (p) => readFileSync(MP + p, 'utf8');
const B = require('../miniprogram/shared/bioClamp.js');

test('three lines of biography text are 70px tall on a 375px phone and scale with the screen', () => {
  assert.ok(Math.abs(B.linesHeightPx(375) - 70.2) < 1e-9);
  assert.ok(Math.abs(B.linesHeightPx(750) - 140.4) < 1e-9);
  assert.equal(B.linesHeightPx(375, 1) * 3, B.linesHeightPx(375));
});

test('bioLayout: only text taller than three lines gets the button', () => {
  const w = 375;
  const three = B.linesHeightPx(w);
  assert.equal(B.bioLayout({ fullHeightPx: three, windowWidth: w }).long, false, 'exactly three lines fits');
  assert.equal(B.bioLayout({ fullHeightPx: three + 1.5, windowWidth: w }).long, false, 'measuring noise is tolerated');
  assert.equal(B.bioLayout({ fullHeightPx: three + 23.4, windowWidth: w }).long, true, 'a fourth line needs it');
  assert.equal(B.bioLayout({ fullHeightPx: 23.4, windowWidth: w }).long, false, 'one line is plain text');
  const l = B.bioLayout({ fullHeightPx: 301.2, windowWidth: w });
  assert.deepEqual([l.collapsedPx, l.fullPx], [three, 302]);
});

test('estimateLines (fallback when nothing can be measured) grows with length and shrinks with width', () => {
  const short = B.estimateLines(30, 335, 375);
  const long = B.estimateLines(300, 335, 375);
  assert.ok(short <= 3 && long > 3);
  assert.ok(B.estimateLines(300, 200, 375) > long);
  assert.equal(B.estimateLines(0, 335, 375), 0);
});

test('markup: the toggle is its own 44px+ button, the sheet drag handle is separate, the body scrolls', () => {
  const wxml = read('components/poet-sheet/index.wxml');
  const css = read('components/poet-sheet/index.wxss');
  // The tap handler is on the button itself, not on a wrapper holding selectable text.
  assert.match(wxml, /<view class="bio-more" wx:if="\{\{bioLong\}\}"[^>]*bindtap="toggleBio"/);
  assert.doesNotMatch(wxml, /<view class="bio(?: [^"]*)?"[^>]*bindtap="toggleBio"/, 'the whole biography is not the tap target');
  assert.match(wxml, /<text>\{\{bioExpanded \? '收起' : '展开'\}\}<\/text>/);
  assert.match(wxml, /<text user-select="\{\{bioExpanded\}\}">\{\{bio\}\}<\/text>/, 'text is selectable only once expanded, so it cannot swallow the tap while collapsed');
  const more = css.match(/\.bio-more \{([^}]*)\}/)[1];
  assert.ok(Number(more.match(/height: (\d+)rpx/)[1]) >= 88, 'at least 44px at 375px wide');
  assert.match(more, /color: #f3d58a/);
  // Collapsed = clamp on a view (not on <text>, where it is unreliable) plus a clipped, transitioned height.
  assert.match(wxml, /<view class="bio-text \{\{bioClamp \? 'clamp' : ''\}\}"><text/);
  assert.match(css, /\.bio-text\.clamp \{[^}]*-webkit-line-clamp: 3/);
  assert.match(css, /\.bio-clip \{[^}]*overflow: hidden;[^}]*transition: max-height 0\.42s ease-out/);
  assert.match(wxml, /<view class="bio-clip" style="max-height: \{\{bioMax\}\}px;">/);
  assert.match(css, /\.bio-measure \{[^}]*visibility: hidden[^}]*pointer-events: none/);
  assert.match(css, /\.bio-arrow \{[^}]*transition: transform 0\.42s ease-out/);
  // Gestures: dragging the bar closes, the content area is a scroll-view of its own.
  assert.match(wxml, /<view\s+class="top"[^>]*\{\{drag\.touchStart\}\}/, 'the drag zone is the top part; the scroll area below is separate');
  assert.match(wxml, /<scroll-view class="body" scroll-y="\{\{tier !== 0\}\}"/);
  const topZone = wxml.slice(wxml.indexOf('class="top"'), wxml.indexOf('<scroll-view class="body"'));
  assert.doesNotMatch(topZone, /bio/);
  assert.ok(wxml.indexOf('class="bio ') > wxml.indexOf('<scroll-view class="body"'), 'the biography lives inside the scrolling body');
});

test('the old line-clamp-on-text pattern is gone', () => {
  const css = read('components/poet-sheet/index.wxss');
  assert.ok(!/\.bio-text \{[^}]*-webkit-line-clamp/.test(css), 'clamp is only applied through .clamp on a view');
  assert.ok(!/\.bio\.expanded \.bio-text/.test(css));
});
