// Search page. Results go back to the galaxy page via EventChannel 'openPoet' (OpenPoetPayload).
const C = require('../../shared/constants');
const data = require('../../data/index');
const { getSearch } = require('../../services/search');
const share = require('../../shared/share');
const { loadCollections } = require('../../services/collections');

const PAGE = 40;
const FORM_OPTIONS = [C.FORM.WUJUE, C.FORM.QIJUE, C.FORM.WULV, C.FORM.QILV, C.FORM.WU_LONG, C.FORM.QI_LONG, C.FORM.WU_GU, C.FORM.QI_GU, C.FORM.SIYAN, C.FORM.ZAYAN].map(
  (code) => ({ code, name: C.FORM_NAMES[code] })
);
const GENRE_OPTIONS = [
  { code: 0, name: '全部' },
  { code: C.GENRE.SHI, name: '诗' },
  { code: C.GENRE.CI, name: '词' },
  { code: C.GENRE.QU, name: '曲' },
  { code: C.GENRE.SHIJING, name: '诗经' },
  { code: C.GENRE.CHUCI, name: '楚辞' },
];
const ANTHOLOGY_OPTIONS = [
  { flag: C.POEM_FLAG.TANG300, name: '唐诗三百首' },
  { flag: C.POEM_FLAG.SONG300, name: '宋词三百首' },
];

const TAB_INDEX = { poets: 0, poems: 1 };
const TAB_BY_INDEX = ['poets', 'poems'];
// Must match .tab width in index.wxss (rpx).
const TAB_WIDTH_RPX = 160;

function emptyList() {
  return { items: [], total: 0, loading: false, hasMore: false, error: '' };
}

