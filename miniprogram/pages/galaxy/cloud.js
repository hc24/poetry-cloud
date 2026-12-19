// 诗云模式 on the galaxy page: toggles the engine's character cloud and shows the quiet counter
// (order of magnitude of all five-character quatrains versus the poems this reader has opened).
// Mixed into Page() like journey.js.
const progress = require('../../services/progress');
const { CLOUD_CHARS } = require('../../shared/cloud-chars');
const { createAtlasRenderer } = require('../../shared/cloudAtlas');
const { TRANSITION_MS } = require('../../shared/cloud');
const { describeQuatrains, cloudLine } = require('../../shared/quatrain');
const { createFishPrefs } = require('../../services/fishPrefs');
const share = require('../../shared/share');
const C = require('../../shared/constants');
const { getSkin } = require('../../shared/skins');
const { dateLabel } = require('../../shared/poster');

const HIDE_COUNTER_MS = 1700;
const GLYPHS_PER_FRAME = 32;

const cloudData = {
  cloudOn: false,
  // Stays true a moment after the mode ends so the counter can fade out instead of vanishing.
  cloudShow: false,
  cloudExp: describeQuatrains().exponent,
  cloudRead: 0,
  cloudLine: '',
  fish: null,
  fishItems: [],
  fishFocus: 0,
  fishSession: 0,
  fishSwipe: false,
  fishVisible: false,
  fishFav: false,
  fishStack: [],
  favOpen: false,
  favCount: 0,
  fishTip: '',
  fishHaptic: true,
};

// The fishing code lives in the data subpackage and is not needed to animate the cloud.
function loadFishing() {
  return typeof require.async === 'function' ? require.async('../../pkg-data/fishing.js') : Promise.resolve(require('../../pkg-data/fishing.js'));
}

const CHAR_LIST = Array.from(CLOUD_CHARS);
const RECENT_MAX = 5;
// A line counts as read once it has stayed in focus this long (fast flicks do not count lines passed over), or when acted on.
const READ_AFTER_MS = 600;
const SWIPE_HINT_MS = 4800;
// One light vibration each time the card snaps to another line, never more often than this.
const BUZZ_GAP_MS = 120;

