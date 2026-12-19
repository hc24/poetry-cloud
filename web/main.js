// 诗云宇宙 H5：把小程序里的渲染引擎、数据解码器、搜索、朝代视图与选本逻辑直接跑在浏览器里。
// 站点和数据同源发布（GitHub Pages 项目站点的 URL 带 /<repo>/ 子路径），所以所有地址都相对
// index.html 计算，绝不写死 /poetry/。

const { createEngine } = require('../miniprogram/engine/index');
const { renderAtlas } = require('../miniprogram/shared/cloudAtlas');
const { CLOUD_CHARS } = require('../miniprogram/shared/cloud-chars');
const loader = require('../miniprogram/data/loader');
const fzstd = require('../miniprogram/vendor/fzstd');
const C = require('../miniprogram/shared/constants');
const F = require('../miniprogram/shared/formats');
const sel = require('../miniprogram/shared/dynastySelect');
const { formatInt } = require('../miniprogram/shared/countup');
const { createSearch } = require('../miniprogram/services/search');
const { getView } = require('../miniprogram/services/viewLayout');
const collectionsLib = require('../miniprogram/pkg-data/collections-lib');
const { buildFishIndex, pickLines, highlightParts } = require('../miniprogram/pkg-data/fishing');
const dataIndex = require('./shims/data-index');

const BASE = new URL(`poetry/v${C.DATA_VERSION}/`, document.baseURI).href;
const HOME = { target: [0, -6, 0], distance: 250 };
const HINT_MAP = '拖拽旋转 · 滚轮缩放 · 点星读诗 · <kbd>C</kbd> 诗云';
const HINT_CLOUD = '轻点一个字，从云里捞一句诗 · <kbd>C</kbd> 归位';
const DATE_KEY = new Date().toLocaleDateString('en-CA'); // 本地日期 2026-12-15

const $ = (id) => document.getElementById(id);
const CHARS = Array.from(CLOUD_CHARS);
const PICK_CHIPS = ['tang300', 'song300', 'qianjiashi'];

const app = {
  manifest: null,
  stars: null,
  bios: null,
  meta: null,
  pack: null,
  selectedHead: null,
  selectedCatalog: null,
  search: null,
  collections: null,
  engine: null,
  stats: null,
  filterMask: sel.ALL_MASK,
  collection: null,
  cloud: false,
  poetIndex: -1,
  focusPoem: -1,
  poems: null,
  showAll: false,
  loadToken: 0,
  labelCandidates: [],
  fishIndex: null,
  fishTaps: new Map(),
};

/* ---------- helpers ---------- */

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

const nextFrame = () =>
  new Promise((r) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      r();
    };
    requestAnimationFrame(finish);
    setTimeout(finish, 60);
  });

function setLoadingText(text) {
  $('loading-text').textContent = text;
}

