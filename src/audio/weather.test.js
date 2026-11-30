import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudioBus } from './bus.js';
import { createWeather, tunnelEnclosure } from './weather.js';
import { installAudioContext } from './fake-audio.js';

test('tunnel enclosure fades in from the chassis x at both portals', () => {
  const tunnel = { x0: 24, x1: 96 };
  assert.equal(tunnelEnclosure(23, tunnel), 0);
  assert.equal(tunnelEnclosure(24, tunnel), 0);
  assert.equal(tunnelEnclosure(96, tunnel), 0);
  assert.equal(tunnelEnclosure(97, tunnel), 0);
  assert.equal(tunnelEnclosure(60, tunnel), 1);
  assert.equal(tunnelEnclosure(25.5, tunnel), 0.5);
  assert.equal(tunnelEnclosure(94.5, tunnel), 0.5);
  assert.equal(tunnelEnclosure(Number.NaN, tunnel), 0);
  assert.equal(tunnelEnclosure(40, { x0: 20, x1: 10 }), 0);
});

test('weather builds its shaped layers once from the bus noise buffers', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const weather = createWeather(bus, { random: () => 0.5 });
  assert.equal(AudioContext.instances.length, 0);

  bus.enable(true);
  weather.update(0, { rain: 0.7, wind: 0.2, tunnel: 0, wetness: 0.5 });
  const context = AudioContext.instances[0];
  const nodeCount = context.nodes.length;
  const sources = context.nodes.filter((node) => node.type === 'bufferSource');
  assert.ok(sources.length >= 3, 'hiss, body, droplets, and thunder need persistent noise voices');
  assert.ok(sources.every((source) => source.loop));
  assert.ok(sources.some((source) => source.buffer === bus.whiteNoise));
  assert.ok(sources.some((source) => source.buffer === bus.brownNoise));

  for (let frame = 0; frame < 1200; frame++) {
    context.currentTime += 1 / 60;
    weather.update(1 / 60, {
      rain: (frame % 100) / 100,
      wind: (frame % 37) / 37,
      tunnel: frame % 200 < 100 ? 1 : 0,
      wetness: (frame % 80) / 80,
    });
  }
  assert.equal(context.nodes.length, nodeCount, 'droplets and thunder must reuse nodes');
});

test('tunnel and wetness change weather gains and muffled filter frequencies', (t) => {
  installAudioContext(t);
  const bus = createAudioBus();
  const weather = createWeather(bus, { random: () => 0.99 });
  bus.enable(true);
  const context = AudioContext.instances[0];

  weather.update(0, { rain: 0.8, wind: 0.4, tunnel: 0, wetness: 0 });
  const openGains = context.nodes.filter((node) => node.type === 'gain').map((node) => node.gain.value);
  const openLowpasses = context.nodes
    .filter((node) => node.kind === 'biquadFilter' && node.type === 'lowpass')
    .map((node) => node.frequency.value);

  weather.update(0, { rain: 0.8, wind: 0.4, tunnel: 1, wetness: 0 });
  const tunnelGains = context.nodes.filter((node) => node.type === 'gain').map((node) => node.gain.value);
  const tunnelLowpasses = context.nodes
    .filter((node) => node.kind === 'biquadFilter' && node.type === 'lowpass')
    .map((node) => node.frequency.value);
  assert.notDeepEqual(tunnelGains, openGains);
  assert.ok(tunnelLowpasses.length >= 2);
  for (let i = 0; i < openLowpasses.length; i++) {
    assert.ok(tunnelLowpasses[i] < openLowpasses[i], 'tunnel air should low-pass every low weather layer');
  }

  weather.update(0, { rain: 0.8, wind: 0.4, tunnel: 0, wetness: 1 });
  const wetGains = context.nodes.filter((node) => node.type === 'gain').map((node) => node.gain.value);
  assert.notDeepEqual(wetGains, openGains, 'wet surfaces should change the water bed');
});

test('apply leaves thunder filter automation alone until the scheduled sweep finishes', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const weather = createWeather(bus, { random: () => 0 });
  bus.enable(true);
  const context = AudioContext.instances[0];
  weather.update(0, { rain: 1, wind: 0, tunnel: 0, wetness: 0.5 });
  const thunderFilter = context.nodes
    .filter((node) => node.kind === 'biquadFilter' && node.type === 'lowpass')
    .at(-1);
  assert.ok(thunderFilter, 'the thunder layer needs its own low-pass filter');
  for (let frame = 0; frame < 81; frame++) {
    context.currentTime += 0.1;
    weather.update(0.1, { rain: 1 });
  }
  assert.equal(thunderFilter.frequency.events.at(-1).method, 'exponentialRampToValueAtTime');
  const sweepEventCount = thunderFilter.frequency.events.length;

  for (let frame = 0; frame < 20; frame++) {
    context.currentTime += 0.1;
    weather.update(0.1, { rain: 1, tunnel: frame % 2 });
  }
  assert.equal(
    thunderFilter.frequency.events.length,
    sweepEventCount,
    'per-frame weather updates must not retarget an active thunder sweep',
  );

  context.currentTime = 12;
  weather.update(0.1, { rain: 1 });
  assert.equal(thunderFilter.frequency.events.length, sweepEventCount + 1);
});

test('weather parameter automation is rate-limited instead of rescheduled every frame', (t) => {
  installAudioContext(t);
  const bus = createAudioBus();
  const weather = createWeather(bus, { random: () => 0.99 });
  bus.enable(true);
  const context = AudioContext.instances[0];
  weather.update(0, { rain: 0, wind: 0, tunnel: 0, wetness: 0.5 });
  const eventCount = () => context.nodes.reduce((sum, node) => (
    sum + Object.values(node).filter((value) => value?.events)
      .reduce((count, param) => count + param.events.length, 0)
  ), 0);
  const before = eventCount();
  for (let frame = 0; frame < 60; frame++) {
    context.currentTime += 1 / 60;
    weather.update(1 / 60, { rain: 0, wind: 0, tunnel: 0, wetness: 0.5 });
  }
  assert.ok(eventCount() - before < 240, 'weather audio should not schedule six ramps at 60 Hz');
});

test('weather disposal stops all looping sources and repeated updates allocate nothing', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const weather = createWeather(bus, { random: () => 0.2 });
  bus.enable(true);
  weather.update(0.1, { rain: 1, wind: 1, tunnel: 0, wetness: 1 });
  const context = AudioContext.instances[0];
  const sources = context.nodes.filter((node) => node.type === 'bufferSource');
  const nodeCount = context.nodes.length;

  weather.dispose();
  weather.dispose();
  for (const source of sources) assert.equal(source.stopCalls.length, 1);
  weather.update(1, { rain: 1, wind: 1, tunnel: 1, wetness: 1 });
  assert.equal(context.nodes.length, nodeCount);
});
