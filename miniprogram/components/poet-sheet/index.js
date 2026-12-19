// Half-screen poet card. Props: PoetSheetProps, events: PoetSheetEvents (types/contracts.d.ts).
const data = require('../../data/index');
const C = require('../../shared/constants');
const { getOfflineStore } = require('../../services/offlineStore');
const { getSettings } = require('../../services/settings');
const { loadRelations, peekRelations, relationsLoadError } = require('../../services/relations');
const { loadFacts, peekFacts } = require('../../services/poetFacts');
const { poetRank, rankText } = require('../../shared/poetRank');
const { diagnosticsOn, missingFile } = require('../../services/debug');
const { bioLayout, linesHeightPx, estimateLines } = require('../../shared/bioClamp');
const { sheetTiers, DEFAULT_TIER } = require('../../shared/sheetTiers');
const { createFishPrefs } = require('../../services/fishPrefs');
const { loadCollections } = require('../../services/collections');
const { collectForms, collectThemes, filterPoetPoems } = require('./filter');

const PAGE = 100;
const MAX_FRIENDS = 6;
const BIO_TRANSITION_MS = 420;

function windowInfo() {
  try {
    return wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  } catch (err) {
    return {};
  }
}

function windowWidth() {
  return windowInfo().windowWidth || 375;
}

const ERROR_TEXT = {
  NO_SERVER: '还没有配置诗库服务器，暂时只能读内置的名家精选。',
  NETWORK: '网络不太顺畅，诗作没取回来。',
  HTTP: '诗库服务器暂时不可用。',
  CORRUPT: '诗作文件校验失败。',
  VERSION: '诗库版本与小程序不一致，请更新小程序。',
};

