import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import {
  Box3, BoxGeometry, DataTexture, Group, InstancedMesh, Mesh, PlaneGeometry,
  PointLight, Vector3,
} from 'three';
import { SITE } from '../../site.js';
import { neonGroundHeight } from './neon-terrain.js';

// Vite supplies import.meta.env in the browser; these geometry tests run in Node.
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith('/src/core/assets.js')) return result;
    const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString();
    return { ...result, source: source.replace('import.meta.env.BASE_URL', "'/'") };
  },
});
const { createNeonDistrict } = await import('./neon-district.js');

function texture() {
  return new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
}

function sets() {
  const set = () => ({ diffuse: texture(), normal: texture(), arm: texture() });
  return { asphalt: set(), sidewalk: set(), metal: set(), grate: set() };
}

const ALL_ROADS = SITE.neon.roads;
const LOOP_ROADS = ALL_ROADS.filter((road) => road.name !== 'ramp');
const RAMP = SITE.neon.ramp;

function meshes(root) {
  const found = [];
  root.traverse((object) => {
    if (object.isMesh) found.push(object);
  });
  return found;
}

function geometryBounds(object) {
  object.geometry.computeBoundingBox();
  return object.geometry.boundingBox;
}

const district = createNeonDistrict({ sets: sets() });

test('the district exposes the map descriptor and exact driving spawn and bounds', () => {
  assert.equal(district.id, 'neon');
  assert.equal(district.name, '霓虹街区');
  assert.ok(district.root instanceof Group);
  assert.equal(district.root.name, 'neonDistrict');
  assert.deepEqual(district.physics.spawn, {
    x: 104, y: 0.62 + neonGroundHeight(104), z: 9.25, yaw: Math.PI / 2,
  });
  assert.deepEqual(district.bounds, { x0: 96, x1: 520, z0: -220, z1: 220 });
  assert.equal(district.physics.includeFixtures, false);
  assert.ok(Array.isArray(district.physics.colliders));
  assert.equal(typeof district.physics.groundHeight, 'function');
  assert.equal(district.physics.groundHeight(150), 4.8);
  assert.equal(district.physics.groundHeight(300), SITE.neon.height);
  assert.ok(Array.isArray(district.reflectionExclusions));
});

test('the site config defines one climbing entry road and four rectangular loop roads', () => {
  assert.deepEqual(ALL_ROADS.map((road) => road.name), ['ramp', 'main', 'east', 'top', 'west']);
  assert.deepEqual(RAMP, { x0: 96, x1: 186, z0: 1.25, z1: 17.25, height: 8 });
  assert.ok(LOOP_ROADS.every((road) => road.y === SITE.neon.height));
  assert.deepEqual(SITE.neon.bounds, { x0: 96, x1: 520, z0: -220, z1: 220 });
});

test('the loop has four adjacent corners and no crossing roads beyond the tunnel entry', () => {
  const intersections = [];
  for (let i = 0; i < LOOP_ROADS.length; i++) {
    for (let j = i + 1; j < LOOP_ROADS.length; j++) {
      const a = LOOP_ROADS[i];
      const b = LOOP_ROADS[j];
      const x0 = Math.max(a.x0, b.x0);
      const x1 = Math.min(a.x1, b.x1);
      const z0 = Math.max(a.z0, b.z0);
      const z1 = Math.min(a.z1, b.z1);
      if (x0 < x1 && z0 < z1) intersections.push({ roads: [a.name, b.name], x0, x1, z0, z1 });
    }
  }
  const expectedCorners = [
    { roads: ['main', 'east'], x0: 484, x1: 500, z0: 1.25, z1: 17.25 },
    { roads: ['east', 'top'], x0: 484, x1: 500, z0: -212, z1: -196 },
    { roads: ['top', 'west'], x0: 194, x1: 210, z0: -212, z1: -196 },
    { roads: ['west', 'main'], x0: 194, x1: 210, z0: 1.25, z1: 17.25 },
  ];
  assert.equal(intersections.length, 4);
  for (const expected of expectedCorners) {
    assert.ok(intersections.some((corner) => (
      corner.x0 === expected.x0 && corner.x1 === expected.x1
      && corner.z0 === expected.z0 && corner.z1 === expected.z1
      && corner.roads.slice().sort().join('/') === expected.roads.slice().sort().join('/')
    )), `missing loop corner ${expected.roads.join('/')}`);
  }

  const route = district.root.userData.route;
  assert.equal(route.oneWay, true);
  assert.deepEqual(route.loopRoads, ['main', 'east', 'top', 'west']);
  assert.equal(route.corners.length, 4);
  for (const expected of expectedCorners) {
    assert.ok(route.corners.some((corner) => (
      corner.x0 === expected.x0 && corner.x1 === expected.x1
      && corner.z0 === expected.z0 && corner.z1 === expected.z1
      && corner.roads.slice().sort().join('/') === expected.roads.slice().sort().join('/')
    )), `route is missing loop corner ${expected.roads.join('/')}`);
  }
  assert.deepEqual(route.entry, {
    road: 'ramp', x: 96, z: 9.25, heading: { x: 1, z: 0 }, returnDirection: { x: -1, z: 0 },
  });
});

