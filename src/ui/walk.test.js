import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshStandardMaterial, PerspectiveCamera, Vector3 } from 'three';
import { createWalk } from './walk.js';
import { buildSwingAssembly, syncSwingAssembly } from '../world/swing.js';
import { createSwingPhysics } from '../world/swing-physics.js';
import { LOT, RES, SITE } from '../site.js';

function controller(extraBlockers = [], storeUserData = {}, extraDoorBlockers = [], residence = null) {
  const events = new EventTarget();
  globalThis.window = events;
  globalThis.document = { pointerLockElement: null };
  const camera = new PerspectiveCamera();
  camera.position.set(-12.75, 1.72, -5.8);
  const controls = { target: new Vector3(), enabled: true, update() {} };
  const doorBlockers = [
    { x0: 2.7, x1: 4.3, z0: -0.04, z1: 0.06, y0: 0.22, y1: 3.34, tag: 'storeDoor' },
    { x0: 4.3, x1: 5.9, z0: -0.04, z1: 0.06, y0: 0.22, y1: 3.34, tag: 'storeDoor' },
  ];
  const store = { userData: {
    blockers: [], doorCenter: { x: 4.3, z: 0.2 }, doorRange: { x0: 2.1, x1: 6.5 },
    doorBlockers, doorOpen: 0,
    setDoor(value) {
      const v = Math.max(0, Math.min(1, value));
      store.userData.doorOpen = v;
      const left = 3.5 - 1.55 * v;
      const right = 5.1 + 1.55 * v;
      doorBlockers[0].x0 = left - 0.8; doorBlockers[0].x1 = left + 0.8;
      doorBlockers[1].x0 = right - 0.8; doorBlockers[1].x1 = right + 0.8;
    },
    ...storeUserData,
  } };
  const walk = createWalk({ camera, controls, store, residence, extraBlockers, extraDoorBlockers, dom: { canvas: new EventTarget() } });
  return { walk, camera, events, store };
}

test('physics receives grounded body coordinates without camera head bob', () => {
  const { walk, camera, events } = controller();
  walk.enable(true);
  walk.teleport(-12.75, -6, 0.1);
  walk.look(0, -1);
  const key = new Event('keydown');
  key.key = 'w';
  events.dispatchEvent(key);
  walk.update(0.06);
  const body = walk.getBodyState();
  assert.equal(body.active, true);
  assert.equal(body.y, 0.1);
  assert.ok(Math.abs(body.x + 12.75) < 1e-10);
  assert.ok(body.z < -6);
  assert.notEqual(camera.position.x, body.x);
  walk.enable(false);
});

test('the closed automatic door is solid to the walker', () => {
  const { walk } = controller();
  walk.enable(true);
  walk.teleport(4.3, 0.6, 0.22);
  walk.applyDisplacement(0, -1);
  assert.ok(walk.getBodyState().z > 0.35,
    `walker crossed the closed door to z=${walk.getBodyState().z.toFixed(3)}`);
  walk.enable(false);
});

test('the body sensor opens the automatic door before the walker reaches it', () => {
  const { walk, store } = controller();
  walk.enable(true);
  walk.teleport(4.3, 2.8, 0.22);
  walk.look(0, -1);
  for (let frame = 0; frame < 60; frame++) walk.update(1 / 60);
  assert.ok(walk.doorOpen > 0.9, `door only reached ${walk.doorOpen.toFixed(3)} before arrival`);
  assert.ok(walk.getBodyState().z > 2.7, 'the sensor must not move the walker');
  walk.applyDisplacement(0, -3);
  assert.ok(walk.getBodyState().z < 0.3,
    `open door still blocked the walker at z=${walk.getBodyState().z.toFixed(3)}`);
  assert.equal(store.userData.doorBlockers[0].x1 < store.userData.doorBlockers[1].x0, true,
    'the physical door gap must follow the visible panels');
  walk.enable(false);
});

