import test from 'node:test';
import assert from 'node:assert/strict';
import { CHASE_FOV, chasePose, driftCameraBlend, driftLeadOffset } from './car-camera.js';

test('a resting car keeps the compact chase framing', () => {
  const pose = chasePose(0);
  assert.equal(pose.distance, 2.7);
  assert.equal(pose.height, 2.25);
  assert.equal(pose.fov, CHASE_FOV);
  assert.equal(pose.lookAhead, 1.15);
  assert.equal(pose.driftLead, 0);
});

test('speed pulls the chase camera back, up, and wider while aiming further ahead', () => {
  const slow = chasePose(20);
  const fast = chasePose(140);
  assert.ok(fast.distance > slow.distance + 0.8, `distance ${slow.distance} -> ${fast.distance}`);
  assert.ok(fast.height > slow.height + 0.2, `height ${slow.height} -> ${fast.height}`);
  assert.ok(fast.fov > slow.fov + 6, `fov ${slow.fov} -> ${fast.fov}`);
  assert.ok(fast.lookAhead > slow.lookAhead + 2, `lookAhead ${slow.lookAhead} -> ${fast.lookAhead}`);
});

test('boost and drift extend the chase pose without unbounded travel', () => {
  const plain = chasePose(120);
  const boost = chasePose(120, { boost: true });
  assert.ok(boost.distance > plain.distance);
  assert.ok(boost.fov > plain.fov);

  const drift = chasePose(120, { drifting: true, slipAngle: 0.5 });
  assert.ok(drift.distance > plain.distance);
  assert.ok(drift.height > plain.height);
  assert.ok(drift.fov > plain.fov);
  assert.ok(drift.driftLead > 0.03 && drift.driftLead <= 0.08);

  const wild = chasePose(400, { boost: true, drifting: true, slipAngle: 9 });
  assert.ok(wild.distance <= 8.75);
  assert.ok(wild.fov <= 64);
  assert.ok(wild.driftLead <= 0.1);
});

test('high-speed drift keeps the car framed instead of throwing the target down the slide', () => {
  const pose = chasePose(220, { boost: true, drifting: true, slipAngle: 0.8 });
  assert.ok(pose.lookAhead <= 4.5, `lookAhead ${pose.lookAhead} throws the car too low`);
  assert.ok(pose.driftLead <= 0.08, `driftLead ${pose.driftLead} pulls the target sideways`);
  assert.ok(pose.distance <= 8.4, `distance ${pose.distance} loses too much context`);
});

test('drift camera anchors to travel direction only as the slide approaches 100 degrees', () => {
  assert.equal(driftCameraBlend(0), 0);
  assert.ok(driftCameraBlend(Math.PI / 12) < 0.05);
  assert.ok(driftCameraBlend(Math.PI / 2) > 0.5);
  assert.equal(driftCameraBlend(Math.PI * 100 / 180), 1);
  assert.equal(driftCameraBlend(9), 1);
});

test('drift lead is capped close to the car even at extreme sideways velocity', () => {
  const lead = driftLeadOffset({ x: 42, z: -31 }, 0.17);
  assert.ok(Math.hypot(lead.x, lead.z) <= 0.850001);
  assert.ok(Math.abs(lead.x) < 0.7 && Math.abs(lead.z) < 0.7);
  assert.deepEqual(driftLeadOffset({ x: Number.NaN, z: 0 }, 0.17), { x: 0, z: 0 });
});

test('the pose treats reverse and garbage speeds as magnitudes and defaults', () => {
  assert.equal(chasePose(-90).distance, chasePose(90).distance);
  assert.equal(chasePose(Number.NaN).distance, 2.7);
  assert.equal(chasePose(-90, { slipAngle: 0.6 }).driftLead, 0);
});

test('drift lead only exists while the telemetry flags a drift', () => {
  assert.equal(chasePose(120, { slipAngle: 0.6 }).driftLead, 0);
  assert.ok(chasePose(120, { drifting: true, slipAngle: 0.6 }).driftLead > 0.03);
});