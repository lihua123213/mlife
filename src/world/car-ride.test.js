import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Quaternion, SpotLight, Vector3 } from 'three';
import { Body, Box, Vec3 } from 'cannon-es';
import { createCarPhysics } from './car-physics.js';
import { createCarRide } from './car-ride.js';
import { SITE } from '../site.js';

function key(k, repeat = false) {
  return { key: k, repeat, prevented: false, preventDefault() { this.prevented = true; } };
}

function kit({ x = 0, z = 0, yaw = 0, withDoors = false, onDriveStart, doorBlockers = [], includeFixtures = false } = {}) {
  const physics = createCarPhysics({ spawn: { x, y: 0.62, z, yaw }, includeFixtures, doorBlockers });
  const car = new Group();
  car.userData.modelOffset = new Vector3(0, 0.08, 0);
  car.userData.modelScale = new Vector3(1, 1, 1);
  car.userData.wheels = Array.from({ length: 4 }, (_, i) => {
    const wheel = new Group();
    wheel.name = `wheel_${i}`;
    car.add(wheel);
    return wheel;
  });
  car.userData.headlights = new Group();
  const doorState = { left: 0, right: 0 };
  if (withDoors) {
    car.userData.doors = {};
    for (const side of ['left', 'right']) {
      const door = new Group();
      door.name = `butterflyDoor_${side}`;
      door.position.set(side === 'left' ? 0.9 : -0.9, 0.55, 0.25);
      door.add(new Mesh(new BoxGeometry(0.12, 0.7, 1.1), new MeshBasicMaterial()));
      car.add(door);
      car.userData.doors[side] = door;
    }
  }
  car.userData.setDoorOpen = (side, amount) => {
    doorState[side] = amount;
    if (car.userData.doors?.[side]) car.userData.doors[side].rotation.x = amount * 1.15;
  };
  const headlight = new SpotLight();
  headlight.intensity = 0;
  headlight.userData.driveIntensity = 42;
  car.userData.headlights.add(headlight);
  car.add(car.userData.headlights);

  const camera = new PerspectiveCamera();
  camera.position.set(x + 4, 2.5, z + 5);
  const controls = { target: new Vector3(x, 0.8, z), enabled: true, update() {} };
  const body = { x: x + Math.cos(yaw) * 2, y: 0, z: z - Math.sin(yaw) * 2 };
  const avatar = {
    visible: true,
    root: new Group(),
    poses: [],
    show(on) { this.visible = on; },
    place(x, y, z) { this.root.position.set(x, y, z); },
    faceTo() {},
    faceNow() {},
    updateEntry(dt, pose) { this.poses.push(pose); },
  };
  const walk = {
    walking: true,
    hasAvatar: true,
    teleported: null,
    dynamic: [],
    getBodyState() { return { active: this.walking, ...body }; },
    enable(on) { this.walking = on; },
    teleport(px, pz, py) { body.x = px; body.y = py; body.z = pz; this.teleported = { x: px, y: py, z: pz }; },
    look() {},
    terrainY() { return 0; },
    canTravelTo() { return true; },
    setDynamicBlockers(list) { this.dynamic = list; },
  };
  const swingRide = { riding: false, setMode() {} };
  const snackInteraction = { state: null, cancel() { this.state = null; } };
  const changes = [];
  const ride = createCarRide({
    car, physics, walk, camera, controls, avatar: () => avatar,
    swingRide, snackInteraction,
    onDriveStart,
    onChange: (state) => changes.push(state),
  });
  return { ride, physics, car, walk, camera, controls, avatar, body, swingRide, snackInteraction, changes, doorState, doorBlockers };
}

test('F enters only within reach and exclusively disables walking', () => {
  const { ride, walk, avatar, car, body, changes } = kit();
  body.x = 3;
  ride.update(0);
  assert.equal(ride.near, false);
  assert.equal(ride.handleKey(key('f')), false);

  body.x = 2;
  ride.update(0);
  assert.equal(ride.near, true);
  assert.equal(ride.handleKey(key('f')), true);
  assert.equal(ride.driving, true);
  assert.equal(walk.walking, false);
  assert.equal(avatar.visible, false);
  assert.equal(car.userData.headlights.visible, true);
  assert.ok(car.userData.headlights.children[0].intensity > 0);
  assert.ok(changes.some(state => state.driving));
});

