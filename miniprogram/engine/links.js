// Relation links: soft ribbons (a GL line is about one device pixel and nearly invisible on a phone) from the selected
// star to related stars. Built and uploaded once per selection; per frame one uniform update and one draw call.

const { createProgram, createBuffer } = require('./gl');

const MAX_LINKS = 24;
const SEGMENTS = 12;
const VERTS_PER_SEGMENT = 6;
// pos 3, other end of the segment 3, rgb 3, (t, weight) 2, (dynasty of both ends) 2, (side, along) 2
const STRIDE = 15;
const FADE_IN_MS = 1100;
const FADE_OUT_MS = 480;
// Fade out of a previous set + fade in: after this the host may pause rendering.
const LINK_SETTLE_MS = FADE_IN_MS + FADE_OUT_MS + 150;
const DEFAULT_RGB = [0.8, 0.85, 1];
const HALF_WIDTH_CSS = 1.15;

const LINK_VS = `
precision highp float;
attribute vec3 aPos;
attribute vec3 aOther;
attribute vec3 aColor;
attribute vec2 aTW;
attribute vec2 aDyn;
attribute vec2 aSide;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uFade;
uniform float uVis;
uniform float uShow[8];
uniform vec2 uViewport;
uniform float uHalf;
varying vec4 vCol;
varying float vEdge;
void main() {
  vec4 c0 = uProj * (uView * vec4(aPos, 1.0));
  vec4 c1 = uProj * (uView * vec4(aOther, 1.0));
  vec2 n0 = c0.xy / max(c0.w, 0.1);
  vec2 n1 = c1.w > 0.1 ? c1.xy / c1.w : n0 + vec2(1.0, 0.0);
  vec2 px = (n1 - n0) * uViewport * 0.5;
  float len = length(px);
  vec2 dir = (len > 0.0001 ? px / len : vec2(1.0, 0.0)) * aSide.y;
  vec2 off = vec2(-dir.y, dir.x) * aSide.x * uHalf / (uViewport * 0.5);
  gl_Position = c0.w < 0.1 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(c0.xy + off * c0.w, c0.z, c0.w);
  float show = min(uShow[int(aDyn.x + 0.5)], uShow[int(aDyn.y + 0.5)]);
  float t = aTW.x;
  float reveal = clamp((uFade * 1.35 - t) / 0.35, 0.0, 1.0);
  float flow = 0.88 + 0.12 * sin(t * 9.0 - uTime * 0.9 + aTW.y * 6.0);
  float a = uFade * uVis * show * reveal * flow * mix(0.9, 0.34, t) * (0.6 + 0.4 * aTW.y);
  vCol = vec4(aColor * 1.15, a);
  vEdge = aSide.x;
}
`;

const LINK_FS = `
precision mediump float;
varying vec4 vCol;
varying float vEdge;
void main() {
  gl_FragColor = vec4(vCol.rgb, vCol.a * (1.0 - smoothstep(0.25, 1.0, abs(vEdge))));
}
`;

/** Writes one arc of SEGMENTS quads at `o`; points are [x, y, z, dynasty]. Returns the new offset. */
function writeArc(out, o, from, to, rgb, weight, side) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, to[1] - from[1], dz) || 1;
  const pl = Math.hypot(dx, dz) || 1;
  const bend = len * 0.1 * side;
  const c = [(from[0] + to[0]) / 2 - (dz / pl) * bend, (from[1] + to[1]) / 2 + len * 0.05, (from[2] + to[2]) / 2 + (dx / pl) * bend];
  const point = (s) => {
    const t = s / SEGMENTS;
    const u = 1 - t;
    return [0, 1, 2].map((k) => u * u * from[k] + 2 * u * t * c[k] + t * t * to[k]).concat(t);
  };
  const put = (p, other, sideSign, along) => {
    out.set([p[0], p[1], p[2], other[0], other[1], other[2], rgb[0], rgb[1], rgb[2], p[3], weight, from[3], to[3], sideSign, along], o);
    o += STRIDE;
  };
  let prev = point(0);
  for (let s = 1; s <= SEGMENTS; s++) {
    const cur = point(s);
    put(prev, cur, -1, 1);
    put(prev, cur, 1, 1);
    put(cur, prev, -1, -1);
    put(cur, prev, -1, -1);
    put(prev, cur, 1, 1);
    put(cur, prev, 1, -1);
    prev = cur;
  }
  return o;
}

function createLinkLayer(gl) {
  const prog = createProgram(gl, LINK_VS, LINK_FS);
  const buffer = createBuffer(gl, new Float32Array(STRIDE * 3));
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
    const data = new Float32Array(shown.length * SEGMENTS * VERTS_PER_SEGMENT * STRIDE);
    let o = 0;
    shown.forEach((l, k) => {
      o = writeArc(data, o, positionOf(from), positionOf(l.to), l.rgb || DEFAULT_RGB, Math.max(0.15, (l.weight || 1) / maxW), (k + from + l.to) % 2 ? 1 : -1);
    });
    return data;
  }

  return {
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
    state: () => ({ vertices: vertexCount, fade, visible: target === 1 }),
    draw(f) {
      if (fade <= 0 || f.visibility <= 0 || !vertexCount) return;
      const { uniforms: u, attribs: a } = prog;
      gl.useProgram(prog.program);
      gl.uniformMatrix4fv(u.uView, false, f.view);
      gl.uniformMatrix4fv(u.uProj, false, f.proj);
      gl.uniform1f(u.uTime, f.time);
      gl.uniform1f(u.uFade, fade * fade * (3 - 2 * fade));
      gl.uniform1f(u.uVis, f.visibility);
      gl.uniform1fv(u.uShow, f.show);
      gl.uniform2f(u.uViewport, f.width, f.height);
      gl.uniform1f(u.uHalf, HALF_WIDTH_CSS * f.pixelRatio);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      [[a.aPos, 3, 0], [a.aOther, 3, 3], [a.aColor, 3, 6], [a.aTW, 2, 9], [a.aDyn, 2, 11], [a.aSide, 2, 13]].forEach(([loc, size, at]) => {
        if (loc < 0) return;
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, at * 4);
      });
      gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(prog.program);
    },
  };
}

module.exports = { createLinkLayer, LINK_VS, MAX_LINKS, SEGMENTS, VERTS_PER_SEGMENT, LINK_SETTLE_MS };
