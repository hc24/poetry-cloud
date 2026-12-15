// Pure filtering helpers for the poet-sheet component: search, form/genre, theme, and signature-character filters.
const C = require('../../shared/constants');

/** Display label for a poem's form (for shi) or genre (for ci/qu/etc.). */
function formLabelOf(poem) {
  if (poem.g === C.GENRE.SHI) {
    return C.FORM_NAMES[poem.f] || C.GENRE_NAMES[C.GENRE.SHI] || '';
  }
  return C.GENRE_NAMES[poem.g] || '';
}

/** Collects form/genre filter chips present in `poems`, sorted by count descending. */
function collectForms(poems) {
  const counts = new Map();
  for (const p of poems) {
    const label = formLabelOf(p);
    if (!label) continue;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([label, count]) => ({ id: label, name: label, count }));
}

/**
 * Collects theme/festival chips that have at least one matching poem in `poems` for `poetIndex`.
 * Returns `{ chips, idSets }` where `idSets` maps theme id -> Set<poemIndex>.
 */
function collectThemes(collections, poetIndex, poems) {
  if (!collections || !collections.sets || !poems.length) return { chips: [], idSets: new Map() };
  const loaded = new Set(poems.map((p) => p.i));
  const chips = [];
  const idSets = new Map();
  for (const s of collections.sets) {
    if (s.kind !== 'theme' && s.kind !== 'festival') continue;
    const m = collections.members(s.id);
    if (!m || !m.flags[poetIndex]) continue;
    const res = collections.filterPoems(s.id, poetIndex, poems, -1);
    if (!res || !res.list || !res.list.length) continue;
    const set = new Set();
    for (const p of res.list) {
      if (loaded.has(p.i)) set.add(p.i);
    }
    if (!set.size) continue;
    idSets.set(s.id, set);
    chips.push({ id: s.id, name: s.name, count: set.size });
  }
  chips.sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { chips, idSets };
}

function poemMatchesText(poem, needle) {
  if (poem.t && poem.t.toLowerCase().includes(needle)) return true;
  if (poem.r && poem.r.toLowerCase().includes(needle)) return true;
  if (poem.pr && poem.pr.toLowerCase().includes(needle)) return true;
  if (poem.p) {
    for (let k = 0; k < poem.p.length; k++) {
      if (poem.p[k] && poem.p[k].toLowerCase().includes(needle)) return true;
    }
  }
  return false;
}

/**
 * Applies search query, form label, theme id, and signature character filters on top of `baseList`.
 * @param {any[]} baseList
 * @param {{ query?: string, form?: string, theme?: string, themeIds?: Set<number> | null, char?: string }} filters
 */
function filterPoetPoems(baseList, filters) {
  const q = String((filters && filters.query) || '').trim().toLowerCase();
  const form = (filters && filters.form) || '';
  const theme = (filters && filters.theme) || '';
  const themeIds = (filters && filters.themeIds) || null;
  const ch = (filters && filters.char) || '';
  if (!q && !form && !theme && !ch) return baseList;
  return baseList.filter((p) => {
    if (form && formLabelOf(p) !== form) return false;
    if (theme && (!themeIds || !themeIds.has(p.i))) return false;
    if (ch && !poemMatchesText(p, ch)) return false;
    if (q && !poemMatchesText(p, q)) return false;
    return true;
  });
}

module.exports = { formLabelOf, collectForms, collectThemes, filterPoetPoems };
