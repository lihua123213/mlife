const NOISE_SECONDS = 3;
const MASTER_LEVEL = 0.9;

function clamp01(value, fallback = 0) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}

export function crossfadeLoop(data, fadeSamples) {
  const faded = new Float32Array(data);
  const fade = Math.min(
    Math.floor(Number.isFinite(fadeSamples) ? fadeSamples : data.length * 0.05),
    Math.floor(data.length / 2),
  );
  if (fade < 2) return faded;
  const tailStart = data.length - fade;
  for (let i = 0; i < fade; i++) {
    const k = i / (fade - 1);
    faded[tailStart + i] = data[tailStart + i] * (1 - k) + data[i] * k;
  }
  return faded;
}

function makeNoiseBuffer(ctx, brown) {
  const length = Math.floor(ctx.sampleRate * NOISE_SECONDS);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const fade = Math.min(Math.floor(ctx.sampleRate * 0.05), Math.floor(length / 2));
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      } else {
        data[i] = white;
      }
    }
    // The final tail sample meets the same local step as the head, so wrapping
    // the source does not introduce a second discontinuity at the loop boundary.
    data.set(crossfadeLoop(data, fade));
  }
  return buffer;
}

export function createAudioBus() {
  let context = null;
  let master = null;
  let whiteNoise = null;
  let brownNoise = null;
  let enabled = false;
  let disposed = false;
  let volume = 0.55;

  function targetMaster(value = (enabled ? volume : 0) * MASTER_LEVEL) {
    if (!context || !master) return;
    master.gain.setTargetAtTime(value, context.currentTime, 0.08);
  }

  function ensure() {
    if (disposed) return null;
    if (context) return context;
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      context = new AudioContextClass();
      master = context.createGain();
      master.gain.value = 0;
      master.connect(context.destination);
      whiteNoise = makeNoiseBuffer(context, false);
      brownNoise = makeNoiseBuffer(context, true);
      return context;
    } catch {
      master?.disconnect();
      const failed = context;
      context = null;
      master = null;
      whiteNoise = null;
      brownNoise = null;
      if (failed && failed.state !== 'closed') {
        void Promise.resolve(failed.close()).catch(() => {});
      }
      return null;
    }
  }

  function enable(on) {
    if (disposed) return false;
    enabled = !!on;
    if (enabled) {
      const ctx = ensure();
      if (!ctx) {
        enabled = false;
        return false;
      }
      if (ctx.state === 'suspended') {
        const resuming = ctx.resume();
        if (resuming?.catch) {
          resuming.catch(() => {
            if (disposed || context !== ctx) return;
            enabled = false;
            targetMaster(0);
          });
        }
      }
      targetMaster();
      return true;
    }
    targetMaster(0);
    if (context && context.state !== 'suspended' && context.state !== 'closed') {
      void Promise.resolve(context.suspend()).catch(() => {});
    }
    return true;
  }

  function setVolume(value) {
    volume = clamp01(value, volume);
    targetMaster();
  }

  function suspend() {
    if (!context || context.state === 'closed') return Promise.resolve();
    if (context.state === 'suspended') return Promise.resolve();
    return context.suspend();
  }

  function resume() {
    if (disposed || !enabled || !context || context.state === 'closed' || context.state === 'running') {
      return Promise.resolve();
    }
    return context.resume();
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    enabled = false;
    const ctx = context;
    master?.disconnect();
    context = null;
    master = null;
    whiteNoise = null;
    brownNoise = null;
    if (ctx && ctx.state !== 'closed') await ctx.close();
  }

  return {
    ensure,
    enable,
    setVolume,
    suspend,
    resume,
    dispose,
    get context() { return context; },
    get master() { return master; },
    get whiteNoise() { return whiteNoise; },
    get brownNoise() { return brownNoise; },
    get enabled() { return enabled; },
    get volume() { return volume; },
  };
}
