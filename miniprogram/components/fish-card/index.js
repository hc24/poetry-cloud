// The lines fished from the cloud: one featured couplet at a time in a vertical snap-scrolling area, the
// neighbours peeking in dim and small. The card keeps one size. Gold = the tapped character. The action row
// applies to the focused line. A faint stack of earlier catches sits above.
// Events: focus {index, source}, favorite, gopoet, sharestack, close.
Component({
  properties: {
    // Candidate lines for the tapped character, featured one first.
    items: { type: Array, value: [] },
    current: { type: Number, value: 0 },
    // Changes with every new tap, so the card fades in again; moving between lines does not.
    session: { type: Number, value: 0 },
    stack: { type: Array, value: [] },
    visible: { type: Boolean, value: false },
    fav: { type: Boolean, value: false },
    // One-time lines: "已收藏，可在「我的收藏」查看" and "上下滑动，看更多".
    tip: { type: String, value: '' },
    swipeHint: { type: Boolean, value: false },
  },

  data: { shell: [], older: [] },

  observers: {
    session(session) {
      // A one-item keyed list: a new tap remounts the body (and its swiper at line 1).
      this.setData({ shell: session ? [session] : [] });
    },
    // Only the last two older catches are drawn above the card, so it never grows into the counter on short screens.
    stack(stack) {
      this.setData({ older: (stack || []).slice(-2) });
    },
  },

  methods: {
    onChange(e) {
      // source is 'touch' for a finger snap and '' for programmatic changes (the page buzzes only for touch).
      this.triggerEvent('focus', { index: e.detail.current, source: e.detail.source || '' });
    },
    favorite() {
      this.triggerEvent('favorite', {});
    },
    goPoet() {
      this.triggerEvent('gopoet', {});
    },
    shareStack() {
      this.triggerEvent('sharestack', {});
    },
    close() {
      this.triggerEvent('close', {});
    },
    noop() {},
  },
});
