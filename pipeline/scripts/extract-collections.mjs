// npm run collections:extract: rebuilds the three title+author inventories that come from the pinned chinese-poetry commit
// (MIT, same source as the corpus): 唐诗三百首, 宋词三百首, 千家诗. Output: pipeline/data/collections/{tang300,song300,qianjiashi}.json.
// Items are [title, author, firstClause]; the first clause only exists to tell apart poems that share a title or a 词牌.
// The 部编版 lists and 古诗十九首 are typed by hand (see the files themselves); 诗经 and 楚辞 are the corpus collections of the same name.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t2s } from '../src/t2s.mjs';

const PIPELINE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(PIPELINE, 'data', 'collections');
const lock = JSON.parse(await readFile(join(PIPELINE, 'source.lock.json'), 'utf8'));

async function get(path) {
  const res = await fetch(lock.rawBase + path.split('/').map(encodeURIComponent).join('/'));
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

const firstClause = (lines) => t2s(String(lines[0] || '')).split(/[，。！？；、,.!?;]/)[0].trim();
const author = (a) => t2s(String(a || '').replace(/^[（(][^）)]*[）)]/, '').trim());

function nested(doc) {
  const items = [];
  for (const section of doc.content) {
    for (const r of section.content) {
      items.push([t2s(r.chapter), author(r.author), firstClause(r.paragraphs)]);
    }
  }
  return items;
}

const meta = (id, name, source, items) => ({ id, name, source, count: items.length, items });
const upstream = (file) => ({ repo: lock.repo, commit: lock.commit, license: lock.license, file });

await mkdir(OUT, { recursive: true });
const write = (name, doc) => writeFile(join(OUT, name), JSON.stringify(doc, null, 0).replace(/\],\[/g, '],\n[') + '\n');

await write('tang300.json', meta('tang300', '唐诗三百首', { ...upstream('蒙学/tangshisanbaishou.json'), note: '蘅塘退士编；上游收 320 首（含补遗）' }, nested(await get('蒙学/tangshisanbaishou.json'))));
await write('qianjiashi.json', meta('qianjiashi', '千家诗', { ...upstream('蒙学/qianjiashi.json'), note: '谢枋得、王相编' }, nested(await get('蒙学/qianjiashi.json'))));
const ci = await get('宋词/宋词三百首.json');
await write('song300.json', meta('song300', '宋词三百首', { ...upstream('宋词/宋词三百首.json'), note: '朱祖谋编；上游收 280 首' }, ci.map((r) => [t2s(r.rhythmic), author(r.author), firstClause(r.paragraphs)])));
console.log('collections: wrote tang300, qianjiashi, song300 to', OUT);