async function fetchBytes(path) {
  const res = await fetch(new URL(path, BASE).href);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/* ---------- data ---------- */

async function loadData() {
  setLoadingText('正在读取数据清单…');
  const manifestRes = await fetch(new URL('manifest.json', BASE).href, { cache: 'no-cache' });
  if (!manifestRes.ok) throw new Error(`manifest.json: HTTP ${manifestRes.status}`);
  const manifest = await manifestRes.json();
  if (manifest.dataVersion !== C.DATA_VERSION) {
    throw new Error(`数据版本 v${manifest.dataVersion} 与页面 v${C.DATA_VERSION} 不一致，请重新构建`);
  }

  setLoadingText(`正在点亮 ${formatInt(manifest.totals.poets)} 颗星…`);
  const [starsZ, biosZ, metaZ, pack] = await Promise.all([
    fetchBytes(manifest.embedded.stars.path),
    fetchBytes(manifest.embedded.bios.path),
    fetchBytes(manifest.embedded.searchMeta.path),
    fetchBytes(manifest.embedded.famousSelected.path),
  ]);

  setLoadingText('正在展开星图…');
  await nextFrame();
  const stars = loader.parseStars(fzstd.decompress(starsZ));
  const bios = loader.parseBios(fzstd.decompress(biosZ));
  const meta = loader.parseSearchMeta(fzstd.decompress(metaZ));
  return { manifest, stars, bios, meta, pack };
}

function setupSearch() {
  const head = loader.decodePackHead(app.pack);
  const catalogBytes = app.pack.subarray(head.catalogOffset, head.catalogOffset + head.catalogBytes);
  app.selectedHead = head;
  app.selectedCatalog = loader.decodeCatalog(fzstd.decompress(catalogBytes));
  app.search = createSearch({
    stars: app.stars,
    meta: app.meta,
    getCatalogs: async () => [{ packId: 'famous-selected', catalog: app.selectedCatalog }],
    releaseCatalogs() {},
    readyDynastyMask: () => C.ALL_DYNASTY_MASK,
  });
}

/* ---------- engine ---------- */

function createGalaxy(canvas) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
  if (!gl) throw new Error('这个浏览器没有可用的 WebGL');

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const size = () => {
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
  };
  size();

  const engine = createEngine(
    {
      gl,
      requestAnimationFrame: (cb) => requestAnimationFrame(cb),
      cancelAnimationFrame: (id) => cancelAnimationFrame(id),
      now: () => performance.now(),
    },
    { width: window.innerWidth, height: window.innerHeight, pixelRatio: dpr, stars: app.stars }
  );
  app.engine = engine;

  window.addEventListener('resize', () => {
    size();
    engine.resize(window.innerWidth, window.innerHeight, dpr);
  });

  const atlas = renderAtlas((w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }), CLOUD_CHARS);
  if (atlas) engine.setCloudAtlas(atlas);

  bindPointer(canvas);
  return engine;
}

function bindPointer(canvas) {
  const pointers = new Map();
  const list = () => Array.from(pointers, ([id, p]) => ({ id, x: p.x, y: p.y }));

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    app.engine.handleTouch('start', list());
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    app.engine.handleTouch('move', list());
  });
  const up = (phase) => (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    app.engine.handleTouch(phase, list());
  };
  canvas.addEventListener('pointerup', up('end'));
  canvas.addEventListener('pointercancel', up('cancel'));
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const cam = app.engine.getCamera();
      app.engine.setCamera({ distance: Math.min(900, Math.max(25, cam.distance * Math.exp(e.deltaY * 0.0012))) });
    },
    { passive: false }
  );
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
}

/* ---------- counters, strip, labels ---------- */

function updateStats() {
  const stars = app.stars;
  let text;
  if (app.collection) {
    const t = app.collections.totals(app.collection.id, sel.ALL_MASK);
    text = `${app.collection.name} · ${formatInt(t.poets)} 位诗人 · ${formatInt(t.poems)} 首`;
  } else if (!sel.isAll(app.filterMask)) {
    const t = sel.totalsOf(app.filterMask, app.stats);
    text = `${sel.summaryOf(app.filterMask)} · ${formatInt(t.poets)} 位诗人 · ${formatInt(t.poems)} 首`;
  } else {
    text = `${formatInt(stars.count)} 位诗人 · ${formatInt(app.manifest.totals.poems)} 首 · 数据 v${C.DATA_VERSION}`;
  }
  $('stats').textContent = text;
}

function makeChip(label, on, onClick, opts = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'chip' + (on ? ' on' : '');
  if (opts.color) {
    const dot = document.createElement('i');
    dot.style.background = opts.color;
    b.appendChild(dot);
  }
  b.appendChild(document.createTextNode(label));
  if (opts.count) {
    const small = document.createElement('small');
    small.textContent = formatInt(opts.count);
    b.appendChild(small);
  }
  if (opts.title) b.title = opts.title;
  b.addEventListener('click', onClick);
  return b;
}

