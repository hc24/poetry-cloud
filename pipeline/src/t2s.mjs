import * as OpenCC from 'opencc-js';

const converter = OpenCC.Converter({ from: 't', to: 'cn' });
const cache = new Map();

export function t2s(text) {
  if (!text) return '';
  if (text.length <= 16) {
    let v = cache.get(text);
    if (v === undefined) {
      v = converter(text);
      cache.set(text, v);
    }
    return v;
  }
  return converter(text);
}

// Single-character traditional->simplified pairs for the client-side query normaliser.
export function singleCharPairs() {
  const ranges = [
    [0x3400, 0x4dbf],
    [0x4e00, 0x9fff],
    [0xf900, 0xfaff],
  ];
  let out = '';
  let count = 0;
  for (const [lo, hi] of ranges) {
    for (let cp = lo; cp <= hi; cp++) {
      const t = String.fromCodePoint(cp);
      const s = converter(t);
      if (s !== t && [...s].length === 1) {
        out += t + s;
        count++;
      }
    }
  }
  return { pairs: out, count };
}
