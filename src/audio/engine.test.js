import test from 'node:test';
import assert from 'node:assert/strict';
import { driveMix, createEngine } from './engine.js';
import { createAudioBus } from './bus.js';
import { installAudioContext } from './fake-audio.js';

const idle = {
  active: false, speedKmh: 0, throttle: 0, boost: false,
  handbrake: false, reverse: false, drifting: false,
};

test('driveMix is deterministic and silences every layer while inactive', () => {
  const state = { ...idle, speedKmh: 140, throttle: 1, boost: true, handbrake: true, reverse: true };
  const mix = driveMix(state);
  assert.deepEqual(driveMix(state), mix);
  for (const key of ['engineGain', 'exhaustGain', 'throttleGain', 'subGain', 'skidGain', 'reverseGain', 'crackleGain']) {
    assert.equal(mix[key], 0, `${key} must be silent outside the car`);
  }
});

test('driveMix keeps the engine note continuous through gear changes', () => {
  const lowFirst = driveMix({ ...idle, active: true, speedKmh: 38 });
  const earlySecond = driveMix({ ...idle, active: true, speedKmh: 42 });
  const highSecond = driveMix({ ...idle, active: true, speedKmh: 73 });
  const earlyThird = driveMix({ ...idle, active: true, speedKmh: 77 });

  assert.equal(lowFirst.gear, 1);
  assert.equal(earlySecond.gear, 2);
  assert.equal(highSecond.gear, 2);
  assert.equal(earlyThird.gear, 3);
  assert.ok(earlySecond.engineHz >= lowFirst.engineHz, 'an upshift must not drop the audible engine note');
  assert.ok(earlyThird.engineHz >= highSecond.engineHz, 'the note should settle higher instead of resetting');
  assert.ok(lowFirst.engineHz >= 35 && earlyThird.engineHz <= 115,
    'a luxury V8 should stay in a low, restrained firing-frequency range');
});

test('driveMix raises RPM and exhaust load with throttle and boost', () => {
  const cruising = driveMix({ ...idle, active: true, speedKmh: 80, throttle: 0.25 });
  const accelerating = driveMix({ ...idle, active: true, speedKmh: 80, throttle: 1 });
  const boosted = driveMix({ ...idle, active: true, speedKmh: 80, throttle: 1, boost: true });

  assert.ok(accelerating.rpm > cruising.rpm);
  assert.ok(accelerating.engineGain > cruising.engineGain);
  assert.ok(accelerating.load > cruising.load);
  assert.ok(boosted.rpm > accelerating.rpm);
  assert.ok(boosted.exhaustGain > accelerating.exhaustGain);
  assert.ok(boosted.distortion > accelerating.distortion);
  assert.equal(accelerating.crackleGain, 0, 'random high-frequency crackle makes the engine stutter');
  assert.equal(boosted.crackleGain, 0);
  assert.equal(cruising.crackleGain, 0);
});

test('full throttle gets a dedicated low-end engine roar layer', () => {
  const cruise = driveMix({ ...idle, active: true, speedKmh: 80, throttle: 0.2 });
  const launch = driveMix({ ...idle, active: true, speedKmh: 20, throttle: 1 });
  const boosted = driveMix({ ...idle, active: true, speedKmh: 20, throttle: 1, boost: true });
  assert.ok(launch.throttleGain > cruise.throttleGain);
  assert.ok(launch.subGain > cruise.subGain);
  assert.ok(boosted.throttleGain > launch.throttleGain);
  assert.ok(boosted.exhaustGain > launch.exhaustGain);
});

test('engine oscillators avoid harsh square and sawtooth harmonics', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const engine = createEngine(bus);
  bus.enable(true);
  engine.setDrive({ ...idle, active: true, speedKmh: 90, throttle: 1, boost: true }, 1 / 60);
  const oscillators = AudioContext.instances[0].nodes.filter((node) => node.kind === 'oscillator');
  assert.ok(oscillators.length >= 6);
  assert.ok(oscillators.every((node) => node.type === 'sine' || node.type === 'triangle'),
    'the V8 bed must use rounded low-harmonic waveforms');
});

test('engine filtering and distortion stay restrained below the harsh band', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const engine = createEngine(bus);
  bus.enable(true);
  engine.setDrive({ ...idle, active: true, speedKmh: 220, throttle: 1, boost: true }, 1 / 60);
  const context = AudioContext.instances[0];
  const lowpasses = context.nodes.filter((node) => node.kind === 'biquadFilter' && node.type === 'lowpass');
  assert.ok(lowpasses.length >= 3);
  assert.ok(lowpasses.every((node) => node.frequency.value <= 600),
    'engine, exhaust, and intake lowpasses must remove the piercing band');
  const shaper = context.nodes.find((node) => node.type === 'waveShaper');
  const drive = context.nodes.find((node) => node.type === 'gain'
    && node.connections.has(shaper));
  assert.ok(drive.gain.value <= 1.6, 'heavy waveshaper drive turns the rounded oscillators into a buzz');
});

test('engine pitch and body gains use slow smoothing instead of frame-by-frame steps', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const engine = createEngine(bus);
  bus.enable(true);
  engine.setDrive({ ...idle, active: true, speedKmh: 80, throttle: 1 }, 1 / 60);
  const context = AudioContext.instances[0];
  const oscillators = context.nodes.filter((node) => node.kind === 'oscillator');
  assert.ok(oscillators.every((node) => node.frequency.events.at(-1).timeConstant >= 0.12));
  const shaper = context.nodes.find((node) => node.type === 'waveShaper');
  for (const filter of shaper.connections) {
    for (const gain of filter.connections) {
      if (gain.type !== 'gain') continue;
      assert.ok(gain.gain.events.at(-1).timeConstant >= 0.15,
        'engine and exhaust body gains need a slow, continuous envelope');
    }
  }
});

