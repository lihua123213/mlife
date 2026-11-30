import {
  BufferAttribute, CanvasTexture, Color, DoubleSide, Group,
  Mesh, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry,
  RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three';
import { SITE, clamp } from '../site.js';
import { applyPbr } from '../core/assets.js';
import { box, boxAt, cylinder, mergeList, metricUV, tube } from '../core/geo.js';
import { makeWetSolid } from '../core/wet.js';
import { blobs, canvas, mulberry } from '../core/texutil.js';
import { CATS, makeSkuAtlas, makeRailAtlas, makeHeaderAtlas, makeEndBannerAtlas, buildMerchandise } from './products.js';
import { createSnackInventory } from './snack-stock.js';

const E = SITE.elev;
const S = SITE.store;
const W = S.x1 - S.x0;
const D = S.z1 - S.z0;
const CZ = (S.z0 + S.z1) / 2;
const FRONT = S.z1;               // z = 0, faces the main road
const GLASS_X0 = -0.9;            // corner glazing starts here on the front
const GLASS_Z1 = -0.9;            // ...and ends here on the side face
const SHELF_H = 1.42;             // default run height; the tall aisles override it
const TALL_H = 2.10;              // ceiling is 3.30: a grocery gondola tops out near 2.1
const WALL_H = 2.45;              // wall runs go one board higher than the islands
const GLZ_H = E.glassTop - E.plinth;
const UP = new Vector3(0, 1, 0);

export const STORE_CHECKOUT = Object.freeze({ x: 2.5, z: -2.2 });

export function storeFloorSlab() {
  const floor = box(W - 0.5, 0.06, D - 0.5, { metres: 0.9 });
  floor.translate(0, E.plinth - 0.027, CZ + 0.1);
  return floor;
}

export function storeCheckoutBlocker() {
  const { x, z } = STORE_CHECKOUT;
  return { x0: x - 2.82, x1: x + 1.25, z0: z - 0.35, z1: z + 0.35, y1: 1.4, tag: 'storeCheckout' };
}

export function storeClutterBlockers() {
  const { x0: doorL, x1: doorR } = SITE.door;
  const rect = (x, z, width, depth, y1, tag) => ({
    x0: x - width / 2, x1: x + width / 2,
    z0: z - depth / 2, z1: z + depth / 2, y1, tag,
  });
  const angle = 0.42;
  const halfX = 0.45 * Math.cos(angle) + 0.31 * Math.sin(angle);
  const halfZ = 0.45 * Math.sin(angle) + 0.31 * Math.cos(angle);
  return [
    rect(1.5, FRONT + 0.68, 0.62, 0.5, 0.42, 'storeCardboard'),
    rect(1.9, FRONT + 0.98, 0.5, 0.34, 0.34, 'storeCardboard'),
    { x0: 6.3 - halfX, x1: 6.3 + halfX, z0: FRONT + 0.95 - halfZ, z1: FRONT + 0.95 + halfZ, y1: 0.08, tag: 'storeCardboard' },
    rect(6.85, -0.45, 0.46, 0.3, 0.3, 'storeCardboard'),
    ...Array.from({ length: 4 }, (_, i) => rect(
      -0.75 - (i % 2) * 0.04, FRONT + 1.05 - (i % 2) * 0.03,
      0.46, 0.3, 0.12 + Math.floor(i / 2) * 0.23 + 0.15, 'storeCardboard',
    )),
    rect(doorR + 0.55, FRONT + 0.55, 0.36, 0.36, 0.7, 'storeUmbrellaStand'),
    ...Array.from({ length: 3 }, (_, i) => rect(
      doorL - 0.8 - i * 0.03, FRONT + 0.75,
      0.42 - i * 0.02, 0.3, 0.12 + i * 0.03 + 0.12, 'storeBasket',
    )),
  ];
}

// ---------------------------------------------------------------- helpers

// MergeGeometries bails out when attribute sets differ; box/cylinder/plane do not
// agree on uv2, so normalise before every merge.
function uv2(g) {
  if (!g.attributes.uv2 && g.attributes.uv) {
    g.setAttribute('uv2', new BufferAttribute(g.attributes.uv.array.slice(), 2));
  }
  return g;
}
const merge = (list) => mergeList(list.map(uv2));

function cvTex(cv, { srgb = true, aniso = 8, repeat = null } = {}) {
  const t = new CanvasTexture(cv);
  // metricUV hands a mesh UVs in metre space, so anything above 1 is a real repeat.
  // Left on the default ClampToEdge the whole deck smears one tile's outer column
  // across the room, which is why the floor and the ceiling read as flat grey sheets.
  if (repeat) {
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.anisotropy = aniso;
  t.colorSpace = srgb ? SRGBColorSpace : '';
  t.needsUpdate = true;
  return t;
}

// Map one cell of an N*M atlas onto a quad's UVs.
// vSpan crops a cell instead of squashing it: where the bay is shallower than the
// cell's own proportion, the card shows the bottom of the row it prints, so the
// printed packages keep their height and just get cut off at the top.
function atlasUV(geom, col, row, cols, rows, vSpan = 1) {
  const uv = geom.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) + col) / cols, (uv.getY(i) * vSpan + (rows - 1 - row)) / rows);
  }
  uv.needsUpdate = true;
  return geom;
}

// ---------------------------------------------------------------- textures

// Deep stock sits behind the facing row and under the board above it, so in a
// real shop it is a dark, low-contrast mass. Copying the front-of-pack palette
// straight onto the back wall made the bay's backdrop the brightest thing on the
// shelf and swallowed every modelled package standing in front of it.
const RAW_STOCK_HUES = [
  ['#8a7558', '#a2917c', '#6d6558', '#b0a086', '#7b6349', '#968b7b', '#665a4a', '#a89a88'],
  ['#6d7a68', '#88927e', '#5b6359', '#98917f', '#756b58', '#82887a', '#63695d', '#918676'],
  ['#87695f', '#9a8275', '#6c584f', '#ad9f90', '#78615a', '#93887e', '#69584f', '#a69789'],
  ['#737c8a', '#8b949e', '#5e6671', '#a2a7ac', '#68727e', '#898d93', '#5a636e', '#989ea4'],
];
// The backdrop behind them is now near black, and a light tan carton on a near
// black backdrop is a stripe again. The whole wall comes down together.
const STOCK_HUES = RAW_STOCK_HUES.map((p) => p.map((h) => {
  const v = parseInt(h.slice(1), 16);
  const c = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => Math.round(x * 0.84));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}));

// One cell is one shelf band drawn at the bay's own proportion: the card ends up
// 0.95 x 0.35 m, so the cell is 384 x 144 instead of a square stretched 2.7x.
function makeProductAtlas(seed, cols = 8, rows = 4, cw = 384, ch = 144) {
  const { c, ctx } = canvas(cols * cw, rows * ch);
  const rnd = mulberry(seed);
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const ox = col * cw;
      const oy = r * ch;
      const pal = STOCK_HUES[(seed + r * 3 + col) % STOCK_HUES.length];
      const back = ctx.createLinearGradient(0, oy, 0, oy + ch);
      back.addColorStop(0, '#2b3038');
      back.addColorStop(0.6, '#3b424b');
      back.addColorStop(1, '#4a515c');
      ctx.fillStyle = back;
      ctx.fillRect(ox, oy, cw, ch);

      const base = oy + ch - 4;
      // Deep stock is a facing wall, not a picket fence. Random widths, ragged
      // heights and a 1.5 px black seam turned every bay's backdrop into vertical
      // stripes that out-shouted the merchandise standing in front of them, so:
      // uniform columns, a low height variance, boxes stacked two high where the
      // carton is short, and a one-pixel dark edge instead of a gap.
      const n = 9 + ((rnd() * 3) | 0);
      const step = (cw - 10) / n;
      for (let i = 0; i < n; i++) {
        const x = ox + 5 + i * step;
        const w = step * 0.93;
        const th = ch * (0.5 + rnd() * 0.18);
        ctx.fillStyle = pal[(i + r * 2) % pal.length];
        ctx.fillRect(x, base - th, w, th);
        ctx.fillStyle = 'rgba(255,255,255,0.10)';
        ctx.fillRect(x, base - th, w, Math.max(2, th * 0.07));
        ctx.fillStyle = 'rgba(0,0,0,0.20)';
        ctx.fillRect(x, base - th * 0.5, w, 2);
        ctx.fillRect(x + w - 1, base - th, 1, th);
        if (th < ch * 0.63) {
          const h2 = (ch * 0.84 - th) * (0.55 + rnd() * 0.4);
          const ix = x + w * 0.09;
          ctx.fillStyle = pal[(i + 3) % pal.length];
          ctx.fillRect(ix, base - th - h2, w * 0.82, h2);
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(ix, base - th - h2, w * 0.82, Math.max(2, h2 * 0.09));
          ctx.fillStyle = 'rgba(0,0,0,0.18)';
          ctx.fillRect(ix + w * 0.82 - 1, base - th - h2, 1, h2);
        }
      }
      ctx.fillStyle = '#5a6069';
      ctx.fillRect(ox, base, cw, 5);
      // what the board above actually throws onto the row behind the facings
      const shade = ctx.createLinearGradient(0, oy, 0, oy + ch * 0.55);
      shade.addColorStop(0, 'rgba(8,10,13,0.34)');
      shade.addColorStop(1, 'rgba(8,10,13,0)');
      ctx.fillStyle = shade;
      ctx.fillRect(ox, oy, cw, ch);
    }
  }
  return { texture: cvTex(c, { aniso: 8 }), cols, rows };
}

// Fascia sign: drawn at the real band aspect so nothing stretches.
function makeSignCanvas(wPx = 2048, hPx = 126) {
  const { c, ctx } = canvas(wPx, hPx);
  const h = hPx;
  ctx.fillStyle = '#f5faf6';
  ctx.fillRect(0, 0, wPx, h);
  const bar = h * 0.9;
  ctx.fillStyle = '#2ecf74';
  ctx.fillRect(0, h * 0.05, wPx * 0.22, bar);
  ctx.fillRect(wPx * 0.78, h * 0.05, wPx * 0.22, bar);
  ctx.fillStyle = '#17b561';
  for (let i = 0; i < 6; i++) {
    const x = wPx * 0.012 + i * wPx * 0.036;
    ctx.beginPath();
    ctx.moveTo(x, h * 0.95);
    ctx.lineTo(x + wPx * 0.02, h * 0.05);
    ctx.lineTo(x + wPx * 0.028, h * 0.05);
    ctx.lineTo(x + wPx * 0.008, h * 0.95);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#0d1a12';
  ctx.font = `700 ${Math.round(h * 0.62)}px "Yu Gothic", "Meiryo", "Noto Sans CJK JP", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('ヨリミチ・マート', wPx * 0.5, h * 0.54);
  ctx.fillStyle = '#0b2f4a';
  ctx.font = `700 ${Math.round(h * 0.4)}px "Yu Gothic", "Meiryo", sans-serif`;
  ctx.fillText('24時間営業', wPx * 0.72, h * 0.54);
  ctx.textAlign = 'left';
  return c;
}

function makeBladeCanvas(wPx = 200, hPx = 600) {
  const { c, ctx } = canvas(wPx, hPx);
  ctx.fillStyle = '#0e1b16';
  ctx.fillRect(0, 0, wPx, hPx);
  ctx.fillStyle = '#2ecf74';
  ctx.fillRect(10, 10, wPx - 20, hPx - 20);
  ctx.fillStyle = '#f6fbf7';
  ctx.fillRect(20, 60, wPx - 40, hPx - 140);
  ctx.fillStyle = '#101c14';
  ctx.font = `700 ${Math.round(wPx * 0.42)}px "Yu Gothic", "Meiryo", sans-serif`;
  ctx.textAlign = 'center';
  const chars = ['ヨ', 'リ', 'ミ', 'チ'];
  chars.forEach((ch, i) => ctx.fillText(ch, wPx / 2, 130 + i * wPx * 0.5));
  ctx.fillStyle = '#0b2f4a';
  ctx.font = `700 ${Math.round(wPx * 0.3)}px "Yu Gothic", sans-serif`;
  ctx.fillText('24H', wPx / 2, hPx - 52);
  ctx.textAlign = 'left';
  return c;
}

// The box over the automatic door. It used to be a flat cyan quad at radiance 2.6,
// which is the single brightest thing on the facade and read as a blown-out
// lightbox from every street angle. It is a printed sign now: white ground, green
// 24 badge, and dim enough to sit with the fascia instead of fighting it.
function makeDoorSignCanvas(wPx = 512, hPx = 190) {
  const { c, ctx } = canvas(wPx, hPx);
  ctx.fillStyle = '#eef4ef';
  ctx.fillRect(0, 0, wPx, hPx);
  ctx.fillStyle = '#0f7a43';
  ctx.fillRect(0, 0, wPx, 7);
  ctx.fillRect(0, hPx - 7, wPx, 7);

  const r = 12;
  const bx = 16; const by = 26; const bw = 128; const bh = hPx - 52;
  ctx.fillStyle = '#17b561';
  ctx.beginPath();
  ctx.moveTo(bx + r, by);
  ctx.arcTo(bx + bw, by, bx + bw, by + bh, r);
  ctx.arcTo(bx + bw, by + bh, bx, by + bh, r);
  ctx.arcTo(bx, by + bh, bx, by, r);
  ctx.arcTo(bx, by, bx + bw, by, r);
  ctx.closePath();
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${Math.round(bh * 0.68)}px "Yu Gothic", "Meiryo", sans-serif`;
  ctx.fillText('24', bx + bw / 2, by + bh * 0.52);

  ctx.fillStyle = '#0d1a12';
  ctx.font = `700 ${Math.round(hPx * 0.34)}px "Yu Gothic", "Meiryo", "Noto Sans CJK JP", sans-serif`;
  ctx.fillText('時間営業', bx + bw + (wPx - bx - bw) / 2, hPx * 0.44);
  ctx.fillStyle = '#4a5a66';
  ctx.font = `600 ${Math.round(hPx * 0.16)}px "Yu Gothic", "Meiryo", sans-serif`;
  ctx.fillText('AUTO DOOR · 自動ドア', bx + bw + (wPx - bx - bw) / 2, hPx * 0.75);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  return c;
}

function makePosterAtlas(cols = 4, rows = 3, cell = 256) {
  const { c, ctx } = canvas(cols * cell, rows * cell);
  const rnd = mulberry(4);
  const paper = ['#f2e9d8', '#dce8f5', '#f7dfd8', '#e2f1de', '#efe0f4', '#f6ecd0'];
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const ox = col * cell + 6;
      const oy = r * cell + 6;
      const w = cell - 12;
      const h = cell - 12;
      ctx.fillStyle = paper[(r * 4 + col) % paper.length];
      ctx.fillRect(ox, oy, w, h);
      ctx.fillStyle = 'rgba(0,0,0,0.62)';
      ctx.fillRect(ox, oy + h * 0.68, w, h * 0.32);
      ctx.fillStyle = 'rgba(255,255,255,0.86)';
      for (let i = 0; i < 3; i++) ctx.fillRect(ox + 14, oy + h * 0.74 + i * 15, w * (0.4 + rnd() * 0.5), 7);
      ctx.fillStyle = `hsl(${(rnd() * 360) | 0},62%,52%)`;
      ctx.fillRect(ox + 10, oy + 10, w * (0.3 + rnd() * 0.4), h * 0.44);
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.strokeRect(ox + 0.5, oy + 0.5, w - 1, h - 1);
    }
  }
  return { texture: cvTex(c, { aniso: 4 }), cols, rows };
}

