import test from 'node:test';
import assert from 'node:assert/strict';
import { Object3D, Quaternion, Vector3 } from 'three';
import { applyEntryPose, sampleEntryPose } from './entry-pose.js';

function fixture() {
  const names = ['hips', 'chest', 'upperChest', 'leftUpperLeg', 'rightUpperLeg',
    'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot',
    'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm'];
  const bones = Object.fromEntries(names.map((name) => [name, new Object3D()]));
  bones.hips.position.set(0, 0.9, 0);
  return bones;
}

const angle = (a, b) => a.quaternion.angleTo(b.quaternion);
const rotation = (degrees) => new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), degrees * Math.PI / 180);

test('the seated root sits below the standing hip line instead of on the car roof', () => {
  const pose = sampleEntryPose(1);
  assert.ok(pose.root[1] < -0.1, `seated root height was ${pose.root[1]}`);
  assert.ok(Math.abs(pose.bodyYaw) < 1e-6);
  assert.equal(pose.seat, 1);
});

test('left and right legs enter sequentially with distinct foot targets', () => {
  const leftLead = sampleEntryPose(0.63);
  assert.ok(leftLead.leftFoot[0] < 0.8, 'left foot must already be inside the footwell');
  assert.ok(leftLead.rightFoot[0] > 1.0, 'right foot must remain outside during left-leg entry');
  assert.ok(Math.hypot(...leftLead.leftFoot.map((value, index) => value - leftLead.rightFoot[index])) > 0.5);
  const seated = sampleEntryPose(1);
  assert.ok(seated.leftFoot[0] < 0.6 && seated.rightFoot[0] < 0.6);
});

test('foot targets account for shoe sole offset and the higher cabin floor', () => {
  const outside = sampleEntryPose(0.37);
  assert.ok(outside.leftFoot[1] < 0, 'outside ankle target must put the sole on the street');
  assert.ok(outside.rightFoot[1] < 0, 'outside ankle target must put the sole on the street');
  const seated = sampleEntryPose(1);
  assert.ok(seated.leftFoot[1] > 0.2 && seated.rightFoot[1] > 0.2,
    'cabin ankle targets must clear the interior floor');
});

test('the right-hand door support stays within arm reach through left-leg entry', () => {
  const pose = sampleEntryPose(0.68);
  assert.ok(pose.rightHand[0] <= 1.05);
  assert.ok(pose.rightHand[1] >= 0.75);
});

test('real VRM arm length can reach every keyframed hand support', () => {
  const armLength = 0.435;
  for (const phase of [0.32, 0.42, 0.55, 0.68, 0.8, 1]) {
    const pose = sampleEntryPose(phase);
    const cos = Math.cos(pose.bodyYaw);
    const sin = Math.sin(pose.bodyYaw);
    for (const [side, sign] of [['left', 1], ['right', -1]]) {
      const shoulder = [
        pose.root[0] + sign * 0.2 * cos,
        pose.root[1] + 0.898 - pose.hipsDrop + 0.37,
        pose.root[2] - sign * 0.2 * sin,
      ];
      const distance = Math.hypot(...pose[`${side}Hand`].map((value, index) => value - shoulder[index]));
      assert.ok(distance <= armLength,
        `${side} hand target at ${phase} is ${distance.toFixed(3)} m from the shoulder`);
    }
  }
});

test('hands brace on the door before moving to the wheel and seat', () => {
  const brace = sampleEntryPose(0.37);
  assert.ok(brace.leftHand[1] > 0.8 && brace.leftHand[0] > 1.2 && brace.leftHand[0] < 1.4);
  const seated = sampleEntryPose(1);
  assert.ok(seated.leftHand[2] > 0.4, 'left hand must reach the steering wheel');
  assert.ok(seated.rightHand[1] < 0.8, 'right hand must rest beside the seat');
  assert.notDeepEqual(seated.leftHand, brace.leftHand);
});

