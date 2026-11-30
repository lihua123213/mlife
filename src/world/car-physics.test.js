import test from 'node:test';
import assert from 'node:assert/strict';
import { CAR_SPAWN, createCarPhysics } from './car-physics.js';
import { SITE } from '../site.js';
import { neonPlateauCollider, neonRampBarriers, neonRampCollider, neonRoadColliders, neonGroundHeight } from './maps/neon-terrain.js';

const spawn = { x: 0, y: 0.62, z: 0, yaw: 0 };
const idle = { throttle: 0, steer: 0, handbrake: false, boost: false };

function run(sim, seconds, input = idle, dt = 1 / 60) {
  for (let t = 0; t < seconds - dt / 2; t += dt) sim.update(dt, input);
}

function forwardSpeed(sim) {
  const forward = sim.chassis.quaternion.vmult({ x: 0, y: 0, z: 1 });
  return forward.x * sim.chassis.velocity.x + forward.y * sim.chassis.velocity.y + forward.z * sim.chassis.velocity.z;
}

test('the car uses a 1380 kg chassis and four independently controllable raycast wheels', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });

  assert.equal(sim.chassis.mass, 1380);
  assert.equal(sim.vehicle.wheelInfos.length, 4);
  assert.equal(sim.vehicle.indexForwardAxis, 2);
  assert.equal(sim.vehicle.indexRightAxis, 0);
  run(sim, 1, { ...idle, throttle: 1 });
  assert.ok(Math.abs(sim.vehicle.wheelInfos[2].engineForce) > 0);
  assert.equal(sim.vehicle.wheelInfos[2].engineForce, sim.vehicle.wheelInfos[3].engineForce);
  assert.equal(sim.vehicle.wheelInfos[0].engineForce, 0);
  assert.equal(sim.vehicle.wheelInfos[1].engineForce, 0);
});

test('parked reset initializes wheel suspension so the tires touch the road', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  for (let i = 0; i < sim.vehicle.wheelInfos.length; i++) {
    const wheel = sim.vehicle.wheelInfos[i];
    const transform = sim.vehicle.getWheelTransformWorld(i);
    assert.ok(Math.abs(transform.position.y - wheel.radius) < 0.02,
      `wheel ${i} bottom=${(transform.position.y - wheel.radius).toFixed(3)}`);
  }
});

test('the settled chassis sits in a lower sports-car stance', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 3);
  assert.ok(sim.chassis.position.y < 0.65, `settled chassis height was ${sim.chassis.position.y}`);
  assert.equal(sim.vehicle.numWheelsOnGround, 4);
});

test('throttle accelerates forward and negative throttle reverses', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 2, { ...idle, throttle: 1 });
  assert.ok(forwardSpeed(sim) > 4, `forward speed was ${forwardSpeed(sim)}`);
  assert.ok(sim.chassis.position.z > 2);
  const forwardZ = sim.chassis.position.z;

  run(sim, 3, { ...idle, throttle: -1 });
  assert.ok(forwardSpeed(sim) < -1, `reverse speed was ${forwardSpeed(sim)}`);
  assert.ok(sim.chassis.position.z < forwardZ);
});

test('boost adds acceleration without changing the vehicle mass', () => {
  const normal = createCarPhysics({ spawn, includeFixtures: false });
  const boosted = createCarPhysics({ spawn, includeFixtures: false });
  run(normal, 1.5, { ...idle, throttle: 1 });
  run(boosted, 1.5, { ...idle, throttle: 1, boost: true });

  assert.ok(forwardSpeed(boosted) > forwardSpeed(normal) * 1.15);
  assert.equal(boosted.chassis.mass, normal.chassis.mass);
});

