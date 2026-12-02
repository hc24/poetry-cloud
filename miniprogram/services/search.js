// Owner: lane d. Contract: docs/contracts.md sections 4, 5.4, 6, 10.2, type SearchService.

/** @type {import('../types/contracts').SearchService | null} */
let instance = null;

/** @returns {import('../types/contracts').SearchService} */
function getSearch() {
  if (!instance) throw new Error('search: not implemented');
  return instance;
}

module.exports = { getSearch };
