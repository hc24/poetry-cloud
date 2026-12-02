// Search page. Results go back to the galaxy page via EventChannel 'openPoet' (OpenPoetPayload).
const C = require('../../shared/constants');
const data = require('../../data/index');
const { getSearch } = require('../../services/search');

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

Page({
  data: {
    tab: 'poets',
    query: '',
    dynasties: C.DYNASTIES.map((d) => ({ code: d.code, name: d.name, color: d.color, on: false })),
    genres: GENRE_OPTIONS,
    genre: 0,
    forms: FORM_OPTIONS.map((f) => Object.assign({ on: false }, f)),
    anthologies: ANTHOLOGY_OPTIONS.map((a) => Object.assign({ on: false }, a)),
    cipaiQuery: '',
    cipaiList: [],
    cipaiId: -1,
    cipaiName: '',
    items: [],
    total: 0,
    loading: false,
    hasMore: false,
    missing: [],
    error: '',
  },

  onLoad() {
    this.stars = data.getStars();
    this.search = getSearch();
    this.setData({ cipaiList: this.search.listCipai('').slice(0, 16) });
    this.run();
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
    const tab = e.currentTarget.dataset.tab;
    if (tab === this.data.tab) return;
    this.setData({ tab });
    this.run();
  },
  toggleDynasty(e) {
    const k = Number(e.currentTarget.dataset.k);
    this.setData({ [`dynasties[${k}].on`]: !this.data.dynasties[k].on });
    this.run();
  },
  chooseGenre(e) {
    const genre = Number(e.currentTarget.dataset.code);
    this.setData({ genre, cipaiId: genre === C.GENRE.CI ? this.data.cipaiId : -1 });
    this.run();
  },
  toggleForm(e) {
    const k = Number(e.currentTarget.dataset.k);
    this.setData({ [`forms[${k}].on`]: !this.data.forms[k].on });
    this.run();
  },
  toggleAnthology(e) {
    const k = Number(e.currentTarget.dataset.k);
    this.setData({ [`anthologies[${k}].on`]: !this.data.anthologies[k].on });
    this.run();
  },
  onCipaiInput(e) {
    const q = e.detail.value;
    this.setData({ cipaiQuery: q, cipaiList: this.search.listCipai(q).slice(0, 24) });
  },
  chooseCipai(e) {
    const id = Number(e.currentTarget.dataset.id);
    const same = id === this.data.cipaiId;
    this.setData({ cipaiId: same ? -1 : id, cipaiName: same ? '' : e.currentTarget.dataset.name });
    this.run();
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

  run() {
    const token = (this.token = (this.token || 0) + 1);
    this.offset = 0;
    this.setData({ loading: true, error: '', items: [], total: 0, hasMore: false, missing: [] });
    this.fetchPage(token, true);
  },

  loadMore() {
    if (!this.data.hasMore || this.data.loading) return;
    this.setData({ loading: true });
    this.fetchPage(this.token, false);
  },

  fetchPage(token, reset) {
    const f = this.filters();
    if (this.data.tab === 'poets') {
      const res = this.search.searchPoets(this.data.query, { dynasties: f.dynasties, offset: this.offset, limit: PAGE });
      this.applyPage(token, reset, res.total, res.items.map((it) => this.poetItem(it)), []);
      return;
    }
    this.search
      .searchPoems(this.data.query, f, { offset: this.offset, limit: PAGE })
      .then((res) => this.applyPage(token, reset, res.total, res.items.map((r) => this.poemItem(r)), res.missingDynasties))
      .catch((err) => token === this.token && this.setData({ loading: false, error: err.message || '搜索出错' }));
  },

  applyPage(token, reset, total, items, missing) {
    if (token !== this.token) return;
    const start = reset ? 0 : this.data.items.length;
    const patch = { loading: false, total, hasMore: start + items.length < total };
    if (reset) {
      patch.items = items;
      patch.missing = missing.map((d) => C.DYNASTIES[d].name);
    } else {
      items.forEach((it, k) => (patch[`items[${start + k}]`] = it));
    }
    this.offset = start + items.length;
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
    const { poet, poem } = e.currentTarget.dataset;
    const payload = { poetIndex: Number(poet), from: 'search' };
    if (Number(poem) >= 0) payload.poemIndex = Number(poem);
    const channel = this.getOpenerEventChannel && this.getOpenerEventChannel();
    if (channel && channel.emit) channel.emit('openPoet', payload);
    wx.navigateBack();
  },

  goOffline() {
    wx.navigateTo({ url: '/pages/offline/index' });
  },
});