test('every configured road has a subdivided, displaced, metric-UV wet asphalt mesh', () => {
  const asphalt = sets().asphalt;
  const map = createNeonDistrict({ sets: { ...sets(), asphalt } });
  const surface = map.root.getObjectByName('neonRoadSurface');
  assert.ok(surface instanceof Group);
  const roads = meshes(surface).filter((mesh) => mesh.userData.roadName);
  assert.deepEqual([...new Set(roads.map((mesh) => mesh.userData.roadName))].sort(),
    ['east', 'main', 'ramp', 'top', 'west']);

  for (const road of ALL_ROADS) {
    const patches = roads.filter((mesh) => mesh.userData.roadName === road.name);
    assert.ok(patches.length > 0, `${road.name} is missing`);
    for (const patch of patches) {
      assert.ok(patch instanceof Mesh);
      assert.ok(patch.geometry instanceof PlaneGeometry);
      assert.equal(patch.receiveShadow, true);
      assert.equal(patch.material.defines.WETGROUND, 1);
      assert.equal(patch.material.map, asphalt.diffuse);
      assert.equal(patch.material.normalMap, asphalt.normal);
      assert.equal(patch.material.roughnessMap, asphalt.arm);
      assert.ok(patch.geometry.attributes.position.count > 4, `${road.name} must be subdivided`);
      assert.ok(patch.geometry.attributes.uv.count > 4);
      const ys = [...patch.geometry.attributes.position.array].filter((_, i) => i % 3 === 1);
      assert.ok(Math.max(...ys) - Math.min(...ys) > 0.001, `${road.name} must not be a flat rectangle`);
      if (road.name === 'ramp') {
        assert.ok(Math.max(...ys) - Math.min(...ys) > 7, 'the entry ramp must climb the full plateau');
      } else {
        assert.ok(Math.min(...ys) > SITE.neon.height - 0.05 && Math.max(...ys) < SITE.neon.height + 0.05,
          `${road.name} must sit on the eight-metre plateau`);
      }
    }
  }
  assert.ok(map.root.getObjectByName('neonGroundBase') instanceof Mesh,
    'the district needs dark wet ground between the roads');
});

test('each loop road has real painted arrows pointing in its one-way travel direction', () => {
  const directions = {
    main: { x: 1, z: 0 }, east: { x: 0, z: -1 },
    top: { x: -1, z: 0 }, west: { x: 0, z: 1 },
  };
  for (const [name, direction] of Object.entries(directions)) {
    const arrows = district.root.getObjectByName(`neonOneWayArrows_${name}`);
    assert.ok(arrows instanceof Mesh, `${name} has no directional arrows`);
    assert.deepEqual(arrows.userData.direction, direction);
    assert.ok(arrows.userData.marks.length >= 2, `${name} needs repeated direction cues`);
    const position = arrows.geometry.attributes.position;
    for (const mark of arrows.userData.marks) {
      const centre = { x: 0, z: 0 };
      let forwardMin = Infinity;
      let forwardMax = -Infinity;
      for (let i = mark.vertexStart; i < mark.vertexStart + mark.vertexCount; i++) {
        const dx = position.getX(i) - mark.x;
        const dz = position.getZ(i) - mark.z;
        centre.x += position.getX(i);
        centre.z += position.getZ(i);
        const forward = dx * direction.x + dz * direction.z;
        forwardMin = Math.min(forwardMin, forward);
        forwardMax = Math.max(forwardMax, forward);
      }
      centre.x /= mark.vertexCount;
      centre.z /= mark.vertexCount;
      assert.ok(Math.hypot(centre.x - mark.x, centre.z - mark.z) < 0.01,
        `${name} arrow metadata does not match its painted geometry`);
      assert.ok(forwardMax > 1.5 && forwardMin < -1.5,
        `${name} arrow does not point along ${JSON.stringify(direction)}`);
    }
  }
});