test('entering the car cancels any active cat interaction before the pose layer switches', () => {
  let cancelled = 0;
  const { ride } = kit({ onDriveStart: () => { cancelled++; } });
  ride.update(0);
  ride.toggle();
  assert.equal(cancelled, 1);
});

test('F can enter only from the left side of the car', () => {
  const { ride, body } = kit();
  body.x = -2;
  ride.update(0);
  assert.equal(ride.near, false, 'right-side reach must not offer entry');
  assert.equal(ride.handleKey(key('f')), false);

  body.x = 2;
  ride.update(0);
  assert.equal(ride.near, true, 'left-side reach must offer entry');
  assert.equal(ride.handleKey(key('f')), true);
});

test('F enters the car immediately without an entry animation', () => {
  const { ride, walk, avatar, body, doorState, car } = kit();
  body.x = 2;
  ride.update(0);
  assert.equal(ride.toggle(), true);
  assert.equal(ride.driving, true);
  assert.equal(ride.transitionLocked, false);
  assert.equal(walk.walking, false);
  assert.equal(avatar.visible, false);
  assert.equal(doorState.left, 0);
  assert.ok(car.userData.headlights.children[0].intensity > 0);
});

test('holding F cannot alternate between entering and exiting', () => {
  const { ride } = kit();
  ride.update(0);
  assert.equal(ride.handleKey(key('f')), true);
  assert.equal(ride.driving, true);
  assert.equal(ride.handleKey(key('f', true)), true);
  assert.equal(ride.driving, true);
  assert.equal(ride.handleKey(key('f')), true);
  assert.equal(ride.driving, false);
});

test('F and Escape exit to a clear point and restore walking', () => {
  for (const escape of [false, true]) {
    const { ride, walk, avatar, physics, body } = kit({ yaw: Math.PI / 2 });
    ride.update(0);
    ride.toggle();
    assert.equal(ride.handleKey(key(escape ? 'Escape' : 'f')), true);
    assert.equal(ride.driving, false);
    assert.equal(walk.walking, true);
    assert.equal(avatar.visible, true);
    assert.ok(Math.hypot(body.x - physics.chassis.position.x, body.z - physics.chassis.position.z) > 1.55);
    assert.ok(walk.dynamic.length === 1, 'the parked car must remain a walker blocker');
  }
});

test('car exit tries alternate candidates instead of crossing a blocked side', () => {
  const { ride, walk, body } = kit();
  const checked = [];
  walk.canTravelTo = (_x0, _z0, x1, z1) => {
    checked.push([x1, z1]);
    return x1 < 0;
  };
  ride.update(0);
  ride.toggle();
  assert.equal(ride.exit(), true);
  assert.ok(checked.length >= 2, 'the first blocked candidate must not end the exit search');
  assert.ok(body.x < -1.5, `exit did not use the clear alternate side: ${body.x}`);
});

test('car exit ignores its own closed door panels while validating the path', () => {
  const { ride, walk } = kit({ withDoors: true });
  const checked = [];
  walk.canTravelTo = (_x0, _z0, _x1, _z1, _feet, ignoredTags) => {
    checked.push(ignoredTags);
    return ignoredTags.includes('vehicle') && ignoredTags.includes('vehicleDoor');
  };
  ride.update(0);
  ride.toggle();
  assert.equal(ride.exit(), true, 'the closed door panels must not trap the player inside the car');
  assert.ok(checked.length > 0);
  assert.ok(checked.every((tags) => tags.includes('vehicle') && tags.includes('vehicleDoor')));
});

