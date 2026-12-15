// Offline library and settings: packs like a map app's offline cities.
const C = require('../../shared/constants');
const { getOfflineStore } = require('../../services/offlineStore');
const { getSettings, updateSettings } = require('../../services/settings');
const share = require('../../shared/share');

const DESCRIPTIONS = {
  'famous-selected': '唐诗三百首、宋词三百首等选本中的名篇，已内置',
  'famous-full': '入选名家的全部诗作',
  'dynasty-xianqin': '诗经、楚辞',
  'dynasty-hanwei': '曹操诗集',
  'dynasty-tang': '全唐诗',
  'dynasty-wudai': '花间集、南唐二主词',
  'dynasty-song': '全宋诗、全宋词',
  'dynasty-yuan': '元曲',
  'dynasty-qing': '纳兰性德',
};

function mb(bytes) {
  if (!bytes) return '0MB';
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

Page({
  data: {
    mode: 'poets',
    confirmCellular: true,
    hasServer: false,
    serverError: '',
    loading: true,
    usedText: '0MB',
    usedPercent: 0,
    recommended: [],
    dynasties: [],
    remainingText: '',
    anyDownloadable: false,
    focus: '',
  },

  onLoad(query) {
    share.enableMenu({ timeline: false });
    this.store = getOfflineStore();
    const s = getSettings();
    this.setData({ mode: s.mode, confirmCellular: s.confirmCellular, hasServer: this.store.hasServer(), focus: (query && query.focus) || '' });
    this.off = this.store.on('statechange', () => this.scheduleRefresh());
    this.store
      .init()
      .then(() => (this.store.hasServer() ? this.store.getManifest() : null))
      .catch((err) => this.setData({ serverError: err.message || '诗库服务器暂时连不上' }))
      .then(() => {
        this.setData({ loading: false });
        this.refresh();
      });
  },

  onShareAppMessage() {
    return share.appMessage(null, 'offline');
  },

  onUnload() {
    if (this.off) this.off();
    clearTimeout(this.refreshTimer);
  },

  scheduleRefresh() {
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refresh();
    }, 200);
  },

  refresh() {
    const entries = this.store.packEntries();
    const states = new Map(this.store.listPacks().map((s) => [s.id, s]));
    const card = (e) => {
      const s = states.get(e.id) || { status: 'none', bytesDone: 0, bytesTotal: e.bytes };
      const percent = e.bytes ? Math.min(100, Math.floor((s.bytesDone / e.bytes) * 100)) : 0;
      return {
        id: e.id,
        name: e.name,
        desc: DESCRIPTIONS[e.id] || '',
        size: e.id === C.PACK_IDS.FAMOUS_SELECTED ? '内置' : mb(e.bytes),
        counts: e.poets ? `${e.poets} 位诗人 · ${e.poems} 首` : '',
        status: s.status,
        builtin: !!s.builtin,
        percent,
        error: s.error ? s.error.message : '',
        color: e.dynasty !== undefined ? C.DYNASTIES[e.dynasty].color : '#f3d58a',
        focus: e.id === this.data.focus,
      };
    };
    const recommended = entries.filter((e) => e.kind !== 'dynasty').map(card);
    const dynasties = entries
      .filter((e) => e.kind === 'dynasty')
      .sort((a, b) => C.DYNASTY_ORDER.indexOf(a.dynasty) - C.DYNASTY_ORDER.indexOf(b.dynasty))
      .map(card);
    let remaining = 0;
    for (const e of entries) {
      const s = states.get(e.id);
      if (s && !s.builtin && s.status !== 'ready' && e.kind === 'dynasty') remaining += e.bytes - (s.bytesDone || 0);
    }
    this.setData({ recommended, dynasties, remainingText: mb(remaining), anyDownloadable: remaining > 0 && this.store.hasServer() });
    this.store.storageUsage().then((u) => {
      this.setData({ usedText: mb(u.usedBytes), usedPercent: Math.min(100, (u.usedBytes / u.quotaBytes) * 100) });
    });
  },

  /* ---------- settings ---------- */
  setMode(e) {
    const mode = e.currentTarget.dataset.mode;
    updateSettings({ mode, onboarded: true });
    this.setData({ mode });
  },
  toggleCellular(e) {
    updateSettings({ confirmCellular: e.detail.value });
    this.setData({ confirmCellular: e.detail.value });
  },

  /* ---------- packs ---------- */
  confirmNetwork() {
    return new Promise((resolve) => {
      if (!this.data.confirmCellular) return resolve(true);
      wx.getNetworkType({
        success: (r) => {
          if (r.networkType === 'wifi' || r.networkType === 'none') return resolve(r.networkType === 'wifi');
          wx.showModal({
            title: '正在使用移动网络',
            content: '下载离线包会消耗流量，确定继续吗？',
            confirmText: '继续下载',
            success: (m) => resolve(m.confirm),
            fail: () => resolve(false),
          });
        },
        fail: () => resolve(true),
      });
    });
  },

  async onAction(e) {
    const { id, action } = e.detail;
    if (action === 'pause') return this.store.pause(id);
    if (action === 'remove') {
      wx.showModal({
        title: '删除离线包？',
        content: '删除后这些诗作需要重新下载才能离线阅读。',
        confirmText: '删除',
        confirmColor: '#e06c75',
        success: (m) => m.confirm && this.store.remove(id).then(() => this.refresh()),
      });
      return;
    }
    if (action === 'download') {
      if (!(await this.confirmNetwork())) return;
      if (this.data.mode !== 'poems') {
        updateSettings({ mode: 'poems', onboarded: true });
        this.setData({ mode: 'poems' });
      }
      this.store.download(id).catch((err) => wx.showToast({ title: err.message || '下载失败', icon: 'none', duration: 2500 }));
    }
  },

  async downloadAll() {
    if (!(await this.confirmNetwork())) return;
    updateSettings({ mode: 'poems', onboarded: true });
    this.setData({ mode: 'poems' });
    for (const card of this.data.dynasties) {
      if (card.status !== 'ready') this.store.download(card.id).catch(() => {});
    }
  },
});
