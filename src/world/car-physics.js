import {
  Body, Box, ContactMaterial, Material, Plane, Quaternion, RaycastVehicle, Vec3, World,
} from 'cannon-es';
import { SITE } from '../site.js';
import {
  computeDriftTelemetry, computeSteering, computeWheelGrip, driftLimitRecovery, DRIFT_MAX_ANGLE,
} from './drift-controller.js';

const STEP = 1 / 120;
const MAX_STEPS = 8;
const ENGINE_FORCE = 3300;
const MAX_SPEED = 48;
const HANDBRAKE_FORCE = 45;
const HANDBRAKE_DRIFT_FORCE = 15;
const MAX_RECOVERY_TORQUE = 1800;
const MAX_ROLL_TORQUE = 2200;
const CAR_GEOMETRY = Object.freeze({
  width: 2.25, length: 4.52, height: 1.23,
  wheelRadius: 0.357, wheelX: 0.835, frontZ: 1.15, rearZ: -1.49,
});
const UP = new Vec3(0, 1, 0);
const FORWARD = new Vec3(0, 0, 1);
const yawCorrection = new Quaternion();

export const CAR_SPAWN = Object.freeze({ ...SITE.car.spawn });

function staticBox(world, material, x0, z0, x1, z1, y0 = 0, y1 = 3, angle = 0) {
  if (x1 - x0 <= 0 || z1 - z0 <= 0 || y1 - y0 <= 0) return;
  const body = new Body({
    mass: 0,
    material,
    position: new Vec3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2),
    collisionFilterGroup: 2,
    collisionFilterMask: 1,
  });
  body.addShape(new Box(new Vec3((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2)));
  if (angle) body.quaternion.setFromEuler(0, 0, angle);
  world.addBody(body);
  return body;
}

function addSiteFixtures(world, material, bodies) {
  const add = (...args) => {
    const body = staticBox(world, material, ...args);
    if (body) bodies.push(body);
  };
  const { bounds, road, curb, fixtures, vending, bins, tunnel } = SITE;
  const c = curb.width;
  add(road.main.x0, road.main.z0 - c, SITE.crossA.x0, road.main.z0, 0, curb.height);
  add(SITE.crossA.x1, road.main.z0 - c, road.main.x1, road.main.z0, 0, curb.height);
  add(road.side.x0 - c, road.side.z0, road.side.x0, SITE.crossB.z0, 0, curb.height);
  add(road.side.x0 - c, SITE.crossB.z1, road.side.x0, road.side.z1, 0, curb.height);
  add(road.main.x0, road.main.z1 - c, road.main.x1, road.main.z1, 0, curb.height);

  add(bounds.x0 - 1, bounds.z0 - 1, bounds.x0, bounds.z1 + 1, 0, 4);
  const roadEndX = road.side.x1;
  add(roadEndX, bounds.z0 - 1, roadEndX + 1, tunnel.z - tunnel.width / 2, 0, 4);
  add(roadEndX, tunnel.z + tunnel.width / 2, roadEndX + 1, bounds.z1 + 1, 0, 4);
  add(roadEndX, tunnel.z - tunnel.width / 2 - 0.5, bounds.x1, tunnel.z - tunnel.width / 2, 0, 4);
  add(bounds.x1, bounds.z0 - 1, bounds.x1 + 1, tunnel.z - tunnel.width / 2, 0, 4);
  add(bounds.x1, tunnel.z + tunnel.width / 2, bounds.x1 + 1, bounds.z1 + 1, 0, 4);
  add(bounds.x0, bounds.z0 - 1, bounds.x1, bounds.z0, 0, 4);
  add(bounds.x0, bounds.z1, bounds.x1, bounds.z1 + 1, 0, 4);

  const store = SITE.store;
  const wall = 0.3;
  add(store.x0 - wall, store.z1 - wall, SITE.door.x0 - 0.08, store.z1 + wall, 0, 5.2);
  add(SITE.door.x1 + 0.08, store.z1 - wall, store.x1 + wall, store.z1 + wall, 0, 5.2);
  add(store.x0 - wall, store.z0 - wall, store.x0 + 0.06, store.z1 + wall, 0, 5.2);
  add(store.x1 - 0.06, store.z0 - wall, store.x1 + wall, store.z1 + wall, 0, 5.2);
  add(store.x0 - wall, store.z0 - wall, store.x1 + wall, store.z0 + 0.06, 0, 5.2);

  for (const pole of [fixtures.poleCorner, fixtures.poleWest, fixtures.poleFarWest, fixtures.poleNorth]) {
    add(pole.x - 0.16, pole.z - 0.16, pole.x + 0.16, pole.z + 0.16, 0, 4.8);
  }
  add(fixtures.signal.x - 0.2, fixtures.signal.z - 0.2,
    fixtures.signal.x + 0.2, fixtures.signal.z + 0.2, 0, 3.4);
  add(fixtures.railing.x0, fixtures.railing.z - 0.07,
    fixtures.railing.x1, fixtures.railing.z + 0.07, curb.height, 1.15);
  add(fixtures.railingSide.x - 0.07, fixtures.railingSide.z0,
    fixtures.railingSide.x + 0.07, fixtures.railingSide.z1, curb.height, 1.15);

  const rackHalf = (fixtures.bikeRack.count - 1) * fixtures.bikeRack.pitch / 2 + 0.3;
  add(fixtures.bikeRack.x - rackHalf, fixtures.bikeRack.z - 0.24,
    fixtures.bikeRack.x + rackHalf, fixtures.bikeRack.z + 0.24, 0.15, 0.95);
  for (const machine of vending) {
    const x = machine.x + 0.95;
    add(x - 0.59, 0.07, x + 0.59, 0.79, 0.15, 2.02);
  }
  for (let i = 0; i < bins.count; i++) {
    const z = bins.z0 + i * 0.86;
    add(bins.x - 0.33, z - 0.4, bins.x + 0.33, z + 0.4, 0.1, 1.05);
  }
  add(fixtures.sakura.x - 0.34, fixtures.sakura.z - 0.34,
    fixtures.sakura.x + 0.34, fixtures.sakura.z + 0.34, 0, 3.2);
}