test('steering changes the heading and moves the car laterally', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 1, { ...idle, throttle: 1 });
  run(sim, 1.5, { ...idle, throttle: 0.65, steer: 1 });

  assert.ok(Math.abs(sim.chassis.position.x) > 0.35, `x was ${sim.chassis.position.x}`);
  assert.ok(Math.abs(sim.chassis.quaternion.y) > 0.08, `yaw quaternion was ${sim.chassis.quaternion.y}`);
});

test('the handbrake strongly slows a moving car and locks the rear wheels', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 2, { ...idle, throttle: 1 });
  const before = Math.abs(forwardSpeed(sim));
  run(sim, 0.8, { ...idle, handbrake: true });

  assert.ok(Math.abs(forwardSpeed(sim)) < before * 0.45,
    `speed fell from ${before} to ${Math.abs(forwardSpeed(sim))}`);
  assert.ok(sim.vehicle.wheelInfos[2].brake > sim.vehicle.wheelInfos[0].brake);
  assert.ok(sim.vehicle.wheelInfos[3].brake > sim.vehicle.wheelInfos[1].brake);
});

test('a static building blocker stops the chassis before it passes through', () => {
  const sim = createCarPhysics({
    spawn,
    includeFixtures: false,
    blockers: [{ x0: -3, x1: 3, z0: 6, z1: 8, y0: 0, y1: 3 }],
  });
  run(sim, 4, { ...idle, throttle: 1 });

  assert.ok(sim.chassis.position.z < 4.1, `chassis crossed the wall at z=${sim.chassis.position.z}`);
  assert.ok(sim.chassis.position.z > 1.5, `chassis was pushed out of the world at z=${sim.chassis.position.z}`);
});

test('the road-end barrier leaves the tunnel portal clear while the outer east boundary closes the cat cafe bank', () => {
  const sim = createCarPhysics({ spawn: { x: 20, y: 0.62, z: SITE.tunnel.z, yaw: Math.PI / 2 } });
  const point = { x: SITE.road.side.x1, y: 2, z: SITE.tunnel.z };
  const spansPoint = (body) => body.mass === 0 && body.shapes.some((shape) => (
    shape.halfExtents
    && Math.abs(point.x - body.position.x) <= shape.halfExtents.x
    && Math.abs(point.y - body.position.y) <= shape.halfExtents.y
    && Math.abs(point.z - body.position.z) <= shape.halfExtents.z
  ));

  assert.equal(sim.world.bodies.some(spansPoint), false, 'a base fixture still blocks the tunnel portal center');

  const wallAt = (x) => sim.world.bodies.filter((body) => (
    body.mass === 0
    && Math.abs(body.position.x - x) < 1e-9
    && Math.abs(body.position.y - 2) < 1e-9
    && body.shapes[0]?.halfExtents?.x === 0.5
  ));
  const roadEnd = wallAt(SITE.road.side.x1 + 0.5);
  assert.equal(roadEnd.length, 2, 'the road end must keep two barrier segments');
  assert.deepEqual(roadEnd.map((body) => [
    body.position.z - body.shapes[0].halfExtents.z,
    body.position.z + body.shapes[0].halfExtents.z,
  ]).sort((a, b) => a[0] - b[0]), [
    [SITE.bounds.z0 - 1, SITE.tunnel.z - SITE.tunnel.width / 2],
    [SITE.tunnel.z + SITE.tunnel.width / 2, SITE.bounds.z1 + 1],
  ]);

  const outerEast = wallAt(SITE.bounds.x1 + 0.5);
  assert.equal(outerEast.length, 2, 'the outer east boundary must leave the tunnel corridor open');
  assert.deepEqual(outerEast.map((body) => [
    body.position.z - body.shapes[0].halfExtents.z,
    body.position.z + body.shapes[0].halfExtents.z,
  ]).sort((a, b) => a[0] - b[0]), [
    [SITE.bounds.z0 - 1, SITE.tunnel.z - SITE.tunnel.width / 2],
    [SITE.tunnel.z + SITE.tunnel.width / 2, SITE.bounds.z1 + 1],
  ]);
});

