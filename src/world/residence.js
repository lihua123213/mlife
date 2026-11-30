// ---------------------------------------------------------------------------
// コーポ・ヨリミチ — the three-storey block in the shop's left-rear quarter.
//
// Only 301 is openable. Everything else is a sealed facade, which is what makes
// the one lit window mean something: from the street corner it is the only warm
// rectangle in a cold concrete wall, and from inside it the konbini's own sign
// is the brightest thing in the view.
//
// Style contract with store.js: merged buckets per material, metric UVs so one
// tile instance serves every surface, wet shader ONLY on rain-exposed faces,
// dry MeshStandardMaterial inside. Every maker, name and sign is invented
// (ヨリミチ family) — no real brand trade dress anywhere in this file.
// ---------------------------------------------------------------------------

import {
  BufferAttribute, CanvasTexture, Color, DoubleSide, Group, Matrix4, Mesh,
  MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, RepeatWrapping,
  SRGBColorSpace, Vector3,
} from 'three';
import { RES, LOT, SITE } from '../site.js';
import { applyPbr } from '../core/assets.js';
import { box, boxAt, cylinder, mergeList, metricUV, tube } from '../core/geo.js';
import { makeWetSolid } from '../core/wet.js';
import { blobs, canvas, fbmField, mulberry, normalFromField } from '../core/texutil.js';

const R = RES;
const T = R.t;
const F = R.F;
const CH = R.ceilH;
const IX0 = R.x0 + T;            // finished inner faces
const IX1 = R.x1 - T;
const IZ0 = R.z0 + T;
const IZ1 = R.z1 - T;

// 301 lives in a local frame: u = east, v = south, both 0 at the room's centre.
// Furniture is authored there because a 28 ㎡ flat is unreadable in world
// coordinates, and every blocker gets converted back on the way out.
const RM = R.room;
const RC = { x: (RM.x0 + RM.x1) / 2, z: (RM.z0 + RM.z1) / 2 };
const RU = RM.x1 - RM.x0;         // 6.56
const RV = RM.z1 - RM.z0;         // 4.28
const lu = (u) => RC.x + u;
const lv = (v) => RC.z + v;

// ---------------------------------------------------------------- helpers

function uv2(g) {
  if (!g.attributes.uv2 && g.attributes.uv) {
    g.setAttribute('uv2', new BufferAttribute(g.attributes.uv.array.slice(), 2));
  }
  return g;
}
const merge = (list) => (list.length ? mergeList(list.map(uv2)) : null);

function cvTex(cv, { srgb = true, aniso = 8, repeat = null } = {}) {
  const t = new CanvasTexture(cv);
  if (repeat) {
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.anisotropy = aniso;
  t.colorSpace = srgb ? SRGBColorSpace : '';
  t.needsUpdate = true;
  return t;
}

function glassMat(opacity = 0.16, tint = 0xd6e6ee) {
  return new MeshPhysicalMaterial({
    color: tint, metalness: 0, roughness: 0.04, transparent: true, opacity,
    envMapIntensity: 1.4, clearcoat: 1, clearcoatRoughness: 0.04,
    side: DoubleSide, depthWrite: false,
  });
}

function emissiveMat(color, intensity, rough = 0.5) {
  return new MeshStandardMaterial({
    color: 0x0e1114, emissive: new Color(color), emissiveIntensity: intensity, roughness: rough,
  });
}

// A lit interior panel seen from the street: the surface itself is the lamp, so it
// gets an emissiveMap as well as a map. Same trick as the store's POS screen.
function litMat(tex, intensity = 0.9, rough = 0.6) {
  return new MeshStandardMaterial({
    map: tex, color: 0xffffff, roughness: rough,
    emissive: new Color(0xffffff), emissiveMap: tex, emissiveIntensity: intensity,
    envMapIntensity: 0.5,
  });
}

// A wall as a plane with rectangular holes punched in it. axis 'x' spans (z, y),
// axis 'z' spans (x, y). `side` puts the body's thickness on one face of the plane
// so the opposite face lands exactly on the finished line the colliders use.
// Cuts `holes` out of the rect [u0,u1] x [v0,v1] and returns the panels that are
// left. The u axis is split on every hole edge, then each column is split on the
// holes that fall inside it — so a window leaves a 腰壁 below it and a 上見切 above
// it, exactly like a real opening does.
//
// This used to `continue` past a column whose hole spanned it in u, on the grounds
// that the column was "fully cut". It is not: it is cut at that hole's height only.
// Skipping it deleted the wall from the floor to the parapet, which put a slot the
// full height of the building in every window column — and because the 踊り場 looks
// straight down one of them, that is what the 转角 was: not a dark corner, an actual
// hole in the wall with the night sky behind it.
function pierce(u0, u1, v0, v1, holes) {
  if (!holes.length) return [{ u0, u1, v0, v1 }];
  const set = new Set([u0, u1]);
  for (const h of holes) { set.add(h.u0); set.add(h.u1); }
  const ua = [...set].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < ua.length - 1; i++) {
    const a = ua[i];
    const b = ua[i + 1];
    const hits = holes
      .filter((h) => h.u0 < b - 1e-6 && h.u1 > a + 1e-6)
      .sort((p, q) => p.v0 - q.v0);
    let v = v0;
    for (const h of hits) {
      if (h.v0 > v + 1e-6) out.push({ u0: a, u1: b, v0: v, v1: h.v0 });
      if (h.v1 > v) v = h.v1;
    }
    if (v < v1 - 1e-6) out.push({ u0: a, u1: b, v0: v, v1 });
  }
  return out;
}

function wallRects(list, { axis, at, side = 1, u0, u1, v0, v1, holes = [], th = T, metres = 2.4 }) {
  for (const r of pierce(u0, u1, v0, v1, holes)) {
    const w = r.u1 - r.u0;
    const h = r.v1 - r.v0;
    if (w < 0.005 || h < 0.005) continue;
    const c = at + (side * th) / 2;
    const y = (r.v0 + r.v1) / 2;
    const m = (r.u0 + r.u1) / 2;
    list.push(axis === 'x'
      ? boxAt(th, h, w, c, y, m, { metres })
      : boxAt(w, h, th, m, y, c, { metres }));
  }
  return list;
}

// ---------------------------------------------------------------- textures
// There is no wood or fabric set in the PBR manifest (asphalt, sidewalk, tile,
// metal, wall, grate are the six), so the apartment's two most important
// surfaces have to be drawn. Both are authored tile-first: one canvas is one
// fixed patch of real metres, and metricUV on the geometry does the repeating.

// The plank set is what actually lands on screen: the tone base is only a fill
// under it, and at 0.78 alpha the planks decide the colour. They were written as
// daylight values, so every timber surface in the flat — 床, 机, 棚 — came back the
// same saturated orange, which is the one thing that makes a rendered interior look
// like a toy. Night-flooring is browner and greyer than the swatch suggests.
const WOOD_TONES = ['#8d6a4a', '#7f5e42', '#96724f', '#75563d', '#896547', '#9a7854', '#7b5b40', '#8f6c4c'];
// tone 3 is the pale set — birch and パインの 机, which is a different species of
// colour, not the same one lightened.
const WOOD_TONES_PALE = ['#c2a87f', '#b89e75', '#c9b089', '#af956d', '#bfa57c', '#d0b78f', '#b39d74', '#c7ae86'];

// 無垢フローリング: boards with per-plank value shift, long grain, butt joints at
// staggered positions, and a 2 px shadow in each 目地. The grain is drawn as
// sine-warped strokes rather than noise so it reads as fibre at a distance and
// still resolves when the camera is on the floor.
function makeWoodCanvas({ cell = 1024, metres = 2.4, boards = 8, tone = 1, seed = 5, joints = 3 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const rnd = mulberry(seed);
  const bw = cell / boards;
  ctx.fillStyle = tone === 2 ? '#5f4029' : (tone === 3 ? '#c3ab84' : '#8f6f52');
  ctx.fillRect(0, 0, cell, cell);
  for (let b = 0; b < boards; b++) {
    const x0 = b * bw;
    const base = (tone === 3 ? WOOD_TONES_PALE : WOOD_TONES)[(b + seed) % 8];
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, 0, bw, cell);
    ctx.clip();
    ctx.globalAlpha = tone === 2 ? 0.9 : 0.78;
    ctx.fillStyle = base;
    ctx.fillRect(x0, 0, bw, cell);
    ctx.globalAlpha = 1;
    // grain
    const lines = 26 + ((rnd() * 10) | 0);
    for (let i = 0; i < lines; i++) {
      const gx = x0 + rnd() * bw;
      const amp = 1.4 + rnd() * 4.2;
      const ph = rnd() * 6.28;
      const fq = 0.004 + rnd() * 0.010;
      const dark = rnd() > 0.45;
      ctx.strokeStyle = dark ? 'rgba(72,44,22,0.20)' : 'rgba(255,232,196,0.14)';
      ctx.lineWidth = 0.8 + rnd() * 1.9;
      ctx.beginPath();
      for (let y = -8; y <= cell + 8; y += 6) {
        const xx = gx + Math.sin(y * fq + ph) * amp;
        if (y === -8) ctx.moveTo(xx, y); else ctx.lineTo(xx, y);
      }
      ctx.stroke();
    }
    // knots
    if (rnd() > 0.62) {
      const kx = x0 + bw * (0.25 + rnd() * 0.5);
      const ky = cell * rnd();
      const kr = 4 + rnd() * 8;
      const g = ctx.createRadialGradient(kx, ky, 0.5, kx, ky, kr);
      g.addColorStop(0, 'rgba(62,36,16,0.72)');
      g.addColorStop(0.55, 'rgba(96,62,30,0.34)');
      g.addColorStop(1, 'rgba(96,62,30,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(kx, ky, kr, kr * 1.7, 0, 0, 6.2832);
      ctx.fill();
    }
    // butt joints, staggered per board
    for (let j = 0; j < joints; j++) {
      const jy = jointY(b, j, joints, cell);
      ctx.fillStyle = 'rgba(48,28,12,0.55)';
      ctx.fillRect(x0, jy, bw, 2);
      ctx.fillStyle = 'rgba(255,236,206,0.16)';
      ctx.fillRect(x0, jy + 2, bw, 1);
    }
    ctx.restore();
    // bevel between boards
    ctx.fillStyle = 'rgba(46,26,10,0.50)';
    ctx.fillRect(x0 - 1, 0, 2, cell);
    ctx.fillStyle = 'rgba(255,240,214,0.13)';
    ctx.fillRect(x0 + 1.5, 0, 1.5, cell);
  }
  // wear: a soft dark build-up in the traffic lane plus a few impact dents
  blobs(ctx, cell, cell, 26, { rnd, minR: 6, maxR: 46, color: 'rgba(60,38,18,0.055)' });
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = 'rgba(52,32,14,0.20)';
    ctx.fillRect(rnd() * cell, rnd() * cell, 1 + rnd() * 2, 1);
  }
  return c;
}

// The flooring gets a real relief map: grooves at every board edge and butt joint,
// so the ceiling light draws a line of shadow across the room instead of a flat
// laminated sheet.
function makeWoodNormal({ cell = 512, boards = 8, joints = 3, strength = 1.15 } = {}) {
  const size = cell;
  const bw = size / boards;
  const off = new Float32Array(size * size);
  const step = 3;
  for (let b = 0; b < boards; b++) {
    for (let j = 0; j < joints; j++) {
      const jy = Math.round(jointY(b, j, joints, size));
      for (let dy = -step; dy <= step; dy++) {
        const yy = (((jy + dy) % size) + size) % size;
        const f = 1 - Math.abs(dy) / step;
        for (let x = b * bw; x < (b + 1) * bw; x++) {
          off[yy * size + (x | 0)] -= 0.26 * f;
        }
      }
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let h = off[y * size + x] + 0.5
        + (Math.sin(x * 0.05 + y * 0.002) + Math.sin(x * 0.21) * 0.35) * 0.014;
      const lx = x - Math.floor(x / bw) * bw;
      if (lx < step) h -= 0.30 * (1 - lx / step);
      else if (lx > bw - step) h -= 0.30 * (1 - (bw - lx) / step);
      off[y * size + x] = h;
    }
  }
  return normalFromField(size, off, strength);
}

// 織物: plain weave with 2 px warp/weft floats, fibre fuzz, and a value drift so a
// large sofa back does not read as graph paper.
function makeFabricCanvas({ cell = 512, metres = 0.5, rgb = [214, 202, 186], pitch = 4, fuzz = 0.16, seed = 11 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const rnd = mulberry(seed);
  const [r, g, b] = rgb;
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, cell, cell);
  for (let y = 0; y < cell; y += pitch) {
    for (let x = 0; x < cell; x += pitch) {
      const up = ((x / pitch) + (y / pitch)) % 2 === 0;
      const d = up ? 1.10 : 0.86;
      ctx.fillStyle = `rgba(${Math.min(255, r * d) | 0},${Math.min(255, g * d) | 0},${Math.min(255, b * d) | 0},0.92)`;
      if (up) ctx.fillRect(x, y, pitch - 1, pitch);
      else ctx.fillRect(x, y, pitch, pitch - 1);
    }
  }
  for (let i = 0; i < cell * pitch * fuzz; i++) {
    const x = rnd() * cell;
    const y = rnd() * cell;
    ctx.strokeStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.09)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * 6, y + (rnd() - 0.5) * 6);
    ctx.stroke();
  }
  blobs(ctx, cell, cell, 14, { rnd, minR: 20, maxR: 120, color: `rgba(${r * 0.72 | 0},${g * 0.72 | 0},${b * 0.74 | 0},0.05)` });
  return c;
}

// 網戸の格子, as an alphaMap: the thread is opaque and the hole behind it is not.
// This is the only surface in the flat that is meant to be seen THROUGH rather than
// looked at, and a solid dark panel here used to eat the west half of the 掃き出し窓
// and with it the whole reason the room has a window.
function makeScreenCanvas({ cell = 256, threads = 16 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, cell, cell);
  const w = cell / threads;
  ctx.fillStyle = '#d6d6d6';
  for (let i = 0; i < threads; i++) {
    ctx.fillRect(i * w, 0, w * 0.42, cell);
    ctx.fillRect(0, i * w, cell, w * 0.42);
  }
  return c;
}

// A ゴムノキ leaf as an alphaMap: broad, pointed, asymmetric. The plant by the
// 掃き出し窓 is the first thing the window view puts in frame, and until now it was
// eleven untextured quads fanned out of a pot — a green starburst in the foreground of
// the one sightline the whole flat was oriented around.
function leafPath(ctx, cell, bulge) {
  const cx = cell / 2;
  const top = cell * 0.05;
  const h = cell * 0.90;
  const w = cell * 0.52;
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.bezierCurveTo(cx + w * bulge, top + h * 0.20, cx + w, top + h * 0.62, cx, top + h);
  ctx.bezierCurveTo(cx - w, top + h * 0.62, cx - w * bulge, top + h * 0.20, cx, top);
  ctx.closePath();
  return { cx, top, h, w };
}

function makeLeafCanvas({ cell = 256, seed = 7 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const r = mulberry(seed);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, cell, cell);
  ctx.fillStyle = '#ffffff';
  leafPath(ctx, cell, 0.66 + r() * 0.22);
  ctx.fill();
  return c;
}

// The same blade printed. An alphaMap alone gives every 葉 one flat green, and a
// rubber plant whose leaves have no 中脈 reads as plastic foliage from a 100 円 shop —
// the one object in the room that is supposed to prove somebody has lived here long
// enough to keep a plant alive. The rib and the paired laterals are what sell it.
function makeLeafColorCanvas({ cell = 256, seed = 9, tone = 1 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const r = mulberry(seed);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, cell, cell);
  const { cx, top, h, w } = leafPath(ctx, cell, 0.66 + r() * 0.22);
  const g = ctx.createLinearGradient(0, top, 0, top + h);
  const base = tone;
  g.addColorStop(0, `rgb(${74 * base | 0},${120 * base | 0},${66 * base | 0})`);
  g.addColorStop(0.55, `rgb(${52 * base | 0},${96 * base | 0},${58 * base | 0})`);
  g.addColorStop(1, `rgb(${33 * base | 0},${68 * base | 0},${44 * base | 0})`);
  ctx.save();
  ctx.fillStyle = g;
  ctx.fill();
  ctx.clip();
  // 中脈 in 赤, not in a paler green. A ゴムノキ's signature is a red rib running up a
  // near-black blade; a light vein on a light leaf is every other houseplant.
  ctx.strokeStyle = `rgba(${188 * base | 0},${104 * base | 0},${92 * base | 0},0.92)`;
  ctx.lineWidth = cell * 0.020;
  ctx.beginPath();
  ctx.moveTo(cx, top + h * 0.04);
  ctx.lineTo(cx, top + h * 0.96);
  ctx.stroke();
  ctx.lineWidth = cell * 0.008;
  ctx.strokeStyle = `rgba(${112 * base | 0},${152 * base | 0},${100 * base | 0},0.55)`;
  for (let i = 0; i < 7; i++) {
    const y = top + h * (0.12 + i * 0.11);
    const spread = w * (0.92 - i * 0.09);
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx, y + h * 0.02);
      ctx.lineTo(cx + s * spread, y - h * 0.075);
      ctx.stroke();
    }
  }
  // Gloss: the upper half of a ゴムノキ leaf is waxy and takes the window as a soft
  // highlight, which is the only reason the plant reads at all in a dim room.
  const sh = ctx.createRadialGradient(cx - w * 0.3, top + h * 0.3, 1, cx - w * 0.3, top + h * 0.3, w * 1.5);
  sh.addColorStop(0, 'rgba(255,255,255,0.20)');
  sh.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sh;
  ctx.fillRect(0, 0, cell, cell);
  ctx.restore();
  return c;
}

// 幹. Every wood material in this room is a board plank, and a plank wrapped around
// a 4 cm tube becomes a bright orange bamboo cane. 幹 need their own print: low
// contrast, streaked along the length, and dark enough that the leaves are the
// brightest thing above the pot.
function makeBarkCanvas({ cell = 128, seed = 5 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const r = mulberry(seed);
  ctx.fillStyle = '#6b5c4a';
  ctx.fillRect(0, 0, cell, cell);
  for (let i = 0; i < 190; i++) {
    const x = r() * cell;
    const y = r() * cell;
    const len = cell * (0.18 + r() * 0.8);
    const k = r();
    ctx.strokeStyle = k < 0.5
      ? `rgba(${44 + r() * 18 | 0},${36 + r() * 14 | 0},${28 + r() * 12 | 0},${0.20 + r() * 0.3})`
      : `rgba(${126 + r() * 34 | 0},${108 + r() * 28 | 0},${86 + r() * 24 | 0},${0.10 + r() * 0.18})`;
    ctx.lineWidth = 1 + r() * 2.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r() - 0.5) * 5, y + len);
    ctx.stroke();
  }
  // 葉痕: the scars where an old 葉 fell off. Without them a 幹 is a stick.
  for (let i = 0; i < 26; i++) {
    const x = r() * cell;
    const y = r() * cell;
    ctx.fillStyle = `rgba(${148 + r() * 40 | 0},${126 + r() * 34 | 0},${100 + r() * 30 | 0},0.5)`;
    ctx.beginPath();
    ctx.ellipse(x, y, cell * 0.035, cell * 0.018, (r() - 0.5) * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

// 鉢. A cement planter: pale, speckled, with one 溝 turned into the rim. The room's
// 樹脂 orange was doing too much shouting for an object whose only job is to hold the
// plant down.
function makePotCanvas({ cell = 256, seed = 11 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const r = mulberry(seed);
  ctx.fillStyle = '#b9b2a6';
  ctx.fillRect(0, 0, cell, cell);
  const g = ctx.createLinearGradient(0, 0, 0, cell);
  g.addColorStop(0, 'rgba(255,255,255,0.16)');
  g.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.14)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cell, cell);
  for (let i = 0; i < 2600; i++) {
    const x = r() * cell;
    const y = r() * cell;
    const d = r();
    ctx.fillStyle = d < 0.55
      ? `rgba(255,255,255,${0.05 + r() * 0.1})`
      : `rgba(${60 + r() * 30 | 0},${58 + r() * 26 | 0},${54 + r() * 22 | 0},${0.06 + r() * 0.16})`;
    ctx.fillRect(x, y, 1 + r() * 1.8, 1 + r() * 1.8);
  }
  ctx.strokeStyle = 'rgba(70,66,60,0.34)';
  ctx.lineWidth = cell * 0.012;
  ctx.beginPath();
  ctx.moveTo(0, cell * 0.16);
  ctx.lineTo(cell, cell * 0.16);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = cell * 0.006;
  ctx.beginPath();
  ctx.moveTo(0, cell * 0.185);
  ctx.lineTo(cell, cell * 0.185);
  ctx.stroke();
  return c;
}

// 壁纸: an off-white 塩ビクロス with a hair of linen weave and a scuff or two. Flat
// white would burn under the ceiling light and steal the room's palette.
function makeWallCanvas({ cell = 512, rgb = [226, 220, 210], seed = 3 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const rnd = mulberry(seed);
  const [r, g, b] = rgb;
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, cell, cell);
  for (let y = 0; y < cell; y += 3) {
    ctx.fillStyle = `rgba(255,255,255,${0.05 + rnd() * 0.05})`;
    ctx.fillRect(0, y, cell, 1);
  }
  for (let x = 0; x < cell; x += 3) {
    ctx.fillStyle = `rgba(0,0,0,${0.018 + rnd() * 0.022})`;
    ctx.fillRect(x, 0, 1, cell);
  }
  // seams where two rolls meet, plus the paste ridge beside them
  for (let i = 0; i < 2; i++) {
    const x = (0.2 + i * 0.55) * cell + rnd() * 12;
    ctx.fillStyle = 'rgba(0,0,0,0.05)';
    ctx.fillRect(x, 0, 1.5, cell);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x + 1.5, 0, 1, cell);
  }
  blobs(ctx, cell, cell, 10, { rnd, minR: 14, maxR: 90, color: 'rgba(150,138,120,0.05)' });
  return c;
}

