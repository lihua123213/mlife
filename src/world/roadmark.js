// Street-level detail that sits on or beside the carriageway: granite kerb faces,
// ramped aprons at the crossings, zebra stripes, lane paint, Japanese road text,
// tactile paving (点字ブロック), gully gratings, manhole lids and tar repairs.
//
// Two rules drive the whole module:
//  1. Every sheet that is coplanar with a ground surface is subdivided and its
//     vertices lifted onto *the same displaced mesh* street.js builds (see
//     makeSampler), so nothing floats or sinks where the road undulates and crowns.
//  2. Those sheets are built with makeWetGround so they inherit the planar
//     reflection, the puddle mask and the rain ripples; vertical faces use
//     makeWetSolid. planeHeight 0 for road level, SITE.curb.height for walk level.
//
// Geometry is merged per material: 10 meshes / 10 materials.

import {
  BufferGeometry, CanvasTexture, ClampToEdgeWrapping, Float32BufferAttribute,
  Group, Mesh, NoColorSpace, RepeatWrapping, SRGBColorSpace,
} from 'three';
import { SITE, clamp, lerp, smoothstep } from '../site.js';
import { box, boxAt, cylinder, mergeList, metricUV } from '../core/geo.js';
import { applyPbr } from '../core/assets.js';
import { makeWetGround, makeWetSolid } from '../core/wet.js';
import {
  blobs, canvas, css, fbmField, mulberry, normalFromField,
} from '../core/texutil.js';

const KERB_H = SITE.curb.height;   // 0.15 sidewalk top above carriageway
const KERB_W = SITE.curb.width;    // 0.30 kerb band width
const JOINT_PITCH = 4.0;           // expansion joint spacing
const JOINT_GAP = 0.018;
const UPSTAND = 0.022;             // granite top over the walk mesh
const WALK_OFF = 0.018;            // apron concrete top over the walk mesh
const ROAD_OFF = 0.010;            // paint over the road mesh
const PAINT_TILE = 1.6;            // metres per wear-texture repeat
const TENJI = 0.30;                // one tactile tile covers 300 mm
const TENJI_Y = KERB_H + 0.010;    // tactile slab centre
const TENJI_H = 0.042;
const D = SITE.lane.dash;

/* ================================================================== *
 * 1. Replication of street.js' displaced ground meshes
 * ================================================================== */

function makeSampler(cfg) {
  const rnd = mulberry(cfg.seed);
  const p0 = rnd() * 6.28;
  const p1 = rnd() * 6.28;
  const p2 = rnd() * 6.28;
  const segX = cfg.segX || 1;
  const segZ = cfg.segZ || 1;
  const analytic = (x, z) => (cfg.base || 0)
    + Math.sin(x * 0.55 + p0) * Math.cos(z * 0.47 + p1) * cfg.amp
    + Math.sin(x * 1.7 + p2) * Math.cos(z * 2.1 + p0) * cfg.amp * 0.45
    + (cfg.crown ? cfg.crown * Math.abs(z) * Math.abs(z) * 0.0008 : 0);
  const gx = new Float64Array(segX + 1);
  const gz = new Float64Array(segZ + 1);
  for (let i = 0; i <= segX; i++) gx[i] = cfg.x0 + ((cfg.x1 - cfg.x0) * i) / segX;
  for (let j = 0; j <= segZ; j++) gz[j] = cfg.z0 + ((cfg.z1 - cfg.z0) * j) / segZ;
  const val = new Float64Array((segX + 1) * (segZ + 1));
  for (let j = 0; j <= segZ; j++) {
    for (let i = 0; i <= segX; i++) val[j * (segX + 1) + i] = analytic(gx[i], gz[j]);
  }
  // Bilinear over the displaced node grid == the surface that is actually drawn.
  return (x, z) => {
    const fx = clamp(((x - cfg.x0) / (cfg.x1 - cfg.x0)) * segX, 0, segX);
    const fz = clamp(((z - cfg.z0) / (cfg.z1 - cfg.z0)) * segZ, 0, segZ);
    const i0 = Math.min(segX - 1, Math.floor(fx));
    const j0 = Math.min(segZ - 1, Math.floor(fz));
    const tx = fx - i0;
    const tz = fz - j0;
    const w = segX + 1;
    return lerp(
      lerp(val[j0 * w + i0], val[j0 * w + i0 + 1], tx),
      lerp(val[(j0 + 1) * w + i0], val[(j0 + 1) * w + i0 + 1], tx),
      tz,
    );
  };
}

const RM = SITE.road.main;
const RS = SITE.road.side;
const roadMainY = makeSampler({
  seed: 21, amp: 0.011, crown: -1, segX: 26, segZ: 26,
  x0: RM.x0, x1: RM.x1, z0: RM.z0, z1: RM.z1,
});
const roadSideY = makeSampler({
  seed: 44, amp: 0.01, crown: -1, segX: 20, segZ: 30,
  x0: RS.x0, x1: RS.x1, z0: RS.z0, z1: RS.z1,
});
const walkFrontY = makeSampler({
  seed: 5, amp: 0.006, base: KERB_H, segX: 16, segZ: 4,
  x0: -22, x1: SITE.store.x1, z0: SITE.walk.front.z0, z1: SITE.walk.front.z1,
});
const walkRightY = makeSampler({
  seed: 9, amp: 0.006, base: KERB_H, segX: 4, segZ: 12,
  x0: SITE.store.x1, x1: SITE.walk.right.x1, z0: -10.75, z1: SITE.walk.front.z0,
});

const roadY = (x, z) => (z > RM.z0 || x < RS.x0 ? roadMainY(x, z) : roadSideY(x, z));
const walkY = (x, z) => {
  if (z >= RM.z1) return KERB_H;                 // far sidewalk, flat
  if (x >= SITE.store.x1 && x <= SITE.walk.right.x1) {
    // North of the front-walk line the corner slab is flat; only the right-hand
    // walk (z < 0) carries street.js' undulation.
    return z <= SITE.walk.front.z0 ? walkRightY(x, z) : KERB_H;
  }
  if (z >= SITE.walk.front.z0 && z <= SITE.walk.front.z1) return walkFrontY(x, z);
  return KERB_H;
};
const roadLift = (x, z) => roadY(x, z) + ROAD_OFF;
// Is this plan position on carriageway or on pavement? (site.js domain test)
const onRoad = (x, z) => (z > RM.z0 && z < RM.z1)
  || (x > RS.x0 && x < RS.x1 && z > RS.z0 && z < RS.z1);
const surfaceY = (x, z) => (onRoad(x, z) ? roadY(x, z) : walkY(x, z));

/* ================================================================== *
 * 2. Geometry builders
 * ================================================================== */

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Bilinear sheet: p00 -> p10 along u, p00 -> p01 along v, winding resolved against
 * opt.normal. opt.lift(x, z) replaces y so the sheet hugs the ground mesh.
 * UVs are metric unless opt.uvRect maps into an atlas. opt.colFn fills RGBA
 * vertex colours (u, v, x, y, z).
 */
function faceGrid(p00, p10, p01, p11, nu, nv, opt = {}) {
  const {
    lift = null, metres = PAINT_TILE, axis = 'xz', uvRect = null,
    colFn = null, normal = [0, 1, 0],
  } = opt;
  const flip = dot3(cross3(sub3(p10, p00), sub3(p01, p00)), normal) < 0;
  const pos = [];
  const uv = [];
  const col = colFn ? [] : null;
  for (let j = 0; j <= nv; j++) {
    const fv = nv ? j / nv : 0.5;
    for (let i = 0; i <= nu; i++) {
      const fu = nu ? i / nu : 0.5;
      const w00 = (1 - fu) * (1 - fv);
      const w10 = fu * (1 - fv);
      const w01 = (1 - fu) * fv;
      const w11 = fu * fv;
      const x = w00 * p00[0] + w10 * p10[0] + w01 * p01[0] + w11 * p11[0];
      let y = w00 * p00[1] + w10 * p10[1] + w01 * p01[1] + w11 * p11[1];
      const z = w00 * p00[2] + w10 * p10[2] + w01 * p01[2] + w11 * p11[2];
      if (lift) y = lift(x, z);
      pos.push(x, y, z);
      uv.push(uvRect ? lerp(uvRect[0], uvRect[1], fu) : 0,
        uvRect ? lerp(uvRect[2], uvRect[3], fv) : 0);
      if (colFn) {
        const c = colFn(fu, fv, x, y, z);
        col.push(c[0], c[1], c[2], c.length > 3 ? c[3] : 1);
      }
    }
  }
  const idx = [];
  const row = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      if (flip) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  if (!uvRect) metricUV(g, metres, axis);
  g.computeVertexNormals();
  return g;
}

