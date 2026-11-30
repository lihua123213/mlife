import test from 'node:test';
import assert from 'node:assert/strict';
import { Body, Box, RaycastVehicle, Vec3 } from 'cannon-es';
import { Scene } from 'three';
import { createCarPhysics } from './car-physics.js';
import { createDriftEffects } from './drift-effects.js';

function fixture({ maxMarks = 16, maxParticles = 24 } = {}) {
  const scene = new Scene();
  const chassis = new Body({ mass: 100 });
  chassis.addShape(new Box(new Vec3(1, 0.3, 2)));
  const vehicle = new RaycastVehicle({ chassisBody: chassis, indexRightAxis: 0, indexForwardAxis: 2, indexUpAxis: 1 });
  for (const [side, z] of [[-1, 1.15], [1, 1.15], [-1, -1.49], [1, -1.49]]) {
    vehicle.addWheel({
      radius: 0.357,
      directionLocal: new Vec3(0, -1, 0),
      axleLocal: new Vec3(-1, 0, 0),
      chassisConnectionPointLocal: new Vec3(side * 0.835, -0.02, z),
      suspensionStiffness: 32,
      suspensionRestLength: 0.3,
      dampingCompression: 4.4,
      dampingRelaxation: 2.8,
      maxSuspensionForce: 100000,
      maxSuspensionTravel: 0.22,
      frictionSlip: 4.2,
      rollInfluence: 0.018,
      customSlidingRotationalSpeed: -32,
      useCustomSlidingRotationalSpeed: true,
    });
  }
  const setContacts = (rear = true) => {
    for (let i = 0; i < 4; i++) {
      const wheel = vehicle.wheelInfos[i];
      wheel.isInContact = i >= 2 || !rear;
      wheel.raycastResult.hasHit = wheel.isInContact;
      wheel.raycastResult.hitPointWorld.set(wheel.chassisConnectionPointLocal.x, 0, wheel.chassisConnectionPointLocal.z);
    }
  };
  setContacts();
  return { scene, chassis, vehicle, setContacts };
}

const drifting = { drifting: true, speed: 8, slipAngle: 0.3, lateralSlip: 2, yawRate: 1 };
const stopped = { drifting: false, speed: 0, slipAngle: 0, lateralSlip: 0, yawRate: 0, recovering: false };

test('effects allocate bounded real GPU buffers without creating marks or smoke at rest', () => {
  const { scene, chassis, vehicle } = fixture();
  const effects = createDriftEffects({ scene, maxMarks: 7, maxParticles: 9 });
  const marks = scene.children.find((child) => child.isInstancedMesh);
  const smoke = scene.children.find((child) => child.isPoints);

  assert.ok(marks);
  assert.ok(smoke);
  assert.equal(marks.count, 7);
  assert.equal(smoke.geometry.attributes.position.count, 9);
  effects.update(1 / 60, { chassis, vehicle, telemetry: stopped });
  assert.equal(effects.activeMarks, 0);
  assert.equal(effects.activeParticles, 0);
  assert.ok(marks.material.transparent);
  assert.ok(smoke.material.isShaderMaterial);
  effects.dispose();
});

test('only grounded rear tires emit skid marks while drifting above 3 m/s', () => {
  const { scene, chassis, vehicle, setContacts } = fixture();
  const effects = createDriftEffects({ scene });
  effects.update(1 / 60, { chassis, vehicle, telemetry: { ...drifting, speed: 3 } });
  assert.equal(effects.activeMarks, 0);

  effects.update(1 / 60, { chassis, vehicle, telemetry: drifting });
  assert.equal(effects.activeMarks, 2);
  const marks = scene.children.find((child) => child.isInstancedMesh);
  const element = marks.instanceMatrix.array;
  assert.ok(Math.abs(element[12] + 0.835) < 1e-6);
  assert.ok(Math.abs(element[13] - 0.012) < 1e-6);
  assert.ok(Math.abs(element[14] + 1.58) < 1e-6);

  setContacts(false);
  effects.update(1 / 60, { chassis, vehicle, telemetry: drifting });
  assert.equal(effects.activeMarks, 2, 'airborne rear wheels must not add marks');
  effects.dispose();
});