// 長尺クッションフロア for the shared corridor: 30 cm tiles, marbled ivory, dark
// grout, and the scuff pattern of thirty years of shoes.
function makeCvTileCanvas({ cell = 512, tiles = 4, seed = 17 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const rnd = mulberry(seed);
  const step = cell / tiles;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const v = 0.90 + rnd() * 0.10;
      ctx.fillStyle = `rgb(${198 * v | 0},${192 * v | 0},${178 * v | 0})`;
      ctx.fillRect(tx * step, ty * step, step, step);
      for (let i = 0; i < 120; i++) {
        const s = 1 + rnd() * 3;
        ctx.fillStyle = rnd() > 0.55 ? 'rgba(255,255,255,0.5)' : 'rgba(150,142,126,0.35)';
        ctx.fillRect(tx * step + rnd() * step, ty * step + rnd() * step, s, s);
      }
      ctx.fillStyle = 'rgba(104,98,88,0.85)';
      ctx.fillRect(tx * step - 1, ty * step - 1, step, 2);
      ctx.fillRect(tx * step - 1, ty * step - 1, 2, step);
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.fillRect(tx * step + 1, ty * step + 1, step - 2, 1);
    }
  }
  blobs(ctx, cell, cell, 22, { rnd, minR: 10, maxR: 60, color: 'rgba(92,86,74,0.06)' });
  return c;
}

// 階段室の壁: painted concrete, and the only finish a shared stair well ever gets.
// It cannot be 壁纸 (nobody papers a stairwell) and it cannot be the exterior 打継
// shader, which is the mistake that made every 转角 read as a black hole: `plaster`
// is a wet mirror, so it multiplies its own albedo by uWetDark and then tries to
// reflect a render target that is clipped at street level. Nine metres above the
// ground there is nothing to mirror, and what is left is a dark grey sheet no
// fixture can lift. This one is dry, pale and has somewhere for the light to go.
function makeStairCanvas({ cell = 512, seed = 19 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const rnd = mulberry(seed);
  ctx.fillStyle = '#b3afa5';
  ctx.fillRect(0, 0, cell, cell);
  // lime wash goes patchy — the concrete shows through in islands
  blobs(ctx, cell, cell, 26, { rnd, minR: 20, maxR: 120, color: 'rgba(201,198,188,0.28)' });
  blobs(ctx, cell, cell, 20, { rnd, minR: 12, maxR: 70, color: 'rgba(146,142,132,0.20)' });
  // 型枠の目地, one panel per square metre so the grid lands where metricUV does.
  // Drawn at u=0 and v=0 as well as mid-tile: the edge seams have to meet their own
  // repeat, or every panel gets a double line down one side.
  const seam = (x, y, w, h) => {
    ctx.fillStyle = 'rgba(94,90,82,0.55)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(226,223,214,0.28)';
    ctx.fillRect(x, y + h, w, 1.5);
  };
  seam(0, 0, cell, 2.5);
  seam(0, 0, 2.5, cell);
  seam(0, cell * 0.5, cell, 2);
  // 留め具の穴 on the quarter grid, ground back and touched in
  for (const [px, py] of [[0.5, 0.25], [0.5, 0.75], [0.0, 0.5], [1.0, 0.5]]) {
    const x = px * cell;
    const y = py * cell;
    const g = ctx.createRadialGradient(x, y, 0.5, x, y, 9);
    g.addColorStop(0, 'rgba(58,54,48,0.80)');
    g.addColorStop(0.55, 'rgba(96,90,80,0.40)');
    g.addColorStop(1, 'rgba(96,90,80,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, 6.2832);
    ctx.fill();
    ctx.fillStyle = 'rgba(192,186,172,0.55)';
    ctx.beginPath();
    ctx.arc(x, y, 4.2, 0, 6.2832);
    ctx.fill();
  }
  // 手すり擦れ: the horizontal band thirty years of coats and shoulders have left
  ctx.fillStyle = 'rgba(88,84,76,0.10)';
  ctx.fillRect(0, cell * 0.60, cell, cell * 0.10);
  for (let i = 0; i < 300; i++) {
    ctx.fillStyle = `rgba(${rnd() > 0.5 ? '255,252,244' : '72,68,62'},${0.05 + rnd() * 0.11})`;
    ctx.fillRect(rnd() * cell, cell * 0.59 + rnd() * cell * 0.12, 2 + rnd() * 18, 1);
  }
  // 塩吹 — alkaline bloom, pale and crusty, heaviest where the well stays damp
  blobs(ctx, cell, cell, 14, { rnd, minR: 8, maxR: 46, color: 'rgba(228,229,224,0.22)' });
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(70,66,60,${0.05 + rnd() * 0.16})`;
    ctx.fillRect(rnd() * cell, rnd() * cell, 1, 1);
  }
  return c;
}

// The seams have to be cut, not only drawn. At this building's focal length a
// painted wall with no relief is one flat sheet from every angle; a 目地 the
// ceiling box can catch is what makes it a wall.
function makeStairNormal({ cell = 512, strength = 1.15 } = {}) {
  const size = cell;
  const fb = fbmField(size, { seed: 23, octaves: [4, 8, 16, 32], gains: [0.34, 0.26, 0.22, 0.18] });
  const off = new Float32Array(size * size);
  const step = 3;
  const cut = (line, horiz) => {
    for (let d = -step; d <= step; d++) {
      const k = (((Math.round(line) + d) % size) + size) % size;
      const w = 0.34 * (1 - Math.abs(d) / step);
      for (let i = 0; i < size; i++) off[(horiz ? k : i) * size + (horiz ? i : k)] -= w;
    }
  };
  cut(0, true);
  cut(cell * 0.5, true);
  cut(0, false);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      off[i] += 0.5 + (fb[i] - 0.5) * 0.20;
    }
  }
  // the ground-off patch over each tie hole is a bump, not a dent
  for (const [px, py] of [[0.5, 0.25], [0.5, 0.75]]) {
    const cx = px * size;
    const cy = py * size;
    for (let y = cy - 9; y <= cy + 9; y++) {
      for (let x = cx - 9; x <= cx + 9; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < 9) off[(((y % size) + size) % size) * size + (((x % size) + size) % size)] += 0.11 * (1 - d / 9);
      }
    }
  }
  return normalFromField(size, off, strength);
}

// 敷物: a low-pile loop rug with a border. Warm sand so it lifts the room's
// palette against the cool street light coming through the glass.
function makeRugCanvas({ cell = 512, rgb = [196, 178, 150], seed = 29 } = {}) {
  const { c, ctx } = canvas(cell, cell);
  const rnd = mulberry(seed);
  const [r, g, b] = rgb;
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, cell, cell);
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * cell;
    const y = rnd() * cell;
    const d = 0.78 + rnd() * 0.42;
    ctx.strokeStyle = `rgba(${r * d | 0},${g * d | 0},${b * d | 0},0.5)`;
    ctx.lineWidth = 1 + rnd();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 3 + rnd() * 3, y + (rnd() - 0.5) * 2);
    ctx.stroke();
  }
  const m = cell * 0.06;
  ctx.strokeStyle = `rgba(${r * 0.62 | 0},${g * 0.6 | 0},${b * 0.58 | 0},0.75)`;
  ctx.lineWidth = 5;
  ctx.strokeRect(m, m, cell - m * 2, cell - m * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 2;
  ctx.strokeRect(m + 9, m + 9, cell - (m + 9) * 2, cell - (m + 9) * 2);
  return c;
}

// ---------------------------------------------------------------- printed
// Everything with lettering: 表札, 郵便受け, 回覧板, カレンダー, two wall prints,
// a bookshelf spine strip. Cropping is the failure mode, so text is measured and
// shrunk to fit rather than trusted to a font size.

function fitText(ctx, text, x, y, max, size, weight = 'bold', family = 'sans-serif') {
  let s = size;
  ctx.font = `${weight} ${s}px ${family}`;
  while (s > 6 && ctx.measureText(text).width > max) {
    s -= 1;
    ctx.font = `${weight} ${s}px ${family}`;
  }
  ctx.fillText(text, x, y);
  return s;
}

function makePlateCanvas({ w = 256, h = 128, bg = '#dfe3e6', fg = '#2b333a', title = '301', sub = '', seed = 4 } = {}) {
  const { c, ctx } = canvas(w, h);
  const rnd = mulberry(seed);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(0,0,0,0.10)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, title, w / 2, sub ? h * 0.40 : h / 2, w * 0.82, h * 0.46);
  if (sub) {
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.68;
    fitText(ctx, sub, w / 2, h * 0.78, w * 0.86, h * 0.19, 'normal');
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.07})`;
    ctx.fillRect(rnd() * w, rnd() * h, 2, 2);
  }
  return c;
}

// 郵便受け: one brass box per unit, three names, a couple of envelopes jammed in.
function makeMailboxCanvas({ cell = 512 } = {}) {
  const { c, ctx } = canvas(cell, cell * 0.5);
  const rnd = mulberry(88);
  const w = cell;
  const h = cell * 0.5;
  ctx.fillStyle = '#8e9499';
  ctx.fillRect(0, 0, w, h);
  const names = ['タナカ', 'サトウ', 'ヨリミチ'];
  const slot = w / 3;
  for (let i = 0; i < 3; i++) {
    const x = i * slot + 6;
    const bw = slot - 12;
    const g = ctx.createLinearGradient(0, 8, 0, h - 8);
    g.addColorStop(0, '#c9ced2');
    g.addColorStop(0.45, '#a8aeb4');
    g.addColorStop(1, '#7f868c');
    ctx.fillStyle = g;
    ctx.fillRect(x, 8, bw, h - 16);
    ctx.strokeStyle = 'rgba(40,44,48,0.7)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, 9, bw - 2, h - 18);
    // letter slot
    ctx.fillStyle = '#2c3136';
    ctx.fillRect(x + bw * 0.16, h * 0.30, bw * 0.68, 7);
    // name plate
    ctx.fillStyle = '#e6e2d8';
    ctx.fillRect(x + bw * 0.16, h * 0.55, bw * 0.5, h * 0.22);
    ctx.fillStyle = '#2b333a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitText(ctx, names[i], x + bw * 0.41, h * 0.67, bw * 0.46, h * 0.19, 'bold');
    // keyhole
    ctx.fillStyle = '#4a5055';
    ctx.beginPath();
    ctx.arc(x + bw * 0.85, h * 0.66, 5, 0, 6.2832);
    ctx.fill();
    if (rnd() > 0.5) {
      ctx.save();
      ctx.translate(x + bw * (0.25 + rnd() * 0.4), h * 0.30);
      ctx.rotate((rnd() - 0.5) * 0.5);
      ctx.fillStyle = '#f3efe4';
      ctx.fillRect(-14, -10, 28, 18);
      ctx.strokeStyle = 'rgba(120,110,90,0.7)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-14, -10, 28, 18);
      ctx.restore();
    }
  }
  for (let i = 0; i < 200; i++) {
    ctx.fillStyle = `rgba(30,34,38,${rnd() * 0.14})`;
    ctx.fillRect(rnd() * w, rnd() * h, 2, 2);
  }
  return c;
}

// 回覧板 / ゴミ出し案内 above the mailboxes — the notice board every corridor has.
function makeNoticeCanvas({ cell = 512 } = {}) {
  const { c, ctx } = canvas(cell * 0.75, cell);
  const rnd = mulberry(41);
  const w = cell * 0.75;
  const h = cell;
  ctx.fillStyle = '#f7f4ec';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#2f3a42';
  ctx.fillRect(0, 0, w, h * 0.13);
  ctx.fillStyle = '#f7f4ec';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, 'ごみの出し方', w / 2, h * 0.066, w * 0.86, h * 0.062);
  const rows = [
    ['もえるごみ', '月・木・金', '#c8574b'],
    ['もとえる', '火・土 午前', '#3f7f9c'],
    ['ぷらすちっく', '水・土 午前', '#4f8b52'],
    ['びん・かん', '土 午後', '#8a7b46'],
  ];
  ctx.textAlign = 'left';
  rows.forEach((r, i) => {
    const y = h * (0.19 + i * 0.115);
    ctx.fillStyle = r[2];
    ctx.fillRect(w * 0.06, y, w * 0.055, h * 0.055);
    ctx.fillStyle = '#39414a';
    fitText(ctx, r[0], w * 0.15, y + h * 0.028, w * 0.42, h * 0.048, 'bold');
    ctx.fillStyle = '#6b737b';
    fitText(ctx, r[1], w * 0.58, y + h * 0.028, w * 0.36, h * 0.040, 'normal');
  });
  // a hand-drawn time axis so it is not just a list
  ctx.strokeStyle = '#b8bec4';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.06, h * 0.66);
  ctx.lineTo(w * 0.94, h * 0.66);
  ctx.stroke();
  const days = ['月', '火', '水', '木', '金', '土', '日'];
  days.forEach((d, i) => {
    const x = w * (0.08 + i * 0.125);
    ctx.fillStyle = i > 4 ? '#a9b0b6' : '#39414a';
    ctx.textAlign = 'center';
    fitText(ctx, d, x, h * 0.705, w * 0.11, h * 0.042, 'normal');
    ctx.fillStyle = '#c8574b';
    if (i === 0 || i === 3 || i === 4) ctx.fillRect(x - w * 0.045, h * 0.635, w * 0.09, 5);
    ctx.fillStyle = '#3f7f9c';
    if (i === 1 || i === 5) ctx.fillRect(x - w * 0.045, h * 0.622, w * 0.09, 4);
    ctx.fillStyle = '#4f8b52';
    if (i === 2) ctx.fillRect(x - w * 0.045, h * 0.609, w * 0.09, 4);
  });
  ctx.fillStyle = '#7d858c';
  ctx.textAlign = 'left';
  fitText(ctx, '町内会・ヨリミチ', w * 0.06, h * 0.80, w * 0.6, h * 0.040, 'normal');
  fitText(ctx, '8:00 までに出してください', w * 0.06, h * 0.87, w * 0.8, h * 0.044, 'bold');
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(90,80,60,${rnd() * 0.05})`;
    ctx.fillRect(rnd() * w, rnd() * h, 3, 3);
  }
  return c;
}

// カレンダー: 2026年11月 with today ringed. A real calendar is the single most
// convincing sign that somebody lives somewhere.
function makeCalendarCanvas({ cell = 512 } = {}) {
  const { c, ctx } = canvas(cell, cell * 1.3);
  const rnd = mulberry(63);
  const w = cell;
  const h = cell * 1.3;
  ctx.fillStyle = '#fbf8f1';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#c8574b';
  ctx.fillRect(0, 0, w, h * 0.16);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, '2026年 11月', w / 2, h * 0.082, w * 0.8, h * 0.075, 'bold');
  const head = ['日', '月', '火', '水', '木', '金', '土'];
  const cw = w / 7;
  head.forEach((d, i) => {
    ctx.fillStyle = i === 0 ? '#c8574b' : (i === 6 ? '#3f7f9c' : '#5c656d');
    fitText(ctx, d, cw * (i + 0.5), h * 0.225, cw * 0.8, h * 0.045, 'bold');
  });
  // November 2026 starts on a Sunday, 30 days.
  let x = cw * 0.5;
  for (let d = 1; d <= 30; d++) {
    const idx = d - 1;
    const col = idx % 7;
    const row = (idx / 7) | 0;
    const cx = cw * (col + 0.5);
    const cy = h * (0.30 + row * 0.108);
    ctx.fillStyle = col === 0 ? '#c8574b' : (col === 6 ? '#3f7f9c' : '#39414a');
    if (d === 22) {
      ctx.fillStyle = '#ffe9a8';
      ctx.beginPath();
      ctx.arc(cx, cy, cw * 0.36, 0, 6.2832);
      ctx.fill();
      ctx.fillStyle = '#2b333a';
    }
    fitText(ctx, String(d), cx, cy, cw * 0.62, h * 0.052, d === 22 ? 'bold' : 'normal');
  }
  ctx.fillStyle = '#8f979e';
  fitText(ctx, 'きょう', x, h * 0.93, w * 0.4, h * 0.05, 'normal');
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = `rgba(80,72,56,${rnd() * 0.04})`;
    ctx.fillRect(rnd() * w, rnd() * h, 3, 3);
  }
  return c;
}

// Two framed prints for the wall above the bed: invented graphics, no trade dress.
function makeArtCanvas(kind = 0, cell = 384) {
  const { c, ctx } = canvas(cell, cell * (kind === 1 ? 1.32 : 1));
  const rnd = mulberry(101 + kind * 7);
  const w = cell;
  const h = ctx.canvas.height;
  if (kind === 0) {
    // 夜のパノラマ: the same street corner, remembered as a woodcut.
    ctx.fillStyle = '#1d2740';
    ctx.fillRect(0, 0, w, h);
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
    sky.addColorStop(0, '#131b30');
    sky.addColorStop(1, '#3b4b74');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h * 0.62);
    ctx.fillStyle = '#0f1524';
    for (let i = 0; i < 12; i++) {
      const bw = w * (0.06 + rnd() * 0.14);
      const bh = h * (0.10 + rnd() * 0.30);
      ctx.fillRect(rnd() * w, h * 0.62 - bh, bw, bh);
    }
    ctx.fillStyle = '#f2c46a';
    for (let i = 0; i < 40; i++) ctx.fillRect(rnd() * w, h * (0.34 + rnd() * 0.26), 3, 3);
    ctx.fillStyle = '#2a3550';
    ctx.fillRect(0, h * 0.62, w, h * 0.38);
    // the wet road: horizontal light pulls, not a reflection
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(240,205,130,${0.05 + rnd() * 0.16})`;
      const yy = h * (0.64 + rnd() * 0.34);
      ctx.fillRect(rnd() * w * 0.5, yy, w * (0.1 + rnd() * 0.42), 2 + rnd() * 3);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (let i = 0; i < 60; i++) {
      ctx.fillRect(rnd() * w, rnd() * h, 1, 5 + rnd() * 9);
    }
  } else {
    // 植物のしるし: a single leaf, screen-printed.
    ctx.fillStyle = '#efe7d6';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3f6b4f';
    ctx.lineWidth = w * 0.014;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.92);
    ctx.quadraticCurveTo(w * 0.47, h * 0.5, w * 0.5, h * 0.14);
    ctx.stroke();
    for (let i = 0; i < 7; i++) {
      const t = 0.16 + i * 0.105;
      const s = i % 2 ? 1 : -1;
      const cx0 = w * 0.5;
      const cy0 = h * (0.9 - t * 0.78);
      ctx.fillStyle = i % 2 ? '#4f8b52' : '#3f7146';
      ctx.beginPath();
      ctx.moveTo(cx0, cy0);
      ctx.quadraticCurveTo(cx0 + s * w * 0.30, cy0 - h * 0.06, cx0 + s * w * 0.26, cy0 + h * 0.10);
      ctx.quadraticCurveTo(cx0 + s * w * 0.12, cy0 + h * 0.10, cx0, cy0);
      ctx.fill();
    }
    ctx.fillStyle = '#2f3a42';
    ctx.textAlign = 'center';
    fitText(ctx, 'ヨリミチ 植物図鑑', w / 2, h * 0.975, w * 0.86, h * 0.048, 'bold');
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, w - 6, h - 6);
  return c;
}

