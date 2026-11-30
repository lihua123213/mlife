import test from 'node:test';
import assert from 'node:assert/strict';
import * as site from './site.js';
import { wet } from './core/wet.js';

test('the bicycle rack leaves the automatic-door walking lane clear', () => {
  const rack = site.SITE.fixtures.bikeRack;
  const rackRight = rack.x + (rack.count - 1) * rack.pitch + 0.6;
  assert.ok(rackRight < site.SITE.door.x0,
    `bicycle rack blocks the door lane: right=${rackRight}, door=${site.SITE.door.x0}`);
});

test('the wetness domain covers the tunnel and the expanded east bank', () => {
  assert.deepEqual(site.SITE.bounds, { x0: -42, x1: 46, z0: -34, z1: 22 });
  assert.deepEqual(site.SITE.catCafe.plot, { x0: 24, x1: 44, z0: -22, z1: -2 });
  assert.deepEqual(site.SITE.catCafe.building, { x0: 26, x1: 42, z0: -20, z1: -4 });
  assert.deepEqual(site.SITE.catCafe.eastBank, { x0: 24, x1: 46, z0: -24, z1: 3.3 });
  assert.equal(site.SITE.catCafe.floor, 0.15);
  assert.deepEqual(site.SPAN, { x: 562, z: 440 });
  assert.deepEqual(site.MASK_BOUNDS, { x0: -42, x1: 520, z0: -220, z1: 220 });
  assert.deepEqual(site.MASK_SPAN, { x: 562, z: 440 });
  assert.deepEqual(wet.uMaskDomain.value.toArray(), [-42, -220, 562, 440]);
});

test('mask UVs keep base coordinates valid and place the tunnel center inside the domain', () => {
  const uv = (x, z) => site.toMaskUV(x, z, { x: 0, y: 0 });
  assert.deepEqual(uv(-42, -34), { x: 0, y: 186 / 440 });
  assert.deepEqual(uv(24, 22), { x: 66 / 562, y: 242 / 440 });
  assert.deepEqual(uv(44, -22), { x: 86 / 562, y: 198 / 440 });
  assert.deepEqual(uv(-9, -6), { x: 33 / 562, y: 214 / 440 });
  for (const [x, z] of [[-42, -34], [44, -22], [-9, -6]]) {
    const point = uv(x, z);
    assert.ok(point.x >= 0 && point.x <= 1, `base x=${x} mapped outside the mask`);
    assert.ok(point.y >= 0 && point.y <= 1, `base z=${z} mapped outside the mask`);
  }

  const tunnel = uv(60, 9.25);
  assert.ok(tunnel.x > 0 && tunnel.x < 1, `tunnel x UV was ${tunnel.x}`);
  assert.ok(tunnel.y > 0 && tunnel.y < 1, `tunnel z UV was ${tunnel.y}`);
  assert.ok(Math.abs(tunnel.x - 102 / 562) < 1e-12);
  assert.ok(Math.abs(tunnel.y - 229.25 / 440) < 1e-12);
});
