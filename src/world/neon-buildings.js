import {
  BufferGeometry, CanvasTexture, ClampToEdgeWrapping, Color,
  CylinderGeometry, DataTexture, DoubleSide, Float32BufferAttribute, FrontSide, Group, InstancedMesh, LinearFilter,
  LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  PlaneGeometry, PointLight, Quaternion, RGBAFormat, SRGBColorSpace, TorusGeometry,
  UnsignedByteType, Vector3,
} from 'three';
import { SITE } from '../site.js';
import { applyPbr } from '../core/assets.js';
import { box, boxAt, mergeIndexed, metricUV } from '../core/geo.js';
import { makeWetSolid } from '../core/wet.js';
import { mulberry } from '../core/texutil.js';

const BASE_Y = SITE.neon.height + 0.16;
const CHUNK_SIZE = 256;
const CHUNK_ORIGIN_Z = SITE.neon.bounds.z0;
const SIDEWALK = 2.6;
const LOT_CLEARANCE = SIDEWALK + 0.55;
const RECESS = 0.24;
const SIGN_TEXTS = [
  'コンビニ', '居酒屋', 'カラオケ', 'ホテル', '薬局', 'バー', 'ネオン', '24H',
  '夜食堂', '喫茶 青空', '電気 ミナミ', 'ラーメン', 'おでん', '本屋', 'CD 中古',
  '寿司', '定食', '駐車場', '民宿', 'ネオン商局',
];
const SIGN_COLORS = [0x36ddea, 0xf05aaf, 0xffb347, 0x86e6b1];
const WALL_COLORS = [0xe0d6c8, 0xc8d2d8, 0xe4e0d7, 0xb0bac2, 0xd2c2b2, 0xc2cec8];

function pbr(options, set, normalScale = 0.85) {
  return applyPbr(makeWetSolid(options), set, { normalScale });
}

// Split a wall into real piers and spandrels around openings. The dark glazing is
// a separate surface set behind these panels, never a decal on a solid box.
function pierce(u0, u1, v0, v1, holes) {
  if (!holes.length) return [{ u0, u1, v0, v1 }];
  const cuts = [...new Set([u0, u1, ...holes.flatMap((h) => [h.u0, h.u1])])]
    .sort((a, b) => a - b);
  const panels = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    if (b - a < 0.005) continue;
    const hits = holes.filter((h) => h.u0 < b - 1e-6 && h.u1 > a + 1e-6)
      .sort((p, q) => p.v0 - q.v0);
    let v = v0;
    for (const hole of hits) {
      if (hole.v0 > v + 1e-6) panels.push({ u0: a, u1: b, v0: v, v1: hole.v0 });
      v = Math.max(v, hole.v1);
    }
    if (v < v1 - 1e-6) panels.push({ u0: a, u1: b, v0: v, v1 });
  }
  return panels;
}

function insetRect(rect, x, z) {
  const dx = Math.min(x, (rect.x1 - rect.x0) * 0.16);
  const dz = Math.min(z, (rect.z1 - rect.z0) * 0.16);
  return { x0: rect.x0 + dx, x1: rect.x1 - dx, z0: rect.z0 + dz, z1: rect.z1 - dz };
}

function rectDistance(a, b) {
  const dx = Math.max(b.x0 - a.x1, a.x0 - b.x1, 0);
  const dz = Math.max(b.z0 - a.z1, a.z0 - b.z1, 0);
  return Math.hypot(dx, dz);
}

function overlaps(a, b) {
  return Math.max(a.x0, b.x0) < Math.min(a.x1, b.x1)
    && Math.max(a.z0, b.z0) < Math.min(a.z1, b.z1);
}

function blockCells(roads, bounds) {
  const xs = new Set([bounds.x0, bounds.x1]);
  const zs = new Set([bounds.z0, bounds.z1]);
  for (const road of roads) {
    for (const x of [road.x0 - LOT_CLEARANCE, road.x1 + LOT_CLEARANCE]) {
      if (x > bounds.x0 && x < bounds.x1) xs.add(x);
    }
    for (const z of [road.z0 - LOT_CLEARANCE, road.z1 + LOT_CLEARANCE]) {
      if (z > bounds.z0 && z < bounds.z1) zs.add(z);
    }
  }
  const xa = [...xs].sort((a, b) => a - b);
  const za = [...zs].sort((a, b) => a - b);
  const cells = [];
  for (let i = 0; i < xa.length - 1; i++) {
    for (let j = 0; j < za.length - 1; j++) {
      const cell = { x0: xa[i], x1: xa[i + 1], z0: za[j], z1: za[j + 1] };
      if (cell.x1 - cell.x0 < 7 || cell.z1 - cell.z0 < 7) continue;
      if (cell.x1 <= SITE.neon.ramp.x1) continue;
      if (roads.some((road) => overlaps(cell, {
        x0: road.x0 - LOT_CLEARANCE, x1: road.x1 + LOT_CLEARANCE,
        z0: road.z0 - LOT_CLEARANCE, z1: road.z1 + LOT_CLEARANCE,
      }))) continue;
      cells.push(cell);
    }
  }
  return cells;
}

function splitBlock(cell, seed) {
  const w = cell.x1 - cell.x0;
  const d = cell.z1 - cell.z0;
  const rnd = mulberry(seed);
  let cols;
  let rows;
  if (w > 70) {
    if (d > 38) { cols = 5; rows = 2; }
    else if (d > 24) { cols = 6; rows = 1; }
    else { cols = 4; rows = 1; }
  } else if (d > 38) {
    cols = 1; rows = 3;
  } else if (d > 24) {
    cols = 1; rows = 2;
  } else {
    cols = 1; rows = 1;
  }
  const margin = 0.42;
  const gap = 0.92;
  const lotW = (w - margin * 2 - gap * (cols - 1)) / cols;
  const lotD = (d - margin * 2 - gap * (rows - 1)) / rows;
  const lots = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const jitterW = (rnd() - 0.5) * Math.min(1.2, lotW * 0.08);
      const jitterD = (rnd() - 0.5) * Math.min(1.0, lotD * 0.07);
      const x0 = cell.x0 + margin + col * (lotW + gap);
      const z0 = cell.z0 + margin + row * (lotD + gap);
      lots.push({
        x0, x1: Math.min(cell.x1 - margin, x0 + lotW + jitterW),
        z0, z1: Math.min(cell.z1 - margin, z0 + lotD + jitterD),
        seed: 1320 + seed * 31 + row * 17 + col * 7,
      });
    }
  }
  return lots;
}

function frontForLot(lot, roads) {
  const cx = (lot.x0 + lot.x1) / 2;
  const cz = (lot.z0 + lot.z1) / 2;
  let best = null;
  for (const road of roads) {
    const distance = rectDistance(lot, road);
    if (best && distance >= best.distance) continue;
    let front;
    if (cx < road.x0) front = 'east';
    else if (cx > road.x1) front = 'west';
    else if (cz < road.z0) front = 'south';
    else front = 'north';
    best = { front, distance, road };
  }
  return best;
}

function makeLayout(roads, bounds) {
  const main = roads.find((road) => road.name === 'main') || roads[0];
  const lots = blockCells(roads, bounds).flatMap((cell, index) => splitBlock(cell, 901 + index * 19));
  return lots.map((lot, index) => {
    const rnd = mulberry(lot.seed);
    const nearest = frontForLot(lot, roads);
    const width = lot.x1 - lot.x0;
    const depth = lot.z1 - lot.z0;
    const mainDistance = rectDistance(lot, main);
    const detail = mainDistance <= 22 ? 'high' : mainDistance <= 78 ? 'moderate' : 'far';
    let kind;
    if (detail === 'high') kind = rnd() < 0.72 ? 'shophouse' : 'midrise';
    else if (detail === 'moderate') kind = rnd() < 0.50 ? 'shophouse' : rnd() < 0.72 ? 'midrise' : 'setbackTower';
    else kind = rnd() < 0.14 ? 'shophouse' : rnd() < 0.42 ? 'midrise' : 'setbackTower';
    const height = kind === 'shophouse'
      ? 8.6 + rnd() * 4.6
      : kind === 'midrise' ? 17 + rnd() * 10.8 : 31 + rnd() * 13.5;
    return {
      ...lot, index, class: kind, height, detail, front: nearest.front,
      roadDistance: nearest.distance, wallColor: WALL_COLORS[index % WALL_COLORS.length],
      windows: 0, balconies: 0, signs: 0,
    };
  }).sort((a, b) => a.z0 - b.z0 || a.x0 - b.x0 || a.z1 - b.z1);
}