test('every road arrow and entry-merge triangle faces upward', () => {
  const names = [
    'neonOneWayArrows_ramp', 'neonOneWayArrows_main', 'neonOneWayArrows_east', 'neonOneWayArrows_top',
    'neonOneWayArrows_west', 'neonEntryMerge',
  ];
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const ab = new Vector3();
  const ac = new Vector3();
  for (const name of names) {
    const geometry = district.root.getObjectByName(name).geometry;
    const position = geometry.attributes.position;
    const index = geometry.index;
    const triangleCount = (index ? index.count : position.count) / 3;
    assert.ok(triangleCount > 0, `${name} has no painted triangles`);
    for (let triangle = 0; triangle < triangleCount; triangle++) {
      const offset = triangle * 3;
      const ia = index ? index.getX(offset) : offset;
      const ib = index ? index.getX(offset + 1) : offset + 1;
      const ic = index ? index.getX(offset + 2) : offset + 2;
      a.fromBufferAttribute(position, ia);
      b.fromBufferAttribute(position, ib);
      c.fromBufferAttribute(position, ic);
      const normalY = ab.subVectors(b, a).cross(ac.subVectors(c, a)).y;
      assert.ok(normalY > 0, `${name} triangle ${triangle} faces downward (normalY=${normalY})`);
    }
  }
});

test('entry signage offers the loop and an open U-turn route back toward the tunnel', () => {
  const loop = district.root.getObjectByName('neonEntrySign_LOOP');
  const back = district.root.getObjectByName('neonEntrySign_RETURN');
  assert.ok(loop instanceof Mesh && back instanceof Mesh);
  assert.equal(loop.userData.text, 'LOOP →');
  assert.equal(back.userData.text, 'RETURN ←');
  assert.deepEqual(loop.userData.facing, { x: -1, z: 0 });
  assert.deepEqual(back.userData.facing, { x: 1, z: 0 });
  assert.ok(loop.position.x > 190 && back.position.x < 190, 'signs must bracket the plateau decision');
  assert.ok(district.root.getObjectByName('neonEntrySignBoard_LOOP') instanceof Mesh);
  assert.ok(district.root.getObjectByName('neonEntrySignBoard_RETURN') instanceof Mesh);
  for (const name of ['neonEntrySignBoard_LOOP', 'neonEntrySignBoard_RETURN']) {
    const bounds = new Box3().setFromObject(district.root.getObjectByName(name));
    for (const building of district.physics.colliders.filter((c) => c.tag === 'neonBuilding')) {
      const overlaps = bounds.min.x < building.x1 && bounds.max.x > building.x0
        && bounds.min.z < building.z1 && bounds.max.z > building.z0
        && bounds.min.y < building.y1;
      assert.equal(overlaps, false, `${name} clips a building facade`);
    }
  }
  assert.equal(district.root.userData.route.entry.returnDirection.x, -1);
  assert.equal(district.physics.colliders.some((c) => (
    !c.driveable && c.x0 <= 96 && c.x1 >= 96 && c.z0 < 9.25 && c.z1 > 9.25
  )), false, 'the return path to the tunnel must stay open');
});

test('the entry has one merge treatment and no junction crosswalk grid', () => {
  const root = district.root;
  assert.equal(root.getObjectByName('neonCrosswalks'), undefined);
  assert.equal(root.getObjectByName('neonStopLines'), undefined);
  const merge = root.getObjectByName('neonEntryMerge');
  assert.ok(merge instanceof Mesh);
  assert.equal(merge.userData.treatment, 'single-entry-merge');
  assert.equal(merge.userData.marks.length, 1);
  assert.deepEqual(merge.userData.direction, { x: 1, z: 0 });
});

test('one-way roads keep edge lines and arrows without opposing centerline dashes', () => {
  assert.equal(district.root.getObjectByName('neonLaneDashes') === undefined, true,
    'centerline dashes imply opposing traffic on a one-way loop');
  const edges = district.root.getObjectByName('neonEdgeLines');
  assert.ok(edges instanceof Mesh && edges.geometry.attributes.position.count > 100);
  for (const name of ['main', 'east', 'top', 'west']) {
    assert.ok(district.root.getObjectByName(`neonOneWayArrows_${name}`) instanceof Mesh);
  }
});

