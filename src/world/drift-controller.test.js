import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec3 } from 'cannon-es';
import {
  computeDriftTelemetry, computeSteering, computeWheelGrip,
  DRIFT_MAX_ANGLE, DRIFT_RECOVERY_ANGLE,
} from './drift-controller.js';


test('steering authority falls smoothly as speed increases and is bounded at a stop', () => {
  const low = computeSteering({ steer: 1, speed: 0, slipAngle: 0, yawRate: 0 });
  const high = computeSteering({ steer: 1, speed: 40, slipAngle: 0, yawRate: 0 });

  assert.equal(low, 0.58);
  assert.ok(high < low * 0.65, `high-speed steering was ${high}`);
  assert.ok(high >= 0.3);
  assert.equal(computeSteering({ steer: -1, speed: 0, slipAngle: 0, yawRate: 0 }), -0.58);
  assert.equal(computeSteering({ steer: 20, speed: NaN, slipAngle: Infinity, yawRate: NaN }), 0.58);
});

test('countersteer opposes a signed slide without cancelling driver steering entirely', () => {
  const straight = computeSteering({ steer: 0.8, speed: 24, slipAngle: 0.5, yawRate: 0 });
  const corrected = computeSteering({ steer: 0.8, speed: 24, slipAngle: -0.5, yawRate: 0 });
  const opposite = computeSteering({ steer: -0.8, speed: 24, slipAngle: 0.5, yawRate: 0 });

  assert.ok(straight < 0.8 * 0.58, `${straight} should countersteer against positive slip`);
  assert.ok(corrected > straight);
  assert.ok(opposite < straight);
  assert.ok(Math.abs(corrected - straight) <= 0.16 + 1e-12);
  assert.ok(Math.abs(computeSteering({ steer: 0.8, speed: 24, slipAngle: 2, yawRate: 4 })) <= 0.448 + 1e-12);
});

test('large signed slip still countersteers when simultaneous yaw would cancel the old assist', () => {
  for (const handbrake of [false, true]) {
    for (const sign of [-1, 1]) {
      const input = { steer: sign * 0.8, speed: 30, yawRate: -sign * 9.4, handbrake };
      const driverOnly = computeSteering({ ...input, slipAngle: 0, yawRate: 0 });
      const sliding = computeSteering({ ...input, slipAngle: sign * 1.5 });

      assert.ok(sign * (driverOnly - sliding) > 0.015,
        `assist approached zero for sign ${sign}, handbrake ${handbrake}: ${driverOnly} -> ${sliding}`);
      assert.ok(Math.abs(sliding) <= 0.375 + 1e-12, `assist exceeded the speed-limited steering bound`);
    }
  }
});

test('handbrake breaks rear grip much more than front grip', () => {
  const normal = { ...computeWheelGrip({ speed: 24, steer: 0, handbrake: false, slipping: false }) };
  const handbrake = computeWheelGrip({ speed: 24, steer: 0, handbrake: true, slipping: false });

  assert.deepEqual(normal, { front: 4.2, rear: 4.2 });
  assert.equal(handbrake.front, 4.2);
  assert.ok(handbrake.rear < 1.2, `rear grip was ${handbrake.rear}`);
  assert.ok(handbrake.front - handbrake.rear > normal.front - normal.rear + 3);
});

test('fast steering breaks rear grip while keeping front grip planted', () => {
  const straight = { ...computeWheelGrip({ speed: 30, steer: 0, handbrake: false, slipping: false }) };
  const limitedSteer = computeSteering({ steer: 1, speed: 30, slipAngle: 0, yawRate: 0 });
  const turning = computeWheelGrip({ speed: 30, steer: limitedSteer, handbrake: false, slipping: false });

  assert.ok(limitedSteer >= 0.3 && limitedSteer <= 0.4, `speed-limited steering was ${limitedSteer}`);
  assert.ok(turning.rear < straight.rear - 0.35, `real rear grip drop was ${straight.rear - turning.rear}`);
  assert.ok(turning.front >= 3.8);
  assert.ok(turning.front > turning.rear);
  assert.equal(computeWheelGrip({ speed: 5, steer: 1, handbrake: false, slipping: false }).rear, 4.2);
});

test('releasing the handbrake and steering restores rear grip', () => {
  const sliding = { ...computeWheelGrip({ speed: 18, steer: 1, handbrake: true, slipping: true }) };
  const recovered = computeWheelGrip({ speed: 18, steer: 0, handbrake: false, slipping: false });

  assert.ok(recovered.rear > sliding.rear * 2);
  assert.equal(recovered.rear, 4.2);
});

test('drift angle preserves real over-90-degree slides and clamps control at 100 degrees', () => {
  const chassis = {
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    vectorToLocalFrame(velocity, target = new Vec3()) { return target.copy(velocity); },
    velocity: new Vec3(20, 0, -5),
    angularVelocity: new Vec3(0, 0.4, 0),
  };
  const telemetry = computeDriftTelemetry(chassis);
  assert.ok(Math.abs(telemetry.rawSlipAngle) > Math.PI / 2);
  assert.ok(Math.abs(telemetry.slipAngle - DRIFT_MAX_ANGLE) < 1e-12);
  assert.equal(telemetry.atLimit, true);
  assert.ok(Math.abs(DRIFT_MAX_ANGLE * 180 / Math.PI - 100) < 1e-9);
  assert.ok(DRIFT_RECOVERY_ANGLE < DRIFT_MAX_ANGLE);
});

