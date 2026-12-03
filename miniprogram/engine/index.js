// Star map engine. Platform-agnostic: no wx / window / document in this directory.
// Contract: docs/contracts.md section 9, types Engine / EngineHost / EngineOptions.

const { DYNASTIES } = require('../shared/constants');
const { BANDS, GALAXY_RADIUS } = require('../shared/layout');
const M = require('./math');
const { STAR_VS, STAR_FS, RING_VS, RING_FS } = require('./shaders');
const { createProgram, createBuffer, bindAttrib } = require('./gl');
const { createCamera } = require('./camera');
const { createGestures } = require('./gestures');

const LOW_QUALITY_STARS = 4000;
const DUST_COUNT = 6000;
const DUST_SLOT = 7;
const DIM_LEVEL = 0.12;
const UNLIT_LEVEL = 0.55;
const LIGHT_UP_MS = 1400;
const CLEAR_COLOR = [0.02, 0.024, 0.06];
const AUTO_FPS_WINDOW_MS = 2000;
const AUTO_FPS_THRESHOLD = 45;
const IDLE_ROTATE_AFTER_MS = 5000;
const IDLE_ROTATE_SPEED = 0.00002;
const CAMERA_EVENT_INTERVAL_MS = 100;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildStarColors(stars, palette) {
  const rgb = palette.map(M.hexToRgb);
  const colors = new Float32Array(stars.count * 3);
  for (let i = 0; i < stars.count; i++) {
    const base = rgb[stars.dynasty[i]] || [1, 1, 1];
    const b = Math.min(1, Math.log2(1 + stars.poemCounts[i]) / 13);
    const famous = stars.flags[i] & 1;
    const white = famous ? 0.38 : 0.04 + 0.26 * b;
    const intensity = (0.62 + 0.38 * b) * (0.9 + 0.2 * stars.seeds[i]);
    for (let c = 0; c < 3; c++) {
      const warm = [1, 0.96, 0.9][c];
      colors[i * 3 + c] = (base[c] * (1 - white) + warm * white) * intensity;
    }
  }
  return colors;
}

function buildDust(palette) {
  const rgb = palette.map(M.hexToRgb);
  const rand = mulberry32(0x5eed);
  const pos = new Float32Array(DUST_COUNT * 3);
  const col = new Float32Array(DUST_COUNT * 3);
  const size = new Float32Array(DUST_COUNT);
  const seed = new Float32Array(DUST_COUNT);
  const dyn = new Float32Array(DUST_COUNT).fill(DUST_SLOT);
  for (let i = 0; i < DUST_COUNT; i++) {
    const r = (GALAXY_RADIUS + 14) * Math.pow(rand(), 0.7);
    const arm = Math.floor(rand() * 4);
    const theta = (arm / 4) * Math.PI * 2 + 2.3 * Math.log(1 + r / 7) + (rand() - 0.5) * (0.5 + 6 / (r + 8));
    pos[i * 3] = Math.cos(theta) * r;
    pos[i * 3 + 1] = (rand() - 0.5) * (2 + 8 * Math.exp(-r / 20));
    pos[i * 3 + 2] = Math.sin(theta) * r;
    let band = BANDS.findIndex((b) => r < b[1]);
    if (band < 0) band = BANDS.length - 1;
    const c = rgb[band];
    const k = 0.1 + 0.08 * rand();
    col[i * 3] = c[0] * k;
    col[i * 3 + 1] = c[1] * k;
    col[i * 3 + 2] = c[2] * k * 1.2;
    size[i] = 2.5 + 4 * rand();
    seed[i] = rand();
  }
  return { pos, col, size, seed, dyn };
}

/**
 * @param {import('../types/contracts').EngineHost} host
 * @param {import('../types/contracts').EngineOptions} options
 * @returns {import('../types/contracts').Engine}
 */
