// "每日诗云" behaviour of the galaxy page, kept apart from the core page file: today's star,
// light-up map, milestones, streak whispers, nebula skins and the 诗签 poster. Mixed into Page().
const C = require('../../shared/constants');
const progress = require('../../services/progress');
const daily = require('../../services/daily');
const { getOfflineStore } = require('../../services/offlineStore');
const { getSkin, nebulaCss } = require('../../shared/skins');
const { dateLabel } = require('../../shared/poster');
const share = require('../../shared/share');
const { createDockState } = require('../../services/dock');

const FLY_MS = 3600;
const DAILY_DELAY_MS = 1200;
const DAILY_AUTO_HIDE_MS = 20000;
const WHISPER_MS = 4200;
const BLOOM_MS = 5200;
const ORBIT_MAX = 30;

function dateText(dateKey) {
  const [, m, d] = dateKey.split('-').map(Number);
  return `${m}月${d}日`;
}

const journeyData = {
  nebula: '',
  skinId: 'midnight',
  daily: null,
  dailyVisible: false,
  dailyDateText: '',
  dailyDynasty: '',
  halo: { show: false, x: 0, y: 0, days: 0 },
  dots: { daily: false, progress: false, game: false },
  dockCaptions: false,
  dockHint: false,
  journeyOpen: false,
  posterOpen: false,
  posterSpec: null,
  whisper: '',
  bloom: false,
};

