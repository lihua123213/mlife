import {
  CanvasTexture, ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter,
  NoColorSpace, RepeatWrapping,
} from 'three';
import { MASK_BOUNDS, MASK_SPAN, SITE, toMaskUV } from '../site.js';
import { canvas, fbmField, mulberry, normalFromField, packChannels } from '../core/texutil.js';

const MASK_SIZE = 2048;

function worldToPx(x, z, size) {
  const uv = toMaskUV(x, z, { x: 0, y: 0 });
  return [uv.x * size, uv.y * size];
}

function inRect(x, z, r) {
  return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
}

// Hand-placed puddles that make the hero reflection read: the big one sits on the
// crossing so the store sign mirrors straight into the default camera frame.
const HERO_PUDDLES = [
  { x: 2.6, z: 6.4, rx: 3.4, rz: 2.1, d: 1.0 },
  { x: -2.2, z: 9.6, rx: 3.0, rz: 1.7, d: 0.92 },
  { x: 6.4, z: 11.2, rx: 2.6, rz: 1.5, d: 0.85 },
  { x: 1.2, z: 4.2, rx: 2.0, rz: 1.0, d: 0.8 },
  { x: -5.6, z: 5.4, rx: 2.4, rz: 1.3, d: 0.78 },
  { x: 12.6, z: 0.4, rx: 2.6, rz: 1.6, d: 0.86 },
  { x: 14.8, z: -6.2, rx: 3.0, rz: 1.9, d: 0.8 },
  { x: -1.0, z: 1.9, rx: 2.6, rz: 0.8, d: 0.6 },
  { x: 8.6, z: 1.6, rx: 1.9, rz: 0.9, d: 0.7 },
];

function paintPuddles(size) {
  const { c, ctx } = canvas(size);
  const rnd = mulberry(4711);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);

  const stamp = (x, z, rx, rz, depth, rot = 0) => {
    const [px, py] = worldToPx(x, z, size);
    const [prx, prz] = [
      (rx / MASK_SPAN.x) * size,
      (rz / MASK_SPAN.z) * size,
    ];
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(255,255,255,${depth})`);
    g.addColorStop(0.55, `rgba(255,255,255,${depth * 0.85})`);
    g.addColorStop(0.85, `rgba(255,255,255,${depth * 0.35})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.scale(Math.max(prx, 0.5), Math.max(prz, 0.5));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // Gutter bands: water runs to the kerb on both roads.
  for (let i = 0; i < 34; i++) {
    const x = -22 + rnd() * 44;
    stamp(x, SITE.road.main.z0 + 0.55 + rnd() * 1.5, 1.6 + rnd() * 2.6, 0.55 + rnd() * 0.5, 0.55 + rnd() * 0.35, 0);
  }
  for (let i = 0; i < 20; i++) {
    const z = -18 + rnd() * 20;
    stamp(SITE.road.side.x0 + 0.6 + rnd() * 1.4, z, 0.6 + rnd() * 0.5, 1.8 + rnd() * 2.8, 0.5 + rnd() * 0.35, 0);
  }
  // Sidewalk puddles collect in the slab joints and the accessible ramp.
  for (let i = 0; i < 26; i++) {
    const onFront = rnd() > 0.35;
    if (onFront) stamp(-10 + rnd() * 20, 0.9 + rnd() * 2.0, 0.7 + rnd() * 1.5, 0.35 + rnd() * 0.5, 0.35 + rnd() * 0.4);
    else stamp(7.6 + rnd() * 2.3, -8 + rnd() * 10, 0.4 + rnd() * 0.6, 0.7 + rnd() * 1.5, 0.32 + rnd() * 0.4);
  }
  for (const p of HERO_PUDDLES) stamp(p.x, p.z, p.rx, p.rz, p.d, (rnd() - 0.5) * 0.7);
  // speckle
  for (let i = 0; i < 260; i++) {
    stamp(-40 + rnd() * 62, -30 + rnd() * 50, 0.25 + rnd() * 0.9, 0.18 + rnd() * 0.7, 0.2 + rnd() * 0.35, rnd() * 3.14);
  }
  return ctx.getImageData(0, 0, size, size).data;
}