test('the 301 room door has a solid leaf while closed and clears its opening when open', () => {
  let inner = 0;
  const residence = { userData: { blockers: [], setInner(value) { inner = value; } } };
  const { walk, camera } = controller([], {}, [], residence);
  walk.enable(true);
  camera.position.y = RES.F[2] + 1.6;
  walk.teleport(-10.1, -14.2, RES.F[2]);
  walk.look(0, -1);
  walk.applyDisplacement(0, -1);
  assert.ok(walk.getBodyState().z > RES.roomDoor.z - 0.2,
    `walker crossed the closed 301 door to z=${walk.getBodyState().z}`);

  walk.teleport(-10.1, -14.2, RES.F[2]);
  for (let frame = 0; frame < 60; frame++) walk.update(1 / 60);
  assert.ok(inner > 0.9, `301 door only reached ${inner}`);
  walk.applyDisplacement(0, -1);
  assert.ok(walk.getBodyState().z < RES.roomDoor.z - 0.2,
    `open 301 door still blocked the walker at z=${walk.getBodyState().z}`);
  walk.enable(false);
});

test('the 301 door follows the avatar storey even when the chase camera is pitched low', () => {
  let inner = 0;
  const residence = { userData: { blockers: [], setInner(value) { inner = value; } } };
  const { walk, camera } = controller([], {}, [], residence);
  walk.attachAvatar({
    moving: false,
    place() {}, faceNow() {}, faceTo() {}, settle() {}, show() {}, update() {},
  });
  walk.enable(true);
  walk.teleport(-10.1, -14.2, RES.F[2]);
  for (let frame = 0; frame < 60; frame++) {
    camera.position.y = 0.2;
    walk.update(1 / 60);
  }
  assert.ok(inner > 0.9, `301 door stayed shut at ${inner.toFixed(3)} on the correct storey`);
  walk.enable(false);
});

test('eating run lock keeps Shift movement at walking speed and restores running when released', () => {
  const { walk, events } = controller();
  walk.enable(true);
  walk.teleport(-12.75, -6, 0.1);
  walk.look(0, -1);
  for (const key of ['w', 'shift']) {
    const event = new Event('keydown');
    event.key = key;
    events.dispatchEvent(event);
  }
  const before = walk.getBodyState().z;
  walk.update(0.1);
  assert.equal(walk.running, true);
  assert.ok(walk.speed > 3);
  assert.ok(before - walk.getBodyState().z > 0.3);

  walk.setRunLocked(true);
  const locked = walk.getBodyState().z;
  walk.update(0.1);
  assert.equal(walk.running, false);
  assert.equal(walk.runLocked, true);
  assert.ok(Math.abs(walk.speed - 1.75) < 1e-6, `locked pace ${walk.speed}`);
  assert.ok(Math.abs(locked - walk.getBodyState().z - 0.175) < 1e-6);

  walk.setRunLocked(false);
  const released = walk.getBodyState().z;
  walk.update(0.1);
  assert.equal(walk.running, true);
  assert.ok(released - walk.getBodyState().z > 0.3);
  walk.enable(false);
});

test('the raised far sidewalk is a solid walkable surface', () => {
  const { walk } = controller();
  walk.enable(true);
  walk.teleport(0, SITE.road.farWalk.z0 + 0.8, 0);
  assert.ok(Math.abs(walk.getBodyState().y - SITE.curb.height) < 1e-6,
    `far sidewalk dropped the walker to y=${walk.getBodyState().y}`);
  walk.teleport(0, SITE.road.farWalk.z0 - 0.4, 0);
  walk.applyDisplacement(0, 1);
  for (let frame = 0; frame < 60; frame++) walk.update(1 / 60);
  assert.ok(Math.abs(walk.getBodyState().y - SITE.curb.height) < 0.02,
    `walker did not step onto the far sidewalk: y=${walk.getBodyState().y}`);
  walk.enable(false);
});

test('new frame blockers stop the player without replacing existing building collision', () => {
  const { walk } = controller([{ x0: -13.2, x1: -12.3, z0: -6.6, z1: -6.4, y0: 0.1, y1: 2 }]);
  walk.enable(true);
  walk.teleport(-12.75, -6, 0.1);
  walk.applyDisplacement(0, -0.2);
  assert.ok(walk.getBodyState().z > -6.1);
  walk.teleport(-7.7, -3, 0.1);
  walk.applyDisplacement(0.5, 0);
  assert.ok(walk.getBodyState().x <= -7.7);
  walk.enable(false);
});

