// Regression: the galaxy page controls (search, offline, and the bottom star dock) must be visible
// whenever no sheet or panel owns the screen, independent of onboarding, captions, hint or the
// daily card. Evaluates the real WXML expressions against page state; no generated data needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const MP = fileURLToPath(new URL('../miniprogram/', import.meta.url));
const read = (p) => readFileSync(join(MP, p), 'utf8');
const galaxyWxml = read('pages/galaxy/index.wxml');

function exprOf(wxml, tag, attr) {
  const tagSrc = wxml.match(new RegExp(`<${tag}\\b[\\s\\S]*?/>`))[0];
  return tagSrc.match(new RegExp(`${attr}="\\{\\{([^"]*)\\}\\}"`, 's'))[1];
}
const evalIn = (expr, scope) => new Function('scope', `with (scope) { return (${expr}); }`)(scope);

const awayExpr = exprOf(galaxyWxml, 'star-dock', 'away');
const dockVisible = (data) => !evalIn(awayExpr, data);

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'syu-vis-'));
  const wx = createWxMock({ userDataPath: dir });
  Object.assign(wx, {
    getWindowInfo: () => ({ pixelRatio: 3, statusBarHeight: 44, windowWidth: 390, windowHeight: 844 }),
    getMenuButtonBoundingClientRect: () => ({ left: 281, right: 368, top: 48, bottom: 80, width: 87, height: 32 }),
    showShareMenu: () => {},
    showToast: () => {},
    showModal: () => {},
    navigateTo: () => {},
  });
  const rt = installRuntime(wx);
  const load = () => rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  return { rt, load, dir, wx };
}

test('first launch: controls are visible (under the onboarding mask), then after choosing', () => {
  const { load, dir } = setup();
  const page = load();
  page.onLoad({});
  assert.equal(page.data.showOnboarding, true);
  assert.equal(page.data.dockCaptions, true);
  assert.equal(page.data.dockHint, true);
  assert.equal(dockVisible(page.data), false, 'nothing to show before the star map is ready');
  page.setData({ status: 'ready' });
  assert.equal(dockVisible(page.data), true, 'ready: visible even while the onboarding modal is up');
  page.setData({ showOnboarding: false });
  assert.equal(dockVisible(page.data), true);
  page.onUnload();
  rmSync(dir, { recursive: true, force: true });
});

test('later launches: visible with captions on, off, and with or without the hint', () => {
  const { load, dir, wx } = setup();
  wx.setStorageSync('syu.settings', { mode: 'poets', confirmCellular: true, onboarded: true });
  for (let launch = 1; launch <= 6; launch++) {
    const page = load();
    page.onLoad({});
    page.setData({ status: 'ready' });
    assert.equal(page.data.showOnboarding, false);
    assert.equal(dockVisible(page.data), true, `launch ${launch}`);
    assert.deepEqual(Object.keys(page.data.dots).sort(), ['daily', 'game', 'progress']);
    page.setData({ dockCaptions: !page.data.dockCaptions, dockHint: !page.data.dockHint });
    assert.equal(dockVisible(page.data), true, `launch ${launch}, captions/hint flipped`);
    page.onUnload();
  }
  rmSync(dir, { recursive: true, force: true });
});

test('the daily card does not hide the dock; sheet, panel and poster do, and it comes back', () => {
  const { load, dir } = setup();
  const page = load();
  page.onLoad({});
  page.setData({ status: 'ready', showOnboarding: false });
  page.setData({ dailyVisible: true });
  assert.equal(dockVisible(page.data), true, 'daily card up: dock still visible');
  page.setData({ dailyVisible: false, halo: { show: true, x: 1, y: 1, days: 3 } });
  assert.equal(dockVisible(page.data), true, 'halo: still visible');

  for (const [key, open, closed] of [['poetIndex', 3, -1], ['journeyOpen', true, false], ['posterOpen', true, false]]) {
    page.setData({ [key]: open });
    assert.equal(dockVisible(page.data), false, `${key} open: dock tucked away`);
    page.setData({ [key]: closed });
    assert.equal(dockVisible(page.data), true, `${key} closed: dock is back`);
  }
  page.setData({ status: 'error' });
  assert.equal(dockVisible(page.data), false, 'the error overlay owns the screen');
  page.onUnload();
  rmSync(dir, { recursive: true, force: true });
});

