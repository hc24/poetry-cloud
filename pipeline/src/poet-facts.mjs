// Per-poet facts shown in the poet sheet, computed from the corpus only (chinese-poetry, no other source):
//   1. genre mix (五绝 七绝 五律 七律 词 曲 其它), 2. signature characters, 3. 字 / 号 / 籍贯 parsed from the bio.
// Rules: docs/contracts.md section 14. Output: miniprogram/pkg-data/poet-facts.js (committed, zstd + base64).
import { constants } from './contracts.mjs';

const { GENRE, FORM } = constants;

/* ---------- genre mix ---------- */

export const GENRE_BUCKETS = ['五绝', '七绝', '五律', '七律', '词', '曲', '其它'];
export const MIN_POEMS_GENRE = 5;

/** Bucket of one poem: 词/曲 by collection genre, 五七言绝/律 by line count x line length (classifyForm), else 其它. */
export function genreBucket(poem) {
  if (poem.genre === GENRE.CI) return 4;
  if (poem.genre === GENRE.QU) return 5;
  if (poem.genre === GENRE.SHI) {
    if (poem.form === FORM.WUJUE) return 0;
    if (poem.form === FORM.QIJUE) return 1;
    if (poem.form === FORM.WULV) return 2;
    if (poem.form === FORM.QILV) return 3;
  }
  return 6;
}

export function genreCounts(poems) {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const p of poems) counts[genreBucket(p)]++;
  return counts;
}

/* ---------- signature characters ---------- */

export const MIN_POEMS_CHARS = 8;
export const MAX_CHARS = 5;
const MIN_COUNT = 3;
const COMMON_RANK = 2600;
const PRIOR_STRENGTH = 2000;
const HAN = /\p{Script=Han}/u;

// Function words and very common characters: they are frequent everywhere and say nothing about one poet.
export const STOP_CHARS = new Set('不人无之一风有来去上下中大小何可自相同为以于而其此是我君多还知见生如未得只已若更又乃所者也矣乎焉兮耶与的了着你这那个祇祗嗈敧'.split(''));

// Variant forms the upstream text keeps (mostly in 全唐诗) that OpenCC does not convert; counted as the usual form.
export const VARIANTS = new Map(
  Object.entries({ 劒: '剑', 髪: '发', 疎: '疏', 鴈: '雁', 隠: '隐', 髙: '高', 猨: '猿', 馀: '余', 僊: '仙', 牕: '窗', 窓: '窗', 飜: '翻', 巌: '岩', 暎: '映', 罇: '樽', 廻: '回', 褭: '袅', 帀: '匝', 鬬: '斗', 鷄: '鸡', 蓋: '盖', 豔: '艳', 鬚: '须' })
);

export function countChars(poems) {
  const counts = new Map();
  let total = 0;
  for (const poem of poems) {
    for (const line of poem.paragraphs) {
      for (let ch of line) {
        if (!HAN.test(ch)) continue;
        ch = VARIANTS.get(ch) || ch;
        counts.set(ch, (counts.get(ch) || 0) + 1);
        total++;
      }
    }
  }
  return { counts, total };
}

/**
 * The characters a poet uses much more than the corpus does: the informative-Dirichlet log-odds ratio (z-score) of
 * Monroe et al. 2008. The poet's own text is left out of the baseline. Needs at least MIN_COUNT uses; no stop characters and none of the poet's own name.
 * @returns {string[]} up to `max` characters, most distinctive first
 */
