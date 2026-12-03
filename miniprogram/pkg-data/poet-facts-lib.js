// Small per-poet facts for the poet sheet (subpackage, loaded with require.async): genre mix, signature characters,
// 字 / 号 / 籍贯. The pipeline writes the data (pipeline/src/poet-facts.mjs); contract: docs/contracts.md section 14.
//   payload: { v, n, g: [index, 7 counts, index, ...], c: { index: "愁归江" }, b: [[index, zi, hao, place], ...] }

const FORMAT_VERSION = 1;
const MIN_POEMS_GENRE = 5;

// Soft colours that sit with the dynasty palette (gold 唐, blue 宋, pink 五代, mint 元, violet 清).
const GENRES = [
  { name: '五绝', full: '五言绝句', color: '#8fc8ff' },
  { name: '七绝', full: '七言绝句', color: '#a9b4ff' },
  { name: '五律', full: '五言律诗', color: '#f2d38a' },
  { name: '七律', full: '七言律诗', color: '#f0a96b' },
  { name: '词', full: '词', color: '#e58fb5' },
  { name: '曲', full: '曲', color: '#6fe3b2' },
  { name: '其它', full: '其它', color: '#8a86a0' },
];

const percent = (n, total) => Math.round((n / total) * 100);

/** Segments for the bar: only the genres the poet has, always in the fixed order so bars compare. `top`: the three largest shares. */
function genreView(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total < MIN_POEMS_GENRE) return null;
  const segs = [];
  counts.forEach((n, k) => {
    if (n > 0) segs.push({ k, n, name: GENRES[k].name, full: GENRES[k].full, color: GENRES[k].color, pct: Math.max(1, percent(n, total)) });
  });
  const top = segs
    .slice()
    .sort((a, b) => b.n - a.n || a.k - b.k)
    .slice(0, 3)
    .map((s) => `${s.name} ${s.pct}%`)
    .join(' · ');
  return { total, segs, top };
}

/** The line under the characters: 「字廷秀 · 号诚斋 · 吉州吉水（今江西）」; null when nothing was parsed. */
function identText(zi, hao, place) {
  const parts = [];
  if (zi) parts.push(`字${zi}`);
  if (hao) parts.push(`号${hao}`);
  if (place) parts.push(place);
  return parts.length ? parts.join(' · ') : '';
}

/**
 * @param {{v: number, n: number, g: number[], c: Record<string, string>, b: Array<[number, string, string, string]>}} payload
 * @returns {{poetCount: number, get: (i: number) => {genre: object|null, chars: string[], ident: string}}}
 */
function createFacts(payload) {
  if (!payload || payload.v !== FORMAT_VERSION) throw new Error(`poet-facts: unsupported version ${payload && payload.v}`);
  const genre = new Map();
  for (let k = 0; k + 8 <= payload.g.length; k += 8) genre.set(payload.g[k], payload.g.slice(k + 1, k + 8));
  const ident = new Map();
  for (const [i, zi, hao, place] of payload.b) ident.set(i, identText(zi, hao, place));
  return {
    poetCount: payload.n,
    get(i) {
      const g = genre.get(i);
      const c = payload.c[i];
      return { genre: g ? genreView(g) : null, chars: c ? Array.from(c) : [], ident: ident.get(i) || '' };
    },
  };
}

module.exports = { FORMAT_VERSION, MIN_POEMS_GENRE, GENRES, genreView, identText, createFacts, loadPayload: () => require('./poet-facts.js') };
