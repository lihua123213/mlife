const GEAR_TOPS = [40, 75, 112, 152, 195, 240];

function clamp01(value, fallback = 0) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}

function silence() {
  return {
    active: false,
    rpm: 0,
    gear: 0,
    engineHz: 0,
    load: 0,
    distortion: 0,
    engineGain: 0,
    exhaustGain: 0,
    throttleGain: 0,
    subGain: 0,
    skidGain: 0,
    reverseGain: 0,
    reverseHz: 880,
    crackleGain: 0,
  };
}

export function driveMix({
  active = false,
  speedKmh = 0,
  throttle = 0,
  boost = false,
  handbrake = false,
  reverse = false,
  drifting = false,
} = {}) {
  if (!active) return silence();
  const signedSpeed = Number.isFinite(speedKmh) ? speedKmh : 0;
  const speed = Math.min(240, Math.abs(signedSpeed));
  const accelerating = clamp01(throttle, 0);
  const reversing = !!reverse || signedSpeed < -0.5;
  const boosting = !!boost && accelerating > 0 && !reversing;
  const load = clamp01(0.18 + speed / 220 * 0.5 + accelerating * 0.32);

  let gear = 1;
  for (let i = 0; i < GEAR_TOPS.length; i++) {
    gear = i + 1;
    if (speed < GEAR_TOPS[i]) break;
  }

  const rpm = Math.round(850 + speed * 24 + accelerating * 550 + (boosting ? 150 : 0));
  const engineHz = reversing
    ? 34 + speed * 0.18 + accelerating * 10
    : Math.min(112, 36 + speed * 0.23 + accelerating * 16 + (boosting ? 5 : 0));
  const distortion = clamp01(0.06 + load * 0.16 + accelerating * 0.07 + (boosting ? 0.04 : 0));
  const skidding = (drifting || handbrake) && speed > 12;
  const skidGain = skidding
    ? Math.min(0.12, (speed - 12) / 180 * (drifting ? 0.12 : 0.07))
    : 0;

  return {
    active: true,
    rpm,
    gear: reversing ? -1 : gear,
    engineHz,
    load,
    distortion,
    engineGain: 0.028 + load * 0.038 + accelerating * 0.022,
    exhaustGain: 0.030 + load * 0.045 + accelerating * 0.025 + (boosting ? 0.008 : 0),
    throttleGain: accelerating * accelerating * 0.018 + (boosting ? 0.002 : 0),
    subGain: accelerating * 0.030 + load * 0.012 + (boosting ? 0.006 : 0),
    skidGain,
    reverseGain: reversing && speed < 8 ? 0.038 : 0,
    reverseHz: 880,
    crackleGain: 0,
  };
}

function makeDistortionCurve() {
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i++) {
    const x = i * 2 / (curve.length - 1) - 1;
    curve[i] = Math.tanh(1.8 * x) / Math.tanh(1.8);
  }
  return curve;
}

function loopNoise(ctx, buffer, destination) {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(destination);
  source.start(0);
  return source;
}

