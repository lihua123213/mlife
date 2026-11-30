import {
  CanvasTexture, EquirectangularReflectionMapping, MeshStandardMaterial, NoColorSpace,
  PMREMGenerator, RepeatWrapping, SRGBColorSpace, TextureLoader,
} from 'three';
import { canvas, fbmField, mulberry, normalFromField } from './texutil.js';

const BASE = (import.meta.env.BASE_URL || '/') + 'assets/';

export const ASSET_BASE = BASE;

function tex(url, { srgb = false, repeat = 1, aniso = 8 } = {}) {
  return new Promise((resolve) => {
    new TextureLoader().load(
      url,
      (t) => {
        t.wrapS = t.wrapT = RepeatWrapping;
        t.repeat.set(repeat, repeat);
        t.anisotropy = aniso;
        t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
        t.needsUpdate = true;
        resolve(t);
      },
      undefined,
      () => resolve(null),
    );
  });
}

// A believable stand-in so the scene still renders if a download was skipped.
function fallbackSet({ tint = [92, 96, 100], seed = 3, grain = 64 }) {
  const size = 512;
  const rnd = mulberry(seed);
  const { c, ctx } = canvas(size);
  ctx.fillStyle = `rgb(${tint[0]},${tint[1]},${tint[2]})`;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 5200; i++) {
    const v = (rnd() - 0.5) * 46;
    ctx.fillStyle = `rgba(${(tint[0] + v) | 0},${(tint[1] + v) | 0},${(tint[2] + v) | 0},0.5)`;
    ctx.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  const field = fbmField(size, { seed: seed + 11, octaves: [4, 12, 32, grain] });
  const normalCanvas = normalFromField(size, field, 1.5);
  const { c: rc, ctx: rctx } = canvas(size);
  const img = rctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const r = (0.55 + field[i] * 0.45) * 255;
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = r * (0.75 + field[i] * 0.3);
    img.data[i * 4 + 3] = 255;
  }
  rctx.putImageData(img, 0, 0);
  const mk = (canvasEl, srgb) => {
    const t = new CanvasTexture(canvasEl);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    return t;
  };
  return { diffuse: mk(c, true), normal: mk(normalCanvas, false), arm: mk(rc, false), fallback: true };
}

// Loads manifest.json then every map needed. Missing entries transparently
// become procedural sets so the render never blocks on a bad download.
export async function loadPbrAssets(onProgress = () => {}) {
  let manifest = null;
  try {
    const res = await fetch(BASE + 'manifest.json', { cache: 'no-cache' });
    if (res.ok) manifest = await res.json();
  } catch { /* offline: everything falls back */ }

  const sets = {};
  const wanted = manifest ? Object.keys(manifest.materials) : [];
  let done = 0;
  const total = wanted.length * 3 + 1;

  const fallbacks = {
    asphalt: { tint: [58, 60, 64], grain: 96 },
    sidewalk: { tint: [126, 124, 120], grain: 48 },
    tile: { tint: [196, 196, 190], grain: 32 },
    metal: { tint: [138, 142, 146], grain: 40 },
    wall: { tint: [172, 170, 164], grain: 40 },
    grate: { tint: [96, 92, 88], grain: 40 },
  };

  for (const name of wanted) {
    const entry = manifest.materials[name];
    if (!entry?.ok) { sets[name] = fallbackSet(fallbacks[name] ?? {}); continue; }
    const [diffuse, normal, arm] = await Promise.all([
      tex(BASE + entry.maps.diffuse.file, { srgb: true }),
      tex(BASE + entry.maps.normal.file),
      tex(BASE + entry.maps.arm.file),
    ]);
    done += 3;
    onProgress(done / total, name);
    sets[name] = diffuse && arm ? { diffuse, normal, arm } : fallbackSet(fallbacks[name] ?? {});
  }
  for (const name of Object.keys(fallbacks)) if (!sets[name]) sets[name] = fallbackSet(fallbacks[name]);

  let envTex = null;
  const hdri = manifest?.hdris?.night_env;
  if (hdri?.ok && hdri.file.endsWith('.hdr')) {
    envTex = await new Promise((resolve) => {
      import('three/examples/jsm/loaders/RGBELoader.js').then(({ RGBELoader }) => {
        new RGBELoader().load(BASE + hdri.file, (t) => resolve(t), undefined, () => resolve(null));
      }).catch(() => resolve(null));
    });
  }
  onProgress(1, 'env');

  return { sets, manifest, envTex, usedFallback: wanted.filter((n) => sets[n]?.fallback) };
}

export function buildEnvironment(renderer, envTex) {
  if (!envTex) return null;
  const pmrem = new PMREMGenerator(renderer);
  if (envTex.mapping !== EquirectangularReflectionMapping) envTex.mapping = EquirectangularReflectionMapping;
  const rt = pmrem.fromEquirectangular(envTex);
  pmrem.dispose();
  envTex.dispose();
  return rt.texture;
}

// Tiling lives in the geometry UVs (1 uv unit == 1 m) so every surface shares one
// texture instance instead of a GPU clone per material.
export function applyPbr(mat, set, { repeat = 1, normalScale = 1 } = {}) {
  if (!set) return mat;
  const tune = (t) => {
    if (!t) return t;
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(repeat, repeat);
    return t;
  };
  if (set.diffuse) mat.map = tune(set.diffuse);
  if (set.normal) {
    mat.normalMap = tune(set.normal);
    if (mat.normalScale) mat.normalScale.set(normalScale, normalScale);
  }
  if (set.arm) {
    mat.roughnessMap = tune(set.arm);
    mat.aoMap = tune(set.arm);
    mat.aoMapIntensity = 0.8;
  }
  return mat;
}

export function plainStandard(opts) {
  return new MeshStandardMaterial(opts);
}
