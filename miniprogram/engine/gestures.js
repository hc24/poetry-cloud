// Touch handling: one finger orbits, two fingers pinch-zoom and pan, a short still touch is a tap.

const TAP_MAX_MS = 300;
const TAP_MAX_MOVE = 10;
const ROTATE_SPEED = 0.0055;
const INERTIA_DECAY = 0.92;

function createGestures(camera, { now, onTap, onInteract }) {
  let touches = new Map();
  let startTime = 0;
  let moved = 0;
  let startPoint = null;
  let lastPinch = null;
  let velocity = { yaw: 0, pitch: 0 };
  let lastMoveTime = 0;

  function centroid(list) {
    let x = 0;
    let y = 0;
    for (const t of list) {
      x += t.x;
      y += t.y;
    }
    return { x: x / list.length, y: y / list.length };
  }

  function pinchInfo(list) {
    const [a, b] = list;
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: centroid(list) };
  }

  function handle(phase, list, viewportHeight) {
    if (phase === 'start') {
      onInteract();
      velocity = { yaw: 0, pitch: 0 };
      if (touches.size === 0) {
        startTime = now();
        moved = 0;
        startPoint = list[0] ? { x: list[0].x, y: list[0].y } : null;
      }
      touches = new Map(list.map((t) => [t.id, { x: t.x, y: t.y }]));
      lastPinch = list.length >= 2 ? pinchInfo(list.slice(0, 2)) : null;
      if (list.length >= 2) moved = Infinity;
      return;
    }

    if (phase === 'move') {
      onInteract();
      if (list.length === 1 && touches.size === 1) {
        const prev = touches.get(list[0].id);
        if (prev) {
          const dx = list[0].x - prev.x;
          const dy = list[0].y - prev.y;
          if (startPoint) moved = Math.max(moved, Math.hypot(list[0].x - startPoint.x, list[0].y - startPoint.y));
          const s = camera.state;
          s.yaw -= dx * ROTATE_SPEED;
          s.pitch += dy * ROTATE_SPEED;
          const t = now();
          const dt = Math.max(1, t - lastMoveTime);
          lastMoveTime = t;
          velocity = { yaw: (-dx * ROTATE_SPEED) / dt, pitch: (dy * ROTATE_SPEED) / dt };
          camera.update();
        }
      } else if (list.length >= 2) {
        const info = pinchInfo(list.slice(0, 2));
        if (lastPinch && lastPinch.dist > 0 && info.dist > 0) {
          camera.state.distance *= lastPinch.dist / info.dist;
          const { right, up } = camera.basis();
          const k = (camera.state.distance * 2 * Math.tan(camera.fov / 2)) / Math.max(1, viewportHeight);
          const dx = (info.mid.x - lastPinch.mid.x) * k;
          const dy = (info.mid.y - lastPinch.mid.y) * k;
          for (let i = 0; i < 3; i++) camera.state.target[i] += -right[i] * dx + up[i] * dy;
          camera.update();
        }
        lastPinch = info;
        moved = Infinity;
      }
      touches = new Map(list.map((t) => [t.id, { x: t.x, y: t.y }]));
      return;
    }

    // end / cancel: `list` holds the touches still on screen.
    const wasSingle = touches.size === 1;
    const lifted = [...touches.entries()].find(([id]) => !list.some((t) => t.id === id));
    touches = new Map(list.map((t) => [t.id, { x: t.x, y: t.y }]));
    lastPinch = list.length >= 2 ? pinchInfo(list.slice(0, 2)) : null;
    if (phase === 'end' && wasSingle && list.length === 0 && moved < TAP_MAX_MOVE && now() - startTime < TAP_MAX_MS && lifted) {
      onTap(lifted[1].x, lifted[1].y);
      velocity = { yaw: 0, pitch: 0 };
    }
    if (now() - lastMoveTime > 80) velocity = { yaw: 0, pitch: 0 };
  }

  /** Applies orbit inertia; returns true while still moving. */
  function step(dtMs) {
    if (touches.size > 0) return false;
    if (Math.abs(velocity.yaw) < 1e-6 && Math.abs(velocity.pitch) < 1e-6) return false;
    camera.state.yaw += velocity.yaw * dtMs;
    camera.state.pitch += velocity.pitch * dtMs;
    const decay = Math.pow(INERTIA_DECAY, dtMs / 16.7);
    velocity.yaw *= decay;
    velocity.pitch *= decay;
    camera.update();
    return true;
  }

  return { handle, step, active: () => touches.size > 0 };
}

module.exports = { createGestures };
