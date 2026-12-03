// Lives in the data subpackage (loaded with require.async when a poster is made) to keep the main package small.
// "诗签" card drawn on a canvas 2d context: starry background, a few poem lines, poet, date and
// the mini program name. Pure drawing code against the CanvasRenderingContext2D API so it can be
// exercised with a recording fake in tests. Logical size is POSTER_WIDTH x POSTER_HEIGHT.

const { fnv1a32 } = require('../shared/layout');
const { POSTER_WIDTH, POSTER_HEIGHT, dateLabel } = require('../shared/poster');
const SERIF = '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", serif';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgb = (c, k) => `rgb(${Math.round(Math.min(1, c[0] * k) * 255)}, ${Math.round(Math.min(1, c[1] * k) * 255)}, ${Math.round(Math.min(1, c[2] * k) * 255)})`;

/** Centered text with manual letter spacing (canvas letterSpacing is not available everywhere). */
function spaced(ctx, text, cx, y, spacing) {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  chars.forEach((ch, i) => {
    ctx.fillText(ch, x, y);
    x += widths[i] + spacing;
  });
  return total;
}

function starfield(ctx, seed, tint) {
  const rand = rng(seed);
  for (let i = 0; i < 190; i++) {
    const x = rand() * POSTER_WIDTH;
    const y = rand() * POSTER_HEIGHT;
    const r = 0.4 + Math.pow(rand(), 3) * 1.8;
    const a = 0.25 + rand() * 0.6;
    ctx.fillStyle = `rgba(${Math.round(210 * tint[0])}, ${Math.round(220 * tint[1])}, ${Math.round(255 * tint[2])}, ${a.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{kind?: string, poet: string, dynasty: string, title: string, lines: string[], dateLabel: string, dateKey: string, appName?: string, tint?: number[], clear?: number[], glow?: string[]}} spec
 */
function drawPoster(ctx, spec) {
  if (spec.kind === 'fish') return drawFishPoster(ctx, /** @type {any} */ (spec));
  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;
  const tint = spec.tint || [1, 1, 1];
  const clear = spec.clear || [0.02, 0.024, 0.06];
  const glow = spec.glow || ['rgba(70, 80, 170, 0.16)', 'rgba(120, 70, 150, 0.10)'];
  const seed = fnv1a32(`poster:${spec.dateKey}:${spec.poet}`);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, rgb(clear, 1.6));
  bg.addColorStop(1, rgb(clear, 0.6));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const washA = ctx.createRadialGradient(W * 0.2, H * 0.12, 0, W * 0.2, H * 0.12, W * 0.9);
  washA.addColorStop(0, glow[0].replace(/[\d.]+\)$/, '0.55)'));
  washA.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = washA;
  ctx.fillRect(0, 0, W, H);
  const washB = ctx.createRadialGradient(W * 0.85, H * 0.9, 0, W * 0.85, H * 0.9, W * 0.95);
  washB.addColorStop(0, glow[1].replace(/[\d.]+\)$/, '0.5)'));
  washB.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = washB;
  ctx.fillRect(0, 0, W, H);

  starfield(ctx, seed, tint);

  // The star of the day: a soft halo with a small bright core.
  const sx = W / 2;
  const sy = 250;
  const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, 190);
  halo.addColorStop(0, 'rgba(255, 238, 200, 0.55)');
  halo.addColorStop(0.18, 'rgba(255, 224, 160, 0.22)');
  halo.addColorStop(1, 'rgba(255, 224, 160, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(sx, sy, 190, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 246, 225, 0.95)';
  ctx.beginPath();
  ctx.arc(sx, sy, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(243, 213, 138, 0.78)';
  ctx.font = `22px ${SERIF}`;
  spaced(ctx, '今 日 之 星', W / 2, 140, 10);

  ctx.fillStyle = 'rgba(243, 226, 190, 0.96)';
  ctx.font = `64px ${SERIF}`;
  spaced(ctx, spec.poet, W / 2, 470, 22);
  ctx.fillStyle = 'rgba(190, 186, 214, 0.7)';
  ctx.font = `24px ${SERIF}`;
  spaced(ctx, spec.dynasty, W / 2, 522, 12);

  ctx.fillStyle = 'rgba(236, 232, 244, 0.92)';
  ctx.font = `38px ${SERIF}`;
  const lines = spec.lines.slice(0, 4);
  const top = 626;
  lines.forEach((line, i) => spaced(ctx, line, W / 2, top + i * 64, 8));

  ctx.fillStyle = 'rgba(190, 186, 214, 0.62)';
  ctx.font = `24px ${SERIF}`;
  spaced(ctx, `《${spec.title}》`, W / 2, top + lines.length * 64 + 26, 8);

  ctx.fillStyle = 'rgba(190, 186, 214, 0.55)';
  ctx.font = `22px ${SERIF}`;
  spaced(ctx, spec.dateLabel, W / 2, H - 112, 10);
  ctx.fillStyle = 'rgba(243, 213, 138, 0.6)';
  ctx.font = `24px ${SERIF}`;
  spaced(ctx, spec.appName || '诗云宇宙', W / 2, H - 66, 16);
}

/** Like spaced(), with one character drawn in another colour (the tapped character of a fished line). */
function spacedMarked(ctx, text, cx, y, spacing, mark, base, gold) {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  chars.forEach((ch, i) => {
    ctx.fillStyle = ch === mark ? gold : base;
    ctx.fillText(ch, x, y);
    x += widths[i] + spacing;
  });
}

/**
 * 捞到的诗: up to five fished couplets, newest last, on the same starry ground as the 诗签.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{entries: {lines: string[], poet: string, title: string, ch: string}[], dateKey: string, dateLabel: string, appName?: string, tint?: number[], clear?: number[], glow?: string[]}} spec
 */
function drawFishPoster(ctx, spec) {
  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;
  const tint = spec.tint || [1, 1, 1];
  const clear = spec.clear || [0.02, 0.024, 0.06];
  const glow = spec.glow || ['rgba(70, 80, 170, 0.16)', 'rgba(120, 70, 150, 0.10)'];
  const seed = fnv1a32(`fish:${spec.dateKey}:${spec.entries.map((e) => e.lines[0]).join('|')}`);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, rgb(clear, 1.6));
  bg.addColorStop(1, rgb(clear, 0.6));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const washA = ctx.createRadialGradient(W * 0.8, H * 0.1, 0, W * 0.8, H * 0.1, W * 0.9);
  washA.addColorStop(0, glow[0].replace(/[\d.]+\)$/, '0.55)'));
  washA.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = washA;
  ctx.fillRect(0, 0, W, H);
  const washB = ctx.createRadialGradient(W * 0.15, H * 0.92, 0, W * 0.15, H * 0.92, W * 0.95);
  washB.addColorStop(0, glow[1].replace(/[\d.]+\)$/, '0.5)'));
  washB.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = washB;
  ctx.fillRect(0, 0, W, H);
  starfield(ctx, seed, tint);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(243, 213, 138, 0.8)';
  ctx.font = `24px ${SERIF}`;
  spaced(ctx, '捞 到 的 诗', W / 2, 120, 12);

  const entries = spec.entries.slice(-5);
  const blockH = 148;
  const top = 200 + Math.max(0, (5 - entries.length) * (blockH / 2));
  entries.forEach((e, i) => {
    const y = top + i * blockH;
    ctx.font = `32px ${SERIF}`;
    e.lines.slice(0, 2).forEach((line, k) => spacedMarked(ctx, line, W / 2, y + k * 46, 6, e.ch, 'rgba(236, 232, 244, 0.92)', 'rgba(243, 213, 138, 1)'));
    ctx.fillStyle = 'rgba(190, 186, 214, 0.6)';
    ctx.font = `20px ${SERIF}`;
    spaced(ctx, `${e.poet}《${e.title}》`, W / 2, y + 92, 6);
  });

  ctx.fillStyle = 'rgba(190, 186, 214, 0.55)';
  ctx.font = `22px ${SERIF}`;
  spaced(ctx, spec.dateLabel, W / 2, H - 100, 10);
  ctx.fillStyle = 'rgba(243, 213, 138, 0.6)';
  ctx.font = `24px ${SERIF}`;
  spaced(ctx, spec.appName || '诗云宇宙', W / 2, H - 56, 16);
}

module.exports = { POSTER_WIDTH, POSTER_HEIGHT, drawPoster, dateLabel };