/** Horizontal sheet following the carriageway. */
function roadSheet(x0, x1, z0, z1, nu, nv, opt = {}) {
  return faceGrid(
    [x0, 0, z0], [x1, 0, z0], [x0, 0, z1], [x1, 0, z1],
    nu, nv, { lift: opt.lift || roadLift, ...opt },
  );
}

/** Convex polygon face for cheeks and closing sections. */
function poly(pts, normalHint, opt = {}) {
  const { metres = 1.1, axis = 'xy' } = opt;
  const pos = [];
  const uv = [];
  for (const p of pts) { pos.push(p[0], p[1], p[2]); uv.push(0, 0); }
  const idx = [];
  for (let i = 1; i < pts.length - 1; i++) idx.push(0, i, i + 1);
  if (dot3(cross3(sub3(pts[1], pts[0]), sub3(pts[2], pts[0])), normalHint) < 0) {
    for (let k = 0; k < idx.length; k += 3) {
      const t = idx[k + 1];
      idx[k + 1] = idx[k + 2];
      idx[k + 2] = t;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  metricUV(g, metres, axis);
  g.computeVertexNormals();
  return g;
}

function ensureColor(g, fn) {
  if (g.attributes.color) return g;
  const pos = g.attributes.position;
  const arr = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
    arr[i * 4] = c[0];
    arr[i * 4 + 1] = c[1];
    arr[i * 4 + 2] = c[2];
    arr[i * 4 + 3] = c.length > 3 ? c[3] : 1;
  }
  g.setAttribute('color', new Float32BufferAttribute(arr, 4));
  return g;
}

/** Split a run into kerb modules, joints locked to the world grid. */
function jointSpans(from, to, pitch = JOINT_PITCH, gap = JOINT_GAP) {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const out = [];
  let start = lo;
  for (let j = Math.ceil(lo / pitch) * pitch; j < hi; j += pitch) {
    if (j - gap * 0.5 > start + 0.25) out.push([start, j - gap * 0.5]);
    start = j + gap * 0.5;
  }
  if (hi > start + 0.25) out.push([start, hi]);
  return out;
}

function subtractGaps(a, b, gap) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const g0 = Math.max(lo, Math.min(gap[0], gap[1]));
  const g1 = Math.min(hi, Math.max(gap[0], gap[1]));
  const out = [];
  if (g0 > lo + 0.2) out.push([lo, g0]);
  if (hi > g1 + 0.2) out.push([g1, hi]);
  return out;
}

/* ================================================================== *
 * 3. Procedural maps
 * ================================================================== */

// Worn thermoplastic paint: aggregate, grime, chipping through to the asphalt.
function makePaintMaps() {
  const size = 512;
  const { c, ctx } = canvas(size);
  const rnd = mulberry(9021);
  ctx.fillStyle = '#e9e8e2';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 11000; i++) {
    const v = 200 + rnd() * 55;
    ctx.fillStyle = css(v, v, v - 6, 0.4);
    ctx.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2.4, 1 + rnd() * 2);
  }
  ctx.save();
  ctx.globalAlpha = 0.45;
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      ctx.save();
      ctx.translate(ox * size, oy * size);
      blobs(ctx, size, size, 24, {
        rnd: mulberry(313 + ox * 17 + oy * 41),
        minR: 18, maxR: 88, color: 'rgba(92,88,82,0.5)',
      });
      ctx.restore();
    }
  }
  ctx.restore();

  const fine = fbmField(size, { seed: 4477, octaves: [7, 17, 43, 101], warp: 0.1 });
  const broad = fbmField(size, { seed: 1234, octaves: [2, 5, 11], warp: 0.2 });
  const img = ctx.getImageData(0, 0, size, size);
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    const chip = smoothstep(0.545, 0.745, fine[i] * 0.66 + broad[i] * 0.34);
    const grain = 0.9 + 0.1 * smoothstep(0.28, 0.62, fine[i]);
    const a = (1 - chip * 0.97) * grain;
    const tint = 0.86 + 0.2 * broad[i];
    img.data[p] = Math.min(255, img.data[p] * tint);
    img.data[p + 1] = Math.min(255, img.data[p + 1] * tint);
    img.data[p + 2] = Math.min(255, img.data[p + 2] * tint);
    img.data[p + 3] = (a * 255) | 0;
    height[i] = a * 0.85 + 0.15 * broad[i];
  }
  ctx.putImageData(img, 0, 0);

  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineCap = 'round';
  const r2 = mulberry(771);
  for (let i = 0; i < 240; i++) {
    const x = r2() * size;
    const y = r2() * size;
    ctx.strokeStyle = css(0, 0, 0, 0.3 + r2() * 0.5);
    ctx.lineWidth = 0.6 + r2() * 2.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r2() - 0.5) * 46, y + (r2() - 0.5) * 46);
    ctx.stroke();
  }
  ctx.restore();

  const map = new CanvasTexture(c);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const normalMap = new CanvasTexture(normalFromField(size, height, 1.6));
  normalMap.wrapS = normalMap.wrapT = RepeatWrapping;
  normalMap.colorSpace = NoColorSpace;
  return { map, normalMap };
}

// Tactile paving tile: ochre slab with 4 raised domes + matching relief.
function makeTenjiMaps() {
  const size = 256;
  const { c, ctx } = canvas(size);
  const rnd = mulberry(618);
  ctx.fillStyle = '#c39a37';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 4600; i++) {
    const v = (rnd() - 0.5) * 34;
    ctx.fillStyle = css(196 + v, 156 + v, 58 + v, 0.5);
    ctx.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 3, 1 + rnd() * 2.4);
  }
  const domes = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
  const dr = size * 0.165;
  for (const [du, dv] of domes) {
    const x = du * size;
    const y = dv * size;
    const g = ctx.createRadialGradient(x - dr * 0.3, y - dr * 0.35, dr * 0.1, x, y, dr);
    g.addColorStop(0, 'rgba(242,218,152,0.95)');
    g.addColorStop(0.55, 'rgba(214,176,70,0.85)');
    g.addColorStop(1, 'rgba(120,96,38,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, dr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(88,70,28,0.45)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, dr * 0.94, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(70,62,48,0.8)';
  ctx.lineWidth = 8;
  ctx.strokeRect(0, 0, size, size);
  ctx.globalAlpha = 0.5;
  blobs(ctx, size, size, 18, {
    rnd: mulberry(2024), minR: 10, maxR: 46, color: 'rgba(56,50,42,0.55)',
  });
  ctx.globalAlpha = 1;

  const h = canvas(size);
  h.ctx.fillStyle = '#242424';
  h.ctx.fillRect(0, 0, size, size);
  for (const [du, dv] of domes) {
    const x = du * size;
    const y = dv * size;
    const g = h.ctx.createRadialGradient(x, y, dr * 0.12, x, y, dr * 1.14);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.6, 'rgba(208,208,208,1)');
    g.addColorStop(1, 'rgba(28,28,28,1)');
    h.ctx.fillStyle = g;
    h.ctx.beginPath();
    h.ctx.arc(x, y, dr * 1.14, 0, Math.PI * 2);
    h.ctx.fill();
  }
  h.ctx.strokeStyle = '#000';
  h.ctx.lineWidth = 9;
  h.ctx.strokeRect(0, 0, size, size);
  const src = h.ctx.getImageData(0, 0, size, size).data;
  const field = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) field[i] = src[i * 4] / 255;

  const map = new CanvasTexture(c);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const normalMap = new CanvasTexture(normalFromField(size, field, 3.4));
  normalMap.wrapS = normalMap.wrapT = RepeatWrapping;
  normalMap.colorSpace = NoColorSpace;
  return { map, normalMap };
}

