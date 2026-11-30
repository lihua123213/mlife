import {
  BoxGeometry, Color, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, InstancedMesh,
  Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, SphereGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { boxAt, mergeIndexed } from '../../core/geo.js';
import { mulberry } from '../../core/texutil.js';
import { SITE } from '../../site.js';
import { neonGroundHeight } from './neon-terrain.js';

const WALK_W = 2.6;

function standard(color, roughness = 0.72, metalness = 0.08, extra = {}) {
  return new MeshStandardMaterial({ color, roughness, metalness, ...extra });
}

function placed(geometry, x, y, z, yaw = 0, scale = null) {
  if (scale) geometry.scale(scale[0], scale[1], scale[2]);
  if (yaw) geometry.rotateY(yaw);
  geometry.translate(x, y, z);
  return geometry;
}

function localBox(w, h, d, x, y, z, yaw = 0) {
  return placed(new BoxGeometry(w, h, d), x, y, z, yaw);
}

function addMerged(root, name, geometries, material, { cast = true, receive = true } = {}) {
  if (!geometries.length) return null;
  const mesh = new Mesh(mergeIndexed(geometries), material);
  mesh.name = name;
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  root.add(mesh);
  return mesh;
}

function instance(root, name, geometry, material, transforms, colours = null) {
  const mesh = new InstancedMesh(geometry, material, transforms.length);
  mesh.name = name;
  const dummy = new Object3D();
  transforms.forEach((t, index) => {
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.yaw || 0, 0);
    dummy.scale.set(t.scale || 1, t.scaleY || t.scale || 1, t.scale || 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    if (colours) mesh.setColorAt(index, colours[index]);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (colours) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  root.add(mesh);
  return mesh;
}

export function buildNeonProps({ seed = 27031 } = {}) {
  const random = mulberry(seed);
  const root = new Group();
  root.name = 'neonStreetLife';
  root.userData.static = true;
  root.userData.interactive = false;
  const roads = SITE.neon.roads;
  const bounds = SITE.neon.bounds;
  const layout = [];
  const colliders = [];
  const stats = {
    trees: 0, benches: 0, pedestrians: 0, parkedCars: 0,
    busStops: 0, vendingMachines: 0, bollards: 0, skylineBuildings: 0, meshes: 0,
  };
  const record = (type, x, z, yaw = 0, extra = {}) => {
    layout.push({ type, x: +x.toFixed(3), z: +z.toFixed(3), yaw: +yaw.toFixed(3), ...extra });
  };
  const collider = (tag, x, z, halfX, halfZ, height, y0 = neonGroundHeight(x)) => {
    colliders.push({
      x0: x - halfX, x1: x + halfX, z0: z - halfZ, z1: z + halfZ,
      y0, y1: y0 + height, tag,
    });
  };
  const horizontal = (road) => road.x1 - road.x0 > road.z1 - road.z0;
  const edge = (road, side) => horizontal(road)
    ? (side < 0 ? road.z0 : road.z1)
    : (side < 0 ? road.x0 : road.x1);
  const point = (road, along, side, offset) => horizontal(road)
    ? { x: along, z: edge(road, side) + side * offset }
    : { x: edge(road, side) + side * offset, z: along };
  const clear = (road, x, z, margin = 5) => roads.every((other) => {
    if (other === road) return true;
    return x < other.x0 - margin || x > other.x1 + margin
      || z < other.z0 - margin || z > other.z1 + margin;
  });
  const inBounds = (x, z, m = 1) => x > bounds.x0 + m && x < bounds.x1 - m
    && z > bounds.z0 + m && z < bounds.z1 - m;

  const trunkParts = [];
  const leafParts = [];
  const planterParts = [];
  for (const road of roads) {
    const from = horizontal(road) ? road.x0 : road.z0;
    const to = horizontal(road) ? road.x1 : road.z1;
    let index = 0;
    for (let a = from + 14; a < to - 14; a += 24) {
      const side = index % 2 ? 1 : -1;
      const { x, z } = point(road, a, side, WALK_W * 0.58);
      if (!inBounds(x, z, 2) || !clear(road, x, z, 7)) continue;
      const y = neonGroundHeight(x);
      const h = 1.9 + random() * 0.8;
      trunkParts.push(placed(new CylinderGeometry(0.11, 0.17, h, 7), x, y + h / 2, z));
      leafParts.push(placed(new IcosahedronGeometry(1.05 + random() * 0.25, 1),
        x, y + h + 0.55, z, random() * Math.PI, [1.05, 1.35, 1.05]));
      planterParts.push(boxAt(1.15, 0.42, 1.15, x, y + 0.21, z, { metres: 1 }));
      collider('neonTree', x, z, 0.34, 0.34, h + 1.1);
      record('tree', x, z);
      stats.trees++;
      index++;
    }
  }
  addMerged(root, 'neonTreeTrunks', trunkParts, standard(0x3a2a23, 0.95));
  addMerged(root, 'neonTreeCrowns', leafParts, standard(0x315448, 0.92, 0, { flatShading: true }));
  addMerged(root, 'neonTreePlanters', planterParts, standard(0x555b61, 0.9));

  const woodParts = [];
  const metalParts = [];
  for (const road of roads) {
    const from = horizontal(road) ? road.x0 : road.z0;
    const to = horizontal(road) ? road.x1 : road.z1;
    let index = 0;
    for (let a = from + 18; a < to - 18; a += 38) {
      const side = index % 2 ? -1 : 1;
      const { x, z } = point(road, a, side, WALK_W * 0.52);
      if (!inBounds(x, z, 2) || !clear(road, x, z, 6)) continue;
      const y = neonGroundHeight(x);
      const yaw = horizontal(road) ? 0 : Math.PI / 2;
      woodParts.push(localBox(1.65, 0.12, 0.46, x, y + 0.56, z, yaw));
      woodParts.push(localBox(1.65, 0.52, 0.10,
        x + Math.sin(yaw) * 0.24, y + 0.88, z + Math.cos(yaw) * 0.24, yaw));
      metalParts.push(localBox(0.10, 0.52, 0.42,
        x - Math.cos(yaw) * 0.62, y + 0.26, z + Math.sin(yaw) * 0.62, yaw));
      metalParts.push(localBox(0.10, 0.52, 0.42,
        x + Math.cos(yaw) * 0.62, y + 0.26, z - Math.sin(yaw) * 0.62, yaw));
      collider('neonBench', x, z, horizontal(road) ? 0.95 : 0.38, horizontal(road) ? 0.38 : 0.95, 1.15);
      record('bench', x, z, yaw);
      stats.benches++;
      index++;
    }
  }
  addMerged(root, 'neonBenchWood', woodParts, standard(0x5a3d2b, 0.78));
  addMerged(root, 'neonBenchFrames', metalParts, standard(0x242a30, 0.5, 0.65));

  const bollardTransforms = [];
  for (const road of roads) {
    const from = horizontal(road) ? road.x0 : road.z0;
    const to = horizontal(road) ? road.x1 : road.z1;
    const step = road.name === 'ramp' ? 13 : 30;
    for (let a = from + 8; a < to - 8; a += step) {
      for (const side of [-1, 1]) {
        const { x, z } = point(road, a, side, 0.72);
        if (!inBounds(x, z, 1) || !clear(road, x, z, 5)) continue;
        const y = neonGroundHeight(x);
        bollardTransforms.push({ x, y: y + 0.46, z });
        collider('neonBollard', x, z, 0.13, 0.13, 0.92);
        record('bollard', x, z);
        stats.bollards++;
      }
    }
  }
  instance(root, 'neonBollards', new CylinderGeometry(0.09, 0.12, 0.92, 8),
    standard(0x69727b, 0.48, 0.7), bollardTransforms);

  const vendingBody = [];
  const vendingGlow = [];
  const vendingSpots = [
    [104, -0.9, Math.PI / 2], [126, 19.2, -Math.PI / 2],
    [218, 19.1, Math.PI], [404, -0.9, 0],
    [202, -74, Math.PI / 2], [476, -180, -Math.PI / 2],
  ];
  vendingSpots.forEach(([x, z, yaw], index) => {
    const y = neonGroundHeight(x);
    vendingBody.push(placed(new RoundedBoxGeometry(0.98, 1.82, 0.72, 2, 0.06), x, y + 0.91, z, yaw));
    const fx = x + Math.sin(yaw) * 0.37;
    const fz = z + Math.cos(yaw) * 0.37;
    vendingGlow.push(placed(new BoxGeometry(0.74, 1.22, 0.025), fx, y + 1.02, fz, yaw));
    collider('neonVending', x, z, 0.58, 0.46, 1.9);
    record('vending', x, z, yaw, { accent: index % 2 });
    stats.vendingMachines++;
  });
  addMerged(root, 'neonVendingBodies', vendingBody, standard(0x202832, 0.42, 0.5));
  addMerged(root, 'neonVendingGlow', vendingGlow,
    standard(0x74dbe8, 0.32, 0.1, { emissive: 0x36b9cf, emissiveIntensity: 2.2 }), { cast: false });

  const shelterFrames = [];
  const shelterGlass = [];
  const shelterRoofs = [];
  for (const x of [268, 430]) {
    const z = SITE.neon.roads.find((road) => road.name === 'main').z1 + 1.55;
    const y = neonGroundHeight(x);
    shelterRoofs.push(boxAt(3.4, 0.16, 1.5, x, y + 2.45, z, { metres: 1 }));
    shelterGlass.push(boxAt(3.0, 1.75, 0.05, x, y + 1.42, z + 0.58, { metres: 1 }));
    for (const dx of [-1.45, 1.45]) {
      for (const dz of [-0.52, 0.52]) {
        shelterFrames.push(boxAt(0.09, 2.35, 0.09, x + dx, y + 1.18, z + dz, { metres: 1 }));
      }
    }
    shelterFrames.push(localBox(1.8, 0.12, 0.42, x, y + 0.56, z));
    shelterFrames.push(boxAt(0.09, 2.8, 0.09, x + 2.0, y + 1.4, z - 0.2, { metres: 1 }));
    collider('neonBusShelter', x, z + 0.58, 1.6, 0.16, 2.4);
    collider('neonBusSign', x + 2.0, z - 0.2, 0.16, 0.16, 2.8);
    record('busStop', x, z);
    stats.busStops++;
  }
  addMerged(root, 'neonBusShelterFrames', shelterFrames, standard(0x343d46, 0.5, 0.65));
  addMerged(root, 'neonBusShelterGlass', shelterGlass,
    standard(0x6d8b9b, 0.16, 0.25, { transparent: true, opacity: 0.32, depthWrite: false }), { cast: false });
  addMerged(root, 'neonBusShelterRoofs', shelterRoofs, standard(0x1c242c, 0.6, 0.45));

  const carBodies = [[], [], []];
  const carGlass = [];
  const carTires = [];
  const carLamps = [];
  const parkingPads = [];
  const carColors = [0x111820, 0x5b646d, 0x351a22];
  const carMaterials = carColors.map((color) => new MeshPhysicalMaterial({
    color, metalness: 0.72, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08,
  }));
  const carGlassMat = new MeshPhysicalMaterial({
    color: 0x101c28, metalness: 0.25, roughness: 0.08, clearcoat: 1,
    transparent: true, opacity: 0.72, depthWrite: false,
  });
  const tireMat = standard(0x07090b, 0.9);
  const lampMat = standard(0x9fc8dc, 0.2, 0.1, { emissive: 0x6fa9c7, emissiveIntensity: 1.4 });
  const tailMat = standard(0x6e0708, 0.25, 0.1, { emissive: 0xff1b12, emissiveIntensity: 1.1 });
  const parkedSpots = [];
  for (let i = 0; i < 5; i++) {
    parkedSpots.push([108 + i * 15, -1.1]);
    parkedSpots.push([108 + i * 15, 19.7]);
  }
  parkedSpots.forEach(([x, z], index) => {
    const y = neonGroundHeight(x);
    const yaw = Math.PI / 2;
    const bodyIndex = index % carBodies.length;
    carBodies[bodyIndex].push(placed(new RoundedBoxGeometry(1.82, 0.52, 4.15, 2, 0.16), x, y + 0.56, z, yaw));
    carGlass.push(placed(new RoundedBoxGeometry(1.52, 0.48, 1.95, 2, 0.14), x, y + 0.98, z - 0.12, yaw));
    for (const side of [-1, 1]) {
      for (const axle of [-1.32, 1.32]) {
        const wx = x + Math.cos(yaw) * side * 0.88 + Math.sin(yaw) * axle;
        const wz = z - Math.sin(yaw) * side * 0.88 + Math.cos(yaw) * axle;
        carTires.push(placed(new CylinderGeometry(0.33, 0.33, 0.22, 12).rotateZ(Math.PI / 2),
          wx, y + 0.34, wz, yaw));
      }
    }
    for (const side of [-1, 1]) {
      const lx = x + Math.cos(yaw) * side * 0.58 + Math.sin(yaw) * 2.08;
      const lz = z - Math.sin(yaw) * side * 0.58 + Math.cos(yaw) * 2.08;
      carLamps.push(placed(new BoxGeometry(0.42, 0.12, 0.035), lx, y + 0.63, lz, yaw));
      const tx = x + Math.cos(yaw) * side * 0.58 - Math.sin(yaw) * 2.08;
      const tz = z - Math.sin(yaw) * side * 0.58 - Math.cos(yaw) * 2.08;
      carLamps.push(placed(new BoxGeometry(0.42, 0.10, 0.035), tx, y + 0.66, tz, yaw));
    }
    parkingPads.push(boxAt(5.0, 0.035, 2.5, x, y + 0.018, z, { metres: 1 }));
    collider('neonParkedCar', x, z, 2.18, 1.18, 1.35);
    record('parkedCar', x, z, yaw, { colour: bodyIndex });
    stats.parkedCars++;
  });
  carBodies.forEach((parts, index) => addMerged(root, `neonParkedCarBodies_${index}`, parts, carMaterials[index]));
  addMerged(root, 'neonParkedCarGlass', carGlass, carGlassMat, { cast: false });
  addMerged(root, 'neonParkedCarTires', carTires, tireMat);
  addMerged(root, 'neonParkedCarPads', parkingPads, standard(0x202731, 0.92), { cast: false });
  const frontLamps = carLamps.filter((_, index) => index % 4 < 2);
  const tailLamps = carLamps.filter((_, index) => index % 4 >= 2);
  addMerged(root, 'neonParkedHeadlamps', frontLamps, lampMat, { cast: false });
  addMerged(root, 'neonParkedTaillamps', tailLamps, tailMat, { cast: false });

  const people = [];
  const peopleColours = [];
  const umbrellas = [];
  const umbrellaColours = [];
  const shafts = [];
  for (const road of roads) {
    const from = horizontal(road) ? road.x0 : road.z0;
    const to = horizontal(road) ? road.x1 : road.z1;
    let index = 0;
    for (let a = from + 10; a < to - 10; a += 17) {
      const side = index % 3 ? 1 : -1;
      const { x, z } = point(road, a, side, 1.15 + random() * 0.65);
      if (!inBounds(x, z, 1.5) || !clear(road, x, z, 5)) continue;
      const y = neonGroundHeight(x);
      const yaw = random() * Math.PI * 2;
      const scale = 0.92 + random() * 0.16;
      people.push({ x, y, z, yaw, scale });
      peopleColours.push(new Color().setHSL(random(), 0.18, 0.12 + random() * 0.12));
      umbrellas.push({ x, y: y + 1.72 * scale, z, yaw, scale });
      umbrellaColours.push(new Color().setHSL(random(), 0.45, 0.22 + random() * 0.16));
      shafts.push({ x, y: y + 1.28 * scale, z, yaw, scale });
      record('pedestrian', x, z, yaw);
      stats.pedestrians++;
      index++;
    }
  }
  const bodyMat = standard(0xffffff, 0.88, 0, { color: 0xffffff });
  const umbrellaMat = standard(0xffffff, 0.72, 0, { color: 0xffffff, side: 2 });
  instance(root, 'neonPedestrianBodies', new CylinderGeometry(0.15, 0.23, 0.88, 7).translate(0, 0.74, 0),
    bodyMat, people, peopleColours);
  instance(root, 'neonPedestrianHeads', new SphereGeometry(0.14, 8, 6).translate(0, 1.34, 0),
    standard(0xb98c72, 0.86), people);
  instance(root, 'neonUmbrellaCanopies', new ConeGeometry(0.62, 0.25, 10).translate(0, 1.73, 0),
    umbrellaMat, umbrellas, umbrellaColours);
  instance(root, 'neonUmbrellaShafts', new CylinderGeometry(0.014, 0.014, 0.92, 5).translate(0, 1.28, 0),
    standard(0x77818a, 0.45, 0.7), shafts);

  const skyline = [];
  const skylineLights = [];
  for (let i = 0; i < 26; i++) {
    const side = i % 2;
    const x = side ? bounds.x1 + 28 + random() * 130 : bounds.x0 + 40 + random() * (bounds.x1 - bounds.x0 - 80);
    const z = side ? bounds.z0 + 20 + random() * (bounds.z1 - bounds.z0 - 40) : bounds.z0 - 28 - random() * 90;
    const w = 12 + random() * 20;
    const d = 12 + random() * 22;
    const h = 26 + random() * 48;
    skyline.push(boxAt(w, h, d, x, h / 2, z, { metres: 2 }));
    for (let k = 0; k < 3; k++) {
      skylineLights.push(boxAt(w * (0.35 + random() * 0.35), 0.45, 0.08,
        x + (random() - 0.5) * w * 0.3, 8 + k * 7 + random() * 3, z + d / 2 + 0.05, { metres: 1 }));
    }
    stats.skylineBuildings++;
  }
  addMerged(root, 'neonDistantSkyline', skyline, standard(0x111a26, 0.94), { cast: false, receive: false });
  addMerged(root, 'neonDistantWindows', skylineLights,
    new MeshBasicMaterial({ color: 0xc7a86b, toneMapped: false }), { cast: false, receive: false });

  const objects = [];
  root.traverse((object) => { if (object.isMesh) objects.push(object); });
  stats.meshes = objects.length;
  return { root, colliders, layout, stats };
}
