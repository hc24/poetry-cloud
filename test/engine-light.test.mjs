// Engine light-up and skin API against a recording fake WebGL context.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createEngine } = require('../miniprogram/engine/index.js');
const { STAR_VS } = require('../miniprogram/engine/shaders.js');

const ATTRIBS = ['aPos', 'aColor', 'aSize', 'aSeed', 'aDyn', 'aLit', 'aOrbit', 'aStart', 'aGlyph', 'aId'];
const UNIFORMS = ['uView', 'uProj', 'uTime', 'uSizeScale', 'uTwinkle', 'uMinPoint', 'uMaxPoint', 'uDim[0]', 'uUnlit', 'uTint', 'uPointSize', 'uColor', 'uBoost', 'uProgress', 'uRadius', 'uCenter', 'uAtlas', 'uGrid', 'uHasAtlas', 'uCloudTime', 'uPick', 'uPickPos', 'uPickAmt', 'uPartRadius', 'uCalm'];

function fakeGl() {
  const log = [];
  const uniforms = {};
  const target = {
    ALIASED_POINT_SIZE_RANGE: 'range',
    ARRAY_BUFFER: 'array',
    ACTIVE_ATTRIBUTES: 'na',
    ACTIVE_UNIFORMS: 'nu',
    getParameter: () => [1, 63],
    getShaderParameter: () => true,
    getProgramParameter: (p, what) => (what === 'na' ? ATTRIBS.length : what === 'nu' ? UNIFORMS.length : true),
    getActiveAttrib: (p, i) => ({ name: ATTRIBS[i] }),
    getActiveUniform: (p, i) => ({ name: UNIFORMS[i] }),
    getAttribLocation: () => 0,
    getUniformLocation: (p, name) => name,
    createShader: () => ({}),
    createProgram: () => ({}),
    createBuffer: () => ({}),
    isContextLost: () => false,
    bufferData: (...a) => log.push(['bufferData', a[1] && a[1].length, a[2]]),
    bufferSubData: (...a) => log.push(['bufferSubData', a[1], a[2][0]]),
    uniformMatrix4fv: () => {},
    uniform1fv: () => {},
    clearColor: (...a) => log.push(['clearColor', ...a]),
    uniform1f: (name, v) => (uniforms[name] = v),
    uniform3f: (name, ...v) => (uniforms[name] = v),
    uniform1i: (name, v) => (uniforms[name] = v),
    uniform2f: (name, ...v) => (uniforms[name] = v),
    createTexture: () => ({}),
    texImage2D: (...a) => log.push(['texImage2D', a[3], a[4], a[8] && a[8].length]),
    deleteTexture: () => log.push(['deleteTexture']),
    drawArrays: (mode, first, count) => log.push(['drawArrays', count]),
    TEXTURE_2D: 'tex2d',
  };
  const gl = new Proxy(target, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  return { gl, log, uniforms };
}

function setup(n = 8, quality) {
  const { gl, log, uniforms } = fakeGl();
  const rafs = [];
  let t = 1000;
  const host = { gl, now: () => t, requestAnimationFrame: (cb) => rafs.push(cb), cancelAnimationFrame: () => {} };
  const stars = {
    count: n,
    positions: new Float32Array(n * 3),
    sizes: new Float32Array(n).fill(1),
    seeds: new Float32Array(n).fill(0.5),
    dynasty: new Uint8Array(n),
    poemCounts: new Uint32Array(n).fill(5),
    flags: new Uint8Array(n),
  };
  const engine = createEngine(host, { width: 300, height: 600, pixelRatio: 2, stars, quality });
  const frame = (ms) => {
    t += ms;
    const cb = rafs.shift();
    if (cb) cb(t);
  };
  return { engine, log, uniforms, frame, advance: (ms) => (t += ms), rafs, now: () => t };
}

test('star shader has the lit attribute, tint and unlit level', () => {
  assert.match(STAR_VS, /attribute float aLit/);
  assert.match(STAR_VS, /uniform vec3 uTint/);
  assert.match(STAR_VS, /uniform float uUnlit/);
});

test('without setLitStars every star renders at normal brightness', () => {
  const { engine, uniforms, frame } = setup();
  engine.start();
  frame(16);
  assert.equal(uniforms.uUnlit, 1);
  assert.deepEqual(uniforms.uTint, [1, 1, 1]);
});

test('setLitStars dims unread stars and uploads one flag per star', () => {
  const { engine, log, uniforms, frame } = setup();
  engine.setLitStars(Uint8Array.from([1, 0, 0, 1, 0, 0, 0, 0]));
  const upload = log.filter((l) => l[0] === 'bufferData').pop();
  assert.equal(upload[1], 8);
  engine.start();
  frame(16);
  assert.ok(uniforms.uUnlit < 1 && uniforms.uUnlit > 0.3, 'unread stars are dim, not black');
  engine.setLitStars(null);
  frame(16);
  assert.equal(uniforms.uUnlit, 1, 'null turns the look off');
});

test('lightUp eases one star to 1 with single-element uploads and no per-frame full uploads', () => {
  const { engine, log, frame, advance } = setup();
  engine.setLitStars(new Uint8Array(8));
  engine.start();
  frame(16);
  log.length = 0;
  engine.lightUp(3);
  engine.lightUp(3);
  for (let k = 0; k < 6; k++) frame(300);
  const subs = log.filter((l) => l[0] === 'bufferSubData');
  assert.ok(subs.length >= 4 && subs.every((l) => l[1] === 12), 'only star 3 (byte offset 12) is touched');
  const values = subs.map((l) => l[2]);
  assert.deepEqual(values, [...values].sort((a, b) => a - b));
  assert.equal(values[values.length - 1], 1);
  assert.equal(log.filter((l) => l[0] === 'bufferData').length, 0);
  const uploads = () => log.filter((l) => l[0] === 'bufferSubData' || l[0] === 'bufferData').length;
  const before = uploads();
  frame(300);
  assert.equal(uploads(), before, 'finished animations cost nothing');
  engine.lightUp(3);
  frame(16);
  assert.equal(uploads(), before, 'already lit stars are ignored');
  engine.lightUp(-1);
  engine.lightUp(99);
  advance(1);
});

test('lightUp does nothing until the feature is on', () => {
  const { engine, log, frame } = setup();
  engine.start();
  frame(16);
  log.length = 0;
  engine.lightUp(2);
  frame(300);
  assert.equal(log.filter((l) => l[0] === 'bufferSubData').length, 0);
});

test('setSkin changes tint and background; null restores the defaults', () => {
  const { engine, log, uniforms, frame } = setup();
  engine.start();
  engine.setSkin({ tint: [1.1, 0.9, 0.7], clear: [0.05, 0.02, 0.03] });
  frame(16);
  assert.deepEqual(uniforms.uTint, [1.1, 0.9, 0.7]);
  assert.deepEqual(log.filter((l) => l[0] === 'clearColor').pop().slice(1, 4), [0.05, 0.02, 0.03]);
  engine.setSkin(null);
  frame(16);
  assert.deepEqual(uniforms.uTint, [1, 1, 1]);
  assert.deepEqual(log.filter((l) => l[0] === 'clearColor').pop().slice(1, 4), [0.02, 0.024, 0.06]);
});

const cloudDraws = (log) => log.filter((l) => l[0] === 'drawArrays' && ![64, 6000, 1, 8].includes(l[1])).map((l) => l[1]);

function atlasOf(count = 256) {
  return { width: 8, height: 8, pixels: new Uint8Array(8 * 8 * 4).fill(255), cols: 16, rows: 16, count };
}

test('cloud mode off: no cloud work at all', () => {
  const { engine, log, frame, uniforms } = setup(64);
  engine.start();
  for (let k = 0; k < 5; k++) frame(16);
  assert.equal(cloudDraws(log).length, 0);
  assert.deepEqual(engine.getCloudState(), { on: false, progress: 0, particles: 0, atlas: false });
  assert.equal(uniforms.uBoost, 1, 'stars keep their normal brightness');
});

test('cloud mode on: transition runs, particles are drawn, stars brighten; off gathers back and the layer stops', () => {
  const { engine, log, frame, uniforms, advance } = setup(64);
  log.length = 0;
  engine.setCloudAtlas(atlasOf());
  assert.ok(log.some(([op, n]) => op === 'bufferData' && n === 4000), 'particle buffers warm up with the atlas');
  engine.start();
  frame(16);
  log.length = 0;
  engine.setCloudMode(true);
  frame(500);
  assert.ok(!log.some(([op]) => op === 'bufferData' || op === 'texImage2D'), 'no uploads at the start of the flight');
  const mid = engine.getCloudState();
  assert.equal(mid.on, true);
  assert.ok(mid.progress > 0.1 && mid.progress < 0.9, `mid-transition ${mid.progress}`);
  assert.equal(cloudDraws(log).pop(), 4000, 'full particle budget by default');
  assert.ok(uniforms.uBoost > 1, 'poet stars are brighter nuclei');
  for (let k = 0; k < 6; k++) frame(500);
  assert.equal(engine.getCloudState().progress, 1);
  assert.equal(uniforms.uProgress, 1);
  assert.equal(uniforms.uHasAtlas, 1);
  assert.deepEqual(uniforms.uGrid, [16, 16]);

  engine.setCloudMode(false);
  frame(1300);
  const back = engine.getCloudState();
  assert.ok(back.progress < 1 && back.progress > 0, 'gathering back, not a jump');
  for (let k = 0; k < 6; k++) frame(500);
  assert.equal(engine.getCloudState().progress, 0);
  log.length = 0;
  for (let k = 0; k < 3; k++) frame(16);
  assert.equal(cloudDraws(log).length, 0, 'paused again once gathered');
  assert.equal(uniforms.uBoost, 1);
  advance(1);
});

test('reversing midway continues from the current progress', () => {
  const { engine, frame } = setup(64);
  engine.start();
  frame(16);
  engine.setCloudMode(true);
  frame(1300);
  const p = engine.getCloudState().progress;
  engine.setCloudMode(false);
  frame(1);
  const q = engine.getCloudState().progress;
  assert.ok(Math.abs(q - p) < 0.02, 'no jump when the direction flips');
  frame(2600);
  assert.equal(engine.getCloudState().progress, 0);
});

test('atlas: uploaded as raw bytes, invalid atlases fall back to dots', () => {
  const { engine, log, frame, uniforms } = setup(64);
  engine.setCloudAtlas(atlasOf());
  const up = log.find((l) => l[0] === 'texImage2D');
  assert.deepEqual([up[1], up[2], up[3]], [8, 8, 8 * 8 * 4]);
  assert.equal(engine.getCloudState().atlas, true);
  engine.setCloudAtlas({ width: 8, height: 8, pixels: new Uint8Array(3), cols: 16, rows: 16, count: 5 });
  assert.equal(engine.getCloudState().atlas, false, 'size mismatch is ignored');
  assert.ok(log.some((l) => l[0] === 'deleteTexture'));
  engine.start();
  engine.setCloudMode(true);
  for (let k = 0; k < 8; k++) frame(400);
  assert.equal(uniforms.uHasAtlas, 0, 'soft dots without an atlas');
  engine.setCloudAtlas(null);
  assert.equal(engine.getCloudState().atlas, false);
});

test('adaptive budget: slow frames step the particle count down, never back up', () => {
  const { engine, frame, log } = setup(64);
  engine.setCloudAtlas(atlasOf());
  engine.start();
  frame(16);
  engine.setCloudMode(true);
  for (let k = 0; k < 190; k++) frame(16);
  assert.equal(cloudDraws(log).pop(), 4000, 'smooth frames keep the full budget');
  const seen = [];
  engine.on('fps', (e) => seen.push(e.cloudParticles));
  for (let k = 0; k < 120; k++) frame(40);
  assert.ok(seen.includes(2500) && seen.includes(1200), `stepped down: ${seen}`);
  assert.equal(cloudDraws(log).pop(), 1200);
  for (let k = 0; k < 200; k++) frame(8);
  assert.equal(cloudDraws(log).pop(), 1200, 'fast frames do not bring them back');
});

test('low quality starts with the smallest budget', () => {
  const { engine, log, frame } = setup(64, 'low');
  engine.start();
  frame(16);
  engine.setCloudMode(true);
  for (let k = 0; k < 8; k++) frame(400);
  assert.equal(cloudDraws(log).pop(), 1200);
});

function formed(n = 200) {
  const ctx = setup(n);
  ctx.engine.setCloudAtlas(atlasOf());
  ctx.engine.start();
  ctx.frame(16);
  ctx.engine.setCloudMode(true);
  for (let k = 0; k < 190; k++) ctx.frame(16);
  return ctx;
}

/** A particle that is on screen well away from the centre (where all the test stars sit). */
function visibleParticle(engine) {
  for (let i = 0; i < 4000; i++) {
    const p = engine.projectCloud(i);
    if (p.visible && Math.hypot(p.x - 150, p.y - 300) > 60 && p.x > 20 && p.x < 280 && p.y > 20 && p.y < 580) return { i, p };
  }
  return null;
}

test('pickCloud: finds the character under the finger once the cloud is formed, not before, not without glyphs', () => {
  const early = setup(200);
  early.engine.setCloudAtlas(atlasOf());
  early.engine.start();
  early.frame(16);
  assert.equal(early.engine.pickCloud(150, 300), -1, 'cloud off');
  early.engine.setCloudMode(true);
  early.frame(300);
  assert.equal(early.engine.pickCloud(150, 300, 400), -1, 'still dispersing from the star map');

  const { engine } = formed();
  const v = visibleParticle(engine);
  assert.ok(v, 'some characters are on screen');
  const hit = engine.pickCloud(v.p.x, v.p.y);
  assert.ok(hit >= 0);
  const at = engine.projectCloud(hit);
  assert.ok(Math.hypot(at.x - v.p.x, at.y - v.p.y) <= 22, 'the pick is within the finger radius');
  assert.equal(engine.pickCloud(-500, -500), -1);
  const glyph = engine.cloudGlyphAt(hit);
  assert.ok(Number.isInteger(glyph) && glyph >= 0 && glyph < 256);
  assert.equal(engine.cloudGlyphAt(-1), -1);
  assert.equal(engine.cloudGlyphAt(99999), -1);

  const dots = setup(200);
  dots.engine.start();
  dots.frame(16);
  dots.engine.setCloudMode(true);
  for (let k = 0; k < 190; k++) dots.frame(16);
  const dv = visibleParticle(dots.engine);
  assert.equal(dots.engine.pickCloud(dv.p.x, dv.p.y), -1, 'without an atlas the particles are anonymous dots, so nothing to fish');
});

test('highlightCloud: eases in, slows the swirl, settles back and releases the pick', () => {
  const { engine, frame, uniforms } = formed();
  const v = visibleParticle(engine);
  frame(16);
  const t0 = uniforms.uCloudTime;
  frame(100);
  const free = uniforms.uCloudTime - t0;
  engine.highlightCloud(v.i);
  frame(16);
  assert.equal(uniforms.uPick, v.i);
  assert.ok(uniforms.uPickAmt > 0 && uniforms.uPickAmt < 1, 'eases in');
  for (let k = 0; k < 70; k++) frame(16);
  assert.ok(uniforms.uPickAmt > 0.95);
  const t1 = uniforms.uCloudTime;
  frame(100);
  assert.ok(uniforms.uCloudTime - t1 < free * 0.4, 'the swirl nearly stops around the fished character');
  engine.highlightCloud(-1);
  for (let k = 0; k < 110; k++) frame(16);
  assert.equal(uniforms.uPickAmt, 0);
  assert.equal(uniforms.uPick, -1, 'released');
  const t2 = uniforms.uCloudTime;
  frame(100);
  assert.ok(uniforms.uCloudTime - t2 > free * 0.9, 'and the swirl is back to normal speed');
});

test('tap payload carries cloudIndex; in 诗云模式 stars are not tappable, outside it they are', () => {
  const { engine, frame } = formed();
  const taps = [];
  engine.on('tap', (e) => taps.push(e));
  const doTap = (x, y) => {
    engine.handleTouch('start', [{ id: 1, x, y }]);
    frame(10);
    engine.handleTouch('end', []);
  };
  const v = visibleParticle(engine);
  doTap(v.p.x, v.p.y);
  assert.ok(taps[0].cloudIndex >= 0, 'a character was tapped');
  assert.equal(typeof taps[0].poetIndex, 'number');
  doTap(-400, -400);
  assert.equal(taps[1].cloudIndex, -1);
  assert.equal(taps[0].poetIndex, -1, 'a character tap never reports a star');
  // The stars all sit at the centre of this fake sky: tapping exactly there does not open a star while the cloud is on.
  const centre = engine.project(0);
  doTap(centre.x, centre.y);
  assert.equal(taps[taps.length - 1].poetIndex, -1, 'poet stars are not tappable inside the cloud');
  engine.setCloudMode(false);
  for (let k = 0; k < 200; k++) frame(16);
  doTap(centre.x, centre.y);
  const after = taps[taps.length - 1];
  assert.ok(after.poetIndex >= 0, 'stars are tappable again once the mode is off');
  assert.equal(after.cloudIndex, -1);

  const off = setup(200);
  off.engine.start();
  off.frame(16);
  const offTaps = [];
  off.engine.on('tap', (e) => offTaps.push(e));
  off.engine.handleTouch('start', [{ id: 1, x: 150, y: 300 }]);
  off.frame(10);
  off.engine.handleTouch('end', []);
  assert.equal(offTaps[0].cloudIndex, -1, 'cloud off: stars only');
});

test('a fished character calms the rest: galaxy and other characters dim smoothly, then recover', () => {
  const { engine, frame, uniforms } = formed();
  const v = visibleParticle(engine);
  frame(16);
  assert.equal(uniforms.uCalm, 0);
  engine.highlightCloud(v.i);
  frame(16);
  const early = uniforms.uCalm;
  assert.ok(early > 0 && early < 0.2, `eases in, not a jump (${early})`);
  for (let k = 0; k < 110; k++) frame(16);
  assert.ok(uniforms.uCalm > 0.97, 'fully calm behind an open card');
  engine.highlightCloud(-1);
  frame(16);
  assert.ok(uniforms.uCalm < 0.99 && uniforms.uCalm > 0.9, 'recovers smoothly too');
  for (let k = 0; k < 200; k++) frame(16);
  assert.equal(uniforms.uCalm, 0, 'back to full brightness');
});

test('shader dimming: stars lose about 40%, other characters about 55%, the fished one is exempt', () => {
  const { STAR_VS, CLOUD_VS } = require('../miniprogram/engine/shaders.js');
  assert.match(STAR_VS, /\(1\.0 - 0\.42 \* uCalm\)/);
  assert.match(CLOUD_VS, /mix\(alpha \* \(1\.0 - 0\.55 \* uCalm\), k, lift\)/, 'at full lift the fished character is at full alpha');
  assert.match(CLOUD_VS, /precision highp float/);
});