test('a car can drive from the main road through the full base tunnel', () => {
  const sim = createCarPhysics({ spawn: { x: 20, y: 0.62, z: SITE.tunnel.z, yaw: Math.PI / 2 } });
  run(sim, 8, { ...idle, throttle: 0.65 });
  assert.ok(sim.chassis.position.x > 62,
    `car stopped inside the base tunnel at x=${sim.chassis.position.x.toFixed(2)}`);
  assert.ok(Math.abs(sim.chassis.position.z - SITE.tunnel.z) < 0.5,
    `car was deflected out of the tunnel to z=${sim.chassis.position.z.toFixed(2)}`);
  const forward = sim.chassis.quaternion.vmult({ x: 0, y: 0, z: 1 });
  assert.ok(forward.x > 0.9, `car heading flipped in the tunnel: forward.x=${forward.x.toFixed(3)}`);
});

test('a car leaving the tunnel cannot turn north onto the cat cafe sidewalk', () => {
  const sim = createCarPhysics({ spawn: { x: 30, y: 0.62, z: SITE.tunnel.z, yaw: Math.PI } });
  run(sim, 3, { ...idle, throttle: 1 });
  assert.ok(sim.chassis.position.z > SITE.tunnel.z - SITE.tunnel.width / 2 + 0.1,
    `car crossed the tunnel shoulder onto the east bank at z=${sim.chassis.position.z}`);
});

test('tunnel ceilings remain colliders while ordinary overhead blockers are filtered out', () => {
  const ceiling = {
    x0: 24, x1: 96, z0: 4.25, z1: 14.25, y0: 5.5, y1: 5.82, tag: 'tunnelCeiling',
  };
  const overhead = { x0: 28, x1: 32, z0: 5, z1: 7, y0: 2, y1: 3, tag: 'canopy' };
  const groundHugging = { x0: 34, x1: 38, z0: 5, z1: 7, y0: 0, y1: 0.1, tag: 'roadPaint' };
  const sim = createCarPhysics({
    spawn, includeFixtures: false, colliders: [ceiling, overhead, groundHugging],
  });

  const staticBodies = sim.world.bodies.filter((body) => body.mass === 0);
  assert.equal(staticBodies.length, 2, 'only the ground and tagged tunnel ceiling should remain');
  assert.ok(staticBodies.some((body) => (
    Math.abs(body.position.x - 60) < 1e-9
    && Math.abs(body.position.y - 5.66) < 1e-9
    && Math.abs(body.position.z - 9.25) < 1e-9
  )), 'the tunnel ceiling collider was discarded');
});

test('neon street furniture collides relative to the elevated local ground', () => {
  const building = { x0: 300, x1: 320, z0: 20, z1: 40, y0: 8, y1: 15, tag: 'neonBuilding' };
  const tree = { x0: 280, x1: 281, z0: 18, z1: 19, y0: 8, y1: 11, tag: 'tree' };
  const overhead = { x0: 282, x1: 285, z0: 20, z1: 22, y0: 10, y1: 11, tag: 'sign' };
  const roadPaint = { x0: 286, x1: 290, z0: 20, z1: 22, y0: 7.8, y1: 7.9, tag: 'roadPaint' };
  const sim = createCarPhysics({
    spawn: { x: 300, y: 8.62, z: 10, yaw: 0 },
    groundHeight: () => 8,
    includeFixtures: false,
    colliders: [building, tree, overhead, roadPaint],
  });
  const staticBodies = sim.world.bodies.filter((body) => body.mass === 0);
  assert.ok(staticBodies.some((body) => Math.abs(body.position.x - 310) < 1e-9),
    'the elevated building collider was discarded as overhead');
  assert.ok(staticBodies.some((body) => Math.abs(body.position.x - 280.5) < 1e-9),
    'the elevated tree collider was discarded as overhead');
  assert.equal(staticBodies.some((body) => Math.abs(body.position.x - 283.5) < 1e-9), false,
    'a sign above the car should remain filtered');
  assert.equal(staticBodies.some((body) => Math.abs(body.position.x - 288) < 1e-9), false,
    'road paint below the local ground should remain filtered');
});

