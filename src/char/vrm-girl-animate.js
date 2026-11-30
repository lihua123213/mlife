// ---------------------------------------------------------------------------
// Locomotion for the VRM girl, driven by @drawcall/animate.
//
// The library owns a procedural humanoid skeleton and carries the rig's bones on
// it: each VRM normalized bone is re-parented onto the matching joint and
// renamed `rigged <joint>`. Our model's skin is driven by the RAW skeleton, so
// after every solve this file copies the solved pose onto it. three-vrm's own
// humanoid.update() cannot do that copy any more — it assumes the normalized
// bones are still where it built them, and the library has moved them under
// joints of its own. So autoUpdateHumanBones goes off and the copy lives here.
//
// The copy has two halves, and getting either one wrong is visible:
//
//   1. THE OFFSET, found once at construction. The library re-orients every rig
//      bone so the direction to its child points straight down — a frame it
//      invents, with a roll that means nothing to the model. The model's own
//      rest orientation is swung onto that direction once, and from then on that
//      is the pose angle zero means. Swing only: the model keeps its roll, so
//      the neck is not turned half a turn round and the head stays on top.
//
//   2. THE DELTA, applied every frame. rigWorld · rigRest⁻¹ is exactly the turn
//      the joint has made since construction — yaw, pitch and roll alike, and
//      including everything the bone above it did. Carried onto the corrected
//      rest, it reproduces the solve. Dropping it (i.e. matching directions
//      only) throws away the pelvis yaw and the legs drift 7 cm apart.
//
// Leaves — head, hands, feet — have no child to take a direction from, so their
// offset is the raw rest itself; the delta still carries the whole parent chain,
// which is what makes a hand follow the arm it hangs from.
//
// Nothing here poses a limb by hand. The planner is told where the body should
// be and how it moves, and every joint angle comes out of one solve.
// ---------------------------------------------------------------------------

import { Group, Quaternion, Vector3 } from 'three';
import { Humanoid, LocomotionPlanner, solve } from '@drawcall/animate';

// Body joint -> VRM human bone. Parents first: a child's copy reads its parent's
// world rotation, so the parent has to be written before the child is measured.
const JOINTS = [
  ['pelvis', 'hips'],
  ['spine', 'spine'],
  ['chest', 'chest'],
  ['neck', 'neck'],
  ['head', 'head'],
  ['shoulderL', 'leftShoulder'], ['shoulderR', 'rightShoulder'],
  ['upperArmL', 'leftUpperArm'], ['upperArmR', 'rightUpperArm'],
  ['forearmL', 'leftLowerArm'], ['forearmR', 'rightLowerArm'],
  ['handL', 'leftHand'], ['handR', 'rightHand'],
  ['thighL', 'leftUpperLeg'], ['thighR', 'rightUpperLeg'],
  ['shinL', 'leftLowerLeg'], ['shinR', 'rightLowerLeg'],
  ['footL', 'leftFoot'], ['footR', 'rightFoot'],
];

// Where each bone points on the library's side and on the model's. A bone with
// no entry on the library's side is a leaf and gets no direction of its own.
const CHILD = {
  pelvis: 'spine',
  spine: 'chest',
  chest: 'neck',
  neck: 'head',
  shoulderL: 'upperArmL', upperArmL: 'forearmL', forearmL: 'handL',
  shoulderR: 'upperArmR', upperArmR: 'forearmR', forearmR: 'handR',
  thighL: 'shinL', shinL: 'footL',
  thighR: 'shinR', shinR: 'footR',
};
const RAW_CHILD = {
  hips: 'spine',
  spine: 'chest',
  chest: 'neck',
  neck: 'head',
  leftShoulder: 'leftUpperArm', leftUpperArm: 'leftLowerArm', leftLowerArm: 'leftHand',
  rightShoulder: 'rightUpperArm', rightUpperArm: 'rightLowerArm', rightLowerArm: 'rightHand',
  leftUpperLeg: 'leftLowerLeg', leftLowerLeg: 'leftFoot',
  rightUpperLeg: 'rightLowerLeg', rightLowerLeg: 'rightFoot',
};

