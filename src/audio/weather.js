function clamp01(value, fallback = 0) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}

export function tunnelEnclosure(x, tunnel) {
  if (!Number.isFinite(x) || !tunnel || !Number.isFinite(tunnel.x0) || !Number.isFinite(tunnel.x1)) return 0;
  if (tunnel.x1 <= tunnel.x0 || x <= tunnel.x0 || x >= tunnel.x1) return 0;
  const fade = Math.min(3, (tunnel.x1 - tunnel.x0) * 0.1);
  return clamp01(Math.min((x - tunnel.x0) / fade, (tunnel.x1 - x) / fade));
}

function loopNoise(ctx, buffer, destination) {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(destination);
  source.start(0);
  return source;
}

export function createWeather(bus, { random = Math.random } = {}) {
  let ctx = null;
  let built = false;
  let disposed = false;
  let nodes = [];
  let sources = [];
  let hissGain = null;
  let hissPeak = null;
  let bodyGain = null;
  let bodyFilter = null;
  let dropletLevel = null;
  let dropletPulse = null;
  let thunderGain = null;
  let thunderFilter = null;
  let rain = 0.72;
  let wind = 0.22;
  let tunnel = 0;
  let wetness = 0.65;
  let dropletClock = 0;
  let thunderClock = 9;
  let thunderBusyUntil = 0;
  let applyClock = 1 / 30;

  function build() {
    ctx = bus.ensure();
    if (!ctx || !bus.master) return false;
    const master = bus.master;
    const keep = (node) => { nodes.push(node); return node; };

    const hissHighpass = keep(ctx.createBiquadFilter());
    hissHighpass.type = 'highpass';
    hissHighpass.frequency.value = 900;
    hissPeak = keep(ctx.createBiquadFilter());
    hissPeak.type = 'peaking';
    hissPeak.frequency.value = 5200;
    hissPeak.Q.value = 0.7;
    hissPeak.gain.value = 5;
    hissGain = keep(ctx.createGain());
    hissGain.gain.value = 0;
    sources.push(loopNoise(ctx, bus.whiteNoise, hissHighpass));
    hissHighpass.connect(hissPeak);
    hissPeak.connect(hissGain);
    hissGain.connect(master);

    bodyFilter = keep(ctx.createBiquadFilter());
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.value = 220;
    bodyFilter.Q.value = 0.8;
    bodyGain = keep(ctx.createGain());
    bodyGain.gain.value = 0;
    sources.push(loopNoise(ctx, bus.brownNoise, bodyFilter));
    bodyFilter.connect(bodyGain);
    bodyGain.connect(master);

    const dropletFilter = keep(ctx.createBiquadFilter());
    dropletFilter.type = 'bandpass';
    dropletFilter.frequency.value = 2600;
    dropletFilter.Q.value = 1.4;
    dropletLevel = keep(ctx.createGain());
    dropletLevel.gain.value = 0;
    dropletPulse = keep(ctx.createGain());
    dropletPulse.gain.value = 0.0001;
    sources.push(loopNoise(ctx, bus.whiteNoise, dropletFilter));
    dropletFilter.connect(dropletLevel);
    dropletLevel.connect(dropletPulse);
    dropletPulse.connect(master);

    thunderFilter = keep(ctx.createBiquadFilter());
    thunderFilter.type = 'lowpass';
    thunderFilter.frequency.value = 150;
    thunderFilter.Q.value = 0.9;
    thunderGain = keep(ctx.createGain());
    thunderGain.gain.value = 0.0001;
    sources.push(loopNoise(ctx, bus.brownNoise, thunderFilter));
    thunderFilter.connect(thunderGain);
    thunderGain.connect(master);

    built = true;
    dropletClock = 0.04 + Math.max(0, Math.min(1, random())) * 0.2;
    thunderClock = 8 + Math.max(0, Math.min(1, random())) * 8;
    return true;
  }

  function apply() {
    const t = ctx.currentTime;
    const muffle = 1 - tunnel * 0.78;
    const wet = 0.7 + wetness * 0.55;
    hissGain.gain.setTargetAtTime((0.015 + rain * 0.12 + Math.abs(wind) * 0.012) * muffle, t, 0.25);
    bodyGain.gain.setTargetAtTime((0.012 + rain * 0.09 + Math.abs(wind) * 0.03) * wet * muffle, t, 0.3);
    dropletLevel.gain.setTargetAtTime((0.008 + rain * 0.055 + wetness * 0.025) * muffle, t, 0.2);
    hissPeak.frequency.setTargetAtTime(4200 + rain * 2600 - tunnel * 2500, t, 0.25);
    bodyFilter.frequency.setTargetAtTime(220 - tunnel * 110, t, 0.3);
    // A thunder sweep owns this parameter until its scheduled ramp completes.
    if (t >= thunderBusyUntil) thunderFilter.frequency.setTargetAtTime(150 - tunnel * 70, t, 0.3);
  }

  function scheduleDroplet() {
    const t = ctx.currentTime;
    dropletPulse.gain.cancelScheduledValues(t);
    dropletPulse.gain.setValueAtTime(0.0001, t);
    dropletPulse.gain.exponentialRampToValueAtTime(0.7, t + 0.003);
    dropletPulse.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
  }

  function scheduleThunder() {
    const t = ctx.currentTime;
    const muffle = 1 - tunnel * 0.78;
    thunderGain.gain.cancelScheduledValues(t);
    thunderGain.gain.setValueAtTime(0.0001, t);
    thunderGain.gain.exponentialRampToValueAtTime((0.32 + rain * 0.24) * muffle, t + 0.45);
    thunderGain.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    thunderFilter.frequency.cancelScheduledValues(t);
    thunderFilter.frequency.setValueAtTime(160 - tunnel * 45, t);
    thunderFilter.frequency.exponentialRampToValueAtTime(65 - tunnel * 25, t + 2.8);
    thunderBusyUntil = t + 3.6;
  }

  function update(dt, input = {}) {
    if (disposed) return;
    rain = clamp01(input.rain, rain);
    wind = clamp01(input.wind, wind);
    tunnel = clamp01(input.tunnel, tunnel);
    wetness = clamp01(input.wetness, wetness);
    if (!built && !build()) return;
    const elapsed = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    applyClock += elapsed;
    if (elapsed === 0 || applyClock >= 1 / 30) {
      apply();
      applyClock = elapsed === 0 ? 0 : applyClock % (1 / 30);
    }
    if (ctx.state !== 'running') return;

    dropletClock -= elapsed;
    if (dropletClock <= 0) {
      if (rain > 0.03) scheduleDroplet();
      dropletClock = (0.06 + Math.max(0, Math.min(1, random())) * 0.24) / Math.max(0.15, rain);
    }

    thunderClock -= elapsed;
    if (thunderClock <= 0) {
      if (rain > 0.55 && ctx.currentTime >= thunderBusyUntil) scheduleThunder();
      thunderClock = 16 + Math.max(0, Math.min(1, random())) * 30;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const source of sources) source.stop();
    for (const node of nodes) node.disconnect();
    nodes = [];
    sources = [];
    built = false;
  }

  return { update, dispose };
}