test('neon boundary walls and ramp barriers survive the overhead collider filter', () => {
  const wall = { x0: 10, x1: 11, z0: -5, z1: 5, y0: 7, y1: 14, tag: 'neonBoundaryEast' };
  const barrier = { x0: 2, x1: 8, z0: 1, z1: 1.3, y0: 3, y1: 5, tag: 'neonRampBarrier' };
  const sim = createCarPhysics({ spawn, includeFixtures: false, colliders: [wall, barrier] });
  const staticBodies = sim.world.bodies.filter((body) => body.mass === 0);
  assert.ok(staticBodies.some((body) => Math.abs(body.position.x - 10.5) < 1e-9),
    'the neon boundary wall collider was discarded as overhead');
  assert.ok(staticBodies.some((body) => Math.abs(body.position.x - 5) < 1e-9
    && Math.abs(body.position.z - 1.15) < 1e-9), 'the ramp barrier collider was discarded');
});

test('driveable neon ramp and plateau colliders survive the overhead filter', () => {
  const ramp = neonRampCollider();
  const roads = neonRoadColliders();
  const sim = createCarPhysics({
    spawn: SITE.neon.spawn,
    groundHeight: neonGroundHeight,
    includeFixtures: false,
    colliders: [ramp, ...roads],
  });
  const staticBodies = sim.world.bodies.filter((body) => body.mass === 0);
  assert.equal(staticBodies.length, 6, 'ground, ramp, and four loop-road slabs must remain');
  const rampBody = staticBodies.find((body) => (
    Math.abs(body.position.x - (ramp.x0 + ramp.x1) / 2) < 1e-9
    && Math.abs(body.position.z - (ramp.z0 + ramp.z1) / 2) < 1e-9
  ));
  assert.ok(rampBody, 'the ramp collider was discarded');
  assert.ok(Math.abs(rampBody.quaternion.z - Math.sin(ramp.angle / 2)) < 1e-9);
  assert.ok(Math.abs(rampBody.quaternion.w - Math.cos(ramp.angle / 2)) < 1e-9);
  for (const road of roads) {
    assert.ok(staticBodies.some((body) => (
      Math.abs(body.position.x - (road.x0 + road.x1) / 2) < 1e-9
      && Math.abs(body.position.y - (road.y0 + road.y1) / 2) < 1e-9
      && Math.abs(body.position.z - (road.z0 + road.z1) / 2) < 1e-9
    )), `${road.roadName} road slab was discarded`);
  }
});

test('the car drives up the neon ramp without a low-speed spin', () => {
  const start = { ...SITE.neon.spawn, y: SITE.neon.spawn.y + neonGroundHeight(SITE.neon.spawn.x) };
  const sim = createCarPhysics({
    spawn: start,
    groundHeight: neonGroundHeight,
    includeFixtures: false,
    colliders: [neonRampCollider(), neonPlateauCollider(), ...neonRampBarriers()],
  });
  run(sim, 1.5, { ...idle, throttle: 0.65 });
  const forward = sim.chassis.quaternion.vmult({ x: 0, y: 0, z: 1 });
  assert.ok(sim.chassis.position.x > start.x + 1,
    `car did not climb the ramp: x=${sim.chassis.position.x}`);
  assert.ok(sim.chassis.position.y > 1, `car fell through the ramp: y=${sim.chassis.position.y}`);
  assert.ok(forward.x > 0.9, `low-speed ramp rollout spun the car: forward=${forward.x}`);
});

