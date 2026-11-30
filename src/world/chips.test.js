import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Color, Vector3 } from 'three';
import { buildMerchandise, buildSku, rebuildMerchandise, SKUS } from './products.js';
import { buildChipBag } from './chips.js';

function oneBag(flavour = 0) {
  return buildMerchandise([{
    gx: 0, gz: 0, rot: 0, lx: 0, side: 1, y: 0,
    w: 0.215, d: 0.28, maxH: 0.3, cat: 'chips',
    seed: 11, noBack: true, l: flavour, u: 0,
  }], () => 0.5).geo;
}

function film(flavour) {
  const geo = oneBag(flavour).film;
  assert.ok(geo?.attributes.position?.count > 0, 'potato bags must use their own detailed printed film');
  return geo;
}

function snackBag({ depth = 0.5, noBack = true } = {}) {
  return buildMerchandise([{
    gx: 0, gz: 0, rot: 0, lx: 0, side: 1, y: 0,
    w: 0.215, d: depth, maxH: 0.3, cat: 'crackmen',
    seed: 11, noBack, l: 0, u: 0,
  }], () => 0.5).geo;
}

test('ordinary snack bags have enough stocked depth to read as filled film', () => {
  const bags = SKUS.filter(sku => sku.k === 'bag' && !sku.pk);
  assert.ok(bags.length > 30);
  for (const sku of bags) {
    const minimum = Math.ceil(sku.w * 560) / 1000;
    assert.ok(sku.d >= minimum, `${sku.n}: ${sku.d} m is thinner than ${minimum} m`);
  }
  assert.equal(SKUS[139].d, 0.112, 'the detailed potato bag already has the intended depth');
  assert.equal(SKUS[98].d, 0.075, 'bread packaging keeps its own pillow depth');
});

test('ordinary snack film is smoothly subdivided and keeps its full belly inside the stocked depth', () => {
  const geo = snackBag();
  assert.ok(geo.snack?.attributes.position?.count > 300, 'snack bodies need their own smooth film bucket');
  assert.equal(geo.label.attributes.position?.count ?? 0, 0, 'snack film must not fall back to the carton material');
  const sku = SKUS[205];
  geo.snack.computeBoundingBox();
  const size = geo.snack.boundingBox.getSize(new Vector3());
  assert.ok(size.z >= sku.d - 0.001 && size.z <= sku.d + 0.001,
    `film belly ${size.z} m must match stocked depth ${sku.d} m`);
  assert.ok(size.z >= 0.08, `soda crackers still read too flat at ${size.z} m`);
});

test('fuller snack bags keep both stocked rows inside the shelf and behind its front edge', () => {
  const geo = snackBag({ noBack: false }).snack;
  assert.ok(geo?.attributes.position?.count > 300);
  const bounds = new Box3().setFromBufferAttribute(geo.attributes.position);
  const size = bounds.getSize(new Vector3());
  assert.ok(size.z > 0.16, `two full rows need real depth, got ${size.z} m`);
  assert.ok(bounds.min.z > 0.045, `back row must clear the backboard: ${bounds.min.z} m`);
  assert.ok(bounds.max.z < 0.25, `front row must stay behind the shelf edge: ${bounds.max.z} m`);
});

test('potato packaging is batched as film rather than a label box with a tied cap', () => {
  const geo = oneBag();
  assert.ok(geo.film?.index?.count > 6000, 'curved bag and crimp detail need real surfaces');
  assert.ok(geo.film.index.count / 3 < 6500, 'detail must stay within the per-bag budget');
  assert.equal(geo.cap.attributes.position?.count ?? 0, 0, 'heat seals are not separate coloured knots');
  assert.equal(geo.label.attributes.position?.count ?? 0, 0);
});

test('inflated bag stays inside its shelf footprint and pinches into thin end seals', () => {
  const geo = film();
  geo.computeBoundingBox();
  const size = geo.boundingBox.getSize(new Vector3());
  assert.ok(size.y > 0.236 && size.y <= 0.2381, `height ${size.y}`);
  assert.ok(size.x > 0.165 && size.x <= 0.173, `width ${size.x}`);
  assert.ok(size.z > 0.105 && size.z < 0.115, `fuller inflated depth ${size.z}`);
  const p = geo.attributes.position;
  const middle = [], sealed = [];
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0.1 && p.getY(i) < 0.14) middle.push(p.getZ(i));
    if (p.getY(i) > 0.232) sealed.push(p.getZ(i));
    assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)));
  }
  assert.ok(Math.max(...sealed) - Math.min(...sealed) < 0.004, 'top seal should be a flat pressed film');
  assert.ok(Math.max(...middle) - Math.min(...middle) > 0.07);
});

