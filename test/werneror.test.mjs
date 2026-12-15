// Stage A rules for the Werneror/Poetry import: CSV shape, bucket whitelist, cleaning,
// alias merge and dedupe. These are pure functions, so no network and no built data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  buildExistingIndex,
  bodyKey,
  expand,
  findAliases,
  hanLength,
  hasGarbled,
  isDirtyName,
  parseCsv,
  repairName,
  splitParagraphs,
} from '../pipeline/src/sources/werneror.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const lock = JSON.parse(readFileSync(join(ROOT, 'pipeline', 'source.werneror.json'), 'utf8'));

// `dynasty` is the code our corpus uses; 2 = 唐, 4 = 宋, 5 = 元.
const poem = (author, paragraphs, dynasty = 2) => ({ author, paragraphs, dynasty });

test('csv: header, quoted commas, CRLF and a trailing newline', () => {
  const text = '﻿"题目","朝代","作者","内容"\r\n"国人谚","辽","无名氏","五个翁翁四百岁，南面北面顿瞌睡。"\r\n';
  const rows = parseCsv(text);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    title: '国人谚',
    dynasty: '辽',
    author: '无名氏',
    body: '五个翁翁四百岁，南面北面顿瞌睡。',
  });
});

test('csv: commas, embedded newlines and "" quotes inside a quoted field', () => {
  const text = ['"题目","朝代","作者","内容"', '"序","明","张三","第一句，有逗号。', '第二段。"', '"题""引""","明","李四","短句。"'].join('\r\n');
  const rows = parseCsv(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].body, '第一句，有逗号。\n第二段。');
  assert.equal(rows[0].title, '序');
  assert.equal(rows[1].title, '题"引"');
});

test('csv: short rows and blank lines are skipped', () => {
  const rows = parseCsv('"题目","朝代","作者","内容"\r\n\r\n"只有题目"\r\n');
  assert.deepEqual(rows, []);
});

test('buckets: only pre-1912 dynasties are taken', () => {
  const buckets = Object.keys(lock.buckets);
  for (const banned of ['当代', '近现代', '清末民国初', '近现代末当代初', '民国末当代初', '清末近现代初', '先秦']) {
    assert.ok(!buckets.includes(banned), `${banned} must not be taken`);
  }
  for (const wanted of ['明_1', '明_2', '明_3', '明_4', '清_1', '清_2', '元', '金', '辽', '汉', '魏晋', '南北朝', '隋']) {
    assert.ok(buckets.includes(wanted), `${wanted} must be taken`);
  }
  // Every bucket declares a target dynasty, and no bucket is left unmapped.
  for (const [bucket, slug] of Object.entries(lock.buckets)) {
    assert.match(slug, /^(hanwei|song|yuan|ming|qing)$/, `${bucket} -> ${slug}`);
  }
});

test('dynasty mapping: 金/辽 fold into 宋, 汉魏六朝隋 into 汉魏, 明 is its own slug', () => {
  assert.equal(lock.buckets['辽'], 'song');
  assert.equal(lock.buckets['金'], 'song');
  assert.equal(lock.buckets['金末元初'], 'song');
  assert.equal(lock.buckets['汉'], 'hanwei');
  assert.equal(lock.buckets['魏晋'], 'hanwei');
  assert.equal(lock.buckets['南北朝'], 'hanwei');
  assert.equal(lock.buckets['隋'], 'hanwei');
  assert.equal(lock.buckets['明_3'], 'ming');
  assert.equal(lock.buckets['元末明初'], 'ming');
  assert.equal(lock.buckets['明末清初'], 'qing');
});

test('paragraphs: 诗 keeps couplets, 词 and 曲 break at every 句', () => {
  assert.deepEqual(splitParagraphs('秦川雄帝宅，函谷壮皇居。绮殿千寻起，离宫百雉余。'), [
    '秦川雄帝宅，函谷壮皇居。',
    '绮殿千寻起，离宫百雉余。',
  ]);
  assert.deepEqual(splitParagraphs('一曲新词酒一杯，去年天气旧亭台。夕阳西下几时回？', { lyrics: true }), [
    '一曲新词酒一杯，',
    '去年天气旧亭台。',
    '夕阳西下几时回？',
  ]);
  assert.deepEqual(splitParagraphs('第一段。\n第二段。'), ['第一段。', '第二段。']);
});

