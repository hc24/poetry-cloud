// Relation lines of the galaxy page: the selected poet's star is joined to the stars of related poets.
// Mixed into Page() like filter.js; the engine draws the lines (engine/links.js), the page only decides when.
const { loadRelations, peekRelations } = require('../../services/relations');

const relationsMethods = {
  relationsLoad() {
    loadRelations();
  },

  /** Shows the lines for a poet (once per selection). Returns true when there are lines to wait for. */
  relationsShow(poetIndex) {
    if (!this.engine) return false;
    if (this.linkedPoet === poetIndex) return false;
    this.linkedPoet = poetIndex;
    const apply = (index) => {
      if (this.linkedPoet !== poetIndex || !this.engine) return false;
      const list = index ? index.neighbors(poetIndex) : [];
      this.engine.setLinks(poetIndex, list);
      return list.length > 0;
    };
    const index = peekRelations();
    if (index) return apply(index);
    loadRelations().then(apply);
    return false;
  },

  relationsHide() {
    this.linkedPoet = -1;
    if (this.engine) this.engine.clearLinks();
  },
};

module.exports = { relationsMethods };