// 本棚の中身: a strip of spines, printed once and tiled along a shelf. Heights and
// colours vary; a few lean. Same lesson as the store's deep stock — variation or
// it reads as a fence.
function makeSpineCanvas({ cell = 512 } = {}) {
  const { c, ctx } = canvas(cell, cell * 0.42);
  const rnd = mulberry(77);
  const h = ctx.canvas.height;
  ctx.fillStyle = '#22262b';
  ctx.fillRect(0, 0, cell, h);
  const pal = ['#b4553f', '#d9b168', '#4f7d8b', '#8c5b74', '#5f7a4a', '#c9c2b2', '#3f4a5c', '#a8703f', '#6f5233', '#9a3f3f'];
  let x = 3;
  while (x < cell - 8) {
    const bw = 7 + rnd() * 16;
    const bh = h * (0.72 + rnd() * 0.26);
    const col = pal[(rnd() * pal.length) | 0];
    ctx.fillStyle = col;
    ctx.fillRect(x, h - bh, bw, bh);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(x, h - bh, bw, Math.max(1.5, bh * 0.05));
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.fillRect(x + bw - 1.5, h - bh, 1.5, bh);
    if (bw > 13) {
      ctx.save();
      ctx.translate(x + bw / 2, h - bh * 0.55);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.72)' : 'rgba(30,26,20,0.72)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      fitText(ctx, ['ヨリミチ全集', '雨のち晴れ', '夜型人類', '猫のいる部屋', '街かどの植物', '三時の菓子'][((rnd() * 6) | 0)], 0, 0, bh * 0.72, bw * 0.5, 'normal');
      ctx.restore();
    }
    x += bw + 1.5 + rnd() * 2;
  }
  // a gap with two books lying flat, the most realistic thing on any shelf
  ctx.fillStyle = '#2a2f34';
  ctx.fillRect(cell * 0.62, h * 0.55, cell * 0.16, h * 0.45);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = pal[((i * 3 + 1) % pal.length)];
    ctx.fillRect(cell * 0.625, h - 12 - i * 11, cell * 0.155, 10);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(cell * 0.625, h - 12 - i * 11, cell * 0.155, 2);
  }
  return c;
}