test('the plateau safety floor catches the former road-to-wall fall gap', () => {
  const sim = createCarPhysics({
    spawn: { x: 510, y: 8.62, z: 20, yaw: Math.PI / 2 },
    includeFixtures: false,
    colliders: [neonPlateauCollider(), ...neonRampBarriers()],
  });
  run(sim, 1.5);
  assert.ok(sim.chassis.position.y > 8.4,
    `car fell through the plateau safety floor to y=${sim.chassis.position.y}`);
});

test('an abnormal out-of-world fall resets to the active spawn', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  sim.chassis.position.set(0, -12, 0);
  sim.chassis.velocity.set(0, -20, 0);
  sim.update(1 / 60, idle);
  assert.ok(Math.abs(sim.chassis.position.y - spawn.y) < 1e-9);
  assert.equal(sim.chassis.velocity.length(), 0);
});

test('reset restores the exact spawn transform and clears momentum and wheel state', () => {
  const sim = createCarPhysics({ spawn: { x: 4, y: 0.62, z: -3, yaw: Math.PI / 2 }, includeFixtures: false });
  run(sim, 2, { ...idle, throttle: 1, steer: 0.5 });
  sim.reset();

  assert.ok(Math.abs(sim.chassis.position.x - 4) < 1e-9);
  assert.ok(Math.abs(sim.chassis.position.y - 0.62) < 1e-9);
  assert.ok(Math.abs(sim.chassis.position.z + 3) < 1e-9);
  assert.equal(sim.chassis.velocity.length(), 0);
  assert.equal(sim.chassis.angularVelocity.length(), 0);
  for (const wheel of sim.vehicle.wheelInfos) {
    assert.equal(wheel.engineForce, 0);
    assert.equal(wheel.brake, 0);
    assert.equal(wheel.steering, 0);
    assert.equal(wheel.rotation, 0);
  }
});

test('normalized model geometry drives the chassis and wheel placement', () => {
  const sim = createCarPhysics({
    spawn,
    includeFixtures: false,
    geometry: { width: 2.2, length: 4.4, height: 1.2, wheelRadius: 0.36, wheelX: 0.82, frontZ: 1.15, rearZ: -1.45 },
  });
  const half = sim.chassis.shapes[0].halfExtents;
  assert.ok(Math.abs(half.x - 1.1) < 1e-9);
  assert.ok(Math.abs(half.z - 2.2) < 1e-9);
  assert.equal(sim.vehicle.wheelInfos[0].radius, 0.36);
  assert.ok(Math.abs(sim.vehicle.wheelInfos[0].chassisConnectionPointLocal.x + 0.82) < 1e-9);
  assert.ok(Math.abs(sim.vehicle.wheelInfos[0].chassisConnectionPointLocal.z - 1.15) < 1e-9);
  assert.ok(Math.abs(sim.vehicle.wheelInfos[2].chassisConnectionPointLocal.z + 1.45) < 1e-9);
});

test('the storefront wall and closed sliding door stop the car, while an open door passes it', () => {
  const wall = createCarPhysics({
    spawn: { x: 6.3, y: 0.62, z: 4, yaw: Math.PI },
    includeFixtures: true,
  });
  run(wall, 4, { ...idle, throttle: 1 });
  assert.ok(wall.chassis.position.z > 2.1, `car crossed the storefront at z=${wall.chassis.position.z}`);

  const doorBlockers = [
    { x0: 2.7, x1: 4.3, z0: -0.04, z1: 0.06, y0: 0.22, y1: 3.34, tag: 'storeDoor' },
    { x0: 4.3, x1: 5.9, z0: -0.04, z1: 0.06, y0: 0.22, y1: 3.34, tag: 'storeDoor' },
  ];
  const door = createCarPhysics({
    spawn: { x: 4.3, y: 0.62, z: 4, yaw: Math.PI },
    includeFixtures: true,
    doorBlockers,
  });
  run(door, 4, { ...idle, throttle: 1 });
  assert.ok(door.chassis.position.z > 1.8,
    `car crossed the closed sliding door to z=${door.chassis.position.z}`);

  doorBlockers[0].x0 = 1.15; doorBlockers[0].x1 = 2.75;
  doorBlockers[1].x0 = 5.85; doorBlockers[1].x1 = 7.45;
  door.reset();
  run(door, 4, { ...idle, throttle: 1 });
  assert.ok(door.chassis.position.z < 0,
    `open sliding door still blocked the car at z=${door.chassis.position.z}`);
});