test('car exit stays driving when every candidate path is blocked', () => {
  const { ride, walk } = kit();
  walk.canTravelTo = () => false;
  ride.update(0);
  ride.toggle();
  assert.equal(ride.exit(), false);
  assert.equal(ride.driving, true);
  assert.equal(walk.walking, false);
  assert.equal(ride.setMode(false), false);
  assert.equal(ride.driving, true);
  assert.equal(walk.walking, false);
});

test('disabled exit permission blocks every exit path while leaving driving input active', () => {
  const { ride, physics, walk, avatar } = kit();
  assert.equal(ride.exitAllowed, true);
  ride.update(0);
  ride.toggle();
  ride.setExitAllowed(false);
  assert.equal(ride.exitAllowed, false);
  assert.equal(ride.prompt, '新地图驾驶中 · F/Esc 暂不可步行下车');

  assert.equal(ride.exit(), false);
  assert.equal(ride.toggle(), false);
  assert.equal(ride.handleKey(key('f')), true);
  assert.equal(ride.handleKey(key('Escape')), true);
  assert.equal(ride.driving, true);
  assert.equal(walk.walking, false);
  assert.equal(avatar.visible, false);
  assert.equal(walk.teleported, null);

  ride.handleKey(key('w'));
  assert.equal(ride.throttle, 1);
  for (let i = 0; i < 90; i++) ride.update(1 / 60);
  assert.ok(physics.forwardSpeed > 2, 'disabling exit must not disable throttle');

  ride.setExitAllowed(true);
  assert.equal(ride.exitAllowed, true);
  assert.equal(ride.exit(), true);
  assert.equal(ride.driving, false);
  assert.equal(walk.walking, true);
});

test('driving consumes control keys but lets unused number keys pass through', () => {
  const { ride, physics } = kit();
  ride.update(0);
  ride.toggle();
  for (const k of ['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Shift', 'c', 'r']) {
    assert.equal(ride.handleKey(key(k)), true, `${k} leaked out of driving`);
  }
  for (const k of ['1', '2', '3', '9']) {
    assert.equal(ride.handleKey(key(k)), false, `${k} must not be captured as a driving or preset key`);
  }
  assert.equal(ride.handleKey(key('c', true)), true);
  assert.equal(ride.cameraMode, 'hood', 'repeat C must not cycle twice');
  ride.handleKey(key(' '));
  ride.handleKey(key('Shift'));
  assert.equal(ride.handbrake, true);
  assert.equal(ride.boosting, true);
  ride.handleKeyUp(key('w'));
  ride.handleKeyUp(key('a'));
  ride.update(1 / 60);
  assert.ok(Math.abs(physics.forwardSpeed) < 0.2);
});

test('driving lets audio and hotspot toggles reach the global handler', () => {
  const { ride } = kit();
  ride.update(0);
  ride.toggle();
  assert.equal(ride.handleKey(key('p')), false, 'audio toggle must not be swallowed while driving');
  assert.equal(ride.handleKey(key('o')), false, 'hotspot toggle must not be swallowed while driving');
});

test('E toggles the left butterfly door only while the car is parked', () => {
  const { ride, physics, doorState } = kit();
  ride.update(0);
  assert.equal(ride.handleKey(key('e')), true, 'near-car door toggle must be handled');
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  assert.ok(doorState.left > 0.95);

  ride.toggle();
  physics.chassis.velocity.set(0, 0, 12);
  physics.vehicle.currentVehicleSpeedKmHour = 43;
  assert.equal(ride.handleKey(key('e')), true, 'driving E is consumed but must not open at speed');
  for (let i = 0; i < 5; i++) ride.update(1 / 60);
  assert.ok(doorState.left < 0.05, 'a moving car must keep the door closed');

  physics.chassis.velocity.setZero();
  physics.vehicle.currentVehicleSpeedKmHour = 0;
  ride.handleKey(key('e'));
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  assert.ok(doorState.left > 0.95);
});

