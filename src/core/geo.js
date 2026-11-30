import {
  BufferGeometry, CatmullRomCurve3, Color, Mesh, MeshStandardMaterial, PlaneGeometry,
  BoxGeometry, CylinderGeometry, Shape, ExtrudeGeometry, TubeGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
export { mergeGeometries };

// Rewrites UVs so 1 texture repeat covers `metres` of surface. Keeps texel density
// constant across the whole site, which is what sells photogrammetry-based PBR.
export function metricUV(geom, metres = 1, axisHint = null) {
  const uv = geom.attributes.uv;
  if (!uv) return geom;
  const pos = geom.attributes.position;
  const normal = geom.attributes.normal;
  const nor = geom.attributes.normal ? 1 : 0;
  for (let i = 0; i < uv.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    let u;
    let v;
    if (axisHint === 'xz') {
      u = x; v = z;
    } else if (axisHint === 'xy') {
      u = x; v = y;
    } else if (axisHint === 'zy') {
      u = z; v = y;
    } else if (nor) {
      const nx = Math.abs(normal.getX(i));
      const ny = Math.abs(normal.getY(i));
      const nz = Math.abs(normal.getZ(i));
      if (ny > nx && ny > nz) { u = x; v = z; }
      else if (nx > nz) { u = z; v = y; }
      else { u = x; v = y; }
    } else {
      u = x; v = z;
    }
    uv.setXY(i, u / metres, v / metres);
  }
  uv.needsUpdate = true;
  return geom;
}

export function plane(w, h, opts = {}) {
  const { widthSeg = 1, heightSeg = 1 } = opts;
  return new PlaneGeometry(w, h, widthSeg, heightSeg);
}

// Horizontal ground patch, centred at (cx, cz), at height y.
export function groundPatch(w, d, { x = 0, y = 0, z = 0, segX = 1, segZ = 1, metres = 1 } = {}) {
  const g = new PlaneGeometry(w, d, segX, segZ);
  g.rotateX(-Math.PI / 2);
  metricUV(g, metres, 'xz');
  g.translate(x, y, z);
  return g;
}

export function box(w, h, d, { metres = 1 } = {}) {
  const g = new BoxGeometry(w, h, d);
  metricUV(g, metres);
  return g;
}

export function boxAt(w, h, d, x, y, z, opts = {}) {
  const g = box(w, h, d, opts);
  g.translate(x, y, z);
  return g;
}

export function tube(points, radius = 0.02, tubular = 12, radial = 6, closed = false) {
  const curve = Array.isArray(points)
    ? new CatmullRomCurve3(points.map((p) => new Vector3(p[0], p[1], p[2])), closed, 'catmullrom', 0.05)
    : points;
  return new TubeGeometry(curve, tubular, radius, radial, closed);
}

// Wire hung between two points: parabolic sag, sampled as a smooth curve.
export function catenary(a, b, sag = 0.6, segments = 14) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t - Math.sin(Math.PI * t) * sag;
    const z = a[2] + (b[2] - a[2]) * t;
    pts.push(new Vector3(x, y, z));
  }
  return new CatmullRomCurve3(pts, false, 'catmullrom', 0.15);
}

export function roundedRectShape(w, h, r) {
  const s = new Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export function extrude(shape, depth, opts = {}) {
  const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 8, ...opts });
  g.computeVertexNormals();
  return g;
}

export function cylinder(rTop, rBottom, h, seg = 16, opts = {}) {
  const { openEnded = false } = opts;
  return new CylinderGeometry(rTop, rBottom, h, seg, 1, openEnded);
}

export function mesh(geom, material, { cast = false, receive = false, name = '' } = {}) {
  const m = new Mesh(geom, material);
  m.castShadow = cast;
  m.receiveShadow = receive;
  m.name = name;
  return m;
}

export function colorHexOrName(c) { return new Color(c); }

export function standardMat(params) { return new MeshStandardMaterial(params); }

export function mergeList(list) {
  const src = list.filter(Boolean);
  if (!src.length) return new BufferGeometry();
  if (src.length === 1) return src[0];
  // ExtrudeGeometry comes out non-indexed while every primitive here is indexed, and
  // mergeGeometries refuses the mix outright. Normalising to non-indexed costs vertices
  // but never triangles, and keeps any caller from having to remember which is which.
  const flat = src.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(flat, false);
  flat.forEach((g) => { if (g !== merged) g.dispose(); });
  src.forEach((g) => { if (!flat.includes(g)) g.dispose(); });
  return merged ?? new BufferGeometry();
}

// Merchandise merges on the order of a thousand small primitives at once, and
// mergeList's non-indexing normalisation would triple their vertex count for no
// gain. Every geometry that goes through here is a primitive (lathe/cylinder/
// box/plane) or the hand-built prism below, so the index survives untouched.
export function mergeIndexed(list) {
  const src = list.filter(Boolean);
  if (!src.length) return new BufferGeometry();
  if (src.length === 1) return src[0];
  return mergeGeometries(src, false) ?? new BufferGeometry();
}