function addMapBodies(world, material, colliders, includeFixtures, doorBlockers = [], groundHeight = () => 0) {
  const bodies = [];
  for (const collider of colliders) {
    const y0 = collider.y0 ?? 0;
    const y1 = collider.y1 ?? 3;
    const ground = groundHeight((collider.x0 + collider.x1) / 2);
    const structural = collider.tag === 'tunnelCeiling'
      || collider.tag?.startsWith('neonBoundary')
      || collider.tag === 'neonRampBarrier';
    if ((y0 > ground + 0.85 && !structural && !collider.driveable)
      || (y1 <= ground + 0.12 && !collider.driveable)) continue;
    const body = staticBox(world, material, collider.x0, collider.z0, collider.x1, collider.z1,
      y0, y1, collider.angle || 0);
    if (body) bodies.push(body);
  }
  if (includeFixtures) {
    addSiteFixtures(world, material, bodies);
    for (const collider of doorBlockers) {
      const body = staticBox(world, material, collider.x0, collider.z0, collider.x1, collider.z1,
        collider.y0 ?? 0, collider.y1 ?? 3.34);
      if (!body) continue;
      body.type = Body.KINEMATIC;
      body.mass = 0;
      body.updateMassProperties();
      body.userData = body.userData || {};
      body.userData.storeDoorCollider = collider;
      bodies.push(body);
    }
  }
  return bodies;
}

