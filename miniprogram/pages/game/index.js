// Daily game "真诗还是云诗": five questions, same set for everyone on a local date.
// All motion is CSS (transform/opacity) switched by class changes, so each step costs one setData.

const core = require('../../services/gameCore');
const gameData = require('../../services/gameData');
const progress = require('../../services/progress');
const share = require('../../shared/share');

const GAME_PATH = '/pages/game/index';
const LEAVE_MS = 520;
const ENTER_DELAY_MS = 60;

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

function toChars(text, drift) {
  return drift.map((d) => ({ ch: d.ch, dx: d.dx, dy: d.dy, rot: d.rot, delay: d.delay }));
}

Page({
  data: {
    phase: 'loading',
    stageIn: false,
    dateText: '',
    total: core.QUESTIONS_PER_DAY,
    index: 0,
    pips: [],
    lines: [],
    picked: '',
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
  },

  onLoad() {
    share.enableMenu();
    this.timers = [];
    this.questions = [];
    this.answers = [];
    this.dateKey = progress.dateKey(new Date());
    this.load();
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

  load() {
    this.setData({ phase: 'loading', errorText: '' });
    gameData
      .loadDailyQuestions(this.dateKey)
      .then((questions) => {
        this.questions = questions;
        const today = progress.getSummary().game.today;
        this.setData({
          phase: 'intro',
          dateText: dateText(this.dateKey),
          total: questions.length,
          practice: today.plays > 0,
          playedToday: today.plays > 0 ? `今天你已找到 ${today.correct}/${today.total} 首真诗` : '',
          pips: pipsFor([], 0, questions.length, false),
        });
        this.reveal();
      })
      .catch(() => this.setData({ phase: 'error', errorText: '诗云暂时没有回应，稍后再来看看。' }));
  },

  /** Fades the current stage in: one frame after the content is in place, so the CSS transition runs. */
  reveal() {
    this.setData({ stageIn: false });
    this.after(ENTER_DELAY_MS, () => this.setData({ stageIn: true }));
  },

  retry() {
    this.load();
  },

  start() {
    this.answers = [];
    this.dateKey = progress.dateKey(new Date());
    this.setData({ stageIn: false });
    this.after(LEAVE_MS, () => this.showQuestion(0));
  },

  showQuestion(i) {
    const q = this.questions[i];
    const realFirst = q.realSide === 'a';
    const real = { side: realFirst ? 'a' : 'b', kind: 'real', chars: toChars(q.real.text, core.driftFor(q.real.text)) };
    const cloud = { side: realFirst ? 'b' : 'a', kind: 'cloud', chars: toChars(q.cloud.text, core.driftFor(q.cloud.text)) };
    const lines = realFirst ? [real, cloud] : [cloud, real];
    this.setData({
      phase: 'asking',
      stageIn: false,
      index: i,
      lines,
      picked: '',
      correct: false,
      note: '',
      last: i === this.questions.length - 1,
      pips: pipsFor(this.answers, i, this.questions.length, true),
    });
    this.after(ENTER_DELAY_MS, () => this.setData({ stageIn: true }));
  },

  choose(e) {
    if (this.data.phase !== 'asking') return;
    const side = e.currentTarget.dataset.side;
    const i = this.data.index;
    const q = this.questions[i];
    const correct = core.isCorrect(q, side);
    this.answers.push(correct);
    const attribution = `${q.real.dynasty ? q.real.dynasty + ' · ' : ''}${q.real.poet}《${q.real.title}》`;
    this.setData({
      phase: 'revealed',
      picked: side,
      correct,
      note: attribution,
      pips: pipsFor(this.answers, i, this.questions.length, false),
    });
  },

  next() {
    if (this.data.phase !== 'revealed') return;
    this.setData({ stageIn: false });
    const i = this.data.index + 1;
    this.after(LEAVE_MS, () => (i >= this.questions.length ? this.finish() : this.showQuestion(i)));
  },

  finish() {
    const total = this.questions.length;
    const correct = this.answers.filter(Boolean).length;
    if (!this.data.practice) progress.recordGameResult({ correct, total, date: this.dateKey });
    const tier = core.scoreTier(correct, total);
    this.setData({
      phase: 'result',
      stageIn: false,
      score: correct,
      tierName: tier.name,
      tierLine: tier.line,
      history: core.describeHistory(progress.getSummary().game),
      practice: true,
      pips: pipsFor(this.answers, 0, total, false),
    });
    this.after(ENTER_DELAY_MS, () => this.setData({ stageIn: true }));
  },

  goGalaxy() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: share.GALAXY_PATH });
  },

  shareCard() {
    if (this.data.phase === 'result') {
      return { title: core.shareTitle(this.data.score, this.data.total), path: GAME_PATH, imageUrl: share.COVER };
    }
    return { title: core.SHARE_TITLE_IDLE, path: GAME_PATH, imageUrl: share.COVER };
  },

  onShareAppMessage() {
    return this.shareCard();
  },

  onShareTimeline() {
    const card = this.shareCard();
    return { title: card.title, query: '', imageUrl: card.imageUrl };
  },
});