test('heatseal silhouette has many physical teeth at both cut edges', () => {
  const p = film().attributes.position;
  for (const top of [false, true]) {
    const rows = new Map();
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (top ? y > 0.236 : y < 0.002) {
        const x = p.getX(i).toFixed(6);
        rows.set(x, top ? Math.max(rows.get(x) ?? -Infinity, y) : Math.min(rows.get(x) ?? Infinity, y));
      }
    }
    const edge = [...rows].sort(([a], [b]) => +a - +b).map(([, y]) => y);
    let extrema = 0;
    for (let i = 1; i < edge.length - 1; i++) {
      if ((edge[i] - edge[i - 1]) * (edge[i + 1] - edge[i]) < -1e-8) extrema++;
    }
    assert.ok(extrema >= 32, `actual cut-edge teeth ${extrema}`);
  }
});

test('side folds never invert film thickness and all side closures face outward', () => {
  for (let flavour = 0; flavour < 10; flavour++) {
    const geometry = buildChipBag({ w: 0.172, h: 0.238, d: 0.086, _i: 139 + flavour });
    const { position: p, uv } = geometry.attributes;
    const cell = (i) => Math.floor(uv.getX(i) * 4) + (3 - Math.floor(uv.getY(i) * 4)) * 4;
    const key = (i) => `${p.getX(i).toFixed(7)}|${p.getY(i).toFixed(7)}`;
    const back = new Map();
    for (let i = 0; i < p.count; i++) if (cell(i) === 10) back.set(key(i), p.getZ(i));
    for (let i = 0; i < p.count; i++) {
      if (cell(i) === flavour) assert.ok(p.getZ(i) - back.get(key(i)) > 0.0008, 'film must retain positive thickness');
    }
    let closures = 0;
    const a = new Vector3(), b = new Vector3(), c = new Vector3();
    const index = geometry.index;
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      const cells = ids.map(cell);
      const bodySide = cells.includes(flavour) && cells.includes(10);
      const sealSide = ids.every((j) => cell(j) === 11 && Math.abs(p.getX(j)) > 0.0859)
        && p.getX(ids[0]) === p.getX(ids[1]) && p.getX(ids[1]) === p.getX(ids[2]);
      if (!bodySide && !sealSide) continue;
      a.fromBufferAttribute(p, ids[0]);
      b.fromBufferAttribute(p, ids[1]);
      c.fromBufferAttribute(p, ids[2]);
      const outward = b.sub(a).cross(c.sub(a)).x * a.x;
      assert.ok(outward > 0, 'single-sided film closures must face outside');
      closures++;
    }
    assert.ok(closures >= 100);
    geometry.dispose();
  }
});

test('rear fin stays within the reserved central print gutter for every flavour', () => {
  for (let flavour = 0; flavour < 10; flavour++) {
    const geometry = buildChipBag({ w: 0.172, h: 0.238, d: 0.086, _i: 139 + flavour });
    const { position: p, uv } = geometry.attributes;
    const seam = [];
    for (let i = 0; i < p.count; i++) {
      const cell = Math.floor(uv.getX(i) * 4) + (3 - Math.floor(uv.getY(i) * 4)) * 4;
      if (cell === 11 && p.getY(i) > 0.05 && p.getY(i) < 0.19) seam.push(p.getX(i));
    }
    assert.ok(seam.length > 20);
    assert.ok(Math.max(...seam.map(Math.abs)) < 0.006, 'seam must not cover either printed column');
    assert.ok(Math.abs(Math.min(...seam) + Math.max(...seam)) < 0.00001);
    geometry.dispose();
  }
});

