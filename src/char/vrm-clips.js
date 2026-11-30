// ---------------------------------------------------------------------------
// The character's motion comes from a baked clip set now, not from a solver.
// Xbot.glb carries idle / walk / run as skeletal animation (Mixamo skeleton, cm
// units under a 0.01 armature), and this module plays them and copies the pose
// onto our VRM. The old procedural gait is retired: nothing here plans a step,
// bends a knee or leans a trunk.
//
// Why the copy is a plain world-rotation transfer: both rigs are T-posed with
// every bone's local rotation at identity, so a bone's world rotation *is* its
// rotation away from rest. Copy the source bone's world rotation, bring it into
// the target's parent frame, and the target's own proportions decide where the
// limbs land — which is what keeps her walking on her legs and not the robot's.
//
// The pose is written into the NORMALIZED bones and three-vrm carries it to the
// raw skeleton and the skin through the same vrm.update() it always ran. That is
// why the hair still swings: spring bones, look-at and expressions are untouched.
//
// The clip's speeds are the authored ones (walk 1.55 m/s, run 3.60 m/s); the
// playback rate is scaled by the body's actual ground speed, so acceleration and
// the slowing at a wall stay in step with the feet instead of sliding.
//
// One exception: while she holds a snack the arms come off the clips and are
// commanded by snack-pose.js, because a bag has to be held at a place in her body
// rather than at an angle inherited from a robot's T-pose.
// ---------------------------------------------------------------------------

import { AnimationMixer, Group, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createSnackClipSet, createSnackPlayback } from './snack-clips.js';
import { createSnackPoseApplier } from './snack-pose.js';
import { applyEntryPose } from './entry-pose.js';
import { assetUrl } from '../core/asset-url.js';

// Parents first: a bone's local rotation is computed against its parent's world
// rotation, which therefore has to have been written already this frame.
const BONES = [
  ['mixamorig:Hips', 'hips'],
  ['mixamorig:Spine', 'spine'],
  ['mixamorig:Spine1', 'chest'],
  ['mixamorig:Spine2', 'upperChest'],
  ['mixamorig:Neck', 'neck'],
  ['mixamorig:Head', 'head'],

  ['mixamorig:LeftShoulder', 'leftShoulder'],
  ['mixamorig:LeftArm', 'leftUpperArm'],
  ['mixamorig:LeftForeArm', 'leftLowerArm'],
  ['mixamorig:LeftHand', 'leftHand'],
  ['mixamorig:RightShoulder', 'rightShoulder'],
  ['mixamorig:RightArm', 'rightUpperArm'],
  ['mixamorig:RightForeArm', 'rightLowerArm'],
  ['mixamorig:RightHand', 'rightHand'],

  // Mixamo gives four segments per finger, VRM three: the last one of each
  // chain is a tip marker and has nothing to drive.
  ['mixamorig:LeftHandThumb1', 'leftThumbMetacarpal'],
  ['mixamorig:LeftHandThumb2', 'leftThumbProximal'],
  ['mixamorig:LeftHandThumb3', 'leftThumbDistal'],
  ['mixamorig:LeftHandIndex1', 'leftIndexProximal'],
  ['mixamorig:LeftHandIndex2', 'leftIndexIntermediate'],
  ['mixamorig:LeftHandIndex3', 'leftIndexDistal'],
  ['mixamorig:LeftHandMiddle1', 'leftMiddleProximal'],
  ['mixamorig:LeftHandMiddle2', 'leftMiddleIntermediate'],
  ['mixamorig:LeftHandMiddle3', 'leftMiddleDistal'],
  ['mixamorig:LeftHandRing1', 'leftRingProximal'],
  ['mixamorig:LeftHandRing2', 'leftRingIntermediate'],
  ['mixamorig:LeftHandRing3', 'leftRingDistal'],
  ['mixamorig:LeftHandPinky1', 'leftLittleProximal'],
  ['mixamorig:LeftHandPinky2', 'leftLittleIntermediate'],
  ['mixamorig:LeftHandPinky3', 'leftLittleDistal'],
  ['mixamorig:RightHandThumb1', 'rightThumbMetacarpal'],
  ['mixamorig:RightHandThumb2', 'rightThumbProximal'],
  ['mixamorig:RightHandThumb3', 'rightThumbDistal'],
  ['mixamorig:RightHandIndex1', 'rightIndexProximal'],
  ['mixamorig:RightHandIndex2', 'rightIndexIntermediate'],
  ['mixamorig:RightHandIndex3', 'rightIndexDistal'],
  ['mixamorig:RightHandMiddle1', 'rightMiddleProximal'],
  ['mixamorig:RightHandMiddle2', 'rightMiddleIntermediate'],
  ['mixamorig:RightHandMiddle3', 'rightMiddleDistal'],
  ['mixamorig:RightHandRing1', 'rightRingProximal'],
  ['mixamorig:RightHandRing2', 'rightRingIntermediate'],
  ['mixamorig:RightHandRing3', 'rightRingDistal'],
  ['mixamorig:RightHandPinky1', 'rightLittleProximal'],
  ['mixamorig:RightHandPinky2', 'rightLittleIntermediate'],
  ['mixamorig:RightHandPinky3', 'rightLittleDistal'],

  ['mixamorig:LeftUpLeg', 'leftUpperLeg'],
  ['mixamorig:LeftLeg', 'leftLowerLeg'],
  ['mixamorig:LeftFoot', 'leftFoot'],
  ['mixamorig:LeftToeBase', 'leftToes'],
  ['mixamorig:RightUpLeg', 'rightUpperLeg'],
  ['mixamorig:RightLeg', 'rightLowerLeg'],
  ['mixamorig:RightFoot', 'rightFoot'],
  ['mixamorig:RightToeBase', 'rightToes'],
];

