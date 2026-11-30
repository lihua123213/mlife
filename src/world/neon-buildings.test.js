import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import {
  Box3, DataTexture, FrontSide, Group, InstancedMesh, Mesh, MeshPhysicalMaterial, PointLight, RGBAFormat,
  UnsignedByteType, Vector3,
} from 'three';
import { SITE } from '../site.js';

// Vite supplies import.meta.env in the browser; these geometry tests run in Node.
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith('/src/core/assets.js')) return result;
    const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString();
    return { ...result, source: source.replace('import.meta.env.BASE_URL', "'/'") };
  },
});
const { buildNeonBuildings } = await import('./neon-buildings.js');

function generatedSet(seed) {
  const size = 8;
  const data = new Uint8Array(size * size * 4);
  let state = seed >>> 0;
  for (let i = 0; i < size * size; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const value = 96 + (state >>> 24) % 96;
    data.set([value, value, value, 255], i * 4);
  }
  const make = () => {
    const texture = new DataTexture(data.slice(), size, size, RGBAFormat, UnsignedByteType);
    texture.needsUpdate = true;
    return texture;
  };
  return { diffuse: make(), normal: make(), arm: make() };
}

function sets() {
  return {
    asphalt: generatedSet(1), sidewalk: generatedSet(2), tile: generatedSet(3),
    metal: generatedSet(4), wall: generatedSet(5), grate: generatedSet(6),
  };
}

function meshes(root) {
  const found = [];
  root.traverse((object) => { if (object.isMesh) found.push(object); });
  return found;
}

function named(root, name) {
  return meshes(root).filter((object) => object.name === name);
}

function hasBucket(root, name) {
  return meshes(root).some((object) => object.userData.buckets?.includes(name));
}

function triangles(object) {
  const count = object.geometry.index
    ? object.geometry.index.count / 3
    : object.geometry.attributes.position.count / 3;
  return count * (object.isInstancedMesh ? object.count : 1);
}

function overlaps(a, b) {
  return Math.max(a.x0, b.x0) < Math.min(a.x1, b.x1) - 1e-6
    && Math.max(a.z0, b.z0) < Math.min(a.z1, b.z1) - 1e-6;
}

const LOOP_ROADS = SITE.neon.roads.filter((road) => road.name !== 'ramp');

const result = buildNeonBuildings({ sets: sets() });

test('the builder returns a deterministic static, noninteractive architectural group', () => {
  assert.ok(result.root instanceof Group);
  assert.equal(result.root.name, 'neonBuildings');
  assert.equal(result.root.userData.static, true);
  assert.equal(result.root.userData.interactive, false);
  assert.equal(result.root.userData.update, undefined);
  assert.deepEqual(SITE.neon.bounds, { x0: 96, x1: 520, z0: -220, z1: 220 });

  const again = buildNeonBuildings({ sets: sets() });
  assert.deepEqual(again.colliders, result.colliders);
  assert.deepEqual(again.root.userData.layout, result.root.userData.layout);
  assert.deepEqual(again.stats, result.stats);
  assert.deepEqual(
    meshes(again.root).map((mesh) => `${mesh.parent.name}/${mesh.name}`),
    meshes(result.root).map((mesh) => `${mesh.parent.name}/${mesh.name}`),
    'chunk and material mesh names must be deterministic',
  );
});

test('at least 24 non-overlapping building lots fit inside the one-way loop district', () => {
  const { colliders, stats, root } = result;
  assert.ok(stats.buildings >= 24);
  assert.equal(colliders.length, stats.buildings);
  assert.equal(root.userData.layout.length, stats.buildings);
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    assert.ok(c.x1 > c.x0 && c.z1 > c.z0, `building ${i} has an empty footprint`);
    assert.ok(c.x0 >= SITE.neon.bounds.x0 && c.x1 <= SITE.neon.bounds.x1);
    assert.ok(c.z0 >= SITE.neon.bounds.z0 && c.z1 <= SITE.neon.bounds.z1);
    for (const road of LOOP_ROADS) {
      assert.equal(overlaps(c, road), false, `building ${i} overlaps ${road.name}`);
      const clearance = {
        x0: road.x0 - 3.15, x1: road.x1 + 3.15,
        z0: road.z0 - 3.15, z1: road.z1 + 3.15,
      };
      assert.equal(overlaps(c, clearance), false, `building ${i} encroaches on ${road.name} sidewalk`);
    }
    for (let j = i + 1; j < colliders.length; j++) {
      assert.equal(overlaps(c, colliders[j]), false, `buildings ${i} and ${j} overlap`);
    }
  }
});