function renderStrip() {
  const strip = $('strip');
  strip.textContent = '';

  strip.appendChild(
    makeChip('全部', !app.collection && sel.isAll(app.filterMask), () => {
      clearCollection();
      applyMask(sel.ALL_MASK);
    }, { title: '三千年全部诗人' })
  );

  if (app.collections) {
    const picks = app.collections.sets.filter((s) => s.kind === 'select' && (s.quick || PICK_CHIPS.includes(s.id))).slice(0, 6);
    for (const s of picks) {
      strip.appendChild(
        makeChip(s.name, !!app.collection && app.collection.id === s.id, () => pickCollection(s.id), {
          title: `${s.name} · ${formatInt(s.poets)} 位诗人 · ${formatInt(s.poems)} 首`,
        })
      );
    }
  }

  const sep = document.createElement('span');
  sep.className = 'chip sep';
  sep.textContent = '·';
  strip.appendChild(sep);

  for (const d of C.DYNASTIES_BY_TIME) {
    const on = !app.collection && !sel.isAll(app.filterMask) && sel.hasDynasty(app.filterMask, d.code);
    strip.appendChild(
      makeChip(d.name, on, () => pickDynasty(d.code), {
        color: d.color,
        count: app.stats.poets[d.code],
        title: `${d.name} · ${formatInt(app.stats.poets[d.code])} 位诗人 · ${formatInt(app.stats.poems[d.code])} 首`,
      })
    );
  }
}

function refreshLabelPool() {
  const stars = app.stars;
  const famous = [];
  const others = [];
  for (let i = 0; i < stars.count && famous.length < 300; i++) {
    if (!sel.hasDynasty(app.filterMask, stars.dynasty[i])) continue;
    if (app.collection && !app.collection.members.flags[i]) continue;
    if (stars.flags[i] & C.POET_FLAG.FAMOUS) famous.push(i);
    else if (others.length < 300) others.push(i);
  }
  app.labelCandidates = famous.length >= 40 ? famous : famous.concat(others.slice(0, 40 - famous.length));
}

const labelPool = [];
let labelTimer = 0;

function updateLabels() {
  const engine = app.engine;
  if (!engine) return;
  const sheet = $('sheet');
  const avoid = sheet.hidden ? null : sheet.getBoundingClientRect();
  const minY = $('strip').getBoundingClientRect().bottom + 6;
  const placed = [];
  const out = [];
  const tryPlace = (i, cls) => {
    if (!engine.isPoetVisible(i)) return;
    const p = engine.project(i);
    if (!p.visible || p.x < 6 || p.y < minY || p.x > window.innerWidth - 6) return;
    if (avoid && p.x > avoid.left - 60 && p.y > avoid.top - 30 && p.y < avoid.bottom + 30) return;
    if (placed.some((q) => Math.abs(q.x - p.x) < 74 && Math.abs(q.y - p.y) < 22)) return;
    placed.push(p);
    out.push({ i, x: p.x, y: p.y, cls });
  };

  if (app.poetIndex >= 0) tryPlace(app.poetIndex, 'sel');
  for (const i of app.labelCandidates) {
    if (out.length >= 16) break;
    if (i !== app.poetIndex) tryPlace(i, '');
  }

  const root = $('labels');
  while (labelPool.length < out.length) labelPool.push(root.appendChild(document.createElement('span')));
  labelPool.forEach((el, k) => {
    const l = out[k];
    el.style.display = l ? '' : 'none';
    if (!l) return;
    el.textContent = app.stars.nameAt(l.i);
    el.className = l.cls;
    el.dataset.i = String(l.i);
    el.style.left = `${l.x}px`;
    el.style.top = `${l.y}px`;
  });
  root.style.opacity = '1';
}

function scheduleLabels(delay = 160) {
  clearTimeout(labelTimer);
  $('labels').style.opacity = '0';
  labelTimer = setTimeout(updateLabels, delay);
}

/* ---------- dynasty views & collections ---------- */

async function applyMask(mask) {
  const token = (app.viewToken = (app.viewToken || 0) + 1);
  app.filterMask = sel.normalize(mask);
  updateStats();
  renderStrip();
  refreshLabelPool();

  const view = await getView(app.stars, app.filterMask);
  const engine = app.engine;
  if (token !== app.viewToken || !engine) return;
  engine.setDynastyFilter(app.filterMask);
  engine.setLayout(view ? view.positions : null, { starScale: view ? view.starScale : 1 });
  engine.setCamera(view ? { target: HOME.target, distance: view.distance } : HOME, {
    animate: true,
    durationMs: engine.layoutMs,
  });
  scheduleLabels(engine.layoutMs + 260);
  syncHash();
}

