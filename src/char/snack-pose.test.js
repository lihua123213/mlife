import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Object3D, Quaternion, Vector3 } from 'three';
import {
  HEAD_MOUTH_OFFSET, SNACK_DURATIONS, createSnackPoseApplier,
} from './snack-pose.js';

// Built from the shipped VRM's measured rest skeleton: every normalized bone is
// identity at rest and its local axes coincide with the root's, so root-local
// metres in this rig mean the same thing they mean on screen.
function bone(parent, name, x, y, z) {
  const node = new Object3D();
  node.name = name;
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function rig() {
  const root = new Group();
  const hips = bone(root, 'hips', 0, 0.9081, 0.0036);
  const spine = bone(hips, 'spine', 0, 0.0520, 0.0125);
  const chest = bone(spine, 'chest', 0, 0.1131, 0.0030);
  const upperChest = bone(chest, 'upperChest', 0, 0.1076, -0.0146);
  const neck = bone(upperChest, 'neck', 0, 0.1323, -0.0384);
  const head = bone(neck, 'head', 0, 0.0732, 0.0092);

  const bones = { hips, spine, chest, upperChest, neck, head };
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const shoulder = bone(upperChest, `${side}Shoulder`, sign * 0.0224, 0.1057, -0.0300);
    const upperArm = bone(shoulder, `${side}UpperArm`, sign * 0.0862, -0.0123, 0);
    const lowerArm = bone(upperArm, `${side}LowerArm`, sign * 0.2198, 0, 0);
    const hand = bone(lowerArm, `${side}Hand`, sign * 0.2147, 0, 0);
    Object.assign(bones, { [`${side}Shoulder`]: shoulder, [`${side}UpperArm`]: upperArm,
      [`${side}LowerArm`]: lowerArm, [`${side}Hand`]: hand });

    // Fingers run along the hand's local +/-X; the knuckle line runs along Z and
    // the palm faces local -Y.
    const s = sign;
    const index = bone(hand, `${side}IndexProximal`, s * 0.0656, 0.0069, 0.0196);
    const indexMid = bone(index, `${side}IndexIntermediate`, s * 0.0333, 0, -0.0008);
    bone(indexMid, `${side}IndexDistal`, s * 0.0205, -0.0006, -0.0009);
    const middle = bone(hand, `${side}MiddleProximal`, s * 0.0664, 0.0073, 0.0020);
    const middleMid = bone(middle, `${side}MiddleIntermediate`, s * 0.0371, 0, 0);
    bone(middleMid, `${side}MiddleDistal`, s * 0.0229, 0, 0);
    const ring = bone(hand, `${side}RingProximal`, s * 0.0656, 0.0077, -0.0136);
    bone(ring, `${side}RingIntermediate`, s * 0.0340, 0, 0);
    const little = bone(hand, `${side}LittleProximal`, s * 0.0610, 0.0081, -0.0292);
    bone(little, `${side}LittleIntermediate`, s * 0.0314, 0, 0);
    const thumb = bone(hand, `${side}ThumbMetacarpal`, s * 0.0036, -0.0104, 0.0157);
    const thumbMid = bone(thumb, `${side}ThumbProximal`, s * 0.0355, -0.0028, 0.0301);
    bone(thumbMid, `${side}ThumbDistal`, s * 0.0226, -0.0014, 0.0175);
  }
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const thigh = bone(hips, `${side}UpperLeg`, sign * 0.09, -0.05, 0);
    const shin = bone(thigh, `${side}LowerLeg`, 0, -0.42, 0);
    bone(shin, `${side}Foot`, 0, -0.40, 0);
  }
  root.updateMatrixWorld(true);
  root.traverse(node => { if (node.name) bones[node.name] = node; });
  return { root, bones };
}

const local = (root, node, out = new Vector3()) => root.worldToLocal(node.getWorldPosition(out));
const localQuat = (root, node, out = new Quaternion()) => {
  const inv = root.getWorldQuaternion(new Quaternion()).invert();
  return inv.multiply(node.getWorldQuaternion(out));
};
const mouth = (root, bones) => root.worldToLocal(
  bones.head.getWorldPosition(new Vector3())
    .add(new Vector3(...HEAD_MOUTH_OFFSET).applyQuaternion(bones.head.getWorldQuaternion(new Quaternion()))),
);

