// 诗云模式 on the galaxy page: toggles the engine's character cloud and shows the quiet counter
// (order of magnitude of all five-character quatrains versus the poems this reader has opened).
// Mixed into Page() like journey.js.
const progress = require('../../services/progress');
const { CLOUD_CHARS } = require('../../shared/cloud-chars');
const { renderAtlas } = require('../../shared/cloudAtlas');
const { describeQuatrains, cloudLine } = require('../../shared/quatrain');
const fishing = require('../../services/fishing');
const share = require('../../shared/share');
const C = require('../../shared/constants');
const { getOfflineStore } = require('../../services/offlineStore');
const { getSkin } = require('../../shared/skins');
const { dateLabel } = require('../../shared/poster');

const HIDE_COUNTER_MS = 1700;

const cloudData = {
  cloudOn: false,
  // Stays true a moment after the mode ends so the counter can fade out instead of vanishing.
  cloudShow: false,
  cloudExp: describeQuatrains().exponent,
  cloudRead: 0,
  cloudLine: '',
  fish: null,
  fishVisible: false,
  fishFav: false,
  fishStack: [],
  favOpen: false,
  favCount: 0,
  fishTip: '',
  fishHaptic: true,
};

const CHAR_LIST = Array.from(CLOUD_CHARS);
const RECENT_MAX = 5;

const cloudMethods = {
  cloudLoad() {
    this.fishPrefs = fishing.createFishPrefs();
    this.fishRecent = [];
    this.fishTaps = {};
    this.fishToken = 0;
    this.setData({ fishHaptic: this.fishPrefs.haptic(), favCount: progress.getSummary().favorites });
  },

  cloudUnload() {
    clearTimeout(this.cloudHideTimer);
    clearTimeout(this.fishTipTimer);
  },

  /** Renders the glyph atlas once, on first use: 256 characters on an offscreen canvas, uploaded as raw bytes. */
  ensureCloudAtlas() {
    if (this.cloudAtlasTried || !this.engine) return;
    this.cloudAtlasTried = true;
    try {
      const atlas = renderAtlas((w, h) => wx.createOffscreenCanvas({ type: '2d', width: w, height: h }), CLOUD_CHARS);
      if (atlas) this.engine.setCloudAtlas(atlas);
    } catch (err) {
      // No offscreen canvas: the cloud still works, as soft dots instead of characters.
    }
  },

  toggleCloud() {
    if (!this.engine) return;
    const on = !this.data.cloudOn;
    clearTimeout(this.cloudHideTimer);
    if (on) {
      this.ensureCloudAtlas();
      this.ensureFishIndex();
      this.refreshCloudCounter();
      this.setData({ cloudOn: true, cloudShow: true });
      this.engine.setCloudMode(true);
    } else {
      this.clearFish();
      this.setData({ cloudOn: false });
      this.engine.setCloudMode(false);
      this.cloudHideTimer = setTimeout(() => this.setData({ cloudShow: false }), HIDE_COUNTER_MS);
    }
  },

  refreshCloudCounter() {
    const read = progress.getSummary().poemsRead;
    this.setData({ cloudExp: describeQuatrains().exponent, cloudRead: read, cloudLine: cloudLine(read) });
  },

  /** The poet sheet expanded a poem: it counts as read. */
  onPoemRead(e) {
    if (!this.stars) return;
    progress.markPoemRead(this.stars.poetIdAt(e.detail.poetIndex), e.detail.poemIndex);
    if (this.data.cloudOn) this.refreshCloudCounter();
  },
};

