// Fish card, favorites entry points and cloud-mode hints: structure and legibility rules from device feedback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { installRuntime } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const MP = fileURLToPath(new URL('../miniprogram/', import.meta.url));
const read = (p) => readFileSync(MP + p, 'utf8');
const F = require('../miniprogram/services/fishPrefs.js');

test('fish card actions read 收藏 / 诗人 / 分享, in one row of three equal, non-wrapping buttons', () => {
  const wxml = read('components/fish-card/index.wxml');
  const css = read('components/fish-card/index.wxss');
  const labels = [...wxml.matchAll(/<text class="act-text">([^<]*)<\/text>/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['收藏', '诗人', '分享']);
  assert.ok(!wxml.includes('去看这位诗人') && !wxml.includes('去 看'));
  assert.equal((wxml.match(/class="act[ "]/g) || []).length, 3);
  assert.match(css, /\.actions \{[^}]*display: flex;[^}]*justify-content: space-around/);
  assert.doesNotMatch(css.match(/\.actions \{([^}]*)\}/)[1], /flex-wrap: wrap/);
  const act = css.match(/\.act \{([^}]*)\}/)[1];
  assert.match(act, /flex: 1;/, 'three equal columns');
  assert.match(act, /white-space: nowrap/);
  assert.match(act, /flex-direction: row/);
  assert.match(act, /margin: 0;/, 'the share button has no default margin, so it lines up with the others');
  assert.ok(Number(act.match(/height: (\d+)rpx/)[1]) >= 64, 'touch target');
  assert.match(css.match(/\.act-text \{([^}]*)\}/)[1], /white-space: nowrap/);
  for (const icon of ['icon-act-fav', 'icon-act-fav-on', 'icon-act-poet', 'icon-act-share']) {
    assert.ok(wxml.includes(icon), icon);
    assert.ok(read(`assets/${icon}.png`).length > 100);
  }
  assert.match(wxml, /fav \? '\/assets\/icon-act-fav-on\.png'/, 'saved state is a filled icon, not a different word');
  // Widest case on a 320px phone: three columns of 1/3 of the card width fit icon + two characters with spacing.
  const px = (rpx, w) => (rpx * w) / 750;
  const need = px(32, 320) + px(10, 320) + 2 * px(26, 320) + 2 * px(6, 320);
  assert.ok(need < (320 - 2 * px(40, 320)) / 3, `an action needs ${need.toFixed(1)}px of ${(320 - 2 * px(40, 320)) / 3}`);
});

test('fish card legibility: feathered scrim, larger brighter lyric type with a glow, high-contrast poet line', () => {
  const css = read('components/fish-card/index.wxss');
  const scrim = css.match(/\.scrim \{([^}]*)\}/)[1];
  assert.match(scrim, /radial-gradient\(ellipse/);
  assert.match(scrim, /rgba\(3, 4, 12, 0\) 100%/, 'feathered to nothing at the edge, not a box');
  assert.doesNotMatch(scrim, /border|box-shadow/);
  const alphas = [...scrim.matchAll(/rgba\(3, 4, 12, ([\d.]+)\)/g)].map((m) => Number(m[1]));
  assert.ok(alphas[0] >= 0.6 && alphas[0] <= 0.9);
  assert.deepEqual(alphas, [...alphas].sort((a, b) => b - a), 'darkest in the middle');
  const line = css.match(/\.line \{([^}]*)\}/)[1];
  assert.ok(Number(line.match(/font-size: (\d+)rpx/)[1]) >= 42, 'larger lyric type');
  assert.match(line, /color: #fbf6ea/);
  assert.match(line, /text-shadow:[^;]*0 0 26rpx rgba\(0, 0, 0, 0\.95\)/);
  const meta = css.match(/\.meta \{([^}]*)\}/)[1];
  assert.ok(Number(meta.match(/font-size: (\d+)rpx/)[1]) >= 25);
  assert.match(meta, /rgba\(244, 240, 252, 0\.94\)/);
  assert.match(meta, /text-shadow/);
  assert.match(css.match(/\.line \.hi \{([^}]*)\}/)[1], /#f6d68a/);
});

