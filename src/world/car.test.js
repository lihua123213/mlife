import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3,
} from 'three';
import { normalizeCarModel, prepareCarModel } from './car.js';

function fixture() {
  const root = new Group();
  const geometry = new BoxGeometry(1, 1, 1);
  const parts = {};
  for (const name of [
    'body', 'trim', 'glass', 'rim_fl', 'rim_fr', 'rim_rl', 'rim_rr',
    'wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr',
  ]) {
    parts[name] = new Mesh(geometry, new MeshStandardMaterial({ color: 0xff0000 }));
    parts[name].name = name;
    root.add(parts[name]);
  }
  return { root, parts };
}

test('the official body and detail nodes receive a dark physical paint system', () => {
  const { root, parts } = fixture();
  prepareCarModel(root);

  assert.ok(parts.body.material.isMeshPhysicalMaterial);
  assert.ok(parts.body.material.metalness > 0.6);
  assert.equal(parts.body.material.clearcoat, 1);
  assert.ok(parts.body.material.clearcoatRoughness < 0.08);
  assert.ok(parts.body.material.normalMap);
  assert.ok(parts.body.material.normalScale.y < 0.2);
  assert.ok(parts.body.material.envMapIntensity > 1.5);

  for (const name of ['rim_fl', 'rim_fr', 'rim_rl', 'rim_rr', 'trim']) {
    assert.equal(parts[name].material.metalness, 1);
    assert.ok(parts[name].material.roughness <= 0.3);
  }
  for (const name of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
    assert.ok(parts[name].material.roughness >= 0.8);
    assert.equal(parts[name].material.metalness, 0);
  }
  assert.equal(parts.glass.material.transmission, 0);
  assert.ok(parts.glass.material.transparent);
  assert.ok(parts.glass.material.opacity < 1);
  assert.equal(parts.glass.material.depthWrite, false);
});

test('butterfly doors split the original skin without changing the closed silhouette', () => {
  const { root, parts } = fixture();
  const bodyTriangles = parts.body.geometry.index.count / 3;
  const glassTriangles = parts.glass.geometry.index.count / 3;
  const bodyBounds = new Box3().setFromObject(parts.body).clone();
  const glassBounds = new Box3().setFromObject(parts.glass).clone();
  prepareCarModel(root);

  const triangles = (object) => {
    const geometry = object.geometry;
    return (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
  };
  const left = root.userData.doors.left;
  const right = root.userData.doors.right;
  assert.ok(left && right);
  assert.equal(typeof root.userData.setDoorOpen, 'function');
  assert.equal(triangles(parts.body) + triangles(left.getObjectByName('butterflyDoorSkin_left'))
    + triangles(right.getObjectByName('butterflyDoorSkin_right')), bodyTriangles);
  assert.equal(triangles(parts.glass) + triangles(left.getObjectByName('butterflyDoorWindow_left'))
    + triangles(right.getObjectByName('butterflyDoorWindow_right')), glassTriangles);
  const assertBoundsClose = (actual, expected) => {
    for (const corner of ['min', 'max']) {
      for (const axis of ['x', 'y', 'z']) {
        assert.ok(Math.abs(actual[corner][axis] - expected[corner][axis]) < 1e-6,
          `${corner}.${axis} changed: ${actual[corner][axis]} != ${expected[corner][axis]}`);
      }
    }
  };
  assertBoundsClose(new Box3().setFromObject(parts.body), bodyBounds);
  assertBoundsClose(new Box3().setFromObject(parts.glass), glassBounds);

  root.userData.setDoorOpen('left', 1);
  assert.ok(Math.abs(left.rotation.x) > 1);
  assert.equal(right.rotation.x, 0);
  root.userData.setDoorOpen('left', 0);
  assert.equal(Math.abs(left.rotation.x), 0);
});

test('the body and wheels cast shadows while tinted glass does not', () => {
  const { root, parts } = fixture();
  prepareCarModel(root);

  for (const name of ['body', 'trim', 'rim_fl', 'wheel_fl']) {
    assert.equal(parts[name].castShadow, true, `${name} must cast a shadow`);
    assert.equal(parts[name].receiveShadow, true, `${name} must receive a shadow`);
  }
  assert.equal(parts.glass.castShadow, false);
});

test('new rear lenses stay deep red while front lamps use cold white', () => {
  const { root } = fixture();
  const head = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
  head.name = 'lights';
  root.add(head);

  prepareCarModel(root);

  const tail = root.getObjectByName('tailLightLensL').material;
  assert.ok(tail.color.r > tail.color.g * 2);
  assert.ok(tail.emissiveIntensity < 0.8);
  assert.ok(head.material === root.userData.materials.headlamp);
});

test('all four physical wheels remain addressable in front-left front-right rear-left rear-right order', () => {
  const { root, parts } = fixture();
  const prepared = prepareCarModel(root);

  assert.deepEqual(prepared.userData.wheels, [
    parts.wheel_fl, parts.wheel_fr, parts.wheel_rl, parts.wheel_rr,
  ]);
  for (const wheel of prepared.userData.wheels) {
    assert.ok(wheel.isObject3D);
    assert.equal(wheel.parent, prepared);
  }
});

test('grouped wheel nodes receive rubber without painting over their rims or brakes', () => {
  const root = new Group();
  const add = (name, geometry = new BoxGeometry(1, 1, 1)) => {
    const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: 0xff0000 }));
    mesh.name = name;
    root.add(mesh);
    return mesh;
  };
  add('body');
  add('trim');
  add('glass');
  const rims = ['rim_fl', 'rim_fr', 'rim_rl', 'rim_rr'].map((name) => add(name));
  const wheels = [];
  const tires = [];
  const brakes = [];
  for (const name of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
    const wheel = new Group();
    wheel.name = name;
    const tire = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    tire.name = 'tire_2';
    const brake = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    brake.name = 'brake_2';
    wheel.add(tire, brake);
    root.add(wheel);
    wheels.push(wheel);
    tires.push(tire);
    brakes.push(brake);
  }

  prepareCarModel(root);

  assert.deepEqual(root.userData.wheels, wheels);
  for (let i = 0; i < wheels.length; i++) {
    assert.ok(tires[i].material === root.userData.materials.rubber, `tire ${i} must use rubber`);
    assert.ok(rims[i].material === root.userData.materials.forged, `rim ${i} must keep its forged metal`);
    assert.ok(brakes[i].material !== root.userData.materials.rubber, `brake ${i} must not become rubber`);
  }
});

