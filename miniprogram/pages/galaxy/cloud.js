// 诗云模式 on the galaxy page: toggles the engine's character cloud and shows the quiet counter
// (order of magnitude of all five-character quatrains versus the poems this reader has opened).
// Mixed into Page() like journey.js.
const progress = require('../../services/progress');
const { CLOUD_CHARS } = require('../../shared/cloud-chars');
const { renderAtlas } = require('../../shared/cloudAtlas');
const { describeQuatrains, cloudLine } = require('../../shared/quatrain');

const HIDE_COUNTER_MS = 1700;

const cloudData = {
  cloudOn: false,
  // Stays true a moment after the mode ends so the counter can fade out instead of vanishing.
  cloudShow: false,
  cloudExp: describeQuatrains().exponent,
  cloudRead: 0,
  cloudLine: '',
};

const cloudMethods = {
  cloudUnload() {
    clearTimeout(this.cloudHideTimer);
  },

  /** Renders the glyph atlas once, on first use: 256 characters on an offscreen canvas, uploaded as raw bytes. */
  ensureCloudAtlas() {
    if (this.cloudAtlasTried || !this.engine) return;
    this.cloudAtlasTried = true;
    try {
      const atlas = renderAtlas((w, h) => wx.createOffscreenCanvas({ type: '2d', width: w, height: h }), CLOUD_CHARS);
      if (atlas) this.engine.setCloudAtlas(atlas);
    } catch (err) {
      // No offscreen canvas: the cloud still works, as soft dots instead of characters.
    }
  },

  toggleCloud() {
    if (!this.engine) return;
    const on = !this.data.cloudOn;
    clearTimeout(this.cloudHideTimer);
    if (on) {
      this.ensureCloudAtlas();
      this.refreshCloudCounter();
      this.setData({ cloudOn: true, cloudShow: true });
      this.engine.setCloudMode(true);
    } else {
      this.setData({ cloudOn: false });
      this.engine.setCloudMode(false);
      this.cloudHideTimer = setTimeout(() => this.setData({ cloudShow: false }), HIDE_COUNTER_MS);
    }
  },

  refreshCloudCounter() {
    const read = progress.getSummary().poemsRead;
    this.setData({ cloudExp: describeQuatrains().exponent, cloudRead: read, cloudLine: cloudLine(read) });
  },

  /** The poet sheet expanded a poem: it counts as read. */
  onPoemRead(e) {
    if (!this.stars) return;
    progress.markPoemRead(this.stars.poetIdAt(e.detail.poetIndex), e.detail.poemIndex);
    if (this.data.cloudOn) this.refreshCloudCounter();
  },
};

module.exports = { cloudData, cloudMethods };
