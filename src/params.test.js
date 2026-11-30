import test from 'node:test';
import assert from 'node:assert/strict';
import { params, TIERS } from './params.js';

const original = {
  rain: params.rain, wind: params.wind, wetness: params.wetness, puddle: params.puddle,
  ripple: params.ripple, fog: params.fog, reflect: params.reflect,
  reflStrength: params.reflStrength, reflBlur: params.reflBlur,
  exposure: params.exposure, bloom: params.bloom, bloomThreshold: params.bloomThreshold,
  japan: params.japan, grain: params.grain, vignette: params.vignette,
  aberration: params.aberration, lensRain: params.lensRain,
  lit: { ...params.lit }, quality: params.quality, tier: { ...params.tier },
  autoQuality: params.autoQuality, hotspots: params.hotspots,
  audio: params.audio, volume: params.volume,
};

function restoreOriginal() {
  for (const [key, value] of Object.entries(original)) {
    if (key === 'tier') continue;
    if (key === 'lit') params.lit = { ...value };
    else if (key === 'quality') params.setQuality(value);
    else params[key] = value;
  }
  params.tier = { ...original.tier };
}

test.afterEach(restoreOriginal);

test('high tier caps render density at the measured fullscreen budget', () => {
  assert.equal(TIERS.high.pixelRatio, 1.35);
  assert.ok(TIERS.high.pixelRatio > TIERS.medium.pixelRatio);
  assert.ok(TIERS.high.pixelRatio > TIERS.low.pixelRatio);
});

test('rain and engine audio are enabled by default for the first user gesture', () => {
  assert.equal(params.audio, true);
});

test('the settings baseline is an isolated snapshot of every adjustable scene value', () => {
  const baseline = params.captureBaseline();
  assert.equal(baseline.rain, 0.72);
  assert.equal(baseline.quality, 'high');
  assert.deepEqual(baseline.lit, { signage: 1, interior: 1, street: 1, vending: 1, signal: 1, home: 1, cafe: 1 });
  assert.deepEqual(baseline.tier, TIERS.high);
  assert.equal('mode' in baseline, false);
  assert.equal('showPanel' in baseline, false);
  assert.equal('fps' in baseline, false);

  params.rain = 0.1;
  params.lit.street = 0.2;
  params.tier.rain = 1;
  assert.equal(baseline.rain, 0.72);
  assert.equal(baseline.lit.street, 1);
  assert.equal(baseline.tier.rain, TIERS.high.rain);
});

test('restoring the baseline resets scene controls through the normal parameter channel', () => {
  const baseline = params.captureBaseline();
  const events = [];
  const off = params.on((key, value) => events.push([key, value]));
  params.set('rain', 0.12);
  params.set('exposure', 1.4);
  params.lit.interior = 0.25;
  params.emit('lit', 'interior');
  params.setQuality('low');
  events.length = 0;

  params.restoreBaseline(baseline);
  off();

  assert.equal(params.rain, 0.72);
  assert.equal(params.exposure, 1);
  assert.equal(params.lit.interior, 1);
  assert.equal(params.quality, 'high');
  assert.deepEqual(params.tier, TIERS.high);
  assert.ok(events.some(([key]) => key === 'rain'));
  assert.ok(events.some(([key]) => key === 'exposure'));
  assert.ok(events.some(([key]) => key === 'quality'));
  assert.ok(events.some(([key, value]) => key === 'lit' && value == null));
});

test('restoring the baseline leaves camera mode, panel visibility and fps untouched', () => {
  const baseline = params.captureBaseline();
  params.mode = 'walk';
  params.showPanel = false;
  params.fps = 17;
  params.restoreBaseline(baseline);
  assert.equal(params.mode, 'walk');
  assert.equal(params.showPanel, false);
  assert.equal(params.fps, 17);
});