test('nested GLB wheels are reparented to the driven car root without changing their world pose', () => {
  const root = new Group();
  const container = new Group();
  container.name = 'RootNode';
  root.add(container);
  const add = (parent, name) => {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  };
  add(container, 'body');
  add(container, 'trim');
  add(container, 'glass');
  for (const name of ['rim_fl', 'rim_fr', 'rim_rl', 'rim_rr']) add(container, name);
  const wheels = [];
  for (const [i, name] of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'].entries()) {
    const wheel = new Group();
    wheel.name = name;
    wheel.position.set(i - 1.5, 0.36, i % 2 ? 1.49 : -1.15);
    container.add(wheel);
    wheels.push(wheel);
  }
  root.updateMatrixWorld(true);
  const before = wheels.map((wheel) => wheel.getWorldPosition(new Vector3()));

  prepareCarModel(root);

  for (let i = 0; i < wheels.length; i++) {
    assert.ok(wheels[i].parent === root, `${wheels[i].name} must be a direct driven child`);
    assert.ok(wheels[i].getWorldPosition(new Vector3()).distanceTo(before[i]) < 1e-6);
  }
});

test('obsidian paint and optical glass use deep color low roughness and strong environment reflection', () => {
  const { root, parts } = fixture();
  prepareCarModel(root);
  const paint = parts.body.material;
  const glass = parts.glass.material;
  const hex = paint.color.getHexString();
  const channels = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));

  assert.ok(Math.max(...channels) < 20, `paint is not obsidian-dark: #${hex}`);
  assert.ok(paint.roughness < 0.18);
  assert.ok(paint.clearcoatRoughness < 0.04);
  assert.ok(paint.envMapIntensity > 2.5);
  assert.ok(paint.normalScale.x < 0.08);
  assert.ok(glass.roughness < 0.08);
  assert.equal(glass.clearcoat, 1);
  assert.ok(glass.opacity < 0.6);
  assert.ok(glass.envMapIntensity > 2);
});

