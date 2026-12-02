// Layout for a custom top bar that sits level with the native WeChat capsule (menu + close button)
// and stays to the left of it. All values are px.

const FALLBACK_CAPSULE = { width: 87, height: 32, rightGap: 7, topGap: 6 };
const GAP_TO_CAPSULE = 10;
const SIDE_MARGIN = 16;

function validRect(m) {
  return !!m && m.width > 0 && m.height > 0 && m.right > m.left && m.bottom > m.top;
}

/**
 * @param {{statusBarHeight?: number, windowWidth?: number, safeArea?: {left: number}}} win
 * @param {{left: number, right: number, top: number, bottom: number, width: number, height: number}|null} menu
 */
function computeTopbar(win, menu) {
  const statusBarHeight = win.statusBarHeight || 20;
  const windowWidth = win.windowWidth || 375;
  let rect = menu;
  if (!validRect(rect)) {
    const top = statusBarHeight + FALLBACK_CAPSULE.topGap;
    const left = windowWidth - FALLBACK_CAPSULE.rightGap - FALLBACK_CAPSULE.width;
    rect = { left, right: left + FALLBACK_CAPSULE.width, top, bottom: top + FALLBACK_CAPSULE.height, width: FALLBACK_CAPSULE.width, height: FALLBACK_CAPSULE.height };
  }
  const safeLeft = win.safeArea && win.safeArea.left > 0 ? win.safeArea.left : 0;
  return {
    statusBarHeight,
    top: Math.round(rect.top),
    height: Math.round(rect.height),
    left: safeLeft + SIDE_MARGIN,
    // Distance from the right screen edge to the controls: they end GAP_TO_CAPSULE px before the capsule.
    right: Math.max(SIDE_MARGIN, Math.round(windowWidth - rect.left + GAP_TO_CAPSULE)),
    capsuleLeft: Math.round(rect.left),
    // Y below the whole bar, for content that must not slide under it.
    bottom: Math.round(rect.bottom),
  };
}

function readTopbar() {
  const win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  let menu = null;
  try {
    menu = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null;
  } catch (err) {
    menu = null;
  }
  return computeTopbar(win, menu);
}

module.exports = { computeTopbar, readTopbar };
