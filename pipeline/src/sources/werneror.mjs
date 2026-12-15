// Werneror/Poetry reader for the dataset expansion (MIT, fixed commit in
// pipeline/source.werneror.json).
//
// The source is one CSV per dynasty bucket: "题目","朝代","作者","内容". Everything here
// is pure and synchronous except the download helpers, so the cleaning rules can be
// unit tested without touching the network or the built data set.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { constants } from '../contracts.mjs';
import { t2s } from '../t2s.mjs';
import { classifyForm, cipaiName } from '../classify.mjs';
import { sameFamily } from '../identity.mjs';

const { GENRE, FORM } = constants;

// ---------------------------------------------------------------- CSV

const HEADER = '题目';

/**
 * Parses the whole bucket file. Fields are quoted, may contain commas and newlines,
 * and use "" for an embedded quote. Returns records in file order.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };

  for (; i < text.length; i++) {
    const c = text[i];
    if (c === '\r') continue;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') endField();
    else if (c === '\n') endRow();
    else field += c;
  }
  if (field !== '' || row.length > 0) endRow();

  const out = [];
  for (const r of rows) {
    if (r[0] === HEADER) continue;
    if (r.length < 4) continue;
    const [title, dynasty, author, body] = r;
    if (!title && !body) continue;
    out.push({ title, dynasty, author, body });
  }
  return out;
}

// ---------------------------------------------------------------- text

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{3134f}]/gu;
const NON_HAN = /[^\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{3134f}]/gu;
// Follow one 句 through its trailing comma, so a 词 line keeps its punctuation.
const CI_BREAK = /[。！？；，、,;!?]/;
const SHI_BREAK = /[。！？；!?;]/;

export function hanLength(s) {
  return (String(s).match(HAN) || []).length;
}

/** Comparison key: the text with punctuation, spaces and Latin/digits removed. */
export function bodyKey(paragraphs) {
  return paragraphs.join('').replace(NON_HAN, '');
}

/**
 * Splits a flat body into display lines. 诗 keeps couplets together (split on 。！？；),
 * 词 and 曲 break at every 句 (also on ，、) like the upstream 宋词/元曲 data does.
 */