function pickDynasty(code) {
  clearCollection();
  applyMask(sel.toggleMask(app.filterMask, code));
}

function pickCollection(id) {
  if (app.collection && app.collection.id === id) {
    clearCollection();
    applyMask(sel.ALL_MASK);
    return;
  }
  const members = app.collections && app.collections.members(id);
  if (!members) return;

  app.viewToken = (app.viewToken || 0) + 1;
  app.collection = { id, name: members.meta.name, members };
  app.filterMask = sel.ALL_MASK;
  app.showAll = false;

  const engine = app.engine;
  engine.setDynastyFilter(sel.ALL_MASK, { immediate: true });
  engine.setLayout(null, { immediate: true });
  engine.setMemberStars(members.flags);
  engine.setCamera(HOME, { animate: true, durationMs: engine.layoutMs });
  updateStats();
  renderStrip();
  refreshLabelPool();
  scheduleLabels(engine.layoutMs + 260);
  syncHash();
}

function clearCollection() {
  if (!app.collection) return;
  app.collection = null;
  app.showAll = false;
  if (app.engine) app.engine.setMemberStars(null);
}

/* ---------- poet sheet ---------- */

function showSheet(i) {
  const stars = app.stars;
  const d = C.DYNASTIES[stars.dynasty[i]];
  $('sheet').hidden = false;
  $('poet-name').textContent = stars.nameAt(i);
  $('poet-meta').textContent = `${d.name} · ${formatInt(stars.poemCounts[i])} 首${stars.flags[i] & C.POET_FLAG.FAMOUS ? ' · 名家' : ''}`;
  $('poet-bio').textContent = app.bios.bioAt(i);
  $('poet-bio').className = 'bio';
  $('poems').textContent = '';
  $('poems-state').textContent = '正在读取诗作…';
  $('poem-scope').hidden = true;
  $('sheet').scrollTop = 0;
}

async function openPoet(i, focusPoem = -1, opts = {}) {
  if (!Number.isInteger(i) || i < 0 || i >= app.stars.count) return;
  app.poetIndex = i;
  app.focusPoem = Number.isInteger(focusPoem) ? focusPoem : -1;
  app.showAll = false;
  const token = ++app.loadToken;

  showSheet(i);
  // A poet whose dynasty is filtered out is unreachable on the map: bring the dynasty back first.
  if (!sel.hasDynasty(app.filterMask, app.stars.dynasty[i])) {
    clearCollection();
    await applyMask(sel.withDynasty(app.filterMask, app.stars.dynasty[i]));
    if (token !== app.loadToken) return;
  }
  app.engine.setSelected(i);
  app.engine.flyTo(i);
  updateLabels();

  try {
    const bytes = await fetchBytes(F.singlePoetPath(app.stars.dynasty[i], app.stars.poetIdAt(i)));
    if (token !== app.loadToken) return;
    app.poems = loader.decodePoetFrame(fzstd.decompress(bytes)).poems;
  } catch (err) {
    if (token === app.loadToken) $('poems-state').textContent = `诗作读取失败：${err.message}`;
    return;
  }
  if (token !== app.loadToken) return;
  renderPoems();
  if (!opts.fromHash) syncHash();
}

function poemTag(p) {
  return (p.r && p.r !== p.t ? p.r : '') || C.FORM_NAMES[p.f] || C.GENRE_NAMES[p.g] || '';
}

