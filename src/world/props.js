// Street furniture for the rainy corner: utility poles + aerial wires, the traffic
// signal, W-profile pedestrian railings, vending machines, bicycles, the bin
// station and the distant city silhouette.
//
// Everything is authored with the wet planar reflection in mind: tall silhouettes,
// emissive faces that point down at the puddles and reflective tabs that streak.
// Geometry is merged per material (~23 draw calls) and repeated parts go through
// InstancedMesh. All positions come from SITE.fixtures / SITE.vending / SITE.bins.
//
// The returned group exposes `userData.signal.setPhase(t)` - see buildSignal().

import {
  BufferAttribute, BufferGeometry, BoxGeometry, CanvasTexture, ClampToEdgeWrapping, Color, CylinderGeometry,
  DoubleSide, Euler, Group, InstancedMesh, Matrix4, MeshStandardMaterial, NoColorSpace, Quaternion,
  RepeatWrapping, Shape, SRGBColorSpace, TorusGeometry, Vector3,
} from 'three';
import { SITE, RES, clamp, lerp, smoothstep } from '../site.js';
import {
  box, boxAt, catenary, extrude, mergeList, mesh, metricUV, plane, roundedRectShape, tube,
} from '../core/geo.js';
import { applyPbr, plainStandard } from '../core/assets.js';
import { makeWetSolid } from '../core/wet.js';
import { canvas, css, mulberry } from '../core/texutil.js';
import { params } from '../params.js';

// ---------------------------------------------------------------------------
// geometry plumbing
// ---------------------------------------------------------------------------

const UP = new Vector3(0, 1, 0);
const XAX = new Vector3(1, 0, 0);
const ZAX = new Vector3(0, 0, 1);
const _v1 = new Vector3();
const _v2 = new Vector3();
const _eu = new Euler();
const _q1 = new Quaternion();
const _q2 = new Quaternion();
const _m1 = new Matrix4();
const ONE = new Vector3(1, 1, 1);

// Bake a transform into a geometry: everything ends up merged, so there are no
// per-node transforms to lean on. Order is rotate-then-translate.
function xf(g, p, rot, scl) {
  _eu.set(rot ? rot[0] : 0, rot ? rot[1] : 0, rot ? rot[2] : 0);
  _q1.setFromEuler(_eu);
  _v1.set(p ? p[0] : 0, p ? p[1] : 0, p ? p[2] : 0);
  if (scl) _v2.set(scl[0], scl[1], scl[2]); else _v2.set(1, 1, 1);
  g.applyMatrix4(_m1.compose(_v1, _q1, _v2));
  return g;
}

const T = (pts, r = 0.02, seg = 10, rad = 5) => tube(pts, r, seg, rad);
const TOR = (ring, tire, res, seg, arc = Math.PI * 2) => new TorusGeometry(ring, tire, res, seg, arc);
const CYL = (rt, rb, h, s = 12, open = false) => new CylinderGeometry(rt, rb, h, s, 1, open);

function toNI(g) {
  if (g.index) {
    const n = g.toNonIndexed();
    g.dispose();
    return n;
  }
  return g;
}

function tintGeo(g, hex) {
  const c = new Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new BufferAttribute(arr, 3));
  return g;
}

// mergeList() silently yields an empty geometry when the inputs disagree on their
// attribute sets or on index-ness, so normalise both here. With `color: true`
// every entry gets a vertex-colour ramp (white when unset), which lets one
// material carry per-object hues without extra draw calls.
function mergeGeoms(list, { color = false } = {}) {
  const items = [];
  for (const it of list) {
    if (!it) continue;
    if (it.isBufferGeometry) items.push({ g: it, c: null });
    else if (it.g) items.push({ g: it.g, c: it.c == null ? null : it.c });
  }
  if (!items.length) return new BufferGeometry();
  const geoms = items.map((it) => {
    const g = toNI(it.g);
    for (const n of ['tangent', 'uv1', 'uv2', 'uv3', 'color']) {
      if (g.attributes[n] && !(n === 'color' && color)) g.deleteAttribute(n);
    }
    if (color) tintGeo(g, it.c == null ? 0xffffff : it.c);
    return g;
  });
  return mergeList(geoms);
}

// A merge registry: each bucket is one material, hence one draw call.
function makeRegs() {
  const r = {
    concreteWet: [], concreteDry: [], steel: [], paint: [], rubber: [], wires: [],
    city: [], cityTrim: [], vend: [], signs: [], neon: [], lampFaces: [],
    insulators: [], posts: [], tabs: [], spokes: [],
  };
  r.push = (bucket, g, c) => {
    if (!g) return r;
    if (!r[bucket]) r[bucket] = [];
    r[bucket].push(c === undefined ? { g, c: null } : { g, c });
    return r;
  };
  return r;
}

// ---------------------------------------------------------------------------
// procedural textures - CanvasTexture only, all <= 1024, all seeded
// ---------------------------------------------------------------------------

function toTex(cnv, { srgb = true, tile = false } = {}) {
  const t = new CanvasTexture(cnv);
  t.wrapS = t.wrapT = tile ? RepeatWrapping : ClampToEdgeWrapping;
  t.anisotropy = (params.tier && params.tier.aniso) || 4;
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.needsUpdate = true;
  return t;
}

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// Canvas y grows down, UV v grows up: map a drawn rect into UV space.
function cell(cx, cy, cw, ch, W, H) {
  return [cx / W, 1 - (cy + ch) / H, (cx + cw) / W, 1 - cy / H];
}

function uvRect(g, r) {
  const uv = g.attributes.uv;
  if (!uv) return g;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, r[0] + (r[2] - r[0]) * uv.getX(i), r[1] + (r[3] - r[1]) * uv.getY(i));
  }
  uv.needsUpdate = true;
  return g;
}

// --- vending machine front atlas: one row per machine ------------------------
const VEND_S = 1024;
// device size: the atlas is authored in VEND_S units and painted at VEND_D pixels
const VEND_D = VEND_S * 2;
const VEND_ROW = 336;
const vendCells = (m) => {
  const y = 8 + m * VEND_ROW;
  return {
    win: [8, y + 8, 220, 300],
    key: [236, y + 8, 100, 125],
    ret: [236, y + 140, 100, 85],
    stripe: [344, y + 8, 260, 104],
    back: [612, y + 8, 250, 96],
  };
};

