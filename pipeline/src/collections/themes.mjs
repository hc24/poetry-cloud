// Rule-based theme tags (送别 思乡 边塞 山水田园 咏史怀古 咏物 爱情 节令), computed from the corpus text only.
// Precision first: a poem is tagged when its title (for 词: the 词牌 plus the 词序/prologue when there is one) matches a keyword
// rule. Only 边塞 also has a body rule (at least three DISTINCT cue phrases; a single common character never counts): in a
// spot check every other body rule was wrong too often (a festival or a place named in passing is not the theme), so they are gone.
// Responses to someone else's poem (次韵 酬 答 ...) and long occasional titles are left out. Rules: docs/contracts.md section 15.

/** Distinct cue phrases of `list` found in `text`. */
export function cues(text, list) {
  const found = [];
  for (const cue of list) if (text.includes(cue)) found.push(cue);
  return found;
}

const re = (words) => new RegExp(`(?:${words.join('|')})`);

// Replies to another poem: the theme is the other poet's, so they are never tagged by title.
const REPLY = /^(?:次韵|酬|答|依韵|用[^，]{0,8}韵|奉和|奉酬|奉答|再用|步|追和)/;
// Titles that merely start with a theme word but are about something else.
const SEND_NOT = /^送(?:春|秋|夏|冬|穷|岁|暑|寒|灯|花|梅|雨|客星|子|嫁|葬|丧|死|终)/;
const MAX_TITLE = 16; // Han characters of a non-词 title; longer titles are occasional verse with the theme buried in them

export const THEMES = [
  {
    id: 'farewell',
    name: '送别',
    aliases: ['离别', '赠别', '留别', '饯别', '惜别'],
    title: [
      /^(?:奉|恭|重|再|又)?送(?!春|秋|夏|冬|穷|岁|暑|寒|灯|花|梅|雨|客星|子|嫁|葬|丧|死|终)/,
      re(['留别', '赠别', '惜别', '话别', '饯别', '送别', '叙别', '拜别', '辞别', '别意', '别情', '离别', '别离', '道别', '临别', '离亭', '折柳', '渭城曲', '阳关']),
      /^别(?![业墅驾院馆])/,
      /送(?!春|秋|穷)[^，。]{0,8}(?:之|归|赴|还|往|使|入|游|出)/,
    ],
    titleNot: SEND_NOT,
  },
  {
    id: 'homesick',
    name: '思乡',
    aliases: ['乡愁', '怀乡', '思归', '羁旅'],
    title: [re(['思乡', '怀乡', '乡思', '乡愁', '望乡', '忆乡', '思归', '归思', '客思', '旅思', '客愁', '旅愁', '羁旅', '旅怀', '归梦', '思家', '忆家', '思故乡', '客中', '旅夜书怀']), /夜思$/],
  },
  {
    id: 'frontier',
    name: '边塞',
    aliases: ['塞外', '从军', '征戍', '战争'],
    title: [re(['塞下', '塞上', '出塞', '入塞', '塞曲', '从军', '边词', '边塞', '边城', '边戍', '征人', '征夫', '征戍', '戍边', '陇头', '陇西', '关山月', '凉州', '燕歌', '战城南', '胡笳', '玉门', '辽东', '辽西', '横吹', '雁门', '塞外', '边秋', '军行', '行军', '从戎', '凯歌', '平蕃', '平戎'])],
    titleNot: /昭君|出塞图/,
    body: { min: 3, cues: ['玉门', '胡马', '胡天', '胡笳', '羌笛', '戍', '边塞', '塞外', '塞上', '大漠', '匈奴', '单于', '楼兰', '黄沙', '烽火', '烽烟', '烽燧', '辕门', '铁衣', '都护', '征战', '征人', '征戍', '戎马', '胡虏', '胡沙', '龙城', '飞将', '阴山', '燕然', '陇头', '关山'] },
  },
  {
    id: 'landscape',
    name: '山水田园',
    aliases: ['山水', '田园', '隐居'],
    title: [
      re(['田家', '田园', '田居', '村居', '村行', '村晚', '村舍', '农家', '农夫', '渔父', '渔歌', '渔家', '渔翁', '牧童', '山居', '山村']),
      /^(?:游|泛|望)[^，]{1,8}(?:山|湖|溪|泉|瀑布|岩|洞|峰|岭|潭|涧)$/,
      /^登[^，]{1,6}(?:山|峰|岭)$/,
    ],
    maxTitle: 12,
  },
  {
    id: 'history',
    name: '咏史怀古',
    aliases: ['怀古', '咏史', '览古'],
    title: [
      re(['咏史', '怀古', '览古', '读史', '史咏', '咏怀古迹', '古迹', '旧址', '遗址', '故宫', '故垒', '故城', '古战场', '赤壁', '马嵬', '铜雀', '吊古']),
      /咏(?:项羽|诸葛|屈原|贾谊|韩信|荆轲|昭君|王昭君|西施)/,
      /吊[^，]{1,4}墓/,
      /^过[^，]{1,5}(?:墓|祠|庙|故宫|故城|故垒|旧居|古城)/,
      /^题[^，]{1,5}(?:祠|庙|墓)/,
    ],
    titleNot: /怀古田舍/,
  },
  {
    id: 'object',
    name: '咏物',
    aliases: ['咏花', '咏鸟', '咏梅', '咏柳'],
    // Title only: 「咏X」 (not 咏怀 咏史 ...) or a bare object word.
    title: [
      /^咏(?!怀|史|古|事|别|世|兴|志|情|愁|荆轲|昭君|王昭君|贾谊|项羽|诸葛|屈原|韩信|西施)/,
      new RegExp(`^(?:赋得)?(?:${['梅', '梅花', '兰', '兰花', '竹', '菊', '菊花', '荷', '荷花', '莲', '桃花', '杏花', '海棠', '牡丹', '芍药', '柳', '杨柳', '松', '柏', '梧桐', '蝉', '雁', '燕', '莺', '鹤', '鸳鸯', '蝴蝶', '蜂', '萤', '蟋蟀', '鹭', '鸥', '鹰', '落花', '新柳', '新竹', '红叶', '荔枝', '橘', '茶', '琴', '剑', '镜', '灯', '烛', '砚', '扇', '屏风'].join('|')})$`),
    ],
    titleNot: /送|寄|赠|别|宫|女|妓|美人|楼|寺|台|庙|墓|山|湖|江|城/,
    maxTitle: 9,
  },
  {
    id: 'love',
    name: '爱情',
    aliases: ['相思', '闺怨', '情诗'],
    title: [re(['相思', '闺怨', '闺情', '闺思', '春怨', '秋怨', '怨情', '寄内', '赠内', '寄妻', '悼亡', '情诗', '长相思', '离思', '子夜歌', '子夜四时歌', '读曲歌', '望夫', '寄远', '寄夫'])],
  },
];