test('holding places the wrist in front of the left chest with the elbow below it', () => {
  const { root, bones } = rig();
  const apply = createSnackPoseApplier({ bones, root });
  apply({ mode: 'hold', phase: 0, weight: 1 });
  root.updateMatrixWorld(true);

  const hand = local(root, bones.leftHand);
  const elbow = local(root, bones.leftLowerArm);
  const shoulder = local(root, bones.leftUpperArm);
  const reach = hand.distanceTo(shoulder);
  const chain = bones.leftLowerArm.position.length() + bones.leftHand.position.length();

  assert.ok(reach < chain * 0.94,
    `the grip point must stay inside the arm, reach ${reach.toFixed(3)} of ${chain.toFixed(3)} m`);
  assert.ok(hand.x > 0.04 && hand.x < 0.30, `bag wrist must sit out on her left side, x ${hand.x.toFixed(3)}`);
  assert.ok(hand.y > 0.88 && hand.y < 1.16, `bag wrist must sit on the chest, y ${hand.y.toFixed(3)}`);
  assert.ok(hand.z > 0.10, `the bag must be held clear of the body, z ${hand.z.toFixed(3)}`);
  assert.ok(elbow.x > 0.02, `the elbow must not cross her centre line, x ${elbow.x.toFixed(3)}`);
  assert.ok(elbow.y < shoulder.y - 0.10,
    `the elbow must hang rather than fly out, elbow ${elbow.y.toFixed(3)} shoulder ${shoulder.y.toFixed(3)}`);
  assert.ok(hand.z > elbow.z + 0.08,
    `the forearm must carry the bag away from the torso, elbow z ${elbow.z.toFixed(3)} wrist z ${hand.z.toFixed(3)}`);
});

test('the snack pose only runs while it is weighted and leaves the gait pose alone', () => {
  const { root, bones } = rig();
  const apply = createSnackPoseApplier({ bones, root });
  for (const name of ['leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm']) {
    bones[name].quaternion.setFromAxisAngle(new Vector3(0, 1, 0), 0.3);
  }
  const before = Object.fromEntries(
    ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'leftUpperLeg', 'rightUpperLeg',
      'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot']
      .map(name => [name, bones[name].quaternion.clone()]),
  );
  const armBefore = bones.leftUpperArm.quaternion.clone();

  apply({ mode: 'eat', phase: 0.4, weight: 0 });
  assert.ok(bones.leftUpperArm.quaternion.angleTo(armBefore) < 1e-6,
    'a zero-weight snack pose must not touch the arms');
  for (const [name, q] of Object.entries(before)) {
    assert.ok(bones[name].quaternion.angleTo(q) < 1e-6, `${name} must never be posed by the snack layer`);
  }

  apply({ mode: 'eat', phase: 0.4, weight: 1 });
  assert.ok(bones.leftUpperArm.quaternion.angleTo(armBefore) > 0.05,
    'a full-weight snack pose must take the arms over');
  for (const [name, q] of Object.entries(before)) {
    assert.ok(bones[name].quaternion.angleTo(q) < 1e-6, `${name} must stay untouched at full weight too`);
  }
});

test('feeding rises into the mouth from below instead of swinging across the face', () => {
  const { root, bones } = rig();
  const apply = createSnackPoseApplier({ bones, root });
  const hand = new Vector3(), m = new Vector3();
  let nearest = Infinity, nearestPhase = -1;
  const steps = 96;
  for (let i = 0; i <= steps; i++) {
    const phase = i / steps;
    apply({ mode: 'eat', phase, weight: 1 });
    root.updateMatrixWorld(true);
    local(root, bones.rightHand, hand);
    m.copy(mouth(root, bones));
    const d = hand.distanceTo(m);
    if (d < nearest) { nearest = d; nearestPhase = phase; }
  }
  assert.ok(nearest < 0.075, `the chip hand must reach the mouth, closest ${nearest.toFixed(3)} m`);
  assert.ok(nearestPhase > 0.25 && nearestPhase < 0.75,
    `the mouth must sit in the middle of the cycle, phase ${nearestPhase.toFixed(2)}`);

  for (let i = 0; i <= steps; i++) {
    apply({ mode: 'eat', phase: i / steps, weight: 1 });
    root.updateMatrixWorld(true);
    local(root, bones.rightHand, hand);
    m.copy(mouth(root, bones));
    // A hand above the mouth and in front of the face is the open palm coming
    // down across her features, which is what the old arc looked like.
    if (hand.y > m.y + 0.02 && hand.z > m.z - 0.02) {
      assert.ok(hand.distanceTo(m) > 0.16,
        `phase ${(i / steps).toFixed(2)} drops the hand onto the face from above at ${hand.distanceTo(m).toFixed(3)} m`);
    }
  }
});

