// Canvas helpers for procedural texture authoring. Everything here is CPU-side
// and runs once at boot; results are uploaded as CanvasTextures.

export function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  return { c, ctx, w, h };
}

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Bilinear sample of a low-res random grid -> cheap value noise without a JS noise lib.
function gridNoise(rnd, cells) {
  const g = new Float32Array((cells + 1) * (cells + 1));
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  return (u, v) => {
    const x = u * cells;
    const y = v * cells;
    // JS % keeps the sign, so a warped uv below 0 produced a negative array
    // index -> undefined -> NaN across the whole field (visible as seams in the
    // wave normals and black bands in the rain mist).
    const xi = ((Math.floor(x) % cells) + cells) % cells;
    const yi = ((Math.floor(y) % cells) + cells) % cells;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const s = (t) => t * t * (3 - 2 * t);
    const a = g[yi * (cells + 1) + xi];
    const b = g[yi * (cells + 1) + xi + 1];
    const c = g[(yi + 1) * (cells + 1) + xi];
    const d = g[(yi + 1) * (cells + 1) + xi + 1];
    return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
  };
}

// fbm as a Float32Array in [0,1], tileable in each octave.
export function fbmField(size, { seed = 1, octaves = [2, 4, 8, 16, 32], gains = null, warp = 0 } = {}) {
  const rnd = mulberry(seed);
  const layers = octaves.map((cells, i) => ({ cells, fn: gridNoise(mulberry(seed + i * 977), cells), amp: (gains ? gains[i] : 1 / (1 << i)) }));
  const total = layers.reduce((s, l) => s + l.amp, 0);
  const out = new Float32Array(size * size);
  const warpAmp = warp * size;
  const wx = gridNoise(mulberry(seed + 5501), 3);
  const wy = gridNoise(mulberry(seed + 7703), 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let u = x / size;
      let v = y / size;
      if (warpAmp) {
        u += (wx(x / size, y / size) - 0.5) * warp;
        v += (wy(x / size, y / size) - 0.5) * warp;
      }
      let sum = 0;
      for (const l of layers) sum += l.fn(u, v) * l.amp;
      out[y * size + x] = sum / total;
    }
  }
  return out;
}

export function fieldToCanvas(size, field, { lo = 0, hi = 1, channel = 'rgba', tint = [255, 255, 255] } = {}) {
  const { c, ctx } = canvas(size);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(1, (field[i] - lo) / (hi - lo || 1)));
    const p = i * 4;
    if (channel === 'l') {
      const g = (v * 255) | 0;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = g;
    } else {
      img.data[p] = (v * tint[0]) | 0;
      img.data[p + 1] = (v * tint[1]) | 0;
      img.data[p + 2] = (v * tint[2]) | 0;
    }
    img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function packChannels(size, channels) {
  const { c, ctx } = canvas(size);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    for (let k = 0; k < 4; k++) {
      const src = channels[k];
      img.data[p + k] = src ? (Math.max(0, Math.min(1, src[i])) * 255) | 0 : k === 3 ? 255 : 0;
    }
    img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function fromCanvas(ctx, fn, size) {
  const src = ctx.getImageData(0, 0, size, size);
  const out = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) out[i] = fn(src.data, i * 4);
  return out;
}

// Height-ish field -> tangent-space normal map canvas, with a strength multiplier.
export function normalFromField(size, field, strength = 1) {
  const { c, ctx } = canvas(size);
  const img = ctx.createImageData(size, size);
  const at = (x, y) => field[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1;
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
  return c;
}

// Random blobs, used for grime, puddles, rust.
export function blobs(ctx, w, h, count, { rnd, minR, maxR, color, composite = 'source-over', drift = 0 } = {}) {
  ctx.save();
  ctx.globalCompositeOperation = composite;
  for (let i = 0; i < count; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = minR + rnd() * (maxR - minR);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.45 + rnd() * 0.9), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    if (drift) {
      const g2 = ctx.createRadialGradient(x + drift, y, 0, x + drift, y, r * 0.6);
      g2.addColorStop(0, color);
      g2.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
      ctx.fillStyle = g2;
      ctx.fill();
    }
  }
  ctx.restore();
}

// Tileable stamping: draws each blob nine times so edges wrap.
export function blobsTiled(ctx, w, h, count, opts) {
  const { rnd } = opts;
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      ctx.save();
      ctx.translate(ox * w, oy * h);
      blobs(ctx, w, h, count, opts);
      ctx.restore();
      void rnd;
    }
  }
}

export const css = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

export function roughnessFromHeight(size, field, { base = 0.9, range = 0.35 } = {}) {
  return field.map((v) => Math.max(0, Math.min(1, base - (1 - v) * range)));
}
