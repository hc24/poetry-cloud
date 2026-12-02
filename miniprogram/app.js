const { getOfflineStore } = require('./services/offlineStore');

App({
  onLaunch() {
    // Restore download state early so the galaxy page can show downloaded dynasties.
    getOfflineStore()
      .init()
      .catch(() => {});
  },
});
