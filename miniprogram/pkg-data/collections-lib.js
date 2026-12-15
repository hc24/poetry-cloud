// Curated collections (选本) and themes (主题) for the star map and the search page. Lives in the pkg-data subpackage (loaded with
// require.async by services/collections.js) so none of this counts against the main package. The pipeline writes the data
// (pipeline/src/collections/index.mjs); contract: docs/contracts.md section 15.
//   payload: { v, n, sets: [{ id, kind: 'select'|'theme'|'festival', name, quick, aliases, poets, poems,
//              d: [poetDelta, poemCount, ...], m: [poemIndexDelta, ...] }] }
// A poet is a member when at least one of their poems is in the set; `counts[i]` is how many. `m` lists those poems (poemIndex in
// the poet's full list, ascending, delta coded per poet; 节令 has none: it is the union of the festivals).

const fzstd = require('../vendor/fzstd');
const utf8 = require('../shared/utf8');
const data = require('../data/index');
const { ALL_DYNASTY_MASK } = require('../shared/constants');

const FORMAT_VERSION = 2;
const KIND_NAMES = { select: '选本', theme: '主题', festival: '节令' };
const KIND_COLORS = { select: '#f3d58a', theme: '#8fc8ff', festival: '#e58fb5' };
const SEARCH_LIMIT = 6;

/**
 * @param {{v: number, n: number, sets: any[]}} payload
 * @param {{count: number, dynasty: Uint8Array, flags: Uint8Array, nameAt: (i: number) => string}} stars
 */
