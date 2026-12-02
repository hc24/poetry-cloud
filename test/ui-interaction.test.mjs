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

const touch = (y, t) => ({ touches: [{ clientY: y }], changedTouches: [{ clientY: y }], timeStamp: t });

function gesture(drag, moves) {
  const sheet = fakeNode();
  const mask = fakeNode();
  const owner = fakeOwner({ '.sheet': sheet, '.mask': mask });
  drag.touchStart(touch(moves[0][0], moves[0][1]), owner);
  for (const [y, t] of moves.slice(1)) drag.touchMove(touch(y, t), owner);
  const last = moves[moves.length - 1];
  drag.touchEnd(touch(last[0], last[1]), owner);
  return { sheet, mask, owner };
}

test('sheet drag: follows the finger, closes past the distance threshold', () => {
  const drag = loadWxs('components/poet-sheet/drag.wxs');
  const owner = fakeOwner({ '.sheet': fakeNode(), '.mask': fakeNode() });
  drag.touchStart(touch(400, 0), owner);
  drag.touchMove(touch(450, 50), owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(50px)');
  assert.equal(owner.selectComponent('.sheet').styles.transition, 'none', 'no easing while the finger is down');
  assert.ok(owner.selectComponent('.mask').styles.opacity < 1, 'backdrop fades with the drag');

  const closed = gesture(drag, [[400, 0], [470, 150], [540, 300]]);
  assert.equal(closed.sheet.styles.transform, 'translateY(105%)');
  assert.deepEqual(closed.owner.calls, [['onDragClosed', {}]]);
});

test('sheet drag: a flick closes, a slow short drag springs back', () => {
  const drag = loadWxs('components/poet-sheet/drag.wxs');
  const flick = gesture(drag, [[400, 0], [420, 15], [440, 30]]);
  assert.equal(flick.sheet.styles.transform, 'translateY(105%)', '40px in 30ms is a flick');
  assert.equal(flick.owner.calls.length, 1);

  const slow = gesture(drag, [[400, 0], [420, 300], [440, 600], [450, 900]]);
  assert.equal(slow.sheet.styles.transform, 'translateY(0px)', 'springs back');
  assert.match(slow.sheet.styles.transition, /cubic-bezier/);
  assert.equal(slow.owner.calls.length, 0);
  assert.equal(slow.mask.styles.opacity, 1);
});

test('sheet drag: dragging up is heavily damped, open state hands styling back to CSS', () => {
  const drag = loadWxs('components/poet-sheet/drag.wxs');
  const owner = fakeOwner({ '.sheet': fakeNode(), '.mask': fakeNode() });
  drag.touchStart(touch(400, 0), owner);
  drag.touchMove(touch(300, 100), owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, 'translateY(-12px)');
  drag.onOpenChange(true, false, owner);
  assert.equal(owner.selectComponent('.sheet').styles.transform, '');
  assert.equal(owner.selectComponent('.mask').styles.opacity, '');
  assert.equal(drag.shouldClose(10, 0, 540), false);
  assert.equal(drag.shouldClose(96, 0, 540), true);
  assert.equal(drag.shouldClose(40, 0.9, 540), true);
  assert.equal(drag.shouldClose(4, 2, 540), false, 'a twitch is not a flick');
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
});

test('share cards: friends, Moments, and poet deep links', () => {
  const share = require('../miniprogram/shared/share.js');
  assert.equal(share.appMessage(null, 'app').title, '三千年诗人星空，找找你最爱的那颗星');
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
  assert.match(sheet, /change:open="\{\{drag.onOpenChange\}\}"/);
  assert.match(sheet, /class="sheet /);
  assert.match(sheet, /class="mask /);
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
