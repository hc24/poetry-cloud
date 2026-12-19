const { DATA_VERSION } = require('./shared/constants');

const config = {
  // Data server root, no trailing slash ('' = none). Set it in git-ignored config.local.js (config.local.example.js).
  POETRY_BASE_URL: '',
  DATA_VERSION,
  SMALL_PACK_MAX_BYTES: 5 * 1024 * 1024,
  RANGE_CHUNK_BYTES: 2 * 1024 * 1024,
  SINGLE_CACHE_LIMIT_BYTES: 30 * 1024 * 1024,
  MAX_PIXEL_RATIO: 2,
};

try {
  // @ts-ignore optional, git-ignored file
  config.POETRY_BASE_URL = require('./config.local').POETRY_BASE_URL || '';
} catch (err) {
  // The local file is optional.
}

module.exports = config;