// A gondola that terminates in bare grey reads as a shop mid-fitout, and the end
// cap is the single largest flat surface facing the main aisle. Real konbini fill
// it with a promo poster. These are drawn portrait at the aspect the panel actually
// has: the shared poster atlas above is square and gets stretched onto landscape
// lightboxes, which is why every ad in the room currently reads as mush.
// Brand names here are the shop's own invented ones, same as the SKU labels.
function makeEndcapAtlas(cellW = 256, cellH = 341) {
  const art = [
    { bg: '#c8324a', paper: '#fff6e8', ink: '#3a1010', big: '新発売', sub: 'ポテ星 うましお', mark: 'bag' },
    { bg: '#1f4d3a', paper: '#f3f7e8', ink: '#12281e', big: 'おすすめ', sub: '冷たい珈琲 2本', mark: 'cup' },
    { bg: '#e0a11c', paper: '#fffaf0', ink: '#4a2c06', big: '本日', sub: 'ツナマヨおにぎり', mark: 'onigiri' },
    { bg: '#2f6f9c', paper: '#f2faff', ink: '#0e2a3c', big: 'ひんやり', sub: 'ソフトクリーム', mark: 'soft' },
    { bg: '#8a3b12', paper: '#fff3e2', ink: '#341404', big: 'おでん', sub: 'あったか5種', mark: 'pot' },
    { bg: '#6a3a9a', paper: '#f7f2ff', ink: '#26123c', big: '2倍', sub: 'ポイントデー', mark: 'coin' },
  ];
  const { c, ctx } = canvas(art.length * cellW, cellH);
  art.forEach((a, i) => {
    const ox = i * cellW;
    ctx.fillStyle = a.paper;
    ctx.fillRect(ox, 0, cellW, cellH);
    // headline band, sized so four kana still clear the cell at print scale
    ctx.fillStyle = a.bg;
    ctx.fillRect(ox, 0, cellW, cellH * 0.3);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = a.paper;
    ctx.font = `900 ${Math.round(cellW * (a.big.length > 3 ? 0.15 : 0.21))}px "Yu Gothic", sans-serif`;
    ctx.fillText(a.big, ox + cellW / 2, cellH * 0.15);

    // the product mark, drawn as one bold silhouette on a sunburst — the poster
    // grammar of a Japanese convenience store, and the reason the end cap reads
    // as food rather than as signage.
    const cx = ox + cellW / 2;
    const cy = cellH * 0.545;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = a.bg;
    for (let k = 0; k < 12; k++) {
      ctx.rotate(Math.PI / 6);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(cellW * 0.05, -cellW * 0.42);
      ctx.lineTo(-cellW * 0.05, -cellW * 0.42);
      ctx.closePath();
      ctx.globalAlpha = k % 2 ? 0.16 : 0.3;
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.fillStyle = a.ink;
    ctx.beginPath();
    ctx.arc(cx, cy, cellW * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = a.paper;
    ctx.fill();
    ctx.fillStyle = a.bg;
    const r = cellW * 0.2;
    if (a.mark === 'bag') {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.72, cy + r * 0.6);
      ctx.lineTo(cx - r * 0.5, cy - r * 0.66);
      ctx.quadraticCurveTo(cx, cy - r * 0.42, cx + r * 0.5, cy - r * 0.66);
      ctx.lineTo(cx + r * 0.72, cy + r * 0.6);
      ctx.quadraticCurveTo(cx, cy + r * 0.36, cx - r * 0.72, cy + r * 0.6);
      ctx.fill();
    } else if (a.mark === 'cup') {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.62, cy - r * 0.5);
      ctx.lineTo(cx + r * 0.62, cy - r * 0.5);
      ctx.lineTo(cx + r * 0.4, cy + r * 0.62);
      ctx.lineTo(cx - r * 0.4, cy + r * 0.62);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(cx - r * 0.7, cy - r * 0.66, r * 1.4, r * 0.18);
    } else if (a.mark === 'onigiri') {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.68);
      ctx.lineTo(cx + r * 0.72, cy + r * 0.5);
      ctx.lineTo(cx - r * 0.72, cy + r * 0.5);
      ctx.closePath();
      ctx.fill();
    } else if (a.mark === 'soft') {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.5, cy - r * 0.2);
      ctx.lineTo(cx + r * 0.5, cy - r * 0.2);
      ctx.lineTo(cx, cy + r * 0.68);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy - r * 0.42, r * 0.44, 0, Math.PI * 2);
      ctx.fill();
    } else if (a.mark === 'pot') {
      ctx.fillRect(cx - r * 0.66, cy - r * 0.3, r * 1.32, r * 0.86);
      ctx.fillRect(cx - r * 0.74, cy - r * 0.42, r * 1.48, r * 0.16);
      for (let k = -1; k <= 1; k++) ctx.fillRect(cx + k * r * 0.34 - 2, cy - r * 0.78, 4, r * 0.4);
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = a.paper;
      ctx.font = `900 ${Math.round(cellW * 0.13)}px "Yu Gothic", sans-serif`;
      ctx.fillText('P', cx, cy + r * 0.02);
      ctx.fillStyle = a.bg;
    }

    ctx.fillStyle = 'rgba(0,0,0,0.74)';
    ctx.fillRect(ox + cellW * 0.07, cellH * 0.775, cellW * 0.86, cellH * 0.095);
    ctx.fillStyle = a.paper;
    ctx.font = `700 ${Math.round(cellW * 0.072)}px "Yu Gothic", sans-serif`;
    ctx.fillText(a.sub, ox + cellW / 2, cellH * 0.8225);
    ctx.fillStyle = a.ink;
    ctx.font = `700 ${Math.round(cellW * 0.052)}px "Yu Gothic", sans-serif`;
    ctx.fillText('ヨリミチ・マート', ox + cellW / 2, cellH * 0.935);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'start';
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 1, 1, cellW - 2, cellH - 2);
  });
  return { texture: cvTex(c, { aniso: 4 }), cols: art.length, rows: 1 };
}

