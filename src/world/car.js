import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, CylinderGeometry, DataTexture, DoubleSide, Group, InstancedMesh,
  LinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NoColorSpace,
  Object3D, Quaternion, RGBAFormat, RepeatWrapping, SRGBColorSpace, SpotLight, TorusGeometry,
  TubeGeometry, Vector2, Vector3, Box3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { assetUrl } from '../core/asset-url.js';

const WHEEL_NAMES = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
const RIM_NAMES = ['rim_fl', 'rim_fr', 'rim_rl', 'rim_rr'];

function microflakeTexture(seed) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  let state = seed >>> 0;
  for (let i = 0; i < size * size; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const x = ((state & 255) / 255 - 0.5) * 0.24;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const y = ((state & 255) / 255 - 0.5) * 0.24;
    const p = i * 4;
    data[p] = Math.round(128 + x * 127);
    data[p + 1] = Math.round(128 + y * 127);
    data[p + 2] = 255;
    data[p + 3] = 255;
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(18, 18);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function carbonTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const weave = ((x + y) % 8 < 4) !== ((x - y + 64) % 8 < 4);
      const strand = ((x % 8) < 2 || (y % 8) < 2) ? 18 : 0;
      const value = (weave ? 34 : 22) + strand;
      const p = (y * size + x) * 4;
      data[p] = value;
      data[p + 1] = value + 2;
      data[p + 2] = value + 4;
      data[p + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(10, 10);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createCarMaterials() {
  const paintFlake = microflakeTexture(458);
  const rubberGrain = microflakeTexture(851);
  const leatherGrain = microflakeTexture(912);
  rubberGrain.repeat.set(6, 6);
  leatherGrain.repeat.set(28, 28);
  return {
    body: new MeshPhysicalMaterial({
      color: 0x07090c,
      metalness: 0.68,
      roughness: 0.13,
      clearcoat: 1,
      clearcoatRoughness: 0.018,
      clearcoatNormalMap: paintFlake,
      clearcoatNormalScale: new Vector2(0.05, 0.05),
      normalMap: paintFlake,
      normalScale: new Vector2(0.035, 0.035),
      envMapIntensity: 3.1,
      specularIntensity: 1,
      specularColor: 0xffffff,
    }),
    details: new MeshStandardMaterial({
      color: 0x515964,
      metalness: 1,
      roughness: 0.2,
      envMapIntensity: 2.1,
    }),
    trim: new MeshStandardMaterial({
      color: 0x22272d,
      metalness: 1,
      roughness: 0.28,
      envMapIntensity: 1.7,
    }),
    rubber: new MeshPhysicalMaterial({
      color: 0x0b0c0e,
      metalness: 0,
      roughness: 0.8,
      normalMap: rubberGrain,
      normalScale: new Vector2(0.24, 0.24),
      clearcoat: 0.08,
      clearcoatRoughness: 0.62,
      sheen: 0.18,
      sheenColor: 0x202126,
      sheenRoughness: 0.82,
      envMapIntensity: 0.42,
    }),
    tread: new MeshStandardMaterial({
      color: 0x020304,
      metalness: 0,
      roughness: 0.96,
      envMapIntensity: 0.18,
    }),
    sidewall: new MeshStandardMaterial({
      color: 0x17191c,
      metalness: 0,
      roughness: 0.84,
      envMapIntensity: 0.32,
    }),
    glass: new MeshPhysicalMaterial({
      color: 0x0c141c,
      metalness: 0.22,
      roughness: 0.035,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: DoubleSide,
      envMapIntensity: 2.6,
    }),
    leather: new MeshPhysicalMaterial({
      color: 0x090a0c,
      metalness: 0,
      roughness: 0.52,
      normalMap: leatherGrain,
      normalScale: new Vector2(0.16, 0.16),
      sheen: 1,
      sheenColor: 0x24272d,
      sheenRoughness: 0.48,
      clearcoat: 0.08,
      clearcoatRoughness: 0.4,
      envMapIntensity: 0.42,
    }),
    interior: new MeshStandardMaterial({
      color: 0x080a0d,
      metalness: 0.05,
      roughness: 0.62,
      envMapIntensity: 0.55,
    }),
    carbon: new MeshPhysicalMaterial({
      color: 0x5a616b,
      map: carbonTexture(),
      metalness: 0.42,
      roughness: 0.3,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
      envMapIntensity: 1.5,
    }),
    forged: new MeshPhysicalMaterial({
      color: 0x343a42,
      metalness: 1,
      roughness: 0.23,
      clearcoat: 0.42,
      clearcoatRoughness: 0.16,
      envMapIntensity: 2.4,
    }),
    brake: new MeshStandardMaterial({
      color: 0x24282d,
      metalness: 0.88,
      roughness: 0.24,
      envMapIntensity: 1.8,
    }),
    grille: new MeshStandardMaterial({
      color: 0x020304,
      metalness: 0.18,
      roughness: 0.74,
      envMapIntensity: 0.35,
    }),
    headlamp: new MeshPhysicalMaterial({
      color: 0x9fb7c9,
      emissive: 0x8fbaff,
      emissiveIntensity: 0.38,
      metalness: 0.15,
      roughness: 0.065,
      clearcoat: 1,
      clearcoatRoughness: 0.012,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      envMapIntensity: 2.6,
    }),
    tailLens: new MeshPhysicalMaterial({
      color: 0x160204,
      emissive: 0x3d0303,
      emissiveIntensity: 0.18,
      metalness: 0.12,
      roughness: 0.11,
      clearcoat: 1,
      clearcoatRoughness: 0.025,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      envMapIntensity: 1.9,
    }),
    tailLed: new MeshStandardMaterial({
      color: 0x8f0808,
      emissive: 0xff1208,
      emissiveIntensity: 0.68,
      metalness: 0.05,
      roughness: 0.18,
      envMapIntensity: 1.1,
    }),
    reverseLamp: new MeshStandardMaterial({
      color: 0xd8e0e8,
      emissive: 0x9fb7c9,
      emissiveIntensity: 0.38,
      roughness: 0.16,
      envMapIntensity: 1.2,
    }),
    panelGap: new MeshBasicMaterial({ color: 0x010203 }),
    stitch: new MeshStandardMaterial({
      color: 0x444a52,
      metalness: 0,
      roughness: 0.88,
      envMapIntensity: 0.4,
    }),
  };
}

function addHeadlights(root) {
  const group = new Group();
  group.name = 'carHeadlights';
  group.visible = true;
  for (const x of [-0.62, 0.62]) {
    const light = new SpotLight(0xe5efff, 0, 30, 0.34, 0.62, 1.65);
    light.userData.driveIntensity = 42;
    light.position.set(x, 0.64, 1.92);
    light.target.position.set(x * 0.45, 0.05, 10);
    group.add(light, light.target);
  }
  root.add(group);
  root.userData.headlights = group;
}

function partitionGeometry(geometry, predicate) {
  const source = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const position = source.attributes.position;
  const inside = [];
  const outside = [];
  for (let i = 0; i < position.count; i += 3) {
    const x = (position.getX(i) + position.getX(i + 1) + position.getX(i + 2)) / 3;
    const y = (position.getY(i) + position.getY(i + 1) + position.getY(i + 2)) / 3;
    const z = (position.getZ(i) + position.getZ(i + 1) + position.getZ(i + 2)) / 3;
    const target = predicate(x, y, z) ? inside : outside;
    target.push(i, i + 1, i + 2);
  }
  const build = (indices) => {
    const result = new BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) {
      const array = new attribute.array.constructor(indices.length * attribute.itemSize);
      for (let i = 0; i < indices.length; i++) {
        const from = indices[i] * attribute.itemSize;
        array.set(attribute.array.subarray(from, from + attribute.itemSize), i * attribute.itemSize);
      }
      result.setAttribute(name, new attribute.constructor(array, attribute.itemSize, attribute.normalized));
    }
    return result;
  };
  source.dispose();
  return { inside: build(inside), outside: build(outside) };
}

function addButterflyDoors(root, materials) {
  const body = root.getObjectByName('body');
  const glass = root.getObjectByName('glass');
  if (!body || !glass) return;
  body.updateMatrix();
  glass.updateMatrix();
  const bodyParts = partitionGeometry(body.geometry, (x, y, z) => (
    Math.abs(y) > 0.34 && z > -0.35 && z < 0.46 && x > -0.92 && x < 0.88
  ));
  const glassParts = partitionGeometry(glass.geometry, (x, y, z) => (
    Math.abs(y) > 0.28 && z > 0.12 && z < 0.48 && x > -0.9 && x < 0.8
  ));
  const glassToBody = body.matrix.clone().invert().multiply(glass.matrix);
  body.geometry.dispose();
  glass.geometry.dispose();
  body.geometry = bodyParts.outside;
  glass.geometry = glassParts.outside;

  const doors = {};
  for (const [side, name] of [[1, 'left'], [-1, 'right']]) {
    const door = new Group();
    door.name = `butterflyDoor_${name}`;
    door.position.set(0.42, side * 0.5, 0.42);
    door.userData.openAngle = -side * 1.15;
    door.userData.localSide = side;
    const panelGeometry = partitionGeometry(bodyParts.inside, (x, y, z) => (
      Math.sign(y) === side
    )).inside;
    panelGeometry.translate(-door.position.x, -door.position.y, -door.position.z);
    const panel = new Mesh(panelGeometry, materials.body);
    panel.name = `butterflyDoorSkin_${name}`;
    panel.castShadow = true;
    panel.receiveShadow = true;
    const windowGeometry = partitionGeometry(glassParts.inside, (x, y, z) => (
      Math.sign(y) === side
    )).inside;
    windowGeometry.applyMatrix4(glassToBody);
    windowGeometry.translate(-door.position.x, -door.position.y, -door.position.z);
    const window = new Mesh(windowGeometry, materials.glass);
    window.name = `butterflyDoorWindow_${name}`;
    window.userData.isGlass = true;
    window.castShadow = false;
    window.receiveShadow = false;
    door.add(panel, window);
    body.add(door);
    doors[name] = door;
  }
  bodyParts.inside.dispose();
  glassParts.inside.dispose();
  root.userData.doors = doors;
  root.userData.setDoorOpen = (side, amount) => {
    const door = root.userData.doors?.[side];
    if (!door) return;
    const open = Math.max(0, Math.min(1, Number.isFinite(amount) ? amount : 0));
    door.rotation.x = door.userData.openAngle * open;
  };
}

function remapDoorSides(root) {
  if (!root.userData.doors) return;
  root.updateWorldMatrix(true, true);
  const point = new Vector3();
  const left = [];
  const right = [];
  for (const door of Object.values(root.userData.doors)) {
    door.getWorldPosition(point);
    root.worldToLocal(point);
    (point.x >= 0 ? left : right).push(door);
  }
  if (left.length === 1 && right.length === 1) {
    left[0].userData.side = 'left';
    right[0].userData.side = 'right';
    root.userData.doors = { left: left[0], right: right[0] };
  }
}

function addObsidianDetails(root, materials) {
  const group = new Group();
  group.name = 'obsidianDetails';
  const add = (name, geometry, material, x, y, z, parent = group) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  for (const side of [-1, 1]) {
    const suffix = side < 0 ? 'L' : 'R';
    const tail = new Group();
    tail.name = `tailLight${suffix}`;
    tail.position.set(side * 0.55, 0.76, -2.17);
    add(`tailLightHousing${suffix}`, new RoundedBoxGeometry(0.8, 0.17, 0.07, 2, 0.028),
      materials.interior, 0, 0, 0, tail);
    add(`tailLightLens${suffix}`, new RoundedBoxGeometry(0.73, 0.125, 0.028, 2, 0.022),
      materials.tailLens, 0, 0, -0.047, tail);
    for (let i = 0; i < 4; i++) {
      add(`tailLightLed${suffix}${i + 1}`, new RoundedBoxGeometry(0.13, 0.028, 0.014, 1, 0.006),
        materials.tailLed, (i - 1.5) * 0.155, 0.022, -0.067, tail);
    }
    add(`tailLightReverse${suffix}`, new RoundedBoxGeometry(0.22, 0.018, 0.012, 1, 0.005),
      materials.reverseLamp, 0, -0.043, -0.067, tail);
    group.add(tail);
  }

  const wing = new Group();
  wing.name = 'rearWing';
  const blade = add('rearWingBlade', new RoundedBoxGeometry(1.74, 0.065, 0.42, 3, 0.026),
    materials.carbon, 0, 1.29, -1.9, wing);
  blade.rotation.x = -0.08;
  const lip = add('rearWingLip', new RoundedBoxGeometry(1.7, 0.022, 0.34, 2, 0.01),
    materials.carbon, 0, 1.325, -1.92, wing);
  lip.rotation.x = -0.08;
  add('rearWingGurney', new RoundedBoxGeometry(1.66, 0.045, 0.025, 2, 0.008),
    materials.carbon, 0, 1.31, -2.1, wing);
  for (const side of [-1, 1]) {
    const suffix = side < 0 ? 'L' : 'R';
    add(`rearWingEndplate${suffix}`, new RoundedBoxGeometry(0.038, 0.25, 0.5, 2, 0.016),
      materials.carbon, side * 0.89, 1.25, -1.9, wing);
    add(`rearWingSupport${suffix}`, new CylinderGeometry(0.026, 0.036, 0.34, 12),
      materials.forged, side * 0.5, 1.08, -1.74, wing);
    add(`rearWingMount${suffix}`, new RoundedBoxGeometry(0.17, 0.045, 0.23, 2, 0.012),
      materials.carbon, side * 0.5, 0.91, -1.72, wing);
    add(`rearWingBolt${suffix}`, new CylinderGeometry(0.019, 0.019, 0.02, 6),
      materials.details, side * 0.5, 1.255, -1.74, wing);
    add(`rearWingBolt${suffix}Rear`, new CylinderGeometry(0.016, 0.016, 0.018, 6),
      materials.details, side * 0.5, 1.255, -1.86, wing);
  }
  group.add(wing);
  root.userData.rearWing = wing;

  const hoodCurve = new CatmullRomCurve3([
    new Vector3(-0.56, 0.88, 1.62), new Vector3(-0.4, 0.96, 1.12),
    new Vector3(0, 0.99, 0.92), new Vector3(0.4, 0.96, 1.12), new Vector3(0.56, 0.88, 1.62),
  ]);
  add('hoodPanelGap', new TubeGeometry(hoodCurve, 40, 0.006, 4, false), materials.panelGap, 0, 0, 0).castShadow = false;
  for (const side of [-1, 1]) {
    const doorCurve = new CatmullRomCurve3([
      new Vector3(side * 0.97, 0.82, 0.72), new Vector3(side * 1.0, 0.48, 0.35),
      new Vector3(side * 1.0, 0.42, -0.55), new Vector3(side * 0.94, 0.66, -1.05),
    ]);
    add(side < 0 ? 'doorPanelGapL' : 'doorPanelGapR',
      new TubeGeometry(doorCurve, 28, 0.005, 4, false), materials.panelGap, 0, 0, 0).castShadow = false;

    const x = side * 0.38;
    const headrestCurve = new CatmullRomCurve3([
      new Vector3(x - 0.13, 1.01, -0.1), new Vector3(x - 0.15, 1.09, -0.15),
      new Vector3(x, 1.12, -0.17), new Vector3(x + 0.15, 1.09, -0.15),
      new Vector3(x + 0.13, 1.01, -0.1),
    ]);
    add(side < 0 ? 'seatStitchL' : 'seatStitchR',
      new TubeGeometry(headrestCurve, 28, 0.0028, 4, false), materials.stitch, 0, 0, 0).castShadow = false;
    const bolsterCurve = new CatmullRomCurve3([
      new Vector3(x - 0.15, 0.91, -0.2), new Vector3(x - 0.18, 0.73, -0.17),
      new Vector3(x - 0.13, 0.55, -0.08), new Vector3(x + 0.13, 0.55, -0.08),
      new Vector3(x + 0.18, 0.73, -0.17), new Vector3(x + 0.15, 0.91, -0.2),
    ]);
    add(side < 0 ? 'seatBolsterStitchL' : 'seatBolsterStitchR',
      new TubeGeometry(bolsterCurve, 32, 0.0025, 4, false), materials.stitch, 0, 0, 0).castShadow = false;
  }

  root.add(group);
  root.userData.details = group;
  return group;
}

function addTireDetails(wheel, materials) {
  const tread = new InstancedMesh(new BoxGeometry(0.09, 0.006, 0.032), materials.tread, 48);
  tread.name = 'tireTread';
  tread.castShadow = true;
  tread.receiveShadow = true;
  const dummy = new Object3D();
  let index = 0;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 24; i++) {
      const angle = (i + row * 0.5) * Math.PI * 2 / 24;
      dummy.position.set((row - 0.5) * 0.098, Math.sin(angle) * 0.358, Math.cos(angle) * 0.358);
      dummy.rotation.set(Math.PI / 2 - angle, 0, 0);
      dummy.updateMatrix();
      tread.setMatrixAt(index++, dummy.matrix);
    }
  }
  tread.instanceMatrix.needsUpdate = true;
  wheel.add(tread);

  for (const [x, name] of [[-0.082, 'tireGrooveLeft'], [0, 'tireGrooveCenter'], [0.082, 'tireGrooveRight']]) {
    const groove = new Mesh(new TorusGeometry(0.356, 0.004, 4, 64), materials.tread);
    groove.name = name;
    groove.rotation.y = Math.PI / 2;
    groove.position.x = x;
    groove.castShadow = true;
    groove.receiveShadow = true;
    wheel.add(groove);
  }

  for (const [side, name] of [[-1, 'sidewallRing'], [1, 'sidewallRingInner']]) {
    const ring = new Mesh(new TorusGeometry(0.306, 0.006, 6, 48), materials.sidewall);
    ring.name = name;
    ring.rotation.y = Math.PI / 2;
    ring.position.x = side * 0.134;
    ring.castShadow = true;
    ring.receiveShadow = true;
    wheel.add(ring);
  }
}