test('street detail has real geometry for markings, crossings, drains, covers, kerbs, rails, and lamps', () => {
  const root = district.root;
  for (const name of [
    'neonEdgeLines', 'neonEntryMerge',
    'neonDrainInlays', 'neonDrainGrates', 'neonManholeLids', 'neonManholeRims',
    'neonRepairPatches', 'neonSidewalks', 'neonCurbFaces', 'neonGuardrailBeams',
    'neonGuardrailPosts', 'neonRampBarrierBeams', 'neonRampBarrierPosts',
    'neonLampPoles', 'neonLampArms', 'neonLampHeads',
    'neonLampDiffusers', 'neonEdgeHousings', 'neonCyanStrips', 'neonMagentaStrips',
  ]) {
    const object = root.getObjectByName(name);
    assert.ok(object instanceof Mesh || object instanceof InstancedMesh, `${name} must have geometry`);
    assert.ok(object.geometry.attributes.position.count > 0);
  }
  const poles = root.getObjectByName('neonLampPoles');
  assert.ok(poles.geometry.attributes.position.count > 100, 'lamp poles must be tapered 3D solids');
  const rails = root.getObjectByName('neonGuardrailBeams');
  assert.ok(rails.geometry.attributes.position.count > 100, 'guardrails must have posts and beams');
  const lamps = root.getObjectByName('neonLampDiffusers');
  assert.ok(lamps.material.emissiveIntensity > 0);
  assert.notEqual(lamps.material.emissive.getHex(), 0);

  const lights = [];
  root.traverse((object) => {
    if (object instanceof PointLight) lights.push(object);
  });
  assert.ok(lights.length > 0 && lights.length <= 12, 'street and facade accents must stay locally bounded');
  for (const light of lights) {
    assert.equal(light.castShadow, false);
    assert.ok(light.intensity > 0);
    assert.ok(light.position.y > neonGroundHeight(light.position.x) + 2
      && light.position.y < neonGroundHeight(light.position.x) + 8.5);
  }
});

test('generated guardrail posts stay on a loop-road sidewalk, never in the carriageway', () => {
  const positions = district.root.getObjectByName('neonGuardrailPosts').geometry.attributes.position;
  let checked = 0;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    const onSidewalk = LOOP_ROADS.some((road) => {
      const horizontal = road.x1 - road.x0 > road.z1 - road.z0;
      if (horizontal) {
        return x >= road.x0 && x <= road.x1
          && ((z >= road.z0 - 2.6 && z <= road.z0) || (z >= road.z1 && z <= road.z1 + 2.6));
      }
      return z >= road.z0 && z <= road.z1
        && ((x >= road.x0 - 2.6 && x <= road.x0) || (x >= road.x1 && x <= road.x1 + 2.6));
    });
    assert.ok(onSidewalk, `guardrail post vertex ${x},${z} is not beside a loop road`);
    checked++;
  }
  assert.ok(checked > 100, 'the loop guardrail runs must have real post geometry');
});

test('street lamps are generated beside the loop and entry instead of the removed grid', () => {
  const lamps = district.root.getObjectByName('neonLampPoles');
  assert.ok(Array.isArray(lamps.userData.stations) && lamps.userData.stations.length >= 16);
  const main = LOOP_ROADS[0];
  for (const station of lamps.userData.stations) {
    const { x, z, roadName } = station;
    assert.ok(ALL_ROADS.some((road) => road.name === roadName));
    assert.ok(x >= 96 && x <= 520 && z >= -220 && z <= 220);
    assert.equal(x >= main.x0 && x <= main.x1 && z >= main.z0 && z <= main.z1, false,
      'lamp poles must not stand in the main carriageway');
  }
  assert.ok(lamps.userData.stations.some((station) => station.entry));
});

