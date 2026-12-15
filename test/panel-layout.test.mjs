// Progress panel layout: everything fits one screen on typical phones, skin picker spacing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const MP = fileURLToPath(new URL('../miniprogram/', import.meta.url));
const { panelMetrics, RANGE, FIXED_REST, GAPS } = require('../miniprogram/shared/panelLayout.js');
const read = (p) => readFileSync(MP + p, 'utf8');

const PHONES = [
  ['375x667 (iPhone SE / 8)', 375, 667, 26],
  ['360x640', 360, 640, 24],
  ['390x844 (iPhone 14)', 390, 844, 50],
  ['414x896', 414, 896, 50],
  ['360x780', 360, 780, 32],
  ['412x915', 412, 915, 34],
];

test('the panel fits one screen on typical phones (667-915px), without scrolling', () => {
  for (const [name, w, h, top] of PHONES) {
    const m = panelMetrics({ windowWidth: w, windowHeight: h, topPx: top });
    assert.equal(m.scroll, false, `${name} should not need scrolling (${JSON.stringify(m)})`);
    assert.ok(m.total <= m.available + 12, `${name}: content ${m.total}rpx fits ${m.available}rpx`);
    for (const key of ['ring', 'orbit', 'swatch', 'gap']) assert.ok(m[key] >= RANGE[key][0] && m[key] <= RANGE[key][1], `${name} ${key}`);
    assert.ok(m.ringStep * 6 + m.ring * 0.3 <= m.ring, 'seven rings leave room for the centre number');
  }
});

test('taller screens get airier layouts, monotonically; very small screens fall back to scrolling', () => {
  let prev = null;
  for (const h of [600, 640, 667, 720, 780, 844, 896, 1000]) {
    const m = panelMetrics({ windowWidth: 375, windowHeight: h, topPx: 28 });
    if (prev) for (const key of ['ring', 'orbit', 'swatch', 'gap']) assert.ok(m[key] >= prev[key], `${key} does not shrink as the screen grows (${h})`);
    prev = m;
  }
  const tiny = panelMetrics({ windowWidth: 320, windowHeight: 480, topPx: 20 });
  assert.equal(tiny.scroll, true);
  assert.deepEqual([tiny.ring, tiny.orbit, tiny.swatch, tiny.gap], [RANGE.ring[0], RANGE.orbit[0], RANGE.swatch[0], RANGE.gap[0]], 'smallest layout, then scroll');
  const huge = panelMetrics({ windowWidth: 375, windowHeight: 1400, topPx: 28 });
  assert.deepEqual([huge.ring, huge.orbit, huge.swatch, huge.gap], [RANGE.ring[1], RANGE.orbit[1], RANGE.swatch[1], RANGE.gap[1]], 'capped at the airy maximum');
  assert.ok(FIXED_REST > 0 && GAPS === 9);
});

test('the capsule clearance is kept: content starts below the close button row', () => {
  const low = panelMetrics({ windowWidth: 375, windowHeight: 667, topPx: 26 });
  const high = panelMetrics({ windowWidth: 375, windowHeight: 667, topPx: 60 });
  assert.ok(high.available < low.available, 'a taller status bar leaves less room, and the layout adapts');
  const wxml = read('components/journey-panel/index.wxml');
  assert.match(wxml, /class="fit" style="padding-top: \{\{top \+ 56\}\}px;/);
});

test('legend is a compact wrapped row of chips, not a vertical list', () => {
  const wxml = read('components/journey-panel/index.wxml');
  const css = read('components/journey-panel/index.wxss');
  assert.match(wxml, /class="chip[ "]/);
  assert.ok(!/legend-row/.test(wxml));
  assert.match(css, /\.legend \{[^}]*flex-wrap: wrap/);
  assert.match(css, /\.chip \{[^}]*width: 25%/);
  assert.match(css, /\.fit \{[^}]*justify-content: space-evenly/, 'spare height is distributed, not piled at the bottom');
  assert.match(wxml, /scroll-y="\{\{m\.scroll\}\}"/, 'scrolling only as a fallback');
  for (const sel of ['.of', '.legend-name', '.chip-num', '.streak-unit']) assert.match(css, new RegExp(`\\${sel} \\{[^}]*white-space: nowrap`), `${sel} never wraps`);
});

test('skin picker: the swatch has its own box so labels keep their distance from the selected ring', () => {
  const css = read('components/journey-panel/index.wxss');
  const wxml = read('components/journey-panel/index.wxml');
  assert.match(wxml, /class="swatch-box" style="width: \{\{m\.swatch \+ 36\}\}rpx; height: \{\{m\.swatch \+ 36\}\}rpx;"/, '18rpx of room on every side');
  const pad = 18;
  const selectedExtra = 0.14 * 72 / 2 + 7; // scale(1.14) at the largest swatch, plus the 7rpx ring
  assert.ok(pad - selectedExtra >= 5, `ring stays at least 5rpx clear of the box edge (${pad - selectedExtra})`);
  const name = css.match(/\.skin-name \{([^}]*)\}/)[1];
  const need = css.match(/\.skin-need \{([^}]*)\}/)[1];
  assert.match(name, /margin-top: 6rpx/);
  assert.match(need, /margin-top: 8rpx/);
  assert.match(need, /height: 26rpx/, 'the status line always takes its height, selected or not');
  assert.ok(!/gap:/.test(css.match(/\.skin \{([^}]*)\}/)[1]), 'spacing comes from explicit margins');
  assert.match(wxml, /item\.selected \? '使用中' : ''/, 'unselected skins keep an empty status line of the same height');
});
