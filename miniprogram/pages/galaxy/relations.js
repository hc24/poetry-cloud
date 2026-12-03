// Relation lines of the galaxy page (mixed into Page()): the engine draws them, the page decides when.
const { loadRelations, peekRelations } = require('../../services/relations');

// The poet sheet covers the lower 64% of the screen; the star is lifted into the band above it.
const SHEET_TOP = 0.36;
const REVEAL_MS = 700;
const MIN_STOP_MS = 350;

function isReleaseBuild() {
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion === 'release';
  } catch (err) {
    return true;
  }
}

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
        this.scheduleSheetStop(this.engine.linkSettleMs);
      }
      return count > 0;
    };
    const index = peekRelations();
    if (index) return apply(index, false);
    loadRelations().then((loaded) => apply(loaded, true));
    return false;
  },

  /** One console line, and a toast outside release builds, per kind of outcome (ok / empty / unloaded / error). */
  relationsReport(poetIndex, index, links, err) {
    const key = err ? 'error' : !index ? 'unloaded' : links ? 'ok' : 'empty';
    this.relationsLogged = this.relationsLogged || {};
    if (this.relationsLogged[key]) return;
    this.relationsLogged[key] = true;
    const head = `[relations] ${key}: poet ${poetIndex}, edges ${index ? index.edgeCount : 'n/a'}, links ${links}`;
    const toast = (text) => {
      if (!isReleaseBuild()) wx.showToast({ title: text, icon: 'none', duration: 2000 });
    };
    if (key === 'error') {
      console.error(`${head}: ${err && err.stack ? err.stack : err}`);
      toast(`关系:setLinks异常 ${String((err && err.message) || err).slice(0, 14)}`);
    } else if (key === 'unloaded') {
      console.error(`${head}: pkg-data/relations-lib.js or relations.js did not load (run npm run build:data before uploading)`);
      toast('关系:子包未就绪');
    } else if (key === 'empty') {
      console.warn(head);
      toast('关系:该诗人无边');
    } else {
      setTimeout(() => {
        const st = this.engine ? this.engine.getLinkState() : { vertices: 0, drawn: 0, glError: 0 };
        const text = st.glError ? `关系:GL错误0x${st.glError.toString(16)}` : st.drawn ? `关系:ok 边${links} 顶点${st.vertices}` : '关系:已设线但未绘制';
        (st.glError || !st.drawn ? console.error : console.log)(`${head}, vertices ${st.vertices}, draws ${st.drawn}, glError ${st.glError}`);
        toast(text);
      }, 900);
    }
  },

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
