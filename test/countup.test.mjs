// Count-up helper, controller (fake clock) and component behaviour. No generated data needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { installRuntime } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const MP = fileURLToPath(new URL('../miniprogram/', import.meta.url));
const { valueAt, formatInt, durationFor, easeOutCubic, createCountUp } = require('../miniprogram/shared/countup.js');

function fakeClock() {
  const c = { t: 0, timers: [] };
  c.now = () => c.t;
  c.setTimer = (fn, ms) => {
    const h = { fn, at: c.t + ms };
    c.timers.push(h);
    return h;
  };
  c.clearTimer = (h) => (c.timers = c.timers.filter((x) => x !== h));
  c.advance = (ms) => {
    const end = c.t + ms;
    for (;;) {
      c.timers.sort((a, b) => a.at - b.at);
      const next = c.timers[0];
      if (!next || next.at > end) break;
      c.timers.shift();
      c.t = next.at;
      next.fn();
    }
    c.t = end;
  };
  return c;
}

test('valueAt: ease-out from 0 to the final integer', () => {
  assert.equal(valueAt(0, 344991, 0, 1600), 0);
  assert.equal(valueAt(0, 344991, 1600, 1600), 344991);
  assert.equal(valueAt(0, 344991, 99999, 1600), 344991);
  let prev = -1;
  for (let ms = 0; ms <= 1600; ms += 16) {
    const v = valueAt(0, 344991, ms, 1600);
    assert.ok(Number.isInteger(v) && v >= prev, 'monotonic integers');
    prev = v;
  }
  // Ease-out: most of the distance is covered in the first half, and it decelerates.
  assert.ok(valueAt(0, 1000, 800, 1600) > 800);
  const early = valueAt(0, 1000, 200, 1600) - valueAt(0, 1000, 0, 1600);
  const late = valueAt(0, 1000, 1600, 1600) - valueAt(0, 1000, 1400, 1600);
  assert.ok(early > late * 4);
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.equal(valueAt(100, 40, 800, 1600) <= 100 && valueAt(100, 40, 800, 1600) >= 40, true, 'counts down too');
  assert.equal(valueAt(5, 9, 10, 0), 9, 'no duration jumps to the end');
});

test('formatInt: thousands separators', () => {
  assert.equal(formatInt(0), '0');
  assert.equal(formatInt(999), '999');
  assert.equal(formatInt(1000), '1,000');
  assert.equal(formatInt(344991), '344,991');
  assert.equal(formatInt(1234567.6), '1,234,568');
  assert.equal(formatInt(-12345), '-12,345');
  assert.equal(formatInt(NaN), '0');
  assert.equal(formatInt(undefined), '0');
});

test('durationFor: tiny changes are instant, small ones short, big ones use the full duration', () => {
  assert.equal(durationFor(0, 1, 1600), 0);
  assert.equal(durationFor(7, 7, 1600), 0);
  assert.ok(durationFor(0, 30, 1600) < 1000);
  assert.equal(durationFor(0, 344991, 1600), 1600);
  assert.equal(durationFor(0, 344991, 1200), 1200);
});

