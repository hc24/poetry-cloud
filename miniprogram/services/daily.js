// Daily star ("今日之星"): the same poet and poem for everyone on the same local date.
// Pool: famous poets that ship in the built-in selection, sorted by poetId (stable across data
// versions). The poem comes from the Tang/Song 300 anthologies, which both the built-in selection
// and the full packs contain, so the pick does not depend on what the user downloaded.

const { fnv1a32 } = require('../shared/layout');
const C = require('../shared/constants');

const STORAGE_KEY = 'shiyun:daily:v1';
const ANTHOLOGY = C.POEM_FLAG.TANG300 | C.POEM_FLAG.SONG300;
const MAX_SEGMENT = 14;
const MAX_LINES = 4;

const GENTLE_LINES = [
  '夜深了，听一首旧诗。',
  '这一颗，今天为你亮着。',
  '慢一点，月亮也在慢慢走。',
  '把今天的心事，交给一颗老星。',
  '千年前的人，也这样抬头看过。',
  '不必赶路，先读两句。',
  '风过山河，句子还在。',
  '今夜无事，适合想起一个人。',
  '一颗星，一首诗，够了。',
  '远处有人，替你把灯点着。',
  '从前的光，今晚才到。',
  '安静地读，不必读懂。',
];

function dayHash(dateKey, salt) {
  return fnv1a32(`${salt}:${dateKey}`);
}

/** Indices of famous poets with built-in poems, ordered by poetId so every device agrees. */
function dailyPool(stars) {
  const out = [];
  for (let i = 0; i < stars.count; i++) {
    if (stars.flags[i] & C.POET_FLAG.FAMOUS && stars.flags[i] & C.POET_FLAG.IN_SELECTED) out.push(i);
  }
  const ids = out.map((i) => stars.poetIdAt(i));
  return out.map((_, k) => k).sort((a, b) => (ids[a] < ids[b] ? -1 : ids[a] > ids[b] ? 1 : 0)).map((k) => out[k]);
}

/** Poets to try, in order, for a date: start at hash % n and walk forward. */
function dailyOrder(dateKey, n) {
  const start = n ? dayHash(dateKey, 'poet') % n : 0;
  return { start, at: (k) => (start + k) % n };
}

/** "床前明月光，疑是地上霜。" -> ["床前明月光，", "疑是地上霜。"] */
function segments(paragraphs) {
  const out = [];
  for (const p of paragraphs) {
    const parts = String(p).match(/[^，。？！；、：,.?!;:]+[，。？！；、：,.?!;:]?/g) || [];
    for (const s of parts) out.push(s.trim());
  }
  return out.filter(Boolean);
}

function excerptOf(poem) {
  const segs = segments(poem.p || []);
  if (segs.length < 2) return null;
  const lines = segs.slice(0, MAX_LINES);
  if (lines.some((s) => s.length > MAX_SEGMENT)) return null;
  return lines;
}

/** Poem choice among the anthology poems with a short, displayable opening. Order follows poem index. */
function pickPoem(poems, dateKey, poetId) {
  const candidates = poems.filter((p) => (p.fl || 0) & ANTHOLOGY && excerptOf(p)).sort((a, b) => a.i - b.i);
  if (!candidates.length) return null;
  const poem = candidates[fnv1a32(`poem:${dateKey}:${poetId}`) % candidates.length];
  return { poem, lines: excerptOf(poem) };
}

function gentleLine(dateKey) {
  return GENTLE_LINES[dayHash(dateKey, 'line') % GENTLE_LINES.length];
}

/**
 * @param {{stars: any, getPoems: (poetIndex: number) => Promise<{poems: any[]}>, dateKey: string}} args
 * @returns {Promise<null | {dateKey: string, poetIndex: number, poetId: string, name: string, dynasty: number, poemCount: number, title: string, lines: string[], line: string}>}
 */
async function resolveDaily({ stars, getPoems, dateKey }) {
  const pool = dailyPool(stars);
  if (!pool.length) return null;
  const order = dailyOrder(dateKey, pool.length);
  for (let k = 0; k < pool.length; k++) {
    const poetIndex = pool[order.at(k)];
    let res = null;
    try {
      res = await getPoems(poetIndex);
    } catch (err) {
      res = null;
    }
    const poetId = stars.poetIdAt(poetIndex);
    const picked = res && pickPoem(res.poems, dateKey, poetId);
    if (picked) {
      return {
        dateKey,
        poetIndex,
        poetId,
        name: stars.nameAt(poetIndex),
        dynasty: stars.dynasty[poetIndex],
        poemCount: stars.poemCounts[poetIndex],
        title: picked.poem.t,
        lines: picked.lines,
        line: gentleLine(dateKey),
      };
    }
  }
  return null;
}

/** "Shown once per day" state, kept apart from progress so it can be cleared on its own. */
function createDailyState(options) {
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
    shownOn: (dateKey) => !!(storage.get(STORAGE_KEY) || {}).shownDate && (storage.get(STORAGE_KEY) || {}).shownDate === dateKey,
    markShown: (dateKey) => storage.set(STORAGE_KEY, { shownDate: dateKey }),
  };
}

module.exports = { STORAGE_KEY, GENTLE_LINES, MAX_SEGMENT, dailyPool, dailyOrder, segments, excerptOf, pickPoem, gentleLine, resolveDaily, createDailyState };