test('butterfly doors have walker colliders that follow their visual transform', () => {
  const { ride, walk, doorState } = kit({ withDoors: true });
  ride.update(0);
  assert.equal(walk.dynamic.length, 3, 'vehicle and both door panels must block the walker');
  const left = walk.dynamic[1];
  const closed = { x0: left.x0, x1: left.x1, y0: left.y0, y1: left.y1, z0: left.z0, z1: left.z1 };
  ride.handleKey(key('e'));
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  assert.ok(doorState.left > 0.95);
  assert.ok(left.y1 > closed.y1 + 0.2, 'the raised door collider must follow the panel upward');
  assert.ok(left.x0 !== closed.x0 || left.x1 !== closed.x1 || left.z0 !== closed.z0 || left.z1 !== closed.z1,
    `the open door collider must follow the panel projection: ${JSON.stringify({ closed, open: { ...left } })}`);
});

test('transition locking does not freeze an unfinished parked door animation', () => {
  const { ride, doorState } = kit({ withDoors: true });
  ride.update(0);
  ride.handleKey(key('e'));
  for (let i = 0; i < 3; i++) ride.update(1 / 60);
  assert.ok(doorState.left > 0 && doorState.left < 0.95);
  ride.setTransitionLock(true);
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  assert.ok(doorState.left > 0.95, 'door motion must finish while map/entry locks input');
});

test('left and right doors are independent and every exit path closes both', () => {
  const { ride, doorState } = kit();
  ride.update(0);
  ride.handleKey(key('e'));
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  assert.ok(doorState.left > 0.95);
  assert.equal(doorState.right, 0);

  ride.handleKey(key('q'));
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  assert.ok(doorState.left > 0.95 && doorState.right > 0.95);

  ride.toggle();
  assert.equal(doorState.left, 0);
  assert.equal(doorState.right, 0);

  ride.handleKey(key('e'));
  ride.handleKey(key('q'));
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  assert.ok(doorState.left > 0.95 && doorState.right > 0.95);
  ride.exit();
  assert.equal(doorState.left, 0);
  assert.equal(doorState.right, 0);
});

test('a settled parked car stops stepping physics while its walker blocker stays live', () => {
  const { ride, physics, walk } = kit();
  let steps = 0;
  const worldStep = physics.world.step;
  physics.world.step = (...args) => {
    steps++;
    return worldStep.apply(physics.world, args);
  };
  for (let i = 0; i < 120; i++) ride.update(1 / 60);
  assert.equal(steps, 0, 'a fresh parked car must not run startup physics');
  const settledSteps = steps;
  const blocker = walk.dynamic[0];
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  assert.equal(steps, settledSteps, 'a stationary parked car must not keep running 120 Hz physics');
  assert.ok(blocker.x1 > blocker.x0 && blocker.z1 > blocker.z0);
});

test('a moving store door wakes parked physics long enough to resolve contact', () => {
  const doorBlockers = [{ x0: -0.2, x1: 0.2, z0: -3.2, z1: -3.1, y0: 0.2, y1: 3.3, tag: 'storeDoor' }];
  const { ride, physics, doorBlockers: colliders } = kit({ x: 20, z: 6.2, doorBlockers, includeFixtures: true });
  for (let i = 0; i < 120; i++) ride.update(1 / 60);
  let steps = 0;
  const worldStep = physics.world.step;
  physics.world.step = function (...args) {
    steps++;
    return worldStep.apply(this, args);
  };
  colliders[0].z0 = -2.5;
  colliders[0].z1 = -2.4;
  for (let i = 0; i < 5; i++) ride.update(1 / 60);
  assert.ok(steps > 0, 'parked physics ignored a moving door collider');
});

test('W drives the real vehicle and R restores its spawn', () => {
  const { ride, physics } = kit();
  ride.update(0);
  ride.toggle();
  ride.handleKey(key('w'));
  for (let i = 0; i < 90; i++) ride.update(1 / 60);
  assert.ok(physics.forwardSpeed > 2);
  assert.ok(physics.chassis.position.z > 0.5);
  ride.handleKey(key('r'));
  assert.ok(Math.abs(physics.chassis.position.x) < 1e-9);
  assert.ok(Math.abs(physics.chassis.position.z) < 1e-9);
  assert.equal(physics.forwardSpeed, 0);
});

