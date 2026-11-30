import test from 'node:test';
import assert from 'node:assert/strict';
import * as audioBus from './bus.js';
import { installAudioContext } from './fake-audio.js';

const { createAudioBus } = audioBus;

test('crossfadeLoop blends the tail into the head without changing the source samples', () => {
  const source = new Float32Array([0, 3, 0, -3, 12, 24, 36, 48]);
  const faded = audioBus.crossfadeLoop(source, 4);

  assert.deepEqual(Array.from(faded), [0, 3, 0, -3, 12, 17, 12, -3]);
  assert.deepEqual(Array.from(source), [0, 3, 0, -3, 12, 24, 36, 48]);
  assert.equal(Math.abs(faded[faded.length - 1] - faded[0]), Math.abs(source[1] - source[0]));
});

test('audio bus stays context-free until ensure or enable is called', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();

  assert.equal(AudioContext.instances.length, 0);
  bus.setVolume(0.42);
  bus.suspend();
  assert.equal(bus.volume, 0.42);
  assert.equal(AudioContext.instances.length, 0);
});

test('audio bus owns one context, master, and pair of shared looping noise buffers', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();

  assert.equal(bus.enable(true), true);
  const context = AudioContext.instances[0];
  bus.ensure();
  bus.enable(true);
  bus.setVolume(0.31);
  bus.setVolume(4);

  assert.equal(AudioContext.instances.length, 1);
  assert.equal(context.buffers.length, 2);
  assert.notEqual(bus.whiteNoise, bus.brownNoise);
  assert.equal(bus.whiteNoise.numberOfChannels, 2);
  assert.equal(bus.brownNoise.length, bus.whiteNoise.length);
  assert.equal(bus.volume, 1);
  assert.ok(bus.master.connections.has(context.destination));
  assert.equal(context.state, 'running');
  assert.equal(context.resumeCalls, 1);
});

test('disable mutes and suspends without rebuilding and enable resumes the same context', async (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  bus.enable(true);
  const context = AudioContext.instances[0];
  const master = bus.master;

  assert.equal(bus.enable(false), true);
  assert.equal(bus.enabled, false);
  assert.equal(master.gain.value, 0);
  assert.equal(context.state, 'suspended', 'muting must also park the audio context');
  assert.equal(context.suspendCalls, 1);
  await bus.suspend();
  assert.equal(context.suspendCalls, 1, 'an already suspended context is not suspended again');

  bus.enable(true);
  assert.equal(AudioContext.instances.length, 1);
  assert.equal(bus.master, master);
  assert.equal(context.state, 'running');
  assert.ok(master.gain.value > 0);
});

test('dispose closes and disconnects once and is terminal', async (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  bus.enable(true);
  const context = AudioContext.instances[0];
  const master = bus.master;

  await bus.dispose();
  await bus.dispose();
  assert.equal(context.closeCalls, 1);
  assert.equal(master.disconnectCount, 1);
  assert.equal(bus.context, null);
  assert.equal(bus.ensure(), null);
  assert.equal(bus.enable(true), false);
  assert.equal(AudioContext.instances.length, 1);
});

test('enable contains AudioContext construction failures and reports unavailable audio', (t) => {
  installAudioContext(t);
  globalThis.AudioContext = class {
    constructor() { throw new Error('audio device unavailable'); }
  };
  const bus = createAudioBus();
  assert.equal(bus.enable(true), false);
  assert.equal(bus.enabled, false);
  assert.equal(bus.context, null);
});

test('a rejected resume is contained and disables the bus instead of leaking an unhandled rejection', async (t) => {
  const AudioContext = installAudioContext(t);
  globalThis.AudioContext = class extends AudioContext {
    resume() {
      this.resumeCalls++;
      this.state = 'suspended';
      return Promise.reject(new Error('user gesture required'));
    }
  };
  const bus = createAudioBus();
  assert.equal(bus.enable(true), true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(bus.enabled, false);
});

test('disable contains a rejected context suspend', async (t) => {
  const AudioContext = installAudioContext(t);
  globalThis.AudioContext = class extends AudioContext {
    suspend() {
      this.suspendCalls++;
      this.state = 'suspended';
      return Promise.reject(new Error('suspend denied'));
    }
  };
  const bus = createAudioBus();
  bus.enable(true);
  assert.equal(bus.enable(false), true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(bus.enabled, false);
});

test('enable reports unsupported browsers without throwing or allocating', (t) => {
  installAudioContext(t);
  globalThis.AudioContext = undefined;
  globalThis.webkitAudioContext = undefined;
  const bus = createAudioBus();
  assert.equal(bus.enable(true), false);
  assert.equal(bus.enabled, false);
  assert.equal(bus.context, null);
});
