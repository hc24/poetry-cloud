// Groups poems into poets, assigns ids/flags/order, attaches bios and aliases.
import { constants, layout } from './contracts.mjs';
import { t2s } from './t2s.mjs';
import { SELECTED_TAGS } from './normalize.mjs';
import { CURATED_ALIASES, extractAliases } from './aliases.mjs';
import { sameFamily } from './identity.mjs';

const { POET_FLAG, POEM_FLAG, DYNASTIES } = constants;
const { fnv1a32 } = layout;
const ANONYMOUS = new Set(['佚名', '无名氏', '无名', '阙名', '不详', '失名']);

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function bioPriority(dynastyCode) {
  const slug = DYNASTIES[dynastyCode].slug;
  if (slug === 'tang') return ['tang', 'nantang', 'song', 'ci'];
  if (slug === 'wudai') return ['nantang', 'tang', 'song', 'ci'];
  if (slug === 'song') return ['ci', 'song', 'tang', 'nantang'];
  return ['ci', 'song', 'tang', 'nantang'];
}

// Some upstream bios repeat the same paragraph several times, separated by spaces.
function dropRepeatedSegments(text) {
  const seen = new Set();
  return text
    .split('\n')
    .map((line) =>
      line
        .split(' ')
        .filter((seg) => {
          if (seg.length < 12) return true;
          if (seen.has(seg)) return false;
          seen.add(seg);
          return true;
        })
        .join(' ')
        .trim()
    )
    .filter(Boolean)
    .join('\n');
}

