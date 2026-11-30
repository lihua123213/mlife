import { clamp } from './site.js';

const TIERS = {
  // High caps internal density instead of chasing native DPR: the wet storefront is
  // fill-rate bound, and 1.35 keeps its fullscreen frame inside the 60 Hz budget.
  // reflEvery: the planar pass renders the whole scene a second time, and after
  // the taller fixtures it is the single most expensive thing in a frame. Skipping
  // it on alternate frames costs one frame of reflection lag, which reads as
  // nothing at all when the camera is still, and the reflection stays glued to the
  // world because the cached texture matrix is projected with it.
  // reflSamples is 0 even at the top tier: the mirror is sampled through the water
  // film's own normal and then blurred by 反射模糊, so the multisample buffer resolves
  // into a texture that is deliberately smeared. A/B on the 水面特写 preset showed no
  // difference at all, for a 1728×935×4 buffer that costs a resolve every render.
  high: { pixelRatio: 1.35, reflScale: 0.72, reflSamples: 0, reflEvery: 2, rain: 42000, splash: 4600, msaa: 4, shadow: 2048, shadowLights: 2, ripples: 2, aniso: 16 },
  medium: { pixelRatio: 1.2, reflScale: 0.6, reflSamples: 0, reflEvery: 2, rain: 20000, splash: 2400, msaa: 2, shadow: 1024, shadowLights: 1, ripples: 1, aniso: 8 },
  low: { pixelRatio: 1.0, reflScale: 0.4, reflSamples: 0, reflEvery: 3, rain: 8000, splash: 1000, msaa: 0, shadow: 512, shadowLights: 0, ripples: 1, aniso: 4 },
};

const listeners = new Set();

export const params = {
  // weather
  rain: 0.72,
  wind: 0.22,
  wetness: 0.88,
  puddle: 0.72,
  ripple: 0.8,
  fog: 0.46,

  // reflection
  reflect: true,
  reflStrength: 1.0,
  reflBlur: 0.55,

  // look
  exposure: 1.0,
  bloom: 0.36,
  // 1.20 put the whole vending-machine front and every ceiling tube over the bloom
  // knee, so the starbursts ate the bicycles and the merchandise the user asked to
  // see. 1.45 keeps the glow on the lamps and neon but lets lit product read.
  bloomThreshold: 1.45,
  japan: 0.66,       // 0 = neutral film, 1 = full anime-tinged grade
  grain: 0.5,
  vignette: 0.55,
  aberration: 0.5,
  lensRain: true,

  // lights
  lit: { signage: 1, interior: 1, street: 1, vending: 1, signal: 1, home: 1, cafe: 1 },
  headlights: true,

  // runtime
  quality: 'high',
  // Off by default: the shop was picked as 高画质档 and the panel has the toggle.
  // Left on, an iGPU-bound browser quietly walked the scene down to `low` within a
  // few seconds and the user judged a picture they had not asked for.
  autoQuality: false,
  showPanel: false,
  hotspots: true,
  // Audio starts enabled; the first trusted gesture resumes the browser context.
  audio: true,
  volume: 0.55,
  mode: 'orbit',     // 'orbit' | 'walk'
  fps: 0,
};

params.tier = { ...TIERS.high };

params.on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
// Notify only. Every caller has already written the value, and for the 'lit'
// channel the second argument is a sub-key rather than a value, so assigning
// here would replace the whole levels object with a string.
params.emit = (key, value) => {
  for (const fn of listeners) fn(key, value);
};

params.setQuality = (name) => {
  const tier = TIERS[name] ?? TIERS.high;
  params.quality = name;
  params.tier = { ...tier };
  params.emit('quality', name);
  return params.tier;
};

params.set = (key, value) => {
  if (key === 'rain' || key === 'wetness' || key === 'puddle' || key === 'ripple' || key === 'japan' || key === 'fog') {
    value = clamp(value, 0, 1);
  }
  params[key] = value;
  params.emit(key, value);
};

const BASELINE_KEYS = [
  'rain', 'wind', 'wetness', 'puddle', 'ripple', 'fog',
  'reflect', 'reflStrength', 'reflBlur',
  'exposure', 'bloom', 'bloomThreshold', 'japan', 'grain', 'vignette', 'aberration', 'lensRain',
  'quality', 'autoQuality', 'hotspots', 'audio', 'volume',
];

params.captureBaseline = () => {
  const baseline = { lit: { ...params.lit }, tier: { ...params.tier } };
  for (const key of BASELINE_KEYS) baseline[key] = params[key];
  return baseline;
};

params.restoreBaseline = (baseline) => {
  if (!baseline) return;
  for (const key of BASELINE_KEYS) {
    if (key === 'quality') continue;
    params.set(key, baseline[key]);
  }
  params.lit = { ...baseline.lit };
  params.emit('lit', null);
  params.setQuality(baseline.quality);
  params.tier = { ...baseline.tier };
};

export const QUALITY_NAMES = Object.keys(TIERS);
export { TIERS };
