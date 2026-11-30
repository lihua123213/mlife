export const CHASE_FOV = 46;
export const HOOD_FOV = 48;
export const DRIFT_CAMERA_START = 10 * Math.PI / 180;
export const DRIFT_CAMERA_MAX = 100 * Math.PI / 180;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;

export function driftCameraBlend(slipAngle) {
  const t = clamp((Math.abs(finite(slipAngle)) - DRIFT_CAMERA_START)
    / (DRIFT_CAMERA_MAX - DRIFT_CAMERA_START), 0, 1);
  return t * t * (3 - 2 * t);
}

export function chasePose(speedKmh, { boost = false, drifting = false, slipAngle = 0 } = {}) {
  const speed = clamp(Math.abs(finite(speedKmh)) / 150, 0, 1);
  const ease = Math.pow(speed, 0.9);
  const drift = clamp(Math.abs(finite(slipAngle)), 0, DRIFT_CAMERA_MAX);
  const driftT = drift / DRIFT_CAMERA_MAX;
  return {
    distance: 2.7 + 1.2 * ease + (boost ? 0.175 : 0) + (drifting ? 0.06 : 0),
    height: 2.25 + 0.4 * ease + (drifting ? 0.06 : 0),
    fov: CHASE_FOV + 10 * ease + (boost ? 3 : 0) + (drifting ? 0.8 : 0),
    lookAhead: 1.15 + 3.0 * ease,
    driftLead: drifting ? 0.03 + driftT * 0.05 : 0,
    driftBlend: drifting ? driftCameraBlend(drift) : 0,
  };
}

export function driftLeadOffset(velocity, factor, maxLength = 0.85) {
  let x = finite(velocity?.x) * finite(factor);
  let z = finite(velocity?.z) * finite(factor);
  const length = Math.hypot(x, z);
  if (length > maxLength) {
    x *= maxLength / length;
    z *= maxLength / length;
  }
  return { x, z };
}