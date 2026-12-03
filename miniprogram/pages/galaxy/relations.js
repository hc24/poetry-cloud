// Relation lines of the galaxy page (mixed into Page() like filter.js): the engine draws them, the page decides when.
const { loadRelations, peekRelations } = require('../../services/relations');

const SHEET_TOP = 0.36;
const REVEAL_MS = 700;
const MIN_STOP_MS = 350;

const relationsMethods = {
  relationsLoad() {
    loadRelations();
  },

  /** Shows the lines once per selection; true when there are lines now. Data arriving later sets them then and resumes rendering. */
  relationsShow(poetIndex) {
    if (!this.engine || this.linkedPoet === poetIndex) return false;
    this.linkedPoet = poetIndex;
    const apply = (index, late) => {
      if (this.linkedPoet !== poetIndex || !this.engine) return false;
      const list = index ? index.neighbors(poetIndex) : [];
      this.engine.setLinks(poetIndex, list);
      this.relationsReport(poetIndex, index, list);
      if (late && list.length && this.data.poetIndex === poetIndex) {
        this.engine.start();
        this.scheduleSheetStop(this.engine.linkSettleMs);
      }
      return list.length > 0;
    };
    const index = peekRelations();
    if (index) return apply(index, false);
    loadRelations().then((loaded) => apply(loaded, true));
    return false;
  },

  /** One console line per kind of outcome (ok / unloaded / empty) for the debug log. */
  relationsReport(poetIndex, index, list) {
    const state = this.engine.getLinkState();
    const key = !index ? 'unloaded' : list.length ? 'ok' : 'empty';
    this.relationsLogged = this.relationsLogged || {};
    if (this.relationsLogged[key]) return;
    this.relationsLogged[key] = true;
    const text = `[relations] ${key}: poet ${poetIndex}, edges ${index ? index.edgeCount : 'n/a'}, links ${list.length}, vertices ${state.vertices}`;
    if (key === 'ok') console.log(text);
    else console.warn(text);
  },

  /** Lifts the star into the band between the top bar and the sheet (it covers the lower 64%). */
  relationsReveal(poetIndex) {
    if (!this.engine || !this.size) return 0;
    const h = this.size.height;
    const top = (this.data.bar && this.data.bar.bottom) || 0;
    this.engine.revealAbove(poetIndex, Math.max(0.1, (top / h + SHEET_TOP) / 2), { durationMs: REVEAL_MS });
    return REVEAL_MS;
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