// Real controller, frame blockers and the exact main-loop order; only the DOM
// event surface is replaced, so rollback still goes through building collision.
for (const fps of [30, 60, 120]) {
  for (const running of [false, true]) {
    for (const idleSeconds of [0, 4]) {
      test(`${fps} fps ${running ? 'running' : 'walking'} into the swing for five seconds after ${idleSeconds}s idle`, t => {
        const config = { ...SITE.fixtures.swing, y: LOT.y };
        const material = new MeshStandardMaterial();
        const assembly = buildSwingAssembly(config, { paint: material, wood: material, metal: material, rubber: material });
        const physics = createSwingPhysics(config);
        const { walk, events } = controller(assembly.blockers);
        t.after(() => {
          walk.enable(false);
          for (const root of [assembly.frame, assembly.seat, ...assembly.chains]) root.traverse(o => o.geometry?.dispose());
          material.dispose();
        });
        walk.enable(true);
        walk.teleport(config.x, config.z + 1.3, config.y);
        walk.look(0, -1);
        const dt = 1 / fps;
        let maxAnchor = 0;
        let maxTerminal = 0;
        let maxProxy = 0;
        let maxPush = 0;
        let yieldDistance = 0;
        const frame = () => {
          walk.update(dt);
          const correction = physics.update(dt, walk.getBodyState(), 0);
          walk.applyDisplacement(correction.x, correction.z);
          const body = walk.getBodyState();
          maxAnchor = Math.max(maxAnchor, physics.anchorError());
          maxProxy = Math.max(maxProxy, Math.hypot(body.x - physics.player.position.x, body.z - physics.player.position.z));
          maxPush = Math.max(maxPush, Math.abs(physics.seatCenter.z - config.z));
          yieldDistance += Math.max(0, correction.z);
          assert.ok(Math.abs(body.y - config.y) < 1e-8, 'analytic ground still owns the feet');
          syncSwingAssembly(assembly, physics);
          assembly.seat.updateMatrixWorld(true);
          assembly.chains.forEach((chain, index) => {
            chain.updateMatrixWorld(true);
            const terminal = assembly.suspension[index];
            const point = chain.localToWorld(new Vector3(0, physics.length, 0));
            const top = new Vector3(config.x + terminal.x, config.y + config.height, config.z + terminal.z);
            maxTerminal = Math.max(maxTerminal, point.distanceTo(top));
          });
        };
        // Initialize the proxy even when no idle wait is requested.
        for (let i = 0; i < Math.max(1, idleSeconds * fps); i++) frame();
        for (const key of running ? ['w', 'shift'] : ['w']) {
          const event = new Event('keydown');
          event.key = key;
          events.dispatchEvent(event);
        }
        for (let i = 0; i < 5 * fps; i++) frame();
        const stats = `anchor=${maxAnchor.toFixed(6)}m, terminals=${maxTerminal.toFixed(6)}m, proxy=${maxProxy.toFixed(6)}m, push=${maxPush.toFixed(3)}m, yield=${yieldDistance.toFixed(3)}m, contacts=${physics.contactCount}`;
        t.diagnostic(stats);
        assert.ok(maxAnchor < 0.04, stats);
        assert.ok(maxTerminal < 0.04, stats);
        assert.ok(maxProxy < 0.01, stats);
        assert.ok(physics.contactCount > 0, stats);
        assert.ok(maxPush > 0.12, stats);
        assert.ok(yieldDistance > 0.02, 'the player must yield to contact instead of forcing the seat through');
        assert.ok(walk.getBodyState().z < config.z + 0.8, 'rollback must not suppress normal approach and pushing');
      });
    }
  }
}

for (const fps of [30, 60, 120]) {
  test(`re-entering walking beside a returning seat keeps the suspension stable at ${fps} fps`, t => {
    const config = { ...SITE.fixtures.swing, y: LOT.y };
    const physics = createSwingPhysics(config);
    const { walk, events } = controller();
    t.after(() => walk.enable(false));
    const frame = () => {
      walk.update(1 / fps);
      const correction = physics.update(1 / fps, walk.getBodyState(), 0.22);
      walk.applyDisplacement(correction.x, correction.z);
      return Math.hypot(correction.x, correction.z);
    };
    walk.enable(true);
    walk.teleport(config.x, config.z + 1.3, config.y);
    walk.look(0, -1);
    frame();
    const down = new Event('keydown');
    down.key = 'w';
    events.dispatchEvent(down);
    for (let i = 0; i < fps * 0.6; i++) frame();
    walk.enable(false);
    for (let i = 0; i < fps * 1.5; i++) frame();
    walk.enable(true);
    for (let i = 0; i < fps * 2; i++) {
      const displacement = frame();
      assert.ok(physics.anchorError() < 0.04, `reentry anchor ${physics.anchorError()} m`);
      assert.ok(displacement < 0.08, `reentry camera jump ${displacement} m`);
    }
  });
}

