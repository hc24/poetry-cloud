// Saved lines ("收藏"): a quiet full-screen list. Tap a line to fly to its poet. Events: close, gopoet.
const progress = require('../../services/progress');
const { readTopbar } = require('../../shared/topbar');

Component({
  properties: {
    open: { type: Boolean, value: false },
    haptic: { type: Boolean, value: true },
  },

  data: { top: 44, items: [] },

  observers: {
    open(open) {
      if (open) this.refresh();
    },
  },

  lifetimes: {
    attached() {
      this.setData({ top: readTopbar().top });
    },
  },

  methods: {
    refresh() {
      this.setData({ items: progress.getFavorites() });
    },
    remove(e) {
      progress.removeFavorite(e.currentTarget.dataset.id);
      this.refresh();
    },
    go(e) {
      const item = this.data.items.find((f) => f.id === e.currentTarget.dataset.id);
      if (item) this.triggerEvent('gopoet', { poetId: item.poetId, poemIndex: item.poemIndex });
    },
    toggleHaptic() {
      this.triggerEvent('haptic', { on: !this.properties.haptic });
    },
    close() {
      this.triggerEvent('close', {});
    },
    noop() {},
  },
});