const journeyMethods = {
  /* ---------- lifecycle hooks called from the page ---------- */
  journeyLoad() {
    this.dailyState = daily.createDailyState();
    this.interaction = 0;
    this.pendingLit = -1;
    this.dailyToken = 0;
    this.dockState = createDockState();
    const launch = this.dockState.beginLaunch();
    this.setData({ dockCaptions: launch.captions, dockHint: launch.hint });
    this.applySkin(progress.getSummary().skins.selected);
    this.refreshDots();
    this.offProgress = progress.subscribe((e) => this.onProgress(e));
  },

  journeyReady() {
    if (!this.engine || !this.stars) return;
    this.engine.setLitStars(progress.litFlags(this.stars));
    this.engine.setSkin(this.skinPayload());
    if (!this.data.showOnboarding) this.scheduleDaily();
  },

  journeyUnload() {
    if (this.offProgress) this.offProgress();
    this.offProgress = null;
    ['dailyTimer', 'dailyHideTimer', 'whisperTimer', 'bloomTimer'].forEach((k) => clearTimeout(this[k]));
  },

  /* ---------- skins ---------- */
  skinPayload() {
    const skin = getSkin(this.data.skinId);
    return { tint: skin.tint, clear: skin.clear };
  },

  applySkin(id) {
    const skin = getSkin(id);
    this.setData({ skinId: skin.id, nebula: nebulaCss(skin) });
    if (this.engine) this.engine.setSkin({ tint: skin.tint, clear: skin.clear });
  },

  onSkinChange(e) {
    this.applySkin(e.detail.id);
  },

  /* ---------- dock: attention dots and the one-time hint ---------- */
  refreshDots() {
    if (!this.dockState) return;
    const dots = this.dockState.dots(progress.getSummary(), progress.dateKey());
    const cur = this.data.dots;
    if (dots.daily !== cur.daily || dots.progress !== cur.progress || dots.game !== cur.game) this.setData({ dots });
  },

  onDockDaily() {
    this.dockState.markDailySeen(progress.dateKey());
    this.refreshDots();
    this.onDailyEntry();
  },

  onDockHintShown() {
    this.dockState.markHintDone();
  },

  onDailyClose() {
    this.dockState.markDailySeen(progress.dateKey());
    this.refreshDots();
    this.hideDaily();
  },

  /* ---------- progress events ---------- */
  onProgress(event) {
    if (event.type === 'milestone' || event.type === 'unlock' || event.type === 'game') this.refreshDots();
    if (event.type === 'milestone') this.celebrate(event.milestone);
    else if (event.type === 'unlock') this.whisperText(`解锁新的星云：${event.skins.map((id) => getSkin(id).name).join('、')}`);
  },

  /** The poet sheet showed this poet's poems: they stay lit from now on. */
  onSheetViewed(e) {
    if (!this.stars) return;
    const i = e.detail.poetIndex;
    const res = progress.markPoetRead(this.stars.poetIdAt(i));
    // The engine is paused behind the open sheet, so the glow-up plays once the sheet closes.
    if (res.newlyLit) this.pendingLit = i;
    // A poem opened from search arrives expanded: that is a read too.
    if (this.data.focusPoemIndex >= 0) progress.markPoemRead(this.stars.poetIdAt(i), this.data.focusPoemIndex);
  },

  afterSheetClose() {
    const i = this.pendingLit;
    this.pendingLit = -1;
    if (i >= 0 && this.engine) setTimeout(() => this.engine && this.engine.lightUp(i), 300);
  },

  celebrate(n) {
    this.setData({ bloom: false, whisper: '' }, () => this.setData({ bloom: true, whisper: `第 ${n} 颗星亮了` }));
    clearTimeout(this.bloomTimer);
    clearTimeout(this.whisperTimer);
    this.bloomTimer = setTimeout(() => this.setData({ bloom: false }), BLOOM_MS);
    this.whisperTimer = setTimeout(() => this.setData({ whisper: '' }), WHISPER_MS);
  },

  whisperText(text) {
    this.setData({ whisper: '' }, () => this.setData({ whisper: text }));
    clearTimeout(this.whisperTimer);
    this.whisperTimer = setTimeout(() => this.setData({ whisper: '' }), WHISPER_MS);
  },

  /* ---------- today's star ---------- */
  scheduleDaily() {
    clearTimeout(this.dailyTimer);
    this.dailyTimer = setTimeout(() => this.showDaily({ auto: true }), DAILY_DELAY_MS);
  },

  async showDaily(opts) {
    if (!this.engine || !this.stars) return;
    const dateKey = progress.dateKey();
    if (opts.auto && this.dailyState.shownOn(dateKey)) return;
    if (this.data.poetIndex >= 0 || this.data.showOnboarding || this.data.journeyOpen || this.data.posterOpen) return;
    const token = (this.dailyToken += 1);
    let today = this.dailyCache && this.dailyCache.dateKey === dateKey ? this.dailyCache : null;
    if (!today) {
      today = await daily.resolveDaily({
        stars: this.stars,
        dateKey,
        getPoems: (i) => getOfflineStore().getPoetPoems(i, { allowNetwork: false }),
      });
    }
    if (!today || token !== this.dailyToken || !this.engine) return;
    this.dailyCache = today;
    // Today's star sits in a hidden dynasty: the automatic visit is skipped (it would rewrite the choice every day); the dock entry shows the dynasty.
    if (this.filterHidesDynasty(today.dynasty)) {
      if (opts.auto) return;
      await this.filterShowDynasty(today.dynasty);
    }
    this.dailyState.markShown(dateKey);
    progress.recordActivity('daily');
    this.setData({
      daily: today,
      dailyDateText: dateText(dateKey),
      dailyDynasty: C.DYNASTIES[today.dynasty].name,
      dailyVisible: false,
      halo: { show: false, x: 0, y: 0, days: 0 },
    });
    clearTimeout(this.dailyHideTimer);
    const before = this.interaction;
    this.engine.start();
    await this.engine.flyTo(today.poetIndex, { durationMs: FLY_MS });
    if (token !== this.dailyToken || !this.engine) return;
    const untouched = this.interaction === before;
    const p = this.engine.project(today.poetIndex);
    const days = Math.min(ORBIT_MAX, progress.getSummary().streak.current);
    this.setData({ dailyVisible: true, halo: untouched && p.visible ? { show: true, x: Math.round(p.x), y: Math.round(p.y), days } : { show: false, x: 0, y: 0, days: 0 } });
    this.dailyHideTimer = setTimeout(() => this.hideDaily(), DAILY_AUTO_HIDE_MS);
    // The card is on screen: today's star counts as seen, auto-popup included.
    this.dockState.markDailySeen(dateKey);
    this.refreshDots();
  },

  hideDaily() {
    clearTimeout(this.dailyHideTimer);
    this.dailyToken += 1;
    if (this.data.dailyVisible || this.data.halo.show) this.setData({ dailyVisible: false, halo: { show: false, x: 0, y: 0, days: 0 } });
  },

  onDailyEntry() {
    if (this.data.dailyVisible) this.hideDaily();
    else this.showDaily({ auto: false });
  },

  onDailyOpen() {
    const today = this.data.daily;
    if (!today) return;
    this.dockState.markDailySeen(today.dateKey);
    this.refreshDots();
    this.hideDaily();
    this.openPoet(today.poetIndex, -1);
  },

  /* ---------- 诗签 poster and sharing ---------- */
  onDailyPoster() {
    const today = this.data.daily;
    if (!today) return;
    this.dockState.markDailySeen(today.dateKey);
    this.refreshDots();
    this.hideDaily();
    const skin = getSkin(this.data.skinId);
    this.posterKind = 'daily';
    this.posterPath = '';
    this.setData({
      posterOpen: true,
      posterSpec: {
        poet: today.name,
        dynasty: C.DYNASTIES[today.dynasty].name,
        title: today.title,
        lines: today.lines,
        dateKey: today.dateKey,
        dateLabel: dateLabel(today.dateKey),
        tint: skin.tint,
        clear: skin.clear,
        glow: skin.glow,
      },
    });
  },

  onPosterReady(e) {
    this.posterPath = e.detail.path;
  },

  onPosterClose() {
    this.setData({ posterOpen: false });
  },

  /** Share card for the open poster (今日之星 诗签 or 捞到的诗), or null when it is not on screen. */
  posterShare() {
    if (!this.data.posterOpen || !this.posterPath) return null;
    if (this.posterKind === 'fish') {
      const last = this.fishRecent && this.fishRecent[this.fishRecent.length - 1];
      return last ? share.fishMessage(last, this.posterPath) : null;
    }
    const today = this.data.daily;
    if (!today) return null;
    return share.dailyMessage(today, this.posterPath);
  },

  /* ---------- progress panel ---------- */
  openJourney() {
    this.hideDaily();
    this.dockState.markProgressSeen(progress.getSummary());
    this.refreshDots();
    this.setData({ journeyOpen: true });
    if (this.engine) this.engine.stop();
  },

  closeJourney() {
    this.setData({ journeyOpen: false });
    if (this.engine && this.data.poetIndex < 0) this.engine.start();
    this.filterAfterPanel();
  },
};

module.exports = { journeyData, journeyMethods, dateText };
