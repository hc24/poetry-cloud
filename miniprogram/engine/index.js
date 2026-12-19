// Star map engine. Platform-agnostic: no wx / window / document in this directory.
// Contract: docs/contracts.md section 9, types Engine / EngineHost / EngineOptions.

const { DYNASTIES, DYNASTY_ORDER } = require('../shared/constants');
const { BANDS, GALAXY_RADIUS } = require('../shared/layout');
const M = require('./math');
const { STAR_VS, STAR_FS, RING_VS, RING_FS, CLOUD_VS, CLOUD_FS } = require('./shaders');
const cloudLogic = require('../shared/cloud');
const { createProgram, createBuffer, bindAttrib } = require('./gl');
const { createCamera, FOV } = require('./camera');
const { createGestures } = require('./gestures');
const dynastyFilter = require('./dynastyFilter');
const { createMorph } = require('./morph');
const { createLinkLayer, LINK_SETTLE_MS } = require('./links');

// Stars fly to a new layout (setLayout) over this long; the host times its camera flight to match.
const LAYOUT_MS = 1300;
const LOW_QUALITY_STARS = 4000;
const DUST_COUNT = 6000;
const DUST_SLOT = DYNASTIES.length; // dust sits just outside the dynasty slots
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
    let band = DYNASTY_ORDER.find((code) => r < BANDS[code][1]);
    if (band === undefined) band = 6;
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
  const cloudProg = createProgram(gl, CLOUD_VS, CLOUD_FS);
  const maxPoint = Math.min(63, (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) || [1, 63])[1]);

  const starColors = buildStarColors(stars, palette);
  const dynAttr = new Float32Array(stars.count);
  for (let i = 0; i < stars.count; i++) dynAttr[i] = stars.dynasty[i];
  const memValues = new Float32Array(stars.count);
  const buffers = {
    pos: createBuffer(gl, stars.positions),
    color: createBuffer(gl, starColors),
    size: createBuffer(gl, stars.sizes),
    seed: createBuffer(gl, stars.seeds),
    dyn: createBuffer(gl, dynAttr),
    lit: gl.createBuffer(),
    off: createBuffer(gl, memValues),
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
  const links = createLinkLayer(gl);
  const haloBuffer = gl.createBuffer();
  let halo = [];
  const ringPos = new Float32Array(3);
  const ringBuffer = gl.createBuffer();

  const dim = new Float32Array(DYNASTIES.length + 1).fill(1);
  let unlitLevel = 1;
  let tint = [1, 1, 1];
  let clearColor = CLEAR_COLOR;
  const lightingUp = new Map();
  // Dynasty filter (setDynastyFilter): per-dynasty fades live in a uniform array, no buffer is touched.
  const filter = dynastyFilter.createDynastyFilter();
  // Layout (setLayout): the positions stars rest at; a second GPU buffer holds the morph target.
  const morph = createMorph(stars.positions, stars.seeds);
  let wantedLayout = null;
  let wantedScale = 1;
  const sizeMul = { from: 1, to: 1 };
  let viewBuffer = null;

  // Character sprites are prepared with the atlas and drawn only while the cloud is visible.
  const cloudCtl = cloudLogic.createCloudController();
  const cloud = {
    particles: null,
    buffers: null,
    texture: null,
    atlas: null,
    level: cloudLogic.startLevel(quality),
    dirty: true,
    progress: 0,
    // Swirl clock: slows to a near stop while a character is highlighted, so it stays where it was fished.
    time: 0,
    pick: -1,
    pickAmt: 0,
    pickTarget: 0,
    // 0..1, eased more slowly than pickAmt: dims the galaxy and the other characters behind an open card.
    calm: 0,
  };
  const pickPos = [0, 0, 0];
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

  function bindStarAttribs(set, posTo) {
    bindAttrib(gl, starProg.attribs.aPos, set.pos, 3);
    bindAttrib(gl, starProg.attribs.aPosTo, posTo || set.pos, 3);
    bindAttrib(gl, starProg.attribs.aColor, set.color, 3);
    bindAttrib(gl, starProg.attribs.aSize, set.size, 1);
    bindAttrib(gl, starProg.attribs.aSeed, set.seed, 1);
    bindAttrib(gl, starProg.attribs.aDyn, set.dyn, 1);
    bindAttrib(gl, starProg.attribs.aLit, set.lit, 1);
    bindAttrib(gl, starProg.attribs.aOff, set.off || set.lit, 1);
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
    gl.uniform4f(u.uShowA, filter.show[0], filter.show[1], filter.show[2], filter.show[3]);
    gl.uniform4f(u.uShowB, filter.show[4], filter.show[5], filter.show[6], filter.show[7]);
    const mk = morph.progress();
    gl.uniform1f(u.uMorph, mk);
    gl.uniform1f(u.uMul, sizeMul.from + (sizeMul.to - sizeMul.from) * mk * mk * (3 - 2 * mk));
    gl.uniform1f(u.uUnlit, unlitLevel);
    gl.uniform3f(u.uTint, tint[0], tint[1], tint[2]);
    gl.uniform1f(u.uBoost, 1 + 0.45 * smooth01(cloud.progress));
    gl.uniform1f(u.uCalm, cloud.calm);

    if (quality === 'high') {
      gl.uniform1f(u.uTwinkle, 1);
      bindStarAttribs(dustBuffers);
      gl.drawArrays(gl.POINTS, 0, DUST_COUNT);
    }
    gl.uniform1f(u.uTwinkle, quality === 'high' ? 1 : 0);
    bindStarAttribs(buffers, viewBuffer);
    gl.drawArrays(gl.POINTS, 0, drawCount());

    if (cloud.progress > 0) drawCloud(t);

    if (links.active()) {
      const visibility = 1 - smooth01(Math.min(1, cloud.progress * 1.6));
      links.draw({ view: camera.view, proj: camera.proj, time: t, visibility, show: filter.show, width: Math.round(width * pixelRatio), height: Math.round(height * pixelRatio), pixelRatio });
      drawHalos(t, visibility * links.state().fade);
    }

    if (selected >= 0 && filter.opacity(stars.dynasty[selected]) > 0.05) {
      const at = morph.pos();
      ringPos[0] = at[selected * 3];
      ringPos[1] = at[selected * 3 + 1];
      ringPos[2] = at[selected * 3 + 2];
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

  const smooth01 = (v) => v * v * (3 - 2 * v);

  /** A soft ring around each related star: still readable if the line shader misbehaves on some GPU. */
  function drawHalos(t, level) {
    if (!halo.length || level <= 0.01) return;
    gl.useProgram(ringProg.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, haloBuffer);
    bindAttrib(gl, ringProg.attribs.aPos, haloBuffer, 3);
    const r = ringProg.uniforms;
    gl.uniformMatrix4fv(r.uView, false, camera.view);
    gl.uniformMatrix4fv(r.uProj, false, camera.proj);
    gl.uniform1f(r.uPointSize, Math.min(maxPoint, 22 * pixelRatio));
    gl.uniform1f(r.uTime, t);
    halo.forEach((i, n) => {
      const k = level * filter.opacity(stars.dynasty[i]) * 0.6;
      if (k < 0.02) return;
      gl.uniform3f(r.uColor, 0.8 * k, 0.88 * k, k);
      gl.drawArrays(gl.POINTS, n, 1);
    });
  }

  function cloudDrawCount() {
    if (!cloud.particles) return 0;
    const level = Math.max(cloud.level, cloudLogic.startLevel(quality));
    return Math.min(cloud.particles.count, cloudLogic.LEVELS[level]);
  }

  function freeCloudBuffers() {
    if (!cloud.buffers) return;
    for (const b of Object.values(cloud.buffers)) gl.deleteBuffer(b);
    cloud.buffers = null;
  }

  /** Particle attributes are generated once, on first use, and again only if the atlas size changes. */
  function ensureCloud() {
    if (cloud.particles && !cloud.dirty) return;
    freeCloudBuffers();
    const p = cloudLogic.buildParticles({
      count: cloudLogic.LEVELS[0],
      starCount: stars.count,
      positions: stars.positions,
      colors: starColors,
      glyphCount: cloud.atlas ? cloud.atlas.count : 1,
    });
    cloud.buffers = {
      orbit: createBuffer(gl, p.orbit),
      start: createBuffer(gl, p.start),
      color: createBuffer(gl, p.color),
      seed: createBuffer(gl, p.seed),
      size: createBuffer(gl, p.size),
      glyph: createBuffer(gl, p.glyph),
      id: createBuffer(gl, Float32Array.from({ length: p.count }, (_, i) => i)),
    };
    cloud.particles = p;
    cloud.dirty = false;
  }

  function cloudRadius() {
    return Math.max(GALAXY_RADIUS * 1.2, Math.min(camera.state.distance * 0.95, 260));
  }

  function drawCloud(t) {
    ensureCloud();
    const n = cloudDrawCount();
    if (!n) return;
    gl.useProgram(cloudProg.program);
    const cu = cloudProg.uniforms;
    const a = cloudProg.attribs;
    const b = cloud.buffers;
    const radius = cloudRadius();
    gl.uniformMatrix4fv(cu.uView, false, camera.view);
    gl.uniformMatrix4fv(cu.uProj, false, camera.proj);
    gl.uniform1f(cu.uTime, t);
    gl.uniform1f(cu.uCloudTime, cloud.time);
    gl.uniform1f(cu.uProgress, cloud.progress);
    gl.uniform1f(cu.uRadius, radius);
    gl.uniform1f(cu.uSizeScale, sizeScale() * 2.2);
    gl.uniform1f(cu.uMinPoint, 1.25 * pixelRatio);
    gl.uniform1f(cu.uMaxPoint, maxPoint);
    const target = camera.state.target;
    gl.uniform3f(cu.uCenter, target[0], target[1], target[2]);
    if (cloud.pick >= 0 && cloud.pick < n) {
      cloudLogic.particlePosition(pickPos, cloud.particles, cloud.pick, cloud.time, cloud.progress, radius, target);
    }
    gl.uniform1f(cu.uPick, cloud.pick >= 0 && cloud.pick < n ? cloud.pick : -1);
    gl.uniform3f(cu.uPickPos, pickPos[0], pickPos[1], pickPos[2]);
    gl.uniform1f(cu.uPickAmt, cloud.pickAmt);
    gl.uniform1f(cu.uCalm, cloud.calm);
    gl.uniform1f(cu.uPartRadius, radius * 0.16);
    if (cloud.atlas && cloud.texture) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cloud.texture);
      gl.uniform1i(cu.uAtlas, 0);
      gl.uniform2f(cu.uGrid, cloud.atlas.cols, cloud.atlas.rows);
      gl.uniform1f(cu.uHasAtlas, 1);
    } else {
      gl.uniform1f(cu.uHasAtlas, 0);
    }
    bindAttrib(gl, a.aOrbit, b.orbit, 3);
    bindAttrib(gl, a.aStart, b.start, 3);
    bindAttrib(gl, a.aColor, b.color, 3);
    bindAttrib(gl, a.aSeed, b.seed, 1);
    bindAttrib(gl, a.aSize, b.size, 1);
    bindAttrib(gl, a.aGlyph, b.glyph, 1);
    bindAttrib(gl, a.aId, b.id, 1);
    gl.drawArrays(gl.POINTS, 0, n);
  }

  function stepCloud(dtMs) {
    if (cloud.progress <= 0) {
      cloud.pick = -1;
      cloud.pickAmt = 0;
      cloud.pickTarget = 0;
      cloud.calm = 0;
      return;
    }
    cloud.time += (dtMs / 1000) * (1 - 0.85 * cloud.pickAmt);
    const delta = cloud.pickTarget - cloud.pickAmt;
    cloud.pickAmt += delta * Math.min(1, dtMs / 260);
    cloud.calm += (cloud.pickTarget - cloud.calm) * Math.min(1, dtMs / 420);
    if (cloud.pickTarget === 0 && cloud.calm < 0.01) cloud.calm = 0;
    if (cloud.pickTarget === 0 && cloud.pickAmt < 0.01) {
      cloud.pickAmt = 0;
      cloud.pick = -1;
    }
  }

  /** Characters can be picked once the cloud is mostly formed and has glyphs (without an atlas they are anonymous dots). */
  function cloudPickable() {
    return !!cloud.atlas && !!cloud.particles && cloud.progress >= 0.6 && cloudCtl.target() === 1;
  }

  function particleApparentRadius(i, viewZ) {
    const px = Math.min(maxPoint, Math.max(1.25 * pixelRatio, (cloud.particles.size[i] * sizeScale() * 2.2) / Math.max(0.1, viewZ)));
    return px / pixelRatio / 2;
  }

  function pickCloudRaw(x, y, radiusPx) {
    if (!cloudPickable()) return { index: -1, distance: Infinity };
    return cloudLogic.pickParticle({
      count: cloudDrawCount(),
      particles: cloud.particles,
      cloudTime: cloud.time,
      progress: cloud.progress,
      radius: cloudRadius(),
      center: camera.state.target,
      viewProj: camera.viewProj,
      view: camera.view,
      width,
      height,
      x,
      y,
      radiusPx: radiusPx || 22,
      apparentRadius: particleApparentRadius,
    });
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
      const fps = Math.round((fpsFrames * 1000) / (now - fpsWindowStart));
      cloud.level = cloudLogic.nextLevel(cloud.level, fps, cloud.progress);
      emit('fps', { fps, quality, drawnCount: drawCount(), cloudParticles: cloud.progress > 0 ? cloudDrawCount() : 0 });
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
    filter.step(dt);
    morph.step(dt);
    cloud.progress = cloudCtl.progressAt(now);
    stepCloud(dt);
    links.step(dt);
    render(now);
    trackFps(now);
  }

  /** CPU projection pick in CSS pixels. */
  function pickStar(x, y, radiusPx = 12) {
    const vp = camera.viewProj;
    const v = camera.view;
    // Stars are in flight while the layout morphs: nothing to tap until they settle.
    if (morph.moving()) return { index: -1, distance: Infinity };
    const pos = morph.pos();
    let best = -1;
    let bestScore = Infinity;
    let bestD = Infinity;
    const n = drawCount();
    for (let i = 0; i < n; i++) {
      const px = pos[i * 3];
      const py = pos[i * 3 + 1];
      const pz = pos[i * 3 + 2];
      const w = vp[3] * px + vp[7] * py + vp[11] * pz + vp[15];
      if (w <= 0.1) continue;
      const sx = ((vp[0] * px + vp[4] * py + vp[8] * pz + vp[12]) / w * 0.5 + 0.5) * width;
      const sy = (0.5 - (vp[1] * px + vp[5] * py + vp[9] * pz + vp[13]) / w * 0.5) * height;
      if (!filter.pickable(stars.dynasty[i])) continue;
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
        bestD = d;
        best = i;
      }
    }
    return { index: best, distance: bestD };
  }

  function pick(x, y, radiusPx = 12) {
    return pickStar(x, y, radiusPx).index;
  }

  function project(i) {
    const vp = camera.viewProj;
    const v = camera.view;
    const at = morph.pos();
    const px = at[i * 3];
    const py = at[i * 3 + 1];
    const pz = at[i * 3 + 2];
    const w = vp[3] * px + vp[7] * py + vp[11] * pz + vp[15];
    const viewZ = -(v[2] * px + v[6] * py + v[10] * pz + v[14]);
    if (w <= 0.1) return { x: 0, y: 0, visible: false, radius: 0 };
    const x = ((vp[0] * px + vp[4] * py + vp[8] * pz + vp[12]) / w * 0.5 + 0.5) * width;
    const y = (0.5 - (vp[1] * px + vp[5] * py + vp[9] * pz + vp[13]) / w * 0.5) * height;
    return { x, y, visible: x >= 0 && x <= width && y >= 0 && y <= height, radius: apparentRadiusCss(i, viewZ) };
  }

  /** Uploads the morph source and target (two 3 floats per star, once per change; the morph itself runs in the shader). */
  function applyLayout(immediate) {
    const home = cloudCtl.target() === 1 || !wantedLayout;
    const next = home ? stars.positions : wantedLayout;
    const scale = home ? 1 : wantedScale;
    if (next === morph.pos() && scale === sizeMul.to) return;
    // The multiplier flies with the stars: from what is drawn now (mid-flight blend included) to the new value.
    const k = morph.progress();
    sizeMul.from = sizeMul.from + (sizeMul.to - sizeMul.from) * k * k * (3 - 2 * k);
    sizeMul.to = scale;
    const { from, to } = morph.retarget(next, immediate ? 0 : LAYOUT_MS);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.pos);
    gl.bufferData(gl.ARRAY_BUFFER, from, gl.DYNAMIC_DRAW);
    if (!viewBuffer) viewBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, viewBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, to, gl.DYNAMIC_DRAW);
    cameraDirty = true;
  }

  const gestures = createGestures(camera, {
    now: () => host.now(),
    onInteract() {
      lastInteract = host.now();
      camera.cancel();
    },
    onTap(x, y) {
      // In 诗云模式 only characters respond: poet stars are not tappable until the mode is switched off.
      const cloudMode = cloudCtl.target() === 1;
      const c = pickCloudRaw(x, y);
      emit('tap', { poetIndex: cloudMode ? -1 : pickStar(x, y).index, cloudIndex: c.index, x, y });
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
      if (viewBuffer) gl.deleteBuffer(viewBuffer);
      for (const b of Object.values(dustBuffers)) gl.deleteBuffer(b);
      gl.deleteBuffer(ringBuffer);
      links.dispose();
      gl.deleteBuffer(haloBuffer);
      freeCloudBuffers();
      if (cloud.texture) gl.deleteTexture(cloud.texture);
      gl.deleteProgram(cloudProg.program);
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
      const at = morph.pos();
      const target = [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]];
      return camera.animateTo({ target, distance, pitch: 0.32 }, opts.durationMs || 1200, host.now());
    },
    setSelected(i) {
      selected = i >= 0 && i < stars.count ? i : -1;
    },
    setLinks(vertices, haloStars) {
      halo = haloStars || [];
      gl.bindBuffer(gl.ARRAY_BUFFER, haloBuffer);
      const pos = new Float32Array(halo.length * 3);
      halo.forEach((i, n) => pos.set(morph.pos().subarray(i * 3, i * 3 + 3), n * 3));
      gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
      links.set(vertices || null);
    },
    clearLinks() {
      links.clear();
    },
    getLinkState: () => links.state(),
    /** Slides the camera target (zoom and angle stay) so star i appears screenY (0 top .. 1 bottom) of the way down. */
    revealAbove(i, screenY, opts = {}) {
      if (i < 0 || i >= stars.count) return Promise.resolve();
      lastInteract = host.now();
      const { pitch, yaw, distance } = camera.state;
      const lift = (1 - 2 * screenY) * distance * Math.tan(FOV / 2);
      const up = [-Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.cos(yaw)];
      const target = [0, 1, 2].map((k) => morph.pos()[i * 3 + k] - up[k] * lift);
      return camera.animateTo({ target }, opts.durationMs || 700, host.now());
    },
    linkSettleMs: LINK_SETTLE_MS,
    /** flags[i] = 1 lights star i, 0 leaves it dim; null turns the light-up look off (all stars normal). */
    setLitStars(flags) {
      lightingUp.clear();
      unlitLevel = flags ? UNLIT_LEVEL : 1;
      for (let i = 0; i < stars.count; i++) litValues[i] = flags && flags[i] ? 1 : 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.lit);
      gl.bufferData(gl.ARRAY_BUFFER, litValues, gl.DYNAMIC_DRAW);
    },
    setMemberStars(flags) {
      for (let i = 0; i < stars.count; i++) memValues[i] = flags && !flags[i] ? 1 : 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.off);
      gl.bufferData(gl.ARRAY_BUFFER, memValues, gl.DYNAMIC_DRAW);
    },
    /** Fade star i from dim to lit over about 1.4 s (needs setLitStars first). */
    lightUp(i) {
      if (i < 0 || i >= stars.count || unlitLevel === 1 || litValues[i] >= 1 || lightingUp.has(i)) return;
      lightingUp.set(i, host.now());
    },
    /** tint multiplies star and dust colour, clear is the background colour; both [r, g, b] in 0..1. */
    /**
     * 诗云模式: true disperses the star map into a drifting cloud of characters (poet stars stay as
     * brighter nuclei), false gathers it back. Transitions run about 2.6 s and can be reversed midway.
     */
    setCloudMode(on) {
      if (on) ensureCloud();
      cloudCtl.setTarget(!!on, host.now());
      filter.setSuspended(!!on);
      applyLayout(false);
      if (!on) cloud.pickTarget = 0;
    },
    /** Glyph atlas as raw RGBA bytes (alpha = glyph). Without one the cloud draws soft dots instead of characters. */
    setCloudAtlas(atlas) {
      if (cloud.texture) gl.deleteTexture(cloud.texture);
      cloud.texture = null;
      cloud.atlas = null;
      if (atlas && atlas.pixels && atlas.pixels.length === atlas.width * atlas.height * 4 && atlas.cols > 0 && atlas.count > 0) {
        try {
          const tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlas.width, atlas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.pixels);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          cloud.texture = tex;
          cloud.atlas = { cols: atlas.cols, rows: atlas.rows, count: Math.min(atlas.count, atlas.cols * atlas.rows) };
        } catch (err) {
          cloud.texture = null;
          cloud.atlas = null;
        }
      }
      cloud.dirty = true;
      if (cloud.atlas) ensureCloud();
    },
    /** Index of the character particle nearest to (x, y) CSS px, or -1. Only while the cloud is formed and has an atlas. */
    pickCloud(x, y, radiusPx) {
      return pickCloudRaw(x, y, radiusPx).index;
    },
    /** Atlas glyph number of a particle (index into the atlas characters), or -1. */
    cloudGlyphAt(i) {
      return cloud.particles && i >= 0 && i < cloudDrawCount() ? cloud.particles.glyph[i] : -1;
    },
    /** Screen position of a particle, for anchoring UI. */
    projectCloud(i) {
      if (!cloud.particles || i < 0 || i >= cloudDrawCount()) return { x: 0, y: 0, visible: false };
      const out = [0, 0, 0];
      cloudLogic.particlePosition(out, cloud.particles, i, cloud.time, cloud.progress, cloudRadius(), camera.state.target);
      const vp = camera.viewProj;
      const w = vp[3] * out[0] + vp[7] * out[1] + vp[11] * out[2] + vp[15];
      if (w <= 0.1) return { x: 0, y: 0, visible: false };
      const x = (((vp[0] * out[0] + vp[4] * out[1] + vp[8] * out[2] + vp[12]) / w) * 0.5 + 0.5) * width;
      const y = (0.5 - ((vp[1] * out[0] + vp[5] * out[1] + vp[9] * out[2] + vp[13]) / w) * 0.5) * height;
      return { x, y, visible: x >= 0 && x <= width && y >= 0 && y <= height };
    },
    /** Enlarge and glow one character (neighbours part, the swirl slows); -1 lets it settle back. */
    highlightCloud(i) {
      if (i >= 0 && cloud.particles && i < cloudDrawCount()) {
        if (cloud.pick !== i) cloud.pickAmt = Math.min(cloud.pickAmt, 0.15);
        cloud.pick = i;
        cloud.pickTarget = 1;
      } else {
        cloud.pickTarget = 0;
      }
    },
    getCloudState() {
      const now = host.now();
      return { on: cloudCtl.target() === 1, progress: cloudCtl.progressAt(now), particles: cloud.progress > 0 ? cloudDrawCount() : 0, atlas: !!cloud.atlas };
    },
    setSkin(skin) {
      tint = skin && skin.tint ? skin.tint.slice(0, 3) : [1, 1, 1];
      clearColor = skin && skin.clear ? skin.clear.slice(0, 3) : CLEAR_COLOR;
    },
    /**
     * Dynasty filter: only dynasties with their bit set are drawn and pickable; the others fade out in about
     * half a second (immediate: true skips the fade). 0 means all. Suspended while 诗云模式 is on.
     */
    setDynastyFilter(mask, opts = {}) {
      filter.setMask(mask, !!opts.immediate);
    },
    getDynastyFilter() {
      return { mask: filter.getMask(), show: Array.from(filter.show.subarray(0, DYNASTIES.length)) };
    },
    /** Whether the poet's dynasty is shown (and not still mostly faded out). */
    isPoetVisible(i) {
      return i >= 0 && i < stars.count && filter.pickable(stars.dynasty[i]);
    },
    /**
     * Layout: positions (3 floats per star, same order as stars.positions) the stars fly to over about 1.3 s, staggered
     * per star on the GPU; null returns to the default layout. 诗云模式 always uses the default layout and the chosen
     * one comes back afterwards. Picking pauses while stars are in flight. `starScale` enlarges the small stars of a sparse galaxy.
     */
    setLayout(positions, opts = {}) {
      wantedLayout = positions && positions.length === stars.count * 3 ? positions : null;
      wantedScale = (opts.starScale > 0 && opts.starScale) || 1;
      applyLayout(!!opts.immediate);
    },
    layoutMs: LAYOUT_MS,
    setDynastyHighlight(mask) {
      for (let d = 0; d < DYNASTIES.length; d++) dim[d] = mask & (1 << d) ? 1 : DIM_LEVEL;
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