test('building batches occupy separated spatial chunks instead of spanning the district', () => {
  const chunks = result.root.children.filter((child) => child.name.startsWith('neonBuildingChunk_'));
  assert.ok(chunks.length >= 2, `expected spatial chunk groups, found ${chunks.length}`);
  const boxes = chunks.map((chunk) => ({ chunk, bounds: new Box3().setFromObject(chunk) }));
  assert.ok(boxes.every(({ chunk, bounds }) => !bounds.isEmpty() && meshes(chunk).length > 0));
  assert.ok(boxes.some((a, i) => boxes.slice(i + 1).some((b) => (
    a.bounds.max.x < b.bounds.min.x || b.bounds.max.x < a.bounds.min.x
    || a.bounds.max.z < b.bounds.min.z || b.bounds.max.z < a.bounds.min.z
  ))), 'at least two occupied chunks must have separable bounds');

  const districtWidth = SITE.neon.bounds.x1 - SITE.neon.bounds.x0;
  const districtDepth = SITE.neon.bounds.z1 - SITE.neon.bounds.z0;
  for (const mesh of meshes(result.root)) {
    const bounds = new Box3().setFromObject(mesh);
    const width = bounds.max.x - bounds.min.x;
    const depth = bounds.max.z - bounds.min.z;
    assert.ok(width < districtWidth * 0.75 && depth < districtDepth * 0.75,
      `${mesh.parent.name}/${mesh.name} spans too much architecture: ${width}×${depth} m`);
  }
});

test('facades contain recessed glass, frames, piers, balconies, storefronts, signs, and roof equipment', () => {
  const { root, stats } = result;
  for (const name of [
    'neonBuildingWallPanels', 'neonBuildingConcrete', 'neonBuildingFramesAndMetalwork',
    'neonBuildingRecessedGlass', 'neonBuildingWindowSills', 'neonBuildingBalconyGlass',
    'neonBuildingStorefrontGlass', 'neonBuildingAwnings', 'neonBuildingRoofEquipment',
    'neonBuildingSignFaces', 'neonBuildingNeonTrim', 'neonBuildingInnerCore',
    'neonBuildingRoofSurfaces', 'neonBuildingRooftopMetal',
  ]) {
    assert.ok(named(root, name).length > 0, `${name} is missing`);
    assert.ok(named(root, name).every((object) => triangles(object) > 0), `${name} has no real geometry`);
  }
  for (const name of [
    'neonBuildingStructuralColumns', 'neonBuildingSpandrels', 'neonBuildingCornices',
    'neonBuildingRevealReturns', 'neonBuildingWindowFrames', 'neonBuildingBalconySlabs',
    'neonBuildingBalconyRails', 'neonBuildingBalconyDoors', 'neonBuildingStorefrontFrames',
    'neonBuildingParapets', 'neonBuildingDrainpipes', 'neonBuildingSignFrames',
    'neonBuildingRooftopMasses',
  ]) {
    assert.ok(hasBucket(root, name), `${name} detail was lost during material merging`);
  }
  const glass = named(root, 'neonBuildingRecessedGlass')[0];
  assert.ok(glass.material instanceof MeshPhysicalMaterial);
  assert.equal(glass.material.transparent, false);
  assert.equal(glass.material.opacity, 1);
  assert.equal(glass.material.depthWrite, true);
  const reveals = named(root, 'neonBuildingConcrete')
    .filter((object) => object.userData.buckets.includes('neonBuildingRevealReturns'));
  assert.ok(reveals.reduce((sum, object) => sum + object.geometry.attributes.position.count, 0)
    > stats.windows * 12, 'window openings need return surfaces around recessed glazing');

  for (const reveal of reveals) {
    const attributes = reveal.geometry.attributes;
    const centre = (base, quad) => {
      const point = new Vector3();
      for (let vertex = 0; vertex < 3; vertex++) {
        point.add(new Vector3().fromBufferAttribute(attributes.position, base + quad * 6 + vertex));
      }
      return point.multiplyScalar(1 / 3);
    };
    for (const [start, count] of reveal.userData.bucketRanges.neonBuildingRevealReturns) {
      for (let base = start; base < start + count; base += 24) {
        for (const [a, b] of [[0, 1], [2, 3]]) {
          for (const [quad, other] of [[a, b], [b, a]]) {
            const inward = centre(base, other).sub(centre(base, quad)).normalize();
            const normal = new Vector3().fromBufferAttribute(attributes.normal, base + quad * 6);
            assert.ok(normal.dot(inward) > 0.1, 'reveal returns must face into the window opening');
          }
        }
      }
    }
  }

  const f = root.userData.features;
  assert.ok(stats.windows >= 300);
  assert.ok(stats.balconies >= 16);
  assert.ok(stats.signs >= 24);
  for (const key of ['storefronts', 'awnings', 'cornices', 'parapets', 'waterTanks', 'antennae']) {
    assert.ok(f[key] >= 8, `${key} detail is too sparse`);
  }
  assert.ok(f.acUnits >= stats.buildings, 'every building needs rooftop or wall AC equipment');
  assert.ok(f.drainpipes >= stats.buildings, 'every building needs external drainage');
  assert.ok(f.recessDepth >= 0.18, 'glazing must sit behind the outer facade plane');
});

