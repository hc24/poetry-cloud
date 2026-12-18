const { getOfflineStore } = require('./services/offlineStore');
const audio = require('./services/audio');

App({
  onLaunch() {
    // Restore download state early so the galaxy page can show downloaded dynasties.
    getOfflineStore()
      .init()
      .catch(() => {});
    // 背景音乐：开着就从启动开始放，切后台时暂停，回前台接上。
    audio.init();
  },

  onShow() {
    audio.resume();
  },

  onHide() {
    audio.suspend();
  },
});