function cleanBio(text) {
  return dropRepeatedSegments(
    t2s(String(text || ''))
      .replace(/\r/g, '')
      .replace(/[ \t\u3000]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim()
  );
}

export function aggregate(poems, bioSources, { log = console.log, famousQuota = {} } = {}) {
  // Poems already in the shipped corpus keep their old grouping by name alone, so every
  // existing poetId and every existing poemIndex survives the expansion untouched.
  // Poems from the expansion carry `batch: 1` and are matched by name + dynasty family.
  const base = [];
  const extra = [];
  for (const p of poems) (p.batch ? extra : base).push(p);

  const byName = new Map();
  for (const p of base) {
    let g = byName.get(p.author);
    if (!g) byName.set(p.author, (g = []));
    g.push(p);
  }

  const poets = [];
  const usedHashes = new Map();
  const takeHash = (name) => {
    let key = name;
    let hash = fnv1a32(key);
    for (let salt = 1; usedHashes.has(hash); salt++) {
      key = `${name}#${salt}`;
      hash = fnv1a32(key);
    }
    usedHashes.set(hash, name);
    return { key, hash };
  };
  const dynastySlugs = (list) => new Set(list.map((p) => DYNASTIES[p.dynasty].slug));

  for (const [name, list] of byName) {
    const perDynasty = new Map();
    for (const p of list) perDynasty.set(p.dynasty, (perDynasty.get(p.dynasty) || 0) + 1);
    let dynasty = -1;
    let best = -1;
    for (const [d, n] of perDynasty) {
      if (n > best || (n === best && d < dynasty)) {
        best = n;
        dynasty = d;
      }
    }
    const { key, hash } = takeHash(name);
    poets.push({ name, key, hash, hashOverridden: key !== name, dynasty, raw: list, fromExpansion: false, kin: dynastySlugs(list) });
  }

  // Expansion poems: same person when the dynasty is the same or shares a generation,
  // a second star with a salted id when it does not (王翰 唐/明, 章甫 宋/清).
  const poetsByName = new Map();
  for (const p of poets) {
    let g = poetsByName.get(p.name);
    if (!g) poetsByName.set(p.name, (g = []));
    g.push(p);
  }
  const groups = new Map();
  for (const p of extra) {
    const slug = DYNASTIES[p.dynasty].slug;
    const key = `${p.author}\u0000${slug}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { name: p.author, dynasty: p.dynasty, slug, list: [] }));
    g.list.push(p);
  }
  let merged = 0;
  let added = 0;
  for (const g of groups.values()) {
    const home = (poetsByName.get(g.name) || []).find((pt) => sameFamily(pt.kin, g.slug));
    if (home) {
      home.raw.push(...g.list);
      home.kin.add(g.slug);
      merged++;
      continue;
    }
    const { key, hash } = takeHash(g.name);
    const poet = { name: g.name, key, hash, hashOverridden: key !== g.name, dynasty: g.dynasty, raw: g.list, fromExpansion: true, kin: new Set([g.slug]) };
    poets.push(poet);
    poetsByName.set(g.name, [...(poetsByName.get(g.name) || []), poet]);
    added++;
  }
  log(`aggregate: ${base.length} existing poems, ${extra.length} expansion poems -> ${merged} merged into ${byName.size} poets, ${added} new poets`);

  for (const poet of poets) {
    const { name, raw: list } = poet;
    const famous = list.some((p) => p.tags.some((t) => SELECTED_TAGS.includes(t)));
    let flags = 0;
    if (famous) flags |= POET_FLAG.FAMOUS | POET_FLAG.IN_SELECTED;
    if (ANONYMOUS.has(name)) flags |= POET_FLAG.ANONYMOUS;
    poet.famous = famous;
    poet.flags = flags;

    poet.poems = list.map((p, i) => {
      let fl = 0;
      if (p.tags.includes('唐诗三百首')) fl |= POEM_FLAG.TANG300;
      if (p.tags.includes('宋词三百首')) fl |= POEM_FLAG.SONG300;
      if (famous) fl |= POEM_FLAG.BY_FAMOUS;
      return { ...p, index: i, flags: fl, selected: p.tags.some((t) => SELECTED_TAGS.includes(t)) };
    });
    poet.bio = '';
    poet.aliases = new Set();
  }

  poets.sort((a, b) => b.poems.length - a.poems.length || a.dynasty - b.dynasty || cmp(a.name, b.name));
  poets.forEach((p, i) => (p.index = i));

  // Expansion dynasties have no 唐诗三百首-style tags, so without this the 明/清/元 rim
  // would be all dim stars with no labels. Take the most prolific N per dynasty
  // (pipeline/famous-expansion.json); they are flagged famous but are not in the
  // 名家 packs, which keep the 240 curated poets.
  const promoted = {};
  for (const [slug, quota] of Object.entries(famousQuota)) {
    let taken = 0;
    for (const p of poets) {
      if (taken >= quota) break;
      if (p.famous || DYNASTIES[p.dynasty].slug !== slug) continue;
      p.famous = true;
      p.flags |= POET_FLAG.FAMOUS;
      for (const poem of p.poems) poem.flags |= POEM_FLAG.BY_FAMOUS;
      taken++;
    }
    promoted[slug] = taken;
  }
  if (Object.keys(promoted).length) log(`aggregate: promoted by poem count ${JSON.stringify(promoted)}`);

  // Bios: first matching source in the poet's dynasty priority order.
  const bioMaps = {};
  for (const [src, list] of Object.entries(bioSources)) {
    const m = new Map();
    for (const a of list) {
      const n = t2s(String(a.name || '').trim());
      const text = cleanBio(a.text);
      if (n && text && !m.has(n)) m.set(n, text);
    }
    bioMaps[src] = m;
  }
  let withBio = 0;
  for (const p of poets) {
    // The expansion brings no biographies, and a same-named older poet's bio would be
    // the wrong person: the panel shows 「暂无小传」 instead.
    if (p.fromExpansion) continue;
    if (p.flags & POET_FLAG.ANONYMOUS) continue;
    for (const src of bioPriority(p.dynasty)) {
      const text = bioMaps[src].get(p.name);
      if (text) {
        p.bio = text;
        p.flags |= POET_FLAG.HAS_BIO;
        withBio++;
        break;
      }
    }
  }

  // Aliases: curated first, then strict extraction from the bio.
  // Names can repeat across dynasties now, so keep the first (the pre-existing poet).
  let extracted = 0;
  const byPoetName = new Map();
  for (const p of poets) if (!byPoetName.has(p.name)) byPoetName.set(p.name, p);
  for (const [name, list] of Object.entries(CURATED_ALIASES)) {
    const p = byPoetName.get(name);
    if (!p) continue;
    for (const a of list) if (a !== p.name) p.aliases.add(a);
  }
  for (const p of poets) {
    for (const a of extractAliases(p.bio)) {
      if (a !== p.name && !p.aliases.has(a)) {
        p.aliases.add(a);
        extracted++;
      }
    }
  }

  log(`aggregate: ${poets.length} poets, ${withBio} with bio, ${poets.filter((p) => p.famous).length} famous, ${extracted} extracted aliases`);
  return poets;
}
