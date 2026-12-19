// Poet sheet enhancements: search, form/theme/signature-char filtering, expand/collapse toggle, and 100-item click-to-load paging.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const C = require(join(MP, 'shared/constants.js'));
const F = require(join(MP, 'components/poet-sheet/filter.js'));

const makePoem = (i, title, lines, form = C.FORM.WUJUE, genre = C.GENRE.SHI) => ({
  i,
  t: title,
  g: genre,
  f: genre === C.GENRE.SHI ? form : C.FORM.NONE,
  fl: 0,
  p: lines,
  pr: '',
});

test('filter helpers: collectForms, collectThemes, and combined filtering', () => {
  const poems = [
    makePoem(0, '静夜思', ['床前明月光，疑是地上霜。'], C.FORM.WUJUE),
    makePoem(1, '送友人', ['青山横北郭，白水绕东城。'], C.FORM.WULV),
    makePoem(2, '望庐山瀑布', ['日照香炉生紫烟，遥看瀑布挂前川。'], C.FORM.QIJUE),
    makePoem(3, '水调歌头', ['明月几时有，把酒问青天。'], C.FORM.NONE, C.GENRE.CI),
  ];

  const forms = F.collectForms(poems);
  assert.deepEqual(forms.map((x) => x.id).sort(), ['七言绝句', '五言律诗', '五言绝句', '词']);

  const fakeCols = {
    sets: [
      { id: 'primary', kind: 'select', name: '小学必背' },
      { id: 'farewell', kind: 'theme', name: '送别' },
      { id: 'midautumn', kind: 'festival', name: '中秋' },
    ],
    members: (id) => ({ flags: id === 'farewell' || id === 'midautumn' ? [1] : [0] }),
    filterPoems: (id, _poet, list) => {
      if (id === 'farewell') return { list: list.filter((p) => p.i === 1) };
      if (id === 'midautumn') return { list: list.filter((p) => p.i === 0 || p.i === 3) };
      return null;
    },
  };
  const themes = F.collectThemes(fakeCols, 0, poems);
  assert.deepEqual(themes.chips.map((x) => [x.id, x.count]), [['midautumn', 2], ['farewell', 1]]);

  assert.deepEqual(F.filterPoetPoems(poems, { query: '明月' }).map((p) => p.i), [0, 3]);
  assert.deepEqual(F.filterPoetPoems(poems, { form: '五言绝句' }).map((p) => p.i), [0]);
  assert.deepEqual(F.filterPoetPoems(poems, { theme: 'midautumn', themeIds: themes.idSets.get('midautumn') }).map((p) => p.i), [0, 3]);
  assert.deepEqual(F.filterPoetPoems(poems, { char: '山' }).map((p) => p.i), [1, 2]);
  // Combined: theme + char + form
  assert.deepEqual(
    F.filterPoetPoems(poems, { theme: 'midautumn', themeIds: themes.idSets.get('midautumn'), char: '月', form: '词' }).map((p) => p.i),
    [3]
  );
});