test('C cycles chase, hood, and orbit while only orbit enables mouse controls', () => {
  const { ride, controls } = kit();
  ride.update(0);
  ride.toggle();
  assert.equal(ride.cameraMode, 'chase');
  assert.equal(controls.enabled, false);
  ride.handleKey(key('c'));
  assert.equal(ride.cameraMode, 'hood');
  ride.handleKey(key('c'));
  assert.equal(ride.cameraMode, 'orbit');
  assert.equal(controls.enabled, true);
  ride.handleKey(key('c'));
  assert.equal(ride.cameraMode, 'chase');
  assert.equal(controls.enabled, false);
});

test('snack and swing states prevent entering and panel walk mode exits safely', () => {
  const { ride, walk, swingRide, snackInteraction } = kit();
  snackInteraction.state = 'hold';
  ride.update(0);
  assert.equal(ride.near, false);
  assert.equal(ride.toggle(), false);
  snackInteraction.cancel();
  swingRide.riding = true;
  ride.update(0);
  assert.equal(ride.near, false);
  swingRide.riding = false;
  ride.update(0);
  assert.equal(ride.toggle(), true);
  ride.setMode(true);
  assert.equal(ride.driving, false);
  assert.equal(walk.walking, true);
});

test('the hood camera sits above the front hood instead of inside the cockpit', () => {
  const { ride, car, camera } = kit();
  ride.update(0);
  ride.toggle();
  ride.handleKey(key('c'));
  ride.update(0);
  car.updateMatrixWorld(true);
  const local = car.worldToLocal(camera.position.clone());
  assert.ok(local.z > 1, `hood camera was inside the cockpit at z=${local.z}`);
  assert.ok(local.y > 1.05, `hood camera was too low at y=${local.y}`);
});

test('speed stretches the chase camera and exit restores the walking fov', () => {
  const { ride, physics, camera } = kit();
  camera.fov = 37;
  ride.update(0);
  assert.equal(ride.toggle(), true);
  assert.ok(Math.abs(camera.fov - 46) < 0.01, `chase entered at fov ${camera.fov}`);
  const resting = camera.position.distanceTo(physics.chassis.position);

  ride.handleKey(key('w'));
  for (let i = 0; i < 600; i++) ride.update(1 / 60);
  assert.ok(physics.speedKmh > 35, `car only reached ${physics.speedKmh.toFixed(0)} km/h`);
  assert.ok(camera.position.distanceTo(physics.chassis.position) > resting + 0.4,
    `camera stayed at ${camera.position.distanceTo(physics.chassis.position).toFixed(2)} m`);
  assert.ok(camera.fov > 49, `fov only widened to ${camera.fov.toFixed(1)}`);

  ride.handleKeyUp(key('w'));
  // Exit is refused outside SITE.bounds (e.g. inside the road tunnel), and this
  // test drives far past them. Park back on the drivable block before escaping;
  // the fov restore is what this test is about.
  physics.chassis.position.set(0, 0.62, 0);
  physics.chassis.velocity.setZero();
  physics.chassis.angularVelocity.setZero();
  ride.handleKey(key('Escape'));
  assert.equal(ride.driving, false);
  assert.equal(camera.fov, 37);
});

test('the chase camera yaw damps a sudden chassis spin instead of flipping to the new heading', () => {
  const { ride, physics, camera } = kit();
  ride.update(0);
  ride.toggle();
  for (let frame = 0; frame < 60; frame++) ride.update(1 / 60);
  const behind = camera.position.clone().sub(physics.chassis.position).setY(0).normalize();
  physics.chassis.quaternion.setFromEuler(0, Math.PI, 0);
  for (let frame = 0; frame < 15; frame++) ride.update(1 / 60);
  const after = camera.position.clone().sub(physics.chassis.position).setY(0).normalize();
  assert.ok(behind.dot(after) > 0,
    `camera flipped across the car after a spin: dot=${behind.dot(after).toFixed(3)}`);
});

