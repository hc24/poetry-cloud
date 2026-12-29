// Daily 飞花令: 诗云 opens with a 令字 line, the player answers 3选1, seven rounds.
// All motion is CSS (transform/opacity) switched by class changes, so each step costs one setData.

const feihua = require('../../services/feihuaCore');
const gameData = require('../../services/gameData');
const progress = require('../../services/progress');
const share = require('../../shared/share');

const GAME_PATH = '/pages/game/index';
const LEAVE_MS = 520;
const ENTER_DELAY_MS = 60;
const AI_HOLD_MS = 880;

function dateText(dateKey) {
  const [, m, d] = dateKey.split('-').map(Number);
  return `${m}月${d}日`;
}

function pipsFor(answers, index, total, active) {
  return Array.from({ length: total }, (_, i) => {
    if (i < answers.length) return answers[i] ? 'hit' : 'miss';
    return active && i === index ? 'now' : 'idle';
  });
}

/** Split a line so the 令字 can be painted gold without exposing attribution. */
function paintLine(text, ling) {
  return Array.from(text || '').map((ch) => ({ ch, hit: ch === ling }));
}

function optionNote(opt, roundNote) {
  if (!opt) return '';
  if (opt.kind === 'real') return roundNote || '';
  if (opt.kind === 'cloud') return '云织成的句子';
  if (opt.kind === 'variant') return '改过令字的句子';
  if (opt.kind === 'offchar') return '这句没有令字';
  return '';
}

function describeHistory(game) {
  if (!game || !game.plays) return { empty: true, text: '这是你的第一局飞花令' };
  const rate = game.total > 0 ? Math.round((game.correct / game.total) * 100) : 0;
  const best = Math.round((game.bestRate || 0) * 100);
  return { empty: false, text: `已走过 ${game.plays} 局 · 平均 ${rate}% · 最好 ${best}%` };
}

function shareTitleIdle(char) {
  return char ? `今日飞花令「${char}」，来接一句` : '今日飞花令，来接一句';
}

function shareTitleScore(char, correct, total) {
  return `我在诗云飞花令「${char}」里接住了 ${correct}/${total} 句，你来试试？`;
}