for (const side of [-1, 1]) {
  test(`a real ${side < 0 ? 'left' : 'right'} side walk reaches the seat and keeps a visible near-chain lead`, t => {
    const config = { ...SITE.fixtures.swing, y: LOT.y };
    const material = new MeshStandardMaterial();
    const assembly = buildSwingAssembly(config, { paint: material, wood: material, metal: material, rubber: material });
    const physics = createSwingPhysics(config);
    const { walk, events } = controller(assembly.blockers);
    walk.attachAvatar({
      moving: false,
      place() {}, faceNow() {}, faceTo() {}, settle() {}, show() {}, update() {},
    });
    t.after(() => {
      walk.enable(false);
      for (const root of [assembly.frame, assembly.seat, ...assembly.chains]) root.traverse(o => o.geometry?.dispose());
      material.dispose();
    });
    walk.enable(true);
    walk.teleport(config.x + side * 1.3, config.z, config.y);
    walk.look(-side, 0);
    const key = new Event('keydown');
    key.key = 'w';
    events.dispatchEvent(key);
    let maxLead = 0;
    for (let frame = 0; frame < 240; frame++) {
      walk.update(1 / 60);
      const correction = physics.update(1 / 60, walk.getBodyState(), 0);
      walk.applyDisplacement(correction.x, correction.z);
      const lateral = physics.chains.map(({ top, link }) => {
        const bottom = link.pointToWorldFrame(new physics.seat.position.constructor(0, -physics.length / 2, 0));
        return Math.abs(bottom.x - top.position.x);
      });
      const lead = side < 0 ? lateral[0] - lateral[1] : lateral[1] - lateral[0];
      maxLead = Math.max(maxLead, lead);
    }
    assert.ok(physics.contactCount > 0, 'the side approach must reach the wooden seat');
    assert.ok(maxLead > 0.30, `visible near-chain lead was only ${maxLead.toFixed(3)} m`);
    walk.enable(false);
  });
}

test('teleports and mode changes explicitly reset the physics proxy', () => {
  const { walk } = controller();
  walk.enable(true);
  assert.equal(walk.getBodyState().teleported, true);
  assert.equal(walk.getBodyState().teleported, false);
  walk.teleport(-13.2, -6.2, 0.1);
  assert.equal(walk.getBodyState().teleported, true);
  walk.enable(false);
  assert.equal(walk.getBodyState().active, false);
});

test('teleport off the home door segment stays finite at its midpoint and endpoints', () => {
  const hx = RES.x1 - 0.055;
  for (const z of [RES.door.z0, RES.door.z0 + 0.5, RES.door.z1]) {
    const { walk } = controller();
    walk.enable(true);
    walk.teleport(hx, z, RES.F[0]);
    const body = walk.getBodyState();
    assert.ok([body.x, body.y, body.z].every(Number.isFinite),
      `door teleport produced ${body.x}, ${body.y}, ${body.z}`);
    assert.ok(Math.hypot(body.x - hx, body.z - z) < 2,
      `door teleport pushed the body indefinitely far from ${hx}, ${z}`);
    walk.enable(false);
  }
});

test('teleport out of a zero-size point collider stays finite and clears it', () => {
  const { walk } = controller([{ x0: 0, x1: 0, z0: 0, z1: 0, y0: 0, y1: 2, tag: 'point' }]);
  walk.enable(true);
  walk.teleport(0, 0, 0);
  const body = walk.getBodyState();
  assert.ok([body.x, body.y, body.z].every(Number.isFinite),
    `point teleport produced ${body.x}, ${body.y}, ${body.z}`);
  assert.ok(Math.hypot(body.x, body.z) >= 0.32,
    `point collider still contains the body at ${body.x}, ${body.z}`);
  walk.enable(false);
});

