export class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.events = [];
  }

  _record(method, value, time, extra = {}) {
    this.events.push({ method, value, time, ...extra });
    this.value = value;
    return this;
  }

  setValueAtTime(value, time) { return this._record('setValueAtTime', value, time); }
  setTargetAtTime(value, time, timeConstant) {
    return this._record('setTargetAtTime', value, time, { timeConstant });
  }
  linearRampToValueAtTime(value, time) { return this._record('linearRampToValueAtTime', value, time); }
  exponentialRampToValueAtTime(value, time) { return this._record('exponentialRampToValueAtTime', value, time); }
  cancelScheduledValues(time) { return this._record('cancelScheduledValues', 0, time); }
  setValueCurveAtTime(values, time) { return this._record('setValueCurveAtTime', values, time); }
}

export class FakeNode {
  constructor(context, type) {
    this.context = context;
    this.type = type;
    this.connections = new Set();
    this.disconnectCount = 0;
  }

  connect(destination) {
    this.connections.add(destination);
    return destination;
  }

  disconnect() {
    this.disconnectCount++;
    this.connections.clear();
  }
}

export class FakeSource extends FakeNode {
  constructor(context, type) {
    super(context, type);
    this.startCalls = [];
    this.stopCalls = [];
  }

  start(time = 0) { this.startCalls.push(time); }
  stop(time = 0) { this.stopCalls.push(time); }
}

export class FakeBuffer {
  constructor(context, channels, length, sampleRate) {
    this.context = context;
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = Array.from({ length: channels }, () => new Float32Array(length));
  }

  getChannelData(channel) { return this.data[channel]; }
}

export class FakeAudioContext {
  static instances = [];

  constructor() {
    this.sampleRate = 8000;
    this.state = 'suspended';
    this.currentTime = 0;
    this.destination = new FakeNode(this, 'destination');
    this.nodes = [];
    this.buffers = [];
    this.resumeCalls = 0;
    this.suspendCalls = 0;
    this.closeCalls = 0;
    FakeAudioContext.instances.push(this);
  }

  _node(NodeClass, type, initialize) {
    const node = new NodeClass(this, type);
    node.kind = type;
    initialize?.(node);
    this.nodes.push(node);
    return node;
  }

  createGain() {
    return this._node(FakeNode, 'gain', (node) => { node.gain = new FakeParam(1); });
  }

  createOscillator() {
    return this._node(FakeSource, 'oscillator', (node) => {
      node.frequency = new FakeParam(440);
      node.detune = new FakeParam(0);
    });
  }

  createBufferSource() {
    return this._node(FakeSource, 'bufferSource', (node) => {
      node.playbackRate = new FakeParam(1);
      node.buffer = null;
      node.loop = false;
    });
  }

  createBiquadFilter() {
    return this._node(FakeNode, 'biquadFilter', (node) => {
      node.frequency = new FakeParam(350);
      node.Q = new FakeParam(1);
      node.gain = new FakeParam(0);
      node.type = 'lowpass';
    });
  }

  createWaveShaper() {
    return this._node(FakeNode, 'waveShaper', (node) => {
      node.curve = null;
      node.oversample = 'none';
    });
  }

  createDynamicsCompressor() {
    return this._node(FakeNode, 'dynamicsCompressor', (node) => {
      for (const key of ['threshold', 'knee', 'ratio', 'attack', 'release']) node[key] = new FakeParam(0);
    });
  }

  createStereoPanner() {
    return this._node(FakeNode, 'stereoPanner', (node) => { node.pan = new FakeParam(0); });
  }

  createBuffer(channels, length, sampleRate) {
    const buffer = new FakeBuffer(this, channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }

  async resume() { this.resumeCalls++; this.state = 'running'; }
  async suspend() { this.suspendCalls++; this.state = 'suspended'; }
  async close() { this.closeCalls++; this.state = 'closed'; }
}

export function installAudioContext(t) {
  const hadContext = Object.prototype.hasOwnProperty.call(globalThis, 'AudioContext');
  const original = globalThis.AudioContext;
  const hadWebkitContext = Object.prototype.hasOwnProperty.call(globalThis, 'webkitAudioContext');
  const originalWebkit = globalThis.webkitAudioContext;
  FakeAudioContext.instances = [];
  globalThis.AudioContext = FakeAudioContext;
  globalThis.webkitAudioContext = undefined;
  t.after(() => {
    if (hadContext) globalThis.AudioContext = original;
    else delete globalThis.AudioContext;
    if (hadWebkitContext) globalThis.webkitAudioContext = originalWebkit;
    else delete globalThis.webkitAudioContext;
  });
  return FakeAudioContext;
}