export function signatureChars(own, global, max = MAX_CHARS, exclude = '') {
  const n = own.total;
  const gTotal = global.total - n;
  if (n === 0 || gTotal <= 0) return [];
  const a0 = PRIOR_STRENGTH;
  const scored = [];
  // Only the commonly used characters qualify: the corpus keeps some variant forms (劒 飜 窓) that are rare everywhere.
  const common = (global.common ||= new Set([...global.counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, COMMON_RANK).map((e) => e[0])));
  for (const [ch, c] of own.counts) {
    if (c < MIN_COUNT || STOP_CHARS.has(ch) || !common.has(ch) || exclude.includes(ch)) continue;
    const g = (global.counts.get(ch) || 0) - c;
    const prior = (a0 * (g + 1)) / (gTotal + 1);
    const delta = Math.log((c + prior) / (n + a0 - c - prior)) - Math.log((g + prior) / (gTotal + a0 - g - prior));
    const z = delta / Math.sqrt(1 / (c + prior) + 1 / (g + prior));
    if (delta > 0) scored.push([ch, z, c]);
  }
  scored.sort((a, b) => b[1] - a[1] || b[2] - a[2] || (a[0] < b[0] ? -1 : 1));
  return scored.slice(0, max).map((s) => s[0]);
}

/* ---------- 字 / 号 / 籍贯 from the bio ---------- */

const HANC = '\\u3400-\\u4dbf\\u4e00-\\u9fff';
const YEAR_PAREN = /[（(][0-9０-９〇一二三四五六七八九？?～~\-－—–―年月日\s.,，]+[）)]/g;
// "X人" clauses that are not a birthplace: 诗人, 词人, 友人, 后人 ...
const NOT_PLACE_TAIL = /(诗|词|文|僧|道|女|夫|后|时|友|家|客|主|美|仙|真|故|古|名|世|异|伟|宋|唐|元|明|清|汉|魏|晋|秦|楚|吴|蜀|当地|本地|外地|北方|南方|中国|朝|族|氏)$/;
const NOT_PLACE_CHARS = /[的是为有其曾先时年于在居徙迁寓家本籍生从与及而以并者显非死难不详]/;
const PLACE_PAREN = new RegExp(`^([${HANC}]{2,7})[（(]今([^）)]{1,12})[）)]$`);
const PLACE_PLAIN = new RegExp(`^[${HANC}]{2,6}$`);
const ZI = new RegExp(`^(?:[自晚又别])?字([${HANC}]{1,3})$`);
const HAO = new RegExp(`^(?:自|晚|又|别|自号)?号([${HANC}]{2,6})$`);
const HAO_BAD = /^(称|令|为|曰|召|日|角)|才子|禅师|法师|沙门|十/;
const ZI_BAD = /不|详|字/;

/**
 * Conservative parser: only the opening clauses of the bio (the first sentence, or the first two when the first is short) are looked at, and only the
 * shapes 「字X」「号X」「X人」「X（今Y）人」 (also with the poet's own name in front) are accepted. Anything else yields nothing.
 * @returns {{zi: string, hao: string, place: string}} empty strings where unknown
 */
export function parseIdentity(bio, name = '') {
  const out = { zi: '', hao: '', place: '' };
  if (!bio) return out;
  let text = String(bio).split('\n')[0].replace(/\s+/g, '').replace(YEAR_PAREN, '');
  text = text.replace(/[:：]/g, '，').replace(/\(/g, '（').replace(/\)/g, '）');
  // The first sentence only; a paren may hold a full stop of its own, so cut at the first 。 outside parens.
  let depth = 0;
  let end = text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '（') depth++;
    else if (ch === '）') depth = Math.max(0, depth - 1);
    else if (ch === '。' && depth === 0) {
      end = i;
      break;
    }
  }
  if (end < text.length && end < 40) {
    // A short opening sentence ("北宋文学家、书画家。") is followed by the one with 字 and 号.
    const next = text.indexOf('。', end + 1);
    end = next < 0 ? text.length : next;
  }
  const clauses = splitClauses(text.slice(0, end).replace(/。/g, '，')).slice(0, 8);
  clauses.forEach((raw, idx) => {
    let clause = raw;
    if (name && clause.startsWith(name) && clause.length > name.length) clause = clause.slice(name.length);
    if (clause === name) return;
    const first = clause.split('、')[0];
    let m;
    if (!out.zi && (m = ZI.exec(first)) && !ZI_BAD.test(m[1])) out.zi = m[1];
    else if (!out.hao && (m = HAO.exec(first)) && !HAO_BAD.test(m[1])) out.hao = m[1];
    else if (!out.place && clause.endsWith('人') && !/^(?:[自晚又别初一])?(?:字|号|别号)/.test(clause)) {
      const body = clause.slice(0, -1);
      if (NOT_PLACE_CHARS.test(body.replace(/（今[^）]*）/, ''))) return;
      if ((m = PLACE_PAREN.exec(body))) {
        if (!NOT_PLACE_TAIL.test(m[1])) out.place = `${m[1]}（今${m[2].replace(/^属/, '')}）`;
      } else if (PLACE_PLAIN.test(body) && !NOT_PLACE_TAIL.test(body) && (idx > 0 || body !== name)) out.place = body;
    }
  });
  return out;
}

