import { Vec3 as CannonVec3 } from 'cannon-es';
import { CylinderGeometry, Group, Mesh, Quaternion, TorusGeometry, Vector3 } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeList } from '../core/geo.js';
import { createSwingMaterials } from './swing-materials.js';
import { createSwingPhysics, SWING_CHAIN_Z } from './swing-physics.js';

function rod(a, b, radius, segments = 16) {
  const start = new Vector3(...a);
  const end = new Vector3(...b);
  const delta = end.clone().sub(start);
  const geometry = new CylinderGeometry(radius, radius, delta.length(), segments);
  geometry.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), delta.normalize()));
  geometry.translate(...start.add(end).multiplyScalar(0.5).toArray());
  return geometry;
}

function rounded(w, h, d, r, x, y, z) {
  const geometry = new RoundedBoxGeometry(w, h, d, 3, r);
  geometry.translate(x, y, z);
  return geometry;
}

function ring(radius, tube, x, y, z, rotateY = 0, stretch = 1) {
  const geometry = new TorusGeometry(radius, tube, 8, 16);
  geometry.scale(1, stretch, 1);
  geometry.rotateY(rotateY);
  geometry.translate(x, y, z);
  return geometry;
}

function batch(group, list, material, name, cast = true) {
  if (!list.length) return;
  const mesh = new Mesh(mergeList(list), material);
  mesh.name = name;
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  group.add(mesh);
}

