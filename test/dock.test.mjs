// Dock state (launch captions, one-time hint, attention dots) and the star-dock component.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { installRuntime } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const MP = fileURLToPath(new URL('../miniprogram/', import.meta.url));
const { createDockState, CAPTION_LAUNCHES, STORAGE_KEY } = require('../miniprogram/services/dock.js');

function memoryStorage() {
  const store = new Map();
  return { store, get: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: (k, v) => store.set(k, JSON.stringify(v)) };
}

const summary = (over = {}) => ({ milestones: [], skins: { unlocked: ['midnight'] }, game: { today: { plays: 0 } }, ...over });

test('captions show for the first three launches only', () => {
  const storage = memoryStorage();
  const seen = [];
  for (let i = 0; i < 5; i++) seen.push(createDockState({ storage }).beginLaunch());
  assert.deepEqual(seen.map((l) => l.launch), [1, 2, 3, 4, 5]);
  assert.deepEqual(seen.map((l) => l.captions), [true, true, true, false, false]);
  assert.equal(CAPTION_LAUNCHES, 3);
  assert.equal(JSON.parse(storage.store.get(STORAGE_KEY)).launches, 5);
});

test('the hint is offered until it has been shown once, across restarts', () => {
  const storage = memoryStorage();
  const first = createDockState({ storage });
  assert.equal(first.beginLaunch().hint, true);
  first.markHintDone();
  first.markHintDone();
  assert.equal(createDockState({ storage }).beginLaunch().hint, false);
});

test('daily dot stays until today\'s star has been seen (card shown), and comes back the next day', () => {
  const dock = createDockState({ storage: memoryStorage() });
  assert.equal(dock.dots(summary(), '2026-12-03').daily, true);
  dock.markDailySeen('2026-12-03');
  assert.equal(dock.dots(summary(), '2026-12-03').daily, false);
  assert.equal(dock.dots(summary(), '2026-12-04').daily, true);
});

test('game dot stays until today\'s game is completed', () => {
  const dock = createDockState({ storage: memoryStorage() });
  assert.equal(dock.dots(summary(), 'd').game, true);
  assert.equal(dock.dots(summary({ game: { today: { plays: 1 } } }), 'd').game, false);
  assert.equal(dock.dots({ milestones: [], skins: { unlocked: ['midnight'] } }, 'd').game, true, 'no game stats at all');
});

test('progress dot follows new milestones and skin unlocks until the panel is opened', () => {
  const storage = memoryStorage();
  const dock = createDockState({ storage });
  assert.equal(dock.dots(summary(), 'd').progress, false, 'nothing new on a fresh install');
  const withMilestone = summary({ milestones: [10] });
  assert.equal(dock.dots(withMilestone, 'd').progress, true);
  dock.markProgressSeen(withMilestone);
  assert.equal(dock.dots(withMilestone, 'd').progress, false);
  const withSkin = summary({ milestones: [10], skins: { unlocked: ['midnight', 'aurora'] } });
  assert.equal(dock.dots(withSkin, 'd').progress, true);
  assert.equal(createDockState({ storage }).dots(withSkin, 'd').progress, true, 'persisted across launches');
  dock.markProgressSeen(withSkin);
  assert.equal(createDockState({ storage }).dots(withSkin, 'd').progress, false);
});

test('corrupt storage falls back to a fresh state', () => {
  const storage = memoryStorage();
  storage.store.set(STORAGE_KEY, JSON.stringify({ launches: 'x', hintDone: 1, seenMilestones: -3, seenSkins: null }));
  const dock = createDockState({ storage });
  assert.deepEqual(dock.snapshot(), { launches: 0, hintDone: false, dailySeen: '', seenMilestones: 0, seenSkins: 1 });
  storage.store.set(STORAGE_KEY, '"nope"');
  assert.equal(createDockState({ storage }).beginLaunch().launch, 1);
});

function withFakeTimers(fn) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers = [];
  let t = 0;
  globalThis.setTimeout = (cb, ms) => {
    const h = { cb, at: t + ms };
    timers.push(h);
    return h;
  };
  globalThis.clearTimeout = (h) => {
    const i = timers.indexOf(h);
    if (i >= 0) timers.splice(i, 1);
  };
  const advance = (ms) => {
    t += ms;
    for (const h of timers.filter((x) => x.at <= t)) {
      timers.splice(timers.indexOf(h), 1);
      h.cb();
    }
  };
  try {
    return fn(advance, timers);
  } finally {
    Object.assign(globalThis, real);
  }
}

test('star-dock: captions play once when first shown, then go away', () => {
  withFakeTimers((advance, timers) => {
    const rt = installRuntime({});
    const dock = rt.loadComponent(MP + 'components/star-dock/index.js');
    dock.setProp('guide', false);
    dock.setProp('captions', true);
    assert.equal(dock.data.intro, false, 'not while something else (onboarding, the daily card) is in the way');
    dock.setProp('guide', true);
    assert.equal(dock.data.intro, true);
    assert.deepEqual(dock.data.items.map((i) => i.label), ['今日之星', '我的星图', '真诗还是云诗']);
    const delays = dock.data.items.map((i) => i.delay);
    assert.deepEqual(delays, [...delays].sort((a, b) => a - b), 'icons introduce themselves in sequence');
    assert.ok(dock.data.items.every((i) => Number(i.life) > 5 && i.delay + Number(i.life) === 11), 'captions all end together');
    advance(5000);
    assert.equal(dock.data.intro, true);
    advance(8000);
    assert.equal(dock.data.intro, false);

    dock.setProp('guide', false);
    dock.setProp('guide', true);
    assert.equal(dock.data.intro, false, 'does not replay when the dock reappears');
    assert.equal(timers.length, 0);
  });
});

