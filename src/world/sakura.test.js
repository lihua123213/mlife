import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, DataTexture, Matrix4, Vector3, SRGBColorSpace } from 'three';
import { createSakura } from './sakura.js';

const meshes = (group) => {
  const result = [];
  group.traverse((object) => { if (object.isMesh) result.push(object); });
  return result;
};
const flowers = (group) => meshes(group).filter((mesh) => mesh.name === 'sakura-blossoms');
const matrix = new Matrix4();
function positions(mesh) {
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix);
    return new Vector3().setFromMatrixPosition(matrix);
  });
}
function treeBounds(group) {
  group.updateMatrixWorld(true);
  const box = new Box3();
  for (const mesh of meshes(group)) {
    if (mesh.name === 'sakura-falling-petals') continue;
    if (mesh.isInstancedMesh) {
      mesh.computeBoundingBox();
      box.union(mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
    } else {
      mesh.geometry.computeBoundingBox();
      box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
    }
  }
  return box;
}

// Catches world coordinates baked into vertices, oversize crowns and roof collisions.
test('local tree fits the specified street pocket below the apartment roof', () => {
  const { group, update } = createSakura();
  assert.equal(group.name, 'sakura');
  assert.deepEqual(group.position.toArray(), [-11, 0.1, -4.2]);
  assert.equal(typeof update, 'function');
  const bounds = treeBounds(group);
  assert.ok(bounds.max.y > 8.4 && bounds.max.y < 8.8, `tree height ${bounds.max.y}`);
  assert.ok(bounds.max.y < 9.2);
  assert.ok(bounds.max.x < -7.3, 'canopy must clear the shop wall');
  assert.ok(bounds.min.z > -9.7, 'canopy must clear the apartment');
  const width = bounds.max.x - bounds.min.x;
  assert.ok(width > 6.6 && width < 7.2, `crown width ${width}`);
  const moved = createSakura({ x: 2, y: 0.5, z: 3, height: 4.25 });
  const smaller = treeBounds(moved.group);
  assert.ok(Math.abs((smaller.max.y - 0.5) * 2 - (bounds.max.y - 0.1)) < 0.001);
});

// Catches accidental per-flower meshes, extra lights, bloom overdraw and budget regressions.
test('dense physical blossoms stay within the triangle and draw-call budgets', () => {
  const { group } = createSakura();
  const all = meshes(group);
  let lights = 0;
  group.traverse((object) => { if (object.isLight) lights++; });
  assert.equal(lights, 0);
  assert.ok(all.length <= 15, `${all.length} draw calls`);
  let triangles = 0;
  for (const mesh of all) {
    const count = mesh.isInstancedMesh ? mesh.instanceMatrix.count : 1;
    triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3 * count;
    assert.ok(mesh.material.isMeshStandardMaterial);
    assert.equal(mesh.material.emissive.getHex(), 0);
  }
  assert.ok(triangles >= 200000 && triangles <= 2100000, `${triangles} triangles`);
  const blossoms = flowers(group);
  assert.ok(blossoms.reduce((n, mesh) => n + mesh.count, 0) >= 11000);
  for (const mesh of blossoms) {
    assert.ok(mesh.isInstancedMesh);
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.material.transparent, false);
    assert.equal(mesh.material.map.colorSpace, SRGBColorSpace);
    mesh.geometry.computeBoundingBox();
    assert.ok(mesh.geometry.boundingBox.getSize(new Vector3()).y > 0.006, 'petals must be cupped, not cards');
    assert.ok(mesh.geometry.index.count / 3 >= 150, 'petals need rounded outlines and subdivided curved surfaces');
    assert.ok(mesh.geometry.boundingBox.max.y > 0.012, 'raised stamens need physical depth above the petal cup');
  }
});

test('larger cupped petals retain visible pale rims and saturated pink centres', () => {
  const { group } = createSakura();
  const petal = group.getObjectByName('sakura-ground-petals').geometry;
  petal.computeBoundingBox();
  const size = petal.boundingBox.getSize(new Vector3());
  assert.ok(size.z > 0.038 && size.z < 0.042, `petal length ${size.z}`);
  assert.ok(size.y > 0.011, `petal cup ${size.y}`);
  const { data, width } = flowers(group)[0].material.map.image;
  const pixel = (x, y) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 3));
  const centre = pixel(184, 250);
  const rim = pixel(184, 480);
  assert.ok(centre[0] - centre[1] > 105, `pink saturation ${centre}`);
  assert.ok(centre[2] > centre[1] + 45);
  assert.ok(rim[1] > centre[1] + 25, 'rim must remain lighter than the centre');
});

test('scanned bark uses colour, relief and occlusion maps without a polished wet finish', () => {
  const diffuse = new DataTexture(new Uint8Array([180, 130, 105, 255]), 1, 1);
  diffuse.colorSpace = SRGBColorSpace;
  const normal = new DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  const arm = new DataTexture(new Uint8Array([180, 220, 0, 255]), 1, 1);
  const { group } = createSakura({ barkSet: { diffuse, normal, arm } });
  for (const mesh of meshes(group).filter((mesh) => /sakura-(trunk|branches)/.test(mesh.name))) {
    const mat = mesh.material;
    assert.ok(mat.map === diffuse, 'bark albedo must come from the scan');
    assert.ok(mat.normalMap === normal, 'bark relief must come from the scan');
    assert.ok(mat.roughnessMap === arm, 'bark roughness must come from the scan');
    assert.ok(mat.aoMap === arm, 'bark crevices must use scanned occlusion');
    assert.equal(mat.metalness, 0);
    assert.ok(mat.roughness >= 0.9);
    assert.ok(mat.envMapIntensity <= 0.5);
    assert.ok(mat.userData.wetLocal.uWetRough.value >= 0.55);
  }
});