function ikFixture() {
  const root = new Object3D();
  const bones = {};
  const add = (name, position, parent) => {
    const bone = new Object3D();
    bone.name = name;
    bone.position.set(...position);
    parent.add(bone);
    bones[name] = bone;
    return bone;
  };
  const hips = add('hips', [0, 0.82, 0], root);
  const chest = add('chest', [0, 0.25, 0], hips);
  add('upperChest', [0, 0.12, 0], chest);
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const upperLeg = add(`${side}UpperLeg`, [sign * 0.08, 0, 0], hips);
    const lowerLeg = add(`${side}LowerLeg`, [0, -0.35, 0], upperLeg);
    add(`${side}Foot`, [0, -0.415, 0], lowerLeg);
    const upperArm = add(`${side}UpperArm`, [sign * 0.2, 0, 0], chest);
    const lowerArm = add(`${side}LowerArm`, [sign * 0.22, 0, 0], upperArm);
    add(`${side}Hand`, [sign * 0.215, 0, 0], lowerArm);
  }
  root.updateMatrixWorld(true);
  return { root, bones };
}

test('entry IK places both feet and hands on their commanded world targets', () => {
  const { root, bones } = ikFixture();
  const pose = {
    hipsDrop: 0,
    leftFoot: [0.12, 0.15, 0.2], rightFoot: [-0.12, 0.15, -0.1],
    leftHand: [0.3, 1.05, 0.3], rightHand: [-0.3, 1.0, 0.2],
    legWeight: 1, armWeight: 1,
  };
  applyEntryPose(bones, pose, root);
  root.updateMatrixWorld(true);
  for (const [name, target] of [['leftFoot', pose.leftFoot], ['rightFoot', pose.rightFoot],
    ['leftHand', pose.leftHand], ['rightHand', pose.rightHand]]) {
    const position = bones[name].getWorldPosition(new Vector3());
    assert.ok(position.distanceTo(new Vector3(...target)) < 0.03,
      `${name} missed its target by ${position.distanceTo(new Vector3(...target))}`);
  }
});

test('crouching lowers the hips and bends both knees without moving the root', () => {
  const bones = fixture();
  const root = new Object3D();
  applyEntryPose(bones, { crouch: 1 });
  assert.ok(bones.hips.position.y < 0.65, `hips only dropped to ${bones.hips.position.y}`);
  assert.ok(angle(bones.leftUpperLeg, { quaternion: rotation(-72) }) < 0.05);
  assert.ok(angle(bones.leftLowerLeg, { quaternion: rotation(112) }) < 0.05);
  assert.equal(root.position.length(), 0);
});

test('the entering leg leads while the supporting leg stays under the body', () => {
  const bones = fixture();
  applyEntryPose(bones, { crouch: 0.75, leftLeg: 1, rightLeg: 0 });
  const left = bones.leftUpperLeg.quaternion.angleTo(rotation(-96));
  const right = bones.rightUpperLeg.quaternion.angleTo(rotation(-54));
  assert.ok(left < 0.05);
  assert.ok(right < 0.05);
  assert.ok(bones.leftUpperLeg.quaternion.angleTo(bones.rightUpperLeg.quaternion) > 0.5);
});

test('the final pose blends into a seated driving posture and forward arm reach', () => {
  const bones = fixture();
  applyEntryPose(bones, { seat: 1, reach: 0 });
  assert.ok(angle(bones.leftUpperLeg, { quaternion: rotation(-82) }) < 0.05);
  assert.ok(angle(bones.leftLowerLeg, { quaternion: rotation(82) }) < 0.05);
  assert.ok(angle(bones.chest, { quaternion: rotation(4) }) < 0.05);

  const reaching = fixture();
  applyEntryPose(reaching, { crouch: 0.4, reach: 1 });
  assert.ok(angle(reaching.leftUpperArm, { quaternion: rotation(-62) }) < 0.05);
  assert.ok(angle(reaching.leftLowerArm, { quaternion: rotation(-38) }) < 0.05);
});