/* --- Japanese road text atlas: one texture, one material, one draw call --- */

const AT = 1024;
const CJK_FONT = '"Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", "Noto Sans CJK JP", sans-serif';
const CELLS = {
  tomate: { x: 8, y: 8, w: 412, h: 1008 },
  straight: { x: 440, y: 8, w: 190, h: 520 },
  right: { x: 650, y: 8, w: 350, h: 520 },
  speed30: { x: 440, y: 560, w: 320, h: 300 },
  caution: { x: 780, y: 560, w: 220, h: 300 },
};
// Canvas rect -> UV rect, accounting for CanvasTexture.flipY.
const UV = {};
for (const k of Object.keys(CELLS)) {
  const r = CELLS[k];
  UV[k] = [r.x / AT, (r.x + r.w) / AT, 1 - (r.y + r.h) / AT, 1 - r.y / AT];
}

function drawGlyph(ctx, ch, cx, cy, size) {
  ctx.font = `700 ${Math.round(size)}px ${CJK_FONT}`;
  let m = null;
  try { m = ctx.measureText(ch); } catch { m = null; }
  const w = m ? m.width : 0;
  const ink = m && m.actualBoundingBoxRight !== undefined
    ? m.actualBoundingBoxLeft + m.actualBoundingBoxRight : w;
  if (!w || w < size * 0.1 || ink < size * 0.06) {
    // No CJK face available: stroke a placeholder block so the marking still reads.
    ctx.lineWidth = Math.max(4, size * 0.1);
    ctx.strokeStyle = '#fff';
    ctx.strokeRect(cx - size * 0.32, cy - size * 0.32, size * 0.64, size * 0.64);
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.18, cy);
    ctx.lineTo(cx + size * 0.18, cy);
    ctx.stroke();
    return false;
  }
  ctx.fillText(ch, cx, cy);
  return true;
}

function drawArrow(ctx, cell, kind) {
  const { x, y, w, h } = cell;
  const P = (u, v) => [x + u * w, y + v * h];   // v = 0 is the cell top = travel dir
  const rect = (a, b) => {
    ctx.fillRect(
      Math.min(a[0], b[0]), Math.min(a[1], b[1]),
      Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]),
    );
  };
  const tri = (a, b, c) => {
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.closePath();
    ctx.fill();
  };
  if (kind === 'straight') {
    rect(P(0.36, 0.42), P(0.64, 1.0));
    tri(P(0.5, 0.015), P(0.13, 0.44), P(0.87, 0.44));
  } else {
    // stem rising from the driver's side, bending to the driver's right
    rect(P(0.14, 0.56), P(0.40, 1.0));
    rect(P(0.14, 0.30), P(0.62, 0.56));
    tri(P(0.99, 0.43), P(0.52, 0.05), P(0.52, 0.81));
  }
}

function makeDecalAtlas() {
  const { c, ctx } = canvas(AT);
  ctx.clearRect(0, 0, AT, AT);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let glyphOk = 0;
  let glyphTotal = 0;

  // 止まれ: the first character is nearest the driver, i.e. at the cell bottom.
  const tm = CELLS.tomate;
  const chars = ['止', 'ま', 'れ'];
  for (let i = 0; i < chars.length; i++) {
    const gy = tm.y + tm.h - (i + 0.5) * (tm.h / chars.length);
    glyphTotal++;
    if (drawGlyph(ctx, chars[i], tm.x + tm.w / 2, gy, (tm.h / chars.length) * 0.88)) glyphOk++;
  }
  const cz = CELLS.caution;
  const rows = [['双', '方'], ['注', '意']];
  for (let r = 0; r < 2; r++) {
    for (let q = 0; q < 2; q++) {
      glyphTotal++;
      if (drawGlyph(ctx, rows[r][q], cz.x + (q + 0.5) * (cz.w / 2),
        cz.y + (r + 0.5) * (cz.h / 2), (cz.h / 2) * 0.84)) glyphOk++;
    }
  }
  const sp = CELLS.speed30;
  ctx.font = `700 ${Math.round(sp.h * 0.94)}px "Arial Narrow", "Helvetica Neue", Impact, sans-serif`;
  ctx.fillText('30', sp.x + sp.w / 2, sp.y + sp.h * 0.55);

  drawArrow(ctx, CELLS.straight, 'straight');
  drawArrow(ctx, CELLS.right, 'right');

  // Weather every stroke: chips, edge roughness and dirt bleed-through.
  const fine = fbmField(AT, { seed: 8802, octaves: [11, 29, 71, 163] });
  const broad = fbmField(AT, { seed: 5150, octaves: [3, 8, 19] });
  const img = ctx.getImageData(0, 0, AT, AT);
  for (let i = 0; i < AT * AT; i++) {
    const p = i * 4;
    if (img.data[p + 3] < 6) continue;
    const n = fine[i] * 0.7 + broad[i] * 0.3;
    const loss = smoothstep(0.60, 0.80, n);
    img.data[p + 3] = (img.data[p + 3] * (1 - loss * 0.9)
      * (0.86 + 0.14 * smoothstep(0.3, 0.6, n))) | 0;
    const d = 0.9 + 0.16 * broad[i];
    img.data[p] = Math.min(255, img.data[p] * d);
    img.data[p + 1] = Math.min(255, img.data[p + 1] * d);
    img.data[p + 2] = Math.min(255, img.data[p + 2] * d * 1.02);
  }
  ctx.putImageData(img, 0, 0);

  const map = new CanvasTexture(c);
  map.wrapS = map.wrapT = ClampToEdgeWrapping;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  return { map, glyphOk, glyphTotal };
}

/* ================================================================== *
 * 4. Paint colouring
 * ================================================================== */

// Where the tyres actually touch: polished / scoured paint bands per lane.
const WHEELS = [
  { axis: 'z', at: 5.5 }, { axis: 'z', at: 7.05 },       // main road, near lane
  { axis: 'z', at: 11.45 }, { axis: 'z', at: 13.0 },     // main road, far lane
  { axis: 'x', at: 12.95 }, { axis: 'x', at: 14.5 },     // side road, northbound
  { axis: 'x', at: 19.85 }, { axis: 'x', at: 21.4 },     // side road, southbound
];
function tyreWear(x, z) {
  let w = 0;
  for (const p of WHEELS) {
    const d = Math.abs((p.axis === 'z' ? z : x) - p.at);
    if (d < 0.62) w = Math.max(w, 1 - d / 0.62);
  }
  return w;
}

/**
 * Vertex-colour generator for road paint. `along` names the parameter that runs
 * down the length of the piece, so the ends taper and the sides feather.
 */
function makePaintColFn({ pieceSeed = 1, along = 'u', endTaper = 0.05, across = 0.2 }) {
  const rnd = mulberry(pieceSeed);
  const base = 0.78 + rnd() * 0.22;
  const tone = 0.96 + rnd() * 0.055;
  const phase = rnd() * 6.28;
  return (fu, fv, x, y, z) => {
    void y;
    const fa = along === 'u' ? fu : fv;
    const fw = along === 'u' ? fv : fu;
    const taper = Math.min(smoothstep(0, endTaper, fa), smoothstep(0, endTaper, 1 - fa));
    const edge = lerp(0.5, 1, smoothstep(0, across, Math.min(fw, 1 - fw)));
    const mott = 0.9 + 0.1 * Math.sin(x * 1.93 + phase) * Math.cos(z * 1.37 - phase);
    const scuff = 0.55 + 0.45 * Math.abs(Math.sin(x * 0.61 + z * 0.44 + phase));
    const wear = tyreWear(x, z) * scuff;
    const a = clamp(taper * edge * base * mott * (1 - 0.55 * wear), 0, 1);
    const g = clamp(tone * mott * (1 - 0.26 * wear), 0.3, 1);
    return [g, g * 0.995, g * 0.965, a];
  };
}

