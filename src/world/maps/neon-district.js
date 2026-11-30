import {
  BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, CylinderGeometry, DataTexture,
  DoubleSide, Float32BufferAttribute, Group, LinearFilter, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, PointLight, RGBAFormat, Shape, ShapeGeometry, SRGBColorSpace,
  TorusGeometry, TubeGeometry, UnsignedByteType, Vector3,
} from 'three';
import { SITE } from '../../site.js';
import { box, boxAt, groundPatch, mergeIndexed, metricUV } from '../../core/geo.js';
import { applyPbr } from '../../core/assets.js';
import { makeWetGround, makeWetSolid } from '../../core/wet.js';
import { buildNeonBuildings } from '../neon-buildings.js';
import { buildNeonProps } from './neon-props.js';
import {
  neonGroundHeight, neonPlateauCollider, neonRampBarriers, neonRampCollider, neonRoadColliders, neonRoadHeight,
} from './neon-terrain.js';

const BOUNDS = SITE.neon.bounds;
const SPAWN = SITE.neon.spawn;
const WALK_H = 0.16;
const WALK_W = 2.6;
const PORTAL = { z0: 4.25, z1: 14.25 };
const LOOP_ORDER = ['main', 'east', 'top', 'west'];
const DIRECTIONS = Object.freeze({
  ramp: { x: 1, z: 0 }, main: { x: 1, z: 0 }, east: { x: 0, z: -1 },
  top: { x: -1, z: 0 }, west: { x: 0, z: 1 },
});

const roadAxis = (road) => road.x1 - road.x0 > road.z1 - road.z0 ? 'x' : 'z';
const roadHeight = neonRoadHeight;

function loopCorners(roads) {
  return LOOP_ORDER.map((name, index) => {
    const a = roads.find((road) => road.name === name);
    const b = roads.find((road) => road.name === LOOP_ORDER[(index + 1) % LOOP_ORDER.length]);
    return {
      roads: [a.name, b.name],
      x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1),
      z0: Math.max(a.z0, b.z0), z1: Math.min(a.z1, b.z1),
    };
  });
}

// Every road partition and painted sheet shares one height field, so the ramp,
// plateau, arrows, and kerbs never develop seams.

function subtractRect(rect, cut) {
  const x0 = Math.max(rect.x0, cut.x0);
  const x1 = Math.min(rect.x1, cut.x1);
  const z0 = Math.max(rect.z0, cut.z0);
  const z1 = Math.min(rect.z1, cut.z1);
  if (x1 <= x0 || z1 <= z0) return [rect];
  const out = [];
  const add = (x0, x1, z0, z1) => {
    if (x1 - x0 > 0.02 && z1 - z0 > 0.02) out.push({ x0, x1, z0, z1 });
  };
  add(rect.x0, rect.x1, rect.z0, z0);
  add(rect.x0, rect.x1, z1, rect.z1);
  add(rect.x0, x0, z0, z1);
  add(x1, rect.x1, z0, z1);
  return out;
}

function partitionRoads(roads) {
  return roads.map((road, index) => {
    let parts = [{ ...road }];
    for (const other of roads.slice(index + 1)) {
      parts = parts.flatMap((part) => subtractRect(part, other));
    }
    return parts.map((part) => ({ ...part, name: road.name }));
  }).flat();
}

function runsAlong(road, axis, fixed, margin = 0) {
  const from = axis === 'x' ? road.x0 : road.z0;
  const to = axis === 'x' ? road.x1 : road.z1;
  let runs = [[from, to]];
  for (const other of road.network) {
    if (other.name === road.name) continue;
    const fixed0 = axis === 'x' ? road.z0 : road.x0;
    const fixed1 = axis === 'x' ? road.z1 : road.x1;
    const otherFixed0 = axis === 'x' ? other.z0 : other.x0;
    const otherFixed1 = axis === 'x' ? other.z1 : other.x1;
    if (fixed1 + margin <= otherFixed0 || fixed0 - margin >= otherFixed1) continue;
    const along0 = axis === 'x' ? road.x0 : road.z0;
    const along1 = axis === 'x' ? road.x1 : road.z1;
    const otherAlong0 = axis === 'x' ? other.x0 : other.z0;
    const otherAlong1 = axis === 'x' ? other.x1 : other.z1;
    if (along1 + margin <= otherAlong0 || along0 - margin >= otherAlong1) continue;
    const lo = (axis === 'x' ? other.x0 : other.z0) - margin;
    const hi = (axis === 'x' ? other.x1 : other.z1) + margin;
    runs = runs.flatMap(([a, b]) => {
      if (hi <= a || lo >= b) return [[a, b]];
      const out = [];
      if (lo > a) out.push([a, lo]);
      if (hi < b) out.push([hi, b]);
      return out;
    });
  }
  return runs.filter(([a, b]) => b - a > 0.4);
}

function sheet(x0, x1, z0, z1, { segX = 1, segZ = 1, y = 0, lift = null, metres = 1.6 } = {}) {
  const geometry = new PlaneGeometry(x1 - x0, z1 - z0, segX, segZ);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + (x0 + x1) / 2;
    const z = pos.getZ(i) + (z0 + z1) / 2;
    pos.setXYZ(i, x, lift ? lift(x, z) : y, z);
  }
  metricUV(geometry, metres, 'xz');
  geometry.computeVertexNormals();
  return geometry;
}

