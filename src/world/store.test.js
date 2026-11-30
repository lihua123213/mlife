import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { Mesh, MeshBasicMaterial } from 'three';
import { buildMerchandise } from './products.js';
import { createSnackInventory } from './snack-stock.js';
import { SITE } from '../site.js';

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith('/src/core/assets.js')) return result;
    const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString();
    return { ...result, source: source.replace('import.meta.env.BASE_URL', "'/'") };
  },
});
const { storeCheckoutBlocker, storeClutterBlockers, storeFloorSlab } = await import('./store.js');

function run(key, x = 2) {
  const built = buildMerchandise([{
    gx: x, gz: -3, rot: 0, lx: 1, side: 1, y: 0.4,
    w: 0.6, d: 0.28, maxH: 0.3, cat: 'chips',
    seed: 11, noBack: true, l: 0, u: 0,
  }], () => 0.5);
  const meshes = new Map();
  for (const [bucket, geometry] of Object.entries(built.geo)) {
    if (!geometry.attributes.position?.count) continue;
    meshes.set(bucket, new Mesh(geometry, new MeshBasicMaterial()));
  }
  return { key, placements: built.placements, ranges: built.ranges, excluded: new Set(), meshes };
}

test('the tiled floor sits above the plinth top instead of z-fighting with it', () => {
  const floor = storeFloorSlab();
  floor.computeBoundingBox();
  assert.ok(floor.boundingBox.max.y > SITE.elev.plinth + 0.001,
    `floor top=${floor.boundingBox.max.y}, plinth top=${SITE.elev.plinth}`);
});

test('entrance clutter has walker collision without blocking the automatic door', () => {
  const blockers = storeClutterBlockers();
  assert.equal(blockers.length, 12);
  assert.ok(blockers.every((blocker) => blocker.y1 > 0.05));
  const door = SITE.door;
  const overlapsDoor = blockers.some((blocker) => (
    blocker.x0 < door.x1 && blocker.x1 > door.x0 && blocker.z0 < 0.3 && blocker.z1 > -0.3
  ));
  assert.equal(overlapsDoor, false);
  const umbrella = blockers.find((blocker) => blocker.tag === 'storeUmbrellaStand');
  assert.ok(umbrella.x0 < door.x1 + 0.55 && umbrella.x1 > door.x1 + 0.55);
});

test('the checkout leaves the automatic-door walking lane clear', () => {
  const blocker = storeCheckoutBlocker();
  const door = SITE.door;
  const laneCenter = (door.x0 + door.x1) / 2;
  assert.ok(blocker.x1 + 0.32 < laneCenter,
    `checkout blocks the door lane: right=${blocker.x1}, walker edge=${blocker.x1 + 0.32}, lane=${laneCenter}`);
});

test('snack inventory exposes front facings and removes one package from only its own fixture', () => {
  const first = run('2.00|-3.00|0.00');
  const second = run('4.00|-3.00|0.00', 4);
  const untouched = [...second.meshes.values()].map(mesh => mesh.geometry);
  const inventory = createSnackInventory([first, second]);
  assert.equal(inventory.snacks.length, 6);
  assert.deepEqual(inventory.snacks.slice(0, 3).map(snack => snack.id),
    ['2.00|-3.00|0.00|0', '2.00|-3.00|0.00|1', '2.00|-3.00|0.00|2']);
  assert.ok(inventory.snacks.every(snack => snack.row === 'front' && snack.snack));
  const id = inventory.snacks[0].id;
  const placement = first.placements[0];
  const bucket = placement.parts[0].bucket;
  const affected = first.meshes.get(bucket);
  const originalGeometry = affected.geometry;
  const originalIndices = originalGeometry.index.array.slice();
  assert.equal(inventory.takeSnack(id), true);
  assert.equal(inventory.takeSnack(id), false, 'a facing cannot be taken twice');
  assert.equal(inventory.takeSnack('missing'), false);
  assert.equal(inventory.snacks.length, 5);
  assert.ok(!inventory.snacks.some(snack => snack.id === id));
  assert.ok([...second.meshes.values()].every((mesh, index) => mesh.geometry === untouched[index]),
    'the other fixture must keep its original merged geometry');
  assert.ok(affected.geometry === originalGeometry,
    'the affected fixture must update its existing merged geometry without a rebuild');
  const range = first.ranges[placement.id][bucket];
  assert.ok(Array.isArray(range) && range.length === 2,
    'each placement must retain its contiguous index range');
  const indices = affected.geometry.index.array;
  assert.ok(indices.slice(range[0], range[0] + range[1]).every(value => value === 0),
    'only the picked facing triangles become degenerate');
  assert.ok(indices.every((value, index) => index >= range[0] && index < range[0] + range[1]
    || value === originalIndices[index]), 'all other merchandise indices stay untouched');
});
