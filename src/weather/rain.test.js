import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector4 } from 'three';
import { createRain } from './rain.js';

function fixture(t) {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement(name) {
      assert.equal(name, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            createImageData(width, height) {
              return { data: new Uint8ClampedArray(width * height * 4) };
            },
            putImageData() {},
          };
        },
      };
    },
  };
  const rain = createRain({
    scene: new Scene(),
    wet: {
      uTime: { value: 0 },
      uRainRate: { value: 0.72 },
      uWetMask: { value: null },
      uMaskDomain: { value: new Vector4() },
      uPuddle: { value: 0.72 },
      uWetness: { value: 0.88 },
      uFogNear: { value: 18 },
      uFogFar: { value: 90 },
    },
  });
  t.after(() => {
    rain.dispose();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  return rain;
}

function disposalCounter(object) {
  let count = 0;
  object.addEventListener('dispose', () => count++);
  return () => count;
}

test('configure keeps instance meshes and buffers when normalized counts are unchanged', (t) => {
  const rain = fixture(t);
  const { streak, splash } = rain.group.userData.layers;
  const streakDisposals = disposalCounter(streak.geometry);
  const splashDisposals = disposalCounter(splash.geometry);

  rain.configure({ rain: 42000.9, splash: 4600.9, ripples: 2 });

  assert.ok(rain.group.userData.layers.streak === streak, 'unchanged streak layer must be reused');
  assert.ok(rain.group.userData.layers.splash === splash, 'unchanged splash layer must be reused');
  assert.equal(streakDisposals(), 0);
  assert.equal(splashDisposals(), 0);
  assert.deepEqual(rain.counts, { streaks: 31416, splashes: 3440, drips: 42, dripSplashes: 7, mist: 8 });
});

test('configure rebuilds and disposes only the layer whose count changed', (t) => {
  const rain = fixture(t);
  rain.configure({ rain: 128, splash: 32 });
  const { streak, splash } = rain.group.userData.layers;
  const streakDisposals = disposalCounter(streak.geometry);
  const splashDisposals = disposalCounter(splash.geometry);

  rain.configure({ rain: 256, splash: 32 });
  const nextStreak = rain.group.userData.layers.streak;
  assert.ok(nextStreak !== streak, 'changed streak count must allocate a new layer');
  assert.ok(rain.group.userData.layers.splash === splash, 'unchanged splash layer must be reused');
  assert.equal(streakDisposals(), 1);
  assert.equal(splashDisposals(), 0);
  assert.equal(nextStreak.geometry.getAttribute('aSeed').count, 256);
  assert.equal(nextStreak.geometry.getAttribute('aLook').count, 256);
  assert.equal(rain.counts.streaks, 191);

  rain.configure({ rain: 256, splash: 64 });
  const nextSplash = rain.group.userData.layers.splash;
  assert.ok(rain.group.userData.layers.streak === nextStreak, 'unchanged streak layer must be reused');
  assert.ok(nextSplash !== splash, 'changed splash count must allocate a new layer');
  assert.equal(splashDisposals(), 1);
  assert.equal(nextSplash.geometry.getAttribute('aSeed').count, 64);
  assert.equal(nextSplash.geometry.getAttribute('aRand').count, 64);
  assert.equal(rain.counts.splashes, 47);
});

test('ripple-only quality changes update uniforms without rebuilding rain instances', (t) => {
  const rain = fixture(t);
  const { streak, splash } = rain.group.userData.layers;

  rain.configure({ rain: 42000, splash: 4600, ripples: 1 });

  assert.ok(rain.group.userData.layers.streak === streak, 'unchanged streak layer must be reused');
  assert.ok(rain.group.userData.layers.splash === splash, 'unchanged splash layer must be reused');
  assert.equal(rain.uniforms.uSplashLayers.value, 1);
  assert.equal(streak.material.uniforms.uGain.value, 0.34 * 0.94);
  assert.equal(splash.material.uniforms.uGain.value, 0.9 * 0.85);
});

test('dispose releases replaced and current geometries once and clears counts', (t) => {
  const rain = fixture(t);
  const original = rain.group.userData.layers.streak;
  const originalDisposals = disposalCounter(original.geometry);
  const originalMeshDisposals = disposalCounter(original);
  rain.configure({ rain: 128, splash: 32 });
  const current = rain.group.userData.layers;
  const currentDisposals = Object.fromEntries(
    Object.entries(current).map(([name, layer]) => [name, disposalCounter(layer.geometry)]),
  );
  const currentMeshDisposals = Object.fromEntries(
    Object.entries(current).map(([name, layer]) => [name, disposalCounter(layer)]),
  );

  rain.dispose();
  rain.dispose();

  assert.equal(originalDisposals(), 1);
  assert.equal(originalMeshDisposals(), 1);
  for (const [name, count] of Object.entries(currentDisposals)) assert.equal(count(), 1, name);
  for (const [name, count] of Object.entries(currentMeshDisposals)) assert.equal(count(), 1, name);
  assert.deepEqual(rain.counts, { streaks: 0, splashes: 0, drips: 42, dripSplashes: 7, mist: 8 });
  assert.deepEqual(rain.group.children, []);
});
