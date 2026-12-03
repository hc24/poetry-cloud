// Dynasty filter of the galaxy page: which dynasties' poets are drawn and tappable. One selection (a 7-bit
// mask) drives the strip under the top bar, the legend in the progress panel and the engine's fade.
// Kept apart from the core page file; mixed into Page() like journey.js and cloud.js.
const sel = require('../../shared/dynastySelect');
const C = require('../../shared/constants');
const { createFilterPrefs } = require('../../services/filterPrefs');
const data = require('../../data/index');

// A short pause after the last tap before the camera moves, so several taps in a row make one flight.
const FLY_DELAY_MS = 420;
const FLY_MS = 1300;
// Labels stay below the strip and its status line.
const LABEL_TOP_PX = 78;

const filterData = {
  filterMask: sel.ALL_MASK,
  filterActive: false,
  filterChips: [],
  filterSummary: '',
};

const filterMethods = {
  filterLoad() {
    this.filterPrefs = createFilterPrefs();
    this.filterMask = this.filterPrefs.mask();
    this.filterFlyPending = false;
    this.filterRefresh();
  },

  filterUnload() {
    clearTimeout(this.filterFlyTimer);
  },

  /** Star data is available: apply the saved selection without animation, framed on its dynasties. */
  filterReady() {
    if (!this.engine) return;
    this.engine.setDynastyFilter(this.currentFilterMask(), { immediate: true });
    if (sel.isAll(this.currentFilterMask())) return;
    const frame = this.engine.frameDynasties(this.currentFilterMask());
    if (frame) this.engine.setCamera({ target: frame.target, distance: frame.distance });
  },

  currentFilterMask() {
    return this.filterMask === undefined ? sel.ALL_MASK : this.filterMask;
  },

  filterCounts() {
    if (!this.filterCountCache) {
      try {
        this.filterCountCache = sel.countsByDynasty(this.stars || data.getStars());
      } catch (err) {
        return new Array(C.DYNASTIES.length).fill(0);
      }
    }
    return this.filterCountCache;
  },

  /** Pushes the selection into the strip's data (a handful of fields, only when it changes). */
  filterRefresh() {
    const mask = this.currentFilterMask();
    const counts = this.filterCounts();
    this.setData({
      filterMask: mask,
      filterActive: !sel.isAll(mask),
      filterChips: sel.chipsOf(mask, counts),
      filterSummary: sel.summaryOf(mask, counts),
    });
  },

  /** The y below which poet labels may sit (clear of the strip). */
  labelTop() {
    return this.data.bar.bottom + LABEL_TOP_PX;
  },

  filterHidesDynasty(code) {
    return !sel.hasDynasty(this.currentFilterMask(), code);
  },

  /** Sets the selection: saved, shown in the UI and faded in the engine. `fly` also moves the camera to the new set. */
  applyFilterMask(mask, opts = {}) {
    const next = sel.normalize(mask);
    if (next === this.currentFilterMask()) return;
    this.filterMask = next;
    this.filterPrefs.setMask(next);
    this.filterRefresh();
    if (this.engine) this.engine.setDynastyFilter(next);
    if (this.stars) this.scheduleLabels();
    if (opts.fly) this.scheduleFilterFly();
  },

  /** Flies after a short pause; while the engine is paused behind the progress panel it waits for the panel to close. */
  scheduleFilterFly() {
    clearTimeout(this.filterFlyTimer);
    if (this.data.journeyOpen) {
      this.filterFlyPending = true;
      return;
    }
    this.filterFlyTimer = setTimeout(() => this.runFilterFly(), FLY_DELAY_MS);
  },

  runFilterFly() {
    this.filterFlyPending = false;
    if (!this.engine || this.data.cloudOn || this.data.poetIndex >= 0) return;
    this.engine.start();
    this.engine.flyToDynasties(this.currentFilterMask(), { durationMs: FLY_MS });
  },

  /** The progress panel closed: carry out a flight that was waiting for it. */
  filterAfterPanel() {
    if (this.filterFlyPending) this.scheduleFilterFly();
  },

  onFilterToggle(e) {
    this.applyFilterMask(sel.toggleMask(this.currentFilterMask(), e.detail.code), { fly: true });
  },

  onFilterAll() {
    this.applyFilterMask(sel.ALL_MASK, { fly: true });
  },

  /** A poet is about to be opened (deep link, search, a fished line): make sure their dynasty is shown. */
  filterShowDynasty(code) {
    if (!this.filterHidesDynasty(code)) return false;
    this.applyFilterMask(sel.withDynasty(this.currentFilterMask(), code), { fly: false });
    this.whisperText(`已把「${C.DYNASTIES[code].name}」加入显示`);
    return true;
  },

  filterShowPoet(poetIndex) {
    if (!this.stars || poetIndex < 0 || poetIndex >= this.stars.count) return false;
    return this.filterShowDynasty(this.stars.dynasty[poetIndex]);
  },
};

module.exports = { filterData, filterMethods, LABEL_TOP_PX };
