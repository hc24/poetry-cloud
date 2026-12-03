// How many five-character quatrains exist? A quatrain has 4 lines of 5 characters, so with a
// vocabulary of V characters there are V^20 of them. Shown as an order of magnitude ("10 的 N 次方").

const DEFAULT_VOCAB = 5000;
const CHARS_PER_QUATRAIN = 20;

/** log10(vocab ^ chars), e.g. 5000^20 -> 73.98. */
function quatrainLog10(vocab, chars) {
  const v = vocab === undefined ? DEFAULT_VOCAB : vocab;
  const n = chars === undefined ? CHARS_PER_QUATRAIN : chars;
  return n * Math.log10(v);
}

/**
 * @returns {{exponent: number, mantissa: number, log10: number, vocab: number, floor: number}} vocab^20 = mantissa x 10^floor
 *   (mantissa in 1..10); `exponent` is log10 rounded to the nearest power of ten, the order of magnitude shown to the reader.
 */
function describeQuatrains(vocab) {
  const v = vocab === undefined ? DEFAULT_VOCAB : vocab;
  const log10 = quatrainLog10(v);
  const floor = Math.floor(log10);
  return { exponent: Math.round(log10), mantissa: Math.pow(10, log10 - floor), log10, vocab: v, floor };
}

const LINES = [
  { upTo: 0, text: '每一首都还没被读过，每一颗都在等你。' },
  { upTo: 9, text: '你读过的，只是这片云里最先亮起的几点。' },
  { upTo: 99, text: '读得再多，也读不完这片云。' },
  { upTo: 999, text: '你已走过很远，而云还在向外生长。' },
  { upTo: Infinity, text: '人的一生读不尽，这正是它迷人的地方。' },
];

/** A short line for the counter, by how many poems the reader has read. */
function cloudLine(read) {
  const n = Math.max(0, Math.floor(read) || 0);
  return LINES.find((l) => n <= l.upTo).text;
}

module.exports = { DEFAULT_VOCAB, CHARS_PER_QUATRAIN, quatrainLog10, describeQuatrains, cloudLine };
