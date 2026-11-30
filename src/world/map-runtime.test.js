import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Scene } from 'three';
import { createCarPhysics } from './car-physics.js';
import { createMapRuntime } from './map-runtime.js';

const spawn = { x: 0, y: 0.62, z: 0, yaw: 0 };
const oldCollider = { x0: -3, x1: 3, z0: 6, z1: 8 };
const newCollider = { x0: -2, x1: 2, z0: 10, z1: 12 };

function makeMap(id, name, physics = {}) {
  const root = new Group();
  root.name = `${id}-root`;
  return {
    id,
    name,
    root,
    physics: { spawn, colliders: [], includeFixtures: false, ...physics },
  };
}

function createRig() {
  const scene = new Scene();
  const physics = createCarPhysics({ includeFixtures: false });
  const maps = [];
  const setMap = physics.setMap;
  physics.setMap = (descriptor, options) => {
    maps.push(descriptor);
    return setMap(descriptor, options);
  };
  return { scene, physics, maps };
}

function hasStaticBodyAt(physics, x, y, z) {
  return physics.world.bodies.some((body) => (
    body.mass === 0
    && Math.abs(body.position.x - x) < 1e-9
    && Math.abs(body.position.y - y) < 1e-9
    && Math.abs(body.position.z - z) < 1e-9
  ));
}

test('a registered map mounts its root and passes its physics descriptor to the persistent car', async () => {
  const { scene, physics, maps } = createRig();
  const changes = [];
  const runtime = createMapRuntime({
    scene,
    physics,
    loaders: {
      ready() { throw new Error('a registered map must not use its loader'); },
    },
    onChange: (change) => changes.push(change),
  });
  const ready = makeMap('ready', 'Ready map', { colliders: [oldCollider] });
  runtime.register('ready', ready);

  assert.equal(runtime.active, null);
  assert.equal(runtime.activeId, null);
  assert.equal(await runtime.load('ready'), ready);
  assert.equal(scene.children.length, 0);

  assert.equal(await runtime.activate('ready'), ready);
  assert.equal(scene.children.length, 1);
  assert.equal(ready.root.parent, scene);
  assert.equal(runtime.active, ready);
  assert.equal(runtime.activeId, 'ready');
  assert.deepEqual(maps, [ready.physics]);
  assert.deepEqual(changes, [{ id: 'ready', name: 'Ready map', active: ready }]);
  assert.ok(hasStaticBodyAt(physics, 0, 1.5, 7));

  await runtime.activate('ready');
  assert.equal(scene.children.length, 1);
  assert.deepEqual(maps, [ready.physics]);
  assert.equal(changes.length, 1);
});

test('persistent colliders are appended to every activated map without changing its descriptor', async () => {
  const { scene, physics, maps } = createRig();
  const tunnelCollider = { x0: 50, x1: 52, z0: 7, z1: 9, y0: 0, y1: 3, tag: 'tunnelWall' };
  const base = makeMap('base', 'Base map', { colliders: [oldCollider] });
  const neon = makeMap('neon', 'Neon map', { colliders: [newCollider] });
  const runtime = createMapRuntime({
    scene,
    physics,
    persistentColliders: [tunnelCollider],
    loaders: { neon: async () => neon },
  });
  runtime.register('base', base);

  await runtime.activate('base');
  assert.deepEqual(maps[0].colliders, [oldCollider, tunnelCollider]);
  assert.ok(hasStaticBodyAt(physics, 51, 1.5, 8));
  assert.deepEqual(base.physics.colliders, [oldCollider]);

  await runtime.activate('neon');
  assert.deepEqual(maps[1].colliders, [newCollider, tunnelCollider]);
  assert.ok(hasStaticBodyAt(physics, 51, 1.5, 8));
  assert.ok(hasStaticBodyAt(physics, 0, 1.5, 11));
  assert.equal(hasStaticBodyAt(physics, 0, 1.5, 7), false);
  assert.deepEqual(base.physics.colliders, [oldCollider]);
  assert.deepEqual(neon.physics.colliders, [newCollider]);
});

