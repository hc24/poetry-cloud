const { DATA_VERSION } = require('./shared/constants');

module.exports = {
  // Static file server root (no trailing slash). Files live at `${POETRY_BASE_URL}/v${DATA_VERSION}/...`,
  // i.e. https://do3x.com/poetry/v1/manifest.json. Set to '' to run without a server: only the bundled
  // famous-selected pack is readable. https://do3x.com must be added to both the "request" and
  // "downloadFile" legal domains in the mini program console (see deploy/README.md).
  POETRY_BASE_URL: 'https://do3x.com/poetry',
  DATA_VERSION,
  SMALL_PACK_MAX_BYTES: 5 * 1024 * 1024,
  RANGE_CHUNK_BYTES: 2 * 1024 * 1024,
  SINGLE_CACHE_LIMIT_BYTES: 30 * 1024 * 1024,
  MAX_PIXEL_RATIO: 2,
};