// The chase lens is new geometry bolted onto a controller that used to put the eye
// inside a skull, so the two properties that decide whether third person is usable
// get pinned here rather than trusted: the camera may not end up inside the fabric
// of the shop, and the gait may only be told about ground the body was actually
// allowed to cover. Everything else about the walk is the avatar's own problem.
function chase(extraBlockers = []) {
  const kit = controller(extraBlockers);
  const fed = [];
  kit.walk.attachAvatar({
    moving: false,
    place() {}, faceNow() {}, faceTo() {}, settle() {}, show() {},
    update(dt, groundSpeed) { fed.push(groundSpeed); },
  });
  return { ...kit, fed };
}

test('swept travel validation rejects thin walls and can ignore the car itself', () => {
  const wall = { x0: -2, x1: 2, z0: -0.05, z1: 0.05, y0: 0, y1: 2.5, tag: 'thinWall' };
  const { walk } = controller([wall]);
  assert.equal(walk.canTravelTo(0, 1, 0, -1, 0, []), false);
  assert.equal(walk.canTravelTo(0, 1, 0, -1, 0, ['vehicle']), false);

  const clear = controller();
  clear.walk.setDynamicBlockers([{ x0: 19.5, x1: 20.5, z0: -10.5, z1: -9.5, y0: 0, y1: 2, tag: 'vehicle' }]);
  assert.equal(clear.walk.canTravelTo(20, -10, 21, -10, 0, []), false);
  assert.equal(clear.walk.canTravelTo(20, -10, 21, -10, 0, ['vehicle']), true);
});

test('a close wall squeezes the lens in front of it instead of letting it through', () => {
  const { walk, camera } = chase();
  walk.enable(true);
  walk.teleport(4.3, -8.4, 0.22);
  walk.look(0, 1);
  for (let i = 0; i < 120; i++) walk.update(1 / 60);
  const body = walk.getBodyState();
  const lever = Math.hypot(camera.position.x - body.x, camera.position.z - body.z);
  assert.ok(lever < 3.2, `lens ignored the wall and stayed at ${lever.toFixed(2)} m`);
  assert.ok(camera.position.z > SITE.store.z0 + 0.05,
    `lens crossed the store back wall to z=${camera.position.z.toFixed(3)}`);
  walk.enable(false);
});

test('the third-person camera follows the walker inside after the automatic door closes', () => {
  const { walk, camera } = chase();
  walk.enable(true);
  walk.teleport(4.3, 2.8, 0.22);
  walk.look(0, -1);
  for (let frame = 0; frame < 60; frame++) walk.update(1 / 60);
  walk.teleport(4.3, -8, 0.22);
  for (let frame = 0; frame < 180; frame++) walk.update(1 / 60);
  camera.position.set(4.3, 1.4, 3);
  walk.update(1 / 60);
  assert.ok(walk.getBodyState().z < -1, `walker stayed outside at z=${walk.getBodyState().z}`);
  assert.ok(walk.doorOpen < 0.05, `door never closed behind the walker: ${walk.doorOpen}`);
  assert.ok(camera.position.z < 0,
    `camera remained locked outside at z=${camera.position.z.toFixed(3)}`);
  walk.enable(false);
});

test('the apartment east wall cannot push the third-person lens outdoors', () => {
  const { walk, camera } = chase();
  walk.enable(true);
  walk.teleport(-9.0, -12.5, RES.F[2]);
  walk.look(-1, 0);
  for (let i = 0; i < 180; i++) walk.update(1 / 60);
  assert.ok(camera.position.x < RES.x1 - RES.t - 0.1,
    `lens crossed the apartment east wall to x=${camera.position.x.toFixed(3)}`);
  walk.enable(false);
});

test('an apartment inside corner keeps the lens on the room side of both walls', () => {
  const { walk, camera } = chase();
  walk.enable(true);
  walk.teleport(-9.0, -10.7, RES.F[2]);
  walk.look(-Math.SQRT1_2, -Math.SQRT1_2);
  for (let i = 0; i < 180; i++) walk.update(1 / 60);
  assert.ok(camera.position.x < RES.x1 - RES.t - 0.1,
    `lens escaped through the east wall to x=${camera.position.x.toFixed(3)}`);
  assert.ok(camera.position.z < RES.z1 - RES.t - 0.1,
    `lens escaped through the south wall to z=${camera.position.z.toFixed(3)}`);
  const body = walk.getBodyState();
  assert.ok(Math.abs((camera.position.x - body.x) - (camera.position.z - body.z)) < 0.05,
    'corner occlusion must shorten the requested boom, not dodge to another angle');
  walk.enable(false);
});