export function splitParagraphs(body, { lyrics = false } = {}) {
  const text = String(body).replace(/\r/g, '');
  const out = [];
  let buf = '';
  const brk = lyrics ? CI_BREAK : SHI_BREAK;
  for (const ch of text) {
    if (ch === '\n') {
      const s = buf.trim();
      if (s) out.push(s);
      buf = '';
      continue;
    }
    buf += ch;
    if (brk.test(ch)) {
      const s = buf.trim();
      if (s) out.push(s);
      buf = '';
    }
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

// A replacement for a missing glyph, a private-use code point, or a stray Latin letter
// left behind by the source's cleaning (rare characters were sometimes dropped).
const GARBLED = /[?\u25a0\u25a1\uE000-\uF8FF\u{F0000}-\u{FFFFD}A-Za-z]/u;

export function hasGarbled(s) {
  return GARBLED.test(s);
}

const DIRTY_NAME = /[（）()［］\[\]【】{}<>《》\d０-９?？□■]|某氏/;

/**
 * The source truncates a 字/号 suffix at an opening bracket without closing it
 * ("王佐（汝学", "李贤（原德"), which would throw away a real poet. Keep the name.
 */
export function repairName(name) {
  const n = String(name).trim();
  const at = n.search(/[（(［\[]/);
  return at < 0 ? n : n.slice(0, at).trim();
}

/** Names the source mangles: truncated brackets, digits, placeholders, 某氏. */
export function isDirtyName(name) {
  const n = String(name).trim();
  if (!n) return true;
  return DIRTY_NAME.test(n);
}

const ANONYMOUS = new Set(['佚名', '无名氏', '无名', '阙名', '不详', '失名', '阙姓名']);

export const isAnonymous = (name) => ANONYMOUS.has(name);

// ---------------------------------------------------------------- source helpers

export async function fetchBuckets(lock, cacheDir, { log = console.log, concurrency = 4 } = {}) {
  const dir = join(cacheDir, 'werneror');
  await mkdir(dir, { recursive: true });
  const buckets = Object.keys(lock.buckets);
  let downloaded = 0;
  const queue = buckets.slice();

  async function worker() {
    for (let b = queue.shift(); b; b = queue.shift()) {
      const path = join(dir, `${b}.csv`);
      const existing = await stat(path).catch(() => null);
      if (existing && existing.size > 0) continue;
      const url = lock.rawBase + encodeURIComponent(`${b}.csv`);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      await writeFile(path, Buffer.from(await res.arrayBuffer()));
      downloaded++;
      log(`werneror: ${b}.csv`);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  log(`werneror: ${buckets.length} buckets, ${downloaded} downloaded`);
  return dir;
}

export async function readBuckets(lock, cacheDir, { log = console.log } = {}) {
  const dir = join(cacheDir, 'werneror');
  const out = [];
  for (const [bucket, dynasty] of Object.entries(lock.buckets)) {
    const records = parseCsv(await readFile(join(dir, `${bucket}.csv`), 'utf8'));
    log(`werneror: ${bucket} ${records.length}`);
    for (const r of records) out.push({ ...r, bucket, dynasty });
  }
  return out;
}

// ---------------------------------------------------------------- matching

/** Index of the existing corpus, keyed the same way as the incoming poems. */
export function buildExistingIndex(poems) {
  const names = new Set();
  const byBody = new Map();
  const dynastyByName = new Map();
  for (const p of poems) {
    names.add(p.author);
    const key = bodyKey(p.paragraphs);
    if (key && !byBody.has(key)) byBody.set(key, p.author);
    let slugs = dynastyByName.get(p.author);
    if (!slugs) dynastyByName.set(p.author, (slugs = new Set()));
    const slug = constants.DYNASTIES[p.dynasty]?.slug;
    if (slug) slugs.add(slug);
  }
  return { names, byBody, dynastyByName };
}

/**
 * Authors whose poems mostly coincide with an existing poet are that poet under
 * another name (赵炅=宋太宗, 王禹称=王禹偁). Returns Map<author, {to, matched, total}>.
 */
export function findAliases(candidates, existing, { minShare = 0.5, minMatches = 2 } = {}) {
  const aliases = new Map();
  for (const [author, keys] of candidates) {
    if (existing.names.has(author) || isAnonymous(author)) continue;
    const tally = new Map();
    for (const key of keys) {
      const owner = existing.byBody.get(key);
      if (owner) tally.set(owner, (tally.get(owner) || 0) + 1);
    }
    let best = null;
    for (const [owner, n] of tally) if (!best || n > best.n) best = { owner, n };
    if (!best) continue;
    if (best.n < minMatches || best.n / keys.length < minShare) continue;
    aliases.set(author, { to: best.owner, matched: best.n, total: keys.length });
  }
  return aliases;
}

function chooseGenre(title, cipais, qupais) {
  const head = cipaiName(title);
  if (head && cipais.has(head)) return { genre: GENRE.CI, cipai: head };
  if (head && qupais.has(head)) return { genre: GENRE.QU, cipai: head };
  return { genre: GENRE.SHI, cipai: '' };
}

const REASONS = ['empty', 'dirty-name', 'garbled', 'too-short', 'duplicate-existing', 'attribution-conflict', 'duplicate-in-source', 'increment-skipped'];

function emptyCounts() {
  return Object.fromEntries(REASONS.map((r) => [r, 0]));
}

/**
 * Turns raw bucket records into poems ready for the aggregate step.
 *
 * Rules (docs/contracts.md, dataset-expansion-plan.md stage A): drop poems with a
 * missing-glyph placeholder, PUA characters or fewer than `minChars` characters; drop
 * a poem whose text already exists under a different author; merge authors that are an
 * existing poet under another name; keep increments for existing poets only from 词 and
 * from the 元/金 buckets.
 */
export function expand({
  records,
  existing,
  cipais = new Set(),
  qupais = new Set(),
  incrementBuckets = new Set(['元', '宋末元初', '金', '金末元初']),
  minChars = 8,
} = {}) {
  const dropped = emptyCounts();
  const byBucket = new Map();
  const dirtyNames = new Map();
  const repairedNames = new Map();
  const conflicts = [];

  const bucketStats = (bucket) => {
    let s = byBucket.get(bucket);
    if (!s) byBucket.set(bucket, (s = { rows: 0, accepted: 0, dropped: emptyCounts() }));
    return s;
  };

  // Pass 1: clean the fields, classify genre, and keep what can still be an alias.
  const candidates = [];
  const byAuthor = new Map();
  for (const r of records) {
    const bucket = r.bucket;
    const stats = bucketStats(bucket);
    stats.rows++;

    const folded = t2s(String(r.author || '').trim());
    const author = repairName(folded);
    const title = t2s(String(r.title || '').trim());
    const body = t2s(String(r.body || '').trim());

    const drop = (reason) => {
      dropped[reason]++;
      stats.dropped[reason]++;
    };

    // Only track the bracket repair here; 繁简 folds are expected and applied everywhere.
    if (folded !== author) {
      const r2 = repairedNames.get(folded) || { to: author, rows: 0 };
      r2.rows++;
      repairedNames.set(folded, r2);
    }

    if (!body) {
      drop('empty');
      continue;
    }
    if (isDirtyName(author)) {
      drop('dirty-name');
      dirtyNames.set(author, (dirtyNames.get(author) || 0) + 1);
      continue;
    }
    if (hasGarbled(body)) {
      drop('garbled');
      continue;
    }
    const { genre, cipai } = chooseGenre(title, cipais, qupais);
    const paragraphs = splitParagraphs(body, { lyrics: genre !== GENRE.SHI });
    if (hanLength(paragraphs.join('')) < minChars) {
      drop('too-short');
      continue;
    }
    const key = bodyKey(paragraphs);
    if (!key) {
      drop('empty');
      continue;
    }

    const poem = {
      bucket,
      dynasty: r.dynasty,
      author,
      title: title || '无题',
      genre,
      cipai,
      paragraphs,
      form: genre === GENRE.SHI ? classifyForm(paragraphs) : FORM.NONE,
      key,
    };
    candidates.push(poem);
    let keys = byAuthor.get(author);
    if (!keys) byAuthor.set(author, (keys = []));
    keys.push(key);
  }

  const aliases = findAliases(byAuthor, existing);

  // Pass 2: resolve aliases, drop duplicates and conflicts, apply the increment rule.
  const seen = new Map(); // key -> author, for this source only
  const poems = [];
  const poetNames = new Set();
  const newPoets = new Set();
  const genres = { [GENRE.SHI]: 0, [GENRE.CI]: 0, [GENRE.QU]: 0 };
  let increments = 0;
  let anonymous = 0;

  for (const poem of candidates) {
    const stats = bucketStats(poem.bucket);
    const alias = aliases.get(poem.author);
    const author = alias ? alias.to : poem.author;
    const isOld = existing.names.has(author);
    const anon = isAnonymous(author);
    // Identity is name + dynasty family: a 王翰 in the 明 bucket is not the 唐 王翰 we
    // ship, but 方回 in the 宋末元初 bucket is the 方回 we already have.
    const sameKin = isOld && sameFamily(existing.dynastyByName.get(author), poem.dynasty);

    // Duplicates come first: a poem we already ship is a duplicate, not an increment
    // we chose to skip, and a poem we ship under another name is an attribution problem.
    const owner = existing.byBody.get(poem.key);
    if (owner !== undefined) {
      const reason = owner === author ? 'duplicate-existing' : 'attribution-conflict';
      stats.dropped[reason]++;
      dropped[reason]++;
      if (reason === 'attribution-conflict' && conflicts.length < 200) {
        conflicts.push({ author, title: poem.title, bucket: poem.bucket, existingAuthor: owner, head: poem.paragraphs[0].slice(0, 24) });
      }
      continue;
    }
    const seenAuthor = seen.get(poem.key);
    if (seenAuthor === author) {
      stats.dropped['duplicate-in-source']++;
      dropped['duplicate-in-source']++;
      continue;
    }
    seen.set(poem.key, author);

    if (sameKin && !anon) {
      const keepAsIncrement = poem.genre === GENRE.CI || incrementBuckets.has(poem.bucket);
      if (!keepAsIncrement) {
        stats.dropped['increment-skipped']++;
        dropped['increment-skipped']++;
        continue;
      }
    }

    stats.accepted++;
    genres[poem.genre]++;
    if (sameKin) increments++;
    else if (anon) anonymous++;
    poetNames.add(author);
    // Anonymous groups (无名氏/佚名) are counted on their own: they are not new individuals.
    if (!sameKin && !anon) newPoets.add(author);

    poems.push({
      bucket: poem.bucket,
      dynasty: poem.dynasty,
      author,
      title: poem.title,
      genre: poem.genre,
      cipai: poem.cipai,
      form: poem.form,
      paragraphs: poem.paragraphs,
      ...(alias ? { aliasOf: poem.author } : {}),
    });
  }

  return {
    poems,
    stats: {
      rows: records.length,
      accepted: poems.length,
      poets: poetNames.size,
      newPoets: newPoets.size,
      incrementPoems: increments,
      anonymousPoems: anonymous,
      dropped,
      genre: { shi: genres[GENRE.SHI], ci: genres[GENRE.CI], qu: genres[GENRE.QU] },
      byBucket: Object.fromEntries([...byBucket].map(([b, s]) => [b, s])),
      aliases: [...aliases].map(([from, a]) => ({ from, to: a.to, matched: a.matched, total: a.total })).sort((a, b) => b.total - a.total),
      dirtyNames: [...dirtyNames].map(([name, rows]) => ({ name, rows })).sort((a, b) => b.rows - a.rows),
      repairedNames: [...repairedNames].map(([from, r]) => ({ from, to: r.to, rows: r.rows })).sort((a, b) => b.rows - a.rows),
      attributionConflicts: conflicts,
    },
  };
}