// The three back-lit cases on the west interior wall are landscape, so they cannot
// take the portrait end-cap art. The shared makePosterAtlas is abstract placeholder
// geometry — a random hsl block over a paper wash with three white bars — and at
// 0.86 m on a wall it read as a blank slide, which is what made the west wall look
// like a shop that had not opened yet. These are drawn with actual copy.
function makeWallAdAtlas(cellW = 384, cellH = 258) {
  const art = [
    { bg: '#1f4d3a', paper: '#f3f7e8', ink: '#12281e', big: '秋の味覚祭', price: '10%OFF', sub: 'おでん・あったか商品 全品', mark: 'pot' },
    { bg: '#c8324a', paper: '#fff6e8', ink: '#3a1010', big: '新発売', price: '138円', sub: 'ポテ星 うましお 新袋', mark: 'bag' },
    { bg: '#6a3a9a', paper: '#f7f2ff', ink: '#26123c', big: '毎月15日', price: '2倍', sub: 'ヨリミチポイントデー', mark: 'coin' },
  ];
  const { c, ctx } = canvas(art.length * cellW, cellH);
  art.forEach((a, i) => {
    const ox = i * cellW;
    ctx.fillStyle = a.paper;
    ctx.fillRect(ox, 0, cellW, cellH);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Fitted, not fixed. "10%OFF" at the nominal 0.24 * cellH is ~223 px wide inside
    // a 192 px column, so the leading "1" fell outside the atlas cell and the poster
    // advertised 0%OFF; the sub-line overflowed its own bar the same way. Every line
    // now shrinks until it actually fits the width it is drawn into.
    const fit = (text, px, maxW, weight = 900) => {
      let s = px;
      ctx.font = `${weight} ${Math.round(s)}px "Yu Gothic", sans-serif`;
      while (s > px * 0.45 && ctx.measureText(text).width > maxW) {
        s -= 1;
        ctx.font = `${weight} ${Math.round(s)}px "Yu Gothic", sans-serif`;
      }
    };

    // left column: headline, then the price at a size you can read from the aisle
    ctx.fillStyle = a.bg;
    ctx.fillRect(ox, 0, cellW * 0.5, cellH * 0.34);
    ctx.fillStyle = a.paper;
    fit(a.big, cellH * (a.big.length > 4 ? 0.13 : 0.16), cellW * 0.44);
    ctx.fillText(a.big, ox + cellW * 0.25, cellH * 0.17);
    ctx.fillStyle = a.ink;
    fit(a.price, cellH * 0.24, cellW * 0.44);
    ctx.fillText(a.price, ox + cellW * 0.25, cellH * 0.56);
    ctx.fillStyle = a.bg;
    ctx.fillRect(ox + cellW * 0.045, cellH * 0.7, cellW * 0.41, cellH * 0.11);
    ctx.fillStyle = a.paper;
    fit(a.sub, cellH * 0.072, cellW * 0.39, 700);
    ctx.fillText(a.sub, ox + cellW * 0.25, cellH * 0.755);

    // right column: the product silhouette on a 12-ray sunburst
    const mx = ox + cellW * 0.74;
    const my = cellH * 0.46;
    const r = cellH * 0.3;
    ctx.save();
    ctx.translate(mx, my);
    ctx.fillStyle = a.bg;
    for (let k = 0; k < 12; k++) {
      ctx.rotate(Math.PI / 6);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(cellH * 0.05, -cellH * 0.44);
      ctx.lineTo(-cellH * 0.05, -cellH * 0.44);
      ctx.closePath();
      ctx.globalAlpha = k % 2 ? 0.15 : 0.3;
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.fillStyle = a.paper;
    ctx.beginPath();
    ctx.arc(mx, my, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = a.bg;
    if (a.mark === 'bag') {
      ctx.beginPath();
      ctx.moveTo(mx - r * 0.72, my + r * 0.6);
      ctx.lineTo(mx - r * 0.5, my - r * 0.66);
      ctx.quadraticCurveTo(mx, my - r * 0.42, mx + r * 0.5, my - r * 0.66);
      ctx.lineTo(mx + r * 0.72, my + r * 0.6);
      ctx.quadraticCurveTo(mx, my + r * 0.36, mx - r * 0.72, my + r * 0.6);
      ctx.fill();
    } else if (a.mark === 'pot') {
      ctx.fillRect(mx - r * 0.66, my - r * 0.3, r * 1.32, r * 0.86);
      ctx.fillRect(mx - r * 0.74, my - r * 0.42, r * 1.48, r * 0.16);
      for (let k = -1; k <= 1; k++) ctx.fillRect(mx + k * r * 0.34 - 2, my - r * 0.78, 4, r * 0.4);
    } else {
      ctx.beginPath();
      ctx.arc(mx, my, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = a.paper;
      ctx.font = `900 ${Math.round(cellH * 0.2)}px "Yu Gothic", sans-serif`;
      ctx.fillText('P', mx, my + 1);
      ctx.fillStyle = a.bg;
    }

    ctx.fillStyle = a.ink;
    ctx.font = `700 ${Math.round(cellH * 0.062)}px "Yu Gothic", sans-serif`;
    ctx.fillText('ヨリミチ・マート 24H', ox + cellW * 0.74, cellH * 0.9);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'start';
    ctx.strokeStyle = 'rgba(0,0,0,0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 1, 1, cellW - 2, cellH - 2);
  });
  return { texture: cvTex(c, { aniso: 4 }), cols: art.length, rows: 1 };
}

// The tobacco and lottery wall behind the till. It was sampling a 4x3 abstract
// poster atlas with a 6-wide loop, so columns 4 and 5 read UVs past the atlas edge
// and clamped to whatever pixel the border held — two smeared cards in every row of
// a grid the customer sees directly. Six portrait cells drawn at the real aspect.
// Makers here are the shop's own invented names, same rule as every other label.
function makeTobaccoAtlas(cellW = 200, cellH = 262) {
  const art = [
    { bg: '#20262c', band: '#c8a24a', name: 'ヨリミチ', kind: 'マイルド 10', price: '500' },
    { bg: '#3a2a20', band: '#d8842c', name: 'ヨリミチ', kind: 'チェイサー 6', price: '480' },
    { bg: '#f4f1ea', band: '#1f4d3a', name: 'ヨリミチ', kind: 'メンソール 3', price: '520', dark: 1 },
    { bg: '#123a5e', band: '#7fd0ff', name: 'ロト 6', kind: '毎週 抽選中', price: '200', lot: 1 },
    { bg: '#8a1f2f', band: '#ffd873', name: 'ビッグ', kind: '高額当選 継続', price: '300', lot: 1 },
    { bg: '#efe7d2', band: '#c8324a', name: 'スクラッチ', kind: 'その場で当り', price: '200', dark: 1, lot: 1 },
  ];
  const { c, ctx } = canvas(art.length * cellW, cellH);
  art.forEach((a, i) => {
    const ox = i * cellW;
    ctx.fillStyle = a.bg;
    ctx.fillRect(ox, 0, cellW, cellH);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ink = a.dark ? '#2a2418' : '#f7f4ee';
    ctx.fillStyle = ink;
    ctx.font = `900 ${Math.round(cellW * 0.16)}px "Yu Gothic", sans-serif`;
    ctx.fillText(a.name, ox + cellW / 2, cellH * 0.22);
    ctx.fillStyle = a.band;
    ctx.fillRect(ox + cellW * 0.12, cellH * 0.31, cellW * 0.76, cellH * 0.015);
    ctx.font = `700 ${Math.round(cellW * 0.115)}px "Yu Gothic", sans-serif`;
    ctx.fillText(a.kind, ox + cellW / 2, cellH * 0.45);
    if (a.lot) {
      // a lottery / scratch card gets a mark instead of a carton silhouette
      ctx.strokeStyle = a.band;
      ctx.lineWidth = 5;
      ctx.strokeRect(ox + cellW * 0.26, cellH * 0.55, cellW * 0.48, cellH * 0.26);
      ctx.fillStyle = a.band;
      for (let k = 0; k < 3; k++) ctx.fillRect(ox + cellW * 0.32, cellH * (0.61 + k * 0.06), cellW * 0.36, 4);
    } else {
      ctx.fillStyle = a.band;
      ctx.fillRect(ox + cellW * 0.2, cellH * 0.56, cellW * 0.6, cellH * 0.22);
      ctx.fillStyle = ink;
      ctx.fillRect(ox + cellW * 0.2, cellH * 0.56, cellW * 0.6, cellH * 0.06);
      ctx.fillStyle = a.band;
      for (let k = 0; k < 4; k++) ctx.fillRect(ox + cellW * (0.26 + k * 0.15), cellH * 0.82, 5, cellH * 0.05);
    }
    ctx.fillStyle = a.band;
    ctx.font = `900 ${Math.round(cellW * 0.15)}px "Yu Gothic", sans-serif`;
    ctx.fillText(`¥ ${a.price}`, ox + cellW / 2, cellH * 0.93);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 1, 1, cellW - 2, cellH - 2);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'start';
  });
  return { texture: cvTex(c, { aniso: 4 }), cols: art.length, rows: 1 };
}

function makeCardboardCanvas(cell = 256) {
  const { c, ctx } = canvas(cell, cell);
  ctx.fillStyle = '#a8804d';
  ctx.fillRect(0, 0, cell, cell);
  const rnd = mulberry(77);
  for (let i = 0; i < 2400; i++) {
    const v = (rnd() - 0.5) * 26;
    ctx.fillStyle = `rgba(${168 + v | 0},${128 + v | 0},${77 + v | 0},0.5)`;
    ctx.fillRect(rnd() * cell, rnd() * cell, 2 + rnd() * 4, 1 + rnd() * 2);
  }
  // Corrugation. Without the flute the case reads as a flat tan quad; the lines
  // also give the eye a scale reference on a box that has no other detail.
  ctx.fillStyle = 'rgba(96,68,34,0.16)';
  for (let x = 0; x < cell; x += 5) ctx.fillRect(x, 0, 1.6, cell);
  ctx.fillStyle = 'rgba(226,200,158,0.10)';
  for (let x = 0; x < cell; x += 5) ctx.fillRect(x + 2.5, 0, 1.4, cell);
  // The lid seam and the two tape ends that close it.
  ctx.fillStyle = 'rgba(74,52,26,0.34)';
  ctx.fillRect(0, cell * 0.5 - 1, cell, 2);
  ctx.fillStyle = 'rgba(198,178,140,0.5)';
  ctx.fillRect(0, cell * 0.5 - 7, cell, 14);
  // A resin strap, lighter and harder than the tape, with the buckle crease.
  ctx.fillStyle = 'rgba(228,216,182,0.85)';
  ctx.fillRect(0, cell * 0.2, cell, cell * 0.075);
  ctx.fillStyle = 'rgba(120,90,50,0.35)';
  ctx.fillRect(0, cell * 0.2, cell, 3);
  ctx.fillRect(0, cell * 0.275 - 3, cell, 3);
  ctx.fillStyle = 'rgba(228,216,182,0.85)';
  ctx.fillRect(cell * 0.44, 0, cell * 0.075, cell);
  ctx.fillStyle = 'rgba(120,90,50,0.3)';
  ctx.fillRect(cell * 0.44, 0, 3, cell);
  ctx.fillRect(cell * 0.515 - 3, 0, 3, cell);
  ctx.font = `700 ${Math.round(cell * 0.11)}px "Yu Gothic", sans-serif`;
  ctx.fillStyle = 'rgba(58,42,24,0.82)';
  ctx.fillText('要冷蔵', cell * 0.06, cell * 0.14);
  ctx.fillText('生もの', cell * 0.06, cell * 0.78);
  // 取扱記号: this-way-up arrows and the keep-dry umbrella, stencilled black.
  ctx.strokeStyle = 'rgba(46,34,20,0.78)';
  ctx.lineWidth = Math.max(2, cell * 0.014);
  for (let i = 0; i < 2; i++) {
    const ax = cell * (0.7 + i * 0.13);
    const ay = cell * 0.72;
    ctx.beginPath();
    ctx.moveTo(ax, ay); ctx.lineTo(ax, ay - cell * 0.1);
    ctx.moveTo(ax - cell * 0.028, ay - cell * 0.07); ctx.lineTo(ax, ay - cell * 0.1);
    ctx.lineTo(ax + cell * 0.028, ay - cell * 0.07);
    ctx.stroke();
  }
  // A GS1-ish barcode, which is the single strongest cue that a brown rectangle
  // is a shipped case rather than a painted block.
  ctx.fillStyle = 'rgba(244,242,238,0.92)';
  ctx.fillRect(cell * 0.6, cell * 0.36, cell * 0.34, cell * 0.16);
  let bx = cell * 0.615;
  while (bx < cell * 0.925) {
    const w = 1 + rnd() * 3.2;
    ctx.fillStyle = 'rgba(18,20,24,0.9)';
    ctx.fillRect(bx, cell * 0.375, w, cell * 0.1);
    bx += w + 1 + rnd() * 2.6;
  }
  ctx.fillStyle = 'rgba(30,26,22,0.8)';
  ctx.font = `${Math.round(cell * 0.045)}px "Yu Gothic", sans-serif`;
  ctx.fillText('49 01234 567890', cell * 0.62, cell * 0.5);
  // Corner crush and a damp tide line: nothing arrives off the truck unmarked.
  blobs(ctx, cell, cell, 7, {
    rnd, minR: 6, maxR: 22, color: 'rgba(92,64,32,0.28)', drift: 0,
  });
  return c;
}

// The checkout is the one interior surface that is both lit and looked at, and a
// flat beige slab is why the register read as catalogue furniture from the door.
// Pale maple laminate with a long grain, a knot or two, and the stainless reveal
// that caps a laminate front at floor level.
function makeCounterPanelCanvas(cell = 512) {
  const { c, ctx } = canvas(cell);
  const rnd = mulberry(4407);
  const g = ctx.createLinearGradient(0, 0, 0, cell);
  g.addColorStop(0, '#ddc7a0');
  g.addColorStop(0.55, '#c9ab7d');
  g.addColorStop(1, '#b3956a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cell, cell);
  for (let i = 0; i < 300; i++) {
    const y = rnd() * cell;
    const w = cell * (0.18 + rnd() * 0.8);
    const x = rnd() * cell - w * 0.3;
    ctx.strokeStyle = `rgba(${118 + (rnd() * 44) | 0},${86 + (rnd() * 32) | 0},${52 + (rnd() * 26) | 0},${0.05 + rnd() * 0.1})`;
    ctx.lineWidth = 1 + rnd() * 2.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + w * 0.3, y + (rnd() - 0.5) * 8, x + w * 0.7, y + (rnd() - 0.5) * 8, x + w, y);
    ctx.stroke();
  }
  for (let i = 0; i < 4; i++) {
    const x = rnd() * cell;
    const y = rnd() * cell;
    for (let k = 1; k < 8; k++) {
      ctx.strokeStyle = `rgba(106,76,44,${0.11 - k * 0.012})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(x, y, k * 3.6, k * 1.6, 0.25, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.fillStyle = 'rgba(56,60,66,0.92)';
  ctx.fillRect(0, cell * 0.945, cell, cell * 0.055);
  return c;
}

// Hanging お会計 sign. Nothing above the register told you where to queue, and the
// queue is the one thing a convenience store always advertises.
function makeRegiSignCanvas(wPx = 512, hPx = 192) {
  const { c, ctx } = canvas(wPx, hPx);
  ctx.fillStyle = '#f2f6f3';
  ctx.fillRect(0, 0, wPx, hPx);
  ctx.fillStyle = '#17b561';
  ctx.fillRect(0, 0, wPx, hPx * 0.16);
  ctx.fillRect(0, hPx * 0.84, wPx, hPx * 0.16);
  ctx.fillStyle = '#0d1a12';
  ctx.font = `700 ${Math.round(hPx * 0.42)}px "Yu Gothic", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('お会計', wPx * 0.5, hPx * 0.52);
  ctx.font = `700 ${Math.round(hPx * 0.16)}px "Yu Gothic", sans-serif`;
  ctx.fillStyle = '#2f6f9e';
  ctx.fillText('レジ 1・2', wPx * 0.5, hPx * 0.74);
  return c;
}

// Both register displays were flat single-colour panes, which is why the checkout
// read as two empty picture frames hung over the counter. A konbini POS at eleven
// at night is the brightest small surface behind the till: a dark LCD with pale
// green line items and a running total. Drawn dark-on-dark with only the glyphs
// bright, so the emissive map glows where the text is instead of turning the whole
// pane into a lightbox the way the old solid teal did.
function makePosScreenCanvas(kind, wPx = 384, hPx = 240) {
  const { c, ctx } = canvas(wPx, hPx);
  ctx.fillStyle = '#04100b';
  ctx.fillRect(0, 0, wPx, hPx);
  const ink = '#8ff0c0';
  const dim = 'rgba(143,240,192,0.45)';
  const amber = '#ffd873';
  ctx.textBaseline = 'middle';
  const jp = (px, w = 700) => `${w} ${Math.round(px)}px "Yu Gothic", sans-serif`;
  if (kind === 'cust') {
    // customer-facing: the total is the only number the queue is actually reading
    ctx.fillStyle = dim;
    ctx.font = jp(hPx * 0.13);
    ctx.textAlign = 'left';
    ctx.fillText('合計', wPx * 0.07, hPx * 0.22);
    ctx.fillText('（税込）', wPx * 0.07, hPx * 0.4);
    ctx.fillStyle = ink;
    ctx.textAlign = 'right';
    ctx.font = jp(hPx * 0.38);
    ctx.fillText('¥ 6 8 2', wPx * 0.94, hPx * 0.63);
    ctx.textAlign = 'left';
    ctx.font = jp(hPx * 0.12);
    ctx.fillStyle = dim;
    ctx.fillText('お預かり', wPx * 0.07, hPx * 0.87);
    ctx.fillStyle = amber;
    ctx.textAlign = 'right';
    ctx.fillText('1,000 円', wPx * 0.94, hPx * 0.87);
  } else {
    // cashier side: a scrolling basket, a rule under the header, tender prompt
    ctx.strokeStyle = dim;
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, wPx - 8, hPx - 8);
    for (const yy of [0.2, 0.76]) {
      ctx.beginPath();
      ctx.moveTo(6, hPx * yy);
      ctx.lineTo(wPx - 6, hPx * yy);
      ctx.stroke();
    }
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    ctx.font = jp(hPx * 0.11);
    ctx.fillText('ヨリミチ・マート  レジ 1', wPx * 0.04, hPx * 0.105);
    const rows = [
      ['ポテ星 うましお', '138'], ['ツナマヨおにぎり', '150'], ['冷たい珈琲', '128'],
      ['カップ麺 みそ', '218'], ['ヨリゼリー 3個', '216'],
    ];
    ctx.font = jp(hPx * 0.1, 600);
    rows.forEach(([n, v], i) => {
      const y = hPx * (0.285 + i * 0.093);
      ctx.fillStyle = dim;
      ctx.textAlign = 'left';
      ctx.fillText(n, wPx * 0.05, y);
      ctx.fillStyle = ink;
      ctx.textAlign = 'right';
      ctx.fillText(v, wPx * 0.95, y);
    });
    ctx.fillStyle = ink;
    ctx.font = jp(hPx * 0.15);
    ctx.textAlign = 'left';
    ctx.fillText('合計 8 4 8', wPx * 0.05, hPx * 0.875);
    ctx.fillStyle = amber;
    ctx.textAlign = 'right';
    ctx.fillText('現金 / iD', wPx * 0.95, hPx * 0.875);
  }
  // scanlines: without them the pane reads as printed paper, not a lit panel
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  for (let y = 0; y < hPx; y += 3) ctx.fillRect(0, y, wPx, 1);
  return c;
}

function makeFloorMarkCanvas(wPx = 512, hPx = 128) {
  const { c, ctx } = canvas(wPx, hPx);
  ctx.clearRect(0, 0, wPx, hPx);
  ctx.fillStyle = 'rgba(226,232,238,0.92)';
  ctx.fillRect(14, 30, wPx * 0.36, hPx - 60);
  ctx.fillStyle = 'rgba(28,58,104,0.94)';
  ctx.font = `700 ${Math.round(hPx * 0.34)}px "Yu Gothic", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText('入口', 40, hPx * 0.52);
  ctx.fillStyle = 'rgba(236,240,246,0.88)';
  for (let i = 0; i < 9; i++) ctx.fillRect(wPx * 0.45 + i * 24, 18, 12, hPx - 36);
  return c;
}

// The downloaded tile set is a dark industrial paver, which turns the shop into a
// cave. A konbini floor is pale, glossy linoleum, so the interior gets its own.
// The grout has to be a real line: at 2 px and one shade off the tile the whole
// deck read as a single grey sheet, and a floor with no scale makes a 3.3 m room
// look infinite and an 8 m room look like a corridor.
function makeInteriorTileCanvas(cell = 512, tiles = 3) {
  const { c, ctx } = canvas(cell, cell);
  const rnd = mulberry(404);
  const step = cell / tiles;
  // Grout one step under the tile, not three. At #7e848c against a 230 tile the
  // grid line was the loudest thing on the floor, and a floor made of lines reads
  // as a hospital corridor instead of the warm pale linoleum a konbini actually has.
  ctx.fillStyle = '#a9aeb3';
  ctx.fillRect(0, 0, cell, cell);
  const g = 5;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const x = tx * step + g, y = ty * step + g, w = step - g * 2;
      const v = 226 + Math.round(rnd() * 16);
      // Warm neutral. rgb(v, v+3, v+8) biased blue, which is what pulled the whole
      // interior toward a cold cast under the 6500 K ceiling bands.
      ctx.fillStyle = `rgb(${v + 6},${v + 1},${v - 9})`;
      ctx.fillRect(x, y, w, w);
      // One corner catches the ceiling band, which is what stops a run of tiles
      // reading as a flat fill.
      const sheen = ctx.createLinearGradient(x, y, x + w, y + w);
      sheen.addColorStop(0, 'rgba(255,252,240,0.14)');
      sheen.addColorStop(0.45, 'rgba(255,250,238,0.03)');
      sheen.addColorStop(1, 'rgba(146,134,116,0.10)');
      ctx.fillStyle = sheen;
      ctx.fillRect(x, y, w, w);
      for (let i = 0; i < 190; i++) {
        const s = 196 + Math.round(rnd() * 58);
        ctx.fillStyle = `rgba(${s},${s},${s + 5},${0.14 + rnd() * 0.18})`;
        ctx.fillRect(x + rnd() * w, y + rnd() * w, 1.4, 1.4);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.fillRect(x, y, w, 2);
      ctx.fillStyle = 'rgba(90,96,104,0.22)';
      ctx.fillRect(x, y + w - 2, w, 2);
    }
  }
  return c;
}

// The ceiling is in frame in almost every interior shot and from the pavement
// through the glazing. A flat self-lit plane read as a slab of blue shadow; the
// 600 mm T-bar grid is what tells the eye the room is 3.3 m high.
function makeCeilingGridCanvas(cell = 512, tiles = 4) {
  const { c, ctx } = canvas(cell, cell);
  const rnd = mulberry(716);
  const step = cell / tiles;
  ctx.fillStyle = '#9aa1a9';
  ctx.fillRect(0, 0, cell, cell);
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const x = tx * step + 4, y = ty * step + 4, w = step - 8;
      const v = 212 + Math.round(rnd() * 18);
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
      ctx.fillRect(x, y, w, w);
      // Fissure pattern of an acoustic tile.
      ctx.fillStyle = 'rgba(148,156,166,0.34)';
      for (let i = 0; i < 110; i++) {
        ctx.fillRect(x + rnd() * (w - 6), y + rnd() * (w - 4), 1 + rnd() * 6, 1);
      }
      ctx.fillStyle = 'rgba(120,128,138,0.18)';
      for (let i = 0; i < 40; i++) {
        ctx.fillRect(x + rnd() * (w - 3), y + rnd() * (w - 3), 1, 1 + rnd() * 5);
      }
    }
  }
  // Runners lighter than the tile, so the grid reads as painted metal not grime.
  for (let i = 0; i <= tiles; i++) {
    ctx.fillStyle = '#b7bec5';
    ctx.fillRect(i * step - 3, 0, 6, cell);
    ctx.fillRect(0, i * step - 3, cell, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.30)';
    ctx.fillRect(i * step - 1, 0, 2, cell);
    ctx.fillRect(0, i * step - 1, cell, 2);
  }
  return c;
}

// ---------------------------------------------------------------- materials


function emissive(color, intensity, rough = 0.4) {
  return new MeshStandardMaterial({
    color: 0x101418, emissive: new Color(color), emissiveIntensity: intensity, roughness: rough,
  });
}

// A lit LCD: the panel itself stays near-black so the room's lights show on it as a
// dim reflection, and only the drawn glyphs self-illuminate through emissiveMap.
function posScreenMat(tex) {
  return new MeshStandardMaterial({
    color: 0x0a0d0f, map: tex, emissive: new Color(0xffffff), emissiveMap: tex,
    emissiveIntensity: 0.95, roughness: 0.26, metalness: 0.0,
  });
}

function glassMaterial() {
  return new MeshPhysicalMaterial({
    color: 0xd2e4ee,
    metalness: 0,
    roughness: 0.05,
    transparent: true,
    opacity: 0.3,
    envMapIntensity: 2.0,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    side: DoubleSide,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------- geometry

const wallPanel = (w, h, d, x, y, z) => boxAt(w, h, d, x, y, z, { metres: 2.4 });

// Gondola run: carcass + deep back stock (atlas) + price rails + header cards,
// plus the slot list that products.js fills with real merchandise. Both faces
// merchandise, because an island that is stocked on one side reads as a set.
function shelfRun({
  units = 4, unitW = 1.02, levels = 4, depth = 0.56, height = SHELF_H,
  atlas, rails, headers, banner, cat = 'drink', seed = 0, rack = true, ceiling = 3.3,
}) {
  const carcass = [];
  const stock = [];
  const rail = [];
  const cards = [];
  const skins = [];
  const slots = [];
  const H = height;
  const { cols, rows } = atlas;
  let ci = (seed | 0) % (cols * rows);
  const levelGap = (H - 0.36) / Math.max(1, levels - 1);
  const face = depth / 2;                       // products.js maps slot.d/2 here
  const railSegs = Math.max(1, Math.round(unitW / 0.6));
  const railRow = rails.rowOf[CATS[cat].rail];
  const headCell = headers.cellOf[CATS[cat].header] ?? 0;
  for (let u = 0; u < units; u++) {
    const cx = (u - (units - 1) / 2) * (unitW + 0.04);
    // Centre column rather than a back panel: each face needs a wall behind its
    // second row, and the column is what a real island has in the middle.
    // Centre back wall, thin along z and wide along x: each face needs a wall
    // behind its second row. Getting the two dimensions the other way round left a
    // pillar standing in the middle of every bay.
    carcass.push(boxAt(unitW * 0.93, H, 0.05, cx, H / 2 + 0.06, 0, { metres: 1 }));
    carcass.push(boxAt(unitW, 0.12, depth, cx, 0.12, 0, { metres: 1 }));
    // Side panels only at the ends of the run. Panelled between every bay, each
    // 0.56 m deep divider sat in front of its neighbour's merchandise.
    if (u === 0) carcass.push(boxAt(0.035, H, depth, cx - unitW / 2, H / 2, 0, { metres: 1 }));
    if (u === units - 1) carcass.push(boxAt(0.035, H, depth, cx + unitW / 2, H / 2, 0, { metres: 1 }));
    // The end skin: a full-face printed panel on the outward-facing end, bottom
    // anchored. It replaced a half-metre poster stuck in the middle of a bare grey
    // panel — the largest flat surface facing the main aisle was also the only
    // unpainted one in the room. The cell is drawn at 1:4 and cropped from the
    // bottom up, so a short fixture crops the art instead of stretching it.
    if (banner && (u === 0 || u === units - 1)) {
      const sgn = u === 0 ? -1 : 1;
      const pw = Math.min(depth * 0.95, 0.54);
      const ph = Math.min(H * 0.97, pw * 4);
      const cell = banner.cellOf[CATS[cat].header] ?? 0;
      const g = atlasUV(new PlaneGeometry(pw, ph), cell, 0, banner.cols, banner.rows, ph / (pw * 4));
      g.rotateY(sgn * Math.PI / 2);
      g.translate(cx + sgn * (unitW / 2 + 0.021), 0.05 + ph / 2, 0);
      skins.push(g);
    }
    for (let l = 0; l < levels; l++) {
      const y = 0.28 + l * levelGap;
      const fh = levelGap - 0.07;
      carcass.push(boxAt(unitW, 0.024, depth, cx, y, 0, { metres: 1 }));
      for (const side of [1, -1]) {
        carcass.push(boxAt(unitW, 0.045, 0.014, cx, y - 0.032, side * (face - 0.005), { metres: 1 }));
        // Back stock stays flat: nobody reaches past the third row, and a printed
        // carton wall there is indistinguishable from real deep stock. The atlas
        // cell draws its packages standing on the cell's own bottom edge, so the
        // card is anchored to the board and sized to the cell's own proportion —
        // a taller card stretches the cartons, a shorter one floats their shelf
        // line above the real board, which is what read as duplicate boards.
        // A tall bay is stocked in bands, so the backdrop is tiled rather than
        // stretched: each card is one atlas cell at its own proportion and the
        // stack fills the gap. A single card scaled to fit left a three-level
        // gondola reading as an empty dark box.
        const cw2 = unitW * 0.93;
        const full = cw2 * (144 / 384);
        const head = Math.min(levelGap, H + 0.02 - (y + 0.012));
        for (let up = 0; up < head - 0.02; up += full) {
          const seg = Math.min(full, head - up);
          const g = atlasUV(new PlaneGeometry(cw2, seg), ci % cols, Math.floor(ci / cols), cols, rows, seg / full);
          if (side < 0) g.rotateY(Math.PI);
          g.translate(cx, y + 0.012 + up + seg / 2, side * 0.045);
          stock.push(g);
          ci = (ci + 1) % (cols * rows);
        }
        for (let k = 0; k < railSegs; k++) {
          const rg = atlasUV(
            new PlaneGeometry(unitW / railSegs, 0.05),
            (u * railSegs + k) % rails.cols, railRow, rails.cols, rails.rows,
          );
          if (side < 0) rg.rotateY(Math.PI);
          rg.translate(cx - unitW / 2 + (k + 0.5) * (unitW / railSegs), y - 0.03, side * (face + 0.004));
          rail.push(rg);
        }
        slots.push({
          lx: cx, y: y + 0.012, side, cat,
          w: unitW * 0.93, d: depth, maxH: fh, seed: ci + l * 3 + u * 7,
          // the bay's index and its board index, which is how a brand family
          // knows where to start its run of flavours down this column
          u, l,
        });
      }
    }
    for (const side of [1, -1]) {
      const hg = atlasUV(new PlaneGeometry(unitW * 0.84, unitW * 0.21), headCell, 0, headers.cols, headers.rows);
      if (side < 0) hg.rotateY(Math.PI);
      hg.translate(cx, H + 0.16, side * (face - 0.02));
      cards.push(hg);
    }
    // Top stock rack. The shelf band stays — a gondola that simply stops in midair
    // reads as unfinished joinery — but the delivery cases that used to sit on it do
    // not. They were the single largest block of unpriced geometry in the room, they
    // wore the same 要冷蔵 print on every fixture so the ceiling line read as one
    // grey-brown band, and at rackY = H + 0.36 they stood directly under the
    // fluorescent panels and shadowed the top two boards, which is the glare the
    // interior shots kept fighting.
    if (rack) {
      const rackY = H + 0.36;
      if (rackY + 0.44 < ceiling - 0.06) {
        carcass.push(boxAt(unitW, 0.028, depth * 0.9, cx, rackY, 0, { metres: 1 }));
        carcass.push(boxAt(unitW, 0.06, 0.02, cx, rackY + 0.03, -face + 0.02, { metres: 1 }));
      }
    }
  }
  return {
    carcass: merge(carcass), stock: merge(stock), rail: merge(rail),
    cards: merge(cards), skins: merge(skins), slots,
  };
}

export function buildStore(sets, chipsPrint, refPrint) {
  const group = new Group();
  group.name = 'konbini';
  const rnd = mulberry(20261119);

  const product = makeProductAtlas(5);
  const chill = makeProductAtlas(21, 8, 4, 256);
  const posters = makePosterAtlas();
  const skuAtlas = makeSkuAtlas(90210);
  const rails = makeRailAtlas();
  const headers = makeHeaderAtlas();
  const banner = makeEndBannerAtlas();
  const endcap = makeEndcapAtlas();
  const wallAds = makeWallAdAtlas();
  const tobacco = makeTobaccoAtlas();
  const doorSignTex = cvTex(makeDoorSignCanvas());
  const doorL = SITE.door.x0;
  const doorR = SITE.door.x1;
  const doorMid = (doorL + doorR) / 2;

  const mats = {
    wall: applyPbr(
      makeWetSolid({ color: 0xe9e6de, roughness: 0.78, metalness: 0.02, wetBias: 0.62, wetDark: 0.6, wetRough: 0.24, envIntensity: 0.85 }),
      sets.wall, { normalScale: 0.7 },
    ),
    plinth: applyPbr(
      makeWetSolid({ color: 0x4b4e55, roughness: 0.5, metalness: 0.14, wetBias: 0.95, wetDark: 0.5, wetRough: 0.16, envIntensity: 1.15 }),
      sets.grate, { normalScale: 0.45 },
    ),
    trim: new MeshStandardMaterial({ color: 0x9ca2a8, roughness: 0.34, metalness: 0.82, envMapIntensity: 1.1 }),
    dark: new MeshStandardMaterial({ color: 0x30363f, roughness: 0.48, metalness: 0.55, envMapIntensity: 0.95 }),
    roof: new MeshStandardMaterial({ color: 0x5d6167, roughness: 0.84, metalness: 0.1, envMapIntensity: 0.7 }),
    glass: glassMaterial(),
    // Display glass on a chilled case is not storefront glazing. mats.glass is
    // DoubleSide at opacity 0.3 with envMapIntensity 2, so a ray through a door box
    // composited two pale, environment-washed faces and the drink run behind them
    // came out as a milky smear from the aisle. One face, low opacity, low env: the
    // bottles are the subject, the glass is just a reflection on top of them.
    caseGlass: new MeshPhysicalMaterial({
      color: 0xeef6fb, metalness: 0, roughness: 0.06, transparent: true, opacity: 0.14,
      envMapIntensity: 0.5, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false,
    }),
    // Gondola white, not printer paper. At 0xe9ebee the carcass caught enough of
    // the ceiling panels to clip, and a clipped shelf edge takes the colour out of
    // every package standing in front of it.
    shelf: new MeshStandardMaterial({ color: 0xc7cbcd, roughness: 0.62, metalness: 0.08, envMapIntensity: 0.7 }),
    floor: new MeshStandardMaterial({
      map: cvTex(makeInteriorTileCanvas(), { aniso: 8, repeat: [1, 1] }),
      color: 0xdadde0, roughness: 0.2, metalness: 0.02, envMapIntensity: 1.0,
    }),
    // Plasterboard lining: the shell carries the exterior stucco map on both faces,
    // and that brown render is what made the shop read as a cave from inside. Held
    // at 0.87 grey so the ceiling stays a light source rather than a blown highlight.
    liner: new MeshStandardMaterial({ color: 0xdcdfe3, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.55 }),
    product: new MeshStandardMaterial({ map: product.texture, roughness: 0.58, metalness: 0.02, envMapIntensity: 0.7 }),
    // The deep-stock backdrop behind each bay. It reuses the product atlas, whose
    // cells are individually drawn cartons, so on a full run it tiled a crisp
    // checkerboard of bright tan and dark brown boxes behind every shelf — which is
    // exactly the 箱子 the user asked to see gone, just moved off the top rack and
    // onto the back wall. Multiplying the map down to a warm grey and pulling the
    // emissive back flattens that contrast: the backdrop stops being legible as
    // cartons and reads as shadowed depth, which is what actually sits behind a
    // faced row. The merchandise in front keeps mats.product and now pops against it.
    stockBack: new MeshStandardMaterial({
      color: 0x8d867b, map: product.texture, roughness: 0.9, metalness: 0.0,
      envMapIntensity: 0.35,
      emissive: new Color(0xffffff), emissiveMap: product.texture, emissiveIntensity: 0.05,
    }),
    chill: new MeshStandardMaterial({
      map: chill.texture, roughness: 0.28, metalness: 0.05,
      emissive: new Color(0x9fdcff), emissiveIntensity: 0.3, emissiveMap: chill.texture, envMapIntensity: 0.9,
    }),
    // The four merchandise buckets. Only `label` carries the print; the others are
    // flat-shaded by vertex colour, which is what lets a bottle show PET above its
    // label band and a can lid show aluminium without a second texture.
    skuLabel: new MeshStandardMaterial({ map: skuAtlas.texture, roughness: 0.44, metalness: 0.02, envMapIntensity: 0.95 }),
    snackFilm: new MeshPhysicalMaterial({
      map: skuAtlas.texture, roughness: 0.38, metalness: 0.03,
      clearcoat: 0.62, clearcoatRoughness: 0.24, ior: 1.46, envMapIntensity: 0.95,
    }),
    chipFilm: new MeshPhysicalMaterial({
      map: chipsPrint.map, roughnessMap: chipsPrint.roughnessMap,
      color: 0xffffff, roughness: 0.36, metalness: 0.08,
      clearcoat: 0.78, clearcoatRoughness: 0.21,
      clearcoatRoughnessMap: chipsPrint.roughnessMap,
      ior: 1.46, envMapIntensity: 0.85,
    }),
    refFilm: new MeshPhysicalMaterial({
      map: refPrint.map, roughnessMap: refPrint.roughnessMap,
      color: 0xffffff, roughness: 0.32, metalness: 0.02,
      clearcoat: 0.82, clearcoatRoughness: 0.18,
      clearcoatRoughnessMap: refPrint.roughnessMap,
      ior: 1.46, envMapIntensity: 0.8,
    }),
    skuSkin: new MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.0, envMapIntensity: 1.6 }),
    skuCap: new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.06, envMapIntensity: 1.0 }),
    skuMetal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.86, envMapIntensity: 1.5 }),
    rail: new MeshStandardMaterial({
      map: rails.texture, roughness: 0.5,
      emissive: new Color(0xffffff), emissiveIntensity: 0.14, emissiveMap: rails.texture, envMapIntensity: 0.7,
    }),
    header: new MeshStandardMaterial({ map: headers.texture, roughness: 0.55 }),
    poster: new MeshStandardMaterial({ map: posters.texture, roughness: 0.62 }),
    endSkin: new MeshStandardMaterial({ map: banner.texture, roughness: 0.66 }),
    tobacco: new MeshStandardMaterial({ map: tobacco.texture, roughness: 0.42 }),
    card: new MeshStandardMaterial({ map: cvTex(makeCardboardCanvas(), { aniso: 4, repeat: [1, 1] }), roughness: 0.86 }),
    counter: new MeshStandardMaterial({
      map: cvTex(makeCounterPanelCanvas(), { aniso: 8, repeat: [1, 1] }),
      roughness: 0.4, metalness: 0.05, envMapIntensity: 0.8,
    }),
    counterTop: new MeshStandardMaterial({ color: 0xe7e2d8, roughness: 0.28, metalness: 0.08, envMapIntensity: 1.0 }),
    sign: new MeshStandardMaterial({
      map: cvTex(makeSignCanvas(), { aniso: 8 }),
      emissiveMap: cvTex(makeSignCanvas(), { aniso: 8 }),
      emissive: new Color(0xffffff), emissiveIntensity: 0.62, roughness: 0.42,
    }),
    blade: new MeshStandardMaterial({
      map: cvTex(makeBladeCanvas(), { aniso: 4 }),
      emissiveMap: cvTex(makeBladeCanvas(), { aniso: 4 }),
      emissive: new Color(0xffffff), emissiveIntensity: 0.72, roughness: 0.4,
      // A blade sign projects from the wall and is read from both sides; single-sided
      // made it vanish when viewed from the approach down the main road.
      side: DoubleSide,
    }),
    // A 0.05 m bar at radiance 2.4 is a laser: every tube on the ceiling bloomed
    // into a cloud that filled the whole shopfront. A wider, dimmer luminaire reads
    // as the same light without clipping.
    strip: emissive(0xfff4dc, 0.7),
    // The recessed louvre's steel housing. Without it the emissive bar hangs in
    // mid-air 6 cm under a diffuse slab and reads as a pasted white stripe.
    fixture: new MeshStandardMaterial({ color: 0xaeb4ba, roughness: 0.42, metalness: 0.42, envMapIntensity: 0.6 }),
    h24: new MeshStandardMaterial({
      map: doorSignTex, emissiveMap: doorSignTex,
      emissive: new Color(0xffffff), emissiveIntensity: 0.62, roughness: 0.42,
    }),
    lamp: emissive(0xfff0d2, 3.4, 0.3),
  };

  const parts = { wall: [], plinth: [], trim: [], dark: [], roof: [], card: [], glass: [], glow: [] };

  // ------------------------------------------------------------------ shell
  const frontSolid = GLASS_X0 - S.x0;
  parts.wall.push(wallPanel(frontSolid, E.parapet - E.plinth, 0.24, S.x0 + frontSolid / 2, E.plinth + (E.parapet - E.plinth) / 2, FRONT - 0.12));

  const glazingFront = (x0, x1) => {
    if (x1 - x0 < 0.12) return;
    parts.glass.push(boxAt(x1 - x0, GLZ_H, 0.03, (x0 + x1) / 2, E.plinth + GLZ_H / 2, FRONT - 0.04));
    parts.trim.push(boxAt(0.07, GLZ_H + 0.06, 0.09, x0, E.plinth + GLZ_H / 2, FRONT - 0.02));
    parts.trim.push(boxAt(0.07, GLZ_H + 0.06, 0.09, x1, E.plinth + GLZ_H / 2, FRONT - 0.02));
    for (let x = x0 + 1.55; x < x1 - 0.9; x += 1.55) {
      parts.trim.push(boxAt(0.05, GLZ_H, 0.07, x, E.plinth + GLZ_H / 2, FRONT - 0.02));
    }
  };
  glazingFront(GLASS_X0, doorL);
  glazingFront(doorR, S.x1 - 0.05);

  // corner glazing on the side street
  {
    // The 4.2 m solid east panel occupies z -9..-4.8 (S.z0 + 4.2). Starting the
  // glazing at -8.55 buried 3.75 m of it inside that wall; start where the wall ends.
  const zEnd = S.z0 + 4.2;
    const len = GLASS_Z1 - zEnd;
    parts.glass.push(boxAt(0.03, GLZ_H, len, S.x1 - 0.04, E.plinth + GLZ_H / 2, zEnd + len / 2));
    parts.trim.push(boxAt(0.09, GLZ_H + 0.06, 0.07, S.x1 - 0.02, E.plinth + GLZ_H / 2, GLASS_Z1));
    for (let z = GLASS_Z1 - 1.6; z > zEnd + 0.6; z -= 1.6) {
      parts.trim.push(boxAt(0.07, GLZ_H, 0.05, S.x1 - 0.02, E.plinth + GLZ_H / 2, z));
    }
    parts.wall.push(wallPanel(0.24, E.parapet - E.plinth, 4.2, S.x1 - 0.12, E.plinth + (E.parapet - E.plinth) / 2, S.z0 + 2.1));
  }

  parts.wall.push(wallPanel(W, E.parapet, 0.24, 0, E.parapet / 2, S.z0 + 0.12));
  parts.wall.push(wallPanel(0.24, E.parapet, D, S.x0 + 0.12, E.parapet / 2, CZ));
  // spandrel between glazing head and fascia
  parts.wall.push(wallPanel(
    W - frontSolid - 0.3, E.fasciaTop - E.glassTop, 0.26,
    S.x0 + frontSolid + (W - frontSolid) / 2 + 0.15, (E.glassTop + E.fasciaTop) / 2, FRONT - 0.13,
  ));

  // plinth + step
  parts.plinth.push(wallPanel(W + 0.16, E.plinth, D + 0.16, 0, E.plinth / 2, CZ - 0.04));
  // The pavement in front is at SITE.curb.height (0.15), so a 0.07 m stoop was
  // entirely inside it. Land its top on the plinth instead.
  parts.plinth.push(wallPanel(doorR - doorL + 1.2, 0.07, 0.55, doorMid, SITE.curb.height + 0.035, FRONT + 0.34));

  // fascia band + roof slab + parapet cap
  // The band runs all the way to the parapet: leaving it at 4.06 open-faced the front
  // of the roof slab, so the elevation above the sign was a dark hole.
  parts.wall.push(boxAt(W + 0.28, E.parapet - E.glassTop, 0.3, 0, (E.glassTop + E.parapet) / 2, FRONT + 0.04, { metres: 2.2 }));
  parts.wall.push(boxAt(0.3, E.parapet - E.glassTop, D + 0.1, S.x1 + 0.14, (E.glassTop + E.parapet) / 2, CZ, { metres: 2.2 }));
  parts.roof.push(boxAt(W + 0.5, 0.22, D + 0.5, 0, E.roofSlab - 0.11, CZ, { metres: 3 }));
  parts.trim.push(boxAt(W + 0.44, 0.08, 0.34, 0, E.roofSlab + 0.02, FRONT + 0.06, { metres: 1.6 }));
  parts.trim.push(boxAt(0.34, 0.08, D + 0.44, S.x1 + 0.12, E.roofSlab + 0.02, CZ, { metres: 1.6 }));
  parts.trim.push(boxAt(W + 0.44, 0.08, 0.34, 0, E.roofSlab + 0.02, S.z0 - 0.06, { metres: 1.6 }));
  parts.trim.push(boxAt(0.34, 0.08, D + 0.44, S.x0 - 0.12, E.roofSlab + 0.02, CZ, { metres: 1.6 }));

  // rooftop plant
  for (let i = 0; i < 3; i++) {
    const x = -4.4 + i * 1.6;
    parts.dark.push(boxAt(0.9, 0.6, 0.62, x, E.roofSlab + 0.3, -6.2, { metres: 1 }));
    parts.dark.push(metricUV(cylinder(0.2, 0.2, 0.42, 12), 0.5).translate(x, E.roofSlab + 0.82, -6.2));
  }
  parts.dark.push(boxAt(1.5, 0.42, 1.1, 3.4, E.roofSlab + 0.21, -5.4, { metres: 1 }));
  parts.trim.push(metricUV(cylinder(0.03, 0.045, 2.2, 8), 0.4).translate(5.6, E.roofSlab + 1.1, -7.6));
  // exhaust grille on the west wall
  parts.dark.push(boxAt(0.06, 0.7, 0.9, S.x0 + 0.26, 3.9, -3.4, { metres: 1 }));

  // ------------------------------------------------------------------ awning
  {
    const cw = W - 1.2;
    const y = SITE.canopy.y0;
    const zc = FRONT + 1.0;
    parts.dark.push(boxAt(cw, 0.14, 1.9, -0.4, y + 0.34, zc, { metres: 1.4 }));
    parts.trim.push(boxAt(cw + 0.12, 0.1, 0.1, -0.4, y + 0.24, zc + 0.92, { metres: 1 }));
    // striped valance
    const val = boxAt(cw, 0.36, 0.05, -0.4, y + 0.12, zc + 0.96, { metres: 0.6 });
    parts.dark.push(val);
    // Awning braces: shallow tension rods off the wall to the outer edge. The old
    // pair stood a metre tall at the fascia's own depth and leaned up past y 4.9,
    // so from the pavement each one drew a black diagonal straight through the
    // green panels of the sign band. Everything here stays under 4.04, which is
    // 0.06 below the sign's bottom edge.
    for (const x of [-5.9, -0.45, 5.0]) {
      parts.trim.push(metricUV(tube([[x, 4.02, FRONT + 0.26], [x, 3.7, zc + 0.86]], 0.026, 8, 6), 0.3));
      parts.trim.push(boxAt(0.13, 0.13, 0.06, x, 4.0, FRONT + 0.22, { metres: 0.6 }));
    }
    for (let x = -5.4; x <= 4.6; x += 1.35) {
      parts.trim.push(metricUV(cylinder(0.075, 0.075, 0.07, 10), 0.2).translate(x, y + 0.02, zc + 0.28));
      parts.glow.push(new (PlaneGeometry)(0.12, 0.12).rotateX(Math.PI / 2).translate(x, y - 0.03, zc + 0.28));
    }
  }

  // ------------------------------------------------------------------ signage
  const signs = [];
  {
    // Mounted high on the fascia, not in the 3.34-4.06 band: the awning's outer edge
    // is 2 m out at eye level, and from the pavement its sight line crosses the wall
    // face at y ~ 3.9, which used to swallow the entire lettering.
    const signH = 0.88;
    const band = new PlaneGeometry(W + 0.28, signH);
    const bm = new Mesh(band, mats.sign);
    bm.position.set(0, 4.54, FRONT + 0.2);
    bm.name = 'fasciaSign';
    signs.push(bm);

    const blade = new PlaneGeometry(0.9, 2.3);
    const lm = new Mesh(blade, mats.blade);
    lm.position.set(S.x1 + 0.32, 3.0, -1.75);
    lm.rotation.y = Math.PI / 2;
    lm.name = 'cornerBlade';
    signs.push(lm);

    const h24 = new Mesh(new PlaneGeometry(0.92, 0.34), mats.h24);
    h24.position.set(doorMid, E.glassTop - 0.36, FRONT + 0.22);
    h24.name = 'h24sign';
    signs.push(h24);
    parts.dark.push(boxAt(1.05, 0.44, 0.14, doorMid, E.glassTop - 0.36, FRONT + 0.14, { metres: 1 }));

    // lit poster cases on the west solid wall
    for (let i = 0; i < 3; i++) {
      parts.dark.push(boxAt(0.07, 0.66, 0.94, S.x0 + 0.3, 2.1, -1.5 - i * 1.2, { metres: 1 }));
      const g = atlasUV(new PlaneGeometry(0.86, 0.58), i % wallAds.cols, 0, wallAds.cols, wallAds.rows);
      const m = new Mesh(g, new MeshStandardMaterial({
        map: wallAds.texture, emissive: new Color(0xffffff), emissiveIntensity: 0.95, emissiveMap: wallAds.texture, roughness: 0.4,
      }));
      // rotation.y must be +90°, not -90°. A plane's normal is +Z, so -90° aims it
      // down -X, straight into the wall: FrontSide culled it from every angle inside
      // the shop and the three cases showed up as empty dark boxes on the west wall.
      // +90° aims it into the room and puts the texture's right edge on -Z, which is
      // the viewer's right, so the copy reads normally instead of mirrored.
      m.rotation.y = Math.PI / 2;
      // In front of the bezel's room-facing face (-6.665), not inside the frame box.
      m.position.set(S.x0 + 0.345, 2.1, -1.5 - i * 1.2);
      m.name = 'posterCase';
      signs.push(m);
    }
  }

  // ------------------------------------------------------------------ west flank
  // The service elevation faces the block away from the side road, and it was the
  // one wall in the scene with nothing on it and nothing lit on it, so from the
  // corner camera the shop simply stopped into a black plane. Back-lit 告知板 over
  // the pavement, a delivery door under a security lamp, a cast downpipe, and the
  // condensers every actual Japanese shop bolts to the wall behind its chilled cases.
  {
    const wx = S.x0;
    for (const [z, cell] of [[-1.5, 1], [-2.8, 3]]) {
      parts.dark.push(boxAt(0.1, 0.92, 0.72, wx - 0.05, 2.34, z, { metres: 0.9 }));
      const g = atlasUV(new PlaneGeometry(0.64, 0.84), cell % endcap.cols, 0, endcap.cols, endcap.rows);
      const m = new Mesh(g, new MeshStandardMaterial({
        map: endcap.texture, emissiveMap: endcap.texture, emissive: new Color(0xffffff),
        emissiveIntensity: 1.15, roughness: 0.36, side: DoubleSide,
      }));
      m.rotation.y = -Math.PI / 2;
      m.position.set(wx - 0.104, 2.34, z);
      m.name = 'flankLightbox';
      signs.push(m);
    }

    // delivery door: leaf, transom frame, and the lit pane over it
    parts.dark.push(boxAt(0.09, 1.86, 0.92, wx - 0.045, 0.93, -4.6, { metres: 1 }));
    parts.dark.push(boxAt(0.09, 0.3, 0.92, wx - 0.045, 2.04, -4.6, { metres: 1 }));
    parts.trim.push(boxAt(0.16, 0.07, 1.08, wx - 0.08, 2.24, -4.6, { metres: 1 }));
    parts.trim.push(boxAt(0.05, 0.2, 0.05, wx - 0.09, 1.12, -4.22, { metres: 1 }));
    const transom = new Mesh(new PlaneGeometry(0.76, 0.2), emissive(0xffe6bd, 1.05, 0.5));
    transom.rotation.y = -Math.PI / 2;
    transom.position.set(wx - 0.1, 2.04, -4.6);
    signs.push(transom);

    // security lamp on the bracket over the door
    parts.trim.push(metricUV(cylinder(0.026, 0.026, 0.42, 6), 0.3).rotateX(Math.PI / 2).translate(wx - 0.24, 2.72, -4.6));
    parts.dark.push(boxAt(0.3, 0.12, 0.22, wx - 0.46, 2.62, -4.6, { metres: 0.8 }));
    const lampFace = new Mesh(new PlaneGeometry(0.2, 0.14), emissive(0xfff2d4, 2.4, 0.3));
    lampFace.rotation.set(Math.PI / 2, 0, -Math.PI / 2);
    lampFace.position.set(wx - 0.46, 2.55, -4.6);
    signs.push(lampFace);

    // cast-iron downpipe with its offset collars
    parts.trim.push(metricUV(cylinder(0.072, 0.072, E.parapet - 0.1, 10), 0.5).translate(wx - 0.1, (E.parapet - 0.1) / 2 + 0.05, -0.42));
    for (const py of [1.4, 3.1, 4.7]) {
      parts.trim.push(metricUV(cylinder(0.092, 0.092, 0.14, 10), 0.5).translate(wx - 0.1, py, -0.42));
    }

    // condensers, and the refrigerant run between them and the door
    for (const z of [-6.05, -7.0]) {
      parts.dark.push(boxAt(0.32, 0.62, 0.86, wx - 0.19, 0.62, z, { metres: 0.9 }));
      parts.trim.push(metricUV(cylinder(0.25, 0.25, 0.05, 14), 0.4).rotateZ(Math.PI / 2).translate(wx - 0.36, 0.66, z));
      parts.trim.push(metricUV(cylinder(0.024, 0.024, 0.5, 6), 0.3).translate(wx - 0.3, 0.98, z + 0.3));
    }
    parts.trim.push(metricUV(cylinder(0.02, 0.02, 1.5, 6), 0.3).rotateX(Math.PI / 2).translate(wx - 0.3, 1.06, -5.3));
  }

  // ------------------------------------------------------------------ doors
  const doorPanels = [];
  {
    const dw = (doorR - doorL) / 2;
    const mk = (side) => {
      const g = new Group();
      const pane = boxAt(dw - 0.05, GLZ_H - 0.26, 0.03, 0, 0, 0);
      g.add(new Mesh(pane, mats.glass));
      g.add(new Mesh(merge([
        boxAt(dw, 0.07, 0.07, 0, (GLZ_H - 0.26) / 2, 0),
        boxAt(dw, 0.07, 0.07, 0, -(GLZ_H - 0.26) / 2, 0),
        boxAt(0.07, GLZ_H - 0.2, 0.07, side * (dw / 2 - 0.03), 0, 0),
        boxAt(0.045, GLZ_H - 0.3, 0.05, -side * (dw / 2 - 0.07), 0, 0.012),
      ]), mats.trim));
      const band = boxAt(dw - 0.12, 0.15, 0.006, 0, 0.12, 0.022);
      g.add(new Mesh(band, new MeshStandardMaterial({ color: 0x2a6fb5, roughness: 0.5, emissive: new Color(0x0a2a44), emissiveIntensity: 0.5 })));
      g.position.set(side < 0 ? doorL + dw / 2 : doorR - dw / 2, E.plinth + GLZ_H / 2 - 0.03, FRONT + 0.02);
      return g;
    };
    const left = mk(-1);
    const right = mk(1);
    group.add(left, right);
    doorPanels.push({ obj: left, closedX: left.position.x, dir: -1, travel: dw - 0.05, halfWidth: dw / 2 });
    doorPanels.push({ obj: right, closedX: right.position.x, dir: 1, travel: dw - 0.05, halfWidth: dw / 2 });
    const doorBlockers = doorPanels.map((panel) => ({
      x0: panel.closedX - panel.halfWidth,
      x1: panel.closedX + panel.halfWidth,
      z0: FRONT - 0.04,
      z1: FRONT + 0.06,
      y0: E.plinth,
      y1: E.glassTop,
      tag: 'storeDoor',
    }));
    doorPanels.forEach((panel, index) => { panel.blocker = doorBlockers[index]; });
    group.userData.doorBlockers = doorBlockers;

    parts.dark.push(boxAt(doorR - doorL + 0.34, 0.26, 0.32, doorMid, E.glassTop - 0.12, FRONT + 0.16, { metres: 1 }));
    parts.trim.push(metricUV(cylinder(0.04, 0.04, 0.12, 8), 0.2).rotateX(Math.PI / 2).translate(doorMid, E.glassTop - 0.34, FRONT + 0.22));

    const mat = atlasUV(new PlaneGeometry(doorR - doorL, 0.9), 0, 0, 1, 1);
    const matMesh = new Mesh(mat, new MeshStandardMaterial({ map: cvTex(makeFloorMarkCanvas()), roughness: 0.9 }));
    matMesh.rotation.x = -Math.PI / 2;
    // Above the 0.15 m pavement, not buried under it.
    matMesh.position.set(doorMid, SITE.curb.height + 0.012, FRONT + 0.78);
    matMesh.name = 'entryMat';
    group.add(matMesh);
  }

  // ------------------------------------------------------------------ interior
  const interior = new Group();
  interior.name = 'interior';

  // The shell sits on a 22 cm granite base, so the tiled deck has to finish at the
  // plinth top; at E.interiorFloor it hid inside the base and the grate texture on
  // the plinth's own upper face was what the room appeared to be floored with.
  const floor = storeFloorSlab();
  const floorMesh = new Mesh(floor, mats.floor);
  floorMesh.name = 'storeFloor';
  floorMesh.receiveShadow = true;
  interior.add(floorMesh);

  const ceil = box(W - 0.4, 0.1, D - 0.4, { metres: 2.4 });
  ceil.translate(0, E.ceiling + 0.04, CZ);
  // Every fixture points down, so a diffuse-only ceiling stays black and the room
  // reads as a tent. A faint self-emission is the cheap way to put it back, held at
  // 0.15 through an emissiveMap so the runners stay grey and only the tiles glow —
  // a flat value turned the top third of every interior frame into a white sheet.
  const ceilTex = cvTex(makeCeilingGridCanvas(), { aniso: 4, repeat: [1, 1] });
  interior.add(new Mesh(ceil, new MeshStandardMaterial({
    map: ceilTex, color: 0xe2e6ea, roughness: 0.92,
    emissiveMap: ceilTex, emissive: new Color(0xdfe5ec), emissiveIntensity: 0.3,
  })));

  // Lining panels, 2 cm proud of the shell's inner face. Only the solid walls get
  // one: the corner glazing and the east shopfront have to stay transparent.
  {
    const hLin = E.ceiling - E.interiorFloor;
    const yMid = (E.ceiling + E.interiorFloor) / 2;
    const lin = [];
    lin.push(boxAt(W - 0.4, hLin, 0.02, 0, yMid, S.z0 + 0.25));
    lin.push(boxAt(0.02, hLin, D - 0.5, S.x0 + 0.25, yMid, CZ));
    lin.push(boxAt(0.02, hLin, 4.1, S.x1 - 0.25, yMid, S.z0 + 2.1));
    lin.push(boxAt(GLASS_X0 - S.x0 - 0.1, hLin, 0.02, S.x0 + (GLASS_X0 - S.x0) / 2, yMid, FRONT - 0.25));
    interior.add(new Mesh(merge(lin), mats.liner));
  }

  // Recessed louvre fittings, one per 1.7 m bay. The housing meets the slab so the
  // diffuser is inside a fixture rather than a bar adrift in the air under it.
  const strips = [];
  const housings = [];
  for (let z = -1.3; z > S.z0 + 1.3; z -= 1.7) {
    for (const x of [-4.2, 0, 4.2]) {
      housings.push(boxAt(1.46, 0.16, 0.44, x, E.ceiling - 0.07, z, { metres: 1 }));
      strips.push(boxAt(1.30, 0.05, 0.30, x, E.ceiling - 0.135, z, { metres: 1 }));
    }
  }
  interior.add(new Mesh(merge(housings), mats.fixture));
  interior.add(new Mesh(merge(strips), mats.strip));

  // Plan footprints of the interior fixtures. The first-person controller collides
  // against these rather than restating the layout, so a shelf can move here
  // without turning into an invisible wall somewhere else.
  //
  // The optional top is for the third-person camera rather than for the body. A body
  // only needs to know a thing stands higher than a step, which is why everything
  // here used to be open-ended; a lens 1.4 m up needs to know whether it is looking
  // at a counter it can see over or a wall it has to stop at, and guessing that from
  // the plan alone drags the camera into the back of whoever is walking.
  const blockers = [];
  const footprint = (x0, z0, x1, z1, y1) => blockers.push({ x0, z0, x1, z1, y1 });

  // Every fixture that carries merchandise posts its shelf slots here; one merge
  // pass at the end of the layout turns them into four draw calls.
  const merchSlots = [];

  const gond = (x, z, rot, opts) => {
    const run = shelfRun({ atlas: product, rails, headers, banner, ceiling: E.ceiling, ...opts });
    const parts = [
      [run.carcass, mats.shelf],
      [run.stock, opts.chill ? mats.chill : mats.stockBack],
      [run.rail, mats.rail],
      [run.cards, mats.header],
      [run.skins, mats.endSkin],
    ];
    for (const [geo, mat] of parts) {
      const m = new Mesh(geo, mat);
      m.rotation.y = rot;
      m.position.set(x, 0, z);
      interior.add(m);
    }
    for (const s of run.slots) merchSlots.push({ ...s, gx: x, gz: z, rot });
    const hl = (opts.units ?? 4) * (opts.unitW ?? 1.02) / 2;
    const hd = (opts.depth ?? 0.56) / 2;
    if (Math.abs(Math.sin(rot)) < 1e-3) footprint(x - hl, z - hd, x + hl, z + hd);
    else footprint(x - hd, z - hl, x + hd, z + hl);
  };
  // Aisle assignment follows the plumbing: drinks and cup noodles by the hot water,
  // snacks and daily goods on the run the entrance looks down, chilled food last.
  // A Japanese grocery gondola is taller than your shoulder and taller than your
  // head: six boards to 2.10 m, then the delivery cases on the rack above. The
  // previous 1.78 m fixtures left a metre of bare wall and read as a shop mid
  // restock, which is what looked "not pulled up" rather than the board count.
  // These two runs are 3 units x 1.02 m = 3.06 m long and lie along x, so their
  // CENTRE has to clear the west 外壁 by half a run: the inner face is S.x0 + 0.24 and
  // the carcass reaches 1.53 m back. At the old S.x0 + 1.3 the endcap ran to x -7.29 —
  // through the plaster, out the other side of the wall, and into the 室外機 that are
  // bolted to the west flank over the 搬入口.
  gond(S.x0 + 1.95, S.z0 + 1.1, 0, { units: 3, seed: 0, cat: 'drink', height: TALL_H, levels: 6 });
  gond(S.x0 + 1.95, S.z0 + 3.4, 0, { units: 3, seed: 5, levels: 6, height: TALL_H, cat: 'men' });
  // The run the door looks straight down. Mixed bags here read as a jumble; a
  // single maker faced flavour-by-flavour is what makes it look like a sweet shop.
  gond(0.4, S.z0 + 1.1, 0, { units: 4, seed: 9, cat: 'chips', height: TALL_H, levels: 6 });
  // Second run in the door's sightline. This was 日用雑貨, which is a wall of
  // grey-and-tan cartons exactly where the customer decides what the shop feels
  // like, so it now carries the sweet-and-savoury range: vacuum packs, jelly,
  // jerky, chocolate and the small dry noodle bags.
  gond(0.4, S.z0 + 3.3, 0, { units: 4, seed: 13, levels: 6, height: TALL_H, cat: 'okashi' });
  gond(-4.2, -3.6, Math.PI / 2, { units: 3, seed: 17, depth: 0.5, cat: 'deli', height: TALL_H, levels: 6 });
  // was on the counter axis, which boxed in the entrance; a low promo stand just
  // inside the corner glazing is both readable from the street and out of the lane.
  // It carries the press now: a magazine rack under the window is where a konbini
  // puts the weeklies, and the drinks already have the back run and the chilled wall.
  // Deliberately stays low and rack-less: the street looks in over it.
  gond(1.2, -0.95, 0, { units: 3, seed: 21, levels: 2, cat: 'press', rack: false });
  // Dairy was a fourth row in the same lane as the goods run, and the two bays
  // simply occupied each other: their headers interleaved down the aisle and half
  // of each carcass was inside the other. Turned to match the deli row, it makes
  // the chilled-food corner instead.
  gond(-2.9, -3.4, Math.PI / 2, { units: 3, seed: 24, levels: 6, height: TALL_H, cat: 'dairy' });
  // The only wall that is not glazed: the east face is solid from z -4.8 back, so
  // a tall rack here fills the dead north-east corner without covering the corner
  // window the street reads through. Wall runs carry the shop's highest fixtures,
  // to 2.45 m plus stock above. Its boards are the soda-cracker sleeves and the
  // crispy-noodle bags now, faced one family per board, instead of the cereal
  // cartons that made this the greyest corner of the store.
  gond(5.9, S.z0 + 2.0, Math.PI / 2, { units: 3, seed: 31, levels: 7, height: WALL_H, cat: 'crackmen' });
  // End caps and a feature stand. A gondola that terminates in a bare grey panel
  // reads as a shop mid-fitout; the 特設コーナー that actually gets built on that
  // end is one bay turned 90 degrees, low enough to see over and stocked with the
  // flavour the run behind it is advertising. The island sits behind the corner
  // glazing, so the street looks straight into it.
  gond(-1.94, S.z0 + 1.1, Math.PI / 2, { units: 1, unitW: 0.94, seed: 41, levels: 3, height: 1.06, depth: 0.5, rack: false, cat: 'refpacks' });
  // These two endcaps sit on the end of the west runs, which reach x -3.52.
  // At -3.87 their 0.5 m depth overlapped the run by half a metre (interpenetrating
  // carcasses and z-fighting blockers); at the run end they read as the turned bay
  // they are meant to be.
  gond(-3.25, S.z0 + 1.1, Math.PI / 2, { units: 1, unitW: 0.94, seed: 44, levels: 3, height: 1.06, depth: 0.5, rack: false, cat: 'goods' });
  gond(-3.25, S.z0 + 3.4, Math.PI / 2, { units: 1, unitW: 0.94, seed: 46, levels: 3, height: 1.06, depth: 0.5, rack: false, cat: 'men' });
  gond(-0.2, -3.0, Math.PI / 2, { units: 1, unitW: 1.06, seed: 47, levels: 4, height: 1.24, depth: 0.56, rack: false, cat: 'chips' });

  // chilled wall along the back-east
  {
    const units = 3;
    const z = S.z0 + 0.6;
    const body = [];
    const goods = [];
    const doors = [];
    const handles = [];
    const caseLevels = [0.52, 0.94, 1.36, 1.78];
    for (let i = 0; i < units; i++) {
      const cx = 2.2 + i * 1.32;
      // Hollowed out into five panels instead of one solid box: the case has to
      // have room inside it now that the goods are modelled.
      body.push(boxAt(1.3, 2.06, 0.04, cx, 1.03, z - 0.26, { metres: 1 }));
      body.push(boxAt(0.04, 2.06, 0.52, cx - 0.63, 1.03, z, { metres: 1 }));
      body.push(boxAt(0.04, 2.06, 0.52, cx + 0.63, 1.03, z, { metres: 1 }));
      body.push(boxAt(1.3, 0.04, 0.56, cx, 2.04, z, { metres: 1 }));
      body.push(boxAt(1.3, 0.1, 0.56, cx, 0.05, z, { metres: 1 }));
      body.push(boxAt(1.3, 0.18, 0.62, cx, 2.15, z, { metres: 1 }));
      caseLevels.forEach((y, l) => {
        body.push(boxAt(1.24, 0.02, 0.46, cx, y, z + 0.02, { metres: 1 }));
        const g = atlasUV(new PlaneGeometry(1.2, 0.36), (i * 2 + l) % chill.cols, 1, chill.cols, chill.rows);
        g.translate(cx, y + 0.2, z - 0.23);
        goods.push(g);
        merchSlots.push({
          gx: cx, gz: z, rot: 0, side: 1, lx: 0, u: i, l,
          y: y + 0.02, w: 1.2, d: 0.44, maxH: 0.34,
          // The whole back wall is the beverage zone: ambient PET on the gondola
          // at the west end, chilled here. Deli moved out to its own run so the
          // case doors only ever open onto bottles and cartons.
          cat: i === 2 ? 'dairy' : 'drink', seed: i * 4 + l,
        });
      });
      doors.push(boxAt(0.62, 1.86, 0.03, cx - 0.32, 1.02, z + 0.33));
      doors.push(boxAt(0.62, 1.86, 0.03, cx + 0.32, 1.02, z + 0.33));
      handles.push(boxAt(0.03, 0.52, 0.05, cx - 0.04, 1.1, z + 0.37));
      handles.push(boxAt(0.03, 0.52, 0.05, cx + 0.04, 1.1, z + 0.37));
    }
    footprint(2.2 - 0.65, z - 0.35, 2.2 + (units - 1) * 1.32 + 0.65, z + 0.35);
    interior.add(new Mesh(merge(body), new MeshStandardMaterial({ color: 0xdee2e7, roughness: 0.36, metalness: 0.3, envMapIntensity: 1.0 })));
    interior.add(new Mesh(merge(goods), mats.chill));
    interior.add(new Mesh(merge(doors), mats.caseGlass));
    interior.add(new Mesh(merge(handles.map(uv2)), mats.trim));

    // The crown used to carry a row of 24 loose instanced cylinders in random
    // hues and random scale. They read as one unreadable colour band across the
    // back of the shop, so the case top is merchandised from the planogram like
    // every other board: one long single-deep shelf, no back row, so the row has
    // to be read from the aisle and the ceiling strips stay clear of it.
    merchSlots.push({
      gx: 2.2 + (units - 1) * 1.32 / 2, gz: z - 0.02, rot: 0, side: 1, lx: 0, u: 0, l: 0,
      y: 2.24, w: units * 1.32 - 0.24, d: 0.4, maxH: 0.3, noBack: true,
      // Cans and the short bottles, which is what a case crown is actually used
      // for: they stay legible from the aisle at 2.24 m, a 500 ml PET does not.
      cat: 'cold', seed: 71,
    });
  }

  // checkout island
  {
    // Pulled 1.2 m west from the door axis so a real lane opens between the register
  // and the east wall; the hot-food case now faces the corner glazing instead.
  const cx = STORE_CHECKOUT.x;
    const cz = STORE_CHECKOUT.z;
    // The register bank and the warm-food case abut, so one box covers both; the
    // 33 cm gap between them is narrower than a body anyway.
    blockers.push(storeCheckoutBlocker());
    interior.add(new Mesh(merge([
      // Body overhangs a set-back plinth. A box that runs straight to the floor is
      // why the counter read as a slab; the 6 cm shadow gap under the nose is what
      // tells the eye it is a piece of furniture someone stands behind.
      boxAt(2.5, 0.8, 0.62, cx, 0.52, cz, { metres: 1 }),
      boxAt(2.34, 0.12, 0.5, cx, 0.06, cz - 0.03, { metres: 1 }),
    ]), mats.counter));
    interior.add(new Mesh(merge([
      boxAt(2.7, 0.06, 0.8, cx, 0.95, cz, { metres: 1 }),
      boxAt(0.5, 0.1, 0.4, cx - 1.15, 1.02, cz, { metres: 1 }),
      boxAt(1.0, 0.05, 0.34, cx + 1.4, 0.99, cz, { metres: 1 }),
    ]), mats.counterTop));

    // The queue-side push rail, and the conveyor set into the cap at the customer
    // end. Both are the two things that say レジ before you can see the machine.
    interior.add(new Mesh(merge([
      metricUV(tube([[cx - 1.05, 0.56, cz + 0.37], [cx + 1.05, 0.56, cz + 0.37]], 0.016, 10, 6), 0.4),
      ...[cx - 1.0, cx + 1.0].map((rx) =>
        metricUV(tube([[rx, 0.56, cz + 0.37], [rx, 0.56, cz + 0.315]], 0.014, 2, 6), 0.4)),
      boxAt(0.62, 0.018, 0.42, cx + 0.95, 0.982, cz + 0.02, { metres: 0.5 }),
      boxAt(0.028, 0.05, 0.44, cx + 0.6, 1.002, cz + 0.02, { metres: 0.5 }),
      boxAt(0.028, 0.05, 0.44, cx + 1.3, 1.002, cz + 0.02, { metres: 0.5 }),
    ]), mats.fixture));
    interior.add(new Mesh(
      boxAt(0.58, 0.012, 0.4, cx + 0.95, 0.993, cz + 0.02, { metres: 0.4 }), mats.dark));
    // レジ袋 dispenser and a nested stack of baskets: the two objects a customer
    // reaches for, on the shop side where bagging actually happens.
    interior.add(new Mesh(merge([
      boxAt(0.34, 0.19, 0.15, cx + 1.12, 0.74, cz + 0.245, { metres: 0.6 }),
      boxAt(0.3, 0.05, 0.02, cx + 1.12, 0.86, cz + 0.31, { metres: 0.6 }),
    ]), mats.shelf));
    interior.add(new Mesh(merge([
      boxAt(0.34, 0.09, 0.24, cx - 0.62, 1.025, cz + 0.16, { metres: 0.5 }),
      boxAt(0.3, 0.075, 0.21, cx - 0.62, 1.11, cz + 0.16, { metres: 0.5 }),
    ]), mats.chill));
    interior.add(new Mesh(boxAt(0.24, 0.014, 0.17, cx + 0.42, 0.99, cz + 0.14, { metres: 0.4 }), mats.trim));

    // The customer-facing second display, on an arm over the conveyor.
    interior.add(new Mesh(
      metricUV(tube([[cx + 0.5, 0.99, cz + 0.2], [cx + 0.5, 1.26, cz + 0.24]], 0.017, 3, 6), 0.4),
      mats.fixture));
    interior.add(new Mesh(boxAt(0.36, 0.26, 0.035, cx + 0.5, 1.36, cz + 0.25), mats.dark));
    const custTex = cvTex(makePosScreenCanvas('cust', 360, 240), { aniso: 4 });
    const custScreen = new Mesh(new PlaneGeometry(0.3, 0.2), posScreenMat(custTex));
    custScreen.position.set(cx + 0.5, 1.36, cz + 0.269);
    interior.add(custScreen);

    interior.add(new Mesh(merge([
      boxAt(0.42, 0.3, 0.06, cx + 0.2, 1.13, cz - 0.06),
      boxAt(0.3, 0.06, 0.24, cx + 0.2, 1.0, cz + 0.04),
      boxAt(0.14, 0.2, 0.1, cx - 0.4, 1.06, cz + 0.1),
    ]), mats.dark));
    // A register display is a small LCD behind a bezel. At 2.2 the 0.38 m pane was
    // the brightest thing on the facade and read as a cyan lightbox hung over the
    // door from every street angle, so the intensity stays low and the content now
    // carries the light instead of a flat fill.
    const posTex = cvTex(makePosScreenCanvas('pos'), { aniso: 4 });
    const screen = new Mesh(new PlaneGeometry(0.34, 0.22), posScreenMat(posTex));
    // The cashier stands on the -Z side (the push rail is at cz + 0.37), so the
    // LCD has to be on the bezel's north face and turned to face them. It was on
    // the customer side, who already have their own display at cz + 0.25.
    screen.position.set(cx + 0.2, 1.13, cz - 0.10);
    screen.rotation.y = Math.PI;
    interior.add(screen);

    // Hanging お会計 sign over the queue. Nothing above the register told you where
    // to stand, and the queue line is the one thing a konbini always advertises.
    // Held at 0.42: the plate is white paper, so any self-emission at all and it
    // stops being a sign and becomes a second ceiling light.
    const regiTex = cvTex(makeRegiSignCanvas());
    const regiMat = new MeshStandardMaterial({
      map: regiTex, emissiveMap: regiTex, emissive: new Color(0xffffff),
      emissiveIntensity: 0.42, roughness: 0.55, side: DoubleSide,
    });
    const regiSign = new Mesh(new PlaneGeometry(0.66, 0.25), regiMat);
    regiSign.position.set(cx - 0.1, 2.32, cz + 0.52);
    interior.add(regiSign);
    interior.add(new Mesh(merge([
      ...[cx - 0.36, cx + 0.16].map((hx) =>
        metricUV(tube([[hx, 2.44, cz + 0.52], [hx, E.ceiling - 0.06, cz + 0.52]], 0.006, 2, 4), 0.4)),
      boxAt(0.7, 0.03, 0.03, cx - 0.1, 2.45, cz + 0.52, { metres: 0.6 }),
    ]), mats.dark));

    // o-den pot. This used to be a lid: the rim cylinder was a solid disc 26 mm
    // wider and 15 mm taller than the broth disc underneath it, so from every
    // customer angle the pot read as a grey cap with skewers glued to it. It also
    // inherited mats.trim's 0.82 metalness, which under the interior lights renders
    // near-black. The mouth is now a flange with the broth disc proud of it, which
    // leaves a visible steel ring and a dark liquid surface.
    const potX = cx - 0.95, potZ = cz + 0.02;
    const brothY = 1.331;
    interior.add(new Mesh(merge([
      metricUV(cylinder(0.238, 0.248, 0.34, 20), 0.4).translate(potX, 1.12, potZ),
      metricUV(cylinder(0.262, 0.252, 0.04, 20), 0.4).translate(potX, 1.30, potZ),
    ]), new MeshStandardMaterial({ color: 0xb2b8bd, roughness: 0.34, metalness: 0.24, envMapIntensity: 0.85 })));
    interior.add(new Mesh(
      metricUV(cylinder(0.229, 0.229, 0.026, 20), 0.3).translate(potX, brothY - 0.013, potZ),
      // Nearly-black and glossy. At 0x6d4a1f / roughness 0.2 the surface caught the
      // ceiling panels like a plastic lid; dashi at eleven at night is dark, and the
      // only bright thing in the pot should be the ingredients.
      new MeshStandardMaterial({ color: 0x4a3010, roughness: 0.07, metalness: 0.05, envMapIntensity: 1.4 })
    ));
    // 六串 standing out of the broth in the colours you can actually name from
    // across the counter. An empty drum is the single biggest missed 治愈感 in the
    // room: at eleven at night this is the thing the shop is lit for.
    {
      const ODEN = [
        ['大根', 0xefe4cc, 'daikon'], ['卵', 0xf6efdc, 'egg'], ['こんにゃく', 0xc3bda9, 'konnyaku'],
        ['つみれ', 0xc08a54, 'tsumire'], ['チーズ', 0xf0e2b0, 'cheese'], ['ちくわ', 0xd9a862, 'chikuwa'],
      ];
      const pins = [];
      ODEN.forEach(([, col, kind], i) => {
        const a = (i / ODEN.length) * Math.PI * 2 + 0.3;
        const px = potX + Math.cos(a) * 0.128;
        const pz = potZ + Math.sin(a) * 0.128;
        // Everything sits 26 mm lower than the first pass. At the old height the
        // pieces rested on top of the liquid and the pot read as a plate of cutouts;
        // sinking them puts the broth line through each one, which is what actually
        // sells the idea of something that has been cooking all evening.
        const y = brothY - 0.026;
        const g = [];
        if (kind === 'daikon') {
          // three rounds, the bottom two still under the surface
          for (let k = 0; k < 3; k++) g.push(metricUV(cylinder(0.046, 0.046, 0.028, 12), 0.4).translate(px, y - 0.03 + k * 0.03, pz));
        } else if (kind === 'egg') {
          g.push(metricUV(cylinder(0.037, 0.046, 0.082, 12), 0.4).translate(px, y + 0.02, pz));
        } else if (kind === 'konnyaku') {
          // the grey slab, and it is the one thing in the pot that is flat
          g.push(metricUV(box(0.05, 0.092, 0.028, { metres: 0.4 }), 0.4).rotateZ(0.16).translate(px, y + 0.024, pz));
        } else if (kind === 'tsumire') {
          g.push(metricUV(cylinder(0.044, 0.048, 0.062, 10), 0.4).translate(px, y + 0.012, pz));
        } else if (kind === 'cheese') {
          g.push(metricUV(cylinder(0.028, 0.028, 0.112, 10), 0.4).rotateZ(1.32).translate(px, y + 0.02, pz));
        } else {
          g.push(metricUV(cylinder(0.026, 0.026, 0.112, 10), 0.4).translate(px, y + 0.028, pz));
        }
        pins.push(metricUV(cylinder(0.004, 0.004, 0.13, 5), 0.3).translate(px, y + 0.086, pz));
        interior.add(new Mesh(merge(g), new MeshStandardMaterial({ color: col, roughness: 0.5 })));
      });
      // Bamboo, not the dark fixture metal. Black sticks read as antennae.
      interior.add(new Mesh(merge(pins), new MeshStandardMaterial({ color: 0xd3ab6d, roughness: 0.72 })));
    }
    group.userData.steamAt = [new Vector3(potX, brothY + 0.02, potZ)];

    // warm-food case with heat lamps
    interior.add(new Mesh(merge([
      boxAt(1.24, 0.5, 0.62, cx - 2.2, 1.18, cz - 0.05, { metres: 1 }),
      boxAt(1.3, 0.06, 0.66, cx - 2.2, 1.46, cz - 0.05, { metres: 1 }),
    ]), new MeshStandardMaterial({ color: 0xcbd0d8, roughness: 0.3, metalness: 0.5, envMapIntensity: 1.1 })));
    const warmGlow = new Mesh(new PlaneGeometry(1.12, 0.36), emissive(0xffb35c, 1.8));
    warmGlow.position.set(cx - 2.2, 1.2, cz + 0.27);
    interior.add(warmGlow);

    // Tobacco and lottery band on the back wall. It used to run y 1.33-2.47, which
    // is straight behind the 1.95 m drink cases in front of it, so two of its three
    // rows were never visible from anywhere in the shop. Lifted clear of the case
    // crown and given a backing panel so it reads as one lit feature rather than
    // cards floating on plaster.
    interior.add(new Mesh(
      boxAt(1.9, 1.26, 0.05, cx - 0.95, 2.58, S.z0 + 0.30, { metres: 1 }), mats.dark));
    const cards = [];
    for (let r = 0; r < 3; r++) {
      for (let c2 = 0; c2 < tobacco.cols; c2++) {
        // shifted per row so no column repeats straight down
        cards.push(atlasUV(new PlaneGeometry(0.26, 0.34), (c2 + r * 2) % tobacco.cols, 0, tobacco.cols, tobacco.rows)
          .translate(cx - 1.7 + c2 * 0.3, 2.2 + r * 0.38, S.z0 + 0.335));
      }
    }
    interior.add(new Mesh(merge(cards), mats.tobacco));

    // Hang strips by the entrance: a hook rail with a row of bags clipped to it,
    // which is what the flat quad used to be pretending to be. They carry the chip
    // family now, because the first thing through the door should be the thing the
    // shop is loved for — and they hang from the rod rather than standing on a
    // shelf that is not there.
    const rods = [];
    for (const [z, u] of [[-1.3, 0], [-1.48, 1]]) {
      rods.push(metricUV(cylinder(0.012, 0.012, 1.9, 6), 0.2).rotateZ(Math.PI / 2).translate(1.52, 1.94, z));
      merchSlots.push({
        gx: 1.52, gz: z, rot: 0, side: 1, lx: 0,
        y: 1.92, w: 1.84, d: 0.3, maxH: 0.26, cat: 'chips', seed: z * 100,
        noBack: true, hang: true, u, l: 0,
      });
    }
    interior.add(new Mesh(merge(rods), mats.trim));
  }

  // ---- entrance end ---------------------------------------------------------
  // The right quarter of the floor was empty in the view you walk into. A basket
  // corral is what actually stands there in a Japanese store.
  {
    // Tucked outside the door opening, against the wall. An earlier cut sat at x
    // 5.05, z -0.72, which is 38 cm inside the threshold and dead centre on the
    // lane the door invites you down: the auto-door swings across x 2.1-6.5, so you
    // walk for the middle, hear the chime, and stop on an invisible box you cannot
    // see at eye height. A real konbini corrals the baskets beside the frame, not
    // in front of it.
    const bx = 6.45;
    const bz = -0.62;
    footprint(bx - 0.4, bz - 0.34, bx + 0.4, bz + 0.34, 1.10);
    const shells = [];
    const inner = [];
    // A nested stack shows one full basket and then nothing but the rims of the
    // four inside it. Giving every level a full wall buried the whole pile in
    // itself and left a blue brick by the door.
    const k0 = 1;
    shells.push(boxAt(0.44, 0.024, 0.31, bx, 0.155, bz, { metres: 0.5 }));
    for (const sz of [-1, 1]) shells.push(boxAt(0.44, 0.11, 0.02, bx, 0.1, bz + sz * 0.155, { metres: 0.5 }));
    for (const sx of [-1, 1]) shells.push(boxAt(0.02, 0.11, 0.31, bx + sx * 0.22, 0.1, bz, { metres: 0.5 }));
    inner.push(boxAt(0.4, 0.07, 0.27, bx, 0.1, bz, { metres: 0.5 }));
    for (let i = 1; i < 5; i++) {
      const y = 0.155 + i * 0.052;
      const k = k0 - i * 0.006;
      shells.push(boxAt(0.44 * k, 0.02, 0.31 * k, bx, y, bz, { metres: 0.5 }));
      shells.push(boxAt(0.2, 0.016, 0.018, bx + 0.13, y + 0.016, bz, { metres: 0.5 }));
    }
    interior.add(new Mesh(merge(shells),
      new MeshStandardMaterial({ color: 0x2f6f9e, roughness: 0.48, metalness: 0.04, envMapIntensity: 0.8 })));
    interior.add(new Mesh(merge(inner),
      new MeshStandardMaterial({ color: 0x16283a, roughness: 0.7, metalness: 0.02 })));

    // The 山積み that used to stand here — eight plain delivery cases with a POP
    // card on a wire — is gone. The user's note was 「一进门那几个箱子撤掉，太杂乱
    // 了」, and it was right: a stack of unprinted brown cartons is a stockroom, and
    // it was the first thing in the door sightline. The basket corral above stays;
    // that one is genuinely what stands beside a Japanese konbini entrance.
  }
  // All the merchandise in indexed meshes with no shadow casting (a thousand small
  // bottles in the shadow pass costs more than it shows) and no per-item Object3D,
  // but merged per fixture rather than for the whole shop at once: one pair of
  // meshes covering every aisle cannot be culled, so all eight aisles were
  // submitted on every frame — and the mirror pass submits them a second time.
  {
    const byRun = new Map();
    for (const s of merchSlots) {
      const key = `${s.gx.toFixed(2)}|${s.gz.toFixed(2)}|${s.rot.toFixed(2)}`;
      if (!byRun.has(key)) byRun.set(key, []);
      byRun.get(key).push(s);
    }
    const merchandiseMaterials = { label: mats.skuLabel, snack: mats.snackFilm, skin: mats.skuSkin, cap: mats.skuCap, metal: mats.skuMetal, film: mats.chipFilm, refFilm: mats.refFilm };
    const runs = [];
    for (const [key, slots] of byRun) {
      const merch = buildMerchandise(slots, rnd);
      const run = { key, placements: merch.placements, ranges: merch.ranges, excluded: new Set(), meshes: new Map() };
      for (const [k, mat] of Object.entries(merchandiseMaterials)) {
        const g = merch.geo[k];
        if (!g || !g.attributes.position || !g.attributes.position.count) continue;
        const m = new Mesh(g, mat);
        m.name = `merch-${k}|${key}`;
        m.castShadow = false;
        m.receiveShadow = false;
        interior.add(m);
        run.meshes.set(k, m);
      }
      runs.push(run);
    }
    const inventory = createSnackInventory(runs);
    group.userData.snacks = inventory.snacks;
    group.userData.takeSnack = inventory.takeSnack;
  }

  group.add(interior);

  // ------------------------------------------------------------------ outside clutter
  {
    // Everything here stands on the pavement, which is 0.15 m above the store's
    // own grade. Authored from y=0, the mat, step, boxes, umbrella stand and
    // baskets were all sunk into the paving at the hero entrance.
    const G = SITE.curb.height;
    parts.card.push(boxAt(0.62, 0.42, 0.5, 1.5, G + 0.21, FRONT + 0.68, { metres: 0.6 }));
    parts.card.push(boxAt(0.5, 0.34, 0.44, 1.9, G + 0.17, FRONT + 0.98, { metres: 0.6 }));
    const flat = boxAt(0.9, 0.05, 0.62, 6.3, G + 0.03, FRONT + 0.95, { metres: 0.6 });
    flat.rotateY(0.42);
    parts.card.push(flat);
    parts.card.push(boxAt(0.46, 0.3, 0.36, 6.85, G + 0.15, -0.45, { metres: 0.6 }));
    for (let i = 0; i < 4; i++) {
      parts.dark.push(boxAt(0.5, 0.22, 0.36, -0.75 - (i % 2) * 0.04, G + 0.12 + Math.floor(i / 2) * 0.23, FRONT + 1.05 - (i % 2) * 0.03, { metres: 0.8 }));
    }
    // umbrella stand
    parts.trim.push(metricUV(cylinder(0.16, 0.18, 0.7, 12), 0.4).translate(doorR + 0.55, G + 0.35, FRONT + 0.55));
    for (let i = 0; i < 4; i++) {
      parts.dark.push(metricUV(cylinder(0.012, 0.012, 0.82, 6), 0.2).rotateZ(0.09 * (i - 1.5)).translate(doorR + 0.55 + (i - 1.5) * 0.05, G + 0.98, FRONT + 0.55));
    }
    // nested baskets
    for (let i = 0; i < 3; i++) {
      parts.dark.push(boxAt(0.42 - i * 0.02, 0.24, 0.3, doorL - 0.8 - i * 0.03, G + 0.12 + i * 0.03, FRONT + 0.75, { metres: 0.8 }));
    }
    blockers.push(...storeClutterBlockers());
  }

  // ------------------------------------------------------------------ assemble
  const addMesh = (list, mat, name, cast = true, receive = true) => {
    if (!list.length) return null;
    const m = new Mesh(merge(list), mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    m.name = name;
    group.add(m);
    return m;
  };
  addMesh(parts.wall, mats.wall, 'storeWalls');
  addMesh(parts.plinth, mats.plinth, 'plinth');
  addMesh(parts.trim, mats.trim, 'trim');
  addMesh(parts.dark, mats.dark, 'darkTrim');
  addMesh(parts.roof, mats.roof, 'roofSlab', true, false);
  addMesh(parts.card, mats.card, 'cardboard');
  const glowMesh = addMesh(parts.glow, mats.lamp, 'downlights', false, false);
  const glassMesh = addMesh(parts.glass, mats.glass, 'glazing', false, false);
  signs.forEach((m) => group.add(m));

  group.userData.setDoor = (t) => {
    const v = clamp(t, 0, 1);
    for (const p of doorPanels) {
      p.obj.position.x = p.closedX + p.dir * p.travel * v;
      p.blocker.x0 = p.obj.position.x - p.halfWidth;
      p.blocker.x1 = p.obj.position.x + p.halfWidth;
    }
    group.userData.doorOpen = v;
  };
  group.userData.setDoor(0);
  group.userData.materials = mats;
  group.userData.doorCenter = new Vector3(doorMid, 1.5, FRONT + 0.2);
  group.userData.doorRange = { x0: doorL - 0.6, x1: doorR + 0.6 };
  group.userData.glass = { mesh: glassMesh, downlights: glowMesh };
  group.userData.emissives = signs;
  group.userData.inside = (x, z) => x > S.x0 + 0.3 && x < S.x1 - 0.3 && z > S.z0 + 0.3 && z < S.z1 + 2.4;
  group.userData.blockers = blockers;
  return group;
}