// GLTFLoader strips the characters a property binding cannot use, so the Mixamo
// namespace arrives as `mixamorigHips`, not `mixamorig:Hips`. Try the file's own
// spelling first, then the sanitised one.
const lookup = (root, name) => root.getObjectByName(name)
  || root.getObjectByName(name.replace(/[[\].:\/]/g, ''));

// Two corrections to what the clips themselves bring: the walk keeps the arms
// further off the body than she should, and the idle plants the feet wider than
// her stance. Both are adductions — a turn about the body's forward axis — so
// each is applied per limb chain, to the whole chain at once: rotating a thigh
// and not the shin behind it only folds the knee.
const ARM_IN = 0.12;   // rad, about 7 degrees, at walking pace
const LEG_IN = 0.10;   // rad, at standing

// The clip rocks the clavicles and twists the chest harder than she should.
// These scale how much of each bone's rotation *relative to the pelvis* is kept:
// 1 is the clip as authored, 0 is no rotation at all. Only these three bones —
// the arms still swing on top of them, because their own channels are untouched.
const SHOULDER_KEEP = 0.5;
const CHEST_KEEP = { chest: 0.85, upperChest: 0.72 };
const IDENTITY = new Quaternion();
const ARM_CHAIN = /^(left|right)(UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Little)/;
const LEG_CHAIN = /^(left|right)(UpperLeg|LowerLeg|Foot|Toes)/;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const hairSpringChains = new WeakMap();
const LONG_REAR_HAIR = /_Hair\d+_(?:0[5-9]|10)$/;

function hairDepth(joint) {
  let depth = 0;
  for (let parent = joint.bone.parent; parent; parent = parent.parent) depth++;
  return depth;
}

export function prepareHairSprings(vrm) {
  const manager = vrm?.springBoneManager;
  if (!manager || hairSpringChains.has(manager)) return;
  const chains = Array.from(manager.joints)
    .filter((joint) => LONG_REAR_HAIR.test(joint.bone?.name || ''))
    .map((joint) => ({ joint, rest: joint.bone.quaternion.clone() }))
    .sort((a, b) => hairDepth(a.joint) - hairDepth(b.joint));
  hairSpringChains.set(manager, chains);
}