function createEngine(host, options) {
  const { gl } = host;
  const stars = options.stars;
  const palette = options.palette || DYNASTIES.map((d) => d.color);
  let width = options.width;
  let height = options.height;
  let pixelRatio = options.pixelRatio || 1;
  let qualityMode = options.quality || 'auto';
  let quality = qualityMode === 'low' ? 'low' : 'high';

  const listeners = {};
  function emit(event, payload) {
    (listeners[event] || []).slice().forEach((cb) => cb(payload));
  }

  const starProg = createProgram(gl, STAR_VS, STAR_FS);
  const ringProg = createProgram(gl, RING_VS, RING_FS);
  const maxPoint = Math.min(63, (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) || [1, 63])[1]);

  const dynAttr = new Float32Array(stars.count);
  for (let i = 0; i < stars.count; i++) dynAttr[i] = stars.dynasty[i];
  const buffers = {
    pos: createBuffer(gl, stars.positions),
    color: createBuffer(gl, buildStarColors(stars, palette)),
    size: createBuffer(gl, stars.sizes),
    seed: createBuffer(gl, stars.seeds),
    dyn: createBuffer(gl, dynAttr),
    lit: gl.createBuffer(),
  };
  const litValues = new Float32Array(stars.count);
  const litOne = new Float32Array(1);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.lit);
  gl.bufferData(gl.ARRAY_BUFFER, litValues, gl.DYNAMIC_DRAW);
  const dust = buildDust(palette);
  const dustBuffers = {
    pos: createBuffer(gl, dust.pos),
    color: createBuffer(gl, dust.col),
    size: createBuffer(gl, dust.size),
    seed: createBuffer(gl, dust.seed),
    dyn: createBuffer(gl, dust.dyn),
    lit: createBuffer(gl, new Float32Array(DUST_COUNT)),
  };
  const ringPos = new Float32Array(3);
  const ringBuffer = gl.createBuffer();

  const dim = new Float32Array(8).fill(1);
  let unlitLevel = 1;
  let tint = [1, 1, 1];
  let clearColor = CLEAR_COLOR;
  const lightingUp = new Map();
  const camera = createCamera();
  let selected = -1;
  let running = false;
  let rafId = 0;
  let disposed = false;
  let startTime = host.now();
  let lastFrame = 0;
  let lastInteract = host.now();
  let cameraDirty = true;
  let lastCameraEmit = 0;
  let fpsFrames = 0;
  let fpsWindowStart = 0;
  let autoWindow = null;
  let contextLostEmitted = false;

  function drawCount() {
    return quality === 'low' ? Math.min(stars.count, LOW_QUALITY_STARS) : stars.count;
  }

  function sizeScale() {
    return height * pixelRatio * 0.28;
  }

  function apparentRadiusCss(i, viewZ) {
    const px = Math.min(maxPoint, Math.max(1.25 * pixelRatio, (stars.sizes[i] * sizeScale()) / Math.max(0.1, viewZ)));
    return px / pixelRatio / 2;
  }

  function resize(w, h, pr) {
    width = w;
    height = h;
    pixelRatio = pr || pixelRatio;
    camera.setAspect(width / Math.max(1, height));
    cameraDirty = true;
  }

  function bindStarAttribs(set) {
    bindAttrib(gl, starProg.attribs.aPos, set.pos, 3);
    bindAttrib(gl, starProg.attribs.aColor, set.color, 3);
    bindAttrib(gl, starProg.attribs.aSize, set.size, 1);
    bindAttrib(gl, starProg.attribs.aSeed, set.seed, 1);
    bindAttrib(gl, starProg.attribs.aDyn, set.dyn, 1);
    bindAttrib(gl, starProg.attribs.aLit, set.lit, 1);
  }

  function render(now) {
    const t = (now - startTime) / 1000;
    gl.viewport(0, 0, Math.round(width * pixelRatio), Math.round(height * pixelRatio));
    gl.clearColor(clearColor[0], clearColor[1], clearColor[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);

    gl.useProgram(starProg.program);
    const u = starProg.uniforms;
    gl.uniformMatrix4fv(u.uView, false, camera.view);
    gl.uniformMatrix4fv(u.uProj, false, camera.proj);
    gl.uniform1f(u.uTime, t);
    gl.uniform1f(u.uSizeScale, sizeScale());
    gl.uniform1f(u.uMinPoint, 1.25 * pixelRatio);
    gl.uniform1f(u.uMaxPoint, maxPoint);
    gl.uniform1fv(u.uDim, dim);
    gl.uniform1f(u.uUnlit, unlitLevel);
    gl.uniform3f(u.uTint, tint[0], tint[1], tint[2]);

    if (quality === 'high') {
      gl.uniform1f(u.uTwinkle, 1);
      bindStarAttribs(dustBuffers);
      gl.drawArrays(gl.POINTS, 0, DUST_COUNT);
    }
    gl.uniform1f(u.uTwinkle, quality === 'high' ? 1 : 0);
    bindStarAttribs(buffers);
    gl.drawArrays(gl.POINTS, 0, drawCount());

    if (selected >= 0) {
      ringPos[0] = stars.positions[selected * 3];
      ringPos[1] = stars.positions[selected * 3 + 1];
      ringPos[2] = stars.positions[selected * 3 + 2];
      gl.useProgram(ringProg.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, ringBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, ringPos, gl.DYNAMIC_DRAW);
      bindAttrib(gl, ringProg.attribs.aPos, ringBuffer, 3);
      const p = project(selected);
      const ringPx = Math.min(maxPoint, Math.max(26 * pixelRatio, p.radius * pixelRatio * 4));
      gl.uniformMatrix4fv(ringProg.uniforms.uView, false, camera.view);
      gl.uniformMatrix4fv(ringProg.uniforms.uProj, false, camera.proj);
      gl.uniform1f(ringProg.uniforms.uPointSize, ringPx);
      gl.uniform1f(ringProg.uniforms.uTime, t);
      gl.uniform3f(ringProg.uniforms.uColor, 1, 0.93, 0.75);
      gl.drawArrays(gl.POINTS, 0, 1);
    }
  }

  function stepLightUp(now) {
    if (!lightingUp.size) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.lit);
    for (const [i, t0] of lightingUp) {
      const k = Math.min(1, (now - t0) / LIGHT_UP_MS);
      const eased = 1 - Math.pow(1 - k, 3);
      litValues[i] = eased;
      litOne[0] = eased;
      gl.bufferSubData(gl.ARRAY_BUFFER, i * 4, litOne);
      if (k >= 1) lightingUp.delete(i);
    }
  }

  function trackFps(now) {
    if (!fpsWindowStart) fpsWindowStart = now;
    fpsFrames++;
    if (autoWindow) {
      autoWindow.frames++;
      if (now - autoWindow.start >= AUTO_FPS_WINDOW_MS) {
        const fps = (autoWindow.frames * 1000) / (now - autoWindow.start);
        autoWindow = null;
        if (qualityMode === 'auto' && fps < AUTO_FPS_THRESHOLD) quality = 'low';
      }
    }
    if (now - fpsWindowStart >= 1000) {
      emit('fps', { fps: Math.round((fpsFrames * 1000) / (now - fpsWindowStart)), quality, drawnCount: drawCount() });
      fpsFrames = 0;
      fpsWindowStart = now;
    }
  }

  function frame() {
    if (!running || disposed) return;
    rafId = host.requestAnimationFrame(frame);
    if (gl.isContextLost && gl.isContextLost()) {
      if (!contextLostEmitted) {
        contextLostEmitted = true;
        emit('contextLost', {});
      }
      return;
    }
    const now = host.now();
    const dt = lastFrame ? Math.min(100, now - lastFrame) : 16.7;
    lastFrame = now;

    let changed = camera.step(now);
    changed = gestures.step(dt) || changed;
    let auto = false;
    if (!changed && !cameraDirty && !gestures.active() && selected < 0 && now - lastInteract > IDLE_ROTATE_AFTER_MS) {
      camera.state.yaw += IDLE_ROTATE_SPEED * dt;
      camera.update();
      auto = true;
    }
    if (changed) cameraDirty = true;
    if ((cameraDirty || auto) && now - lastCameraEmit >= CAMERA_EVENT_INTERVAL_MS) {
      lastCameraEmit = now;
      emit('cameraChange', Object.assign(camera.snapshot(), { auto: !cameraDirty }));
      cameraDirty = false;
    }
    stepLightUp(now);
    render(now);
    trackFps(now);
  }

  /** CPU projection pick in CSS pixels. */
  function pick(x, y, radiusPx = 12) {
    const vp = camera.viewProj;
    const v = camera.view;
    const pos = stars.positions;
    let best = -1;
    let bestScore = Infinity;
    const n = drawCount();
    for (let i = 0; i < n; i++) {
      const px = pos[i * 3];
      const py = pos[i * 3 + 1];
      const pz = pos[i * 3 + 2];
      const w = vp[3] * px + vp[7] * py + vp[11] * pz + vp[15];
      if (w <= 0.1) continue;
      const sx = ((vp[0] * px + vp[4] * py + vp[8] * pz + vp[12]) / w * 0.5 + 0.5) * width;
      const sy = (0.5 - (vp[1] * px + vp[5] * py + vp[9] * pz + vp[13]) / w * 0.5) * height;
      const dx = sx - x;
      const dy = sy - y;
      if (Math.abs(dx) > 64 || Math.abs(dy) > 64) continue;
      const d = Math.hypot(dx, dy);
      const viewZ = -(v[2] * px + v[6] * py + v[10] * pz + v[14]);
      const r = apparentRadiusCss(i, viewZ);
      if (d > Math.max(radiusPx, r)) continue;
      const score = d - r * 0.5 + (dim[stars.dynasty[i]] < 1 ? 6 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  function project(i) {
    const vp = camera.viewProj;
    const v = camera.view;
    const px = stars.positions[i * 3];
    const py = stars.positions[i * 3 + 1];
    const pz = stars.positions[i * 3 + 2];
    const w = vp[3] * px + vp[7] * py + vp[11] * pz + vp[15];
    const viewZ = -(v[2] * px + v[6] * py + v[10] * pz + v[14]);
    if (w <= 0.1) return { x: 0, y: 0, visible: false, radius: 0 };
    const x = ((vp[0] * px + vp[4] * py + vp[8] * pz + vp[12]) / w * 0.5 + 0.5) * width;
    const y = (0.5 - (vp[1] * px + vp[5] * py + vp[9] * pz + vp[13]) / w * 0.5) * height;
    return { x, y, visible: x >= 0 && x <= width && y >= 0 && y <= height, radius: apparentRadiusCss(i, viewZ) };
  }

  const gestures = createGestures(camera, {
    now: () => host.now(),
    onInteract() {
      lastInteract = host.now();
      camera.cancel();
    },
    onTap(x, y) {
      emit('tap', { poetIndex: pick(x, y), x, y });
    },
  });

  const engine = {
    start() {
      if (running || disposed) return;
      running = true;
      lastFrame = 0;
      if (qualityMode === 'auto' && !autoWindow && quality === 'high') autoWindow = { start: host.now(), frames: 0 };
      rafId = host.requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      if (rafId) host.cancelAnimationFrame(rafId);
      rafId = 0;
      autoWindow = null;
    },
    resize,
    dispose() {
      if (disposed) return;
      engine.stop();
      disposed = true;
      for (const b of Object.values(buffers)) gl.deleteBuffer(b);
      for (const b of Object.values(dustBuffers)) gl.deleteBuffer(b);
      gl.deleteBuffer(ringBuffer);
      gl.deleteProgram(starProg.program);
      gl.deleteProgram(ringProg.program);
      for (const k of Object.keys(listeners)) delete listeners[k];
    },
    handleTouch(phase, touches) {
      gestures.handle(phase, touches, height);
      cameraDirty = true;
    },
    pick,
    project(i) {
      const p = project(i);
      return { x: p.x, y: p.y, visible: p.visible };
    },
    getCamera: () => camera.snapshot(),
    setCamera(state, opts = {}) {
      if (opts.animate) return camera.animateTo(state, opts.durationMs || 800, host.now());
      camera.cancel();
      Object.assign(camera.state, state, state.target ? { target: state.target.slice() } : {});
      camera.update();
      cameraDirty = true;
      return Promise.resolve();
    },
    flyTo(i, opts = {}) {
      if (i < 0 || i >= stars.count) return Promise.resolve();
      lastInteract = host.now();
      // Far enough that neighbouring stars stay points instead of blooming into discs.
      const distance = opts.distance || Math.min(90, Math.max(50, 44 + stars.sizes[i] * 2.2));
      const target = [stars.positions[i * 3], stars.positions[i * 3 + 1], stars.positions[i * 3 + 2]];
      return camera.animateTo({ target, distance, pitch: 0.32 }, opts.durationMs || 1200, host.now());
    },
    setSelected(i) {
      selected = i >= 0 && i < stars.count ? i : -1;
    },
    /** flags[i] = 1 lights star i, 0 leaves it dim; null turns the light-up look off (all stars normal). */
    setLitStars(flags) {
      lightingUp.clear();
      unlitLevel = flags ? UNLIT_LEVEL : 1;
      for (let i = 0; i < stars.count; i++) litValues[i] = flags && flags[i] ? 1 : 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.lit);
      gl.bufferData(gl.ARRAY_BUFFER, litValues, gl.DYNAMIC_DRAW);
    },
    /** Fade star i from dim to lit over about 1.4 s (needs setLitStars first). */
    lightUp(i) {
      if (i < 0 || i >= stars.count || unlitLevel === 1 || litValues[i] >= 1 || lightingUp.has(i)) return;
      lightingUp.set(i, host.now());
    },
    /** tint multiplies star and dust colour, clear is the background colour; both [r, g, b] in 0..1. */
    setSkin(skin) {
      tint = skin && skin.tint ? skin.tint.slice(0, 3) : [1, 1, 1];
      clearColor = skin && skin.clear ? skin.clear.slice(0, 3) : CLEAR_COLOR;
    },
    setDynastyHighlight(mask) {
      for (let d = 0; d < 7; d++) dim[d] = mask & (1 << d) ? 1 : DIM_LEVEL;
      dim[DUST_SLOT] = 1;
    },
    setQuality(q) {
      qualityMode = q;
      quality = q === 'low' ? 'low' : 'high';
      autoWindow = q === 'auto' && running ? { start: host.now(), frames: 0 } : null;
    },
    on(event, cb) {
      (listeners[event] = listeners[event] || []).push(cb);
      return () => {
        listeners[event] = (listeners[event] || []).filter((f) => f !== cb);
      };
    },
  };

  resize(width, height, pixelRatio);
  return engine;
}

module.exports = { createEngine };
