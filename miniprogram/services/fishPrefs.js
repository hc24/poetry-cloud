// Small preferences of 从云里捞诗, kept in the main package (the rest of the fishing code is in pkg-data/fishing.js).

const PREFS_KEY = 'shiyun:fish:v1';

/** Tiny preference store: a light vibration on a successful catch (on by default, one switch to turn it off) and the one-time favorites hint. */
function createFishPrefs(options) {
  const storage = (options && options.storage) || {
    get(key) {
      try {
        return wx.getStorageSync(key) || null;
      } catch (err) {
        return null;
      }
    },
    set(key, value) {
      try {
        wx.setStorageSync(key, value);
      } catch (err) {
        // Keep going without persistence.
      }
    },
  };
  return {
    haptic: () => (storage.get(PREFS_KEY) || {}).haptic !== false,
    setHaptic(on) {
      storage.set(PREFS_KEY, Object.assign({}, storage.get(PREFS_KEY) || {}, { haptic: !!on }));
    },
    /** The one-time "已收藏，可在「我的收藏」查看" line. */
    favHintSeen: () => (storage.get(PREFS_KEY) || {}).favHint === true,
    /** The one-time "上下滑动，看更多" line on the fish card. */
    swipeHintSeen: () => (storage.get(PREFS_KEY) || {}).swipeHint === true,
    markSwipeHintSeen() {
      storage.set(PREFS_KEY, Object.assign({}, storage.get(PREFS_KEY) || {}, { swipeHint: true }));
    },
    markFavHintSeen() {
      storage.set(PREFS_KEY, Object.assign({}, storage.get(PREFS_KEY) || {}, { favHint: true }));
    },
  };
}

module.exports = { PREFS_KEY, createFishPrefs };
