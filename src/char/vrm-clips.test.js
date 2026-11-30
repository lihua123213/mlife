import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import * as clips from './vrm-clips.js';

const HAIR_AXIS = new Vector3(0, 0, 1);
const radians = (degrees) => degrees * Math.PI / 180;

function spring(name) {
  const bone = {
    name,
    quaternion: new Quaternion(),
    parent: null,
    matrixUpdates: 0,
    updateMatrix() { this.matrixUpdates++; },
    updateWorldMatrix() { this.matrixUpdates++; },
  };
  return { bone, settings: { stiffness: 0.5, dragForce: 0.4, gravityPower: 0.1 } };
}

function turn(joint, degrees) {
  joint.bone.quaternion.setFromAxisAngle(HAIR_AXIS, radians(degrees));
}

function angleFromRest(joint, rest) {
  return joint.bone.quaternion.angleTo(rest) * 180 / Math.PI;
}

test('seated pose bends thighs forward and keeps shins and feet level', () => {
  assert.equal(typeof clips.applySeatedPose, 'function', 'the clip walker needs a procedural seated pose');
  const names = [
    'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg',
    'leftFoot', 'rightFoot', 'chest', 'upperChest',
    'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm',
  ];
  const bones = Object.fromEntries(names.map(name => [name, { quaternion: new Quaternion() }]));
  clips.applySeatedPose(bones, { weight: 1, angle: 0, pump: 0 });

  const thigh = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), radians(-82));
  const shin = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), radians(82));
  for (const side of ['left', 'right']) {
    assert.ok(bones[`${side}UpperLeg`].quaternion.angleTo(thigh) < 1e-6);
    assert.ok(bones[`${side}LowerLeg`].quaternion.angleTo(shin) < 1e-6);
    assert.ok(bones[`${side}Foot`].quaternion.angleTo(new Quaternion()) < 1e-6);
  }

  const before = bones.leftUpperLeg.quaternion.clone();
  clips.applySeatedPose(bones, { weight: 0, angle: 1, pump: 1 });
  assert.ok(bones.leftUpperLeg.quaternion.equals(before), 'zero weight must preserve the authored clip pose');
});

test('walking and running both use the run hair limit without pose drift', () => {
  assert.equal(typeof clips.prepareHairSprings, 'function', 'hair rest poses must be cached before animation');
  assert.equal(typeof clips.limitHairSprings, 'function', 'the rendered hair pose needs a run-speed limit');

  const hair = spring('J_Sec_Hair1_05');
  const lowerHair = spring('J_Sec_Hair6_05');
  const sideHair = spring('J_Sec_Hair1_04');
  const fringe = spring('J_Sec_Hair1_11');
  const tip = spring('J_Sec_Hair6_05_end');
  const skirt = spring('J_Sec_L_TopsUpperLegBack');
  let sceneUpdates = 0;
  const vrm = {
    springBoneManager: { joints: new Set([hair, lowerHair, sideHair, fringe, tip, skirt]) },
    scene: { updateMatrixWorld() { sceneUpdates++; } },
  };
  const rest = hair.bone.quaternion.clone();
  clips.prepareHairSprings(vrm);

  turn(hair, 120);
  turn(lowerHair, 110);
  turn(sideHair, 120);
  turn(fringe, 120);
  turn(tip, 120);
  turn(skirt, 120);
  clips.limitHairSprings(vrm, 3.6);

  assert.ok(Math.abs(angleFromRest(hair, rest) - 20) < 1e-6);
  assert.ok(Math.abs(angleFromRest(lowerHair, rest) - 20) < 1e-6);
  assert.ok(Math.abs(angleFromRest(sideHair, rest) - 120) < 1e-6);
  assert.ok(Math.abs(angleFromRest(fringe, rest) - 120) < 1e-6);
  assert.ok(Math.abs(angleFromRest(tip, rest) - 120) < 1e-6);
  assert.ok(Math.abs(angleFromRest(skirt, rest) - 120) < 1e-6);
  assert.ok(hair.bone.matrixUpdates > 0);
  assert.equal(sideHair.bone.matrixUpdates, 0);
  assert.equal(sceneUpdates, 1);

  const limited = hair.bone.quaternion.clone();
  clips.limitHairSprings(vrm, 3.6);
  assert.ok(hair.bone.quaternion.equals(limited), 'repeated frames must not blend toward rest again');

  turn(hair, 60);
  clips.limitHairSprings(vrm, 1.55);
  assert.ok(Math.abs(angleFromRest(hair, rest) - 20) < 1e-6, 'walking must use the run hair limit');

  turn(hair, 120);
  clips.limitHairSprings(vrm, 0);
  assert.ok(Math.abs(angleFromRest(hair, rest) - 120) < 1e-6, 'idle and stopping keep their authored spring motion');
});