function vendingAtlas() {
  // Two device pixels per atlas unit. Every coordinate below stays in the 1024
  // logical space because the scale is applied to the context, so the 1.4 px shelf
  // lips, the 4 px borders and the fixed font sizes all double with it, and cell()
  // still divides by VEND_S since normalised UVs are scale-invariant. The reason:
  // walked up to in first person a 0.72 m door is ~500 screen px wide against a
  // 220 px cell, and the packs were soft enough to read as tiles rather than tins.
  const { c, ctx } = canvas(VEND_D, VEND_D);
  const rnd = mulberry(20261);
  ctx.fillStyle = '#0a0d11';
  ctx.fillRect(0, 0, VEND_D, VEND_D);
  ctx.scale(2, 2);

  // Shelf colourways. The old sets each carried one off-white and one charcoal, and
  // a near-white pack under a near-white label band with a white specular strip on
  // it is not a pack any more, it is a blank tile. Every entry is now a saturated
  // hue; the pale ones that a real machine does sell (milk, water) get a DARK label
  // band instead, which is what their packaging actually does.
  const palette = [
    ['#d7362e', '#e8a13c', '#2f6fb5', '#3fbf72', '#d94f70'],
    ['#c05a1c', '#7a4a2b', '#d94f70', '#3a3f48', '#dca33a'],
    ['#1f6fb8', '#4fc3e8', '#2fa39a', '#d94f70', '#57b96a'],
  ];
  const luma = (h) => (parseInt(h.slice(1, 3), 16) * 0.299 +
    parseInt(h.slice(3, 5), 16) * 0.587 + parseInt(h.slice(5, 7), 16) * 0.114) / 255;
  const brands = [['#e5b93c', 'DRY', 'つめたく 冷えている'], ['#c9532a', 'COFFEE', 'ほっと ひとやすみ'], ['#3ea9c9', 'AQUA', 'もりもり 水']];
  // The poster clipped into each machine's lower front.
  const adCopy = [['冷たい！', 'ヨリミチ 推奨の一杯'], ['ひと休み', '香りたつ 焙煎'], ['水だから', '毎日 届く 天然水']];

  SITE.vending.forEach((v, m) => {
    const K = vendCells(m);
    const [wx, wy, ww, wh] = K.win;
    // lit cabinet interior behind the glass
    // This used to start at near-white, which was the wrong way round: in a real
    // cabinet the SHOP lights are the bright thing and the back wall is a grey
    // falloff, so the packs read as the highest-value objects on the shelf. Here the
    // map is multiplied by the material's emissive and tone mapping is off, so a
    // 0.97 back wall simply clipped to flat white and ate the products.
    const g = ctx.createLinearGradient(wx, wy, wx, wy + wh);
    g.addColorStop(0, 'rgba(188,198,212,0.86)');
    g.addColorStop(0.45, 'rgba(146,158,175,0.8)');
    g.addColorStop(1, 'rgba(58,68,82,0.72)');
    ctx.fillStyle = '#11151b';
    ctx.fillRect(wx, wy, ww, wh);
    ctx.fillStyle = g;
    ctx.fillRect(wx + 7, wy + 7, ww - 14, wh - 14);

    const rows = 5, cols = 5;
    const cw = (ww - 26) / cols;
    const chh = (wh - 26) / rows;
    // A cabinet is stocked ONE sku per shelf, so a row shares a silhouette and a
    // colourway and the rows differ from each other. Choosing the silhouette and
    // the colour independently per slot is what made this read as a mosaic of
    // coloured tiles rather than a machine you could buy a drink from.
    // packT picks a branch below: <0.1 empty, <0.32 PET, <0.58 can, <0.8 carton, else tall can.
    const packT = [0.45, 0.22, 0.68, 0.3, 0.9];
    // One bought-and-not-refilled slot per shelf or two, decided for the whole
    // cabinet up front. The 品切れ lamp on the button panel has to point at the same
    // shelf the glass shows empty; drawing the two independently produced machines
    // where button 15 was red while slot 15 was standing there full.
    const soldAt = [];
    for (let ry = 0; ry < rows; ry++) soldAt.push(rnd() < 0.5 ? (rnd() * cols) | 0 : -1);
    for (let ry = 0; ry < rows; ry++) {
      const colA = palette[m][ry % palette[m].length];
      const colB = palette[m][(ry + 2) % palette[m].length];
      const sa = soldAt[ry];
      const price = 100 + ((ry * 30 + m * 20) % 260);
      for (let cx2 = 0; cx2 < cols; cx2++) {
        const px = wx + 13 + cx2 * cw + 1.5;
        const py = wy + 13 + ry * chh + 2;
        const w = cw - 3.5;
        const h = chh - 10;
        // A cabinet is a row of SKUs, not a row of coloured tiles. The silhouette
        // changes per row, the label sits where that pack actually puts it, and
        // roughly one slot in five has been bought and not refilled — which is the
        // single most vending-machine thing a vending machine does.
        const kind = cx2 === sa ? 0.02 : packT[ry] + (rnd() - 0.5) * 0.008;
        const col = colA;
        const col2 = colB;
        if (kind < 0.1) {
          ctx.fillStyle = 'rgba(26,30,36,0.92)';
          ctx.fillRect(px, py, w, h);
          ctx.strokeStyle = 'rgba(148,156,166,0.45)';
          ctx.lineWidth = 1.1;
          for (let t = 0; t < 4; t++) {
            ctx.beginPath();
            ctx.moveTo(px + 1, py + h * (0.3 + t * 0.17));
            ctx.lineTo(px + w - 1, py + h * (0.22 + t * 0.17));
            ctx.stroke();
          }
          // 品切れランプ — the little red light above an empty spiral. It is the only
          // saturated red inside the glass and it is what your eye finds first.
          ctx.fillStyle = css(226, 58, 40, 0.95);
          ctx.fillRect(px + w * 0.24, py - 4.5, w * 0.52, 3.4);
          continue;
        }
        let ix = px;
        let iw = w;
        let iy = py;
        let ih = h;
        if (kind < 0.32) {
          // PET bottle: cap, neck, then a wrapped label band
          iw = w * 0.64; ix = px + (w - iw) / 2;
          ctx.fillStyle = col2;
          rr(ctx, ix + iw * 0.28, py, iw * 0.44, h * 0.14, 1.5);
          ctx.fill();
          ctx.fillStyle = col;
          rr(ctx, ix, py + h * 0.12, iw, h * 0.88, iw * 0.24);
          ctx.fill();
          iy = py + h * 0.3;
          ih = h * 0.44;
        } else if (kind < 0.58) {
          // can: lid ring, body, base
          iw = w * 0.72; ix = px + (w - iw) / 2;
          iy = py + h * 0.1; ih = h * 0.9;
          ctx.fillStyle = col;
          rr(ctx, ix, iy, iw, ih, 3);
          ctx.fill();
          ctx.fillStyle = 'rgba(224,230,238,0.8)';
          ctx.beginPath();
          ctx.ellipse(ix + iw / 2, iy + 2.5, iw * 0.42, h * 0.055, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (kind < 0.8) {
          // carton with a gable top
          iw = w * 0.8; ix = px + (w - iw) / 2;
          iy = py + h * 0.14; ih = h * 0.86;
          ctx.fillStyle = col;
          rr(ctx, ix, iy, iw, ih, 1.5);
          ctx.fill();
          ctx.fillStyle = col2;
          ctx.beginPath();
          ctx.moveTo(ix, iy);
          ctx.lineTo(ix + iw / 2, py + 1);
          ctx.lineTo(ix + iw, iy);
          ctx.closePath();
          ctx.fill();
        } else {
          // tall two-tone can
          iw = w * 0.58; ix = px + (w - iw) / 2;
          iy = py + h * 0.05; ih = h * 0.95;
          ctx.fillStyle = col;
          rr(ctx, ix, iy, iw, ih, 3);
          ctx.fill();
          ctx.fillStyle = col2;
          rr(ctx, ix, iy + ih * 0.52, iw, ih * 0.48, 3);
          ctx.fill();
        }
        // A pale pack wears a dark band and a saturated pack wears a pale one. That
        // flip is the whole reason a shelf of real drinks reads at night; putting a
        // white band on a white bottle is what turned the milk row into blank tiles.
        const pale = luma(col) > 0.66;
        ctx.fillStyle = pale ? 'rgba(22,27,35,0.9)' : 'rgba(252,250,246,0.92)';
        ctx.fillRect(ix, iy + ih * 0.3, iw, ih * 0.2);
        ctx.fillStyle = pale ? 'rgba(244,247,252,0.95)' : col2;
        ctx.fillRect(ix + iw * 0.1, iy + ih * 0.34, iw * 0.8, Math.max(1.5, ih * 0.05));
        ctx.fillStyle = pale ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.4)';
        ctx.fillRect(ix + iw * 0.12, iy + 2, Math.max(1.2, iw * 0.09), ih - 4);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(ix, iy + ih - 2.5, iw, 2.5);
        // The pack turns away from the case light on its right and catches it on the
        // left. A flat filled silhouette is what made these read as tiles stuck to a
        // board rather than tins standing on a shelf.
        const sg = ctx.createLinearGradient(ix, 0, ix + iw, 0);
        sg.addColorStop(0, 'rgba(255,255,255,0.14)');
        sg.addColorStop(0.42, 'rgba(0,0,0,0)');
        sg.addColorStop(1, 'rgba(0,0,0,0.34)');
        ctx.fillStyle = sg;
        ctx.fillRect(ix, iy, iw, ih);
      }
      // The shelf edge, which is the one horizontal that tells you the products are
      // standing on something: a bright metal lip, a dark valance under it, and the
      // price rail clipped into the valance. Prices live here and nowhere else, so
      // drawing them on the packs themselves is what made the cabinet look wrong.
      const sy = wy + 13 + (ry + 1) * chh - 7;
      // Where each pack meets the shelf. Drawn before the metal lip so the lip clips
      // its lower half, which is what makes the contact read instead of floating.
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      for (let cx2 = 0; cx2 < cols; cx2++) {
        if (cx2 === sa) continue;
        ctx.beginPath();
        ctx.ellipse(wx + 13 + cx2 * cw + cw / 2 - 1.75, sy - 1.2,
          (cw - 3.5) * 0.44, 2.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(170,180,192,0.7)';
      ctx.fillRect(wx + 8, sy, ww - 16, 1.4);
      ctx.fillStyle = 'rgba(24,28,34,0.92)';
      ctx.fillRect(wx + 8, sy + 1.4, ww - 16, 5.4);
      ctx.textAlign = 'center';
      for (let cx2 = 0; cx2 < cols; cx2++) {
        const px = wx + 13 + cx2 * cw;
        ctx.fillStyle = 'rgba(240,243,247,0.94)';
        ctx.fillRect(px + 3, sy + 2, cw - 6, 4.4);
        ctx.fillStyle = cx2 === sa ? 'rgba(120,128,138,0.9)' : '#1b2026';
        ctx.font = `bold ${Math.max(3.4, cw * 0.17)}px sans-serif`;
        ctx.fillText(String(price), px + cw * 0.42, sy + 5.6);
      }
      ctx.textAlign = 'left';
    }
    // A painted-on glare streak used to be the only thing selling the glass. There
    // is a real reflective pane in front of this now, so the streak backs off to a
    // faint smudge — anything stronger and the two read as two different windows.
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(wx + 12, wy + wh - 8);
    ctx.lineTo(wx + ww * 0.44, wy + 8);
    ctx.lineTo(wx + ww * 0.62, wy + 8);
    ctx.lineTo(wx + ww * 0.22, wy + wh - 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#1d222a';
    ctx.lineWidth = 4;
    ctx.strokeRect(wx + 3, wy + 3, ww - 6, wh - 6);

    // 操作部 button matrix: two columns, one row per shelf, each key a soft dome in
    // a recessed well with its own 品切れ LED. The coin and bill mouths are not
    // painted here any more — they are real recesses modelled above this panel, and
    // drawing a second pair of slots on the flat gave every machine two sets.
    const [kx, ky, kw, kh] = K.key;
    ctx.fillStyle = '#171b21';
    rr(ctx, kx, ky, kw, kh, 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(162,172,184,0.5)';
    ctx.fillRect(kx + 3, ky + 2.5, kw - 6, 1.6);
    for (let b = 0; b < 10; b++) {
      const r2 = (b / 2) | 0;
      const bx = kx + 9 + (b % 2) * (kw * 0.45);
      const by = ky + 11 + r2 * (kh * 0.181);
      const bw = kw * 0.4;
      const bh = kh * 0.132;
      // The keypad's 品切れ lamp is the same decision the glass already shows: the
      // shelf has a gap, and the button on that shelf's row is the one gone red.
      const sold = soldAt[r2] >= 0 && soldAt[r2] % 2 === b % 2;
      ctx.fillStyle = '#0b0e12';
      rr(ctx, bx - 1.6, by - 1.6, bw + 3.2, bh + 3.2, 2.5);
      ctx.fill();
      ctx.fillStyle = sold ? 'rgba(98,104,112,0.92)' : 'rgba(229,234,241,0.95)';
      rr(ctx, bx, by, bw, bh, 2);
      ctx.fill();
      ctx.fillStyle = css(sold ? 226 : 36, sold ? 58 : 214, sold ? 44 : 122, 0.95);
      ctx.fillRect(bx + 1.8, by + 1.8, bw * 0.22, 2.4);
      ctx.fillStyle = 'rgba(18,22,28,0.88)';
      ctx.font = `bold ${Math.round(bh * 0.74)}px sans-serif`;
      ctx.fillText(String(11 + r2 * 2 + (b % 2)), bx + bw * 0.3, by + bh * 0.85);
    }

    // 商品取出口: a dark hole with a spring flap hanging in it, not a grey tile.
    // The flap is brightest at its free bottom edge, because that is the only part
    // of it the street lamp can see.
    const [rx2, ry2, rw2, rh2] = K.ret;
    ctx.fillStyle = '#04060a';
    rr(ctx, rx2, ry2, rw2, rh2, 4);
    ctx.fill();
    const fg = ctx.createLinearGradient(0, ry2 + 6, 0, ry2 + rh2 - 5);
    fg.addColorStop(0, 'rgba(52,58,66,0.95)');
    fg.addColorStop(1, 'rgba(158,168,180,0.95)');
    ctx.fillStyle = fg;
    rr(ctx, rx2 + 7, ry2 + 6, rw2 - 14, rh2 - 11, 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(228,234,242,0.85)';
    ctx.fillRect(rx2 + 7, ry2 + rh2 - 9, rw2 - 14, 2.2);
    ctx.fillStyle = 'rgba(12,16,22,0.7)';
    ctx.font = `bold ${Math.round(rh2 * 0.19)}px sans-serif`;
    ctx.fillText('押して', rx2 + 11, ry2 + rh2 * 0.42);

    // brand stripe
    const [bx2, by2, bw2, bh2] = K.stripe;
    ctx.fillStyle = brands[m][0];
    ctx.fillRect(bx2, by2, bw2, bh2);
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.font = `bold ${Math.round(bh2 * 0.36)}px sans-serif`;
    ctx.fillText(brands[m][1], bx2 + 12, by2 + bh2 * 0.45);
    ctx.font = `bold ${Math.round(bh2 * 0.2)}px sans-serif`;
    ctx.fillStyle = 'rgba(22,24,28,0.82)';
    ctx.fillText(brands[m][2], bx2 + 12, by2 + bh2 * 0.78);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(bx2, by2 + bh2 - 8, bw2, 8);

    // 広告パネル: the poster clipped into the lower front. This used to be a white
    // vent grille, and a white grille on a red enamel body reads as a loose board
    // someone has leaned against the machine. Real machines advertise here, so it
    // gets the brand colour, a bottle silhouette, a 新発売 corner and a dark border
    // that makes it sit INTO the panel instead of in front of it. The louvres that
    // this was pretending to be are modelled on the flanks, where they actually are.
    const [px2, py2, pw2, ph2] = K.back;
    ctx.fillStyle = brands[m][0];
    ctx.fillRect(px2, py2, pw2, ph2);
    ctx.fillStyle = 'rgba(12,15,20,0.85)';
    ctx.fillRect(px2, py2, pw2, 3);
    ctx.fillRect(px2, py2 + ph2 - 3, pw2, 3);
    ctx.fillStyle = 'rgba(252,250,246,0.94)';
    rr(ctx, px2 + 18, py2 + 13, pw2 * 0.13, ph2 - 26, 5);
    ctx.fill();
    ctx.fillStyle = palette[m][2];
    ctx.fillRect(px2 + 18, py2 + ph2 * 0.4, pw2 * 0.13, ph2 * 0.22);
    // The 新発売 corner goes in FIRST and the headline is laid under it: at 250×96
    // a five-character headline at 30 px ran straight through the badge, which is
    // how the coffee poster ended up with two overlapping bits of text.
    ctx.fillStyle = 'rgba(252,240,60,0.96)';
    rr(ctx, px2 + pw2 - 58, py2 + 8, 50, 17, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(24,26,32,0.92)';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('新発売', px2 + pw2 - 54, py2 + 20);
    ctx.fillStyle = 'rgba(252,250,246,0.96)';
    ctx.font = `bold ${Math.round(ph2 * 0.26)}px sans-serif`;
    ctx.fillText(adCopy[m][0], px2 + pw2 * 0.3, py2 + ph2 * 0.58);
    ctx.font = `bold ${Math.round(ph2 * 0.14)}px sans-serif`;
    ctx.fillStyle = 'rgba(20,24,30,0.8)';
    ctx.fillText(adCopy[m][1], px2 + pw2 * 0.3, py2 + ph2 * 0.86);
  });
  return c;
}

// --- small enamels: pole plaques and the bin station board ------------------
const SIGN_S = 512;
const SIGN = {
  plaque: [8, 8, 210, 130],
  plaque2: [230, 8, 210, 130],
  warn: [8, 154, 210, 130],
  button: [230, 154, 210, 130],
  bin: [8, 300, 496, 196],
};

function signsAtlas() {
  const { c, ctx } = canvas(SIGN_S, SIGN_S);
  const rnd = mulberry(7731);
  ctx.fillStyle = '#0a0d11';
  ctx.fillRect(0, 0, SIGN_S, SIGN_S);

  const plate = (r, title, sub, accent) => {
    ctx.fillStyle = '#eae8e0';
    rr(ctx, r[0], r[1], r[2], r[3], 7);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(r[0] + 3, r[1] + 3, r[2] - 6, 22);
    ctx.fillStyle = '#171a1e';
    ctx.font = 'bold 44px sans-serif';
    ctx.fillText(title, r[0] + 12, r[1] + 84);
    ctx.font = '17px sans-serif';
    ctx.fillStyle = 'rgba(28,32,38,0.78)';
    ctx.fillText(sub, r[0] + 12, r[1] + 112);
    ctx.strokeStyle = 'rgba(40,44,50,0.8)';
    ctx.lineWidth = 3;
    rr(ctx, r[0] + 2, r[1] + 2, r[2] - 4, r[3] - 4, 6);
    ctx.stroke();
  };
  plate(SIGN.plaque, '9-55', '電柱 位置  corner', '#c6cad0');
  plate(SIGN.plaque2, '9-40', '側 分岐  branch', '#c6cad0');
  plate(SIGN.button, '押', 'ボタンを おして', '#d8b23c');

  const w = SIGN.warn;
  ctx.fillStyle = '#efd72c';
  rr(ctx, w[0], w[1], w[2], w[3], 7);
  ctx.fill();
  ctx.fillStyle = '#191a1c';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText('立入注意', w[0] + 12, w[1] + 54);
  ctx.font = '15px sans-serif';
  ctx.fillText('HIGH VOLTAGE 感電 注意', w[0] + 12, w[1] + 82);
  ctx.fillStyle = 'rgba(20,20,22,0.8)';
  for (let i = 0; i < 9; i++) ctx.fillRect(w[0] + 8 + i * 24, w[1] + 96, 12, 26);

  const b = SIGN.bin;
  ctx.fillStyle = '#f4f2e9';
  rr(ctx, b[0], b[1], b[2], b[3], 9);
  ctx.fill();
  ctx.fillStyle = '#1f4d3a';
  ctx.fillRect(b[0] + 3, b[1] + 3, b[2] - 6, 46);
  ctx.fillStyle = '#f7f6f0';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('ゴミ出しは 店員が 行います', b[0] + 14, b[1] + 36);
  const cols = [['可燃', '#b8413a', '袋 閉じて'], ['プラ', '#2f6fa8', '袋 閉じて'], ['ペット', '#d8a72a', 'キャップ 外して']];
  cols.forEach((col, i) => {
    const x = b[0] + 12 + i * 164;
    const y = b[1] + 58;
    ctx.fillStyle = col[1];
    rr(ctx, x, y, 152, 122, 7);
    ctx.fill();
    ctx.fillStyle = '#fbfaf5';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText(col[0], x + 14, y + 62);
    ctx.font = '15px sans-serif';
    ctx.fillText(col[2], x + 14, y + 98);
  });
  ctx.globalAlpha = 0.14;
  for (let i = 0; i < 110; i++) {
    ctx.fillStyle = 'rgba(18,22,26,1)';
    ctx.fillRect(rnd() * SIGN_S, rnd() * SIGN_S, 1 + rnd() * 5, 1 + rnd() * 3);
  }
  ctx.globalAlpha = 1;
  return c;
}

// --- distant city: one tileable facade, scaled by metres, not by block ------
// The old atlas was stamped once per box face, so a 15 m tower got eight windows
// stretched across it and every pane came out the size of a doorway. One tile now
// covers a fixed 12.8 m of wall, so the grid keeps its scale whatever the block is.
const CITY_S = 512;
const CITY_TILE_M = 12.8; // 40 px per metre
const CITY_BAY = CITY_S / 8; // 1.6 m between window centres
const CITY_FLOOR = CITY_S / 4; // 3.2 m storey

function cityFacade() {
  const { c, ctx } = canvas(CITY_S, CITY_S);
  const rnd = mulberry(51177);

  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, 0, CITY_S, CITY_S);

  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = rnd() > 0.5 ? '#ffffff' : '#000000';
    ctx.fillRect(rnd() * CITY_S, rnd() * CITY_S, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  ctx.globalAlpha = 1;

  // Storey bands and bay pilasters give the wall a readable rhythm even where
  // every flat is dark.
  for (let y = 0; y < 4; y++) {
    ctx.fillStyle = 'rgba(4,6,10,0.85)';
    ctx.fillRect(0, y * CITY_FLOOR + CITY_FLOOR - 7, CITY_S, 7);
    ctx.fillStyle = 'rgba(120,138,160,0.07)';
    ctx.fillRect(0, y * CITY_FLOOR + CITY_FLOOR - 9, CITY_S, 2);
  }
  for (let x = 0; x < 8; x++) {
    ctx.fillStyle = 'rgba(255,255,255,0.022)';
    ctx.fillRect(x * CITY_BAY, 0, 3, CITY_S);
  }
  // Rain stains running down from the bands. Kept inside the tile: a stain that
  // runs off the bottom edge would repeat as a horizontal seam every 12.8 m.
  ctx.globalAlpha = 0.16;
  for (let i = 0; i < 26; i++) {
    const x = rnd() * CITY_S;
    const w = 2 + rnd() * 5;
    const len = 60 + rnd() * 300;
    ctx.fillStyle = rnd() > 0.45 ? '#000000' : '#8fa2b8';
    ctx.fillRect(x, rnd() * (CITY_S - len), w, len);
  }
  ctx.globalAlpha = 1;

  const ww = CITY_BAY - 22;
  const wh = CITY_FLOOR - 58;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 8; x++) {
      const px = x * CITY_BAY + 11;
      const py = y * CITY_FLOOR + 26;
      const r = rnd();
      let fill = 'rgba(10,14,21,1)';
      if (r > 0.86) fill = css(255, 196 + rnd() * 34, 128 + rnd() * 34, 0.92);
      else if (r > 0.78) fill = css(168 + rnd() * 40, 214, 255, 0.72);
      else if (r > 0.7) fill = css(150 + rnd() * 40, 112, 66, 0.5);
      else if (r > 0.62) fill = 'rgba(46,58,76,0.85)';
      ctx.fillStyle = fill;
      ctx.fillRect(px, py, ww, wh);

      if (r > 0.62) {
        // A lit room is rarely an even rectangle: blind, furniture, one lamp.
        if (rnd() > 0.62) {
          ctx.fillStyle = 'rgba(12,14,20,0.55)';
          const blind = wh * (0.2 + rnd() * 0.35);
          ctx.fillRect(px, py, ww, blind);
          ctx.fillStyle = 'rgba(200,214,232,0.1)';
          for (let k = 4; k < blind; k += 5) ctx.fillRect(px, py + k, ww, 1);
        }
        if (rnd() > 0.5) {
          ctx.fillStyle = 'rgba(10,12,17,0.7)';
          const fw = ww * (0.24 + rnd() * 0.3);
          ctx.fillRect(px + rnd() * (ww - fw), py + wh - 16 - rnd() * 14, fw, 16 + rnd() * 20);
        }
      } else if (rnd() > 0.55) {
        // Dark glass still takes the sky back at an angle.
        const g = ctx.createLinearGradient(px, py, px + ww, py + wh);
        g.addColorStop(0, 'rgba(96,124,158,0.16)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(px, py, ww, wh);
      }

      ctx.strokeStyle = 'rgba(148,166,190,0.2)';
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, ww - 1, wh - 1);
      ctx.fillStyle = 'rgba(6,8,12,0.8)';
      ctx.fillRect(px + ww / 2 - 1, py, 2, wh);
      ctx.fillRect(px - 2, py + wh, ww + 4, 3);

      if (rnd() > 0.82) {
        ctx.fillStyle = 'rgba(128,138,152,0.85)';
        const ax = px + 4 + rnd() * (ww - 22);
        ctx.fillRect(ax, py + wh + 5, 18, 11);
        ctx.fillStyle = 'rgba(20,24,30,0.9)';
        for (let k = 0; k < 3; k++) ctx.fillRect(ax + 3, py + wh + 7 + k * 3, 12, 1);
      }
    }
  }
  return c;
}

// BoxGeometry lays its 24 vertices out six faces of four, in +X, -X, +Y, -Y, +Z,
// -Z order. The repeat stays in the texture rather than the vertex data: folding
// it back with a modulo would collapse every face onto a single window column.
function uvFacade(g, w, h, d, offU, offV) {
  const uv = g.attributes.uv;
  const faces = [[d, h], [d, h], [d, w], [d, w], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    const [fw, fh] = faces[f];
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      if (f === 2 || f === 3) {
        uv.setXY(i, offU + 0.01, offV + 0.01); // roof and sole: the parapet covers both
        continue;
      }
      uv.setXY(i, offU + (fw / CITY_TILE_M) * uv.getX(i), offV + (fh / CITY_TILE_M) * uv.getY(i));
    }
  }
  uv.needsUpdate = true;
  return g;
}

// --- neon signage boards ----------------------------------------------------
const NEON_W = 1024;
const NEON_H = 320;
const NEON_CELL = [
  { x: 8, y: 8, w: 300, h: 300 },
  { x: 320, y: 8, w: 300, h: 300 },
  { x: 632, y: 8, w: 380, h: 300 },
];

function neonAtlas() {
  const { c, ctx } = canvas(NEON_W, NEON_H);
  const rnd = mulberry(8821);
  ctx.fillStyle = '#04060a';
  ctx.fillRect(0, 0, NEON_W, NEON_H);
  ctx.textAlign = 'center';
  const draw = (n, fn) => {
    ctx.fillStyle = n.bg;
    ctx.fillRect(n.x, n.y, n.w, n.h);
    ctx.strokeStyle = n.fg;
    ctx.lineWidth = 7;
    ctx.strokeRect(n.x + 12, n.y + 12, n.w - 24, n.h - 24);
    ctx.fillStyle = n.fg;
    fn(n);
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = n.bg;
    for (let k = 0; k < 6; k++) ctx.fillRect(n.x + rnd() * (n.w - 14), n.y + rnd() * n.h, 3 + rnd() * 14, 2 + rnd() * 6);
    ctx.globalAlpha = 1;
  };
  draw({ ...NEON_CELL[0], bg: '#12060a', fg: '#ff4d6d' }, (n) => {
    ctx.font = 'bold 116px sans-serif';
    ctx.fillText('拉', n.x + n.w / 2, n.y + 140);
    ctx.fillText('麺', n.x + n.w / 2, n.y + 262);
  });
  draw({ ...NEON_CELL[1], bg: '#04101a', fg: '#4de3ff' }, (n) => {
    ctx.font = 'bold 104px sans-serif';
    ctx.fillText('24', n.x + n.w / 2, n.y + 150);
    ctx.font = 'bold 60px sans-serif';
    ctx.fillText('時間', n.x + n.w / 2, n.y + 232);
  });
  draw({ ...NEON_CELL[2], bg: '#100a16', fg: '#ffd166' }, (n) => {
    ctx.font = 'bold 78px sans-serif';
    ['ホ', 'テ', 'ル'].forEach((ch, k) => ctx.fillText(ch, n.x + 72 + k * 118, n.y + 148));
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText('Hotel Sunrise', n.x + n.w / 2, n.y + 244);
  });
  ctx.textAlign = 'left';
  return c;
}

// One-off bump sheet so concrete / enamel / painted steel do not all wear the
// same stucco relief as the store walls.
function bumpCanvas(seed, strength = 1.4) {
  const size = 256;
  const rnd = mulberry(seed);
  const raw = new Float32Array(size * size);
  for (let i = 0; i < raw.length; i++) raw[i] = rnd();
  const blur = (src) => {
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let s = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) s += src[(((y + dy + size) % size) * size) + ((x + dx + size) % size)];
        }
        out[y * size + x] = s / 25;
      }
    }
    return out;
  };
  const low = blur(raw);
  let lo = Infinity, hi = -Infinity;
  const f = new Float32Array(size * size);
  for (let i = 0; i < f.length; i++) {
    f[i] = low[i] * 0.72 + raw[i] * 0.28;
    if (f[i] < lo) lo = f[i];
    if (f[i] > hi) hi = f[i];
  }
  const span = hi - lo || 1;
  const at = (px, py) => f[(((py % size) + size) % size) * size + (((px % size) + size) % size)];
  const { ctx } = canvas(size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) / span;
      const dy = (at(x, y + 1) - at(x, y - 1)) / span;
      let nx = -dx * strength, ny = -dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const p = (y * size + x) * 4;
      img.data[p] = ((nx * 0.5 + 0.5) * 255) | 0;
      img.data[p + 1] = ((ny * 0.5 + 0.5) * 255) | 0;
      img.data[p + 2] = ((nz * 0.5 + 0.5) * 255) | 0;
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return ctx.canvas;
}

