import { Quaternion, Vector3 } from 'three';

const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);
const q = new Quaternion();
const hipBasePosition = new WeakMap();
const lastWeight = new WeakMap();

function turn(bone, axis, angle) {
  if (!bone || !angle) return;
  q.setFromAxisAngle(axis, angle);
  bone.quaternion.multiply(q);
}

export function applyCatPose(bones, mode, weight, time) {
  if (!bones?.hips) return;
  const w = Math.max(0, Math.min(1, weight));
  const prev = lastWeight.get(bones.hips) || 0;
  // Called every walking frame with no cat pose active. Restoring the cached
  // hip position here would overwrite the bob the gait just wrote, freezing the
  // hips at whichever frame happened to be first — only restore when a pose was
  // actually applied on the previous call.
  if (!w && !prev) return;
  if (!hipBasePosition.has(bones.hips)) hipBasePosition.set(bones.hips, bones.hips.position.clone());
  const base = hipBasePosition.get(bones.hips);
  // A new pose starts from whatever the gait wrote this frame, not from the
  // height captured during some earlier interaction.
  if (w && !prev) base.copy(bones.hips.position);
  bones.hips.position.copy(base);
  lastWeight.set(bones.hips, w);
  if (!w) return;

  const crouch = (amount, asymmetry = 0, back = 0) => {
    bones.hips.position.y = base.y - 0.34 * amount * w;
    bones.hips.position.z = base.z - back * amount * w;
    turn(bones.leftUpperLeg, AXIS_X, -(0.78 + asymmetry) * amount * w);
    turn(bones.rightUpperLeg, AXIS_X, -0.78 * amount * w);
    turn(bones.leftLowerLeg, AXIS_X, (1.22 + asymmetry * 0.4) * amount * w);
    turn(bones.rightLowerLeg, AXIS_X, 1.22 * amount * w);
    turn(bones.leftFoot, AXIS_X, -0.42 * amount * w);
    turn(bones.rightFoot, AXIS_X, -0.42 * amount * w);
    turn(bones.leftUpperLeg, AXIS_Z, 0.18 * amount * w);
    turn(bones.rightUpperLeg, AXIS_Z, -0.18 * amount * w);
    turn(bones.leftLowerLeg, AXIS_Z, -0.12 * amount * w);
    turn(bones.rightLowerLeg, AXIS_Z, 0.12 * amount * w);
  };

  if (mode === 'pet') {
    const stroke = Math.sin(time * 3.2);
    crouch(1, 0.1, 0.22);
    // Additive rotation on both shoulders folded the arms into the torso and read
    // as a deformed body. The off hand stays exactly where the clip put it; only
    // the petting hand reaches forward, a little. The arm hangs down the local X
    // axis, so X is a twist; the forward swing is Y.
    turn(bones.rightUpperArm, AXIS_Y, (0.34 + stroke * 0.06) * w);
    turn(bones.rightLowerArm, AXIS_Y, 0.2 * w);
    turn(bones.spine, AXIS_X, 0.22 * w);
    turn(bones.chest, AXIS_X, 0.42 * w);
    turn(bones.chest, AXIS_Y, 0.1 * w);
    turn(bones.head, AXIS_X, 0.38 * w);
    turn(bones.head, AXIS_Z, (0.1 + stroke * 0.035) * w);
  } else if (mode === 'feed') {
    const offer = Math.sin(time * 2.8);
    crouch(0.78);
    turn(bones.rightUpperArm, AXIS_X, (1.36 + offer * 0.05) * w);
    turn(bones.rightUpperArm, AXIS_Z, -0.16 * w);
    turn(bones.rightLowerArm, AXIS_X, 0.34 * w);
    turn(bones.rightHand, AXIS_X, 0.18 * w);
    turn(bones.leftUpperArm, AXIS_X, 0.58 * w);
    turn(bones.leftLowerArm, AXIS_X, 0.66 * w);
    turn(bones.spine, AXIS_X, 0.1 * w);
    turn(bones.chest, AXIS_X, 0.32 * w);
    turn(bones.head, AXIS_X, 0.4 * w);
    turn(bones.head, AXIS_Y, -0.08 * w);
  } else if (mode === 'play') {
    const wave = Math.sin(time * 5.2);
    crouch(0.4);
    turn(bones.rightUpperArm, AXIS_Z, (-1.24 + wave * 0.3) * w);
    turn(bones.rightUpperArm, AXIS_X, 0.56 * w);
    turn(bones.rightLowerArm, AXIS_X, (0.68 + wave * 0.12) * w);
    turn(bones.rightHand, AXIS_Z, wave * 0.18 * w);
    turn(bones.leftUpperArm, AXIS_Z, 0.32 * w);
    turn(bones.leftUpperArm, AXIS_X, 0.24 * w);
    turn(bones.leftLowerArm, AXIS_X, 0.42 * w);
    turn(bones.spine, AXIS_Y, wave * 0.06 * w);
    turn(bones.chest, AXIS_Y, wave * 0.16 * w);
    turn(bones.chest, AXIS_X, 0.14 * w);
    turn(bones.head, AXIS_X, 0.2 * w);
    turn(bones.head, AXIS_Y, wave * 0.22 * w);
  }
}
