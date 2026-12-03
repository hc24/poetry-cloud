// Number that rolls up to `value`. Starts when `ready` becomes true and re-runs only when `value`
// changes. One timer, throttled setData on this component only (the page and the WebGL canvas
// are never re-rendered by it). `animated: false` shows the final number immediately.
const { createCountUp, formatInt, DEFAULT_DURATION } = require('../../shared/countup');

Component({
  properties: {
    value: { type: Number, value: 0 },
    ready: { type: Boolean, value: true },
    duration: { type: Number, value: DEFAULT_DURATION },
    animated: { type: Boolean, value: true },
  },

  data: {
    display: '0',
    final: '0',
  },

  observers: {
    'value, ready'(value, ready) {
      this.sync(value, ready);
    },
  },

  lifetimes: {
    attached() {
      this.counter = createCountUp({ onUpdate: (v) => this.setData({ display: formatInt(v) }) });
      this.target = null;
      this.live = false;
      this.sync(this.properties.value, this.properties.ready);
    },
    detached() {
      if (this.counter) this.counter.stop();
    },
  },

  methods: {
    sync(value, ready) {
      if (!this.counter) return;
      const v = Number.isFinite(value) ? value : 0;
      const final = formatInt(v);
      if (final !== this.data.final) this.setData({ final });
      if (!ready) {
        // Hidden or not loaded yet: settle on the final number (no stale partial value when shown
        // again) and count from zero the next time a different value appears.
        if (this.live) this.counter.start(this.target, this.target, 0, false);
        this.live = false;
        return;
      }
      if (v === this.target) return;
      const from = this.live ? this.counter.current() : 0;
      this.live = true;
      this.target = v;
      this.counter.start(from, v, this.properties.duration, this.properties.animated);
    },
  },
});
