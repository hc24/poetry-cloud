// Relation links: soft arcs from the selected star to related stars. Geometry is built and uploaded once per
// selection; per frame there is one uniform update and one draw call. Fades are a single CPU float.

const { createProgram, createBuffer } = require('./gl');

const MAX_LINKS = 24;
const SEGMENTS = 12;
const STRIDE = 10; // pos 3, rgb 3, (t along the link, weight) 2, (dynasty of both ends) 2
const FADE_IN_MS = 1100;
const FADE_OUT_MS = 480;
// After a selection the animation is over (fade out of a previous set + fade in), so the host may pause rendering.
const LINK_SETTLE_MS = FADE_IN_MS + FADE_OUT_MS + 150;
const DEFAULT_RGB = [0.8, 0.85, 1];

const LINK_VS = `
precision mediump float;
attribute vec3 aPos;
attribute vec3 aColor;
attribute vec2 aTW;
attribute vec2 aDyn;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uFade;
uniform float uVis;
uniform float uShow[8];
varying vec4 vCol;
void main() {
  gl_Position = uProj * uView * vec4(aPos, 1.0);
  float show = min(uShow[int(aDyn.x + 0.5)], uShow[int(aDyn.y + 0.5)]);
  float t = aTW.x;
  float reveal = clamp((uFade * 1.35 - t) / 0.35, 0.0, 1.0);
  float flow = 0.84 + 0.16 * sin(t * 9.0 - uTime * 0.9 + aTW.y * 6.0);
  vCol = vec4(aColor, uFade * uVis * show * reveal * flow * mix(0.62, 0.16, t) * (0.5 + 0.5 * aTW.y));
}
`;

const LINK_FS = `
precision mediump float;
varying vec4 vCol;
void main() {
  gl_FragColor = vCol;
}
`;

/** Writes one arc (SEGMENTS line segments) into `out` at `o`; points are [x, y, z, dynasty]. Returns the new offset. */
function writeArc(out, o, from, to, rgb, weight, side) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, to[1] - from[1], dz) || 1;
  const pl = Math.hypot(dx, dz) || 1;
  // Control point: sideways in the galaxy plane and a little up, so arcs never lie on the straight line.
  const bend = len * 0.1 * side;
  const c = [(from[0] + to[0]) / 2 - (dz / pl) * bend, (from[1] + to[1]) / 2 + len * 0.05, (from[2] + to[2]) / 2 + (dx / pl) * bend];
  let prev = null;
  for (let s = 0; s <= SEGMENTS; s++) {
    const t = s / SEGMENTS;
    const u = 1 - t;
    const cur = [0, 1, 2].map((k) => u * u * from[k] + 2 * u * t * c[k] + t * t * to[k]);
    cur.push(t);
    if (prev) {
      for (const v of [prev, cur]) {
        out.set([v[0], v[1], v[2], rgb[0], rgb[1], rgb[2], v[3], weight, from[3], to[3]], o);
        o += STRIDE;
      }
    }
    prev = cur;
  }
  return o;
}

function createLinkLayer(gl) {
  const prog = createProgram(gl, LINK_VS, LINK_FS);
  const buffer = createBuffer(gl, new Float32Array(STRIDE * 2));
  let vertexCount = 0;
  let fade = 0;
  let target = 0;
  let pending = null;

  function upload(data) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    vertexCount = data.length / STRIDE;
  }

  function build(from, links, positionOf) {
    const shown = links.slice(0, MAX_LINKS);
    if (!shown.length) return null;
    const maxW = Math.max(...shown.map((l) => l.weight || 1));
    const data = new Float32Array(shown.length * SEGMENTS * 2 * STRIDE);
    let o = 0;
    shown.forEach((l, k) => {
      o = writeArc(data, o, positionOf(from), positionOf(l.to), l.rgb || DEFAULT_RGB, Math.max(0.15, (l.weight || 1) / maxW), (k + from + l.to) % 2 ? 1 : -1);
    });
    return data;
  }

  return {
    /** Replaces the links: a visible set fades out first, then the new one draws itself in. */
    set(from, links, positionOf) {
      const data = build(from, links, positionOf);
      if (fade > 0.02 && vertexCount > 0) {
        pending = { data };
        target = 0;
        return;
      }
      pending = null;
      target = data ? 1 : 0;
      if (data) {
        upload(data);
        fade = 0;
      }
    },
    clear() {
      pending = null;
      target = 0;
    },
    step(dtMs) {
      if (target === 1) fade = Math.min(1, fade + dtMs / FADE_IN_MS);
      else fade = Math.max(0, fade - dtMs / FADE_OUT_MS);
      if (fade === 0 && pending) {
        const next = pending.data;
        pending = null;
        if (next) {
          upload(next);
          target = 1;
        }
      }
    },
    active: () => fade > 0 || target === 1 || !!pending,
    draw(view, proj, timeSec, visibility, show) {
      if (fade <= 0 || visibility <= 0 || !vertexCount) return;
      const { uniforms: u, attribs: a } = prog;
      gl.useProgram(prog.program);
      gl.uniformMatrix4fv(u.uView, false, view);
      gl.uniformMatrix4fv(u.uProj, false, proj);
      gl.uniform1f(u.uTime, timeSec);
      gl.uniform1f(u.uFade, fade * fade * (3 - 2 * fade));
      gl.uniform1f(u.uVis, visibility);
      gl.uniform1fv(u.uShow, show);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      [[a.aPos, 3, 0], [a.aColor, 3, 3], [a.aTW, 2, 6], [a.aDyn, 2, 8]].forEach(([loc, size, at]) => {
        if (loc < 0) return;
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, at * 4);
      });
      gl.drawArrays(gl.LINES, 0, vertexCount);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(prog.program);
    },
  };
}

module.exports = { createLinkLayer, LINK_VS, MAX_LINKS, SEGMENTS, LINK_SETTLE_MS };
