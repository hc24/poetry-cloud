// Quiet dynasty strip under the top counters: a row of small capsules that slides sideways, one per dynasty,
// plus a status line naming the chosen galaxy with 回到全部. Presentational: the page owns the selection
// (shared/dynastySelect.js) and the engine. Events: toggle { code }, all.
Component({
  properties: {
    chips: { type: Array, value: [] },
    // True while the selection is not "all".
    active: { type: Boolean, value: false },
    summary: { type: String, value: '' },
    // Tucked away while a sheet, panel or the cloud owns the screen.
    away: { type: Boolean, value: false },
    top: { type: Number, value: 90 },
    pick: String,
    left: Number,
    right: Number,
  },

  data: { quick: ['小学', '初中', '高中'] },

  methods: {
    onQuick(e) {
      this.triggerEvent('quick', { id: e.currentTarget.dataset.id });
    },

    onChip(e) {
      this.triggerEvent('toggle', { code: Number(e.currentTarget.dataset.code) });
    },

    onAll() {
      this.triggerEvent('all', {});
    },
  },
});
