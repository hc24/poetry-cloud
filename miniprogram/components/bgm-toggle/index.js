// 常驻的背景音乐开关：右下角一颗半透明圆钮。
// 播放时三条声波起伏并亮成金色，关闭时并成一组静默的竖线；刚切换时旁边短暂浮出一句提示。
const audio = require('../../services/audio');
const TIP_MS = 1800;

Component({
  properties: {
    // 全屏海报、引导弹窗等遮挡层出现时收起（不可见也不可点）。
    away: { type: Boolean, value: false },
  },

  data: { on: true, playing: false, tip: '' },

  lifetimes: {
    attached() {
      this.setData({ on: audio.isOn(), playing: audio.isPlaying() });
      this.offAudio = audio.onChange((state) => this.setData({ on: state.on, playing: state.playing }));
    },

    detached() {
      if (this.offAudio) this.offAudio();
      clearTimeout(this.tipTimer);
    },
  },

  methods: {
    tap() {
      audio.toggle();
      this.setData({ tip: audio.isOn() ? '乐起' : '静音' });
      clearTimeout(this.tipTimer);
      this.tipTimer = setTimeout(() => this.setData({ tip: '' }), TIP_MS);
    },
  },
});
