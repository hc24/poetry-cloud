// Engine light-up and skin API against a recording fake WebGL context.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createEngine } = require('../miniprogram/engine/index.js');
const { STAR_VS } = require('../miniprogram/engine/shaders.js');

const ATTRIBS = ['aPos', 'aColor', 'aSize', 'aSeed', 'aDyn', 'aLit'];
const UNIFORMS = ['uView', 'uProj', 'uTime', 'uSizeScale', 'uTwinkle', 'uMinPoint', 'uMaxPoint', 'uDim[0]', 'uUnlit', 'uTint', 'uPointSize', 'uColor'];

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
  };
  const gl = new Proxy(target, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  return { gl, log, uniforms };
}

function setup(n = 8) {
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
  const engine = createEngine(host, { width: 300, height: 600, pixelRatio: 2, stars });
  const frame = (ms) => {
    t += ms;
    const cb = rafs.shift();
    if (cb) cb(t);
  };
  return { engine, log, uniforms, frame, advance: (ms) => (t += ms), rafs };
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