test('rear grip returns before the 100-degree drift limit', () => {
  const sliding = { ...computeWheelGrip({ speed: 30, steer: 0.4, handbrake: true, slipping: true, slipAngle: 0 }) };
  const limiting = { ...computeWheelGrip({
    speed: 30, steer: 0.4, handbrake: true, slipping: true,
    slipAngle: (DRIFT_RECOVERY_ANGLE + DRIFT_MAX_ANGLE) / 2,
  }) };
  const limited = { ...computeWheelGrip({
    speed: 30, steer: 0.4, handbrake: true, slipping: true, slipAngle: DRIFT_MAX_ANGLE,
  }) };
  assert.ok(limiting.rear > sliding.rear);
  assert.ok(limited.rear >= 4.19, `rear grip must recover at the limit, got ${limited.rear}`);
});

test('telemetry transforms chassis velocity into signed local slip without Three', () => {
  const chassis = {
    position: new Vec3(100, 2, -50),
    quaternion: new (class {
      constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; }
      conjugate(target) { return target.set(-this.x, -this.y, -this.z, this.w); }
    })(),
    vectorToLocalFrame(velocity, target = new Vec3()) { return target.copy(velocity); },
    velocity: new Vec3(6, 0, 20),
    angularVelocity: new Vec3(0, 0.8, 0),
  };
  const telemetry = computeDriftTelemetry(chassis);

  assert.ok(Math.abs(telemetry.slipAngle - Math.atan2(6, 20)) < 1e-12);
  assert.equal(telemetry.lateralSlip, 6);
  assert.equal(telemetry.yawRate, 0.8);
  assert.ok(Math.abs(telemetry.speed - Math.hypot(6, 20)) < 1e-12);
  assert.equal(telemetry.drifting, true);
  assert.equal(telemetry.recovering, false);
});

test('telemetry separates normal driving, recovery and a stopped chassis', () => {
  const chassis = {
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    vectorToLocalFrame(velocity, target = new Vec3()) { return target.copy(velocity); },
    velocity: new Vec3(), angularVelocity: new Vec3(),
  };
  assert.deepEqual(computeDriftTelemetry(chassis), {
    rawSlipAngle: 0, slipAngle: 0, atLimit: false,
    lateralSlip: 0, yawRate: 0, speed: 0, drifting: false, recovering: false,
  });

  chassis.velocity.set(0, 0, 20);
  chassis.angularVelocity.set(0, 0.4, 0);
  assert.equal(computeDriftTelemetry(chassis).drifting, false);
  assert.equal(computeDriftTelemetry(chassis).recovering, true);

  chassis.velocity.set(2.2, 0, 20);
  chassis.angularVelocity.set(0, 1.3, 0);
  assert.equal(computeDriftTelemetry(chassis).drifting, true);
});

test('moderate cornering stays below drift thresholds while a handbrake slide crosses them', () => {
  const chassis = {
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    vectorToLocalFrame(velocity, target = new Vec3()) { return target.copy(velocity); },
    velocity: new Vec3(), angularVelocity: new Vec3(),
  };
  chassis.velocity.set(1.8, 0, 20);
  chassis.angularVelocity.set(0, 1.3, 0);
  assert.equal(computeDriftTelemetry(chassis).drifting, false);

  chassis.velocity.set(2.2, 0, 20);
  assert.equal(computeDriftTelemetry(chassis).drifting, true);

  chassis.velocity.set(3.7, 0, 20);
  chassis.angularVelocity.set(0, 0, 0);
  assert.equal(computeDriftTelemetry(chassis).drifting, true);
});

test('telemetry and grip reuse mutable module-level result targets', () => {
  const localTargets = [];
  const chassis = {
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    vectorToLocalFrame(velocity, target = new Vec3()) {
      localTargets.push(target);
      return target.copy(velocity);
    },
    velocity: new Vec3(1, 0, 20), angularVelocity: new Vec3(0, 1.3, 0),
  };
  const telemetry = computeDriftTelemetry(chassis);
  chassis.velocity.set(3, 0, 18);
  assert.equal(computeDriftTelemetry(chassis), telemetry);
  assert.equal(localTargets[0], localTargets[2]);
  assert.equal(localTargets[1], localTargets[3]);
  assert.equal(telemetry.lateralSlip, 3);
  assert.equal(telemetry.drifting, true);

  const grip = computeWheelGrip({ speed: 20, steer: 0, handbrake: false, slipping: false });
  assert.equal(computeWheelGrip({ speed: 20, steer: 0, handbrake: true, slipping: false }), grip);
  assert.ok(grip.rear < 1.2);
});

test('telemetry handles a rotated Cannon chassis and a missing local-velocity helper', () => {
  const chassis = {
    quaternion: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
    velocity: new Vec3(20, 0, -6),
    angularVelocity: new Vec3(0, 0.5, 0),
  };
  const telemetry = computeDriftTelemetry(chassis);

  assert.ok(Math.abs(telemetry.lateralSlip - 6) < 1e-12, `local lateral slip was ${telemetry.lateralSlip}`);
  assert.ok(Math.abs(telemetry.slipAngle - Math.atan2(6, 20)) < 1e-12);
  assert.equal(telemetry.drifting, true);
});
