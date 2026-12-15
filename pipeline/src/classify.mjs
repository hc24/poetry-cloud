// Genre/form/cipai rules from docs/contracts.md section 6.
import { constants } from './contracts.mjs';

const { FORM } = constants;

const SENTENCE_SPLIT = /[，。！？；：、,.!?;:\n]/;
const NON_HAN = /[^\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{3134f}]/gu;

export function classifyForm(paragraphs) {
  const lines = [];
  for (const p of paragraphs) {
    for (const part of p.split(SENTENCE_SPLIT)) {
      const han = part.replace(NON_HAN, '');
      if (han) lines.push([...han].length);
    }
  }
  if (lines.length === 0) return FORM.OTHER;
  const n = lines.length;
  const lengths = new Set(lines);
  if (lengths.size === 1) {
    const k = lines[0];
    if (k === 5 || k === 7) {
      const five = k === 5;
      if (n === 4) return five ? FORM.WUJUE : FORM.QIJUE;
      if (n === 8) return five ? FORM.WULV : FORM.QILV;
      if (n > 8 && n <= 40 && n % 2 === 0) return five ? FORM.WU_LONG : FORM.QI_LONG;
      return five ? FORM.WU_GU : FORM.QI_GU;
    }
    if (k === 4) return FORM.SIYAN;
  }
  return FORM.ZAYAN;
}

export function cipaiName(rhythmicOrTitle) {
  if (!rhythmicOrTitle) return '';
  return rhythmicOrTitle.split(/[·・]/)[0].replace(/\s+/g, '').replace(/[（(].*$/, '').trim();
}

export function firstClause(paragraphs) {
  for (const p of paragraphs) {
    const head = p.split(SENTENCE_SPLIT)[0].trim();
    if (head) return head;
  }
  return '';
}
