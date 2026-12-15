// "收藏" entry of the cloud mode UI: a bookmark-with-star icon, a count badge and a small label, right under
// the cloud toggle. Event: open.
Component({
  properties: {
    count: { type: Number, value: 0 },
    // Shown only in 诗云模式; tucked away while a sheet or panel owns the screen.
    show: { type: Boolean, value: false },
    away: { type: Boolean, value: false },
    // Same top as the cloud toggle; the entry sits one toggle height below it.
    top: { type: Number, value: 90 },
  },
  methods: {
    tap() {
      this.triggerEvent('open', {});
    },
  },
});