function renderPoems() {
  const poems = app.poems || [];
  const scoped = app.collection ? app.collections.filterPoems(app.collection.id, app.poetIndex, poems, app.focusPoem) : null;
  const useScope = !!(scoped && scoped.list && !app.showAll);
  const list = useScope ? scoped.list : poems;

  const scopeBtn = $('poem-scope');
  if (scoped && scoped.list) {
    scopeBtn.hidden = false;
    scopeBtn.textContent = useScope ? `查看全部 ${poems.length} 首` : `只看${scoped.label}`;
    scopeBtn.onclick = () => {
      app.showAll = !app.showAll;
      renderPoems();
    };
  } else {
    scopeBtn.hidden = true;
    scopeBtn.onclick = null;
  }

  $('poems-state').textContent = useScope ? `${scoped.label} · 共 ${formatInt(poems.length)} 首` : `共 ${formatInt(poems.length)} 首`;
  const ol = $('poems');
  ol.textContent = '';

  const focus = list.find((p) => p.i === app.focusPoem);
  const ordered = focus ? [focus, ...list.filter((p) => p !== focus)] : list;

  const PAGE = 60;
  let shown = 0;
  function more() {
    const frag = document.createDocumentFragment();
    for (const p of ordered.slice(shown, shown + PAGE)) {
      const li = document.createElement('li');
      const first = p.p[0] || '';
      li.innerHTML =
        `<h3>${escapeHtml(p.t)}<small>${escapeHtml(poemTag(p))}</small></h3>` +
        `<p class="first">${escapeHtml(first)}</p>` +
        `<div class="full">${escapeHtml((p.pr ? p.pr + '\n\n' : '') + p.p.join('\n'))}</div>`;
      if (p === focus) li.classList.add('focus', 'open');
      li.onclick = () => li.classList.toggle('open');
      frag.appendChild(li);
    }
    shown += PAGE;
    ol.appendChild(frag);
  }
  more();

  $('sheet').onscroll = () => {
    const sheet = $('sheet');
    if (shown < ordered.length && sheet.scrollTop + sheet.clientHeight > sheet.scrollHeight - 240) more();
  };
  $('sheet').scrollTop = 0;
}

function closeSheet() {
  if ($('sheet').hidden) return;
  $('sheet').hidden = true;
  app.poetIndex = -1;
  app.focusPoem = -1;
  app.poems = null;
  app.loadToken++;
  app.engine.setSelected(-1);
  syncHash();
  scheduleLabels(0);
}

// 顶栏会随断点换行改变高度；胶囊条和诗人面板都按 --bar-h 定位。
function syncBarHeight() {
  const bar = document.querySelector('.bar');
  if (!bar) return;
  const h = Math.round(bar.offsetHeight);
  if (h > 0) document.documentElement.style.setProperty('--bar-h', `${h}px`);
}

function openQr() {  $('qr-panel').hidden = false;
  $('qr-close').focus({ preventScroll: true });
}

function closeQr() {
  $('qr-panel').hidden = true;
}

/* ---------- 背景音乐 ---------- */
// 和小程序共用同一首曲子。浏览器不允许无手势自动播放时，等第一次点击或按键再补上。
const BGM_URL = 'https://poetry-1510382527.cos.ap-chengdu.myqcloud.com/assets/xjcy.mp3';
const BGM_KEY = 'shiyun:bgm';

let bgm = null;
let bgmUnlock = null;
let bgmWanted = readBgmPref();

function readBgmPref() {
  try {
    return localStorage.getItem(BGM_KEY) !== 'off';
  } catch (err) {
    return true; // 隐私模式没有存储：只影响"记住选择"，默认开着
  }
}

function bgmEl() {
  if (bgm) return bgm;
  bgm = new Audio(BGM_URL);
  bgm.loop = true;
  bgm.preload = 'none';
  bgm.addEventListener('error', () => console.warn('[bgm] 背景音乐加载失败：', BGM_URL));
  return bgm;
}

function syncBgm() {
  const btn = $('music');
  btn.setAttribute('aria-checked', String(bgmWanted));
  btn.title = bgmWanted ? '关闭背景音乐' : '开启背景音乐';
}

function playBgm() {
  if (!bgmWanted) return;
  const attempt = bgmEl().play();
  if (attempt && attempt.catch) attempt.catch(() => armBgmUnlock());
}

/** 自动播放被拦下时挂一次性监听，用户第一次点击（音乐按钮本身除外）或按键时接着放。 */
function armBgmUnlock() {
  if (bgmUnlock) return;
  const unlock = (e) => {
    document.removeEventListener('pointerdown', unlock, true);
    document.removeEventListener('keydown', unlock, true);
    bgmUnlock = null;
    if (e.target instanceof Element && e.target.closest('#music')) return;
    playBgm();
  };
  bgmUnlock = unlock;
  document.addEventListener('pointerdown', unlock, true);
  document.addEventListener('keydown', unlock, true);
}