// 玄関の暖簾/クロス in the room's kitchen doorway area — a small printed cloth that
// says the room is lived in rather than staged.
function makeNorenCanvas({ cell = 512 } = {}) {
  const { c, ctx } = canvas(cell, cell * 0.52);
  const rnd = mulberry(150);
  const w = cell;
  const h = ctx.canvas.height;
  ctx.fillStyle = '#2c4a5e';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect((i + 1) * w / 4 - 1, h * 0.12, 2, h * 0.88);
  }
  ctx.fillStyle = '#f3efe4';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, 'ヨリミチ', w * 0.30, h * 0.52, w * 0.26, h * 0.28, 'bold');
  fitText(ctx, '301', w * 0.72, h * 0.52, w * 0.22, h * 0.30, 'bold');
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(255,255,255,${rnd() * 0.03})`;
    ctx.fillRect(rnd() * w, rnd() * h, 2, 1);
  }
  return c;
}

// ---------------------------------------------------------------- materials

// One canvas = one square metre at repeat [1,1]; anything finer asks for more tiles
// per metre. metricUV already hands the geometry UVs in metres, so `metres` here is
// the only place the texel density gets decided.
function tileTex(cv, metres, opts = {}) {
  return cvTex(cv, { repeat: [1 / metres, 1 / metres], ...opts });
}

// Board joints are drawn in the diffuse and cut in the normal map, so the two must
// agree exactly: same function, same seed-free arithmetic.
const jointY = (b, j, joints, size) => ((j + 0.42 + (b % 2) * 0.5) / joints) * size;

function makeMats(sets) {
  return {
    // exterior: the same 打継コンクリート the shop wears, so the two buildings read
    // as one street rather than a set piece standing next to a model.
    plaster: applyPbr(
      makeWetSolid({ color: 0xb9b6ae, roughness: 0.82, metalness: 0.02, wetBias: 0.55, wetDark: 0.55, wetRough: 0.22, envIntensity: 0.8 }),
      sets.wall, { normalScale: 0.75 },
    ),
    band: applyPbr(
      makeWetSolid({ color: 0x6e6f70, roughness: 0.7, metalness: 0.06, wetBias: 0.8, wetDark: 0.5, wetRough: 0.2, envIntensity: 0.9 }),
      sets.grate, { normalScale: 0.4 },
    ),
    plinth: applyPbr(
      makeWetSolid({ color: 0x55585c, roughness: 0.66, metalness: 0.1, wetBias: 0.95, wetDark: 0.48, wetRough: 0.18, envIntensity: 1.05 }),
      sets.grate, { normalScale: 0.5 },
    ),
    metal: applyPbr(new MeshStandardMaterial({ color: 0x9aa0a5, roughness: 0.38, metalness: 0.72, envMapIntensity: 1.1 }), sets.metal, { normalScale: 0.4 }),
    frame: new MeshStandardMaterial({ color: 0x7d8489, roughness: 0.42, metalness: 0.6, envMapIntensity: 1.0 }),
    dark: new MeshStandardMaterial({ color: 0x2b3138, roughness: 0.5, metalness: 0.4, envMapIntensity: 0.8 }),
    roof: new MeshStandardMaterial({ color: 0x5a5e63, roughness: 0.88, metalness: 0.08, envMapIntensity: 0.6 }),
    glass: glassMat(0.17),
    // 型ガラス: a frosted pane throws the stairwell's light as a soft slab of glow
    // onto the alley wall instead of a clear view of someone's bicycle.
    //
    // It used to be 72 % opaque with almost no emission, which from inside read as a
    // hole punched in the wall — the pane showed the night behind it rather than
    // itself. Rough cast glass scatters a real share of whatever the room is putting
    // on it, so the honest night look is a pale slab a little brighter than the
    // concrete around it, and that is also what makes the 丸透し read as a window.
    frost: new MeshPhysicalMaterial({
      color: 0xdfe7ea, roughness: 0.55, metalness: 0, transparent: true, opacity: 0.88,
      emissive: new Color(0xffe6bd), emissiveIntensity: 0.85, envMapIntensity: 0.8,
      side: DoubleSide, depthWrite: false,
    }),
    screen: new MeshStandardMaterial({ color: 0x1b2026, roughness: 0.3, metalness: 0.1, envMapIntensity: 0.7 }),
    // The 網戸 is a grid, not a lid. It has to let the room's own light out and the
    // street's in, or the 掃き出し窓 only ever works on one of its two panes.
    netting: new MeshStandardMaterial({
      color: 0x39424a, alphaMap: tileTex(makeScreenCanvas(), 0.022), transparent: true,
      roughness: 0.85, metalness: 0.15, side: DoubleSide, depthWrite: false, envMapIntensity: 0.5,
    }),
    // A shut flat at night presents nothing: no light, no furniture, no depth. This
    // is the volume that fills 201 so the block is not a cutaway you can look
    // straight through from the 裏通 to the west 窓.
    closed: new MeshStandardMaterial({ color: 0x23262b, roughness: 0.95, metalness: 0, envMapIntensity: 0.18 }),
    // interior, all dry: makeWetSolid indoors would multiply the albedo down by
    // uWetDark and then try to mirror the room out of a render target clipped at
    // street level, which is how you get a black floor in a lit apartment.
    wallCover: new MeshStandardMaterial({ map: tileTex(makeWallCanvas({ rgb: [228, 222, 212] }), 1), roughness: 0.9, metalness: 0, envMapIntensity: 0.14 }),
    ceil: new MeshStandardMaterial({ color: 0xe8e7e3, roughness: 0.94, metalness: 0, envMapIntensity: 0.3 }),
    floorWood: new MeshStandardMaterial({
      map: tileTex(makeWoodCanvas({ cell: 1024, boards: 8, tone: 1, seed: 5, joints: 1 }), 1, { aniso: 16 }),
      normalMap: cvTex(makeWoodNormal({ cell: 512, boards: 8, joints: 1, strength: 1.3 }), { srgb: false, aniso: 4, repeat: [1, 1] }),
      normalScale: new Vector3(0.6, 0.6),
      roughness: 0.46, metalness: 0.0, envMapIntensity: 0.6,
    }),
    furniture: new MeshStandardMaterial({ map: tileTex(makeWoodCanvas({ cell: 512, boards: 4, tone: 2, seed: 13, joints: 1 }), 1), roughness: 0.5, metalness: 0.02, envMapIntensity: 0.5 }),
    paleWood: new MeshStandardMaterial({ map: tileTex(makeWoodCanvas({ cell: 512, boards: 5, tone: 3, seed: 23, joints: 1 }), 1), roughness: 0.56, metalness: 0.0, envMapIntensity: 0.45 }),
    linen: new MeshStandardMaterial({ map: tileTex(makeFabricCanvas({ rgb: [216, 205, 188], pitch: 5, seed: 31 }), 0.42), roughness: 0.88, metalness: 0, envMapIntensity: 0.35 }),
    sofaCloth: new MeshStandardMaterial({ map: tileTex(makeFabricCanvas({ rgb: [126, 112, 104], pitch: 6, seed: 37 }), 0.42), roughness: 0.9, metalness: 0, envMapIntensity: 0.3 }),
    accent: new MeshStandardMaterial({ map: tileTex(makeFabricCanvas({ rgb: [173, 106, 84], pitch: 6, seed: 43 }), 0.4), roughness: 0.86, metalness: 0, envMapIntensity: 0.3 }),
    denim: new MeshStandardMaterial({ map: tileTex(makeFabricCanvas({ rgb: [86, 104, 128], pitch: 5, seed: 47 }), 0.36), roughness: 0.9, metalness: 0, envMapIntensity: 0.3 }),
    rug: new MeshStandardMaterial({ map: tileTex(makeRugCanvas({ rgb: [198, 180, 152] }), 1), roughness: 0.96, metalness: 0, envMapIntensity: 0.25 }),
    curtain: new MeshPhysicalMaterial({
      map: tileTex(makeFabricCanvas({ rgb: [232, 226, 214], pitch: 7, fuzz: 0.3, seed: 53 }), 0.5),
      color: 0xffffff, roughness: 0.94, metalness: 0, sheen: 0.6, sheenColor: new Color(0xffe9c8),
      transparent: true, opacity: 0.92, side: DoubleSide, envMapIntensity: 0.4,
    }),
    // The two カーテン that a night facade is actually made of. From the street you
    // never see a neighbour's room, only its curtain: a pleated sheer that hides the
    // 内壁 behind the glass. Without these, every unlit opening is a flat tan panel
    // and the block reads as scenery; with them it reads as somebody's evening.
    // `drapeLit` is the same cloth with a lamp behind it — which is the entire
    // 治愈感 of a residential street at night, three windows out of eleven.
    drape: new MeshStandardMaterial({
      map: tileTex(makeFabricCanvas({ rgb: [214, 210, 202], pitch: 9, fuzz: 0.25, seed: 71 }), 0.42),
      color: 0xbfc4c9, roughness: 0.95, metalness: 0, side: DoubleSide, envMapIntensity: 0.22,
    }),
    drapeLit: new MeshStandardMaterial({
      map: tileTex(makeFabricCanvas({ rgb: [236, 226, 206], pitch: 9, fuzz: 0.25, seed: 73 }), 0.42),
      color: 0xfff0d8, roughness: 0.95, metalness: 0,
      emissive: new Color(0xffcf94), emissiveIntensity: 0.5, side: DoubleSide, envMapIntensity: 0.25,
    }),
    corridor: new MeshStandardMaterial({ map: tileTex(makeCvTileCanvas({ cell: 512, tiles: 4 }), 1.2), roughness: 0.62, metalness: 0.04, envMapIntensity: 0.26 }),
    // 共用部階段室の壁 — dry, so it is the surface the fixtures can actually work on.
    stucco: new MeshStandardMaterial({
      map: tileTex(makeStairCanvas({ cell: 512, seed: 19 }), 1),
      normalMap: cvTex(makeStairNormal({ cell: 512 }), { srgb: false, aniso: 4, repeat: [1, 1] }),
      normalScale: new Vector3(0.85, 0.85),
      roughness: 0.8, metalness: 0.0, envMapIntensity: 0.3,
    }),
    laminate: new MeshStandardMaterial({ map: tileTex(makeWoodCanvas({ cell: 512, boards: 3, tone: 3, seed: 61, joints: 1 }), 0.42), roughness: 0.42, metalness: 0.03, envMapIntensity: 0.6 }),
    white: new MeshStandardMaterial({ color: 0xe4e6e6, roughness: 0.44, metalness: 0.04, envMapIntensity: 0.6 }),
    steel: new MeshStandardMaterial({ color: 0xb2b7bb, roughness: 0.3, metalness: 0.85, envMapIntensity: 1.2 }),
    // 階段の手すり — 溶融亜鉛メッキの哑銀. It cannot be a metal: every metal in this
    // scene feeds off the street envMap, and a bar 4 m inside a sealed concrete shaft
    // has nothing to reflect, so `steel` rendered the rails as black straps on a black
    // wall. Galvanised handrails are barely metallic at all, which is what lets the
    // stairwell's own panels put a highlight on them.
    rail: new MeshStandardMaterial({ color: 0xb0b5b8, roughness: 0.5, metalness: 0.16, envMapIntensity: 0.45 }),
    paper: new MeshStandardMaterial({ color: 0xefe9dc, roughness: 0.9, metalness: 0, envMapIntensity: 0.3 }),
    plastic: new MeshStandardMaterial({ color: 0xcfa66a, roughness: 0.55, metalness: 0.03, envMapIntensity: 0.6 }),
    plate: litMat(cvTex(makePlateCanvas({ title: '301', sub: 'ヨリミチ' }), { aniso: 4 }), 0.3),
    mailbox: litMat(cvTex(makeMailboxCanvas(), { aniso: 4 }), 0.16),
    notice: litMat(cvTex(makeNoticeCanvas(), { aniso: 4 }), 0.2),
    calendar: litMat(cvTex(makeCalendarCanvas(), { aniso: 4 }), 0.22),
    artA: litMat(cvTex(makeArtCanvas(0), { aniso: 4 }), 0.18),
    artB: litMat(cvTex(makeArtCanvas(1), { aniso: 4 }), 0.18),
    spines: new MeshStandardMaterial({ map: cvTex(makeSpineCanvas(), { aniso: 4, repeat: [2, 1] }), roughness: 0.82, envMapIntensity: 0.35 }),
    noren: new MeshStandardMaterial({ map: cvTex(makeNorenCanvas(), { aniso: 4 }), roughness: 0.9, side: DoubleSide, envMapIntensity: 0.3 }),
    // Emissive faces only: things that are themselves lit. These are what bloom has
    // to bite on, so they get no map and no roughness debate.
    glow: emissiveMat(0xdceeff, 0.62, 0.3),
    warm: emissiveMat(0xffd9a0, 1.15, 0.6),
    leaf: new MeshStandardMaterial({ color: 0x4d7f4e, roughness: 0.68, metalness: 0, side: DoubleSide, envMapIntensity: 0.5 }),
    // The blades. alphaTest rather than transparent, because a leaf that sorts against
    // the rain outside the glass is worse than a leaf with hard edges, and the shadow
    // pass honours alphaTest so the blade casts its own silhouette.
    foliage: new MeshStandardMaterial({
      color: 0xffffff, roughness: 0.42, metalness: 0, side: DoubleSide, envMapIntensity: 0.7,
      map: cvTex(makeLeafColorCanvas({ tone: 1.15 }), { aniso: 4, repeat: [1, 1] }),
      alphaMap: cvTex(makeLeafCanvas(), { repeat: [1, 1] }), alphaTest: 0.45,
      // A night room has no ambient term worth the name, and a leaf lit only by a
      // 3 cd point light two metres away goes to solid black. The fix is self-light,
      // but a flat 色 emissive paints over the 中脈 and puts us back to plastic — so
      // the emissive rides the same print. 0.6 is the ceiling: past about 0.8 the
      // whole crown turns mint and looks like it is lit from inside a lampshade.
      emissive: new Color(0xffffff), emissiveIntensity: 0.6,
      emissiveMap: cvTex(makeLeafColorCanvas({ tone: 1.15 }), { aniso: 4, repeat: [1, 1] }),
    }),
    // The 新葉 at the crown: paler, yellower, and smaller, and the reason a plant
    // reads as alive rather than as a bunch of the same blade repeated.
    sprout: new MeshStandardMaterial({
      color: 0xffffff, roughness: 0.36, metalness: 0, side: DoubleSide, envMapIntensity: 0.9,
      map: cvTex(makeLeafColorCanvas({ seed: 21, tone: 1.4 }), { aniso: 4, repeat: [1, 1] }),
      alphaMap: cvTex(makeLeafCanvas({ seed: 21 }), { repeat: [1, 1] }), alphaTest: 0.45,
      emissive: new Color(0xffffff), emissiveIntensity: 0.85,
      emissiveMap: cvTex(makeLeafColorCanvas({ seed: 21, tone: 1.4 }), { aniso: 4, repeat: [1, 1] }),
    }),
    bark: new MeshStandardMaterial({
      map: cvTex(makeBarkCanvas(), { aniso: 4, repeat: [3, 6] }),
      color: 0xffffff, roughness: 0.86, metalness: 0, envMapIntensity: 0.25,
    }),
    pottery: new MeshStandardMaterial({
      map: cvTex(makePotCanvas(), { aniso: 4, repeat: [2, 1] }),
      color: 0xffffff, roughness: 0.8, metalness: 0, envMapIntensity: 0.4,
    }),
    // A lamp shade is not a white box with a bulb inside it: the cloth glows from the
    // seam and the mouth, and the top of it stays dim. Without the emissive both of
    // this room's lamps arrived as orange plastic cones, because the only light near
    // them is the warm spill they are supposed to be producing.
    shade: new MeshStandardMaterial({
      map: tileTex(makeFabricCanvas({ rgb: [236, 226, 206], pitch: 5, seed: 71 }), 0.30),
      color: 0xffffff, roughness: 0.82, metalness: 0, envMapIntensity: 0.3,
      emissive: new Color(0xffb96a), emissiveIntensity: 0.42,
    }),
    mirror: new MeshStandardMaterial({ color: 0xaebec6, roughness: 0.06, metalness: 0.96, envMapIntensity: 1.4 }),
  };
}

// ---------------------------------------------------------------- openings
// A punched hole is only half an opening. Without the reveal lined, you look
// straight through the wall thickness at the back face of whatever panel stands
// next to it, which is the fastest way to make a facade read as scenery instead
// of a building.

// Returns the opening's centre and size, and lays an aluminium 框 straddling it.
function openingTrim(L, { axis, at, side, u0, u1, v0, v1, th = T, frame = 0.06 }) {
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  const w = u1 - u0;
  const h = v1 - v0;
  const c = at + (side * th) / 2;
  if (axis === 'x') {
    L.frame.push(boxAt(th + 0.02, frame, w + frame * 2, c, v0 - frame / 2, cu, { metres: 1 }));
    L.frame.push(boxAt(th + 0.02, frame, w + frame * 2, c, v1 + frame / 2, cu, { metres: 1 }));
    L.frame.push(boxAt(th + 0.02, h, frame, c, cv, u0 - frame / 2, { metres: 1 }));
    L.frame.push(boxAt(th + 0.02, h, frame, c, cv, u1 + frame / 2, { metres: 1 }));
  } else {
    L.frame.push(boxAt(w + frame * 2, frame, th + 0.02, cu, v0 - frame / 2, c, { metres: 1 }));
    L.frame.push(boxAt(w + frame * 2, frame, th + 0.02, cu, v1 + frame / 2, c, { metres: 1 }));
    L.frame.push(boxAt(frame, h, th + 0.02, u0 - frame / 2, cv, c, { metres: 1 }));
    L.frame.push(boxAt(frame, h, th + 0.02, u1 + frame / 2, cv, c, { metres: 1 }));
  }
  return { cu, cv, w, h };
}

// One window: 枠, 縦框, glass, 水切り and the shadow gap above the 見切り.
function windowUnit(L, spec) {
  const { axis, at, side, u0, u1, v0, v1, mull = 1, sill = true, frosty = false, bay = 0.11, drape = 0 } = spec;
  const { cu, cv, w, h } = openingTrim(L, { axis, at, side, u0, u1, v0, v1 });
  const outer = at + side * T;
  const pg = new PlaneGeometry(w - 0.05, h - 0.05);
  if (axis === 'x') {
    pg.rotateY(side * Math.PI / 2);
    pg.translate(outer - side * 0.05, cv, cu);
  } else {
    pg.translate(cu, cv, outer - side * 0.05);
  }
  L[frosty ? 'frost' : 'glass'].push(pg);
  if (drape) {
    // A カーテン hung from the 額, pleated along the wall normal so the folds shade
    // themselves, and stopped a hand's width short of the 窓台 because the rail was
    // never measured to the metre. This is the layer between the street and the
    // bare 内壁, and it is the only thing that makes an unopened flat look lived in.
    const dh = h * 0.84;
    const dv = v1 - 0.06 - dh / 2;
    const cw = w - 0.06;
    const n = Math.max(7, Math.round(cw / 0.07));
    const cd = new PlaneGeometry(cw, dh, n, 1);
    const pos = cd.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setZ(i, Math.sin((pos.getX(i) / cw) * n * 1.9 + u0 * 3.7) * 0.026);
    }
    cd.computeVertexNormals();
    if (axis === 'x') {
      cd.rotateY(side * Math.PI / 2);
      cd.translate(outer - side * 0.19, dv, cu);
    } else {
      if (side < 0) cd.rotateY(Math.PI);
      cd.translate(cu, dv, outer - side * 0.19);
    }
    L[drape === 2 ? 'drapeLit' : 'drape'].push(cd);
  }
  // a two-pane sliding sash, and one bar off-centre because nobody closes it evenly
  for (let i = 1; i < mull; i++) {
    const u = u0 + (w * i) / mull;
    if (axis === 'x') L.frame.push(boxAt(0.11, h - 0.04, 0.05, outer - side * 0.055, cv, u, { metres: 1 }));
    else L.frame.push(boxAt(0.05, h - 0.04, 0.11, u, cv, outer - side * 0.055, { metres: 1 }));
  }
  const mid = v0 + h * 0.54;
  if (axis === 'x') L.frame.push(boxAt(0.11, 0.05, w - 0.04, outer - side * 0.055, mid, cu, { metres: 1 }));
  else L.frame.push(boxAt(w - 0.04, 0.05, 0.11, cu, mid, outer - side * 0.055, { metres: 1 }));
  if (sill) {
    const dw = w + 0.22;
    if (axis === 'x') {
      L.metal.push(boxAt(bay, 0.022, dw, outer + side * (bay / 2 - 0.02), v0 - 0.03, cu, { metres: 1 }));
      L.metal.push(boxAt(bay * 0.55, 0.075, dw, outer + side * (bay * 0.2), v0 - 0.06, cu, { metres: 1 }));
    } else {
      L.metal.push(boxAt(dw, 0.022, bay, cu, v0 - 0.03, outer + side * (bay / 2 - 0.02), { metres: 1 }));
      L.metal.push(boxAt(dw, 0.075, bay * 0.55, cu, v0 - 0.06, outer + side * (bay * 0.2), { metres: 1 }));
    }
  }
  if (axis === 'x') L.band.push(boxAt(0.05, 0.05, w + 0.18, outer + side * 0.015, v1 + 0.085, cu, { metres: 1 }));
  else L.band.push(boxAt(w + 0.18, 0.05, 0.05, cu, v1 + 0.085, outer + side * 0.015, { metres: 1 }));
}

// ---------------------------------------------------------------- exterior

function buildExterior(L, blockers) {
  const x0 = R.x0; const x1 = R.x1; const z0 = R.z0; const z1 = R.z1;
  const top = R.parapet;
  const W1 = { v0: 1.20, v1: 2.40 };
  const W2 = { v0: F[1] + 1.00, v1: F[1] + 2.20 };

  // Four faces, holes punched. `side` points outward, so the body grows away from
  // the finished inner line and IX0/IX1/IZ0/IZ1 stay exactly where the colliders
  // already assume they are.
  const east = [
    { u0: R.door.z0, u1: R.door.z1, v0: F[0], v1: F[0] + R.door.h },
    { u0: -16.70, u1: -15.60, ...W1 },
    { u0: -14.20, u1: -12.90, ...W2 },
    { u0: -11.90, u1: -10.60, ...W2 },
  ];
  const west = [
    { u0: -16.20, u1: -15.10, ...W1 },
    { u0: -14.60, u1: -13.40, ...W1 },
    { u0: -14.60, u1: -13.40, ...W2 },
    { u0: -13.00, u1: -12.10, v0: F[2] + 1.00, v1: F[2] + 1.80 },
  ];
  const north = [
    { u0: -13.90, u1: -12.70, v0: F[1] + 1.10, v1: F[1] + 2.30 },
    { u0: -13.90, u1: -12.70, v0: F[2] + 1.10, v1: F[2] + 2.30 },
  ];
  const south = [
    // the 掃き出し窓, keyed the way pierce() reads a hole
    { u0: R.win.x0, u1: R.win.x1, v0: R.win.y0, v1: R.win.y1 },
    { u0: -14.60, u1: -13.40, ...W1 },
    { u0: -14.60, u1: -13.40, ...W2 },
  ];
  wallRects(L.plaster, { axis: 'x', at: IX1, side: 1, u0: z0, u1: z1, v0: 0, v1: top, holes: east });
  wallRects(L.plaster, { axis: 'x', at: IX0, side: -1, u0: z0, u1: z1, v0: 0, v1: top, holes: west });
  wallRects(L.plaster, { axis: 'z', at: IZ0, side: -1, u0: x0, u1: x1, v0: 0, v1: top, holes: north });
  wallRects(L.plaster, { axis: 'z', at: IZ1, side: 1, u0: x0, u1: x1, v0: 0, v1: top, holes: south });

  // The 型ガラス openings are the 階段室 and the 玄関 — those stay bare, because a
  // stairwell has no curtains and a glow through frosted glass is its own story. The
  // rest are the neighbours' windows, and they get the cloth. Two of the road-facing
  // pair are lit: eleven identical dark panels is a warehouse, and the whole reason
  // the block belongs in this picture is that other people live in it too.
  windowUnit(L, { axis: 'x', at: IX1, side: 1, u0: -16.70, u1: -15.60, ...W1, mull: 2, frosty: true });
  windowUnit(L, { axis: 'x', at: IX1, side: 1, u0: -14.20, u1: -12.90, ...W2, mull: 2 });
  windowUnit(L, { axis: 'x', at: IX1, side: 1, u0: -11.90, u1: -10.60, ...W2, mull: 2 });
  windowUnit(L, { axis: 'x', at: IX0, side: -1, u0: -16.20, u1: -15.10, ...W1, mull: 2, frosty: true });
  windowUnit(L, { axis: 'x', at: IX0, side: -1, u0: -14.60, u1: -13.40, ...W1, mull: 2, drape: 1 });
  windowUnit(L, { axis: 'x', at: IX0, side: -1, u0: -14.60, u1: -13.40, ...W2, mull: 2, drape: 1 });
  windowUnit(L, { axis: 'x', at: IX0, side: -1, u0: -13.00, u1: -12.10, v0: F[2] + 1.00, v1: F[2] + 1.80, mull: 1 });
  windowUnit(L, { axis: 'z', at: IZ0, side: -1, u0: -13.90, u1: -12.70, v0: F[1] + 1.10, v1: F[1] + 2.30, mull: 2, frosty: true });
  windowUnit(L, { axis: 'z', at: IZ0, side: -1, u0: -13.90, u1: -12.70, v0: F[2] + 1.10, v1: F[2] + 2.30, mull: 2, frosty: true });
  windowUnit(L, { axis: 'z', at: IZ1, side: 1, u0: -14.60, u1: -13.40, ...W1, mull: 2, drape: 2 });
  windowUnit(L, { axis: 'z', at: IZ1, side: 1, u0: -14.60, u1: -13.40, ...W2, mull: 2, drape: 2 });

  // ------------------------------------------------ 掃き出し窓, the hero opening
  // Wide enough that the corner reads as a picture frame. The 縦框 sits off-centre
  // because the left sash is slid behind the right, which is how anybody actually
  // leaves a 掃出窓 overnight in a city.
  const N = R.win;
  openingTrim(L, { axis: 'z', at: IZ1, side: 1, u0: N.x0, u1: N.x1, v0: N.y0, v1: N.y1 });
  const wx = (N.x0 + N.x1) / 2;
  const wy = (N.y0 + N.y1) / 2;
  const half = (N.x1 - N.x0) / 2;
  for (const [du, dv, u, v] of [
    [0.06, N.y1 - N.y0 - 0.02, N.x0 + 0.04, wy],
    [0.06, N.y1 - N.y0 - 0.02, N.x1 - 0.04, wy],
    [N.x1 - N.x0, 0.06, wx, N.y0 + 0.04],
    [N.x1 - N.x0, 0.06, wx, N.y1 - 0.04],
  ]) L.frame.push(boxAt(du, dv, 0.10, u, v, R.z1 - 0.05, { metres: 1 }));
  L.frame.push(boxAt(0.05, N.y1 - N.y0 - 0.06, 0.09, wx + 0.03, wy, R.z1 - 0.04, { metres: 1 }));
  for (const [cx, zz] of [[wx - half * 0.48, R.z1 - 0.10], [wx + half * 0.52, R.z1 - 0.045]]) {
    const q = new PlaneGeometry(half - 0.06, N.y1 - N.y0 - 0.10);
    q.translate(cx, wy, zz);
    L.glass.push(q);
  }
  // 網戸 on the open half, so the pane is visibly doing two jobs. This used to be one
  // solid box the size of the sash, which made the west half of the 掃き出し窓 a grey
  // panel and threw away the view the whole room is oriented around: a 網戸 is four
  // aluminium members and a sheet of grid, and the grid is the part you look through.
  const su = wx - half * 0.48;
  const sz = IZ1 + 0.06;
  const sw = half - 0.02;
  const sh = N.y1 - N.y0 - 0.04;
  for (const [du, dv, u, v] of [
    [sw, 0.032, su, N.y0 + 0.016], [sw, 0.032, su, N.y1 - 0.016],
    [0.032, sh, su - sw / 2 + 0.016, wy], [0.032, sh, su + sw / 2 - 0.016, wy],
  ]) L.frame.push(boxAt(du, dv, 0.038, u, v, sz, { metres: 1 }));
  L.frame.push(boxAt(sw - 0.06, 0.024, 0.03, su, N.y0 + sh * 0.56, sz, { metres: 1 }));
  const mag = new PlaneGeometry(sw - 0.05, sh - 0.05);
  mag.translate(su, wy, IZ1 + 0.078);
  L.netting.push(mag);
  L.metal.push(boxAt(N.x1 - N.x0 + 0.26, 0.026, 0.28, wx, N.y0 - 0.035, R.z1 + 0.10, { metres: 1 }));
  L.metal.push(boxAt(N.x1 - N.x0 + 0.26, 0.08, 0.16, wx, N.y0 - 0.07, R.z1 + 0.03, { metres: 1 }));
  // カーテンレール + 鴨居 inside, so the reveal is finished on the room side too
  L.white.push(boxAt(N.x1 - N.x0 - 0.10, 0.10, 0.10, wx, N.y1 + 0.06, IZ1 + 0.05, { metres: 1 }));

  // ------------------------------------------------ 3F バルコニー
  // 0.65 m of deck is not a place to stand and the colliders know it. It exists so
  // the 掃き出し窓 opens onto something rather than onto nothing, so the facade gets
  // a horizontal shadow line at the one window that matters, and so 301's light
  // lands on a wet waterproofing sheet instead of falling straight down the alley.
  const B = R.balcony;
  const bcx = (B.x0 + B.x1) / 2;
  const bw = B.x1 - B.x0;
  const bcz = (R.z1 + B.z1) / 2;
  L.plaster.push(boxAt(bw, 0.13, R.z1 - B.z1 + T + 0.06, bcx, B.y - 0.065, bcz - T / 2, { metres: 2.4 }));
  L.roof.push(boxAt(bw - 0.10, 0.018, R.z1 - B.z1 - 0.08, bcx, B.y + 0.009, bcz, { metres: 1.2 }));
  L.band.push(boxAt(bw + 0.06, 0.11, 0.05, bcx, B.y - 0.045, B.z1 + 0.02, { metres: 1 }));
  L.dark.push(cylinder(0.055, 0.055, 0.024, 12).translate(B.x1 - 0.30, B.y + 0.02, R.z1 - 0.24));
  const railY = B.y + B.rail;
  L.metal.push(boxAt(bw + 0.10, 0.055, 0.09, bcx, railY, B.z1 + 0.025, { metres: 1 }));
  L.metal.push(boxAt(bw, 0.04, 0.04, bcx, B.y + 0.54, B.z1 + 0.03, { metres: 1 }));
  for (const sx of [B.x0 + 0.02, B.x1 - 0.02]) {
    L.metal.push(boxAt(0.05, 0.05, R.z1 - B.z1 + 0.08, sx, railY, bcz, { metres: 1 }));
    L.metal.push(boxAt(0.045, 0.045, R.z1 - B.z1, sx, B.y + 0.54, bcz, { metres: 1 }));
    L.metal.push(boxAt(0.05, B.rail, 0.05, sx, B.y + B.rail / 2, B.z1 + 0.03, { metres: 1 }));
  }
  // 立杆 at 140 mm on the front, 210 mm on the returns: read the railing as one
  // welded unit and the spacing stops being a guess.
  for (let x = B.x0 + 0.16; x < B.x1 - 0.10; x += 0.14) {
    L.metal.push(boxAt(0.024, B.rail - 0.12, 0.024, x, B.y + (B.rail - 0.12) / 2 + 0.06, B.z1 + 0.03, { metres: 1 }));
  }
  for (const sx of [B.x0 + 0.06, B.x1 - 0.06]) {
    for (let z = B.z1 + 0.16; z < R.z1 - 0.10; z += 0.21) {
      L.metal.push(boxAt(0.024, B.rail - 0.12, 0.024, sx, B.y + (B.rail - 0.12) / 2 + 0.06, z, { metres: 1 }));
    }
  }
  // 竿掛け brackets, empty: it has been raining all night and nothing could dry.
  for (const x of [bcx - 1.10, bcx + 1.10]) {
    L.metal.push(boxAt(0.035, 0.03, 0.14, x, railY + 0.09, B.z1 - 0.02, { metres: 1 }));
  }

  // ------------------------------------------------ bands, 押さえ, roof
  const faces = [
    ['x', IX1, 1, z0, z1], ['x', IX0, -1, z0, z1],
    ['z', IZ0, -1, x0, x1], ['z', IZ1, 1, x0, x1],
  ];
  for (const y of [F[1], F[2]]) {
    for (const [axis, at, side, u0, u1] of faces) {
      const w = u1 - u0 + 0.02;
      const c = (u0 + u1) / 2;
      L.band.push(axis === 'x'
        ? boxAt(0.06, 0.16, w, at + side * (T / 2 + 0.02), y - 0.08, c, { metres: 1 })
        : boxAt(w, 0.16, 0.06, c, y - 0.08, at + side * (T / 2 + 0.02), { metres: 1 }));
    }
  }
  // Splash-up at the ground line: a real baseboard is dark, and the alley's wet
  // asphalt needs something to reflect that is not a flat grey sheet.
  for (const [axis, at, side, u0, u1] of faces) {
    const w = u1 - u0 + 0.04;
    const c = (u0 + u1) / 2;
    L.plinth.push(axis === 'x'
      ? boxAt(0.08, 0.44, w, at + side * (T / 2 + 0.03), 0.22, c, { metres: 2 })
      : boxAt(w, 0.44, 0.08, c, 0.22, at + side * (T / 2 + 0.03), { metres: 2 }));
  }
  L.plaster.push(boxAt(x1 - x0, 0.22, z1 - z0, (x0 + x1) / 2, R.roofY - 0.11, (z0 + z1) / 2, { metres: 1 }));
  L.band.push(boxAt(x1 - x0 - 0.34, 0.06, z1 - z0 - 0.34, (x0 + x1) / 2, R.roofY + 0.03, (z0 + z1) / 2, { metres: 1 }));
  // 点検口, 給湯器, 換気塔, アンテナ — the roof furniture that makes a 陸屋根 read
  L.white.push(boxAt(0.72, 0.24, 0.72, -14.20, R.roofY + 0.15, -16.10, { metres: 1 }));
  L.metal.push(boxAt(0.78, 0.05, 0.78, -14.20, R.roofY + 0.29, -16.10, { metres: 1 }));
  L.white.push(boxAt(0.54, 0.46, 0.38, -9.60, R.roofY + 0.26, -16.60, { metres: 1 }));
  L.metal.push(cylinder(0.16, 0.16, 0.92, 10).translate(-13.00, R.roofY + 0.52, -11.60));
  L.metal.push(cylinder(0.23, 0.23, 0.07, 10).translate(-13.00, R.roofY + 1.02, -11.60));
  for (const bx of [-10.40, -12.40]) {
    L.metal.push(boxAt(0.05, 0.92, 0.05, bx, R.roofY + 0.55, -13.90, { metres: 1 }));
    L.metal.push(boxAt(1.15, 0.05, 0.05, bx, R.roofY + 0.98, -13.90, { metres: 1 }));
    L.metal.push(boxAt(0.86, 0.04, 0.04, bx, R.roofY + 1.22, -13.90, { metres: 1 }));
    L.metal.push(boxAt(0.04, 0.30, 0.04, bx, R.roofY + 1.10, -13.90, { metres: 1 }));
  }
  for (const [axis, at, side, u0, u1] of faces) {
    const w = u1 - u0 + 0.18;
    const c = (u0 + u1) / 2;
    L.metal.push(axis === 'x'
      ? boxAt(0.32, 0.06, w, at + side * (T / 2), top + 0.03, c, { metres: 1 })
      : boxAt(w, 0.06, 0.32, c, top + 0.03, at + side * (T / 2), { metres: 1 }));
  }

  // ------------------------------------------------ 雨どい and 室外機
  const pipe = (x, z, h) => {
    L.metal.push(cylinder(0.058, 0.058, h, 8).translate(x, h / 2, z));
    L.metal.push(boxAt(0.20, 0.06, 0.20, x, h - 0.04, z, { metres: 1 }));
    L.metal.push(boxAt(0.16, 0.30, 0.16, x, 0.20, z, { metres: 1 }));
  };
  // 雨どい runs on the OUTSIDE of the 外壁. The wall panels grow outward from IX*, so
  // an offset measured inward from R.x0/R.x1 buries the pipe in 22 cm of plaster.
  pipe(x1 + 0.12, z0 + 0.28, top);
  pipe(x0 - 0.12, z1 - 0.32, top);
  // 室外機 on 2F 東壁. They hang OUTSIDE the finished face (IX1 + the bracket), fins
  // toward the 裏通, and the one over the 玄関 is the reason the old collider read as an
  // invisible pillar: it was a full 1F height band standing in the doorway. A bracket
  // unit has no walkable volume under it, so it gets no blocker at all.
  const OX = x1 + 0.20;
  for (const oz of [-13.55, -11.25]) {
    L.white.push(boxAt(0.32, 0.64, 0.82, OX, F[1] + 0.35, oz, { metres: 1 }));
    for (let i = 0; i < 7; i++) {
      L.metal.push(boxAt(0.02, 0.014, 0.74, OX + 0.17, F[1] + 0.13 + i * 0.063, oz, { metres: 1 }));
    }
    L.metal.push(cylinder(0.19, 0.19, 0.03, 16).rotateX(Math.PI / 2).translate(OX + 0.165, F[1] + 0.37, oz + 0.08));
    L.metal.push(boxAt(0.12, 0.06, 0.12, OX - 0.04, F[1] + 0.03, oz - 0.33, { metres: 1 }));
    L.metal.push(boxAt(0.12, 0.06, 0.12, OX - 0.04, F[1] + 0.03, oz + 0.33, { metres: 1 }));
  }

  // ------------------------------------------------ 境界塀 around the lot
  const yardWall = (axis, at, u0, u1) => {
    const w = u1 - u0;
    const c = (u0 + u1) / 2;
    const n = Math.max(1, Math.round(w / 1.7));
    L.plinth.push(axis === 'x'
      ? boxAt(0.20, 0.94, w, at, LOT.y + 0.47, c, { metres: 2 })
      : boxAt(w, 0.94, 0.20, c, LOT.y + 0.47, at, { metres: 2 }));
    L.metal.push(axis === 'x'
      ? boxAt(0.28, 0.05, w + 0.04, at, LOT.y + 0.965, c, { metres: 1 })
      : boxAt(w + 0.04, 0.05, 0.28, c, LOT.y + 0.965, at, { metres: 1 }));
    for (let i = 0; i <= n; i++) {
      const u = u0 + (w * i) / n;
      L.metal.push(axis === 'x'
        ? boxAt(0.06, 0.46, 0.06, at, LOT.y + 1.20, u, { metres: 1 })
        : boxAt(0.06, 0.46, 0.06, u, LOT.y + 1.20, at, { metres: 1 }));
    }
    for (const vy of [LOT.y + 1.40, LOT.y + 1.10]) {
      L.metal.push(axis === 'x'
        ? boxAt(0.035, 0.035, w, at, vy, c, { metres: 1 })
        : boxAt(w, 0.035, 0.035, c, vy, at, { metres: 1 }));
    }
  };
  yardWall('x', LOT.yard.x0, LOT.yard.z0, LOT.yard.z1);
  yardWall('z', LOT.yard.z0, LOT.yard.x0, LOT.yard.x1);
  yardWall('z', LOT.rear.z0, LOT.rear.x0, LOT.rear.x1 + 0.3);
  blockers.push({ x0: LOT.yard.x0 - 0.16, z0: LOT.yard.z0, x1: LOT.yard.x0 + 0.16, z1: LOT.yard.z1 });
  blockers.push({ x0: LOT.yard.x0, z0: LOT.yard.z0 - 0.16, x1: LOT.yard.x1, z1: LOT.yard.z0 + 0.16 });
  blockers.push({ x0: LOT.rear.x0, z0: LOT.rear.z0 - 0.16, x1: LOT.rear.x1 + 0.4, z1: LOT.rear.z0 + 0.16 });
  // 輪止め: physical wheel stops say 月極 as loudly as paint does, and they do not
  // have to be excluded from the reflection pass.
  for (const pz of [-15.40, -12.80]) {
    for (const px of [-15.10, -12.30]) {
      L.plinth.push(boxAt(0.17, 0.12, 0.58, px, LOT.y + 0.06, pz, { metres: 1 }));
      // A blocker with no y band is an INFINITE wall, and these are 12 cm kerbs. Left
      // unbounded they stood as invisible pillars on 1F: the pair at z -15.40 sat in
      // the middle of 階段 B and stopped the climb at x -12.80, the same way the 室外機
      // bracket blocked the 玄関. You step over a 輪止め, so it gets its real height.
      blockers.push({ x0: px - 0.16, z0: pz - 0.36, x1: px + 0.16, z1: pz + 0.36, y0: LOT.y - 0.10, y1: LOT.y + 0.24 });
    }
  }
}

// -------------------------------------------------------------- 1F / stairwell

function buildCore(L) {
  const ST = R.stair;
  const x0 = R.x0; const x1 = R.x1; const z0 = R.z0; const z1 = R.z1;
  // F[k] is the finished floor, so the structure hangs below it and the ceiling of
  // the storey below lands on that box's underside. F[k]+CH is where the walls stop.
  const ZONE = F[1] - F[0] - CH;   // 0.44 of slab, beams and floor build-up

  // ground slab, proud of the walls by 50 mm so the 押さえ reads as a footing
  L.plaster.push(boxAt(x1 - x0 + 0.10, 0.26, z1 - z0 + 0.10, (x0 + x1) / 2, F[0] - 0.13, (z0 + z1) / 2, { metres: 2 }));

  // upper plates, cut to exactly the walkable plan walk.js claims. Every face of
  // these is indoors, so they wear 共用部's own finish: as `plaster` they were the wet
  // exterior sheet, and a slab seen from below is the largest thing in a stairwell.
  for (let k = 1; k < 3; k++) {
    L.stucco.push(boxAt(IX1 - ST.xHi, ZONE, IZ1 - IZ0, (ST.xHi + IX1) / 2, F[k] - ZONE / 2, (IZ0 + IZ1) / 2, { metres: 1 }));
    L.ceil.push(boxAt(IX1 - ST.xHi, 0.03, IZ1 - IZ0, (ST.xHi + IX1) / 2, F[k] - ZONE - 0.015, (IZ0 + IZ1) / 2, { metres: 1 }));
    L.stucco.push(boxAt(ST.landW.x1 - ST.landW.x0, 0.22, ST.landW.z1 - ST.landW.z0,
      (ST.landW.x0 + ST.landW.x1) / 2, R.F[k - 1] + ST.risers * ST.rise - 0.11, (ST.landW.z0 + ST.landW.z1) / 2, { metres: 1 }));
  }
  // the top plate carries 301 across the full inner width, and no further north:
  // 301's own room starts at ST.landW.z1, so a plate reaching into bandB is a slab
  // hung over the 階段室 with nobody under it and a landing scraped against it.
  L.stucco.push(boxAt(IX1 - IX0, ZONE, IZ1 - ST.landW.z1, (IX0 + IX1) / 2,
    F[2] - ZONE / 2, (ST.landW.z1 + IZ1) / 2, { metres: 1 }));

  // ------------------------------------------------------- the shut flat
  // Two holes in the shell, and both are invisible until you look from the alley:
  // the west strip has no 2F/3F slab, so the 1F 階段室 opened into the sky, and the
  // south half of 2F is 201, which is never entered and so was never built — which
  // made it a void you can see the west 窓枠 through, with 301's floor plate as its
  // ceiling. A dark solid is exactly what a shut flat looks like from outside at
  // night, and it is one box instead of four rooms of furniture nobody will see.
  //
  // Both these plates STOP at the 踊り場's own edge, and that is not a detail. A
  // switch-back landing sits at half a storey, 1.43 m, so any floor slab carried over
  // the well puts its underside 2.42 - 1.43 = 0.99 m above someone standing there.
  // The west strip used to run the full depth and 301's plate ran north into bandB,
  // so both landings had a centimetre of clearance short of a crouching height — and
  // the walker has no overhead collider, so it walked straight into the concrete and
  // the camera ended up inside the plate. That is the black frame at every 转角.
  // A real 折り返し階段 keeps its shaft open from the 踊り場 up to the roof.
  for (let k = 1; k < 3; k++) {
    L.stucco.push(boxAt(ST.xLo - IX0, ZONE, IZ1 - ST.landW.z1, (IX0 + ST.xLo) / 2,
      F[k] - ZONE / 2, (ST.landW.z1 + IZ1) / 2, { metres: 1 }));
    L.ceil.push(boxAt(ST.xLo - IX0, 0.03, IZ1 - ST.landW.z1, (IX0 + ST.xLo) / 2,
      F[k] - ZONE - 0.015, (ST.landW.z1 + IZ1) / 2, { metres: 1 }));
  }
  L.closed.push(boxAt(IX1 - IX0 - 0.10, CH - 0.08, IZ1 - ST.landW.z1 - 0.06,
    (IX0 + IX1) / 2, F[1] + (CH - 0.08) / 2 + 0.02, (ST.landW.z1 + IZ1) / 2 - 0.03, { metres: 2 }));
  // 階段室の天井. Nothing closed the well before, so the two upper flights opened
  // straight at the roof deck's raw soffit and there was no surface to hang a fitting
  // on. This is the top of the shaft: a finished ceiling at the same 2.42 m the rooms
  // get, over the whole 3F north strip, and the west 窓 now looks into a stairwell
  // instead of into an attic.
  L.stucco.push(boxAt(IX1 - IX0, 0.20, ST.landW.z1 - IZ0, (IX0 + IX1) / 2,
    F[2] + CH + 0.10, (IZ0 + ST.landW.z1) / 2, { metres: 1 }));
  L.ceil.push(boxAt(IX1 - IX0, 0.03, ST.landW.z1 - IZ0, (IX0 + IX1) / 2,
    F[2] + CH - 0.015, (IZ0 + ST.landW.z1) / 2, { metres: 1 }));

  // corridor + landing finishes
  const cf = (rect, y) => L.corridor.push(
    boxAt(rect.x1 - rect.x0, 0.02, rect.z1 - rect.z0, (rect.x0 + rect.x1) / 2, y + 0.01, (rect.z0 + rect.z1) / 2, { metres: 1 }),
  );
  cf({ x0: IX0, x1: IX1, z0: IZ0, z1: IZ1 }, F[0]);
  cf(ST.landE, F[1]);
  cf(ST.landE, F[2]);
  cf(ST.landW, R.F[0] + ST.risers * ST.rise);
  cf(ST.landW, R.F[1] + ST.risers * ST.rise);

  // ------------------------------------------------ 共用部の灯器
  // The housings themselves. lights.js hangs an emitter at every one of these
  // anchors, and until now there were none: the corridor got brighter with nothing
  // in it to explain why, and the 踊り場 — where the eye always ends up on a stair —
  // had neither a light nor a ceiling nor a fitting, so it arrived black. Each
  // housing is drawn from the emitter's own width and height, so the bright thing
  // you see is exactly the size of the light that is actually falling on you.
  for (const lp of R.lamps) {
    if (lp.kind === 'ceil') {
      L.white.push(boxAt(lp.w + 0.07, 0.05, lp.h + 0.07, lp.x, lp.y - 0.025, lp.z, { metres: 1 }));
      L.warm.push(boxAt(lp.w, 0.045, lp.h, lp.x, lp.y - 0.072, lp.z, { metres: 1 }));
    } else {
      // 袖壁付けの蛍光灯: a resin-covered batten, mouth out into the well.
      L.white.push(boxAt(0.11, lp.h + 0.07, lp.w + 0.07, lp.x + 0.055, lp.y, lp.z, { metres: 1 }));
      L.warm.push(boxAt(0.035, lp.h, lp.w, lp.x + 0.122, lp.y, lp.z, { metres: 1 }));
      L.metal.push(boxAt(0.05, 0.05, lp.w * 0.5, lp.x - 0.02, lp.y + lp.h / 2 + 0.05, lp.z, { metres: 1 }));
    }
  }

  // ------------------------------------------------ 共用部の内装下地
  // The 外壁 is one panel with one material, so the face you meet from inside is the
  // same sheet the street meets — and that sheet is the wet mirror shader. Every
  // sightline that ends on an exterior wall inside this building therefore ended on a
  // near-black panel, which is the other half of 「转角是黑的」: the 踊り場 has three
  // walls of it, the 廊下 has one, and the 3F 廊下 had none at all because these
  // liners were authored storey by storey and only 1F and 2F ever got written.
  //
  // So the shared parts get ONE dry liner, carried from the 1F floor to the top of
  // the walls, mitred around every opening — not three partial ones that leave the
  // third floor wearing raw concrete.
  const linerH = CH;
  const SH0 = F[0];
  const SH1 = F[2] + CH;
  wallRects(L.stucco, { axis: 'x', at: IX1 - 0.023, side: -1, u0: IZ0, u1: IZ1, v0: SH0, v1: SH1, holes: [
    { u0: R.door.z0 - 0.02, u1: R.door.z1 + 0.02, v0: F[0], v1: F[0] + R.door.h + 0.06 },
    { u0: -16.70, u1: -15.60, v0: 1.22, v1: 2.38 },
    { u0: -14.20, u1: -12.90, v0: F[1] + 1.02, v1: F[1] + 2.18 },
    { u0: -11.90, u1: -10.60, v0: F[1] + 1.02, v1: F[1] + 2.18 },
  ], th: 0.02, metres: 1 });
  wallRects(L.stucco, { axis: 'z', at: IZ0 + 0.023, side: 1, u0: IX0, u1: IX1, v0: SH0, v1: SH1, holes: [
    { u0: -13.90, u1: -12.70, v0: F[1] + 1.02, v1: F[1] + 2.18 },
    { u0: -13.90, u1: -12.70, v0: F[2] + 1.02, v1: F[2] + 2.18 },
  ], th: 0.02, metres: 1 });
  wallRects(L.stucco, { axis: 'x', at: IX0 + 0.023, side: 1, u0: IZ0, u1: ST.landW.z1, v0: SH0, v1: SH1, holes: [
    { u0: -16.20, u1: -15.10, v0: 1.22, v1: 2.38 },
  ], th: 0.02, metres: 1 });
  // The well's fourth face. The three above got lined and this one never did, so
  // every sightline south from a flight or a 踊り場 ended on 201's sealed volume —
  // one box of `#23262b`, the least reflective thing in the building, and half of
  // 「转角是黑的」 still. It is a 戸境壁 in reality, and a 階段室 lines that too.
  wallRects(L.stucco, { axis: 'z', at: ST.bandB.z1 - 0.023, side: -1, u0: IX0, u1: ST.xHi, v0: SH0, v1: SH1, holes: [], th: 0.02, metres: 1 });
  // South of the stair well the 1F 前室 is somebody's entrance hall, not a shaft, so
  // it keeps 壁纸; the 2F 廊下 cheek between the flights and the hall is the same.
  wallRects(L.wallCover, { axis: 'x', at: IX0, side: 1, u0: ST.landW.z1, u1: IZ1, v0: F[0], v1: F[0] + linerH, holes: [
    { u0: -14.60, u1: -13.40, v0: 1.22, v1: 2.38 },
  ], th: 0.02 });
  wallRects(L.wallCover, { axis: 'z', at: IZ1, side: -1, u0: IX0, u1: IX1, v0: F[0], v1: F[0] + linerH, holes: [
    { u0: -14.60, u1: -13.40, v0: 1.22, v1: 2.38 },
  ], th: 0.02 });
  L.wallCover.push(boxAt(ST.landE.x1 - ST.xHi, linerH, 0.02, (ST.xHi + ST.landE.x1) / 2, F[1] + linerH / 2, ST.bandB.z1, { metres: 1 }));

  // ------------------------------------------------ flights
  const rise = ST.rise;
  const tread = ST.tread;
  const zrA = (ST.bandA.z0 + ST.bandA.z1) / 2;
  const zrB = (ST.bandB.z0 + ST.bandB.z1) / 2;
  for (let k = 0; k < 2; k++) {
    const base = F[k];
    const mid = F[k] + ST.risers * rise;
    // Solid RC steps. Each tread is a block, but only as deep as a real flight is:
    // a 鉄筋コンクリート階段 is a sloped 躯体 of ~300 mm carrying the treads,
    // not a wedge filled all the way down to the storey line. Cladding the tops in the
    // same corridor tile and adding a steel 山形 rail is what sells it, and the block
    // itself is 共用部 concrete, not the wet 外壁: from a landing the riser faces are
    // half the frame, and as `plaster` they came back near black.
    //
    // Filling it down was the reason every 转角 was un-walkable. The 2F→3F flights sit
    // in the same plan strips as the 1F→2F ones, so a filled 2F→3F step hung its
    // underside at F[1] = 3.06 m — exactly over the top tread of the 1F→2F flight
    // below, which is at 1.63 m. That is 1.43 m of clearance for a 1.80 m walker, and
    // on flight B it is worse: the 1F→2F flight's last tread arrives at 3.06 m, the
    // very height the 2F→3F flight's mass starts at, so the top two steps had
    // 0.29 m. The walker has no overhead collider, so it walked straight into the
    // concrete and the frame went black — 「拐角过去的时候视角都是黑的」.
    //
    // Cutting the 躯体 back to 389 mm under each nosing makes the underside of an upper
    // flight a constant 2.47 m above the flight it covers, at every step, and gives the
    // 踊り場 the one surface that says 階段: the inclined concrete soffit.
    //
    // The ground flights stay filled down to F[0], and that is not laziness. Their
    // underside is what fences off the 1F 階段室 floor from being walked into; hollow
    // them and you can stroll under flight B and stop with your head in the third step.
    const TB = 0.30 + rise * 0.5;
    const step = (x, top, z, filled) => {
      const bot = filled ? base : Math.max(base, top - TB);
      L.stucco.push(boxAt(tread, top - bot, ST.width, x + tread / 2, (top + bot) / 2, z, { metres: 1 }));
      L.corridor.push(boxAt(tread + 0.012, 0.022, ST.width + 0.012, x + tread / 2, top + 0.011, z, { metres: 1 }));
    };
    for (let i = 1; i <= ST.risers; i++) {
      step(ST.xHi - i * tread, base + i * rise, zrA, k === 0);
      step(ST.xLo + (i - 1) * tread, mid + i * rise, zrB, k === 0);
    }
    // 壁手すり, on the two edges that are against a wall: the 戸境壁 south of flight B
    // and the same line south of the 踊り場. A balustrade needs an edge to stand on,
    // and a flight between two walls has none — what it has is one bar on brackets at
    // 850 mm above the nosing line, which is the detail every real 階段 carries and
    // the one that finally gives the well a diagonal to read.
    //
    // The rails that used to stand here were drawn on the spine centre line, inside
    // the wall, so they were both invisible and guarding nothing.
    const wrail = (z, xr0, y0, xr1, y1) => {
      const len = Math.hypot(xr1 - xr0, y1 - y0);
      const ang = -Math.atan2(y1 - y0, xr1 - xr0);
      const g = box(len, 0.048, 0.048, { metres: 1 });
      g.rotateZ(ang);
      g.translate((xr0 + xr1) / 2, (y0 + y1) / 2 + 0.85, z);
      L.rail.push(g);
      const n = Math.max(2, Math.round(len / 0.85));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        L.rail.push(boxAt(0.038, 0.038, 0.13, xr0 + (xr1 - xr0) * t,
          y0 + (y1 - y0) * t + 0.85, z + 0.065, { metres: 1 }));
      }
    };
    wrail(ST.bandB.z1 - 0.06, ST.xLo, mid + rise, ST.xHi, mid + ST.risers * rise);
    wrail(ST.landW.z1 - 0.06, ST.landW.x0 + 0.06, mid, ST.landW.x1, mid);
  }
  // 袖壁 between the two flights, so the plan does not read as one long ramp.
  //
  // It used to be written once per storey, `CH + 0.20` tall standing on each floor
  // line, which left two horizontal slots in the shaft: a 240 mm one at 2F and, far
  // worse, everything above 5.68 m — the top 2.7 m of the well had no spine at all.
  // A real 鉄筋コンクリート階段 has the same wall from the ground slab to the underside
  // of the top ceiling, because that wall is what the flights bear on. It is one box
  // now, and it is the surface the 踊り場 light finally lands on.
  L.stucco.push(boxAt(ST.xHi - ST.xLo, F[2] + CH - F[0], 0.14, (ST.xLo + ST.xHi) / 2,
    (F[0] + F[2] + CH) / 2, (ST.bandA.z1 + ST.bandB.z0) / 2, { metres: 1 }));
  // The spine's own coping, so the wall reads as built rather than as a texture
  // stretched up a shaft, and so the 2F slot that used to catch light has a line.
  for (const cy of [F[1], F[2] + CH]) {
    L.white.push(boxAt(ST.xHi - ST.xLo + 0.04, 0.04, 0.20, (ST.xLo + ST.xHi) / 2, cy,
      (ST.bandA.z1 + ST.bandB.z0) / 2, { metres: 1 }));
  }
  // The top landing's west edge is the one opening in 3F's envelope: both flights
  // arrive at that line from below, so the plan has to stay open there. But from F[2]
  // the same line looks 5.5 m straight down onto flight A', and a landing has no
  // kerb, so walking west from the 301 door used to simply leave the building.
  {
    const xr = ST.xHi + 0.05;
    const z0 = ST.landW.z0;
    const z1 = ST.bandB.z0 + 0.02;
    const len = z1 - z0;
    // 笠木 first, a 60 mm square grip a full metre above the landing, because this is
    // the one edge in the well where the fall is 5.5 m and the arriving eye travels
    // straight along it. The wide white plank it used to be wore the bottom third of
    // every frame from 301's door and read as a shelf, not a rail.
    L.rail.push(boxAt(0.06, 0.06, len + 0.10, xr, F[2] + 1.00, (z0 + z1) / 2, { metres: 1 }));
    L.rail.push(boxAt(0.04, 0.04, len, xr, F[2] + 0.55, (z0 + z1) / 2, { metres: 1 }));
    for (const t of [0, 0.5, 1]) {
      L.rail.push(boxAt(0.05, 1.03, 0.05, xr, F[2] + 0.515, z0 + len * t, { metres: 1 }));
    }
  }

  // ------------------------------------------------ 階段室の仕上げ
  // The one interior in this building that had no finish at all. Its walls were the
  // bare 外壁 panel — see 共用部の内装下地 above, where the shaft's three faces now
  // get the same dry liner the rest of the shared parts do, mitred around the
  // 型ガラス — so the light that leaves the fixtures finally has a surface to land on
  // instead of a mirror pointed at a street nine metres below it.
  // ------------------------------------------------ the entrance itself
  // A 前室 with a 庇 and one step, because 0.10 → 0.20 is exactly the height of the
  // thing people most often clip when walking a scene like this.
  const dx0 = R.door.z0; const dx1 = R.door.z1;
  const dz = (dx0 + dx1) / 2;
  L.plaster.push(boxAt(0.44, 0.10, dx1 - dx0 + 0.30, x1 + 0.16, F[0] - 0.05, dz, { metres: 1 }));
  L.plinth.push(boxAt(0.60, 0.06, dx1 - dx0 + 0.60, x1 + 0.24, F[0] - 0.13, dz, { metres: 1 }));
  // 庇: concrete slab with a steel 受け, casting the door mat into shade. The liner
  // and the struts have to actually touch the soffit — a 3 cm plate left hanging
  // 15 cm below a slab is a floating egg-crate once the 型ガラス normal map gets on
  // it, which is exactly what every door-height frame showed.
  L.plaster.push(boxAt(1.10, 0.10, dx1 - dx0 + 0.86, x1 + 0.46, F[0] + R.door.h + 0.24, dz, { metres: 1 }));
  L.dark.push(boxAt(1.02, 0.028, dx1 - dx0 + 0.78, x1 + 0.48, F[0] + R.door.h + 0.176, dz, { metres: 1 }));
  for (const sz of [dx0 + 0.10, dx1 - 0.10]) {
    L.metal.push(boxAt(0.70, 0.05, 0.05, x1 + 0.30, F[0] + R.door.h + 0.165, sz, { metres: 1 }));
    L.metal.push(boxAt(0.05, 0.42, 0.05, x1 + 0.03, F[0] + R.door.h - 0.10, sz, { metres: 1 }));
  }
  L.dark.push(boxAt(0.06, 0.03, dx1 - dx0 - 0.10, x1 + 0.02, F[0] - 0.02, dz, { metres: 1 }));
  // インターホン + 表札 + 灯り next to the door on the east face
  L.metal.push(boxAt(0.05, 0.20, 0.14, x1 - 0.005, 1.28, dx1 + 0.26, { metres: 1 }));
  // Both face the alley on the +X side of the building; -PI/2 turned their
  // normals into the wall, where single-sided materials culled them entirely.
  L.screen.push(new PlaneGeometry(0.11, 0.15).rotateY(Math.PI / 2).translate(x1 + 0.026, 1.28, dx1 + 0.26));
  L.plate.push(new PlaneGeometry(0.30, 0.15).rotateY(Math.PI / 2).translate(x1 + 0.026, 1.66, dx1 + 0.30));
  // 玄関灯: a caged downlight bolted to the underside of the 庇, not a lantern on the
  // wall. It has to sit exactly where the SpotLight in lights.js is aimed from, because
  // a visible fixture with no light in it is worse than no fixture, and a light with no
  // fixture behind it is the floating blob every earlier door frame had.
  L.metal.push(boxAt(0.22, 0.055, 0.22, x1 + 0.60, F[0] + R.door.h + 0.1345, dz, { metres: 1 }));
  L.dark.push(boxAt(0.28, 0.018, 0.28, x1 + 0.60, F[0] + R.door.h + 0.097, dz, { metres: 1 }));
  L.warm.push(boxAt(0.15, 0.012, 0.15, x1 + 0.60, F[0] + R.door.h + 0.076, dz, { metres: 1 }));
  // 防犯灯: the only lamp in the 1.40 m 裏通, on a bracket cantilevered off the 袖壁
  // over the 自転車置場. It is what makes the 外壁 legible at all — the concrete is
  // otherwise in the shop's shadow from floor level to 笠木 — so it gets a housing
  // you can see and a cool LED face that rims the alley wall, not a floating bulb.
  L.metal.push(boxAt(0.05, 0.05, 0.54, x1 + 0.27, 3.06, -13.10, { metres: 1 }));
  L.metal.push(boxAt(0.22, 0.11, 0.15, x1 + 0.52, 3.00, -13.10, { metres: 1 }));
  L.glow.push(boxAt(0.18, 0.028, 0.11, x1 + 0.52, 2.94, -13.10, { metres: 1 }));

  // mailboxes, notice board and the corridor's small kit, all on the stair 袖壁
  const wallZ = IZ0;
  L.metal.push(boxAt(1.62, 0.60, 0.26, -10.20, 1.02, wallZ + 0.16, { metres: 1 }));
  L.mailbox.push(new PlaneGeometry(1.52, 0.50).translate(-10.20, 1.05, wallZ + 0.30));
  L.metal.push(boxAt(1.66, 0.05, 0.30, -10.20, 0.70, wallZ + 0.17, { metres: 1 }));
  L.notice.push(new PlaneGeometry(0.60, 0.80).rotateY(Math.PI).translate(-11.05, 1.55, IZ1 - 0.03));
  L.metal.push(boxAt(0.66, 0.86, 0.03, -11.05, 1.55, IZ1 - 0.05, { metres: 1 }));
  // 傘立て: a rainy night outside, and the only place in the scene where the weather
  // is admitted indoors.
  L.plastic.push(boxAt(0.42, 0.40, 0.26, -8.95, F[0] + 0.20, -10.75, { metres: 1 }));
  L.dark.push(boxAt(0.36, 0.03, 0.20, -8.95, F[0] + 0.41, -10.75, { metres: 1 }));
  // 消火器 + 誘導灯
  L.accent.push(cylinder(0.075, 0.075, 0.40, 12).translate(-8.90, F[0] + 0.22, -14.30));
  L.metal.push(boxAt(0.10, 0.04, 0.10, -8.90, F[0] + 0.44, -14.30, { metres: 1 }));
  L.ceil.push(boxAt(0.16, 0.10, 0.34, -9.90, F[0] + CH - 0.10, -14.60, { metres: 1 }));
  // 201's door on the 2F landing, sealed: the flat says the other units exist
  const d2 = { x0: -10.60, x1: -9.60 };
  L.white.push(boxAt(d2.x1 - d2.x0 + 0.10, 0.06, 0.12, (d2.x0 + d2.x1) / 2, F[1] + 2.12, IZ1 - 0.06, { metres: 1 }));
  for (const sx of [d2.x0 - 0.03, d2.x1 + 0.03]) {
    L.white.push(boxAt(0.06, 2.16, 0.12, sx, F[1] + 1.08, IZ1 - 0.06, { metres: 1 }));
  }
  L.furniture.push(boxAt(d2.x1 - d2.x0, 2.10, 0.05, (d2.x0 + d2.x1) / 2, F[1] + 1.05, IZ1 - 0.09, { metres: 1 }));
  L.metal.push(boxAt(0.03, 0.16, 0.05, d2.x1 - 0.12, F[1] + 1.05, IZ1 - 0.13, { metres: 1 }));
  L.plate.push(new PlaneGeometry(0.26, 0.13).rotateY(Math.PI).translate(d2.x0 - 0.20, F[1] + 1.62, IZ1 - 0.02));
  // the 301 door frame on 3F, minus the leaf (which is its own object)
  const rd = R.roomDoor;
  L.white.push(boxAt(rd.x1 - rd.x0 + 0.10, 0.07, 0.14, (rd.x0 + rd.x1) / 2, F[2] + 2.10, rd.z - 0.06, { metres: 1 }));
  for (const sx of [rd.x0 - 0.03, rd.x1 + 0.03]) {
    L.white.push(boxAt(0.07, 2.14, 0.14, sx, F[2] + 1.07, rd.z - 0.06, { metres: 1 }));
  }
  // 下駄箱 for the corridor's wet shoes, and 2 bicycles sleeping under the stair
  L.furniture.push(boxAt(0.92, 0.94, 0.34, -11.70, F[0] + 0.47, -17.02, { metres: 1 }));
  L.linen.push(boxAt(0.90, 0.03, 0.20, -11.70, F[0] + 0.98, -16.96, { metres: 1 }));
}

