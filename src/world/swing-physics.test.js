import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec3 } from 'cannon-es';
import { createSwingPhysics } from './swing-physics.js';

const config = { x: -12.75, z: -7.6, y: 0.1, height: 2.7, seatHeight: 0.58, width: 2.3, depth: 1.6 };
const idle = { active: false, x: 0, y: 0, z: 0 };

function run(sim, seconds, dt = 1 / 60, player = idle) {
  for (let t = 0; t < seconds - dt / 2; t += dt) sim.update(dt, player, 0);
}

test('the suspended seat stays above the ground with a stable suspension length', () => {
  const sim = createSwingPhysics(config);
  run(sim, 20);
  assert.ok(Math.abs(sim.seatCenter.y - 0.68) < 0.025);
  assert.ok(Math.abs(sim.seatCenter.z + 7.6) < 0.025);
  assert.ok(sim.anchorError() < 0.015);
});

test('a real contact with the walking body pushes the seat', () => {
  const sim = createSwingPhysics(config);
  run(sim, 1);
  for (let i = 0; i < 90; i++) {
    sim.update(1 / 120, { active: true, x: config.x, y: config.y, z: config.z + 1.3 - i * 0.014 }, 0);
  }
  assert.ok(Math.abs(sim.seatCenter.z - config.z) > 0.12);
  assert.ok(sim.contactCount > 0);
  assert.ok(sim.anchorError() < 0.04);
});

test('the player still follows free walking after four seconds standing still', () => {
  const sim = createSwingPhysics(config);
  const body = { active: true, x: config.x, y: config.y, z: config.z + 1.3 };
  run(sim, 4, 1 / 60, body);
  let maxError = 0;
  for (let i = 0; i < 24; i++) {
    body.z -= 1.75 / 60;
    const correction = sim.update(1 / 60, body, 0);
    maxError = Math.max(maxError, Math.hypot(sim.player.position.x - body.x, sim.player.position.z - body.z));
    assert.ok(Math.hypot(correction.x, correction.z) < 1e-6, 'free walking must not be rolled back');
  }
  assert.ok(maxError < 0.001, `idle proxy tracking error: ${maxError} m`);
});

for (const initiallyActive of [false, true]) {
  test(`a real push wakes the seat after four idle seconds (active=${initiallyActive})`, () => {
    const sim = createSwingPhysics(config);
    const body = { active: true, x: config.x, y: config.y, z: config.z + 1.3 };
    run(sim, 4, 1 / 60, initiallyActive ? body : idle);
    let displacement = 0;
    for (let i = 0; i < 60; i++) {
      body.z -= 1.75 / 60;
      const correction = sim.update(1 / 60, body, 0);
      body.x += correction.x;
      body.z += correction.z;
      displacement = Math.max(displacement, Math.abs(sim.seatCenter.z - config.z));
    }
    assert.ok(sim.contactCount > 0, 'an idle proxy must not miss all contacts');
    assert.ok(displacement > 0.12, `contact must actually push the seat: ${displacement} m`);
    assert.ok(sim.anchorError() < 0.04);
  });
}

test('walking above the swing on another storey does not push it', () => {
  const sim = createSwingPhysics(config);
  for (let i = 0; i < 90; i++) {
    sim.update(1 / 120, { active: true, x: config.x, y: 5.92, z: config.z + 1.3 - i * 0.014 }, 0);
  }
  assert.ok(Math.abs(sim.seatCenter.z - config.z) < 0.025);
  assert.equal(sim.contactCount, 0);
});

test('leaving walking mode removes the invisible player from the simulation', () => {
  const sim = createSwingPhysics(config);
  sim.update(1 / 60, { active: true, x: config.x, y: config.y, z: config.z + 1 }, 0);
  sim.update(1 / 60, idle, 0);
  assert.equal(sim.player.collisionFilterMask, 0);
  assert.equal(sim.player.velocity.length(), 0);
});

test('teleporting does not launch the seat from a swept phantom body', () => {
  const sim = createSwingPhysics(config);
  sim.update(1 / 60, { active: true, x: config.x, y: config.y, z: config.z + 4 }, 0);
  sim.update(1 / 60, { active: true, x: config.x, y: config.y, z: config.z - 4 }, 0);
  run(sim, 1);
  assert.ok(Math.abs(sim.seatCenter.z - config.z) < 0.025);
});

