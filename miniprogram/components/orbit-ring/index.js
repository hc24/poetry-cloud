// Faint orbit trail: one dot per consecutive active day. Static geometry (setData once per value),
// the slow rotation and fade-in are CSS animations on the render thread.
const { orbitDots, ringCount, RING_RADII } = require('../../shared/orbit');

Component({
  properties: {
    days: { type: Number, value: 0 },
    // Diameter in rpx.
    size: { type: Number, value: 360 },
  },

  data: { dots: [], rings: [] },

  observers: {
    'days, size'(days, size) {
      const dots = orbitDots(days).map((d) => {
        const r = d.radius * size;
        return {
          style: `transform: rotate(${d.angle}deg) translateX(${r}rpx); opacity: ${d.opacity.toFixed(2)}; animation-delay: ${d.delay.toFixed(2)}s;`,
        };
      });
      const rings = RING_RADII.slice(0, ringCount(days)).map((r) => ({ style: `width: ${r * 2 * size}rpx; height: ${r * 2 * size}rpx;` }));
      this.setData({ dots, rings });
    },
  },
});
