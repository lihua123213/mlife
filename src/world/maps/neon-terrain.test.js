import test from 'node:test';
import assert from 'node:assert/strict';
import { SITE } from '../../site.js';
import {
  neonGroundHeight, neonPlateauCollider, neonRampBarriers, neonRampCollider, neonRoadColliders, neonRoadHeight,
} from './neon-terrain.js';

test('the neon approach is a continuous 90 m climb from tunnel grade to the loop plateau', () => {
  const ramp = SITE.neon.ramp;
  assert.deepEqual(ramp, { x0: 96, x1: 186, z0: 1.25, z1: 17.25, height: 8 });
  assert.equal(SITE.neon.height, 8);
  assert.equal(neonGroundHeight(ramp.x0, 9.25), 0);
  assert.equal(neonGroundHeight((ramp.x0 + ramp.x1) / 2, 9.25), 4);
  assert.equal(neonGroundHeight(ramp.x1, 9.25), 8);
  assert.equal(neonGroundHeight(ramp.x1 + 40, 9.25), 8);
  let previous = -Infinity;
  for (let x = ramp.x0; x <= ramp.x1; x += 1) {
    const y = neonGroundHeight(x, 9.25);
    assert.ok(y >= previous, `ramp height decreases at x=${x}`);
    previous = y;
  }
});

test('the loop is a substantially larger one-way circuit with four rectangular roads', () => {
  const loop = SITE.neon.roads.filter((road) => road.name !== 'ramp');
  assert.deepEqual(loop.map((road) => road.name), ['main', 'east', 'top', 'west']);
  const main = loop[0];
  const east = loop[1];
  const top = loop[2];
  const west = loop[3];
  assert.ok(main.x1 - main.x0 >= 300);
  assert.ok(main.z1 - top.z0 >= 200);
  assert.ok(loop.every((road) => road.y === SITE.neon.height));
  assert.deepEqual(SITE.neon.bounds, { x0: 96, x1: 520, z0: -220, z1: 220 });
});

test('road height keeps a shared micro-relief field above the drivable terrain', () => {
  const x = 141, z = 9.25;
  const base = neonGroundHeight(x, z);
  const road = neonRoadHeight(x, z);
  assert.ok(Math.abs(road - base) <= 0.02);
  assert.notEqual(road, base);
  assert.ok(Math.abs(neonRoadHeight(250, -90) - SITE.neon.height) <= 0.02);
});

test('the ramp collider is a driveable rotated slab whose top meets both grades', () => {
  const collider = neonRampCollider();
  assert.equal(collider.tag, 'neonRamp');
  assert.equal(collider.driveable, true);
  assert.ok(collider.angle > 0 && collider.angle < 0.2);
  const midX = (collider.x0 + collider.x1) / 2;
  const midY = (collider.y0 + collider.y1) / 2;
  const topMid = midY + Math.cos(collider.angle) * (collider.y1 - collider.y0) / 2;
  assert.ok(Math.abs(topMid - SITE.neon.height / 2) < 1e-9);
  assert.equal(collider.z0, SITE.neon.ramp.z0);
  assert.equal(collider.z1, SITE.neon.ramp.z1);
});

test('the whole plateau has a safety floor so road-to-wall gaps cannot drop the car', () => {
  const collider = neonPlateauCollider();
  const { bounds, ramp, height } = SITE.neon;
  assert.equal(collider.tag, 'neonPlateauSafety');
  assert.equal(collider.driveable, true);
  assert.deepEqual(
    { x0: collider.x0, x1: collider.x1, z0: collider.z0, z1: collider.z1 },
    { x0: ramp.x1, x1: bounds.x1, z0: bounds.z0, z1: bounds.z1 },
  );
  assert.ok(collider.y1 <= height && collider.y1 >= height - 0.05);
  assert.ok(collider.y0 < collider.y1 - 0.3);
});

test('both ramp sides have continuous fixed barriers above the local grade', () => {
  const barriers = neonRampBarriers();
  const { ramp } = SITE.neon;
  assert.ok(barriers.length >= 30);
  for (let x = ramp.x0; x <= ramp.x1; x += 1) {
    for (const z of [ramp.z0 - 0.2, ramp.z1 + 0.2]) {
      assert.ok(barriers.some((barrier) => (
        x >= barrier.x0 && x <= barrier.x1 && z >= barrier.z0 && z <= barrier.z1
      )), `ramp side is open at ${x}, ${z}`);
    }
  }
  for (const barrier of barriers) {
    assert.equal(barrier.tag, 'neonRampBarrier');
    assert.ok(barrier.y1 - barrier.y0 >= 1.1);
  }
});

test('every loop road has a driveable top collider at plateau height', () => {
  const colliders = neonRoadColliders();
  assert.equal(colliders.length, 4);
  for (const collider of colliders) {
    assert.equal(collider.driveable, true);
    assert.equal(collider.y1, SITE.neon.height);
    assert.ok(collider.y0 < collider.y1);
  }
});
