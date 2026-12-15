// Quiet dock with the three galaxy entries: today's star, progress, game. Captions and the hint
// only play on the first launches (the page decides via services/dock.js); everything animates
// with CSS on the render thread. Events: daily, progress, game, hintdone.

const ITEMS = [
  { key: 'daily', label: '今日之星', icon: '/assets/icon-dock-daily.png', delay: 0.9 },
  { key: 'progress', label: '我的星图', icon: '/assets/icon-dock-progress.png', delay: 2.4 },
  { key: 'game', label: '真诗还是云诗', icon: '/assets/icon-dock-game.png', delay: 3.9 },
];
const CAPTION_END_S = 11;
const HINT_MS = 9000;

Component({
  properties: {
    // Tucked away (invisible, not tappable) while a sheet or panel owns the screen. Visible by default.
    away: { type: Boolean, value: false },
    // Captions and the hint wait until nothing else (onboarding modal, today's card) is in the way.
    guide: { type: Boolean, value: true },
    captions: { type: Boolean, value: false },
    hint: { type: Boolean, value: false },
    dailyDot: { type: Boolean, value: false },
    progressDot: { type: Boolean, value: false },
    gameDot: { type: Boolean, value: false },
  },

  data: {
    items: ITEMS.map((it) => Object.assign({}, it, { life: (CAPTION_END_S - it.delay).toFixed(1) })),
    intro: false,
    hintOn: false,
  },

  observers: {
    'guide, captions, hint'(guide, captions, hint) {
      if (!guide) return;
      if (captions && !this.introPlayed) {
        this.introPlayed = true;
        this.setData({ intro: true });
        this.introTimer = setTimeout(() => this.setData({ intro: false }), (CAPTION_END_S + 1) * 1000);
      }
      if (hint && !this.hintPlayed) {
        this.hintPlayed = true;
        this.setData({ hintOn: true });
        this.triggerEvent('hintshown', {});
        this.hintTimer = setTimeout(() => this.endHint(), HINT_MS);
      }
    },
  },

  lifetimes: {
    detached() {
      clearTimeout(this.introTimer);
      clearTimeout(this.hintTimer);
    },
  },

  methods: {
    endHint() {
      clearTimeout(this.hintTimer);
      if (!this.data.hintOn) return;
      this.setData({ hintOn: false });
      this.triggerEvent('hintdone', {});
    },

    tap(e) {
      this.endHint();
      this.triggerEvent(e.currentTarget.dataset.key, {});
    },
  },
});
