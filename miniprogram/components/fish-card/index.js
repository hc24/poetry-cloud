// The line fished from the cloud: thin type with the tapped character in gold, above the star dock.
// A faint stack of the previous catches sits above it. Events: favorite, gopoet, sharestack, close.
Component({
  properties: {
    entry: { type: Object, value: null },
    stack: { type: Array, value: [] },
    visible: { type: Boolean, value: false },
    fav: { type: Boolean, value: false },
  },

  data: { list: [] },

  observers: {
    entry(entry) {
      // A one-item keyed list: a new catch remounts the card, so its fade-in plays again.
      this.setData({ list: entry ? [entry] : [] });
    },
  },

  methods: {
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
