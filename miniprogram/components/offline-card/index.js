// One offline pack row. Emits `action` with { id, action: 'download' | 'pause' | 'remove' }.
Component({
  properties: {
    card: { type: Object, value: null },
    canDownload: { type: Boolean, value: false },
  },
  methods: {
    act(e) {
      this.triggerEvent('action', { id: this.properties.card.id, action: e.currentTarget.dataset.action });
    },
  },
});