// ---------------------------------------------------------------------------
// public entry
// ---------------------------------------------------------------------------

export function buildStreetProps(sets) {
  const group = new Group();
  group.name = 'streetProps';

  // Copy-on-write for the shared PBR sheets: main.js hands the same `sets` object
  // to the store builder, so swapping a normal map in place would leak there.
  const withBump = (set, seed) => {
    if (!set) return set;
    const out = { diffuse: set.diffuse, normal: set.normal, arm: set.arm };
    if (set.normal) {
      out.normal = new CanvasTexture(bumpCanvas(seed));
      out.normal.wrapS = out.normal.wrapT = RepeatWrapping;
      out.normal.colorSpace = set.normal.colorSpace;
    }
    return out;
  };

  const mats = {
    concreteWet: applyPbr(makeWetSolid({
      color: 0xa9a7a0, roughness: 0.82, metalness: 0.02, wetDark: 0.5, wetRough: 0.24,
      wetBias: 1.0, envIntensity: 0.9,
    }), withBump(sets.sidewalk, 5521), { normalScale: 1.0 }),
    concreteDry: applyPbr(plainStandard({
      color: 0xb3b1a9, roughness: 0.9, metalness: 0.0, envMapIntensity: 0.4,
    }), withBump(sets.wall, 913), { normalScale: 0.85 }),
    steel: applyPbr(makeWetSolid({
      color: 0xffffff, roughness: 0.5, metalness: 0.74, wetDark: 0.58, wetRough: 0.18,
      wetBias: 0.9, envIntensity: 0.7, vertexColors: true,
    }), withBump(sets.metal, 2741), { normalScale: 0.9 }),
    paint: makeWetSolid({
      color: 0xffffff, roughness: 0.38, metalness: 0.2, wetDark: 0.66, wetRough: 0.17,
      wetBias: 0.85, envIntensity: 1.18, vertexColors: true,
    }),
    // vertexColors is what makes the per-item colours baked by bikeKit survive at
    // all. Without it mergeGeoms writes no color attribute (see addMerged) and the
    // whole bucket — every tyre, grip, saddle and pedal — fell back to this base
    // colour, so the wheels vanished against the wet asphalt.
    rubber: makeWetSolid({
      color: 0xffffff, roughness: 0.62, metalness: 0.06, wetDark: 0.84, wetRough: 0.14,
      wetBias: 0.8, envIntensity: 1.05, vertexColors: true,
    }),
    wire: makeWetSolid({
      color: 0x0a0c10, roughness: 0.42, metalness: 0.36, wetDark: 0.82, wetRough: 0.12,
      wetBias: 0.95, envIntensity: 1.5,
    }),
    porcelain: makeWetSolid({
      color: 0xc0c5c5, roughness: 0.22, metalness: 0.05, wetDark: 0.82, wetRough: 0.08,
      wetBias: 0.8, envIntensity: 1.6,
    }),
    city: plainStandard({ color: 0x6b7688, roughness: 0.88, metalness: 0.04, envMapIntensity: 0.3 }),
    cityTrim: plainStandard({ color: 0x121721, roughness: 0.7, metalness: 0.28, envMapIntensity: 0.35 }),
  };

  const vendTex = toTex(vendingAtlas());
  // Tone mapping is off in this scene, so anything whose map luminance clears
  // 1/intensity clips to flat white. At 1.35 the whole cabinet interior was over the
  // knee and the products disappeared in it — a lit vending machine is bright at its
  // SHOP, not bright at its back wall, so the intensity comes down and the atlas
  // background is painted as grey-white falling off to a dark plinth.
  mats.vend = new MeshStandardMaterial({
    map: vendTex, emissive: new Color(0xffffff), emissiveMap: vendTex, emissiveIntensity: 0.85,
    roughness: 0.32, metalness: 0.12, envMapIntensity: 0.7,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  // The door glass. At night the case interior is by far the brightest thing on the
  // machine and the pane only adds a skin over it, so this has to stay a whisper:
  // anything stronger and a low-roughness sheet over a dark envMap reads as a black
  // mirror and eats the products, which is what the first pass did.
  mats.vendGlass = new MeshStandardMaterial({
    color: 0xd6e4ec, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.13,
    envMapIntensity: 1.5, depthWrite: false, side: DoubleSide,
  });
  mats.vendLed = new MeshStandardMaterial({
    color: 0x06140d, emissive: new Color(0x3dff96), emissiveIntensity: 5.4, roughness: 0.3,
  });
  const signTex = toTex(signsAtlas());
  mats.sign = new MeshStandardMaterial({
    map: signTex, emissive: new Color(0x97a0b0), emissiveMap: signTex, emissiveIntensity: 0.45,
    roughness: 0.58, metalness: 0.05,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const cityTex = toTex(cityFacade(), { tile: true });
  mats.city.map = cityTex;
  mats.city.emissiveMap = cityTex;
  mats.city.emissive = new Color(0xffffff);
  mats.city.emissiveIntensity = 1.3;
  const neonTex = toTex(neonAtlas());
  mats.neon = new MeshStandardMaterial({
    color: 0x05070b, map: neonTex, emissive: new Color(0xffffff), emissiveMap: neonTex,
    emissiveIntensity: 3.4, roughness: 0.5, metalness: 0, side: DoubleSide,
  });
  mats.lamp = plainStandard({
    color: 0x0d1015, emissive: new Color(0xd8e9ff), emissiveIntensity: 8.5, roughness: 0.4,
  });
  mats.tab = plainStandard({
    color: 0x1a0b06, emissive: new Color(0xff4d24), emissiveIntensity: 2.8, roughness: 0.34,
  });
  mats.lens = {
    red: plainStandard({ color: 0x120404, emissive: new Color(0xff2b18), emissiveIntensity: 0.06, roughness: 0.22 }),
    amber: plainStandard({ color: 0x120c02, emissive: new Color(0xffa41f), emissiveIntensity: 0.06, roughness: 0.22 }),
    green: plainStandard({ color: 0x04120a, emissive: new Color(0x2bff77), emissiveIntensity: 4.6, roughness: 0.22 }),
    hand: plainStandard({ color: 0x120802, emissive: new Color(0xff7a1e), emissiveIntensity: 4.8, roughness: 0.28 }),
    walk: plainStandard({ color: 0x04120a, emissive: new Color(0x59ff9a), emissiveIntensity: 0.06, roughness: 0.28 }),
  };

  const regs = makeRegs();
  const push = (bucket, g, c) => regs.push(bucket, g, c);

  const ctx = { regs, push, mats, site: SITE };
  buildPoles(ctx);
  buildWires(ctx);
  buildSignal(ctx);
  buildRailings(ctx);
  buildVending(ctx);
  buildBikes(ctx);
  buildBins(ctx);
  buildCity(ctx);

  // --- commit merged buckets ---------------------------------------------
  const addMerged = (bucket, mat, name, cast, receive) => {
    const geom = mergeGeoms(regs[bucket], { color: mat.vertexColors });
    if (!geom.attributes.position || !geom.attributes.position.count) return null;
    const m = mesh(geom, mat, { cast, receive, name });
    group.add(m);
    return m;
  };

  addMerged('concreteWet', mats.concreteWet, 'polesFoot', true, true);
  addMerged('concreteDry', mats.concreteDry, 'poleShafts', true, true);
  addMerged('steel', mats.steel, 'streetSteel', true, true);
  addMerged('paint', mats.paint, 'paintedKit', true, true);
  addMerged('rubber', mats.rubber, 'rubberKit', true, false);
  addMerged('wires', mats.wire, 'aerialWires', false, false);
  addMerged('vend', mats.vend, 'vendingFronts', false, false);
  addMerged('vendGlass', mats.vendGlass, 'vendingGlass', false, false);
  addMerged('vendLed', mats.vendLed, 'vendingLeds', false, false);
  addMerged('signs', mats.sign, 'enamelSigns', false, false);
  addMerged('lampFaces', mats.lamp, 'lampEmitters', false, false);
  addMerged('city', mats.city, 'cityBlocks', false, false);
  addMerged('cityTrim', mats.cityTrim, 'cityTrim', false, false);
  addMerged('neon', mats.neon, 'cityNeon', false, false);

  // --- instanced buckets --------------------------------------------------
  const addInst = (list, geom, mat, name, cast) => {
    if (!list.length) return null;
    const im = new InstancedMesh(geom, mat, list.length);
    for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = !!cast;
    im.name = name;
    group.add(im);
    return im;
  };
  addInst(regs.insulators, insulatorGeo(), mats.porcelain, 'insulators', true);
  addInst(regs.posts, postGeo(), mats.steel, 'railingPosts', true);
  addInst(regs.tabs, tabGeo(), mats.tab, 'reflectorTabs', false);
  addInst(regs.spokes, spokeGeo(), mats.steel, 'bikeSpokes', false);

  // signal lenses stay separate meshes: that is what makes setPhase() free
  for (const m of regs.lensMeshes || []) group.add(m);

  group.userData.materials = mats;
  group.userData.signal = regs.signal;
  group.userData.stats = {
    poles: 4,
    vending: SITE.vending.length,
    bikes: SITE.fixtures.bikeRack.count,
    bins: SITE.bins.count,
    cityBlocks: regs.city.length,
    lensMeshes: (regs.lensMeshes || []).length,
  };
  return group;
}

// ---------------------------------------------------------------------------
// instanced source geometries
// ---------------------------------------------------------------------------

function insulatorGeo() {
  const g = mergeGeoms([
    xf(CYL(0.022, 0.026, 0.09, 6), [0, 0.045, 0]),
    xf(CYL(0.05, 0.038, 0.026, 10), [0, 0.104, 0]),
    xf(CYL(0.062, 0.044, 0.026, 10), [0, 0.13, 0]),
    xf(CYL(0.048, 0.03, 0.024, 10), [0, 0.155, 0]),
  ]);
  metricUV(g, 0.5);
  return g;
}

function postGeo() {
  const g = mergeGeoms([
    boxAt(0.09, 0.86, 0.09, 0, 0.43, 0, { metres: 1.6 }),
    boxAt(0.21, 0.016, 0.21, 0, 0.008, 0, { metres: 1.2 }),
    xf(CYL(0.015, 0.015, 0.075, 6), [0.07, 0.05, 0.07]),
    xf(CYL(0.015, 0.015, 0.075, 6), [-0.07, 0.05, 0.07]),
    xf(CYL(0.015, 0.015, 0.075, 6), [0.07, 0.05, -0.07]),
    xf(CYL(0.015, 0.015, 0.075, 6), [-0.07, 0.05, -0.07]),
  ]);
  metricUV(g, 1.4);
  tintGeo(g, 0x9298a0);
  return g;
}

function tabGeo() {
  return plane(0.115, 0.075);
}

function spokeGeo() {
  // unit spoke along +Y; scaled to the hub->rim radius and spun per instance.
  // A true spoke is a 2 mm flat blade, but at night on a wet street one that thin
  // disappears and the wheel reads as a black disc, so this is a slightly generous
  // stainless spoke with a bright tint that catches the storefront light.
  const g = CYL(0.0042, 0.0042, 1, 4);
  metricUV(g, 0.4);
  tintGeo(g, 0xe2e8ee);
  return g;
}

// ---------------------------------------------------------------------------
// 1. utility poles (電柱)
// ---------------------------------------------------------------------------

function buildPoles({ regs, push, site }) {
  const F = site.fixtures;
  const rnd = mulberry(10237);
  const grade = SITE.curb.height - 0.12;
  const splitY = 1.75;

  const POLES = [
    { key: 'corner', x: F.poleCorner.x, z: F.poleCorner.z, h: 9.0, armAxis: 'z', lamp: [10.6, 6.55, 2.7], xf: 0 },
    { key: 'west', x: F.poleWest.x, z: F.poleWest.z, h: 8.4, armAxis: 'z', lamp: [-9.1, 6.4, 2.7], xf: 1, transformer: true, steps: true },
    { key: 'farWest', x: F.poleFarWest.x, z: F.poleFarWest.z, h: 8.4, armAxis: 'z', xf: 2, steps: true },
    { key: 'north', x: F.poleNorth.x, z: F.poleNorth.z, h: 7.6, armAxis: 'x', xf: 3, guy: true },
  ];

  for (const p of POLES) {
    const lean = [(rnd() - 0.5) * 0.022, (rnd() - 0.5) * 0.34, (rnd() - 0.5) * 0.022];
    const rotY = lean[1];
    // local pole frame -> world, honouring the lean
    const at = (lx, ly, lz) => {
      _v1.set(lx, ly, lz).applyEuler(_eu.set(lean[0], lean[1], lean[2]));
      return [p.x + _v1.x, grade + _v1.y, p.z + _v1.z];
    };
    p.at = at;
    const rAt = (y) => lerp(0.11, 0.07, clamp(y / p.h, 0, 1));
    p.armY = [p.h - 1.0, p.h - 1.62];

    // tapered precast shell: wet lower metres, weathered upper
    push('concreteWet', xf(metricUV(CYL(rAt(splitY), rAt(0), splitY, 12), 1.5), at(0, splitY / 2, 0), lean));
    push('concreteWet', xf(metricUV(CYL(0.2, 0.235, 0.13, 12), 1.2), at(0, 0.05, 0), lean));
    push('concreteDry', xf(metricUV(CYL(rAt(p.h), rAt(splitY), p.h - splitY, 12), 1.5), at(0, (p.h + splitY) / 2, 0), lean));
    push('concreteDry', xf(metricUV(CYL(0.078, 0.078, 0.07, 12), 1.0), at(0, p.h + 0.02, 0), lean));

    // two crossarms with braces + pin insulators
    for (let a = 0; a < 2; a++) {
      const ay = p.armY[a];
      const len = a === 0 ? 1.66 : 1.34;
      const yaw = rotY + (p.armAxis === 'z' ? Math.PI / 2 : 0);
      push('steel', xf(metricUV(box(len, 0.13, 0.11, { metres: 1.4 }), 1.4), at(0, ay, 0), [0, yaw, 0]), 0x84898f);
      for (const sgn of [-1, 1]) {
        const brace = metricUV(T([[sgn * 0.07, ay - 0.44, 0], [sgn * 0.3, ay - 0.2, 0], [sgn * 0.58, ay - 0.06, 0]], 0.02, 5, 4), 1.2);
        push('steel', xf(brace, at(0, 0, 0), [0, yaw, 0]), 0x7b8087);
      }
      const n = a === 0 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * (len / (n + 0.4));
        const pos = at(p.armAxis === 'z' ? 0 : off, ay + 0.12, p.armAxis === 'z' ? off : 0);
        _q1.setFromAxisAngle(UP, rotY);
        regs.insulators.push(new Matrix4().compose(new Vector3(pos[0], pos[1], pos[2]), _q1, ONE));
      }
    }

    // cylindrical transformer: barrel, bands, hum-bushing, cooling fins, yoke
    if (p.transformer) {
      const tx = -0.38;
      const ty = p.armY[1] - 0.66;
      push('steel', xf(metricUV(CYL(0.22, 0.22, 0.74, 14), 1.1), at(tx, ty, 0), [0, rotY, 0]), 0x6f766e);
      for (const dy of [0.37, -0.37]) {
        push('steel', xf(metricUV(CYL(0.228, 0.222, 0.06, 14), 1.0), at(tx, ty + dy, 0), [0, rotY, 0]), 0x5c6260);
      }
      push('steel', xf(metricUV(CYL(0.055, 0.068, 0.17, 10), 0.8), at(tx - 0.08, ty + 0.46, 0), [0, rotY, 0]), 0xb6b2a6);
      for (let fi = 0; fi < 9; fi++) {
        const a = (fi / 9) * Math.PI * 2;
        const fin = metricUV(box(0.022, 0.58, 0.14, { metres: 1.0 }), 1.0);
        xf(fin, [0.245, 0, 0], [0, -a, 0]);
        push('steel', xf(fin, at(tx, ty, 0), [0, rotY, 0]), 0x646b68);
      }
      for (const dy of [0.2, -0.2]) {
        push('steel', xf(metricUV(box(0.34, 0.07, 0.11, { metres: 1.0 }), 1.0), at(tx + 0.16, ty + dy, 0), [0, rotY, 0]), 0x53585e);
      }
      p.txTop = at(tx - 0.08, ty + 0.55, 0);
      p.txArm = at(0, p.armY[0] + 0.1, 0.55);
    }

    // climbing step ladder (金輪) bolted up one side
    if (p.steps) {
      for (let s = 0; s < 9; s++) {
        const sy = 2.0 + s * 0.33;
        const off = rAt(sy) + 0.09;
        push('steel', xf(metricUV(box(0.2, 0.026, 0.026, { metres: 1.0 }), 1.0), at(off, sy, 0.07), [0.24, rotY, 0]), 0x8d9298);
        push('steel', xf(metricUV(box(0.15, 0.022, 0.055, { metres: 1.0 }), 1.0), at(off + 0.08, sy - 0.014, 0.07), [0, rotY, 0.22]), 0x9aa0a6);
      }
    }

    // warning / position plaques
    const cells = [SIGN.plaque, SIGN.plaque2, SIGN.warn, SIGN.button];
    for (let i = 0; i < 2; i++) {
      const y = 2.34 + i * 0.42;
      const yaw = rotY + Math.PI / 2;
      const q = plane(0.205, 0.127);
      uvRect(q, cell(...cells[(p.xf * 2 + i) % cells.length], SIGN_S, SIGN_S));
      push('signs', xf(q, at(rAt(y) + 0.014, y, 0), [0, yaw, 0]));
      push('paint', xf(metricUV(box(0.014, 0.145, 0.225, { metres: 1.2 }), 1.2), at(rAt(y) + 0.004, y, 0), [0, yaw, 0]), 0x2b3037);
    }

    // guy-wire (がーしん線) with tension disc and an anchor block under grade
    if (p.guy) {
      const dirx = 0.36, dirz = -0.93;
      const ax = p.x + dirx * 4.5;
      const az = p.z + dirz * 4.5;
      const top = at(0, p.armY[1] - 0.12, 0);
      const elbow = [lerp(top[0], ax, 0.58), lerp(top[1], grade + 0.62, 0.42), lerp(top[2], az, 0.58)];
      const foot = [lerp(elbow[0], ax, 0.7), grade + 0.34, lerp(elbow[2], az, 0.7)];
      push('wires', T([top, elbow, foot, [ax, grade + 0.12, az]], 0.0125, 20, 4));
      const disc = [lerp(elbow[0], foot[0], 0.45), lerp(elbow[1], foot[1], 0.45), lerp(elbow[2], foot[2], 0.45)];
      const yaw = Math.atan2(foot[0] - elbow[0], foot[2] - elbow[2]);
      push('steel', xf(metricUV(CYL(0.055, 0.055, 0.05, 10), 0.8), disc, [Math.PI / 2 - 0.62, 0, yaw]), 0x7d8288);
      push('steel', xf(metricUV(CYL(0.03, 0.03, 0.4, 6), 0.8), disc, [Math.PI / 2 - 0.62, 0, yaw]), 0x8d9298);
      push('concreteWet', xf(metricUV(box(0.36, 0.22, 0.36, { metres: 1.4 }), 1.4), [ax, grade + 0.05, az], [0, rotY, 0]));
    }

    // LED street-lamp head on a curved arm, aligned to lights.js SpotLight positions
    if (p.lamp) {
      const tip = p.lamp;
      const dx = tip[0] - p.x;
      const dz = tip[2] - p.z;
      const out = Math.hypot(dx, dz) || 1;
      const ux = dx / out;
      const uz = dz / out;
      const yaw = Math.atan2(ux, uz);
      const baseY = p.h - 3.1;
      const pts = [
        [p.x + ux * 0.06, grade + baseY - 0.3, p.z + uz * 0.06],
        [p.x + ux * 0.16, grade + baseY + 0.3, p.z + uz * 0.16],
        [lerp(p.x, tip[0], 0.55), lerp(grade + baseY + 0.42, tip[1], 0.5), lerp(p.z, tip[2], 0.55)],
        [lerp(p.x, tip[0], 0.9), tip[1] + 0.14, lerp(p.z, tip[2], 0.9)],
      ];
      push('steel', metricUV(T(pts, 0.036, 16, 5), 1.1), 0x767c82);
      const hood = metricUV(box(0.24, 0.14, 0.62, { metres: 1.2 }), 1.2);
      hood.rotateX(0.16);
      hood.rotateY(yaw);
      push('steel', xf(hood, [tip[0] + ux * 0.05, tip[1] + 0.07, tip[2] + uz * 0.05]), 0x5e646a);
      push('steel', xf(metricUV(box(0.15, 0.08, 0.17, { metres: 1.0 }), 1.0), [lerp(p.x, tip[0], 0.82), tip[1] + 0.16, lerp(p.z, tip[2], 0.82)], [0, yaw, 0]), 0x6b7176);
      // emissive face: 5 cm under the SpotLight origin, pointing down and out
      const face = plane(0.24, 0.52);
      face.rotateX(Math.PI / 2 - 0.16);
      face.rotateY(yaw);
      push('lampFaces', xf(face, [tip[0] + ux * 0.08, tip[1] - 0.05, tip[2] + uz * 0.08]));
    }
  }

  // primary drop from the upper arm into the transformer bushing
  const west = POLES[1];
  if (west.txTop && west.txArm) {
    push('wires', T([west.txArm, [lerp(west.txArm[0], west.txTop[0], 0.5) - 0.1, lerp(west.txArm[1], west.txTop[1], 0.5) + 0.16, west.txArm[2]], west.txTop], 0.014, 12, 4));
  }
}

// ---------------------------------------------------------------------------
// 2. aerial wires
// ---------------------------------------------------------------------------

function buildWires({ push }) {
  const F = SITE.fixtures;
  const rnd = mulberry(6411);
  const grade = SITE.curb.height - 0.12;
  const corner = { x: F.poleCorner.x, z: F.poleCorner.z, h: 9.0 };
  const west = { x: F.poleWest.x, z: F.poleWest.z, h: 8.4 };
  const far = { x: F.poleFarWest.x, z: F.poleFarWest.z, h: 8.4 };
  const north = { x: F.poleNorth.x, z: F.poleNorth.z, h: 7.6 };

  const topY = (p) => grade + p.h - 1.0 + 0.29;
  const lowY = (p) => grade + p.h - 1.62 + 0.2;
  const laterals = [-0.6, 0, 0.6];

  const spans = [
    { a: far, b: west, axis: 'z' },
    { a: west, b: corner, axis: 'z' },
    { a: corner, b: north, axis: 'x' },
  ];
  for (const s of spans) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z);
    const sag = 0.12 + len * 0.05;
    // three parallel service lines
    for (let i = 0; i < 3; i++) {
      const off = laterals[i];
      const a = [s.a.x + (s.axis === 'z' ? 0 : off), topY(s.a) + (i === 1 ? 0.05 : 0), s.a.z + (s.axis === 'z' ? off : 0)];
      const b = [s.b.x + (s.axis === 'z' ? 0 : off), topY(s.b) + (i === 1 ? 0.05 : 0), s.b.z + (s.axis === 'z' ? off : 0)];
      push('wires', T(catenary(a, b, sag + rnd() * 0.06, 18), 0.0165, 20, 4));
    }
    // thicker messaging / communications cable on the lower arm
    const a2 = [s.a.x + (s.axis === 'z' ? 0 : 0.22), lowY(s.a), s.a.z + (s.axis === 'z' ? 0.22 : 0)];
    const b2 = [s.b.x + (s.axis === 'z' ? 0 : 0.22), lowY(s.b), s.b.z + (s.axis === 'z' ? 0.22 : 0)];
    push('wires', T(catenary(a2, b2, sag * 0.9 + 0.12, 18), 0.033, 20, 5));
    // neutral slung from the pole tops
    push('wires', T(catenary([s.a.x, grade + s.a.h + 0.12, s.a.z], [s.b.x, grade + s.b.h + 0.12, s.b.z], sag * 0.5, 14), 0.011, 14, 4));
  }

  // service drop into the store's roof edge
  const roof = [SITE.store.x1 - 0.2, grade + SITE.elev.roofSlab + 0.42, SITE.store.z1 - 0.5];
  const fromNorth = [north.x - 0.22, topY(north) - 0.04, north.z + 0.22];
  push('wires', T(catenary(fromNorth, roof, 0.44, 16), 0.016, 16, 4));
  push('wires', T(catenary([fromNorth[0], fromNorth[1] - 0.18, fromNorth[2] + 0.2], [roof[0] + 0.1, roof[1] - 0.08, roof[2] + 0.18], 0.4, 14), 0.012, 14, 4));
  push('steel', xf(metricUV(box(0.1, 0.4, 0.1, { metres: 1.2 }), 1.2), [roof[0] + 0.06, roof[1] - 0.3, roof[2] + 0.14]), 0x6e747a);

  // weather head on the west end of the facade, drip tray, then one drop per machine
  const head = [SITE.store.x0 + 0.18, 3.66, SITE.store.z1 + 0.16];
  const fromWest = [west.x + 0.24, lowY(west) - 0.12, west.z - 0.32];
  push('wires', T(catenary(fromWest, head, 0.52, 16), 0.018, 16, 4));
  push('steel', xf(metricUV(box(0.14, 0.52, 0.13, { metres: 1.2 }), 1.2), [head[0] + 0.06, head[1] - 0.4, head[2] + 0.02]), 0x6e747a);

  let prev = head;
  SITE.vending.forEach((v) => {
    const mxp = v.x + 0.95;
    const tray = [mxp, 3.52, SITE.store.z1 + 0.14];
    push('wires', T(catenary(prev, tray, 0.1, 12), 0.013, 12, 4));
    prev = tray;
    push('wires', T(catenary(tray, [mxp + 0.26, 2.06, 0.34], 0.09, 10), 0.013, 10, 4));
    push('steel', xf(metricUV(CYL(0.028, 0.028, 0.16, 6), 0.8), [tray[0], tray[1] - 0.06, SITE.store.z1 + 0.1], [Math.PI / 2, 0, 0]), 0x767c82);
  });
}

// ---------------------------------------------------------------------------
// 3. traffic signal + pedestrian head
// ---------------------------------------------------------------------------

function buildSignal({ regs, push, mats }) {
  const S = SITE.fixtures.signal;
  const rnd = mulberry(3391);
  const grade = SITE.curb.height;

  // mast: shaft plus a lean that hangs the head out over the side road
  push('concreteWet', xf(metricUV(CYL(0.17, 0.21, 0.32, 12), 1.4), [S.x, grade + 0.16, S.z]));
  const shaftTop = [S.x - 0.04, grade + 4.35, S.z + 0.02];
  push('steel', metricUV(T([[S.x, grade + 0.28, S.z], [S.x - 0.02, grade + 2.4, S.z + 0.01], shaftTop], 0.088, 16, 8), 1.2), 0x7c8188);
  push('steel', xf(metricUV(CYL(0.115, 0.115, 0.26, 10), 1.0), [shaftTop[0], shaftTop[1] - 0.12, shaftTop[2]]), 0x31363c);
  const armPts = [
    shaftTop,
    [S.x + 0.62, grade + 4.86, S.z - 0.5],
    [S.x + 1.8, grade + 5.14, S.z - 1.5],
    [S.x + 2.9, grade + 5.0, S.z - 2.36],
    [S.x + 3.06, grade + 4.68, S.z - 2.42],
  ];
  push('steel', metricUV(T(armPts, 0.07, 22, 7), 1.2), 0x7c8188);

  // --- vehicular head at the arm tip, lenses facing +z (toward the camera)
  const hx = S.x + 3.06, hy = grade + 4.05, hz = S.z - 2.42;
  push('steel', xf(metricUV(box(0.46, 1.6, 0.34, { metres: 1.2 }), 1.2), [hx, hy, hz]), 0x23272d);
  push('steel', xf(metricUV(box(0.66, 1.84, 0.05, { metres: 1.2 }), 1.2), [hx, hy, hz - 0.2]), 0x1a1e23);
  push('steel', xf(metricUV(box(0.2, 0.2, 0.24, { metres: 1.2 }), 1.2), [hx, hy + 0.86, hz]), 0x23272d);
  const lensY = [0.46, 0, -0.46];
  const lensGeo = [[], [], [], [], []];
  for (let i = 0; i < 3; i++) {
    const d = metricUV(CYL(0.125, 0.125, 0.035, 16), 0.6);
    d.rotateX(Math.PI / 2);
    lensGeo[i].push(xf(d, [hx, hy + lensY[i], hz + 0.18]));
    const hood = extrude(roundedRectShape(0.42, 0.28, 0.07), 0.018);
    metricUV(hood, 0.8);
    push('steel', xf(hood, [hx, hy + lensY[i] + 0.14, hz + 0.1], [Math.PI / 2 - 0.6, 0, 0]), 0x191d22);
    for (const sgn of [-1, 1]) {
      push('steel', xf(metricUV(box(0.03, 0.13, 0.28, { metres: 0.9 }), 0.9), [hx + sgn * 0.2, hy + lensY[i] + 0.07, hz + 0.09], [0.32, 0, 0]), 0x191d22);
    }
  }
  // green straight-ahead arrow plate on the back of the head
  push('steel', xf(metricUV(box(0.36, 0.36, 0.06, { metres: 1.0 }), 1.0), [hx, hy - 1.0, hz], [0, 0, Math.PI / 4]), 0x21252a);

  // --- pedestrian head on the mast, facing the camera side
  const px = S.x + 0.03, py = grade + 2.42, pz = S.z + 0.02;
  push('steel', xf(metricUV(box(0.36, 0.78, 0.26, { metres: 1.1 }), 1.1), [px, py, pz - 0.1]), 0x24282e);
  push('steel', xf(metricUV(box(0.46, 0.9, 0.04, { metres: 1.1 }), 1.1), [px, py, pz - 0.26]), 0x1a1e23);
  for (const sgn of [-1, 1]) {
    const hood = extrude(roundedRectShape(0.3, 0.3, 0.06), 0.016);
    metricUV(hood, 0.7);
    push('steel', xf(hood, [px, py + sgn * 0.18, pz - 0.03], [Math.PI / 2 - 0.66, 0, 0]), 0x191d22);
  }
  lensGeo[3].push(xf(plane(0.245, 0.225), [px, py + 0.18, pz + 0.115], [0, 0.05, 0]));
  lensGeo[4].push(xf(plane(0.245, 0.225), [px, py - 0.18, pz + 0.115], [0, 0.05, 0]));

  // push-button box, tactile plate and the controller cabinet on the kerb
  push('steel', xf(metricUV(box(0.15, 0.21, 0.11, { metres: 1.0 }), 1.0), [px - 0.01, grade + 1.16, pz + 0.17]), 0x2c3137);
  push('paint', xf(metricUV(CYL(0.037, 0.037, 0.03, 10), 0.6), [px - 0.01, grade + 1.12, pz + 0.235], [Math.PI / 2, 0, 0]), 0xdcb63c);
  const btn = plane(0.1, 0.07);
  uvRect(btn, cell(...SIGN.button, SIGN_S, SIGN_S));
  push('signs', xf(btn, [px - 0.01, grade + 1.245, pz + 0.229]));
  push('steel', xf(metricUV(box(0.54, 0.8, 0.36, { metres: 1.4 }), 1.4), [S.x + 0.56, grade + 0.4, S.z + 0.54], [0, 0.1 + rnd() * 0.06, 0]), 0x8b9095);
  push('steel', xf(metricUV(box(0.57, 0.05, 0.39, { metres: 1.4 }), 1.4), [S.x + 0.56, grade + 0.81, S.z + 0.54], [0, 0.12, 0]), 0x757a80);

  // --- lens meshes (one per phase so emissiveIntensity can be driven per lens)
  const order = ['green', 'amber', 'red', 'hand', 'walk'];
  const meshByName = {};
  for (let i = 0; i < order.length; i++) {
    const g = mergeGeoms(lensGeo[i]);
    if (!g.attributes.position || !g.attributes.position.count) continue;
    const m = mesh(g, mats.lens[order[i]], { name: `lens_${order[i]}` });
    (regs.lensMeshes || (regs.lensMeshes = [])).push(m);
    meshByName[order[i]] = m;
  }

  // --- phase hook: mutate emissiveIntensity only, never rebuild geometry.
  const CYCLE = 12;
  // A lens is 25 cm across, so the bloom budget it gets is the whole corner of the
  // frame. Past ~5 radiance the green stopped being a lamp and became a hole.
  const PEAK = { green: 4.6, amber: 5.0, red: 4.4, hand: 4.8, walk: 5.0 };
  const OFF = 0.05;
  const setPhase = (t) => {
    const ph = ((Number(t) || 0) % CYCLE + CYCLE) % CYCLE;
    const toAmber = smoothstep(5.5, 5.85, ph);
    const toRed = smoothstep(6.9, 7.25, ph);
    mats.lens.green.emissiveIntensity = lerp(PEAK.green, OFF, toAmber);
    mats.lens.amber.emissiveIntensity = OFF + (PEAK.amber - OFF) * (toAmber - toRed);
    mats.lens.red.emissiveIntensity = lerp(OFF, PEAK.red, toRed);
    // pedestrian: the orange hand owns the first 7 s (blinking late in that
    // window), then the walking figure takes over.
    const blink = ph > 5.2 && ph < 7.0 ? (Math.sin(ph * 10.0) > 0 ? 1 : 0.1) : 1;
    const handOn = (1 - smoothstep(7.0, 7.3, ph)) * blink;
    const walkOn = smoothstep(7.0, 7.3, ph) * (1 - smoothstep(11.45, 11.8, ph));
    mats.lens.hand.emissiveIntensity = OFF + (PEAK.hand - OFF) * handOn;
    mats.lens.walk.emissiveIntensity = OFF + (PEAK.walk - OFF) * walkOn;
    return ph;
  };
  regs.signal = { setPhase, mats: mats.lens, meshes: meshByName, cycle: CYCLE };
}

// ---------------------------------------------------------------------------
// 4. W-profile pedestrian railings (歩行者護欄)
// ---------------------------------------------------------------------------

// Real folded W sheet: the cross-section is a triangle wave, extruded along the
// rail. Shape x = panel height, shape y = corrugation depth, extrude = length.
function wPanelShape(h, depth, thick, waves) {
  const s = new Shape();
  const half = h / 2;
  const step = h / waves;
  const zAt = (i) => (i === 0 || i === waves ? 0 : i % 2 === 1 ? depth : -depth);
  s.moveTo(-half, zAt(0));
  for (let i = 1; i <= waves; i++) s.lineTo(-half + i * step, zAt(i));
  for (let i = waves; i >= 0; i--) s.lineTo(-half + i * step, zAt(i) - thick);
  s.closePath();
  return s;
}

function buildRailings({ regs, push, site }) {
  const F = site.fixtures;
  const grade = SITE.curb.height;
  const panelH = 0.62;
  const bottom = 0.2;

  const run = (cfg, axis) => {
    const start = axis === 'x' ? cfg.x0 : cfg.z0;
    const end = axis === 'x' ? cfg.x1 : cfg.z1;
    const pitch = cfg.postPitch || 2.0;
    const stations = [];
    for (let s = start; s < end - 0.25; s += pitch) stations.push(s);
    if (!stations.length || end - stations[stations.length - 1] > 0.25) stations.push(end);

    const cy = grade + bottom + panelH / 2;
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i];
      const b = stations[i + 1];
      const len = b - a;
      if (len < 0.4) continue;
      const mid = (a + b) / 2;
      const g = extrude(wPanelShape(panelH - 0.08, 0.036, 0.007, 4), len - 0.07, { curveSegments: 1 });
      metricUV(g, 1.3);
      // local (length, height, depth) -> world
      g.rotateY(Math.PI / 2);
      g.rotateX(Math.PI / 2);
      if (axis === 'z') g.rotateY(Math.PI / 2);
      const pos = axis === 'x' ? [mid, cy, cfg.z] : [cfg.x, cy, mid];
      push('steel', xf(g, pos), 0x9aa0a6);
      // top rail
      const cap = metricUV(box(len - 0.03, 0.05, 0.11, { metres: 1.3 }), 1.3);
      push('steel', xf(cap, axis === 'x' ? [mid, grade + bottom + panelH + 0.03, cfg.z] : [cfg.x, grade + bottom + panelH + 0.03, mid]), 0x8f959b);
      // 3 reflective tabs per panel, on the road-facing side
      for (let t = 0; t < 3; t++) {
        const off = (t - 1) * (len / 3.4);
        const p = axis === 'x'
          ? [mid + off, grade + bottom + panelH - 0.14, cfg.z + 0.05]
          : [cfg.x + 0.05, grade + bottom + panelH - 0.14, mid + off];
        _q1.setFromAxisAngle(UP, axis === 'x' ? 0 : Math.PI / 2);
        regs.tabs.push(new Matrix4().compose(new Vector3(p[0], p[1], p[2]), _q1, ONE));
      }
    }
    for (const s of stations) {
      const p = axis === 'x' ? [s, grade, cfg.z] : [cfg.x, grade, s];
      _q1.setFromAxisAngle(UP, axis === 'x' ? Math.PI / 2 : 0);
      regs.posts.push(new Matrix4().compose(new Vector3(p[0], p[1], p[2]), _q1, ONE));
    }
  };

  run(F.railing, 'x');
  run(F.railingSide, 'z');
}

