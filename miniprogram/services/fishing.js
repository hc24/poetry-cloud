// "从云里捞诗": picks a real poem line for a tapped character of the 诗云模式 cloud.
// A character index is built once, from the built-in famous selection (poems the user can always read
// offline); selection is deterministic but cycles, so tapping the same character again shows another line.

const { fnv1a32 } = require('../shared/layout');
const C = require('../shared/constants');
const { segments } = require('./daily');

const TOP = 12;
const MAX_CLAUSE = 14;
const ANTHOLOGY = C.POEM_FLAG.TANG300 | C.POEM_FLAG.SONG300;
const HAN = /\p{Script=Han}/u;

/** Couplets of a poem as [clause, clause]; an odd last clause pairs with the one before it. */
function couplets(poem) {
  const segs = segments(poem.p || []);
  const out = [];
  for (let i = 0; i < segs.length; i += 2) {
    const pair = i + 1 < segs.length ? [segs[i], segs[i + 1]] : i > 0 ? [segs[i - 1], segs[i]] : null;
    if (pair && pair.every((s) => s.length <= MAX_CLAUSE)) out.push({ at: i, lines: pair });
  }
  return out;
}

/** Readability and fame: anthology poems first, then 5/7-character lines, then short poems. */
function scoreOf(poem, lines, clauseCount) {
  let score = 0;
  if ((poem.fl || 0) & ANTHOLOGY) score += 3;
  if (lines.every((l) => l.length === 6 || l.length === 8)) score += 1;
  if (clauseCount <= 8) score += 1;
  return score;
}

/** @param {string} allowedChars only these characters are indexed (the ones the cloud can show) */
function createFishIndex(allowedChars) {
  const allowed = new Set(Array.from(allowedChars));
  const clauses = [];
  const byChar = new Map();
  let poets = 0;

  return {
    clauses,
    byChar,
    get poets() {
      return poets;
    },
    addPoems(poetIndex, poemList) {
      poets++;
      for (const poem of poemList) {
        const count = segments(poem.p || []).length;
        for (const cp of couplets(poem)) {
          const id = `${poetIndex}:${poem.i}:${cp.at}`;
          const idx = clauses.length;
          clauses.push({ id, poetIndex, poemIndex: poem.i, title: poem.t, lines: cp.lines, score: scoreOf(poem, cp.lines, count) });
          const seen = new Set();
          for (const ch of Array.from(cp.lines.join(''))) {
            if (!HAN.test(ch) || !allowed.has(ch) || seen.has(ch)) continue;
            seen.add(ch);
            let list = byChar.get(ch);
            if (!list) byChar.set(ch, (list = []));
            list.push(idx);
          }
        }
      }
    },
    /** Best-known lines first, ties by id, so the order never depends on loading order. */
    finalize() {
      for (const list of byChar.values()) {
        list.sort((a, b) => clauses[b].score - clauses[a].score || (clauses[a].id < clauses[b].id ? -1 : clauses[a].id > clauses[b].id ? 1 : 0));
      }
      return this;
    },
  };
}

/**
 * @param {{stars: any, getPoems: (poetIndex: number) => Promise<{poems: any[]}>, chars: string, yieldEvery?: number, yieldFn?: () => Promise<void>}} o
 */
async function buildFishIndex(o) {
  const index = createFishIndex(o.chars);
  const pool = [];
  for (let i = 0; i < o.stars.count; i++) if (o.stars.flags[i] & C.POET_FLAG.IN_SELECTED) pool.push(i);
  const every = o.yieldEvery || 12;
  const yieldFn = o.yieldFn || (() => new Promise((r) => setTimeout(r, 0)));
  for (let n = 0; n < pool.length; n++) {
    try {
      const res = await o.getPoems(pool[n]);
      index.addPoems(pool[n], res.poems);
    } catch (err) {
      // A poet whose frame cannot be read is simply absent from the cloud.
    }
    if ((n + 1) % every === 0) await yieldFn();
  }
  return index.finalize();
}