/* ================================================================== *
 * 5. Kerbs
 * ================================================================== */

const FRONT_EDGE = SITE.walk.front.z1;   // z = 3.30, road lies at z >
const RIGHT_EDGE = SITE.walk.right.x1;   // x = 10.30, road lies at x >
const FAR_EDGE = RM.z1;                  // z = 15.20, road lies at z <  (far sidewalk)
const CROSS_A = SITE.crossA;
const CROSS_B = SITE.crossB;
const GAP_A = [CROSS_A.x0 - 0.3, CROSS_A.x1 + 0.3];
const GAP_B = [CROSS_B.z0 - 0.3, CROSS_B.z1 + 0.3];

const KERB_RUNS = [
  { axis: 'x', edge: FRONT_EDGE, from: -22, to: RIGHT_EDGE, dir: 1, gap: GAP_A },
  { axis: 'z', edge: RIGHT_EDGE, from: FRONT_EDGE, to: -10.75, dir: 1, gap: GAP_B },
  { axis: 'x', edge: FAR_EDGE, from: RM.x0, to: RM.x1, dir: -1, gap: GAP_A },
];

function buildKerb(listTop, listFace, run) {
  const { axis, edge, dir } = run;
  for (const [a, b] of subtractGaps(run.from, run.to, run.gap)) {
    for (const [s0, s1] of jointSpans(a, b)) {
      const n = Math.max(2, Math.round((s1 - s0) / 1.4));
      for (let k = 0; k < n; k++) {
        const t0 = lerp(s0, s1, k / n);
        const t1 = lerp(s0, s1, (k + 1) / n);
        const top = (t) => (axis === 'x' ? walkY(t, edge) : walkY(edge, t)) + UPSTAND;
        const bot = (t) => (axis === 'x'
          ? roadY(t, edge + dir * 0.08) : roadY(edge + dir * 0.08, t)) - 0.075;
        // s = 0: the road-facing edge, s = -1: tucked under the slab, s = 1: below road
        const pt = (t, s) => {
          const y = s === 1 ? bot(t) : top(t) + (s === -1 ? -0.06 : 0);
          const e = s === -1 ? edge + dir * -KERB_W : edge;
          return axis === 'x' ? [t, y, e] : [e, y, t];
        };
        listTop.push(faceGrid(
          pt(t0, -1), pt(t1, -1), pt(t0, 0), pt(t1, 0), 1, 2,
          {
            metres: 1.2, axis: 'xz', normal: [0, 1, 0],
            colFn: (fu, fv, x, y, z) => {
              void y;
              const joint = 1 - 0.3 * (1 - smoothstep(0, 0.1, Math.min(fu, 1 - fu)));
              const g = clamp((0.9 + 0.1 * Math.sin(x * 1.7 + 0.4) * Math.cos(z * 1.3)) * joint, 0.4, 1.05);
              return [g, g * 0.99, g * 0.965, 1];
            },
          },
        ));
        listFace.push(faceGrid(
          pt(t0, 0), pt(t1, 0), pt(t0, 1), pt(t1, 1), 2, 3,
          {
            metres: 1.05,
            axis: axis === 'x' ? 'xy' : 'zy',
            normal: axis === 'x' ? [0, 0, dir] : [dir, 0, 0],
            colFn: (fu, fv) => {
              // fv: 0 = top of the kerb, 1 = gutter line. Soot, splash-back, moss.
              const g = clamp(lerp(0.98, 0.26, Math.pow(fv, 0.7))
                * (fv > 0.5 ? 0.86 + 0.14 * Math.sin(fu * 23.0 + 1.3) : 1), 0.14, 1);
              return [g, g, g * 1.04, 1];
            },
          },
        ));
        for (const [t, inward] of [[t0, 1], [t1, -1]]) {
          listFace.push(poly(
            [pt(t, -1), pt(t, 0), pt(t, 1),
              axis === 'x' ? [t, pt(t, -1)[1], edge + dir * -KERB_W]
                : [edge + dir * -KERB_W, pt(t, -1)[1], t]],
            axis === 'x' ? [inward, 0, 0] : [0, 0, inward],
            { metres: 1.05, axis: axis === 'x' ? 'zy' : 'xy' },
          ));
        }
      }
    }
  }
}

/* ================================================================== *
 * 6. Ramped aprons at the crosswalk ends
 * ================================================================== */

function buildApron(listTop, listFace, listTile, ap) {
  const {
    axis, edge, dir, a0, a1, run, tiles,
  } = ap;
  const yTop = (t) => (axis === 'x' ? walkY(t, edge) : walkY(edge, t)) + WALK_OFF;
  const yEnd = (t) => (axis === 'x'
    ? roadY(t, edge + dir * (run + 0.3)) : roadY(edge + dir * (run + 0.3), t)) + 0.003;
  const surfaceY = (t, s) => {
    const a = yTop(t);
    const b = yEnd(t);
    if (s <= 0) return a + 0.004;
    if (s <= run) return lerp(a, b, Math.pow(clamp(s / run, 0, 1), 1.32));
    return b - (s - run) * 0.3;
  };
  const XY = (t, s) => (axis === 'x' ? [t, edge + dir * s] : [edge + dir * s, t]);
  const lift = (x, z) => {
    const t = axis === 'x' ? x : z;
    const s = dir * ((axis === 'x' ? z : x) - edge);
    return surfaceY(t, s) + 0.002;
  };
  const sIn = -KERB_W - 0.04;
  const sOut = run + 0.34;
  const c00 = XY(a0, sIn);
  const c10 = XY(a1, sIn);
  const c01 = XY(a0, sOut);
  const c11 = XY(a1, sOut);
  listTop.push(faceGrid(
    [c00[0], 0, c00[1]], [c10[0], 0, c10[1]], [c01[0], 0, c01[1]], [c11[0], 0, c11[1]],
    6, 8,
    {
      lift, metres: 1.2, axis: 'xz', normal: [0, 1, 0],
      colFn: (fu, fv, x, y, z) => {
        void x; void z;
        // Gutter-side half picks up road grime; the top landing stays pale.
        const g = clamp(lerp(1.02, 0.66, smoothstep(0.35, 1, fv)) + 0.06 * y, 0.3, 1.08);
        return [g, g * 0.995, g * 0.97, 1];
      },
    },
  ));
  for (const [t, inward] of [[a0, 1], [a1, -1]]) {
    const pts = [];
    for (const s of [sIn, 0, run * 0.45, run, sOut]) {
      const [x, z] = XY(t, s);
      pts.push([x, surfaceY(t, s) + 0.002, z]);
    }
    const under = surfaceY(t, sOut) - 0.09;
    pts.push([XY(t, sOut)[0], under, XY(t, sOut)[1]]);
    pts.push([XY(t, sIn)[0], under, XY(t, sIn)[1]]);
    listFace.push(poly(
      pts, axis === 'x' ? [inward, 0, 0] : [0, 0, inward],
      { metres: 1.05, axis: axis === 'x' ? 'zy' : 'xy' },
    ));
  }
  if (!tiles) return;
  // Two guidance runs across the apron plus a warning row at the gutter break.
  const rows = [
    { t: a0 + 0.62, from: -KERB_W + 0.05, to: run - 0.1 },
    { t: a1 - 0.62, from: -KERB_W + 0.05, to: run - 0.1 },
    { t: (a0 + a1) / 2, from: run * 0.74, to: run * 0.74 + TENJI },
  ];
  for (const r of rows) {
    const len = r.to - r.from;
    const steps = Math.max(1, Math.round(len / TENJI));
    const s0 = r.from;
    const s1 = r.from + steps * TENJI;
    const P = (t, s) => {
      const [x, z] = XY(t, s);
      return [x, 0, z];
    };
    listTile.push(faceGrid(
      P(r.t - TENJI / 2, s1), P(r.t - TENJI / 2, s0),
      P(r.t + TENJI / 2, s1), P(r.t + TENJI / 2, s0),
      steps, 1,
      {
        lift: (x, z) => lift(x, z) + 0.006,
        uvRect: [-steps / 2, steps / 2, -0.5, 0.5],
        normal: [0, 1, 0],
      },
    ));
  }
}

