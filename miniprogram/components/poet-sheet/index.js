// Half-screen poet card. Props: PoetSheetProps, events: PoetSheetEvents (types/contracts.d.ts).
const data = require('../../data/index');
const C = require('../../shared/constants');
const { getOfflineStore } = require('../../services/offlineStore');
const { getSettings } = require('../../services/settings');
const { loadRelations, peekRelations } = require('../../services/relations');

const PAGE = 30;
const MAX_FRIENDS = 6;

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
    expanded: {},
    scrollInto: '',
    packId: '',
    packName: '',
    friends: [],
  },

  observers: {
    poetIndex(i) {
      if (i >= 0) this.load(i);
      else this.setData({ open: false });
    },
  },

  methods: {
    load(i) {
      const stars = data.getStars();
      const dyn = C.DYNASTIES[stars.dynasty[i]];
      const token = (this.token = (this.token || 0) + 1);
      this.allPoems = [];
      this.setData({
        open: true,
        name: stars.nameAt(i),
        dynastyName: dyn.name,
        dynastyColor: dyn.color,
        poemCount: stars.poemCounts[i],
        famous: (stars.flags[i] & C.POET_FLAG.FAMOUS) !== 0,
        bio: '',
        bioLoading: (stars.flags[i] & C.POET_FLAG.HAS_BIO) !== 0,
        bioExpanded: false,
        state: 'loading',
        poems: [],
        hasMore: false,
        expanded: {},
        scrollInto: 'sheet-top',
        packId: C.PACK_IDS.dynasty(dyn.slug),
        packName: dyn.name,
        friends: [],
      });

      if (stars.flags[i] & C.POET_FLAG.HAS_BIO) {
        data
          .getBios()
          .then((bios) => token === this.token && this.setData({ bio: bios.bioAt(i), bioLoading: false }))
          .catch(() => token === this.token && this.setData({ bioLoading: false }));
      }
      this.loadPoems(i, token);
      this.loadFriends(i, token);
    },

    /** 诗友: the strongest related poets, each with the relation in a word. Needs the relation data (pkg-data). */
    loadFriends(i, token) {
      const show = (index) => {
        if (token !== this.token) return;
        const stars = data.getStars();
        const friends = index
          ? index.neighbors(i).slice(0, MAX_FRIENDS).map((n) => ({ index: n.to, name: stars.nameAt(n.to), rel: n.chip, color: C.DYNASTIES[stars.dynasty[n.to]].color }))
          : [];
        this.setData({ friends });
      };
      const ready = peekRelations();
      if (ready) show(ready);
      else loadRelations().then(show);
    },

    openFriend(e) {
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
            poems: this.allPoems.slice(0, PAGE).map(view),
            hasMore: this.allPoems.length > PAGE,
            expanded,
            scrollInto: focusAt >= 0 ? `poem-${focus}` : 'sheet-top',
          });
          if (res.poems.length) this.triggerEvent('viewed', { poetIndex: i });
        })
        .catch((err) => {
          if (token !== this.token) return;
          const code = !allowNetwork && err.code === 'NETWORK' ? 'POETS_MODE' : err.code || 'NETWORK';
          this.setData({ state: 'error', errorCode: code, errorText: ERROR_TEXT[code] || '' });
        });
    },

    loadMore() {
      if (!this.data.hasMore) return;
      const n = this.data.poems.length;
      const next = this.allPoems.slice(n, n + PAGE).map(view);
      const patch = { hasMore: n + next.length < this.allPoems.length };
      next.forEach((p, k) => (patch[`poems[${n + k}]`] = p));
      this.setData(patch);
    },

    togglePoem(e) {
      const i = e.currentTarget.dataset.i;
      const open = !this.data.expanded[i];
      this.setData({ [`expanded.${i}`]: open });
      if (open) this.triggerEvent('poemread', { poetIndex: this.properties.poetIndex, poemIndex: Number(i) });
    },

    toggleBio() {
      this.setData({ bioExpanded: !this.data.bioExpanded });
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