test('star-dock: no captions after the first launches', () => {
  withFakeTimers(() => {
    const dock = installRuntime({}).loadComponent(MP + 'components/star-dock/index.js');
    dock.setProp('captions', false);
    dock.setProp('guide', true);
    assert.equal(dock.data.intro, false);
  });
});

test('star-dock: the hint fades on its own or on the first tap, and reports once', () => {
  withFakeTimers((advance) => {
    const rt = installRuntime({});
    const dock = rt.loadComponent(MP + 'components/star-dock/index.js');
    dock.setProp('hint', true);
    dock.setProp('guide', true);
    assert.equal(dock.data.hintOn, true);
    assert.equal(dock.events.filter((e) => e.name === 'hintshown').length, 1);
    advance(9500);
    assert.equal(dock.data.hintOn, false);
    assert.equal(dock.events.filter((e) => e.name === 'hintdone').length, 1);

    const second = rt.loadComponent(MP + 'components/star-dock/index.js');
    second.setProp('hint', true);
    second.setProp('guide', true);
    second.tap({ currentTarget: { dataset: { key: 'game' } } });
    assert.equal(second.data.hintOn, false, 'the first tap dismisses it');
    assert.deepEqual(second.events.map((e) => e.name), ['hintshown', 'hintdone', 'game']);
    second.tap({ currentTarget: { dataset: { key: 'daily' } } });
    assert.equal(second.events.filter((e) => e.name === 'hintdone').length, 1);
    assert.equal(second.events.pop().name, 'daily');
  });
});

test('dock markup: three distinct icons, clear touch targets, dots, nothing cross-shaped or boxy', () => {
  const read = (p) => readFileSync(MP + p, 'utf8');
  const js = read('components/star-dock/index.js');
  const icons = [...js.matchAll(/icon: '([^']+)'/g)].map((m) => m[1]);
  assert.equal(new Set(icons).size, 3);
  for (const icon of icons) assert.ok(read(icon.slice(1).replace(/^/, '')) !== undefined);
  const css = read('components/star-dock/index.wxss');
  const item = css.match(/\.item \{[^}]*\}/)[0];
  assert.ok(Number(item.match(/width: (\d+)rpx/)[1]) >= 88 && Number(item.match(/height: (\d+)rpx/)[1]) >= 88, 'touch target');
  assert.ok(!/border:\s*\d/.test(css) && !/box-shadow:[^;]*inset/.test(css), 'no boxy borders');
  assert.match(css, /@keyframes breathe/);
  const wxml = read('components/star-dock/index.wxml');
  assert.match(wxml, /class="dot /);
  assert.match(wxml, /轻触下方的星，开始今天的诗云/);
  const galaxy = read('pages/galaxy/index.wxml');
  assert.match(galaxy, /<star-dock\b[^>]*away="\{\{[^}]*poetIndex !== -1[^}]*journeyOpen[^}]*posterOpen/s, 'tucked away only while a sheet or panel is open');
  assert.ok(!galaxy.includes('game-star'), 'the old cross-shaped game star is gone');
});

test('slogan: shown only with the first-launch captions, faint, clear of the dock and the daily card', () => {
  const read = (p) => readFileSync(MP + p, 'utf8');
  const wxml = read('components/star-dock/index.wxml');
  assert.match(wxml, /<view class="slogan" wx:if="\{\{intro\}\}"><text>点亮三千年的诗人星空<\/text><\/view>/);
  const css = read('components/star-dock/index.wxss');
  const rule = css.match(/\.slogan \{([^}]*)\}/)[1];
  assert.match(rule, /pointer-events: none/);
  assert.match(rule, /opacity: 0;/);
  assert.ok(Number(rule.match(/top: (\d+)%/)[1]) <= 35, 'upper part of the sky, above the daily card');
  assert.match(rule, /animation: slogan 9s[^;]*both/, 'fades in and out, ends invisible');
  const intro = Number(read('components/star-dock/index.js').match(/CAPTION_END_S = (\d+)/)[1]);
  assert.ok(0.6 + 9 <= intro + 1, 'finishes within the intro window');
  const share = require('../miniprogram/shared/share.js');
  assert.equal(share.appMessage(null, 'app').title, '点亮三千年的诗人星空');
  assert.equal(share.timeline(null, 'app').title, '每一位诗人都是一颗星，点亮你的诗云宇宙');
  assert.match(share.appMessage({ name: '李白', poemCount: 9, poetId: 'a1' }, 'app').title, /李白/);
  assert.match(readFileSync(new URL('../README.md', import.meta.url), 'utf8'), /点亮三千年的诗人星空/);
});

test('cloud-toggle: captions wait for the guide, play once, tap toggles', () => {
  withFakeTimers((advance) => {
    const toggle = installRuntime({}).loadComponent(MP + 'components/cloud-toggle/index.js');
    toggle.setProp('guide', false);
    toggle.setProp('captions', true);
    assert.equal(toggle.data.intro, false);
    toggle.setProp('guide', true);
    assert.equal(toggle.data.intro, true);
    advance(16000);
    assert.equal(toggle.data.intro, false);
    toggle.setProp('guide', false);
    toggle.setProp('guide', true);
    assert.equal(toggle.data.intro, false, 'no replay');
    toggle.tap();
    assert.deepEqual(toggle.events.pop(), { name: 'toggle', detail: { on: true } });
    toggle.setProp('on', true);
    toggle.tap();
    assert.deepEqual(toggle.events.pop().detail, { on: false });

    const later = installRuntime({}).loadComponent(MP + 'components/cloud-toggle/index.js');
    later.setProp('captions', false);
    later.setProp('guide', true);
    assert.equal(later.data.intro, false, 'no captions after the first launches');
  });
});