test('an over-distance camera reanchors beside the avatar even with a wall near the lens', () => {
  const nearLensWall = { x0: 29.8, x1: 30.2, z0: -21.4, z1: -21.3, y0: 0, y1: 3, tag: 'thinWall' };
  const { walk, camera } = chase([nearLensWall]);
  walk.enable(true);
  walk.teleport(30, -12.5, SITE.catCafe.floor);
  walk.look(0, 1);
  walk.update(1 / 60);
  camera.position.set(30, 1.4, -21.5);
  walk.update(1 / 60);
  const body = walk.getBodyState();
  const distance = camera.position.distanceTo(new Vector3(body.x, body.y + 1.05, body.z));
  assert.ok(distance < 1.5, `over-distance lens stayed ${distance.toFixed(2)}m from the avatar`);
  walk.enable(false);
});

test('a tight indoor fallback keeps the lens outside the avatar body', () => {
  const wall = { x0: 4.0, x1: 4.6, z0: -7.35, z1: -7.25, y0: 0, y1: 2.5, tag: 'thinWall' };
  const { walk, camera } = chase([wall]);
  walk.enable(true);
  walk.teleport(4.3, -7.71, 0.22);
  walk.look(0, 1);
  for (let frame = 0; frame < 60; frame++) walk.update(1 / 60);
  const body = walk.getBodyState();
  const distance = camera.position.distanceTo(new Vector3(body.x, body.y + 1.05, body.z));
  assert.ok(distance > 0.6, `fallback lens is inside the avatar at ${distance.toFixed(3)}m`);
  assert.ok(distance < 1.5, `fallback lens is too far at ${distance.toFixed(3)}m`);
  walk.enable(false);
});

test('a persistently blocked chase target recovers to the avatar after a short delay', () => {
  const wall = { x0: -1.2, x1: 1.2, z0: 0, z1: 0.1, y0: 0, y1: 2.5, tag: 'thinWall' };
  const { walk, camera } = chase([wall]);
  walk.enable(true);
  walk.teleport(0, 0.5, 0);
  walk.look(0, 1);
  walk.update(1 / 60);
  camera.position.set(0, 1.4, -0.5);
  for (let frame = 0; frame < 30; frame++) walk.update(1 / 60);
  assert.ok(camera.position.z > 0.15,
    `blocked lens never recovered to the avatar side: z=${camera.position.z.toFixed(3)}`);
  walk.enable(false);
});

test('a sharp chase-camera turn sweeps to the last safe point before a thin wall', () => {
  const { walk, camera } = chase([{ x0: -2, x1: 2, z0: 0, z1: 0.1, y0: 0, y1: 2.5, tag: 'thinWall' }]);
  walk.enable(true);
  walk.teleport(0, 0.5, 0);
  walk.look(0, -1);
  walk.update(1 / 60);
  camera.position.set(0, 1.4, -1);
  walk.update(1);
  assert.ok(camera.position.z < 0,
    `camera swept through the thin wall to z=${camera.position.z.toFixed(3)}`);
  assert.ok(camera.position.z + 0.1 <= 0 + 1e-9, 'the lens must retain its wall clearance');
  assert.ok(camera.position.z >= -1, 'the camera must stop at a safe point on its original side');
  walk.enable(false);
});

test('close-camera easing sweeps to the last safe point before a thin wall', () => {
  const chamber = [
    { x0: -1.2, x1: 1.2, z0: -0.25, z1: -0.15, y0: 0, y1: 2.5, tag: 'thinWall' },
    { x0: -1.2, x1: 1.2, z0: -0.95, z1: -0.85, y0: 0, y1: 2.5, tag: 'backWall' },
    { x0: -1.2, x1: -1.1, z0: -0.85, z1: -0.15, y0: 0, y1: 2.5, tag: 'sideWall' },
    { x0: 1.1, x1: 1.2, z0: -0.85, z1: -0.15, y0: 0, y1: 2.5, tag: 'sideWall' },
  ];
  const { walk, camera } = chase(chamber);
  walk.enable(true);
  walk.teleport(0, 0.2, 0);
  walk.look(0, 1);
  walk.update(1 / 60);
  camera.position.set(0, 1.4, -0.5);
  walk.update(1);
  assert.ok(camera.position.z < -0.25,
    `close-camera easing swept through the thin wall to z=${camera.position.z.toFixed(3)}`);
  assert.ok(camera.position.z + 0.1 <= -0.25 + 1e-9, 'the lens must retain its wall clearance');
  walk.enable(false);
});