export function createCarPhysics({
  spawn = CAR_SPAWN,
  blockers = [],
  colliders = [],
  includeFixtures = true,
  doorBlockers = [],
  geometry = CAR_GEOMETRY,
  groundHeight = () => 0,
} = {}) {
  const world = new World({ gravity: new Vec3(0, -9.81, 0), allowSleep: false });
  world.solver.iterations = 24;
  world.solver.tolerance = 1e-7;
  const carMaterial = new Material('car');
  const solid = new Material('streetSolid');
  world.addContactMaterial(new ContactMaterial(carMaterial, solid, {
    friction: 0.42,
    restitution: 0.02,
    contactEquationStiffness: 1e7,
    contactEquationRelaxation: 4,
  }));
  world.defaultContactMaterial.friction = 0.35;
  world.defaultContactMaterial.restitution = 0.02;

  const ground = new Body({
    mass: 0,
    material: solid,
    collisionFilterGroup: 2,
    collisionFilterMask: 1,
  });
  ground.addShape(new Plane());
  ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(ground);

  const storeDoorBlockers = doorBlockers;
  let activeGroundHeight = groundHeight;
  let mapBodies = addMapBodies(world, solid, [...blockers, ...colliders], includeFixtures,
    storeDoorBlockers, activeGroundHeight);

  const chassis = new Body({
    mass: 1380,
    material: carMaterial,
    position: new Vec3(spawn.x, spawn.y, spawn.z),
    linearDamping: 0.025,
    angularDamping: 0.38,
    allowSleep: false,
    collisionFilterGroup: 1,
    collisionFilterMask: 2,
  });
  chassis.addShape(new Box(new Vec3(geometry.width / 2, 0.24, geometry.length / 2)), new Vec3(0, 0.2, 0));

  const vehicle = new RaycastVehicle({
    chassisBody: chassis,
    indexRightAxis: 0,
    indexForwardAxis: 2,
    indexUpAxis: 1,
  });
  for (const [side, z] of [[-1, geometry.frontZ], [1, geometry.frontZ], [-1, geometry.rearZ], [1, geometry.rearZ]]) {
    vehicle.addWheel({
      radius: geometry.wheelRadius,
      directionLocal: new Vec3(0, -1, 0),
      axleLocal: new Vec3(-1, 0, 0),
      chassisConnectionPointLocal: new Vec3(side * geometry.wheelX, -0.02, z),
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
  vehicle.addToWorld(world);

  const forwardWorld = new Vec3();
  const localAngularVelocity = new Vec3();
  const recoveryTorque = new Vec3();
  const downforce = new Vec3();
  const steeringInput = {};
  const wheelGripInput = {};
  const wheelContacts = new Uint8Array(vehicle.wheelInfos.length);
  let accumulator = 0;
  let driftTelemetry = computeDriftTelemetry(chassis);

  function speed() {
    chassis.vectorToWorldFrame(FORWARD, forwardWorld);
    return forwardWorld.dot(chassis.velocity);
  }

  function reset() {
    chassis.position.set(spawn.x, spawn.y, spawn.z);
    chassis.previousPosition.copy(chassis.position);
    chassis.interpolatedPosition.copy(chassis.position);
    chassis.quaternion.setFromEuler(0, spawn.yaw, 0);
    chassis.previousQuaternion.copy(chassis.quaternion);
    chassis.interpolatedQuaternion.copy(chassis.quaternion);
    chassis.velocity.setZero();
    chassis.angularVelocity.setZero();
    chassis.force.setZero();
    chassis.torque.setZero();
    chassis.aabbNeedsUpdate = true;
    accumulator = 0;
    world.contacts.length = 0;
    const groundY = activeGroundHeight(spawn.x);
    for (let i = 0; i < vehicle.wheelInfos.length; i++) {
      const wheel = vehicle.wheelInfos[i];
      wheel.suspensionLength = Math.max(0, Math.min(wheel.suspensionRestLength,
        spawn.y + wheel.chassisConnectionPointLocal.y - groundY - wheel.radius));
      wheel.engineForce = 0;
      wheel.brake = 0;
      wheel.steering = 0;
      wheel.frictionSlip = 4.2;
      wheel.rotation = 0;
      wheel.deltaRotation = 0;
      wheel.raycastResult.reset();
      vehicle.updateWheelTransform(i);
    }
    vehicle.currentVehicleSpeedKmHour = 0;
    driftTelemetry = computeDriftTelemetry(chassis);
    chassis.wakeUp();
  }

  function clearMap() {
    for (const body of mapBodies) world.removeBody(body);
    mapBodies = [];
  }

  function setMap({
    spawn: nextSpawn = CAR_SPAWN,
    colliders = [],
    includeFixtures = true,
    groundHeight: nextGroundHeight = () => 0,
  } = {}, { reset: resetCar = true } = {}) {
    clearMap();
    activeGroundHeight = nextGroundHeight;
    mapBodies = addMapBodies(world, solid, colliders, includeFixtures, storeDoorBlockers, activeGroundHeight);
    spawn = nextSpawn;
    if (resetCar) reset();
  }

  reset();

  function syncMapDoors() {
    let moved = false;
    for (const body of mapBodies) {
      const collider = body.userData?.storeDoorCollider;
      if (!collider) continue;
      const x = (collider.x0 + collider.x1) / 2;
      const y = (collider.y0 + collider.y1) / 2;
      const z = (collider.z0 + collider.z1) / 2;
      if (body.position.x !== x || body.position.y !== y || body.position.z !== z) moved = true;
      body.position.set(x, y, z);
      body.previousPosition.copy(body.position);
      body.aabbNeedsUpdate = true;
    }
    return moved;
  }

  function update(dt, input = idleInput) {
    if (!Number.isFinite(chassis.position.y) || chassis.position.y < -4) {
      reset();
      return;
    }
    syncMapDoors();
    accumulator += Math.min(Math.max(dt, 0), STEP * MAX_STEPS);
    const steps = Math.min(MAX_STEPS, Math.floor((accumulator + 1e-10) / STEP));
    if (!steps) return;

    const throttle = Math.max(-1, Math.min(1, input.throttle || 0));
    const steer = Math.max(-1, Math.min(1, input.steer || 0));
    const handbrake = !!input.handbrake;
    const boost = !!input.boost;
    const forwardSpeed = speed();
    driftTelemetry = computeDriftTelemetry(chassis);
    steeringInput.steer = steer;
    steeringInput.speed = Math.abs(forwardSpeed);
    steeringInput.slipAngle = driftTelemetry.slipAngle;
    steeringInput.yawRate = driftTelemetry.yawRate;
    steeringInput.handbrake = handbrake;
    const steering = computeSteering(steeringInput);
    wheelGripInput.speed = Math.abs(forwardSpeed);
    wheelGripInput.steer = steering;
    wheelGripInput.handbrake = handbrake;
    wheelGripInput.slipping = driftTelemetry.drifting;
    const limitingSlide = throttle >= 0
      && (Math.abs(forwardSpeed) > 1 || Math.abs(chassis.angularVelocity.y) > 0.4);
    wheelGripInput.slipAngle = limitingSlide ? driftTelemetry.rawSlipAngle : 0;
    const grip = computeWheelGrip(wheelGripInput);
    const driftRecovery = limitingSlide ? driftLimitRecovery(driftTelemetry.rawSlipAngle) : 0;
    let engineForce = 0;
    let serviceBrake = throttle === 0 ? 1.2 : 0;

    if (throttle > 0) {
      if (forwardSpeed < -0.7) serviceBrake = 28;
      else if (forwardSpeed < MAX_SPEED) engineForce = -throttle * ENGINE_FORCE * (boost ? 1.42 : 1);
    } else if (throttle < 0) {
      if (forwardSpeed > 0.7) serviceBrake = 32;
      else if (forwardSpeed > -MAX_SPEED * 0.42) engineForce = -throttle * ENGINE_FORCE * 0.68;
    }

    const driftBrake = HANDBRAKE_DRIFT_FORCE * (1 - driftRecovery) + HANDBRAKE_FORCE * driftRecovery;
    const handbrakeForce = handbrake && Math.abs(steering) > 0.15
      && Math.abs(forwardSpeed) > 4 ? driftBrake : HANDBRAKE_FORCE;
    engineForce *= 1 - driftRecovery * 0.65;
    for (let i = 0; i < 2; i++) {
      vehicle.setSteeringValue(steering, i);
      vehicle.wheelInfos[i].frictionSlip = grip.front;
      vehicle.applyEngineForce(0, i);
      vehicle.setBrake(handbrake ? Math.max(7, serviceBrake) : serviceBrake, i);
    }
    for (let i = 2; i < 4; i++) {
      vehicle.wheelInfos[i].frictionSlip = grip.rear;
      vehicle.applyEngineForce(engineForce, i);
      vehicle.setBrake(handbrake ? Math.max(handbrakeForce, serviceBrake) : serviceBrake, i);
    }

    for (let i = 0; i < steps; i++) {
      const currentForwardSpeed = speed();
      const velocity = Math.abs(currentForwardSpeed);
      downforce.set(0, -Math.min(7200, velocity * velocity * 7), 0);
      chassis.applyForce(downforce);
      if (velocity > 2 && vehicle.numWheelsOnGround >= 3) {
        if (driftRecovery > 0) chassis.angularVelocity.y *= 1 - 0.035 * driftRecovery;
        chassis.vectorToLocalFrame(chassis.angularVelocity, localAngularVelocity);
        const headingTarget = Math.max(-0.55, Math.min(0.55, driftTelemetry.slipAngle));
        const steeringYaw = steering * Math.min(velocity / 12, 1) * 0.42;
        const targetYaw = headingTarget * driftRecovery + steeringYaw * (1 - driftRecovery);
        const yawGain = 1200 + driftRecovery * 1600;
        const yawTorque = Math.max(-MAX_RECOVERY_TORQUE, Math.min(MAX_RECOVERY_TORQUE,
          (targetYaw - localAngularVelocity.y) * yawGain - localAngularVelocity.y * 300));
        recoveryTorque.set(
          Math.max(-MAX_ROLL_TORQUE, Math.min(MAX_ROLL_TORQUE, -localAngularVelocity.x * 600)),
          yawTorque,
          Math.max(-MAX_ROLL_TORQUE, Math.min(MAX_ROLL_TORQUE, -localAngularVelocity.z * 600)),
        );
        chassis.vectorToWorldFrame(recoveryTorque, recoveryTorque);
        chassis.applyTorque(recoveryTorque);
      }
      world.step(STEP);
      const horizontalSpeed = Math.hypot(chassis.velocity.x, chassis.velocity.z);
      const limited = computeDriftTelemetry(chassis);
      // Near-stationary rollback makes atan2 report an ambiguous 180-degree slip.
      if (throttle >= 0 && horizontalSpeed > 0.05
        && (horizontalSpeed > 1 || Math.abs(Math.abs(limited.rawSlipAngle) - Math.PI) > 0.2)) {
        const excess = Math.abs(limited.rawSlipAngle) - DRIFT_MAX_ANGLE;
        if (excess > 0) {
          yawCorrection.setFromAxisAngle(UP, Math.sign(limited.rawSlipAngle) * excess);
          chassis.quaternion.mult(yawCorrection, chassis.quaternion);
          chassis.angularVelocity.y *= 0.90;
        }
      }
      accumulator -= STEP;
    }
    // Cannon clears isInContact while refreshing render transforms. Preserve
    // the post-step raycast contacts for drift effects and contact consumers.
    for (let i = 0; i < vehicle.wheelInfos.length; i++) {
      wheelContacts[i] = vehicle.wheelInfos[i].isInContact ? 1 : 0;
    }
    for (let i = 0; i < vehicle.wheelInfos.length; i++) vehicle.updateWheelTransform(i);
    for (let i = 0; i < vehicle.wheelInfos.length; i++) {
      vehicle.wheelInfos[i].isInContact = wheelContacts[i] === 1;
    }
    vehicle.currentVehicleSpeedKmHour = speed() * 3.6;
    driftTelemetry = computeDriftTelemetry(chassis);
  }

  return {
    world,
    chassis,
    vehicle,
    reset,
    setMap,
    clearMap,
    syncMapDoors,
    update,
    get speedKmh() { return vehicle.currentVehicleSpeedKmHour; },
    get forwardSpeed() { return speed(); },
    get driftTelemetry() { return driftTelemetry; },
    get drifting() { return driftTelemetry.drifting; },
  };
}

const idleInput = { throttle: 0, steer: 0, handbrake: false, boost: false };