test('architectural glass is opaque, depth-writing smoked glass with strong reflective clearcoats', () => {
  const glassNames = [
    'neonBuildingRecessedGlass', 'neonBuildingBalconyGlass', 'neonBuildingStorefrontGlass',
  ];
  const smokedGlass = glassNames.map((name) => {
    const material = named(result.root, name)[0]?.material;
    assert.ok(material instanceof MeshPhysicalMaterial, `${name} must retain a physical clearcoat`);
    return material;
  });
  assert.equal(new Set(smokedGlass).size, 3, 'facade, balcony, and storefront glass need distinct optical values');
  for (const material of smokedGlass) {
    assert.equal(material.transparent, false, `${material.name} must use deterministic opaque ordering`);
    assert.equal(material.opacity, 1, `${material.name} must be fully opaque smoked glass`);
    assert.equal(material.depthWrite, true, `${material.name} must occlude panes behind it`);
    assert.equal(material.side, FrontSide, `${material.name} must not draw back faces`);
    assert.equal(material.forceSinglePass, true, `${material.name} must draw its front faces once`);
    assert.equal(material.clearcoat, 1, `${material.name} needs a full reflective clearcoat`);
    assert.ok(material.clearcoatRoughness <= 0.06, `${material.name} needs a sharp clearcoat reflection`);
    assert.ok(material.roughness <= 0.12, `${material.name} must read as smooth glass`);
    assert.ok(material.metalness >= 0.4, `${material.name} needs stronger metallic reflection`);
    assert.ok(material.envMapIntensity >= 1.5, `${material.name} needs stronger environment reflection`);
    assert.ok(Math.max(material.color.r, material.color.g, material.color.b) < 0.12,
      `${material.name} must retain a dark smoked tint`);
  }
  assert.ok(hasBucket(result.root, 'neonBuildingRevealReturns'));
  assert.ok(result.root.userData.features.recessDepth >= 0.18);
});

test('shophouses, mid-rise concrete, and setback towers have distinct stepped massing', () => {
  const { root, stats } = result;
  const classes = new Set(root.userData.layout.map((building) => building.class));
  assert.deepEqual([...classes].sort(), ['midrise', 'setbackTower', 'shophouse']);
  for (const building of root.userData.layout) {
    assert.ok(building.tiers >= 2, `${building.class} must not be one plain box`);
    assert.ok(building.height > 6);
  }
  const heights = (kind) => root.userData.layout.filter((b) => b.class === kind).map((b) => b.height);
  assert.ok(Math.max(...heights('shophouse')) < 16);
  assert.ok(Math.min(...heights('midrise')) >= 16 && Math.max(...heights('midrise')) < 32);
  assert.ok(Math.min(...heights('setbackTower')) >= 30);
  assert.ok(root.userData.features.setbacks >= 12);
  assert.ok(root.userData.layout.some((b) => b.detail === 'high' && b.balconies > 0));
  assert.ok(root.userData.layout.some((b) => b.detail === 'moderate'));
  assert.ok(root.userData.layout.some((b) => b.detail === 'far'));
  assert.ok(stats.buildings > 24, 'the default district should be richer than the minimum');
});

