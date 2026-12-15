// Browser preview: runs the real engine, decoders and search service against the server layout
// in dist/poetry/v{dataVersion} (served by preview/server.mjs). Not part of the mini program.

const { createEngine } = require('../miniprogram/engine/index');
const { renderAtlas } = require('../miniprogram/shared/cloudAtlas');
const { CLOUD_CHARS } = require('../miniprogram/shared/cloud-chars');
const loader = require('../miniprogram/data/loader');
const fzstd = require('../miniprogram/vendor/fzstd');
const C = require('../miniprogram/shared/constants');
const F = require('../miniprogram/shared/formats');
const { createSearch } = require('../miniprogram/services/search');

const BASE = `/poetry/v${C.DATA_VERSION}/`;
const $ = (id) => document.getElementById(id);

async function fetchBytes(path) {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

async function main() {
  const manifest = await (await fetch(BASE + 'manifest.json')).json();
  const [starsZ, biosZ, metaZ, selectedPack] = await Promise.all([
    fetchBytes(manifest.embedded.stars.path),
    fetchBytes(manifest.embedded.bios.path),
    fetchBytes(manifest.embedded.searchMeta.path),
    fetchBytes(manifest.embedded.famousSelected.path),
  ]);
  const t0 = performance.now();
  const stars = loader.parseStars(fzstd.decompress(starsZ));
  const bios = loader.parseBios(fzstd.decompress(biosZ));
  const meta = loader.parseSearchMeta(fzstd.decompress(metaZ));
  const parseMs = performance.now() - t0;

  const selHead = loader.decodePackHead(selectedPack);
  const selCatalog = loader.decodeCatalog(fzstd.decompress(selectedPack.subarray(selHead.catalogOffset, selHead.catalogOffset + selHead.catalogBytes)));
  let highlight = C.ALL_DYNASTY_MASK;
  const search = createSearch({
    stars,
    meta,
    getCatalogs: async () => [{ packId: 'famous-selected', catalog: selCatalog }],
    releaseCatalogs() {},
    readyDynastyMask: () => 0,
  });

  const canvas = $('galaxy');
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
  if (!gl) throw new Error('浏览器不支持 WebGL');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  function size() {
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
  }
  size();
  const engine = createEngine(
    { gl, requestAnimationFrame: (cb) => requestAnimationFrame(cb), cancelAnimationFrame: (id) => cancelAnimationFrame(id), now: () => performance.now() },
    { width: window.innerWidth, height: window.innerHeight, pixelRatio: dpr, stars }
  );
  window.addEventListener('resize', () => {
    size();
    engine.resize(window.innerWidth, window.innerHeight, dpr);
  });
  window.__engine = engine;

  // 诗云模式: press C (or open the page with #cloud) to disperse the star map into characters.
  const atlas = renderAtlas((w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }), CLOUD_CHARS);
  if (atlas) engine.setCloudAtlas(atlas);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'c' || e.key === 'C') engine.setCloudMode(!engine.getCloudState().on);
  });
  if (location.hash.includes('cloud')) engine.setCloudMode(true);
  window.__stars = stars;
  window.__layoutView = require('../miniprogram/pkg-data/view-layout').layoutView;

  $('stats').textContent = `${stars.count.toLocaleString()} 位诗人 · ${manifest.totals.poems.toLocaleString()} 首 · 解析 ${parseMs.toFixed(0)}ms`;
  $('loading').hidden = true;

  /* ---------- touches: pointer events -> engine.handleTouch ---------- */
  const pointers = new Map();
  const list = () => [...pointers.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y }));
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    engine.handleTouch('start', list());
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    engine.handleTouch('move', list());
  });
  const up = (phase) => (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    engine.handleTouch(phase, list());
  };
  canvas.addEventListener('pointerup', up('end'));
  canvas.addEventListener('pointercancel', up('cancel'));
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const cam = engine.getCamera();
      engine.setCamera({ distance: cam.distance * Math.exp(e.deltaY * 0.0012) });
    },
    { passive: false }
  );

  /* ---------- labels ---------- */
  const labelPool = [];
  let selected = -1;
  const labelCandidates = [];
  for (let i = 0; i < stars.count && labelCandidates.length < 300; i++) if (stars.flags[i] & C.POET_FLAG.FAMOUS) labelCandidates.push(i);
  let labelTimer = 0;
  function updateLabels() {
    const placed = [];
    const out = [];
    const tryPlace = (i, cls) => {
      const p = engine.project(i);
      if (!p.visible) return;
      if (placed.some((q) => Math.abs(q.x - p.x) < 70 && Math.abs(q.y - p.y) < 22)) return;
      placed.push(p);
      out.push({ i, x: p.x, y: p.y, cls });
    };
    if (selected >= 0) tryPlace(selected, 'sel');
    for (const i of labelCandidates) {
      if (out.length >= 16) break;
      if (i !== selected && highlight & (1 << stars.dynasty[i])) tryPlace(i, '');
    }
    const root = $('labels');
    while (labelPool.length < out.length) labelPool.push(root.appendChild(document.createElement('span')));
    labelPool.forEach((el, k) => {
      const l = out[k];
      el.style.display = l ? '' : 'none';
      if (!l) return;
      el.textContent = stars.nameAt(l.i);
      el.className = l.cls;
      el.dataset.i = String(l.i);
      el.style.left = `${l.x}px`;
      el.style.top = `${l.y}px`;
    });
  }
  engine.on('cameraChange', (e) => {
    if (e.auto) {
      updateLabels();
      return;
    }
    clearTimeout(labelTimer);
    $('labels').style.opacity = '0';
    labelTimer = setTimeout(() => {
      updateLabels();
      $('labels').style.opacity = '1';
    }, 160);
  });
  engine.on('fps', (e) => ($('fps').textContent = `${e.fps} fps · ${e.quality} · ${e.drawnCount} 颗`));

  /* ---------- legend: simulate downloaded dynasties ---------- */
  const legend = $('legend');
  for (const d of C.DYNASTIES) {
    const b = document.createElement('button');
    b.innerHTML = `<i style="background:${d.color}"></i>${d.name}`;
    b.title = '切换高亮（模拟已下载的朝代）';
    b.onclick = () => {
      highlight ^= 1 << d.code;
      b.classList.toggle('off', !(highlight & (1 << d.code)));
      engine.setDynastyHighlight(highlight);
      updateLabels();
    };
    legend.appendChild(b);
  }

  /* ---------- poet sheet ---------- */
  let loadToken = 0;
  async function openPoet(i, focusPoem = -1) {
    selected = i;
    engine.setSelected(i);
    const token = ++loadToken;
    const d = C.DYNASTIES[stars.dynasty[i]];
    $('sheet').hidden = false;
    $('poet-name').textContent = stars.nameAt(i);
    $('poet-meta').textContent = `${d.name} · ${stars.poemCounts[i].toLocaleString()} 首${stars.flags[i] & C.POET_FLAG.FAMOUS ? ' · 名家' : ''}`;
    const bio = bios.bioAt(i);
    $('poet-bio').textContent = bio;
    $('poet-bio').className = 'bio';
    $('poems').innerHTML = '';
    $('poems-state').textContent = '正在读取诗作…';
    try {
      const bytes = await fetchBytes(F.singlePoetPath(stars.dynasty[i], stars.poetIdAt(i)));
      const frame = loader.decodePoetFrame(fzstd.decompress(bytes));
      if (token !== loadToken) return;
      $('poems-state').textContent = `共 ${frame.poems.length} 首（单诗人文件 ${(bytes.length / 1024).toFixed(1)}KB）`;
      renderPoems(frame.poems, focusPoem);
    } catch (err) {
      if (token === loadToken) $('poems-state').textContent = `读取失败：${err.message}`;
    }
    updateLabels();
  }
  function renderPoems(poems, focusPoem) {
    const ol = $('poems');
    const PAGE = 60;
    let shown = 0;
    const focus = poems.find((p) => p.i === focusPoem);
    const ordered = focus ? [focus, ...poems.filter((p) => p !== focus)] : poems;
    function more() {
      const frag = document.createDocumentFragment();
      for (const p of ordered.slice(shown, shown + PAGE)) {
        const li = document.createElement('li');
        const tag = p.r && p.r !== p.t ? p.r : C.FORM_NAMES[p.f] || C.GENRE_NAMES[p.g];
        li.innerHTML = `<h3>${escapeHtml(p.t)}<small>${escapeHtml(tag || '')}</small></h3><p class="first">${escapeHtml(p.p[0] || '')}</p><div class="full">${escapeHtml((p.pr ? p.pr + '\n\n' : '') + p.p.join('\n'))}</div>`;
        if (p === focus) li.classList.add('focus', 'open');
        li.onclick = () => li.classList.toggle('open');
        frag.appendChild(li);
      }
      shown += PAGE;
      ol.appendChild(frag);
    }
    more();
    $('sheet').onscroll = () => {
      const s = $('sheet');
      if (shown < ordered.length && s.scrollTop + s.clientHeight > s.scrollHeight - 200) more();
    };
    $('sheet').scrollTop = 0;
  }
  $('poet-bio').onclick = () => $('poet-bio').classList.toggle('open');
  $('close').onclick = () => {
    $('sheet').hidden = true;
    selected = -1;
    engine.setSelected(-1);
    updateLabels();
  };
  engine.on('tap', (e) => {
    // 诗云模式: tapping a character gilds it (the mini program also shows a poem line containing it).
    if (e.cloudIndex >= 0) {
      engine.highlightCloud(e.cloudIndex);
      window.__fished = { index: e.cloudIndex, glyph: engine.cloudGlyphAt(e.cloudIndex) };
      return;
    }
    engine.highlightCloud(-1);
    if (e.poetIndex >= 0) openPoet(e.poetIndex);
  });
  // Labels sit above their star; clicking the name opens that poet rather than a neighbour.
  $('labels').addEventListener('click', (e) => {
    const i = Number(e.target.dataset && e.target.dataset.i);
    if (Number.isInteger(i) && i >= 0) openPoet(i);
  });

  /* ---------- search ---------- */
  const input = $('q');
  const results = $('results');
  let searchTimer = 0;
  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 200);
  });
  async function runSearch() {
    const q = input.value;
    if (!q.trim()) {
      results.hidden = true;
      return;
    }
    const poets = search.searchPoets(q, { limit: 8 });
    const poems = await search.searchPoems(q, {}, { limit: 8 });
    results.innerHTML = '';
    for (const it of poets.items) {
      const li = document.createElement('li');
      const i = it.poetIndex;
      li.innerHTML = `<span>${escapeHtml(stars.nameAt(i))}${it.matchedAlias ? `（${escapeHtml(it.matchedAlias)}）` : ''}</span><small>${C.DYNASTIES[stars.dynasty[i]].name} · ${stars.poemCounts[i]} 首</small>`;
      li.onclick = () => go(i, -1);
      results.appendChild(li);
    }
    for (const r of poems.items) {
      const li = document.createElement('li');
      li.innerHTML = `<span>《${escapeHtml(r.title)}》</span><small>${escapeHtml(stars.nameAt(r.poetIndex))} · 名家精选</small>`;
      li.onclick = () => go(r.poetIndex, r.poemIndex);
      results.appendChild(li);
    }
    if (!results.children.length) results.innerHTML = '<li class="empty">没有找到</li>';
    results.hidden = false;
  }
  async function go(i, poem) {
    results.hidden = true;
    input.value = '';
    input.blur();
    await engine.flyTo(i);
    openPoet(i, poem);
  }

  engine.start();
  setTimeout(updateLabels, 300);
}

main().catch((err) => {
  $('loading').hidden = true;
  $('error').hidden = false;
  $('error').textContent = `出错了：${err.message}。请先运行 npm run build:data。`;
  console.error(err);
});