function setBgm(on) {
  bgmWanted = on;
  try {
    localStorage.setItem(BGM_KEY, on ? 'on' : 'off');
  } catch (err) {
    // 存不下就只在本次会话里生效。
  }
  syncBgm();
  if (on) playBgm();
  else if (bgm) bgm.pause();
}

/* ---------- 诗云模式 & 从云里捞诗 ---------- */

function setCloud(on) {
  if (app.cloud === on) return;
  app.cloud = on;
  app.engine.setCloudMode(on);
  $('cloud').setAttribute('aria-checked', String(on));
  document.body.classList.toggle('cloud', on);
  $('hint').innerHTML = on ? HINT_CLOUD : HINT_MAP;
  if (!on) hideFish();
  if (!on && !sel.isAll(app.filterMask)) applyMask(app.filterMask);
  syncHash();
}

function hideFish() {
  $('fish').hidden = true;
}

function getFishIndex() {
  if (app.fishIndex) return Promise.resolve(app.fishIndex);
  const head = app.selectedHead;
  app.fishIndex = buildFishIndex({
    stars: app.stars,
    chars: CLOUD_CHARS,
    getPoems(i) {
      const entry = head.find(app.stars.poetIdHash[i]);
      if (!entry) throw new Error('名家精选里没有这位诗人');
      return loader.decodePoetFrame(fzstd.decompress(app.pack.subarray(entry.frameOffset, entry.frameOffset + entry.frameBytes)));
    },
  });
  return app.fishIndex;
}

async function fishAt(cloudIndex) {
  app.engine.highlightCloud(cloudIndex);
  const glyph = app.engine.cloudGlyphAt(cloudIndex);
  const ch = CHARS[glyph];
  if (!ch) return;

  $('fish-glyph').textContent = ch;
  $('fish').hidden = false;
  $('fish-lines').innerHTML = '<li><button type="button" disabled>正在云里找句子…</button></li>';

  let lines;
  try {
    const index = await getFishIndex();
    const tap = app.fishTaps.get(ch) || 0;
    app.fishTaps.set(ch, tap + 1);
    lines = pickLines(index, ch, { dateKey: DATE_KEY, tap, recent: [] });
  } catch (err) {
    $('fish-lines').innerHTML = `<li><button type="button" disabled>捞诗失败：${escapeHtml(err.message)}</button></li>`;
    return;
  }

  const ul = $('fish-lines');
  ul.textContent = '';
  for (const line of lines) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    const text = line.lines.join('，') + '。';
    b.innerHTML = highlightParts(text, ch)
      .map((part) => (part.hi ? `<mark>${escapeHtml(part.t)}</mark>` : escapeHtml(part.t)))
      .join('');
    const small = document.createElement('small');
    small.textContent = `${app.stars.nameAt(line.poetIndex)}《${line.title}》`;
    b.appendChild(small);
    b.addEventListener('click', () => {
      setCloud(false);
      openPoet(line.poetIndex, line.poemIndex);
    });
    li.appendChild(b);
    ul.appendChild(li);
  }
  if (!lines.length) {
    const li = document.createElement('li');
    li.innerHTML = '<button type="button" disabled>这个字暂时没有捞到句子</button>';
    ul.appendChild(li);
  }
}

/* ---------- search ---------- */

let searchTimer = 0;
let searchToken = 0;
let searchRows = [];
let searchActive = -1;

function hideResults() {
  $('results').hidden = true;
  searchActive = -1;
}

function rowPoet(i, alias) {
  const stars = app.stars;
  const name = stars.nameAt(i) + (alias ? `（${alias}）` : '');
  return { kind: 'poet', poetIndex: i, poemIndex: -1, title: name, sub: `${C.DYNASTIES[stars.dynasty[i]].name} · ${formatInt(stars.poemCounts[i])} 首` };
}

