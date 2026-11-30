import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';

const catMotion = await import('./cat-motion.js').catch(() => null);

const NAMES = [
  'j_hips_049_60', 'j_spine_1_02_13', 'j_chest_028_39', 'j_neck_base_06_17', 'j_head_08_19',
  'j_l_humerous_031_42', 'j_l_elbow_032_43', 'j_l_forearm_036_47', 'j_r_humerous_037_48', 'j_r_elbow_038_49', 'j_r_forearm_042_53',
  'j_l_femur_050_61', 'j_l_knee_051_62', 'j_r_femur_055_66', 'j_r_knee_056_67',
  'j_tail_1_043_54', 'j_tail_2_044_55', 'j_tail_3_045_56', 'j_tail_4_046_57',
  'j_tail_5_047_58', 'j_tail_6_048_59', 'j_l_ear_020_31', 'j_r_ear_027_38', 'j_jaw_09_20',
];

function rig() {
  const root = new Group();
  for (const name of NAMES) {
    const bone = new Group();
    bone.name = name;
    root.add(bone);
  }
  return root;
}

function settle(motion, state, frames = 60) {
  for (let i = 0; i < frames; i++) motion.update(state, 1 / 60, state === 'walk' ? 0.42 : 0);
}

test('cat motion module provides a skeletal action layer', () => {
  assert.ok(catMotion, 'cat motion module is missing');
  assert.equal(typeof catMotion.createCatMotion, 'function');
});

test('idle cats breathe, move their heads and sway their tails instead of freezing', () => {
  const root = rig();
  const motion = catMotion.createCatMotion(root);
  const tail = root.getObjectByName('j_tail_1_043_54');
  const head = root.getObjectByName('j_head_08_19');
  const tailRest = tail.quaternion.clone();
  const headRest = head.quaternion.clone();
  settle(motion, 'idle', 90);
  assert.ok(tail.quaternion.angleTo(tailRest) > 0.01);
  assert.ok(head.quaternion.angleTo(headRest) > 0.01);
});

test('different cats keep their secondary motion out of phase', () => {
  const a = rig();
  const b = rig();
  const motionA = catMotion.createCatMotion(a, 0);
  const motionB = catMotion.createCatMotion(b, 1.7);
  settle(motionA, 'idle', 30);
  settle(motionB, 'idle', 30);
  const tailA = a.getObjectByName('j_tail_1_043_54').quaternion;
  const tailB = b.getObjectByName('j_tail_1_043_54').quaternion;
  assert.ok(tailA.angleTo(tailB) > 0.03);
});

test('sitting lowers the hips and folds the hind legs', () => {
  const root = rig();
  const motion = catMotion.createCatMotion(root);
  const hips = root.getObjectByName('j_hips_049_60');
  const knee = root.getObjectByName('j_l_knee_051_62');
  const hipRest = hips.position.y;
  const kneeRest = knee.quaternion.clone();
  settle(motion, 'sit');
  assert.ok(hips.position.y < hipRest - 0.03, `hips only dropped ${hipRest - hips.position.y}`);
  assert.ok(knee.quaternion.angleTo(kneeRest) > 0.1);
});

test('front lower limbs use the elbow bones instead of unused forearm markers', () => {
  const root = rig();
  const motion = catMotion.createCatMotion(root);
  assert.equal(motion.bones.leftLowerFront.name, 'j_l_elbow_032_43');
  assert.equal(motion.bones.rightLowerFront.name, 'j_r_elbow_038_49');
});

test('cat pitch and leg swings use the local Z axis instead of rolling the body', () => {
  const sitting = rig();
  const sitMotion = catMotion.createCatMotion(sitting);
  settle(sitMotion, 'sit');
  const knee = sitting.getObjectByName('j_l_knee_051_62').quaternion;
  assert.ok(Math.abs(knee.x) > Math.abs(knee.z) * 4, `sitting bends the knee around the wrong axis: ${knee.toArray()}`);

  const grooming = rig();
  const groomMotion = catMotion.createCatMotion(grooming);
  settle(groomMotion, 'groom');
  const head = grooming.getObjectByName('j_head_08_19').quaternion;
  const elbow = grooming.getObjectByName('j_r_elbow_038_49').quaternion;
  assert.ok(Math.abs(head.z) > Math.abs(head.x) * 2, 'grooming rolls the head instead of pitching it');
  assert.ok(Math.abs(elbow.x) > Math.abs(elbow.z) * 4, `grooming bends the elbow around the wrong axis: ${elbow.toArray()}`);

  const walking = rig();
  const walkMotion = catMotion.createCatMotion(walking);
  settle(walkMotion, 'walk', 8);
  const thigh = walking.getObjectByName('j_l_femur_050_61').quaternion;
  assert.ok(Math.abs(thigh.z) > Math.abs(thigh.x) * 4, 'walking swings the thigh around the wrong axis');
});

test('walking alternates the legs and bobs the body', () => {
  const root = rig();
  const motion = catMotion.createCatMotion(root);
  const left = root.getObjectByName('j_l_femur_050_61');
  const right = root.getObjectByName('j_r_femur_055_66');
  settle(motion, 'walk', 8);
  const leftA = left.quaternion.clone();
  const rightA = right.quaternion.clone();
  const yA = root.position.y;
  settle(motion, 'walk', 8);
  assert.ok(left.quaternion.angleTo(leftA) > 0.1);
  assert.ok(right.quaternion.angleTo(rightA) > 0.1);
  assert.ok(Math.abs(root.position.y - yA) > 0.005);
});

test('pet feed and play each produce a distinct ongoing cat response', () => {
  const snapshots = new Map();
  for (const state of ['pet', 'feed', 'play']) {
    const root = rig();
    const motion = catMotion.createCatMotion(root);
    settle(motion, state, 30);
    const head = root.getObjectByName('j_head_08_19');
    const paw = root.getObjectByName('j_r_humerous_037_48');
    const before = head.quaternion.clone();
    settle(motion, state, 20);
    assert.ok(head.quaternion.angleTo(before) > 0.005, `${state} head is static`);
    snapshots.set(state, { head: head.quaternion.clone(), paw: paw.quaternion.clone() });
  }
  assert.ok(snapshots.get('pet').head.angleTo(snapshots.get('feed').head) > 0.05);
  assert.ok(snapshots.get('play').paw.angleTo(snapshots.get('pet').paw) > 0.05);
});
