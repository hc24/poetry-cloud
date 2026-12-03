// Camera framing for the poet sheet: where to look, and from how far, so the selected star and its 诗友
// land inside the strip of screen above the sheet. Loaded on demand (require.async) from the data subpackage.
// Keeps the current yaw and pitch; only the target and the distance change.

const { createCamera } = require('../engine/camera');

const MIN_DISTANCE = 60;
const MAX_DISTANCE = 420; // the camera's own limit
const FILL = 0.84; // share of the strip the stars may use, the rest is margin

function screenBox(cam, positions, indices, width, height) {
  const vp = cam.viewProj;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const i of indices) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const w = vp[3] * px + vp[7] * py + vp[11] * pz + vp[15];
    if (w <= 0.1) continue;
    const x = (((vp[0] * px + vp[4] * py + vp[8] * pz + vp[12]) / w) * 0.5 + 0.5) * width;
    const y = (0.5 - ((vp[1] * px + vp[5] * py + vp[9] * pz + vp[13]) / w) * 0.5) * height;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  return { x0, x1, y0, y1 };
}

/**
 * @param {{camera: {target: number[], distance: number, yaw: number, pitch: number}, positions: ArrayLike<number>, indices: number[], width: number, height: number, rect: {left: number, right: number, top: number, bottom: number}, minDistance?: number, maxDistance?: number}} o
 * @returns {{target: number[], distance: number, fits: boolean}} `fits`: every star ended inside the strip (false when even the farthest allowed zoom is not enough)
 */
function frameVisible(o) {
  const cam = createCamera();
  cam.setAspect(o.width / o.height);
  cam.state.yaw = o.camera.yaw;
  cam.state.pitch = o.camera.pitch;
  const min = o.minDistance || MIN_DISTANCE;
  const max = o.maxDistance || MAX_DISTANCE;
  // Start at the middle of the stars' bounding box.
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const i of o.indices) {
    for (let k = 0; k < 3; k++) {
      const v = o.positions[i * 3 + k];
      lo[k] = Math.min(lo[k], v);
      hi[k] = Math.max(hi[k], v);
    }
  }
  const target = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
  let distance = Math.min(max, Math.max(min, o.camera.distance));
  const rcx = (o.rect.left + o.rect.right) / 2;
  const rcy = (o.rect.top + o.rect.bottom) / 2;
  const availW = (o.rect.right - o.rect.left) * FILL;
  const availH = (o.rect.bottom - o.rect.top) * FILL;
  for (let pass = 0; pass < 14; pass++) {
    cam.state.target = target.slice();
    cam.state.distance = distance;
    cam.update();
    const b = screenBox(cam, o.positions, o.indices, o.width, o.height);
    if (!isFinite(b.x0)) break;
    // Slide the target so the box is centred in the strip: screen px -> world units at the target's depth.
    const k = (2 * distance * Math.tan(cam.fov / 2)) / o.height;
    const { right, up } = cam.basis();
    const dx = ((b.x0 + b.x1) / 2 - rcx) * k;
    const dy = (rcy - (b.y0 + b.y1) / 2) * k;
    for (let c = 0; c < 3; c++) target[c] += right[c] * dx + up[c] * dy;
    // Zoom so the box fills the strip (a single star shrinks to the nearest allowed distance).
    const need = Math.max((b.x1 - b.x0) / availW, (b.y1 - b.y0) / availH);
    const before = distance;
    distance = Math.min(max, Math.max(min, distance * Math.min(2, Math.max(0.6, need))));
    // Converged: the box fills the strip and is centred, or the zoom has hit a limit.
    if (Math.abs(distance - before) < before * 0.004 && Math.abs(dx) + Math.abs(dy) < k * 0.5) break;
  }
  cam.state.target = target.slice();
  cam.state.distance = distance;
  cam.update();
  const box = screenBox(cam, o.positions, o.indices, o.width, o.height);
  const fits = isFinite(box.x0) && box.x0 >= o.rect.left - 1 && box.x1 <= o.rect.right + 1 && box.y0 >= o.rect.top - 1 && box.y1 <= o.rect.bottom + 1;
  return { target, distance, fits };
}

module.exports = { MIN_DISTANCE, MAX_DISTANCE, FILL, frameVisible, screenBox };
