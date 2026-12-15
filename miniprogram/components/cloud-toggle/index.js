// Quiet toggle for 诗云模式, under the capsule at the top right. On the first launches (the page
// passes `captions`) it pulses once and a small caption fades in after the dock's introduction.
// Event: toggle.
const INTRO_MS = 15000;

Component({
  properties: {
    on: { type: Boolean, value: false },
    // Tucked away while a sheet or panel owns the screen. Visible by default.
    away: { type: Boolean, value: false },
    // Captions wait until nothing else (onboarding modal, today's card) is in the way.
    guide: { type: Boolean, value: true },
    captions: { type: Boolean, value: false },
    top: { type: Number, value: 90 },
  },

  data: { intro: false },

  observers: {
    'guide, captions'(guide, captions) {
      if (!guide || !captions || this.introPlayed) return;
      this.introPlayed = true;
      this.setData({ intro: true });
      this.introTimer = setTimeout(() => this.setData({ intro: false }), INTRO_MS);
    },
  },

  lifetimes: {
    detached() {
      clearTimeout(this.introTimer);
    },
  },

  methods: {
    tap() {
      this.triggerEvent('toggle', { on: !this.properties.on });
    },
  },
});