/* ================================================================== *
 * 7. Painted markings
 * ================================================================== */

function zebraStripes(list, cross, alongAxis, seed) {
  const span = alongAxis === 'z' ? cross.x1 - cross.x0 : cross.z1 - cross.z0;
  const count = Math.max(1, Math.floor((span - cross.stripe) / cross.pitch) + 1);
  const off = (span - ((count - 1) * cross.pitch + cross.stripe)) / 2;
  const segs = 20;
  for (let i = 0; i < count; i++) {
    const a = (alongAxis === 'z' ? cross.x0 : cross.z0) + off + i * cross.pitch;
    const b = a + cross.stripe;
    const fn = makePaintColFn({
      pieceSeed: seed + i * 37, along: alongAxis === 'z' ? 'v' : 'u',
      endTaper: 0.04, across: 0.26,
    });
    list.push(alongAxis === 'z'
      ? roadSheet(a, b, cross.z0, cross.z1, 1, segs, { colFn: fn })
      : roadSheet(cross.x0, cross.x1, a, b, segs, 1, { colFn: fn }));
  }
}

function dashLine(list, { fixed, from, to, along, seed }) {
  const pitch = D.len + D.gap;
  let i = 0;
  for (let a = Math.ceil(from / pitch) * pitch; a + D.len <= to + 1e-4; a += pitch, i++) {
    const fn = makePaintColFn({
      pieceSeed: seed + i * 53, along, endTaper: 0.11, across: 0.4,
    });
    const lo = fixed - D.width / 2;
    const hi = fixed + D.width / 2;
    list.push(along === 'u'
      ? roadSheet(a, a + D.len, lo, hi, 4, 1, { colFn: fn })
      : roadSheet(lo, hi, a, a + D.len, 1, 4, { colFn: fn }));
  }
}

function solidLine(list, { fixed, from, to, along, seed, skip = [] }) {
  let pieces = [[Math.min(from, to), Math.max(from, to)]];
  for (const s of skip) {
    const lo = Math.min(s[0], s[1]);
    const hi = Math.max(s[0], s[1]);
    const next = [];
    for (const [a, b] of pieces) {
      if (lo > a + 0.25) next.push([a, lo]);
      if (hi < b - 0.25) next.push([hi, b]);
    }
    pieces = next;
  }
  pieces.forEach(([a, b], idx) => {
    const segs = Math.max(6, Math.round((b - a) / 1.6));
    const fn = makePaintColFn({
      pieceSeed: seed + idx * 91, along, endTaper: 0.015, across: 0.34,
    });
    const lo = fixed - SITE.lane.edge / 2;
    const hi = fixed + SITE.lane.edge / 2;
    list.push(along === 'u'
      ? roadSheet(a, b, lo, hi, segs, 1, { colFn: fn })
      : roadSheet(lo, hi, a, b, 1, segs, { colFn: fn }));
  });
}

/* ================================================================== *
 * 8. Japanese decals
 * ================================================================== */

/**
 * Flat decal. v runs along the travel direction (d), u to the driver's right, so
 * the atlas cell is laid out exactly as a driver reads it.
 */
function decal(list, cell, cx, cz, W, L, dx, dz, alpha = 1) {
  const rx = -dz;
  const rz = dx;
  const c = (u, v) => [
    cx + rx * (u - 0.5) * W + dx * (v - 0.5) * L,
    0,
    cz + rz * (u - 0.5) * W + dz * (v - 0.5) * L,
  ];
  list.push(faceGrid(c(0, 0), c(1, 0), c(0, 1), c(1, 1), 3, 6, {
    lift: (x, z) => roadY(x, z) + ROAD_OFF + 0.0012,
    uvRect: UV[cell],
    normal: [0, 1, 0],
    colFn: (fu, fv, x, y, z) => {
      void y;
      const fade = Math.min(
        smoothstep(0, 0.1, fv), smoothstep(0, 0.1, 1 - fv),
        smoothstep(0, 0.08, fu), smoothstep(0, 0.08, 1 - fu),
      );
      const wear = 1 - 0.45 * tyreWear(x, z);
      const g = clamp(0.95 * wear + 0.05, 0.3, 1);
      return [g, g, g * 0.985, alpha * clamp(fade, 0, 1)];
    },
  }));
}

/* ================================================================== *
 * 9. Tactile paving, gullies, manholes, tar patches
 * ================================================================== */

function tenjiRun(list, { axis, fixed, from, to }) {
  const steps = Math.max(1, Math.round(Math.abs(to - from) / TENJI));
  const len = steps * TENJI;
  const mid = (from + to) / 2;
  // The slab runs along the axis it is measured on; get the two plan dims the
  // right way round or a 300 mm strip becomes a 40 m band across the road.
  const g = axis === 'x'
    ? box(len, TENJI_H, TENJI, { metres: TENJI })
    : box(TENJI, TENJI_H, len, { metres: TENJI });
  g.translate(axis === 'x' ? mid : fixed, TENJI_Y, axis === 'x' ? fixed : mid);
  list.push(g);
}

function tenjiLanding(list, x, z) {
  const g = box(TENJI * 3, TENJI_H, TENJI * 3, { metres: TENJI });
  g.translate(x, TENJI_Y, z);
  list.push(g);
}

function gully(listInlay, listFrame, { axis, fixed, centre, len, band = null }) {
  const halfL = len / 2;
  const halfW = SITE.fixtures.drain.width / 2;
  const a0 = centre - halfL;
  const a1 = centre + halfL;
  // A gutter sits against the kerb, never inside it: clip to the carriageway.
  const w0 = band ? Math.max(fixed - halfW, band[0]) : fixed - halfW;
  const w1 = band ? Math.min(fixed + halfW, band[1]) : fixed + halfW;
  const rim = (along) => (fu, fv, x, y, z) => {
    void x; void y; void z;
    const f = along === 'u' ? fv : fu;
    // Dark slot down the middle, cast rim brightened at the edges.
    const g = clamp(0.30 + 0.75 * smoothstep(0.16, 0.5, Math.min(f, 1 - f)), 0.2, 1);
    return [g * 0.82, g * 0.85, g * 0.9, 1];
  };
  listInlay.push(axis === 'x'
    ? roadSheet(a0, a1, w0, w1, 8, 2, {
      lift: (x, z) => roadY(x, z) + 0.004, metres: 0.5, colFn: rim('u'),
    })
    : roadSheet(w0, w1, a0, a1, 2, 8, {
      lift: (x, z) => roadY(x, z) + 0.004, metres: 0.5, colFn: rim('v'),
    }));

  const bar = 0.078;
  const h = 0.16;
  const yc = roadY(axis === 'x' ? centre : fixed + halfW, axis === 'x' ? fixed + halfW : centre) + 0.031 - h / 2;
  if (axis === 'x') {
    listFrame.push(
      boxAt(len + bar * 2, h, bar, centre, yc, w0 - bar / 2, { metres: 0.5 }),
      boxAt(len + bar * 2, h, bar, centre, yc, w1 + bar / 2, { metres: 0.5 }),
      boxAt(bar, h, w1 - w0 + bar * 2, a0 - bar / 2, yc, fixed, { metres: 0.5 }),
      boxAt(bar, h, w1 - w0 + bar * 2, a1 + bar / 2, yc, fixed, { metres: 0.5 }),
    );
  } else {
    listFrame.push(
      boxAt(bar, h, len + bar * 2, w0 - bar / 2, yc, centre, { metres: 0.5 }),
      boxAt(bar, h, len + bar * 2, w1 + bar / 2, yc, centre, { metres: 0.5 }),
      boxAt(w1 - w0 + bar * 2, h, bar, fixed, yc, a0 - bar / 2, { metres: 0.5 }),
      boxAt(w1 - w0 + bar * 2, h, bar, fixed, yc, a1 + bar / 2, { metres: 0.5 }),
    );
  }
}

