// Dynasty views of the galaxy page. The selection (one bit per dynasty) picks which dynasties' poets make up the star
// map: the engine lays exactly those poets out as a complete galaxy of their own (services/viewLayout.js),
// fades the others out and the camera settles on the new galaxy. The top counters follow the selection.
// Mixed into Page() like journey.js and cloud.js.
const sel = require('../../shared/dynastySelect');
const C = require('../../shared/constants');
const data = require('../../data/index');
const { createFilterPrefs } = require('../../services/filterPrefs');
const { getView } = require('../../services/viewLayout');
const { loadCollections } = require('../../services/collections');

// Taps in quick succession make one change of view.
const APPLY_DELAY_MS = 220;
const HOME = { target: [0, -6, 0], distance: 250 };
const LABEL_FAMOUS = 300;

const filterData = {
  filterMask: sel.ALL_MASK,
  filterActive: false,
  filterChips: [],
  filterSummary: '',
  collectionId: '',
};

const filterMethods = {
  filterLoad() {
    this.filterPrefs = createFilterPrefs();
    this.filterMask = this.filterPrefs.mask();
    this.filterFlyPending = false;
    this.filterRefresh();
  },

  filterUnload() {
    clearTimeout(this.filterTimer);
    clearTimeout(this.viewLabelTimer);
  },

  /** The engine exists: apply the saved view at once, without a flight. */
  filterReady() {
    return this.applyView({ immediate: true });
  },

  currentFilterMask() {
    return this.filterMask === undefined ? sel.ALL_MASK : this.filterMask;
  },

  filterStats() {
    if (!this.filterStatsCache) {
      try {
        this.filterStatsCache = sel.statsByDynasty(this.stars || data.getStars());
      } catch (err) {
        return { poets: new Array(C.DYNASTIES.length).fill(0), poems: new Array(C.DYNASTIES.length).fill(0) };
      }
    }
    return this.filterStatsCache;
  },

  /** Strip, status line, the two top counters (which roll to the new numbers) and the label candidates. */
  filterRefresh() {
    const mask = this.currentFilterMask();
    const stats = this.filterStats();
    const totals = this.collection ? this.collection.totals(mask) : sel.totalsOf(mask, stats);
    this.setData({
      filterMask: mask,
      filterActive: !sel.isAll(mask),
      filterChips: sel.chipsOf(mask, stats),
      filterSummary: sel.summaryOf(mask),
      poetCount: totals.poets,
      poemCount: totals.poems,
    });
    if (this.stars) this.labelCandidates = this.viewLabelCandidates(mask);
  },

  /** Best-known poets of the view first; a view without enough of them is filled with its other poets. */
  viewLabelCandidates(mask) {
    const stars = this.stars;
    const famous = [];
    const others = [];
    for (let i = 0; i < stars.count && famous.length < LABEL_FAMOUS; i++) {
      if (!sel.hasDynasty(mask, stars.dynasty[i]) || (this.collection && !this.collection.has(i))) continue;
      if (stars.flags[i] & C.POET_FLAG.FAMOUS) famous.push(i);
      else if (others.length < LABEL_FAMOUS) others.push(i);
    }
    return famous.length >= 40 ? famous : famous.concat(others.slice(0, 40 - famous.length));
  },

  /** The y below which poet labels may sit: under the strip and its status line. */
  labelTop() {
    return this.data.bar.stripBottom + 12;
  },

  /** The star list with the positions of the chosen galaxy, for geometry built from star positions (relation lines). */
  viewStars() {
    return this.viewPositions ? Object.assign({}, this.stars, { positions: this.viewPositions }) : this.stars;
  },

  filterHidesDynasty(code) {
    return !sel.hasDynasty(this.currentFilterMask(), code);
  },

  /** Chooses the view. The strip and the counters change at once; the engine follows after a short pause (`now` skips it). */
  applyFilterMask(mask, opts = {}) {
    const next = sel.normalize(mask);
    if (next === this.currentFilterMask()) return Promise.resolve();
    this.filterMask = next;
    this.filterPrefs.setMask(next);
    this.filterRefresh();
    clearTimeout(this.filterTimer);
    if (opts.now) return this.applyView({ fly: opts.fly });
    if (this.data.journeyOpen) {
      // The progress panel pauses the engine: the change of view waits for it to close.
      this.filterFlyPending = true;
      return Promise.resolve();
    }
    this.filterTimer = setTimeout(() => this.applyView({ fly: true }), APPLY_DELAY_MS);
    return Promise.resolve();
  },

  /** Lays the engine out for the chosen dynasties and, if `fly`, settles the camera on the new galaxy. */
  applyView({ immediate, fly } = {}) {
    const token = (this.viewToken = (this.viewToken || 0) + 1);
    const mask = this.currentFilterMask();
    this.filterFlyPending = false;
    if (!this.engine || !this.stars) return Promise.resolve();
    this.viewPromise = getView(this.stars, mask).then((view) => {
      const engine = this.engine;
      if (token !== this.viewToken || !engine) return;
      engine.setDynastyFilter(mask, { immediate });
      this.viewPositions = view ? view.positions : null;
      engine.setLayout(view ? view.positions : null, { immediate, starScale: view ? view.starScale : 1 });
      const home = view ? { target: HOME.target, distance: view.distance } : HOME;
      if (immediate) {
        if (view) engine.setCamera(home);
        return;
      }
      if (fly && !this.data.cloudOn && this.data.poetIndex < 0) {
        engine.start();
        engine.setCamera(home, { animate: true, durationMs: engine.layoutMs });
      }
      this.scheduleLabels();
      clearTimeout(this.viewLabelTimer);
      this.viewLabelTimer = setTimeout(() => this.updateLabels(), (engine.layoutMs || 1300) + 150);
    });
    return this.viewPromise;
  },

  /** The progress panel closed: carry out a change of view that was waiting for it. */
  filterAfterPanel() {
    if (this.filterFlyPending) this.applyView({ fly: true });
  },

  /** Leaving 诗云模式 the stars return to the chosen galaxy; bring the camera along. */
  filterAfterCloud() {
    if (!sel.isAll(this.currentFilterMask())) this.applyView({ fly: true });
  },

  onFilterToggle(e) {
    this.collection && this.collection.clear(this);
    this.applyFilterMask(sel.toggleMask(this.currentFilterMask(), e.detail.code));
  },

  // 选本 / 主题 chip or search entry: pkg-data/collections-lib.js does the work.
  onQuick(e) {
    return loadCollections().then((c) => (c ? c.apply(this, e.detail) : this.whisperText('选本暂时无法加载')));
  },

  onFilterAll() {
    this.collection && this.collection.clear(this);
    this.applyFilterMask(sel.ALL_MASK);
  },

  /** A poet is about to be opened (deep link, search, a fished line): make sure their dynasty is in the view. */
  async filterShowDynasty(code) {
    const hidden = this.filterHidesDynasty(code);
    if (hidden) this.applyFilterMask(sel.withDynasty(this.currentFilterMask(), code), { now: true });
    // Positions are the new galaxy's only once the view is laid out (also true while the saved view loads at start).
    await this.viewPromise;
    if (hidden) this.whisperText(`星图已加入「${C.DYNASTIES[code].name}」`);
    return hidden;
  },

  filterShowPoet(poetIndex) {
    if (!this.stars || poetIndex < 0 || poetIndex >= this.stars.count) return Promise.resolve(false);
    return this.filterShowDynasty(this.stars.dynasty[poetIndex]);
  },
};

module.exports = { filterData, filterMethods };
