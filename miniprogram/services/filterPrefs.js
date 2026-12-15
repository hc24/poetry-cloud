// The last dynasty selection of the star map, kept in wx storage under its own key (`shiyun:filter:v1`).
// Pure and testable: the storage is injectable.
const { ALL_MASK, normalize } = require('../shared/dynastySelect');

const STORAGE_KEY = 'shiyun:filter:v1';

function wxStorage() {
  return {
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
}

/** @param {{storage?: {get(key: string): any, set(key: string, value: any): void}}} [options] */
function createFilterPrefs(options) {
  const storage = (options && options.storage) || wxStorage();
  return {
    /** The saved mask; anything missing or malformed is "all". */
    mask() {
      const raw = storage.get(STORAGE_KEY);
      const m = raw && typeof raw === 'object' ? raw.mask : undefined;
      return Number.isInteger(m) && m > 0 && m <= ALL_MASK ? normalize(m) : ALL_MASK;
    },
    setMask(mask) {
      storage.set(STORAGE_KEY, { mask: normalize(mask) });
    },
  };
}

module.exports = { STORAGE_KEY, createFilterPrefs };
