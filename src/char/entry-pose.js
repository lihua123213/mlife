import { Euler, Quaternion, Vector3 } from 'three';

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const targetQuaternion = new Quaternion();
const parentQuaternion = new Quaternion();
const rootQuaternion = new Quaternion();
const targetEuler = new Euler();
const rootPosition = new Vector3();
const direction = new Vector3();
const pole = new Vector3();
const joint = new Vector3();
const upperDirection = new Vector3();
const lowerDirection = new Vector3();
const upperRest = new Vector3();
const lowerRest = new Vector3();
const desiredWorld = new Quaternion();

const smooth = (a, b, value) => {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const KEYS = [
  {
    t: 0, root: [1.65, 0, 0.20], bodyYaw: -Math.PI / 2, hipsDrop: 0,
    chestPitch: 0, headPitch: 0,
    leftFoot: [1.15, -0.02, 0.35], rightFoot: [1.15, -0.02, -0.15],
    leftHand: [0.25, 0.90, 0.10], rightHand: [-0.25, 0.90, 0.10],
  },
  {
    t: 0.22, root: [1.65, 0, 0.20], bodyYaw: -Math.PI / 2, hipsDrop: 0,
    chestPitch: 0, headPitch: 0,
    leftFoot: [1.15, -0.02, 0.35], rightFoot: [1.15, -0.02, -0.15],
    leftHand: [0.25, 0.90, 0.10], rightHand: [-0.25, 0.90, 0.10],
  },
  {
    t: 0.32, root: [1.52, 0, 0.18], bodyYaw: -1.0, hipsDrop: 0,
    chestPitch: 8, headPitch: 6,
    leftFoot: [1.15, -0.02, 0.35], rightFoot: [1.15, -0.02, -0.15],
    leftHand: [1.32, 1.0, 0.25], rightHand: [1.15, 1.0, 0.05],
  },
  {
    t: 0.42, root: [1.30, 0, 0.15], bodyYaw: -0.25, hipsDrop: 0.05,
    chestPitch: 18, headPitch: 12,
    leftFoot: [1.15, -0.02, 0.35], rightFoot: [1.15, -0.02, -0.15],
    leftHand: [1.32, 1.0, 0.25], rightHand: [1.15, 1.0, 0.05],
  },
  {
    t: 0.55, root: [1.18, 0, 0.12], bodyYaw: 0, hipsDrop: 0.28,
    chestPitch: 24, headPitch: 18,
    leftFoot: [1.15, -0.02, 0.35], rightFoot: [1.15, -0.02, -0.15],
    leftHand: [1.32, 1.0, 0.25], rightHand: [1.15, 1.0, 0.05],
  },
  {
    t: 0.68, root: [0.72, -0.08, 0.10], bodyYaw: 0, hipsDrop: 0.20,
    chestPitch: 20, headPitch: 24,
    leftFoot: [0.38, 0.26, 0.55], rightFoot: [1.15, -0.02, -0.15],
    leftHand: [1.32, 1.0, 0.25], rightHand: [0.92, 0.9, 0.05],
  },
  {
    t: 0.80, root: [0.38, -0.18, 0.18], bodyYaw: 0, hipsDrop: 0,
    chestPitch: 8, headPitch: 12,
    leftFoot: [0.38, 0.26, 0.55], rightFoot: [0.38, 0.26, 0.05],
    leftHand: [0.38, 0.96, 0.42], rightHand: [0.12, 0.72, 0.28],
  },
  {
    t: 0.92, root: [0.38, -0.18, 0.18], bodyYaw: 0, hipsDrop: 0,
    chestPitch: 4, headPitch: 8,
    leftFoot: [0.38, 0.26, 0.55], rightFoot: [0.38, 0.26, 0.05],
    leftHand: [0.38, 0.96, 0.42], rightHand: [0.12, 0.72, 0.28],
  },
  {
    t: 1, root: [0.38, -0.18, 0.18], bodyYaw: 0, hipsDrop: 0,
    chestPitch: 4, headPitch: 8,
    leftFoot: [0.38, 0.26, 0.55], rightFoot: [0.38, 0.26, 0.05],
    leftHand: [0.38, 0.96, 0.42], rightHand: [0.12, 0.72, 0.28],
  },
];

const mix = (a, b, t) => a + (b - a) * t;
const mixArray = (a, b, t) => a.map((value, index) => mix(value, b[index], t));

export function sampleEntryPose(phase) {
  const t = Math.max(0, Math.min(1, phase));
  let index = 0;
  while (index < KEYS.length - 2 && KEYS[index + 1].t < t) index++;
  const a = KEYS[index];
  const b = KEYS[index + 1];
  const k = smooth(a.t, b.t, t);
  return {
    root: mixArray(a.root, b.root, k),
    bodyYaw: mix(a.bodyYaw, b.bodyYaw, k),
    hipsDrop: mix(a.hipsDrop, b.hipsDrop, k),
    chestPitch: mix(a.chestPitch, b.chestPitch, k),
    headPitch: mix(a.headPitch, b.headPitch, k),
    leftFoot: mixArray(a.leftFoot, b.leftFoot, k),
    rightFoot: mixArray(a.rightFoot, b.rightFoot, k),
    leftHand: mixArray(a.leftHand, b.leftHand, k),
    rightHand: mixArray(a.rightHand, b.rightHand, k),
    walk: 1 - smooth(0.18, 0.24, t),
    crouch: smooth(0.40, 0.55, t) * (1 - smooth(0.66, 0.80, t)),
    leftLeg: smooth(0.55, 0.68, t),
    rightLeg: smooth(0.72, 0.86, t),
    seat: smooth(0.78, 0.94, t),
    legWeight: smooth(0.40, 0.55, t),
    armWeight: smooth(0.26, 0.36, t),
  };
}

function rotateBoneX(bone, degrees, weight) {
  if (!bone || weight <= 0) return;
  targetQuaternion.setFromAxisAngle(X, degrees * Math.PI / 180);
  bone.quaternion.slerp(targetQuaternion, Math.min(1, weight));
}

function rotateBone(bone, pitch, yaw, roll, weight) {
  if (!bone || weight <= 0) return;
  targetEuler.set(pitch * Math.PI / 180, yaw * Math.PI / 180, roll * Math.PI / 180, 'YXZ');
  targetQuaternion.setFromEuler(targetEuler);
  bone.quaternion.slerp(targetQuaternion, Math.min(1, weight));
}

function writeWorldRotation(bone, worldRotation, weight) {
  if (!bone || weight <= 0) return;
  bone.parent?.getWorldQuaternion(parentQuaternion).invert();
  targetQuaternion.copy(worldRotation).premultiply(parentQuaternion);
  bone.quaternion.slerp(targetQuaternion, Math.min(1, weight));
}

function solveLimb(root, bones, side, kind, targetArray, poleArray, weight) {
  if (!root || !targetArray || weight <= 0) return;
  const isLeg = kind === 'leg';
  const upper = bones[`${side}${isLeg ? 'UpperLeg' : 'UpperArm'}`];
  const lower = bones[`${side}${isLeg ? 'LowerLeg' : 'LowerArm'}`];
  const end = bones[`${side}${isLeg ? 'Foot' : 'Hand'}`];
  if (!upper || !lower || !end) return;
  const l1 = lower.position.length();
  const l2 = end.position.length();
  if (!(l1 > 0.01 && l2 > 0.01)) return;

  upper.getWorldPosition(rootPosition);
  direction.set(...targetArray).sub(rootPosition);
  let reach = direction.length();
  if (reach < 1e-5) return;
  direction.divideScalar(reach);
  reach = Math.max(Math.abs(l1 - l2) + 0.02, Math.min(l1 + l2 - 0.005, reach));

  root.getWorldQuaternion(rootQuaternion);
  pole.set(...poleArray).applyQuaternion(rootQuaternion).normalize();
  pole.addScaledVector(direction, -pole.dot(direction));
  if (pole.lengthSq() < 1e-8) pole.copy(Z).addScaledVector(direction, -direction.z);
  pole.normalize();

  const along = (l1 * l1 - l2 * l2 + reach * reach) / (2 * reach);
  const height = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  joint.copy(rootPosition).addScaledVector(direction, along).addScaledVector(pole, height);
  upperDirection.subVectors(joint, rootPosition).normalize();
  lowerDirection.set(...targetArray).sub(joint).normalize();

  upperRest.copy(lower.position).normalize();
  lowerRest.copy(end.position).normalize();
  desiredWorld.setFromUnitVectors(upperRest, upperDirection);
  writeWorldRotation(upper, desiredWorld, weight);
  upper.updateWorldMatrix(true, false);
  desiredWorld.setFromUnitVectors(lowerRest, lowerDirection);
  writeWorldRotation(lower, desiredWorld, weight);
}

export function applyEntryPose(bones, pose = {}, root = null) {
  const hipsDrop = pose.hipsDrop ?? 0.28 * (pose.crouch || 0);
  const hip = bones.hips;
  if (hip) {
    hip.position.y -= hipsDrop;
    rotateBone(hip, 0, pose.hipsYaw || 0, pose.hipsRoll || 0, Math.max(pose.seat || 0, pose.crouch || 0));
  }
  rotateBone(bones.chest, pose.chestPitch ?? (4 * (pose.seat || 0) + 18 * (pose.crouch || 0) + 8 * (pose.reach || 0)),
    pose.chestYaw || 0, 0, Math.max(pose.seat || 0, pose.crouch || 0, pose.reach || 0));
  rotateBone(bones.upperChest, (pose.chestPitch ?? 18 * (pose.crouch || 0)) * 0.45,
    pose.chestYaw || 0, 0, Math.max(pose.seat || 0, pose.crouch || 0, pose.reach || 0));
  rotateBone(bones.head, pose.headPitch || 0, pose.headYaw || 0, 0, Math.max(pose.seat || 0, pose.crouch || 0));

  if (root) {
    root.updateMatrixWorld(true);
    const legWeight = pose.legWeight ?? 0;
    const armWeight = pose.armWeight ?? 0;
    solveLimb(root, bones, 'left', 'leg', pose.leftFoot, [0.15, 0, 1], legWeight);
    solveLimb(root, bones, 'right', 'leg', pose.rightFoot, [-0.15, 0, 1], legWeight);
    solveLimb(root, bones, 'left', 'arm', pose.leftHand, [0.5, -0.8, 0.25], armWeight);
    solveLimb(root, bones, 'right', 'arm', pose.rightHand, [-0.5, -0.8, 0.25], armWeight);
    if (pose.footYaw !== undefined) {
      for (const side of ['left', 'right']) {
        const foot = bones[`${side}Foot`];
        if (!foot) continue;
        desiredWorld.setFromAxisAngle(Y, pose.footYaw);
        writeWorldRotation(foot, desiredWorld, legWeight);
      }
    }
    return;
  }

  for (const [side, leg] of [['left', pose.leftLeg || 0], ['right', pose.rightLeg || 0]]) {
    const upper = bones[`${side}UpperLeg`];
    const lower = bones[`${side}LowerLeg`];
    const foot = bones[`${side}Foot`];
    const weight = Math.max(pose.seat || 0, leg, pose.crouch > 0 ? 1 : 0);
    const thigh = pose.seat > 0 ? -82 * pose.seat : -72 * (pose.crouch || 0) - 42 * leg;
    const knee = pose.seat > 0 ? 82 * pose.seat : 112 * (pose.crouch || 0) + 18 * leg;
    rotateBoneX(upper, thigh, weight);
    rotateBoneX(lower, knee, weight);
    rotateBoneX(foot, -12 * leg, leg);
  }
  for (const side of ['left', 'right']) {
    const upper = bones[`${side}UpperArm`];
    const lower = bones[`${side}LowerArm`];
    if (pose.reach > 0) {
      rotateBoneX(upper, -62 * pose.reach, pose.reach);
      rotateBoneX(lower, -38 * pose.reach, pose.reach);
    } else if (pose.seat > 0) {
      rotateBoneX(upper, -8 * pose.seat, pose.seat);
      rotateBoneX(lower, -12 * pose.seat, pose.seat);
    }
  }
}