function patch(cx, cz, w, l, angle, seed) {
  const n = 9;
  const points = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2;
    const jitter = 0.78 + 0.22 * Math.sin(i * 7.31 + seed);
    points.push(new Vector3(Math.cos(a) * w * jitter, 0, Math.sin(a) * l * jitter));
  }
  const positions = [];
  const uvs = [];
  const indices = [];
  for (const p of points) {
    const x = cx + p.x * Math.cos(angle) - p.z * Math.sin(angle);
    const z = cz + p.x * Math.sin(angle) + p.z * Math.cos(angle);
    positions.push(x, roadHeight(x, z) + 0.019, z);
    uvs.push(x / 2.1, z / 2.1);
  }
  for (let i = 1; i < n - 1; i++) indices.push(0, i + 1, i);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function addMerged(parent, name, geometries, material, options = {}) {
  if (!geometries.length) return null;
  const object = new Mesh(mergeIndexed(geometries), material);
  object.name = name;
  object.castShadow = !!options.cast;
  object.receiveShadow = options.receive !== false;
  parent.add(object);
  for (const geometry of geometries) if (geometry !== object.geometry) geometry.dispose();
  return object;
}

function localSheet(road, axis, fixed, from, to, lift, width = 0.15, segs = 2) {
  return axis === 'x'
    ? sheet(from, to, fixed - width / 2, fixed + width / 2, {
      segX: Math.max(1, Math.ceil((to - from) / 1.4)), segZ: segs, lift,
    })
    : sheet(fixed - width / 2, fixed + width / 2, from, to, {
      segX: segs, segZ: Math.max(1, Math.ceil((to - from) / 1.4)), lift,
    });
}

function arrowGeometry(x, z, direction) {
  const outline = [
    [-2.2, -0.42], [0.35, -0.42], [0.35, -1.0], [2.2, 0],
    [0.35, 1.0], [0.35, 0.42], [-2.2, 0.42],
  ];
  const centreForward = outline.reduce((sum, point) => sum + point[0], 0) / outline.length;
  const shape = new Shape();
  outline.forEach(([forward, lateral], index) => {
    const centredForward = forward - centreForward;
    if (index === 0) shape.moveTo(centredForward, lateral);
    else shape.lineTo(centredForward, lateral);
  });
  shape.closePath();
  // ShapeGeometry triangulates the concave arrow instead of fanning across its
  // notched head. Rotating the XY shape down maps its +Z normals to +Y.
  const geometry = new ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const forward = pos.getX(i);
    const lateral = pos.getZ(i);
    const px = x + forward * direction.x - lateral * direction.z;
    const pz = z + forward * direction.z + lateral * direction.x;
    pos.setXYZ(i, px, roadHeight(px, pz) + 0.024, pz);
    uv.setXY(i, px / 1.6, pz / 1.6);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function labelTexture(text, color) {
  const width = 512;
  const height = 128;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#07131d');
    gradient.addColorStop(1, '#102b38');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.strokeRect(5, 5, width - 10, height - 10);
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 62px "Noto Sans JP", "Yu Gothic", sans-serif';
    ctx.fillText(text, width / 2, height / 2 + 2);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    return texture;
  }
  // Node has no canvas. Preserve a real luminous sign texture for geometry tests;
  // the browser branch above rasterizes the actual label.
  const data = new Uint8Array(width * height * 4);
  const rgb = new Color(color);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const border = x < 5 || y < 5 || x >= width - 5 || y >= height - 5;
      const glyph = y > 30 && y < 98 && x > 28 && x < width - 28
        && ((x + Math.floor(y / 11) * 7) % 31 < 17);
      data[offset] = (border || glyph ? rgb.r : 0.025) * 255;
      data[offset + 1] = (border || glyph ? rgb.g : 0.075) * 255;
      data[offset + 2] = (border || glyph ? rgb.b : 0.11) * 255;
      data[offset + 3] = 255;
    }
  }
  const texture = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function addLamp(buckets, x, z, side, reach, lights, index) {
  const baseY = neonGroundHeight(x) + WALK_H + 0.02;
  const h = 6.8;
  buckets.poles.push(metricUV(new CylinderGeometry(0.075, 0.13, h, 12), 1.2).translate(x, baseY + h / 2, z));
  buckets.poles.push(boxAt(0.42, 0.18, 0.42, x, baseY + 0.09, z, { metres: 1.2 }));
  const dx = side === 'east' ? reach : side === 'west' ? -reach : 0;
  const dz = side === 'south' ? reach : side === 'north' ? -reach : 0;
  // Explicit three-point arm: a real bent tube rather than a floating horizontal bar.
  const armCurve = new CatmullRomCurve3([
    new Vector3(x, baseY + h - 0.12, z),
    new Vector3(x + dx * 0.35, baseY + h + 0.24, z + dz * 0.35),
    new Vector3(x + dx, baseY + h + 0.06, z + dz),
  ]);
  buckets.arms.push(metricUV(new TubeGeometry(armCurve, 10, 0.065, 8, false), 1.2));
  const alongX = side === 'north' || side === 'south';
  buckets.heads.push(alongX
    ? boxAt(0.72, 0.16, 0.34, x + dx, baseY + h - 0.01, z + dz, { metres: 1.2 })
    : boxAt(0.34, 0.16, 0.72, x + dx, baseY + h - 0.01, z + dz, { metres: 1.2 }));
  buckets.diffusers.push(alongX
    ? boxAt(0.60, 0.035, 0.27, x + dx, baseY + h - 0.105, z + dz, { metres: 1.2 })
    : boxAt(0.27, 0.035, 0.60, x + dx, baseY + h - 0.105, z + dz, { metres: 1.2 }));
  if (index % 7 === 0) {
    const light = new PointLight(0xccecff, 38, 15, 2);
    light.name = `neonStreetLight_${index}`;
    light.position.set(x + dx, baseY + h - 0.28, z + dz);
    light.castShadow = false;
    lights.push(light);
  }
}

