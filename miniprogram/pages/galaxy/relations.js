// Relation lines of the galaxy page (mixed into Page()): the engine draws them, the page decides when.
const { loadRelations, peekRelations, relationsLoadError } = require('../../services/relations');
const { CODE_REV, diagnosticsOn, toast, missingFile } = require('../../services/debug');

// The poet sheet covers the lower 64% of the screen; the star is lifted into the band above it.
const SHEET_TOP = 0.36;
const REVEAL_MS = 700;
const MIN_STOP_MS = 350;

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