test('body key ignores punctuation and whitespace but not wording', () => {
  assert.equal(bodyKey(['床前明月光，', '疑是地上霜。']), bodyKey(['床前明月光 疑是地上霜']));
  assert.notEqual(bodyKey(['床前明月光，疑是地上霜。']), bodyKey(['床前明月光，疑是地下霜。']));
});

test('garbled: ? and □ and private-use characters are rejected, full-width ？ is not', () => {
  assert.ok(hasGarbled('春眠不觉?晓'));
  assert.ok(hasGarbled('春眠□觉晓'));
  assert.ok(hasGarbled('春眠\uE123觉晓'));
  assert.ok(hasGarbled('人间白马u，微君能引重'), 'a stray latin letter is a lost glyph too');
  assert.ok(!hasGarbled('春眠不觉晓，处处闻啼鸟？'));
});

test('dirty names: brackets, digits, placeholders, 某氏', () => {
  for (const bad of ['张泌（佖', '成氏（朝鲜人', '李岑1', '赵?', '王氏某氏', '', '   ']) {
    assert.ok(isDirtyName(bad), bad);
  }
  for (const ok of ['王维', '无名氏', '耶律洪基', '杨维桢']) {
    assert.ok(!isDirtyName(ok), ok);
  }
});

test('hanLength counts only Han characters', () => {
  assert.equal(hanLength('春眠不觉晓，'), 5);
  assert.equal(hanLength('abc春1眠'), 2);
});

test('repair: a 字 in an unclosed bracket is dropped, the name itself is kept', () => {
  assert.equal(repairName('王佐（汝学'), '王佐');
  assert.equal(repairName('李贤（原德'), '李贤');
  assert.equal(repairName('石抹世绩（一首'), '石抹世绩');
  assert.equal(repairName('王维'), '王维');
  assert.ok(isDirtyName(repairName('释今■（艹黾')), 'the missing glyph is still fatal');

  const existing = existingOf([]);
  const records = [
    { bucket: '明_1', dynasty: 'ming', title: '题壁', author: '王佐（汝学', body: '水落滩声急，天寒雁影孤。' },
    { bucket: '明_1', dynasty: 'ming', title: '佚字', author: '李?媖', body: '一片花飞减却春，风飘万点正愁人。' },
  ];
  const { poems, stats } = expand({ records, existing });
  assert.equal(poems.length, 1);
  assert.equal(poems[0].author, '王佐');
  assert.deepEqual(stats.repairedNames, [{ from: '王佐（汝学', to: '王佐', rows: 1 }]);
  assert.equal(stats.dropped['dirty-name'], 1);
});

const existingOf = (poems) => buildExistingIndex(poems);

test('dedupe: text already in the corpus is dropped, and a different author is flagged', () => {
  const existing = existingOf([
    poem('李白', ['床前明月光，', '疑是地上霜。']),
    poem('戴叔伦', ['苏溪亭上草漫漫，', '谁倚东风十二阑。']),
  ]);
  const records = [
    { bucket: '明_1', dynasty: 'ming', title: '静夜思', author: '李白', body: '床前明月光，疑是地上霜。' },
    { bucket: '明_1', dynasty: 'ming', title: '苏溪亭', author: '汪广洋', body: '苏溪亭上草漫漫，谁倚东风十二阑。' },
    { bucket: '明_1', dynasty: 'ming', title: '新题', author: '汪广洋', body: '一片孤城万仞山，春风不度玉门关。' },
  ];
  const { poems, stats } = expand({ records, existing });
  assert.equal(poems.length, 1);
  assert.equal(poems[0].title, '新题');
  assert.equal(stats.dropped['duplicate-existing'], 1);
  assert.equal(stats.dropped['attribution-conflict'], 1);
  assert.equal(stats.attributionConflicts[0].existingAuthor, '戴叔伦');
});

test('alias: an author whose poems mostly match an existing poet is that poet', () => {
  const existing = existingOf([
    poem('宋太宗', ['一阳初动处，', '万物未生时。']),
    poem('宋太宗', ['春色满园关不住，', '一枝红杏出墙来。']),
    poem('王禹偁', ['何事文星与酒星，', '一时钟在一人形。']),
  ]);
  const candidates = new Map([
    ['赵炅', [bodyKey(['一阳初动处，', '万物未生时。']), bodyKey(['春色满园关不住，', '一枝红杏出墙来。']), bodyKey(['新句']) ]],
  ]);
  const aliases = findAliases(candidates, existing);
  assert.deepEqual(aliases.get('赵炅'), { to: '宋太宗', matched: 2, total: 3 });
});

