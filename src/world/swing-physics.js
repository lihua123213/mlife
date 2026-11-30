import { Body, Box, ContactMaterial, Cylinder, Material, Plane, PointToPointConstraint, Sphere, Vec3, World } from 'cannon-es';

const STEP = 1 / 120;
const MAX_STEPS = 8;
const PLAYER_RADIUS = 0.32;
const PLAYER_CENTER = 0.9;
const CHAIN_MASS = 0.35;
const SEAT_LEVEL_TORQUE = 45;
const SEAT_YAW_TORQUE = 2;
const SEAT_JOINT_DAMPING = 1;
export const SWING_CHAIN_Z = 0.2;

export function createSwingPhysics({ x, z, y, height, seatHeight, width, depth }) {
  const world = new World({ gravity: new Vec3(0, -9.81, 0), allowSleep: false });
  // The long chain bodies need extra solver iterations during capsule contact.
  world.solver.iterations = 1000;
  world.solver.tolerance = 1e-8;
  const wood = new Material('swingWood');
  const solid = new Material('gardenSolid');
  world.addContactMaterial(new ContactMaterial(wood, solid, { friction: 0.35, restitution: 0.02 }));
  const floor = new Body({ mass: 0, material: solid, collisionFilterGroup: 2, collisionFilterMask: 1 });
  floor.addShape(new Plane());
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  floor.position.set(x, y, z);
  world.addBody(floor);

  const length = height - seatHeight;
  const seat = new Body({
    mass: 5.5, material: wood, position: new Vec3(x, y + seatHeight, z + SWING_CHAIN_Z),
    linearDamping: 0.45, angularDamping: 0.18, allowSleep: false,
    collisionFilterGroup: 1, collisionFilterMask: 2 | 4,
    sleepSpeedLimit: 0.025, sleepTimeLimit: 1.5,
  });
  seat.addShape(new Box(new Vec3(0.43, 0.042, 0.205)), new Vec3(0, 0, -SWING_CHAIN_Z));
  world.addBody(seat);

  const chains = [];
  for (const sx of [-0.35, 0.35]) {
    const top = new Body({ mass: 0, position: new Vec3(x + sx, y + height, z + SWING_CHAIN_Z), collisionFilterGroup: 0 });
    const link = new Body({
      mass: CHAIN_MASS, position: new Vec3(x + sx, y + height - length / 2, z + SWING_CHAIN_Z),
      linearDamping: 0.3, angularDamping: 0.12, allowSleep: false,
      collisionFilterGroup: 0, collisionFilterMask: 0,
    });
    link.addShape(new Box(new Vec3(0.018, length / 2, 0.018)));
    world.addBody(top);
    world.addBody(link);
    world.addConstraint(new PointToPointConstraint(top, new Vec3(), link, new Vec3(0, length / 2, 0), 1e5));
    world.addConstraint(new PointToPointConstraint(link, new Vec3(0, -length / 2, 0), seat, new Vec3(sx, 0, 0), 1e5));
    chains.push({ top, link, sx });
  }

  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const legHeight = height - 0.035;
      const legLength = Math.hypot(legHeight, depth / 2);
      const leg = new Body({ mass: 0, material: solid, collisionFilterGroup: 2, collisionFilterMask: 1 });
      leg.addShape(new Box(new Vec3(0.055, legLength / 2, 0.055)));
      leg.position.set(x + side * (width / 2 + 0.07), y + legHeight / 2, z + end * depth / 4);
      leg.quaternion.setFromEuler(-end * Math.atan2(depth / 2, legHeight), 0, 0);
      world.addBody(leg);
    }
  }

  // Finite horizontal mass lets contacts yield; the locked Y leaves floors with the walking controller.
  const player = new Body({
    // Effective horizontal mass, kept near the seat's mass for solver conditioning.
    mass: 20, fixedRotation: true, allowSleep: false, linearDamping: 0,
    linearFactor: new Vec3(1, 0, 1),
    material: solid, collisionFilterGroup: 4, collisionFilterMask: 0,
  });
  player.addShape(new Cylinder(PLAYER_RADIUS, PLAYER_RADIUS, 1.16, 12));
  player.addShape(new Sphere(PLAYER_RADIUS), new Vec3(0, -0.58, 0));
  player.addShape(new Sphere(PLAYER_RADIUS), new Vec3(0, 0.58, 0));
  player.position.set(0, -100, 0);
  world.addBody(player);

  const target = new Vec3();
  const drive = new Vec3();
  const anchor = new Vec3();
  const seatCenter = new Vec3();
  const seatCenterOffset = new Vec3(0, 0, -SWING_CHAIN_Z);
  const windForce = new Vec3();
  const seatUp = new Vec3();
  const worldUp = new Vec3(0, 1, 0);
  const jointTorque = new Vec3();
  seat.pointToWorldFrame(seatCenterOffset, seatCenter);
  let accumulator = 0;
  let active = false;
  let awaitingSeparation = false;
  let contactCount = 0;
  const correction = { x: 0, z: 0 };

  return {
    world, seat, seatCenter, player, length, chains, groundY: y, restZ: z,
    get contactCount() { return contactCount; },
    anchorError() {
      let error = 0;
      for (const { top, link, sx } of chains) {
        seat.pointToWorldFrame(new Vec3(sx, 0, 0), anchor);
        error = Math.max(error, anchor.distanceTo(link.pointToWorldFrame(new Vec3(0, -length / 2, 0))));
        link.pointToWorldFrame(new Vec3(0, length / 2, 0), anchor);
        error = Math.max(error, anchor.distanceTo(top.position));
      }
      return error;
    },
    pump() {
      const offset = seatCenter.z - z;
      const angle = Math.atan2(offset, length);
      const speed = seat.velocity.z;
      const potential = 2 * 9.81 * length * (1 - Math.cos(angle));
      const energy = speed * speed + potential;
      const maxEnergy = 0.95 ** 2;
      if (energy >= maxEnergy) return 0;
      const direction = Math.abs(speed) > 0.06
        ? Math.sign(speed)
        : Math.abs(offset) > 0.03 ? -Math.sign(offset) : 1;
      const speedLimit = Math.sqrt(maxEnergy - potential);
      const delta = Math.min(0.42, Math.max(0,
        direction > 0 ? speedLimit - speed : speed + speedLimit));
      seat.applyImpulse(new Vec3(0, 0, seat.mass * delta * direction));
      seat.wakeUp();
      return delta;
    },
    update(dt, body, wind = 0) {
      accumulator += Math.min(Math.max(dt, 0), STEP * MAX_STEPS);
      const steps = Math.min(MAX_STEPS, Math.floor((accumulator + 1e-10) / STEP));
      correction.x = correction.z = 0;
      drive.setZero();
      if (body.active) {
        target.set(body.x, body.y + PLAYER_CENTER, body.z);
        const teleported = !active || body.teleported || target.distanceTo(player.position) > 2.5;
        if (teleported) {
          player.position.copy(target);
          player.velocity.setZero();
          awaitingSeparation = true;
        } else if (steps) {
          target.vsub(player.position, drive);
          drive.scale(1 / (steps * STEP), drive);
          drive.y = 0;
        }
        // A spawn inside the returning seat must separate before contact can impart an impulse.
        if (awaitingSeparation) {
          seat.updateAABB();
          const { lowerBound: low, upperBound: high } = seat.aabb;
          const dx = Math.max(low.x - target.x, 0, target.x - high.x);
          const dz = Math.max(low.z - target.z, 0, target.z - high.z);
          awaitingSeparation = high.y > body.y && low.y < body.y + PLAYER_CENTER * 2
            && dx * dx + dz * dz < (PLAYER_RADIUS + 0.015) ** 2;
        }
        player.collisionFilterMask = awaitingSeparation ? 0 : 1;
        player.position.y = target.y;
        player.aabbNeedsUpdate = true;
      } else {
        player.collisionFilterMask = 0;
        player.velocity.setZero();
      }
      active = body.active;
      for (let i = 0; i < steps; i++) {
        // Reapply intent, not positional error, so contact responses survive across substeps.
        if (active) player.velocity.copy(drive);
        if (wind > 0.01) {
          windForce.set(0, 0, wind * (0.65 + 0.45 * Math.sin(world.time * 0.81) + 0.25 * Math.sin(world.time * 1.73)));
          seat.applyForce(windForce);
          seat.wakeUp();
        }
        seat.quaternion.vmult(worldUp, seatUp);
        seatUp.cross(worldUp, jointTorque);
        jointTorque.scale(SEAT_LEVEL_TORQUE, jointTorque);
        const yaw = 2 * Math.atan2(seat.quaternion.y, seat.quaternion.w);
        jointTorque.y -= Math.atan2(Math.sin(yaw), Math.cos(yaw)) * SEAT_YAW_TORQUE;
        jointTorque.x -= seat.angularVelocity.x * SEAT_JOINT_DAMPING;
        jointTorque.y -= seat.angularVelocity.y * SEAT_JOINT_DAMPING;
        jointTorque.z -= seat.angularVelocity.z * SEAT_JOINT_DAMPING;
        seat.torque.vadd(jointTorque, seat.torque);
        world.step(STEP);
        accumulator -= STEP;
        for (const contact of world.contacts) {
          if (!((contact.bi === player && contact.bj === seat) || (contact.bi === seat && contact.bj === player))) continue;
          contactCount++;
        }
      }
      if (steps) seat.pointToWorldFrame(seatCenterOffset, seatCenter);
      if (active && steps) {
        // Include all substeps, even when contact ended before the last one.
        correction.x = player.position.x - target.x;
        correction.z = player.position.z - target.z;
      }
      return correction;
    },
  };
}