function manhole(listLid, listFrame, { x, z, r }) {
  // One of the four plan covers lands on the corner pavement, so the height comes
  // from whichever surface actually owns that spot.
  const y0 = surfaceY(x, z);
  // No metricUV here: the lid carries one cast pattern per cover, and tiling it at
  // 24 cm would put two and a half copies of the same circle on a 60 cm lid.
  const lid = cylinder(r, r * 0.98, 0.06, 22);
  lid.translate(x, y0 - 0.012, z);
  listLid.push(lid);
  const ring = cylinder(r + 0.085, r + 0.078, 0.07, 22);
  metricUV(ring, 0.4);
  // CylinderGeometry with two radii is a solid truncated cone, not an annulus, so
  // the frame used to cap the cover at y0+0.030 — 1.4 cm proud of the lid itself.
  // Every manhole in the scene was therefore rendering the frame's bare top face
  // and none of the lid. Sunk below the lid's own crown, it becomes what it should
  // be: a cast collar in the mortar bed with only its outer 8.5 cm showing.
  ring.translate(x, y0 - 0.023, z);
  listFrame.push(ring);
}

// A lid is the one road object with a legible pattern, and it is the one thing in
// the near field that must not mirror the empty sky. The downloaded metal set gave
// it brushed steel, and at wetRough 0.05 every cover on the corner read as a black
// hole cut out of the asphalt. Cast iron instead: rim, boss, concentric ribs, a
// field of anti-slip diamonds and a ring of raised casting.
function makeLidMaps(size = 512) {
  const field = new Float32Array(size * size);
  const rnd = mulberry(2211);
  const jit = new Float32Array(size);
  for (let i = 0; i < size; i++) jit[i] = (rnd() - 0.5) * 0.06;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size - 0.5) * 2;
      const v = (y / size - 0.5) * 2;
      const r = Math.hypot(u, v);
      let h = 0;
      if (r <= 1) {
        h = 0.3;
        if (r > 0.88) h = 0.86;
        else if (r < 0.17) h = 0.94;
        else {
          if (Math.sin(r * 44) > 0.15) h += 0.26;
          const band = Math.floor((Math.atan2(v, u) / 6.2831853 + 0.5) * 26);
          if ((band + Math.floor(r * 10)) % 2 === 0) h += 0.3;
          if (Math.abs(r - 0.56) < 0.04) h = 0.92;
        }
      }
      field[y * size + x] = h + jit[x] * 0.18 + jit[y] * 0.18;
    }
  }
  const normalTex = new CanvasTexture(normalFromField(size, field, 2.4));
  normalTex.wrapS = normalTex.wrapT = ClampToEdgeWrapping;
  normalTex.anisotropy = 8;
  normalTex.needsUpdate = true;

  const { c, ctx } = canvas(size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const h = field[y * size + x];
      const g = 88 + h * 104;
      const rust = h < 0.42 ? 16 : 0;
      img.data[i] = Math.min(255, g + rust + 5);
      img.data[i + 1] = Math.min(255, g + rust * 0.35);
      img.data[i + 2] = Math.min(255, g - rust * 0.2);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // The casting sits on the raised ring land, dark because the paint there has
  // worn away and the metal has oxidised.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(size * 0.058)}px "Yu Gothic", sans-serif`;
  ctx.fillStyle = 'rgba(26,30,35,0.92)';
  const word = '汚水ますD750';
  for (let i = 0; i < word.length; i++) {
    const a = -Math.PI / 2 + (i - (word.length - 1) / 2) * 0.3;
    ctx.save();
    ctx.translate(size / 2 + Math.cos(a) * size * 0.28, size / 2 + Math.sin(a) * size * 0.28);
    ctx.rotate(a + Math.PI / 2);
    ctx.fillText(word[i], 0, 0);
    ctx.restore();
  }
  ctx.font = `700 ${Math.round(size * 0.05)}px "Yu Gothic", sans-serif`;
  ctx.fillStyle = 'rgba(30,34,40,0.8)';
  ctx.fillText('ヨリミチ', size / 2, size / 2 + size * 0.02);
  blobs(ctx, size, size, 90, {
    rnd, minR: 3, maxR: 26, color: 'rgba(38,42,48,0.34)', drift: 0,
  });
  blobs(ctx, size, size, 40, {
    rnd, minR: 2, maxR: 14, color: 'rgba(150,158,168,0.22)', drift: 0,
  });
  const mapTex = new CanvasTexture(c);
  mapTex.wrapS = mapTex.wrapT = ClampToEdgeWrapping;
  mapTex.colorSpace = SRGBColorSpace;
  mapTex.anisotropy = 8;
  mapTex.needsUpdate = true;
  return { map: mapTex, normal: normalTex };
}

function tarPatch(list, cx, cz, w, l, ang, seed) {
  const rnd = mulberry(seed);
  const n = 4 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const s = 0.4 + rnd() * 0.6;
    const ox = (rnd() - 0.5) * w * 0.6;
    const oz = (rnd() - 0.5) * l * 0.6;
    const a = ang + (rnd() - 0.5) * 0.4;
    const pw = Math.max(0.5, w * s * (0.45 + rnd() * 0.55));
    const pl = Math.max(0.4, l * s * (0.45 + rnd() * 0.55));
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const c = (u, v) => [
      cx + ox + ca * (u - 0.5) * pw - sa * (v - 0.5) * pl,
      0,
      cz + oz + sa * (u - 0.5) * pw + ca * (v - 0.5) * pl,
    ];
    list.push(faceGrid(c(0, 0), c(1, 0), c(0, 1), c(1, 1), 2, 2, {
      lift: (x, z) => roadY(x, z) + ROAD_OFF * 0.6,
      metres: 2.1,
      normal: [0, 1, 0],
      colFn: (fu, fv, x, y, z) => {
        void x; void y; void z;
        const edge = Math.min(Math.min(fu, 1 - fu), Math.min(fv, 1 - fv));
        const g = clamp(0.68 + 0.34 * smoothstep(0, 0.24, edge), 0.4, 1.05);
        return [g, g, g * 1.02, 1];
      },
    }));
  }
}

/* ================================================================== *
 * 10. Assembly
 * ================================================================== */