export function buildSwingAssembly(config, materials) {
  const { x, z, y, width, depth, height, seatHeight } = config;
  const frame = new Group();
  frame.name = 'swingFrame';
  const seat = new Group();
  seat.name = 'swingSuspension';
  const paint = [];
  const hardware = [];
  const rubber = [];
  const movingMetal = [];
  const planks = [];
  const blockers = [];
  const suspension = [];
  const chains = [];
  const attachments = [];
  const length = height - seatHeight;
  const legX = width / 2 + 0.07;
  const beamX = legX + 0.08;
  paint.push(rod([-beamX, height + 0.04, 0], [beamX, height + 0.04, 0], 0.068, 24));

  for (const side of [-1, 1]) {
    const px = side * legX;
    for (const end of [-1, 1]) {
      const footZ = end * depth / 2;
      paint.push(rod([px, 0.035, footZ], [px, height + 0.035, 0], 0.052, 20));
      hardware.push(rounded(0.20, 0.018, 0.23, 0.006, px, 0.02, footZ));
      rubber.push(rounded(0.21, 0.015, 0.24, 0.007, px, 0.0075, footZ));
      for (const dx of [-0.066, 0.066]) {
        for (const dz of [-0.075, 0.075]) {
          hardware.push(rod([px + dx, 0.027, footZ + dz], [px + dx, 0.042, footZ + dz], 0.012, 6));
          hardware.push(rod([px + dx, 0.028, footZ + dz], [px + dx, 0.033, footZ + dz], 0.018, 16));
        }
      }
      const bands = [];
      for (const [low, high] of [[0, 0.6], [0.6, 1.2], [1.2, 1.8]]) {
        const center = (low + high) / 2;
        const legZ = footZ * (1 - center / height);
        const halfZ = Math.abs(footZ) * (high - low) / (2 * height) + 0.058;
        bands.push({ z0: z + legZ - halfZ, z1: z + legZ + halfZ, y0: y + low, y1: y + high });
      }
      blockers.push({
        x0: x + px - 0.06, x1: x + px + 0.06,
        z0: z - depth / 2 - 0.07, z1: z + depth / 2 + 0.07,
        y0: y, y1: y + 1.8, tag: 'swingLeg', bands,
      });
    }
    const braceHeight = 0.88;
    const braceZ = depth / 2 * (1 - braceHeight / height);
    paint.push(rod([px, braceHeight, -braceZ], [px, braceHeight, braceZ], 0.025, 12));
    for (const zz of [-braceZ, braceZ]) {
      hardware.push(rod([px - 0.06, braceHeight, zz], [px + 0.06, braceHeight, zz], 0.011, 6));
    }
    hardware.push(rod([px - 0.082, height - 0.025, 0], [px + 0.082, height - 0.025, 0], 0.024, 6));
    const endcap = new CylinderGeometry(0.064, 0.064, 0.013, 24);
    endcap.rotateZ(Math.PI / 2);
    endcap.translate(side * beamX, height + 0.04, 0);
    rubber.push(endcap);
  }

  for (const sx of [-0.35, 0.35]) {
    hardware.push(rounded(0.055, 0.11, 0.18, 0.006, sx, height + 0.015, SWING_CHAIN_Z / 2));
    hardware.push(ring(0.03, 0.007, sx, height - 0.018, SWING_CHAIN_Z, Math.PI / 2));
    hardware.push(rod([sx - 0.043, height, SWING_CHAIN_Z], [sx + 0.043, height, SWING_CHAIN_Z], 0.011, 16));
    suspension.push(new Vector3(sx, 0, SWING_CHAIN_Z));
    const chainMetal = [];
    const bracketMetal = [];
    const count = 59;
    const chainBottom = 0.06;
    const pitch = (length - 0.09) / (count - 1);
    for (let i = 0; i < count; i++) {
      chainMetal.push(ring(0.014, 0.0038, 0, chainBottom + i * pitch, 0, i % 2 ? Math.PI / 2 : 0, 1.52));
    }
    bracketMetal.push(ring(0.023, 0.0055, 0, 0.037, 0, Math.PI / 2));
    bracketMetal.push(rod([0, -0.055, 0], [0, 0.035, 0], 0.009, 12));
    bracketMetal.push(rounded(0.047, 0.019, 0.40, 0.005, 0, -0.052, 0));
    for (const zz of [-0.139, 0.139]) {
      bracketMetal.push(rod([0, 0.026, zz], [0, 0.038, zz], 0.009, 6));
      bracketMetal.push(rod([0, 0.029, zz], [0, 0.033, zz], 0.014, 16));
    }
    const group = new Group();
    group.name = sx < 0 ? 'swingLeftChain' : 'swingRightChain';
    batch(group, chainMetal, materials.metal, `${group.name}Links`);
    chains.push(group);
    const attachment = new Group();
    attachment.name = sx < 0 ? 'swingLeftSeatBracket' : 'swingRightSeatBracket';
    attachment.position.set(sx, 0, 0);
    batch(attachment, bracketMetal, materials.metal, `${attachment.name}Hardware`);
    seat.add(attachment);
    attachments.push(attachment);
  }
  movingMetal.push(rounded(0.78, 0.035, 0.055, 0.008, 0, -0.052, SWING_CHAIN_Z - 0.03));

  for (let i = 0; i < 3; i++) {
    const dz = (i - 1) * 0.136;
    const g = new RoundedBoxGeometry(0.86, 0.068, 0.127, 4, 0.012);
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const uv = g.attributes.uv;
    for (let v = 0; v < p.count; v++) {
      const px = p.getX(v);
      const py = p.getY(v);
      const pz = p.getZ(v);
      if (Math.abs(n.getX(v)) > 0.72) {
        uv.setXY(v, 0.77 + (pz / 0.127 + 0.5) * 0.21, 0.18 + (py / 0.068 + 0.5) * 0.60);
      } else {
        const along = (px / 0.86 + 0.5) * 0.73;
        const across = Math.abs(n.getY(v)) > 0.5 ? pz / 0.127 + 0.5 : py / 0.068 + 0.5;
        uv.setXY(v, along, 0.06 + i * 0.28 + across * 0.24);
      }
    }
    g.translate(0, 0, dz);
    planks.push(g);
  }
  batch(frame, paint, materials.paint, 'swingPaintedSteel');
  batch(frame, hardware, materials.metal, 'swingFrameHardware');
  batch(frame, rubber, materials.rubber, 'swingFootGaskets');
  batch(seat, planks, materials.wood, 'swingTimberSeat');
  batch(seat, movingMetal, materials.metal, 'swingSeatHardware');
  return { frame, seat, chains, attachments, blockers, suspension };
}

const chainBottom = new CannonVec3();
const chainDirection = new Vector3();
const chainUp = new Vector3(0, 1, 0);

export function syncSwingAssembly(assembly, physics) {
  assembly.seat.position.copy(physics.seatCenter);
  assembly.seat.quaternion.copy(physics.seat.quaternion);
  assembly.chains.forEach((group, index) => {
    const chain = physics.chains[index];
    chain.link.pointToWorldFrame(new CannonVec3(0, -physics.length / 2, 0), chainBottom);
    group.position.set(chainBottom.x, chainBottom.y, chainBottom.z);
    chainDirection.set(
      chain.top.position.x - chainBottom.x,
      chain.top.position.y - chainBottom.y,
      chain.top.position.z - chainBottom.z,
    );
    group.scale.set(1, chainDirection.length() / physics.length, 1);
    group.quaternion.setFromUnitVectors(chainUp, chainDirection.normalize());
  });
}