test('alias: a single coincidental match is not enough', () => {
  const existing = existingOf([poem('宋太宗', ['一阳初动处，', '万物未生时。'])]);
  const candidates = new Map([
    ['某甲', [bodyKey(['一阳初动处，', '万物未生时。'])]],
    ['某乙', [bodyKey(['一句']), bodyKey(['两句']), bodyKey(['三句'])]],
  ]);
  const aliases = findAliases(candidates, existing);
  assert.equal(aliases.size, 0);
});

test('increments: an existing poet only gains 词, and 元/金 poems', () => {
  const existing = existingOf([poem('纳兰性德', ['人生若只如初见，', '何事秋风悲画扇。'], 6)]);
  const cipais = new Set(['水调歌头']);
  const records = [
    { bucket: '清_1', dynasty: 'qing', title: '清诗', author: '纳兰性德', body: '山一程，水一程，身向榆关那畔行。' },
    { bucket: '清_1', dynasty: 'qing', title: '水调歌头·明月几时有', author: '纳兰性德', body: '明月几时有，把酒问青天。' },
  ];
  const { poems, stats } = expand({ records, existing, cipais });
  assert.equal(stats.dropped['increment-skipped'], 1, 'the 清 诗 is an increment we do not take yet');
  assert.deepEqual(poems.map((p) => p.bucket), ['清_1']);
  assert.equal(stats.incrementPoems, 1);
  const ci = poems[0];
  assert.equal(ci.genre, 2);
  assert.equal(ci.cipai, '水调歌头');
  assert.equal(ci.paragraphs.length, 2);
});

test('identity: 王翰 唐/明 splits, 方回 宋末元初 does not', () => {
  const existing = existingOf([
    poem('王翰', ['葡萄美酒夜光杯，', '欲饮琵琶马上催。'], 2),
    poem('方回', ['一重山尽一重溪，', '万壑千岩独杖藜。'], 4),
  ]);
  const records = [
    { bucket: '明_1', dynasty: 'ming', title: '明诗', author: '王翰', body: '谁念西风独自凉，萧萧黄叶闭疏窗。' },
    { bucket: '宋末元初', dynasty: 'yuan', title: '元诗', author: '方回', body: '半生落魄已成翁，独立书斋啸晚风。' },
  ];
  const { poems, stats } = expand({ records, existing });
  assert.equal(stats.newPoets, 1, '王翰 in the 明 bucket is a second person');
  assert.equal(stats.incrementPoems, 1, '方回 宋末元初 stays with the 宋 方回 we already have');
  assert.deepEqual(poems.map((p) => `${p.author}/${p.dynasty}`), ['王翰/ming', '方回/yuan']);
});

test('new poets: short poems, doubles inside the source, and anonymous groups', () => {
  const existing = existingOf([poem('李白', ['床前明月光，', '疑是地上霜。'])]);
  const records = [
    { bucket: '明_1', dynasty: 'ming', title: '短', author: '王世贞', body: '一二三。' },
    { bucket: '明_1', dynasty: 'ming', title: '重复', author: '王世贞', body: '海上生明月，天涯共此时。' },
    { bucket: '明_1', dynasty: 'ming', title: '重复', author: '王世贞', body: '海上生明月，天涯共此时。' },
    { bucket: '明_1', dynasty: 'ming', title: '无名', author: '无名氏', body: '无名氏的一首诗，收在明代。' },
  ];
  const { poems, stats } = expand({ records, existing });
  assert.equal(stats.dropped['too-short'], 1);
  assert.equal(stats.dropped['duplicate-in-source'], 1);
  assert.equal(poems.length, 2);
  assert.equal(stats.newPoets, 1);
  assert.equal(stats.anonymousPoems, 1);
  assert.deepEqual([...new Set(poems.map((p) => p.dynasty))], ['ming']);
});

test('records keep the fields stage B needs', () => {
  const existing = existingOf([]);
  const records = [{ bucket: '清_1', dynasty: 'qing', title: '题壁', author: '屈大均', body: '岭外音书断，经冬复历春。近乡情更怯，不敢问来人。' }];
  const { poems } = expand({ records, existing });
  const [p] = poems;
  assert.equal(p.author, '屈大均');
  assert.equal(p.dynasty, 'qing');
  assert.equal(p.bucket, '清_1');
  assert.equal(p.genre, 1);
  assert.equal(p.form, 1, '五言绝句');
  assert.deepEqual(p.paragraphs, ['岭外音书断，经冬复历春。', '近乡情更怯，不敢问来人。']);
});