test('an explicit short teleport does not sweep through a seat corner', () => {
  const sim = createSwingPhysics(config);
  const body = { active: true, x: config.x + 0.7, y: config.y, z: config.z + 0.42 };
  run(sim, 4, 1 / 60, body);
  body.z = config.z - 0.42;
  body.teleported = true;
  const correction = sim.update(1 / 30, body, 0);
  assert.equal(sim.contactCount, 0);
  assert.equal(sim.player.velocity.length(), 0);
  assert.deepEqual(correction, { x: 0, z: 0 });
  assert.ok(Math.abs(sim.seatCenter.z - config.z) < 0.001);
});

test('deactivation removes an overlapping proxy before any collision step', () => {
  const sim = createSwingPhysics(config);
  sim.update(0, { active: true, x: config.x, y: config.y, z: config.z }, 0);
  run(sim, 4);
  assert.equal(sim.contactCount, 0);
  assert.equal(sim.player.velocity.length(), 0);
  assert.ok(Math.abs(sim.seatCenter.z - config.z) < 0.001);
});

test('an overlapping spawn waits for separation then restores real contact', () => {
  const sim = createSwingPhysics(config);
  const body = { active: true, x: config.x, y: config.y, z: config.z, teleported: true };
  const correction = sim.update(1 / 60, body, 0);
  assert.ok(sim.anchorError() < 0.015);
  assert.ok(Math.hypot(correction.x, correction.z) < 0.001);
  assert.equal(sim.player.collisionFilterMask, 0);
  body.teleported = false;
  for (let i = 0; i < 60; i++) {
    body.z += 1.3 / 60;
    sim.update(1 / 60, body, 0);
  }
  assert.equal(sim.player.collisionFilterMask, 1);
  for (let i = 0; i < 60; i++) {
    body.z -= 1.75 / 60;
    const result = sim.update(1 / 60, body, 0);
    body.x += result.x;
    body.z += result.z;
  }
  assert.ok(sim.contactCount > 0);
  assert.ok(Math.abs(sim.seatCenter.z - config.z) > 0.12);
  assert.ok(sim.anchorError() < 0.04);
});

test('a finite player can push sideways for five seconds without breaking either chain', () => {
  const sim = createSwingPhysics(config);
  const body = { active: true, x: config.x + 1.1, y: config.y, z: config.z };
  sim.update(1 / 60, body, 0);
  for (let i = 0; i < 300; i++) {
    body.x -= 3.3 / 60;
    const correction = sim.update(1 / 60, body, 0);
    body.x += correction.x;
    body.z += correction.z;
    assert.ok(sim.anchorError() < 0.04, `frame ${i}: ${sim.anchorError()} m`);
  }
  assert.ok(sim.contactCount > 0);
  assert.ok(Math.hypot(sim.seatCenter.x - config.x, sim.seatCenter.z - config.z) < sim.length,
    'the seat must remain within reach of both chains');
  assert.ok(sim.seatCenter.y > config.y + config.seatHeight - 0.1, 'the seat must not be driven through the floor');
});

test('actual contact-driven oscillation still decays after the player leaves', () => {
  const sim = createSwingPhysics(config);
  const body = { active: true, x: config.x, y: config.y, z: config.z + 1.3 };
  sim.update(1 / 60, body, 0);
  for (let i = 0; i < 60; i++) {
    body.z -= 1.75 / 60;
    const correction = sim.update(1 / 60, body, 0);
    body.x += correction.x;
    body.z += correction.z;
  }
  assert.ok(sim.contactCount > 0);
  const contacts = sim.contactCount;
  let early = 0;
  let late = 0;
  for (let i = 0; i < 1200; i++) {
    sim.update(1 / 60, idle, 0);
    const displacement = Math.abs(sim.seatCenter.z - config.z);
    if (i < 240) early = Math.max(early, displacement);
    if (i >= 960) late = Math.max(late, displacement);
    assert.ok(sim.anchorError() < 0.04);
  }
  assert.equal(sim.contactCount, contacts, 'inactive body must not keep transferring impulses');
  assert.ok(early > 0.12);
  assert.ok(late < early * 0.6, `${late} m after an initial ${early} m swing`);
});

