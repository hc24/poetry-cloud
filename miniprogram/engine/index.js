// Owner: lane b. Platform-agnostic: no wx / window / document in this directory.
// Contract: docs/contracts.md section 9, types Engine / EngineHost / EngineOptions.

/**
 * @param {import('../types/contracts').EngineHost} host
 * @param {import('../types/contracts').EngineOptions} options
 * @returns {import('../types/contracts').Engine}
 */
function createEngine(host, options) {
  throw new Error('engine: not implemented');
}

module.exports = { createEngine };
