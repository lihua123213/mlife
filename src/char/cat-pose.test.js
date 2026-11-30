import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Quaternion, Vector3 } from 'three';
import { applyCatPose } from './cat-pose.js';

function rig() {
  const root = new Group();
  const bones = {};
  for (const name of [
    'hips', 'spine', 'chest', 'head', 'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
    'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
  ]) {
    const bone = new Group();
    bone.name = name;
    root.add(bone);
    bones[name] = bone;
  }
  return bones;
}

// The normalized VRM arm rests along +X and the idle clip swings it down, so a
// flat bone's X axis runs down the limb once posed. Rebuild that chain: reaching
// forward is a local Y turn, and only a chain can show where the hand ends up.
function armRig() {
  const bones = rig();
  bones.rightLowerArm.position.set(-0.24, 0, 0);
  bones.rightHand.position.set(-0.21, 0, 0);
  bones.rightUpperArm.add(bones.rightLowerArm);
  bones.rightLowerArm.add(bones.rightHand);
  bones.chest.add(bones.rightUpperArm);
  bones.rightUpperArm.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
  return bones;
}

test('zero cat pose weight leaves the animation clip untouched', () => {
  const bones = rig();
  const before = bones.rightUpperArm.quaternion.clone();
  applyCatPose(bones, 'pet', 0, 1);
  assert.ok(bones.rightUpperArm.quaternion.angleTo(before) < 1e-9);
});

test('cat interactions crouch the whole body and aim the head at the cat', () => {
  for (const mode of ['pet', 'feed', 'play']) {
    const bones = rig();
    const hipRest = bones.hips.position.y;
    const legRest = bones.leftUpperLeg.quaternion.clone();
    const headRest = bones.head.quaternion.clone();
    applyCatPose(bones, mode, 1, 1.2);
    assert.ok(bones.hips.position.y < hipRest - 0.08, `${mode} does not crouch`);
    assert.ok(bones.leftUpperLeg.quaternion.angleTo(legRest) > 0.15, `${mode} legs stay rigid`);
    assert.ok(bones.head.quaternion.angleTo(headRest) > 0.05, `${mode} head does not track the cat`);
  }
});

test('petting uses an asymmetric supported crouch instead of a rigid symmetric pose', () => {
  const bones = rig();
  const hipZ = bones.hips.position.z;
  applyCatPose(bones, 'pet', 1, 1.2);
  assert.ok(Math.abs(bones.hips.position.z - hipZ) > 0.02, 'hips do not shift back into the crouch');
  assert.ok(bones.leftUpperLeg.quaternion.angleTo(bones.rightUpperLeg.quaternion) > 0.03,
    'petting crouch is perfectly symmetrical and rigid');
});

test('petting crouches lower and hinges the torso forward', () => {
  const bones = rig();
  const hipRest = bones.hips.position.y;
  applyCatPose(bones, 'pet', 1, 1.2);
  assert.ok(hipRest - bones.hips.position.y > 0.30, 'pet crouch is not low enough');
  assert.ok(Math.abs(bones.spine.quaternion.x) > 0.09, 'spine does not hinge forward enough');
  assert.ok(Math.abs(bones.chest.quaternion.x) > 0.17, 'chest does not bend forward enough');
});

test('petting leaves the non-petting arm exactly on the clip pose', () => {
  const bones = rig();
  const leftUpper = bones.leftUpperArm.quaternion.clone();
  const leftLower = bones.leftLowerArm.quaternion.clone();
  const leftHand = bones.leftHand.quaternion.clone();
  applyCatPose(bones, 'pet', 1, 1.2);
  assert.ok(bones.leftUpperArm.quaternion.angleTo(leftUpper) < 1e-9, 'left shoulder is rotated');
  assert.ok(bones.leftLowerArm.quaternion.angleTo(leftLower) < 1e-9, 'left elbow is rotated');
  assert.ok(bones.leftHand.quaternion.angleTo(leftHand) < 1e-9, 'left wrist is rotated');
});

test('petting reaches the other arm forward only slightly', () => {
  const bones = armRig();
  applyCatPose(bones, 'pet', 1, 1.2);
  const hand = bones.rightHand.getWorldPosition(new Vector3());
  const reach = bones.chest.worldToLocal(hand);
  assert.ok(reach.z > 0.05, `petting hand does not reach forward (z ${reach.z.toFixed(3)})`);
  assert.ok(reach.z < 0.3, `petting hand reaches too far (z ${reach.z.toFixed(3)})`);
});

test('ending a cat interaction restores the hip height', () => {  const bones = rig();
  const hipRest = bones.hips.position.clone();
  applyCatPose(bones, 'feed', 1, 1.5);
  assert.ok(bones.hips.position.y < hipRest.y);
  applyCatPose(bones, null, 0, 0);
  assert.ok(bones.hips.position.distanceTo(hipRest) < 1e-9);
});

test('pet and play poses keep moving over time', () => {
  for (const mode of ['pet', 'play']) {
    const a = rig();
    const b = rig();
    applyCatPose(a, mode, 1, 0.2);
    applyCatPose(b, mode, 1, 1.0);
    assert.ok(a.rightUpperArm.quaternion.angleTo(b.rightUpperArm.quaternion) > 0.03);
    assert.ok(a.head.quaternion.angleTo(b.head.quaternion) > 0.01);
  }
});

test('pet feed and play poses drive the arms without replacing the body clip', () => {
  const bones = rig();
  const rest = bones.rightUpperArm.quaternion.clone();
  applyCatPose(bones, 'pet', 1, 0.5);
  assert.ok(bones.rightUpperArm.quaternion.angleTo(rest) > 0.2);
  assert.ok(bones.spine.quaternion.angleTo(new Quaternion()) > 0.01);

  bones.rightUpperArm.quaternion.copy(rest);
  applyCatPose(bones, 'feed', 1, 1.5);
  assert.ok(bones.rightUpperArm.quaternion.angleTo(rest) > 0.2);
  assert.ok(bones.leftUpperArm.quaternion.angleTo(new Quaternion()) > 0.01);

  bones.rightUpperArm.quaternion.copy(rest);
  applyCatPose(bones, 'play', 1, 2.5);
  assert.ok(bones.rightUpperArm.quaternion.angleTo(rest) > 0.2);
});