function makeTiers(spec) {
  const rnd = mulberry(spec.seed + 51);
  const top = BASE_Y + spec.height - 0.55;
  const base = { ...spec };
  if (spec.class === 'shophouse') {
    const first = 3.9 + rnd() * 0.25;
    const tiers = [
      { ...base, y0: BASE_Y, y1: BASE_Y + first, ground: true },
      { ...insetRect(base, 0.42 + rnd() * 0.34, 0.38 + rnd() * 0.28), y0: BASE_Y + first, y1: top },
    ];
    if (spec.height > 11.4 && rnd() > 0.45) {
      tiers.push({ ...insetRect(tiers[1], 0.28, 0.24), y0: top - 0.72, y1: top, solid: true });
      tiers[1].y1 = top - 0.72;
    }
    return tiers;
  }
  if (spec.class === 'midrise') {
    const first = 4.15 + rnd() * 0.35;
    const middle = BASE_Y + (top - BASE_Y) * (0.64 + rnd() * 0.08);
    return [
      { ...base, y0: BASE_Y, y1: BASE_Y + first, ground: true },
      { ...insetRect(base, 0.72, 0.62 + rnd() * 0.24), y0: BASE_Y + first, y1: middle },
      { ...insetRect(base, 1.18 + rnd() * 0.28, 1.05 + rnd() * 0.32), y0: middle, y1: top },
    ];
  }
  const first = 4.8 + rnd() * 0.5;
  const a = BASE_Y + (top - BASE_Y) * 0.40;
  const b = BASE_Y + (top - BASE_Y) * (0.69 + rnd() * 0.05);
  return [
    { ...base, y0: BASE_Y, y1: BASE_Y + first, ground: true },
    { ...insetRect(base, 0.92 + rnd() * 0.34, 0.86 + rnd() * 0.30), y0: BASE_Y + first, y1: a },
    { ...insetRect(base, 1.62 + rnd() * 0.34, 1.48 + rnd() * 0.36), y0: a, y1: b },
    { ...insetRect(base, 2.18 + rnd() * 0.34, 2.02 + rnd() * 0.34), y0: b, y1: top },
  ];
}

function faceFor(rect, side) {
  if (side === 'south') return { axis: 'x', fixed: rect.z1, sign: 1, u0: rect.x0, u1: rect.x1, yaw: 0, side };
  if (side === 'north') return { axis: 'x', fixed: rect.z0, sign: -1, u0: rect.x0, u1: rect.x1, yaw: Math.PI, side };
  if (side === 'east') return { axis: 'z', fixed: rect.x1, sign: 1, u0: rect.z0, u1: rect.z1, yaw: Math.PI / 2, side };
  return { axis: 'z', fixed: rect.x0, sign: -1, u0: rect.z0, u1: rect.z1, yaw: -Math.PI / 2, side };
}

function facePoint(face, u, y, offset = 0) {
  return face.axis === 'x'
    ? new Vector3(u, y, face.fixed + face.sign * offset)
    : new Vector3(face.fixed + face.sign * offset, y, u);
}

function faceBoxGeometry(w, h, d, face) {
  const geometry = box(w, h, d, { metres: 1.4 });
  if (face.axis === 'z') geometry.rotateY(Math.PI / 2);
  return geometry;
}

function tintGeometry(geometry, color) {
  const c = new Color(color);
  const values = new Float32Array(geometry.attributes.position.count * 3);
  for (let i = 0; i < geometry.attributes.position.count; i++) {
    values[i * 3] = c.r;
    values[i * 3 + 1] = c.g;
    values[i * 3 + 2] = c.b;
  }
  geometry.setAttribute('color', (geometry.attributes.color
    ? geometry.attributes.color
    : new (geometry.attributes.position.constructor)(values, 3)));
  return geometry;
}

function addFaceBox(buckets, name, face, w, h, d, u, y, offset) {
  const geometry = faceBoxGeometry(w, h, d, face);
  geometry.translate(...facePoint(face, u, y, offset).toArray());
  buckets.push(name, geometry);
}

// Eight triangles form all four jamb/head/sill returns. They preserve the real
// 24 cm reveal depth without spending 48 triangles on four opaque boxes.
function revealGeometry(face, hole) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const quad = (a, b, c, d, desired) => {
    const base = positions.length / 3;
    const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    const order = normal.dot(desired) < 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const point of order) positions.push(...point.toArray());
    uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base + 3, base + 4, base + 5);
  };
  const tangent = face.axis === 'x' ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
  quad(
    facePoint(face, hole.u0, hole.v0, 0), facePoint(face, hole.u0, hole.v0, -RECESS),
    facePoint(face, hole.u0, hole.v1, -RECESS), facePoint(face, hole.u0, hole.v1, 0), tangent,
  );
  quad(
    facePoint(face, hole.u1, hole.v0, -RECESS), facePoint(face, hole.u1, hole.v0, 0),
    facePoint(face, hole.u1, hole.v1, 0), facePoint(face, hole.u1, hole.v1, -RECESS),
    tangent.clone().negate(),
  );
  quad(
    facePoint(face, hole.u0, hole.v0, 0), facePoint(face, hole.u1, hole.v0, 0),
    facePoint(face, hole.u1, hole.v0, -RECESS), facePoint(face, hole.u0, hole.v0, -RECESS),
    new Vector3(0, 1, 0),
  );
  quad(
    facePoint(face, hole.u0, hole.v1, -RECESS), facePoint(face, hole.u1, hole.v1, -RECESS),
    facePoint(face, hole.u1, hole.v1, 0), facePoint(face, hole.u0, hole.v1, 0),
    new Vector3(0, -1, 0),
  );
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function barBetween(buckets, name, a, b, radius = 0.035, segments = 8) {
  const direction = new Vector3().subVectors(b, a);
  const length = direction.length();
  if (length < 0.001) return;
  const geometry = metricUV(new CylinderGeometry(radius, radius, length, segments), 0.8);
  const quaternion = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize());
  geometry.applyQuaternion(quaternion);
  geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  buckets.push(name, geometry);
}

function signAtlas() {
  const cols = 4;
  const rows = 5;
  const cellW = 256;
  const cellH = 128;
  const width = cols * cellW;
  const height = rows * cellH;
  if (typeof document !== 'undefined') {
    const element = document.createElement('canvas');
    element.width = width;
    element.height = height;
    const ctx = element.getContext('2d');
    SIGN_TEXTS.forEach((text, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = col * cellW;
      const y = row * cellH;
      const color = `#${SIGN_COLORS[index % SIGN_COLORS.length].toString(16).padStart(6, '0')}`;
      const gradient = ctx.createLinearGradient(x, y, x + cellW, y + cellH);
      gradient.addColorStop(0, '#07141d');
      gradient.addColorStop(1, '#102431');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, cellW, cellH);
      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.strokeRect(x + 5, y + 5, cellW - 10, cellH - 10);
      ctx.shadowColor = color;
      ctx.shadowBlur = 15;
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let size = text.length > 6 ? 52 : 67;
      ctx.font = `700 ${size}px "Noto Sans JP", "Yu Gothic", "Hiragino Kaku Gothic ProN", sans-serif`;
      while (ctx.measureText(text).width > cellW - 34 && size > 24) {
        size -= 4;
        ctx.font = `700 ${size}px "Noto Sans JP", "Yu Gothic", sans-serif`;
      }
      ctx.fillText(text, x + cellW / 2, y + cellH * 0.47);
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(220,242,247,0.70)';
      ctx.font = '500 16px sans-serif';
      ctx.fillText(`MINAMI DISTRICT  •  0${index + 1}`, x + cellW / 2, y + cellH - 19);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      for (let line = 0; line < 7; line++) ctx.fillRect(x + 12, y + 14 + line * 15, 2, 8);
    });
    const texture = new CanvasTexture(element);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
  }

  // Node has no DOM canvas. Keep the same atlas contract with generated pixels;
  // browser builds take the font-rasterized branch above.
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < SIGN_TEXTS.length; index++) {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const color = new Color(SIGN_COLORS[index % SIGN_COLORS.length]);
    for (let py = 0; py < cellH; py++) {
      for (let px = 0; px < cellW; px++) {
        const offset = ((row * cellH + py) * width + col * cellW + px) * 4;
        const border = px < 5 || py < 5 || px >= cellW - 5 || py >= cellH - 5;
        const glyph = py > 28 && py < 94 && px > 24 && px < cellW - 24
          && ((px + Math.floor(py / 9) * 11 + index * 7) % 29 < 15);
        data[offset] = border || glyph ? color.r * 255 : 8;
        data[offset + 1] = border || glyph ? color.g * 255 : 20;
        data[offset + 2] = border || glyph ? color.b * 255 : 29;
        data[offset + 3] = 255;
      }
    }
  }
  const texture = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function acGeometry() {
  const parts = [];
  parts.push(boxAt(1, 0.62, 0.48, 0, 0.31, 0, { metres: 0.7 }));
  parts.push(boxAt(0.88, 0.035, 0.035, 0, 0.15, 0.255, { metres: 0.5 }));
  parts.push(boxAt(0.88, 0.035, 0.035, 0, 0.47, 0.255, { metres: 0.5 }));
  for (let i = 0; i < 6; i++) {
    parts.push(boxAt(0.80, 0.018, 0.025, 0, 0.20 + i * 0.045, 0.26, { metres: 0.5 }));
  }
  const fan = new CylinderGeometry(0.145, 0.145, 0.035, 18);
  fan.rotateX(Math.PI / 2);
  fan.translate(0, 0.34, 0.272);
  parts.push(metricUV(fan, 0.5));
  const guard = new TorusGeometry(0.17, 0.015, 6, 20);
  guard.translate(0, 0.34, 0.295);
  parts.push(metricUV(guard, 0.5));
  for (const x of [-0.42, 0.42]) {
    parts.push(boxAt(0.05, 0.45, 0.09, x, 0.225, -0.26, { metres: 0.6 }));
  }
  return mergeIndexed(parts);
}