const cloudMethods = {
  cloudLoad() {
    this.fishPrefs = createFishPrefs();
    this.fishRecent = [];
    this.fishItems = [];
    this.fishTaps = {};
    this.fishToken = 0;
    this.setData({ fishHaptic: this.fishPrefs.haptic(), favCount: progress.getSummary().favorites });
  },

  cloudReady() {
    this.cloudAtlasTried = false;
    const step = () => {
      this.cloudAtlasFrame = null;
      this.ensureCloudAtlas(GLYPHS_PER_FRAME);
      if (this.drawCloudAtlas) this.cloudAtlasFrame = this.canvas.requestAnimationFrame(step);
    };
    this.cloudAtlasFrame = this.canvas.requestAnimationFrame(step);
  },

  cloudUnload() {
    if (this.cloudAtlasFrame != null) this.canvas.cancelAnimationFrame(this.cloudAtlasFrame);
    this.drawCloudAtlas = null;
    this.fishToken += 1;
    clearTimeout(this.fishIndexTimer);
    clearTimeout(this.cloudHideTimer);
    clearTimeout(this.fishTipTimer);
    clearTimeout(this.fishReadTimer);
    clearTimeout(this.fishSwipeTimer);
  },

  /** Warm up across frames; an early tap finishes only the remaining glyphs before the transition starts. */
  ensureCloudAtlas(limit) {
    if (this.cloudAtlasTried || !this.engine) return;
    try {
      if (!this.drawCloudAtlas) {
        this.drawCloudAtlas = createAtlasRenderer((w, h) => wx.createOffscreenCanvas({ type: '2d', width: w, height: h }), CLOUD_CHARS);
      }
      if (this.drawCloudAtlas) {
        const atlas = this.drawCloudAtlas(limit);
        if (!atlas) return;
        this.engine.setCloudAtlas(atlas);
      }
    } catch (err) {
      // No offscreen canvas: the cloud still works, as soft dots instead of characters.
    }
    this.drawCloudAtlas = null;
    this.cloudAtlasTried = true;
  },

  toggleCloud() {
    if (!this.engine) return;
    const on = !this.data.cloudOn;
    clearTimeout(this.cloudHideTimer);
    clearTimeout(this.fishIndexTimer);
    if (on) {
      this.ensureCloudAtlas();
      this.refreshCloudCounter({ cloudOn: true, cloudShow: true });
      this.engine.setCloudMode(true);
      if (!this.fishIndexPromise) this.fishIndexTimer = setTimeout(() => this.ensureFishIndex(), TRANSITION_MS);
    } else {
      this.clearFish();
      this.setData({ cloudOn: false });
      this.engine.setCloudMode(false);
      this.filterAfterCloud();
      this.cloudHideTimer = setTimeout(() => this.setData({ cloudShow: false }), HIDE_COUNTER_MS);
    }
  },

  refreshCloudCounter(extra) {
    const read = progress.getSummary().poemsRead;
    this.setData({ ...extra, cloudRead: read, cloudLine: cloudLine(read) });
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
    // Empty sky closes the sheet (it no longer has a backdrop to tap).
    else if (this.data.poetIndex >= 0) this.onSheetClose();
    return undefined;
  },

  /** An early character tap can start the index before the scheduled warm-up. */
  ensureFishIndex() {
    clearTimeout(this.fishIndexTimer);
    if (this.fishIndexPromise || !this.stars) return this.fishIndexPromise;
    this.fishIndexPromise = loadFishing()
      .then((lib) => {
        this.fishing = lib;
        return lib.buildSelectedFishIndex({ stars: this.stars, chars: CLOUD_CHARS });
      })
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
    const clauses = this.fishing.pickLines(index, ch, { dateKey: progress.dateKey(), tap, recent: this.fishRecent.map((r) => r.id) });
    if (!clauses.length) {
      this.whisperText('这个字今天还没捞到诗，换一个试试');
      return;
    }
    const items = clauses.map((c) => this.makeFishEntry(c, ch));
    this.fishItems = items;
    if (this.fishPrefs.haptic() && wx.vibrateShort) wx.vibrateShort({ type: 'light' });
    const hint = items.length > 1 && !this.fishPrefs.swipeHintSeen();
    this.setData({
      fishItems: items,
      fishFocus: 0,
      fish: items[0],
      fishSession: this.data.fishSession + 1,
      fishVisible: true,
      fishFav: progress.isFavorite(items[0].id),
      fishStack: this.fishStackFor(items[0]),
      fishSwipe: hint,
    });
    if (hint) {
      this.fishPrefs.markSwipeHintSeen();
      clearTimeout(this.fishSwipeTimer);
      this.fishSwipeTimer = setTimeout(() => this.setData({ fishSwipe: false }), SWIPE_HINT_MS);
    }
    this.scheduleFishRead(items[0]);
  },

  /** Earlier catches (not the line on screen), as the faint stack above the card. */
  fishStackFor(current) {
    return this.fishRecent
      .filter((r) => r.id !== current.id)
      .map((r) => ({ id: r.id, text: r.lines[0].replace(/[，。？！；、]$/, ''), poet: r.poet }));
  },

  /** The user scrolled the card to another line. */
  onFishFocus(e) {
    const entry = this.fishItems[e.detail.index];
    if (!entry || entry.id === (this.data.fish && this.data.fish.id)) return;
    this.setData({ fishFocus: e.detail.index, fish: entry, fishFav: progress.isFavorite(entry.id), fishStack: this.fishStackFor(entry) });
    this.scheduleFishRead(entry);
    if (e.detail.source === 'touch') this.buzzFish();
  },

  /** Light haptic tick for a finger snap to a new line; honours the favorites panel switch and is throttled. */
  buzzFish() {
    const now = Date.now();
    if (!this.fishPrefs.haptic() || !wx.vibrateShort || now - (this.lastFishBuzz || 0) < BUZZ_GAP_MS) return;
    this.lastFishBuzz = now;
    wx.vibrateShort({ type: 'light' });
  },

  scheduleFishRead(entry) {
    clearTimeout(this.fishReadTimer);
    this.fishReadTimer = setTimeout(() => this.commitFish(entry), READ_AFTER_MS);
  },

  /** The line has been looked at (or acted on): it counts as read, joins the stack and updates the counter. */
  commitFish(entry) {
    if (!entry) return;
    clearTimeout(this.fishReadTimer);
    this.fishRecent = this.fishRecent.filter((r) => r.id !== entry.id).concat(entry).slice(-RECENT_MAX);
    progress.markPoemRead(entry.poetId, entry.poemIndex);
    this.refreshCloudCounter();
    if (this.data.fish && this.data.fish.id === entry.id) this.setData({ fishStack: this.fishStackFor(entry) });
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
      parts: clause.lines.map((l) => this.fishing.highlightParts(l, ch)),
    };
  },

  clearFish() {
    if (this.engine) this.engine.highlightCloud(-1);
    this.fishToken += 1;
    clearTimeout(this.fishReadTimer);
    if (this.data.fishVisible || this.data.fishTip) this.setData({ fishVisible: false, fishTip: '', fishSwipe: false });
  },

  onFishFavorite() {
    const e = this.data.fish;
    if (!e) return;
    this.commitFish(e);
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
    this.commitFish(e);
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
    this.commitFish(entry);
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
