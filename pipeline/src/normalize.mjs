// Reads the raw collections into one ordered list of normalised poems (simplified Chinese).
// Order defines poemIndex: collection order, then numeric file order, then record order.
import { readFile, readdir } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { constants } from './contracts.mjs';
import { t2s } from './t2s.mjs';
import { classifyForm, cipaiName } from './classify.mjs';

const { GENRE, FORM } = constants;
const D = Object.fromEntries(constants.DYNASTIES.map((d) => [d.slug, d.code]));

export const SELECTED_TAGS = ['唐诗三百首', '宋词三百首', '古诗三百首', '小学古诗', '初中古诗', '高中古诗'];

const fileNumber = (name) => {
  const m = name.match(/\.(\d+)\.json$|-(\d+)-juan\.json$/);
  if (m) return Number(m[1] ?? m[2]);
  return Number.MAX_SAFE_INTEGER;
};

async function listJson(dir, re) {
  const names = (await readdir(dir)).filter((n) => re.test(n));
  return names.sort((a, b) => fileNumber(a) - fileNumber(b) || (a < b ? -1 : a > b ? 1 : 0));
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

const clean = (s) => t2s(String(s ?? '').trim());
const cleanLines = (arr) => (Array.isArray(arr) ? arr : []).map((p) => clean(p)).filter(Boolean);

function makePoem({ collection, dynasty, genre, author, title, rhythmic, paragraphs, prologue, tags, batch }) {
  const p = cleanLines(paragraphs);
  if (p.length === 0) return null;
  const tagList = (tags || []).map((t) => clean(t));
  const cipai = genre === GENRE.CI ? cipaiName(clean(rhythmic || title)) : '';
  const poem = {
    collection,
    dynasty,
    genre,
    author: clean(author) || '佚名',
    title: clean(title) || (genre === GENRE.CI ? clean(rhythmic) || cipai : '') || '无题',
    cipai,
    paragraphs: p,
    prologue: clean(prologue),
    form: genre === GENRE.SHI ? classifyForm(p) : FORM.NONE,
    tags: tagList,
    batch: batch ? 1 : 0,
  };
  return poem;
}

const COLLECTIONS = [
  {
    name: '全唐诗',
    async load(raw, push) {
      for (const which of ['tang', 'song']) {
        const dir = join(raw, '全唐诗');
        for (const f of await listJson(dir, new RegExp(`^poet\\.${which}\\.\\d+\\.json$`))) {
          for (const r of await readJson(join(dir, f))) {
            push({ collection: '全唐诗', dynasty: D[which], genre: GENRE.SHI, author: r.author, title: r.title, paragraphs: r.paragraphs, tags: r.tags });
          }
        }
      }
    },
  },
  {
    name: '宋词',
    async load(raw, push) {
      const dir = join(raw, '宋词');
      for (const f of await listJson(dir, /^ci\.song\..+\.json$/)) {
        for (const r of await readJson(join(dir, f))) {
          push({ collection: '宋词', dynasty: D.song, genre: GENRE.CI, author: r.author, rhythmic: r.rhythmic, paragraphs: r.paragraphs, prologue: r.prologue, tags: r.tags });
        }
      }
    },
  },
  {
    name: '五代诗词',
    async load(raw, push) {
      const hj = join(raw, '五代诗词', 'huajianji');
      for (const f of await listJson(hj, /^huajianji-(\d+|x)-juan\.json$/)) {
        for (const r of await readJson(join(hj, f))) {
          push({ collection: '五代诗词', dynasty: D.wudai, genre: GENRE.CI, author: r.author, title: r.title, rhythmic: r.rhythmic, paragraphs: r.paragraphs });
        }
      }
      for (const r of await readJson(join(raw, '五代诗词', 'nantang', 'poetrys.json'))) {
        push({ collection: '五代诗词', dynasty: D.wudai, genre: GENRE.CI, author: r.author, title: r.title, rhythmic: r.rhythmic, paragraphs: r.paragraphs });
      }
    },
  },
  {
    name: '元曲',
    async load(raw, push) {
      for (const r of await readJson(join(raw, '元曲', 'yuanqu.json'))) {
        push({ collection: '元曲', dynasty: D.yuan, genre: GENRE.QU, author: r.author, title: r.title, paragraphs: r.paragraphs });
      }
    },
  },
  {
    name: '诗经',
    async load(raw, push) {
      for (const r of await readJson(join(raw, '诗经', 'shijing.json'))) {
        const title = [r.chapter, r.section, r.title].filter(Boolean).join('·');
        push({ collection: '诗经', dynasty: D.xianqin, genre: GENRE.SHIJING, author: '佚名', title, paragraphs: r.content });
      }
    },
  },
  {
    name: '楚辞',
    async load(raw, push) {
      for (const r of await readJson(join(raw, '楚辞', 'chuci.json'))) {
        push({ collection: '楚辞', dynasty: D.xianqin, genre: GENRE.CHUCI, author: r.author, title: r.title, paragraphs: r.content });
      }
    },
  },
  {
    name: '曹操诗集',
    async load(raw, push) {
      for (const r of await readJson(join(raw, '曹操诗集', 'caocao.json'))) {
        push({ collection: '曹操诗集', dynasty: D.hanwei, genre: GENRE.SHI, author: '曹操', title: r.title, paragraphs: r.paragraphs });
      }
    },
  },
  {
    name: '纳兰性德',
    async load(raw, push) {
      for (const r of await readJson(join(raw, '纳兰性德', '纳兰性德诗集.json'))) {
        push({ collection: '纳兰性德', dynasty: D.qing, genre: GENRE.CI, author: r.author, title: r.title, rhythmic: r.title, paragraphs: r.para });
      }
    },
  },
  {
    // Stage A output (`npm run werneror`): cleaned, deduped and alias-merged poems from
    // Werneror/Poetry, appended after the eight original collections so that every
    // existing poem keeps its poemIndex.
    name: 'Werneror',
    async load(raw, push, ctx) {
      const path = ctx.wernerorPath;
      if (!path) throw new Error('expansion data missing: run `npm run werneror` before `npm run build:data`');
      const rl = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
      let rows = 0;
      for await (const line of rl) {
        if (!line.trim()) continue;
        const r = JSON.parse(line);
        const dynasty = D[r.dynasty];
        if (dynasty === undefined) throw new Error(`werneror: unknown dynasty "${r.dynasty}"`);
        push({ collection: 'Werneror', dynasty, genre: r.genre, author: r.author, title: r.title, rhythmic: r.cipai, paragraphs: r.paragraphs, batch: 1 });
        rows++;
      }
      ctx.log(`normalize: Werneror ${rows} rows`);
    },
  },
];

export const COLLECTION_ORDER = COLLECTIONS.map((c) => c.name);

export async function normalize(rawDir, { log = console.log, wernerorPath = null } = {}) {
  const poems = [];
  let dropped = 0;
  const ctx = { wernerorPath, log };
  for (const c of COLLECTIONS) {
    const before = poems.length;
    await c.load(rawDir, (rec) => {
      const p = makePoem(rec);
      if (p) poems.push(p);
      else dropped++;
    }, ctx);
    if (c.name !== 'Werneror') log(`normalize: ${c.name} ${poems.length - before}`);
  }
  log(`normalize: ${poems.length} poems, ${dropped} dropped (empty text)`);
  return poems;
}

export async function loadBioSources(rawDir) {
  const read = (p) => readJson(join(rawDir, ...p.split('/')));
  return {
    tang: (await read('全唐诗/authors.tang.json')).map((a) => ({ name: a.name, text: a.desc })),
    song: (await read('全唐诗/authors.song.json')).map((a) => ({ name: a.name, text: a.desc })),
    ci: (await read('宋词/author.song.json')).map((a) => ({ name: a.name, text: (a.description || a.short_description || '').replace(/^-+/, '') })),
    nantang: (await read('五代诗词/nantang/authors.json')).map((a) => ({ name: a.name, text: a.desc })),
  };
}