export function buildRoadMarkings(sets) {
  const group = new Group();
  group.name = 'roadMarkings';

  /* ---------------- materials ---------------- */
  const curbTopMat = applyPbr(
    makeWetGround({
      color: 0xaaa49a, roughness: 0.9, metalness: 0,
      normalScale: 0.85, f0: 0.03, wetDark: 0.52, wetRough: 0.115,
      rippleFreq: 0.85, rippleAmp: 0.32, envIntensity: 0.62,
      planeHeight: KERB_H, vertexColors: true,
    }),
    sets.sidewalk, { normalScale: 0.85 },
  );

  const curbFaceMat = makeWetSolid({
    color: 0x9c978f, roughness: 0.9, metalness: 0.02,
    map: sets.sidewalk.diffuse, normalMap: sets.sidewalk.normal,
    armMap: sets.sidewalk.arm, normalScale: 0.95,
    wetDark: 0.7, wetRough: 0.17, wetBias: 0.92, envIntensity: 0.85,
    vertexColors: true,
  });

  const paintTex = makePaintMaps();
  const paintMat = makeWetGround({
    color: 0xe7e6e0, roughness: 0.7, metalness: 0,
    map: paintTex.map, normalMap: paintTex.normalMap, normalScale: 0.5,
    f0: 0.05, wetDark: 0.64, wetRough: 0.05,
    rippleFreq: 0.95, rippleAmp: 0.26, envIntensity: 0.9,
    planeHeight: 0, vertexColors: true,
    transparent: true, alphaTest: 0.025, depthWrite: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });

  const atlas = makeDecalAtlas();
  const decalMat = makeWetGround({
    color: 0xeae9e3, roughness: 0.68, metalness: 0,
    map: atlas.map,
    f0: 0.05, wetDark: 0.62, wetRough: 0.048,
    rippleFreq: 1.0, rippleAmp: 0.24, envIntensity: 0.9,
    planeHeight: 0, vertexColors: true,
    transparent: true, alphaTest: 0.03, depthWrite: true,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });

  const tenjiTex = makeTenjiMaps();
  const tactileMat = makeWetGround({
    color: 0xdbb95c, roughness: 0.8, metalness: 0,
    map: tenjiTex.map, normalMap: tenjiTex.normalMap, normalScale: 1.3,
    f0: 0.042, wetDark: 0.6, wetRough: 0.09,
    rippleFreq: 0.95, rippleAmp: 0.28, envIntensity: 0.8,
    planeHeight: KERB_H,
  });

  const grateMat = applyPbr(
    makeWetGround({
      color: 0x5e6266, roughness: 0.7, metalness: 0.4,
      normalScale: 1.25, f0: 0.07, wetDark: 0.3, wetRough: 0.05,
      rippleFreq: 1.1, rippleAmp: 0.2, envIntensity: 1.05,
      planeHeight: 0, vertexColors: true,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }),
    sets.grate, { normalScale: 1.25 },
  );

  // The lid deliberately skips applyPbr: that helper overwrites map and normalMap
  // with whatever the downloaded set holds. But the bigger problem was the wet
  // shader itself — WETGROUND replaces the surface normal with the water film's,
  // so anything on a flooded carriageway becomes a mirror, and a mirror pointed at
  // an empty night sky is a black hole cut in the middle of the hero shot. Real
  // worn cast iron sits proud of the crown and takes the street lamp as diffuse
  // light, so: near-zero metalness, a film that stays rough, and almost no albedo
  // darkening. The casting pattern then reads as relief, not as reflection.
  const lidMaps = makeLidMaps();
  const lidMat = makeWetGround({
    color: 0xffffff, map: lidMaps.map, roughness: 0.52, metalness: 0.1,
    normalMap: lidMaps.normal, normalScale: 1.9,
    f0: 0.06, wetDark: 0.9, wetRough: 0.26,
    rippleFreq: 1.1, rippleAmp: 0.1, envIntensity: 0.5,
    planeHeight: 0,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });

  // Same maps, but mirrored about the pavement plane instead of the road.
  const lidWalkMat = makeWetGround({
    color: 0xffffff, map: lidMaps.map, roughness: 0.52, metalness: 0.1,
    normalMap: lidMaps.normal, normalScale: 1.9,
    f0: 0.06, wetDark: 0.9, wetRough: 0.26,
    rippleFreq: 1.1, rippleAmp: 0.1, envIntensity: 0.5,
    planeHeight: KERB_H,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });

  const metalMat = makeWetSolid({
    color: 0x8d9196, roughness: 0.6, metalness: 0.58,
    map: sets.metal.diffuse, normalMap: sets.metal.normal, armMap: sets.metal.arm,
    normalScale: 0.95, wetDark: 0.52, wetRough: 0.13, wetBias: 0.95,
    envIntensity: 1.25,
  });

  const patchMat = applyPbr(
    makeWetGround({
      color: 0x2f3238, roughness: 0.94, metalness: 0,
      normalScale: 1.4, f0: 0.032, wetDark: 0.2, wetRough: 0.04,
      rippleFreq: 0.62, rippleAmp: 0.48, envIntensity: 0.8,
      planeHeight: 0, vertexColors: true,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }),
    sets.asphalt, { normalScale: 1.4 },
  );

  /* ---------------- buckets ---------------- */
  const kerbTop = [];
  const kerbFace = [];
  const paintGeo = [];
  const decalGeo = [];
  const tenjiGeo = [];
  const tileGeo = [];
  const inlayGeo = [];
  const lidGeo = [];
  const walkLidGeo = [];
  const frameGeo = [];
  const patchGeo = [];

  /* ---------------- kerbs + aprons ---------------- */
  for (const run of KERB_RUNS) buildKerb(kerbTop, kerbFace, run);
  const APRONS = [
    {
      axis: 'x', edge: FRONT_EDGE, dir: 1, a0: GAP_A[0], a1: GAP_A[1], run: 1.62, tiles: true,
    },
    {
      axis: 'x', edge: FAR_EDGE, dir: -1, a0: GAP_A[0], a1: GAP_A[1], run: 1.9, tiles: true,
    },
    {
      axis: 'z', edge: RIGHT_EDGE, dir: 1, a0: GAP_B[0], a1: GAP_B[1], run: 1.62, tiles: true,
    },
  ];
  for (const ap of APRONS) buildApron(kerbTop, kerbFace, tileGeo, ap);

  /* ---------------- zebra crossings ---------------- */
  zebraStripes(paintGeo, CROSS_A, 'z', 3001);
  zebraStripes(paintGeo, CROSS_B, 'x', 3301);

  /* ---------------- lane markings ---------------- */
  const west = RM.x0 + 1.6;
  const mainTo = RIGHT_EDGE + 0.55;
  dashLine(paintGeo, {
    fixed: SITE.lane.mainCenter, from: west, to: mainTo, along: 'u', seed: 4001,
  });
  dashLine(paintGeo, {
    fixed: SITE.lane.sideCenter, from: RS.z0 + 2, to: CROSS_B.z0 - 1.3,
    along: 'v', seed: 4201,
  });
  solidLine(paintGeo, {
    fixed: FRONT_EDGE + 0.62, from: west, to: mainTo, along: 'u', seed: 5001,
    skip: [GAP_A],
  });
  solidLine(paintGeo, {
    fixed: FAR_EDGE - 0.78, from: west, to: mainTo, along: 'u', seed: 5101,
    skip: [GAP_A],
  });
  solidLine(paintGeo, {
    fixed: RIGHT_EDGE + 0.6, from: RS.z0 + 1.5, to: FRONT_EDGE - 0.25, along: 'v', seed: 5201,
    skip: [GAP_B],
  });
  solidLine(paintGeo, {
    fixed: RS.x1 - 0.9, from: RS.z0 + 1.5, to: FRONT_EDGE - 0.25, along: 'v', seed: 5301,
    skip: [GAP_B],
  });
  {
    const sl = SITE.stopLine;
    paintGeo.push(roadSheet(sl.x0, sl.x1, sl.z - sl.width / 2, sl.z + sl.width / 2, 16, 1, {
      colFn: makePaintColFn({ pieceSeed: 6001, along: 'u', endTaper: 0.015, across: 0.4 }),
    }));
    // ghost of a stop line that was re-painted 1.5 m further back
    paintGeo.push(roadSheet(sl.x0 + 0.5, sl.x1 - 1.4, sl.z - 1.62, sl.z - 1.3, 12, 1, {
      colFn: (fu, fv, x, y, z) => {
        void x; void y; void z;
        const a = 0.16 * Math.min(smoothstep(0, 0.2, fu), smoothstep(0, 0.2, 1 - fu))
          * Math.min(smoothstep(0, 0.3, fv), smoothstep(0, 0.3, 1 - fv));
        return [0.58, 0.58, 0.56, a];
      },
    }));
  }

  /* ---------------- Japanese road text + arrows ---------------- */
  // near lane (eastbound): 止まれ before the crossing, then a straight arrow
  decal(decalGeo, 'tomate', -2.85, 6.15, 1.1, 2.7, 1, 0);
  decal(decalGeo, 'straight', 7.05, 6.25, 0.86, 2.45, 1, 0);
  decal(decalGeo, 'straight', -9.7, 6.25, 0.86, 2.45, 1, 0);
  // far lane (westbound): straight + right turn into the side road, and 30
  decal(decalGeo, 'straight', 6.9, 12.2, 0.86, 2.45, -1, 0);
  decal(decalGeo, 'right', 12.15, 12.2, 1.62, 2.45, -1, 0);
  decal(decalGeo, 'speed30', -13.6, 12.1, 2.0, 1.87, -1, 0);
  // side road
  decal(decalGeo, 'straight', 13.72, -8.6, 0.86, 2.45, 0, -1);
  decal(decalGeo, 'straight', 20.62, -6.4, 0.86, 2.45, 0, 1);
  decal(decalGeo, 'right', 13.72, -2.9, 1.62, 2.45, 0, -1);
  decal(decalGeo, 'caution', 13.72, -14.4, 1.35, 1.84, 0, -1);
  // worn-out repaint of the same word on the far side of the junction
  decal(decalGeo, 'tomate', -17.4, 12.05, 1.05, 2.55, -1, 0, 0.32);

  /* ---------------- tactile paving ---------------- */
  const frontTileZ = FRONT_EDGE - KERB_W - TENJI / 2;
  const rightTileX = RIGHT_EDGE - KERB_W - TENJI / 2;
  const farTileZ = FAR_EDGE + KERB_W + TENJI / 2;
  tenjiRun(tenjiGeo, { axis: 'x', fixed: frontTileZ, from: -22, to: GAP_A[0] });
  tenjiRun(tenjiGeo, { axis: 'x', fixed: frontTileZ, from: GAP_A[1], to: rightTileX });
  tenjiRun(tenjiGeo, { axis: 'z', fixed: rightTileX, from: GAP_B[1], to: frontTileZ });
  tenjiRun(tenjiGeo, { axis: 'z', fixed: rightTileX, from: -10.6, to: GAP_B[0] });
  tenjiRun(tenjiGeo, { axis: 'x', fixed: farTileZ, from: RM.x0 + 2, to: GAP_A[0] });
  tenjiRun(tenjiGeo, { axis: 'x', fixed: farTileZ, from: GAP_A[1], to: RM.x1 - 2 });
  tenjiLanding(tenjiGeo, rightTileX, frontTileZ);
  tenjiLanding(tenjiGeo, GAP_A[0] + 0.55, frontTileZ);
  tenjiLanding(tenjiGeo, GAP_A[1] - 0.55, frontTileZ);
  tenjiLanding(tenjiGeo, rightTileX, -10.6);

  /* ---------------- gullies + manholes ---------------- */
  const DW = SITE.fixtures.drain.width;
  const ROAD_BAND = [RM.z0 + 0.015, RM.z1 - 0.015];
  for (let i = 0; i < 6; i++) {
    const x = -30 + i * SITE.fixtures.drain.pitch;
    if (x > RM.x1 - 1) break;
    if (x + 0.95 > GAP_A[0] && x - 0.95 < GAP_A[1]) continue;
    gully(inlayGeo, frameGeo, {
      axis: 'x', fixed: SITE.fixtures.drain.z, centre: x, len: 1.6, band: ROAD_BAND,
    });
  }
  for (let i = 0; i < 5; i++) {
    const x = -36 + i * SITE.fixtures.drain.pitch;
    if (x > RM.x1 - 1) break;
    if (x + 0.95 > GAP_A[0] && x - 0.95 < GAP_A[1]) continue;
    gully(inlayGeo, frameGeo, { axis: 'x', fixed: FAR_EDGE - DW / 2 - 0.14, centre: x, len: 1.5 });
  }
  for (let i = 0; i < 3; i++) {
    gully(inlayGeo, frameGeo, {
      axis: 'z', fixed: RS.x0 + DW / 2 + 0.18, centre: -6 - i * 11, len: 1.5,
    });
  }
  for (const m of SITE.fixtures.manholes) {
    const onWalk = !onRoad(m.x, m.z);
    manhole(onWalk ? walkLidGeo : lidGeo, frameGeo, m);
  }

  /* ---------------- tar repairs ---------------- */
  for (const m of SITE.fixtures.manholes) {
    if (!onRoad(m.x, m.z)) continue;                     // pavement covers keep their surround clean
    tarPatch(patchGeo, m.x + m.r * 0.7, m.z - m.r * 0.35, m.r * 3.6, m.r * 3.2,
      0.4, 700 + Math.round((m.x + 40) * 31 + m.z * 7));
  }
  tarPatch(patchGeo, -10.5, 4.6, 9.0, 0.85, 0.02, 7701);
  tarPatch(patchGeo, 3.4, 12.9, 11.0, 0.75, -0.01, 7733);
  tarPatch(patchGeo, -20.0, 11.3, 7.5, 0.8, 0.03, 7760);
  tarPatch(patchGeo, 16.4, 1.4, 0.9, 7.0, 1.57, 7790);
  tarPatch(patchGeo, -4.0, 9.25, 13.5, 0.62, 0.0, 7820);

  /* ---------------- merge ---------------- */
  const stats = {};
  const addMesh = (name, list, mat, { cast = false, color = null } = {}) => {
    if (!list.length) return null;
    const src = color ? list.map((g) => ensureColor(g, color)) : list;
    const geom = mergeList(src);
    if (!geom.attributes.position) {
      console.warn('[roadmark] merge mismatch for', name);
      return null;
    }
    geom.computeBoundingSphere();
    const m = new Mesh(geom, mat);
    m.name = name;
    m.receiveShadow = true;
    m.castShadow = cast;
    group.add(m);
    stats[name] = src.length;
    return m;
  };

  addMesh('kerbEdge', kerbTop, curbTopMat, {
    cast: true,
    color: (x, y, z) => {
      void y;
      const g = clamp(0.92 + 0.12 * Math.sin(x * 1.7) * Math.cos(z * 1.3), 0.6, 1.05);
      return [g, g * 0.99, g * 0.96, 1];
    },
  });
  addMesh('kerbFaces', kerbFace, curbFaceMat, {
    cast: true,
    color: (x, y, z) => {
      const t = clamp((y - roadY(x, z)) / (KERB_H + 0.1), 0, 1);
      const g = lerp(0.26, 0.98, Math.pow(t, 0.55));
      return [g, g, g * 1.04, 1];
    },
  });
  addMesh('roadPaint', paintGeo, paintMat);
  addMesh('roadDecals', decalGeo, decalMat);
  addMesh('tactilePaving', [...tenjiGeo, ...tileGeo], tactileMat);
  addMesh('gullyInlays', inlayGeo, grateMat);
  addMesh('manholeLids', lidGeo, lidMat);
  addMesh('manholeLidsWalk', walkLidGeo, lidWalkMat);
  addMesh('castIron', frameGeo, metalMat);
  addMesh('tarPatches', patchGeo, patchMat);

  group.userData.stats = stats;
  group.userData.materialCount = 10;
  // mergeGeometries() emits a non-indexed soup, so count either layout.
  const triCount = (g) => (g.index ? g.index.count / 3
    : (g.attributes.position ? g.attributes.position.count / 3 : 0));
  group.userData.triangles = group.children.reduce((s, m) => s + triCount(m.geometry), 0);
  group.userData.drawCalls = group.children.length;
  group.userData.fontOk = atlas.glyphOk > 0;
  group.userData.glyphs = `${atlas.glyphOk}/${atlas.glyphTotal}`;
  // Coplanar with the ground: the integrator should push this group into
  // PlanarReflection.update()'s exclusion list next to the ground group.
  group.userData.excludeFromReflection = true;
  return group;
}

// Compatibility alias: main.js currently imports this shorter name.
export const buildRoadMarks = buildRoadMarkings;