class GeometryBuckets {
  constructor() {
    this.geometries = new Map();
    this.geometryMaterials = new WeakMap();
    this.materials = new Map();
    this.options = new Map();
  }

  push(name, geometry, material, options = {}) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    const x = Math.floor((bounds.min.x + bounds.max.x) / (2 * CHUNK_SIZE));
    const z = Math.floor(((bounds.min.z + bounds.max.z) / 2 - CHUNK_ORIGIN_Z) / CHUNK_SIZE);
    const key = `x${x}_z${z}`;
    if (!this.geometries.has(key)) this.geometries.set(key, new Map());
    const chunk = this.geometries.get(key);
    if (!chunk.has(name)) chunk.set(name, []);
    chunk.get(name).push(geometry);
    if (material) {
      this.geometryMaterials.set(geometry, material);
      this.materials.set(name, material);
    }
    this.options.set(name, options);
  }

  setMaterial(name, material) {
    this.materials.set(name, material);
  }

  setOptions(name, options) {
    this.options.set(name, options);
  }

  flush(root) {
    const groups = new Map();
    for (const [key, chunks] of this.geometries) {
      const group = new Group();
      const [x, z] = key.slice(1).split('_z').map(Number);
      group.name = `neonBuildingChunk_${key}`;
      group.userData.spatialChunk = { x, z, size: CHUNK_SIZE, originZ: CHUNK_ORIGIN_Z };
      group.userData.static = true;
      group.userData.interactive = false;
      groups.set(key, group);
      root.add(group);
      const materialBatches = new Map();
      for (const [name, geometries] of chunks) {
        for (const geometry of geometries) {
          const material = this.geometryMaterials.get(geometry) || this.materials.get(name);
          if (!material) throw new Error(`Missing architectural material for ${key}/${name}`);
          if (!materialBatches.has(material.uuid)) {
            materialBatches.set(material.uuid, {
              material, geometries: [], names: [], ranges: new Map(), vertexCount: 0,
              options: this.options.get(name),
            });
          }
          const batch = materialBatches.get(material.uuid);
          const start = batch.vertexCount;
          const count = geometry.attributes.position.count;
          batch.geometries.push(geometry);
          batch.vertexCount += count;
          if (!batch.ranges.has(name)) batch.ranges.set(name, []);
          batch.ranges.get(name).push([start, count]);
          if (!batch.names.includes(name)) batch.names.push(name);
        }
      }
      for (const { material, geometries, names, ranges, options } of materialBatches.values()) {
        const merged = geometries.length === 1 ? geometries[0] : mergeIndexed(geometries);
        const mesh = new Mesh(merged, material);
        mesh.name = material.name;
        mesh.castShadow = !material.transparent && options?.cast !== false;
        mesh.receiveShadow = options?.receive !== false;
        mesh.userData.static = true;
        mesh.userData.interactive = false;
        mesh.userData.spatialChunk = group.userData.spatialChunk;
        mesh.userData.buckets = names;
        mesh.userData.bucketRanges = Object.fromEntries(ranges);
        group.add(mesh);
        for (const geometry of geometries) if (geometry !== merged) geometry.dispose();
      }
    }
    return groups;
  }
}