test('twelve potato flavours have separate high-resolution front cells and a real reverse panel', () => {
  const cells = new Set();
  for (let flavour = 0; flavour < 12; flavour++) {
    const { uv } = film(flavour).attributes;
    const found = new Set();
    for (let i = 0; i < uv.count; i++) {
      assert.ok(uv.getX(i) > 0 && uv.getX(i) < 1);
      assert.ok(uv.getY(i) > 0 && uv.getY(i) < 1);
      found.add(Math.floor(uv.getX(i) * 4) + (3 - Math.floor(uv.getY(i) * 4)) * 4);
    }
    const front = flavour < 10 ? flavour : flavour + 2;
    assert.ok(found.has(front), `front cell for flavour ${flavour}`);
    assert.ok(found.has(10), 'reverse has its own nutrition/barcode panel');
    cells.add(front);
  }
  assert.equal(cells.size, 12);
});

test('the three reference packages are stocked as real front facings on the entrance endcap', () => {
  const slots = [0, 1, 2].map(level => ({
    gx: -1.94, gz: -4.5, rot: Math.PI / 2, lx: 0, side: 1, y: 0.28 + level * 0.35,
    w: 0.874, d: 0.5, maxH: 0.28, cat: 'refpacks', seed: 41 + level, noBack: true, l: level, u: 0,
  }));
  const built = buildMerchandise(slots, () => 0.5);
  const front = built.placements.filter(placement => placement.row === 'front');
  const expected = [211, 212, 213];
  slots.forEach((slot, level) => {
    const facings = front.filter(placement =>
      Math.abs(placement.y - SKUS[placement.sku].h / 2 - slot.y) < 1e-6);
    assert.ok(facings.length >= 3, `level ${level} must have a visible facing block`);
    assert.ok(facings.every(placement => placement.sku === expected[level]),
      `level ${level} must show only reference SKU ${expected[level]}`);
    assert.ok(facings.every(placement => placement.snack === (expected[level] === 211)),
      `reference SKU ${expected[level]} must expose the correct pickup eligibility`);
  });
  assert.equal(new Set(front.map(placement => placement.sku)).size, 3,
    'the three-level feature stand must show all three references, not a shuffled repeat');
});

test('reference packages use dedicated silhouettes and high-resolution print geometry', () => {
  const expected = [
    { index: 211, bucket: 'refFilm', minHeight: 0.2, maxDepth: 0.09 },
    { index: 212, bucket: 'refFilm', minHeight: 0.2, maxDepth: 0.09 },
    { index: 213, bucket: 'refFilm', minHeight: 0.06, maxDepth: 0.05 },
  ];
  for (const item of expected) {
    const sku = SKUS[item.index];
    assert.ok(sku?.ref, `SKU ${item.index} must declare its reference print`);
    const parts = buildSku(sku);
    assert.ok(parts.some(part => part.bucket === item.bucket), `SKU ${item.index} must use the reference film bucket`);
    const body = parts.find(part => part.bucket === item.bucket).geo;
    body.computeBoundingBox();
    const size = body.boundingBox.getSize(new Vector3());
    assert.ok(size.y >= item.minHeight, `SKU ${item.index} lost package height: ${size.y}`);
    assert.ok(size.z <= item.maxDepth, `SKU ${item.index} exceeds shelf depth: ${size.z}`);
    assert.ok(body.attributes.position.count > 100, `SKU ${item.index} must not fall back to a flat card`);
    body.dispose();
  }
});

test('removing one reference facing leaves the other reference packages stocked', () => {
  const built = buildMerchandise([{
    gx: -1.94, gz: -4.5, rot: Math.PI / 2, lx: 0, side: 1, y: 0.63,
    w: 0.874, d: 0.5, maxH: 0.28, cat: 'refpacks',
    seed: 42, noBack: true, l: 1, u: 0,
  }], () => 0.5);
  const picked = built.placements[0];
  assert.equal(picked.sku, 212, 'the middle board must expose the noodle pouch reference');
  const reduced = rebuildMerchandise(built.placements, new Set([picked.id]));
  const count = geo => Object.values(geo).reduce((sum, geometry) =>
    sum + (geometry.attributes.position?.count ?? 0), 0);
  assert.ok(count(reduced) < count(built.geo), 'the picked reference package must leave the shelf');
  assert.ok(count(reduced) > count(built.geo) * 0.6, 'the rest of the reference facing block must remain');
});