Page({
  data: {
    tab: 'poets',
    current: 0,
    tabStep: 80,
    pageWidth: 375,
    query: '',
    dynasties: C.DYNASTIES_BY_TIME.map((d) => ({ code: d.code, name: d.name, color: d.color, on: false })),
    genres: GENRE_OPTIONS,
    genre: 0,
    forms: FORM_OPTIONS.map((f) => Object.assign({ on: false }, f)),
    anthologies: ANTHOLOGY_OPTIONS.map((a) => Object.assign({ on: false }, a)),
    cipaiQuery: '',
    cipaiList: [],
    cipaiId: -1,
    cipaiName: '',
    poets: emptyList(),
    poems: Object.assign(emptyList(), { missing: [] }),
  },

  async onLoad() {
    try {
      this.stars = await data.loadStars();
    } catch (err) {
      this.stars = null;
    }
    this.search = getSearch();
    this.tokens = { poets: 0, poems: 0 };
    this.offsets = { poets: 0, poems: 0 };
    // The tab that is not on screen is searched when it is first shown (poem search is the heavy one).
    this.dirty = { poets: false, poems: true };
    const win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const width = win.windowWidth || 375;
    this.setData({
      cipaiList: this.search.listCipai('').slice(0, 16),
      pageWidth: width,
      tabStep: (TAB_WIDTH_RPX * width) / 750,
    });
    share.enableMenu({ timeline: false });
    this.run();
  },

  onShareAppMessage() {
    return share.appMessage(null, 'search');
  },

  onUnload() {
    clearTimeout(this.timer);
    this.search.releaseCatalogs();
  },

  onHide() {
    this.search.releaseCatalogs();
  },

  /* ---------- inputs ---------- */
  onInput(e) {
    this.setData({ query: e.detail.value });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), 250);
  },
  onConfirm() {
    clearTimeout(this.timer);
    this.run();
  },
  clearQuery() {
    this.setData({ query: '' });
    this.run();
  },
  switchTab(e) {
    this.showTab(e.currentTarget.dataset.tab);
  },
  onSwiperChange(e) {
    this.showTab(TAB_BY_INDEX[e.detail.current] || 'poets');
  },
  showTab(tab) {
    if (tab === this.data.tab && this.data.current === TAB_INDEX[tab]) return;
    this.setData({ tab, current: TAB_INDEX[tab] });
    if (this.dirty[tab]) this.runTab(tab);
  },
  toggleDynasty(e) {
    const k = Number(e.currentTarget.dataset.k);
    this.setData({ [`dynasties[${k}].on`]: !this.data.dynasties[k].on });
    this.run();
  },
  chooseGenre(e) {
    const genre = Number(e.currentTarget.dataset.code);
    this.setData({ genre, cipaiId: genre === C.GENRE.CI ? this.data.cipaiId : -1 });
    this.runPoems();
  },
  toggleForm(e) {
    const k = Number(e.currentTarget.dataset.k);
    this.setData({ [`forms[${k}].on`]: !this.data.forms[k].on });
    this.runPoems();
  },
  toggleAnthology(e) {
    const k = Number(e.currentTarget.dataset.k);
    this.setData({ [`anthologies[${k}].on`]: !this.data.anthologies[k].on });
    this.runPoems();
  },
  onCipaiInput(e) {
    const q = e.detail.value;
    this.setData({ cipaiQuery: q, cipaiList: this.search.listCipai(q).slice(0, 24) });
  },
  chooseCipai(e) {
    const id = Number(e.currentTarget.dataset.id);
    const same = id === this.data.cipaiId;
    this.setData({ cipaiId: same ? -1 : id, cipaiName: same ? '' : e.currentTarget.dataset.name });
    this.runPoems();
  },

  /* ---------- search ---------- */
  filters() {
    const dynasties = this.data.dynasties.filter((d) => d.on).map((d) => d.code);
    let flags = 0;
    this.data.anthologies.forEach((a) => a.on && (flags |= a.flag));
    return {
      dynasties,
      genre: this.data.genre,
      forms: this.data.forms.filter((f) => f.on).map((f) => f.code),
      cipaiId: this.data.cipaiId,
      flags,
    };
  },

  /** Search the visible tab now; the other one is refreshed when it is shown. */
  run() {
    const other = this.data.tab === 'poets' ? 'poems' : 'poets';
    this.dirty[other] = true;
    this.runTab(this.data.tab);
  },

  /** Filters that only the poems tab uses. */
  runPoems() {
    if (this.data.tab === 'poems') this.runTab('poems');
    else this.dirty.poems = true;
  },

  runTab(tab) {
    this.dirty[tab] = false;
    const token = (this.tokens[tab] += 1);
    this.offsets[tab] = 0;
    const patch = { [`${tab}.loading`]: true, [`${tab}.error`]: '', [`${tab}.items`]: [], [`${tab}.total`]: 0, [`${tab}.hasMore`]: false };
    if (tab === 'poems') patch['poems.missing'] = [];
    this.setData(patch);
    this.fetchPage(tab, token, true);
  },

  loadMore(e) {
    const tab = (e && e.currentTarget.dataset.tab) || this.data.tab;
    const list = this.data[tab];
    if (!list.hasMore || list.loading) return;
    this.setData({ [`${tab}.loading`]: true });
    this.fetchPage(tab, this.tokens[tab], false);
  },

  fetchPage(tab, token, reset) {
    const f = this.filters();
    if (tab === 'poets') {
      const res = this.search.searchPoets(this.data.query, { dynasties: f.dynasties, offset: this.offsets.poets - (reset ? 0 : this.extra || 0), limit: PAGE });
      this.applyPage(tab, token, reset, res.total, res.items.map((it) => this.poetItem(it)), []);
      // 选本 / 主题 entries go on top (pkg-data merges them); `extra` keeps the paging offsets honest.
      if (reset) {
        this.extra = 0;
        this.setData({ 'poets.extra': 0 });
        loadCollections().then((c) => c && c.mergeSearch(this, token));
      }
      return;
    }
    this.search
      .searchPoems(this.data.query, f, { offset: this.offsets.poems, limit: PAGE })
      .then((res) => this.applyPage(tab, token, reset, res.total, res.items.map((r) => this.poemItem(r)), res.missingDynasties))
      .catch((err) => token === this.tokens[tab] && this.setData({ [`${tab}.loading`]: false, [`${tab}.error`]: err.message || '搜索出错' }));
  },

  applyPage(tab, token, reset, total, items, missing) {
    if (token !== this.tokens[tab]) return;
    const start = reset ? 0 : this.data[tab].items.length;
    const patch = { [`${tab}.loading`]: false, [`${tab}.total`]: total, [`${tab}.hasMore`]: start + items.length < total };
    if (reset) {
      patch[`${tab}.items`] = items;
      if (tab === 'poems') patch['poems.missing'] = missing.map((d) => C.DYNASTIES[d].name);
    } else {
      items.forEach((it, k) => (patch[`${tab}.items[${start + k}]`] = it));
    }
    this.offsets[tab] = start + items.length;
    this.setData(patch);
  },

  poetItem(it) {
    const i = it.poetIndex;
    return {
      key: `p${i}`,
      kind: 'poet',
      poetIndex: i,
      poemIndex: -1,
      title: this.stars.nameAt(i),
      sub: `${C.DYNASTIES[this.stars.dynasty[i]].name} · ${this.stars.poemCounts[i]} 首`,
      alias: it.matchedAlias || '',
      color: C.DYNASTIES[this.stars.dynasty[i]].color,
    };
  },

  poemItem(r) {
    const tag = r.genre === C.GENRE.SHI ? C.FORM_NAMES[r.form] : C.GENRE_NAMES[r.genre];
    return {
      key: `${r.poetIndex}:${r.poemIndex}`,
      kind: 'poem',
      poetIndex: r.poetIndex,
      poemIndex: r.poemIndex,
      title: r.title,
      sub: `${this.stars.nameAt(r.poetIndex)} · ${C.DYNASTIES[this.stars.dynasty[r.poetIndex]].name}${tag ? ' · ' + tag : ''}`,
      alias: '',
      color: C.DYNASTIES[this.stars.dynasty[r.poetIndex]].color,
    };
  },

  /* ---------- navigation ---------- */
  openItem(e) {
    const { poet, poem, col } = e.currentTarget.dataset;
    const payload = { poetIndex: Number(poet), from: 'search' };
    if (Number(poem) >= 0) payload.poemIndex = Number(poem);
    const channel = this.getOpenerEventChannel && this.getOpenerEventChannel();
    if (channel && channel.emit) col ? channel.emit('openCollection', { id: col }) : channel.emit('openPoet', payload);
    wx.navigateBack();
  },

  goOffline() {
    wx.navigateTo({ url: '/pages/offline/index' });
  },
});
