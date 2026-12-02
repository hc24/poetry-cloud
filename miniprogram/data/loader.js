// Owner: lane a (format owner writes both the pipeline writer and this reader).
// Inputs are zstd-decompressed bytes. Layouts: miniprogram/shared/formats.js.

/**
 * @param {ArrayBuffer} buf
 * @returns {import('../types/contracts').StarsData}
 */
function parseStars(buf) {
  throw new Error('parseStars: not implemented');
}

/**
 * @param {ArrayBuffer} buf
 * @returns {import('../types/contracts').BiosData}
 */
function parseBios(buf) {
  throw new Error('parseBios: not implemented');
}

/**
 * @param {ArrayBuffer} buf
 * @returns {import('../types/contracts').SearchMeta}
 */
function parseSearchMeta(buf) {
  throw new Error('parseSearchMeta: not implemented');
}

/**
 * Decodes the 32-byte pack header plus the index that follows it
 * (pass at least 32 + 16 * poetCount bytes from the start of the file).
 * @param {ArrayBuffer} buf
 * @returns {{ formatVersion: number, flags: number, poetCount: number, poemCount: number, dataVersion: number,
 *   catalogOffset: number, catalogBytes: number,
 *   find(poetIdHash: number): { frameOffset: number, frameBytes: number, rawBytes: number } | null }}
 */
function decodePackHead(buf) {
  throw new Error('decodePackHead: not implemented');
}

/**
 * @param {ArrayBuffer} buf decompressed catalog frame
 * @returns {{ count: number, refAt(k: number): import('../types/contracts').CatalogRef, titles: string[] }}
 */
function decodeCatalog(buf) {
  throw new Error('decodeCatalog: not implemented');
}

/**
 * @param {ArrayBuffer} buf decompressed poet frame
 * @returns {import('../types/contracts').PoetFrame}
 */
function decodePoetFrame(buf) {
  throw new Error('decodePoetFrame: not implemented');
}

module.exports = { parseStars, parseBios, parseSearchMeta, decodePackHead, decodeCatalog, decodePoetFrame };