// How far the ground point may move between two frames before it is a teleport
// rather than a step. A preset jump or a hotspot move is metres; a stride at
// 1.1 m/s over a 20 ms frame is under 3 cm.
const TELEPORT = 0.6;
const IDENTITY = new Quaternion();

// A ceiling on how far a joint may turn in one frame — not a smoother. At the
// frame rate this scene runs, the gait's own fastest knee turn is about twenty
// degrees, and a tighter clamp than this measurably drags the planted foot (a
// 14-degree clamp let the sole slide 54 mm a frame against 13 mm of natural
// heel-to-ball roll). So the number sits above anything the planner asks for in
// normal running and only catches the pathological frame: a hitch, a teleport,
// or a ground query that changed its answer mid-solve.
const MAX_STEP_DEG = 30;

// The track. Left alone, the planner lands each foot under its own hip — two
// parallel lines a hip-width apart. A person walks with the feet close to one
// line, so both legs are swung inward about the forward axis by this much. The
// thigh and the shin take the turn (the sole keeps its own orientation, so it
// stays flat); the ankle absorbs the rest. Because the angle is constant, a
// planted foot does not move during its stance — it is simply planted nearer
// the middle, which is the point.
//
// plant() is not the tool for this: it wants a foot reserved a full step ahead
// and refuses a mid-swing change (every call was rejected here).
const ADDUCT = 0.06;

// Where the toes point. The model binds with the feet turned out; left alone
// that is what a front view shows — a duck stance, and narrow legs under it read
// as bow-legged. The foot's yaw is re-aimed at the body's forward (with a
// touch of toe-in, which is what the reference walk does) about the vertical,
// so the sole stays flat and only the heading changes.
const TOE_IN = 0.07;

// The elbow. Left to the library the arm only bends once it has decided she is
// running outright — 31 degrees at two metres a second, 85 at two-eight — so the
// whole acceleration and every moment something slows her down reads as a
// straight-armed walk. The bend is therefore topped up here from the speed
// alone: measured against the pose that was actually solved, rotated about the
// elbow's own hinge, so the library's swing is kept and only the shortfall is
// added.
const ELBOW_WALK = 0.26;   // rad — what the library already gives at walking pace
const ELBOW_RUN = 1.50;    // rad — a runner's arm, about 86 degrees
const ELBOW_FROM = 1.5;    // m/s where topping up starts
const ELBOW_FULL = 2.4;    // ...and where it is complete

// Running leans the trunk. The planner does some of it (about seven degrees at
// three metres a second); a person running leans nearer fifteen, and the
// difference is most of what separates "jogging" from "walking fast" in a side
// view. Added as a world-space pitch on the bones above the hips, faded in with
// speed so a walk keeps the planner's own upright posture.
const RUN_LEAN = 0.10;
const LEANED = new Set([
  'spine', 'chest', 'neck',
  'shoulderL', 'shoulderR', 'upperArmL', 'upperArmR',
  'forearmL', 'forearmR', 'handL', 'handR',
]);