Object.assign(cloudMethods, {
  /** Taps on the sky: a cloud character is fished, a star opens its poet, empty space puts the card away. */
  onEngineTap(e) {
    if (this.data.cloudOn) {
      // In 诗云模式 only characters respond; stars are not tappable and empty sky closes the card.
      if (e.cloudIndex >= 0) return this.fishAt(e.cloudIndex);
      this.clearFish();
      return undefined;
    }
    this.clearFish();
    if (e.poetIndex >= 0) this.openPoet(e.poetIndex, -1);
    return undefined;
  },

  /** The character index is built once, in the background, the first time the cloud is shown. */
  ensureFishIndex() {
    if (this.fishIndexPromise || !this.stars) return this.fishIndexPromise;
    this.fishIndexPromise = fishing
      .buildFishIndex({ stars: this.stars, chars: CLOUD_CHARS, getPoems: (i) => getOfflineStore().getPoetPoems(i, { allowNetwork: false }) })
      .catch(() => {
        this.fishIndexPromise = null;
        return null;
      });
    return this.fishIndexPromise;
  },

  async fishAt(particle) {
    if (!this.engine || !this.stars) return;
    const glyph = this.engine.cloudGlyphAt(particle);
    const ch = CHAR_LIST[glyph];
    if (!ch) return;
    const token = (this.fishToken += 1);
    this.engine.highlightCloud(particle);
    this.hideDaily();
    const index = await this.ensureFishIndex();
    if (token !== this.fishToken || !index) return;
    const tap = (this.fishTaps[ch] = (this.fishTaps[ch] || 0) + 1) - 1;
    const clause = fishing.pickLine(index, ch, { dateKey: progress.dateKey(), tap, recent: this.fishRecent.map((r) => r.id) });
    if (!clause) {
      this.whisperText('这个字今天还没捞到诗，换一个试试');
      return;
    }
    const entry = this.makeFishEntry(clause, ch);
    this.fishRecent = this.fishRecent.filter((r) => r.id !== entry.id).concat(entry).slice(-RECENT_MAX);
    progress.markPoemRead(entry.poetId, entry.poemIndex);
    this.refreshCloudCounter();
    if (this.fishPrefs.haptic() && wx.vibrateShort) wx.vibrateShort({ type: 'light' });
    this.setData({
      fish: entry,
      fishVisible: true,
      fishFav: progress.isFavorite(entry.id),
      fishStack: this.fishRecent.slice(0, -1).map((r) => ({ id: r.id, text: r.lines[0].replace(/[，。？！；、]$/, ''), poet: r.poet })),
    });
  },

  makeFishEntry(clause, ch) {
    const stars = this.stars;
    return {
      id: clause.id,
      ch,
      poetIndex: clause.poetIndex,
      poetId: stars.poetIdAt(clause.poetIndex),
      poemIndex: clause.poemIndex,
      poet: stars.nameAt(clause.poetIndex),
      dynasty: C.DYNASTIES[stars.dynasty[clause.poetIndex]].name,
      title: clause.title,
      lines: clause.lines,
      parts: clause.lines.map((l) => fishing.highlightParts(l, ch)),
    };
  },

  clearFish() {
    if (this.engine) this.engine.highlightCloud(-1);
    this.fishToken += 1;
    if (this.data.fishVisible || this.data.fishTip) this.setData({ fishVisible: false, fishTip: '' });
  },

  onFishFavorite() {
    const e = this.data.fish;
    if (!e) return;
    const on = progress.toggleFavorite({ id: e.id, poetId: e.poetId, poemIndex: e.poemIndex, title: e.title, poet: e.poet, dynasty: e.dynasty, lines: e.lines, ch: e.ch });
    this.setData({ fishFav: on, favCount: progress.getSummary().favorites });
    if (on && !this.fishPrefs.favHintSeen()) {
      this.fishPrefs.markFavHintSeen();
      this.setData({ fishTip: '已收藏，可在「我的收藏」查看' });
      clearTimeout(this.fishTipTimer);
      this.fishTipTimer = setTimeout(() => this.setData({ fishTip: '' }), 4400);
    }
  },

  onFishGoPoet() {
    const e = this.data.fish;
    if (!e) return;
    this.clearFish();
    this.flyAndOpen({ poetIndex: e.poetIndex, poemIndex: e.poemIndex });
  },

  /** The recent catches as one share card (poster-card renders it). */
  onFishShareStack() {
    if (!this.fishRecent.length) return;
    const skin = getSkin(this.data.skinId);
    const dateKey = progress.dateKey();
    this.posterKind = 'fish';
    this.posterPath = '';
    this.setData({
      posterOpen: true,
      posterSpec: {
        kind: 'fish',
        poet: '捞到的诗',
        dateKey,
        dateLabel: dateLabel(dateKey),
        entries: this.fishRecent.map((r) => ({ lines: r.lines, poet: r.poet, title: r.title, ch: r.ch })),
        tint: skin.tint,
        clear: skin.clear,
        glow: skin.glow,
      },
    });
  },

  /** Share card for the line on screen when the share button inside the fish card was tapped. */
  fishShare(e) {
    const entry = this.data.fish;
    if (!this.data.fishVisible || !entry || !e || e.from !== 'button') return null;
    return share.fishMessage(entry);
  },

  openFavorites() {
    this.clearFish();
    this.setData({ favOpen: true });
  },

  /** The "我的收藏" row of the progress panel. */
  onJourneyFavorites() {
    this.closeJourney();
    this.openFavorites();
  },

  closeFavorites() {
    this.setData({ favOpen: false, favCount: progress.getSummary().favorites });
  },

  onFavGoPoet(e) {
    this.setData({ favOpen: false });
    const poetIndex = this.stars ? this.stars.indexOfPoetId(e.detail.poetId) : -1;
    if (poetIndex >= 0) this.flyAndOpen({ poetIndex, poemIndex: e.detail.poemIndex });
  },

  onFavHaptic(e) {
    this.fishPrefs.setHaptic(e.detail.on);
    this.setData({ fishHaptic: e.detail.on });
  },
});

module.exports = { cloudData, cloudMethods };
