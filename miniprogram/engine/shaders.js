// GLSL ES 1.00 (WebGL1). Point sizes are in device pixels.

const STAR_VS = `
precision mediump float;
attribute vec3 aPos;
attribute vec3 aPosTo;
attribute vec3 aColor;
attribute float aSize;
attribute float aSeed;
attribute float aDyn;
attribute float aLit;
attribute float aOff;
uniform float uMorph;
uniform float uMul;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uSizeScale;
uniform float uTwinkle;
uniform float uMinPoint;
uniform float uMaxPoint;
uniform float uDim[9];
uniform vec4 uShowA;
uniform vec4 uShowB;
uniform float uUnlit;
uniform vec3 uTint;
uniform float uBoost;
uniform float uCalm;
varying vec3 vColor;
varying float vAlpha;
// Opacity of a dynasty, 0..1 (the dust is always 1): uShowA holds dynasties 0..3, uShowB 4..7. No uniform array indexing.
float showOf(float d) {
  if (d < 0.5) return uShowA.x;
  if (d < 1.5) return uShowA.y;
  if (d < 2.5) return uShowA.z;
  if (d < 3.5) return uShowA.w;
  if (d < 4.5) return uShowB.x;
  if (d < 5.5) return uShowB.y;
  if (d < 6.5) return uShowB.z;
  if (d < 7.5) return uShowB.w;
  return 1.0; // dust
}
void main() {
  // Dynasty filter: hidden stars leave the clip volume.
  float show = showOf(aDyn);
  if (show < 0.004) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0);
    vAlpha = 0.0;
    return;
  }
  // Layout morph: each star flies from aPos to aPosTo, staggered by its seed (same curve as engine/morph.js).
  float mk = clamp((uMorph - aSeed * 0.4) / 0.6, 0.0, 1.0);
  vec4 mv = uView * vec4(mix(aPos, aPosTo, mk * mk * (3.0 - 2.0 * mk)), 1.0);
  gl_Position = uProj * mv;
  // aLit: 0 = unread, 1 = lit. uUnlit is 1.0 when the light-up feature is off. Dust (dyn slot 7) is never dimmed.
  float lit = aDyn > 6.5 ? 1.0 : aLit;
  float boost = aDyn > 6.5 ? 1.0 : 1.0 + 0.5 * aLit;
  float level = mix(uUnlit, 1.0, lit) * boost;
  // A sparser galaxy (a single dynasty) makes its small stars bigger so it does not look empty; big stars keep their size.
  float grow = aDyn > 6.5 ? 1.0 : mix(uMul, 1.0, smoothstep(3.0, 8.0, aSize));
  float mem = aDyn > 6.5 ? 1.0 : 1.0 - 0.88 * aOff; // aOff: 1 = not in the chosen collection
  float size = aSize * grow * (1.0 + 0.35 * aLit) * (0.6 + 0.4 * show) * (0.7 + 0.3 * mem) * uSizeScale / max(-mv.z, 0.1);
  gl_PointSize = clamp(size, uMinPoint, uMaxPoint);
  float tw = mix(1.0, 0.72 + 0.28 * sin(uTime * 0.7 + aSeed * 6.2832), uTwinkle);
  float dim = uDim[int(aDyn + 0.5)];
  // In a sparse galaxy (uMul > 1) the stars glow a little more and the background dust steps back.
  float view = aDyn > 6.5 ? 1.0 / (uMul * uMul * uMul) : 1.0 + 0.3 * (uMul - 1.0);
  vColor = aColor * uTint * dim * level * mem * uBoost * view * (1.0 - 0.42 * uCalm);
  vAlpha = tw * clamp(size / uMinPoint, 0.35, 1.0) * show;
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

// Character cloud (诗云模式): every particle slides from a star position to a slow swirl around the
// target. uProgress 0..1 is staggered per particle (aSeed) and eased here. Glyphs come from an atlas.
const CLOUD_VS = `
precision highp float;
attribute vec3 aOrbit;
attribute vec3 aStart;
attribute vec3 aColor;
attribute float aSeed;
attribute float aSize;
attribute float aGlyph;
attribute float aId;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uCloudTime;
uniform float uProgress;
uniform float uRadius;
uniform float uSizeScale;
uniform float uMinPoint;
uniform float uMaxPoint;
uniform vec3 uCenter;
uniform float uPick;
uniform vec3 uPickPos;
uniform float uPickAmt;
uniform float uPartRadius;
uniform float uCalm;
varying vec3 vColor;
varying float vAlpha;
varying float vGlyph;
varying float vPick;
void main() {
  float k = clamp((uProgress - aSeed * 0.45) / 0.55, 0.0, 1.0);
  // Clip staggered particles before doing orbit math or sampling a fully transparent sprite.
  if (k <= 0.0) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    return;
  }
  k = k * k * (3.0 - 2.0 * k);
  float r = uRadius * (0.28 + 0.72 * aOrbit.x);
  float ang = aOrbit.y + uCloudTime * 0.045 * (0.55 + aSeed) / (0.35 + aOrbit.x);
  float h = aOrbit.z * uRadius * 0.5 + sin(uCloudTime * 0.23 + aSeed * 6.2832) * uRadius * 0.025;
  vec3 c = vec3(cos(ang) * r, h, sin(ang) * r);
  float t = (aSeed - 0.5) * 0.9;
  c = vec3(c.x * cos(t) - c.y * sin(t), c.x * sin(t) + c.y * cos(t), c.z);
  vec3 pos = mix(aStart, uCenter + c, k);
  // The fished character: bigger and gold; its neighbours part gently around it.
  float isPick = 1.0 - step(0.5, abs(aId - uPick));
  vec3 away = pos - uPickPos;
  float dist = length(away);
  float part = uPickAmt * (1.0 - isPick) * (1.0 - smoothstep(0.0, uPartRadius, dist));
  pos += (away / max(dist, 0.001)) * part * uPartRadius * 0.35;
  vec4 mv = uView * vec4(pos, 1.0);
  gl_Position = uProj * mv;
  float lift = isPick * uPickAmt;
  float size = aSize * (1.0 + lift * 2.4) * uSizeScale / max(-mv.z, 0.1);
  gl_PointSize = clamp(size, uMinPoint, uMaxPoint);
  float tw = 0.7 + 0.3 * sin(uTime * 0.8 + aSeed * 40.0);
  float near = smoothstep(0.0, 12.0, -mv.z);
  float alpha = k * tw * near * clamp(size / uMinPoint, 0.3, 1.0);
  // While a card is open the other characters step back (uCalm); the fished one does not.
  vAlpha = mix(alpha * (1.0 - 0.55 * uCalm), k, lift);
  vColor = aColor;
  vGlyph = aGlyph;
  vPick = lift;
}
`;

const CLOUD_FS = `
precision mediump float;
uniform sampler2D uAtlas;
uniform vec2 uGrid;
uniform float uHasAtlas;
varying vec3 vColor;
varying float vAlpha;
varying float vGlyph;
varying float vPick;
void main() {
  float a;
  float d = length(gl_PointCoord - vec2(0.5));
  if (uHasAtlas > 0.5) {
    float g = floor(vGlyph + 0.5);
    float col = mod(g, uGrid.x);
    float row = floor(g / uGrid.x);
    a = texture2D(uAtlas, (vec2(col, row) + gl_PointCoord) / uGrid).a;
  } else {
    a = smoothstep(0.5, 0.05, d);
    a = a * a;
  }
  vec3 base = vColor * 1.3 + vec3(0.25);
  vec3 col3 = mix(base, vec3(1.0, 0.86, 0.5), vPick);
  float glow = vPick * smoothstep(0.5, 0.0, d) * 0.5;
  gl_FragColor = vec4(col3, a * vAlpha + glow);
}
`;

module.exports = { STAR_VS, STAR_FS, RING_VS, RING_FS, CLOUD_VS, CLOUD_FS };