test('poet sheet component: expand toggle, 100-item click paging, and interactive filters', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-sheet-enh-'));
  const stub = (rel, exports) => {
    const path = require.resolve(join(MP, rel));
    const saved = require.cache[path];
    require.cache[path] = { id: path, filename: path, loaded: true, exports };
    return () => (require.cache[path] = saved);
  };
  const poems = Array.from({ length: 240 }, (_, i) =>
    makePoem(
      i,
      i === 5 ? '送别明月' : `诗题${i}`,
      [i % 2 === 0 ? '床前明月光，' : '青山横北郭，'],
      i % 3 === 0 ? C.FORM.WUJUE : C.FORM.QILV
    )
  );
  const fakeCols = {
    sets: [{ id: 'farewell', kind: 'theme', name: '送别' }],
    members: () => ({ flags: [1] }),
    filterPoems: (id, _poet, list) => (id === 'farewell' ? { list: list.filter((p) => p.i === 5 || p.i === 6) } : null),
  };
  const fakeStars = {
    count: 1,
    poemCounts: new Uint32Array([240]),
    dynasty: new Uint8Array([2]),
    flags: new Uint8Array([0]),
    nameAt: () => '李白',
    poetIdAt: () => 'libai',
  };
  const undo = [
    stub('data/index.js', { getStars: () => fakeStars, getBios: async () => ({ bioAt: () => '' }) }),
    stub('services/collections.js', { loadCollections: async () => fakeCols }),
    stub('services/offlineStore.js', { getOfflineStore: () => ({ getPoetPoems: async () => ({ poems, source: 'pack', complete: true }) }) }),
    stub('services/poetFacts.js', { peekFacts: () => ({ get: () => ({ genre: null, chars: ['月', '山'], ident: '' }) }), loadFacts: async () => null }),
    stub('services/relations.js', { peekRelations: () => ({ neighbors: () => [] }), loadRelations: async () => null, relationsLoadError: () => null }),
  ];
  try {
    const rt = installRuntime(createWxMock({ userDataPath: dir }));
    const sheet = rt.loadComponent(join(MP, 'components/poet-sheet/index.js'));
    sheet.attach();
    sheet.setProp('poetIndex', 0);
    await new Promise((r) => setTimeout(r, 30));

    // 1. Default 100 items, click loadMore adds 100 at a time until exhausted.
    assert.equal(sheet.data.poems.length, 100);
    assert.equal(sheet.data.hasMore, true);
    assert.equal(sheet.data.remaining, 140);
    sheet.loadMore();
    assert.equal(sheet.data.poems.length, 200);
    assert.equal(sheet.data.remaining, 40);
    sheet.loadMore();
    assert.equal(sheet.data.poems.length, 240);
    assert.equal(sheet.data.hasMore, false);
    assert.equal(sheet.data.remaining, 0);

    // 2. Top-left expand/collapse toggle switches between tier 2 and DEFAULT_TIER (1).
    assert.equal(sheet.data.tier, 1);
    sheet.toggleExpand();
    assert.equal(sheet.data.tier, 2);
    sheet.toggleExpand();
    assert.equal(sheet.data.tier, 1);

    // 3. Signature char click filters poems and toggles off on second click.
    sheet.tapChar({ currentTarget: { dataset: { ch: '山' } } });
    assert.equal(sheet.data.charFilter, '山');
    assert.equal(sheet.data.shown, 120);
    assert.equal(sheet.data.poems.length, 100);
    sheet.tapChar({ currentTarget: { dataset: { ch: '山' } } });
    assert.equal(sheet.data.charFilter, '');
    assert.equal(sheet.data.shown, 240);

    // 4. Search + theme + form filters combine and reset cleanly.
    sheet.tapTheme({ currentTarget: { dataset: { id: 'farewell' } } });
    assert.equal(sheet.data.shown, 2);
    sheet.onSearchInput({ detail: { value: '明月' } });
    assert.equal(sheet.data.shown, 2);
    sheet.tapForm({ currentTarget: { dataset: { id: '七言律诗' } } });
    assert.equal(sheet.data.shown, 1);
    assert.equal(sheet.data.poems[0].i, 5);
    sheet.clearFilters();
    assert.equal(sheet.data.shown, 240);
    assert.equal(sheet.data.hasFilter, false);
  } finally {
    undo.forEach((u) => u());
    rmSync(dir, { recursive: true, force: true });
  }
});

test('poet sheet WXML has resize button, clickable signature chars, filters, and click-to-load button (no auto scroll-to-lower)', () => {
  const wxml = readFileSync(join(MP, 'components/poet-sheet/index.wxml'), 'utf8');
  assert.match(wxml, /class="resize-btn"[\s\S]*?bindtap="toggleExpand"/);
  assert.match(wxml, /bindtap="tapChar"/);
  assert.match(wxml, /bindinput="onSearchInput"/);
  assert.match(wxml, /bindtap="tapTheme"/);
  assert.match(wxml, /bindtap="tapForm"/);
  assert.match(wxml, /class="more-btn"[\s\S]*?bindtap="loadMore"/);
  assert.ok(!wxml.includes('bindscrolltolower="loadMore"'), 'loading more is click-driven, not scroll-driven');
});
