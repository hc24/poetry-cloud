// Phone-side diagnostics: a toast per outcome of the relation lines, a fingerprint of the code and the relation data
// in the corner of the star map, and a grey note in the poet sheet when there are no 诗友. OFF by default in every
// build; console logs are always written. To switch them on (e.g. in the console of a connected phone):
//   wx.setStorageSync('shiyun:debug:v1', 'on')        // 'off' or removing the key turns them off again

const KEY = 'shiyun:debug:v1';
// Bump with every change that touches the relation chain, so the fingerprint shows which code a phone really runs
// (npm run doctor prints the line a phone should show).
const CODE_REV = 'r7';

function diagnosticsOn() {
  try {
    return wx.getStorageSync(KEY) === 'on';
  } catch (err) {
    return false;
  }
}

function toast(text) {
  if (!diagnosticsOn()) return;
  try {
    wx.showToast({ title: text, icon: 'none', duration: 2000 });
  } catch (err) {
    console.warn(`[relations] toast failed: ${text}`);
  }
}

/** Which pkg-data file a load error says is missing ('' if it does not say). */
function missingFile(message) {
  const m = /relations-lib\.js/.test(message) ? 'relations-lib.js' : /relations\.js/.test(message) ? 'relations.js' : '';
  return m && `pkg-data/${m}`;
}

module.exports = { CODE_REV, diagnosticsOn, toast, missingFile };