function paintDripAndGrime(size) {
  const { c, ctx } = canvas(size);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const px = (x, z) => worldToPx(x, z, size);
  const unit = (w) => (w / MASK_SPAN.x) * size;

  // Wet line where the awning sheds water, plus streaks down the kerb face.
  const [dx0, dy0] = px(SITE.store.x0 - 0.5, SITE.canopy.z + 0.02);
  const [dx1] = px(SITE.store.x1 + 0.5, 0);
  const grad = ctx.createLinearGradient(0, dy0 - unit(0.9), 0, dy0 + unit(1.1));
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.95)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(dx0, dy0 - unit(0.9), dx1 - dx0, unit(2.0));

  // Side road kerb drip
  const [sx, sy0] = px(SITE.walk.right.x1 + 0.05, -9);
  const [, sy1] = px(0, 3.0);
  const g2 = ctx.createLinearGradient(sx - unit(0.7), 0, sx + unit(0.7), 0);
  g2.addColorStop(0, 'rgba(255,255,255,0)');
  g2.addColorStop(0.5, 'rgba(255,255,255,0.7)');
  g2.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g2;
  ctx.fillRect(sx - unit(0.7), sy0, unit(1.4), sy1 - sy0);

  // Oil sheen near the kerb where cars idle
  ctx.globalCompositeOperation = 'lighter';
  const rnd = mulberry(9931);
  for (let i = 0; i < 40; i++) {
    const [ax, ay] = px(-30 + rnd() * 50, SITE.road.main.z0 + 0.4 + rnd() * 1.8);
    const r = unit(0.5 + rnd() * 2.2);
    const g = ctx.createRadialGradient(ax, ay, 0, ax, ay, r);
    g.addColorStop(0, 'rgba(120,60,255,0.35)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ax, ay, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return ctx.getImageData(0, 0, size, size).data;
}

// R puddle | G dampness (dry under cover) | B drip+sheen | A reserved
export function makeWetnessMask() {
  const size = MASK_SIZE;
  const puddle = paintPuddles(size);
  const drip = paintDripAndGrime(size);
  const damp = fbmField(size, { seed: 21, octaves: [3, 7, 15, 31, 63], warp: 0.12 });
  const detail = fbmField(size, { seed: 88, octaves: [32, 96, 190] });

  const G = new Float32Array(size * size);
  for (let py = 0; py < size; py++) {
    const z = MASK_BOUNDS.z0 + ((py + 0.5) / size) * MASK_SPAN.z;
    for (let px = 0; px < size; px++) {
      const x = MASK_BOUNDS.x0 + ((px + 0.5) / size) * MASK_SPAN.x;
      const i = py * size + px;

      let base = 0.82 + damp[i] * 0.26;
      if (inRect(x, z, { x0: SITE.store.x0 - 0.6, x1: SITE.store.x1 + 0.6, z0: -0.05, z1: SITE.canopy.z })) {
        // Under the awning: genuinely dry, with a damp band against the wall.
        const t = (z - SITE.store.z1) / (SITE.canopy.z - SITE.store.z1);
        const shelter = Math.min(1, Math.max(0, (t - 0.1) / 0.55));
        base *= 0.05 + 0.5 * shelter * shelter;
        const wallBand = 1 - Math.min(1, Math.max(0, (t - 0.0) / 0.16));
        base += wallBand * 0.12;
      }
      // SITE.walk.right has no z1 (z < undefined was always false, so this damp
  // reduction never ran). The right walk shares the front walk's z extent.
  if (x > SITE.walk.right.x0 && x < SITE.walk.right.x1 && z > SITE.store.z1 - 0.1 && z < SITE.walk.front.z1) {
        base *= 0.9;
      }
      // Inside the store: no rain at all.
      if (inRect(x, z, SITE.store)) base = 0.0;
      // Road crown sheds water towards the kerbs.
      if (z > SITE.road.main.z0 && z < SITE.road.main.z1) {
        const t = (z - SITE.road.main.z0) / (SITE.road.main.z1 - SITE.road.main.z0);
        base *= 0.72 + 0.5 * Math.pow(Math.abs(t * 2 - 1), 1.4);
      }
      if (x > SITE.road.side.x0 && x < SITE.road.side.x1) {
        const t = (x - SITE.road.side.x0) / (SITE.road.side.x1 - SITE.road.side.x0);
        base *= 0.74 + 0.46 * Math.pow(Math.abs(t * 2 - 1), 1.4);
      }
      G[i] = Math.min(1, base + detail[i] * 0.06);
    }
  }

  const R = new Float32Array(size * size);
  const Gf = G;
  const B = new Float32Array(size * size);
  const A = new Float32Array(size * size);
  const store = SITE.store;
  for (let py = 0, i = 0; py < size; py++) {
    const z = MASK_BOUNDS.z0 + ((py + 0.5) / size) * MASK_SPAN.z;
    const insideZ = z > store.z0 && z < store.z1;
    for (let px = 0; px < size; px++, i++) {
      const x = MASK_BOUNDS.x0 + ((px + 0.5) / size) * MASK_SPAN.x;
      const dry = insideZ && x > store.x0 && x < store.x1 ? 0 : 1;
      const p = i * 4;
      R[i] = (puddle[p] / 255) * dry;
      B[i] = Math.max(drip[p + 2] / 255, drip[p] * 0.25) * dry;
      A[i] = (drip[p + 2] / 255) * 0.9 * dry;
      Gf[i] *= dry;
    }
  }
  const c = packChannels(size, [R, Gf, B, A]);
  const tex = new CanvasTexture(c);
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = false; // canvas row 0 must correspond to v = 0 (north edge of the site)
  tex.colorSpace = NoColorSpace; // raw data, no sRGB decode
  tex.name = 'WetnessMask';
  return tex;
}

export function makeWaveNormal(size = 512) {
  const field = fbmField(size, { seed: 5, octaves: [2, 4, 9, 18, 37], gains: [1, 0.55, 0.3, 0.17, 0.09], warp: 0.35 });
  const c = normalFromField(size, field, 2.6);
  const tex = new CanvasTexture(c);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.colorSpace = NoColorSpace;
  tex.name = 'WetWaveNormal';
  return tex;
}