export function createWalker(vrm, { stepHeight = 0.30, groundHeight = null, crouch = 0.04 } = {}) {
  const root = new Group();
  root.name = 'girl';
  root.add(vrm.scene);

  // The rig has to be unscaled, in its T-pose and facing +Z when the body
  // measures it: proportions, joint limits and the neutral pose are read off
  // the bones once, here. Scaling the scene under her afterwards would make her
  // take native-metre steps on scaled legs.
  //
  // three-vrm names its normalized bones "Normalized_<raw export name>", and the
  // library finds a rig's bones by the plain VRM humanoid names ("hips", "spine",
  // "leftUpperArm" …). Renaming them once here is what lets the two speak.
  for (const name of Object.keys(vrm.humanoid.humanBones)) {
    const normalized = vrm.humanoid.getNormalizedBoneNode(name);
    if (normalized) normalized.name = name;
  }

  root.updateMatrixWorld(true);

  // Scratch, shared by construction and by every frame's copy.
  const _wq = new Quaternion();
  const _pq = new Quaternion();
  const _dq = new Quaternion();
  const _sq = new Quaternion();
  const _adduct = new Quaternion();
  const _fwd = new Vector3();
  const _right = new Vector3();
  const _axis = new Vector3();
  const _fixes = { L: new Quaternion(), R: new Quaternion() };
  const _fixed = { L: false, R: false };
  let leanNow = 0;
  const _v1 = new Vector3();
  const _v2 = new Vector3();
  const _wp = new Vector3();

  // The model's rest pose, read before anything moves: each bone's orientation
  // and, where it has a child, the direction it points. This is the half the
  // library cannot give us.
  const rest = [];
  for (const [joint, vrmName] of JOINTS) {
    const rawBone = vrm.humanoid.getRawBoneNode(vrmName);
    if (!rawBone) continue;
    rawBone.updateWorldMatrix(true, false);
    const rawRest = rawBone.getWorldQuaternion(new Quaternion());
    let rawDir = null;
    const childName = RAW_CHILD[vrmName];
    const rawChild = childName ? vrm.humanoid.getRawBoneNode(childName) : null;
    if (rawChild && CHILD[joint]) {
      rawChild.updateWorldMatrix(true, false);
      rawDir = rawChild.getWorldPosition(new Vector3())
        .sub(rawBone.getWorldPosition(new Vector3()));
      if (rawDir.lengthSq() > 1e-10) rawDir.normalize(); else rawDir = null;
    }
    // Where the toes point, in the foot's own frame: the direction to its first
    // bone child. Read at rest, constant thereafter.
    let toeLocal = null;
    if (joint === 'footL' || joint === 'footR') {
      const toe = rawBone.children.find((c) => c.isBone);
      if (toe) {
        toe.updateWorldMatrix(true, false);
        const d = toe.getWorldPosition(new Vector3()).sub(rawBone.getWorldPosition(new Vector3()));
        if (d.lengthSq() > 1e-10) toeLocal = d.normalize().applyQuaternion(rawRest.clone().invert());
      }
    }
    // The same direction, but in the bone's own frame, so a pose can be asked
    // which way the bone points without reading the scene graph back.
    const dirLocal = rawDir ? rawDir.clone().applyQuaternion(rawRest.clone().invert()) : null;
    rest.push({ joint, vrmName, rawBone, rawRest, rawDir, dirLocal, toeLocal });
  }

  const body = new Humanoid({ rig: vrm.scene });
  root.add(body.root);

  // Library defaults are its own tuned values; the only knob this site changes
  // is how high a foot may stand, taken from walk.js's collider tolerance.
  const locomotion = new LocomotionPlanner(body, {
    acceleration: 35,
    gravity: 9.81,
    stepHeight,
    hipSwing: 1,
    shoulderSwing: 1,
    armSpread: 0.1,
  });

  vrm.humanoid.autoUpdateHumanBones = false;

  const pairs = [];
  const byJoint = new Map();
  for (const r of rest) {
    const rigBone = root.getObjectByName(`rigged ${r.joint}`);
    if (!rigBone) continue;
    pairs.push({
      joint: r.joint,
      rigBone,
      rawBone: r.rawBone,
      rawRest: r.rawRest,
      rawDir: r.rawDir,
      dirLocal: r.dirLocal,
      toeLocal: r.toeLocal,
      world: new Quaternion(),
      hips: r.vrmName === 'hips',
      rigRest: rigBone.getWorldQuaternion(new Quaternion()),
      // Filled in below, once every rig bone is findable.
      poseZero: r.rawRest.clone(),
    });
    byJoint.set(r.joint, pairs[pairs.length - 1]);
  }
  // The offset: swing the model's rest orientation onto the direction the
  // library gave the bone at construction. A bone with a child has that
  // direction to work from; a leaf does not, and takes the swing of the bone it
  // hangs from — the forearm's swing is what drops the hand from a sideways
  // paddle to hanging down, since both start out sideways in the T-pose.
  const PARENT_OF = {};
  for (const [parent, child] of Object.entries(CHILD)) PARENT_OF[child] = parent;
  for (const p of pairs) {
    p.parent = byJoint.get(PARENT_OF[p.joint]) ?? null;
    // The forearm's elbow correction is measured against the upper arm.
    if (p.joint === 'forearmL' || p.joint === 'forearmR') {
      p.upper = byJoint.get(p.joint.replace('forearm', 'upperArm')) ?? null;
    }
  }

  for (const p of pairs) {
    const child = p.child = byJoint.get(CHILD[p.joint]) ?? null;
    if (!child || !p.rawDir) continue;
    p.rigBone.getWorldPosition(_v1);
    child.rigBone.getWorldPosition(_v2);
    _v2.sub(_v1);
    if (_v2.lengthSq() < 1e-10) continue;
    p.offset = new Quaternion().setFromUnitVectors(p.rawDir, _v2.normalize());
    p.poseZero.copy(p.offset).multiply(p.rawRest);
  }
  // Second pass, leaves only: both JOINTS and this list are parents first, so
  // the bone above is already decided.
  for (const p of pairs) {
    if (p.offset) continue;
    const above = p.parent?.offset ?? null;
    p.poseZero.copy(above ?? IDENTITY).multiply(p.rawRest);
  }
  if (pairs.length !== JOINTS.length) {
    console.warn(`[avatar] gait rig: ${pairs.length} of ${JOINTS.length} bones bound`);
  }

  // Hairs and skirt are spring bones authored for a model standing in a viewer:
  // stiff, no gravity. In motion they jitter and fly outward. Scale the whole
  // set down and give it gravity, the way the hand-authored walk did.
  if (vrm.springBoneManager) {
    const down = new Vector3(0, -1, 0);
    for (const j of vrm.springBoneManager.joints) {
      const s = j.settings;
      s.stiffness *= 0.34;
      s.dragForce *= 0.62;
      s.gravityPower = Math.max(0.05, s.gravityPower * 2.6);
      s.gravityDir = s.gravityDir || down.clone();
    }
  }

  const state = {
    speed: 0,        // m/s, eased — what avatar.moving reads
    target: 0,       // m/s asked for this frame
    turn: 0,         // rad/s
    heading: 0,      // rad about +Y, 0 = +Z (VRM's own forward)
    time: 0,
  };

  const pos = new Vector3();     // ground point under the pelvis, world
  const prev = new Vector3();
  const vel = new Vector3();     // m/s, world
  let placed = false;
  let ground = groundHeight;
  // A standing leg that locks dead straight reads as stiff — a person walks
  // with the knee five to fifteen degrees bent at contact and never snaps it
  // to zero. The planner takes that as a crouch depth (0 = locked, 1 = folded);
  // a little of it lowers the pelvis and folds the stance knee with it.
  let crouchDepth = crouch;
  // False until the first solve has landed and after every teleport: the joint
  // easing only makes sense from a pose that was already being drawn.
  let steady = false;

  // Copy the solved pose onto the skeleton the skin actually uses. Everything is
  // computed in world space and brought into the raw bone's parent frame, so the
  // 180-degree VRM0 fix and any parent offset cancel out.
  function syncRig() {
    _fixed.L = false;
    _fixed.R = false;
    for (const p of pairs) {
      // delta = rigWorld · rigRest⁻¹, the turn this joint has made since
      // construction. The order matters: written the other way round it is a
      // conjugation by the rest frame, which is only harmless for bones whose
      // rest orientation shares the turn's axis (an upright torso). On the arms,
      // whose rest is a T-pose, it flips them a hundred and seventy degrees.
      p.rigBone.getWorldQuaternion(_wq);
      _dq.copy(p.rigRest).invert();
      _wq.multiply(_dq);
      // … applied to the pose angle zero means for this model.
      _wq.multiply(p.poseZero);
      // Narrow track: both leg bones take a constant turn about the forward
      // axis, so the sole lands near the middle line instead of under the hip.
      if (p.joint === 'thighL' || p.joint === 'shinL' || p.joint === 'thighR' || p.joint === 'shinR') {
        _fwd.set(Math.sin(state.heading), 0, Math.cos(state.heading));
        _adduct.setFromAxisAngle(_fwd, (p.joint.endsWith('L') ? -1 : 1) * ADDUCT);
        _wq.premultiply(_adduct);
      }
      // The run's forward lean, on every bone above the hips so the trunk, head
      // and arms tip as one piece. The head is left out: a runner's head stays
      // up and the neck does the bend.
      if (leanNow > 0 && LEANED.has(p.joint)) {
        _right.set(Math.cos(state.heading), 0, -Math.sin(state.heading));
        _adduct.setFromAxisAngle(_right, leanNow);
        _wq.premultiply(_adduct);
      }
      // Elbow top-up: how much more bend the runner's arm should have than the
      // pose that was solved, turned about the elbow's own hinge so the
      // library's swing survives. The hand takes the same turn, or the wrist
      // breaks.
      if ((p.joint === 'forearmL' || p.joint === 'forearmR') && p.upper) {
        const t = Math.min(1, Math.max(0, (Math.abs(state.speed) - ELBOW_FROM) / (ELBOW_FULL - ELBOW_FROM)));
        if (t > 0 && p.dirLocal && p.upper.dirLocal) {
          const want = ELBOW_WALK + (ELBOW_RUN - ELBOW_WALK) * t;
          _v1.copy(p.upper.dirLocal).applyQuaternion(p.upper.world).normalize();
          _v2.copy(p.dirLocal).applyQuaternion(_wq).normalize();
          const have = Math.acos(Math.min(1, Math.max(-1, _v1.dot(_v2))));
          const need = Math.min(0.5, want - have);
          if (need > 0.01) {
            _axis.crossVectors(_v1, _v2);
            if (_axis.lengthSq() < 1e-8) _right.set(Math.cos(state.heading), 0, -Math.sin(state.heading)), _axis.copy(_right);
            _axis.normalize();
            const side = p.joint.endsWith('L') ? 'L' : 'R';
            _fixes[side].setFromAxisAngle(_axis, need);
            _fixed[side] = true;
            _wq.premultiply(_fixes[side]);
          }
        }
      }
      p.world.copy(_wq);
      if (p.joint === 'handL' || p.joint === 'handR') {
        const side = p.joint.endsWith('L') ? 'L' : 'R';
        if (_fixed[side]) _wq.premultiply(_fixes[side]);
      }
      // Toes forward (see TOE_IN). Yaw only, about the vertical, so the sole
      // stays flat on the ground.
      if (p.toeLocal && (p.joint === 'footL' || p.joint === 'footR')) {
        _v1.copy(p.toeLocal).applyQuaternion(_wq);
        _v1.y = 0;
        if (_v1.lengthSq() > 1e-8) {
          _v1.normalize();
          const h = state.heading + (p.joint.endsWith('L') ? -1 : 1) * TOE_IN;
          _v2.set(Math.sin(h), 0, Math.cos(h));
          _axis.crossVectors(_v1, _v2);
          const chord = _axis.length();
          if (chord > 1e-4) {
            _axis.normalize();
            _wq.premultiply(_adduct.setFromAxisAngle(_axis, Math.asin(Math.min(1, chord))));
          }
        }
      }
      const parent = p.rawBone.parent;
      if (parent) {
        parent.updateWorldMatrix(true, false);
        parent.getWorldQuaternion(_sq).invert();
        _wq.premultiply(_sq);
      }
      // Take the short way if the answer jumped. steady is false on the first
      // frame and after a teleport, where there is nothing to ease from.
      if (steady) {
        const deg = p.rawBone.quaternion.angleTo(_wq) * 180 / Math.PI;
        if (deg > MAX_STEP_DEG) {
          p.rawBone.quaternion.slerp(_wq, MAX_STEP_DEG / deg);
        } else {
          p.rawBone.quaternion.copy(_wq);
        }
      } else {
        p.rawBone.quaternion.copy(_wq);
      }
      if (p.hips && parent) {
        p.rigBone.getWorldPosition(_wp);
        parent.worldToLocal(_wp);
        p.rawBone.position.copy(_wp);
      }
    }
    // One pass at the end is enough: updateWorldMatrix recomputes a local matrix
    // from position/quaternion/scale before it walks the chain.
    for (const p of pairs) p.rawBone.updateMatrixWorld(false);
  }
  syncRig();

  // The fingers. Turning autoUpdateHumanBones off means nothing poses them any
  // more, and a VRoid hand rests with the fingers fanned flat — from behind that
  // reads as two paddles stuck on at ninety degrees, because that is exactly
  // what a flat-fingered T-pose hand looks like once the arm hangs down. Curl
  // them once, here; the finger bones are children of the raw hand and the copy
  // never touches them afterwards, so the pose holds for the life of the scene.
  function relaxHands() {
    const hips = vrm.humanoid.getRawBoneNode('hips');
    const midline = hips ? hips.getWorldPosition(new Vector3()) : new Vector3();
    const CURL = [0.34, 0.44, 0.24];   // proximal, middle, tip
    const THUMB = [0.26, 0.32, 0.18];
    const wq = new Quaternion();
    const axis = new Quaternion();
    for (const side of ['left', 'right']) {
      const wrist = vrm.humanoid.getRawBoneNode(`${side}Hand`);
      if (!wrist) continue;
      wrist.updateWorldMatrix(true, true);
      const chains = [];
      for (const child of wrist.children) {
        if (!child.isBone) continue;
        const bones = [];
        let b = child;
        while (b && b.isBone && bones.length < 4) {
          bones.push(b);
          b = b.children.find((c) => c.isBone);
        }
        if (bones.length >= 2) chains.push(bones);
      }
      if (chains.length < 2) continue;
      const at = (b) => b.getWorldPosition(new Vector3());
      const tipOf = (c) => at(c[c.length - 1]);
      const baseOf = (c) => at(c[0]);
      const dirs = chains.map((c) => tipOf(c).sub(baseOf(c)).normalize());
      const mean = dirs.reduce((a, d) => a.add(d), new Vector3()).normalize();
      // The thumb is whichever chain points furthest from where the rest point.
      let thumbAt = 0;
      let worst = -1;
      dirs.forEach((d, i) => { const s = 1 - d.dot(mean); if (s > worst) { worst = s; thumbAt = i; } });
      const fingerBase = chains
        .filter((_, i) => i !== thumbAt)
        .reduce((a, c) => a.add(baseOf(c)), new Vector3())
        .multiplyScalar(1 / (chains.length - 1));
      const radial = baseOf(chains[thumbAt]).sub(fingerBase);
      if (radial.lengthSq() < 1e-8) continue;
      radial.normalize();
      chains.forEach((bones, i) => {
        const d = dirs[i];
        const palm = new Vector3().crossVectors(d, radial);
        if (palm.lengthSq() < 1e-8) return;
        palm.normalize();
        // A hand hanging at the side faces its own thigh: the palm normal is the
        // one pointing back at the midline, not the one pointing out.
        if (palm.dot(midline.clone().sub(tipOf(bones))) < 0) palm.multiplyScalar(-1);
        const flex = new Vector3().crossVectors(d, palm).normalize();
        bones.forEach((bone, k) => {
          bone.getWorldQuaternion(wq).invert();
          const local = flex.clone().applyQuaternion(wq).normalize();
          const angle = (i === thumbAt ? THUMB : CURL)[k] ?? 0;
          axis.setFromAxisAngle(local, angle);
          bone.quaternion.multiply(axis);
        });
      });
    }
  }
  relaxHands();

  // The ground point for this frame. Called by walk.js every frame, which owns
  // collisions, kerbs and the storey the feet are on.
  function place(x, y, z) {
    const jump = !placed
      || Math.hypot(x - pos.x, z - pos.z) > TELEPORT
      || Math.abs(y - pos.y) > 0.4;
    pos.set(x, y, z);
    if (jump) {
      prev.copy(pos);
      vel.set(0, 0, 0);
      // The body's first three angles are the floating base's slide from where
      // it was built, in metres. The wrapper never moves, by design.
      body.angles[0] = x;
      body.angles[1] = y;
      body.angles[2] = z;
      body.update();
      steady = false;
      syncRig();
    }
    placed = true;
  }

  function update(dt) {
    dt = Math.min(Math.max(dt, 1e-4), 1 / 20);
    state.time += dt;
    state.speed += (state.target - state.speed) * Math.min(1, dt * 8);
    state.heading += state.turn * dt;
    // Zero while walking, full once she is really running.
    leanNow = RUN_LEAN * Math.min(1, Math.max(0, (Math.abs(state.speed) - 1.3) / 1.0));

    if (placed) {
      vel.set((pos.x - prev.x) / dt, 0, (pos.z - prev.z) / dt);
      // A teleport that slipped past place()'s test is not a velocity.
      if (vel.lengthSq() > 400) vel.setLength(20);
      prev.copy(pos);
    }

    // The knee-bend bias is for walking, where the planner locks the stance leg
// straight. Running already folds the knee for its own reasons (a 3.2 m/s run
// reaches 120 degrees at the swing), and piling this on top just sits her down
// five centimetres into a crouch. Fade it out as the speed climbs.
    const walking = Math.min(1, Math.max(0, (2.0 - Math.abs(state.speed)) / 0.8));

    const motion = {
      position: pos,
      velocity: vel,
      desiredVelocity: vel,
      facing: state.heading,
      crouch: crouchDepth * walking,
    };
    // One height for the whole frame. walk.terrainY resolves the surface from
    // the camera's own storey, which shifts a little every frame; asked per
    // foot per frame it can answer differently twice in one solve, and the feet
    // then get re-planted — a visible hitch in the knee. Asked once, it is the
    // floor under the body, and the planner sees a steady world.
    if (ground) {
      const y = ground(pos.x, pos.z);
      motion.groundHeight = () => y;
    }

    const goals = locomotion.update(dt, motion);
    solve(body, goals, dt);
    syncRig();
    steady = true;
    // humanoid.update is a no-op now (autoUpdateHumanBones is off); this still
    // runs look-at, expressions and the spring bones (hair, skirt).
    vrm.update(dt);
    return state.time;
  }

  // A hidden pose is a stale pose. Drop the velocity so the first frame after a
  // teleport is a stand, not a half-finished step carried over from elsewhere.
  function settle() {
    state.speed = 0;
    state.target = 0;
    state.turn = 0;
    vel.set(0, 0, 0);
    prev.copy(pos);
  }

  return {
    root,
    vrm,
    body,
    locomotion,
    pairs,
    state,
    rig: {},
    STRIDE: 0,
    place,
    update,
    settle,
    setSpeed(v) { state.target = v; },
    setTurn(v) { state.turn = v; },
    setHeading(v) { state.heading = v; },
    setGroundHeight(fn) { ground = fn; },
    setCrouch(v) { crouchDepth = v; },
    get pos() { return pos; },
  };
}