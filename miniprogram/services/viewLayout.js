// Dynasty views of the star map: the layout code lives in the pkg-data subpackage and is loaded on first use.
const { ALL_DYNASTY_MASK } = require('../shared/constants');

const ALL_MASK = ALL_DYNASTY_MASK;
const CACHE_SIZE = 3;

let lib = null;
const cache = new Map();
let owner = null;

const loadLib = () => {
  if (!lib) lib = typeof require.async === 'function' ? require.async('../pkg-data/view-layout.js') : new Promise((resolve) => resolve(require('../pkg-data/view-layout.js')));
  return lib;
};

/** Layout of the dynasties in `mask`, or null for all of them (the default layout). */
async function getView(stars, mask) {
  if ((mask & ALL_MASK) === ALL_MASK) return null;
  if (owner !== stars) {
    cache.clear();
    owner = stars;
  }
  if (cache.has(mask)) return cache.get(mask);
  const view = (await loadLib()).layoutView(stars, mask);
  cache.set(mask, view);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
  return view;
}

module.exports = { getView };
