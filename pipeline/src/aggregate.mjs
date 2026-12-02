// Groups poems into poets, assigns ids/flags/order, attaches bios and aliases.
import { constants, layout } from './contracts.mjs';
import { t2s } from './t2s.mjs';
import { SELECTED_TAGS } from './normalize.mjs';
import { CURATED_ALIASES, extractAliases } from './aliases.mjs';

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

export function aggregate(poems, bioSources, { log = console.log } = {}) {
  const byName = new Map();
  for (const p of poems) {
    let g = byName.get(p.author);
    if (!g) byName.set(p.author, (g = []));
    g.push(p);
  }

  const poets = [];
  const usedHashes = new Map();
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
    let key = name;
    let hash = fnv1a32(key);
    for (let salt = 1; usedHashes.has(hash); salt++) {
      key = `${name}#${salt}`;
      hash = fnv1a32(key);
    }
    usedHashes.set(hash, name);

    const famous = list.some((p) => p.tags.some((t) => SELECTED_TAGS.includes(t)));
    let flags = 0;
    if (famous) flags |= POET_FLAG.FAMOUS | POET_FLAG.IN_SELECTED;
    if (ANONYMOUS.has(name)) flags |= POET_FLAG.ANONYMOUS;

    const poetPoems = list.map((p, i) => {
      let fl = 0;
      if (p.tags.includes('唐诗三百首')) fl |= POEM_FLAG.TANG300;
      if (p.tags.includes('宋词三百首')) fl |= POEM_FLAG.SONG300;
      if (famous) fl |= POEM_FLAG.BY_FAMOUS;
      return { ...p, index: i, flags: fl, selected: p.tags.some((t) => SELECTED_TAGS.includes(t)) };
    });

    poets.push({ name, key, hash, hashOverridden: key !== name, dynasty, flags, famous, poems: poetPoems, bio: '', aliases: new Set() });
  }

  poets.sort((a, b) => b.poems.length - a.poems.length || a.dynasty - b.dynasty || cmp(a.name, b.name));
  poets.forEach((p, i) => (p.index = i));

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
  let extracted = 0;
  const byPoetName = new Map(poets.map((p) => [p.name, p]));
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