test('one seated pump starts a small physical swing that later settles', () => {
  const sim = createSwingPhysics(config);
  assert.equal(typeof sim.pump, 'function', 'seated S input needs a physical pumping API');
  run(sim, 1);
  sim.pump();
  assert.ok(sim.seat.velocity.z > 0.25 && sim.seat.velocity.z < 0.8,
    `initial pump velocity was ${sim.seat.velocity.z.toFixed(3)} m/s`);
  let peak = 0;
  let late = 0;
  for (let i = 0; i < 1200; i++) {
    sim.update(1 / 60, idle, 0);
    const displacement = Math.abs(sim.seatCenter.z - config.z);
    peak = Math.max(peak, displacement);
    if (i >= 960) late = Math.max(late, displacement);
    assert.ok(sim.anchorError() < 0.04, `pump anchor ${sim.anchorError()} m`);
  }
  assert.ok(peak > 0.15 && peak < 0.5, `natural first-pump travel was ${peak.toFixed(3)} m`);
  assert.ok(late < peak * 0.6, `pumped swing did not settle: ${late.toFixed(3)} m`);
});

test('repeated seated pumping cannot build an excessive swing', () => {
  const sim = createSwingPhysics(config);
  assert.equal(typeof sim.pump, 'function', 'seated S input needs a physical pumping API');
  run(sim, 1);
  let peak = 0;
  for (let i = 0; i < 1200; i++) {
    if (i % 27 === 0) sim.pump();
    sim.update(1 / 60, idle, 0);
    peak = Math.max(peak, Math.abs(sim.seatCenter.z - config.z));
    assert.ok(sim.anchorError() < 0.04, `repeated pump anchor ${sim.anchorError()} m`);
  }
  assert.ok(peak > 0.2, `pumping must add energy, peak was ${peak.toFixed(3)} m`);
  assert.ok(peak < 0.65, `pumping must stay natural, peak was ${peak.toFixed(3)} m`);
});

test('a pump near the speed cap never exceeds the pendulum energy limit', () => {
  const sim = createSwingPhysics(config);
  run(sim, 1);
  sim.seat.velocity.z = 0.84;
  const delta = sim.pump();
  const angle = Math.atan2(sim.seatCenter.z - config.z, sim.length);
  const energy = sim.seat.velocity.z ** 2 + 2 * 9.81 * sim.length * (1 - Math.cos(angle));
  assert.ok(delta > 0, 'a pump below the cap must still add energy');
  assert.ok(energy <= 0.95 ** 2 + 1e-9, `post-pump energy was ${energy.toFixed(4)}`);
});

test('a pushed swing loses energy instead of oscillating forever', () => {
  const sim = createSwingPhysics(config);
  sim.seat.velocity.z = 1.1;
  let early = 0;
  let late = 0;
  for (let i = 0; i < 2400; i++) {
    sim.update(1 / 120, idle, 0);
    const displacement = Math.abs(sim.seatCenter.z - config.z);
    if (i < 480) early = Math.max(early, displacement);
    if (i >= 1920) late = Math.max(late, displacement);
  }
  assert.ok(early > 0.2);
  assert.ok(late < early * 0.6);
  assert.ok(sim.anchorError() < 0.02);
});

test('fixed stepping gives the same motion at 30 and 120 fps', () => {
  const a = createSwingPhysics(config);
  const b = createSwingPhysics(config);
  a.seat.velocity.z = b.seat.velocity.z = 0.8;
  run(a, 4, 1 / 30);
  run(b, 4, 1 / 120);
  assert.ok(a.seat.position.distanceTo(b.seat.position) < 0.02);
});

test('a stalled frame cannot explode the suspended rigid body', () => {
  const sim = createSwingPhysics(config);
  sim.seat.velocity.z = 1;
  sim.update(30, idle, 0);
  assert.ok(Number.isFinite(sim.seatCenter.y));
  assert.ok(sim.anchorError() < 0.04);
  assert.ok(Math.abs(sim.seatCenter.z - config.z) < 0.3);
});