test('setMap replaces blockers and colliders while preserving the vehicle and updates reset spawn', () => {
  const oldBlocker = { x0: -3, x1: 3, z0: 6, z1: 8, y0: 0, y1: 3 };
  const initialCollider = { x0: 1, x1: 5, z0: 10, z1: 12 };
  const newBlocker = { x0: -1, x1: 1, z0: 14, z1: 16, y0: 0, y1: 2 };
  const sim = createCarPhysics({
    spawn,
    blockers: [oldBlocker],
    colliders: [initialCollider],
    includeFixtures: false,
  });
  const bodyAt = (x, y, z) => sim.world.bodies.some((body) => (
    body.mass === 0
    && Math.abs(body.position.x - x) < 1e-9
    && Math.abs(body.position.y - y) < 1e-9
    && Math.abs(body.position.z - z) < 1e-9
  ));
  assert.ok(bodyAt(0, 1.5, 7));
  assert.ok(bodyAt(3, 1.5, 11));

  const ground = sim.world.bodies[0];
  const chassis = sim.chassis;
  const vehicle = sim.vehicle;
  const wheels = [...vehicle.wheelInfos];
  const nextSpawn = { x: -4, y: 0.62, z: -5, yaw: Math.PI / 2 };
  sim.setMap({ spawn: nextSpawn, colliders: [newBlocker], includeFixtures: false });

  assert.equal(bodyAt(0, 1.5, 7), false);
  assert.equal(bodyAt(3, 1.5, 11), false);
  assert.ok(bodyAt(0, 1, 15));
  assert.equal(sim.world.bodies[0], ground);
  assert.equal(sim.chassis, chassis);
  assert.equal(sim.vehicle, vehicle);
  for (let i = 0; i < wheels.length; i++) assert.equal(sim.vehicle.wheelInfos[i], wheels[i]);
  assert.ok(Math.abs(sim.chassis.position.x + 4) < 1e-9);
  assert.ok(Math.abs(sim.chassis.position.z + 5) < 1e-9);

  sim.chassis.position.set(20, 3, 20);
  sim.chassis.velocity.set(4, 0, 0);
  sim.reset();
  assert.ok(Math.abs(sim.chassis.position.x + 4) < 1e-9);
  assert.ok(Math.abs(sim.chassis.position.y - 0.62) < 1e-9);
  assert.ok(Math.abs(sim.chassis.position.z + 5) < 1e-9);
  assert.ok(Math.abs(sim.chassis.quaternion.y - Math.SQRT1_2) < 1e-9);
  assert.equal(sim.chassis.velocity.length(), 0);
});

test('clearMap removes tracked blockers, colliders, and fixtures without recreating the car', () => {
  const sim = createCarPhysics({ spawn, blockers: [{ x0: -3, x1: 3, z0: 6, z1: 8 }] });
  assert.ok(sim.world.bodies.length > 2);
  const world = sim.world;
  const ground = world.bodies[0];
  const chassis = sim.chassis;
  const vehicle = sim.vehicle;
  const wheels = [...vehicle.wheelInfos];
  const position = chassis.position.clone();

  sim.clearMap();

  assert.deepEqual(world.bodies, [ground, chassis]);
  assert.equal(sim.world, world);
  assert.equal(sim.chassis, chassis);
  assert.equal(sim.vehicle, vehicle);
  assert.equal(vehicle.chassisBody, chassis);
  for (let i = 0; i < wheels.length; i++) assert.equal(vehicle.wheelInfos[i], wheels[i]);
  assert.deepEqual(chassis.position, position);

  sim.clearMap();
  assert.deepEqual(world.bodies, [ground, chassis]);
});

