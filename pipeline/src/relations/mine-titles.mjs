// Mines poet-to-poet relations from our own poem titles: 寄X / 和X / 次韵X / 挽X / 赠X ...
// Only full names, 姓+字 and a whitelist of bare 字号 are used as keys (see docs/contracts.md section 13).
import { REL } from './runtime.mjs';

// Replies to a poem. Longest first so 次韵 wins over 次.
export const CHANT_TRIGGERS = ['奉和', '次韵', '和韵', '酬和', '唱和', '奉酬', '奉答', '敬和', '谨次', '依韵', '叠韵', '再和', '又和', '再次', '再用', '和答', '答和', '酬答', '和', '次', '酬', '答'];
// Gifts, farewells, longing, mourning: contact between two people.
export const FRIEND_TRIGGERS = ['奉寄', '奉赠', '奉送', '寄赠', '赠别', '留别', '寄呈', '赠答', '呈和', '呈寄', '送别', '怀念', '赠', '寄', '呈', '贻', '送', '怀', '忆', '哭', '挽', '悼', '简', '柬', '示', '别', '过', '访', '寻', '喜', '同', '上', '谢', '吊', '陪'];
const FILLER = ['奉', '敬', '谨', '复', '又', '用'];

const TRIGGERS = [...CHANT_TRIGGERS.map((t) => [t, REL.CHANT]), ...FRIEND_TRIGGERS.map((t) => [t, REL.FRIEND]), ...FILLER.map((t) => [t, 0])].sort((a, b) => b[0].length - a[0].length);

// "X见寄" style: the title starts with the other poet.
const LEAD_SUFFIXES = [
  ['见寄', REL.FRIEND],
  ['见赠', REL.FRIEND],
  ['见示', REL.FRIEND],
  ['见怀', REL.FRIEND],
  ['见过', REL.FRIEND],
  ['见访', REL.FRIEND],
  ['见和', REL.CHANT],
  ['惠', REL.FRIEND],
  ['枉', REL.FRIEND],
];

const COMPOUND_SURNAMES = new Set(['司马', '欧阳', '诸葛', '上官', '司徒', '慕容', '东方', '皇甫', '令狐', '长孙', '宇文', '夏侯', '尉迟', '公孙', '西门', '百里', '南宫', '东郭', '独孤', '淳于', '钟离', '闻人', '澹台', '轩辕', '第五', '太史', '端木', '万俟']);
const SKIP_NAMES = new Set(['无名氏', '佚名', '不详', '失名', '阙名', '无名']);
// After a short name these usually mean the key is the start of an official title (张监丞), not a person.
const TITLE_LEAD = new Set(['丞', '监', '宰', '尉', '簿']);

// Dynasty groups that can plausibly exchange poems with each other.
export const GROUP = { xianqin: 'X', hanwei: 'T', tang: 'T', wudai: 'T', song: 'S', yuan: 'S', qing: 'Q' };

// Larger is more trustworthy: 姓+字 and full names of three or more characters are strong.
const KIND = { ALIAS: 1, NAME: 2, NAME_LONG: 3, SURALIAS: 4 };

/**
 * @param {{ index: number, name: string, dynasty: string, aliases: Iterable<string> }[]} poets
 * @param {{ whitelist?: Record<string, string[]> }} [opts] bare 字号 allowed as a key, by poet name
 */
export function buildKeyIndex(poets, { whitelist = {} } = {}) {
  const keys = new Map();
  const add = (key, poet, kind) => {
    if (key.length < 2) return;
    let e = keys.get(key);
    if (!e) keys.set(key, (e = { poets: new Map() }));
    const prev = e.poets.get(poet.index);
    if (prev === undefined || kind > prev) e.poets.set(poet.index, kind);
  };
  for (const p of poets) {
    const n = p.name;
    if (SKIP_NAMES.has(n) || n.includes('《')) continue;
    const monk = n.startsWith('释');
    const nameKind = n.length >= 3 ? KIND.NAME_LONG : KIND.NAME;
    add(n, p, nameKind);
    if (monk && n.length >= 3) add(n.slice(1), p, n.length - 1 >= 3 ? KIND.NAME_LONG : KIND.NAME);
    const surname = monk ? '' : COMPOUND_SURNAMES.has(n.slice(0, 2)) ? n.slice(0, 2) : n.slice(0, 1);
    for (const a of p.aliases) {
      if (a.length < 2) continue;
      if (surname && !a.startsWith(surname)) add(surname + a, p, KIND.SURALIAS);
    }
    for (const a of whitelist[n] || []) add(a, p, KIND.ALIAS);
  }
  let maxLen = 0;
  for (const k of keys.keys()) maxLen = Math.max(maxLen, k.length);
  return { keys, maxLen };
}