Component({
  properties: {
    poetIndex: { type: Number, value: -1 },
    focusPoemIndex: { type: Number, value: -1 },
    collection: String,
  },

  data: {
    open: false,
    name: '',
    dynastyName: '',
    dynastyColor: '#fff',
    poemCount: 0,
    famous: false,
    bio: '',
    bioLoading: false,
    bioExpanded: false,
    state: 'idle',
    errorCode: '',
    errorText: '',
    source: '',
    complete: true,
    loadedCount: 0,
    poems: [],
    hasMore: false,
    remaining: 0,
    colName: '',
    colAll: false,
    shown: 0,
    searchQuery: '',
    formFilter: '',
    themeFilter: '',
    charFilter: '',
    formChips: [],
    themeChips: [],
    hasFilter: false,
    expanded: {},
    scrollInto: '',
    packId: '',
    packName: '',
    friends: [],
    friendsNote: '',
    // Facts: rank from the star table, the rest from pkg-data (may arrive late).
    rankText: '',
    genre: null,
    genreSel: -1,
    genreNote: '',
    chars: [],
    ident: '',
    // Biography: collapsed to three lines until the text is known to be longer, then a toggle.
    bioLong: false,
    bioClamp: true,
    bioMax: 0,
    // Snap tiers (drag.wxs): 0 收起, 1 半屏, 2 全屏. The sheet is full height; lower tiers slide it down.
    tier: DEFAULT_TIER,
    fullH: 540,
    snaps: [0, 0, 0, 600],
    safePad: 0,
  },

  observers: {
    poetIndex(i) {
      if (i >= 0) this.load(i);
      // Closed: the next opening starts at the half tier again.
      else this.setData({ open: false, tier: DEFAULT_TIER, safePad: this.tiers ? this.tiers.snaps[DEFAULT_TIER] : 0 });
    },
    collection() {
      if (this.properties.poetIndex >= 0 && this.allPoems && this.allPoems.length) this.setData({ colAll: false }, () => this.show(this.token));
    },
  },

  lifetimes: {
    attached() {
      this.measureTiers();
    },
  },

  methods: {
    measureTiers() {
      const t = (this.tiers = sheetTiers(windowInfo().windowHeight || 667));
      this.setData({ fullH: t.fullH, snaps: t.snaps, safePad: t.snaps[this.data.tier] });
    },

    /** drag.wxs settled on a tier. The page re-frames the star map for the strip left above the sheet. */
    onSnap(e) {
      this.setTier(e.tier);
    },

    setTier(tier) {
      const t = this.tiers || sheetTiers(667);
      // The scroll area is the full sheet height; the part below the screen is padding, so its end stays reachable.
      this.setData({ tier, safePad: t.snaps[tier] });
      this.triggerEvent('tier', { tier, visible: t.visible[tier] });
    },

    /** Top-right expand/collapse button toggles between full screen and the default half tier. */
    toggleExpand() {
      this.setTier(this.data.tier === 2 ? DEFAULT_TIER : 2);
    },

    load(i) {
      const stars = data.getStars();
      if (!stars) return this.setData({ open: false });
      const dyn = C.DYNASTIES[stars.dynasty[i]];
      const token = (this.token = (this.token || 0) + 1);
      this.allPoems = [];
      this.baseList = [];
      this.list = [];
      this.themeIdSets = new Map();
      this.setData({
        colName: '',
        colAll: false,
        open: true,
        name: stars.nameAt(i),
        dynastyName: dyn.name,
        dynastyColor: dyn.color,
        poemCount: stars.poemCounts[i],
        famous: (stars.flags[i] & C.POET_FLAG.FAMOUS) !== 0,
        bio: '',
        bioLoading: (stars.flags[i] & C.POET_FLAG.HAS_BIO) !== 0,
        bioExpanded: false,
        bioLong: false,
        bioClamp: true,
        bioMax: Math.round(linesHeightPx(windowWidth())),
        state: 'loading',
        poems: [],
        hasMore: false,
        remaining: 0,
        searchQuery: '',
        formFilter: '',
        themeFilter: '',
        charFilter: '',
        formChips: [],
        themeChips: [],
        hasFilter: false,
        expanded: {},
        scrollInto: 'sheet-top',
        packId: C.PACK_IDS.dynasty(dyn.slug),
        packName: dyn.name,
        friends: [],
        friendsNote: '',
        rankText: rankText(poetRank(stars, i)),
        genre: null,
        genreSel: -1,
        genreNote: '',
        chars: [],
        ident: '',
      });

      if (stars.flags[i] & C.POET_FLAG.HAS_BIO) {
        data
          .getBios()
          .then((bios) => token === this.token && this.setData({ bio: bios.bioAt(i), bioLoading: false }, () => this.measureBio(token)))
          .catch(() => token === this.token && this.setData({ bioLoading: false }));
      }
      this.loadPoems(i, token);
      this.loadFriends(i, token);
      this.loadFacts(i, token);
    },

    loadFacts(i, token) {
      const show = (facts) => {
        if (token !== this.token || !facts) return;
        const f = facts.get(i);
        this.setData({ genre: f.genre, genreSel: -1, genreNote: f.genre ? f.genre.top : '', chars: f.chars, ident: f.ident });
      };
      const ready = peekFacts();
      if (ready) show(ready);
      else loadFacts().then(show);
    },

    /** Tap / long-press a genre segment: its exact number; the same one again goes back to the top three. */
    tapGenre(e) {
      const g = this.data.genre;
      if (!g) return;
      const k = Number(e.currentTarget.dataset.k);
      if (k === this.data.genreSel) return this.setData({ genreSel: -1, genreNote: g.top });
      const seg = g.segs.find((s) => s.k === k);
      if (seg) this.setData({ genreSel: k, genreNote: `${seg.full} ${seg.n} 首 · ${seg.pct}%` });
    },

    /** 诗友: the strongest related poets, each with the relation in a word. Needs the relation data (pkg-data). */
    loadFriends(i, token) {
      const show = (index) => {
        if (token !== this.token) return;
        const stars = data.getStars();
        const friends = index
          ? index.neighbors(i).slice(0, MAX_FRIENDS).map((n) => ({ index: n.to, name: stars.nameAt(n.to), rel: n.chip, color: C.DYNASTIES[stars.dynasty[n.to]].color }))
          : [];
        const note = friends.length || !diagnosticsOn() ? '' : index ? '诗友: 无记录' : `诗友: ${missingFile(relationsLoadError()) ? `缺少 ${missingFile(relationsLoadError())}` : '数据未加载'}`;
        this.setData({ friends, friendsNote: note });
      };
      const ready = peekRelations();
      if (ready) show(ready);
      else loadRelations().then(show);
    },

    openFriend(e) {
      // A light tick, with the same switch as the other haptics (the favorites panel).
      if (wx.vibrateShort && createFishPrefs().haptic()) wx.vibrateShort({ type: 'light' });
      this.triggerEvent('openpoet', { poetIndex: Number(e.currentTarget.dataset.i) });
    },

    loadPoems(i, token) {
      const allowNetwork = getSettings().mode === 'poems';
      getOfflineStore()
        .getPoetPoems(i, { allowNetwork })
        .then((res) => {
          if (token !== this.token) return;
          this.allPoems = res.poems;
          const focus = this.properties.focusPoemIndex;
          const focusAt = focus >= 0 ? res.poems.findIndex((p) => p.i === focus) : -1;
          if (focusAt > 0) {
            const [f] = this.allPoems.splice(focusAt, 1);
            this.allPoems.unshift(f);
          }
          const expanded = {};
          if (focusAt >= 0) expanded[focus] = true;
          this.setData({
            state: 'ready',
            source: res.source,
            complete: res.complete,
            loadedCount: res.poems.length,
            expanded,
            scrollInto: focusAt >= 0 ? `poem-${focus}` : 'sheet-top',
          });
          this.show(token);
          if (res.poems.length) this.triggerEvent('viewed', { poetIndex: i });
        })
        .catch((err) => {
          if (token !== this.token) return;
          const code = !allowNetwork && err.code === 'NETWORK' ? 'POETS_MODE' : err.code || 'NETWORK';
          this.setData({ state: 'error', errorCode: code, errorText: ERROR_TEXT[code] || '' });
        });
    },

    // All poems, or under a 选本 / 主题 only the selected ones (pkg-data/collections-lib.js).
    show(token) {
      const pick = this.properties.collection;
      const poetIndex = this.properties.poetIndex;
      const put = (r, cols) => {
        if (token !== this.token) return;
        const baseList = (this.baseList = r && r.list && !this.data.colAll ? r.list : this.allPoems);
        const formChips = collectForms(baseList);
        const themes = collectThemes(cols, poetIndex, baseList);
        this.themeIdSets = themes.idSets;
        const patch = { colName: r ? r.label : '', formChips };
        if (cols !== undefined) patch.themeChips = themes.chips;
        if (this.data.formFilter && !formChips.some((f) => f.id === this.data.formFilter)) patch.formFilter = '';
        if (cols !== undefined && this.data.themeFilter && !themes.idSets.has(this.data.themeFilter)) patch.themeFilter = '';
        this.applyFilters(patch);
      };
      if (!pick) {
        put(null, undefined);
        loadCollections()
          .then((c) => {
            if (token !== this.token || !c) return;
            const themes = collectThemes(c, poetIndex, this.baseList || []);
            this.themeIdSets = themes.idSets;
            const patch = { themeChips: themes.chips };
            if (this.data.themeFilter && !themes.idSets.has(this.data.themeFilter)) {
              patch.themeFilter = '';
              this.applyFilters(patch);
            } else {
              this.setData(patch);
            }
          })
          .catch(() => {});
        return;
      }
      loadCollections().then((c) => put(c && c.filterPoems(pick, poetIndex, this.allPoems, this.properties.focusPoemIndex), c));
    },

    applyFilters(extra = {}) {
      const query = 'searchQuery' in extra ? extra.searchQuery : this.data.searchQuery;
      const form = 'formFilter' in extra ? extra.formFilter : this.data.formFilter;
      const theme = 'themeFilter' in extra ? extra.themeFilter : this.data.themeFilter;
      const ch = 'charFilter' in extra ? extra.charFilter : this.data.charFilter;
      const themeIds = theme && this.themeIdSets ? this.themeIdSets.get(theme) : null;
      const list = (this.list = filterPoetPoems(this.baseList || this.allPoems || [], { query, form, theme, themeIds, char: ch }));
      const first = list.slice(0, PAGE).map(view);
      const remaining = Math.max(0, list.length - first.length);
      this.setData({
        ...extra,
        poems: first,
        hasMore: remaining > 0,
        remaining,
        shown: list.length,
        hasFilter: Boolean(String(query || '').trim() || form || theme || ch),
      });
    },

    onSearchInput(e) {
      this.applyFilters({ searchQuery: (e && e.detail && e.detail.value) || '' });
    },

    clearSearch() {
      if (!this.data.searchQuery) return;
      this.applyFilters({ searchQuery: '' });
    },

    tapForm(e) {
      const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || '';
      const next = id === this.data.formFilter ? '' : id;
      this.applyFilters({ formFilter: next });
    },

    tapTheme(e) {
      const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || '';
      const next = id === this.data.themeFilter ? '' : id;
      this.applyFilters({ themeFilter: next });
    },

    tapChar(e) {
      const ch = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.ch) || '';
      const next = ch === this.data.charFilter ? '' : ch;
      this.applyFilters({ charFilter: next });
    },

    clearFilters() {
      this.applyFilters({ searchQuery: '', formFilter: '', themeFilter: '', charFilter: '' });
    },

    toggleAll() {
      this.setData({ colAll: !this.data.colAll }, () => this.show(this.token));
    },

    loadMore() {
      if (!this.data.hasMore) return;
      const n = this.data.poems.length;
      const next = this.list.slice(n, n + PAGE).map(view);
      const remaining = Math.max(0, this.list.length - (n + next.length));
      const patch = { hasMore: remaining > 0, remaining };
      next.forEach((p, k) => (patch[`poems[${n + k}]`] = p));
      this.setData(patch);
    },

    togglePoem(e) {
      const i = e.currentTarget.dataset.i;
      const open = !this.data.expanded[i];
      this.setData({ [`expanded.${i}`]: open });
      if (open) this.triggerEvent('poemread', { poetIndex: this.properties.poetIndex, poemIndex: Number(i) });
    },

    /** Measures the whole biography in a hidden, unclamped copy and decides whether it needs the toggle. */
    measureBio(token) {
      const width = windowWidth();
      const apply = (fullHeightPx) => {
        if (token !== this.token) return;
        const layout = bioLayout({ fullHeightPx, windowWidth: width });
        if (layout.long) this.setData({ bioLong: true, bioClamp: true, bioMax: Math.round(layout.collapsedPx) });
        // A short biography is shown whole: no clamp, no button.
        else this.setData({ bioLong: false, bioClamp: false, bioMax: layout.fullPx });
      };
      this.bioFullPx = 0;
      this.createSelectorQuery()
        .select('.bio-measure')
        .boundingClientRect((rect) => {
          if (rect && rect.height > 0) {
            this.bioFullPx = Math.ceil(rect.height);
            apply(rect.height);
          } else {
            // No measurement (rare): estimate from the character count instead.
            const lines = estimateLines(this.data.bio.length, rect && rect.width ? rect.width : width * 0.893, width);
            apply(linesHeightPx(width, lines));
            this.bioFullPx = Math.ceil(linesHeightPx(width, lines));
          }
        })
        .exec();
    },

    /** 展开 / 收起. The height animates with a CSS transition; the line clamp (ellipsis) is off while it is open. */
    toggleBio() {
      if (!this.data.bioLong) return;
      const expand = !this.data.bioExpanded;
      const token = this.token;
      clearTimeout(this.bioTimer);
      if (expand) {
        this.setData({ bioExpanded: true, bioClamp: false, bioMax: this.bioFullPx || this.data.bioMax });
      } else {
        this.setData({ bioExpanded: false, bioMax: Math.round(linesHeightPx(windowWidth())) });
        // The ellipsis comes back once the text has finished shrinking.
        this.bioTimer = setTimeout(() => token === this.token && !this.data.bioExpanded && this.setData({ bioClamp: true }), BIO_TRANSITION_MS);
      }
    },

    retry() {
      if (this.properties.poetIndex >= 0) {
        this.setData({ state: 'loading' });
        this.loadPoems(this.properties.poetIndex, this.token);
      }
    },

    requestPack() {
      this.triggerEvent('requestpack', { packId: this.data.packId });
    },

    requestMode() {
      this.triggerEvent('requestmode', { mode: 'poems' });
      setTimeout(() => this.retry(), 50);
    },

    close() {
      clearTimeout(this.bioTimer);
      this.token = (this.token || 0) + 1;
      this.setData({ open: false });
      setTimeout(() => this.triggerEvent('close', {}), 220);
    },

    onDragClosed() {
      this.close();
    },

    noop() {},
  },
});

function view(p) {
  const tag = p.r && p.r !== p.t ? p.r : C.FORM_NAMES[p.f] || C.GENRE_NAMES[p.g] || '';
  return { i: p.i, t: p.t, tag, first: p.p[0] || '', p: p.p, pr: p.pr || '', tang300: !!(p.fl & C.POEM_FLAG.TANG300), song300: !!(p.fl & C.POEM_FLAG.SONG300) };
}
