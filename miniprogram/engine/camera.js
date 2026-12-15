// Orbit camera: target + distance + yaw/pitch, with eased animations.
const M = require('./math');

const FOV = (50 * Math.PI) / 180;
const MIN_DISTANCE = 6;
const MAX_DISTANCE = 420;
const PITCH_LIMIT = 1.45;

function createCamera() {
  const state = { target: [0, -6, 0], distance: 250, yaw: 0.45, pitch: 0.78 };
  const view = M.mat4();
  const proj = M.mat4();
  const viewProj = M.mat4();
  const eye = [0, 0, 0];
  let aspect = 1;
  let anim = null;

  function clamp() {
    state.distance = Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, state.distance));
    state.pitch = Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, state.pitch));
  }

  function update() {
    clamp();
    const cp = Math.cos(state.pitch);
    eye[0] = state.target[0] + state.distance * cp * Math.sin(state.yaw);
    eye[1] = state.target[1] + state.distance * Math.sin(state.pitch);
    eye[2] = state.target[2] + state.distance * cp * Math.cos(state.yaw);
    M.lookAt(view, eye, state.target, [0, 1, 0]);
    M.perspective(proj, FOV, aspect, 0.5, 2000);
    M.multiply(viewProj, proj, view);
  }

  function setAspect(a) {
    aspect = a || 1;
    update();
  }

  /** Right and up vectors in world space (rows of the view matrix). */
  function basis() {
    return {
      right: [view[0], view[4], view[8]],
      up: [view[1], view[5], view[9]],
    };
  }

  function animateTo(to, durationMs, now) {
    cancel();
    const from = { target: state.target.slice(), distance: state.distance, yaw: state.yaw, pitch: state.pitch };
    return new Promise((resolve) => {
      anim = { from, to, start: now, duration: Math.max(1, durationMs), resolve };
    });
  }

  function step(now) {
    if (!anim) return false;
    const t = Math.min(1, (now - anim.start) / anim.duration);
    const e = M.easeInOutCubic(t);
    const { from, to } = anim;
    if (to.target) for (let i = 0; i < 3; i++) state.target[i] = M.lerp(from.target[i], to.target[i], e);
    if (to.distance !== undefined) {
      // Interpolate distance in log space so zooming feels uniform.
      state.distance = Math.exp(M.lerp(Math.log(from.distance), Math.log(to.distance), e));
    }
    if (to.yaw !== undefined) state.yaw = M.lerpAngle(from.yaw, to.yaw, e);
    if (to.pitch !== undefined) state.pitch = M.lerp(from.pitch, to.pitch, e);
    update();
    if (t >= 1) {
      const done = anim.resolve;
      anim = null;
      done();
    }
    return true;
  }

  function cancel() {
    if (anim) {
      const done = anim.resolve;
      anim = null;
      done();
    }
  }

  /** @returns {import('../types/contracts').CameraState} */
  function snapshot() {
    return { target: [state.target[0], state.target[1], state.target[2]], distance: state.distance, yaw: state.yaw, pitch: state.pitch };
  }

  update();
  return { state, view, proj, viewProj, eye, fov: FOV, update, setAspect, basis, animateTo, step, cancel, snapshot, isAnimating: () => !!anim };
}

module.exports = { createCamera, FOV, MIN_DISTANCE, MAX_DISTANCE };