// ---------------------------------------------------------------- 301
// The flat. Authored in the room's own frame, one box at a time. What separates a
// set from a home is that the home has stuff on the floor, a wet coat by the door
// and a mug with a ring in it, so the layout below is written as a life rather than
// as furniture catalogue rows: bed in the north-west corner, kitchen down the east
// wall, the desk parked in front of the window because that is where the light is.
function buildRoom(L, blockers) {
  const H = RU / 2;                 // 3.28 half-width
  const D = RV / 2;                 // 2.14 half-depth
  const W = R.win;
  const wu0 = W.x0 - RC.x;          // the 掃き出し窓 in local terms
  const wu1 = W.x1 - RC.x;
  const wy0 = W.y0 - F[2];
  const wy1 = W.y1 - F[2];
  const rd = R.roomDoor;
  const du0 = rd.x0 - RC.x;         // 1.30
  const du1 = rd.x1 - RC.x;         // 2.30

  // A box from one local corner to the opposite one. Centre plus size is how
  // half-board errors accumulate in a 4.28 m deep room.
  const fb = (b, u0, v0, y0, u1, v1, y1, metres = 1) => L[b].push(boxAt(
    Math.abs(u1 - u0), Math.abs(y1 - y0), Math.abs(v1 - v0),
    lu((u0 + u1) / 2), F[2] + (y0 + y1) / 2, lv((v0 + v1) / 2), { metres },
  ));
  // The same, tipped about its own centre: cushions, a chair shoved out square.
  const ft = (b, u0, v0, y0, u1, v1, y1, rx = 0, ry = 0, rz = 0, metres = 1) => {
    const g = box(Math.abs(u1 - u0), Math.abs(y1 - y0), Math.abs(v1 - v0), { metres });
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(lu((u0 + u1) / 2), F[2] + (y0 + y1) / 2, lv((v0 + v1) / 2));
    L[b].push(g);
  };
  const fc = (b, u, v, yc, rt, rb, h, seg = 14, rx = 0, ry = 0) => {
    const g = cylinder(rt, rb, h, seg);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    g.translate(lu(u), F[2] + yc, lv(v));
    L[b].push(g);
  };
  // A cylinder between two 部屋 points, which is the only tidy way to draw anything
  // that leans. Objects parked against a wall — the 掃除機, a broom, a folded 傘 — are
  // never axis-aligned, and hand-solving the Euler order for each one is how the
  // vacuum ended up as an orange traffic cone.
  const fv = (b, p0, p1, r0, r1, seg = 12) => {
    const a = new Vector3(lu(p0[0]), F[2] + p0[2], lv(p0[1]));
    const c = new Vector3(lu(p1[0]), F[2] + p1[2], lv(p1[1]));
    const d = c.clone().sub(a);
    const len = d.length();
    const g = cylinder(r1, r0, len, seg);
    g.applyMatrix4(new Matrix4().makeRotationFromQuaternion(
      new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.normalize())));
    g.translate((a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2);
    L[b].push(g);
    return [a, c];
  };
  // Printed panel flat against one of the four liners. `cu` is the coordinate along
  // the wall it lands on, so it means x on N/S and z on E/W.
  const fp = (b, face, cu, cy, w, h) => {
    const g = new PlaneGeometry(w, h);
    if (face === 'N') g.translate(lu(cu), F[2] + cy, lv(-D + 0.012));
    else if (face === 'S') { g.rotateY(Math.PI); g.translate(lu(cu), F[2] + cy, lv(D - 0.012)); }
    else if (face === 'W') { g.rotateY(Math.PI / 2); g.translate(lu(-H + 0.012), F[2] + cy, lv(cu)); }
    else { g.rotateY(-Math.PI / 2); g.translate(lu(H - 0.012), F[2] + cy, lv(cu)); }
    L[b].push(g);
  };
  const blk = (u0, v0, u1, v1, y0 = 0, y1 = 2.2) => blockers.push({
    x0: lu(Math.min(u0, u1)), z0: lv(Math.min(v0, v1)),
    x1: lu(Math.max(u0, u1)), z1: lv(Math.max(v0, v1)),
    y0: F[2] + y0, y1: F[2] + y1, tag: 'home',
  });
  const rnd = mulberry(1971);

  // ---------------------------------------------------------------- shell
  // Liners, not repainted structure: 20 mm of 塩ビクロス between the eye and a
  // 220 mm concrete wall is what makes an apartment feel soft-sided, and it gives
  // the metric UVs something to tile on.
  fb('floorWood', -H, -D, 0, H, D, 0.022);
  fb('ceil', -H, -D, CH - 0.02, H, D, CH);
  const liner = (axis, at, side, u0, u1, holes) => wallRects(L.wallCover, {
    axis, at, side, u0, u1, v0: F[2], v1: F[2] + CH, holes, th: 0.02, metres: 2.2,
  });
  liner('z', lv(-D), -1, lu(-H), lu(H), [
    { u0: lu(du0), u1: lu(du1), v0: F[2], v1: F[2] + 2.10 },
  ]);
  liner('z', lv(D), 1, lu(-H), lu(H), [
    { u0: lu(wu0), u1: lu(wu1), v0: F[2] + wy0, v1: F[2] + wy1 },
  ]);
  liner('x', lu(-H), -1, lv(-D), lv(D), [
    { u0: lv(-0.44), u1: lv(0.46), v0: F[2] + 1.00, v1: F[2] + 1.80 },
  ]);
  liner('x', lu(H), 1, lv(-D), lv(D), []);

  // 三和土 at the door, flush, with an 上がり框 strip so the change of material has
  // a shadow line. Nothing is stepped up: the walker's plate is the structural slab.
  const G = R.genkan;
  const gu0 = G.x0 - RC.x;
  const gu1 = G.x1 - RC.x;
  const gv1 = G.z1 - RC.z;
  fb('corridor', gu0, -D, 0.022, gu1, gv1, 0.028);
  fb('laminate', gu0 - 0.02, gv1 - 0.04, 0.022, gu1 + 0.02, gv1, 0.036);

  // 建具: the door 額, the window 額, and the small hardware every flat has.
  for (const [u, v, w, h, d] of [
    [(du0 + du1) / 2, -D - 0.01, du1 - du0 + 0.12, 0.06, 0.10],
    [du0 - 0.03, -D - 0.01, 0.06, 2.16, 0.10],
    [du1 + 0.03, -D - 0.01, 0.06, 2.16, 0.10],
  ]) fb('white', u - w / 2, v - d / 2, 0, u + w / 2, v + d / 2, h);
  const jamb = 0.05;
  fb('white', wu0 - jamb, D - 0.10, wy0 - 0.05, wu1 + jamb, D - 0.02, wy0)   ;
  fb('white', wu0 - jamb, D - 0.10, wy1, wu1 + jamb, D - 0.02, wy1 + 0.05);
  for (const u of [wu0 - jamb / 2, wu1 + jamb / 2]) {
    fb('white', u - jamb / 2, D - 0.10, wy0 - 0.05, u + jamb / 2, D - 0.02, wy1 + 0.05);
  }
  // 窓台 wide enough to keep things on, which they always do.
  fb('white', wu0 - 0.05, D - 0.16, wy0 - 0.05, wu1 + 0.05, D - 0.02, wy0);
  // 換気口 over the kitchen, and a 点検口 that goes nowhere but is always there.
  L.dark.push(new PlaneGeometry(0.18, 0.10).rotateY(-Math.PI / 2)
    .translate(lu(H - 0.014), F[2] + 2.20, lv(-1.30)));
  fb('ceil', 1.90, -1.90, CH - 0.024, 2.50, -1.36, CH - 0.02);
  // 天井灯: a 42 cm round diffuser, flush against the liner. The RectAreaLight in
  // lights.js is what lights the room; this is only the part you are allowed to look
  // at, so it gets an emissive face rather than a bulb.
  fc('white', 0.60, 0.20, CH - 0.055, 0.235, 0.215, 0.075, 24);
  fc('warm', 0.60, 0.20, CH - 0.098, 0.20, 0.20, 0.010, 24);

  for (const [u, v, y] of [[du0 - 0.24, -D + 0.06, 1.20], [-H + 0.06, 1.30, 1.20], [2.30, D - 0.06, 1.15]]) {
    fb('white', u - 0.04, v - 0.06, y, u + 0.04, v + 0.06, y + 0.07);
  }

  // ---------------------------------------------------------------- kitchenette
  const kU0 = H - 0.62;
  fb('white', kU0, -1.74, 0.06, H, 0.46, 0.85);
  fb('laminate', kU0 - 0.03, -1.78, 0.85, H + 0.02, 0.50, 0.885);
  for (const v of [-1.30, -0.30, 0.20]) fb('dark', kU0 + 0.02, v - 0.42, 0.10, kU0 + 0.04, v + 0.42, 0.80);
  // 流し: a basin cut into the top, and a 水栓 that actually points at it.
  fb('steel', kU0 + 0.06, -0.28, 0.80, H - 0.04, 0.26, 0.852);
  L.dark.push(boxAt(0.02, 0.30, 0.44, lu(kU0 + 0.07), F[2] + 0.795, lv(-0.01), { metres: 1 }));
  fc('steel', H - 0.10, -0.30, 0.85 + 0.15, 0.018, 0.022, 0.30, 10);
  L.steel.push(tube([[lu(H - 0.10), F[2] + 1.14, lv(-0.30)],
    [lu(H - 0.16), F[2] + 1.17, lv(-0.22)],
    [lu(H - 0.17), F[2] + 1.06, lv(-0.10)]], 0.013, 10, 6));
  // 2口 IH + レンジフード, the hood under the cabinets rather than through them.
  for (const v of [-1.44, -1.06]) fc('dark', H - 0.30, v, 0.887, 0.10, 0.10, 0.008, 18);
  fb('steel', kU0 - 0.02, -1.62, 1.50, H + 0.02, -0.86, 1.70);
  fc('steel', H - 0.30, -1.24, 1.84, 0.075, 0.075, 0.28, 12);
  fb('furniture', kU0 - 0.04, -1.74, 1.98, H + 0.02, 0.10, 2.38);
  for (const v of [-1.32, -0.88, -0.44, 0.00]) {
    fb('paleWood', kU0 - 0.06, v - 0.20, 2.00, kU0 - 0.03, v + 0.20, 2.36);
  }
  // 水切り, a kettle mid-boil, a 洗剤 bottle, and the towel that is always damp.
  fb('metal', H - 0.20, 0.14, 0.885, H - 0.04, 0.44, 1.02);
  fc('white', H - 0.30, -0.62, 0.965, 0.075, 0.08, 0.16, 14);
  L.plastic.push(cylinder(0.012, 0.012, 0.10, 8).rotateZ(1.57)
    .translate(lu(H - 0.16), F[2] + 1.00, lv(-0.62)));
  fc('white', H - 0.24, 0.02, 0.955, 0.045, 0.05, 0.14, 12);
  fb('linen', H - 0.10, 0.30, 0.60, H - 0.06, 0.44, 0.88);
  // 冷蔵庫, 2-door, with the usual post on the door.
  fb('white', kU0, 0.56, 0.02, H, 1.16, 1.33);
  fb('steel', kU0 - 0.01, 0.58, 0.86, kU0 + 0.01, 1.14, 0.90);
  for (const [ya, yb] of [[1.00, 1.16], [0.46, 0.68]]) {
    fb('steel', kU0 - 0.03, 0.72, ya, kU0 + 0.01, 0.76, yb);
  }
  L.paper.push(new PlaneGeometry(0.11, 0.14).rotateY(-Math.PI / 2)
    .translate(lu(kU0 - 0.02), F[2] + 1.18, lv(0.96)));
  L.accent.push(new PlaneGeometry(0.07, 0.07).rotateY(-Math.PI / 2)
    .translate(lu(kU0 - 0.02), F[2] + 0.98, lv(1.02)));
  // ランドリーバスケット, half full.
  fc('linen', H - 0.32, 1.54, 0.24, 0.21, 0.19, 0.46, 16);
  fb('sofaCloth', H - 0.46, 1.42, 0.36, H - 0.18, 1.66, 0.50);
  blk(kU0 - 0.02, -1.78, H + 0.02, 1.70, 0, 1.4);

  // ---------------------------------------------------------------- bed
  fb('paleWood', -H + 0.06, -2.02, 0.10, -1.23, -0.82, 0.30);
  for (const [u, v] of [[-H + 0.10, -1.98], [-H + 0.10, -0.86], [-1.27, -1.98], [-1.27, -0.86]]) {
    fb('paleWood', u - 0.04, v - 0.04, 0, u + 0.04, v + 0.04, 0.12);
  }
  ft('linen', -H, -2.02, 0.28, -H + 0.05, -0.82, 1.02, 0, 0, 0.02);
  fb('white', -H + 0.04, -1.98, 0.30, -1.27, -0.86, 0.50);
  // The duvet is two boxes: one laid flat, one turned back over itself at the foot,
  // which is the only way a made bed stops looking made.
  ft('linen', -3.05, -1.96, 0.46, -1.30, -0.88, 0.64, 0, 0.012, 0);
  ft('denim', -1.68, -1.94, 0.50, -1.26, -0.90, 0.70, 0, 0.05, 0.30);
  ft('linen', -3.18, -1.92, 0.50, -2.82, -1.50, 0.64, 0, 0, 0.10);
  ft('linen', -3.16, -1.44, 0.50, -2.80, -1.02, 0.63, 0, -0.03, 0.13);
  ft('accent', -2.30, -0.80, 0.50, -1.30, -0.62, 0.66, 0, 0.06, 0);
  blk(-H, -2.06, -1.20, -0.78, 0, 1.1);
  // 枕元: a nightstand with tonight's book face-down on it.
  fb('furniture', -H, -0.72, 0.10, -2.80, -0.30, 0.52);
  for (const [u, v] of [[-H + 0.03, -0.69], [-2.83, -0.69], [-H + 0.03, -0.33], [-2.83, -0.33]]) {
    fb('dark', u - 0.02, v - 0.02, 0, u + 0.02, v + 0.02, 0.10);
  }
  ft('paper', -3.20, -0.62, 0.52, -2.94, -0.40, 0.55, 0, 0.24, 0);
  ft('paper', -3.18, -0.60, 0.55, -2.92, -0.38, 0.575, 0, 0.19, 0);
  fc('glass', -3.02, -0.44, 0.585, 0.032, 0.028, 0.075, 12);
  fb('dark', -2.90, -0.52, 0.545, -2.84, -0.44, 0.565);
  blk(-H, -0.74, -2.78, -0.28, 0, 0.6);
  // Under the bed, because everyone has that.
  fb('plastic', -2.90, -1.90, 0.06, -1.60, -1.50, 0.22);
  L.linen.push(new PlaneGeometry(0.10, 0.16).rotateY(Math.PI / 2)
    .translate(lu(-2.90), F[2] + 0.12, lv(-1.70)));

  // ---------------------------------------------------------------- storage wall
  fb('furniture', -1.15, -D, 0, 0.55, -1.52, 2.24);
  fb('paleWood', -1.14, -D - 0.02, 0.04, -0.42, -D, 2.20);
  fb('paleWood', -0.40, -D - 0.02, 0.04, 0.32, -D, 2.20);
  fb('mirror', 0.34, -D - 0.02, 0.20, 0.54, -D, 2.00);
  for (const u of [-0.42, -1.14, 0.32]) {
    fb('dark', u - 0.012, -D - 0.045, 1.06, u + 0.012, -D - 0.02, 1.22);
  }
  blk(-1.18, -D, 0.56, -1.50, 0, 2.24);
  // 下駄箱 with its tilt-out fronts, and the shoes it could not keep up with.
  fb('white', 0.62, -D, 0, 1.06, -1.68, 1.05);
  for (const y of [0.30, 0.66, 1.00]) {
    fb('paleWood', 0.63, -D - 0.025, y - 0.30, 1.05, -D, y);
  }
  blk(0.60, -D, 1.08, -1.66, 0, 1.05);
  // 傘, folded, on top of the box — the stand is downstairs, and the long one is
  // still dripping in the 軒下 by the shop.
  fc('plastic', 0.74, -1.88, 1.085, 0.028, 0.03, 0.30, 10, 1.52);
  fc('dark', 0.74, -1.70, 1.085, 0.016, 0.016, 0.07, 8, 1.52);
  fb('paper', 0.92, -D + 0.02, 1.06, 1.04, -D + 0.12, 1.095);
  // The shoes stay out, on the landing, exactly as they would in a real コーポ:
  // nothing in the room survives the door's swing arc, and nothing should.
  for (const [sx, ry] of [[-10.92, 0.08], [-10.62, -0.12], [-10.34, 0.03]]) {
    for (const dz of [-0.055, 0.055]) {
      L.dark.push(box(0.24, 0.10, 0.10, { metres: 1 })
        .rotateY(ry).rotateZ(0.04)
        .translate(sx, F[2] + 0.06, rd.z - 0.26 + dz));
    }
  }
  // 衣帽 hooks on the east wall, clear of the sash and of the counter.
  for (const v of [-2.04, -1.84]) {
    fb('metal', H - 0.10, v - 0.015, 1.66, H - 0.02, v + 0.015, 1.69);
  }
  ft('denim', H - 0.14, -2.09, 1.10, H - 0.04, -1.99, 1.62, 0.04, 0, 0.05);
  ft('accent', H - 0.12, -1.90, 1.40, H - 0.02, -1.78, 1.66, 0, 0.2, 0);

  // ---------------------------------------------------------------- seating
  fb('rug', -2.50, 0.21, 0.022, -1.05, 1.86, 0.046);
  const sU0 = -2.40; const sU1 = -0.70; const sV0 = -0.15; const sV1 = 0.57;
  for (const [u, v] of [[sU0 + 0.10, sV0 + 0.08], [sU1 - 0.10, sV0 + 0.08],
    [sU0 + 0.10, sV1 - 0.08], [sU1 - 0.10, sV1 - 0.08]]) {
    fb('paleWood', u - 0.045, v - 0.045, 0, u + 0.045, v + 0.045, 0.28);
  }
  fb('sofaCloth', sU0, sV0, 0.26, sU1, sV1, 0.40);
  for (const [a, b] of [[sU0 + 0.03, -1.56], [-1.52, sU1 - 0.03]]) {
    ft('sofaCloth', a, sV0 + 0.06, 0.40, b, sV1 - 0.04, 0.53, 0, 0, 0);
  }
  ft('sofaCloth', sU0 + 0.02, sV0 - 0.02, 0.42, sU1 - 0.02, sV0 + 0.24, 0.76, 0.16, 0, 0);
  // Two things the 背 needed: 肘掛け, because without arms the whole assembly reads as a
  // bench, and a seam. Seen from the 窓 the back of the sofa is the largest single face
  // in frame — untiled cloth, 1.7 × 0.34, which is how it arrived as a flat dark mass.
  // The 継ぎ目 ribs are the same slab 15 mm proud of it, tipped at the same 0.16.
  for (const [a, b] of [[sU0, sU0 + 0.155], [sU1 - 0.155, sU1]]) {
    ft('sofaCloth', a, sV0 - 0.025, 0.40, b, sV1 + 0.025, 0.665, 0.05, 0, 0);
  }
  for (const u of [sU0 + 0.575, sU1 - 0.575]) {
    ft('dark', u - 0.008, sV0 - 0.038, 0.42, u + 0.008, sV0 - 0.022, 0.76, 0.16, 0, 0);
  }
  // 毛布, tossed over the near edge of the seat so it hangs where the window light
  // catches it. A second panel on the back's north face turned out to be the wrong
  // idea: the 背 is tilted 0.16 and a flat cloth in front of it just floats there,
  // which is the wedge that arrived in frame instead of a blanket.
  ft('linen', sU0 + 0.06, sV1 - 0.14, 0.48, sU0 + 0.70, sV1 + 0.005, 0.518, 0, 0, 0.02);
  ft('linen', sU0 + 0.07, sV1 - 0.01, 0.295, sU0 + 0.69, sV1 + 0.028, 0.505, 0.05, 0, 0.02);
  ft('accent', -2.26, sV0 + 0.10, 0.50, -1.90, sV0 + 0.24, 0.86, 0.10, 0, -0.42);
  ft('denim', -1.10, sV0 + 0.10, 0.50, -0.76, sV0 + 0.24, 0.85, 0.12, 0, 0.36);
  ft('linen', sU0 - 0.02, 0.06, 0.44, sU0 + 0.30, 0.52, 0.60, 0.05, 0.12, 0);
  blk(sU0, sV0, sU1, sV1, 0, 0.8);
  // 座卓 and what is on it
  fb('paleWood', -2.05, 0.87, 0.30, -0.95, 1.37, 0.335);
  fb('paleWood', -1.96, 0.94, 0.10, -1.04, 1.30, 0.12);
  for (const [u, v] of [[-2.00, 0.92], [-1.00, 0.92], [-2.00, 1.32], [-1.00, 1.32]]) {
    fb('paleWood', u - 0.035, v - 0.035, 0, u + 0.035, v + 0.035, 0.30);
  }
  fc('white', -1.72, 1.10, 0.375, 0.04, 0.036, 0.075, 14);
  L.dark.push(cylinder(0.016, 0.016, 0.05, 8).rotateZ(1.57)
    .translate(lu(-1.675), F[2] + 0.385, lv(1.10)));
  ft('paper', -1.44, 0.98, 0.335, -1.16, 1.22, 0.365, 0, -0.22, 0);
  ft('denim', -1.42, 1.00, 0.365, -1.18, 1.20, 0.385, 0, -0.14, 0);
  fb('dark', -1.10, 1.04, 0.335, -0.98, 1.20, 0.365);
  fc('leaf', -1.92, 1.28, 0.365, 0.05, 0.045, 0.055, 12);
  blk(-2.08, 0.85, -0.93, 1.39, 0, 0.4);

  // 本棚 on the west wall, loaded from a spine atlas and two real leaning books.
  fb('furniture', -H, 0.96, 0, -2.98, 1.02, 1.80);
  fb('furniture', -H, 1.80, 0, -2.98, 1.86, 1.80);
  fb('furniture', -H, 0.96, 1.76, -2.98, 1.86, 1.80);
  fb('dark', -H + 0.005, 0.98, 0.02, -3.02, 1.84, 1.78);
  for (const y of [0.44, 0.88, 1.32]) {
    fb('furniture', -H, 0.96, y, -2.98, 1.86, y + 0.035);
    L.spines.push(new PlaneGeometry(0.80, y === 0.44 ? 0.34 : 0.36)
      .rotateY(Math.PI / 2)
      .translate(lu(-2.965), F[2] + y + (y === 0.44 ? 0.19 : 0.20), lv(1.41)));
  }
  ft('paper', -3.10, 1.44, 1.36, -3.02, 1.74, 1.39, 0, 0.3, 0);
  ft('accent', -3.12, 1.40, 0.06, -3.00, 1.70, 0.10, 0, 0.2, 0);
  blk(-H, 0.94, -2.94, 1.88, 0, 1.8);

  // ---------------------------------------------------------------- 押入れ
  // The wardrobe the flat would actually have: not a freestanding クローゼット but the
  // 半畳分の 押し入れ that every コーポ 1K is built around, sunk into the corner the
  // 掃き出し窓 leaves on its west side. It is the first thing you see coming in from
  // the 廊下, and it is only convincing with the 戸 open far enough to show that
  // something is hanging in there — so one slide is stacked over the other and the
  // left bay is bare, 竿 and all.
  const cU0 = -2.98; const cU1 = -1.38; const cV0 = 1.50;
  fb('furniture', cU0, cV0, 0.022, cU1, D, 0.115);            // 底板, proud of the liner
  fb('furniture', cU0, cV0, 2.06, cU1, D, 2.20);              // 天袋の 床
  fb('furniture', cU0, cV0, 0.115, cU0 + 0.045, D, 2.06);
  fb('furniture', cU1 - 0.045, cV0, 0.115, cU1, D, 2.06);
  fb('paper', cU0 + 0.045, D - 0.035, 0.115, cU1 - 0.045, D, 2.06);   // the inside back
  fb('furniture', cU0 + 0.045, cV0 + 0.02, 1.06, cU1 - 0.045, D, 1.095);
  // 鴨居 and 敷居: two dark lines that tell the eye these panels move.
  for (const [ya, yb] of [[0.095, 0.115], [2.045, 2.065]]) {
    fb('dark', cU0, cV0 - 0.09, ya, cU1, D, yb);
  }
  fc('metal', -1.72, cV0 + 0.02, 1.955, 0.014, 0.014, 0.66, 8, 1.5708, 1.5708);
  // Hanging, on the 竿, at the three lengths clothes settle to when nobody is wearing
  // them: a 仕事着, something softer, and one sleeve turned out. The bay opens on the
  // EAST end, not the west — the west end faces the 本棚 and is the last thing either
  // the 廊下 door or the 机 can see, so an open 押入れ there is an open 押入れ nobody
  // knows is open.
  for (const [u, w, b, y0, y1, rz] of [
    [-2.02, 0.20, 'denim', 1.06, 1.90, 0.02],
    [-1.80, 0.24, 'linen', 1.10, 1.86, -0.03],
    [-1.58, 0.18, 'accent', 1.14, 1.82, 0.04],
  ]) {
    ft(b, u, cV0 + 0.10, y0, u + w, cV0 + 0.24, y1, 0, 0, rz);
    fc('metal', u + w / 2, cV0 + 0.13, y0 + 0.86, 0.005, 0.005, 0.09, 5);
  }
  // The 中段 and what sits under it: a 収納ケース with its lid not quite on, and the
  // 敷布 folded into the corner. An empty lower bay is the detail that gives the whole
  // thing away as a box.
  fb('plastic', -2.00, cV0 + 0.07, 0.14, -1.46, D - 0.07, 0.50);
  fb('dark', -1.99, cV0 + 0.06, 0.50, -1.47, D - 0.06, 0.535);
  ft('linen', -1.96, cV0 + 0.12, 0.56, -1.52, D - 0.14, 0.72, 0, 0.05, 0);
  // The 天袋, closed, with its own two 襖 and a 衣類ケース left out on top of everything.
  for (const [a, b] of [[cU0, (cU0 + cU1) / 2 + 0.02], [(cU0 + cU1) / 2 - 0.02, cU1]]) {
    fb('paleWood', a + 0.01, cV0 - 0.085, 2.075, b - 0.01, cV0 - 0.055, 2.185);
    fb('dark', (a + b) / 2 - 0.05, cV0 - 0.095, 2.105, (a + b) / 2 + 0.05, cV0 - 0.085, 2.125);
  }
  fb('plastic', cU0 + 0.06, cV0 + 0.03, 2.20, cU0 + 0.78, D - 0.08, 2.385);
  L.linen.push(new PlaneGeometry(0.28, 0.20).rotateX(-Math.PI / 2)
    .translate(lu(cU0 + 0.42), F[2] + 2.385, lv((cV0 + D) / 2)));
  // 引き戸, both shoved to the west so the 竿 reads. Two rails 35 mm apart — the only
  // way two slides can pass each other — and staggered 0.18 in u so each one's 引手
  // stays in the open rather than buried behind the other panel.
  for (const [a, b, v] of [[-2.96, -2.24, cV0 - 0.09], [-2.78, -2.06, cV0 - 0.055]]) {
    fb('paleWood', a, v, 0.115, b, v + 0.030, 2.045);
    fb('dark', (a + b) / 2 - 0.006, v - 0.004, 0.14, (a + b) / 2 + 0.006, v, 2.02);
    fb('dark', b - 0.15, v - 0.012, 1.42, b - 0.045, v - 0.002, 1.60);
  }
  blk(cU0, cV0 - 0.10, cU1, D, 0, 2.2);
  // スリッパ at the 戸, one squared and one not, and the 衣類袋 that is a chair now.
  for (const [u, v, ry] of [[-2.06, 1.30, 0.10], [-1.80, 1.34, -0.22]]) {
    L.linen.push(box(0.24, 0.07, 0.055, { metres: 1 }).rotateY(ry)
      .translate(lu(u), F[2] + 0.028, lv(v)));
  }

  // 立式ライト, off the sofa's left where it throws across the rug.
  fc('dark', -2.67, 0.61, 0.02, 0.15, 0.16, 0.03, 18);
  fc('metal', -2.67, 0.61, 0.74, 0.014, 0.014, 1.42, 8);
  fc('shade', -2.67, 0.61, 1.52, 0.135, 0.19, 0.30, 18);
  // The glowing disc is the mouth of the shade, not a plate standing in it. Tipped
  // upright it caught the fixture's own point light at 0.06 m and arrived as a white
  // coin; flat across the opening it is the lamp seen from a sofa, and the SpotLight's
  // apex sits just under it so nothing above the apex is ever lit by its own bulb.
  fc('warm', -2.67, 0.61, 1.366, 0.10, 0.10, 0.012, 14);
  blk(-2.78, 0.50, -2.56, 0.72, 0, 1.6);

  // ---------------------------------------------------------------- desk, in the light
  fb('laminate', -1.00, 1.59, 0.70, 0.40, 2.14, 0.735);
  fb('paleWood', -0.98, 1.62, 0.06, -0.94, 2.10, 0.70);
  // A 3段キャビネット on the east end instead of a fourth leg — and the 背板 that used
  // to span the whole width is gone. Seen from the room that panel was a sheet of
  // timber where a desk should have an opening, so the 机 read as a cupboard and the
  // rain outside the 掃き出し窓 stopped at 0.7 m.
  fb('paleWood', 0.00, 1.62, 0.06, 0.38, 2.10, 0.70);
  for (const y of [0.26, 0.48, 0.68]) {
    fb('laminate', -0.004, 1.592, y - 0.19, 0.384, 1.608, y);
    fb('dark', 0.12, 1.584, y - 0.075, 0.26, 1.592, y - 0.05);
  }
  blk(-1.02, 1.57, 0.42, 2.14, 0, 0.8);
  // What actually accumulates under a desk: the 電源タップ with its brick of a
  // transformer, and two books that never went back to the 本棚.
  fb('dark', -0.66, 1.94, 0.022, -0.24, 2.04, 0.062);
  for (const [u, w] of [[-0.92, 0.17], [-0.74, 0.13]]) {
    ft('paper', u, 1.70, 0.022, u + w, 1.92, 0.052, 0, 0.1, 0);
  }
  L.dark.push(tube([[lu(-0.30), F[2] + 0.045, lv(1.99)],
    [lu(0.06), F[2] + 0.045, lv(1.90)],
    [lu(0.26), F[2] + 0.12, lv(1.76)]], 0.005, 12, 5));
  // the laptop, open at the angle a laptop is left at
  fb('dark', -0.86, 1.74, 0.735, -0.44, 1.98, 0.752);
  ft('dark', -0.86, 1.72, 0.735, -0.44, 1.755, 0.752, 0, 0, 0);
  const scr = box(0.42, 0.27, 0.012, { metres: 1 });
  scr.rotateX(-1.92);
  scr.translate(lu(-0.65), F[2] + 0.885, lv(1.735));
  L.dark.push(scr);
  const scrG = new PlaneGeometry(0.39, 0.24);
  scrG.rotateX(-1.92);
  scrG.translate(lu(-0.65), F[2] + 0.887, lv(1.728));
  L.glow.push(scrG);
  // mug with a ring in it, notebook, pens, 充電中のスマホ on a cable
  fc('white', -0.16, 2.02, 0.785, 0.038, 0.035, 0.09, 14);
  L.dark.push(cylinder(0.014, 0.014, 0.05, 8).rotateZ(1.57)
    .translate(lu(-0.118), F[2] + 0.80, lv(2.02)));
  ft('paper', 0.06, 1.76, 0.735, 0.32, 1.98, 0.752, 0, -0.16, 0);
  for (const [u, v] of [[0.16, 1.72], [0.22, 1.74]]) {
    fc('accent', u, v, 0.755, 0.006, 0.006, 0.14, 6, 1.57, 0.4);
  }
  fb('dark', -0.30, 2.04, 0.735, -0.16, 2.12, 0.748);
  L.warm.push(new PlaneGeometry(0.11, 0.065).rotateX(-Math.PI / 2)
    .translate(lu(-0.23), F[2] + 0.749, lv(2.08)));
  L.dark.push(tube([[lu(-0.20), F[2] + 0.745, lv(2.06)],
    [lu(-0.06), F[2] + 0.735, lv(2.10)],
    [lu(0.10), F[2] + 0.742, lv(2.02)],
    [lu(0.24), F[2] + 0.735, lv(1.68)]], 0.006, 14, 5));
  // 加湿器, running. The 水タンク is the wider part and it sits ON the 本体; the first
  // pass had a 樹脂 orange cone with a pale cylinder balanced on top of it, which is
  // not a humidifier anybody has ever bought, and it sat directly behind the 机上一
  // ランプ so the two merged into one traffic cone in every frame.
  fc('white', 0.28, 1.86, 0.785, 0.072, 0.078, 0.10, 16);
  fc('frost', 0.28, 1.86, 0.930, 0.066, 0.071, 0.19, 16);
  fc('white', 0.28, 1.86, 1.042, 0.034, 0.068, 0.034, 16);
  L.dark.push(new PlaneGeometry(0.024, 0.007).rotateY(Math.PI)
    .translate(lu(0.28), F[2] + 0.79, lv(1.782)));
  //  Desk lamp: two arms and a shade that puts a warm disc on the notebook.
  fc('dark', -0.94, 1.68, 0.75, 0.075, 0.08, 0.02, 16);
  L.metal.push(tube([[lu(-0.94), F[2] + 0.76, lv(1.68)],
    [lu(-0.92), F[2] + 1.12, lv(1.66)]], 0.009, 8, 6));
  L.metal.push(tube([[lu(-0.92), F[2] + 1.12, lv(1.66)],
    [lu(-0.68), F[2] + 1.235, lv(1.83)]], 0.009, 8, 6));
  // 0.32 rad, not the 0.9 this head used to be tipped at. The beam runs along the
  // shade's own axis, and at 0.9 rad that axis pointed 51° off vertical, which put the
  // pool centre 0.37 m north of the mouth — on the floor behind the 机, with the
  // notebook in shadow and only the bulb itself bright.
  fc('shade', -0.66, 1.84, 1.18, 0.055, 0.09, 0.13, 14, 0.32, 0.55);
  fc('warm', -0.674, 1.817, 1.099, 0.05, 0.05, 0.01, 12, 0.32, 0.55);
  // 椅子, shoved out of square
  const cU = -0.42; const cV = 1.24;
  ft('paleWood', cU - 0.21, cV - 0.20, 0.40, cU + 0.21, cV + 0.20, 0.435, 0, 0.24, 0);
  ft('linen', cU - 0.19, cV - 0.18, 0.435, cU + 0.19, cV + 0.18, 0.475, 0, 0.24, 0);
  for (const [du, dv] of [[-0.18, -0.17], [0.18, -0.17], [-0.18, 0.17], [0.18, 0.17]]) {
    fb('paleWood', cU + du * 0.9 - 0.02, cV + dv * 0.9 - 0.02, 0,
      cU + du * 0.9 + 0.02, cV + dv * 0.9 + 0.02, 0.40);
  }
  ft('paleWood', cU - 0.19, cV - 0.21, 0.44, cU + 0.19, cV - 0.175, 0.86, -0.10, 0.24, 0);
  ft('paleWood', cU - 0.15, cV - 0.20, 0.66, cU + 0.15, cV - 0.185, 0.72, -0.10, 0.24, 0);

  // ---------------------------------------------------------------- window dressing
  // 2 panels of gathered linen, hung high, which is the cheapest way to make a
  // 2.4 m ceiling read as a room rather than a floor.
  const rodY = wy1 + 0.14;
  fb('metal', wu0 - 0.14, D - 0.06, rodY, wu1 + 0.14, D - 0.03, rodY + 0.028);
  for (const u of [wu0 - 0.12, wu1 + 0.12]) {
    fb('metal', u - 0.02, D - 0.08, rodY - 0.02, u + 0.02, D - 0.02, rodY + 0.10);
  }
  for (const [u0, u1] of [[wu0 - 0.10, wu0 + 0.38], [wu1 - 0.38, wu1 + 0.10]]) {
    const n = 6;
    const step = (u1 - u0) / n;
    for (let i = 0; i < n; i++) {
      const depth = 0.10 + (i % 2) * 0.07;
      fb('curtain', u0 + i * step, D - depth, 0.06, u0 + (i + 1) * step - 0.012, D - 0.02, rodY - 0.01);
    }
  }
  // Sill objects: two pots, a dripper, and the candle that gets lit when it rains.
  fc('plastic', wu0 + 0.22, D - 0.10, wy0 + 0.08, 0.06, 0.05, 0.11, 14);
  fc('leaf', wu0 + 0.22, D - 0.10, wy0 + 0.20, 0.09, 0.055, 0.14, 8);
  fc('white', wu0 + 0.52, D - 0.09, wy0 + 0.07, 0.045, 0.05, 0.09, 12);
  fc('leaf', wu0 + 0.52, D - 0.09, wy0 + 0.17, 0.07, 0.03, 0.12, 6, 0, 0.4);
  fb('glass', wu1 - 0.30, D - 0.14, wy0, wu1 - 0.14, D - 0.02, wy0 + 0.02);
  fc('white', wu1 - 0.22, D - 0.08, wy0 + 0.09, 0.055, 0.05, 0.16, 14);
  fc('dark', wu1 - 0.60, D - 0.08, wy0 + 0.06, 0.05, 0.05, 0.10, 12);

  // ---------------------------------------------------------------- the rest of a life
  // 2 prints above the bed head, a calendar above the shoe box, a notice taped to
  // the fridge door and the shop's own noren, hung as a towel because it fits.
  const frame = (b, face, cu, cy, w, h) => {
    fp(b, face, cu, cy, w, h);
    const t = 0.03;
    if (face === 'W' || face === 'E') {
      const u = face === 'W' ? -H + 0.02 : H - 0.02;
      fb('furniture', u - 0.02, cu - w / 2 - t, cy - h / 2 - t, u + 0.02, cu + w / 2 + t, cy + h / 2 + t);
    } else {
      const v = face === 'N' ? -D + 0.02 : D - 0.02;
      fb('furniture', cu - w / 2 - t, v - 0.02, cy - h / 2 - t, cu + w / 2 + t, v + 0.02, cy + h / 2 + t);
    }
  };
  frame('artA', 'W', -1.72, 1.46, 0.44, 0.60);
  frame('artB', 'W', -1.18, 1.38, 0.32, 0.32);
  frame('calendar', 'N', 0.84, 1.52, 0.32, 0.42);
  // the 掃除機, parked by the 廊下の door. What used to stand in this corner was one
  // orange tapering tube with a black cap on it — a traffic cone, and the only machine
  // in the flat that is supposed to have been used this week. A cordless スティック式 is
  // four recognisable parts: a 床ノズル lying flat with its bumper out, a slim アルミ
  // パイプ, the 本体 with its dust cup, and a looped ハンドル that is the thing the
  // vacuum actually leans on when it is parked. It also moves out of the 掃き出し窓
  // sightline, where a vertical bar used to cut the view of the shop in half.
  const vp0 = [2.72, -1.74, 0.13];
  const vp1 = [3.00, -2.02, 1.16];
  const va = (t) => [vp0[0] + (vp1[0] - vp0[0]) * t, vp0[1] + (vp1[1] - vp0[1]) * t,
    vp0[2] + (vp1[2] - vp0[2]) * t];
  // Out of the corner and into the room: the perpendicular of the lean, in the lean's
  // own vertical plane, so the grip sits where a hand already reaching for it lands.
  const vo = [-0.97, 0.24, 0];
  const hAt = (t, k) => { const p = va(t); return [p[0] + vo[0] * k, p[1] + vo[1] * k, p[2] + vo[2] * k]; };
  const wpt = (p) => [lu(p[0]), F[2] + p[2], lv(p[1])];
  fv('metal', va(0.02), va(0.58), 0.017, 0.016, 10);
  fv('white', va(0.56), va(0.78), 0.044, 0.048, 14);
  fv('plastic', va(0.76), va(1.00), 0.050, 0.042, 14);
  fv('dark', va(0.98), va(1.06), 0.036, 0.022, 12);
  fv('dark', [2.70, -1.72, 0.09], va(0.04), 0.028, 0.020, 8);
  L.dark.push(tube([wpt(va(0.82)), wpt(hAt(0.82, 0.118)), wpt(hAt(1.02, 0.118)), wpt(va(1.02))],
    0.016, 20, 6));
  const nry = 0.55;
  const nc = [2.68, -1.70];
  const nbox = (du, dv, y, w, h, d, b) => L[b].push(box(w, h, d, { metres: 1 }).rotateY(nry)
    .translate(lu(nc[0] + du * Math.cos(nry) + dv * Math.sin(nry)), F[2] + y,
      lv(nc[1] - du * Math.sin(nry) + dv * Math.cos(nry))));
  nbox(0, 0, 0.042, 0.30, 0.084, 0.20, 'dark');
  nbox(0, -0.104, 0.024, 0.29, 0.048, 0.036, 'plastic');
  nbox(0, 0.052, 0.088, 0.13, 0.05, 0.10, 'plastic');
  for (const s of [-1, 1]) nbox(s * 0.135, 0.01, 0.032, 0.022, 0.064, 0.07, 'white');
  blk(2.44, -2.10, 2.98, -1.46, 0, 1.2);
  // 3 books on the floor by the sofa, read in a stack
  ft('paper', -0.62, 0.30, 0.022, -0.30, 0.58, 0.05, 0, 0.18, 0);
  ft('denim', -0.60, 0.28, 0.05, -0.28, 0.56, 0.075, 0, 0.06, 0);
  ft('accent', -0.58, 0.32, 0.075, -0.26, 0.60, 0.098, 0, -0.22, 0);
  // slippers kicked off in the gap between the bed and the sofa, splayed the way
  // they land when nobody is thinking about them
  ft('linen', -2.28, -0.74, 0.022, -2.14, -0.46, 0.07, 0, 0.12, 0);
  ft('linen', -2.06, -0.72, 0.022, -1.92, -0.44, 0.07, 0, -0.26, 0);
  // ---------------------------------------------------------------- ゴムノキ
  // A plant big enough to be a roommate. The old one hung thirteen paddles off a
  // single point at the pot rim, which is how a palm gets drawn and not how this
  // grows: a ゴムノキ is a trunk with a crown, every 葉 comes off the upper third on
  // its own 柄, and the low old leaves are the biggest and hang the most. The
  // orientation is the whole job — tip out and down, face up and out, so the light
  // from the 掃き出し窓 lands on the waxy top of the blade instead of skimming an edge.
  const potU = 1.44; const potV = 1.24;
  fc('dark', potU, potV, 0.016, 0.176, 0.176, 0.032, 20);
  fc('pottery', potU, potV, 0.152, 0.155, 0.124, 0.300, 22);
  fc('dark', potU, potV, 0.296, 0.146, 0.146, 0.022, 20);
  // Two bare 幹, which is exactly how a nursery sells a 1.4 m ゴムノキ: a woody cane,
  // no leaves below the waist, and every blade spent on the top. The first pass here
  // was three bright green rods crossing in mid-air with straps hanging off them, and
  // it read as a hedge of bamboo.
  const trunks = [
    [[1.44, 1.24, 0.26], [1.47, 1.27, 0.62], [1.51, 1.31, 0.96], [1.55, 1.35, 1.24], [1.58, 1.38, 1.48]],
    [[1.38, 1.20, 0.26], [1.33, 1.16, 0.58], [1.28, 1.13, 0.88], [1.22, 1.11, 1.20]],
  ];
  L.bark.push(tube(trunks[0].map(wpt), 0.026, 26, 8));
  L.bark.push(tube(trunks[1].map(wpt), 0.020, 20, 8));
  const at = (st, t) => {
    const seg = Math.max(0, Math.min(st.length - 2, Math.floor(t * (st.length - 1))));
    const f = Math.max(0, Math.min(1, t * (st.length - 1) - seg));
    const p = st[seg]; const q = st[seg + 1];
    return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];
  };
  // 葉序. A ゴムノキ carries ONE 葉 per node and spirals those nodes up the 幹 at the
  // golden angle. Every table I wrote before this hung the blades in triplets at the
  // same height, and a candelabra of three identical leaves is the tell that gives a
  // fake plant away from across the room.
  const GA = 2.399963;
  const gr = mulberry(41);
  const NLEAF = 27;
  // The blade's own frame: long axis out and UP by d, face turned to the ceiling. At
  // d = 0 the leaf lies flat and glossy-side up; at d = π/2 it is a vertical paddle.
  // The blade is held at d × 0.75 so it always turns its face further toward the light
  // than its stalk does — which is the whole reason a plant looks like it wants
  // something, and the thing every previous pass here got wrong.
  const w3 = (p) => new Vector3(p.x, p.z, p.y);   // (u,v,y) is how this room is laid out
  const blade = (b, p, a, d, w) => {
    const L2 = w * 1.42;
    const dd = d * 0.75;
    const hx = Math.cos(a); const hy = Math.sin(a);
    const T = { x: hx * Math.cos(dd), y: hy * Math.cos(dd), z: Math.sin(dd) };
    const N = { x: hx * Math.sin(dd), y: hy * Math.sin(dd), z: Math.cos(dd) };
    const g = new PlaneGeometry(w, L2, 3, 6);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const fy = (pos.getY(i) + L2 / 2) / L2;          // 0 at the 柄, 1 at the point
      // Two halves folded up off the 中脈, and the blade cupped lengthwise so the
      // point lifts. Flat quads are why every earlier pass here read as cut paper:
      // with no fold there is nothing for the 掃き出し窓 to catch, and a 葉 that
      // cannot catch light is not a 葉.
      pos.setZ(i, Math.abs(x) * 0.62 * (1 - fy * 0.3) - Math.sin(fy * Math.PI) * L2 * 0.08);
    }
    g.computeVertexNormals();
    g.translate(0, L2 / 2, 0);
    g.applyMatrix4(new Matrix4().makeBasis(w3(new Vector3(hy, -hx, 0)), w3(T), w3(N)));
    g.translate(lu(p[0]), F[2] + p[2], lv(p[1]));
    L[b].push(g);
    return [p[0] + T.x * L2, p[1] + T.y * L2, p[2] + T.z * L2];
  };
  for (let i = 0; i < NLEAF; i++) {
    const k = i % 5 < 3 ? 0 : 1;                 // the taller 幹 carries most of the crown
    const f = i / (NLEAF - 1);                   // 0 at the waist, 1 at the growing tip
    const t = 0.40 + f * 0.64 + (gr() - 0.5) * 0.03;
    const a = i * GA + (gr() - 0.5) * 0.30;
    const w = 0.150 + (1 - f) * 0.090 + (gr() - 0.5) * 0.014;
    const d = -0.26 + f * 0.60 + (gr() - 0.5) * 0.08;
    const base = at(trunks[k], t);
    const pet = 0.030 + w * 0.20;
    const tip = [base[0] + Math.cos(a) * Math.cos(d) * pet, base[1] + Math.sin(a) * Math.cos(d) * pet,
      base[2] + Math.sin(d) * pet];
    fv('leaf', base, tip, 0.0085, 0.0060, 6);
    blade('foliage', tip, a, d, w);
  }
  // 新葉: the unfurling pair at the top of each 幹, paler and pointing straight up at
  // the 天井. Without them both canes end in a cut stick, which is the thing that gives
  // a fake plant away.
  for (const [k, a] of [[0, 1.20], [0, 3.90], [0, 5.40], [1, 2.40], [1, 5.50]]) {
    blade('sprout', at(trunks[k], 1.02), a, 0.52, 0.122);
  }
  // Two that have already come down, because a plant that is kept alive still drops
  // leaves, and the floor beside the pot is where they stay.
  for (const [u, v, ry, s] of [[1.14, 1.02, 0.7, 0.20], [1.72, 1.36, -1.9, 0.17]]) {
    const g = new PlaneGeometry(s, s * 1.42);
    g.rotateX(-Math.PI / 2);
    g.rotateY(ry);
    g.translate(lu(u), F[2] + 0.006, lv(v));
    L.foliage.push(g);
  }
  blk(1.12, 0.92, 1.78, 1.56, 0, 1.5);
  // 玄関 hooks and the 消火器-style 貼紙 on the door: small, and only ever noticed late.
  // The sticker sits on the room side (+Z) of the north wall; the extra PI
  // rotation pointed it into the wall and it never rendered.
  L.paper.push(new PlaneGeometry(0.09, 0.13)
    .translate(lu(du1 - 0.30), F[2] + 1.34, lv(-D + 0.03)));
}

