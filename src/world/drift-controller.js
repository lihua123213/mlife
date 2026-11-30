const MIN_SPEED = 8;
const MAX_SPEED = 38;
const LOW_SPEED_STEER = 0.58;
const HIGH_SPEED_STEER = 0.3;
const BASE_GRIP = 4.2;
const DRIFT_SPEED = 4;
const DRIFT_SLIP_ANGLE = 0.18;
const DRIFT_LATERAL_SLIP = 2;
const DRIFT_YAW_RATE = 1.2;
export const DRIFT_RECOVERY_ANGLE = 85 * Math.PI / 180;
export const DRIFT_MAX_ANGLE = 100 * Math.PI / 180;
const LOCAL_TARGET = {
  x: 0, y: 0, z: 0,
  copy(source) { this.x = source.x; this.y = source.y; this.z = source.z; return this; },
};
const TELEMETRY_TARGET = {
  rawSlipAngle: 0, slipAngle: 0, atLimit: false,
  lateralSlip: 0, yawRate: 0, speed: 0, drifting: false, recovering: false,
};
const GRIP_TARGET = { front: BASE_GRIP, rear: BASE_GRIP };
const EMPTY_VECTOR = { x: 0, y: 0, z: 0 };
const IDENTITY_QUATERNION = { x: 0, y: 0, z: 0, w: 1 };

const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function driftLimitRecovery(slipAngle) {
  const t = clamp((Math.abs(finite(slipAngle)) - DRIFT_RECOVERY_ANGLE)
    / (DRIFT_MAX_ANGLE - DRIFT_RECOVERY_ANGLE), 0, 1);
  return t * t * (3 - 2 * t);
}

export function computeSteering({ steer, speed, slipAngle, yawRate, handbrake } = {}) {
  const input = clamp(finite(steer), -1, 1);
  const velocity = Math.max(0, finite(speed));
  if (input === 0) return 0;
  const speedFactor = clamp((velocity - MIN_SPEED) / (MAX_SPEED - MIN_SPEED), 0, 1);
  const maxSteer = LOW_SPEED_STEER + (HIGH_SPEED_STEER - LOW_SPEED_STEER) * speedFactor;
  const slip = finite(slipAngle);
  const yaw = finite(yawRate);
  // Assist only becomes useful once the rear is moving; a stationary handbrake
  // turn must not inject steering. Its authority is deliberately smaller than
  // the driver's so it cannot take over or induce a spin.
  const assistAuthority = handbrake ? 0.24 : 0.12;
  const assist = clamp((-slip * 0.22 - yaw * 0.012) * assistAuthority,
    -0.16, 0.16) * speedFactor;
  return clamp(input * maxSteer + assist, -maxSteer, maxSteer);
}

export function computeWheelGrip({ speed, steer, handbrake, slipping, slipAngle = 0 } = {}) {
  const velocity = Math.max(0, finite(speed));
  const turn = Math.abs(clamp(finite(steer), -1, 1));
  const fastTurn = clamp((velocity - 12) / 18, 0, 1) * turn;
  const slide = slipping ? 0.86 : 1;
  let front = BASE_GRIP - 0.4 * fastTurn;
  let rear = BASE_GRIP - 1.65 * fastTurn;
  if (handbrake && velocity > 1) {
    // The handbrake releases the rear axle progressively from a standstill,
    // rather than teleporting its friction to a different physical regime.
    const lock = clamp((velocity - 1) / 7, 0, 1);
    rear *= 1 - 0.92 * lock;
  }
  const recovery = driftLimitRecovery(slipAngle);
  const limitedRear = rear * slide;
  GRIP_TARGET.front = front * slide;
  GRIP_TARGET.rear = limitedRear + (BASE_GRIP - limitedRear) * recovery;
  return GRIP_TARGET;
}

function rotateByInverseQuaternion(quaternion, velocity, target) {
  const { x, y, z, w } = quaternion;
  const qx = -x;
  const qy = -y;
  const qz = -z;
  // q^-1 * v * q, expanded for a unit quaternion. Cannon Vec3-compatible
  // objects need no dependency or allocation in this controller.
  const tx = 2 * (qy * velocity.z - qz * velocity.y);
  const ty = 2 * (qz * velocity.x - qx * velocity.z);
  const tz = 2 * (qx * velocity.y - qy * velocity.x);
  target.x = velocity.x + w * tx + (qy * tz - qz * ty);
  target.y = velocity.y + w * ty + (qz * tx - qx * tz);
  target.z = velocity.z + w * tz + (qx * ty - qy * tx);
  return target;
}

export function computeDriftTelemetry(chassis) {
  const velocity = chassis?.velocity || EMPTY_VECTOR;
  const angularVelocity = chassis?.angularVelocity || EMPTY_VECTOR;
  const quaternion = chassis?.quaternion || IDENTITY_QUATERNION;
  const local = typeof chassis?.vectorToLocalFrame === 'function'
    ? chassis.vectorToLocalFrame(velocity, LOCAL_TARGET)
    : rotateByInverseQuaternion(quaternion, velocity, LOCAL_TARGET);
  const lateralSlip = finite(local.x);
  const forwardSlip = finite(local.z);
  const speed = Math.hypot(lateralSlip, forwardSlip);
  const rawSlipAngle = speed > 0.05 ? Math.atan2(lateralSlip, forwardSlip) : 0;
  const slipAngle = clamp(rawSlipAngle, -DRIFT_MAX_ANGLE, DRIFT_MAX_ANGLE);
  const yawRate = typeof chassis?.vectorToLocalFrame === 'function'
    ? chassis.vectorToLocalFrame(angularVelocity, LOCAL_TARGET).y || 0
    : rotateByInverseQuaternion(quaternion, angularVelocity, LOCAL_TARGET).y || 0;
  const moving = speed > DRIFT_SPEED;
  const drifting = moving && (
    Math.abs(slipAngle) > DRIFT_SLIP_ANGLE
    || (Math.abs(lateralSlip) > DRIFT_LATERAL_SLIP && Math.abs(yawRate) > DRIFT_YAW_RATE)
  );
  const recovering = speed > 1 && !drifting && Math.abs(yawRate) > 0.12;
  TELEMETRY_TARGET.rawSlipAngle = rawSlipAngle;
  TELEMETRY_TARGET.slipAngle = slipAngle;
  TELEMETRY_TARGET.atLimit = Math.abs(rawSlipAngle) >= DRIFT_MAX_ANGLE - 1e-6;
  TELEMETRY_TARGET.lateralSlip = lateralSlip;
  TELEMETRY_TARGET.yawRate = finite(yawRate);
  TELEMETRY_TARGET.speed = speed;
  TELEMETRY_TARGET.drifting = drifting;
  TELEMETRY_TARGET.recovering = recovering;
  return TELEMETRY_TARGET;
}
