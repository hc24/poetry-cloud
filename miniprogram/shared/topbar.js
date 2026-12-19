// Layout for a custom top bar that sits level with the native WeChat capsule (menu + close button)
// and stays to the left of it. All values are px.

const FALLBACK_CAPSULE = { width: 87, height: 32, rightGap: 7, topGap: 6 };
const GAP_TO_CAPSULE = 10;
const SIDE_MARGIN = 16;
// The brand block is the title row (capsule height) plus the counters line under it (22rpx type, 1.5 line height).
const COUNTER_RPX = 22 * 1.5 + 4;
const STRIP_GAP = 6; // air between the counters and the dynasty strip
const STRIP_RPX = 76 + 42; // strip row plus its status line (components/dynasty-filter)
const CLOUD_GAP = 6; // strip block to cloud icon

function validRect(m) {
  return !!m && m.width > 0 && m.height > 0 && m.right > m.left && m.bottom > m.top;
}

/**
 * @param {{statusBarHeight?: number, windowWidth?: number, safeArea?: {left: number, right?: number}}} win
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
  const safeRight = (win.safeArea && windowWidth - (win.safeArea.right || windowWidth)) || 0;
  const stripTop = Math.round(rect.bottom + (COUNTER_RPX * windowWidth) / 750 + STRIP_GAP);
  const stripBottom = Math.round(stripTop + (STRIP_RPX * windowWidth) / 750);
  return {
    statusBarHeight,
    top: Math.round(rect.top),
    height: Math.round(rect.height),
    left: safeLeft + SIDE_MARGIN,
    // Distance from the right screen edge to the controls: they end GAP_TO_CAPSULE px before the capsule.
    right: Math.max(SIDE_MARGIN, Math.round(windowWidth - rect.left + GAP_TO_CAPSULE)),
    capsuleLeft: Math.round(rect.left),
    // Dynasty strip: clear of the capsule row and of the counters under the title; stripBottom includes its status line.
    stripTop,
    stripBottom,
    stripLeft: safeLeft + SIDE_MARGIN,
    stripRight: safeRight + SIDE_MARGIN,
    cloudTop: stripBottom + CLOUD_GAP,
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