test('a fast mouse orbit never crosses the store back wall', () => {
  const { walk, camera } = chase();
  walk.enable(true);
  walk.teleport(4.3, -8.2, 0.22);
  for (let degrees = 0; degrees < 360; degrees += 5) {
    const angle = degrees * Math.PI / 180;
    walk.look(-Math.sin(angle), -Math.cos(angle));
    for (let frame = 0; frame < 2; frame++) walk.update(1 / 60);
    if (camera.position.x > SITE.store.x0 - 0.4 && camera.position.x < SITE.store.x1 + 0.4) {
      assert.ok(camera.position.z > SITE.store.z0 + 0.05,
        `camera crossed the back wall at ${degrees} degrees: z=${camera.position.z.toFixed(3)}`);
    }
  }
  walk.enable(false);
});

test('a low opaque fixture behind the avatar does not trap the lens against its face', () => {
  const warmCase = { x0: 0.38, x1: 4.45, z0: -2.55, z1: -1.85, y0: -1000, y1: 1.4 };
  const { walk, camera } = chase([warmCase]);
  walk.enable(true);
  walk.teleport(1.2, -3, 0.22);
  walk.look(0, -1);
  for (let i = 0; i < 180; i++) walk.update(1 / 60);
  const p = camera.position;
  const inside = p.x + 0.1 > warmCase.x0 && p.x - 0.1 < warmCase.x1
    && p.z + 0.1 > warmCase.z0 && p.z - 0.1 < warmCase.z1
    && p.y > warmCase.y0 && p.y < warmCase.y1;
  const lever = Math.hypot(p.x - 1.2, p.z + 3);
  assert.equal(inside, false, `lens is inside the opaque fixture at ${p.toArray().map(v => v.toFixed(3)).join(', ')}`);
  assert.ok(Math.abs(p.x - 1.2) < 0.06,
    `lens dodged sideways to x=${p.x.toFixed(3)} instead of staying on the requested line`);
  assert.ok(lever > 0.2 && lever < 2.5,
    `lens should shorten along the requested line, got ${lever.toFixed(3)} m`);
  walk.enable(false);
});

test('the chase lens opens to its full lever in the open', () => {
  const { walk, camera } = chase();
  walk.enable(true);
  walk.teleport(4.3, 8.0, 0);
  walk.look(0, 1);
  for (let i = 0; i < 180; i++) walk.update(1 / 60);
  const lever = Math.hypot(camera.position.x - 4.3, camera.position.z - 8.0);
  assert.ok(lever > 3.0, `lens stuck at ${lever.toFixed(2)} m with nothing behind her`);
  walk.enable(false);
});

test('low street furniture is not a wall to the lens', () => {
  const { walk, camera } = chase();
  walk.enable(true);
  // The kerb railing runs x -15.6..-6.2 at z 3.06 and tops out just over a metre.
  // Standing in front of it with the lens behind her used to collapse the shot into
  // her back, because a collider written for a body's feet said nothing about height.
  walk.teleport(-14, 2.0, 0.15);
  walk.look(0, -1);
  for (let i = 0; i < 180; i++) walk.update(1 / 60);
  const lever = Math.hypot(camera.position.x + 14, camera.position.z - 2.0);
  assert.ok(lever > 3.0, `the railing stopped the lens at ${lever.toFixed(2)} m`);
  assert.ok(camera.position.y > 1.0, `lens dropped into the railing at ${camera.position.y.toFixed(2)} m`);
  walk.enable(false);
});

test('the gait is fed the ground the walls allowed, not the throttle', () => {
  const { walk, fed, events } = chase();
  walk.enable(true);
  walk.teleport(4.3, -6.0, 0.22);
  walk.look(0, -1);
  const key = new Event('keydown');
  key.key = 'w';
  events.dispatchEvent(key);
  for (let i = 0; i < 600; i++) walk.update(1 / 60);
  assert.equal(fed[fed.length - 1], 0, 'she is still striding against a wall');
  assert.ok(walk.getBodyState().z > SITE.store.z0 + 0.3);
  walk.enable(false);
});