Page({
  data: {
    phase: 'loading',
    stageIn: false,
    dateText: '',
    char: '',
    dailyChar: '',
    custom: false,
    picking: false,
    chars: [],
    customChars: [],
    total: feihua.ROUNDS_PER_DAY,
    index: 0,
    pips: [],
    aiChars: [],
    aiNote: '',
    options: [],
    picked: -1,
    correct: false,
    note: '',
    last: false,
    practice: false,
    playedToday: '',
    score: 0,
    tierName: '',
    tierLine: '',
    history: { empty: true, text: '' },
    errorText: '',
    startLabel: '走进诗云',
  },

  onLoad() {
    share.enableMenu();
    this.timers = [];
    this.session = null;
    this.answers = [];
    this.dateKey = progress.dateKey(new Date());
    this.customChar = '';
    this.loadIntro();
  },

  onUnload() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  },

  after(ms, fn) {
    const id = setTimeout(() => {
      this.timers = this.timers.filter((t) => t !== id);
      fn();
    }, ms);
    this.timers.push(id);
  },

  /** Fades the current stage in: one frame after the content is in place, so the CSS transition runs. */
  reveal() {
    this.setData({ stageIn: false });
    this.after(ENTER_DELAY_MS, () => this.setData({ stageIn: true }));
  },

  retry() {
    this.loadIntro();
  },

  loadIntro(opts) {
    const picking = !!(opts && opts.picking);
    this.setData({ phase: 'loading', errorText: '', picking: false });
    this.dateKey = progress.dateKey(new Date());
    const customChar = this.customChar || undefined;
    gameData
      .loadDailyFeihua(this.dateKey, customChar)
      .then((session) => {
        this.session = session;
        const today = progress.getSummary().game.today;
        const dailyDone = today.plays > 0;
        this.setData({
          phase: 'intro',
          dateText: dateText(this.dateKey),
          char: session.char,
          dailyChar: session.dailyChar,
          custom: session.custom,
          picking,
          chars: session.chars,
          customChars: session.customChars,
          total: session.rounds.length,
          practice: dailyDone && !session.custom,
          playedToday: dailyDone ? `今天你已接住 ${today.correct}/${today.total} 句` : '',
          startLabel: session.custom ? '开始练习' : dailyDone ? '再走一遍' : '走进诗云',
          pips: pipsFor([], 0, session.rounds.length, false),
        });
        this.reveal();
      })
      .catch(() => this.setData({ phase: 'error', errorText: '诗云暂时没有回应，稍后再来看看。' }));
  },

  togglePicker() {
    this.setData({ picking: !this.data.picking });
  },

  pickChar(e) {
    const char = e.currentTarget.dataset.char;
    if (!char || !this.data.customChars.includes(char)) return;
    this.customChar = char === this.data.dailyChar ? '' : char;
    this.setData({ picking: false, stageIn: false });
    this.after(LEAVE_MS, () => this.loadIntro());
  },

  useDaily() {
    if (!this.customChar && !this.data.custom) return;
    this.customChar = '';
    this.setData({ picking: false, stageIn: false });
    this.after(LEAVE_MS, () => this.loadIntro());
  },

  start() {
    this.dateKey = progress.dateKey(new Date());
    this.setData({ stageIn: false });
    this.after(LEAVE_MS, () => {
      const customChar = this.customChar || undefined;
      gameData
        .loadDailyFeihua(this.dateKey, customChar)
        .then((session) => {
          this.session = session;
          this.answers = [];
          this.showAiTurn(0);
        })
        .catch(() => this.setData({ phase: 'error', errorText: '诗云暂时没有回应，稍后再来看看。' }));
    });
  },

  showAiTurn(i) {
    const round = this.session.rounds[i];
    const ling = this.session.char;
    const ai = round.aiLine;
    this.setData({
      phase: 'ai_turn',
      stageIn: false,
      index: i,
      aiChars: paintLine(ai.text, ling),
      aiNote: `${ai.dynasty ? `${ai.dynasty} · ` : ''}${ai.poet}《${ai.title}》`,
      options: [],
      picked: -1,
      correct: false,
      note: '',
      last: i === this.session.rounds.length - 1,
      pips: pipsFor(this.answers, i, this.session.rounds.length, true),
    });
    this.after(ENTER_DELAY_MS, () => this.setData({ stageIn: true }));
    this.after(AI_HOLD_MS, () => {
      if (this.data.phase === 'ai_turn' && this.data.index === i) this.showAsking(i);
    });
  },

  skipAi() {
    if (this.data.phase !== 'ai_turn') return;
    this.showAsking(this.data.index);
  },

  showAsking(i) {
    const round = this.session.rounds[i];
    const ling = this.session.char;
    this.setData({
      phase: 'asking',
      stageIn: false,
      index: i,
      options: round.options.map((opt, index) => ({
        index,
        chars: paintLine(opt.text, ling),
        kind: opt.kind,
        note: '',
      })),
      picked: -1,
      correct: false,
      note: '',
      last: i === this.session.rounds.length - 1,
      pips: pipsFor(this.answers, i, this.session.rounds.length, true),
    });
    this.after(ENTER_DELAY_MS, () => this.setData({ stageIn: true }));
  },

  choose(e) {
    if (this.data.phase !== 'asking') return;
    const picked = Number(e.currentTarget.dataset.index);
    const i = this.data.index;
    const round = this.session.rounds[i];
    if (!Number.isInteger(picked) || picked < 0 || picked >= round.options.length) return;
    const correct = picked === round.answerIndex;
    this.answers.push(correct);
    this.setData({
      phase: 'revealed',
      picked,
      correct,
      note: round.note,
      options: round.options.map((opt, index) => ({
        index,
        chars: paintLine(opt.text, this.session.char),
        kind: opt.kind,
        note: optionNote(opt, round.note),
      })),
      pips: pipsFor(this.answers, i, this.session.rounds.length, false),
    });
  },

  next() {
    if (this.data.phase !== 'revealed') return;
    this.setData({ stageIn: false });
    const i = this.data.index + 1;
    this.after(LEAVE_MS, () => (i >= this.session.rounds.length ? this.finish() : this.showAiTurn(i)));
  },

  finish() {
    const total = this.session.rounds.length;
    const correct = this.answers.filter(Boolean).length;
    const today = progress.getSummary().game.today;
    // Custom practice and daily replays must not overwrite today's recorded score.
    const firstDaily = !this.session.custom && today.plays === 0;
    if (firstDaily) progress.recordGameResult({ correct, total, date: this.dateKey });
    const tier = feihua.scoreFeihua(correct, total);
    this.setData({
      phase: 'result',
      stageIn: false,
      score: correct,
      total,
      tierName: tier.name,
      tierLine: tier.line,
      history: describeHistory(progress.getSummary().game),
      practice: true,
      pips: pipsFor(this.answers, 0, total, false),
    });
    this.after(ENTER_DELAY_MS, () => this.setData({ stageIn: true }));
  },

  replayDaily() {
    this.customChar = '';
    this.setData({ stageIn: false, picking: false });
    this.after(LEAVE_MS, () => {
      this.loadIntroThenStart();
    });
  },

  changeChar() {
    this.setData({ stageIn: false });
    this.after(LEAVE_MS, () => this.loadIntro({ picking: true }));
  },

  loadIntroThenStart() {
    this.dateKey = progress.dateKey(new Date());
    gameData
      .loadDailyFeihua(this.dateKey)
      .then((session) => {
        this.session = session;
        this.setData({
          char: session.char,
          dailyChar: session.dailyChar,
          custom: false,
          total: session.rounds.length,
        });
        this.answers = [];
        this.showAiTurn(0);
      })
      .catch(() => this.setData({ phase: 'error', errorText: '诗云暂时没有回应，稍后再来看看。' }));
  },

  goGalaxy() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: share.GALAXY_PATH });
  },

  shareCard() {
    const char = this.data.char || this.data.dailyChar;
    if (this.data.phase === 'result') {
      return { title: shareTitleScore(char, this.data.score, this.data.total), path: GAME_PATH, imageUrl: share.COVER };
    }
    return { title: shareTitleIdle(char), path: GAME_PATH, imageUrl: share.COVER };
  },

  onShareAppMessage() {
    return this.shareCard();
  },

  onShareTimeline() {
    const card = this.shareCard();
    return { title: card.title, query: '', imageUrl: card.imageUrl };
  },
});
