import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, InstancedMesh, Mesh } from 'three';
import { SITE } from '../../site.js';
import { neonGroundHeight } from './neon-terrain.js';
import { buildNeonProps } from './neon-props.js';

const result = buildNeonProps();

function meshes(root) {
  const found = [];
  root.traverse((object) => { if (object.isMesh) found.push(object); });
  return found;
}

test('the district has enough layered street detail to stop reading as an empty ring', () => {
  assert.ok(result.root instanceof Group);
  assert.equal(result.root.userData.static, true);
  assert.equal(result.root.userData.interactive, false);
  assert.equal(result.root.userData.update, undefined);
  assert.ok(result.stats.trees >= 36);
  assert.ok(result.stats.benches >= 12);
  assert.ok(result.stats.pedestrians >= 24);
  assert.ok(result.stats.parkedCars >= 10);
  assert.ok(result.stats.busStops >= 2);
  assert.ok(result.stats.vendingMachines >= 4);
  assert.ok(result.stats.bollards >= 24);
  assert.ok(result.stats.skylineBuildings >= 20);
});

test('repeated props are merged or instanced below a small draw-object budget', () => {
  const objects = meshes(result.root);
  assert.ok(objects.length <= 40, `street props use ${objects.length} draw objects`);
  assert.ok(objects.some((object) => object instanceof InstancedMesh));
  assert.equal(result.stats.meshes, objects.length);
});

test('street furniture and parked cars leave every road centerline open', () => {
  for (const road of SITE.neon.roads) {
    const horizontal = road.x1 - road.x0 > road.z1 - road.z0;
    for (let step = 0; step <= 96; step++) {
      const t = step / 96;
      const x = horizontal ? road.x0 + (road.x1 - road.x0) * t : (road.x0 + road.x1) / 2;
      const z = horizontal ? (road.z0 + road.z1) / 2 : road.z0 + (road.z1 - road.z0) * t;
      assert.equal(result.colliders.some((c) => c.x0 <= x && c.x1 >= x && c.z0 <= z && c.z1 >= z), false,
        `${road.name} centerline is blocked at ${x},${z}`);
    }
  }
});

test('prop colliders sit on the same ramp or plateau height as the street', () => {
  assert.ok(result.colliders.length > 20);
  for (const collider of result.colliders) {
    const x = (collider.x0 + collider.x1) / 2;
    const ground = neonGroundHeight(x);
    assert.ok(collider.y0 >= ground - 0.05 && collider.y0 <= ground + 0.35,
      `${collider.tag} at x=${x} has y0=${collider.y0}, ground=${ground}`);
    assert.ok(collider.y1 > collider.y0);
  }
});

test('the approach and plateau both receive detail, not only the loop interior', () => {
  assert.ok(result.layout.some((item) => item.x < SITE.neon.ramp.x1));
  assert.ok(result.layout.some((item) => item.x >= SITE.neon.ramp.x1));
});

test('prop generation is deterministic for the same district seed', () => {
  const again = buildNeonProps();
  assert.deepEqual(again.stats, result.stats);
  assert.deepEqual(again.layout, result.layout);
  assert.deepEqual(again.colliders, result.colliders);
});