// ---------------------------------------------------------------------------
// 5. vending machines (自動販売機)
// ---------------------------------------------------------------------------

// A vending machine is the brightest object on the block and the one the wet
// ground most reliably mirrors, so it is worth the eleven extra boxes: what made
// these read as painted crates was that every part of the front was at the same
// depth. The anatomy below is the actual one — a recessed glass door in an alu
// frame, a control housing that stands proud of it, a spring flap over a hole, a
// lit header, and a dark 下パン so the cabinet floats above the paving.
function buildVending({ push, site }) {
  const grade = SITE.curb.height;
  const W = 1.14, H = 1.85, D = 0.68;
  // Enamel. These were a shade darker and, with only the street lamp on them at
  // eleven at night, three machines that are famously red, orange and blue read as
  // three maroon boxes. The header and the glass carry the light; the body only has
  // to carry the colour.
  const body = { drink: 0xd83028, coffee: 0xc4571c, drink2: 0x1f74a0 };
  const FRM = 0x7b828a;   // 前面枠 — anodised alu, never the body enamel
  const PANEL = 0x23272d; // 操作部 housing
  const DARK = 0x101318;
  const CHROME = 0xc4ccd4;

  site.vending.forEach((v, m) => {
    const mxp = v.x + 0.95;      // centred on the lights.js vending PointLight x
    const cz = 0.43;             // back clears the glazing, front face lands on its z
    const K = vendCells(m);
    const zf = cz + D / 2 + 0.012;
    const Y = (y) => grade + y;
    // Everything here is baked into merged buckets, so a box has to be translated
    // into the geometry itself. Passing the position as push()'s third argument
    // silently makes it the colour and leaves the part sitting at the world origin.
    const B = (w, h, d, x, y, z, bucket, c, metres = 1.6) =>
      push(bucket, xf(metricUV(box(w, h, d, { metres }), metres), [x, y, z]), c);
    // native 0..1 plane UVs: uvRect() maps them into the atlas cell
    const q = (rect, w, h, x, y, z) => {
      const g = plane(w, h);
      uvRect(g, cell(rect[0], rect[1], rect[2], rect[3], VEND_S, VEND_S));
      return xf(g, [x, y, z]);
    };

    // --- 下パン: an inset dark base plus a paving pad. Without the 100 mm shadow
    // gap the cabinet was a box that had simply been lowered into the street.
    B(W + 0.30, 0.04, D + 0.26, mxp, grade - 0.006, cz - 0.03, 'concreteWet', 0x9b998f, 1.4);
    B(W - 0.05, 0.11, D - 0.06, mxp, Y(0.055), cz, 'paint', DARK);
    B(W + 0.012, 0.055, D + 0.012, mxp, Y(0.138), cz, 'paint', 0x2f343b);

    // --- 本体. A rear shell plus a front picture-frame surround, because the glass
    // door has to be an actual opening. As one solid box the product face ended up
    // 30 mm behind the enamel and every machine read as a dark slab with a sticker
    // on it — which is exactly what the first pass did.
    const bh = H - 0.10;
    const byc = Y(0.10 + bh / 2);
    const FZ = cz + D / 2;                 // the enamel front
    const CAV = 0.15;                      // recess depth
    const ow = 0.72, oh = 1.02;
    const ox = mxp - 0.15, oy = Y(1.06);
    const paint0 = body[v.kind] ?? 0x9aa0a6;
    B(W, bh, D - CAV, mxp, byc, cz - CAV / 2, 'paint', paint0);
    const SUD = (w, h, x, y) => B(w, h, CAV, x, y, FZ - CAV / 2, 'paint', paint0);
    SUD(ox - ow / 2 - (mxp - W / 2), bh, (mxp - W / 2 + ox - ow / 2) / 2, byc);
    SUD(mxp + W / 2 - (ox + ow / 2), bh, (mxp + W / 2 + ox + ow / 2) / 2, byc);
    SUD(ow, Y(H) - (oy + oh / 2), ox, (Y(H) + oy + oh / 2) / 2);
    SUD(ow, oy - oh / 2 - Y(0.10), ox, (oy - oh / 2 + Y(0.10)) / 2);
    // Flanks get their own plane and a set of ventilation slats. Seen from an angle
    // down the frontage this is the difference between a machine and a silhouette.
    // The plate is a mid charcoal, not near-black: at 0x171b21 the side of the
    // neighbouring machine was a void you could not tell from the facade behind it.
    for (const s of [-1, 1]) {
      B(0.014, bh - 0.14, D - 0.12, mxp + s * (W / 2 + 0.002), Y(0.20 + (bh - 0.14) / 2), cz - 0.01, 'paint', 0x2c333b);
      for (let i = 0; i < 4; i++) {
        B(0.022, 0.013, 0.22, mxp + s * (W / 2 + 0.004), Y(0.30 + i * 0.03), cz - 0.04, 'paint', DARK, 1.0);
      }
    }

    // --- ガラス戸. The reveal is the surround's own inner faces, so the goods sit
    // 150 mm inside the machine, and the alu border stands proud of the enamel.
    push('vend', q(K.win, ow, oh, ox, oy, FZ - CAV + 0.005));
    // Chrome shelf lips, on the four row lines the atlas draws its prices under.
    // They catch the street lamp and are the only thing in the frontage that gets a
    // hard specular, which is what sells the depth of the case.
    for (const f of [0.223, 0.405, 0.588, 0.771]) {
      B(ow * 0.95, 0.016, 0.03, ox, oy + oh / 2 - f * oh, FZ - CAV + 0.055, 'steel', CHROME, 1.0);
    }
    const fT = 0.05, fD = 0.06;
    for (const [fw, fh, fx, fy] of [
      [fT, oh + fT * 2, ox - ow / 2 - fT / 2, oy],
      [fT, oh + fT * 2, ox + ow / 2 + fT / 2, oy],
      [ow, fT, ox, oy + oh / 2 + fT / 2],
      [ow, fT, ox, oy - oh / 2 - fT / 2],
    ]) B(fw, fh, fD, fx, fy, FZ + 0.02 - fD / 2, 'paint', FRM, 1.0);
    push('vendGlass', xf(plane(ow + fT * 1.7, oh + fT * 1.7), [ox, oy, FZ - 0.014]));
    // 戸枠 stile + the four hinge knuckles on the door's own left edge.
    B(0.028, oh + 0.03, 0.028, ox - ow / 2 - 0.014, oy, FZ + 0.02, 'steel', 0x99a1aa, 1.0);
    for (let i = 0; i < 4; i++) {
      B(0.024, 0.072, 0.05, mxp - W / 2 - 0.004, Y(0.42 + i * 0.42), cz, 'steel', 0x5c636b, 1.0);
    }

    // --- 操作部. One block that overshoots the front by 90 mm, with the money
    // mouths as actual recesses in it. This is the piece the eye uses to decide the
    // machine is a machine.
    B(0.30, 0.98, 0.10, mxp + 0.40, Y(1.19), zf + 0.038, 'paint', PANEL);
    B(0.31, 0.02, 0.11, mxp + 0.40, Y(1.685), zf + 0.043, 'paint', 0x3b414a, 1.0);
    push('vend', q(K.key, 0.235, 0.293, mxp + 0.40, Y(0.985), zf + 0.09));
    for (const [w, h, y] of [[0.21, 0.062, 1.46], [0.15, 0.05, 1.32]]) {
      // A chrome bezel behind the dark mouth. Without it the coin slot was a black
      // rectangle on a black panel and only the green lamp above it was visible, so
      // the whole money half of the control housing read as a blank.
      B(w + 0.028, h + 0.024, 0.014, mxp + 0.40, Y(y), zf + 0.081, 'steel', CHROME, 1.0);
      B(w, h, 0.024, mxp + 0.40, Y(y), zf + 0.088, 'paint', DARK, 1.0);
      // The ready lamp above each mouth. Everything a coin goes near is lit.
      push('vendLed', xf(plane(w * 0.5, 0.008), [mxp + 0.40, Y(y + h / 2 + 0.01), zf + 0.101]));
    }
    // コイン受け: the shallow dish the change drops into. A bare dark cylinder laid
    // on its side read as a hole punched through the keypad, and it sat at a height
    // the button matrix also occupies. It is a chrome bezel with a dark inset now,
    // below the keys, which is where the rim catches the machine's own light.
    B(0.112, 0.082, 0.03, mxp + 0.40, Y(0.775), zf + 0.075, 'steel', CHROME, 1.0);
    B(0.082, 0.056, 0.014, mxp + 0.40, Y(0.775), zf + 0.092, 'paint', DARK, 1.0);

    // --- 商品取出口: a dark bezel standing proud of the surround, a spring flap in
    // front of it, and a chrome lip to push. The atlas draws the flap; this gives it
    // somewhere to be. Everything here has to clear FZ, which is now solid.
    B(0.28, 0.26, 0.06, mxp + 0.40, Y(0.46), FZ + 0.012, 'paint', DARK, 1.0);
    push('vend', q(K.ret, 0.245, 0.208, mxp + 0.40, Y(0.455), FZ + 0.045));
    B(0.27, 0.02, 0.032, mxp + 0.40, Y(0.603), FZ + 0.055, 'steel', CHROME, 1.0);

    // --- 上部ランプ: the lit header, proud of the front and under the cowl.
    B(0.98, 0.22, 0.06, mxp - 0.03, Y(1.72), zf - 0.006, 'paint', 0x1e2228);
    push('vend', q(K.stripe, 0.55, 0.22, mxp - 0.03, Y(1.72), zf + 0.026));
    // --- 屋根 with a drip edge, so the front gets a horizontal shadow line.
    B(W + 0.07, 0.09, D + 0.10, mxp, Y(H + 0.035), cz - 0.02, 'paint', 0x1f2328);
    B(W + 0.09, 0.022, 0.034, mxp, Y(H + 0.002), zf + 0.05, 'steel', 0x8d949d, 1.0);
    // --- 広告パネル between the plinth and the bottom of the door. Flush against
    // the enamel (zf would leave it hanging 12 mm off the face like a loose board).
    push('vend', q(K.back, 0.54, 0.207, mxp - 0.15, Y(0.30), FZ + 0.006));
  });
}

