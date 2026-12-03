// Phone-side diagnostics for development and trial builds: a toast per outcome, a fingerprint of the code and the
// relation data, and notes in the poet sheet. Never a single point of failure: when the build type cannot be read, diagnostics are ON.
// Switch: wx.setStorageSync('shiyun:debug:v1', 'off' | 'on') overrides the build type.

const KEY = 'shiyun:debug:v1';
// Bump with every change that touches the relation chain, so the fingerprint shows which code a phone really runs
// (npm run doctor prints the line a phone should show).
const CODE_REV = 'r6';

function diagnosticsOn() {
  try {
    const v = wx.getStorageSync(KEY);
    if (v === 'off' || v === false || v === 0 || v === '0') return false;
    if (v === 'on' || v === true || v === 1 || v === '1') return true;
  } catch (err) {
    // fall through to the build type
  }
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion !== 'release';
  } catch (err) {
    return true;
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