function sideImpact(side) {
  const sim = createSwingPhysics(config);
  assert.equal(sim.chains?.length, 2, 'the seat must hang from two independently simulated chains');
  const body = { active: true, x: config.x + side * 1.3, y: config.y, z: config.z };
  const maxLateral = [0, 0];
  let maxYaw = 0;
  for (let frame = 0; frame < 150; frame++) {
    if (frame >= 60 && frame < 120) body.x -= side * 1.75 / 60;
    const correction = sim.update(1 / 60, body, 0);
    body.x += correction.x;
    body.z += correction.z;
    sim.chains.forEach(({ top, link }, index) => {
      const bottom = link.pointToWorldFrame(new Vec3(0, -sim.length / 2, 0));
      maxLateral[index] = Math.max(maxLateral[index], Math.abs(bottom.x - top.position.x));
    });
    maxYaw = Math.max(maxYaw, Math.abs(2 * Math.atan2(sim.seat.quaternion.y, sim.seat.quaternion.w)));
  }
  return { sim, maxLateral, maxYaw };
}

test('mirrored side impacts move the near chain farther than the far chain', () => {
  const left = sideImpact(-1);
  const right = sideImpact(1);
  assert.ok(left.maxLateral[0] > left.maxLateral[1] + 0.15,
    `left hit: near=${left.maxLateral[0].toFixed(3)}m, far=${left.maxLateral[1].toFixed(3)}m`);
  assert.ok(right.maxLateral[1] > right.maxLateral[0] + 0.15,
    `right hit: near=${right.maxLateral[1].toFixed(3)}m, far=${right.maxLateral[0].toFixed(3)}m`);
  assert.ok(left.maxLateral[0] > 0.4 && right.maxLateral[1] > 0.4, 'both near chains must really swing');
  assert.ok(Math.abs(left.maxLateral[0] - right.maxLateral[1]) < 0.08
    && Math.abs(left.maxLateral[1] - right.maxLateral[0]) < 0.08, 'left and right chain travel must mirror');
  assert.ok(left.maxYaw > 0.1 && right.maxYaw > 0.1, 'the rigid seat must twist instead of averaging both chains');
});

for (const side of [-1, 1]) {
  test(`a ${side < 0 ? 'left' : 'right'} side impact leaves the seat level and usable after settling`, () => {
    const sim = createSwingPhysics(config);
    const body = { active: true, x: config.x + side * 1.3, y: config.y, z: config.z };
    for (let frame = 0; frame < 150; frame++) {
      if (frame >= 60 && frame < 120) body.x -= side * 1.75 / 60;
      const correction = sim.update(1 / 60, body, 0);
      body.x += correction.x;
      body.z += correction.z;
    }
    run(sim, 12, 1 / 120, idle);
    const up = sim.seat.quaternion.vmult(new Vec3(0, 1, 0));
    const tilt = Math.acos(Math.max(-1, Math.min(1, up.y)));
    const yaw = Math.abs(Math.atan2(Math.sin(2 * Math.atan2(sim.seat.quaternion.y, sim.seat.quaternion.w)), Math.cos(2 * Math.atan2(sim.seat.quaternion.y, sim.seat.quaternion.w))));
    const offset = Math.hypot(sim.seatCenter.x - config.x, sim.seatCenter.z - config.z);
    const stats = `tilt=${tilt.toFixed(3)}rad, yaw=${yaw.toFixed(3)}rad, offset=${offset.toFixed(3)}m, linear=${sim.seat.velocity.length().toFixed(3)}m/s, angular=${sim.seat.angularVelocity.length().toFixed(3)}rad/s, anchor=${sim.anchorError().toFixed(4)}m`;
    assert.ok(tilt < 0.12, stats);
    assert.ok(yaw < 0.12, stats);
    assert.ok(offset < 0.08, stats);
    assert.ok(sim.seat.velocity.length() < 0.08, stats);
    assert.ok(sim.seat.angularVelocity.length() < 0.12, stats);
    assert.ok(sim.anchorError() < 0.01, stats);
  });
}
