// Pure-logic checks for the gesture/layout code that DevTools and real devices run: the WXS modules
// are evaluated in Node against fake component instances. No generated data needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = new URL('../miniprogram/', import.meta.url);
const read = (p) => readFileSync(new URL(p, MP), 'utf8');

function loadWxs(path) {
  const module = { exports: {} };
  new Function('module', 'console', 'getDate', read(path))(module, console, () => new Date());
  return module.exports;
}

function fakeNode(rect) {
  const node = { styles: {}, calls: [] };
  node.setStyle = (s) => Object.assign(node.styles, s);
  node.getBoundingClientRect = () => rect || { height: 540 };
  return node;
}

function fakeOwner(map) {
  const owner = { calls: [] };
  owner.selectComponent = (sel) => map[sel] || null;
  owner.selectAllComponents = (sel) => map[sel] || [];
  owner.callMethod = (name, arg) => owner.calls.push([name, arg]);
  return owner;
}

const touch = (y, t, x = 0) => ({ touches: [{ clientY: y, clientX: x }], changedTouches: [{ clientY: y, clientX: x }], timeStamp: t });

function gesture(drag, moves, setup) {
  const sheet = fakeNode();
  const owner = fakeOwner({ '.sheet': sheet });
  if (setup) setup(owner);
  drag.touchStart(touch(moves[0][0], moves[0][1]), owner);
  for (const [y, t] of moves.slice(1)) drag.touchMove(touch(y, t), owner);
  const last = moves[moves.length - 1];
  drag.touchEnd(touch(last[0], last[1]), owner);
  return { sheet, owner };
}

// Tier offsets for an 844px screen (see shared/sheetTiers.js): 收起 439, 半屏 329, 全屏 0, closed 758.
const SNAPS = [439, 329, 0, 758];
const place = (drag, owner, tier, open = true) => {
  drag.onSnaps(SNAPS, null, owner);
  drag.onTier(tier, null, owner);
  drag.onOpen(open, null, owner);
};

