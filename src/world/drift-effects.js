import {
  BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, InstancedMesh, Matrix4,
  MeshBasicMaterial, NormalBlending, Object3D, PlaneGeometry, Points, Quaternion,
  ShaderMaterial, Vector3,
} from 'three';

const UP = new Vector3(0, 1, 0);
const HIDDEN_SCALE = new Vector3(0, 0, 0);
const MAX_MARK_LENGTH = 1.6;
const MIN_MARK_LENGTH = 0.18;
const PARTICLES_PER_SECOND = 72;

function capacity(value, fallback) {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : fallback;
}

export function createDriftEffects({ scene, maxMarks = 320, maxParticles = 220 } = {}) {
  const markCapacity = capacity(maxMarks, 320);
  const particleCapacity = capacity(maxParticles, 220);
  const markGeometry = new PlaneGeometry(0.2, 1);
  markGeometry.rotateX(-Math.PI / 2);
  const markMaterial = new MeshBasicMaterial({
    color: 0x090b0d, transparent: true, opacity: 0.42,
    depthWrite: false, side: DoubleSide, polygonOffset: true,
    polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const skidMarks = new InstancedMesh(markGeometry, markMaterial, markCapacity);
  skidMarks.name = 'driftSkidMarks';
  skidMarks.instanceMatrix.setUsage(DynamicDrawUsage);
  skidMarks.frustumCulled = false;
  skidMarks.count = markCapacity;
  const hiddenMatrix = new Matrix4().compose(new Vector3(), new Quaternion(), HIDDEN_SCALE);
  for (let i = 0; i < markCapacity; i++) skidMarks.setMatrixAt(i, hiddenMatrix);
  skidMarks.instanceMatrix.needsUpdate = true;
  scene.add(skidMarks);

  const positions = new Float32Array(particleCapacity * 3);
  const lives = new Float32Array(particleCapacity);
  const sizes = new Float32Array(particleCapacity);
  const remaining = new Float32Array(particleCapacity);
  const lifetimes = new Float32Array(particleCapacity);
  const seeds = new Float32Array(particleCapacity);
  const rotations = new Float32Array(particleCapacity);
  const velocityX = new Float32Array(particleCapacity);
  const velocityY = new Float32Array(particleCapacity);
  const velocityZ = new Float32Array(particleCapacity);
  const smokeGeometry = new BufferGeometry();
  const positionAttribute = new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage);
  const lifeAttribute = new BufferAttribute(lives, 1).setUsage(DynamicDrawUsage);
  const sizeAttribute = new BufferAttribute(sizes, 1).setUsage(DynamicDrawUsage);
  const seedAttribute = new BufferAttribute(seeds, 1).setUsage(DynamicDrawUsage);
  const rotationAttribute = new BufferAttribute(rotations, 1).setUsage(DynamicDrawUsage);
  smokeGeometry.setAttribute('position', positionAttribute);
  smokeGeometry.setAttribute('aLife', lifeAttribute);
  smokeGeometry.setAttribute('aSize', sizeAttribute);
  smokeGeometry.setAttribute('aSeed', seedAttribute);
  smokeGeometry.setAttribute('aRotation', rotationAttribute);
  const smokeMaterial = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: NormalBlending,
    uniforms: {
      uPixelRatio: { value: Math.min(globalThis.devicePixelRatio || 1, 2) },
      uTime: { value: 0 },
    },
    vertexShader: `
      attribute float aLife;
      attribute float aSize;
      attribute float aSeed;
      attribute float aRotation;
      uniform float uPixelRatio;
      varying float vLife;
      varying float vSeed;
      varying float vRotation;
      void main() {
        vLife = aLife;
        vSeed = aSeed;
        vRotation = aRotation;
        float age = 1.0 - aLife;
        float growth = mix(0.42, 1.85, sqrt(age));
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = clamp(aSize * growth * uPixelRatio
          * (330.0 / max(1.0, -mvPosition.z)), 2.0, 96.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying float vLife;
      varying float vSeed;
      varying float vRotation;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float value = 0.0;
        float amplitude = 0.55;
        for (int i = 0; i < 4; i++) {
          value += amplitude * noise(p);
          p = p * 2.03 + vec2(13.7, 9.2);
          amplitude *= 0.48;
        }
        return value;
      }
      void main() {
        vec2 p = gl_PointCoord - vec2(0.5);
        float angle = vRotation + uTime * (0.08 + vSeed * 0.05);
        float c = cos(angle);
        float s = sin(angle);
        p = mat2(c, -s, s, c) * p;
        float stretch = mix(0.66, 1.42, fract(vSeed * 0.173));
        p.x *= stretch;
        p.y /= stretch;
        float n = fbm(p * 4.2 + vec2(vSeed * 17.0, uTime * 0.22));
        float fine = noise(p * 11.0 - vec2(uTime * 0.35, vSeed * 9.0));
        float radius = length(p) + (n - 0.5) * 0.19 + (fine - 0.5) * 0.035;
        float density = 1.0 - smoothstep(0.10, 0.52, radius);
        float fadeIn = smoothstep(0.0, 0.16, 1.0 - vLife);
        float fadeOut = smoothstep(0.0, 0.24, vLife);
        float alpha = density * fadeIn * fadeOut * (0.16 + n * 0.16);
        vec3 color = mix(vec3(0.24, 0.27, 0.30), vec3(0.66, 0.69, 0.72), n);
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const smoke = new Points(smokeGeometry, smokeMaterial);
  smoke.name = 'driftTireSmoke';
  smoke.frustumCulled = false;
  scene.add(smoke);

  const matrixObject = new Object3D();
  const markQuaternion = new Quaternion();
  const markScale = new Vector3();
  const markPosition = new Vector3();
  const markStart = new Vector3();
  const markEnd = new Vector3();
  const markDirection = new Vector3();
  const ground = new Vector3();
  const forward = new Vector3();
  const forwardLocal = { x: 0, y: 0, z: 1 };
  const forwardWorld = { x: 0, y: 0, z: 0 };
  const previous = [new Vector3(), new Vector3()];
  const hasPrevious = [false, false];
  let markCursor = 0;
  let marksWritten = 0;
  let particleCursor = 0;
  let activeParticles = 0;
  let particleBudgets = [0, 0];
  let randomState = 0x1337;
  let disposed = false;

  function random() {
    randomState ^= randomState << 13;
    randomState ^= randomState >>> 17;
    randomState ^= randomState << 5;
    return (randomState >>> 0) / 4294967296;
  }

  function addMark(start, end) {
    markDirection.subVectors(end, start);
    const distance = markDirection.length();
    if (distance < 0.001) return;
    const length = Math.min(distance, MAX_MARK_LENGTH);
    markDirection.multiplyScalar(1 / distance);
    markPosition.copy(start).addScaledVector(markDirection, length * 0.5);
    markQuaternion.setFromAxisAngle(UP, Math.atan2(markDirection.x, markDirection.z));
    markScale.set(1, 1, Math.max(MIN_MARK_LENGTH, length));
    matrixObject.position.copy(markPosition);
    matrixObject.quaternion.copy(markQuaternion);
    matrixObject.scale.copy(markScale);
    matrixObject.updateMatrix();
    skidMarks.setMatrixAt(markCursor, matrixObject.matrix);
    markCursor = (markCursor + 1) % markCapacity;
    marksWritten++;
    skidMarks.instanceMatrix.needsUpdate = true;
  }

  function spawnParticle(position, chassis, forward) {
    const index = particleCursor;
    if (remaining[index] <= 0) activeParticles++;
    particleCursor = (particleCursor + 1) % particleCapacity;
    const offset = index * 3;
    const backwash = 0.65 + random() * 0.75;
    positions[offset] = position.x + (random() - 0.5) * 0.24;
    positions[offset + 1] = position.y + 0.07 + random() * 0.05;
    positions[offset + 2] = position.z + (random() - 0.5) * 0.24;
    lifetimes[index] = 1.35 + random() * 0.85;
    remaining[index] = lifetimes[index];
    sizes[index] = 0.48 + random() * 0.42;
    seeds[index] = random() * 97.0;
    rotations[index] = random() * Math.PI * 2;
    velocityX[index] = chassis.velocity.x * 0.12 - forward.x * backwash + (random() - 0.5) * 0.52;
    velocityY[index] = 0.32 + random() * 0.46;
    velocityZ[index] = chassis.velocity.z * 0.12 - forward.z * backwash + (random() - 0.5) * 0.52;
  }

  function updateParticles(dt) {
    for (let i = 0; i < particleCapacity; i++) {
      if (remaining[i] <= 0) {
        lives[i] = 0;
        continue;
      }
      remaining[i] = Math.max(0, remaining[i] - dt);
      lives[i] = remaining[i] / lifetimes[i];
      if (remaining[i] === 0) {
        activeParticles--;
        sizes[i] = 0;
        continue;
      }
      const offset = i * 3;
      positions[offset] += velocityX[i] * dt;
      positions[offset + 1] += velocityY[i] * dt;
      positions[offset + 2] += velocityZ[i] * dt;
      velocityX[i] *= Math.exp(-dt * 0.8);
      velocityZ[i] *= Math.exp(-dt * 0.8);
      velocityX[i] += Math.sin(seeds[i] + smokeMaterial.uniforms.uTime.value * 1.7) * dt * 0.09;
      velocityZ[i] += Math.cos(seeds[i] * 1.31 + smokeMaterial.uniforms.uTime.value * 1.3) * dt * 0.09;
    }
    positionAttribute.needsUpdate = true;
    lifeAttribute.needsUpdate = true;
    sizeAttribute.needsUpdate = true;
    seedAttribute.needsUpdate = true;
    rotationAttribute.needsUpdate = true;
  }

  function update(dt, { chassis, vehicle, telemetry } = {}) {
    if (disposed) return;
    const delta = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    smokeMaterial.uniforms.uTime.value += delta;
    updateParticles(delta);
    const emitting = !!telemetry?.drifting && telemetry.speed > 3
      && !!vehicle && vehicle.wheelInfos?.length >= 4;
    if (!emitting) {
      particleBudgets[0] = 0;
      particleBudgets[1] = 0;
      hasPrevious[0] = false;
      hasPrevious[1] = false;
      return;
    }

    chassis.vectorToWorldFrame(forwardLocal, forwardWorld);
    forward.set(forwardWorld.x, forwardWorld.y, forwardWorld.z);
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, 1);
    else forward.normalize();

    for (let tire = 0; tire < 2; tire++) {
      const wheelIndex = tire + 2;
      const wheel = vehicle.wheelInfos[wheelIndex];
      if (!wheel?.isInContact || !wheel.raycastResult?.hasHit) {
        hasPrevious[tire] = false;
        continue;
      }
      ground.copy(wheel.raycastResult.hitPointWorld);
      ground.y += 0.012;
      if (hasPrevious[tire]) {
        markEnd.subVectors(ground, previous[tire]);
        if (markEnd.length() > 0.14) {
          addMark(previous[tire], ground);
          previous[tire].copy(ground);
        }
      } else {
        markStart.copy(ground).addScaledVector(forward, -MIN_MARK_LENGTH);
        addMark(markStart, ground);
        previous[tire].copy(ground);
        hasPrevious[tire] = true;
      }
      particleBudgets[tire] += delta * PARTICLES_PER_SECOND * 0.5;
      const spawnCount = Math.min(2, Math.floor(particleBudgets[tire]));
      particleBudgets[tire] -= spawnCount;
      for (let i = 0; i < spawnCount; i++) spawnParticle(ground, chassis, forward);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.remove(skidMarks);
    scene.remove(smoke);
    markGeometry.dispose();
    markMaterial.dispose();
    smokeGeometry.dispose();
    smokeMaterial.dispose();
    skidMarks.instanceMatrix.array.fill(0);
    lives.fill(0);
    sizes.fill(0);
    seeds.fill(0);
    rotations.fill(0);
    remaining.fill(0);
    activeParticles = 0;
    marksWritten = 0;
  }

  return {
    skidMarks, smoke, update, dispose,
    get activeMarks() { return disposed ? 0 : Math.min(marksWritten, markCapacity); },
    get activeParticles() { return activeParticles; },
  };
}