test('a live vehicle blocker can move with the car without rebuilding static collision', () => {
  const { walk } = controller();
  const blocker = { x0: 4.0, x1: 4.6, z0: 7.5, z1: 8.5, y0: 0, y1: 1.5, tag: 'vehicle' };
  walk.enable(true);
  walk.teleport(4.3, 9.0, 0);
  walk.setDynamicBlockers([blocker]);
  walk.applyDisplacement(0, -0.4);
  assert.ok(walk.getBodyState().z > 8.9, 'the walker must not enter the parked car');

  blocker.z0 = 9.4;
  blocker.z1 = 10.4;
  walk.applyDisplacement(0, 0.4);
  assert.ok(walk.getBodyState().z < 9.1, 'the moved blocker must immediately block its new footprint');
  walk.setDynamicBlockers([]);
  walk.applyDisplacement(0, 0.4);
  assert.ok(walk.getBodyState().z > 9.3, 'clearing the vehicle blocker must restore movement');
  walk.enable(false);
});

test('street poles stop the walker but do not collapse or drag the camera', () => {
  const pole = { x0: 4.2, x1: 4.4, z0: 4.5, z1: 4.7, y0: 0, y1: 4, tag: 'pole' };
  const { walk, camera } = controller([pole]);
  walk.attachAvatar({
    moving: false,
    place() {}, faceNow() {}, faceTo() {}, settle() {}, show() {}, update() {},
  });
  walk.enable(true);
  walk.teleport(4.3, 6, 0);
  walk.look(0, 1);
  for (let frame = 0; frame < 180; frame++) walk.update(1 / 60);
  const body = walk.getBodyState();
  const lever = Math.hypot(camera.position.x - body.x, camera.position.z - body.z);
  assert.ok(lever > 3, `pole collapsed the camera to ${lever.toFixed(2)} m`);
  walk.applyDisplacement(0, -1);
  assert.ok(walk.getBodyState().z > 4.9, 'camera exclusion must not remove walker collision');
  walk.enable(false);
});

test('the walking chase camera also respects the moving vehicle blocker', () => {
  const { walk, camera } = controller();
  walk.attachAvatar({
    moving: false,
    place() {}, faceNow() {}, faceTo() {}, settle() {}, show() {}, update() {},
  });
  walk.enable(true);
  walk.teleport(4.3, 8, 0);
  walk.look(0, 1);
  walk.setDynamicBlockers([{ x0: 3.8, x1: 4.8, z0: 5.4, z1: 5.6, y0: 0, y1: 2, tag: 'vehicle' }]);
  for (let i = 0; i < 180; i++) walk.update(1 / 60);

  assert.ok(camera.position.z > 5.65, `camera entered the car at z=${camera.position.z}`);
  assert.ok(camera.position.z < 7.4, `camera collapsed against the car at z=${camera.position.z}`);
  walk.enable(false);
});

test('the expanded east bank has walkable ground and a hard outer bound', () => {
  const { walk } = controller();
  assert.equal(walk.terrainY(25, -12), SITE.curb.height);
  assert.equal(walk.terrainY(34, -12), SITE.catCafe.floor);
  walk.enable(true);
  walk.teleport(45, -12, SITE.catCafe.floor);
  walk.applyDisplacement(10, 0);
  assert.ok(walk.getBodyState().x <= SITE.bounds.x1 - 2 + 1e-9);
  walk.enable(false);
});

test('live extra door blockers stop the walker until their colliders open', () => {
  const doors = [
    { x0: 25.94, x1: 26.14, z0: -13.2, z1: -12.2, y0: 0.15, y1: 2.5 },
    { x0: 25.94, x1: 26.14, z0: -12.2, z1: -11.2, y0: 0.15, y1: 2.5 },
  ];
  const { walk } = controller([], {}, doors);
  walk.enable(true);
  walk.teleport(24.6, -12.2, 0.15);
  walk.applyDisplacement(3.2, 0);
  assert.ok(walk.getBodyState().x < 25.6, `closed cafe door was crossed at x=${walk.getBodyState().x}`);
  doors[0].z0 -= 1; doors[0].z1 -= 1;
  doors[1].z0 += 1; doors[1].z1 += 1;
  walk.applyDisplacement(3.2, 0);
  assert.ok(walk.getBodyState().x > 27.5, `open cafe door still blocked at x=${walk.getBodyState().x}`);
  walk.enable(false);
});
