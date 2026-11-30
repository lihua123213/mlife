import test from 'node:test';
import assert from 'node:assert/strict';
import { SITE } from '../site.js';
import { catCafeAnchors, catCafeFurnitureBlockers, catCafeLightLayout, catCafeTablePlacements } from './cat-cafe-interior-layout.js';
import * as interiorLayout from './cat-cafe-interior-layout.js';

const inside = (r) => r.x0 >= SITE.catCafe.building.x0 && r.x1 <= SITE.catCafe.building.x1
  && r.z0 >= SITE.catCafe.building.z0 && r.z1 <= SITE.catCafe.building.z1;

test('cafe lighting uses soft perimeter sources instead of hot bulbs', () => {
  const lights = catCafeLightLayout();
  assert.equal(lights.length, 4);
  assert.ok(lights.every(([, , intensity, distance, decay]) => (
    intensity >= 15 && intensity <= 30 && distance >= 12 && decay <= 1.8
  )), 'perimeter fill must stay soft and broad');
  assert.equal(new Set(lights.map(([x, z]) => `${x},${z}`)).size, 4);
});

test('a continuous LED strip follows the full cafe wall perimeter', () => {
  assert.equal(typeof interiorLayout.catCafeLedLayout, 'function');
  const strips = interiorLayout.catCafeLedLayout();
  const building = SITE.catCafe.building;
  const floor = SITE.catCafe.floor;
  const perimeter = 2 * ((building.x1 - building.x0) + (building.z1 - building.z0));
  const length = strips.reduce((sum, strip) => sum + Math.hypot(strip.x1 - strip.x0, strip.z1 - strip.z0), 0);
  assert.equal(strips.length, 6, 'the west door needs two wall runs and a header');
  assert.ok(length >= perimeter * 0.98, `LED covers only ${length.toFixed(2)}m of ${perimeter.toFixed(2)}m`);
  assert.ok(strips.every((strip) => strip.y >= floor + 2.3 && strip.y <= floor + 2.9));
  assert.ok(strips.every((strip) => [strip.x0, strip.x1].every((x) => x >= building.x0 && x <= building.x1)
    && [strip.z0, strip.z1].every((z) => z >= building.z0 && z <= building.z1)));
});

test('four cats occupy distinct entrance-view lanes without overlapping furniture', () => {
  assert.equal(typeof interiorLayout.catCafeCatPlacements, 'function');
  const cats = interiorLayout.catCafeCatPlacements();
  assert.equal(cats.length, 4);
  const lanes = cats.map(({ x }) => x).sort((a, b) => a - b);
  for (let i = 1; i < lanes.length; i++) {
    assert.ok(lanes[i] - lanes[i - 1] >= 2.5, 'cats must occupy distinct entrance-view lanes');
  }
  for (let i = 0; i < cats.length; i++) {
    for (let j = i + 1; j < cats.length; j++) {
      assert.ok(Math.hypot(cats[i].x - cats[j].x, cats[i].z - cats[j].z) >= 3,
        `cats ${i} and ${j} are too close`);
    }
    const cat = cats[i];
    assert.equal(catCafeFurnitureBlockers().some((b) => (
      cat.x > b.x0 && cat.x < b.x1 && cat.z > b.z0 && cat.z < b.z1
    )), false, `cat ${i} is inside furniture`);
  }
});

test('showcase cats face the entrance along their model forward axis', () => {
  for (const { x, z, heading } of interiorLayout.catCafeCatPlacements()) {
    const dx = 28.5 - x;
    const dz = -12.2 - z;
    const length = Math.hypot(dx, dz);
    const forwardDot = (Math.cos(heading) * dx - Math.sin(heading) * dz) / length;
    assert.ok(forwardDot > 0.9, `cat at ${x},${z} faces away from the entrance`);
  }
});