test('trunk wrap has continuous shading rather than a hard cylindrical seam', () => {
  const { group } = createSakura();
  const { position, normal, uv } = group.getObjectByName('sakura-trunk').geometry.attributes;
  let seam = 0;
  while (uv.getY(seam + 1) === 0) seam++;
  assert.ok(new Vector3().fromBufferAttribute(position, 0).distanceTo(new Vector3().fromBufferAttribute(position, seam)) < 1e-6);
  const first = new Vector3().fromBufferAttribute(normal, 0);
  const last = new Vector3().fromBufferAttribute(normal, seam);
  assert.ok(first.dot(last) > 0.999, `wrap normal agreement ${first.dot(last)}`);
});

// Catches a spherical point-cloud canopy detached from the twig skeleton.
test('flower stems grow along the fine branch geometry rather than free-floating balls', () => {
  const { group } = createSakura();
  for (const bloom of flowers(group)) {
    const wood = bloom.parent.children.find((object) => object.name === 'sakura-branches');
    assert.ok(wood);
    const vertices = wood.geometry.attributes.position;
    for (const origin of positions(bloom).filter((_, index) => index % 13 === 0)) {
      let nearest = Infinity;
      for (let i = 0; i < vertices.count; i++) {
        nearest = Math.min(nearest, Math.hypot(origin.x - vertices.getX(i), origin.y - vertices.getY(i), origin.z - vertices.getZ(i)));
      }
      assert.ok(nearest < 0.15, `detached blossom: ${nearest}m`);
    }
  }
});

// Catches whole-tree rocking, missing breeze updates and drifting settled petals.
test('breeze moves branch tips gently while roots and the ground litter remain fixed', () => {
  const { group, update } = createSakura();
  const roots = group.getObjectByName('sakura-trunk');
  const litter = group.getObjectByName('sakura-ground-petals');
  const before = litter.instanceMatrix.array.slice();
  const rootBefore = roots.position.clone();
  update(0.1, 3, 0.8);
  const first = flowers(group).map((mesh) => mesh.parent.rotation.z);
  update(0.1, 7, 0.8);
  const second = flowers(group).map((mesh) => mesh.parent.rotation.z);
  assert.ok(first.some((rotation, i) => Math.abs(rotation - second[i]) > 0.0001));
  assert.ok(second.every((rotation) => Math.abs(rotation) < 0.02));
  assert.deepEqual(roots.position, rootBefore);
  assert.deepEqual(litter.instanceMatrix.array, before);
  assert.equal(litter.castShadow, false);
});

// Catches unbounded emission, petals tunnelling underground, and unlimited wind drift.
test('occasional falling petals settle near the tree and remain bounded through long runs', () => {
  const { group, update } = createSakura();
  const falling = group.getObjectByName('sakura-falling-petals');
  let peak = 0;
  let activeFrames = 0;
  let settledFrames = 0;
  let previous = [];
  for (let frame = 1; frame <= 2400; frame++) {
    update(0.1, frame * 0.1, 10);
    peak = Math.max(peak, falling.count);
    if (falling.count) activeFrames++;
    const current = positions(falling);
    for (const position of current) {
      assert.ok(Number.isFinite(position.y));
      assert.ok(position.y >= 0.005 && position.y <= 7.1);
      assert.ok(Math.hypot(position.x, position.z) < 3.05);
      if (position.y < 0.03 && previous.some((old) => old.distanceTo(position) < 1e-7)) settledFrames++;
    }
    previous = current;
  }
  assert.ok(peak > 0 && peak <= 8, `peak ${peak}`);
  assert.ok(activeFrames > 100);
  assert.ok(settledFrames > 0, 'landed petals should stop translating');
  update(600, 840, 100);
  assert.ok(falling.count <= 8, 'tab resuming must not emit a backlog');
});

// Catches frame-dependent particle integration and non-deterministic tree generation.
test('equal elapsed time produces the same petal positions at 30 and 120 fps', () => {
  const a = createSakura();
  const b = createSakura();
  for (let i = 1; i <= 30 * 24; i++) a.update(1 / 30, i / 30);
  for (let i = 1; i <= 120 * 24; i++) b.update(1 / 120, i / 120);
  const aa = positions(a.group.getObjectByName('sakura-falling-petals'));
  const bb = positions(b.group.getObjectByName('sakura-falling-petals'));
  assert.ok(aa.length > 0);
  assert.equal(aa.length, bb.length);
  aa.forEach((position, i) => assert.ok(position.distanceTo(bb[i]) < 0.00001));
  assert.deepEqual(flowers(a.group)[0].instanceMatrix.array, flowers(b.group)[0].instanceMatrix.array);
});