export function createNeonDistrict({ sets } = {}) {
  sets = sets || {};
  const root = new Group();
  root.name = 'neonDistrict';
  root.userData.static = true;
  root.userData.interactive = false;

  const roads = SITE.neon.roads.map((road) => ({ ...road, network: SITE.neon.roads }));
  root.userData.route = {
    oneWay: true,
    loopRoads: [...LOOP_ORDER],
    corners: loopCorners(roads),
    entry: {
      road: 'ramp', x: SITE.neon.bounds.x0, z: SPAWN.z,
      heading: { ...DIRECTIONS.main }, returnDirection: { x: -1, z: 0 },
    },
  };
  const parts = partitionRoads(roads);
  const roadSurface = new Group();
  roadSurface.name = 'neonRoadSurface';
  roadSurface.userData.excludeFromReflection = true;
  root.add(roadSurface);
  // Wet-ground decals sample the planar reflection RT, so they must also be
  // hidden while that RT is being rendered into (otherwise GL reports a
  // framebuffer/texture feedback loop and the sampling is undefined). They stay
  // on root because their geometry is not an asphalt patch, but are excluded
  // explicitly alongside roadSurface.
  const wetSurfaceExtras = [];

  const asphaltMat = applyPbr(makeWetGround({
    color: 0x737985, roughness: 0.97, metalness: 0.015,
    normalScale: 1.2, f0: 0.038, wetDark: 0.43, wetRough: 0.085,
    rippleFreq: 0.92, rippleAmp: 0.52, envIntensity: 0.62,
    planeHeight: SITE.neon.height, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }), sets.asphalt, { normalScale: 1.2 });
  asphaltMat.color.setHex(0x363b45);

  const baseMat = applyPbr(makeWetGround({
    color: 0x252a32, roughness: 0.99, metalness: 0,
    normalScale: 1.0, f0: 0.025, wetDark: 0.25, wetRough: 0.13,
    rippleFreq: 0.72, rippleAmp: 0.3, envIntensity: 0.35,
    planeHeight: -0.065, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2,
  }), sets.asphalt, { normalScale: 1.0 });
  const plateauBaseMat = applyPbr(makeWetGround({
    color: 0x252a32, roughness: 0.99, metalness: 0,
    normalScale: 1.0, f0: 0.025, wetDark: 0.25, wetRough: 0.13,
    rippleFreq: 0.72, rippleAmp: 0.3, envIntensity: 0.35,
    planeHeight: SITE.neon.height - 0.065, polygonOffset: true,
    polygonOffsetFactor: 2, polygonOffsetUnits: 2,
  }), sets.asphalt, { normalScale: 1.0 });
  const base = new Mesh(groundPatch(SITE.neon.ramp.x1 - SITE.neon.bounds.x0,
    BOUNDS.z1 - BOUNDS.z0, {
      x: (SITE.neon.bounds.x0 + SITE.neon.ramp.x1) / 2, y: -0.065, z: 0,
      segX: 30, segZ: 147, metres: 2.1,
    }), baseMat);
  base.name = 'neonGroundBase';
  base.receiveShadow = true;
  roadSurface.add(base);
  const plateauBase = new Mesh(groundPatch(BOUNDS.x1 - SITE.neon.ramp.x1,
    BOUNDS.z1 - BOUNDS.z0, {
      x: (BOUNDS.x1 + SITE.neon.ramp.x1) / 2, y: SITE.neon.height - 0.065, z: 0,
      segX: 112, segZ: 147, metres: 2.1,
    }), plateauBaseMat);
  plateauBase.name = 'neonGroundPlateau';
  plateauBase.receiveShadow = true;
  roadSurface.add(plateauBase);

  for (const part of parts) {
    const geometry = sheet(part.x0, part.x1, part.z0, part.z1, {
      segX: Math.max(2, Math.ceil((part.x1 - part.x0) / 2.1)),
      segZ: Math.max(2, Math.ceil((part.z1 - part.z0) / 2.1)),
      lift: roadHeight,
      metres: 2.1,
    });
    const road = new Mesh(geometry, asphaltMat);
    road.name = `neonRoad_${part.name}_${roadSurface.children.length}`;
    road.userData.roadName = part.name;
    road.receiveShadow = true;
    roadSurface.add(road);
  }

  const walkMat = applyPbr(makeWetGround({
    color: 0x8a8d94, roughness: 0.94, metalness: 0.01,
    normalScale: 0.95, f0: 0.03, wetDark: 0.47, wetRough: 0.12,
    rippleFreq: 0.88, rippleAmp: 0.34, envIntensity: 0.55, planeHeight: SITE.neon.height + WALK_H,
  }), sets.sidewalk, { normalScale: 0.95 });
  const curbMat = applyPbr(makeWetSolid({
    color: 0xa3a5a8, roughness: 0.88, metalness: 0.02,
    wetDark: 0.64, wetRough: 0.15, envIntensity: 0.75,
  }), sets.sidewalk, { normalScale: 0.9 });
  const paintMat = makeWetGround({
    color: 0xd9dce0, roughness: 0.74, metalness: 0.02,
    f0: 0.045, wetDark: 0.58, wetRough: 0.065,
    rippleFreq: 0.95, rippleAmp: 0.24, envIntensity: 0.7,
    planeHeight: SITE.neon.height, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const repairMat = applyPbr(makeWetGround({
    color: 0x1d222a, roughness: 0.91, metalness: 0.02,
    normalScale: 1.35, f0: 0.035, wetDark: 0.26, wetRough: 0.06,
    rippleFreq: 0.8, rippleAmp: 0.4, envIntensity: 0.7,
    planeHeight: SITE.neon.height, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }), sets.asphalt, { normalScale: 1.35 });
  const metalMat = applyPbr(makeWetSolid({
    color: 0x737b86, roughness: 0.52, metalness: 0.72,
    wetDark: 0.58, wetRough: 0.14, envIntensity: 1.15,
  }), sets.metal || sets.asphalt, { normalScale: 0.8 });
  const darkMetalMat = applyPbr(makeWetSolid({
    color: 0x171d25, roughness: 0.58, metalness: 0.62,
    wetDark: 0.52, wetRough: 0.15, envIntensity: 0.95,
  }), sets.metal || sets.asphalt, { normalScale: 0.75 });
  const grateMat = applyPbr(makeWetSolid({
    color: 0x303741, roughness: 0.66, metalness: 0.55,
    wetDark: 0.48, wetRough: 0.12, envIntensity: 0.9,
  }), sets.grate || sets.metal || sets.asphalt, { normalScale: 0.8 });

  const b = {
    edges: [], merge: [], arrows: { ramp: [], main: [], east: [], top: [], west: [] },
    patches: [], walks: [], curbs: [], drains: [], bars: [], lids: [], rims: [],
    rails: [], posts: [], rampBarrierBeams: [], rampBarrierPosts: [],
    poles: [], arms: [], heads: [], diffusers: [],
    signPosts: [], neonHousings: [], cyan: [], magenta: [], walls: [],
  };
  const furnitureColliders = [];
  const furnitureBox = (tag, x0, x1, z0, z1, y0, y1) => {
    const baseY = neonGroundHeight((x0 + x1) / 2);
    furnitureColliders.push({ x0, x1, z0, z1, y0: y0 + baseY, y1: y1 + baseY, tag });
  };

  // Edge lines are split at junctions, never painted through them. Dashed
  // centerlines are omitted because every road carries traffic in one direction.
  for (const road of roads) {
    const axis = road.x1 - road.x0 > road.z1 - road.z0 ? 'x' : 'z';
    const edge0 = axis === 'x' ? road.z0 + 0.62 : road.x0 + 0.62;
    const edge1 = axis === 'x' ? road.z1 - 0.62 : road.x1 - 0.62;
    for (const edge of [edge0, edge1]) {
      for (const [a0, a1] of runsAlong(road, axis, edge, 3.0)) {
        b.edges.push(localSheet(road, axis, edge, a0, a1,
          (x, z) => roadHeight(x, z) + 0.018, 0.14, 2));
      }
    }
  }

  // One shared travel direction per road. Paint repeated arrows only on the
  // straight runs, leaving the four corners and the single tunnel merge clear.
  for (const road of roads) {
    const axis = roadAxis(road);
    const center = axis === 'x' ? (road.z0 + road.z1) / 2 : (road.x0 + road.x1) / 2;
    const direction = DIRECTIONS[road.name];
    const marks = [];
    let vertexStart = 0;
    for (const [a0, a1] of runsAlong(road, axis, center, 7).filter(([a, b]) => b - a > 18)) {
      for (const t of [0.22, 0.5, 0.78]) {
        const a = a0 + (a1 - a0) * t;
        const x = axis === 'x' ? a : center;
        const z = axis === 'x' ? center : a;
        const geometry = arrowGeometry(x, z, direction);
        b.arrows[road.name].push(geometry);
        marks.push({ x, z, vertexStart, vertexCount: geometry.attributes.position.count });
        vertexStart += geometry.attributes.position.count;
      }
    }
    const arrows = addMerged(root, `neonOneWayArrows_${road.name}`, b.arrows[road.name], paintMat);
    if (arrows) wetSurfaceExtras.push(arrows);
    arrows.userData.roadName = road.name;
    arrows.userData.direction = { ...direction };
    arrows.userData.marks = marks;
  }

  // The sole at-grade treatment is one forward merge arrow before the first
  // corner. There are deliberately no crosswalks or stop bars at loop junctions.
  const entryMergeGeometry = arrowGeometry(102, 9.25, DIRECTIONS.main);
  b.merge.push(entryMergeGeometry);
  const entryMerge = addMerged(root, 'neonEntryMerge', b.merge, paintMat);
  if (entryMerge) wetSurfaceExtras.push(entryMerge);
  entryMerge.userData.treatment = 'single-entry-merge';
  entryMerge.userData.direction = { ...DIRECTIONS.main };
  entryMerge.userData.marks = [{
    x: 102, z: 9.25, vertexStart: 0, vertexCount: entryMergeGeometry.attributes.position.count,
  }];

  // Sidewalk ribbons and individually jointed granite kerbs on both road edges.
  for (const road of roads) {
    const axis = road.x1 - road.x0 > road.z1 - road.z0 ? 'x' : 'z';
    const edges = axis === 'x' ? [road.z0, road.z1] : [road.x0, road.x1];
    for (const edge of edges) {
      for (const [a0, a1] of runsAlong(road, axis, edge, 3.0)) {
        const out0 = Math.min(edge, axis === 'x' ? BOUNDS.z0 : BOUNDS.x0);
        const out1 = Math.max(edge, axis === 'x' ? BOUNDS.z1 : BOUNDS.x1);
        const sign = edge === (axis === 'x' ? road.z0 : road.x0) ? -1 : 1;
        const w0 = edge + sign * 0.12;
        const w1 = Math.max(out0, Math.min(out1, edge + sign * WALK_W));
        if (Math.abs(w1 - w0) < 0.3) continue;
        b.walks.push(axis === 'x'
          ? sheet(a0, a1, w0, w1, {
            segX: Math.ceil((a1 - a0) / 2), segZ: 2,
            lift: (x) => neonGroundHeight(x) + WALK_H,
          })
          : sheet(w0, w1, a0, a1, {
            segX: 2, segZ: Math.ceil((a1 - a0) / 2),
            lift: (x) => neonGroundHeight(x) + WALK_H,
          }));
        const length = a1 - a0;
        const count = Math.ceil(length / 1.35);
        const curbCenter = edge + sign * 0.12;
        if (road.name !== 'ramp') {
          furnitureBox('neonCurb',
            axis === 'x' ? a0 : curbCenter - 0.12,
            axis === 'x' ? a1 : curbCenter + 0.12,
            axis === 'x' ? curbCenter - 0.12 : a0,
            axis === 'x' ? curbCenter + 0.12 : a1,
            0, 0.20);
        }
        for (let i = 0; i < count; i++) {
          const c0 = a0 + length * i / count;
          const c1 = a0 + length * (i + 1) / count - 0.018;
          const c = (c0 + c1) / 2;
          const len = c1 - c0;
          if (road.name === 'ramp') {
            furnitureBox('neonCurb',
              axis === 'x' ? c0 : curbCenter - 0.12,
              axis === 'x' ? c1 : curbCenter + 0.12,
              axis === 'x' ? curbCenter - 0.12 : c0,
              axis === 'x' ? curbCenter + 0.12 : c1,
              0, 0.20);
          }
          const curbY = neonGroundHeight(axis === 'x' ? c : edge + sign * 0.12);
          b.curbs.push(axis === 'x'
            ? boxAt(len, 0.20, 0.24, c, curbY + 0.10, edge + sign * 0.12, { metres: 1.2 })
            : boxAt(0.24, 0.20, len, edge + sign * 0.12, curbY + 0.10, c, { metres: 1.2 }));
        }
      }
    }
  }

  // Gullies: recessed dark trough plus actual metal bars, not a painted rectangle.
  for (const road of roads) {
    const axis = road.x1 - road.x0 > road.z1 - road.z0 ? 'x' : 'z';
    const edge = axis === 'x' ? road.z0 + 0.28 : road.x0 + 0.28;
    for (const [a0, a1] of runsAlong(road, axis, edge, 5.0)) {
      for (let a = a0 + 3; a < a1 - 1; a += 13.5) {
        const w = 0.42;
        if (axis === 'x') {
          b.drains.push(boxAt(1.25, 0.025, w, a, roadHeight(a, edge) + 0.012, edge, { metres: 0.5 }));
          for (let k = 0; k < 9; k++) {
            b.bars.push(boxAt(0.055, 0.035, w, a - 0.54 + k * 0.135,
              roadHeight(a, edge) + 0.034, edge, { metres: 0.5 }));
          }
        } else {
          b.drains.push(boxAt(w, 0.025, 1.25, edge, roadHeight(edge, a) + 0.012, a, { metres: 0.5 }));
          for (let k = 0; k < 9; k++) {
            b.bars.push(boxAt(w, 0.035, 0.055, edge,
              roadHeight(edge, a) + 0.034, a - 0.54 + k * 0.135, { metres: 0.5 }));
          }
        }
      }
    }
  }

  const surfaceDetails = [];
  for (const road of roads) {
    const axis = roadAxis(road);
    const center = axis === 'x' ? (road.z0 + road.z1) / 2 : (road.x0 + road.x1) / 2;
    const run = runsAlong(road, axis, center, 8).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];
    if (!run) continue;
    for (const [index, t] of [0.27, 0.68].entries()) {
      const a = run[0] + (run[1] - run[0]) * t;
      const lateral = center + (index === 0 ? -2.7 : 2.7);
      const x = axis === 'x' ? a : lateral;
      const z = axis === 'x' ? lateral : a;
      surfaceDetails.push({ x, z, r: 0.32 + index * 0.035, axis, seed: x * 3 + z });
    }
  }
  // The tunnel entry is part of main, but gets its own cover and repair so the
  // first metres read as an authored merge rather than an abrupt road rectangle.
  surfaceDetails.push({ x: 100, z: 13.7, r: 0.30, axis: 'x', seed: 1137, entry: true });
  for (const { x, z, r, axis, seed } of surfaceDetails) {
    const y = roadHeight(x, z);
    b.lids.push(metricUV(new CylinderGeometry(r, r * 0.98, 0.045, 28), 0.8).translate(x, y + 0.018, z));
    b.rims.push(metricUV(new TorusGeometry(r + 0.025, 0.032, 6, 28), 0.6).rotateX(Math.PI / 2).translate(x, y + 0.035, z));
    for (let k = -2; k <= 2; k++) {
      b.rims.push(boxAt(r * 1.25, 0.012, 0.022, x, y + 0.045, z + k * r * 0.23, { metres: 0.6 }));
    }
    const patchX = axis === 'x' ? x + 2.4 : x;
    const patchZ = axis === 'x' ? z : z + 2.4;
    b.patches.push(patch(patchX, patchZ,
      axis === 'x' ? 3.2 : 0.52, axis === 'x' ? 0.52 : 3.2, 0, seed));
  }

  // W-profile guardrail runs sit beyond the kerb, with posts and two horizontal beams.
  const railRun = (axis, fixed, from, to) => {
    const length = to - from;
    const center = (from + to) / 2;
    const baseY = neonGroundHeight(axis === 'x' ? center : fixed);
    const y = baseY + WALK_H + 0.78;
    furnitureBox('neonGuardrail',
      axis === 'x' ? from - 0.06 : fixed - 0.06,
      axis === 'x' ? to + 0.06 : fixed + 0.06,
      axis === 'x' ? fixed - 0.06 : from - 0.06,
      axis === 'x' ? fixed + 0.06 : to + 0.06,
      WALK_H, WALK_H + 0.92);
    if (axis === 'x') {
      b.rails.push(boxAt(length, 0.16, 0.09, center, y, fixed, { metres: 1.2 }));
      b.rails.push(boxAt(length, 0.10, 0.065, center, y - 0.30, fixed, { metres: 1.2 }));
      for (let a = from; a <= to + 0.01; a += 2.2) {
        b.posts.push(boxAt(0.11, 0.92, 0.11, a, baseY + WALK_H + 0.46, fixed, { metres: 1.2 }));
      }
    } else {
      b.rails.push(boxAt(0.09, 0.16, length, fixed, y, center, { metres: 1.2 }));
      b.rails.push(boxAt(0.065, 0.10, length, fixed, y - 0.30, center, { metres: 1.2 }));
      for (let a = from; a <= to + 0.01; a += 2.2) {
        b.posts.push(boxAt(0.11, 0.92, 0.11, fixed, baseY + WALK_H + 0.46, a, { metres: 1.2 }));
      }
    }
  };
  // Guardrails follow the outside of each configured loop road. Their only breaks
  // are the generated corner clearances; the open ramp keeps both shoulders clear.
  for (const road of roads) {
    if (road.name === 'ramp') continue;
    const axis = roadAxis(road);
    const fixed = road.name === 'main' ? road.z1 + WALK_W - 0.25
      : road.name === 'east' ? road.x1 + WALK_W - 0.25
        : road.name === 'top' ? road.z0 - WALK_W + 0.25
          : road.x0 - WALK_W + 0.25;
    for (const [from, to] of runsAlong(road, axis, fixed, 4)) {
      if (to - from >= 20) railRun(axis, fixed, from, to);
    }
  }

  const rampBarriers = neonRampBarriers();
  for (const barrier of rampBarriers) {
    const cx = (barrier.x0 + barrier.x1) / 2;
    const cz = (barrier.z0 + barrier.z1) / 2;
    const ground = neonGroundHeight(cx);
    b.rampBarrierBeams.push(boxAt(barrier.x1 - barrier.x0, 0.16, 0.12,
      cx, ground + 0.88, cz, { metres: 1.2 }));
    b.rampBarrierPosts.push(boxAt(0.12, 1.25, 0.12,
      cx, ground + 0.56, cz, { metres: 1.2 }));
  }

  const lights = [];
  const lampStations = [];
  for (const road of roads) {
    const axis = roadAxis(road);
    const low = axis === 'x' ? road.z0 : road.x0;
    const high = axis === 'x' ? road.z1 : road.x1;
    for (const [edge, sign] of [[low, -1], [high, 1]]) {
      const poleEdge = edge + sign * WALK_W * 0.72;
      const side = axis === 'x' ? (sign < 0 ? 'south' : 'north') : (sign < 0 ? 'east' : 'west');
      for (const [a0, a1] of runsAlong(road, axis, poleEdge, 5)) {
        if (a1 - a0 < 20) continue;
        for (let a = Math.ceil((a0 + 8) / 42) * 42; a <= a1 - 6; a += 42) {
          lampStations.push({
            x: axis === 'x' ? a : poleEdge,
            z: axis === 'x' ? poleEdge : a,
            side, roadName: road.name,
          });
        }
      }
    }
  }
  const main = roads.find((road) => road.name === 'main');
  lampStations.push({
    x: SPAWN.x + 2, z: main.z0 - WALK_W * 0.72, side: 'south', roadName: 'ramp', entry: true,
  });
  lampStations.forEach((station, i) => {
    addLamp(b, station.x, station.z, station.side, 1.25, lights, i);
    furnitureBox('neonLampPole',
      station.x - 0.21, station.x + 0.21,
      station.z - 0.21, station.z + 0.21,
      WALK_H + 0.02, WALK_H + 0.02 + 6.8);
  });
  lights.forEach((light) => root.add(light));

  // Restrained neon: dark extrusion/housing and a inset luminous strip on selected kerbs.
  for (const road of roads) {
    const axis = road.x1 - road.x0 > road.z1 - road.z0 ? 'x' : 'z';
    const edges = axis === 'x' ? [road.z0 - 0.03, road.z1 + 0.03] : [road.x0 - 0.03, road.x1 + 0.03];
    for (const edge of edges) {
      for (const [a0, a1] of runsAlong(road, axis, edge, 5.0)) {
        if (a1 - a0 < 8 || road.name === 'main' && edge > 10) continue;
        const color = road.name === 'main' || road.name === 'east' ? b.cyan : b.magenta;
        const len = a1 - a0 - 0.3;
        const c = (a0 + a1) / 2;
        const stripY = neonGroundHeight(axis === 'x' ? c : edge) + WALK_H;
        if (axis === 'x') {
          b.neonHousings.push(boxAt(len, 0.055, 0.07, c, stripY + 0.035, edge, { metres: 1.2 }));
          color.push(boxAt(len, 0.022, 0.028, c, stripY + 0.071, edge, { metres: 1.2 }));
        } else {
          b.neonHousings.push(boxAt(0.07, 0.055, len, edge, stripY + 0.035, c, { metres: 1.2 }));
          color.push(boxAt(0.028, 0.022, len, edge, stripY + 0.071, c, { metres: 1.2 }));
        }
      }
    }
  }

  // roadside entry decision signs: LOOP faces the arriving tunnel driver, RETURN
  // faces a driver who has turned around and is heading west to the portal.
  for (const sign of [
    { key: 'LOOP', text: 'LOOP →', x: 230, z: 1.65, poleZ: -1.0, yaw: -Math.PI / 2, color: '#66e8ff' },
    { key: 'RETURN', text: 'RETURN ←', x: 150, z: 1.65, poleZ: -1.0, yaw: Math.PI / 2, color: '#ffbf6a' },
  ]) {
    const boardY = neonGroundHeight(sign.x) + 3.35;
    const board = new Mesh(box(6.4, 1.15, 0.16, { metres: 1.2 }), darkMetalMat);
    board.name = `neonEntrySignBoard_${sign.key}`;
    board.position.set(sign.x, boardY, sign.z);
    board.rotation.y = sign.yaw;
    board.castShadow = true;
    root.add(board);

    const face = new Mesh(new PlaneGeometry(6.0, 0.86), new MeshBasicMaterial({
      map: labelTexture(sign.text, sign.color), side: DoubleSide, toneMapped: false,
    }));
    face.name = `neonEntrySign_${sign.key}`;
    face.position.set(
      sign.x + Math.sin(sign.yaw) * 0.09,
      boardY,
      sign.z + Math.cos(sign.yaw) * 0.09,
    );
    face.rotation.y = sign.yaw;
    face.userData.text = sign.text;
    face.userData.facing = sign.key === 'LOOP' ? { x: -1, z: 0 } : { x: 1, z: 0 };
    root.add(face);
    b.signPosts.push(metricUV(new CylinderGeometry(0.055, 0.075, 3.0, 10), 1.0)
      .translate(sign.x, neonGroundHeight(sign.x) + 1.58, sign.poleZ));
    furnitureBox('neonEntrySignpost',
      sign.x - 0.09, sign.x + 0.09,
      sign.poleZ - 0.09, sign.poleZ + 0.09,
      0.08, 3.08);
  }

  for (const [name, geoms, mat, opts] of [
    ['neonEdgeLines', b.edges, paintMat, undefined],
    ['neonRepairPatches', b.patches, repairMat, undefined],
    ['neonSidewalks', b.walks, walkMat, { receive: true }],
  ]) {
    const mesh = addMerged(root, name, geoms, mat, opts);
    if (mesh) wetSurfaceExtras.push(mesh);
  }
  addMerged(root, 'neonCurbFaces', b.curbs, curbMat, { cast: true });
  addMerged(root, 'neonDrainInlays', b.drains, darkMetalMat);
  addMerged(root, 'neonDrainGrates', b.bars, grateMat, { cast: true });
  addMerged(root, 'neonManholeLids', b.lids, darkMetalMat, { cast: true });
  addMerged(root, 'neonManholeRims', b.rims, metalMat, { cast: true });
  addMerged(root, 'neonGuardrailBeams', b.rails, metalMat, { cast: true });
  addMerged(root, 'neonGuardrailPosts', b.posts, metalMat, { cast: true });
  addMerged(root, 'neonRampBarrierBeams', b.rampBarrierBeams, metalMat, { cast: true });
  addMerged(root, 'neonRampBarrierPosts', b.rampBarrierPosts, metalMat, { cast: true });
  const lampPoles = addMerged(root, 'neonLampPoles', b.poles, darkMetalMat, { cast: true });
  lampPoles.userData.stations = lampStations;
  addMerged(root, 'neonLampArms', b.arms, darkMetalMat, { cast: true });
  addMerged(root, 'neonLampHeads', b.heads, darkMetalMat, { cast: true });
  const diffuserMat = new MeshStandardMaterial({
    color: 0xd8e8ee, emissive: 0xc7e7ff, emissiveIntensity: 5.2,
    roughness: 0.32, metalness: 0.05,
  });
  addMerged(root, 'neonLampDiffusers', b.diffusers, diffuserMat);
  addMerged(root, 'neonEntrySignPosts', b.signPosts, darkMetalMat, { cast: true });
  addMerged(root, 'neonEdgeHousings', b.neonHousings, darkMetalMat, { cast: true });
  const cyanMat = new MeshStandardMaterial({
    color: 0x54e7f2, emissive: 0x19d9ec, emissiveIntensity: 3.5, roughness: 0.35,
  });
  const magentaMat = new MeshStandardMaterial({
    color: 0xf276d8, emissive: 0xe332b5, emissiveIntensity: 3.0, roughness: 0.38,
  });
  addMerged(root, 'neonCyanStrips', b.cyan, cyanMat);
  addMerged(root, 'neonMagentaStrips', b.magenta, magentaMat);

  // Architecture is generated only when this lazy map is loaded. Its footprints
  // are derived from road-expanded blocks, so signs and balconies can project over
  // the sidewalk without ever putting a wall or collider in the carriageway.
  const buildings = buildNeonBuildings({ sets, roads, bounds: BOUNDS });
  root.add(buildings.root);
  const streetLife = buildNeonProps();
  root.add(streetLife.root);

  // Only outer boundaries collide. The west wall is split around the tunnel portal.
  // Building footprints remain physics colliders, but their visible massing belongs to
  // neonBuildings; rendering them again here would bury the district in solid boxes.
  const H = SITE.neon.height;
  const boundaryColliders = [
    { x0: BOUNDS.x0, x1: BOUNDS.x0 + 1.2, z0: BOUNDS.z0, z1: PORTAL.z0, y0: 0, y1: 7, tag: 'neonBoundaryWestNorth' },
    { x0: BOUNDS.x0, x1: BOUNDS.x0 + 1.2, z0: PORTAL.z1, z1: BOUNDS.z1, y0: 0, y1: 7, tag: 'neonBoundaryWestSouth' },
    { x0: BOUNDS.x1 - 1.2, x1: BOUNDS.x1, z0: BOUNDS.z0, z1: BOUNDS.z1, y0: H - 1, y1: H + 6, tag: 'neonBoundaryEast' },
    { x0: BOUNDS.x0, x1: BOUNDS.x1, z0: BOUNDS.z0, z1: BOUNDS.z0 + 1.2, y0: H - 1, y1: H + 6, tag: 'neonBoundaryNorth' },
    { x0: BOUNDS.x0, x1: BOUNDS.x1, z0: BOUNDS.z1 - 1.2, z1: BOUNDS.z1, y0: H - 1, y1: H + 6, tag: 'neonBoundarySouth' },
  ];
  const colliders = [
    ...boundaryColliders,
    neonPlateauCollider(),
    ...neonRoadColliders(),
    neonRampCollider(),
    ...rampBarriers,
    ...buildings.colliders,
    ...streetLife.colliders,
    ...furnitureColliders,
  ];
  const wallMat = applyPbr(makeWetSolid({
    color: 0x444b57, roughness: 0.91, metalness: 0.03,
    wetDark: 0.62, wetRough: 0.17, envIntensity: 0.65,
  }), sets.wall || sets.sidewalk || sets.asphalt, { normalScale: 0.9 });
  for (const c of boundaryColliders) {
    b.walls.push(boxAt(c.x1 - c.x0, c.y1 - c.y0, c.z1 - c.z0,
      (c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2, (c.z0 + c.z1) / 2, { metres: 1.8 }));
  }
  addMerged(root, 'neonBoundaryWalls', b.walls, wallMat, { cast: true, receive: true });

  root.userData.materials = {
    asphaltMat, baseMat, plateauBaseMat, walkMat, curbMat, paintMat, repairMat,
  };
  root.userData.drawCalls = (() => {
    let count = 0;
    root.traverse((object) => { if (object.isMesh) count++; });
    return count;
  })();
  return {
    id: 'neon', name: '霓虹街区', root,
    physics: {
      spawn: { ...SPAWN, y: SPAWN.y + neonGroundHeight(SPAWN.x) },
      colliders, includeFixtures: false, groundHeight: neonGroundHeight,
    },
    bounds: { ...BOUNDS },
    reflectionExclusions: [roadSurface, ...wetSurfaceExtras],
  };
}