async function runSearch() {
  const q = $('q').value.trim();
  if (!q) return hideResults();
  const token = ++searchToken;
  const rows = [];

  if (app.collections) {
    for (const it of app.collections.searchItems(app.search.normalizeQuery(q))) {
      if (it.kind === 'collection') rows.push({ kind: 'collection', id: it.col, title: it.title, sub: it.sub });
    }
  }
  for (const p of app.search.searchPoets(q, { limit: 7 }).items) rows.push(rowPoet(p.poetIndex, p.matchedAlias));

  let poems = { items: [] };
  try {
    poems = await app.search.searchPoems(q, {}, { limit: 6 });
  } catch (err) {
    console.warn('[search] poems unavailable:', err && err.message);
  }
  if (token !== searchToken) return;
  for (const r of poems.items) {
    rows.push({
      kind: 'poem',
      poetIndex: r.poetIndex,
      poemIndex: r.poemIndex,
      title: `《${r.title}》`,
      sub: `${app.stars.nameAt(r.poetIndex)} · 名篇`,
    });
  }

  searchRows = rows;
  const ul = $('results');
  ul.textContent = '';
  if (!rows.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = '没有找到';
    ul.appendChild(li);
  } else {
    rows.forEach((row, k) => {
      const li = document.createElement('li');
      li.dataset.k = String(k);
      if (row.kind === 'collection') li.classList.add('collection');
      const span = document.createElement('span');
      span.textContent = row.title;
      const small = document.createElement('small');
      small.textContent = row.sub;
      li.append(span, small);
      li.addEventListener('click', () => activateRow(k));
      ul.appendChild(li);
    });
    const tip = document.createElement('li');
    tip.className = 'group';
    tip.textContent = `诗题检索覆盖名家精选 ${formatInt(app.selectedCatalog.count)} 首`;
    ul.appendChild(tip);
  }
  ul.hidden = false;
  searchActive = -1;
}

function highlightRow(next) {
  const items = Array.from($('results').querySelectorAll('li[data-k]'));
  if (!items.length) return;
  searchActive = (next + items.length) % items.length;
  items.forEach((li, k) => li.classList.toggle('active', k === searchActive));
  items[searchActive].scrollIntoView({ block: 'nearest' });
}

function activateRow(k) {
  const row = searchRows[k];
  if (!row) return;
  hideResults();
  $('q').blur();
  if (row.kind === 'collection') {
    pickCollection(row.id);
    return;
  }
  openPoet(row.poetIndex, row.poemIndex);
}

/* ---------- deep links ---------- */

function syncHash() {
  const tokens = [];
  if (app.cloud) tokens.push('cloud');
  if (!app.collection && !sel.isAll(app.filterMask)) {
    tokens.push('d=' + sel.codesOf(app.filterMask).map((c) => C.DYNASTIES[c].slug).join(','));
  }
  if (app.poetIndex >= 0) {
    tokens.push('p=' + app.stars.poetIdAt(app.poetIndex));
    if (app.focusPoem >= 0) tokens.push('poem=' + app.focusPoem);
  }
  const next = tokens.length ? `#${tokens.join('&')}` : location.pathname + location.search;
  if (location.hash !== next) history.replaceState(null, '', next);
}

