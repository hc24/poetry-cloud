// Star map page. Data flow: docs/contracts.md section 11.
const { createEngine } = require('../../engine/index');
const data = require('../../data/index');
const C = require('../../shared/constants');
const config = require('../../config');
const { getOfflineStore } = require('../../services/offlineStore');
const { getSettings, updateSettings } = require('../../services/settings');
const { readTopbar } = require('../../shared/topbar');
const share = require('../../shared/share');
const { journeyData, journeyMethods } = require('./journey');
const { cloudData, cloudMethods } = require('./cloud');
const { filterData, filterMethods } = require('./filter');
const { relationsMethods } = require('./relations');

const LABEL_LIMIT = 14;
const LABEL_CANDIDATES = 300;

function windowInfo() {
  if (wx.getWindowInfo) return wx.getWindowInfo();
  return wx.getSystemInfoSync();
}

function touchList(e) {
  return (e.touches || []).map((t) => ({ id: t.identifier, x: t.x, y: t.y }));
}

Page({
  ...journeyMethods,
  ...cloudMethods,
  ...relationsMethods,
  ...filterMethods,

  data: {
    ...journeyData,
    ...cloudData,
    ...filterData,
    status: 'loading',
    errorMessage: '',
    poetIndex: -1,
    focusPoemIndex: -1,
    labels: [],
    labelsVisible: false,
    bar: { statusBarHeight: 20, top: 26, height: 32, left: 16, right: 110, bottom: 58 },
    showOnboarding: false,
    poetCount: 0,
    poemCount: 0,
  },

  onLoad(options) {
    this.setData({ bar: readTopbar() });
    share.enableMenu();
    // Deep link from a shared card: ?poet=<poetId> (friends: path query, Moments: query).
    const sharedPoet = options && options.poet;
    this.pendingPoetId = share.validPoetId(sharedPoet) ? sharedPoet : '';
    const settings = getSettings();
    if (!settings.onboarded) this.setData({ showOnboarding: true });
    this.journeyLoad();
    this.cloudLoad();
    this.filterLoad();
  },

  onReady() {
    this.initGalaxy();
  },

  initGalaxy() {
    let stars;
    try {
      stars = data.getStars();
    } catch (err) {
      this.fail(`星图数据加载失败：${err.message}`);
      return;
    }
    this.stars = stars;
    let poems = 0;
    for (let i = 0; i < stars.count; i++) poems += stars.poemCounts[i];
    this.setData({ poetCount: stars.count, poemCount: poems });
    this.labelCandidates = [];
    for (let i = 0; i < stars.count && this.labelCandidates.length < LABEL_CANDIDATES; i++) {
      if (stars.flags[i] & C.POET_FLAG.FAMOUS) this.labelCandidates.push(i);
    }

    wx.createSelectorQuery()
      .select('#galaxy')
      .fields({ node: true, size: true })
      .exec((res) => {
        const hit = res && res[0];
        if (!hit || !hit.node) {
          this.fail('当前微信版本不支持 WebGL 画布，请升级微信后再试');
          return;
        }
        const canvas = hit.node;
        const dpr = Math.min(config.MAX_PIXEL_RATIO, windowInfo().pixelRatio || 2);
        canvas.width = Math.round(hit.width * dpr);
        canvas.height = Math.round(hit.height * dpr);
        const gl = canvas.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: false });
        if (!gl) {
          this.fail('无法创建 WebGL 上下文');
          return;
        }
        this.canvas = canvas;
        this.size = { width: hit.width, height: hit.height, dpr };
        try {
          this.engine = createEngine(
            {
              gl,
              requestAnimationFrame: (cb) => canvas.requestAnimationFrame(cb),
              cancelAnimationFrame: (id) => canvas.cancelAnimationFrame(id),
              now: () => Date.now(),
            },
            { width: hit.width, height: hit.height, pixelRatio: dpr, stars }
          );
        } catch (err) {
          this.fail(`星图引擎启动失败：${err.message}`);
          return;
        }
        this.engine.on('tap', (e) => this.onEngineTap(e));
        this.engine.on('cameraChange', (e) => (e.auto ? this.updateLabels() : this.scheduleLabels()));
        this.engine.on('contextLost', () => this.fail('图形上下文已丢失，请重新进入页面'));
        this.engine.setDynastyHighlight(this.highlightMask());
        this.filterReady();
        this.relationsLoad();
        this.engine.start();
        this.setData({ status: 'ready' });
        this.scheduleLabels();
        this.journeyReady();
        this.openSharedPoet();
      });
  },

  openSharedPoet() {
    const id = this.pendingPoetId;
    this.pendingPoetId = '';
    if (!id || !this.stars) return;
    const poetIndex = this.stars.indexOfPoetId(id);
    if (poetIndex >= 0) {
      clearTimeout(this.dailyTimer);
      this.flyAndOpen({ poetIndex });
    }
  },

  fail(message) {
    this.setData({ status: 'error', errorMessage: message });
  },

  highlightMask() {
    // Poets-only mode: every dynasty bright. Poems mode: downloaded dynasties bright.
    if (getSettings().mode !== 'poems') return 0x7f;
    const mask = getOfflineStore().readyDynastyMask();
    return mask || 0x7f;
  },

  onShow() {
    this.refreshDots();
    const store = getOfflineStore();
    this.offMask = store.on('dynastymask', () => this.engine && this.engine.setDynastyHighlight(this.highlightMask()));
    if (this.engine) {
      this.engine.setDynastyHighlight(this.highlightMask());
      if (this.data.poetIndex < 0 && !this.data.journeyOpen) this.engine.start();
    }
  },

  onHide() {
    if (this.offMask) this.offMask();
    this.offMask = null;
    if (this.engine) this.engine.stop();
  },

  onUnload() {
    this.onHide();
    this.journeyUnload();
    this.cloudUnload();
    this.filterUnload();
    clearTimeout(this.labelTimer);
    if (this.engine) this.engine.dispose();
    this.engine = null;
  },

  /* ---------- touches ---------- */
  onTouchStart(e) {
    this.interaction = (this.interaction || 0) + 1;
    if (this.data.halo.show) this.setData({ halo: { show: false, x: 0, y: 0, days: 0 } });
    if (this.engine) this.engine.handleTouch('start', touchList(e));
  },
  onTouchMove(e) {
    if (this.engine) this.engine.handleTouch('move', touchList(e));
  },
  onTouchEnd(e) {
    if (this.engine) this.engine.handleTouch('end', touchList(e));
  },
  onTouchCancel(e) {
    if (this.engine) this.engine.handleTouch('cancel', touchList(e));
  },

  /* ---------- labels ---------- */
  scheduleLabels() {
    if (this.data.labelsVisible) this.setData({ labelsVisible: false });
    clearTimeout(this.labelTimer);
    this.labelTimer = setTimeout(() => this.updateLabels(), 180);
  },

  updateLabels() {
    if (!this.engine) return;
    const placed = [];
    const labels = [];
    const mask = this.highlightMask() & this.currentFilterMask();
    const labelTop = this.labelTop();
    const tryPlace = (i, selected) => {
      const p = this.engine.project(i);
      if (!p.visible || p.y < labelTop) return;
      for (const q of placed) if (Math.abs(q.x - p.x) < 64 && Math.abs(q.y - p.y) < 20) return;
      placed.push(p);
      labels.push({ i, name: this.stars.nameAt(i), x: Math.round(p.x), y: Math.round(p.y), selected });
    };
    if (this.data.poetIndex >= 0) tryPlace(this.data.poetIndex, true);
    for (const i of this.labelCandidates) {
      if (labels.length >= LABEL_LIMIT) break;
      if (i !== this.data.poetIndex && mask & (1 << this.stars.dynasty[i])) tryPlace(i, false);
    }
    this.setData({ labels, labelsVisible: true });
  },

  onLabelTap(e) {
    const i = Number(e.currentTarget.dataset.index);
    this.openPoet(i, -1);
  },

  /* ---------- poet sheet ---------- */
  openPoet(poetIndex, poemIndex) {
    if (!this.engine) return;
    this.hideDaily();
    this.engine.setSelected(poetIndex);
    const linked = this.relationsShow(poetIndex);
    const reveal = this.relationsReveal(poetIndex);
    this.setData({ poetIndex, focusPoemIndex: poemIndex >= 0 ? poemIndex : -1 });
    this.updateLabels();
    // The sheet covers most of the canvas; stop rendering to save battery (after the star has moved up and the lines have faded in).
    this.scheduleSheetStop(Math.max(reveal + 100, linked ? this.engine.linkSettleMs : 0));
  },

  onSheetClose() {
    this.setData({ poetIndex: -1, focusPoemIndex: -1 });
    this.relationsHide();
    if (this.engine) {
      this.engine.setSelected(-1);
      this.engine.start();
    }
    this.scheduleLabels();
    this.afterSheetClose();
  },

  onSheetOpenPoet(e) {
    this.flyAndOpen({ poetIndex: e.detail.poetIndex });
  },

  onRequestPack(e) {
    wx.navigateTo({ url: `/pages/offline/index?focus=${encodeURIComponent(e.detail.packId)}` });
  },

  onRequestMode() {
    this.chooseMode('poems');
  },

  /* ---------- navigation ---------- */
  goSearch() {
    wx.navigateTo({
      url: '/pages/search/index',
      events: {
        openPoet: (payload) => this.flyAndOpen(payload),
      },
    });
  },

  goOffline() {
    wx.navigateTo({ url: '/pages/offline/index' });
  },

  goGame() {
    wx.navigateTo({ url: '/pages/game/index' });
  },

  async flyAndOpen(payload) {
    if (!this.engine || !payload || payload.poetIndex < 0) return;
    if (this.data.poetIndex >= 0) this.setData({ poetIndex: -1 });
    this.filterShowPoet(payload.poetIndex);
    this.engine.start();
    this.engine.setSelected(payload.poetIndex);
    this.relationsShow(payload.poetIndex);
    await this.engine.flyTo(payload.poetIndex);
    this.openPoet(payload.poetIndex, payload.poemIndex === undefined ? -1 : payload.poemIndex);
  },

  /* ---------- first launch ---------- */
  chooseMode(mode) {
    updateSettings({ mode, onboarded: true });
    this.setData({ showOnboarding: false });
    if (this.engine) this.engine.setDynastyHighlight(this.highlightMask());
    this.scheduleDaily();
    if (mode === 'poems') {
      const store = getOfflineStore();
      if (!store.hasServer()) {
        wx.showToast({ title: '未配置诗库服务器，先看内置名家精选', icon: 'none', duration: 2500 });
        return;
      }
      wx.showModal({
        title: '下载「名家全作」？',
        content: '240 位名家的全部诗作，约 13MB，下载后可离线阅读。也可以稍后在「离线诗库」里按朝代下载。',
        confirmText: '下载',
        cancelText: '稍后',
        success: (r) => {
          if (r.confirm) {
            store.download(C.PACK_IDS.FAMOUS_FULL).catch((err) => wx.showToast({ title: err.message || '下载失败', icon: 'none' }));
            wx.navigateTo({ url: '/pages/offline/index' });
          }
        },
      });
    }
  },

  choosePoets() {
    this.chooseMode('poets');
  },

  choosePoems() {
    this.chooseMode('poems');
  },

  noop() {},

  /* ---------- sharing ---------- */
  sharedPoet() {
    const i = this.data.poetIndex;
    if (i < 0 || !this.stars) return null;
    return { name: this.stars.nameAt(i), poemCount: this.stars.poemCounts[i], poetId: this.stars.poetIdAt(i) };
  },

  onShareAppMessage(e) {
    return this.posterShare() || this.fishShare(e) || share.appMessage(this.sharedPoet(), 'app');
  },

  onShareTimeline() {
    return share.timeline(this.sharedPoet(), 'app');
  },
});