export function createEngine(bus) {
  let ctx = null;
  let built = false;
  let disposed = false;
  let audible = false;
  let updateClock = 1 / 30;
  let nodes = [];
  let sources = [];
  let oscillators = [];
  let engineGain = null;
  let engineFilter = null;
  let exhaustGain = null;
  let exhaustFilter = null;
  let throttleGain = null;
  let throttleFilter = null;
  let subGain = null;
  let subOscillator = null;
  let distortionDrive = null;
  let skidGain = null;
  let skidFilter = null;
  let reverseGain = null;
  let reverseOscillator = null;

  function build() {
    ctx = bus.ensure();
    if (!ctx || !bus.master) return false;
    const master = bus.master;
    const keep = (node) => { nodes.push(node); return node; };

    distortionDrive = keep(ctx.createGain());
    distortionDrive.gain.value = 1.05;
    const shaper = keep(ctx.createWaveShaper());
    shaper.curve = makeDistortionCurve();
    shaper.oversample = '2x';
    distortionDrive.connect(shaper);

    engineFilter = keep(ctx.createBiquadFilter());
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 150;
    engineFilter.Q.value = 0.7;
    engineGain = keep(ctx.createGain());
    engineGain.gain.value = 0;
    shaper.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(master);

    exhaustFilter = keep(ctx.createBiquadFilter());
    exhaustFilter.type = 'lowpass';
    exhaustFilter.frequency.value = 120;
    exhaustFilter.Q.value = 0.65;
    exhaustGain = keep(ctx.createGain());
    exhaustGain.gain.value = 0;
    shaper.connect(exhaustFilter);
    sources.push(loopNoise(ctx, bus.brownNoise, exhaustFilter));
    exhaustFilter.connect(exhaustGain);
    exhaustGain.connect(master);

    throttleFilter = keep(ctx.createBiquadFilter());
    throttleFilter.type = 'lowpass';
    throttleFilter.frequency.value = 90;
    throttleFilter.Q.value = 0.6;
    throttleGain = keep(ctx.createGain());
    throttleGain.gain.value = 0;
    sources.push(loopNoise(ctx, bus.brownNoise, throttleFilter));
    throttleFilter.connect(throttleGain);
    throttleGain.connect(master);

    subOscillator = keep(ctx.createOscillator());
    subOscillator.type = 'sine';
    subOscillator.frequency.value = 55;
    subGain = keep(ctx.createGain());
    subGain.gain.value = 0;
    subOscillator.connect(subGain);
    subGain.connect(master);
    subOscillator.start(0);
    sources.push(subOscillator);

    const voices = [
      ['triangle', 1, 0.42, -3],
      ['sine', 0.5, 0.20, 0],
      ['triangle', 2, 0.10, 4],
      ['sine', 3, 0.04, 0],
    ];
    for (const [type, ratio, level, detune] of voices) {
      const oscillator = keep(ctx.createOscillator());
      oscillator.type = type;
      oscillator.detune.value = detune;
      const voiceGain = keep(ctx.createGain());
      voiceGain.gain.value = level;
      oscillator.connect(voiceGain);
      voiceGain.connect(distortionDrive);
      oscillator.start(0);
      oscillators.push({ oscillator, ratio });
      sources.push(oscillator);
    }

    skidFilter = keep(ctx.createBiquadFilter());
    skidFilter.type = 'bandpass';
    skidFilter.frequency.value = 1750;
    skidFilter.Q.value = 0.7;
    skidGain = keep(ctx.createGain());
    skidGain.gain.value = 0;
    sources.push(loopNoise(ctx, bus.whiteNoise, skidFilter));
    skidFilter.connect(skidGain);
    skidGain.connect(master);

    reverseGain = keep(ctx.createGain());
    reverseGain.gain.value = 0;
    reverseOscillator = keep(ctx.createOscillator());
    reverseOscillator.type = 'sine';
    reverseOscillator.frequency.value = 880;
    reverseOscillator.connect(reverseGain);
    reverseGain.connect(master);
    reverseOscillator.start(0);
    sources.push(reverseOscillator);

    built = true;
    return true;
  }

  function silenceParams() {
    if (!built) return;
    const t = ctx.currentTime;
    engineGain.gain.setTargetAtTime(0, t, 0.16);
    exhaustGain.gain.setTargetAtTime(0, t, 0.20);
    throttleGain.gain.setTargetAtTime(0, t, 0.14);
    subGain.gain.setTargetAtTime(0, t, 0.18);
    skidGain.gain.setTargetAtTime(0, t, 0.04);
    reverseGain.gain.setTargetAtTime(0, t, 0.03);
  }

  function setDrive(state, dt = 1 / 60) {
    if (disposed) return;
    if (!state?.active) {
      if (audible) silenceParams();
      audible = false;
      updateClock = 1 / 30;
      return;
    }
    updateClock += Math.max(0, dt);
    if (updateClock < 1 / 30) return;
    updateClock %= 1 / 30;
    const mix = driveMix(state);
    if (!built && !build()) return;
    audible = true;
    const t = ctx.currentTime;
    for (const { oscillator, ratio } of oscillators) {
      oscillator.frequency.setTargetAtTime(Math.max(20, mix.engineHz * ratio), t, 0.22);
    }
    subOscillator.frequency.setTargetAtTime(Math.max(24, mix.engineHz * 0.5), t, 0.24);
    reverseOscillator.frequency.setTargetAtTime(mix.reverseHz, t, 0.20);
    throttleFilter.frequency.setTargetAtTime(90 + mix.engineHz * 1.4, t, 0.20);
    distortionDrive.gain.setTargetAtTime(1.05 + mix.distortion * 0.45, t, 0.18);
    engineFilter.frequency.setTargetAtTime(150 + mix.engineHz * 2.4, t, 0.22);
    exhaustFilter.frequency.setTargetAtTime(120 + mix.engineHz * 1.8, t, 0.24);
    engineGain.gain.setTargetAtTime(mix.engineGain, t, 0.22);
    exhaustGain.gain.setTargetAtTime(mix.exhaustGain, t, 0.26);
    throttleGain.gain.setTargetAtTime(mix.throttleGain, t, 0.18);
    subGain.gain.setTargetAtTime(mix.subGain, t, 0.20);
    skidGain.gain.setTargetAtTime(mix.skidGain, t, 0.04);
    skidFilter.frequency.setTargetAtTime(1450 + Math.abs(state.speedKmh || 0) * 7, t, 0.08);
    const beepPhase = (t * 3.2) % 1;
    reverseGain.gain.setTargetAtTime(mix.reverseGain * (beepPhase < 0.55 ? 1 : 0.08), t, 0.012);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const source of sources) source.stop();
    for (const node of nodes) node.disconnect();
    nodes = [];
    sources = [];
    oscillators = [];
    built = false;
  }

  return { setDrive, dispose };
}