export function limitHairSprings(vrm, speed) {
  const manager = vrm?.springBoneManager;
  const chains = manager && hairSpringChains.get(manager);
  if (!chains) return;
  const moving = Math.abs(speed) > 0.1;
  const run = smooth(1.4, 3.2, moving ? Math.max(3.2, Math.abs(speed)) : 0);
  if (run <= 0) return;
  const maxAngle = (75 - 55 * run) * Math.PI / 180;
  let changed = false;
  for (const { joint, rest } of chains) {
    const angle = joint.bone.quaternion.angleTo(rest);
    if (angle <= maxAngle + 1e-6) continue;
    joint.bone.quaternion.slerp(rest, 1 - maxAngle / angle);
    joint.bone.updateMatrix();
    joint.bone.updateWorldMatrix(false, false);
    changed = true;
  }
  if (changed) vrm.scene.updateMatrixWorld(true);
}

const SEAT_X = new Vector3(1, 0, 0);
const _seatQ = new Quaternion();
const _seatTarget = new Quaternion();

export function applySeatedPose(bones, { weight, angle, pump }) {
  if (weight <= 0) return;
  const sway = Math.max(-1, Math.min(1, Math.sin(angle)));
  const kick = Math.max(0, Math.min(1, pump));
  const thigh = (-82 - 7 * sway - 9 * kick) * Math.PI / 180;
  for (const side of ['left', 'right']) {
    const upper = bones[`${side}UpperLeg`];
    const lower = bones[`${side}LowerLeg`];
    const foot = bones[`${side}Foot`];
    if (upper) {
      _seatQ.setFromAxisAngle(SEAT_X, thigh);
      upper.quaternion.slerp(_seatQ, weight);
    }
    if (lower) {
      _seatQ.setFromAxisAngle(SEAT_X, -thigh);
      lower.quaternion.slerp(_seatQ, weight);
    }
    if (foot) foot.quaternion.slerp(IDENTITY, weight);
  }
  const lean = (4 + 2 * sway) * Math.PI / 180;
  for (const name of ['chest', 'upperChest']) {
    const bone = bones[name];
    if (!bone) continue;
    _seatQ.setFromAxisAngle(SEAT_X, lean * (name === 'chest' ? 1 : 0.5));
    _seatTarget.copy(bone.quaternion).multiply(_seatQ);
    bone.quaternion.slerp(_seatTarget, weight);
  }
  for (const side of ['left', 'right']) {
    for (const [part, degrees] of [['UpperArm', -8], ['LowerArm', -12]]) {
      const bone = bones[`${side}${part}`];
      if (!bone) continue;
      _seatQ.setFromAxisAngle(SEAT_X, degrees * Math.PI / 180);
      _seatTarget.copy(bone.quaternion).multiply(_seatQ);
      bone.quaternion.slerp(_seatTarget, weight);
    }
  }
}

