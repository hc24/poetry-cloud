// Copy to config.local.js (git-ignored) and set your own data server root.
// Without that file the mini program runs with no server: stars, search, biographies and the bundled
// famous-selected pack work; downloading the dynasty packs does not. See README「本地配置」.
module.exports = {
  // Root of the static file server, no trailing slash. Files are read from `${POETRY_BASE_URL}/v2/...`.
  POETRY_BASE_URL: 'https://<YOUR_DATA_DOMAIN>/poetry',
};
