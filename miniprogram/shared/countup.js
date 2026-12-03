// Rolling count-up for stats numbers: interpolation, formatting and a single-timer controller.
// Pure functions plus a controller whose clock and timers can be injected (see test/countup.test.mjs).

const DEFAULT_DURATION = 1600;
const TICK_MS = 33;

function easeOutCubic(t) {
  const u = 1 - t;
  return 1 - u * u * u;
}

/** Integer shown `elapsed` ms into a count from `from` to `to`; always lands exactly on `to`. */
function valueAt(from, to, elapsed, duration) {
  if (!(duration > 0) || elapsed >= duration) return to;
  if (elapsed <= 0) return from;
  return Math.round(from + (to - from) * easeOutCubic(elapsed / duration));
}

/** 1234567 -> "1,234,567". Non-finite input renders as "0". */
function formatInt(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return '0';
  const sign = v < 0 ? '-' : '';
  return sign + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Small changes finish quickly; anything big uses the full duration. 0 means "just set it". */
function durationFor(from, to, max) {
  const steps = Math.abs(to - from);
  if (steps <= 1) return 0;
  return Math.min(max, 400 + steps * 10);
}

/**
 * One timer, one callback per visible change. Progress comes from the clock, not from counting
 * ticks, so a slow frame skips numbers instead of stretching the animation.
 */
function createCountUp(options) {
  const onUpdate = options.onUpdate;
  const now = options.now || Date.now;
  const setTimer = options.setTimer || setTimeout;
  const clearTimer = options.clearTimer || clearTimeout;
  const tickMs = options.tickMs || TICK_MS;
  let timer = null;
  let shown = options.initial || 0;

  function stop() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function emit(v) {
    if (v === shown) return;
    shown = v;
    onUpdate(v);
  }

  return {
    current: () => shown,
    isRunning: () => timer !== null,
    stop,
    /** Count from `from` to `to`; with `animate` false, or a change of at most one, jump straight there. */
    start(from, to, duration, animate) {
      stop();
      const d = animate === false ? 0 : durationFor(from, to, duration === undefined ? DEFAULT_DURATION : duration);
      if (d === 0) {
        emit(to);
        return;
      }
      emit(from);
      const t0 = now();
      const step = () => {
        const elapsed = now() - t0;
        emit(valueAt(from, to, elapsed, d));
        timer = elapsed >= d ? null : setTimer(step, tickMs);
      };
      step();
    },
  };
}

module.exports = { DEFAULT_DURATION, TICK_MS, easeOutCubic, valueAt, formatInt, durationFor, createCountUp };
