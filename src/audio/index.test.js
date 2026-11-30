import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudio } from './index.js';
import { installAudioContext } from './fake-audio.js';

const idle = {
  active: false, speedKmh: 0, throttle: 0, boost: false,
  handbrake: false, reverse: false, drifting: false,
};

test('audio coordinator remains lazy until enabled', (t) => {
  const AudioContext = installAudioContext(t);
  const audio = createAudio();
  audio.setVolume(0.3);
  audio.setRain(0.4);
  audio.setWind(0.2);
  audio.setTunnel(0.5);
  audio.setDrive(idle);
  audio.update(1 / 60, { wetness: 0.8 });
  audio.chime(true);
  assert.equal(AudioContext.instances.length, 0);
});

test('audio exposes its live context and master for runtime signal checks', (t) => {
  const AudioContext = installAudioContext(t);
  const audio = createAudio();
  assert.equal(audio.context, null);
  assert.equal(audio.master, null);
  assert.equal(audio.enabled, false);

  audio.enable(true);
  assert.equal(audio.context, AudioContext.instances[0]);
  assert.ok(audio.master);
  assert.equal(audio.enabled, true);

  audio.enable(false);
  assert.equal(audio.enabled, false);
});

test('coordinator suspend/resume preserves enabled state and reuses its context', async (t) => {
  const AudioContext = installAudioContext(t);
  const audio = createAudio();
  assert.equal(typeof audio.suspend, 'function');
  assert.equal(typeof audio.resume, 'function');

  await audio.suspend();
  await audio.resume();
  assert.equal(AudioContext.instances.length, 0, 'background controls must not enable lazy audio');

  audio.enable(true);
  const context = AudioContext.instances[0];
  const master = context.nodes.find((node) => node.connections.has(context.destination));
  await audio.suspend();
  assert.equal(context.state, 'suspended');
  assert.equal(context.suspendCalls, 1);

  await audio.resume();
  assert.equal(context.state, 'running');
  assert.equal(context.resumeCalls, 2);
  assert.equal(AudioContext.instances.length, 1);
  assert.equal(master.gain.value > 0, true);

  audio.enable(false);
  assert.equal(context.state, 'suspended');
  await audio.resume();
  assert.equal(context.state, 'suspended', 'resume must not override a disabled audio preference');
  assert.equal(context.resumeCalls, 2);
});

test('coordinator builds weather and engine once across repeated frame updates', (t) => {
  const AudioContext = installAudioContext(t);
  const audio = createAudio();
  assert.equal(audio.enable(true), true);
  const context = AudioContext.instances[0];

  for (let frame = 0; frame < 300; frame++) {
    context.currentTime += 1 / 60;
    audio.update(1 / 60, { wetness: frame / 300 });
    audio.setDrive(frame === 0 ? idle : { ...idle, active: true, speedKmh: frame % 120, throttle: 0.8 }, 1 / 60);
    audio.setTunnel(frame % 2);
  }
  assert.equal(AudioContext.instances.length, 1);
  const count = context.nodes.length;
  for (let frame = 0; frame < 300; frame++) {
    context.currentTime += 1 / 60;
    audio.update(1 / 60, { wetness: 0.5 });
    audio.setDrive({ ...idle, active: true, speedKmh: 150, throttle: 1, boost: true }, 1 / 60);
  }
  assert.equal(context.nodes.length, count);
});

test('door chime keeps its two-note rise/fall and stays silent while disabled', (t) => {
  const AudioContext = installAudioContext(t);
  const audio = createAudio();
  audio.chime(true);
  assert.equal(AudioContext.instances.length, 0);
  audio.enable(true);
  const context = AudioContext.instances[0];

  audio.chime(true);
  let oscillators = context.nodes.filter((node) => node.kind === 'oscillator');
  assert.deepEqual(oscillators.map((node) => node.frequency.value), [880, 1318]);
  assert.ok(oscillators.every((node) => node.startCalls.length === 1 && node.stopCalls.length === 1));

  audio.chime(false);
  oscillators = context.nodes.filter((node) => node.kind === 'oscillator');
  assert.deepEqual(oscillators.slice(-2).map((node) => node.frequency.value), [1318, 880]);

  assert.equal(audio.enable(false), true, 'disabling an available audio system is a successful request');
  const master = context.nodes.find((node) => node.connections.has(context.destination));
  const count = context.nodes.length;
  audio.chime(true);
  audio.setDrive({ ...idle, active: true, speedKmh: 100 }, 1 / 60);
  assert.equal(master.gain.value, 0);
  assert.equal(context.nodes.length, count, 'disabled audio must not start new engine or chime voices');
});

test('door chime disconnects every oscillator and gain when its note ends', (t) => {
  const AudioContext = installAudioContext(t);
  const audio = createAudio();
  audio.enable(true);
  const context = AudioContext.instances[0];

  audio.chime(true);
  audio.chime(false);
  const oscillators = context.nodes.filter((node) => node.kind === 'oscillator');
  assert.equal(oscillators.length, 4);
  for (const oscillator of oscillators) {
    const [gain] = oscillator.connections;
    assert.ok(gain, 'each chime oscillator must have a gain envelope');
    oscillator.onended();
    assert.equal(oscillator.disconnectCount, 1);
    assert.equal(gain.disconnectCount, 1);
    assert.equal(oscillator.connections.size, 0);
    assert.equal(gain.connections.size, 0);
  }
});

test('coordinator disposal closes its one context and makes later calls inert', async (t) => {
  const AudioContext = installAudioContext(t);
  const audio = createAudio();
  audio.enable(true);
  audio.update(0.1, { wetness: 0.7 });
  audio.setDrive({ ...idle, active: true, speedKmh: 90, throttle: 1 }, 0.1);
  audio.chime(true);
  const context = AudioContext.instances[0];
  const sources = context.nodes.filter((node) => 'startCalls' in node);
  const nodeCount = context.nodes.length;

  await audio.dispose();
  await audio.dispose();
  assert.equal(context.closeCalls, 1);
  for (const source of sources) assert.equal(source.stopCalls.length, 1);
  audio.enable(true);
  audio.update(1, { wetness: 1 });
  audio.setDrive({ ...idle, active: true }, 1);
  audio.chime(false);
  assert.equal(AudioContext.instances.length, 1);
  assert.equal(context.nodes.length, nodeCount);
});