test('collision includes building footprints while outer walls and the tunnel portal stay open', () => {
  const { colliders } = district.physics;
  const b = district.bounds;
  const boundary = colliders.filter((collider) => /^neonBoundary/.test(collider.tag));
  const buildings = colliders.filter((collider) => collider.tag === 'neonBuilding');
  assert.equal(boundary.length, 5, 'four outer sides, with the west side split around the tunnel');
  assert.ok(buildings.length >= 24, 'the lazy district must include its static architecture');
  for (const collider of boundary) {
    assert.ok(collider.y1 >= 6, 'outer walls must be too tall to jump or tunnel through');
    assert.ok(
      collider.x1 <= b.x0 + 1.2 || collider.x0 >= b.x1 - 1.2
      || collider.z1 <= b.z0 + 1.2 || collider.z0 >= b.z1 - 1.2,
      'no boundary collider may sit inside the district or across a road intersection',
    );
  }
  const safety = colliders.find((collider) => collider.tag === 'neonPlateauSafety');
  assert.ok(safety, 'the plateau needs a continuous safety floor');
  assert.ok(safety.x0 <= 510 && safety.x1 >= 510 && safety.z0 <= 20 && safety.z1 >= 20,
    'the former road-to-wall fall gap must be covered');
  assert.ok(colliders.filter((collider) => collider.tag === 'neonRampBarrier').length >= 30,
    'both ramp sides need fixed barrier colliders');
  for (const [x, z] of [[104, 9.25], [200, 9.25], [490, 9.25], [492, -60], [230, -204], [202, -60], [202, 9.25], [492, -204]]) {
    assert.equal(colliders.some((c) => !c.driveable && c.x0 <= x && c.x1 >= x && c.z0 <= z && c.z1 >= z), false,
      `road point ${x},${z} must remain open`);
  }
  assert.equal(colliders.some((c) => !c.driveable && c.x0 <= 96 && c.x1 >= 96 && c.z0 < 9.25 && c.z1 > 9.25), false,
    'the west tunnel portal must remain drivable');
});

test('visible curbs, lamp poles, guardrails, and entry signposts have matching static colliders', () => {
  const furniture = [
    ['neonCurbFaces', 'neonCurb'],
    ['neonLampPoles', 'neonLampPole'],
    ['neonGuardrailBeams', 'neonGuardrail'],
    ['neonGuardrailPosts', 'neonGuardrail'],
    ['neonRampBarrierBeams', 'neonRampBarrier'],
    ['neonRampBarrierPosts', 'neonRampBarrier'],
    ['neonEntrySignPosts', 'neonEntrySignpost'],
  ];
  const point = new Vector3();
  for (const [name, tag] of furniture) {
    const mesh = district.root.getObjectByName(name);
    assert.ok(mesh instanceof Mesh, `${name} is missing visible geometry`);
    const colliders = district.physics.colliders.filter((collider) => collider.tag === tag);
    assert.ok(colliders.length > 0, `${name} has no ${tag} collider`);
    const position = mesh.geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      assert.ok(colliders.some((collider) => (
        point.x >= collider.x0 - 1e-4 && point.x <= collider.x1 + 1e-4
        && point.y >= collider.y0 - 1e-4 && point.y <= collider.y1 + 1e-4
        && point.z >= collider.z0 - 1e-4 && point.z <= collider.z1 + 1e-4
      )), `${name} vertex ${i} at ${point.toArray()} can be driven through`);
    }
  }
});

test('furniture colliders leave every carriageway centerline and loop intersection open', () => {
  const { colliders } = district.physics;
  for (const road of ALL_ROADS) {
    const horizontal = road.x1 - road.x0 > road.z1 - road.z0;
    for (let step = 0; step <= 64; step++) {
      const t = step / 64;
      const x = horizontal ? road.x0 + (road.x1 - road.x0) * t : (road.x0 + road.x1) / 2;
      const z = horizontal ? (road.z0 + road.z1) / 2 : road.z0 + (road.z1 - road.z0) * t;
      assert.equal(colliders.some((c) => !c.driveable && c.x0 <= x && c.x1 >= x && c.z0 <= z && c.z1 >= z), false,
        `${road.name} centerline is blocked at ${x},${z}`);
    }
  }
  for (const corner of district.root.userData.route.corners) {
    const x = (corner.x0 + corner.x1) / 2;
    const z = (corner.z0 + corner.z1) / 2;
    assert.equal(colliders.some((c) => !c.driveable && c.x0 <= x && c.x1 >= x && c.z0 <= z && c.z1 >= z), false,
      `loop intersection ${corner.roads.join('/')} is blocked at ${x},${z}`);
  }
});

