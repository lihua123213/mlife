import test from 'node:test';
import assert from 'node:assert/strict';
import { SITE } from '../site.js';
import {
  catCafeDoorState, catCafeDoorTarget, catCafeFloorY, catCafePrismLayout, catCafeShellBlockers,
  setCatCafeDoorOpen,
} from './cat-cafe-layout.js';

test('the cafe shell is solid except for the west door opening', () => {
  const blockers = catCafeShellBlockers();
  const b = SITE.catCafe.building;
  const d = SITE.catCafe.door;
  const tags = blockers.map((blocker) => blocker.tag);
  assert.ok(tags.includes('catCafeNorth'));
  assert.ok(tags.includes('catCafeSouth'));
  assert.ok(tags.includes('catCafeEastGlass'));
  assert.equal(tags.filter((tag) => tag === 'catCafeWest').length, 2);
  assert.ok(tags.includes('catCafeDoorHead'));
  assert.ok(blockers.every((blocker) => blocker.x0 >= b.x0 - 0.2 && blocker.x1 <= b.x1 + 0.2));
  assert.ok(blockers.some((blocker) => blocker.tag === 'catCafeWest'
    && blocker.z1 <= d.z0 + 1e-9));
  assert.ok(blockers.some((blocker) => blocker.tag === 'catCafeWest'
    && blocker.z0 >= d.z1 - 1e-9));
});

test('the physical cafe door follows the visible panels and opens a passable gap', () => {
  const state = catCafeDoorState();
  const d = SITE.catCafe.door;
  const center = (d.z0 + d.z1) / 2;
  assert.equal(state.blockers[0].z1, center);
  assert.equal(state.blockers[1].z0, center);
  setCatCafeDoorOpen(state, 1);
  assert.ok(state.blockers[0].z1 < center - 0.8);
  assert.ok(state.blockers[1].z0 > center + 0.8);
  assert.equal(state.open, 1);
  setCatCafeDoorOpen(state, 0);
  assert.equal(state.blockers[0].z1, center);
  assert.equal(state.blockers[1].z0, center);
});

test('the door sensor follows the walking body instead of the chase camera', () => {
  assert.equal(catCafeDoorTarget(24.6, -12.2), 1);
  assert.equal(catCafeDoorTarget(21.4, -12.2), 0);
});

test('prism glass covers the west facade around the door and the full east facade', () => {
  const layout = catCafePrismLayout();
  assert.equal(layout.westNorth.count + layout.westSouth.count + layout.east.count > 100, true);
  assert.ok(layout.westNorth.transforms.every(({ z }) => z < SITE.catCafe.door.z0));
  assert.ok(layout.westSouth.transforms.every(({ z }) => z > SITE.catCafe.door.z1));
  assert.ok(layout.east.transforms.every(({ x }) => Math.abs(x - SITE.catCafe.building.x1) < 1e-9));
});

test('the cafe floor is flat and matches the east-bank walking height', () => {
  assert.equal(catCafeFloorY(34, -12), SITE.catCafe.floor);
  assert.equal(catCafeFloorY(25, -12), null);
});
