// Quiet "今日之星" text block that fades in at the bottom of the galaxy. No box: soft gradient,
// thin letter-spaced type, staggered CSS fade. Events: open (read the poet), poster (诗签), close.
Component({
  properties: {
    daily: { type: Object, value: null },
    visible: { type: Boolean, value: false },
    dateText: { type: String, value: '' },
    dynastyName: { type: String, value: '' },
  },

  methods: {
    openPoet() {
      this.triggerEvent('open', { poetIndex: this.properties.daily ? this.properties.daily.poetIndex : -1 });
    },
    openPoster() {
      this.triggerEvent('poster', {});
    },
    close() {
      this.triggerEvent('close', {});
    },
    noop() {},
  },
});