test('the entrance reads as a dense low-rise shopping street instead of distant towers', () => {
  const layout = result.root.userData.layout;
  const high = layout.filter((building) => building.detail === 'high');
  assert.ok(high.length >= 8);
  assert.ok(high.filter((building) => building.class === 'shophouse').length >= 8,
    'the tunnel approach needs real storefront density');
  assert.ok(layout.filter((building) => building.class === 'shophouse').length >= 12);
  assert.ok(layout.every((building) => Number.isFinite(building.roadDistance)));
  assert.ok(Math.min(...layout.map((building) => building.roadDistance)) < 20,
    'a detailed facade must be visible from the tunnel exit');
});

test('facades carry lit interior windows and vertical blade signs', () => {
  const { root, stats } = result;
  assert.ok(root.userData.features.litWindows >= 40);
  assert.ok(root.userData.features.bladeSigns >= 10);
  assert.ok(named(root, 'neonBuildingLitWindowsWarm').length > 0);
  assert.ok(named(root, 'neonBuildingLitWindowsCool').length > 0);
  assert.ok(hasBucket(root, 'neonBuildingBladeSignFaces'));
  assert.ok(hasBucket(root, 'neonBuildingBladeSignFrames'));
  assert.ok(stats.signs >= 50);
});

test('high-detail buildings keep visible fenestration on every street-facing side', () => {
  const high = result.root.userData.layout.filter((building) => building.detail === 'high');
  assert.ok(high.length >= 8);
  for (const building of high) {
    assert.deepEqual(Object.keys(building.facadeDetails).sort(), ['east', 'north', 'south', 'west']);
    for (const detail of Object.values(building.facadeDetails)) {
      assert.notEqual(detail, 'minimal', 'nearby side and rear walls must not be blank boxes');
    }
  }
});

test('continuous shopfronts have real display, entrance, shutter, poster, and conduit detail', () => {
  const { root, stats } = result;
  const { features } = root.userData;
  for (const key of ['storefrontDisplays', 'entranceCanopies', 'serviceDoors', 'rollerShutters',
    'wallPosters', 'electricalConduits', 'facadePilasters']) {
    assert.ok(features[key] >= stats.buildings, `${key} is too sparse for a continuous shopping street`);
    assert.ok(hasBucket(root, `neonBuilding${key[0].toUpperCase()}${key.slice(1)}`),
      `${key} geometry was not emitted`);
  }
  assert.ok(features.gantrySigns >= 4, 'the main street needs layered overhead signage');
  assert.ok(hasBucket(root, 'neonBuildingGantrySigns'));
  assert.ok(features.storefrontDisplays >= features.storefronts);
  assert.ok(named(root, 'neonBuildingWallPosters').length > 0);
  assert.ok(named(root, 'neonBuildingStorefrontDisplays').length > 0);
});

test('upper floors keep a dense lit-window ratio instead of going dark above the shopfront', () => {
  const { features } = result.root.userData;
  assert.ok(features.upperWindows >= 200);
  assert.ok(features.upperLitWindows / features.upperWindows >= 0.6,
    'upper-floor windows need a reference-like lit density');
});

test('close side facades carry service fixtures and vertical signage instead of blank walls', () => {
  const { root } = result;
  assert.ok(root.userData.features.sideFacadeFixtures >= 8);
  assert.ok(hasBucket(root, 'neonBuildingSideFacadeFixtures'));
  assert.ok(root.userData.features.acUnits >= root.userData.features.sideFacadeFixtures);
});

test('nearby walls remain readable under the wet-night shader without losing their dark value', () => {
  const wall = named(result.root, 'neonBuildingWallPanels')[0].material;
  assert.ok(wall.userData.wetLocal.uWetDark.value >= 0.28);
  assert.ok(wall.userData.wetLocal.uWetDark.value <= 0.40);
  assert.ok(wall.userData.wetLocal.uWetRough.value >= 0.24);
  assert.ok(wall.emissiveIntensity >= 0.4 && wall.emissiveIntensity <= 0.65,
    'a subtle city-glow fill keeps broad concrete facades legible at night');
  assert.ok(wall.emissive.getHex() !== 0, 'the fill must remain cool neutral rather than neon');
});