export function prepareCarModel(source) {
  const materials = createCarMaterials();
  const body = source.getObjectByName('body');
  const trim = source.getObjectByName('trim');
  const glass = source.getObjectByName('glass');
  const rims = RIM_NAMES.map((name) => source.getObjectByName(name));
  const wheels = WHEEL_NAMES.map((name) => source.getObjectByName(name));
  if (!body || !trim || !glass || rims.some((part) => !part) || wheels.some((part) => !part)) {
    throw new Error('Ferrari model is missing body, trim, glass, rim, or wheel nodes');
  }

  source.updateWorldMatrix(true, true);
  for (const wheel of wheels) source.attach(wheel);
  source.updateWorldMatrix(true, true);

  body.material = materials.body;
  trim.material = materials.trim;
  glass.material = materials.glass;
  for (const rim of rims) rim.material = materials.forged;
  for (const name of ['lights', 'leds']) {
    const part = source.getObjectByName(name);
    if (part) part.material = materials.headlamp;
  }
  for (const name of ['lights_red', 'brakes']) {
    const part = source.getObjectByName(name);
    if (part) part.removeFromParent();
  }
  for (const name of ['leather', 'steering_leather', 'interior_light']) {
    const part = source.getObjectByName(name);
    if (part) part.material = materials.leather;
  }
  for (const name of ['interior_dark', 'carpet', 'plastic_gray']) {
    const part = source.getObjectByName(name);
    if (part) part.material = materials.interior;
  }
  for (const name of ['carbon_fibre_trim', 'carbon fibre', 'steering_carbon']) {
    const part = source.getObjectByName(name);
    if (part) part.material = materials.carbon;
  }
  for (const name of ['chrome', 'yellow_trim', 'blue']) {
    const part = source.getObjectByName(name);
    if (part) part.material = materials.details;
  }
  for (const wheel of wheels) {
    if (wheel.isMesh) wheel.material = materials.rubber;
    wheel.traverse((object) => {
      if (!object.isMesh) return;
      if (/^(tire|wheel)(?:_\d+)?$/.test(object.name)) object.material = materials.rubber;
      else if (/^brake/.test(object.name)) object.material = materials.brake;
      else if (/^(nuts|centre)/.test(object.name)) object.material = materials.details;
    });
    addTireDetails(wheel, materials);
  }

  source.traverse((object) => {
    if (!object.isMesh) return;
    object.castShadow = object !== glass && !object.userData.isGlass;
    object.receiveShadow = object !== glass;
  });

  source.name = 'GrayBlackFerrari';
  source.userData.materials = materials;
  source.userData.wheels = wheels;
  source.userData.rims = rims;
  addObsidianDetails(source, materials);
  addButterflyDoors(source, materials);
  addHeadlights(source);
  return source;
}

