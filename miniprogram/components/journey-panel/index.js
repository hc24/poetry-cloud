// "星图进度" panel: per-dynasty light-up rings, milestones, streak orbit and the nebula skin picker.
// Everything animates with CSS; numbers use the count-up component. Reads progress when opened.
const data = require('../../data/index');
const C = require('../../shared/constants');
const progress = require('../../services/progress');
const { formatInt } = require('../../shared/countup');
const { SKINS, ORDER } = require('../../shared/skins');
const { readTopbar } = require('../../shared/topbar');
const { panelMetrics } = require('../../shared/panelLayout');
const sel = require('../../shared/dynastySelect');

const C_MILESTONES = progress.MILESTONES;
function windowInfo() {
  return wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
}

function ringStyle(i, color, lit, total, m) {
  const size = m.ring - i * m.ringStep;
  const RING_WIDTH = m.ringWidth;
  const fraction = total ? lit / total : 0;
  // A faint arc stays visible even when only a handful of poets are lit.
  const deg = lit > 0 ? Math.max(4, Math.round(fraction * 360)) : 0;
  const mask = `radial-gradient(farthest-side, transparent calc(100% - ${RING_WIDTH}rpx), #000 calc(100% - ${RING_WIDTH - 1}rpx))`;
  return [
    `width: ${size}rpx; height: ${size}rpx;`,
    `background: conic-gradient(${color} 0deg ${deg}deg, rgba(255, 255, 255, 0.06) ${deg}deg 360deg);`,
    `-webkit-mask: ${mask}; mask: ${mask};`,
    `animation-delay: ${(i * 0.12).toFixed(2)}s;`,
  ].join(' ');
}

Component({
  properties: {
    open: { type: Boolean, value: false },
    // Dynasties the star map is made of (one bit each). The legend below the rings is its second entry point.
    filterMask: { type: Number, value: C.ALL_DYNASTY_MASK },
  },

  data: {
    top: 44,
    m: { ring: 340, ringStep: 33, ringWidth: 11, bigFont: 54, orbit: 260, swatch: 64, gap: 30, scroll: false },
    litCount: 0,
    totalPoets: 0,
    totalText: '0',
    rings: [],
    milestones: [],
    streak: { current: 0, best: 0 },
    nextText: '',
    skins: [],
    favCount: 0,
    hint: '',
    chipOff: [false, false, false, false, false, false, false],
  },

  observers: {
    open(open) {
      if (open) this.refresh();
    },
    filterMask(mask) {
      this.setData({ chipOff: C.DYNASTIES_BY_TIME.map((d) => !sel.hasDynasty(mask, d.code)) });
    },
  },

  lifetimes: {
    attached() {
      const top = readTopbar().top;
      const win = windowInfo();
      const safe = win.safeArea && win.screenHeight ? Math.max(0, win.screenHeight - win.safeArea.bottom) : 0;
      this.setData({ top, m: panelMetrics({ windowWidth: win.windowWidth || 375, windowHeight: win.windowHeight || 667, topPx: top, safeBottomPx: safe }) });
    },
    detached() {
      clearTimeout(this.hintTimer);
    },
  },

  methods: {
    refresh() {
      const stars = data.getStars();
      if (!stars) return;
      const summary = progress.getSummary();
      const by = progress.litCountByDynasty(stars).sort((a, b) => C.DYNASTY_ORDER.indexOf(a.code) - C.DYNASTY_ORDER.indexOf(b.code));
      const rings = by.map((d, i) => {
        const dyn = C.DYNASTIES[d.code];
        return {
          name: dyn.name,
          color: dyn.color,
          lit: d.lit,
          totalText: formatInt(d.total),
          style: ringStyle(i, dyn.color, d.lit, d.total, this.data.m),
          dotStyle: `background: ${dyn.color}; color: ${dyn.color};`,
        };
      });
      const next = summary.skins.next;
      const poemsRead = summary.poemsRead;
      const streak = summary.streak.current;
      let nextText = '读一首诗，离下一片星云就近一点。';
      if (next) {
        const left = Math.max(1, next.poems - poemsRead);
        nextText = poemsRead > 0 ? `再读 ${left} 首，解锁「${SKINS[next.id].name}」星云` : `读满 ${next.poems} 首，解锁「${SKINS[next.id].name}」星云`;
      } else if (poemsRead > 0) {
        nextText = '所有星云都已解锁。';
      }
      this.setData({
        litCount: summary.litCount,
        totalPoets: stars.count,
        totalText: formatInt(stars.count),
        rings,
        milestones: C_MILESTONES.map((n) => ({ n, reached: summary.litCount >= n })),
        streak: { current: streak, best: summary.streak.best },
        nextText,
        favCount: summary.favorites,
        skins: ORDER.map((id) => {
          const skin = SKINS[id];
          const unlocked = summary.skins.unlocked.includes(id);
          const need = progress.SKIN_UNLOCKS.find((u) => u.id === id);
          return {
            id,
            name: skin.name,
            locked: !unlocked,
            selected: summary.skins.selected === id,
            need: need ? need.poems : 0,
            swatch: `background: radial-gradient(circle at 32% 30%, ${skin.swatch[1]}, ${skin.swatch[0]} 70%);`,
          };
        }),
        hint: '',
      });
    },

    pickSkin(e) {
      const id = e.currentTarget.dataset.id;
      const skin = this.data.skins.find((s) => s.id === id);
      if (!skin) return;
      if (skin.locked) {
        this.whisper(`读满 ${skin.need} 首诗后解锁「${skin.name}」`);
        return;
      }
      if (!progress.selectSkin(id)) return;
      this.setData({ skins: this.data.skins.map((s) => Object.assign({}, s, { selected: s.id === id })) });
      this.triggerEvent('skinchange', { id });
    },

    /** A legend label was tapped: the star map becomes a galaxy of the chosen dynasties (the page owns the selection). */
    pickDynasty(e) {
      const code = Number(e.currentTarget.dataset.code);
      const next = sel.toggleMask(this.properties.filterMask, code);
      this.triggerEvent('dynasty', { code });
      this.whisper(sel.isAll(next) ? '回到全部朝代的星图' : sel.detailOf(next, sel.statsByDynasty(data.getStars())));
    },

    whisper(text) {
      clearTimeout(this.hintTimer);
      this.setData({ hint: text });
      this.hintTimer = setTimeout(() => this.setData({ hint: '' }), 2600);
    },

    openFavorites() {
      this.triggerEvent('favorites', {});
    },

    close() {
      this.triggerEvent('close', {});
    },

    noop() {},
  },
});

