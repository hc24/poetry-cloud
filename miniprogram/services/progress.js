// Local-only progress: poets read ("lit"), daily streak, unlocked nebula skins and game stats.
// Stored as one JSON object under wx storage key `shiyun:progress:v1`. No network, no server.
// Pure JS: wx is only touched through an injectable storage, so it runs in Node tests unchanged.

const STORAGE_KEY = 'shiyun:progress:v1';
const VERSION = 1;
const HISTORY_LIMIT = 120;
const MILESTONES = [10, 50, 100];
const ACTIVITY_KINDS = ['read', 'daily', 'game'];
const POEM_LIMIT = 30000;
const FAVORITE_LIMIT = 200;

const DEFAULT_SKIN = 'midnight';
/** Number of distinct poems read needed for each nebula skin. `midnight` is always available. */
const SKIN_UNLOCKS = [
  { id: 'aurora', poems: 10 },
  { id: 'ember', poems: 30 },
  { id: 'violet', poems: 100 },
];

/** Local calendar date as YYYY-MM-DD. */
function dateKey(date) {
  const d = date || new Date();
  const pad = (n) => (n < 10 ? '0' : '') + n;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isDateKey(s) {
  return typeof s === 'string' && DATE_RE.test(s);
}

/** Whole days since 1970-01-01 for a date key; DST-safe because it goes through UTC. */
function dayNumber(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

function emptyState() {
  return {
    v: VERSION,
    read: {},
    poems: {},
    favorites: [],
    streak: { lastActiveDate: '', current: 0, best: 0, history: [] },
    skins: { unlocked: [DEFAULT_SKIN], selected: DEFAULT_SKIN },
    game: { plays: 0, correct: 0, total: 0, bestRate: 0, lastDate: '', days: {} },
    milestones: [],
  };
}

function nonNegInt(n) {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Defensive parse: anything unexpected falls back to defaults field by field. */
function normalize(raw) {
  const s = emptyState();
  if (!raw || typeof raw !== 'object') return s;
  if (raw.read && typeof raw.read === 'object') {
    for (const [id, date] of Object.entries(raw.read)) if (typeof id === 'string' && id) s.read[id] = isDateKey(date) ? date : '';
  }
  if (raw.poems && typeof raw.poems === 'object') {
    let total = 0;
    for (const [id, list] of Object.entries(raw.poems)) {
      if (!Array.isArray(list) || !id || total >= POEM_LIMIT) continue;
      const ok = Array.from(new Set(list.filter((n) => Number.isInteger(n) && n >= 0))).slice(0, POEM_LIMIT - total);
      if (ok.length) s.poems[id] = ok;
      total += ok.length;
    }
  }
  if (Array.isArray(raw.favorites)) {
    const seen = new Set();
    for (const f of raw.favorites) {
      if (!f || typeof f.id !== 'string' || !f.id || seen.has(f.id) || typeof f.poetId !== 'string' || !Array.isArray(f.lines)) continue;
      seen.add(f.id);
      s.favorites.push({
        id: f.id,
        poetId: f.poetId,
        poemIndex: Number.isInteger(f.poemIndex) ? f.poemIndex : -1,
        title: typeof f.title === 'string' ? f.title : '',
        poet: typeof f.poet === 'string' ? f.poet : '',
        dynasty: typeof f.dynasty === 'string' ? f.dynasty : '',
        lines: f.lines.filter((l) => typeof l === 'string').slice(0, 4),
        ch: typeof f.ch === 'string' ? f.ch : '',
        date: isDateKey(f.date) ? f.date : '',
      });
    }
    s.favorites = s.favorites.slice(-FAVORITE_LIMIT);
  }
  const st = raw.streak || {};
  s.streak.lastActiveDate = isDateKey(st.lastActiveDate) ? st.lastActiveDate : '';
  s.streak.current = nonNegInt(st.current);
  s.streak.best = Math.max(nonNegInt(st.best), s.streak.current);
  if (Array.isArray(st.history)) s.streak.history = st.history.filter(isDateKey).slice(-HISTORY_LIMIT);
  const sk = raw.skins || {};
  const unlocked = new Set([DEFAULT_SKIN]);
  if (Array.isArray(sk.unlocked)) for (const id of sk.unlocked) if (SKIN_UNLOCKS.some((u) => u.id === id)) unlocked.add(id);
  s.skins.unlocked = [DEFAULT_SKIN, ...SKIN_UNLOCKS.map((u) => u.id).filter((id) => unlocked.has(id))];
  s.skins.selected = unlocked.has(sk.selected) ? sk.selected : DEFAULT_SKIN;
  const g = raw.game || {};
  s.game.plays = nonNegInt(g.plays);
  s.game.correct = nonNegInt(g.correct);
  s.game.total = nonNegInt(g.total);
  s.game.bestRate = Number.isFinite(g.bestRate) ? Math.min(1, Math.max(0, g.bestRate)) : 0;
  s.game.lastDate = isDateKey(g.lastDate) ? g.lastDate : '';
  if (g.days && typeof g.days === 'object') {
    for (const [date, v] of Object.entries(g.days)) {
      if (isDateKey(date) && v && typeof v === 'object') s.game.days[date] = { plays: nonNegInt(v.plays), correct: nonNegInt(v.correct), total: nonNegInt(v.total) };
    }
  }
  if (Array.isArray(raw.milestones)) s.milestones = raw.milestones.filter((n) => MILESTONES.includes(n));
  return s;
}

function wxStorage() {
  return {
    get(key) {
      try {
        return wx.getStorageSync(key) || null;
      } catch (err) {
        return null;
      }
    },
    set(key, value) {
      try {
        wx.setStorageSync(key, value);
      } catch (err) {
        // Storage full or unavailable: progress stays in memory for this session.
      }
    },
  };
}

/**
 * @param {{storage?: {get(key: string): any, set(key: string, value: any): void}, now?: () => Date}} [options]
 */
function createProgress(options) {
  const storage = (options && options.storage) || wxStorage();
  const now = (options && options.now) || (() => new Date());
  const today = () => dateKey(now());

  let state = normalize(storage.get(STORAGE_KEY));
  // Migrate readers who already crossed a poem threshold before this rule existed.
  if (unlockSkins().length) save();
  let version = 0;
  const listeners = [];
  let cache = { stars: null, version: -1, flags: null, byDynasty: null };

  function save() {
    storage.set(STORAGE_KEY, state);
  }

  function notify(event) {
    version++;
    listeners.slice().forEach((cb) => {
      try {
        cb(event);
      } catch (err) {
        // One bad subscriber must not break the others or the write that triggered it.
      }
    });
  }

  function unlockSkins() {
    const added = [];
    for (const u of SKIN_UNLOCKS) {
      if (poemsReadCount() >= u.poems && !state.skins.unlocked.includes(u.id)) {
        state.skins.unlocked.push(u.id);
        added.push(u.id);
      }
    }
    return added;
  }

  /** Streak value to show: a streak that missed yesterday is over, even though it is only reset on the next activity. */
  function effectiveStreak() {
    const { lastActiveDate, current } = state.streak;
    if (!lastActiveDate) return 0;
    const gap = dayNumber(today()) - dayNumber(lastActiveDate);
    return gap > 1 ? 0 : current;
  }

  function poemsReadCount() {
    let n = 0;
    for (const id of Object.keys(state.poems)) n += state.poems[id].length;
    return n;
  }

  function litCount() {
    return Object.keys(state.read).length;
  }

  /**
   * Counts as activity for today. Streak changes at most once per local day.
   * @param {'read'|'daily'|'game'} kind
   * @param {string} [date] YYYY-MM-DD, defaults to today (tests and the game pass it explicitly)
   */
  function recordActivity(kind, date) {
    if (!ACTIVITY_KINDS.includes(kind)) return { changed: false, streak: effectiveStreak(), unlocked: [] };
    // Poem-count unlocks can happen on a same-day repeat, before the streak early return.
    const unlocked = unlockSkins();
    if (unlocked.length) save();
    const day = isDateKey(date) ? date : today();
    const last = state.streak.lastActiveDate;
    if (last) {
      const gap = dayNumber(day) - dayNumber(last);
      // Same day: already counted. Earlier day (clock moved back): ignore rather than break the streak.
      if (gap <= 0) {
        if (unlocked.length) notify({ type: 'unlock', skins: unlocked });
        return { changed: false, streak: effectiveStreak(), unlocked };
      }
      state.streak.current = gap === 1 ? state.streak.current + 1 : 1;
    } else {
      state.streak.current = 1;
    }
    state.streak.lastActiveDate = day;
    state.streak.best = Math.max(state.streak.best, state.streak.current);
    state.streak.history = state.streak.history.concat(day).slice(-HISTORY_LIMIT);
    save();
    notify({ type: 'activity', kind, streak: state.streak.current });
    if (unlocked.length) notify({ type: 'unlock', skins: unlocked });
    return { changed: true, streak: state.streak.current, unlocked };
  }

  /**
   * A poet counts as read once the user has seen their poems. Idempotent.
   * @returns {{newlyLit: boolean, count: number, milestone: number|null}}
   */
  function markPoetRead(poetId) {
    if (typeof poetId !== 'string' || !poetId) return { newlyLit: false, count: litCount(), milestone: null };
    if (Object.prototype.hasOwnProperty.call(state.read, poetId)) {
      recordActivity('read');
      return { newlyLit: false, count: litCount(), milestone: null };
    }
    state.read[poetId] = today();
    const count = litCount();
    const milestone = MILESTONES.includes(count) && !state.milestones.includes(count) ? count : null;
    if (milestone) state.milestones.push(milestone);
    save();
    notify({ type: 'poet', poetId, count });
    if (milestone) notify({ type: 'milestone', milestone, count });
    recordActivity('read');
    return { newlyLit: true, count, milestone };
  }

  /**
   * A poem counts as read once the user has opened it. Idempotent per (poet, poem).
   * @returns {{newlyRead: boolean, count: number}}
   */
  function markPoemRead(poetId, poemIndex) {
    if (typeof poetId !== 'string' || !poetId || !Number.isInteger(poemIndex) || poemIndex < 0) return { newlyRead: false, count: poemsReadCount() };
    const list = state.poems[poetId] || (state.poems[poetId] = []);
    if (list.includes(poemIndex)) {
      if (!list.length) delete state.poems[poetId];
      return { newlyRead: false, count: poemsReadCount() };
    }
    if (poemsReadCount() >= POEM_LIMIT) return { newlyRead: false, count: POEM_LIMIT };
    list.push(poemIndex);
    save();
    const count = poemsReadCount();
    notify({ type: 'poem', poetId, poemIndex, count });
    recordActivity('read');
    return { newlyRead: true, count };
  }

  /**
   * Saved lines (从云里捞诗 / 收藏). Entries carry the text so they show without loading any poem.
   * @param {{id: string, poetId: string, poemIndex?: number, title?: string, poet?: string, dynasty?: string, lines: string[], ch?: string}} entry
   * @returns {boolean} true if it was added (false: invalid or already saved)
   */
  function addFavorite(entry) {
    if (!entry || typeof entry.id !== 'string' || !entry.id || typeof entry.poetId !== 'string' || !Array.isArray(entry.lines) || !entry.lines.length) return false;
    if (state.favorites.some((f) => f.id === entry.id)) return false;
    state.favorites.push({
      id: entry.id,
      poetId: entry.poetId,
      poemIndex: Number.isInteger(entry.poemIndex) ? entry.poemIndex : -1,
      title: entry.title || '',
      poet: entry.poet || '',
      dynasty: entry.dynasty || '',
      lines: entry.lines.filter((l) => typeof l === 'string').slice(0, 4),
      ch: entry.ch || '',
      date: today(),
    });
    if (state.favorites.length > FAVORITE_LIMIT) state.favorites.shift();
    save();
    notify({ type: 'favorite', id: entry.id, on: true, count: state.favorites.length });
    return true;
  }

  function removeFavorite(id) {
    const i = state.favorites.findIndex((f) => f.id === id);
    if (i < 0) return false;
    state.favorites.splice(i, 1);
    save();
    notify({ type: 'favorite', id, on: false, count: state.favorites.length });
    return true;
  }

  /** @returns {boolean} whether the line is saved afterwards */
  function toggleFavorite(entry) {
    if (entry && state.favorites.some((f) => f.id === entry.id)) {
      removeFavorite(entry.id);
      return false;
    }
    return addFavorite(entry);
  }

  function isFavorite(id) {
    return state.favorites.some((f) => f.id === id);
  }

  /** Newest first. */
  function getFavorites() {
    return state.favorites.slice().reverse().map((f) => Object.assign({}, f, { lines: f.lines.slice() }));
  }

  /** @param {{correct: number, total: number, date?: string}} result */
  function recordGameResult(result) {
    const total = nonNegInt(result && result.total);
    if (!total) return getSummary().game;
    const correct = Math.min(total, nonNegInt(result.correct));
    const day = isDateKey(result.date) ? result.date : today();
    const g = state.game;
    g.plays += 1;
    g.correct += correct;
    g.total += total;
    g.bestRate = Math.max(g.bestRate, correct / total);
    if (!g.lastDate || dayNumber(day) >= dayNumber(g.lastDate)) g.lastDate = day;
    const d = g.days[day] || { plays: 0, correct: 0, total: 0 };
    d.plays += 1;
    d.correct += correct;
    d.total += total;
    g.days[day] = d;
    const keys = Object.keys(g.days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - HISTORY_LIMIT))) delete g.days[k];
    save();
    notify({ type: 'game', correct, total, date: day });
    recordActivity('game', day);
    return getSummary().game;
  }

  /** Picks a skin the user has unlocked; returns false for locked or unknown ids. */
  function selectSkin(id) {
    if (id !== DEFAULT_SKIN && !SKIN_UNLOCKS.some((u) => u.id === id)) return false;
    if (!state.skins.unlocked.includes(id)) return false;
    if (state.skins.selected === id) return true;
    state.skins.selected = id;
    save();
    notify({ type: 'skin', skin: id });
    return true;
  }

  function isPoetLit(poetId) {
    return Object.prototype.hasOwnProperty.call(state.read, poetId);
  }

  function indexStars(stars) {
    if (cache.stars === stars && cache.version === version && cache.flags) return cache;
    if (cache.stars !== stars) cache = { stars, version: -1, flags: null, byDynasty: null };
    const totals = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < stars.count; i++) totals[stars.dynasty[i]] = (totals[stars.dynasty[i]] || 0) + 1;
    const flags = new Uint8Array(stars.count);
    const lit = totals.map(() => 0);
    for (const id of Object.keys(state.read)) {
      const i = stars.indexOfPoetId(id);
      if (i >= 0) {
        flags[i] = 1;
        lit[stars.dynasty[i]]++;
      }
    }
    cache = { stars, version, flags, byDynasty: totals.map((total, code) => ({ code, lit: lit[code], total })) };
    return cache;
  }

  /** @param {{count: number, dynasty: ArrayLike<number>, indexOfPoetId(id: string): number}} stars */
  function litCountByDynasty(stars) {
    return indexStars(stars).byDynasty.map((d) => Object.assign({}, d));
  }

  /** One byte per poet index (1 = lit); the same array is reused until progress changes. */
  function litFlags(stars) {
    return indexStars(stars).flags;
  }

  function getSummary() {
    const unlockedPoems = SKIN_UNLOCKS.find((u) => !state.skins.unlocked.includes(u.id)) || null;
    const dates = Object.values(state.read).filter(Boolean).sort();
    const g = state.game;
    const t = today();
    return {
      litCount: litCount(),
      poemsRead: poemsReadCount(),
      favorites: state.favorites.length,
      firstReadDate: dates[0] || '',
      milestones: state.milestones.slice(),
      streak: {
        current: effectiveStreak(),
        best: state.streak.best,
        lastActiveDate: state.streak.lastActiveDate,
        activeToday: state.streak.lastActiveDate === t,
        history: state.streak.history.slice(),
      },
      skins: { unlocked: state.skins.unlocked.slice(), selected: state.skins.selected, next: unlockedPoems ? Object.assign({}, unlockedPoems) : null },
      game: { plays: g.plays, correct: g.correct, total: g.total, bestRate: g.bestRate, lastDate: g.lastDate, today: Object.assign({ plays: 0, correct: 0, total: 0 }, g.days[t]) },
    };
  }

  function subscribe(cb) {
    listeners.push(cb);
    return () => {
      const i = listeners.indexOf(cb);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  /** Re-read storage (after another page or a test changed it). */
  function reload() {
    state = normalize(storage.get(STORAGE_KEY));
    notify({ type: 'reload' });
  }

  function reset() {
    state = emptyState();
    save();
    notify({ type: 'reset' });
  }

  return { addFavorite, removeFavorite, toggleFavorite, isFavorite, getFavorites, markPoetRead, markPoemRead, recordActivity, recordGameResult, selectSkin, isPoetLit, litCountByDynasty, litFlags, getSummary, subscribe, reload, reset };
}

let shared = null;

/** Process-wide instance backed by wx storage. */
function getProgress() {
  if (!shared) shared = createProgress();
  return shared;
}

// Module-level shortcuts for callers that only need the shared instance: require('.../progress').recordActivity('game').
const api = {
  markPoetRead: (id) => getProgress().markPoetRead(id),
  markPoemRead: (id, i) => getProgress().markPoemRead(id, i),
  addFavorite: (e) => getProgress().addFavorite(e),
  removeFavorite: (id) => getProgress().removeFavorite(id),
  toggleFavorite: (e) => getProgress().toggleFavorite(e),
  isFavorite: (id) => getProgress().isFavorite(id),
  getFavorites: () => getProgress().getFavorites(),
  recordActivity: (kind, date) => getProgress().recordActivity(kind, date),
  recordGameResult: (r) => getProgress().recordGameResult(r),
  selectSkin: (id) => getProgress().selectSkin(id),
  isPoetLit: (id) => getProgress().isPoetLit(id),
  litCountByDynasty: (stars) => getProgress().litCountByDynasty(stars),
  litFlags: (stars) => getProgress().litFlags(stars),
  getSummary: () => getProgress().getSummary(),
  subscribe: (cb) => getProgress().subscribe(cb),
};

module.exports = Object.assign(
  { createProgress, getProgress, dateKey, dayNumber, STORAGE_KEY, MILESTONES, SKIN_UNLOCKS, DEFAULT_SKIN, HISTORY_LIMIT },
  api
);
