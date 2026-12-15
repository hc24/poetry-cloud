// Nebula colour skins. `tint` multiplies star and dust colour in the engine, `clear` is the WebGL
// background, `glow` are CSS radial gradients layered over the canvas for a soft nebula wash.
// Unlock rules live in services/progress.js (SKIN_UNLOCKS).

const SKINS = {
  midnight: {
    id: 'midnight',
    name: '子夜',
    desc: '默认的深蓝夜空',
    tint: [1, 1, 1],
    clear: [0.02, 0.024, 0.06],
    glow: ['rgba(70, 80, 170, 0.16)', 'rgba(120, 70, 150, 0.10)'],
    swatch: ['#2c3aa0', '#7a4a98'],
  },
  aurora: {
    id: 'aurora',
    name: '极光',
    desc: '读满 10 首 · 青绿的冷光',
    tint: [0.78, 1.08, 1.04],
    clear: [0.012, 0.03, 0.05],
    glow: ['rgba(40, 170, 160, 0.17)', 'rgba(70, 110, 190, 0.11)'],
    swatch: ['#28aaa0', '#466ebe'],
  },
  ember: {
    id: 'ember',
    name: '余烬',
    desc: '读满 30 首 · 暖红与琥珀',
    tint: [1.1, 0.9, 0.74],
    clear: [0.045, 0.02, 0.03],
    glow: ['rgba(200, 90, 60, 0.15)', 'rgba(210, 150, 70, 0.10)'],
    swatch: ['#c85a3c', '#d29646'],
  },
  violet: {
    id: 'violet',
    name: '紫霭',
    desc: '读满 100 首 · 深紫与玫瑰',
    tint: [1.02, 0.82, 1.14],
    clear: [0.03, 0.016, 0.06],
    glow: ['rgba(140, 80, 200, 0.18)', 'rgba(210, 100, 160, 0.10)'],
    swatch: ['#8c50c8', '#d264a0'],
  },
};

const ORDER = ['midnight', 'aurora', 'ember', 'violet'];

function getSkin(id) {
  return SKINS[id] || SKINS.midnight;
}

/** CSS background for the nebula wash layered over the canvas. */
function nebulaCss(skin) {
  const [a, b] = skin.glow;
  return `radial-gradient(ellipse 80% 55% at 18% 12%, ${a}, transparent 70%), radial-gradient(ellipse 70% 60% at 85% 88%, ${b}, transparent 72%)`;
}

module.exports = { SKINS, ORDER, getSkin, nebulaCss };