test('cafe enrichment fills the room while preserving circulation and cat spawns', () => {
  assert.equal(typeof interiorLayout.catCafeEnrichmentLayout, 'function');
  const items = interiorLayout.catCafeEnrichmentLayout();
  const tags = new Set(items.map((item) => item.tag));
  for (const tag of ['shelves', 'scratcher', 'feeding', 'toys', 'care', 'tunnel']) {
    assert.ok(tags.has(tag), `missing ${tag} enrichment`);
  }
  const door = SITE.catCafe.door;
  const path = { x0: SITE.catCafe.building.x0, x1: SITE.catCafe.building.x0 + 3.2, z0: door.z0, z1: door.z1 };
  const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const solid = items.filter((item) => item.blocker);
  assert.ok(solid.length >= 4);
  assert.ok(items.every((item) => item.x >= SITE.catCafe.building.x0 && item.x <= SITE.catCafe.building.x1
    && item.z >= SITE.catCafe.building.z0 && item.z <= SITE.catCafe.building.z1));
  assert.ok(solid.every((item) => inside(item.blocker)));
  assert.equal(solid.some((item) => overlaps(item.blocker, path)), false);
  for (const cat of interiorLayout.catCafeCatPlacements()) {
    assert.equal(solid.some((item) => overlaps(item.blocker, {
      x0: cat.x - 0.55, x1: cat.x + 0.55, z0: cat.z - 0.35, z1: cat.z + 0.35,
    })), false, 'enrichment overlaps a cat spawn');
  }
});

test('cafe furniture stays inside the shell and leaves the entrance path clear', () => {
  const blockers = catCafeFurnitureBlockers();
  assert.ok(blockers.length >= 8);
  assert.ok(blockers.every(inside));
  const door = SITE.catCafe.door;
  const path = { x0: SITE.catCafe.building.x0, x1: SITE.catCafe.building.x0 + 3.2, z0: door.z0, z1: door.z1 };
  const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  assert.equal(blockers.some((blocker) => overlaps(blocker, path)), false);
});

test('four coffee tables are placed with clear circulation and real collision footprints', () => {
  const tables = catCafeTablePlacements();
  assert.equal(tables.length, 4);
  assert.ok(tables.every((table) => inside(table.blocker)));
  assert.ok(tables.every((table) => table.scale > 0.7 && table.scale < 1.3));
  assert.ok(new Set(tables.map((table) => `${table.x},${table.z}`)).size === 4);
});

test('every cafe table has two chairs with matching walker collision footprints', () => {
  const tables = catCafeTablePlacements();
  for (const table of tables) {
    assert.equal(table.chairs.length, 2);
    for (const chair of table.chairs) {
      assert.ok(inside(chair.blocker));
      assert.ok(chair.x > chair.blocker.x0 && chair.x < chair.blocker.x1);
      assert.ok(chair.z > chair.blocker.z0 && chair.z < chair.blocker.z1);
      assert.ok(chair.blocker.x1 - chair.blocker.x0 >= 0.44);
      assert.ok(chair.blocker.z1 - chair.blocker.z0 >= 0.46);
    }
  }
  const blockers = catCafeFurnitureBlockers();
  assert.equal(blockers.filter((blocker) => blocker.tag === 'catCafeChair').length, 8);
});

test('cat anchors cover the bed, climbing tree, feeding station and central rug without entering furniture', () => {
  const anchors = catCafeAnchors();
  const blockers = catCafeFurnitureBlockers();
  assert.deepEqual(Object.keys(anchors).sort(), ['bed', 'center', 'feeding', 'tree', 'window']);
  for (const anchor of Object.values(anchors)) {
    assert.equal(anchor.x >= SITE.catCafe.building.x0 && anchor.x <= SITE.catCafe.building.x1, true);
    assert.equal(anchor.z >= SITE.catCafe.building.z0 && anchor.z <= SITE.catCafe.building.z1, true);
    assert.equal(blockers.some((b) => anchor.x > b.x0 && anchor.x < b.x1 && anchor.z > b.z0 && anchor.z < b.z1), false,
      `cat anchor ${JSON.stringify(anchor)} is inside a furniture blocker`);
  }
});
