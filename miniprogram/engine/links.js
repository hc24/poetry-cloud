// Relation links: soft ribbons (a GL line is nearly invisible on a phone) from the selected star to related ones.
// Vertices (15 floats each) come from pkg-data/relations-lib.js; uploaded once per selection, drawn with one call.
// Phone-safe shader: highp only in the vertex stage, no uniform-array indexing, no ternaries (the dynasty filter is two vec4s).

const { createProgram, createBuffer } = require('./gl');

const STRIDE = 15;
const FADE_IN_MS = 1100;
const FADE_OUT_MS = 480;
const LINK_SETTLE_MS = FADE_IN_MS + FADE_OUT_MS + 150;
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
uniform vec4 uShowA;
uniform vec4 uShowB;
uniform vec2 uViewport;
uniform float uHalf;
varying vec4 vCol;
varying float vEdge;
float showOf(float d) {
  if (d < 0.5) return uShowA.x;
  if (d < 1.5) return uShowA.y;
  if (d < 2.5) return uShowA.z;
  if (d < 3.5) return uShowA.w;
  if (d < 4.5) return uShowB.x;
  if (d < 5.5) return uShowB.y;
  return uShowB.z;
}
void main() {
  vec4 c0 = uProj * (uView * vec4(aPos, 1.0));
  vec4 c1 = uProj * (uView * vec4(aOther, 1.0));
  vec2 n0 = c0.xy / max(c0.w, 0.1);
  vec2 n1 = n0 + vec2(1.0, 0.0);
  if (c1.w > 0.1) n1 = c1.xy / c1.w;
  vec2 px = (n1 - n0) * uViewport * 0.5;
  float len = max(length(px), 0.0001);
  vec2 dir = px / len * aSide.y;
  vec2 off = vec2(-dir.y, dir.x) * aSide.x * uHalf / (uViewport * 0.5);
  gl_Position = vec4(c0.xy + off * c0.w, c0.z, c0.w);
  if (c0.w < 0.1) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  float show = min(showOf(aDyn.x), showOf(aDyn.y));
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

function createLinkLayer(gl) {
  const prog = createProgram(gl, LINK_VS, LINK_FS);
  const buffer = createBuffer(gl, new Float32Array(STRIDE * 3));
  let vertexCount = 0;
  let fade = 0;
  let target = 0;
  let pending = null;
  let drawn = 0;
  let glError = 0;

  function upload(data) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    vertexCount = data.length / STRIDE;
  }

  return {
    set(data) {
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
      fade = target === 1 ? Math.min(1, fade + dtMs / FADE_IN_MS) : Math.max(0, fade - dtMs / FADE_OUT_MS);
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
    state: () => ({ vertices: vertexCount, fade, visible: target === 1, drawn, glError }),
    draw(f) {
      if (fade <= 0 || f.visibility <= 0 || !vertexCount) return;
      const { uniforms: u, attribs: a } = prog;
      gl.useProgram(prog.program);
      gl.uniformMatrix4fv(u.uView, false, f.view);
      gl.uniformMatrix4fv(u.uProj, false, f.proj);
      gl.uniform1f(u.uTime, f.time);
      gl.uniform1f(u.uFade, fade * fade * (3 - 2 * fade));
      gl.uniform1f(u.uVis, f.visibility);
      gl.uniform4f(u.uShowA, f.show[0], f.show[1], f.show[2], f.show[3]);
      gl.uniform4f(u.uShowB, f.show[4], f.show[5], f.show[6], f.show[7]);
      gl.uniform2f(u.uViewport, f.width, f.height);
      gl.uniform1f(u.uHalf, HALF_WIDTH_CSS * f.pixelRatio);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const locs = [[a.aPos, 3, 0], [a.aOther, 3, 3], [a.aColor, 3, 6], [a.aTW, 2, 9], [a.aDyn, 2, 11], [a.aSide, 2, 13]].filter((l) => l[0] >= 0);
      locs.forEach(([loc, size, at]) => {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, at * 4);
      });
      gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
      locs.forEach((l) => gl.disableVertexAttribArray(l[0]));
      drawn++;
      if (!glError && gl.getError) glError = gl.getError();
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(prog.program);
    },
  };
}

module.exports = { createLinkLayer, LINK_VS, LINK_SETTLE_MS };