test('neonBoundaryWalls renders only the five boundary colliders, never building footprints', () => {
  const walls = district.root.getObjectByName('neonBoundaryWalls');
  assert.ok(walls instanceof Mesh);
  const boundary = district.physics.colliders.filter((collider) => /^neonBoundary/.test(collider.tag));
  assert.equal(boundary.length, 5);
  const position = walls.geometry.attributes.position;
  assert.equal(position.count, boundary.length * 24, 'only five box walls may be rendered');

  const bounds = geometryBounds(walls);
  assert.ok(Math.abs(bounds.min.x - 96) < 1e-6 && Math.abs(bounds.max.x - 520) < 1e-6);
  assert.ok(Math.abs(bounds.min.z + 220) < 1e-6 && Math.abs(bounds.max.z - 220) < 1e-6);
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    assert.ok(boundary.some((collider) => (
      point.x >= collider.x0 - 1e-6 && point.x <= collider.x1 + 1e-6
      && point.y >= collider.y0 - 1e-6 && point.y <= collider.y1 + 1e-6
      && point.z >= collider.z0 - 1e-6 && point.z <= collider.z1 + 1e-6
    )), `wall vertex ${i} belongs to a building or empty space at ${point.toArray()}`);
  }
});

test('the generated building group is attached without changing spawn or outer bounds', () => {
  const buildings = district.root.getObjectByName('neonBuildings');
  assert.ok(buildings instanceof Group);
  assert.equal(buildings.userData.static, true);
  assert.equal(buildings.userData.interactive, false);
  assert.equal(district.physics.colliders.filter((c) => c.tag === 'neonBuilding').length,
    buildings.userData.layout.length);
  assert.deepEqual(district.physics.spawn, {
    x: 104, y: 0.62 + neonGroundHeight(104), z: 9.25, yaw: Math.PI / 2,
  });
  assert.deepEqual(district.bounds, { x0: 96, x1: 520, z0: -220, z1: 220 });
});

test('the road-surface group is excluded from its own planar reflection', () => {
  const surface = district.root.getObjectByName('neonRoadSurface');
  assert.ok(district.reflectionExclusions.includes(surface));
  assert.equal(surface.userData.excludeFromReflection, true);
});

test('asphalt repairs, arrows, and the entry merge stay on the configured carriageway', () => {
  const onRoad = (x, z) => ALL_ROADS.some((road) => (
    x >= road.x0 && x <= road.x1 && z >= road.z0 && z <= road.z1
  ));
  for (const name of ['neonRepairPatches', 'neonEntryMerge',
    'neonOneWayArrows_ramp', 'neonOneWayArrows_main', 'neonOneWayArrows_east', 'neonOneWayArrows_top', 'neonOneWayArrows_west']) {
    const object = district.root.getObjectByName(name);
    const positions = object.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      assert.ok(onRoad(positions.getX(i), positions.getZ(i)),
        `${name} vertex ${i} is off-road at ${positions.getX(i)},${positions.getZ(i)}`);
    }
  }
});

test('repeated street detail is merged or instanced below the draw-object budget', () => {
  const objects = meshes(district.root);
  assert.ok(objects.length < 180, `district has ${objects.length} mesh draw objects`);
  assert.equal(district.root.userData.drawCalls, objects.length);
  assert.equal(district.root.userData.static, true);
  assert.equal(district.root.userData.update, undefined);
  const repeated = ['neonDrainGrates', 'neonGuardrailPosts'];
  for (const name of repeated) {
    const object = district.root.getObjectByName(name);
    assert.ok(object instanceof Mesh || object instanceof InstancedMesh);
    assert.ok(object.geometry.attributes.position.count > 100, `${name} lost repeated detail`);
  }
  const bounds = new Box3().setFromObject(district.root);
  assert.ok(bounds.min.x >= 95.9 && bounds.max.x <= 700,
    `x bounds escaped: ${bounds.min.x}..${bounds.max.x}`);
  assert.ok(bounds.min.z >= -360 && bounds.max.z <= 220.1,
    `z bounds escaped: ${bounds.min.z}..${bounds.max.z}`);
  assert.ok(bounds.max.y > 24, 'street lamps, boundary walls, and setback towers need real height');
  assert.ok(district.root.getObjectByName('neonStreetLife') instanceof Group,
    'the enriched street-life layer must be attached to the district');
  for (const collider of district.physics.colliders.filter((c) => /^neon(Tree|Bench|Bollard|Vending|Bus|Parked)/.test(c.tag))) {
    assert.ok(collider.x0 >= 96 && collider.x1 <= 520 && collider.z0 >= -220 && collider.z1 <= 220,
      `${collider.tag} escaped the interactive district`);
  }
});
