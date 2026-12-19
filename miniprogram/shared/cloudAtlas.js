// Glyph atlas for the character cloud: white characters on a transparent canvas, one cell each.
// Rendered once through any 2d canvas factory (wx.createOffscreenCanvas in the mini program) and
// uploaded to the GPU as raw RGBA bytes, which every WebGL implementation accepts (no canvas or image
// as texture source, which is the fragile part in WeChat).

const ATLAS_SIZE = 1024;
const CELL = 64;
const FONT = '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", serif';

/**
 * @param {(w: number, h: number) => any} createCanvas returns an object with getContext('2d')
 * @param {string} chars one glyph per code point, most frequent first
 * Returns a draw function that resumes at the next glyph. Calling it without a limit finishes the atlas.
 */
function createAtlasRenderer(createCanvas, chars, options) {
  const size = (options && options.size) || ATLAS_SIZE;
  const cell = (options && options.cell) || CELL;
  const cols = Math.floor(size / cell);
  const list = Array.from(chars).slice(0, cols * cols);
  const canvas = createCanvas(size, size);
  const ctx = canvas && canvas.getContext && canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${Math.round(cell * 0.72)}px ${FONT}`;
  let i = 0;
  return (limit = list.length) => {
    const end = Math.min(i + limit, list.length);
    for (; i < end; i++) {
      ctx.fillText(list[i], (i % cols) * cell + cell / 2, Math.floor(i / cols) * cell + cell / 2 + cell * 0.04);
    }
    if (i < list.length) return null;
    const data = ctx.getImageData(0, 0, size, size).data;
    return { width: size, height: size, pixels: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), cols, rows: cols, count: list.length };
  };
}

function renderAtlas(createCanvas, chars, options) {
  const draw = createAtlasRenderer(createCanvas, chars, options);
  return draw && draw();
}

module.exports = { ATLAS_SIZE, CELL, createAtlasRenderer, renderAtlas };