test('controller: one timer, throttled updates, lands exactly on the target', () => {
  const clock = fakeClock();
  const seen = [];
  const c = createCountUp({ onUpdate: (v) => seen.push(v), now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  c.start(0, 13441, 1600);
  assert.equal(c.isRunning(), true);
  assert.equal(clock.timers.length, 1, 'a single timer at any time');
  clock.advance(1700);
  assert.equal(seen[seen.length - 1], 13441);
  assert.equal(c.isRunning(), false);
  assert.equal(clock.timers.length, 0);
  assert.ok(seen.length <= Math.ceil(1600 / 33) + 2, `at most ~30 updates per second, got ${seen.length}`);
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
  assert.equal(new Set(seen).size, seen.length, 'no duplicate setData for the same number');
});

test('controller: a slow frame skips numbers instead of stretching the animation', () => {
  const clock = fakeClock();
  const seen = [];
  const c = createCountUp({ onUpdate: (v) => seen.push(v), now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  c.start(0, 5000, 1000);
  clock.t = 5000; // the app was throttled for 5s
  clock.advance(40);
  assert.equal(seen[seen.length - 1], 5000);
  assert.equal(c.isRunning(), false);
});

test('controller: snap, restart from the current value, stop', () => {
  const clock = fakeClock();
  const seen = [];
  const c = createCountUp({ onUpdate: (v) => seen.push(v), now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  c.start(0, 80, 1600, false);
  assert.deepEqual(seen, [80], 'animate: false shows the final value at once');
  c.start(80, 80, 1600);
  assert.deepEqual(seen, [80], 'nothing to do when unchanged');

  c.start(80, 100000, 1600);
  clock.advance(500);
  const mid = c.current();
  assert.ok(mid > 80 && mid < 100000);
  c.start(mid, 200000, 1600);
  clock.advance(100);
  assert.ok(c.current() >= mid, 'continues upward from where it was');
  c.stop();
  const frozen = c.current();
  clock.advance(3000);
  assert.equal(c.current(), frozen);
});

test('count-up component: starts when ready, re-runs only when the value changes', () => {
  const clock = fakeClock();
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, now: Date.now };
  globalThis.setTimeout = clock.setTimer;
  globalThis.clearTimeout = clock.clearTimer;
  Date.now = clock.now;
  try {
    const rt = installRuntime({});
    const comp = rt.loadComponent(MP + 'components/count-up/index.js');
    comp.setProp('ready', false);
    comp.setProp('value', 13441);
    comp.attach();
    assert.equal(comp.data.final, '13,441', 'final width is reserved up front');
    assert.equal(comp.data.display, '0', 'nothing rolls before the data is ready');
    assert.equal(clock.timers.length, 0);

    comp.setProp('ready', true);
    clock.advance(400);
    const mid = Number(comp.data.display.replace(/,/g, ''));
    assert.ok(mid > 0 && mid < 13441, `rolling, at ${comp.data.display}`);
    clock.advance(1500);
    assert.equal(comp.data.display, '13,441');
    assert.equal(clock.timers.length, 0);

    comp.setProp('value', 13441);
    comp.setProp('ready', true);
    assert.equal(clock.timers.length, 0, 'same value: no re-run');

    comp.setProp('value', 13500);
    clock.advance(2000);
    assert.equal(comp.data.display, '13,500');

    // Hidden then shown with the same value: no replay. A different value counts from zero again.
    comp.setProp('ready', false);
    comp.setProp('ready', true);
    assert.equal(clock.timers.length, 0);
    comp.setProp('ready', false);
    comp.setProp('value', 1005);
    comp.setProp('ready', true);
    assert.ok(Number(comp.data.display.replace(/,/g, '')) < 1005, 'restarts from zero');
    clock.advance(2000);
    assert.equal(comp.data.display, '1,005');

    comp.setProp('animated', false);
    comp.setProp('value', 2048);
    assert.equal(comp.data.display, '2,048', 'animated: false jumps straight to the number');

    comp.setProp('animated', true);
    comp.setProp('value', 90000);
    comp.detach();
    assert.equal(clock.timers.length, 0, 'timer is cleared on detach');
  } finally {
    Object.assign(globalThis, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout });
    Date.now = real.now;
  }
});

test('markup: stats use the count-up component with a reserved width and tabular digits', () => {
  const read = (p) => readFileSync(MP + p, 'utf8');
  assert.match(read('pages/galaxy/index.wxml'), /<count-up value="\{\{poetCount\}\}"/);
  assert.match(read('pages/galaxy/index.wxml'), /<count-up value="\{\{poemCount\}\}"/);
  assert.match(read('components/poet-sheet/index.wxml'), /<count-up value="\{\{poemCount\}\}" ready="\{\{open\}\}"/);
  const css = read('components/count-up/index.wxss');
  assert.match(css, /font-variant-numeric: tabular-nums/);
  assert.match(css, /\.ghost\s*\{\s*visibility: hidden/);
  assert.match(read('components/count-up/index.wxml'), /class="ghost"[^>]*>\{\{final\}\}/);
});