test('the chase camera shortens before a wall instead of passing through it', () => {
  const { ride, physics, camera } = kit();
  const wall = new Body({ mass: 0, position: new Vec3(0, 1.2, -3) });
  wall.addShape(new Box(new Vec3(2.5, 1.2, 0.1)));
  physics.world.addBody(wall);
  ride.update(0);
  ride.toggle();
  ride.update(10);

  assert.ok(camera.position.z > -2.85, `camera crossed the wall at z=${camera.position.z}`);
  assert.ok(camera.position.z < -1.5, `camera did not move toward its chase position at z=${camera.position.z}`);
});

test('chase camera easing cannot cross a wall between its old and desired positions', () => {
  const { ride, physics, camera } = kit();
  ride.update(0);
  ride.toggle();
  const wall = new Body({ mass: 0 });
  wall.addShape(new Box(new Vec3(5, 1, 0.1)));
  wall.position.set(0, 1.5, 2);
  physics.world.addBody(wall);
  camera.position.set(4, 2, 5);

  ride.update(1);

  assert.ok(camera.position.z > 2.1,
    `chase camera interpolated through the wall to z=${camera.position.z}`);
});

test('orbit camera cannot cross a wall when mouse controls move it', () => {
  const { ride, physics, camera, controls } = kit();
  ride.update(0);
  ride.toggle();
  ride.handleKey(key('c'));
  ride.handleKey(key('c'));
  const wall = new Body({ mass: 0 });
  wall.addShape(new Box(new Vec3(5, 1, 0.1)));
  wall.position.set(0, 1.5, 2);
  physics.world.addBody(wall);
  camera.position.set(4, 2, 5);
  controls.update = () => camera.position.set(0, 1.5, -5);

  ride.update(1 / 60);

  assert.ok(camera.position.z > 2.1,
    `orbit camera crossed the wall to z=${camera.position.z}`);
});

test('the visual chassis and all four wheels follow the Cannon transforms', () => {
  const { ride, physics, car } = kit();
  ride.update(0);
  ride.toggle();
  ride.handleKey(key('w'));
  for (let i = 0; i < 30; i++) ride.update(1 / 60);
  ride.handleKeyUp(key('w'));

  const offset = car.userData.modelOffset.clone();
  offset.y -= 0.62;
  const expected = offset.applyQuaternion(new Quaternion(
    physics.chassis.quaternion.x, physics.chassis.quaternion.y,
    physics.chassis.quaternion.z, physics.chassis.quaternion.w,
  )).add(new Vector3(physics.chassis.position.x, physics.chassis.position.y, physics.chassis.position.z));
  assert.ok(car.position.distanceTo(expected) < 1e-6);
  car.updateMatrixWorld(true);
  for (let i = 0; i < 4; i++) {
    const world = physics.vehicle.getWheelTransformWorld(i).position;
    const local = car.worldToLocal(new Vector3(world.x, world.y, world.z));
    assert.ok(car.userData.wheels[i].position.distanceTo(local) < 1e-6, `wheel ${i} diverged`);
  }
});

test('transition lock clears driving keys and ignores new movement until unlocked', () => {
  const { ride } = kit();
  ride.update(0);
  ride.toggle();
  ride.handleKey(key('w'));
  ride.handleKey(key(' '));
  ride.handleKey(key('Shift'));
  assert.equal(ride.transitionLocked, false);

  ride.setTransitionLock(true);
  assert.equal(ride.transitionLocked, true);
  assert.equal(ride.throttle, 0);
  assert.equal(ride.handbrake, false);
  assert.equal(ride.boosting, false);
  ride.handleKey(key('ArrowUp'));
  ride.handleKey(key('d'));
  assert.equal(ride.throttle, 0);

  ride.setTransitionLock(false);
  assert.equal(ride.transitionLocked, false);
  ride.handleKey(key('w'));
  assert.equal(ride.throttle, 1);
});