test('new barbecue and sour-cream products retain all original catalogue entries', () => {
  assert.equal(SKUS[208].n, 'ソーダ亭 海苔');
  assert.equal(SKUS[209]?.n, 'ポテト スモークBBQ');
  assert.equal(SKUS[210]?.n, 'ポテト サワークリームオニオン');
  for (const sku of [...SKUS.slice(139, 149), ...SKUS.slice(209, 211)]) {
    const geometry = buildChipBag(sku);
    const size = geometry.boundingBox.getSize(new Vector3());
    assert.ok(sku.d >= 0.104, 'stock spacing must account for the fuller bag');
    assert.ok(size.z <= sku.d + 0.001, 'film stays within the depth used by stocking');
    geometry.dispose();
  }
});

test('heat seals match flavour colours while photo print is not tinted', () => {
  const geo = film(2);
  const { uv, color } = geo.attributes;
  assert.ok(color, 'film needs per-vertex seal colour');
  const seal = new Color(SKUS[141].g[0]);
  let sealed = 0;
  for (let i = 0; i < uv.count; i++) {
    const cell = Math.floor(uv.getX(i) * 4) + (3 - Math.floor(uv.getY(i) * 4)) * 4;
    const target = cell === 11 ? seal : new Color(0xffffff);
    assert.ok(Math.abs(color.getX(i) - target.r) < 1e-6);
    assert.ok(Math.abs(color.getY(i) - target.g) < 1e-6);
    assert.ok(Math.abs(color.getZ(i) - target.b) < 1e-6);
    if (cell === 11) sealed++;
  }
  assert.ok(sealed > 100);
});

function pickupSlot() {
  return [{
    gx: 2, gz: -3, rot: 0, lx: 1, side: 1, y: 0.4,
    w: 0.6, d: 0.28, maxH: 0.3, cat: 'chips',
    seed: 11, noBack: true, l: 0, u: 0,
  }];
}

test('merchandise placements expose stable world coordinates for nearby pickup', () => {
  const first = buildMerchandise(pickupSlot(), () => 0.5);
  const second = buildMerchandise(pickupSlot(), () => 0.5);
  assert.ok(first.placements.length >= 3, 'the fixture needs several facings to choose from');
  assert.deepEqual(first.placements.map(({ id, sku, x, y, z, yaw, row, snack }) =>
    ({ id, sku, x, y, z, yaw, row, snack })), second.placements.map(({ id, sku, x, y, z, yaw, row, snack }) =>
    ({ id, sku, x, y, z, yaw, row, snack })));
  const facing = first.placements[0];
  assert.equal(facing.id, 0);
  assert.equal(facing.sku, 139);
  assert.ok(Math.abs(facing.x - 2.798) < 1e-9);
  assert.ok(Math.abs(facing.y - 0.519) < 1e-9);
  assert.ok(Math.abs(facing.z + 2.93) < 1e-9);
  assert.equal(facing.yaw, 0);
  assert.equal(facing.row, 'front');
  assert.equal(facing.snack, true);
});

test('rebuilding merchandise preserves every facing and removes only the picked id', () => {
  const built = buildMerchandise(pickupSlot(), () => 0.5);
  const unchanged = rebuildMerchandise(built.placements, new Set());
  for (const bucket of Object.keys(built.geo)) {
    const before = built.geo[bucket].attributes.position;
    const after = unchanged[bucket].attributes.position;
    if (!before) {
      assert.equal(after, undefined, `${bucket} must stay empty`);
      continue;
    }
    assert.deepEqual([...after.array], [...before.array],
      `${bucket} must keep the original layout when nothing is excluded`);
  }
  const picked = built.placements[1].id;
  const reduced = rebuildMerchandise(built.placements, new Set([picked]));
  const count = geo => Object.values(geo).reduce((sum, g) => sum + (g.attributes.position?.count ?? 0), 0);
  assert.ok(count(reduced) < count(built.geo), 'taking one facing must remove its geometry');
  assert.ok(count(reduced) > count(built.geo) * 0.6, 'the rest of the shelf must remain stocked');
  for (const geo of Object.values(reduced)) {
    for (const value of geo.attributes.position?.array ?? []) assert.ok(Number.isFinite(value));
  }
});