test('each physics collider is exactly the base AABB of one building', () => {
  assert.equal(result.colliders.length, result.root.userData.layout.length);
  result.colliders.forEach((collider, index) => {
    const building = result.root.userData.layout[index];
    assert.equal(collider.tag, 'neonBuilding');
    assert.equal(collider.x0, building.x0);
    assert.equal(collider.x1, building.x1);
    assert.equal(collider.z0, building.z0);
    assert.equal(collider.z1, building.z1);
    assert.equal(collider.y0, SITE.neon.height + 0.16);
    assert.equal(collider.y1, SITE.neon.height + 0.16 + building.height);
  });
});

test('original Japanese sign faces use a generated atlas with framed depth and neon trim', () => {
  const faces = named(result.root, 'neonBuildingSignFaces');
  assert.ok(faces.length > 0);
  for (const face of faces) {
    assert.ok(face.material.map);
    assert.ok(face.material.emissiveMap);
    assert.ok(face.material.emissiveIntensity > 0);
    assert.ok(face.material.map.image.data.length > 1024, 'sign art must be generated, not a flat colour');
  }
  assert.equal(faces.reduce((sum, face) => sum + face.geometry.attributes.uv.count, 0),
    result.stats.signs * 4);
  for (const face of faces) {
    const uv = face.geometry.attributes.uv;
    for (let base = 0; base < uv.count; base += 4) {
      assert.ok(uv.getX(base + 2) > uv.getX(base), 'sign text must run left-to-right across its frame');
      assert.ok(uv.getY(base) > uv.getY(base + 1), 'sign art must remain upright');
    }
  }
  const required = ['コンビニ', '居酒屋', 'カラオケ', 'ホテル', '薬局', 'バー', 'ネオン', '24H'];
  for (const text of required) {
    assert.ok(result.root.userData.signTexts.includes(text), `${text} sign is missing`);
  }
  const trim = result.root.getObjectByName('neonBuildingNeonTrim');
  assert.ok(trim.material.emissiveIntensity > 0);
  assert.notEqual(trim.material.emissive.getHex(), 0);
});

test('PBR sets, instanced AC units, and a restrained non-shadow accent-light set are used', () => {
  const supplied = sets();
  const built = buildNeonBuildings({ sets: supplied });
  const walls = built.root.getObjectByName('neonBuildingWallPanels');
  assert.equal(walls.material.map, supplied.wall.diffuse);
  assert.equal(walls.material.normalMap, supplied.wall.normal);
  assert.equal(walls.material.roughnessMap, supplied.wall.arm);
  const colours = walls.geometry.attributes.color;
  let tint = 0;
  for (let i = 0; i < colours.count; i++) tint += (colours.getX(i) + colours.getY(i) + colours.getZ(i)) / 3;
  assert.ok(tint / colours.count > 0.45, 'wet concrete tints must not double-darken the PBR wall map');
  const ac = named(built.root, 'neonBuildingACUnits');
  assert.ok(ac.length > 0 && ac.every((object) => object instanceof InstancedMesh));
  assert.equal(ac.reduce((sum, object) => sum + object.count, 0), built.root.userData.features.acUnits);
  assert.ok(ac.reduce((sum, object) => sum + object.count, 0) >= built.stats.buildings);
  const lights = [];
  built.root.traverse((object) => { if (object instanceof PointLight) lights.push(object); });
  assert.ok(lights.length >= 1 && lights.length <= 4);
  const mainFrontage = lights.filter((light) => Math.abs(light.position.z - 9.25) < 25);
  assert.equal(mainFrontage.length, 4, 'four accents should serve the main-road storefronts');
  assert.ok(Math.max(...mainFrontage.map((light) => light.position.x))
    - Math.min(...mainFrontage.map((light) => light.position.x)) > 170,
  'facade accents must not cluster at one end of the district');
  for (const light of lights) {
    assert.equal(light.castShadow, false);
    assert.ok(light.distance <= 14);
    assert.ok(light.intensity >= 24);
  }
});

test('reported mesh and triangle stats match real geometry and leave a whole-district budget', () => {
  const objects = meshes(result.root);
  const actualTriangles = objects.reduce((sum, object) => sum + triangles(object), 0);
  assert.deepEqual(Object.keys(result.stats).sort(),
    ['balconies', 'buildings', 'meshes', 'signs', 'triangles', 'windows']);
  assert.equal(result.stats.meshes, objects.length);
  assert.equal(result.stats.triangles, actualTriangles);
  assert.ok(result.stats.meshes < 180, `buildings use ${result.stats.meshes} draw objects`);
  assert.ok(result.stats.triangles < 600000, `buildings use ${result.stats.triangles} triangles`);
});
