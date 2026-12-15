// Single source of truth for enums and codes shared by the mini program and the
// Node pipeline (pipeline imports this file via createRequire). Changing any
// numeric value here is a breaking data change: bump DATA_VERSION.
// See docs/contracts.md for the meaning of every field.

const DATA_VERSION = 2;

// Ordered from the galaxy core outwards. `code` is stored in binaries.
// Codes are append-only: inserting one would change the meaning of every stored star.
const DYNASTIES = [
  { code: 0, slug: 'xianqin', name: '先秦', color: '#f2d38a' },
  { code: 1, slug: 'hanwei', name: '汉魏', color: '#f0a96b' },
  { code: 2, slug: 'tang', name: '唐', color: '#ffd27f' },
  { code: 3, slug: 'wudai', name: '五代', color: '#e58fb5' },
  { code: 4, slug: 'song', name: '宋', color: '#8fc8ff' },
  { code: 5, slug: 'yuan', name: '元', color: '#6fe3b2' },
  { code: 6, slug: 'qing', name: '清', color: '#e09cff' },
  { code: 7, slug: 'ming', name: '明', color: '#ff8a76' },
];

// Display order by time (明 is code 7, appended after 清).
const DYNASTY_ORDER = [0, 1, 2, 3, 4, 5, 7, 6];
const DYNASTIES_BY_TIME = DYNASTY_ORDER.map((code) => DYNASTIES[code]);

const GENRE = {
  UNKNOWN: 0,
  SHI: 1, // 诗
  CI: 2, // 词
  QU: 3, // 曲
  SHIJING: 4, // 诗经
  CHUCI: 5, // 楚辞
};

const GENRE_NAMES = {
  [GENRE.UNKNOWN]: '其他',
  [GENRE.SHI]: '诗',
  [GENRE.CI]: '词',
  [GENRE.QU]: '曲',
  [GENRE.SHIJING]: '诗经',
  [GENRE.CHUCI]: '楚辞',
};

// Only meaningful when genre === GENRE.SHI; every other genre uses FORM.NONE.
// Classification is by line shape only (no tonal check). Rule: docs/contracts.md section 6.2.
const FORM = {
  NONE: 0,
  WUJUE: 1, // 五言绝句
  QIJUE: 2, // 七言绝句
  WULV: 3, // 五言律诗
  QILV: 4, // 七言律诗
  WU_LONG: 5, // 五言长篇
  QI_LONG: 6, // 七言长篇
  WU_GU: 7, // 五言古诗
  QI_GU: 8, // 七言古诗
  SIYAN: 9, // 四言
  ZAYAN: 10, // 杂言
  OTHER: 15, // 其他
};

const FORM_NAMES = {
  [FORM.NONE]: '',
  [FORM.WUJUE]: '五言绝句',
  [FORM.QIJUE]: '七言绝句',
  [FORM.WULV]: '五言律诗',
  [FORM.QILV]: '七言律诗',
  [FORM.WU_LONG]: '五言长篇',
  [FORM.QI_LONG]: '七言长篇',
  [FORM.WU_GU]: '五言古诗',
  [FORM.QI_GU]: '七言古诗',
  [FORM.SIYAN]: '四言',
  [FORM.ZAYAN]: '杂言',
  [FORM.OTHER]: '其他',
};

const POET_FLAG = {
  FAMOUS: 1 << 0, // has at least one poem in 唐诗三百首 or 宋词三百首
  HAS_BIO: 1 << 1,
  IN_SELECTED: 1 << 2, // appears in the famous-selected pack
  ANONYMOUS: 1 << 3, // 佚名 / 无名氏 and other collective authors
};

const POEM_FLAG = {
  TANG300: 1 << 0, // 唐诗三百首
  SONG300: 1 << 1, // 宋词三百首
  BY_FAMOUS: 1 << 2, // author has POET_FLAG.FAMOUS
};

const NO_CIPAI = 0xffff;

const PACK_KIND = {
  SELECTED: 'selected', // partial poet lists, bundled in the main package
  FAMOUS: 'famous', // complete poet lists for famous poets
  DYNASTY: 'dynasty', // complete poet lists for every poet of one dynasty
};

const PACK_IDS = {
  FAMOUS_SELECTED: 'famous-selected',
  FAMOUS_FULL: 'famous-full',
  dynasty: (slug) => `dynasty-${slug}`,
};

const STORAGE_KEYS = {
  SETTINGS: 'syu.settings',
  offlineState: (dataVersion) => `syu.offline.v${dataVersion}`,
  singlesIndex: (dataVersion) => `syu.singles.v${dataVersion}`,
};

function dynastyByCode(code) {
  return DYNASTIES[code] || null;
}

function dynastyBySlug(slug) {
  return DYNASTIES.find((d) => d.slug === slug) || null;
}

const ALL_DYNASTY_MASK = (1 << DYNASTIES.length) - 1;

module.exports = {
  DATA_VERSION,
  DYNASTIES,
  DYNASTY_ORDER,
  DYNASTIES_BY_TIME,
  ALL_DYNASTY_MASK,
  GENRE,
  GENRE_NAMES,
  FORM,
  FORM_NAMES,
  POET_FLAG,
  POEM_FLAG,
  NO_CIPAI,
  PACK_KIND,
  PACK_IDS,
  STORAGE_KEYS,
  dynastyByCode,
  dynastyBySlug,
};