test('the feeding hand pinches and turns edge-on rather than presenting a flat palm', () => {
  const { root, bones } = rig();
  const apply = createSnackPoseApplier({ bones, root });
  const hand = new Vector3(), palm = new Vector3(), thumb = new Vector3(), tip = new Vector3();
  const mouthPoint = new Vector3(0, 1.32, 0.05);
  let flat = 0, checked = 0;
  for (let i = 0; i <= 40; i++) {
    const phase = 0.30 + i / 40 * 0.30; // the reach-in and the lift to the mouth
    apply({ mode: 'eat', phase, weight: 1 });
    root.updateMatrixWorld(true);
    local(root, bones.rightHand, hand);
    bones.rightThumbDistal.getWorldPosition(thumb);
    bones.rightIndexDistal.getWorldPosition(tip);
    checked++;
    const pinch = root.worldToLocal(thumb.clone()).distanceTo(root.worldToLocal(tip.clone()));
    assert.ok(pinch < 0.030, `phase ${phase.toFixed(2)} leaves the pinch open at ${pinch.toFixed(3)} m`);
    palm.set(0, -1, 0).applyQuaternion(localQuat(root, bones.rightHand, new Quaternion()));
    // A palm normal pointing back at her face is the slap; edge-on is a pinch.
    if (hand.distanceTo(mouthPoint) < 0.14) flat = Math.max(flat, -palm.z);
  }
  assert.ok(flat < 0.6, `the palm turns ${flat.toFixed(2)} toward her face at the mouth`);
  assert.ok(checked > 30);
});

test('opening brings the free hand to the bag and back without leaving it there', () => {
  const { root, bones } = rig();
  const apply = createSnackPoseApplier({ bones, root });
  const l = new Vector3(), r = new Vector3();
  // The grip point is the wrist, so two hands meeting at the bag mouth means
  // their fingertips converge while the wrists stay on opposite sides of it.
  // Wrist-to-wrist would never close and is not what the performance shows.
  let closest = Infinity, endGap = 0, startGap = 0;
  for (let i = 0; i <= 40; i++) {
    apply({ mode: 'open', phase: i / 40, weight: 1 });
    root.updateMatrixWorld(true);
    local(root, bones.leftIndexDistal, l);
    local(root, bones.rightIndexDistal, r);
    const gap = l.distanceTo(r);
    closest = Math.min(closest, gap);
    if (i === 0) startGap = gap;
    if (i === 40) endGap = gap;
  }
  assert.ok(closest < 0.13, `the free fingertips must close on the bag hand, closest ${closest.toFixed(3)} m`);
  assert.ok(endGap > closest + 0.15, `the hand must pull away again, ends ${endGap.toFixed(3)} m`);
  assert.ok(startGap > closest + 0.15, `it must start away from the bag, starts ${startGap.toFixed(3)} m`);
});

test('the whole performance is authored in her body, not in the room', () => {
  const { root, bones } = rig();
  const apply = createSnackPoseApplier({ bones, root });
  const read = () => {
    root.updateMatrixWorld(true);
    return {
      palm: new Vector3(0, -1, 0).applyQuaternion(localQuat(root, bones.leftHand, new Quaternion())),
      fingers: new Vector3(1, 0, 0).applyQuaternion(localQuat(root, bones.leftHand, new Quaternion())),
      wrist: local(root, bones.leftHand, new Vector3()),
      elbow: local(root, bones.leftLowerArm, new Vector3()),
    };
  };
  apply({ mode: 'hold', phase: 0.2, weight: 1 });
  const facingSouth = read();
  root.rotation.y = Math.PI / 2;
  apply({ mode: 'hold', phase: 0.2, weight: 1 });
  const facingEast = read();
  root.rotation.y = -2.2;
  apply({ mode: 'hold', phase: 0.2, weight: 1 });
  const turnedAway = read();
  for (const [name, after] of [['east', facingEast], ['away', turnedAway]]) {
    for (const key of ['palm', 'fingers']) {
      assert.ok(after[key].angleTo(facingSouth[key]) < 0.02,
        `turning her body must not roll the ${key} as seen from herself (${name})`);
    }
    for (const key of ['wrist', 'elbow']) {
      assert.ok(after[key].distanceTo(facingSouth[key]) < 0.005,
        `the grip must stay on the same place on her chest when she turns (${name})`);
    }
  }
});

test('snack timings stay the authored lengths of each performance', () => {
  assert.ok(SNACK_DURATIONS.hold >= 2 && SNACK_DURATIONS.hold <= 5);
  assert.ok(SNACK_DURATIONS.open > 0.8 && SNACK_DURATIONS.open < SNACK_DURATIONS.eat);
  assert.ok(SNACK_DURATIONS.eat > 1.5 && SNACK_DURATIONS.eat <= 4);
});