// Festivals: title keywords, or cue phrases in the body (词序 / prologue counts as title text).
export const FESTIVALS = [
  {
    id: 'spring-festival',
    name: '春节',
    aliases: ['除夕', '元日', '新年', '守岁', '过年', '春节'],
    title: [re(['除夕', '除夜', '元日', '元旦', '守岁', '新年', '岁旦', '岁除', '拜年', '爆竹', '屠苏', '春节', '春联', '桃符', '新正', '元正'])],
  },
  {
    id: 'mid-autumn',
    name: '中秋',
    aliases: ['中秋节', '八月十五', '赏月'],
    // 「山中秋夜」 contains 中秋: a place word in front rules it out.
    title: [/(?<![山园林岩江湖溪田村城郡客途道舟宫楼堂寺院关边海京洞家乡屋室窗庭斋亭阁馆野路桥])中秋/, re(['八月十五', '十五夜'])],
  },
  {
    id: 'double-ninth',
    name: '重阳',
    aliases: ['重九', '九月九日', '登高'],
    title: [/(?:重阳|重九|九月九|茱萸)/, /^九日/],
  },
  {
    id: 'qingming',
    name: '清明',
    aliases: ['寒食', '上巳', '踏青', '扫墓'],
    title: [re(['清明', '寒食', '上巳', '踏青', '扫墓', '祭扫', '拜扫', '禁烟'])],
  },
  {
    id: 'lantern',
    name: '元宵',
    aliases: ['元夕', '上元', '灯节'],
    title: [re(['元宵', '元夕', '上元', '灯夕', '观灯', '灯节', '正月十五'])],
    titleNot: /上元[元二三]年|上元[县寺]|上元夫人/,
  },
  {
    id: 'dragon-boat',
    name: '端午',
    aliases: ['端阳', '龙舟', '粽子'],
    title: [re(['端午', '端阳', '重五', '竞渡', '龙舟', '粽'])],
  },
  {
    id: 'qixi',
    name: '七夕',
    aliases: ['乞巧', '牛郎织女', '鹊桥'],
    title: [re(['七夕', '乞巧', '鹊桥', '牛女', '织女'])],
  },
];

/** 节令 is the union of the festivals above. */
export const FESTIVAL_PARENT = { id: 'festival', name: '节令', aliases: ['节日', '节气'] };

const hanLength = (s) => (String(s).match(/\p{Script=Han}/gu) || []).length;

/**
 * Which rule of `theme` fires for the poem? Returns '' when none does, else 'title' or 'body'.
 * @param {{id: string, title: RegExp[], titleNot?: RegExp, maxTitle?: number, body?: {min: number, cues: string[]}|null}} theme
 * @param {{title: string, prologue?: string, genre: number, paragraphs: string[]}} poem
 */
export function fires(theme, poem) {
  const titleText = titleTextOf(poem);
  // 词 titles are 词牌 (and a prologue): no length cap. Other titles must be short enough to be about the theme.
  const capped = poem.genre !== 2 && hanLength(poem.title.replace(/[（(][^）)]*[）)]/g, '').replace(/\s*其?[一二三四五六七八九十]+$/, '')) > (theme.maxTitle || MAX_TITLE);
  if (!capped && !REPLY.test(titleText) && theme.title.some((r) => r.test(titleText)) && !(theme.titleNot && theme.titleNot.test(titleText))) return 'title';
  if (theme.body && cues(bodyTextOf(poem), theme.body.cues).length >= theme.body.min) return 'body';
  return '';
}

export const ALL_THEME_RULES = [...THEMES, ...FESTIVALS];

/** The text the title rules look at: the title, plus the 词序 of a 词. */
export function titleTextOf(poem) {
  return poem.prologue ? `${poem.title} ${poem.prologue}` : poem.title;
}

export function bodyTextOf(poem) {
  return poem.paragraphs.join('');
}

/** @returns {string[]} theme ids (festival ids and, for any festival, 'festival') with the rule kind: [[id, kind], ...] */
export function tagPoem(poem) {
  const out = [];
  let festival = '';
  for (const theme of ALL_THEME_RULES) {
    const kind = fires(theme, poem);
    if (!kind) continue;
    out.push([theme.id, kind]);
    if (FESTIVALS.includes(theme)) festival = festival || kind;
  }
  if (festival) out.push([FESTIVAL_PARENT.id, festival]);
  return out;
}
