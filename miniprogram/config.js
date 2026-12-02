const { DATA_VERSION } = require('./shared/constants');

module.exports = {
  // Static file server root, e.g. 'https://poetry.example.com/poetry' (no trailing slash).
  // Empty = no server: only the bundled famous-selected pack is readable.
  // The domain must be added to both "request" and "downloadFile" legal domains in the mini program console.
  POETRY_BASE_URL: '',
  DATA_VERSION,
  SMALL_PACK_MAX_BYTES: 5 * 1024 * 1024,
  RANGE_CHUNK_BYTES: 2 * 1024 * 1024,
  SINGLE_CACHE_LIMIT_BYTES: 30 * 1024 * 1024,
  MAX_PIXEL_RATIO: 2,
};
