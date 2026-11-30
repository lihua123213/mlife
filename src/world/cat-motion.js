import { Quaternion, Vector3 } from 'three';

const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);
const BONES = {
  hips: 'j_hips_049_60',
  spine: 'j_spine_1_02_13',
  chest: 'j_chest_028_39',
  neck: 'j_neck_base_06_17',
  head: 'j_head_08_19',
  jaw: 'j_jaw_09_20',
  leftEar: 'j_l_ear_020_31',
  rightEar: 'j_r_ear_027_38',
  leftUpperFront: 'j_l_humerous_031_42',
  leftLowerFront: 'j_l_elbow_032_43',
  rightUpperFront: 'j_r_humerous_037_48',
  rightLowerFront: 'j_r_elbow_038_49',
  leftUpperBack: 'j_l_femur_050_61',
  leftLowerBack: 'j_l_knee_051_62',
  rightUpperBack: 'j_r_femur_055_66',
  rightLowerBack: 'j_r_knee_056_67',
  tail1: 'j_tail_1_043_54',
  tail2: 'j_tail_2_044_55',
  tail3: 'j_tail_3_045_56',
  tail4: 'j_tail_4_046_57',
  tail5: 'j_tail_5_047_58',
  tail6: 'j_tail_6_048_59',
};

export function createCatMotion(root, phase = 0) {
  const bones = {};
  for (const [key, name] of Object.entries(BONES)) {
    const bone = root.getObjectByName(name);
    if (bone) bones[key] = bone;
  }
  const rest = new Map();
  const current = new Map();
  const target = new Map();
  for (const bone of Object.values(bones)) {
    rest.set(bone, bone.quaternion.clone());
    current.set(bone, bone.quaternion.clone());
    target.set(bone, bone.quaternion.clone());
  }
  const hips = bones.hips;
  const baseHipY = hips?.position.y ?? 0;
  let hipY = baseHipY;
  let rootY = 0;
  let time = phase;
  const rotation = new Quaternion();

  function turn(key, pitch = 0, yaw = 0, roll = 0) {
    const quaternion = target.get(bones[key]);
    if (!quaternion) return;
    if (pitch) quaternion.multiply(rotation.setFromAxisAngle(AXIS_Z, pitch));
    if (yaw) quaternion.multiply(rotation.setFromAxisAngle(AXIS_Y, yaw));
    if (roll) quaternion.multiply(rotation.setFromAxisAngle(AXIS_X, roll));
  }

  function bend(key, amount) {
    turn(key, 0, 0, amount);
  }

  function tail(phase, lift = 0) {
    for (let i = 1; i <= 6; i++) {
      const sway = Math.sin(time * 2.1 - i * 0.42 + phase) * (0.07 + i * 0.012);
      turn(`tail${i}`, lift * i / 6, 0, sway);
    }
  }

  function update(state, dt, speed = 0) {
    time += dt;
    for (const bone of Object.values(bones)) target.get(bone).copy(rest.get(bone));
    let drop = 0;
    let bounce = 0;
    const breath = Math.sin(time * 2.2);
    const earTwitch = Math.pow(Math.max(0, Math.sin(time * 0.83 + 1.7)), 22);

    turn('chest', breath * 0.018);
    turn('head', 0, Math.sin(time * 0.57) * 0.07);
    turn('leftEar', 0, 0, earTwitch * 0.16);
    turn('rightEar', 0, 0, -earTwitch * 0.13);
    tail(0);

    if (state === 'sit') {
      drop = 0.11;
      turn('spine', -0.1);
      turn('chest', 0.14);
      turn('head', -0.08);
      turn('leftUpperBack', -0.62);
      turn('rightUpperBack', -0.62);
      bend('leftLowerBack', 1.02);
      bend('rightLowerBack', 1.02);
      turn('leftUpperFront', 0.06);
      turn('rightUpperFront', 0.06);
    } else if (state === 'groom') {
      turn('neck', 0.18, 0.22);
      turn('head', 0.52, 0.42, 0.13 + Math.sin(time * 2.8) * 0.06);
      turn('rightUpperFront', -0.95 + Math.sin(time * 3.1) * 0.08);
      bend('rightLowerFront', 0.82);
      turn('jaw', Math.sin(time * 9) * 0.09);
      turn('leftEar', 0, 0, -0.08);
    } else if (state === 'stretch') {
      drop = 0.035;
      const reach = Math.sin(Math.min(1, time % 3) * Math.PI / 2);
      turn('spine', -0.24 * reach);
      turn('chest', -0.16 * reach);
      turn('neck', 0.1);
      turn('head', -0.22 * reach);
      turn('leftUpperFront', -0.62 * reach);
      turn('rightUpperFront', -0.62 * reach);
      bend('leftLowerFront', 0.18);
      bend('rightLowerFront', 0.18);
      turn('leftUpperBack', 0.22);
      turn('rightUpperBack', 0.22);
    } else if (state === 'alert') {
      turn('neck', -0.08);
      turn('head', -0.2, Math.sin(time * 1.3) * 0.16);
      turn('leftEar', -0.08, 0, 0.14);
      turn('rightEar', -0.08, 0, -0.14);
      tail(0.4, -0.32);
    } else if (state === 'playful') {
      bounce = Math.abs(Math.sin(time * 4.6)) * 0.035;
      turn('chest', -0.12, Math.sin(time * 2.3) * 0.12);
      turn('head', -0.12, Math.sin(time * 2.3) * 0.24);
      turn('rightUpperFront', -1.05 + Math.sin(time * 5.2) * 0.28, 0, 0.24);
      bend('rightLowerFront', 0.65);
      turn('leftUpperBack', -0.18);
      turn('rightUpperBack', -0.18);
      bend('leftLowerBack', 0.32);
      bend('rightLowerBack', 0.32);
    } else if (state === 'walk') {
      const phase = time * 8.4;
      const stride = Math.min(1, 0.35 + speed * 1.4);
      const left = Math.sin(phase);
      const right = Math.sin(phase + Math.PI);
      bounce = Math.abs(Math.sin(phase)) * 0.025 * stride;
      drop = 0.012;
      turn('leftUpperBack', left * 0.46 * stride);
      turn('rightUpperBack', right * 0.46 * stride);
      bend('leftLowerBack', Math.max(0, -left) * 0.62 * stride);
      bend('rightLowerBack', Math.max(0, -right) * 0.62 * stride);
      turn('leftUpperFront', right * 0.38 * stride);
      turn('rightUpperFront', left * 0.38 * stride);
      bend('leftLowerFront', Math.max(0, left) * 0.45 * stride);
      bend('rightLowerFront', Math.max(0, right) * 0.45 * stride);
      turn('chest', 0.04, Math.sin(phase) * 0.035);
      turn('head', -0.04, Math.sin(phase) * -0.025);
      tail(phase * 0.15);
    } else if (state === 'eat') {
      drop = 0.045;
      turn('neck', 0.24);
      turn('head', 0.66 + Math.sin(time * 3.2) * 0.04);
      turn('jaw', Math.sin(time * 11) * 0.13);
      turn('leftUpperFront', -0.18);
      turn('rightUpperFront', -0.18);
      bend('leftLowerFront', 0.28);
      bend('rightLowerFront', 0.28);
      tail(0.8);
    } else if (state === 'pet') {
      drop = 0.025;
      turn('chest', 0.1, 0, -0.04);
      turn('neck', 0.08);
      turn('head', 0.12, 0, 0.2 + Math.sin(time * 2.4) * 0.08);
      turn('rightUpperFront', -0.72 + Math.sin(time * 3.4) * 0.08);
      bend('rightLowerFront', 0.55);
      turn('leftEar', 0, 0, 0.12);
      turn('rightEar', 0, 0, -0.1);
    } else if (state === 'play') {
      bounce = Math.abs(Math.sin(time * 5.8)) * 0.065;
      drop = 0.02;
      turn('chest', -0.1, Math.sin(time * 3.1) * 0.14);
      turn('head', -0.14, Math.sin(time * 3.1) * 0.28);
      turn('rightUpperFront', -1.12 + Math.sin(time * 6.2) * 0.34, 0, 0.28);
      bend('rightLowerFront', 0.68 + Math.sin(time * 6.2) * 0.16);
      turn('leftUpperFront', -0.28);
      turn('leftUpperBack', -0.2);
      turn('rightUpperBack', -0.2);
      bend('leftLowerBack', 0.36);
      bend('rightLowerBack', 0.36);
      tail(time * 0.2);
    }

    const alpha = 1 - Math.exp(-dt * 14);
    for (const bone of Object.values(bones)) {
      current.get(bone).slerp(target.get(bone), alpha);
      bone.quaternion.copy(current.get(bone));
    }
    if (hips) {
      hipY += (baseHipY - drop - hipY) * alpha;
      hips.position.y = hipY;
    }
    rootY += (bounce - rootY) * alpha;
    root.position.y += rootY;
  }

  return { update, bones };
}