test('sheet tiers: the WXS module places the sheet by tier, closed and open', () => {
  const drag = loadWxs('components/poet-sheet/drag.wxs');
  const owner = fakeOwner({ '.sheet': fakeNode() });
  drag.onSnaps(SNAPS, null, owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(758px)', 'closed until opened');
  drag.onTier(1, null, owner);
  drag.onOpen(true, null, owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(329px)');
  assert.match(owner.selectComponent('.sheet').styles.transition, /cubic-bezier/);
  drag.onTier(2, null, owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(0px)');
  drag.onTier(0, null, owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(439px)');
  drag.onOpen(false, null, owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(758px)');
});

test('sheet tiers: dragging follows the finger and snaps to the nearest tier', () => {
  const drag = loadWxs('components/poet-sheet/drag.wxs');
  const owner = fakeOwner({ '.sheet': fakeNode() });
  place(drag, owner, 1);
  drag.touchStart(touch(500, 0), owner);
  drag.touchMove(touch(480, 20), owner);
  drag.touchMove(touch(430, 70), owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(279px)', 'follows the finger, from where the drag was recognised');
  assert.equal(owner.selectComponent('.sheet').styles.transition, 'none', 'no easing while the finger is down');

  // Half -> full: drag up past the middle.
  const up = gesture(drag, [[500, 0], [380, 600], [180, 1200]], (o) => place(drag, o, 1));
  assert.equal(up.sheet.styles.transform, 'translateY(0px)');
  assert.deepEqual(up.owner.calls, [['onSnap', { tier: 2 }]]);
  // Half -> collapsed: a slow drag down past the middle.
  const down = gesture(drag, [[300, 0], [380, 600], [440, 1200]], (o) => place(drag, o, 1));
  assert.equal(down.sheet.styles.transform, 'translateY(439px)');
  assert.deepEqual(down.owner.calls, [['onSnap', { tier: 0 }]]);
  // A short, slow drag springs back to where it was.
  const stay = gesture(drag, [[500, 0], [520, 400], [530, 800]], (o) => place(drag, o, 1));
  assert.equal(stay.sheet.styles.transform, 'translateY(329px)');
  assert.deepEqual(stay.owner.calls, [['onSnap', { tier: 1 }]]);
  // A flick up from the collapsed tier lands on the half tier or higher.
  const flick = gesture(drag, [[700, 0], [660, 20], [610, 40]], (o) => place(drag, o, 0));
  assert.ok(flick.owner.calls[0][1].tier >= 1);
});

test('sheet tiers: it closes only by dragging down from the lowest tier', () => {
  const drag = loadWxs('components/poet-sheet/drag.wxs');
  // From the half tier even a long fast drag only goes down one tier (it lands on the lowest tier, not closed).
  const long = gesture(drag, [[300, 0], [600, 100], [900, 200]], (o) => place(drag, o, 1));
  assert.deepEqual(long.owner.calls, [['onSnap', { tier: 0 }]], 'half -> collapsed, never closed in one go');
  // From the lowest tier a further drag down closes it.
  const closed = gesture(drag, [[700, 0], [740, 200], [820, 400]], (o) => place(drag, o, 0));
  assert.equal(closed.sheet.styles.transform, 'translateY(758px)');
  assert.deepEqual(closed.owner.calls, [['onDragClosed', {}]]);
  // So does a flick down.
  const flick = gesture(drag, [[700, 0], [730, 20], [760, 40]], (o) => place(drag, o, 0));
  assert.deepEqual(flick.owner.calls, [['onDragClosed', {}]]);
  // A small nudge on the lowest tier does not.
  const nudge = gesture(drag, [[700, 0], [720, 500], [730, 900]], (o) => place(drag, o, 0));
  assert.deepEqual(nudge.owner.calls, [['onSnap', { tier: 0 }]]);
  // Above the top tier the sheet resists.
  const owner = fakeOwner({ '.sheet': fakeNode() });
  place(drag, owner, 2);
  drag.touchStart(touch(300, 0), owner);
  drag.touchMove(touch(250, 50), owner);
  drag.touchMove(touch(150, 150), owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(-15px)', '100px up past the top tier moves it only 15px');
});

test('sheet tiers: a tap or a sideways swipe in the drag zone is not a drag, so chips and the share button keep working', () => {
  const drag = loadWxs('components/poet-sheet/drag.wxs');
  const owner = fakeOwner({ '.sheet': fakeNode() });
  place(drag, owner, 1);
  const sheet = owner.selectComponent('.sheet');
  const before = { ...sheet.styles };
  // A tap on a 诗友 chip: touchstart, a few px of jitter, touchend. Nothing is cancelled and nothing moves.
  assert.notEqual(drag.touchStart(touch(600, 0, 100), owner), false, 'touchstart must not cancel the tap');
  assert.notEqual(drag.touchMove(touch(603, 30, 102), owner), false, 'jitter inside the slop must not cancel the tap');
  assert.notEqual(drag.touchEnd(touch(603, 80, 102), owner), false);
  assert.deepEqual(sheet.styles, before, 'the sheet did not move');
  assert.deepEqual(owner.calls, [], 'no snap, no close');
  // Sideways swipe over the chip row: left to the row's own scroll-view.
  drag.touchStart(touch(600, 0, 300), owner);
  assert.notEqual(drag.touchMove(touch(604, 20, 240), owner), false);
  assert.notEqual(drag.touchMove(touch(630, 40, 120), owner), false, 'once it has been sideways it stays out of the way');
  drag.touchEnd(touch(630, 60, 120), owner);
  assert.deepEqual(sheet.styles, before);
  assert.deepEqual(owner.calls, []);
  // A vertical drag still takes over, and only then cancels default scrolling.
  drag.touchStart(touch(600, 0, 100), owner);
  assert.notEqual(drag.touchMove(touch(595, 10, 101), owner), false, 'not yet');
  assert.equal(drag.touchMove(touch(560, 30, 101), owner), false, 'a vertical drag takes the gesture');
});

test('search tabs: indicator follows swiper progress', () => {
  const tabs = loadWxs('pages/search/tabs.wxs');
  const indicator = fakeNode();
  const t0 = fakeNode();
  const t1 = fakeNode();
  const owner = fakeOwner({ '.indicator': indicator, '.tab': [t0, t1] });
  const swiper = { getDataset: () => ({ width: 400, step: 80 }) };

  tabs.onTransition({ detail: { dx: -100 }, instance: swiper }, owner);
  assert.equal(indicator.styles.transform, 'translateX(20px)');
  assert.equal(indicator.styles.transition, 'none');
  tabs.onTransition({ detail: { dx: -200 }, instance: swiper }, owner);
  assert.equal(indicator.styles.transform, 'translateX(40px)');
  assert.equal(t0.styles.color, t1.styles.color, 'cross-fade is symmetric at the midpoint');

  tabs.onAnimationFinish({ detail: { current: 1 }, instance: swiper }, owner);
  assert.equal(indicator.styles.transform, 'translateX(80px)');
  assert.equal(t1.styles.color, 'rgb(236,232,244)');

  // From the second tab, offsets relative to that page (small first)...
  tabs.onTransition({ detail: { dx: 40 }, instance: swiper }, owner);
  assert.equal(indicator.styles.transform, 'translateX(72px)');
  tabs.onAnimationFinish({ detail: { current: 1 }, instance: swiper }, owner);
  // ...or absolute from the first page (large first).
  tabs.onTransition({ detail: { dx: -360 }, instance: swiper }, owner);
  assert.equal(indicator.styles.transform, 'translateX(72px)');

  tabs.onCurrentChange(0, 1, owner, { getDataset: () => ({ step: 80 }) });
  assert.equal(indicator.styles.transform, 'translateX(0px)');
  assert.match(indicator.styles.transition, /transform/, 'tapping a tab animates');
});

test('top bar sits left of the capsule and level with it', () => {
  const { computeTopbar } = require('../miniprogram/shared/topbar.js');
  const menu = { left: 278, right: 365, top: 48, bottom: 80, width: 87, height: 32 };
  const bar = computeTopbar({ statusBarHeight: 44, windowWidth: 375 }, menu);
  assert.equal(bar.top, 48);
  assert.equal(bar.height, 32);
  assert.equal(375 - bar.right, 278 - 10, 'controls end 10px before the capsule');
  assert.equal(bar.bottom, 80);

  const fallback = computeTopbar({ statusBarHeight: 20, windowWidth: 320 }, { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  assert.equal(fallback.top, 26);
  assert.ok(320 - fallback.right < 320 - 87 - 7, 'fallback still clears an 87px capsule');
  const safe = computeTopbar({ statusBarHeight: 0, windowWidth: 800, safeArea: { left: 44 } }, menu);
  assert.equal(safe.left, 60);
  assert.equal(safe.stripLeft, 60, 'the strip starts at the safe margin');
  const notch = computeTopbar({ statusBarHeight: 0, windowWidth: 800, safeArea: { left: 44, right: 756 } }, menu);
  assert.equal(notch.stripRight, 60, 'and ends at the safe margin on the other side');
  assert.ok(bar.cloudTop > bar.stripBottom && bar.stripTop < 80 + 40, 'cloud icon below the strip, strip close under the counters');
});

test('share cards: friends, Moments, and poet deep links', () => {
  const share = require('../miniprogram/shared/share.js');
  assert.equal(share.appMessage(null, 'app').title, '点亮三千年的诗人星空');
  assert.equal(share.timeline(null, 'app').title, '每一位诗人都是一颗星，点亮你的诗云宇宙');
  const poet = { name: '李白', poemCount: 1005, poetId: 'a1b2c3' };
  const msg = share.appMessage(poet, 'app');
  assert.equal(msg.title, '李白在诗云里有 1005 首诗，来看看TA的星');
  assert.equal(msg.path, '/pages/galaxy/index?poet=a1b2c3');
  assert.equal(share.timeline(poet, 'app').query, 'poet=a1b2c3');
  assert.equal(share.appMessage({ ...poet, poetId: 'a b&c' }, 'app').path, '/pages/galaxy/index', 'unsafe ids fall back to the galaxy');
  assert.match(share.appMessage(null, 'offline').title, /离线/);
  assert.ok(share.COVER.startsWith('/assets/'));
});

test('markup wires the gestures to the elements the WXS modules select', () => {
  const sheet = read('components/poet-sheet/index.wxml');
  assert.match(sheet, /<wxs module="drag" src=".\/drag.wxs" \/>/);
  for (const h of ['touchStart', 'touchMove', 'touchEnd']) assert.ok(sheet.includes(`{{drag.${h}}}`), h);
  for (const h of ['onSnaps', 'onTier', 'onOpen']) assert.ok(sheet.includes(`{{drag.${h}}}`), h);
  assert.match(sheet, /class="sheet"/);
  assert.doesNotMatch(sheet, /class="mask/, 'no full-screen mask: touches outside the sheet reach the map');
  assert.match(sheet, /open-type="share"/);

  const search = read('pages/search/index.wxml');
  assert.match(search, /<swiper\b[^>]*bindtransition="\{\{tabs.onTransition\}\}"/s);
  assert.equal((search.match(/<swiper-item>/g) || []).length, 2);
  assert.match(search, /class="indicator"/);
  assert.match(search, /change:current="\{\{tabs.onCurrentChange\}\}"/);

  const galaxy = read('pages/galaxy/index.wxml');
  assert.match(galaxy, /class="topbar" style="top: \{\{bar.top\}\}px; left: \{\{bar.left\}\}px; right: \{\{bar.right\}\}px;/);
  assert.ok(galaxy.includes('/assets/icon-download.png'));
});
