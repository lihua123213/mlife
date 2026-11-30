import { createAudioBus } from './bus.js';
import { createEngine } from './engine.js';
import { createWeather, tunnelEnclosure } from './weather.js';

export { tunnelEnclosure };

function clamp01(value, fallback = 0) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}

export function createAudio() {
  const bus = createAudioBus();
  const engine = createEngine(bus);
  const weather = createWeather(bus);
  const weatherState = { rain: 0.72, wind: 0.22, tunnel: 0, wetness: 0.65 };
  let enabled = false;
  let disposed = false;
  let volume = 0.55;
  let analyser = null;
  let analyserData = null;

  function enable(on) {
    if (disposed) return false;
    const ok = bus.enable(on);
    enabled = ok && !!on;
    return ok;
  }

  function update(dt, environment = {}) {
    if (!enabled || !bus.enabled || disposed) return;
    weatherState.wetness = clamp01(environment.wetness, weatherState.wetness);
    weather.update(dt, weatherState);
  }

  function chime(up) {
    if (!enabled || !bus.enabled || disposed) return;
    const ctx = bus.ensure();
    const master = bus.master;
    if (!ctx || !master) return;
    const notes = up ? [880, 1318] : [1318, 880];
    notes.forEach((frequency, index) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + index * 0.13;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
      oscillator.connect(gain);
      gain.connect(master);
      oscillator.start(start);
      oscillator.stop(start + 0.36);
    });
  }

  function setDrive(state, dt = 1 / 60) {
    if (!enabled || !bus.enabled || disposed) return;
    engine.setDrive(state, dt);
  }

  function suspend() {
    return bus.suspend();
  }

  function resume() {
    if (!enabled || disposed) return Promise.resolve();
    return bus.resume();
  }

  function setVolume(value) {
    volume = clamp01(value, volume);
    bus.setVolume(volume);
  }

  function setRain(value) { weatherState.rain = clamp01(value, weatherState.rain); }
  function setWind(value) { weatherState.wind = clamp01(value, weatherState.wind); }
  function setTunnel(value) { weatherState.tunnel = clamp01(value, weatherState.tunnel); }

  function level() {
    const ctx = bus.context;
    if (!enabled || !ctx || !bus.master || typeof ctx.createAnalyser !== 'function') return 0;
    if (!analyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyserData = new Float32Array(analyser.fftSize);
      bus.master.connect(analyser);
    }
    analyser.getFloatTimeDomainData(analyserData);
    let sum = 0;
    for (const sample of analyserData) sum += sample * sample;
    return Math.sqrt(sum / analyserData.length);
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    enabled = false;
    analyser?.disconnect();
    analyser = null;
    analyserData = null;
    engine.dispose();
    weather.dispose();
    await bus.dispose();
  }

  return {
    enable,
    update,
    chime,
    setDrive,
    suspend,
    resume,
    setVolume,
    setRain,
    setWind,
    setTunnel,
    level,
    dispose,
    get context() { return bus.context; },
    get master() { return bus.master; },
    get enabled() { return enabled && bus.enabled; },
  };
}