test('normal steering remains stable without classifying the turn as a drift', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 2.5, { ...idle, throttle: 1 });
  for (let i = 0; i < 120; i++) {
    sim.update(1 / 60, { ...idle, throttle: 0.5, steer: 0.35 });
    assert.equal(sim.drifting, false, `moderate cornering was classified as drift on frame ${i}`);
  }
  const telemetry = sim.driftTelemetry;
  const up = sim.chassis.quaternion.vmult({ x: 0, y: 1, z: 0 });

  assert.ok(Math.abs(telemetry.yawRate) < 1.2, `yaw rate was ${telemetry.yawRate}`);
  assert.ok(Math.abs(telemetry.lateralSlip) < 2.5, `lateral slip was ${telemetry.lateralSlip}`);
  assert.ok(up.y > 0.8, `car tilted onto its side: up.y=${up.y}`);
});

test('post-step wheel contact survives the render transform refresh', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 2);
  sim.update(1 / 60, idle);

  for (const [index, wheel] of sim.vehicle.wheelInfos.entries()) {
    assert.equal(wheel.raycastResult.hasHit, true, `wheel ${index} missed the ground`);
    assert.equal(wheel.isInContact, true, `wheel ${index} lost its post-step contact flag`);
  }
});

test('handbrake and steering produce more yaw and lateral slip than the same grip turn', () => {
  const grip = createCarPhysics({ spawn, includeFixtures: false });
  const drift = createCarPhysics({ spawn, includeFixtures: false });
  run(grip, 3.5, { ...idle, throttle: 1 });
  run(drift, 3.5, { ...idle, throttle: 1 });
  run(grip, 0.5, { ...idle, throttle: 0.5, steer: 0.8 });
  const gripTelemetry = { ...grip.driftTelemetry };
  run(drift, 0.5, { ...idle, throttle: 0.5, steer: 0.8, handbrake: true });
  const driftTelemetry = { ...drift.driftTelemetry };

  assert.ok(Math.abs(driftTelemetry.yawRate) > Math.abs(gripTelemetry.yawRate) * 1.15,
    `yaw rates: grip=${gripTelemetry.yawRate}, handbrake=${driftTelemetry.yawRate}`);
  assert.ok(Math.abs(driftTelemetry.slipAngle) > Math.abs(gripTelemetry.slipAngle) + 0.03,
    `slip angles: grip=${gripTelemetry.slipAngle}, handbrake=${driftTelemetry.slipAngle}`);
  assert.equal(drift.drifting, true);
});

test('a sustained high-speed handbrake slide stays within the 100-degree drift limit', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 3.5, { ...idle, throttle: 1 });
  let maxRaw = 0;
  for (let frame = 0; frame < 240; frame++) {
    sim.update(1 / 60, { ...idle, throttle: 0.6, steer: 1, handbrake: true });
    maxRaw = Math.max(maxRaw, Math.abs(sim.driftTelemetry.rawSlipAngle));
    assert.ok(Math.abs(sim.driftTelemetry.slipAngle) <= Math.PI * 100 / 180 + 1e-9);
  }
  assert.ok(maxRaw <= Math.PI * 102 / 180,
    `raw drift angle exceeded the limiter: ${maxRaw * 180 / Math.PI} degrees`);
});

