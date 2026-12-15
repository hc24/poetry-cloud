// Matches title+author inventories (pipeline/data/collections/*.json) against the corpus.
// An item is [title, author, firstClause?, altTitle?]. Poems are found per author, by (in this order):
//   first   the first clause of the poem equals the item's (the usual case; the only safe key for 词, whose title is a 词牌)
//   prefix  the first clause shares its first four characters (variant text), same author
//   title   the normalised title equals the item's or its alternative (only for a title that is unique among the author's poems)
// Everything is compared in simplified characters with punctuation, brackets and 其一 / 二首 style suffixes removed.
import { constants } from '../contracts.mjs';
import { t2s } from '../t2s.mjs';

const { GENRE, POET_FLAG } = constants;

const SUFFIX = /(?:其|之)?[一二三四五六七八九十]{1,2}(?:首|章)?$/;
const SIMILAR = 0.7;

/** Share of equal characters at equal positions (same length only): tolerates 峰/烽 style variants of the upstream text. */
export function similarity(a, b) {
  if (!a || a.length !== b.length) return 0;
  let same = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
  return same / a.length;
}

export function titleKey(title) {
  let s = t2s(String(title || ''))
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[^\p{Script=Han}]/gu, '');
  // 「二首 一」, 「其二」, 「三首」: the number of the piece is not part of the name.
  for (let i = 0; i < 2; i++) {
    const trimmed = s.replace(SUFFIX, '');
    if (trimmed.length < 2) break;
    s = trimmed;
  }
  return s;
}

export function firstClause(lines) {
  return t2s(String((lines && lines[0]) || ''))
    .split(/[，。！？；、,.!?;:：]/)[0]
    .replace(/[^\p{Script=Han}]/gu, '');
}

const keys = new WeakMap();
function cacheOf(poem) {
  let k = keys.get(poem);
  if (!k) keys.set(poem, (k = { title: titleKey(poem.title), first: firstClause(poem.paragraphs) }));
  return k;
}

/** Index poets by (simplified) name; anonymous poets under the key 佚名. */
export function indexPoets(poets) {
  const byName = new Map();
  const add = (k, p) => byName.set(k, [...(byName.get(k) || []), p]);
  for (const p of poets) add(p.flags & POET_FLAG.ANONYMOUS ? '佚名' : p.name, p);
  return byName;
}

/**
 * @param {Array<[string, string, string?, string?]>} items
 * @param {Map<string, object[]>} byName from indexPoets
 * @returns {{ hits: Array<{ item: number, poet: number, poem: number, how: string }>, unmatched: number[] }}
 */
export function matchItems(items, byName) {
  const hits = [];
  const unmatched = [];
  items.forEach(([title, author, first, alt], n) => {
    const poets = byName.get(t2s(author)) || [];
    const wantTitle = new Set([titleKey(title), alt ? titleKey(alt) : null].filter(Boolean));
    const wantFirst = first ? firstClause([first]) : '';
    const found = [];
    const push = (poet, poem, how) => found.push({ item: n, poet: poet.index, poem: poem.index, how });
    for (const poet of poets) {
      const byFirst = wantFirst ? poet.poems.filter((m) => cacheOf(m).first === wantFirst) : [];
      for (const m of byFirst) push(poet, m, 'first');
      if (byFirst.length || !wantFirst) {
        if (!wantFirst) {
          for (const m of poet.poems) if (m.genre !== GENRE.CI && wantTitle.has(cacheOf(m).title)) push(poet, m, 'title');
        }
        continue;
      }
      if (wantFirst.length >= 4) {
        const head = wantFirst.slice(0, 4);
        for (const m of poet.poems) if (cacheOf(m).first.startsWith(head)) push(poet, m, 'prefix');
      }
      if (!found.length && wantFirst.length >= 5) {
        for (const m of poet.poems) if (similarity(cacheOf(m).first, wantFirst) >= SIMILAR) push(poet, m, 'similar');
      }
    }
    if (!found.length && wantFirst) {
      // Last resort: a title that names non-词 poems of the author; of those the ones whose first clause looks most like the item's.
      const cand = [];
      for (const poet of poets) for (const m of poet.poems) if (m.genre !== GENRE.CI && wantTitle.has(cacheOf(m).title)) cand.push([poet, m]);
      if (cand.length === 1) push(cand[0][0], cand[0][1], 'title');
      else if (cand.length > 1) {
        const scored = cand.map(([poet, m]) => [poet, m, similarity(cacheOf(m).first, wantFirst)]);
        const best = Math.max(...scored.map((x) => x[2]));
        if (best >= 0.4) for (const [poet, m, sim] of scored) if (sim === best) push(poet, m, 'title');
      }
    }
    if (found.length) hits.push(...found);
    else unmatched.push(n);
  });
  return { hits, unmatched };
}
