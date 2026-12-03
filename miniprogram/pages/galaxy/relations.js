// Relation lines of the galaxy page (mixed into Page()): the engine draws them, the page decides when.
const { loadRelations, peekRelations, relationsLoadError } = require('../../services/relations');
const { CODE_REV, diagnosticsOn, toast, missingFile } = require('../../services/debug');

const { sheetTiers, mapRect, DEFAULT_TIER } = require('../../shared/sheetTiers');

const REVEAL_MS = 800;
const MIN_STOP_MS = 350;
// With the sheet open the map stays live: rendering pauses only after this long without a touch.
const IDLE_STOP_MS = 4000;
// How many 诗友 to try framing, most first; the first count that fits the strip wins.
const FRAME_COUNTS = [99, 12, 8, 6, 4, 2];

// The framing maths live in the data subpackage and load on first use.
function loadFrame() {
  return typeof require.async === 'function' ? require.async('../../pkg-data/frame.js') : Promise.resolve(require('../../pkg-data/frame.js'));
}

const relationsMethods = {
  relationsLoad() {
    loadRelations();
  },

  /** Shows the lines once per selection; true when there are lines now. Data arriving later sets them then and resumes rendering. */
  relationsShow(poetIndex) {
    if (!this.engine) return this.relationsReport(poetIndex, null, 0, null, 'skip: no engine'), false;
    if (this.linkedPoet === poetIndex) return this.relationsReport(poetIndex, peekRelations(), -1), false;
    this.linkedPoet = poetIndex;
    const apply = (index, late) => {
      if (this.linkedPoet !== poetIndex || !this.engine) return false;
      let count = 0;
      try {
        const list = index ? index.neighbors(poetIndex) : [];
        const links = list.length ? index.links(poetIndex, this.viewStars ? this.viewStars() : this.stars) : null;
        this.engine.setLinks(links && links.vertices, links && links.halo);
        count = list.length;
        this.relationsReport(poetIndex, index, count);
      } catch (err) {
        this.relationsReport(poetIndex, index, 0, err);
        return false;
      }
      if (late && count && this.data.poetIndex === poetIndex) {
        this.engine.start();
        // The 诗友 arrived after the sheet opened: frame them too, unless the user has already moved the map.
        if (!this.userMoved) this.relationsReveal(poetIndex);
        this.scheduleSheetStop(this.engine.linkSettleMs);
      }
      return count > 0;
    };
    const index = peekRelations();
    if (index) return apply(index, false);
    loadRelations().then((loaded) => apply(loaded, true));
    return false;
  },

  /** Every selection ends in one console line and, in development and trial builds, one toast (see services/debug.js). */
  relationsReport(poetIndex, index, links, err, note) {
    const key = note ? 'skipped' : err ? 'error' : links < 0 ? 'shown' : !index ? 'unloaded' : links ? 'ok' : 'empty';
    const head = `[relations] ${key}: poet ${poetIndex}, edges ${index ? index.edgeCount : 'n/a'}, links ${links}`;
    if (key === 'error') {
      console.error(`${head}: ${err && err.stack ? err.stack : err}`);
      toast(`关系:setLinks异常 ${String((err && err.message) || err).slice(0, 14)}`);
    } else if (key === 'unloaded') {
      const file = missingFile(relationsLoadError());
      console.error(`${head}: ${relationsLoadError() || 'the relation data did not load'} (pkg-data/relations.js is committed: git pull, then npm run doctor)`);
      toast(file ? `关系:缺少 ${file}` : '关系:子包未就绪');
    } else if (key === 'empty') {
      console.warn(head);
      toast('关系:该诗人无边');
    } else if (key === 'skipped') {
      console.warn(`${head}: ${note}`);
      toast(`关系:未执行 ${note}`);
    } else if (key === 'shown') {
      toast('关系:已显示');
    } else {
      setTimeout(() => {
        const st = this.engine ? this.engine.getLinkState() : { vertices: 0, drawn: 0, glError: 0 };
        const text = st.glError ? `关系:GL错误0x${st.glError.toString(16)}` : st.drawn ? `关系:ok 边${links} 顶点${st.vertices}` : '关系:已设线但未绘制';
        (st.glError || !st.drawn ? console.error : console.log)(`${head}, vertices ${st.vertices}, draws ${st.drawn}, glError ${st.glError}`);
        toast(text);
      }, 900);
    }
  },

  /** The one call openPoet makes: lines, the lift above the sheet and the pause of rendering; any failure becomes a report. */
  relationsOpen(poetIndex) {
    let delay = MIN_STOP_MS;
    try {
      const linked = this.relationsShow(poetIndex);
      delay = Math.max(this.relationsReveal(poetIndex) + 100, linked ? this.engine.linkSettleMs : 0);
    } catch (err) {
      this.relationsReport(poetIndex, null, 0, err);
    }
    this.scheduleSheetStop(delay);
  },

  /** Development / trial builds: "build <code rev> · rel <edges>#<data hash>" in a corner, so a phone shows what it runs. */
  relationsFingerprint() {
    if (!diagnosticsOn()) return;
    const show = (rel) => this.setData({ buildInfo: `build ${CODE_REV} · rel ${rel}` });
    show('…');
    loadRelations().then((index) => show(index ? `${index.edgeCount}#${index.hash}` : `✗${missingFile(relationsLoadError()) || '未加载'}`));
  },

  /**
   * Frames the selected poet and all of its 诗友 inside the strip of screen above the sheet (its current tier),
   * keeping yaw, pitch and, for a poet without 诗友, the zoom. Returns how long the camera move takes.
   */
  relationsReveal(poetIndex) {
    if (!this.engine || !this.size) return 0;
    const token = (this.frameToken = (this.frameToken || 0) + 1);
    const width = this.size.width || 390;
    loadFrame()
      .then(({ frameVisible }) => {
        if (token !== this.frameToken || !this.engine) return;
        const index = peekRelations();
        const friends = index ? index.neighbors(poetIndex).map((n) => n.to) : [];
        const camera = this.engine.getCamera();
        const visible = this.sheetVisible || sheetTiers(this.size.height).visible[DEFAULT_TIER];
        const view = this.viewStars ? this.viewStars() : this.stars;
        const rect = mapRect({ width, height: this.size.height, barBottom: (this.data.bar && this.data.bar.bottom) || 0, sheetVisible: visible });
        const frame = (indices) =>
          frameVisible({ camera, positions: view.positions, indices, width, height: this.size.height, rect, minDistance: indices.length > 1 ? undefined : Math.min(420, Math.max(60, camera.distance)) });
        // All of the poet's 诗友 if they fit; otherwise the most that do, strongest first (they are spread over a whole dynasty ring).
        let framed = null;
        for (const n of FRAME_COUNTS) {
          const take = Math.min(n, friends.length);
          framed = frame([poetIndex].concat(friends.slice(0, take)));
          this.framedCount = take;
          if (framed.fits || take === 0) break;
        }
        this.engine.setCamera({ target: framed.target, distance: framed.distance }, { animate: true, durationMs: REVEAL_MS });
      })
      .catch(() => {
        // Framing failed (module missing or odd data): at least lift the star above the sheet; a failure there is reported.
        if (token !== this.frameToken || !this.engine || !this.engine.revealAbove) return;
        try {
          this.engine.revealAbove(poetIndex, 0.25, { durationMs: REVEAL_MS });
        } catch (err) {
          this.relationsReport(poetIndex, null, 0, err);
        }
      });
    return REVEAL_MS;
  },

  /** The sheet settled on another tier: re-frame for the new strip, unless the user has moved the map since. */
  onSheetTier(e) {
    this.sheetVisible = e.detail.visible;
    if (this.data.poetIndex < 0 || !this.engine || this.userMoved) return;
    this.engine.start();
    this.relationsReveal(this.data.poetIndex);
    this.scheduleSheetStop(REVEAL_MS + IDLE_STOP_MS);
  },

  /** A touch on the map while the sheet is open: wake the renderer, and pause it again once the finger has been up a while. */
  mapTouched(phase) {
    if (this.data.poetIndex < 0 || !this.engine) return;
    if (phase === 'start') {
      clearTimeout(this.sheetStopTimer);
      this.engine.start();
    } else if (phase === 'move') {
      this.userMoved = true;
    } else {
      this.scheduleSheetStop(IDLE_STOP_MS);
    }
  },

  scheduleSheetStop(ms) {
    clearTimeout(this.sheetStopTimer);
    this.sheetStopTimer = setTimeout(() => this.data.poetIndex >= 0 && this.engine && this.engine.stop(), Math.max(MIN_STOP_MS, ms));
  },

  relationsHide() {
    this.linkedPoet = -1;
    clearTimeout(this.sheetStopTimer);
    if (this.engine) this.engine.clearLinks();
  },
};

module.exports = { relationsMethods };