test('the card stays clear of the dock and keeps at most two older lines', () => {
  const css = read('components/fish-card/index.wxss');
  const dock = read('components/star-dock/index.wxss');
  const lift = Number(css.match(/bottom: calc\((\d+)rpx \+ env/)[1]);
  const top = Number(dock.match(/\.dock \{[^}]*bottom: calc\((\d+)rpx/)[1]) + Number(dock.match(/\.item \{[^}]*height: (\d+)rpx/)[1]);
  assert.ok(lift >= top, 'above the star dock');
  const card = installRuntime({}).loadComponent(MP + 'components/fish-card/index.js');
  card.setProp('stack', Array.from({ length: 5 }, (_, i) => ({ id: String(i), text: `句${i}`, poet: '甲' })));
  assert.deepEqual(card.data.older.map((o) => o.id), ['3', '4']);
  card.setProp('session', 4);
  assert.deepEqual(card.data.shell, [4], 'a new tap remounts the body');
  card.setProp('session', 5);
  assert.deepEqual(card.data.shell, [5]);
});

test('cloud mode hint, labels and counter do not meet the card or the stars', () => {
  const wxml = read('pages/galaxy/index.wxml');
  const hint = wxml.match(/<view class="hint"[^>]*>[^<]*<\/view>/)[0];
  assert.match(hint, /!fishVisible/, 'the hint steps aside while a card is open');
  assert.match(hint, /cloudOn \? '轻点汉字，从云里捞一句诗' : '单指旋转 · 双指缩放 · 轻点星辰看诗人'/);
  assert.match(wxml, /<view class="labels [^"]*"[^>]*wx:if="\{\{!cloudOn\}\}"/, 'poet name labels (tappable) are gone in 诗云模式');
  assert.match(wxml, /class="cloud-counter [^"]*\{\{fishVisible \? 'compact' : ''\}\}"/);
  const css = read('pages/galaxy/index.wxss');
  assert.match(css, /\.cloud-counter\.compact \.cc-line \{[^}]*opacity: 0/);
});

test('favorites entries: an icon + count badge + label in cloud mode, a row in the progress panel', () => {
  const wxml = read('components/fav-entry/index.wxml');
  assert.match(wxml, /icon-fav\.png/);
  assert.match(wxml, /class="badge/);
  assert.match(wxml, /<text class="cap">收藏<\/text>/);
  const css = read('components/fav-entry/index.wxss');
  assert.ok(Number(css.match(/\.entry \{[^}]*width: (\d+)rpx/)[1]) >= 88, 'touch target');
  assert.match(css, /\.entry\.on \{[^}]*pointer-events: auto/);
  assert.match(css, /\.entry \{[^}]*pointer-events: none/, 'inert while hidden');
  const galaxy = read('pages/galaxy/index.wxml');
  assert.match(galaxy, /<fav-entry[\s\S]*?count="\{\{favCount\}\}"[\s\S]*?show="\{\{cloudOn\}\}"[\s\S]*?bind:open="openFavorites"/);
  assert.ok(!galaxy.includes('cc-fav'), 'the tiny gold text link is gone');

  const panel = read('components/journey-panel/index.wxml');
  assert.match(panel, /class="fav-row"[^>]*bindtap="openFavorites"/);
  assert.match(panel, /我的收藏/);
  assert.match(galaxy, /<journey-panel[^>]*bind:favorites="onJourneyFavorites"/);
});

test('one-time favorites hint is remembered across launches', () => {
  const store = new Map();
  const storage = { get: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: (k, v) => store.set(k, JSON.stringify(v)) };
  const prefs = F.createFishPrefs({ storage });
  assert.equal(prefs.favHintSeen(), false);
  prefs.setHaptic(false);
  prefs.markFavHintSeen();
  assert.equal(F.createFishPrefs({ storage }).favHintSeen(), true);
  assert.equal(F.createFishPrefs({ storage }).haptic(), false, 'the two preferences do not overwrite each other');
  const card = read('components/fish-card/index.wxml');
  assert.match(card, /<view class="tip" wx:if="\{\{tip\}\}"><text>\{\{tip\}\}<\/text><\/view>/);
});

test('scrolling card: one fixed-size vertical swiper with peeking neighbours, focus-driven brightness, indicator and hint', () => {
  const wxml = read('components/fish-card/index.wxml');
  const css = read('components/fish-card/index.wxss');
  assert.match(wxml, /<swiper class="pager" vertical="\{\{true\}\}" previous-margin="84rpx" next-margin="84rpx" current="\{\{current\}\}"[^>]*bindchange="onChange"/);
  assert.match(wxml, /easing-function="easeOutCubic"/);
  assert.match(wxml, /<view class="slide \{\{index === current \? 'on' : ''\}\}">/);
  assert.match(wxml, /\{\{current \+ 1\}\} \/ \{\{items\.length\}\}/);
  assert.match(wxml, /上下滑动，看更多/);
  // The window is one fixed height: the card never jumps when lines have different lengths.
  const pager = css.match(/\.pager \{([^}]*)\}/)[1];
  assert.match(pager, /height: \d+rpx/);
  const height = Number(pager.match(/height: (\d+)rpx/)[1]);
  const slideHeight = height - 2 * 84;
  const line = Number(css.match(/\.line \{[^}]*font-size: (\d+)rpx/)[1]);
  const meta = Number(css.match(/\.meta \{[^}]*font-size: (\d+)rpx/)[1]);
  assert.ok(2 * line * 1.4 + 14 + 22 + meta * 1.4 <= slideHeight, `the featured couplet and its poet line fit the ${slideHeight}rpx slide`);
  // Render-thread only: the dimming and shrinking is a CSS transition, nothing animates through setData.
  const slide = css.match(/\.slide \{([^}]*)\}/)[1];
  assert.match(slide, /opacity: 0\.2\d*/);
  assert.match(slide, /transform: scale\(0\.8\)/);
  assert.match(slide, /transition: opacity 0\.4s ease-out, transform 0\.4s ease-out/);
  assert.match(css.match(/\.slide\.on \{([^}]*)\}/)[1], /opacity: 1;[\s\S]*scale\(1\)/);
  assert.match(css, /\.indicator\.hinting \.swipe \{[^}]*animation: hint-in 4\.6s/);
  assert.match(css, /\.swipe \{[^}]*opacity: 0/, 'the hint is invisible unless it is playing');
  // Vertical drags on the card never reach the galaxy: the card swallows touchmove and the canvas has its own handlers.
  assert.match(wxml, /<view class="wrap [^"]*" catchtouchmove="noop">/);
  const card = installRuntime({}).loadComponent(MP + 'components/fish-card/index.js');
  card.onChange({ detail: { current: 3, source: 'touch' } });
  assert.deepEqual(card.events.pop(), { name: 'focus', detail: { index: 3, source: 'touch' } });
  card.onChange({ detail: { current: 1 } });
  assert.deepEqual(card.events.pop().detail, { index: 1, source: '' }, 'programmatic changes carry an empty source');
});

test('hint and one-time swipe hint preference', () => {
  const store = new Map();
  const storage = { get: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: (k, v) => store.set(k, JSON.stringify(v)) };
  const prefs = F.createFishPrefs({ storage });
  assert.equal(prefs.swipeHintSeen(), false);
  prefs.markSwipeHintSeen();
  assert.equal(F.createFishPrefs({ storage }).swipeHintSeen(), true);
  prefs.markFavHintSeen();
  prefs.setHaptic(false);
  const all = F.createFishPrefs({ storage });
  assert.deepEqual([all.swipeHintSeen(), all.favHintSeen(), all.haptic()], [true, true, false], 'preferences do not overwrite each other');
});