// ---------------------------------------------------------------- doors
// Two doors get animated and neither is allowed to disagree with the colliders:
// walk.js treats both openings as holes, so the leaves open on proximity and close
// behind you. A closed-but-passable door is the invisible-wall bug wearing a costume.

// Native BoxGeometry UVs run 0..1 per face, which is what lets one printed panel
// fill a door leaf without tiling.
function panelMesh(g, mats, { cast = true } = {}) {
  const m = new Mesh(g, mats);
  m.castShadow = cast;
  m.receiveShadow = cast;
  return m;
}

function buildEntryDoor(mats) {
  const d = R.door;
  const pz = d.z0;                          // hinge line
  const px = IX1 + 0.055;                   // leaf sits in the wall's inner third
  const pivot = new Group();
  pivot.position.set(px, F[0], pz);
  const parts = new Group();
  const t = 0.048;
  const w = d.z1 - d.z0;                    // 1.00
  const h = d.h - 0.06;                     // 2.10
  // 型ガラス in the top half, so the 玄関灯 throws a soft slab of glow onto the alley.
  // The opening is in the EAST face, so the leaf is thin along x and a metre
  // wide along z. Built the other way round it is a metre-deep slab standing
  // square across the corridor: a door that no one can walk past, and one that
  // still looks wrong when it swings.
  pivot.add(
    // 扉: thin along x, a metre wide along z, hung in the opening.
    panelMesh(boxAt(t, h, w, 0, h / 2, w / 2, { metres: 1 }), mats.white),
    // 框: stiles and rails standing proud of both faces, so the leaf reads as
    // joinery instead of a blank slab. Two jobs at once — the border is the
    // only thing that gives the door a scale in a night shot this dark.
    panelMesh(boxAt(t + 0.012, h - 0.02, 0.055, 0, h / 2, 0.055, { metres: 1 }), mats.frame),
    panelMesh(boxAt(t + 0.012, h - 0.02, 0.055, 0, h / 2, w - 0.055, { metres: 1 }), mats.frame),
    panelMesh(boxAt(t + 0.012, 0.05, w, 0, 0.045, w / 2, { metres: 1 }), mats.frame),
    panelMesh(boxAt(t + 0.012, 0.05, w, 0, h - 0.045, w / 2, { metres: 1 }), mats.frame),
    // 型ガラス, upper panel
    panelMesh(boxAt(0.006, 0.70, 0.44, 0, h * 0.78, w / 2, { metres: 1 }), mats.frost),
    // 郵便受け on the alley face, at chest height, with its slot
    panelMesh(boxAt(0.014, 0.11, 0.32, t / 2 + 0.007, h * 0.60, w * 0.52, { metres: 1 }), mats.metal),
    panelMesh(boxAt(0.008, 0.022, 0.26, t / 2 + 0.016, h * 0.60, w * 0.52, { metres: 1 }), mats.dark),
    // 号 plate under the glass on the lock side
    panelMesh(boxAt(0.008, 0.06, 0.14, t / 2 + 0.006, h * 0.52, w * 0.74, { metres: 1 }), mats.notice),
    // キックプレート — the panel a foot and a wet umbrella actually hit
    panelMesh(boxAt(0.008, 0.24, 0.84, t / 2 + 0.005, 0.19, w / 2, { metres: 1 }), mats.metal),
    // 引手: the pull goes on the alley side, where a visitor stands — two
    // stand-offs and the bar between them
    panelMesh(boxAt(0.05, 0.04, 0.05, t / 2 + 0.016, h * 0.46 + 0.24, w - 0.16, { metres: 1 }), mats.dark),
    panelMesh(boxAt(0.05, 0.04, 0.05, t / 2 + 0.016, h * 0.46 - 0.24, w - 0.16, { metres: 1 }), mats.dark),
    panelMesh(boxAt(0.028, 0.60, 0.042, t / 2 + 0.032, h * 0.46, w - 0.16, { metres: 1 }), mats.metal),
    // 丁番 at the hinge stile
    panelMesh(boxAt(t + 0.02, 0.12, 0.14, 0, 0.10, 0.06, { metres: 1 }), mats.dark),
    panelMesh(boxAt(t + 0.02, 0.12, 0.14, 0, h - 0.10, 0.06, { metres: 1 }), mats.dark),
  );
  // 敷居 + 鴨居: the leaf has to look like it belongs to an opening.
  const rail = new Group();
  rail.add(
    panelMesh(boxAt(T + 0.04, 0.05, w + 0.14, IX1 + T / 2, F[0] + d.h + 0.03, (d.z0 + d.z1) / 2, { metres: 1 }), mats.metal),
    panelMesh(boxAt(0.10, 0.03, w + 0.10, px, F[0] + 0.015, (d.z0 + d.z1) / 2, { metres: 1 }), mats.metal),
  );
  const group = new Group();
  group.name = 'entryDoor';
  group.add(pivot, rail);
  group.userData.set = (a) => { pivot.rotation.y = -a * 1.52; };
  return group;
}

