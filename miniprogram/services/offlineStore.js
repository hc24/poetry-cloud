// Owner: lane d. Contract: docs/contracts.md sections 7, 8, 10.1, type OfflineStore.

/** @type {import('../types/contracts').OfflineStore | null} */
let instance = null;

/** @returns {import('../types/contracts').OfflineStore} */
function getOfflineStore() {
  if (!instance) throw new Error('offlineStore: not implemented');
  return instance;
}

module.exports = { getOfflineStore };
