// Placeholder so the pure-data subpackage is a valid subpackage (it must declare at least one page).
// Nothing links here; if it is ever opened, go back to the galaxy.
Page({
  onLoad() {
    wx.reLaunch({ url: '/pages/galaxy/index' });
  },
});