// ---------------------------------------------------------------------------
// 6. bicycles
// ---------------------------------------------------------------------------

// Charcoal is the honest colour for a commuter bike, but four parked together in
// the dark went unreadable. A real Japanese rack is dominated by dark, low-
// chroma frames with one or two pale ones, so the four slots are brick, slate,
// ivory and navy — the previous teal-and-orange set made the rack look like a
// pile of toys rather than something people ride to work on.
const BIKE_PAINT = [0x8e4238, 0x3a5666, 0xbdb8a6, 0x2f3b4a];

function buildBikes({ regs, push, site }) {
  const R = site.fixtures.bikeRack;
  const grade = SITE.curb.height;
  const rnd = mulberry(991);
  const wheelR = 0.35;
  // The bead circle is not the outside of the wheel. The tyre torus is built at
  // wheelR with a 26 mm tube, so the rubber reaches wheelR + 0.026 and an axle
  // planted at wheelR buried every wheel 26 mm inside the pavement.
  const tyreR = wheelR + 0.026;

  // low U-bar rack: a hoop per bay plus tying rails
  for (let i = 0; i < R.count; i++) {
    const x = R.x + i * R.pitch;
    push('steel', metricUV(T([
      [x, grade, R.z - 0.42],
      [x, grade + 0.48, R.z - 0.4],
      [x, grade + 0.68, R.z - 0.24],
      [x, grade + 0.73, R.z],
      [x, grade + 0.68, R.z + 0.24],
      [x, grade + 0.48, R.z + 0.4],
      [x, grade, R.z + 0.42],
    ], 0.028, 20, 6), 1.1), 0x8b9095);
    push('steel', xf(metricUV(box(0.05, 0.05, 0.86, { metres: 1.1 }), 1.1), [x, grade + 0.24, R.z]), 0x8b9095);
    if (i < R.count - 1) {
      for (const sz of [-0.41, 0.41]) {
        push('steel', xf(metricUV(box(R.pitch, 0.046, 0.046, { metres: 1.1 }), 1.1), [x + R.pitch / 2, grade + 0.2, R.z + sz]), 0x7e8388);
      }
    }
  }

  for (let bi = 0; bi < R.count; bi++) {
    const bx = R.x + bi * R.pitch;
    const color = BIKE_PAINT[bi % BIKE_PAINT.length];
    const yaw = -Math.PI / 2 + (bi % 2 ? 0.05 : -0.05);
    // A side stand is on +z, so the bike falls away from it, toward -z: that is a
    // negative rotation about its own forward axis. Alternating the sign per slot
    // propped half the bikes onto the wrong side of their own kickstand.
    const lean = -(0.04 + rnd() * 0.03);
    // ±0.22 rad of splay threw the front wheels of adjacent slots toward each other
    // and read as 交错 from the street; a rack of parked bikes is tidier than that.
    const spin = (rnd() - 0.5) * 0.08;
    const basket = bi === 0;
    const umbrella = false;

    // The hoop sits at x = bx, so a bike whose own plane is also at bx has the bar
    // running straight through its frame. Parking one metre to the side and letting
    // the lean take the weight onto the bar is what a commuter actually does, and it
    // is the difference between a bike in a rack and a rack impaling a bike.
    // Sign must match the lean: tipping toward -X means the frame starts at +X of
    // the hoop, so the top tube arrives on the bar instead of away from it.
    const side = (lean > 0 ? 1 : -1) * 0.115;

    // bike frame: lean about its own (yawed) forward axis, then place
    _q1.setFromAxisAngle(UP, yaw);
    _q2.setFromAxisAngle(_v2.copy(XAX).applyQuaternion(_q1), lean).premultiply(_q1);
    const bikeM = new Matrix4().compose(new Vector3(bx + side, grade, R.z), _q2.clone().normalize(), ONE);
    // steering pivot: rotate the fork assembly about the head-tube axis (x = 0.45)
    const steer = new Matrix4()
      .multiplyMatrices(new Matrix4().makeTranslation(0.45, 0, 0), new Matrix4().makeRotationY(spin));
    steer.multiply(new Matrix4().makeTranslation(-0.45, 0, 0));

    const bake = (g, c, bucket, viaSteer) => {
      if (viaSteer) g.applyMatrix4(steer);
      g.applyMatrix4(bikeM);
      push(bucket, g, c);
    };

    const rear = [-0.475, tyreR - 0.006, 0];
    const front = [0.585, tyreR - 0.006, 0];
    const bb = [-0.02, 0.275, 0];
    const seatTop = [-0.205, 0.875, 0];
    const headTop = [0.40, 0.985, 0];
    const headBot = [0.452, 0.775, 0];

    // --- diamond frame
    // One straight tube per frame member, at a radius that survives the wet
    // specular. The previous version ran every member through a mid control point
    // at 0.012-0.016 m, so four of them curved into each other at the seat cluster
    // and the whole bike read as a bundle of garden canes rather than a frame.
    bake(metricUV(T([bb, seatTop], 0.023, 3, 6), 1.0), color, 'paint');          // seat tube
    bake(metricUV(T([bb, headBot], 0.025, 5, 6), 1.0), color, 'paint'); // down tube
    bake(metricUV(T([seatTop, headTop], 0.019, 5, 6), 1.0), color, 'paint'); // top tube
    bake(metricUV(T([[-0.235, 0.99, 0], seatTop], 0.018, 2, 6), 1.0), color, 'paint');  // seat post
    for (const side of [-1, 1]) {
      // rear triangle: two straight stays, not a swept curve
      bake(metricUV(T([seatTop, [rear[0], rear[1] + 0.03, side * 0.048]], 0.013, 3, 5), 1.0), color, 'paint');
      bake(metricUV(T([bb, [rear[0], bb[1], side * 0.052]], 0.016, 3, 5), 1.0), color, 'paint');
      // fork: one blade per side, straight from the head tube to the axle
      bake(metricUV(T([headBot, [0.50, 0.55, side * 0.043], [front[0], front[1], side * 0.048]], 0.015, 5, 5), 1.0), color, 'paint', true);
      // cranks + pedals
      const ca = 0.62 + side * Math.PI;
      const crank = metricUV(box(0.17, 0.014, 0.024, { metres: 0.8 }), 0.8);
      bake(xf(crank, [bb[0] + Math.cos(ca) * 0.085, bb[1] + Math.sin(ca) * 0.085, side * 0.063], [0, 0, ca]), 0x9ba1a8, 'steel');
      const pedal = metricUV(box(0.1, 0.022, 0.046, { metres: 0.7 }), 0.7);
      bake(xf(pedal, [bb[0] + Math.cos(ca) * 0.17, bb[1] + Math.sin(ca) * 0.17, side * 0.092]), 0x14171b, 'rubber');
    }
    bake(metricUV(T([headTop, headBot], 0.028, 2, 6), 1.0), 0x2c3138, 'steel');
    // the stem that carries the bars, so the bars are not floating off the head tube
    bake(metricUV(T([[0.40, 0.99, 0], [0.425, 1.055, 0]], 0.017, 2, 6), 1.0), 0x9aa1a8, 'steel', true);

    // --- saddle
    const sad = extrude(roundedRectShape(0.27, 0.17, 0.07), 0.03);
    metricUV(sad, 0.8);
    sad.rotateX(Math.PI / 2);
    bake(xf(sad, [-0.25, 1.02, 0], [0, 0, -0.05]), 0x23262b, 'rubber');

    // --- handlebar, grips, levers (they steer with the front wheel)
    for (const side of [-1, 1]) {
      bake(metricUV(T([
        [headTop[0], headTop[1] + 0.02, 0],
        [headTop[0] + 0.02, headTop[1] + 0.1, side * 0.05],
        [headTop[0] + 0.005, headTop[1] + 0.115, side * 0.1],
        [headTop[0] - 0.045, headTop[1] + 0.095, side * 0.2],
        [headTop[0] - 0.08, headTop[1] + 0.055, side * 0.235],
      ], 0.013, 12, 5), 0.9), 0xb7bdc4, 'steel', true);
      const grip = metricUV(CYL(0.017, 0.019, 0.11, 8), 0.6);
      bake(xf(grip, [headTop[0] - 0.06, headTop[1] + 0.072, side * 0.226], [0.44, 0, side * 0.9]), 0x14171b, 'rubber', true);
      const lever = metricUV(box(0.02, 0.012, 0.11, { metres: 0.6 }), 0.6);
      bake(xf(lever, [headTop[0] - 0.03, headTop[1] + 0.045, side * 0.252], [0.22, 0, 0.42]), 0xa8aeb5, 'steel', true);
    }

    // --- wheels
    const addWheel = (axle, steered) => {
      // Wet rubber is not black: a film of rainwater on the sidewall takes the
      // street lamp as a specular, and 0x121418 made every wheel a dead silhouette.
      // Both rings are centred on the origin by TorusGeometry, so they need the
      // same axle translation the hub, the shelf and the mudguards get. Without it
      // the tyre and the rim of both wheels sat stacked at the bottom bracket —
      // which is why every bike read as a frame with no wheels plus a knot of
      // tubing in the middle.
      const tyre = metricUV(TOR(wheelR, 0.026, 8, 26), 0.7);
      // A slate-grey sidewall, not jet black. On wet asphalt at night a true-black
      // tyre has no luminance separation from the ground, and the eye then reads the
      // wheel as missing. This is the colour of a rain-wet sidewall catching a street
      // lamp, and it only reaches the render because mats.rubber now carries vertex colours.
      bake(xf(tyre, axle), 0x4d555e, 'rubber', steered);
      const rim = metricUV(TOR(wheelR - 0.034, 0.014, 6, 24), 0.7);
      bake(xf(rim, axle), 0xc0c6cd, 'steel', steered);
      const shelf = metricUV(CYL(wheelR - 0.032, wheelR - 0.032, 0.028, 24, true), 0.7);
      shelf.rotateX(Math.PI / 2);
      bake(xf(shelf, axle), 0x9aa1a8, 'steel', steered);
      const hub = metricUV(CYL(0.03, 0.03, 0.095, 10), 0.6);
      hub.rotateX(Math.PI / 2);
      bake(xf(hub, axle), 0xb2b8bf, 'steel', steered);
      // 14 spokes laced in two opposed hands. Eighteen at this radius overlapped
      // into a solid star, and twelve vertical ones read as a fan.
      const wm = new Matrix4().makeTranslation(axle[0], axle[1], axle[2]);
      if (steered) wm.multiply(new Matrix4().makeRotationY(spin));
      const inner = 0.05, outer = wheelR - 0.034;
      for (let s = 0; s < 14; s++) {
        const a = (s / 14) * Math.PI * 2 + (steered ? 0.34 : 0);
        _q1.setFromAxisAngle(ZAX, a);
        _q2.setFromAxisAngle(UP, (s % 2 ? 1 : -1) * 0.22);
        _q1.multiply(_q2);
        const m = new Matrix4().compose(
          new Vector3(0, (inner + outer) / 2, 0),
          _q1.clone().normalize(),
          new Vector3(1, outer - inner, 1),
        );
        m.premultiply(wm).premultiply(bikeM);
        regs.spokes.push(m);
      }
    };
    addWheel(rear, false);
    addWheel(front, true);

    // --- mudguards: a thin channel swept around the tyre, plus two stays
    const guard = (axle, arcStart, arcLen, stayA, steered) => {
      // A fender is a thin channel, not a tube. radialSegments 3 gave a triangular
      // section, and stretching that 2x across the wheel produced a wide flat blade
      // rather than stamped steel. 4 segments at 8.5 mm, stretched 1.7x, reads as a
      // ~29 mm wide guard with a 17 mm lip.
      // tyreR is already the OUTER edge of the tread, so the old +0.021 centreline
      // put the guard's inner face 10 mm clear of the tyre and its outer face 32 mm
      // beyond it: a bright halo concentric with, and visibly larger than, the wheel
      // itself. That halo is what read as 「轮胎缺失」— the eye took the fender for the
      // rim and the dark tyre below it for a gap. +0.011 with an 8.5 mm tube leaves a
      // 2.5 mm crown gap and puts the outer face only 20 mm past the tread, so the
      // guard sits inside the wheel's silhouette instead of outside it.
      const gr = tyreR + 0.011;
      const g = TOR(gr, 0.0085, 4, 30, arcLen);
      g.rotateZ(arcStart);
      g.scale(1, 1, 1.7);
      metricUV(g, 0.9);
      // Stainless, not the frame colour. A painted guard at full saturation was the
      // brightest thing at wheel radius, which is exactly why it competed with the
      // tyre for "which ring is the wheel".
      bake(xf(g, axle), 0x5a6169, 'steel', steered);
      // a stay from the hub out to the guard at stayA, or it floats off the axle
      for (const sz of [-0.038, 0.038]) {
        bake(metricUV(T([
          [axle[0], axle[1], axle[2] + sz],
          [axle[0] + Math.cos(stayA) * gr * 0.72, axle[1] + Math.sin(stayA) * gr * 0.72, axle[2] + sz],
          [axle[0] + Math.cos(stayA) * gr, axle[1] + Math.sin(stayA) * gr, axle[2] + sz],
        ], 0.006, 6, 4), 0.8), 0x9aa1a8, 'steel', steered);
      }
    };
    // Angle 0 is forward, π/2 is straight up, π is rearward. Both guards used to
    // start below forward-horizontal and sweep only ~105°, so each one ended with
    // its tip driven down the FRONT of its own wheel and covered none of the rear.
    // That is the blade-in-the-pavement read, and it is why the row looked like it
    // had no tyres: the only thing the eye picked out below the hub was fender.
    // The rear guard stops short of horizontal-forward so it clears the chainring.
    guard(rear, 0.55, 2.74, 1.92, false);
    guard(front, -0.5, 2.9, 2.05, true);

    // --- rear rack, chain guard, kickstand, ring lock + cable
    bake(xf(metricUV(box(0.36, 0.016, 0.18, { metres: 1.0 }), 1.0), [-0.3, 0.94, 0]), 0xaeb4bb, 'steel');
    // Two straight legs each side. The old four swept splines converged on a
    // point behind the seat and turned the whole rear end into a knot.
    for (const sx of [-0.44, -0.17]) {
      for (const sz of [-0.075, 0.075]) {
        bake(metricUV(T([[sx, 0.93, sz], [sx + 0.02, 0.7, sz * 0.8], [-0.44, 0.46, sz * 0.5]], 0.008, 3, 4), 0.8), 0x9aa1a8, 'steel');
      }
    }
    const chainDisc = metricUV(CYL(0.11, 0.11, 0.013, 16), 0.7);
    chainDisc.rotateX(Math.PI / 2);
    bake(xf(chainDisc, [bb[0], bb[1], 0.063]), color, 'paint');
    // A full-coverage 通勤车 chain case is a stamped cover, not a flat plate: it has
    // a raised boss over the spindle and a smaller inset disc, and without them the
    // whole drive end read as a lollipop stuck to the bike.
    const boss = metricUV(CYL(0.036, 0.036, 0.016, 12), 0.6);
    boss.rotateX(Math.PI / 2);
    bake(xf(boss, [bb[0], bb[1], 0.075]), 0xb9bfc6, 'steel');
    const nut = metricUV(CYL(0.014, 0.014, 0.012, 6), 0.5);
    nut.rotateX(Math.PI / 2);
    bake(xf(nut, [bb[0], bb[1], 0.086]), 0x8a9198, 'steel');
    const caseLip = metricUV(TOR(0.104, 0.006, 4, 20), 0.7);
    bake(xf(caseLip, [bb[0], bb[1], 0.07]), 0xd0d6dc, 'steel');
    const ringGear = metricUV(CYL(0.088, 0.088, 0.009, 16), 0.7);
    ringGear.rotateX(Math.PI / 2);
    bake(xf(ringGear, [bb[0], bb[1], 0.053]), 0xc4cad1, 'steel');
    bake(metricUV(T([[0.0, 0.42, 0.03], [0.02, 0.2, 0.11], [0.035, 0.015, 0.165]], 0.009, 6, 4), 0.8), 0x8f959c, 'steel');
    const shoe = metricUV(box(0.055, 0.013, 0.032, { metres: 0.7 }), 0.7);
    bake(xf(shoe, [0.04, 0.014, 0.175]), 0x2a2f36, 'rubber');
    bake(xf(metricUV(box(0.08, 0.06, 0.032, { metres: 0.8 }), 0.8), [-0.245, 0.71, -0.03], [0, 0, 0.2]), 0x2b3037, 'rubber');
    bake(xf(TOR(0.058, 0.01, 5, 12), [-0.2, 0.63, -0.055], [0.4, 0.5, 0]), 0x9fa6ad, 'steel');
    // The coil lock. It used to run out to x = +0.36, which is in front of the
    // seat tube and inside the neighbouring bike's rack hoop — the single biggest
    // source of 交错 in the row. Now it loops only through the rear wheel and the
    // rack above it, which is where a commuter actually threads it.
    bake(metricUV(T([
      [-0.21, 0.73, -0.05],
      [-0.37, 0.57, -0.13],
      [-0.45, 0.31, -0.06],
      [-0.33, 0.15, 0.06],
      [-0.13, 0.24, 0.13],
      [-0.03, 0.52, 0.09],
      [-0.13, 0.75, -0.01],
    ], 0.0095, 18, 5), 0.8), 0x24282e, 'rubber');

    // --- the four things that make a parked bike read as a Japanese commuter ----
    // Dynamo headlight, bell, rear reflector and spoke reflectors. None of them is
    // large, and at a metre they are exactly the silhouette cues the eye uses to
    // decide "bicycle" rather than "tangle of tubes" — which is what these were
    // reading as before.
    {
      const lampBody = metricUV(CYL(0.029, 0.033, 0.052, 12), 0.6);
      lampBody.rotateZ(Math.PI / 2);
      bake(xf(lampBody, [0.455, 1.005, 0]), 0xb9c0c7, 'steel', true);
      const lens = metricUV(CYL(0.026, 0.026, 0.008, 12), 0.6);
      lens.rotateZ(Math.PI / 2);
      bake(xf(lens, [0.484, 1.005, 0]), 0xe9f2c8, 'paint', true);
      const stem = metricUV(box(0.018, 0.03, 0.018, { metres: 0.6 }), 0.6);
      bake(xf(stem, [0.43, 1.0, 0]), 0x8f959c, 'steel', true);

      const bell = metricUV(CYL(0.021, 0.025, 0.028, 10), 0.6);
      bake(xf(bell, [0.372, 1.075, 0.085]), 0xd8a03c, 'steel', true);

      const ref = metricUV(box(0.012, 0.052, 0.072, { metres: 0.7 }), 0.7);
      bake(xf(ref, [-0.298, 0.795, 0], [0, 0, 0.1]), 0xc4362a, 'paint');
      const tail = metricUV(box(0.014, 0.02, 0.05, { metres: 0.7 }), 0.7);
      bake(xf(tail, [-0.318, 0.905, 0]), 0x8e2418, 'paint');
    }

    // One clip reflector per wheel at three clock positions, on the outboard side of
    // the rim. Orange against the wet charcoal tyre is the brightest thing on the
    // bike at night, which is the point of them.
    for (const [axle, steered] of [[rear, false], [front, true]]) {
      for (let s = 0; s < 3; s++) {
        const a = (s / 3) * Math.PI * 2 + 0.5 + bi * 0.4;
        const rr = wheelR - 0.075;
        const chip = metricUV(box(0.05, 0.026, 0.012, { metres: 0.6 }), 0.6);
        bake(xf(chip, [axle[0] + Math.cos(a) * rr, axle[1] + Math.sin(a) * rr, 0.031], [0, 0, a]),
          s === 1 ? 0xe8b23a : 0xf2743a, 'paint', steered);
      }
    }

    // --- front basket (drawn wire) and, on one bike, a dropped umbrella
    if (basket) {
      // 前カゴ is a drawn-wire basket: two elliptical rings, slats between them,
      // a gridded base. The old version laid slats on a drifting diagonal, which
      // from two metres read as a knot of wire in front of the handlebars.
      const bh = 0.19, by2 = 0.93, bx2 = 0.34;
      const at = 0.112, az = 0.129;   // base ellipse semi-axes
      const bt = 0.13, bz = 0.15;     // rim ellipse semi-axes
      const ellipse = (y, sx, sz) => {
        const g = TOR(0.14, 0.0055, 4, 18);
        g.rotateX(Math.PI / 2);
        g.scale(sx / 0.14, 1, sz / 0.14);
        bake(xf(g, [bx2, y, 0]), 0xb6bcc3, 'steel', true);
      };
      ellipse(by2 - bh / 2, at, az);
      ellipse(by2 + bh / 2, bt, bz);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const c = Math.cos(a), s = Math.sin(a);
        bake(metricUV(T([
          [bx2 + c * at, by2 - bh / 2, s * az],
          [bx2 + c * bt, by2 + bh / 2, s * bz],
        ], 0.005, 2, 4), 0.6), 0xaeb4bb, 'steel', true);
      }
      for (let i = -2; i <= 2; i++) {
        const x = (i / 2) * at * 0.8;
        const z = az * Math.sqrt(Math.max(0.15, 1 - (x / at) ** 2));
        bake(metricUV(T([[bx2 + x, by2 - bh / 2, -z], [bx2 + x, by2 - bh / 2, z]], 0.0045, 2, 4), 0.6),
          0xa8aeb5, 'steel', true);
        const zz = (i / 2) * az * 0.8;
        const xx = at * Math.sqrt(Math.max(0.15, 1 - (zz / az) ** 2));
        bake(metricUV(T([[bx2 - xx, by2 - bh / 2, zz], [bx2 + xx, by2 - bh / 2, zz]], 0.0045, 2, 4), 0.6),
          0xa8aeb5, 'steel', true);
      }
      // the two ears that bolt the basket to the stem
      for (const sz of [-1, 1]) {
        bake(metricUV(T([[bx2 - 0.02, by2 + bh / 2, sz * bz], [0.44, 1.0, sz * 0.06]], 0.006, 4, 4), 0.6),
          0xc3c9d0, 'steel', true);
      }
      if (umbrella) {
        // A folded umbrella lying in the 前カゴ, tip out the front, J-handle back
        // near the rider. The first pass put the fat end forward and the ferrule
        // behind it, and because it also sat above the basket rim it read as a red
        // horn on the handlebars instead of something clipped in the wire.
        const tilt = -(Math.PI / 2 - 0.22);   // local +Y now points forward and up
        const fab = metricUV(CYL(0.013, 0.031, 0.40, 8), 0.8);
        fab.rotateZ(tilt);
        bake(xf(fab, [bx2 - 0.02, by2 - 0.03, 0.02]), 0xc8324a, 'paint', true);
        const ferr = metricUV(CYL(0.006, 0.012, 0.10, 6), 0.7);
        ferr.rotateZ(tilt);
        bake(xf(ferr, [bx2 + 0.245, by2 + 0.02, 0.02]), 0xe6e2d8, 'paint', true);
        const hd = metricUV(CYL(0.014, 0.014, 0.09, 6), 0.7);
        hd.rotateZ(tilt);
        bake(xf(hd, [bx2 - 0.245, by2 - 0.075, 0.02]), 0x24282e, 'rubber', true);
        bake(xf(metricUV(box(0.062, 0.013, 0.022, { metres: 0.6 }), 0.6),
          [bx2 - 0.29, by2 - 0.09, 0.02], [0, 0, tilt]), 0x24282e, 'rubber', true);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 7. bin station
// ---------------------------------------------------------------------------

function buildBins({ push, site }) {
  const B = site.bins;
  const grade = SITE.curb.height;
  const cols = [0xa8352d, 0x2b5f96, 0xd2a12b];
  const pitch = 0.86;
  const w = 0.62, h = 0.74, d = 0.76;
  const zc = B.z0 + ((B.count - 1) * pitch) / 2;

  for (let i = 0; i < B.count; i++) {
    const z = B.z0 + i * pitch;
    push('paint', xf(metricUV(box(w, h, d, { metres: 1.9 }), 1.9), [B.x, grade + h / 2, z]), cols[i % 3]);
    push('paint', xf(metricUV(box(w + 0.05, 0.08, d + 0.05, { metres: 1.6 }), 1.6), [B.x, grade + 0.04, z]), 0x23272c);
    // tilted lid with a sunken mouth
    push('steel', xf(metricUV(box(w - 0.02, 0.05, d - 0.06, { metres: 1.4 }), 1.4), [B.x, grade + h + 0.06, z], [0, 0, -0.13]), 0x7e848a);
    // explicit colour: the rubber bucket now respects vertex colours, so an
    // untinted push here would render the sunken lid mouth as white.
    push('rubber', xf(metricUV(box(w - 0.22, 0.035, d - 0.32, { metres: 1.2 }), 1.2), [B.x - 0.07, grade + h + 0.04, z], [0, 0, -0.13]), 0x212529);
    // colour-coded label plate on the alley-facing side (+x)
    const plate = plane(0.42, 0.25);
    uvRect(plate, cell(...SIGN.bin, SIGN_S, SIGN_S));
    push('signs', xf(plate, [B.x + w / 2 + 0.008, grade + h * 0.6, z], [0, Math.PI / 2, 0]));
    for (const sz of [-1, 1]) {
      push('steel', xf(metricUV(box(0.07, 0.06, 0.07, { metres: 1.0 }), 1.0), [B.x, grade + 0.03, z + (sz * d) / 2 + sz * 0.05]), 0x3a3f45);
    }
  }

  // signboard over the station
  const span = (B.count - 1) * pitch + 1.0;
  const board = plane(span, 0.44);
  uvRect(board, cell(...SIGN.bin, SIGN_S, SIGN_S));
  push('signs', xf(board, [B.x + 0.44, grade + 1.74, zc], [0, Math.PI / 2, 0]));
  for (const dy of [1.97, 1.5]) {
    push('steel', xf(metricUV(box(0.05, 0.05, span + 0.1, { metres: 1.2 }), 1.2), [B.x + 0.42, grade + dy, zc]), 0x5e646a);
  }
  for (const dz of [-span / 2 + 0.06, span / 2 - 0.06]) {
    push('steel', xf(metricUV(CYL(0.032, 0.032, 1.62, 8), 1.0), [B.x + 0.42, grade + 0.82, zc + dz]), 0x6b7176);
  }

  // mesh screen panels on the two open ends: thin bars, no alpha test
  for (const zEnd of [zc + span / 2 - 0.05, B.z0 - 0.52]) {
    for (let i = 0; i < 9; i++) {
      push('steel', xf(metricUV(box(0.014, 0.88, 0.014, { metres: 0.9 }), 0.9), [B.x - 0.34 + i * 0.09, grade + 0.52, zEnd]), 0x8c9298);
    }
    for (let j = 0; j < 6; j++) {
      push('steel', xf(metricUV(box(0.78, 0.013, 0.013, { metres: 0.9 }), 0.9), [B.x + 0.02, grade + 0.16 + j * 0.15, zEnd]), 0x8c9298);
    }
  }
}

// ---------------------------------------------------------------------------
// 8. distant city
// ---------------------------------------------------------------------------

function buildCity({ push }) {
  const rnd = mulberry(60481);
  const bd = SITE.bounds;
  const bands = [
    { n: 5, x0: bd.x0 - 26, x1: SITE.store.x0 - 9, z0: bd.z0 + 3, z1: bd.z0 + 20 },
    { n: 5, x0: SITE.store.x0 - 5, x1: SITE.store.x1 + 3, z0: bd.z0 - 22, z1: bd.z0 + 1 },
    { n: 4, x0: bd.x1 + 5, x1: bd.x1 + 30, z0: SITE.fixtures.poleNorth.z - 6, z1: 1 },
    { n: 3, x0: bd.x0 + 3, x1: SITE.store.x0 - 11, z0: SITE.road.main.z1 + 7, z1: bd.z1 + 10 },
  ];

  const blocks = [];
  // The far skyline was written when this whole west side was empty. コーポ・ヨリミチ
  // now stands at x -15.4..-8.4, z -17.4..-10.2, and a silhouette box placed over it
  // shows through the 外壁 as a grey slab the moment the camera is in the alley or in
  // 301. Skip any block whose footprint touches the plot, plus a metre of air.
  const overHome = (x, z, w, d) => x + w / 2 > RES.x0 - 1 && x - w / 2 < RES.x1 + 1
    && z + d / 2 > RES.z0 - 1 && z - d / 2 < RES.z1 + 1;
  for (const band of bands) {
    for (let i = 0; i < band.n; i++) {
      const w = 7 + rnd() * 8;
      const d = 6 + rnd() * 9;
      const h = 8 + rnd() * 19;
      const bx = lerp(band.x0, band.x1, (i + 0.5) / band.n) + (rnd() - 0.5) * 4;
      const bz = lerp(band.z0, band.z1, (i + 0.5) / band.n) + (rnd() - 0.5) * 4;
      if (overHome(bx, bz, w, d)) continue;
      blocks.push({
        x: bx,
        z: bz,
        w, d, h,
        // Phase into the shared facade tile. Without it every block would light
        // the same window on the same floor and the skyline would read as one
        // repeated stencil.
        ou: rnd(), ov: rnd(), q: blocks.length % 4,
      });
    }
  }

  for (const b of blocks) {
    // Native BoxGeometry UVs (0..1 per face) so uvRect() can drop one atlas
    // quadrant onto every side without metre tiling getting in the way.
    const g = new BoxGeometry(b.w, b.h, b.d);
    uvFacade(g, b.w, b.h, b.d, b.ou, b.ov);
    push('city', xf(g, [b.x, b.h / 2, b.z]));
    push('cityTrim', xf(metricUV(box(b.w + 0.5, 0.42, b.d + 0.5, { metres: 2.4 }), 2.4), [b.x, b.h + 0.2, b.z]));
    if (rnd() > 0.3) {
      push('cityTrim', xf(metricUV(CYL(0.9, 0.9, 2.2, 8), 1.8), [b.x + (rnd() - 0.5) * b.w * 0.4, b.h + 1.4, b.z + (rnd() - 0.5) * b.d * 0.4]));
      push('cityTrim', xf(metricUV(CYL(0.98, 0.94, 0.18, 8), 1.8), [b.x + (rnd() - 0.5) * b.w * 0.4, b.h + 2.6, b.z + (rnd() - 0.5) * b.d * 0.4]));
    }
    if (rnd() > 0.45) {
      const ax = b.x - b.w * 0.25;
      const az = b.z + b.d * 0.2;
      push('cityTrim', xf(metricUV(CYL(0.07, 0.02, 4.6, 5), 1.4), [ax, b.h + 2.5, az]));
      for (let k = 0; k < 3; k++) {
        push('cityTrim', xf(metricUV(box(1.6 - k * 0.4, 0.05, 0.05, { metres: 1.2 }), 1.2), [ax, b.h + 1.3 + k * 1.15, az]));
      }
    }
    if (rnd() > 0.55) {
      push('cityTrim', xf(metricUV(box(2.6, 1.7, 2.1, { metres: 2.2 }), 2.2), [b.x + b.w * 0.2, b.h + 0.95, b.z - b.d * 0.15]));
    }
  }

  // three neon boards on the faces that turn toward the street
  const picks = [
    { b: blocks[5], c: 0, face: 'z' },
    { b: blocks[7], c: 1, face: 'x' },
    { b: blocks[1], c: 2, face: 'z' },
  ];
  for (const nb of picks) {
    if (!nb.b) continue;
    const src = NEON_CELL[nb.c];
    const ratio = src.w / src.h;
    const bh = 2.2 + rnd() * 1.1;
    const bw2 = bh * ratio;
    const geo = plane(bw2, bh);
    uvRect(geo, cell(src.x, src.y, src.w, src.h, NEON_W, NEON_H));
    const y = nb.b.h * (0.42 + rnd() * 0.3);
    if (nb.face === 'z') {
      push('neon', xf(geo, [nb.b.x, y, nb.b.z + nb.b.d / 2 + 0.14]));
      push('cityTrim', xf(metricUV(box(bw2 + 0.3, bh + 0.3, 0.12, { metres: 2 }), 2), [nb.b.x, y, nb.b.z + nb.b.d / 2 + 0.05]));
    } else {
      push('neon', xf(geo, [nb.b.x - nb.b.w / 2 - 0.14, y, nb.b.z], [0, -Math.PI / 2, 0]));
      push('cityTrim', xf(metricUV(box(0.12, bh + 0.3, bw2 + 0.3, { metres: 2 }), 2), [nb.b.x - nb.b.w / 2 - 0.05, y, nb.b.z]));
    }
  }
}

// ---------------------------------------------------------------------------
// Name compatibility: this module owns src/world/props.js and its contract is
// buildStreetProps(); the alias keeps an import written as `buildProps` working.
// ---------------------------------------------------------------------------

export { buildStreetProps as buildProps };
