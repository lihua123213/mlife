import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec3 as CannonVec3 } from 'cannon-es';
import { Box3, Euler, MeshStandardMaterial, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import * as swings from './swing.js';
import { buildSwingAssembly, syncSwingAssembly } from './swing.js';
import { createSwingPhysics } from './swing-physics.js';
import { createWalk } from '../ui/walk.js';

const config = { x: -12.75, z: -7.6, y: 0.1, height: 2.7, seatHeight: 0.58, width: 2.3, depth: 1.6 };
const mat = new MeshStandardMaterial();
const materials = { wood: mat, paint: mat, metal: mat, rubber: mat };

test('the freestanding frame fits its footprint without blocking the adjacent alley', () => {
  const { frame, blockers } = buildSwingAssembly(config, materials);
  const bounds = new Box3().setFromObject(frame);
  const size = bounds.getSize(new Vector3());
  assert.ok(size.x < 2.8 && size.x > 2.3);
  assert.ok(size.z < 1.95 && size.z > 1.6);
  assert.ok(size.y < 3 && size.y > 2.6);
  assert.equal(blockers.length, 4);
  assert.ok(blockers.every(b => b.x1 < -8.4));
});

test('each visible chain spans its own physical endpoints after a side impact', () => {
  const assembly = buildSwingAssembly(config, materials);
  const physics = createSwingPhysics(config);
  const body = { active: true, x: config.x - 1.3, y: config.y, z: config.z };
  let maxAngle = 0;
  for (let frame = 0; frame < 150; frame++) {
    if (frame >= 60 && frame < 120) body.x += 1.75 / 60;
    const correction = physics.update(1 / 60, body, 0);
    body.x += correction.x;
    body.z += correction.z;
    syncSwingAssembly(assembly, physics);
    maxAngle = Math.max(maxAngle, assembly.chains[0].quaternion.angleTo(assembly.chains[1].quaternion));
  }
  assembly.chains.forEach((group, index) => {
    group.updateMatrixWorld(true);
    const chain = physics.chains[index];
    const bottom = chain.link.pointToWorldFrame(new CannonVec3(0, -physics.length / 2, 0));
    const visibleBottom = group.getWorldPosition(new Vector3());
    const visibleTop = group.localToWorld(new Vector3(0, physics.length, 0));
    assert.ok(visibleBottom.distanceTo(new Vector3(bottom.x, bottom.y, bottom.z)) < 1e-6);
    assert.ok(visibleTop.distanceTo(new Vector3(chain.top.position.x, chain.top.position.y, chain.top.position.z)) < 1e-6);
  });
  assert.ok(maxAngle > 0.05, 'the two chain visuals must not share one rigid transform');
});

test('the left and right chain visuals move independently from the rigid seat', () => {
  const { seat, chains } = buildSwingAssembly(config, materials);
  assert.equal(chains?.length, 2, 'both physical chains need their own visual group');
  assert.notEqual(chains[0], chains[1]);
  assert.notEqual(chains[0].parent, seat);
  assert.notEqual(chains[1].parent, seat);
  chains[0].position.x = 1;
  assert.equal(chains[1].position.x, 0);
  assert.equal(seat.position.x, 0);
});

test('both chain brackets stay bolted to the timber when the seat twists', () => {
  const { seat, attachments } = buildSwingAssembly(config, materials);
  assert.ok(Array.isArray(attachments), 'the seat must expose its rigid chain brackets');
  assert.equal(attachments.length, 2);
  seat.position.set(1, 2, 3);
  seat.quaternion.setFromEuler(new Euler(0.2, -0.5, 0.15));
  attachments.forEach((attachment, index) => {
    assert.equal(attachment.parent, seat);
    seat.updateMatrixWorld(true);
    attachment.updateMatrixWorld(true);
    const expected = new Vector3(index === 0 ? -0.35 : 0.35, 0, 0)
      .applyQuaternion(seat.quaternion)
      .add(seat.position);
    assert.ok(attachment.getWorldPosition(new Vector3()).distanceTo(expected) < 1e-6);
    assert.ok(attachment.getWorldQuaternion(new Quaternion()).angleTo(seat.quaternion) < 1e-6);
  });
});

test('wood planks and hardware are batched rather than one draw call per chain link', () => {
  const { frame, seat } = buildSwingAssembly(config, materials);
  let meshes = 0;
  let triangles = 0;
  for (const root of [frame, seat]) root.traverse(o => {
    if (!o.isMesh) return;
    meshes++;
    triangles += (o.geometry.index?.count || o.geometry.attributes.position.count) / 3;
    for (const v of o.geometry.attributes.position.array) assert.ok(Number.isFinite(v));
  });
  assert.ok(meshes <= 10);
  assert.ok(triangles > 10000 && triangles < 90000);
});

function rideKit() {
  assert.equal(typeof swings.createSwingRide, 'function', 'the swing needs a mounted interaction controller');
  globalThis.window = new EventTarget();
  globalThis.document = { pointerLockElement: null };
  const camera = new PerspectiveCamera();
  camera.position.set(config.x, config.y + 1.72, config.z + 2.8);
  const controls = { target: new Vector3(), enabled: true, update() {} };
  const store = { userData: {
    blockers: [], doorCenter: { x: 4.3, z: 0 }, doorRange: { x0: 2.7, x1: 5.9 }, setDoor() {},
  } };
  const walk = createWalk({ camera, controls, store, dom: { canvas: new EventTarget() } });
  const poses = [];
  const avatar = {
    seated: false,
    place() {}, faceNow() {}, faceTo() {}, settle() {}, show() {}, update() {},
    setSeated(on) { this.seated = on; },
    kick() {},
    updateSeated(dt, pose) { poses.push({ position: pose.position.clone(), quaternion: pose.quaternion.clone() }); },
  };
  walk.attachAvatar(avatar);
  walk.enable(true);
  const physics = createSwingPhysics(config);
  for (let i = 0; i < 60; i++) physics.update(1 / 60, { active: false }, 0);
  const changes = [];
  const ride = swings.createSwingRide({
    swing: { physics }, walk, camera, controls, avatar: () => avatar,
    onChange: state => changes.push(state),
  });
  return { ride, walk, camera, controls, physics, avatar, poses, changes };
}

test('the swing prompt appears at 0.6 m and not beyond it', () => {
  const { ride, walk, physics, changes } = rideKit();
  walk.teleport(physics.seatCenter.x, physics.seatCenter.z + 0.6, config.y);
  ride.update(0);
  assert.equal(ride.near, true);
  assert.ok(changes.some(state => state.near), 'entering reach must refresh the interaction hint');
  walk.teleport(physics.seatCenter.x, physics.seatCenter.z + 0.6001, config.y);
  ride.update(0);
  assert.equal(ride.near, false, 'the prompt must not remain visible outside the requested distance');
  walk.enable(false);
});

test('F mounts only in reach and the seated avatar follows the physical seat', () => {
  const { ride, walk, physics, avatar, poses } = rideKit();
  walk.teleport(physics.seatCenter.x, physics.seatCenter.z + 2, config.y);
  ride.update(0);
  ride.toggle();
  assert.equal(ride.riding, false, 'F must not mount from across the yard');
  walk.teleport(physics.seatCenter.x, physics.seatCenter.z + 0.6, config.y);
  ride.update(0);
  ride.toggle();
  assert.equal(ride.riding, true);
  assert.equal(walk.walking, false, 'mounted WASD must not keep driving the ground walker');
  assert.equal(avatar.seated, true);
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  const pose = poses.at(-1);
  assert.ok(Math.hypot(pose.position.x - physics.seatCenter.x, pose.position.z - physics.seatCenter.z) < 1e-6);
  assert.ok(pose.quaternion.angleTo(new Quaternion(
    physics.seat.quaternion.x, physics.seat.quaternion.y, physics.seat.quaternion.z, physics.seat.quaternion.w,
  )) < 1e-6, 'the seated body must inherit the rigid seat orientation');
  ride.exit();
});

test('holding F cannot alternate between mounting and dismounting', () => {
  const { ride, walk, physics } = rideKit();
  walk.teleport(physics.seatCenter.x, physics.seatCenter.z + 0.6, config.y);
  ride.update(0);
  const event = repeat => ({ key: 'f', repeat, prevented: false, preventDefault() { this.prevented = true; } });
  assert.equal(ride.handleKey(event(false)), true);
  assert.equal(ride.riding, true);
  assert.equal(ride.handleKey(event(true)), true);
  assert.equal(ride.riding, true, 'keyboard auto-repeat must not dismount a held F');
  assert.equal(ride.handleKey(event(false)), true);
  assert.equal(ride.riding, false);
  walk.enable(false);
});

test('choosing walk mode dismounts before enabling ground controls', () => {
  const { ride, walk, physics, avatar } = rideKit();
  walk.teleport(physics.seatCenter.x, physics.seatCenter.z + 0.6, config.y);
  ride.update(0);
  ride.toggle();
  assert.equal(ride.riding, true);
  ride.setMode(true);
  assert.equal(ride.riding, false, 'the panel must not leave walking and riding active together');
  assert.equal(avatar.seated, false);
  assert.equal(walk.walking, true);
  walk.enable(false);
});

test('dismounting at either swing extreme clears the returning seat path', () => {
  for (const target of [0.28, -0.28]) {
    const { ride, walk, physics } = rideKit();
    walk.teleport(physics.seatCenter.x, physics.seatCenter.z + 0.6, config.y);
    ride.update(0);
    ride.toggle();
    let reached = false;
    for (let frame = 0; frame < 1200; frame++) {
      if (frame % 60 === 0) ride.pump();
      physics.update(1 / 120, { active: false }, 0);
      ride.update(1 / 120);
      const offset = physics.seatCenter.z - physics.restZ;
      if (target > 0 ? offset >= target : offset <= target) {
        reached = true;
        break;
      }
    }
    assert.ok(reached, `the seat must reach the ${target} m test extreme`);
    ride.exit();
    const body = walk.getBodyState();
    assert.ok(Math.hypot(body.x - physics.seatCenter.x, body.z - physics.seatCenter.z) > 0.8,
      'dismount must clear the seat at its current extreme');
    assert.ok(body.z - physics.restZ > 1.15,
      'dismount must also clear the resting path of a returning seat');
    const startZ = body.z;
    let maxPush = 0;
    for (let frame = 0; frame < 240; frame++) {
      walk.update(1 / 120);
      const correction = physics.update(1 / 120, walk.getBodyState(), 0);
      walk.applyDisplacement(correction.x, correction.z);
      ride.update(1 / 120);
      maxPush = Math.max(maxPush, Math.hypot(correction.x, correction.z));
    }
    assert.ok(maxPush < 0.02, `the returning seat must not push the dismounted walker: ${maxPush.toFixed(3)} m`);
    assert.ok(Math.abs(walk.getBodyState().z - startZ) < 0.02);
    walk.enable(false);
  }
});

test('F and Esc dismount to clear ground and restore normal walking', () => {
  for (const escape of [false, true]) {
    const { ride, walk, physics, avatar } = rideKit();
    walk.teleport(physics.seatCenter.x, physics.seatCenter.z + 0.6, config.y);
    ride.update(0);
    ride.toggle();
    if (escape) ride.exit(); else ride.toggle();
    assert.equal(ride.riding, false);
    assert.equal(avatar.seated, false);
    assert.equal(walk.walking, true);
    const body = walk.getBodyState();
    assert.ok(Math.hypot(body.x - physics.seatCenter.x, body.z - physics.seatCenter.z) > 0.8,
      'dismount must leave the seat collision footprint');
    assert.ok(Math.abs(body.y - config.y) < 1e-8, 'dismount must return the feet to analytic ground');
    walk.enable(false);
  }
});