test('premium detail keeps the factory lamp housings and removes toy-like add-ons', () => {
  const { root, parts } = fixture();
  for (const name of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
    const brake = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    brake.name = 'brake_2';
    parts[name].add(brake);
  }
  prepareCarModel(root);

  assert.ok(root.getObjectByName('obsidianDetails'));
  assert.ok(!root.getObjectByName('frontGrille'), 'the added front grille bar must be removed');
  assert.ok(!root.getObjectByName('frontGrilleCore'));
  assert.ok(!root.getObjectByName('sideIntakeL'));
  assert.ok(!root.getObjectByName('sideIntakeR'));
  assert.ok(root.getObjectByName('hoodPanelGap'));
  assert.ok(!root.getObjectByName('carbonSplitter'));
  assert.ok(!root.getObjectByName('carbonDiffuser'));
  assert.ok(!root.getObjectByName('headlightProjectorL'));
  assert.ok(!root.getObjectByName('headlightProjectorR'));
  assert.ok(!root.getObjectByName('carbonSkirtL'));
  assert.ok(!root.getObjectByName('carbonSkirtR'));
  assert.ok(!root.getObjectByName('tailLedL'));
  assert.ok(!root.getObjectByName('tailLedR'));
  assert.ok(!root.getObjectByName('exhaustTipL'));
  assert.ok(!root.getObjectByName('exhaustTipR'));
  assert.ok(root.userData.materials.carbon.map);
  for (const wheel of root.userData.wheels) {
    const brake = wheel.children.find((child) => /^brake/.test(child.name));
    assert.ok(brake);
    assert.ok(brake.material === root.userData.materials.brake);
  }
});

test('the rear wing has beveled aero surfaces endplates supports mounts and bolts', () => {
  const { root } = fixture();
  prepareCarModel(root);

  assert.ok(root.getObjectByName('rearWing'));
  for (const name of [
    'rearWingBlade', 'rearWingEndplateL', 'rearWingEndplateR',
    'rearWingSupportL', 'rearWingSupportR', 'rearWingMountL', 'rearWingMountR',
    'rearWingBoltL', 'rearWingBoltR',
  ]) assert.ok(root.getObjectByName(name), `${name} is missing`);
  assert.ok(root.getObjectByName('rearWingBlade').geometry.attributes.position.count > 24);
  assert.ok(!root.getObjectByName('intakeCore'));
});

test('factory headlamps use clear optical glass instead of raised prop lenses', () => {
  const { root } = fixture();
  const lamp = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
  lamp.name = 'lights';
  root.add(lamp);

  prepareCarModel(root);

  assert.ok(lamp.material.isMeshPhysicalMaterial);
  assert.equal(lamp.material.clearcoat, 1);
  assert.ok(lamp.material.roughness < 0.15);
  assert.ok(lamp.material.emissiveIntensity > 0.2 && lamp.material.emissiveIntensity < 1);
});

test('new tail lenses use low-saturation smoked glass instead of bright toy red', () => {
  const { root } = fixture();
  prepareCarModel(root);
  const tail = root.getObjectByName('tailLightLensL').material;

  assert.ok(tail.transparent);
  assert.ok(tail.opacity < 1);
  assert.ok(tail.emissiveIntensity < 0.8);
  assert.ok(tail.color.r > tail.color.g * 2);
});

test('two integrated horizontal tail lamps replace the round factory lamps', () => {
  const { root } = fixture();
  const oldTail = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
  oldTail.name = 'lights_red';
  const oldRoundTail = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: 0xde0000 }));
  oldRoundTail.name = 'brakes';
  root.add(oldTail, oldRoundTail);

  prepareCarModel(root);

  assert.ok(!root.getObjectByName('lights_red'));
  assert.ok(!root.getObjectByName('brakes'));
  const assemblies = [];
  root.traverse((object) => {
    if (/^tailLight[LR]$/.test(object.name)) assemblies.push(object);
  });
  assert.equal(assemblies.length, 2);
  for (const suffix of ['L', 'R']) {
    const assembly = root.getObjectByName(`tailLight${suffix}`);
    assert.ok(assembly.getObjectByName(`tailLightHousing${suffix}`));
    assert.ok(assembly.getObjectByName(`tailLightReverse${suffix}`));
    const lens = assembly.getObjectByName(`tailLightLens${suffix}`);
    assert.ok(lens.material.isMeshPhysicalMaterial);
    assert.ok(lens.material.transparent);
    assert.ok(lens.material.opacity < 1);
    const segments = assembly.children.filter((child) => child.name.startsWith(`tailLightLed${suffix}`));
    assert.ok(segments.length >= 3);
    assert.ok(segments.every((segment) => segment.material.emissiveIntensity > 0.2
      && segment.material.emissiveIntensity < 1.2));
  }
});