function splitClauses(text) {
  const clauses = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '（') depth++;
    if (ch === '）') depth = Math.max(0, depth - 1);
    if (depth === 0 && /[，；]/.test(ch)) {
      if (cur) clauses.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) clauses.push(cur);
  return clauses;
}

/* ---------- build + codec ---------- */

export const FACTS_VERSION = 1;

/**
 * @param poets aggregate() output (poet.poems carry genre/form/paragraphs)
 * @returns {{ payload: object, stats: object }} payload is what ends up (as JSON, zstd) in pkg-data/poet-facts.js:
 *   { v, n, g: flat [index, 7 counts]..., c: { index: "愁归江" }, b: [[index, zi, hao, place]...] }
 */
export function buildFacts(poets) {
  const global = { counts: new Map(), total: 0 };
  const perPoet = poets.map((p) => countChars(p.poems));
  for (const own of perPoet) {
    global.total += own.total;
    for (const [ch, c] of own.counts) global.counts.set(ch, (global.counts.get(ch) || 0) + c);
  }
  const payload = { v: FACTS_VERSION, n: poets.length, g: [], c: {}, b: [] };
  const stats = { byDynasty: {} };
  const bump = (dynasty, key) => {
    const s = (stats.byDynasty[dynasty] ||= { poets: 0, genre: 0, chars: 0, zi: 0, hao: 0, place: 0, ident: 0, withBio: 0 });
    s[key]++;
  };
  poets.forEach((p, i) => {
    const anonymous = (p.flags & constants.POET_FLAG.ANONYMOUS) !== 0;
    bump(p.dynasty, 'poets');
    if (anonymous) return;
    if (p.bio) bump(p.dynasty, 'withBio');
    if (p.poems.length >= MIN_POEMS_GENRE) {
      payload.g.push(i, ...genreCounts(p.poems));
      bump(p.dynasty, 'genre');
    }
    if (p.poems.length >= MIN_POEMS_CHARS) {
      const chars = signatureChars(perPoet[i], global, MAX_CHARS, p.name);
      if (chars.length >= 3) {
        payload.c[i] = chars.join('');
        bump(p.dynasty, 'chars');
      }
    }
    const id = parseIdentity(p.bio, p.name);
    if (id.zi || id.hao || id.place) {
      payload.b.push([i, id.zi, id.hao, id.place]);
      bump(p.dynasty, 'ident');
      if (id.zi) bump(p.dynasty, 'zi');
      if (id.hao) bump(p.dynasty, 'hao');
      if (id.place) bump(p.dynasty, 'place');
    }
  });
  return { payload, stats };
}

export function encodeFacts(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8');
}

export function formatFactsReport(stats, zstdBytes, log = console.log) {
  const names = constants.DYNASTIES.map((d) => d.name);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '-');
  log(`poet-facts: ${zstdBytes} bytes zstd (pkg-data/poet-facts.js)`);
  for (const [code, s] of Object.entries(stats.byDynasty)) {
    log(`  ${names[code]}: ${s.poets} poets | genre bar ${s.genre} | chars ${s.chars} | 字 ${s.zi} 号 ${s.hao} 籍贯 ${s.place} (any ${s.ident}, ${pct(s.ident, s.withBio)} of ${s.withBio} with a bio)`);
  }
}
