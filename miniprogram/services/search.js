// Poet search (embedded data, no network) and poem title search over on-device catalogs.
// Contract: docs/contracts.md sections 4, 5.4, 6, 10.2, type SearchService.

const C = require('../shared/constants');

const RANK_EXACT = 0;
const RANK_PREFIX = 1;
const RANK_CONTAINS = 2;
const RANK_ALIAS = 3;

/**
 * @param {object} deps
 * @param {import('../types/contracts').StarsData} deps.stars
 * @param {import('../types/contracts').SearchMeta} deps.meta
 * @param {() => Promise<{ packId: string, catalog: any }[]>} deps.getCatalogs
 * @param {() => void} deps.releaseCatalogs
 * @param {() => number} deps.readyDynastyMask
 * @returns {import('../types/contracts').SearchService}
 */
function createSearch(deps) {
  const { stars, meta } = deps;
  const t2s = new Map();
  {
    const cps = Array.from(meta.t2s);
    for (let i = 0; i + 1 < cps.length; i += 2) t2s.set(cps[i], cps[i + 1]);
  }
  const aliasKeys = Object.keys(meta.aliases);
  let names = null;

  function normalizeQuery(q) {
    let s = String(q || '').trim();
    if (s.normalize) s = s.normalize('NFC');
    let out = '';
    for (const ch of s) out += t2s.get(ch) || ch;
    return out.replace(/\s+/g, ' ').toLowerCase();
  }

  function dynastySet(list) {
    if (!list || list.length === 0) return null;
    let mask = 0;
    for (const d of list) mask |= 1 << d;
    return mask;
  }

  function searchPoets(query, opts = {}) {
    const q = normalizeQuery(query);
    const mask = dynastySet(opts.dynasties);
    const offset = opts.offset || 0;
    const limit = opts.limit || 50;
    if (!names) names = Array.from({ length: stars.count }, (_, i) => stars.nameAt(i));
    const ok = (i) => mask === null || (mask & (1 << stars.dynasty[i])) !== 0;

    /** @type {{ i: number, rank: number, alias?: string }[]} */
    const hits = [];
    if (!q) {
      for (let i = 0; i < stars.count; i++) if (ok(i)) hits.push({ i, rank: RANK_CONTAINS });
    } else {
      const seen = new Set();
      for (let i = 0; i < stars.count; i++) {
        if (!ok(i)) continue;
        const n = names[i];
        const pos = n.indexOf(q);
        if (pos < 0) continue;
        hits.push({ i, rank: n === q ? RANK_EXACT : pos === 0 ? RANK_PREFIX : RANK_CONTAINS });
        seen.add(i);
      }
      for (const a of aliasKeys) {
        if (a !== q && !a.startsWith(q)) continue;
        for (const i of meta.aliases[a]) {
          if (seen.has(i) || !ok(i)) continue;
          seen.add(i);
          hits.push({ i, rank: RANK_ALIAS + (a === q ? 0 : 0.5), alias: a });
        }
      }
    }
    // poetIndex order already is poemCount desc.
    hits.sort((a, b) => a.rank - b.rank || a.i - b.i);
    return {
      total: hits.length,
      items: hits.slice(offset, offset + limit).map((h) => (h.alias ? { poetIndex: h.i, matchedAlias: h.alias } : { poetIndex: h.i })),
    };
  }

  async function searchPoems(query, filters = {}, page = {}) {
    const q = normalizeQuery(query);
    const offset = page.offset || 0;
    const limit = page.limit || 50;
    const mask = dynastySet(filters.dynasties);
    const genre = filters.genre || 0;
    const forms = genre === C.GENRE.SHI && filters.forms && filters.forms.length ? new Set(filters.forms) : null;
    const cipaiId = genre === C.GENRE.CI && filters.cipaiId !== undefined && filters.cipaiId !== null && filters.cipaiId >= 0 ? filters.cipaiId : -1;
    const needFlags = filters.flags || 0;
    const sets = await deps.getCatalogs();

    const seen = new Set();
    /** @type {{ key: number, set: any, k: number }[]} */
    const hits = [];
    for (const set of sets) {
      const c = set.catalog;
      const accept = (k) => {
        const poet = c.poetIndex[k];
        if (mask !== null && (mask & (1 << stars.dynasty[poet])) === 0) return;
        const gf = c.genreForm[k];
        if (genre && gf >> 4 !== genre) return;
        if (forms && !forms.has(gf & 15)) return;
        if (cipaiId >= 0 && c.cipaiId[k] !== cipaiId) return;
        if (needFlags && (c.flags[k] & needFlags) !== needFlags) return;
        const key = poet * 65536 + c.poemIndex[k];
        if (seen.has(key)) return;
        seen.add(key);
        hits.push({ key, set, k });
      };
      if (!q) {
        for (let k = 0; k < c.count; k++) accept(k);
      } else {
        let pos = c.text.indexOf(q);
        while (pos >= 0) {
          const k = c.refIndexAtChar(pos);
          // A match must lie inside one title, not straddle two.
          if (pos + q.length <= c.textOffsets[k + 1]) accept(k);
          pos = c.text.indexOf(q, Math.max(pos + 1, c.textOffsets[k + 1]));
        }
      }
    }
    hits.sort((a, b) => a.key - b.key);

    const ready = deps.readyDynastyMask();
    const requested = filters.dynasties && filters.dynasties.length ? filters.dynasties : C.DYNASTIES.map((d) => d.code);
    const missingDynasties = requested.filter((d) => (ready & (1 << d)) === 0);
    return {
      total: hits.length,
      items: hits.slice(offset, offset + limit).map((h) => h.set.catalog.refAt(h.k)),
      missingDynasties,
    };
  }

  function listCipai(query) {
    const q = normalizeQuery(query);
    const out = [];
    for (let id = 0; id < meta.cipai.length; id++) {
      const name = meta.cipai[id];
      if (!q || name.indexOf(q) >= 0) out.push({ id, name, count: meta.cipaiCounts[id] });
      if (out.length >= 60) break;
    }
    return out;
  }

  return {
    searchPoets,
    searchPoems,
    listCipai,
    releaseCatalogs: () => deps.releaseCatalogs(),
    normalizeQuery,
  };
}

let instance = null;

/** @returns {import('../types/contracts').SearchService} */
function getSearch() {
  if (!instance) {
    const data = require('../data/index');
    const store = require('./offlineStore').getOfflineStore();
    // The page awaits data.loadStars() before calling getSearch().
    instance = createSearch({
      stars: data.getStars(),
      meta: data.getSearchMeta(),
      getCatalogs: () => store.getCatalogs(),
      releaseCatalogs: () => store.releaseCatalogs(),
      readyDynastyMask: () => store.readyDynastyMask(),
    });
  }
  return instance;
}

module.exports = { getSearch, createSearch };