function buildRoomDoor(mats) {
  const rd = R.roomDoor;
  const w = rd.x1 - rd.x0;                  // 1.00
  const pivot = new Group();
  pivot.position.set(rd.x1, F[2], rd.z + 0.03);
  const h = 2.08;
  const t = 0.036;
  pivot.add(
    // The leaf is the whole opening, not half of it: hinged at rd.x1 and
    // reaching rd.x0, so its width is w and its centre sits at −w/2. Built at
    // w/2 the panel covered the middle half metre and left a blank strip either
    // side — the frame read as a door with its edges missing.
    panelMesh(boxAt(w, h, t, -w / 2, h / 2, 0, { metres: 1 }), mats.white),
    panelMesh(cylinder(0.13, 0.13, t + 0.006, 20).rotateX(Math.PI / 2)
      .translate(-w / 2, h * 0.74, 0), mats.frost, { cast: false }),
    panelMesh(boxAt(0.03, 0.11, 0.05, -w + 0.09, h * 0.46, -t / 2 - 0.02, { metres: 1 }), mats.metal),
    panelMesh(boxAt(0.03, 0.11, 0.05, -w + 0.09, h * 0.46, t / 2 + 0.02, { metres: 1 }), mats.metal),
    panelMesh(boxAt(0.05, 0.02, 0.05, -0.05, h - 0.06, 0, { metres: 1 }), mats.dark),
  );
  const group = new Group();
  group.name = 'roomDoor';
  group.add(pivot);
  group.userData.set = (a) => { pivot.rotation.y = a * 1.52; };
  return group;
}