export function normalizeCarModel(root, { length = 4.52, rideHeight = 0.08 } = {}) {
  const up = new Vector3(0, 1, 0);
  const point = new Vector3();
  const measureModel = () => {
    const helpers = [root.userData.headlights, root.userData.details].filter(Boolean);
    const visibility = helpers.map((helper) => helper.visible);
    for (const helper of helpers) helper.visible = false;
    const bounds = new Box3().setFromObject(root);
    for (let i = 0; i < helpers.length; i++) helpers[i].visible = visibility[i];
    return bounds;
  };
  const rotateContent = (angle) => {
    const rotation = new Quaternion().setFromAxisAngle(up, angle);
    for (const child of root.children) {
      if (child === root.userData.headlights || child === root.userData.details) continue;
      child.position.applyQuaternion(rotation);
      child.quaternion.premultiply(rotation);
    }
    root.updateMatrixWorld(true);
  };

  root.updateMatrixWorld(true);
  let box = measureModel();
  let size = box.getSize(new Vector3());
  if (size.x > size.z) {
    rotateContent(Math.PI / 2);
    box = measureModel();
    size = box.getSize(new Vector3());
  }

  const frontWheel = root.getObjectByName('wheel_fl');
  if (frontWheel) {
    frontWheel.getWorldPosition(point);
    root.worldToLocal(point);
    if (point.z < 0) rotateContent(Math.PI);
  }

  const scale = length / size.z;
  root.scale.multiplyScalar(scale);
  root.updateMatrixWorld(true);
  box = measureModel();
  const center = box.getCenter(new Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= box.min.y - rideHeight;
  root.updateMatrixWorld(true);
  box = measureModel();
  size = box.getSize(new Vector3());

  let wheelRadius = 0.357;
  let wheelX = 0.835;
  let frontZ = 1.15;
  let rearZ = -1.49;
  if (frontWheel) {
    frontWheel.getWorldPosition(point);
    root.worldToLocal(point);
    wheelX = Math.abs(point.x) * root.scale.x;
    frontZ = point.z * root.scale.z;
    const tire = frontWheel.getObjectByName('tire')
      || frontWheel.children.find((child) => /^tire(?:_\d+)?$/.test(child.name));
    if (tire?.geometry) {
      tire.geometry.computeBoundingBox();
      const bounds = tire.geometry.boundingBox;
      wheelRadius = Math.max(
        Math.abs(bounds.min.y), Math.abs(bounds.max.y),
        Math.abs(bounds.min.z), Math.abs(bounds.max.z),
      ) * root.scale.x;
    }
  }
  const rearWheel = root.getObjectByName('wheel_rl');
  if (rearWheel) {
    rearWheel.getWorldPosition(point);
    root.worldToLocal(point);
    rearZ = point.z * root.scale.z;
  }

  root.userData.modelOffset = root.position.clone();
  root.userData.modelScale = root.scale.clone();
  remapDoorSides(root);
  root.userData.geometry = {
    width: size.x,
    length: size.z,
    height: size.y,
    wheelRadius,
    wheelX,
    frontZ,
    rearZ,
  };
  return root;
}

export async function loadCar(url = assetUrl('models/ferrari.glb')) {
  const draco = new DRACOLoader();
  draco.setDecoderPath(assetUrl('models/draco/gltf/'));
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  try {
    const gltf = await loader.loadAsync(url);
    return normalizeCarModel(prepareCarModel(gltf.scene));
  } finally {
    draco.dispose();
  }
}
