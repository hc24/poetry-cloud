// Quiet dynasty strip under the top bar: a row of small capsules that slides sideways, one per dynasty,
// plus a one-line status with 清除 while the map is filtered. Presentational: the page owns the selection
// (shared/dynastySelect.js) and the engine filter. Events: toggle { code }, all.
Component({
  properties: {
    chips: { type: Array, value: [] },
    // True while the selection is not "all".
    active: { type: Boolean, value: false },
    summary: { type: String, value: '' },
    // Tucked away while a sheet, panel or the cloud owns the screen.
    away: { type: Boolean, value: false },
    top: { type: Number, value: 90 },
  },

  methods: {
    onChip(e) {
      this.triggerEvent('toggle', { code: Number(e.currentTarget.dataset.code) });
    },

    onAll() {
      this.triggerEvent('all', {});
    },
  },
});
