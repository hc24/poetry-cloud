// Settings stored under STORAGE_KEYS.SETTINGS (the only storage key shared across modules).
const { STORAGE_KEYS } = require('../shared/constants');

/** @type {import('../types/contracts').Settings} */
const DEFAULTS = { mode: 'poets', confirmCellular: true, onboarded: false, bgm: true };

const listeners = [];

/** @returns {import('../types/contracts').Settings} */
function getSettings() {
  let stored = null;
  try {
    stored = wx.getStorageSync(STORAGE_KEYS.SETTINGS);
  } catch (e) {
    stored = null;
  }
  return Object.assign({}, DEFAULTS, stored || {});
}

function updateSettings(patch) {
  const next = Object.assign(getSettings(), patch);
  wx.setStorageSync(STORAGE_KEYS.SETTINGS, next);
  listeners.slice().forEach((cb) => cb(next));
  return next;
}

function onSettingsChange(cb) {
  listeners.push(cb);
  return () => {
    const i = listeners.indexOf(cb);
    if (i >= 0) listeners.splice(i, 1);
  };
}

module.exports = { getSettings, updateSettings, onSettingsChange, DEFAULTS };