test('driveMix ignores boost while coasting, braking, or reversing', () => {
  const states = [
    { speedKmh: 80, throttle: 0 },
    { speedKmh: 80, throttle: -1 },
    { speedKmh: 40, throttle: 1, reverse: true },
    { speedKmh: -4, throttle: 1 },
  ];
  for (const state of states) {
    const normal = driveMix({ ...idle, active: true, ...state });
    const boosted = driveMix({ ...idle, active: true, ...state, boost: true });
    assert.deepEqual(boosted, normal, `boost must not affect ${JSON.stringify(state)}`);
  }
});

test('driveMix gates reverse tone by reverse direction and low speed', () => {
  const nearStop = driveMix({ ...idle, active: true, speedKmh: -3 });
  const flaggedReverse = driveMix({ ...idle, active: true, speedKmh: 3, reverse: true });
  const tooFast = driveMix({ ...idle, active: true, speedKmh: 12, reverse: true });

  assert.equal(nearStop.gear, -1);
  assert.ok(nearStop.reverseGain > 0);
  assert.equal(nearStop.reverseHz, 880);
  assert.ok(flaggedReverse.reverseGain > 0);
  assert.equal(tooFast.reverseGain, 0);
});

test('driveMix ties skid noise to actual drifting or handbrake above road speed', () => {
  const drifting = driveMix({ ...idle, active: true, speedKmh: 70, drifting: true });
  const handbrake = driveMix({ ...idle, active: true, speedKmh: 70, handbrake: true });
  const rolling = driveMix({ ...idle, active: true, speedKmh: 70 });
  const tooSlow = driveMix({ ...idle, active: true, speedKmh: 8, handbrake: true });

  assert.ok(drifting.skidGain > handbrake.skidGain);
  assert.ok(handbrake.skidGain > 0);
  assert.equal(rolling.skidGain, 0);
  assert.equal(tooSlow.skidGain, 0);
});

test('engine builds once on the first active drive and then only updates AudioParams', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const engine = createEngine(bus, { random: () => 0.5 });
  const inactive = { ...idle, speedKmh: 80, throttle: 1 };

  engine.setDrive(inactive, 1 / 60);
  assert.equal(AudioContext.instances.length, 0, 'inactive audio must not even create a context');

  bus.enable(true);
  engine.setDrive(inactive, 1 / 60);
  const context = AudioContext.instances[0];
  assert.equal(context.nodes.filter((node) => node.kind === 'oscillator').length, 0);

  engine.setDrive({ ...idle, active: true, speedKmh: 30, throttle: 0.4 }, 1 / 60);
  const nodeCount = context.nodes.length;
  const oscillators = context.nodes.filter((node) => node.kind === 'oscillator');
  assert.ok(oscillators.length >= 6, 'a layered V8 needs several persistent oscillators plus sub bass');
  assert.ok(context.nodes.some((node) => node.type === 'waveShaper'));
  assert.ok(context.nodes.filter((node) => node.type === 'bufferSource').length >= 3,
    'engine, skid, crackle, and intake noise need persistent sources');
  const oldPitch = oscillators[0].frequency.value;

  for (let frame = 0; frame < 600; frame++) {
    context.currentTime += 1 / 60;
    engine.setDrive({
      ...idle,
      active: true,
      speedKmh: 20 + (frame % 100) * 1.7,
      throttle: (frame % 10) / 10,
      boost: frame % 23 === 0,
      handbrake: frame % 31 === 0,
      drifting: frame % 17 === 0,
      reverse: frame % 41 === 0,
    }, 1 / 60);
  }

  assert.equal(context.nodes.length, nodeCount, 'setDrive must never allocate nodes per frame');
  assert.notEqual(oscillators[0].frequency.value, oldPitch);
});

test('engine parameter automation is rate-limited and inactive silence is edge-triggered', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const engine = createEngine(bus);
  bus.enable(true);
  engine.setDrive({ ...idle, active: true, speedKmh: 80, throttle: 1 }, 1 / 60);
  const context = AudioContext.instances[0];
  const oscillators = context.nodes.filter((node) => node.kind === 'oscillator');
  for (let frame = 0; frame < 600; frame++) {
    context.currentTime += 1 / 60;
    engine.setDrive({ ...idle, active: true, speedKmh: 80 + frame % 20, throttle: 1 }, 1 / 60);
  }
  assert.ok(oscillators[0].frequency.events.length < 350,
    'engine audio should not schedule every parameter on every 60 Hz frame');

  engine.setDrive(idle, 1 / 60);
  const eventCount = () => context.nodes.reduce((sum, node) => (
    sum + Object.values(node).filter((value) => value?.events).reduce((count, param) => count + param.events.length, 0)
  ), 0);
  const silencedEvents = eventCount();
  for (let frame = 0; frame < 60; frame++) engine.setDrive(idle, 1 / 60);
  assert.equal(eventCount(), silencedEvents, 'an already silent engine must not reschedule gain ramps');
});

test('engine disposal stops every source once and prevents further allocation', (t) => {
  const AudioContext = installAudioContext(t);
  const bus = createAudioBus();
  const engine = createEngine(bus, { random: () => 0.1 });
  bus.enable(true);
  engine.setDrive({ ...idle, active: true, speedKmh: 90, throttle: 1, boost: true }, 0.05);
  const context = AudioContext.instances[0];
  const sources = context.nodes.filter((node) => 'startCalls' in node);
  const nodeCount = context.nodes.length;

  engine.dispose();
  engine.dispose();
  for (const source of sources) assert.equal(source.stopCalls.length, 1);
  engine.setDrive({ ...idle, active: true }, 1 / 60);
  assert.equal(context.nodes.length, nodeCount);
});