export async function createClipWalker(vrm, {
  url = assetUrl('models/Xbot.glb'),
  walkSpeed = 1.55,
  runSpeed = 3.6,
} = {}) {
  const gltf = await new GLTFLoader().loadAsync(url);
  const src = gltf.scene;
  src.updateMatrixWorld(true);

  const bones = [];
  const missing = [];
  for (const [mixamo, name] of BONES) {
    const s = lookup(src, mixamo);
    const n = vrm.humanoid.getNormalizedBoneNode(name);
    if (s && n) bones.push({ s, n, name });
    else missing.push(mixamo);
  }
  if (missing.length) console.warn(`[clips] ${missing.length} bones unmatched: ${missing.slice(0, 6).join(', ')}…`);

  const mixer = new AnimationMixer(src);
  const actions = {};
  for (const clip of gltf.animations) {
    const a = mixer.clipAction(clip);
    a.play();
    a.setEffectiveWeight(0);
    actions[clip.name.toLowerCase()] = a;
  }
  const idle = actions.idle;
  const walk = actions.walk;
  const run = actions.run;
  if (!idle || !walk || !run) {
    console.warn('[clips] expected idle / walk / run, found', Object.keys(actions).join(', '));
  }
  const snackPlayback = createSnackPlayback(mixer, {
    base: { idle, walk, run },
    clips: createSnackClipSet(gltf.animations),
    walkSpeed,
    runSpeed,
  });

  // The clip bobs the hips, and that bob is what keeps the soles on the ground
  // through a stride. Read the source's units once: its skeleton is authored in
  // centimetres under a 0.01 armature, so the local translation needs the
  // armature's own scale before it means metres.
  const hips = bones.find((b) => b.name === 'hips');
  let bobScale = 1;
  let hipsRestLocalY = 0;
  let dstHipsRest = null;
  if (hips) {
    hipsRestLocalY = hips.s.position.y;
    const worldY = hips.s.getWorldPosition(new Vector3()).y;
    const srcToWorld = Math.abs(hipsRestLocalY) > 1e-6 ? worldY / hipsRestLocalY : 1;
    dstHipsRest = hips.n.position.clone();
    // ...and then onto our body, which is shorter than the robot's 1.70 m.
    bobScale = worldY > 0.1 ? (dstHipsRest.y / worldY) * srcToWorld : srcToWorld;
  }

  const root = new Group();
  root.name = 'girl';
  root.add(vrm.scene);
  prepareHairSprings(vrm);
  const poseBones = Object.fromEntries(bones.map((bone) => [bone.name, bone.n]));
  // The snack performance is commanded in her own body frame, so it is written
  // onto the normalized bones after the clip pose — the same slot the seated
  // pose uses — rather than retargeted from the robot's arm angles.
  const applySnackPose = createSnackPoseApplier({ bones: poseBones, root });
  const seatHipOffset = new Vector3();
  if (hips) {
    root.updateMatrixWorld(true);
    seatHipOffset.copy(root.worldToLocal(hips.n.getWorldPosition(new Vector3())));
  }
  let seated = false;
  let seatTime = 0;
  let seatWeight = 0;
  let pump = 0;
  let swingAngle = 0;
  const seatPosition = new Vector3();
  const seatTargetPosition = new Vector3();
  const seatQuaternion = new Quaternion();
  const entryPosition = new Vector3();
  const entryQuaternion = new Quaternion();
  const _seatOffset = new Vector3();
  const _seatUp = new Vector3();

  const state = { speed: 0, target: 0, turn: 0, heading: 0, time: 0 };
  const _q = new Quaternion();
  const _pq = new Quaternion();
  const _hipW = new Quaternion();   // our pelvis, in world
  const _sq = new Quaternion();     // the clip's pelvis, inverted
  const _armL = new Quaternion();
  const _armR = new Quaternion();
  const _legL = new Quaternion();
  const _legR = new Quaternion();
  const _fwd = new Vector3();

  function place(x, y, z) { root.position.set(x, y, z); }

  function setSeated(on, pose) {
    if (on) snackPlayback.setMode(null);
    if (on && !seated) {
      entryPosition.copy(root.position);
      entryQuaternion.copy(root.quaternion);
      seatTime = 0;
    }
    seated = !!on;
    if (!seated) {
      seatWeight = 0;
      pump = 0;
      state.speed = state.target = state.turn = 0;
      return;
    }
    if (pose) {
      seatPosition.copy(pose.position);
      seatQuaternion.copy(pose.quaternion);
      swingAngle = pose.angle || 0;
    }
  }

  function update(dt) {
    dt = Math.min(Math.max(dt, 1e-4), 1 / 20);
    state.time += dt;
    state.speed += (state.target - state.speed) * Math.min(1, dt * 8);
    state.heading += state.turn * dt;
    if (seated) {
      state.speed = state.target = state.turn = 0;
      seatTime += dt;
      seatWeight = smooth(0, 0.35, seatTime);
      _seatOffset.copy(seatHipOffset).applyQuaternion(seatQuaternion);
      _seatUp.set(0, 1, 0).applyQuaternion(seatQuaternion);
      seatTargetPosition.copy(seatPosition).addScaledVector(_seatUp, 0.10).sub(_seatOffset);
      root.position.lerpVectors(entryPosition, seatTargetPosition, seatWeight);
      root.quaternion.slerpQuaternions(entryQuaternion, seatQuaternion, seatWeight);
    } else {
      root.rotation.set(0, state.heading, 0);
    }

    const v = Math.abs(state.speed);
    const up = smooth(0.04, 0.5, v);        // standing -> walking

    // Adduction weights: arms while walking, legs while standing, each faded
    // with the state so nothing pops as she starts or stops.
    const armW = up * (1 - smooth(2.2, 3.2, v));
    const legW = 1 - up;
    _fwd.set(Math.sin(state.heading), 0, Math.cos(state.heading));
    _armL.setFromAxisAngle(_fwd, -ARM_IN * armW);
    _armR.setFromAxisAngle(_fwd, ARM_IN * armW);
    _legL.setFromAxisAngle(_fwd, -LEG_IN * legW);
    _legR.setFromAxisAngle(_fwd, LEG_IN * legW);
    snackPlayback.update(dt, v);

    mixer.update(dt);
    src.updateMatrixWorld(true);

    // Pose is transferred in the HIPS' frame, not the world's. Copying world
    // rotations outright bakes the clip's own facing into her: turning the root
    // divides that same rotation back out of the parent chain, so she keeps
    // pointing where the clip points and never turns. The pelvis therefore takes
    // the clip's local rotation (a pose, not a heading), and every other bone
    // asks only how it sits relative to the pelvis — which our own pelvis, root
    // rotation and all, then carries.
    if (hips) {
      hips.n.quaternion.copy(hips.s.quaternion);
      hips.n.updateMatrixWorld(true);
      hips.n.getWorldQuaternion(_hipW);
      hips.s.getWorldQuaternion(_sq).invert();
    }
    for (const b of bones) {
      if (b === hips) continue;
      b.s.getWorldQuaternion(_q);
      if (hips) {
        _q.premultiply(_sq);      // into the source's hip frame
        // Damped on the way through: shoulders most, chest a little, so the
        // torso stops rocking with every step.
        const keep = b.name === 'leftShoulder' || b.name === 'rightShoulder'
          ? SHOULDER_KEEP
          : CHEST_KEEP[b.name];
        if (keep !== undefined) _q.slerp(IDENTITY, 1 - keep);
        _q.premultiply(_hipW);    // ...and out through ours
      }
      // The stance corrections, applied to the whole chain so the limb stays one
      // piece: a thigh turned in without its shin folds the knee.
      if (ARM_CHAIN.test(b.name)) _q.premultiply(b.name.startsWith('left') ? _armL : _armR);
      else if (LEG_CHAIN.test(b.name)) _q.premultiply(b.name.startsWith('left') ? _legL : _legR);

      const parent = b.n.parent;
      if (parent) {
        parent.getWorldQuaternion(_pq).invert();
        _q.premultiply(_pq);
      }
      b.n.quaternion.copy(_q);
    }

    if (seated) {
      applySeatedPose(poseBones, { weight: seatWeight, angle: swingAngle, pump });
      pump = Math.max(0, pump - dt * 3.2);
    }
    if (hips && dstHipsRest) {
      const bob = (hips.s.position.y - hipsRestLocalY) * bobScale;
      hips.n.position.set(dstHipsRest.x, dstHipsRest.y + bob, dstHipsRest.z);
    }
    // Solved against the skeleton as the gait left it this frame, hips bob
    // included, so the elbow is bent for the shoulder she actually has.
    applySnackPose({ mode: snackPlayback.mode, phase: snackPlayback.phase, weight: snackPlayback.weight });

    // normalized -> raw skeleton, then expressions, look-at and the hair springs.
    vrm.update(dt);
    // Root acceleration can throw every long strand past 90 degrees; cap only
    // that excess so the springs keep moving without forming a rigid wake.
    limitHairSprings(vrm, state.speed);
    return state.time;
  }

  function updateEntry(dt, pose = {}) {
    state.target = Math.max(0, pose.walkSpeed || 0);
    if (Number.isFinite(pose.heading)) {
      const error = Math.atan2(Math.sin(pose.heading - state.heading), Math.cos(pose.heading - state.heading));
      state.turn = Math.max(-3.4, Math.min(3.4, error * 9));
    } else {
      state.turn = Math.max(-3.4, Math.min(3.4, pose.turn || 0));
    }
    update(dt);
    applyEntryPose(poseBones, pose, root);
    vrm.update(0);
  }

  function settle() {
    state.speed = 0;
    state.target = 0;
    state.turn = 0;
  }

  return {
    root,
    vrm,
    state,
    bones,
    place,
    update,
    updateEntry,
    settle,
    setSpeed(v) { state.target = v; },
    setTurn(v) { state.turn = v; },
    setHeading(v) { state.heading = v; },
    setSeated,
    setSnack(mode) { snackPlayback.setMode(mode); },
    getSnackWeight() { return snackPlayback.weight; },
    kick() { if (seated) pump = 1; },
  };
}