function leadingTriggers(title) {
  const stops = [];
  let pos = 0;
  let type = 0;
  for (let step = 0; step < 4; step++) {
    const hit = TRIGGERS.find(([t]) => title.startsWith(t, pos));
    if (!hit) break;
    pos += hit[0].length;
    if (hit[1] === REL.CHANT || (hit[1] && type !== REL.CHANT)) type = hit[1];
    stops.push({ pos, type });
  }
  return stops;
}

function matchAt(index, title, pos, authorIndex, group, poets) {
  const max = Math.min(index.maxLen, title.length - pos);
  for (let len = max; len >= 2; len--) {
    const key = title.slice(pos, pos + len);
    const e = index.keys.get(key);
    if (!e) continue;
    const next = title[pos + len];
    if (len <= 3 && next && TITLE_LEAD.has(next)) continue;
    const cands = [...e.poets.entries()].filter(([i]) => i !== authorIndex && GROUP[poets[i].dynasty] === group);
    if (cands.length === 1) return { key, poet: cands[0][0], kind: cands[0][1], len };
    if (cands.length > 1) return null;
  }
  return null;
}

/**
 * @param {{ author: string, title: string }[]} poems
 * @param {{ index: number, name: string, dynasty: string, aliases: Iterable<string> }[]} poets
 * @returns {{ edges: Map<string, object>, stats: object }}
 */
export function mineTitles(poems, poets, opts) {
  const index = buildKeyIndex(poets, opts);
  const byName = new Map(poets.map((p) => [p.name, p.index]));
  const pairs = new Map();
  const stats = { titles: 0, triggered: 0, hits: 0, ambiguous: 0 };
  for (const poem of poems) {
    // The table knows exactly which poet owns this poem; fall back to the name only for old callers.
    const ai = poem.authorIndex !== undefined ? poem.authorIndex : byName.get(poem.author);
    if (ai === undefined || ai < 0 || ai >= poets.length || SKIP_NAMES.has(poets[ai].name)) continue;
    stats.titles++;
    const title = (poem.title || '').replace(/[\s\u3000]+/g, '');
    if (!title) continue;
    const group = GROUP[poets[ai].dynasty];
    let hit = null;
    const stops = leadingTriggers(title);
    if (stops.length) {
      stats.triggered++;
      for (let s = stops.length - 1; s >= 0 && !hit; s--) {
        const m = matchAt(index, title, stops[s].pos, ai, group, poets);
        if (m) hit = { ...m, type: stops[s].type || REL.FRIEND };
      }
    } else {
      const m = matchAt(index, title, 0, ai, group, poets);
      if (m) {
        const rest = title.slice(m.len);
        const suf = LEAD_SUFFIXES.find(([s]) => rest.startsWith(s));
        if (suf) hit = { ...m, type: suf[1] };
      }
    }
    if (!hit) continue;
    stats.hits++;
    const a = Math.min(ai, hit.poet);
    const b = Math.max(ai, hit.poet);
    const id = `${a}-${b}`;
    let e = pairs.get(id);
    if (!e) pairs.set(id, (e = { a, b, count: 0, ab: 0, ba: 0, mask: 0, bestKind: 0, titles: [] }));
    e.count++;
    if (ai === a) e.ab++;
    else e.ba++;
    e.mask |= hit.type;
    e.bestKind = Math.max(e.bestKind, hit.kind);
    if (e.titles.length < 2) e.titles.push(`${poem.author}《${poem.title}》`);
  }
  return { pairs, stats };
}

/** Strong keys count on one poem; two-character names need two poems, bare 字号 three; a reply in each direction always counts. */
export function acceptMined(pair) {
  const mutual = pair.ab > 0 && pair.ba > 0;
  if (mutual) return true;
  if (pair.bestKind >= KIND.NAME_LONG) return true;
  return pair.count >= (pair.bestKind === KIND.ALIAS ? 3 : 2);
}

export function minedWeight(pair) {
  const mutual = pair.ab > 0 && pair.ba > 0;
  return Math.min(70, 14 + 9 * pair.count + (mutual ? 14 : 0));
}

export { KIND };