/**
 * The line for a tap. `tap` counts earlier taps on the same character (0 for the first): the top lines are
 * walked in a ring that starts at a point fixed by the date and the character, skipping lines shown recently.
 * @returns {null | {id: string, poetIndex: number, poemIndex: number, title: string, lines: string[], score: number}}
 */
function pickLine(index, ch, opts) {
  const list = index.byChar.get(ch);
  if (!list || !list.length) return null;
  const top = list.slice(0, Math.min(TOP, list.length));
  const start = (fnv1a32(`${opts.dateKey}:${ch}`) + (opts.tap || 0)) % top.length;
  const recent = opts.recent || [];
  for (let j = 0; j < top.length; j++) {
    const clause = index.clauses[top[(start + j) % top.length]];
    if (!recent.includes(clause.id)) return clause;
  }
  return index.clauses[top[start]];
}

/**
 * All the lines to scroll through for a tap: the ring of up to TOP lines, starting at the one `pickLine` would
 * show, in ring order, with identical wordings removed and lines shown recently moved to the end.
 * @returns {{id: string, poetIndex: number, poemIndex: number, title: string, lines: string[], score: number}[]}
 */
function pickLines(index, ch, opts) {
  const list = index.byChar.get(ch);
  if (!list || !list.length) return [];
  const top = list.slice(0, Math.min(TOP, list.length));
  const start = (fnv1a32(`${opts.dateKey}:${ch}`) + (opts.tap || 0)) % top.length;
  const recent = new Set(opts.recent || []);
  const seenText = new Set();
  const fresh = [];
  const stale = [];
  for (let j = 0; j < top.length; j++) {
    const clause = index.clauses[top[(start + j) % top.length]];
    const text = clause.lines.join('');
    if (seenText.has(text)) continue;
    seenText.add(text);
    (recent.has(clause.id) ? stale : fresh).push(clause);
  }
  return fresh.concat(stale);
}

/** "床前明月光，" with 光 -> [{t:'床前明月', hi:false}, {t:'光', hi:true}, {t:'，', hi:false}] */
function highlightParts(text, ch) {
  const parts = [];
  for (const c of Array.from(text)) {
    const hi = c === ch;
    const last = parts[parts.length - 1];
    if (last && last.hi === hi) last.t += c;
    else parts.push({ t: c, hi });
  }
  return parts;
}

const PREFS_KEY = 'shiyun:fish:v1';

/** Tiny preference store: a light vibration on a successful catch (on by default, one switch to turn it off) and the one-time favorites hint. */
function createFishPrefs(options) {
  const storage = (options && options.storage) || {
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
        // Keep going without persistence.
      }
    },
  };
  return {
    haptic: () => (storage.get(PREFS_KEY) || {}).haptic !== false,
    setHaptic(on) {
      storage.set(PREFS_KEY, Object.assign({}, storage.get(PREFS_KEY) || {}, { haptic: !!on }));
    },
    /** The one-time "已收藏，可在「我的收藏」查看" line. */
    favHintSeen: () => (storage.get(PREFS_KEY) || {}).favHint === true,
    /** The one-time "上下滑动，看更多" line on the fish card. */
    swipeHintSeen: () => (storage.get(PREFS_KEY) || {}).swipeHint === true,
    markSwipeHintSeen() {
      storage.set(PREFS_KEY, Object.assign({}, storage.get(PREFS_KEY) || {}, { swipeHint: true }));
    },
    markFavHintSeen() {
      storage.set(PREFS_KEY, Object.assign({}, storage.get(PREFS_KEY) || {}, { favHint: true }));
    },
  };
}

module.exports = { PREFS_KEY, createFishPrefs, TOP, MAX_CLAUSE, couplets, createFishIndex, buildFishIndex, pickLine, pickLines, highlightParts };