function createCollections(payload, stars) {
  if (!payload || payload.v !== FORMAT_VERSION) throw new Error(`collections: unsupported version ${payload && payload.v}`);
  if (payload.n !== stars.count) throw new Error('collections: star list differs, rebuild');
  const byId = new Map(payload.sets.map((s) => [s.id, s]));
  const cache = new Map();

  /** { flags: Uint8Array (1 = member), counts: Uint16Array, poets, poems, meta } or null for an unknown id. */
  function members(id) {
    if (cache.has(id)) return cache.get(id);
    const meta = byId.get(id);
    if (!meta) return null;
    const flags = new Uint8Array(stars.count);
    const counts = new Uint16Array(stars.count);
    let at = 0;
    for (let k = 0; k + 1 < meta.d.length; k += 2) {
      at += meta.d[k];
      flags[at] = 1;
      counts[at] = Math.min(65535, meta.d[k + 1]);
    }
    const m = { flags, counts, poets: meta.poets, poems: meta.poems, meta };
    cache.set(id, m);
    return m;
  }

  const find = (pick) => payload.sets.find((s) => s.id === pick || (s.quick && s.quick === pick));
  const slices = new Map();

  /** The poemIndexes of one poet in one set (ascending). */
  function poemList(set, poet) {
    if (!set.m) return [];
    let at = slices.get(set.id);
    if (!at) {
      at = new Map();
      let poetAt = 0;
      let off = 0;
      for (let k = 0; k + 1 < set.d.length; k += 2) {
        poetAt += set.d[k];
        at.set(poetAt, [off, set.d[k + 1]]);
        off += set.d[k + 1];
      }
      slices.set(set.id, at);
    }
    const s = at.get(poet);
    const out = [];
    let last = 0;
    for (let k = 0; s && k < s[1]; k++) out.push((last += set.m[s[0] + k]));
    return out;
  }

  /**
   * The poet sheet under a chosen collection: `list` is `poems` (objects with `.i` = poemIndex) cut down to the selected ones,
   * the poem that was asked for (`focus`) always stays; null when nothing of the selection is among them (then everything is shown).
   * `label` is 「小学必背 · 3 首」. Unknown pick: null.
   */
  function filterPoems(pick, poet, poems, focus) {
    const set = find(pick);
    if (!set) return null;
    const ids = new Set(set.id === 'festival' ? payload.sets.filter((s) => s.kind === 'festival').flatMap((s) => poemList(s, poet)) : poemList(set, poet));
    const list = poems.filter((p) => ids.has(p.i) || p.i === focus);
    return { label: `${set.name} · ${members(set.id).counts[poet]} 首`, list: list.length ? list : null };
  }

  /** Member poets and selected poems among the dynasties of `mask` (bit i = dynasty code i). */
  function totals(id, mask) {
    const m = members(id);
    let poets = 0;
    let poems = 0;
    if (m) {
      for (let i = 0; i < stars.count; i++) {
        if (m.flags[i] && mask & (1 << stars.dynasty[i])) {
          poets++;
          poems += m.counts[i];
        }
      }
    }
    return { poets, poems };
  }

  const entry = (s) => ({
    key: `c:${s.id}`,
    kind: 'collection',
    col: s.id,
    poetIndex: -1,
    poemIndex: -1,
    title: s.name,
    sub: `${KIND_NAMES[s.kind] || '主题'} · ${s.poets} 位诗人 · ${s.poems} 首`,
    alias: '',
    color: KIND_COLORS[s.kind] || KIND_COLORS.theme,
  });
  const heading = (title) => ({ key: `g:${title}`, kind: 'group', title, poetIndex: -1, poemIndex: -1 });

  /**
   * Search suggestions for a (normalised) query: entries whose name or an alias contains it, 选本 first. An empty query lists
   * everything under two headings, 选本 and 主题 (the 主题 group holds the themes and then the festivals).
   */
  function searchItems(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) {
      const picks = payload.sets.filter((s) => s.kind === 'select');
      const rest = payload.sets.filter((s) => s.kind !== 'select');
      return [heading('选本'), ...picks.map(entry), heading('主题'), ...rest.map(entry)];
    }
    const out = [];
    for (const s of payload.sets) {
      if (!(s.name.includes(q) || s.aliases.some((a) => a.includes(q)))) continue;
      out.push(entry(s));
      if (out.length >= SEARCH_LIMIT) break;
    }
    return out;
  }

  /** The search page: put the matching entries on top of the poets list of the query it shows (token guards against a newer search). */
  function mergeSearch(page, token) {
    if (token !== page.tokens.poets) return;
    const x = searchItems(page.search.normalizeQuery(page.data.query));
    page.extra = x.length;
    page.offsets.poets += x.length;
    // `extra` rows are not poets: the summary subtracts them.
    page.setData({ 'poets.items': x.concat(page.data.poets.items), 'poets.total': page.data.poets.total + x.length, 'poets.extra': x.length });
  }

  /**
   * The galaxy page: `pick` is { id, force } with a chip name (小学 ...) or a set id. Picking the chosen one again turns it off
   * unless forced (search entries). A collection and a dynasty galaxy exclude each other: picking a collection first goes back
   * to the whole galaxy (all dynasties), then dims the non-members; the top counters, labels and label candidates follow.
   */
  function apply(page, pick) {
    const set = find(pick.id);
    const same = set && page.collection && page.collection.id === set.id;
    const m = set && (pick.force || !same) ? members(set.id) : null;
    if (m && page.applyFilterMask) page.applyFilterMask(ALL_DYNASTY_MASK);
    page.collection = m
      ? {
          id: set.id,
          has: (i) => m.flags[i] === 1,
          totals: (mask) => totals(set.id, mask),
          label: (i) => `${stars.nameAt(i)} ${m.counts[i]}`,
          clear: (p) => apply(p, { id: '' }),
        }
      : null;
    page.setData({ collectionId: m ? set.quick || set.id : '' });
    if (page.engine) page.engine.setMemberStars(m ? m.flags : null);
    page.filterRefresh();
    if (page.scheduleLabels) page.scheduleLabels();
    if (m && page.whisperText) page.whisperText(`${set.name} · ${m.poets} 位诗人 · ${m.poems} 首`);
  }

  return { poetCount: payload.n, sets: payload.sets, members, totals, searchItems, mergeSearch, apply, filterPoems };
}

/** Decodes the committed module and builds the API against the star table (loaded by then). Rejects when the data is stale. */
function load() {
  const payload = JSON.parse(utf8.decode(fzstd.decompress(data.base64ToBytes(require('./collections.js')))));
  return createCollections(payload, data.getStars());
}

module.exports = { FORMAT_VERSION, createCollections, load };