// ---------------------------------------------------------------- assembly

const OPAQUE = new Set([
  'plaster', 'band', 'plinth', 'metal', 'frame', 'dark', 'roof', 'wallCover', 'ceil',
  'floorWood', 'furniture', 'paleWood', 'linen', 'sofaCloth', 'accent', 'denim', 'rug',
  'corridor', 'stucco', 'laminate', 'white', 'steel', 'paper', 'plastic', 'plate', 'mailbox',
  'notice', 'calendar', 'artA', 'artB', 'spines', 'noren', 'glow', 'warm', 'leaf', 'foliage', 'mirror',
  'sprout', 'shade', 'bark', 'pottery',
  'closed', 'drape', 'drapeLit',
]);

// The 外壁, the 天井, the sealed 201 volume and every curtain in it never throw a
// usable shadow: the first two are lit only by fixtures that live in the same room as
// the surface, and behind the glass there is nothing bright enough to matter. Keeping
// them out of the depth pass costs nothing and leaves the shadow map to the street.
// `stucco` joins them for the same reason twice over — a stair well is lit by
// RectAreaLights, which have no shadow to cast, and nothing outside reaches it.
const NO_CAST = new Set(['ceil', 'plaster', 'stucco', 'closed', 'drape', 'drapeLit']);

export function buildResidence(sets) {
  const mats = makeMats(sets);
  const L = {};
  for (const k of Object.keys(mats)) L[k] = [];

  const blockers = [];
  buildExterior(L, blockers);
  buildCore(L);
  buildRoom(L, blockers);

  const group = new Group();
  group.name = 'residence';
  for (const [k, list] of Object.entries(L)) {
    const g = merge(list);
    if (!g) continue;
    const m = new Mesh(g, mats[k]);
    m.name = `home_${k}`;
    m.castShadow = OPAQUE.has(k) && !NO_CAST.has(k);
    m.receiveShadow = OPAQUE.has(k);
    group.add(m);
  }

  const entry = buildEntryDoor(mats);
  const inner = buildRoomDoor(mats);
  group.add(entry, inner);

  group.userData.blockers = blockers;
  group.userData.setDoor = (a) => entry.userData.set(a);
  group.userData.setInner = (a) => inner.userData.set(a);
  group.userData.mats = mats;
  return group;
}