test('handbrake loosens only the rear axle while service braking stays progressive', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 2.8, { ...idle, throttle: 1 });
  sim.update(1 / 60, { ...idle, steer: 1 });
  const turning = [...sim.vehicle.wheelInfos];
  assert.ok(turning[2].frictionSlip < turning[0].frictionSlip);
  assert.ok(turning[0].frictionSlip >= 3.8);

  sim.update(1 / 60, { ...idle, steer: 1, handbrake: true });
  assert.ok(sim.vehicle.wheelInfos[2].frictionSlip < sim.vehicle.wheelInfos[0].frictionSlip * 0.4);
  assert.ok(sim.vehicle.wheelInfos[2].brake >= 12);
  assert.ok(sim.vehicle.wheelInfos[0].brake <= 32);
  assert.ok(sim.vehicle.wheelInfos[2].brake > sim.vehicle.wheelInfos[0].brake);

  sim.update(1 / 60, idle);
  assert.equal(sim.vehicle.wheelInfos[2].frictionSlip, 4.2);
  assert.equal(sim.vehicle.wheelInfos[2].brake, 1.2);
});

test('releasing drift controls reduces slip and the recovery torque prevents a spin or flip', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 3.5, { ...idle, throttle: 1 });
  run(sim, 0.7, { ...idle, throttle: 0.6, steer: 1, handbrake: true });
  const driftSlip = Math.abs(sim.driftTelemetry.slipAngle);
  run(sim, 2, idle);
  const recovered = sim.driftTelemetry;
  const up = sim.chassis.quaternion.vmult({ x: 0, y: 1, z: 0 });

  assert.ok(Math.abs(recovered.slipAngle) < driftSlip * 0.5,
    `slip did not recover: ${driftSlip} -> ${Math.abs(recovered.slipAngle)}`);
  assert.equal(recovered.drifting, false);
  assert.ok(Math.abs(recovered.yawRate) < 0.8, `residual yaw rate was ${recovered.yawRate}`);
  assert.ok(up.y > 0.8, `recovery flipped the car: up.y=${up.y}`);
});

test('drift telemetry is exposed and reset clears it immediately', () => {
  const sim = createCarPhysics({ spawn, includeFixtures: false });
  run(sim, 1.6, { ...idle, throttle: 1 });
  run(sim, 0.5, { ...idle, steer: 1, handbrake: true });
  assert.ok(Math.abs(sim.driftTelemetry.slipAngle) > 0);
  sim.reset();

  assert.deepEqual(sim.driftTelemetry, {
    rawSlipAngle: 0, slipAngle: 0, atLimit: false,
    lateralSlip: 0, yawRate: 0, speed: 0, drifting: false, recovering: false,
  });
  assert.equal(sim.drifting, false);
});

test('map door synchronization reports movement so parked vehicles can wake', () => {
  const collider = { x0: 2.7, x1: 4.3, z0: 0, z1: 0.1, y0: 0.2, y1: 3.3, tag: 'storeDoor' };
  const sim = createCarPhysics({ spawn, includeFixtures: true, doorBlockers: [collider] });
  assert.equal(sim.syncMapDoors(), false);
  collider.z0 = -0.8;
  collider.z1 = -0.7;
  assert.equal(sim.syncMapDoors(), true);
  assert.equal(sim.syncMapDoors(), false);
});

test('setMap defaults to the base spawn and restores SITE fixtures', () => {
  const sim = createCarPhysics({ spawn: { x: 20, y: 0.62, z: 20, yaw: 0 }, includeFixtures: false });
  const base = createCarPhysics({ spawn, includeFixtures: true });
  const staticPositions = (car, ground) => car.world.bodies
    .filter((body) => body.mass === 0 && body !== ground)
    .map((body) => [body.position.x, body.position.y, body.position.z].join(','))
    .sort();

  sim.setMap();

  assert.deepEqual(staticPositions(sim, sim.world.bodies[0]), staticPositions(base, base.world.bodies[0]));
  assert.ok(Math.abs(sim.chassis.position.x - CAR_SPAWN.x) < 1e-9);
  assert.ok(Math.abs(sim.chassis.position.y - CAR_SPAWN.y) < 1e-9);
  assert.ok(Math.abs(sim.chassis.position.z - CAR_SPAWN.z) < 1e-9);
});