test('black leather has grain sheen and a deep hide color', () => {
  const { root } = fixture();
  const interior = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: 0xffffff }));
  interior.name = 'interior_light';
  root.add(interior);

  prepareCarModel(root);

  assert.ok(interior.material === root.userData.materials.leather);
  assert.equal(interior.material.color.getHexString(), '090a0c');
  assert.ok(interior.material.normalMap);
  assert.equal(interior.material.sheen, 1);
  assert.ok(interior.material.roughness > 0.4);
  assert.ok(root.getObjectByName('seatStitchL'));
  assert.ok(root.getObjectByName('seatStitchR'));
});

test('each tire has physical tread and sidewall detail with forged wheels and dark brakes', () => {
  const { root, parts } = fixture();
  for (const name of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
    const tire = new Mesh(new BoxGeometry(0.26, 0.7, 0.7), new MeshStandardMaterial());
    tire.name = 'tire_2';
    const brake = new Mesh(new BoxGeometry(0.1, 0.4, 0.4), new MeshStandardMaterial());
    brake.name = 'brake_2';
    parts[name].add(tire, brake);
  }

  prepareCarModel(root);

  for (let i = 0; i < root.userData.wheels.length; i++) {
    const wheel = root.userData.wheels[i];
    assert.ok(wheel.getObjectByName('tireTread')?.isInstancedMesh);
    assert.ok(wheel.getObjectByName('tireGrooveCenter'));
    assert.ok(wheel.getObjectByName('sidewallRing'));
    assert.ok(root.userData.rims[i].material === root.userData.materials.forged);
    const brake = wheel.getObjectByName('brake_2');
    assert.ok(brake.material === root.userData.materials.brake);
    assert.ok(brake.material.metalness > 0.8);
    assert.equal(brake.material.color.getHexString(), '24282d');
  }
});

test('model normalization centers the car on its origin and puts its tires on the ground', () => {
  const root = new Group();
  root.position.set(10, 3, -8);
  root.scale.setScalar(0.5);
  const shell = new Mesh(new BoxGeometry(1.8, 1.0, 4.0));
  shell.name = 'body';
  root.add(shell);

  normalizeCarModel(root, { length: 4.5, rideHeight: 0.08 });
  root.updateMatrixWorld(true);
  const box = new Box3().setFromObject(root);
  const size = box.getSize(new Vector3());

  assert.ok(Math.abs(size.z - 4.5) < 1e-6, `length was ${size.z}`);
  assert.ok(Math.abs((box.min.x + box.max.x) / 2) < 1e-6);
  assert.ok(Math.abs((box.min.z + box.max.z) / 2) < 1e-6);
  assert.ok(Math.abs(box.min.y - 0.08) < 1e-6, `wheel contact was ${box.min.y}`);
});

test('the official negative-Z front axle is normalized to the positive-Z physics forward axis', () => {
  const root = new Group();
  const shell = new Mesh(new BoxGeometry(1.8, 1.0, 4.0));
  shell.name = 'body';
  const front = new Group();
  front.name = 'wheel_fl';
  front.position.set(-0.84, 0.36, -1.15);
  const rear = new Group();
  rear.name = 'wheel_rl';
  rear.position.set(-0.82, 0.36, 1.49);
  root.add(shell, front, rear);

  normalizeCarModel(root, { length: 4.52, rideHeight: 0.08 });
  root.updateMatrixWorld(true);
  const frontWorld = front.getWorldPosition(new Vector3());
  const rearWorld = rear.getWorldPosition(new Vector3());

  assert.ok(frontWorld.z > 0, `front wheel was at z=${frontWorld.z}`);
  assert.ok(rearWorld.z < 0, `rear wheel was at z=${rearWorld.z}`);
  assert.ok(root.userData.geometry.frontZ > 0);
  assert.ok(root.userData.geometry.rearZ < 0);
  assert.ok(Math.abs(root.userData.geometry.length - 4.52) < 1e-6);
});
