import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { RaycastResult, Vec3 } from 'cannon-es';
import { SITE } from '../site.js';
import { CHASE_FOV, HOOD_FOV, chasePose, driftLeadOffset } from './car-camera.js';

const REACH = SITE.car.reach;
const CAMERA_MODES = ['chase', 'hood', 'orbit'];
const MOVEMENT_KEYS = new Set([
  'w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'shift',
]);
const GLOBAL_KEYS = new Set(['p', 'o']);

export function createCarRide({
  car, physics, walk, camera, controls, avatar,
  swingRide, snackInteraction, onChange, onDriveStart = () => {},
}) {
  let driving = false;
  let transitionLocked = false;
  let exitAllowed = true;
  let near = false;
  let doorWakeTime = 0;
  let cameraMode = 'chase';
  let chaseYaw = null;
  let walkingFov = camera.fov;
  const doors = {
    left: { amount: 0, target: 0 },
    right: { amount: 0, target: 0 },
  };
  const keys = new Set();
  const blocker = { x0: 0, x1: 0, z0: 0, z1: 0, y0: 0, y1: 1.5, tag: 'vehicle' };
  const doorBlockers = {
    left: { x0: 0, x1: 0, z0: 0, z1: 0, y0: 0, y1: 0, tag: 'vehicleDoor' },
    right: { x0: 0, x1: 0, z0: 0, z1: 0, y0: 0, y1: 0, tag: 'vehicleDoor' },
  };
  const doorBounds = new Box3();
  const dynamicBlockers = car.userData.doors
    ? [blocker, doorBlockers.left, doorBlockers.right]
    : [blocker];
  const visualOffset = car.userData.modelOffset.clone();
  visualOffset.y -= physics.chassis.position.y;
  const quaternion = new Quaternion();
  const inverseQuaternion = new Quaternion();
  const inverseMatrix = new Matrix4();
  const desiredCamera = new Vector3();
  const desiredTarget = new Vector3();
  const cameraPrevious = new Vector3();
  const cameraGoal = new Vector3();
  const cameraBackward = new Vector3();
  const cameraForward = new Vector3();
  const travelDirection = new Vector3();
  const smoothedTarget = new Vector3();
  const localPoint = new Vector3();
  const corners = Array.from({ length: 4 }, () => new Vector3());
  const cameraRay = new RaycastResult();
  const cameraRayFrom = new Vec3();
  const cameraRayTo = new Vec3();
  const relativePoint = new Vector3();

  walk.setDynamicBlockers?.(dynamicBlockers);

  function notify() {
    onChange?.({ driving, near, cameraMode });
  }

  function setTransitionLock(on) {
    transitionLocked = !!on;
    if (transitionLocked) keys.clear();
  }

  function setExitAllowed(on) {
    exitAllowed = !!on;
  }

  function setHeadlights(on) {
    if (!car.userData.headlights) return;
    for (const light of car.userData.headlights.children) {
      if (light.isLight) light.intensity = on ? light.userData.driveIntensity || 0 : 0;
    }
  }

  function updateBlocker() {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let i = 0;
    for (const x of [-1.16, 1.16]) {
      for (const z of [-2.32, 2.32]) {
        corners[i++].set(x, 0, z).applyQuaternion(quaternion).add(physics.chassis.position);
        minX = Math.min(minX, corners[i - 1].x);
        maxX = Math.max(maxX, corners[i - 1].x);
        minZ = Math.min(minZ, corners[i - 1].z);
        maxZ = Math.max(maxZ, corners[i - 1].z);
      }
    }
    blocker.x0 = minX;
    blocker.x1 = maxX;
    blocker.z0 = minZ;
    blocker.z1 = maxZ;
  }

  function updateDoorBlockers() {
    if (!car.userData.doors) return;
    for (const side of ['left', 'right']) {
      const door = car.userData.doors[side];
      const collider = doorBlockers[side];
      if (!door) continue;
      doorBounds.setFromObject(door);
      collider.x0 = doorBounds.min.x;
      collider.x1 = doorBounds.max.x;
      collider.y0 = doorBounds.min.y;
      collider.y1 = doorBounds.max.y;
      collider.z0 = doorBounds.min.z;
      collider.z1 = doorBounds.max.z;
    }
  }

  function syncCar() {
    quaternion.set(
      physics.chassis.quaternion.x, physics.chassis.quaternion.y,
      physics.chassis.quaternion.z, physics.chassis.quaternion.w,
    );
    car.quaternion.copy(quaternion);
    car.position.copy(visualOffset).applyQuaternion(quaternion);
    car.position.x += physics.chassis.position.x;
    car.position.y += physics.chassis.position.y;
    car.position.z += physics.chassis.position.z;
    car.updateMatrixWorld(true);

    inverseQuaternion.copy(quaternion).invert();
    inverseMatrix.copy(car.matrixWorld).invert();
    for (let i = 0; i < car.userData.wheels.length; i++) {
      const wheel = car.userData.wheels[i];
      const transform = physics.vehicle.getWheelTransformWorld(i);
      wheel.position.set(transform.position.x, transform.position.y, transform.position.z);
      wheel.position.applyMatrix4(inverseMatrix);
      wheel.quaternion.set(
        transform.quaternion.x, transform.quaternion.y,
        transform.quaternion.z, transform.quaternion.w,
      ).premultiply(inverseQuaternion);
    }
    setHeadlights(driving);
    updateBlocker();
    updateDoorBlockers();
  }

  function applyFov(target, dt) {
    const blend = dt > 0 ? 1 - Math.exp(-dt * 4) : 1;
    const next = camera.fov + (target - camera.fov) * blend;
    if (Math.abs(next - camera.fov) > 0.002) {
      camera.fov = next;
      camera.updateProjectionMatrix();
    }
  }

  function sweepCameraMove(from, to) {
    cameraRay.reset();
    cameraRayFrom.set(from.x, from.y, from.z);
    cameraRayTo.set(to.x, to.y, to.z);
    const collisionResponse = physics.chassis.collisionResponse;
    physics.chassis.collisionResponse = false;
    physics.world.rayTest(cameraRayFrom, cameraRayTo, cameraRay);
    physics.chassis.collisionResponse = collisionResponse;
    if (!cameraRay.body) return;
    const hit = cameraRay.hitPointWorld;
    const normal = cameraRay.hitNormalWorld;
    to.set(hit.x + normal.x * 0.22, hit.y + normal.y * 0.22, hit.z + normal.z * 0.22);
  }

  function updateCamera(dt) {
    if (cameraMode === 'orbit') {
      desiredTarget.copy(car.position);
      desiredTarget.y += 0.78;
      controls.target.lerp(desiredTarget, 1 - Math.exp(-dt * 8));
      controls.enabled = true;
      cameraPrevious.copy(camera.position);
      controls.update();
      sweepCameraMove(cameraPrevious, camera.position);
      applyFov(walkingFov, dt);
      return;
    }

    controls.enabled = false;
    if (cameraMode === 'hood') {
      localPoint.set(0, 1.16, 1.35).applyQuaternion(quaternion).add(car.position);
      camera.position.copy(localPoint);
      localPoint.set(0, 1.02, 9).applyQuaternion(quaternion).add(car.position);
      camera.lookAt(localPoint);
      applyFov(HOOD_FOV, dt);
      return;
    }

    const pose = chasePose(physics.speedKmh, {
      boost: keys.has('shift'),
      drifting: physics.drifting,
      slipAngle: physics.driftTelemetry?.slipAngle || 0,
    });
    cameraBackward.set(0, 0, -1).applyQuaternion(quaternion);
    cameraForward.set(0, 0, 1).applyQuaternion(quaternion);
    const velocity = physics.chassis.velocity;
    const travelSpeed = Math.hypot(velocity.x, velocity.z);
    if (pose.driftBlend > 0 && travelSpeed > 0.5) {
      travelDirection.set(-velocity.x / travelSpeed, 0, -velocity.z / travelSpeed);
      cameraBackward.lerp(travelDirection, pose.driftBlend).normalize();
    }
    const targetYaw = Math.atan2(cameraBackward.x, cameraBackward.z);
    if (chaseYaw === null) chaseYaw = targetYaw;
    else {
      const delta = Math.atan2(Math.sin(targetYaw - chaseYaw), Math.cos(targetYaw - chaseYaw));
      chaseYaw += delta * (1 - Math.exp(-dt * 2.5));
    }
    cameraBackward.set(Math.sin(chaseYaw), 0, Math.cos(chaseYaw));
    cameraForward.copy(cameraBackward).negate();
    desiredCamera.copy(car.position).addScaledVector(cameraBackward, pose.distance);
    desiredCamera.y += pose.height;
    desiredTarget.copy(car.position).addScaledVector(cameraForward, pose.lookAhead);
    desiredTarget.y += 0.78;
    if (pose.driftLead > 0) {
      const lead = driftLeadOffset(physics.chassis.velocity, pose.driftLead, 0.20);
      desiredTarget.x += lead.x;
      desiredTarget.z += lead.z;
    }
    cameraRay.reset();
    cameraRayFrom.set(desiredTarget.x, desiredTarget.y, desiredTarget.z);
    cameraRayTo.set(desiredCamera.x, desiredCamera.y, desiredCamera.z);
    const collisionResponse = physics.chassis.collisionResponse;
    physics.chassis.collisionResponse = false;
    physics.world.rayTest(cameraRayFrom, cameraRayTo, cameraRay);
    physics.chassis.collisionResponse = collisionResponse;
    if (cameraRay.body) {
      const hit = cameraRay.hitPointWorld;
      const normal = cameraRay.hitNormalWorld;
      desiredCamera.set(hit.x + normal.x * 0.22, hit.y + normal.y * 0.22, hit.z + normal.z * 0.22);
    }
    const blend = 1 - Math.exp(-dt * (physics.drifting ? 10 : 6));
    cameraGoal.copy(camera.position).lerp(desiredCamera, blend);
    sweepCameraMove(camera.position, cameraGoal);
    camera.position.copy(cameraGoal);
    smoothedTarget.lerp(desiredTarget, blend);
    camera.lookAt(smoothedTarget);
    applyFov(pose.fov, dt);
  }

  function toggleDoor(side = 'left') {
    const door = doors[side];
    if (!door || transitionLocked || (!driving && !near)) return false;
    if (driving && Math.abs(physics.speedKmh) > 5) return false;
    door.target = door.target > 0.5 ? 0 : 1;
    return true;
  }

  function closeAllDoors() {
    for (const side of ['left', 'right']) {
      doors[side].amount = 0;
      doors[side].target = 0;
      car.userData.setDoorOpen?.(side, 0);
    }
    car.updateMatrixWorld(true);
    updateDoorBlockers();
  }

  function mount() {
    if (transitionLocked || driving || !near || !walk.hasAvatar || !avatar()) return false;
    const av = avatar();
    driving = true;
    near = false;
    keys.clear();
    cameraMode = 'chase';
    localPoint.set(0, 0, -1).applyQuaternion(quaternion);
    chaseYaw = Math.atan2(localPoint.x, localPoint.z);
    snackInteraction?.cancel();
    onDriveStart();
    walk.enable(false);
    av.show(false);
    controls.enablePan = false;
    controls.enabled = false;
    closeAllDoors();
    setHeadlights(true);
    walkingFov = camera.fov;
    camera.fov = CHASE_FOV;
    camera.updateProjectionMatrix();
    updateCamera(10);
    notify();
    return true;
  }

  function exit() {
    if (transitionLocked || !driving || !exitAllowed) return false;
    let exitPoint = null;
    for (const [lx, , lz] of [
      [1.9, 0, 0], [-1.9, 0, 0], [0, 0, 1.9], [0, 0, -1.9],
      [1.35, 0, 1.35], [-1.35, 0, -1.35], [1.35, 0, -1.35], [-1.35, 0, 1.35],
    ]) {
      localPoint.set(lx, 0, lz).applyQuaternion(quaternion);
      const x = physics.chassis.position.x + localPoint.x;
      const z = physics.chassis.position.z + localPoint.z;
      // The base bound stops at x=46 while the road tunnel continues to 96. A car
      // stopped inside it offered exit points the walker cannot legally occupy;
      // the first WASD press then clamped them metres backwards.
      if (x < SITE.bounds.x0 || x > SITE.bounds.x1 || z < SITE.bounds.z0 || z > SITE.bounds.z1) continue;
      const y = walk.terrainY?.(x, z) ?? 0;
      if (walk.canTravelTo?.(physics.chassis.position.x, physics.chassis.position.z, x, z, y, ['vehicle', 'vehicleDoor']) ?? true) {
        exitPoint = { x, y, z, dx: localPoint.x, dz: localPoint.z };
        break;
      }
    }
    if (!exitPoint) return false;

    driving = false;
    near = false;
    closeAllDoors();
    keys.clear();
    physics.chassis.velocity.setZero();
    physics.chassis.angularVelocity.setZero();
    setHeadlights(false);
    camera.fov = walkingFov;
    camera.updateProjectionMatrix();
    controls.enablePan = true;
    walk.enable(true);
    // walk.enable applies the current view; don't force her visible when the
    // player is in first person, or the camera ends up inside her head.
    avatar()?.show(walk.view !== 'first');
    walk.teleport(exitPoint.x, exitPoint.z, exitPoint.y);
    walk.look(-exitPoint.dx, -exitPoint.dz);
    controls.enabled = false;
    notify();
    return true;
  }

  function cycleCamera() {
    if (transitionLocked) return;
    cameraMode = CAMERA_MODES[(CAMERA_MODES.indexOf(cameraMode) + 1) % CAMERA_MODES.length];
    controls.enabled = cameraMode === 'orbit';
    if (cameraMode === 'orbit') {
      controls.target.copy(car.position);
      controls.target.y += 0.78;
      applyFov(walkingFov, 10);
    } else {
      updateCamera(10);
    }
    notify();
  }

  function update(dt) {
    for (const side of ['left', 'right']) {
      const door = doors[side];
      if (door.amount === door.target) continue;
      door.amount += (door.target - door.amount) * (1 - Math.exp(-dt * 9));
      if (Math.abs(door.target - door.amount) < 0.001) door.amount = door.target;
      car.userData.setDoorOpen?.(side, door.amount);
    }
    if (transitionLocked) {
      syncCar();
      return;
    }

    const throttle = driving
      ? Number(keys.has('w') || keys.has('arrowup')) - Number(keys.has('s') || keys.has('arrowdown'))
      : 0;
    const steer = driving
      ? Number(keys.has('a') || keys.has('arrowleft')) - Number(keys.has('d') || keys.has('arrowright'))
      : 0;
    if (driving) {
      doorWakeTime = 0;
      physics.update(dt, {
        throttle,
        steer,
        handbrake: keys.has(' '),
        boost: keys.has('shift'),
      });
    } else {
      if (physics.syncMapDoors()) doorWakeTime = 0.6;
      if (doorWakeTime > 0) {
        doorWakeTime = Math.max(0, doorWakeTime - dt);
        physics.update(dt, { throttle: 0, steer: 0, handbrake: false, boost: false });
      }
    }
    syncCar();

    if (driving) {
      updateCamera(dt);
      return;
    }

    const body = walk.getBodyState();
    relativePoint.set(
      body.x - physics.chassis.position.x,
      body.y - physics.chassis.position.y,
      body.z - physics.chassis.position.z,
    ).applyQuaternion(inverseQuaternion);
    const leftSide = relativePoint.x > 0.25 && Math.abs(relativePoint.z) < 2.9;
    const next = walk.walking && walk.hasAvatar && !!avatar()
      && !swingRide?.riding && !snackInteraction?.state
      && Math.abs(body.y) < 1.2
      && Math.hypot(body.x - physics.chassis.position.x, body.z - physics.chassis.position.z) <= REACH
      && leftSide;
    if (next !== near) {
      near = next;
      notify();
    }
  }

  function handleKey(event) {
    const k = event.key.toLowerCase();
    if (driving) {
      if (transitionLocked) {
        event.preventDefault();
        return true;
      }
      if (GLOBAL_KEYS.has(k) || /^[0-9]$/.test(k)) return false;
      if ((k === 'f' || k === 'escape') && !event.repeat) exit();
      else if (k === 'c' && !event.repeat) cycleCamera();
      else if (k === 'e' && !event.repeat) toggleDoor('left');
      else if (k === 'q' && !event.repeat) toggleDoor('right');
      else if (k === 'r' && !event.repeat) {
        keys.clear();
        physics.reset();
        syncCar();
        updateCamera(10);
      } else if (MOVEMENT_KEYS.has(k)) {
        keys.add(k);
      }
      event.preventDefault();
      return true;
    }
    if (k === 'e' && !event.repeat && near) {
      event.preventDefault();
      toggleDoor('left');
      return true;
    }
    if (k === 'q' && !event.repeat && near) {
      event.preventDefault();
      toggleDoor('right');
      return true;
    }
    if (k === 'f' && !event.repeat && near) {
      event.preventDefault();
      mount();
      return true;
    }
    return false;
  }

  function handleKeyUp(event) {
    keys.delete(event.key.toLowerCase());
    return driving;
  }

  return {
    update,
    handleKey,
    handleKeyUp,
    setMode(on) {
      if (transitionLocked) return false;
      if (driving) {
        if (!exit()) return false;
        if (!on) walk.enable(false);
        return true;
      }
      walk.enable(on);
      return true;
    },
    toggle() { return transitionLocked ? false : driving ? exit() : mount(); },
    exit,
    toggleDoor,
    closeAllDoors,
    cycleCamera,
    setTransitionLock,
    setExitAllowed,
    get driving() { return driving; },
    get exitAllowed() { return exitAllowed; },
    get transitionLocked() { return transitionLocked; },
    get near() { return near; },
    get cameraMode() { return cameraMode; },
    get speedKmh() { return physics.speedKmh; },
    get routeHint() {
      if (!driving) return '';
      const { x, z } = physics.chassis.position;
      const { bounds, roads } = SITE.neon;
      if (x < bounds.x0 || x > bounds.x1 || z < bounds.z0 || z > bounds.z1) return '';
      const main = roads.find((road) => road.name === 'main');
      const nearEntry = x <= SITE.neon.ramp.x1 + 28 && z >= main.z0 - 3 && z <= main.z1 + 3;
      if (!nearEntry) return '单向环道 · 沿箭头行驶';
      const q = physics.chassis.quaternion;
      const forwardX = 2 * (q.x * q.z + q.w * q.y);
      if (forwardX < 0) return '返回隧道 · 直行穿过黑隧道';
      if (forwardX > 0) return '直行继续环道 · 掉头返回隧道';
      return '单向环道 · 沿箭头行驶';
    },
    get throttle() {
      return Number(keys.has('w') || keys.has('arrowup')) - Number(keys.has('s') || keys.has('arrowdown'));
    },
    get handbrake() { return keys.has(' '); },
    get boosting() { return keys.has('shift'); },
    get reverse() { return physics.forwardSpeed < -0.2; },
    get prompt() {
      if (driving) {
        if (!exitAllowed) return '新地图驾驶中 · F/Esc 暂不可步行下车';
        return `驾驶 ${Math.abs(physics.speedKmh).toFixed(0)} km/h · WASD / 方向键 · Space 手刹 · Shift 加速 · C 相机 · E 左门 · Q 右门 · R 复位 · F / Esc 下车`;
      }
      return near ? '<kbd>F</kbd> 驾驶车辆 · <kbd>E</kbd> 左蝴蝶门 · <kbd>Q</kbd> 右蝴蝶门 · WASD 移动' : '';
    },
  };
}