test('search and offline buttons are always rendered, laid out left of the capsule', () => {
  const { load, dir } = setup();
  const page = load();
  page.onLoad({});
  const bar = page.data.bar;
  assert.ok(bar.height > 0 && bar.top >= 0 && bar.left >= 0 && bar.right > 0);
  assert.ok(bar.right >= 390 - 281, 'controls end before the capsule');
  assert.ok(bar.left < 390 - bar.right, 'the bar has width');

  const topbar = galaxyWxml.slice(galaxyWxml.indexOf('<view class="topbar"'), galaxyWxml.indexOf('<view class="halo"'));
  assert.ok(topbar.includes('bindtap="goSearch"') && topbar.includes('bindtap="goOffline"'));
  assert.ok(!/wx:if|wx:for/.test(topbar.slice(0, topbar.indexOf('<view class="brand">'))), 'the top bar itself is unconditional');
  const actions = topbar.slice(topbar.indexOf('<view class="actions"'));
  assert.ok(!/wx:if/.test(actions), 'search and offline do not depend on any state');
  for (const path of ['assets/icon-search.png', 'assets/icon-download.png']) assert.ok(read(path).length > 0);

  const overlays = [...galaxyWxml.matchAll(/<view class="overlay"[^>]*>/g)].map((m) => m[0]);
  assert.equal(overlays.length, 2);
  for (const o of overlays) assert.match(o, /wx:if="\{\{status === '(loading|error)'\}\}"/, 'full-screen overlays only for loading and error');
  page.onUnload();
  rmSync(dir, { recursive: true, force: true });
});

test('star-dock stylesheet is visible by default and nothing fades the icons out for good', () => {
  const css = read('components/star-dock/index.wxss');
  const rule = (sel) => {
    const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`));
    return m ? m[2] : null;
  };
  const dock = rule('.dock');
  assert.match(dock, /opacity: 1;/);
  assert.ok(!/pointer-events: none/.test(dock), 'tappable by default');
  assert.match(rule('.dock.away'), /opacity: 0;[\s\S]*pointer-events: none/);
  assert.ok(!/\.dock\.show/.test(css), 'no show-class gate any more');
  for (const sel of ['.dock', '.item', '.stage', '.icon', '.glow']) {
    const body = rule(sel);
    assert.ok(body, sel);
    assert.ok(!/animation:[^;]*(forwards|both)/.test(body), `${sel} must not end an animation at its from/to state`);
  }
  assert.ok(!/opacity: 0/.test(rule('.icon')) && !/visibility/.test(dock));
  const wxml = read('components/star-dock/index.wxml');
  assert.match(wxml, /class="dock \{\{away \? 'away' : ''\}\}"/);
  assert.match(wxml, /<image class="icon"/);
  const component = require('../miniprogram/components/star-dock/index.js');
  void component;
});

test('stacking: the dock sits under the sheet, daily card and panels, and the card clears the dock', () => {
  const order = ['star-dock', 'poet-sheet', 'daily-card', 'journey-panel', 'poster-card'].map((t) => galaxyWxml.indexOf(`<${t}`));
  assert.ok(order.every((i) => i > 0));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'later in the tree draws above');
  const card = read('components/daily-card/index.wxss');
  const lift = Number(card.match(/bottom: calc\((\d+)rpx \+ env/)[1]);
  const dockCss = read('components/star-dock/index.wxss');
  const dockBottom = Number(dockCss.match(/\.dock \{[^}]*bottom: calc\((\d+)rpx/)[1]);
  const itemHeight = Number(dockCss.match(/\.item \{[^}]*height: (\d+)rpx/)[1]);
  assert.ok(lift >= dockBottom + itemHeight, 'the daily card starts above the dock');
});