export function createSwingRide({ swing, walk, camera, controls, avatar, onChange }) {
  const { physics } = swing;
  const reach = 0.6;
  let riding = false;
  let near = false;
  const seatPosition = new Vector3();
  const lastSeat = new Vector3();
  const cameraOffset = new Vector3();
  const target = new Vector3();
  const delta = new Vector3();
  const poseQuaternion = new Quaternion();

  function notify() {
    if (onChange) onChange({ riding, near });
  }

  function mount() {
    if (riding || !near || !walk.hasAvatar || !avatar()) return false;
    riding = true;
    near = false;
    controls.enablePan = false;
    walk.enable(false);
    avatar().setSeated(true);
    avatar().show(true);
    lastSeat.set(physics.seatCenter.x, physics.seatCenter.y, physics.seatCenter.z);
    cameraOffset.copy(camera.position).sub(controls.target);
    target.copy(lastSeat);
    target.y += 0.95;
    controls.target.copy(target);
    camera.position.copy(target).add(cameraOffset);
    controls.enabled = true;
    controls.update();
    notify();
    return true;
  }

  function exit() {
    if (!riding) return false;
    riding = false;
    near = false;
    avatar().setSeated(false);
    controls.enablePan = true;
    walk.enable(true);
    walk.teleport(physics.seatCenter.x, physics.restZ + 1.2, physics.groundY);
    walk.look(0, -1);
    notify();
    return true;
  }

  function update(dt) {
    if (!riding) {
      const body = walk.getBodyState();
      const next = walk.walking && walk.hasAvatar && !!avatar()
        && Math.abs(body.y - physics.groundY) < 0.45
        && Math.hypot(body.x - physics.seatCenter.x, body.z - physics.seatCenter.z) <= reach;
      if (next !== near) {
        near = next;
        notify();
      }
      return;
    }
    seatPosition.set(physics.seatCenter.x, physics.seatCenter.y, physics.seatCenter.z);
    poseQuaternion.set(
      physics.seat.quaternion.x, physics.seat.quaternion.y,
      physics.seat.quaternion.z, physics.seat.quaternion.w,
    );
    avatar().updateSeated(dt, {
      position: seatPosition,
      quaternion: poseQuaternion,
      angle: Math.atan2(physics.seatCenter.z - physics.restZ, physics.length),
    });
    delta.copy(seatPosition).sub(lastSeat);
    camera.position.add(delta);
    controls.target.add(delta);
    lastSeat.copy(seatPosition);
  }

  function pump() {
    if (!riding || physics.pump() <= 0) return 0;
    avatar().kick();
    return 1;
  }

  function handleKey(event) {
    const k = event.key;
    if (riding) {
      if (k === 'f' || k === 'F' || k === 'Escape') {
        if (!event.repeat) {
          event.preventDefault();
          exit();
        }
      } else if (k === 's' || k === 'S') {
        event.preventDefault();
        pump();
      }
      return true;
    }
    if ((k === 'f' || k === 'F') && !event.repeat && (riding ? exit() : mount())) {
      event.preventDefault();
      return true;
    }
    return false;
  }

  return {
    update,
    setMode(on) {
      if (on && riding) exit();
      walk.enable(on);
    },
    handleKey,
    toggle() { return riding ? exit() : mount(); },
    exit,
    pump,
    get riding() { return riding; },
    get near() { return near; },
  };
}

export function createSwing(config) {
  const materials = createSwingMaterials();
  const assembly = buildSwingAssembly(config, materials);
  const physics = createSwingPhysics(config);
  const group = new Group();
  group.name = 'swing';
  assembly.frame.position.set(config.x, config.y, config.z);
  group.add(assembly.frame, assembly.seat, ...assembly.chains);
  group.userData.blockers = assembly.blockers;
  syncSwingAssembly(assembly, physics);
  return {
    group, physics, seat: assembly.seat, chains: assembly.chains,
    get moving() { return physics.seat.velocity.lengthSquared() > 0.0002 || physics.seat.angularVelocity.lengthSquared() > 0.0002; },
    update(dt, body, wind) {
      const correction = physics.update(dt, body, wind);
      syncSwingAssembly(assembly, physics);
      return correction;
    },
  };
}