function applyHash() {
  const raw = location.hash.replace(/^#/, '');
  if (!raw) return;
  const params = {};
  for (const part of raw.split('&')) {
    const at = part.indexOf('=');
    if (at < 0) params[part] = true;
    else params[part.slice(0, at)] = decodeURIComponent(part.slice(at + 1));
  }

  if (params.p) {
    const i = app.stars.indexOfPoetId(params.p);
    if (i >= 0) openPoet(i, params.poem !== undefined ? Number(params.poem) : -1, { fromHash: true });
  }
  if (params.d) {
    let mask = 0;
    for (const slug of String(params.d).split(',')) {
      const d = C.DYNASTIES.find((x) => x.slug === slug);
      if (d) mask |= 1 << d.code;
    }
    if (mask) {
      clearCollection();
      applyMask(mask);
    }
  }
  if (params.cloud) setCloud(true);
}

/* ---------- main ---------- */

async function main() {
  if (!window.WebGLRenderingContext) throw new Error('这个浏览器不支持 WebGL');

  const data = await loadData();
  app.manifest = data.manifest;
  app.stars = data.stars;
  app.bios = data.bios;
  app.meta = data.meta;
  app.pack = data.pack;
  dataIndex.setStars(app.stars);
  app.stats = sel.statsByDynasty(app.stars);

  setupSearch();

  try {
    app.collections = await collectionsLib.load();
  } catch (err) {
    console.warn('[collections] not available:', err && err.message);
  }

  createGalaxy($('galaxy'));
  app.engine.start();

  $('stats').textContent = `${formatInt(app.stars.count)} 位诗人 · ${formatInt(app.manifest.totals.poems)} 首`;
  renderStrip();
  refreshLabelPool();
  updateStats();

  /* sheet & chrome events */
  $('close').addEventListener('click', closeSheet);
  $('poet-bio').addEventListener('click', () => $('poet-bio').classList.toggle('open'));
  $('cloud').addEventListener('click', () => setCloud(!app.cloud));
  $('music').addEventListener('click', () => setBgm(!bgmWanted));
  syncBgm();
  playBgm();
  $('fish-close').addEventListener('click', hideFish);
  $('qr').addEventListener('click', openQr);
  $('mini-tip').addEventListener('click', openQr);
  $('qr-close').addEventListener('click', closeQr);
  $('qr-panel').addEventListener('click', (e) => {
    if (e.target === $('qr-panel')) closeQr();
  });

  $('labels').addEventListener('click', (e) => {
    const i = Number(e.target && e.target.dataset && e.target.dataset.i);
    if (Number.isInteger(i) && i >= 0) openPoet(i);
  });

  $('q').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 160);
  });
  $('q').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlightRow(searchActive + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlightRow(searchActive - 1);
    } else if (e.key === 'Enter' && searchActive >= 0) {
      e.preventDefault();
      activateRow(searchActive);
    } else if (e.key === 'Escape') {
      hideResults();
      $('q').blur();
    }
  });
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('.search')) hideResults();
  });

  document.addEventListener('keydown', (e) => {
    const typing = /^(input|textarea|select)$/i.test(e.target.tagName || '') || e.target.isContentEditable;
    if (e.key === 'Escape') {
      if (!$('qr-panel').hidden) return closeQr();
      if (!$('fish').hidden) return hideFish();
      if (!$('sheet').hidden) return closeSheet();
      return hideResults();
    }
    if (typing) return;
    if (e.key === '/') {
      e.preventDefault();
      $('q').focus();
    } else if (e.key === 'c' || e.key === 'C') {
      setCloud(!app.cloud);
    }
  });

  app.engine.on('tap', (e) => {
    if (e.cloudIndex >= 0) return fishAt(e.cloudIndex);
    app.engine.highlightCloud(-1);
    hideFish();
    if (e.poetIndex >= 0) openPoet(e.poetIndex);
  });
  app.engine.on('cameraChange', (e) => (e.auto ? updateLabels() : scheduleLabels()));
  app.engine.on('fps', (e) => ($('fps').textContent = `${e.fps} fps · ${e.quality} · ${formatInt(e.drawnCount)} 颗`));

  window.addEventListener('hashchange', applyHash);
  syncBarHeight();
  window.addEventListener('resize', syncBarHeight);
  if ('ResizeObserver' in window) new ResizeObserver(syncBarHeight).observe(document.querySelector('.bar'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      app.engine.stop();
      if (bgm) bgm.pause();
    } else {
      app.engine.start();
      if (bgmWanted) playBgm();
    }
  });
  applyHash();

  $('loading').hidden = true;
  setTimeout(updateLabels, 300);
}

main().catch((err) => {
  console.error(err);
  $('loading').hidden = true;
  const box = $('error');
  box.hidden = false;
  box.innerHTML =
    `出错了：${escapeHtml(err.message)}` +
    '<br><small>数据文件缺失时，先运行 <code>npm run build:data</code>，再 <code>npm run build:web</code>（或 <code>npm run web</code> 本地预览）。</small>';
});