test('switching maps unmounts the old root and swaps static bodies without recreating the car', async () => {
  const { scene, physics, maps } = createRig();
  const runtime = createMapRuntime({ scene, physics });
  const first = makeMap('first', 'First map', { colliders: [oldCollider] });
  const second = makeMap('second', 'Second map', {
    spawn: { x: 4, y: 0.62, z: -3, yaw: Math.PI / 2 },
    colliders: [newCollider],
  });
  runtime.register('first', first);
  runtime.register('second', second);
  await runtime.activate('first');

  const world = physics.world;
  const ground = world.bodies[0];
  const chassis = physics.chassis;
  const vehicle = physics.vehicle;
  const wheels = [...vehicle.wheelInfos];
  assert.equal(await runtime.activate('second'), second);

  assert.equal(first.root.parent, null);
  assert.equal(second.root.parent, scene);
  assert.deepEqual(scene.children, [second.root]);
  assert.equal(runtime.active, second);
  assert.equal(runtime.activeId, 'second');
  assert.deepEqual(maps, [first.physics, second.physics]);
  assert.equal(hasStaticBodyAt(physics, 0, 1.5, 7), false);
  assert.ok(hasStaticBodyAt(physics, 0, 1.5, 11));
  assert.equal(physics.world, world);
  assert.equal(physics.world.bodies[0], ground);
  assert.equal(physics.chassis, chassis);
  assert.equal(physics.vehicle, vehicle);
  for (let i = 0; i < wheels.length; i++) assert.equal(physics.vehicle.wheelInfos[i], wheels[i]);
  assert.ok(Math.abs(chassis.position.x - 4) < 1e-9);
  assert.ok(Math.abs(chassis.position.z + 3) < 1e-9);
});

test('a failed map swap restores the previous root and physics without a null-map frame', async () => {
  const { scene, physics } = createRig();
  const changes = [];
  const runtime = createMapRuntime({ scene, physics, onChange: (change) => changes.push(change) });
  const base = makeMap('base', 'Base map', { colliders: [oldCollider] });
  const broken = makeMap('broken', 'Broken map', { colliders: [newCollider] });
  runtime.register('base', base);
  runtime.register('broken', broken);
  await runtime.activate('base');
  const failure = new Error('physics commit failed');
  const setMap = physics.setMap;
  physics.setMap = (descriptor, options) => {
    if (descriptor === broken.physics) throw failure;
    return setMap(descriptor, options);
  };
  physics.chassis.position.set(3, 0.62, -4);
  physics.chassis.velocity.set(1.5, 0, -2.5);

  await assert.rejects(runtime.activate('broken'), (error) => error === failure);
  assert.equal(runtime.active, base);
  assert.equal(runtime.activeId, 'base');
  assert.deepEqual(scene.children, [base.root]);
  assert.ok(Math.abs(physics.chassis.position.x - 3) < 1e-9);
  assert.ok(Math.abs(physics.chassis.position.z + 4) < 1e-9);
  assert.ok(Math.abs(physics.chassis.velocity.x - 1.5) < 1e-9);
  assert.ok(Math.abs(physics.chassis.velocity.z + 2.5) < 1e-9);
  assert.ok(hasStaticBodyAt(physics, 0, 1.5, 7));
  assert.equal(hasStaticBodyAt(physics, 0, 1.5, 11), false);
  assert.deepEqual(changes, [{ id: 'base', name: 'Base map', active: base }]);
});

test('a callback failure rolls back and notifies the restored map', async () => {
  const { scene, physics } = createRig();
  const changes = [];
  const failure = new Error('map focus failed');
  const runtime = createMapRuntime({
    scene,
    physics,
    onChange: (change) => {
      changes.push(change.id);
      if (change.id === 'broken') throw failure;
    },
  });
  const base = makeMap('base', 'Base map', { colliders: [oldCollider] });
  const broken = makeMap('broken', 'Broken map', { colliders: [newCollider] });
  runtime.register('base', base);
  runtime.register('broken', broken);
  await runtime.activate('base');

  await assert.rejects(runtime.activate('broken'), (error) => error === failure);
  assert.equal(runtime.activeId, 'base');
  assert.deepEqual(changes, ['base', 'broken', 'base']);
  assert.deepEqual(scene.children, [base.root]);
});

test('a failed first activation leaves the scene empty and clears partial physics', async () => {
  const { scene, physics } = createRig();
  const runtime = createMapRuntime({ scene, physics });
  const broken = makeMap('broken', 'Broken map', { colliders: [newCollider] });
  runtime.register('broken', broken);
  const failure = new Error('physics commit failed');
  const setMap = physics.setMap;
  physics.setMap = (descriptor) => {
    setMap(descriptor);
    throw failure;
  };

  await assert.rejects(runtime.activate('broken'), (error) => error === failure);
  assert.equal(runtime.active, null);
  assert.equal(runtime.activeId, null);
  assert.deepEqual(scene.children, []);
  assert.equal(hasStaticBodyAt(physics, 0, 1.5, 11), false);
});

