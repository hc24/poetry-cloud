// Poet identity for the dataset expansion.
//
// Today the pipeline groups poems by author name alone, so 王翰 (唐) and 王翰 (明) are one
// star, and so are the 无名氏 of every dynasty. The expansion needs a finer key, but a
// strict name + dynasty split would tear 易代诗人 in half: 方回, 仇远 and 张翥 are 宋末元初,
// 杨维桢 and 倪瓒 元末明初, 元好问 金末元初. Those must stay one person.
//
// So: same dynasty, or two dynasties that share a generation, is the same person.
// 王翰 唐/明 and 章甫 宋/清 are far enough apart to be different people and split.
const PAIRS = new Set([
  'hanwei|tang',
  'tang|wudai',
  'wudai|song',
  'song|yuan',
  'yuan|ming',
  'ming|qing',
  'xianqin|hanwei',
]);

/** True when two dynasty slugs can belong to the same person. */
export function samePerson(a, b) {
  if (a === b) return true;
  return PAIRS.has(a < b ? `${a}|${b}` : `${b}|${a}`);
}

/** True when a poet already known in `slugs` is the same person as one in `slug`. */
export function sameFamily(slugs, slug) {
  if (!slugs) return false;
  for (const known of slugs) if (samePerson(known, slug)) return true;
  return false;
}