export function buildNeonBuildings({ sets, roads = SITE.neon.roads, bounds = SITE.neon.bounds } = {}) {
  sets = sets || {};
  const root = new Group();
  root.name = 'neonBuildings';
  root.userData.static = true;
  root.userData.interactive = false;
  root.userData.kind = 'staticArchitecture';

  const materials = {
    wall: pbr({
      color: 0xffffff, roughness: 0.86, metalness: 0.02, wetDark: 0.34, wetRough: 0.27,
      emissive: 0x334b63, emissiveIntensity: 0.48,
    }, sets.wall || sets.sidewalk, 0.9),
    concrete: pbr({ color: 0x8c9294, roughness: 0.90, metalness: 0.01, wetDark: 0.42, wetRough: 0.24 }, sets.wall || sets.sidewalk, 0.9),
    tile: pbr({ color: 0xa8a79f, roughness: 0.79, metalness: 0.03, wetDark: 0.48, wetRough: 0.18 }, sets.tile || sets.wall || sets.sidewalk, 0.75),
    metal: pbr({ color: 0x79838b, roughness: 0.48, metalness: 0.76, wetDark: 0.55, wetRough: 0.15, envIntensity: 1.1 }, sets.metal, 0.65),
    darkMetal: pbr({ color: 0x17212a, roughness: 0.54, metalness: 0.70, wetDark: 0.52, wetRough: 0.16 }, sets.metal || sets.grate, 0.7),
    grate: pbr({ color: 0x46515a, roughness: 0.62, metalness: 0.64, wetDark: 0.50, wetRough: 0.15 }, sets.grate || sets.metal, 0.8),
    roof: pbr({ color: 0x4c565e, roughness: 0.93, metalness: 0.02, wetDark: 0.58, wetRough: 0.20 }, sets.asphalt || sets.wall, 1.0),
    interior: new MeshStandardMaterial({ color: 0x090f15, roughness: 0.94, metalness: 0.02 }),
    windowWarm: new MeshBasicMaterial({
      color: 0xffc27a, transparent: true, opacity: 0.52, depthWrite: false,
      side: DoubleSide, toneMapped: false,
    }),
    windowCool: new MeshBasicMaterial({
      color: 0x8fd8e8, transparent: true, opacity: 0.46, depthWrite: false,
      side: DoubleSide, toneMapped: false,
    }),
    glass: new MeshPhysicalMaterial({
      color: 0x0b1b25, roughness: 0.12, metalness: 0.55,
      clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.8,
      transparent: false, opacity: 1, side: FrontSide, depthWrite: true, forceSinglePass: true,
    }),
    balconyGlass: new MeshPhysicalMaterial({
      color: 0x273e46, roughness: 0.10, metalness: 0.48,
      clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.65,
      transparent: false, opacity: 1, side: FrontSide, depthWrite: true, forceSinglePass: true,
    }),
    storefront: new MeshPhysicalMaterial({
      color: 0x07151d, roughness: 0.10, metalness: 0.60,
      clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.9,
      transparent: false, opacity: 1, side: FrontSide, depthWrite: true, forceSinglePass: true,
    }),
    awning: pbr({ color: 0x183c45, roughness: 0.72, metalness: 0.18, wetDark: 0.42, wetRough: 0.17 }, sets.metal, 0.8),
    tank: pbr({ color: 0x9ba4a5, roughness: 0.57, metalness: 0.52, wetDark: 0.52, wetRough: 0.16 }, sets.metal, 0.7),
    display: new MeshStandardMaterial({
      color: 0xffffff, roughness: 0.70, metalness: 0.02, vertexColors: true,
      emissive: 0x5a3b14, emissiveIntensity: 0.24,
    }),
  };
  materials.wall.vertexColors = true;

  const atlas = signAtlas();
  materials.sign = new MeshStandardMaterial({
    map: atlas, emissiveMap: atlas, emissive: 0xffffff, emissiveIntensity: 2.15,
    roughness: 0.40, metalness: 0.06, side: DoubleSide,
  });
  materials.poster = new MeshStandardMaterial({
    map: atlas, emissiveMap: atlas, emissive: 0xffffff, emissiveIntensity: 0.34,
    roughness: 0.66, metalness: 0.01, side: DoubleSide,
  });
  materials.neon = SIGN_COLORS.map((color) => new MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: 4.0, roughness: 0.32, metalness: 0.08,
  }));
  Object.entries({
    wall: 'neonBuildingWallPanels',
    concrete: 'neonBuildingConcrete',
    tile: 'neonBuildingWindowSills',
    metal: 'neonBuildingRooftopMetal',
    darkMetal: 'neonBuildingFramesAndMetalwork',
    roof: 'neonBuildingRoofSurfaces',
    interior: 'neonBuildingInnerCore',
    windowWarm: 'neonBuildingLitWindowsWarm',
    windowCool: 'neonBuildingLitWindowsCool',
    glass: 'neonBuildingRecessedGlass',
    balconyGlass: 'neonBuildingBalconyGlass',
    storefront: 'neonBuildingStorefrontGlass',
    awning: 'neonBuildingAwnings',
    tank: 'neonBuildingRoofEquipment',
    sign: 'neonBuildingSignFaces',
    grate: 'neonBuildingACUnits',
    poster: 'neonBuildingWallPosters',
    display: 'neonBuildingStorefrontDisplays',
  }).forEach(([key, name]) => { materials[key].name = name; });
  materials.neon.forEach((material, index) => {
    material.name = index === 0 ? 'neonBuildingNeonTrim' : `neonBuildingNeonTrim_${index}`;
  });

  const buckets = new GeometryBuckets();
  const acMatrices = [];
  const features = {
    storefronts: 0, awnings: 0, cornices: 0, parapets: 0, waterTanks: 0,
    acUnits: 0, antennae: 0, drainpipes: 0, setbacks: 0, recessDepth: RECESS,
    litWindows: 0, upperWindows: 0, upperLitWindows: 0,
    bladeSigns: 0, storefrontDisplays: 0, entranceCanopies: 0,
    serviceDoors: 0, rollerShutters: 0, wallPosters: 0, electricalConduits: 0,
    facadePilasters: 0, gantrySigns: 0, sideFacadeFixtures: 0,
  };
  const colliders = [];
  const layout = [];
  const usedSignTexts = new Set();
  const stats = { buildings: 0, windows: 0, balconies: 0, signs: 0, meshes: 0, triangles: 0 };
  const accentCandidates = [];

  const wall = (geometry, color) => buckets.push('neonBuildingWallPanels', tintGeometry(geometry, color), materials.wall);
  const concrete = (geometry) => buckets.push('neonBuildingFloorSlabs', geometry, materials.concrete);
  const metal = (geometry) => buckets.push('neonBuildingRooftopMetal', geometry, materials.metal);

  function addPoster(spec, face, u, y, w, h, textIndex) {
    const geometry = new PlaneGeometry(w, h);
    const col = textIndex % 4;
    const row = Math.floor(textIndex / 4);
    const uv = geometry.attributes.uv;
    uv.setXY(0, (col + 0.04) / 4, 1 - (row + 0.05) / 5);
    uv.setXY(1, (col + 0.04) / 4, 1 - (row + 0.95) / 5);
    uv.setXY(2, (col + 0.96) / 4, 1 - (row + 0.05) / 5);
    uv.setXY(3, (col + 0.96) / 4, 1 - (row + 0.95) / 5);
    geometry.rotateY(face.yaw);
    geometry.translate(...facePoint(face, u, y, 0.205).toArray());
    buckets.push('neonBuildingWallPosters', geometry, materials.poster, { cast: false });
    features.wallPosters++;
  }

  function addStorefrontDisplay(spec, face, hole) {
    const w = hole.u1 - hole.u0;
    const mid = (hole.u0 + hole.u1) / 2;
    const lower = hole.v0 + 0.25;
    const upper = hole.v1 - 0.22;
    for (const y of [lower + 0.05, lower + (upper - lower) * 0.52]) {
      const shelf = faceBoxGeometry(w - 0.18, 0.045, 0.055, face);
      shelf.translate(...facePoint(face, mid, y, -0.135).toArray());
      buckets.push('neonBuildingStorefrontDisplays', tintGeometry(shelf, 0xffffff), materials.display, { cast: false });
    }
    const colours = [0xe4b85d, 0xd65e67, 0x68a9a1, 0xe8ded0, 0x779ac4, 0xb375a3];
    const shelves = [lower + 0.23, lower + (upper - lower) * 0.52 + 0.22];
    for (const [row, shelf] of shelves.entries()) {
      const count = Math.max(3, Math.min(8, Math.round(w / 0.42)));
      for (let i = 0; i < count; i++) {
        const itemW = Math.min(0.28, (w - 0.28) / count * 0.66);
        const itemH = 0.20 + ((i + row + spec.index) % 3) * 0.075;
        const geometry = faceBoxGeometry(itemW, itemH, 0.045, face);
        geometry.translate(...facePoint(face,
          hole.u0 + 0.18 + (w - 0.36) * (i + 0.5) / count,
          shelf + itemH / 2, -0.125).toArray());
        buckets.push('neonBuildingStorefrontDisplays', tintGeometry(geometry,
          colours[(i + row * 2 + spec.index) % colours.length]), materials.display, { cast: false });
      }
    }
    features.storefrontDisplays++;
  }

  function addWindow(spec, face, hole, detail) {
    const w = hole.u1 - hole.u0;
    const h = hole.v1 - hole.v0;
    const mid = (hole.u0 + hole.u1) / 2;
    const cy = (hole.v0 + hole.v1) / 2;
    const storefront = !!hole.storefront;
    if (storefront) features.storefronts++;
    else {
      stats.windows++;
      if (hole.floor > 0) features.upperWindows++;
    }
    spec.windows += storefront ? 0 : 1;

    const glassGeometry = new PlaneGeometry(w - 0.10, h - 0.10);
    glassGeometry.rotateY(face.yaw);
    glassGeometry.translate(...facePoint(face, mid, cy, -RECESS).toArray());
    buckets.push(storefront ? 'neonBuildingStorefrontGlass'
      : hole.balcony ? 'neonBuildingBalconyDoors' : 'neonBuildingRecessedGlass',
    glassGeometry, storefront ? materials.storefront : materials.glass, { cast: false });

    const glowSeed = spec.index * 11 + hole.floor * 7 + hole.bay * 3 + face.side.charCodeAt(0);
    const litThreshold = hole.floor === 0 ? 4 : 7;
    if (storefront || glowSeed % 10 < litThreshold) {
      const glowGeometry = new PlaneGeometry(Math.max(0.2, w - 0.18), Math.max(0.2, h - 0.18));
      glowGeometry.rotateY(face.yaw);
      glowGeometry.translate(...facePoint(face, mid, cy, -0.18).toArray());
      buckets.push(glowSeed % 3 === 0 ? 'neonBuildingLitWindowsCool' : 'neonBuildingLitWindowsWarm',
        glowGeometry, glowSeed % 3 === 0 ? materials.windowCool : materials.windowWarm, { cast: false });
      features.litWindows++;
      if (!storefront && hole.floor > 0) features.upperLitWindows++;
    }

    const frame = 0.075;
    const frameName = storefront ? 'neonBuildingStorefrontFrames' : 'neonBuildingWindowFrames';
    addFaceBox(buckets, frameName, face, frame, h + 0.12, 0.12, hole.u0 + frame / 2, cy, 0.025);
    addFaceBox(buckets, frameName, face, frame, h + 0.12, 0.12, hole.u1 - frame / 2, cy, 0.025);
    addFaceBox(buckets, frameName, face, w, frame, 0.12, mid, hole.v0 + frame / 2, 0.025);
    addFaceBox(buckets, frameName, face, w, frame, 0.12, mid, hole.v1 - frame / 2, 0.025);
    if (w > 1.25 || storefront) {
      addFaceBox(buckets, frameName, face, 0.055, h, 0.10, mid, cy, 0.045);
    }
    if (storefront) addStorefrontDisplay(spec, face, hole);
    if (storefront && h > 1.8) {
      addFaceBox(buckets, frameName, face, w, 0.055, 0.10, mid, hole.v0 + 1.75, 0.045);
      addFaceBox(buckets, 'neonBuildingStorefrontFrames', face, w - 0.12, 0.20, 0.07,
        mid, hole.v0 + 0.13, 0.015);
      addFaceBox(buckets, 'neonBuildingStorefrontFrames', face, 0.035, 0.34, 0.055,
        mid + 0.13, hole.v0 + 1.05, 0.11);
    }

    buckets.push('neonBuildingRevealReturns', revealGeometry(face, hole), materials.concrete);

    if (!storefront) {
      addFaceBox(buckets, 'neonBuildingWindowSills', face, w + 0.28, 0.11, 0.34,
        mid, hole.v0 - 0.075, 0.12);
    }

    if (hole.balcony) addBalcony(spec, face, hole, detail);
  }

  function addBalcony(spec, face, hole, detail) {
    stats.balconies++;
    spec.balconies++;
    const w = hole.u1 - hole.u0 + 0.46;
    const mid = (hole.u0 + hole.u1) / 2;
    const floor = hole.v0 - 0.10;
    const railY = floor + 1.02;
    addFaceBox(buckets, 'neonBuildingBalconySlabs', face, w, 0.14, 0.96, mid, floor - 0.05, 0.48);
    addFaceBox(buckets, 'neonBuildingBalconyRails', face, w, 0.065, 0.065, mid, railY, 0.94);
    addFaceBox(buckets, 'neonBuildingBalconyRails', face, w, 0.045, 0.045, mid, floor + 0.20, 0.94);
    const posts = detail === 'high' ? 4 : 3;
    for (let i = 0; i < posts; i++) {
      const u = hole.u0 - 0.23 + (w - 0.06) * i / (posts - 1);
      addFaceBox(buckets, 'neonBuildingBalconyRails', face, 0.045, 0.98, 0.045, u, floor + 0.51, 0.94);
    }
    addFaceBox(buckets, 'neonBuildingBalconyGlass', face, w - 0.12, 0.73, 0.022,
      mid, floor + 0.57, 0.925);
    for (const u of [hole.u0 - 0.23, hole.u1 + 0.23]) {
      const a = facePoint(face, u, railY, 0.06);
      const b = facePoint(face, u, railY, 0.94);
      barBetween(buckets, 'neonBuildingBalconyRails', a, b, 0.027, 6);
      barBetween(buckets, 'neonBuildingBalconyRails',
        facePoint(face, u, floor + 0.12, 0.08), facePoint(face, u, floor + 0.12, 0.94), 0.022, 6);
    }
  }

  function buildFacade(spec, tier, tierIndex, face, detail) {
    const rnd = mulberry(spec.seed + tierIndex * 101 + face.side.charCodeAt(0));
    const width = face.u1 - face.u0;
    const pitch = detail === 'high' ? 3.25 : detail === 'moderate' ? 4.05 : 5.0;
    const bays = Math.max(1, Math.min(detail === 'high' ? 5 : detail === 'moderate' ? 4 : 3,
      Math.round(width / pitch)));
    const tierH = tier.y1 - tier.y0;
    const floors = tier.ground ? 1 : Math.max(1, Math.min(detail === 'high' ? 6 : 5,
      Math.floor(tierH / 2.8)));
    const floorH = tierH / floors;
    const holes = [];
    const shopFace = tier.ground && face.side === spec.front;
    for (let floor = 0; detail !== 'minimal' && floor < floors; floor++) {
      const bottom = tier.y0 + floor * floorH;
      for (let bay = 0; bay < bays; bay++) {
        const bayW = width / bays;
        const margin = tier.ground ? 0.24 : Math.min(0.34, bayW * 0.15);
        const u0 = face.u0 + bay * bayW + margin;
        const u1 = face.u0 + (bay + 1) * bayW - margin;
        if (shopFace) {
          holes.push({
            u0, u1, v0: bottom + 0.12, v1: Math.min(tier.y1 - 0.80, bottom + 2.72),
            storefront: true, door: bay === Math.floor(bays / 2), floor, bay,
          });
          continue;
        }
        const balcony = !tier.ground && detail === 'high' && floor < floors - 1
          && (floor * 3 + bay + spec.index) % 4 === 0
          && (face.side === spec.front || face.side === 'east' || face.side === 'west');
        const v0 = bottom + (balcony ? 0.10 : tier.ground ? 0.72 : detail === 'high' ? 0.76 : 0.84);
        const v1 = Math.min(tier.y1 - 0.22, v0 + (balcony ? 2.12 : tier.ground ? 1.38 : detail === 'high' ? 1.42 : 1.22));
        holes.push({ u0, u1, v0, v1, storefront: false, balcony, floor, bay });
      }
    }

    const thickness = detail === 'far' || detail === 'minimal' ? 0.42 : 0.36;
    for (const panel of pierce(face.u0, face.u1, tier.y0, tier.y1, holes)) {
      const w = panel.u1 - panel.u0;
      const h = panel.v1 - panel.v0;
      if (w < 0.01 || h < 0.01) continue;
      const geometry = faceBoxGeometry(w, h, thickness, face);
      geometry.translate(...facePoint(face, (panel.u0 + panel.u1) / 2,
        (panel.v0 + panel.v1) / 2, -thickness / 2).toArray());
      wall(geometry, spec.wallColor);
    }

    const columnPositions = [face.u0 + 0.17, face.u1 - 0.17];
    if (detail === 'high') {
      for (let i = 1; i < bays; i++) columnPositions.push(face.u0 + width * i / bays);
    } else if (detail === 'moderate' && width > 12) {
      columnPositions.push((face.u0 + face.u1) / 2);
    }
    for (const u of columnPositions) {
      addFaceBox(buckets, 'neonBuildingStructuralColumns', face,
        detail === 'far' ? 0.25 : 0.32, tierH, 0.24, u, (tier.y0 + tier.y1) / 2, 0.075);
    }
    for (let floor = 1; floor <= floors; floor++) {
      addFaceBox(buckets, 'neonBuildingSpandrels', face, width, 0.15, 0.16,
        (face.u0 + face.u1) / 2, tier.y0 + floor * floorH - 0.04, 0.045);
    }
    if (tier.ground) {
      addFaceBox(buckets, 'neonBuildingGroundFloorBands', face, width, 0.82, 0.12,
        (face.u0 + face.u1) / 2, tier.y0 + 0.43, 0.035);
      addFaceBox(buckets, 'neonBuildingGroundFloorBands', face, width, 0.09, 0.18,
        (face.u0 + face.u1) / 2, tier.y0 + 0.90, 0.045);
      for (const u of columnPositions) {
        addFaceBox(buckets, 'neonBuildingFacadePilasters', face, 0.20, tierH, 0.16,
          u, (tier.y0 + tier.y1) / 2, 0.045);
        features.facadePilasters++;
      }
      for (let i = 0; i < 2; i++) {
        const u = face.u1 - 0.30 - i * 0.12;
        barBetween(buckets, 'neonBuildingElectricalConduits',
          facePoint(face, u, tier.y0 + 0.16, 0.13),
          facePoint(face, u, tier.y1 - 0.24, 0.13), 0.018, 6);
        if (i === 0) {
          addFaceBox(buckets, 'neonBuildingElectricalConduits', face, 0.25, 0.34, 0.10,
            u, tier.y0 + 1.55, 0.16);
        }
        features.electricalConduits++;
      }
    }
    addFaceBox(buckets, 'neonBuildingCornices', face, width + 0.16, 0.19, 0.30,
      (face.u0 + face.u1) / 2, tier.y1 - 0.04, 0.065);
    features.cornices++;
    for (const hole of holes) addWindow(spec, face, hole, detail);

    // A small deterministic irregularity in the sill line breaks up repetition.
    if (detail !== 'far' && detail !== 'minimal' && rnd() > 0.55) {
      addFaceBox(buckets, 'neonBuildingSpandrels', face, Math.min(2.4, width * 0.3), 0.07, 0.08,
        face.u0 + width * (0.25 + rnd() * 0.5), tier.y0 + 0.38, 0.10);
    }
  }

  function addSign(spec, face, u, y, w, h, textIndex, trimIndex = textIndex) {
    addFaceBox(buckets, 'neonBuildingSignFrames', face, w + 0.20, h + 0.20, 0.22,
      u, y, 0.075);
    const geometry = new PlaneGeometry(w, h);
    const col = textIndex % 4;
    const row = Math.floor(textIndex / 4);
    const padX = 0.018;
    const padY = 0.040;
    const au0 = (col + padX) / 4;
    const au1 = (col + 1 - padX) / 4;
    const av0 = 1 - (row + 1 - padY) / 5;
    const av1 = 1 - (row + padY) / 5;
    const uv = geometry.attributes.uv;
    // PlaneGeometry is column-major: top-left, bottom-left, top-right, bottom-right.
    uv.setXY(0, au0, av1);
    uv.setXY(1, au0, av0);
    uv.setXY(2, au1, av1);
    uv.setXY(3, au1, av0);
    geometry.rotateY(face.yaw);
    geometry.translate(...facePoint(face, u, y, 0.205).toArray());
    buckets.push('neonBuildingSignFaces', geometry, materials.sign, { cast: false });
    const name = trimIndex % 3 === 0 ? 'neonBuildingNeonTrim' : `neonBuildingNeonTrim_${trimIndex % 3}`;
    addFaceBox(buckets, name, face, w + 0.10, 0.025, 0.028, u, y - h / 2 - 0.025, 0.225);
    addFaceBox(buckets, name, face, w + 0.10, 0.025, 0.028, u, y + h / 2 + 0.025, 0.225);
    addFaceBox(buckets, name, face, 0.025, h, 0.028, u - w / 2 - 0.025, y, 0.225);
    addFaceBox(buckets, name, face, 0.025, h, 0.028, u + w / 2 + 0.025, y, 0.225);
    stats.signs++;
    spec.signs++;
    usedSignTexts.add(SIGN_TEXTS[textIndex]);
  }

  function addBladeSign(spec, face, u, y, w, h, textIndex, trimIndex = textIndex) {
    const yaw = face.yaw + Math.PI / 2;
    const position = facePoint(face, u, y, 1.15);
    const normal = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const frame = box(w + 0.16, h + 0.16, 0.12, { metres: 1 });
    frame.rotateY(yaw);
    frame.translate(position.x, position.y, position.z);
    buckets.push('neonBuildingBladeSignFrames', frame, materials.darkMetal);

    const geometry = new PlaneGeometry(w, h);
    const col = textIndex % 4;
    const row = Math.floor(textIndex / 4);
    const uv = geometry.attributes.uv;
    uv.setXY(0, (col + 0.018) / 4, 1 - (row + 0.04) / 5);
    uv.setXY(1, (col + 0.018) / 4, 1 - (row + 0.96) / 5);
    uv.setXY(2, (col + 0.982) / 4, 1 - (row + 0.04) / 5);
    uv.setXY(3, (col + 0.982) / 4, 1 - (row + 0.96) / 5);
    geometry.rotateY(yaw);
    geometry.translate(position.x + normal.x * 0.07, position.y, position.z + normal.z * 0.07);
    buckets.push('neonBuildingBladeSignFaces', geometry, materials.sign, { cast: false });

    const strip = box(0.035, h + 0.08, 0.035, { metres: 1 });
    strip.rotateY(yaw);
    strip.translate(position.x + normal.x * 0.09 - Math.cos(yaw) * w / 2, position.y,
      position.z + normal.z * 0.09 + Math.sin(yaw) * w / 2);
    const trimName = trimIndex % 3 === 0 ? 'neonBuildingNeonTrim' : `neonBuildingNeonTrim_${trimIndex % 3}`;
    buckets.push(trimName, strip, materials.neon[trimIndex % 3], { cast: false });
    barBetween(buckets, 'neonBuildingRooftopMetal',
      facePoint(face, u, y, 0.04), position, 0.028, 6);
    stats.signs++;
    spec.signs++;
    usedSignTexts.add(SIGN_TEXTS[textIndex]);
    features.bladeSigns++;
  }

  function buildGroundFloorDetail(spec, tier, face) {
    const mid = (face.u0 + face.u1) / 2;
    const base = tier.y0;
    const canopy = box(2.30, 0.09, 1.05, { metres: 1 });
    canopy.rotateX(face.sign * 0.12);
    if (face.axis === 'z') canopy.rotateY(Math.PI / 2);
    canopy.translate(...facePoint(face, mid, base + 2.82, 0.50).toArray());
    buckets.push('neonBuildingEntranceCanopies', canopy, materials.darkMetal);
    for (const u of [mid - 0.96, mid + 0.96]) {
      barBetween(buckets, 'neonBuildingEntranceCanopies',
        facePoint(face, u, base + 2.56, 0.03), facePoint(face, u, base + 2.78, 0.82), 0.025, 7);
    }
    features.entranceCanopies++;

    const shutterU = face.u0 + Math.min(0.92, (face.u1 - face.u0) * 0.12);
    const shutterW = Math.min(1.38, (face.u1 - face.u0) * 0.18);
    addFaceBox(buckets, 'neonBuildingRollerShutters', face, shutterW, 1.92, 0.055,
      shutterU, base + 1.02, 0.055);
    for (let i = 0; i < 10; i++) {
      addFaceBox(buckets, 'neonBuildingRollerShutters', face, shutterW - 0.06, 0.025, 0.025,
        shutterU, base + 0.16 + i * 0.185, 0.095);
    }
    addFaceBox(buckets, 'neonBuildingRollerShutters', face, shutterW + 0.16, 0.20, 0.16,
      shutterU, base + 2.08, 0.06);
    features.rollerShutters++;

    const side = spec.front === 'east' ? 'south' : spec.front === 'west' ? 'north' : 'east';
    const serviceFace = faceFor(tier, side);
    const serviceU = serviceFace.u0 + Math.min(1.10, (serviceFace.u1 - serviceFace.u0) * 0.16);
    addFaceBox(buckets, 'neonBuildingServiceDoors', serviceFace, 1.08, 2.14, 0.07,
      serviceU, base + 1.07, 0.045);
    addFaceBox(buckets, 'neonBuildingServiceDoors', serviceFace, 0.035, 0.28, 0.06,
      serviceU + 0.36, base + 1.06, 0.10);
    addFaceBox(buckets, 'neonBuildingServiceDoors', serviceFace, 1.36, 0.13, 0.28,
      serviceU, base + 2.24, 0.08);
    features.serviceDoors++;

    addPoster(spec, face, face.u1 - Math.min(1.0, (face.u1 - face.u0) * 0.14),
      base + 1.62, 0.64, 0.92, (spec.index + 8) % SIGN_TEXTS.length);
    if (face.u1 - face.u0 > 8) {
      addPoster(spec, face, face.u0 + Math.min(1.7, (face.u1 - face.u0) * 0.20),
        base + 1.42, 0.70, 0.98, (spec.index + 12) % SIGN_TEXTS.length);
    }
  }

  function buildSideFacadeDetail(spec) {
    if (spec.detail !== 'high') return;
    for (const side of ['east', 'west']) {
      if (side === spec.front) continue;
      const face = faceFor(spec, side);
      const span = face.u1 - face.u0;
      const u = face.u0 + Math.min(1.35, span * 0.18);
      addPoster(spec, face, u, BASE_Y + 1.72, 0.72, 1.04,
        (spec.index + (side === 'east' ? 2 : 5)) % SIGN_TEXTS.length);
      addPoster(spec, face, u + Math.min(1.05, span * 0.14), BASE_Y + 2.48, 0.58, 0.82,
        (spec.index + 14) % SIGN_TEXTS.length);
      addFaceBox(buckets, 'neonBuildingSideFacadeFixtures', face, 0.62, 0.84, 0.16,
        u + 0.18, BASE_Y + 0.76, 0.10);
      addFaceBox(buckets, 'neonBuildingSideFacadeFixtures', face, 0.40, 0.32, 0.12,
        u + 0.18, BASE_Y + 1.42, 0.12);
      addSign(spec, face, face.u1 - Math.min(1.25, span * 0.16), BASE_Y + 5.55, 0.82, 2.55,
        (spec.index + (side === 'east' ? 7 : 11)) % SIGN_TEXTS.length, spec.index + 3);
      const acPoint = facePoint(face, face.u1 - Math.min(2.15, span * 0.28), BASE_Y + 4.18, 0.42);
      addAC(acPoint.x, acPoint.y, acPoint.z, face.yaw, 0.78);
      features.sideFacadeFixtures++;
    }
  }

  function buildShopfront(spec, tier) {
    const face = faceFor(tier, spec.front);
    const width = face.u1 - face.u0;
    const mid = (face.u0 + face.u1) / 2;
    buildGroundFloorDetail(spec, tier, face);
    const awningW = Math.min(width * 0.80, 8.2);
    const awningY = tier.y0 + 2.92;
    const awning = box(awningW, 0.10, 1.08, { metres: 1.0 });
    awning.rotateX(face.sign * 0.15);
    if (face.axis === 'z') awning.rotateY(Math.PI / 2);
    awning.translate(...facePoint(face, mid, awningY, 0.50).toArray());
    buckets.push('neonBuildingAwnings', awning, materials.awning);
    addFaceBox(buckets, 'neonBuildingAwnings', face, awningW, 0.25, 0.065,
      mid, awningY - 0.15, 1.01);
    for (const u of [mid - awningW * 0.36, mid + awningW * 0.36]) {
      barBetween(buckets, 'neonBuildingRooftopMetal',
        facePoint(face, u, awningY - 0.34, 0.04), facePoint(face, u, awningY - 0.07, 0.92), 0.022, 6);
    }
    features.awnings++;
    const textIndex = (spec.index * 7 + 3) % SIGN_TEXTS.length;
    const signH = spec.class === 'shophouse' ? 0.70 : 0.84;
    addSign(spec, face, mid, tier.y0 + 3.47, Math.min(awningW * 0.88, 7.0), signH,
      textIndex, spec.index);
    if (spec.detail === 'high' && spec.index % 4 === 0) {
      addSign(spec, face, face.u1 - 0.62, tier.y0 + 4.42, 0.72, 1.42,
        (textIndex + 5) % SIGN_TEXTS.length, spec.index + 1);
      barBetween(buckets, 'neonBuildingRooftopMetal',
        facePoint(face, face.u1 - 0.62, tier.y0 + 3.75, 0.02),
        facePoint(face, face.u1 - 0.62, tier.y0 + 3.75, 0.42), 0.035, 8);
    }
    if (spec.detail === 'high') {
      addBladeSign(spec, face, face.u1 - 0.92, tier.y0 + 5.15, 0.92, 2.35,
        (textIndex + 3) % SIGN_TEXTS.length, spec.index + 2);
    }
    if (spec.detail === 'high') accentCandidates.push({ face, u: mid, spec });
  }

  function addAC(x, y, z, yaw, scale = 1) {
    const position = new Vector3(x, y, z);
    const quaternion = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    const size = new Vector3(scale, scale, scale);
    acMatrices.push(new Matrix4().compose(position, quaternion, size));
    features.acUnits++;
  }

  function buildRoof(spec, tier) {
    const w = tier.x1 - tier.x0;
    const d = tier.z1 - tier.z0;
    const cx = (tier.x0 + tier.x1) / 2;
    const cz = (tier.z0 + tier.z1) / 2;
    const roofY = tier.y1;
    buckets.push('neonBuildingParapets', boxAt(w + 0.12, 0.16, d + 0.12, cx, roofY + 0.08, cz, { metres: 1.6 }), materials.roof);
    const parapetH = 0.48;
    for (const [pw, pd, px, pz] of [
      [w, 0.18, cx, tier.z0 + 0.09], [w, 0.18, cx, tier.z1 - 0.09],
      [0.18, d, tier.x0 + 0.09, cz], [0.18, d, tier.x1 - 0.09, cz],
    ]) {
      buckets.push('neonBuildingParapets', boxAt(pw, parapetH, pd, px, roofY + 0.32, pz, { metres: 1.4 }), materials.concrete);
      features.parapets++;
    }

    if (spec.class !== 'shophouse' && spec.index % 2 === 0) {
      const stairW = Math.min(2.4, w * 0.24);
      const stairD = Math.min(2.0, d * 0.22);
      buckets.push('neonBuildingRooftopMasses', boxAt(stairW, 1.35, stairD,
        cx - w * 0.18, roofY + 0.75, cz - d * 0.16, { metres: 1.3 }), materials.concrete);
      buckets.push('neonBuildingRooftopMetal', boxAt(stairW * 0.55, 0.75, 0.06,
        cx - w * 0.18, roofY + 0.52, cz - d * 0.16 + stairD / 2 + 0.02, { metres: 1 }), materials.darkMetal);
    }

    if (spec.index % 3 === 0 || spec.class === 'setbackTower' && spec.index % 2 === 0) {
      const radius = Math.min(1.05, Math.min(w, d) * 0.13);
      const tankH = 1.25 + (spec.index % 4) * 0.13;
      const tankX = cx - w * 0.20;
      const tankZ = cz + d * 0.18;
      for (const dx of [-radius * 0.62, radius * 0.62]) {
        for (const dz of [-radius * 0.62, radius * 0.62]) {
          metal(boxAt(0.09, 0.48, 0.09, tankX + dx, roofY + 0.32, tankZ + dz, { metres: 0.8 }));
        }
      }
      const tank = new CylinderGeometry(radius, radius * 0.97, tankH, 24);
      tank.translate(tankX, roofY + 0.50 + tankH / 2, tankZ);
      buckets.push('neonBuildingRoofEquipment', metricUV(tank, 1.1), materials.tank);
      for (const y of [roofY + 0.68, roofY + 0.50 + tankH - 0.18]) {
        const band = new TorusGeometry(radius + 0.018, 0.026, 6, 24);
        band.rotateX(Math.PI / 2);
        band.translate(tankX, y, tankZ);
        metal(metricUV(band, 0.8));
      }
      features.waterTanks++;
    }

    if (spec.class === 'setbackTower' || spec.index % 2 === 0) {
      const ax = cx + w * 0.23;
      const az = cz - d * 0.22;
      const ah = 1.8 + (spec.index % 5) * 0.28;
      metal(metricUV(new CylinderGeometry(0.025, 0.038, ah, 8).translate(ax, roofY + 0.25 + ah / 2, az), 1));
      for (let i = 0; i < 3; i++) {
        const y = roofY + 0.8 + i * 0.36;
        metal(boxAt(1.15 - i * 0.22, 0.025, 0.025, ax, y, az, { metres: 0.8 }));
      }
      barBetween(buckets, 'neonBuildingRooftopMetal',
        new Vector3(ax, roofY + ah * 0.72, az), new Vector3(ax - 0.65, roofY + 0.20, az + 0.45), 0.009, 5);
      features.antennae++;
    }

    const acScale = 0.88 + (spec.index % 4) * 0.11;
    addAC(cx + w * 0.24, roofY + 0.17, cz + d * 0.22, spec.index * 0.73, acScale);
    if (spec.class !== 'shophouse') {
      addAC(cx - w * 0.26, roofY + 0.17, cz - d * 0.25, spec.index * 0.73 + Math.PI / 2, acScale * 0.92);
    }
    if (spec.detail === 'high' && spec.index % 2 === 0) {
      const side = spec.front === 'east' || spec.front === 'west' ? 'south' : 'east';
      const face = faceFor(tier, side);
      const u = (face.u0 + face.u1) / 2;
      const p = facePoint(face, u, tier.y0 + 1.25, 0.34);
      addAC(p.x, p.y, p.z, face.yaw, 0.82);
      barBetween(buckets, 'neonBuildingRooftopMetal',
        facePoint(face, u - 0.36, p.y - 0.28, 0.02), facePoint(face, u - 0.36, p.y - 0.28, 0.62), 0.025, 6);
      barBetween(buckets, 'neonBuildingRooftopMetal',
        facePoint(face, u + 0.36, p.y - 0.28, 0.02), facePoint(face, u + 0.36, p.y - 0.28, 0.62), 0.025, 6);
    }
  }

  function buildDrainpipes(spec, topTier) {
    const sides = spec.detail === 'far' ? [spec.front]
      : spec.detail === 'high' ? [spec.front, spec.front === 'east' ? 'south' : 'east'] : [spec.front];
    for (const side of sides) {
      const face = faceFor(spec, side);
      const u = face.u0 + 0.20;
      const bottom = facePoint(face, u, BASE_Y + 0.10, 0.13);
      const top = facePoint(face, u, topTier.y1 + 0.12, 0.13);
      barBetween(buckets, 'neonBuildingDrainpipes', bottom, top, spec.detail === 'high' ? 0.052 : 0.043, 9);
      barBetween(buckets, 'neonBuildingDrainpipes', top,
        facePoint(face, u + (face.axis === 'x' ? 0.42 : -0.42), topTier.y1 + 0.12, 0.13), 0.043, 8);
      const shoe = new TorusGeometry(0.065, 0.015, 5, 12, Math.PI);
      shoe.rotateY(face.yaw);
      shoe.translate(bottom.x, bottom.y + 0.08, bottom.z);
      buckets.push('neonBuildingDrainpipes', metricUV(shoe, 0.6), materials.darkMetal);
      features.drainpipes++;
    }
  }

  const specs = makeLayout(roads, bounds);
  for (const spec of specs) {
    const tiers = makeTiers(spec);
    const facadeDetails = { south: 'minimal', north: 'minimal', east: 'minimal', west: 'minimal' };
    for (let tierIndex = 0; tierIndex < tiers.length; tierIndex++) {
      const tier = tiers[tierIndex];
      if (tierIndex > 0) features.setbacks++;
      const w = tier.x1 - tier.x0;
      const d = tier.z1 - tier.z0;
      const cx = (tier.x0 + tier.x1) / 2;
      const cz = (tier.z0 + tier.z1) / 2;
      buckets.push('neonBuildingInnerCore', boxAt(Math.max(1, w - 1.15), tier.y1 - tier.y0,
        Math.max(1, d - 1.15), cx, (tier.y0 + tier.y1) / 2, cz, { metres: 1.8 }), materials.interior);
      const floorCount = tier.ground ? 1 : Math.max(1, Math.floor((tier.y1 - tier.y0) / 2.8));
      for (let floor = 0; floor <= floorCount; floor++) {
        concrete(boxAt(Math.max(1, w - 0.46), 0.13, Math.max(1, d - 0.46), cx,
          tier.y0 + floor * (tier.y1 - tier.y0) / floorCount, cz, { metres: 1.6 }));
      }
      for (const side of ['south', 'north', 'east', 'west']) {
        let faceDetail;
        if (tier.solid) {
          faceDetail = 'minimal';
        } else if (spec.detail === 'high') {
          faceDetail = side === spec.front ? 'high'
            : side === 'east' || side === 'west' ? 'moderate' : 'far';
        } else if (spec.detail === 'moderate') {
          const detailedSide = (spec.index + (side === 'east' ? 1 : 0)) % 2 === 0;
          if (side === spec.front) faceDetail = 'moderate';
          else faceDetail = (side === 'east' || side === 'west') && detailedSide ? 'moderate' : 'far';
        } else {
          faceDetail = side === spec.front || (side === 'east' || side === 'west') && spec.index % 2 === 0
            ? 'far' : 'minimal';
        }
        if (faceDetail !== 'minimal' || facadeDetails[side] === 'minimal') facadeDetails[side] = faceDetail;
        buildFacade(spec, tier, tierIndex, faceFor(tier, side), faceDetail);
      }
      if (tier.ground) buildShopfront(spec, tier);
    }
    buildSideFacadeDetail(spec);
    buildRoof(spec, tiers[tiers.length - 1]);
    buildDrainpipes(spec, tiers[tiers.length - 1]);
    const collider = {
      x0: spec.x0, x1: spec.x1, z0: spec.z0, z1: spec.z1,
      y0: BASE_Y, y1: BASE_Y + spec.height, tag: 'neonBuilding',
    };
    colliders.push(collider);
    layout.push({
      x0: spec.x0, x1: spec.x1, z0: spec.z0, z1: spec.z1,
      height: spec.height, class: spec.class, detail: spec.detail, front: spec.front,
      roadDistance: spec.roadDistance, facadeDetails,
      tiers: tiers.length, windows: spec.windows, balconies: spec.balconies, signs: spec.signs,
    });
  }

  const mainRoad = roads.find((road) => road.name === 'main') || roads[0];
  const nearMain = specs.filter((spec) => spec.detail !== 'far' && Math.abs(
    (spec.front === 'south' ? spec.z1 : spec.z0) - (mainRoad.z0 + mainRoad.z1) / 2,
  ) < 30);
  for (const targetX of [bounds.x0 + 116, bounds.x0 + 184, bounds.x0 + 258, bounds.x0 + 326]) {
    const north = nearMain.filter((spec) => spec.front === 'south')
      .sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - targetX) - Math.abs((b.x0 + b.x1) / 2 - targetX))[0];
    const south = nearMain.filter((spec) => spec.front === 'north')
      .sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - targetX) - Math.abs((b.x0 + b.x1) / 2 - targetX))[0];
    if (!north || !south) continue;
    const z0 = north.z1 + 0.28;
    const z1 = south.z0 - 0.28;
    const z = (z0 + z1) / 2;
    const span = z1 - z0;
    if (span < 8 || span > 30) continue;
    const y = BASE_Y + 10.4;
    buckets.push('neonBuildingGantrySigns', boxAt(0.24, 1.50, span, targetX, y, z, { metres: 1 }), materials.darkMetal);
    const geometry = new PlaneGeometry(span - 0.65, 1.15);
    const textIndex = (features.gantrySigns * 6 + 2) % SIGN_TEXTS.length;
    const col = textIndex % 4;
    const row = Math.floor(textIndex / 4);
    const uv = geometry.attributes.uv;
    uv.setXY(0, (col + 0.02) / 4, 1 - (row + 0.05) / 5);
    uv.setXY(1, (col + 0.02) / 4, 1 - (row + 0.95) / 5);
    uv.setXY(2, (col + 0.98) / 4, 1 - (row + 0.05) / 5);
    uv.setXY(3, (col + 0.98) / 4, 1 - (row + 0.95) / 5);
    geometry.rotateY(-Math.PI / 2);
    geometry.translate(targetX - 0.13, y, z);
    buckets.push('neonBuildingGantrySigns', geometry, materials.sign, { cast: false });
    for (const endZ of [z0, z1]) {
      buckets.push('neonBuildingGantrySigns', boxAt(0.14, 3.2, 0.14,
        targetX, y - 1.52, endZ, { metres: 1 }), materials.darkMetal);
      barBetween(buckets, 'neonBuildingGantrySigns',
        new Vector3(targetX, y - 2.90, endZ),
        new Vector3(targetX, y - 0.72, endZ + (endZ === z0 ? 1.35 : -1.35)), 0.035, 7);
    }
    usedSignTexts.add(SIGN_TEXTS[textIndex]);
    stats.signs++;
    features.gantrySigns++;
  }

  // Assign shared materials to the named detail buckets that were added without one.
  const sharedNames = {
    neonBuildingStructuralColumns: materials.concrete,
    neonBuildingSpandrels: materials.concrete,
    neonBuildingCornices: materials.concrete,
    neonBuildingRevealReturns: materials.concrete,
    neonBuildingWindowFrames: materials.darkMetal,
    neonBuildingWindowSills: materials.tile,
    neonBuildingGroundFloorBands: materials.concrete,
    neonBuildingFacadePilasters: materials.concrete,
    neonBuildingElectricalConduits: materials.darkMetal,
    neonBuildingRollerShutters: materials.metal,
    neonBuildingServiceDoors: materials.darkMetal,
    neonBuildingSideFacadeFixtures: materials.darkMetal,
    neonBuildingBalconySlabs: materials.concrete,
    neonBuildingBalconyRails: materials.metal,
    neonBuildingBalconyGlass: materials.balconyGlass,
    neonBuildingStorefrontFrames: materials.darkMetal,
    neonBuildingSignFrames: materials.darkMetal,
    neonBuildingRoofEquipment: materials.tank,
    neonBuildingRooftopMasses: materials.concrete,
    neonBuildingRooftopMetal: materials.metal,
    neonBuildingDrainpipes: materials.darkMetal,
  };
  for (const [name, material] of Object.entries(sharedNames)) {
    buckets.setMaterial(name, material);
  }
  for (let i = 0; i < 3; i++) {
    const name = i === 0 ? 'neonBuildingNeonTrim' : `neonBuildingNeonTrim_${i}`;
    buckets.setMaterial(name, materials.neon[i]);
    buckets.setOptions(name, { cast: false });
  }
  const chunkGroups = buckets.flush(root);

  if (acMatrices.length) {
    const acChunks = new Map();
    for (const matrix of acMatrices) {
      const x = Math.floor(matrix.elements[12] / CHUNK_SIZE);
      const z = Math.floor((matrix.elements[14] - CHUNK_ORIGIN_Z) / CHUNK_SIZE);
      const key = `x${x}_z${z}`;
      if (!acChunks.has(key)) acChunks.set(key, []);
      acChunks.get(key).push(matrix);
    }
    const acGeo = acGeometry();
    for (const [key, matrices] of acChunks) {
      const ac = new InstancedMesh(acGeo, materials.grate, matrices.length);
      ac.name = 'neonBuildingACUnits';
      ac.castShadow = true;
      ac.receiveShadow = true;
      ac.userData.static = true;
      ac.userData.interactive = false;
      ac.userData.spatialChunk = chunkGroups.get(key).userData.spatialChunk;
      matrices.forEach((matrix, index) => ac.setMatrixAt(index, matrix));
      ac.instanceMatrix.needsUpdate = true;
      ac.computeBoundingSphere();
      chunkGroups.get(key).add(ac);
    }
  }

  const mainCenter = mainRoad ? (mainRoad.z0 + mainRoad.z1) / 2 : (bounds.z0 + bounds.z1) / 2;
  const mainAccents = accentCandidates.filter(({ face }) => {
    const point = facePoint(face, (face.u0 + face.u1) / 2, BASE_Y + 3.4, 1.15);
    return Math.abs(point.z - mainCenter) < 25;
  });
  const accentTargets = [bounds.x0 + 18, bounds.x0 + 88, bounds.x0 + 160, bounds.x1 - 20];
  const usedAccents = new Set();
  for (const targetX of accentTargets) {
    let choice = null;
    let bestScore = Infinity;
    mainAccents.forEach((candidate, index) => {
      if (usedAccents.has(index)) return;
      const point = facePoint(candidate.face, candidate.u, BASE_Y + 3.4, 1.15);
      const score = Math.abs(point.x - targetX) + Math.abs(point.z - mainCenter) * 0.2;
      if (score < bestScore) { bestScore = score; choice = { candidate, index }; }
    });
    if (!choice) continue;
    usedAccents.add(choice.index);
    const { face, u, spec } = choice.candidate;
    const light = new PointLight(SIGN_COLORS[spec.index % SIGN_COLORS.length], 78, 14, 2);
    light.name = `neonBuildingAccent_${usedAccents.size - 1}`;
    light.position.copy(facePoint(face, u, BASE_Y + 3.4, 1.15));
    light.castShadow = false;
    root.add(light);
  }

  stats.buildings = specs.length;
  root.userData.layout = layout;
  root.userData.features = features;
  root.userData.signTexts = [...usedSignTexts];
  root.userData.materials = materials;
  const objects = [];
  root.traverse((object) => { if (object.isMesh) objects.push(object); });
  stats.meshes = objects.length;
  stats.triangles = objects.reduce((sum, object) => {
    const count = object.geometry.index
      ? object.geometry.index.count / 3
      : object.geometry.attributes.position.count / 3;
    return sum + count * (object.isInstancedMesh ? object.count : 1);
  }, 0);
  return { root, colliders, stats };
}