test('tunnel activation can preserve the car transform instead of resetting to the map spawn', async () => {
  const { scene, physics } = createRig();
  const runtime = createMapRuntime({ scene, physics });
  const base = makeMap('base', 'Base map');
  const neon = makeMap('neon', 'Neon map');
  runtime.register('base', base);
  runtime.register('neon', neon);
  await runtime.activate('base');
  physics.chassis.position.set(40, 0.62, 9.25);
  physics.chassis.velocity.set(-8, 0, 0);
  let commitOptions;
  const setMap = physics.setMap;
  physics.setMap = (descriptor, options) => {
    commitOptions = options;
    return setMap(descriptor, options);
  };

  await runtime.activate('neon', { preserveCar: true });

  assert.deepEqual(commitOptions, { reset: false });
  assert.ok(Math.abs(physics.chassis.position.x - 40) < 1e-9);
  assert.ok(Math.abs(physics.chassis.velocity.x + 8) < 1e-9);
});

test('deactivate unmounts the active root, removes its colliders, and preserves the car', async () => {
  const { scene, physics } = createRig();
  const changes = [];
  const runtime = createMapRuntime({ scene, physics, onChange: (change) => changes.push(change) });
  const ready = makeMap('ready', 'Ready map', { colliders: [oldCollider] });
  runtime.register('ready', ready);
  await runtime.activate('ready');

  const world = physics.world;
  const ground = world.bodies[0];
  const chassis = physics.chassis;
  const vehicle = physics.vehicle;
  const wheels = [...vehicle.wheelInfos];
  assert.ok(hasStaticBodyAt(physics, 0, 1.5, 7));

  runtime.deactivate();

  assert.equal(ready.root.parent, null);
  assert.equal(scene.children.length, 0);
  assert.equal(runtime.active, null);
  assert.equal(runtime.activeId, null);
  assert.equal(hasStaticBodyAt(physics, 0, 1.5, 7), false);
  assert.deepEqual(world.bodies, [ground, chassis]);
  assert.equal(physics.world, world);
  assert.equal(physics.chassis, chassis);
  assert.equal(physics.vehicle, vehicle);
  assert.equal(vehicle.chassisBody, chassis);
  for (let i = 0; i < wheels.length; i++) assert.equal(vehicle.wheelInfos[i], wheels[i]);
  assert.deepEqual(changes, [
    { id: 'ready', name: 'Ready map', active: ready },
    { id: null, name: null, active: null },
  ]);
});

test('load caches a loader result across sequential and concurrent requests', async () => {
  const { scene, physics } = createRig();
  const loaded = makeMap('loaded', 'Loaded map');
  let loaderCalls = 0;
  const runtime = createMapRuntime({
    scene,
    physics,
    loaders: {
      async loaded() {
        loaderCalls++;
        await Promise.resolve();
        return loaded;
      },
    },
  });

  const [first, concurrent] = await Promise.all([runtime.load('loaded'), runtime.load('loaded')]);
  assert.equal(first, loaded);
  assert.equal(concurrent, loaded);
  assert.equal(await runtime.load('loaded'), loaded);
  assert.equal(loaderCalls, 1);
  assert.equal(scene.children.length, 0);
});

test('overlapping activations commit in request order when loaders finish out of order', async () => {
  const { scene, physics, maps } = createRig();
  const first = makeMap('first', 'First map', { colliders: [oldCollider] });
  const last = makeMap('last', 'Last map', { colliders: [newCollider] });
  let resolveFirst;
  let resolveLast;
  const firstLoaded = new Promise((resolve) => { resolveFirst = resolve; });
  const lastLoaded = new Promise((resolve) => { resolveLast = resolve; });
  const changes = [];
  const runtime = createMapRuntime({
    scene,
    physics,
    loaders: {
      first: () => firstLoaded,
      last: () => lastLoaded,
    },
    onChange: (change) => changes.push(change),
  });

  const firstActivation = runtime.activate('first');
  const lastActivation = runtime.activate('last');
  resolveLast(last);
  await runtime.load('last');
  resolveFirst(first);
  assert.deepEqual(await Promise.all([firstActivation, lastActivation]), [first, last]);

  assert.equal(runtime.active, last);
  assert.equal(runtime.activeId, 'last');
  assert.deepEqual(scene.children, [last.root]);
  assert.deepEqual(maps, [first.physics, last.physics]);
  assert.deepEqual(changes, [
    { id: 'first', name: 'First map', active: first },
    { id: 'last', name: 'Last map', active: last },
  ]);
});

test('load rejects an unknown map loader', async () => {
  const { scene, physics } = createRig();
  const runtime = createMapRuntime({ scene, physics });

  await assert.rejects(runtime.load('missing'), /Unknown map loader/);
});