test('a moving drift lays continuous rear-wheel marks and wraps the ring safely', () => {
  const { scene, chassis, vehicle } = fixture({ maxMarks: 2 });
  const effects = createDriftEffects({ scene, maxMarks: 2 });
  for (let i = 0; i < 12; i++) {
    chassis.position.z += 0.6;
    for (const wheel of vehicle.wheelInfos) {
      wheel.raycastResult.hitPointWorld.z += 0.6;
    }
    effects.update(1 / 60, { chassis, vehicle, telemetry: drifting });
  }
  const marks = scene.children.find((child) => child.isInstancedMesh);
  assert.equal(effects.activeMarks, 2);
  assert.equal(marks.count, 2);
  assert.ok(marks.instanceMatrix.array.every(Number.isFinite));
  assert.ok(marks.instanceMatrix.array.some((value) => value !== 0));
  effects.dispose();
});

test('tire smoke uses procedural layered billboards with growth, rotation and time', () => {
  const { scene } = fixture();
  const effects = createDriftEffects({ scene });
  const smoke = scene.children.find((child) => child.isPoints);
  assert.ok(smoke.geometry.attributes.aSeed, 'each puff needs its own noise seed');
  assert.ok(smoke.geometry.attributes.aRotation, 'each puff needs independent rotation');
  assert.ok(smoke.material.uniforms.uTime, 'smoke turbulence must animate over time');
  assert.match(smoke.material.fragmentShader, /fbm|noise/i);
  assert.match(smoke.material.vertexShader, /aLife/);
  effects.dispose();
});

test('tire smoke spawns during drift and all particles expire after release', () => {
  const { scene, chassis, vehicle } = fixture({ maxParticles: 8 });
  const effects = createDriftEffects({ scene, maxParticles: 8 });
  for (let i = 0; i < 8; i++) effects.update(1 / 60, { chassis, vehicle, telemetry: drifting });
  assert.ok(effects.activeParticles > 0);
  assert.ok(effects.activeParticles <= 8);
  const smoke = scene.children.find((child) => child.isPoints);
  assert.ok(smoke.geometry.attributes.aLife.array.some((life) => life > 0));

  effects.update(3, { chassis, vehicle, telemetry: stopped });
  assert.equal(effects.activeParticles, 0);
  assert.ok(smoke.geometry.attributes.aLife.array.every((life) => life === 0));
});

test('a real handbrake drift emits marks and smoke through createCarPhysics', (t) => {
  const sim = createCarPhysics({ spawn: { x: 0, y: 0.62, z: 0, yaw: 0 }, includeFixtures: false });
  const scene = new Scene();
  const effects = createDriftEffects({ scene });
  t.after(() => effects.dispose());
  const idle = { throttle: 0, steer: 0, handbrake: false, boost: false };
  const update = (input, visuals) => {
    sim.update(1 / 60, input);
    if (visuals) effects.update(1 / 60, {
      chassis: sim.chassis, vehicle: sim.vehicle, telemetry: sim.driftTelemetry,
    });
  };
  for (let i = 0; i < 150; i++) update({ ...idle, throttle: 1 }, false);
  let driftingFrames = 0;
  for (let i = 0; i < 48; i++) {
    update({ ...idle, throttle: 0.5, steer: 0.8, handbrake: true }, true);
    if (sim.drifting) driftingFrames++;
  }

  assert.ok(driftingFrames > 0, 'the real handbrake input never produced a drift');
  assert.ok(sim.vehicle.wheelInfos.slice(2).every((wheel) => wheel.isInContact && wheel.raycastResult.hasHit),
    'rear tires must retain valid ground contacts after the physics update');
  assert.ok(effects.activeMarks > 0, 'drifting with grounded rear tires emitted no skid marks');
  assert.ok(effects.activeParticles > 0, 'drifting with grounded rear tires emitted no tire smoke');
});

test('dispose removes every effects object and disposes all owned GPU resources', () => {
  const { scene, chassis, vehicle } = fixture();
  const effects = createDriftEffects({ scene });
  const objects = [...scene.children];
  let geometryDisposals = 0;
  let materialDisposals = 0;
  for (const object of objects) {
    object.geometry.addEventListener('dispose', () => geometryDisposals++);
    object.material.addEventListener('dispose', () => materialDisposals++);
  }
  effects.update(1 / 60, { chassis, vehicle, telemetry: drifting });
  effects.dispose();
  effects.dispose();

  assert.deepEqual(scene.children, []);
  assert.equal(geometryDisposals, 2);
  assert.equal(materialDisposals, 2);
  assert.equal(effects.activeMarks, 0);
  assert.equal(effects.activeParticles, 0);
  effects.update(1, { chassis, vehicle, telemetry: drifting });
  assert.deepEqual(scene.children, []);
});