test('transition lock blocks exit, setMode, toggle, and cycleCamera without changing driving state', () => {
  for (const method of ['exit', 'setMode', 'toggle', 'cycleCamera']) {
    const { ride, walk, avatar, controls, changes } = kit();
    ride.update(0);
    ride.toggle();
    ride.setTransitionLock(true);
    const notifications = changes.length;

    ride[method](true);

    assert.equal(ride.driving, true, `${method} exited a locked transition`);
    assert.equal(walk.walking, false, `${method} restored walking during a locked transition`);
    assert.equal(avatar.visible, false, `${method} showed the avatar during a locked transition`);
    assert.equal(ride.cameraMode, 'chase', `${method} changed the camera during a locked transition`);
    assert.equal(controls.enabled, false, `${method} changed camera controls during a locked transition`);
    assert.equal(changes.length, notifications, `${method} published a state change during a locked transition`);
  }
});

test('transition lock prevents panel mode changes and camera cycling while parked', () => {
  const { ride, walk } = kit();
  ride.update(0);
  assert.equal(ride.near, true);
  ride.setTransitionLock(true);

  ride.setMode(false);
  ride.cycleCamera();
  assert.equal(ride.toggle(), false);

  assert.equal(ride.driving, false);
  assert.equal(walk.walking, true);
  assert.equal(ride.cameraMode, 'chase');
});

test('the route HUD uses a short entry zone and the rotated chassis heading', () => {
  const { ride, physics } = kit({ x: 104, z: 9.25, yaw: Math.PI / 2 });
  assert.equal(ride.routeHint, '');
  ride.update(0);
  ride.toggle();

  for (const x of [104, 200, SITE.neon.ramp.x1 + 28]) {
    physics.chassis.position.x = x;
    physics.chassis.quaternion.setFromEuler(0, Math.PI / 2, 0);
    assert.equal(ride.routeHint, '直行继续环道 · 掉头返回隧道', `eastbound entry at x=${x}`);
    physics.chassis.quaternion.setFromEuler(0, -Math.PI / 2, 0);
    assert.equal(ride.routeHint, '返回隧道 · 直行穿过黑隧道', `westbound entry at x=${x}`);
  }

  physics.chassis.position.x = SITE.neon.ramp.x1 + 28.01;
  physics.chassis.quaternion.setFromEuler(0, -Math.PI / 2, 0);
  assert.equal(ride.routeHint, '单向环道 · 沿箭头行驶');
  physics.chassis.position.x = 104;
  physics.chassis.quaternion.setFromEuler(0, 0, 0);
  assert.equal(ride.routeHint, '单向环道 · 沿箭头行驶', 'sideways chassis is not an entry heading');
  physics.chassis.position.z = -60;
  assert.equal(ride.routeHint, '单向环道 · 沿箭头行驶');
  physics.chassis.position.x = 20;
  physics.chassis.position.z = 9.25;
  assert.equal(ride.routeHint, '');
});

test('locked updates synchronize the car without stepping physics or moving the driving camera', () => {
  const { ride, physics, car, camera } = kit();
  ride.update(0);
  ride.toggle();
  ride.setTransitionLock(true);
  const cameraPosition = camera.position.clone();
  const chassisPosition = physics.chassis.position.clone();
  const velocity = physics.chassis.velocity.clone();
  let updates = 0;
  const updatePhysics = physics.update;
  physics.update = (...args) => {
    updates++;
    return updatePhysics(...args);
  };

  ride.update(1 / 60);
  assert.equal(updates, 0);
  assert.ok(physics.chassis.position.distanceTo(chassisPosition) < 1e-9);
  assert.ok(physics.chassis.velocity.distanceTo(velocity) < 1e-9);
  assert.ok(camera.position.distanceTo(cameraPosition) < 1e-9);

  physics.chassis.position.x = 3;
  ride.update(1 / 60);
  assert.equal(updates, 0);
  assert.ok(Math.abs(car.position.x - 3) < 1e-9, 'the visual car must follow a map-load transform');

  ride.setTransitionLock(false);
  ride.update(1 / 60);
  assert.equal(updates, 1, 'normal physics must resume after unlocking');
});
