// GLSL ES 1.00 (WebGL1). Point sizes are in device pixels.

const STAR_VS = `
precision mediump float;
attribute vec3 aPos;
attribute vec3 aColor;
attribute float aSize;
attribute float aSeed;
attribute float aDyn;
attribute float aLit;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uSizeScale;
uniform float uTwinkle;
uniform float uMinPoint;
uniform float uMaxPoint;
uniform float uDim[8];
uniform float uUnlit;
uniform vec3 uTint;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = uView * vec4(aPos, 1.0);
  gl_Position = uProj * mv;
  // aLit: 0 = unread, 1 = lit. uUnlit is 1.0 when the light-up feature is off. Dust (dyn slot 7) is never dimmed.
  float lit = aDyn > 6.5 ? 1.0 : aLit;
  float boost = aDyn > 6.5 ? 1.0 : 1.0 + 0.5 * aLit;
  float level = mix(uUnlit, 1.0, lit) * boost;
  float size = aSize * (1.0 + 0.35 * aLit) * uSizeScale / max(-mv.z, 0.1);
  gl_PointSize = clamp(size, uMinPoint, uMaxPoint);
  float tw = mix(1.0, 0.72 + 0.28 * sin(uTime * 0.7 + aSeed * 6.2832), uTwinkle);
  float dim = uDim[int(aDyn + 0.5)];
  vColor = aColor * uTint * dim * level;
  vAlpha = tw * clamp(size / uMinPoint, 0.35, 1.0);
}
`;

const STAR_FS = `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  float core = smoothstep(0.5, 0.03, d);
  float glow = core * core;
  vec3 c = vColor * 1.35 + vec3(0.45) * glow * glow;
  gl_FragColor = vec4(c, glow * vAlpha);
}
`;

const RING_VS = `
precision mediump float;
attribute vec3 aPos;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uPointSize;
void main() {
  gl_Position = uProj * uView * vec4(aPos, 1.0);
  gl_PointSize = uPointSize;
}
`;

const RING_FS = `
precision mediump float;
uniform float uTime;
uniform vec3 uColor;
void main() {
  float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float ring = smoothstep(0.78, 0.86, d) * (1.0 - smoothstep(0.9, 0.98, d));
  float pulse = 0.65 + 0.35 * sin(uTime * 3.0);
  gl_FragColor = vec4(uColor, ring * pulse);
}
`;

module.exports = { STAR_VS, STAR_FS, RING_VS, RING_FS };
