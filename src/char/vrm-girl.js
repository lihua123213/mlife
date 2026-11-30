// VRM character loader + procedural locomotion, written to drop into any
// three.js project: it owns nothing but the character.
//
// The reference recording's character is not generated geometry. The uploader
// stated in the comments that 「人物模型和骨骼是准备好的基础资产做动画重定向」 —
// a pre-made humanoid asset with retargeted animation — and the sample VRM that
// proves the pipeline carries zero embedded animations for exactly that reason.
// So the character is loaded, never modelled, and the gait is driven here on
// VRM's *normalized* rig, which means the same code works on any humanoid VRM
// regardless of how its author named or oriented the source bones.

import { Euler, Group, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

/** Load a .vrm and return it wrapped in a group this module owns. */
export function loadGirl(url, { manager, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader(manager);
    loader.register((parser) => new VRMLoaderPlugin(parser));
    loader.load(
      url,
      (gltf) => {
        const vrm = gltf.userData.vrm;
        if (!vrm) return reject(new Error(`not a VRM: ${url}`));
        // VRoid ships a joint per finger and duplicate face vertices; neither is
        // reachable from a locomotion driver and both cost skinning. combineSkeletons
        // is the one that matters — removeUnnecessaryJoints is deprecated in its
        // favour in three-vrm 3.x and does nothing combineSkeletons does not.
        VRMUtils.removeUnnecessaryVertices(vrm.scene);
        VRMUtils.combineSkeletons(vrm.scene);
        if (vrm.meta?.metaVersion === '0') VRMUtils.rotateVRM0(vrm);
        resolve({ vrm, gltf });
      },
      onProgress,
      reject,
    );
  });
}

// The walk is authored in metres of leg, not in joint angles. The stride, the
// foot arc and the pelvis height all fall out of the measured skeleton in
// measureLegs(), because the joints exist to put the sole where the gait says it
// belongs. Guessing the angles and then dragging the foot into position is what
// produced a 60 degree knee bend during stance and a swing foot under the floor.
const CYCLE = 0.85;                  // seconds per cycle, natural walking cadence (was 1.05, too slow)
const DUTY = 0.58;                   // share of the cycle each foot spends loaded (reduced for lighter gait)
const TOUCH = { left: 0, right: 0.5 };  // touchdown phase, and the start of each stance

// Where a stance leg is when the other foot comes down, as a fraction of its own
// duty. Below it one leg carries the body and its knee angle is a choice; above
// it both feet are planted and the angle is an output of the pelvis height. That
// boundary, not toe-off, is where the pre-swing fold has to be centred.
const DOUBLE = 0.5 / DUTY;

// Curl per joint, base to tip. The middle joint carries the most because that is
// where a relaxed finger actually bends; the tip joint stays nearly straight so
// the fingers do not clamp into a fist.
const FINGER_CURL = [0.24, 0.38, 0.18];
const THUMB_CURL = [0.22, 0.28, 0.16];

// Local bone rotations on the normalized rig, where identity is the T-pose.
// These were measured on this asset, not assumed, and three of them contradict
// the obvious reading:
//   UpperLeg.x / LowerLeg.x / Foot.x positive takes the limb BACKWARD (0.1 rad
//     moves the toe 82 mm aft), so solveLegs works in the achieved angle and
//     subtracts from REST rather than adding to it.
//   UpperArm.x is the sagittal swing at gain 1, but UpperArm.z is a DROP measured
//     from the T-pose -- 1.5708 is dead vertical, so swinging the arm OUT means
//     REDUCING z.
//   On LowerArm the .x axis is the forearm twist and elbow flexion lives on .y.
//   head has no pitch channel at all: head.x is roll, head.y is yaw, head.z is
//     dead. The chin is lifted on neck.x.
// If a model's rig mirrors these, `flip` corrects the whole body at once.
const GAIT = {
  reachF: 0.35,        // rad the hip joint leads ahead of vertical at heel strike (20°, natural stride)
  reachB: 0.33,        // rad it trails at toe-off; these two set the stride (19°, natural stride)
  lift: 0.045,         // swing-foot clearance at mid-swing, metres (参考 three-procedural-locomotion: 4.5cm)
  give: 0.003,         // how far short of full reach the loaded leg is held
  cushion: 0.008,      // extra give during loading response: the first-floor dip
  // What the trailing knee costs the hip as it folds before the other foot lands.
  // Without it the pelvis rides UP through late stance, the swing leg is asked for
  // more than it has, and the heel cannot reach its own track. 0.036 m is the value
  // at which the handover step is smallest (4.8 mm, about the vertical speed a walk
  // already has) and the stance knee still reads correctly: 18 degrees at contact,
  // 19 at loading response, 12 at midstance, 38 at toe-off. Past 0.048 the fold
  // runs to 44 degrees and the bob deepens. See solveLegs.
  preSwing: 0.036,
  // Ceiling on the correction loop. It breaks early once the ankle is on its
  // track, so this only bounds the worst case: four iterations already land the
  // foot within 0.11 mm of its track over the whole cycle at full speed, which is
  // what twelve manage, and lowering it to three costs an order of magnitude of
  // accuracy. Eight, not four, is the number because of the other end of the
  // range: at amp 0.02 the leg is nearly straight, the two links are close to
  // collinear, and the Jacobian step is clamped to 0.25 rad -- four iterations
  // left the ankle 3.2 mm above its target and 7 degrees over-folded, which is
  // the hiccup she had when she started walking. Eight leaves 0.08 mm, and the
  // full-speed cycle is unchanged because it still exits early.
  ikIter: 8,
  spread: 0.03,        // how far inside the hip joint each foot is placed
  pushOff: 0.36,       // rad of plantarflexion at toe-off
  dorsi: 0.10,         // rad of dorsiflexion through mid-stance
  // Both arm numbers are achieved-angle targets, not authored ones: the shoulder
  // transmits its sagittal and frontal channels at a measured gain of 1.0, so the
  // radian written here is the radian she moves. 0.32 rad is 36 degrees peak to
  // peak, which is a casual walk; the previous 0.20 gave 22 degrees and read as
  // arms glued to the body.
  arm: 0.26,           // 手臂前后摆动幅度（参考 three-procedural-locomotion: 15°，原 0.78/45° 太夸张）
  armLag: 0.08,       // fraction of a cycle the arms trail the legs they oppose
  // The arm does not swing in the sagittal plane. It swings out as it falls
  // behind her -- in the reference the trailing hand leaves the torso by more
  // than three times as much as the leading one does. This is added to ARM_DOWN
  // as a REDUCTION, because on UpperArm the frontal channel is a drop measured
  // from the T-pose, and 1.5708 rad is dead vertical; anything less than that is
  // abduction. 0.30 rad therefore takes the trailing arm from its resting 8.6
  // degrees out to 26, and leaves the leading arm at the rest angle rather than
  // driving it across the chest.
  armOut: 0.10,        // 手臂外展（参考专业系统 armAbduction: 6°，约 0.10 弧度）
  // Flexion peaks as the hand comes FORWARD and the arm straightens behind her,
  // which is what the side-view frames show: the trailing arm is nearly straight
  // at 4.75 s. The first version had this backwards (21 degrees forward, 46
  // back), and because flexion was always positive the forearm sat 30 degrees
  // ahead of vertical all cycle and the hand never once passed behind the
  // shoulder -- the single most visible thing wrong with the walk.
  elbow: 0.38,         // rad of elbow flexion held at mid-swing（参考专业系统 elbowBend: 22°）
  elbowSwing: -0.21,   // 肘部摆动幅度（参考 elbowSwingBend: 12°）
  // Total forward trunk pitch, held at every speed including standing, spread
  // over the segments by LEAN_SPLIT and cancelled at the neck so it never moves
  // the gaze. 0.15 rad is not a stylistic choice: at lean 0 the shoulders sit
  // 20-30 mm BEHIND the hip joints, because this asset's rest spine is already
  // curved that way, and that is the 身子后倾. 0.15 puts the head back on the
  // plumb line and takes the shoulder 4-14 mm ahead of the hip at mid-stance.
  // 0.22 and above is a jog.
  lean: 0.15,
  torsoCounter: 0.07,
  headCounter: 0.05,
  pelvisYaw: 0.16,
  pelvisRoll: 0.07,    // 参考 three-procedural-locomotion pelvisObliquity: 4°（≈0.07 rad）
  // The shoulders tilt against the pelvis in the frontal plane. Without it the
  // rear view is a single rigid column, and the reference walk rocks.
  shoulderRoll: 0.05,
  // How much of the pelvic roll the trunk answers with, as a fraction of
  // pelvisRoll. shoulderRoll alone leaves the head listing 3.1 degrees
  // peak-to-peak every cycle, because 0.05 of counter-rotation sits on top of a
  // 0.075 roll; the lumbar and thorax take the remaining third, which measures
  // the head tilt down to half a degree and keeps the rocks the reference has.
  rollCancel: 0.33,
  pelvisSway: 0.024,
};

export function createWalker(vrm, { flip = 1, look = null, springs = {} } = {}) {
  const root = new Group();
  root.name = 'girl';
  root.add(vrm.scene);

  const bones = new Map();
  const node = (n) => {
    if (!bones.has(n)) bones.set(n, vrm.humanoid?.getNormalizedBoneNode(n) ?? null);
    return bones.get(n);
  };

  // The raw rig is the asset's own skeleton. Fingers and the ankle joint sit
  // here: the normalized rig only carries what the humanoid map declares, and
  // most exports stop the hand at the wrist.
  const raw = (n) => vrm.humanoid?.getRawBoneNode(n) ?? null;

  let springCount = 0;

  const e = new Euler();
  const q = new Quaternion();
  const set = (name, x, y = 0, z = 0) => {
    const b = node(name);
    if (b) b.quaternion.setFromEuler(e.set(x, y, z));
  };

  const state = {
    speed: 0,          // m/s
    target: 0,         // m/s, eased into so starts and stops are not snaps
    turn: 0,           // rad/s of heading change
    heading: 0,        // rad, 0 = +Z
    phase: 0,          // 0..1 through one full cycle
    time: 0,           // s since the walker was built, for the breath clock
    advance: true,     // false = walk in place, for framing a shot
  };

  if (look) vrm.lookAt.target = look;
  springCount = tuneSprings(springs);
  // Blink is what sells a VRoid face as alive rather than as a statue. A single
  // randomised timer with a fast close/open, because two blinks in a row reads
  // as a twitch.
  const blink = { next: 1.2 + Math.random() * 2.5, t: -1 };

  function applyBlink(dt) {
    const em = vrm.expressionManager;
    if (!em) return;
    if (blink.t < 0) {
      blink.next -= dt;
      if (blink.next <= 0) { blink.t = 0; } else return;
    }
    blink.t += dt;
    const d = 0.18;
    const w = blink.t < d / 2 ? blink.t / (d / 2) : 1 - (blink.t - d / 2) / (d / 2);
    const v = Math.max(0, Math.min(1, w));
    em.setValue('blink', v);
    if (blink.t >= d) { blink.t = -1; blink.next = 1.6 + Math.random() * 4.0; em.setValue('blink', 0); }
  }

  // The normalized hips node carries the character's actual standing height in
  // its bind position (~0.9 m for a 1.6 m figure). Writing an absolute position
  // to it drops the whole body to the floor and leaves the legs folded inside
  // the torso, so the bob and sway are added to this captured rest instead.
  let restHips = null;
  function hipsNode() {
    const b = node('hips');
    if (b && !restHips) restHips = b.position.clone();
    return b;
  }

  // A VRoid asset binds in T-pose, so even standing still the arms have to be
  // told to come down. This is a convention rather than a measurement, but the
  // number is set from where the hands actually land: at 1.35 the wrist sits 13
  // cm outside the shoulder, which reads as arms floating off the body, and at
  // 1.48 they disappear behind the torso in a rear view. 1.42 puts the hands
  // just clear of the hips, which is where a relaxed arm belongs.
  const ARM_DOWN = 1.42;

  // The elbow's standing angle, and the value fk() has to pass through as the
  // gait fades in. GAIT.elbow is the walking angle; blending between the two
  // rather than switching to it keeps the first step of a start from snapping
  // the forearm.
  const ELBOW_REST = 0.26;

  // This asset binds with the head eight degrees down, and writing to the head
  // bone's own pitch does nothing at all -- the neck absorbs it. Measured: 0.1 rad
  // on neck.x moves the gaze 5.7 degrees, so the chin comes up here rather than
  // on the head. Without it she walks looking at her own feet.
  const NECK_LEVEL = -0.15;

  // How the swinging ankle behaves once it has left the floor: the toe-off angle
  // decays at this rate per unit of swing, and a little dorsiflexion is held at
  // the top of the arc. See footTarget.
  const SWING_UNPOINT = 6;
  const SWING_DORSI = 0.10;

  // NECK_LEVEL raises the chin, but neck.x pitches the segment, so it also carries
  // the head BACK -- which, with no trunk lean under it, is what read as 身子后倾.
  // The two are therefore tuned together: the lean is a whole-trunk rotation shared
  // across the segments in proportion to the head displacement each one was
  // measured to produce per 0.1 rad (spine 43 mm, chest 32, upperChest 21), and
  // spine carries most because that is the lumbar, the joint a walker actually
  // bends. Their sum is GAIT.lean, expressed in achieved angle.
  const LEAN_SPLIT = { spine: 0.42, chest: 0.31, upperChest: 0.27 };
  const ROLL_SPLIT = { spine: 0.42 / 0.73, chest: 0.31 / 0.73 };

  // The breath runs on its own clock rather than on the stride. Locked to the
  // step it is a trunk pump twice a second -- 57 breaths a minute, which is
  // panting -- and because spine and chest both carry it, the head slid 21 mm
  // fore and aft every cycle: the single most obvious thing wrong with the idle
  // and the walk alike. 2.6 s is roughly the respiration period of a person
  // walking at this speed, and 0.009 rad is the amplitude at which the residual
  // head travel measures under 10 mm.
  const BREATH = 0.009;
  const BREATH_PERIOD = 2.6;
  // Measured: spine 0.5 and chest 1.0 of breath both reach the head, so the
  // neck has to take back 1.5 of it or the chin nods 3.4 degrees per breath.
  const BREATH_CANCEL = 1.5;
  const breath = () => Math.sin(state.time * Math.PI * 2 / BREATH_PERIOD) * BREATH;

  function basePose(breathe, lean, roll) {
    for (const side of ['left', 'right']) {
      const sign = side === 'left' ? -1 : 1;
      set(`${side}UpperArm`, 0, 0, sign * ARM_DOWN);
      set(`${side}LowerArm`, 0, sign * ELBOW_REST * flip);
      set(`${side}LowerLeg`, 0.04);
    }
    // spine and chest take the lateral counter on their z, which is the roll
    // axis on these bones; ROLL_SPLIT is LEAN_SPLIT without the upperChest term
    // and renormalised to one, because the shoulders already answer the pelvis
    // through GAIT.shoulderRoll and are not this counter's job.
    set('spine', breathe * 0.5 + (lean || 0) * LEAN_SPLIT.spine, 0, (roll || 0) * ROLL_SPLIT.spine);
    set('chest', breathe + (lean || 0) * LEAN_SPLIT.chest, 0, (roll || 0) * ROLL_SPLIT.chest);
    // upperChest belongs to the posture chain as much as the two below it, so
    // its share of the lean is written here and not in fk: standing and walking
    // have to carry the SAME trunk, and leaving this one out moved the head 8.4
    // mm forward in the single frame she started walking.
    const uc = (lean || 0) * LEAN_SPLIT.upperChest;
    set('upperChest', uc);
    // head is deliberately left alone: its x axis is roll, so the breathing that
    // tips the chest sideways-fore-aft must not be written there.
    //
    // The neck cancels both of the trunk rotations below it, so neither the lean
    // nor the breath moves the gaze; the chin is NECK_LEVEL and nothing else. The
    // two pitches are returned because fk re-writes those bones to add their yaw
    // and shoulder roll, and has to leave the pitch alone -- two places setting
    // one angle is how the lean and the chin used to fight, and how the upperChest
    // came to be missing from the standing pose.
    const neck = NECK_LEVEL - (lean || 0) - breathe * BREATH_CANCEL;
    set('neck', neck);
    return { neck, upperChest: uc };
  }

  function pose(p) {
    // Gait amplitude scales with speed rather than switching on and off, so a
    // slow approach is a short-throw walk and not a full-stride shuffle.
    const amp = Math.min(1, Math.abs(state.speed) / WALK_SPEED);

    // Standing: nothing but a near-invisible breathing sway, so the idle does not
    // look like the walk paused mid-frame.
    if (amp < 0.02) {
      vrm.humanoid.resetNormalizedPose();
      const breathe = breath();
      basePose(breathe, GAIT.lean);
      const hb = hipsNode();
      if (hb && restHips) hb.position.set(restHips.x, restHips.y + breathe * 0.05, restHips.z);
      return;
    }

    fk(p, amp);
    solveLegs(p, amp);
    sync();
  }

  // ------------------------------------------------------------- leg geometry
  // A pure sine-wave leg slides. The root advances at a chosen speed while the
  // foot's arc is set by joint angles, and the two are unrelated, so the planted
  // foot skates. Making the ground a constraint instead of a decoration is only
  // half of it: the last version solved a *correct* foot track onto an FK arc
  // that was authored independently, and the Jacobian silently ate the
  // discrepancy by folding the stance knee to 61 degrees while leaving the
  // swinging leg almost straight — the gait turned end-for-end.
  //
  // So the order is inverted here. The foot track is the authored thing, the
  // pelvis height is derived from it, and the joints come from a closed-form
  // two-link solve. What is left to correct is the few millimetres an asset's own
  // bone axes cost, not the sixty degrees the old corrector was inventing.
  const _v1 = new Vector3();
  const _v2 = new Vector3();
  const _v3 = new Vector3();

  // Stride and speed are consequences of the skeleton, filled in by measureLegs.
  // A zero LEG means the probe found no humanoid legs and the walk stays off.
  let LEG = 0, L1 = 0, L2 = 0, ANKLE_H = 0, TOE = 0, HEEL = 0;
  let STRIKE = 0.2, TOE_OFF = -0.18, STRIDE = 0.6, WALK_SPEED = STRIDE / CYCLE;

  // Two things about this rig are properties of the export, not of walking, and
  // both were assumed wrongly until they were measured by nudging one axis and
  // watching where the ankle went:
  //   HIPX  which side of the body each leg is on, in root space. The VRoid left
  //         leg sits at +X, and rotation.z displaces both legs the same way, so
  //         the usual "mirror the lateral terms" reflex is wrong here.
  //   REST  the angle the leg already has when every rotation is zero. This
  //         export binds with the shins a couple of degrees behind vertical,
  //         which reads as three centimetres of ankle error if treated as
  //         straight down.
  let HIPX = { left: 1, right: -1 }, REST = 0;
  // Where each ankle actually hangs in the IDLE pose, in root space, plus the
  // pelvis height that pose puts the hip joints at. These, not the bind pose, are
  // what amp = 0 has to land on: the walk starts from the standing pose the idle
  // branch writes, and that pose differs from the bind by basePose's knee bend.
  let RESTFOOT = { left: null, right: null }, RESTHIPY = 0;

  function measureLegs() {
    root.updateMatrixWorld(true);
    const at = (n) => (raw(n) ? raw(n).getWorldPosition(new Vector3()) : null);
    const a = at('leftUpperLeg'), k = at('leftLowerLeg'), f = at('leftFoot');
    const a2 = at('rightUpperLeg'), k2 = at('rightLowerLeg'), f2 = at('rightFoot');
    if (!a || !k || !f || !a2 || !k2 || !f2) return false;
    L1 = (a.distanceTo(k) + a2.distanceTo(k2)) / 2;
    L2 = (k.distanceTo(f) + k2.distanceTo(f2)) / 2;
    LEG = L1 + L2;
    HIPX.left = a.x;
    HIPX.right = a2.x;
    REST = (Math.atan2(f.z - a.z, a.y - f.y) + Math.atan2(f2.z - a2.z, a2.y - f2.y)) / 2;
    const s = measureSole('left', f), s2 = measureSole('right', f2);
    if (!s || !s2) return false;
    ANKLE_H = Math.max(s.drop, s2.drop);
    TOE = (s.toe + s2.toe) / 2;
    HEEL = (s.heel + s2.heel) / 2;
    STRIKE = LEG * Math.sin(GAIT.reachF);
    TOE_OFF = -LEG * Math.sin(GAIT.reachB);
    // The planted foot covers DUTY of the cycle while the root covers the whole
    // stride, so the arc it traces *is* the stride divided by the duty factor.
    STRIDE = (STRIKE - TOE_OFF) / DUTY;
    WALK_SPEED = STRIDE / CYCLE;
    // The walk has to start from the idle pose, so the idle pose is what gets
    // measured -- not the bind. They differ: basePose bends the knees two degrees,
    // which lifts the ankle 2 mm and the pelvis with it. Reading the bind instead
    // is how the first version of this came out still stepping: at amp 0.02 the
    // thigh jumped 7.2 degrees and the knee 10.7 in one frame, because the stride
    // was centred under the hip while this asset stands with its ankles 49 mm
    // behind it AND the pelvis was being dropped by a pre-swing fold that never
    // scales with the stride. See footTarget's rest blend and solveLegs' hy.
    vrm.humanoid.resetNormalizedPose();
    basePose(0, GAIT.lean);
    sync();
    const ia = at('leftUpperLeg'), ia2 = at('rightUpperLeg');
    const ifa = at('leftFoot'), ifb = at('rightFoot');
    if (!ifa || !ifb || !ia || !ia2) return true;
    RESTFOOT.left = ifa.clone();
    RESTFOOT.right = ifb.clone();
    RESTHIPY = (ia.y + ia2.y) / 2;
    return true;
  }

  // The skin that actually touches the floor, per foot, kept as a short list so
  // it can be re-evaluated every frame. Everything about contact -- how high the
  // ankle sits, how far the toe levers, whether a sole ends up under the floor --
  // is read off these points rather than off a bone, because this export publishes
  // no toe bone on the humanoid map at all (leftToeBase is null; the map calls it
  // leftToes) and an ankle height copied from a reference frame is only right for
  // one model at one height.
  const soles = { left: null, right: null };
  function measureSole(side, ankle) {
    const key = side === 'left' ? '_L_' : '_R_';
    const list = [];
    vrm.scene.traverse((o) => {
      if (!o.isSkinnedMesh || !o.geometry.attributes.skinIndex) return;
      skeletons.add(o.skeleton);
      const foot = new Set();
      o.skeleton.bones.forEach((b, i) => {
        if (b && b.name.includes(key) && /_(Foot|Toes?|ToeBase)$/.test(b.name)) foot.add(i);
      });
      if (!foot.size) return;
      const { skinIndex: si, skinWeight: sw, position: pos } = o.geometry.attributes;
      for (let i = 0; i < pos.count; i++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (foot.has(si.getX(i * 4 + k))) w += sw.getX(i * 4 + k);
        if (w < 0.9) continue;
        _v2.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        list.push({ mesh: o, i, y: _v2.y, f: _v2.z });
      }
    });
    if (list.length < 4) return null;
    let low = Infinity;
    for (const v of list) low = Math.min(low, v.y);
    const patch = list.filter((v) => v.y < low + 0.012);
    patch.sort((x, y) => x.y - y.y);
    let toe = -Infinity, heel = Infinity;
    for (const v of patch) {
      toe = Math.max(toe, v.f - ankle.z);
      heel = Math.min(heel, v.f - ankle.z);
    }
    soles[side] = patch.slice(0, 20);
    // A flat-soled slipper can have nothing behind the ankle at all; the lever
    // then has to come from the foot it is attached to rather than be reported
    // as infinite, which is what an unfilled Math.min accumulator does.
    return { drop: ankle.y - low, toe, heel: Math.max(-heel, 0.3 * toe) };
  }

  function soleY(side) {
    const list = soles[side];
    if (!list) return 0;
    let low = Infinity;
    for (const s of list) {
      s.mesh.applyBoneTransform(s.i, _v1);
      if (_v1.y < low) low = _v1.y;
    }
    return Number.isFinite(low) ? low : 0;
  }

  // applyBoneTransform reads skeleton.boneMatrices, and the only thing that
  // normally refreshes those is the renderer at draw time. A solve that measures
  // the skin between poses would otherwise read wherever the last frame left the
  // limb, which is exactly how the floor correction ended up moving the pelvis by
  // metres. So the palettes get refreshed with the bones, here, always.
  const skeletons = new Set();

  function sync() {
    vrm.humanoid?.update();
    root.updateMatrixWorld(true);
    for (const s of skeletons) s.update();
  }

  // Where a foot has to be, in root space, with the ground at y = 0. Stance is a
  // fixed point of floor sliding backwards under the pelvis at exactly the walk
  // speed; swing is an eased arc from toe-off to the next touchdown with a lift
  // that peaks in the middle. The two meet by construction at both ends.
  function footTarget(side, p, amp) {
    const d = (((p - TOUCH[side]) % 1) + 1) % 1;
    // Every target below is written as `idle + (walking - idle) * amp`, so the
    // gait begins byte-identical to the standing pose and ends on the accepted
    // stride. That is not cosmetic: the first version lerped only the fore/aft
    // centre, and starting to walk still snapped the thigh 7.2 degrees and the
    // knee 10.7 in a single frame, because the ankle height it asked the solver
    // for (ANKLE_H, read off the bind) is 2 mm under the idle ankle and the
    // pelvis was being dropped by a fold that never shrank with the stride.
    // Inward from the hip by GAIT.spread: a walk puts the feet close to one line,
    // and which way that line runs is read off the rig, not assumed.
    const rf = RESTFOOT[side] || { x: HIPX[side], y: ANKLE_H, z: 0 };
    const mix = (v, from) => from + (v - from) * amp;
    const l = mix(HIPX[side] - Math.sign(HIPX[side]) * GAIT.spread, rf.x);
    if (d < DUTY) {
      const u = d / DUTY;
      const phi = amp * (GAIT.pushOff * Math.pow(u, 2.6) - GAIT.dorsi * Math.sin(Math.PI * u));
      // Relative to the root, a planted foot recedes at the walk speed, and the
      // root only covers DUTY of the stride while this foot is down. Scaling the
      // decline by `u` instead of `d` spends the whole stride in that window, so
      // the foot slides 24 cm past its own track and then jumps back at toe-off.
      return { stance: true, u, phi, f: mix(STRIKE - d * STRIDE, rf.z), y: mix(ANKLE_H + ankleLift(phi), rf.y), l };
    }
    const u = (d - DUTY) / (1 - DUTY);
    const e = u * u * (3 - 2 * u);
    // Toe-off leaves the ankle plantarflexed, but holding that angle through the
    // swing is what made her walk on pointe: the shank is already swung back
    // forty degrees, so any residual plantarflexion stacks on it and the toe
    // hangs down behind her. A real ankle unwinds to neutral about a quarter of
    // the way into swing and then dorsiflexes, which is what keeps the toe clear
    // of the floor it just left. Both terms vanish at u = 1, so this still meets
    // the next heel strike exactly.
    const phi = amp * (GAIT.pushOff * Math.exp(-SWING_UNPOINT * u) -
      SWING_DORSI * Math.sin(Math.PI * u));
    return {
      stance: false,
      u,
      phi,
      f: mix(TOE_OFF + (STRIKE - TOE_OFF) * e, rf.z),
      l,
      y: mix(ANKLE_H + ankleLift(phi) + GAIT.lift * Math.sin(Math.PI * Math.pow(u, 0.85)), rf.y),
    };
  }

  // A foot pitched about its ankle needs its ankle raised or the toe punches
  // through the floor. Positive phi is plantarflexion; the lever arms are the
  // measured distance from the ankle to the front and back of the contact patch,
  // so the number is a property of the shoe, not of a foot shape imagined.
  function ankleLift(phi) {
    return ANKLE_H * (Math.cos(phi) - 1) +
      (phi >= 0 ? TOE * Math.sin(phi) : HEEL * Math.sin(-phi));
  }

  const clampv = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function solveLegs(p, amp) {
    const hb = hipsNode();
    if (!hb || !LEG || !raw('hips')) return;
    const want = { left: footTarget('left', p, amp), right: footTarget('right', p, amp) };
    const loaded = ['left', 'right'].filter((s) => want[s].stance);

    // Pelvis height is an output. A loaded leg hangs from it, so the hips sit at
    // whatever a nearly-straight leg reaches, and the inverted-pendulum bob is a
    // result of the geometry instead of a curve somebody tuned.
    sync();
    // The reference is the pelvis CENTRE, read off both hip joints, always --
    // including when only one leg is loaded. Taking the average of the loaded
    // legs instead, which is what this did, moves the reference by half the
    // pelvis roll the instant a foot leaves: this asset rolls 0.075 rad each
    // step, four millimetres of hip height, so the whole body jumped up that
    // much in a single frame at every toe-off and dropped back at the next. A
    // hitch twice per cycle, invisible in a still and unmistakable in a video.
    // Each leg's own target is then carried into centre coordinates below, which
    // keeps single stance exactly as it was and makes the double-stance choice a
    // minimum of two continuous functions -- and a minimum of continuous
    // functions cannot step, only kink.
    const centre = (root.worldToLocal(raw('leftUpperLeg').getWorldPosition(_v1)).y +
      root.worldToLocal(raw('rightUpperLeg').getWorldPosition(_v2)).y) / 2;
    let hy = Infinity;
    for (const side of loaded) {
      const h = root.worldToLocal(raw(`${side}UpperLeg`).getWorldPosition(_v1));
      const dh = Math.hypot(want[side].f - h.z, want[side].l - h.x);
      // A constant give holds the knee at one flexion for the whole stance, which
      // reads as a crouch: a real leg lands nearly straight, folds about fifteen
      // degrees as the body's weight comes onto it, then straightens again. The
      // bump is that second peak of ground reaction force, expressed the only way
      // this solver can say it -- as the pelvis being a few millimetres lower.
      //
      // The second bump is the fold that brings the pelvis down into the foot
      // that is about to land. A stance leg that stays straight while the ankle
      // plantarflexes rides the pelvis UP instead, which is what the first version
      // of this did: hips climbed to 0.914 m in late stance, asked the swinging
      // leg to cover 789 mm with a 768 mm one -- so the heel could never reach the
      // track it was given -- and then fell 37 mm in a single frame at handover.
      // Centring the fold on DOUBLE rather than on toe-off is the whole trick: at
      // the instant the other foot lands the trailing leg has to be exactly as
      // short as the leading one needs, and past that instant the landing leg
      // binds, so the trailing leg can straighten again without moving the pelvis
      // and there is no step at TOUCHDOWN either -- which is the claim that was
      // measured wrong here once already, on a probe that compared an idle frame
      // with a walk frame instead of sweeping the knob.
      //
      // None of the three bumps writes a knee angle. A 353/415 mm pair shortened
      // by this much is folded about forty degrees, and that fold is not assigned
      // here: the knee is whatever the geometry has to do once the hip hangs at
      // this height and the ankle is pinned to its track. Height and knee are the
      // same variable seen from two ends, so writing both would over-constrain it.
      const u = want[side].u;
      const give = (GAIT.give +
        GAIT.cushion * Math.exp(-Math.pow((u - 0.2) / 0.14, 2)) +
        GAIT.preSwing * Math.exp(-Math.pow((u - DOUBLE) / 0.16, 2))) * amp;
      const reach = Math.sqrt(Math.max(0, LEG * LEG - dh * dh)) - give;
      // Where the pelvis centre has to be for THIS leg's hip to hang at exactly
      // the height its own track asks for.
      hy = Math.min(hy, want[side].y + reach + centre - h.y);
    }
    // Same blend as footTarget: at amp = 0 the pelvis is exactly where the idle
    // pose puts it. The fold above is now scaled by amp too, because a 20 mm
    // shuffle has no business asking for the 40-degree knee fold that a full
    // stride's pre-swing needs -- unscaled, that is where the 7 degrees came from.
    if (RESTHIPY) hy = RESTHIPY + (hy - RESTHIPY) * amp;
    if (Number.isFinite(hy)) hb.position.y += hy - centre;
    sync();

    // Everything below happens inside the pelvis's own frame. The hips yaw and
    // roll a few degrees each step, and a leg angle measured against the root
    // would then put a foot a decimetre off its track sideways; measured against
    // the pelvis, the same rotation lands on the same point of floor.
    const pelvis = raw('hips');
    const tgt = { left: null, right: null };
    for (const side of ['left', 'right']) {
      const w = tgt[side] = new Vector3(want[side].l, want[side].y, want[side].f);
      root.localToWorld(w);
      pelvis.worldToLocal(w);
      const h = pelvis.worldToLocal(raw(`${side}UpperLeg`).getWorldPosition(_v2));
      const df = w.z - h.z, dl = w.x - h.x, dy = h.y - w.y;
      const d = clampv(Math.hypot(df, dl, dy), 1e-3, LEG * 0.999);
      // Two circles meet in two places; the knee is the forward one, because
      // that is the only solution a human being has.
      const along = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
      const across = Math.sqrt(Math.max(0, L1 * L1 - along * along));
      const kF = (along * df + across * dy) / d;
      const kY = (across * df - along * dy) / d;
      const thigh = Math.atan2(kF, -kY);
      const shank = Math.atan2(df - kF, kY + dy);
      set(`${side}UpperLeg`, (REST - thigh) * flip, 0, Math.atan2(dl, dy) * flip);
      set(`${side}LowerLeg`, (thigh - shank) * flip);
      set(`${side}Foot`, want[side].phi * flip);
    }

    // The closed form is a first guess, not the answer, and the reason is in the
    // asset's own name: this is a constraint/twist sample, so a rotation written
    // on the humanoid's normalised thigh does not arrive at the raw bone as the
    // same angle about the same axis. An intended 30 degrees measured 45 on the
    // real limb, which put the swing foot 50 mm above its track and the thigh far
    // too high -- a foot that cannot be where it was told is exactly the
    // "uncoordinated" tell. So the loop closes on the ankle that actually
    // happened, with the analytic two-link Jacobian, and the axis mapping becomes
    // somebody else's problem.
    sync();
    for (let it = 0; it < GAIT.ikIter; it++) {
      let worst = 0;
      for (const side of ['left', 'right']) {
        const upper = node(`${side}UpperLeg`), lower = node(`${side}LowerLeg`);
        if (!upper || !lower) continue;
        const h = pelvis.worldToLocal(raw(`${side}UpperLeg`).getWorldPosition(_v1));
        const k = pelvis.worldToLocal(raw(`${side}LowerLeg`).getWorldPosition(_v2));
        const a = pelvis.worldToLocal(raw(`${side}Foot`).getWorldPosition(_v3));
        // Sagittal components of the two links: s = forward, c = down.
        const st = k.z - h.z, ct = h.y - k.y, ss = a.z - k.z, cs = k.y - a.y;
        const ef = tgt[side].z - a.z, ey = tgt[side].y - a.y, el = tgt[side].x - a.x;
        worst = Math.max(worst, Math.abs(ef) + Math.abs(ey) + Math.abs(el));
        const det = cs * st - ss * ct;
        if (Math.abs(det) < 2e-4) continue;
        const dt = clampv((-ss * ef + cs * ey) / det, -0.25, 0.25);
        const dk = clampv(((ct + cs) * ey - (st + ss) * ef) / det, -0.25, 0.25);
        // rotation.x on the thigh carries the thigh's absolute angle (negated:
        // this rig's positive is backward) and rotation.x on the shin carries
        // only the flexion, so the shin gets dk and not the thigh's share of it.
        upper.rotation.x -= dt * flip;
        upper.rotation.z = clampv(upper.rotation.z + (el * flip) / Math.max(ct + cs, 0.2), -0.45, 0.45);
        lower.rotation.x += dk * flip;
      }
      if (worst < 0.0015) break;
      sync();
    }

    // No skin-based floor correction here on purpose. The foot targets are
    // already anchored to y = ANKLE_H above the root plane, so an ankle that the
    // IK reaches puts the sole on the floor by construction, and the ankle pitch
    // is compensated analytically by ankleLift(). Reading the skin instead made
    // the pelvis a random walk: `soles` is a fixed list of vertex indices chosen
    // at bind time, so on a swung leg those twenty points are wherever the foot
    // happens to have turned them -- one pass reported a sole at 5.19 m, the
    // correction moved the hips up by it, and the next pass measured from there.
  }

  // ------------------------------------------------------------------ hands
  // VRoid exports leave the fingers on the scene bones and off the humanoid map
  // (getNormalizedBoneNode('leftIndex1') is null), so they have to be posed
  // straight off the asset. At rest they hang dead straight and pressed together
  // with the thumb splayed, which reads as two paddles rather than two hands.
  //
  // Two geometric facts fix the hinge, and neither is a naming convention. The
  // thumb side spans the plane the fingers lie in, so crossing it with a
  // finger's own direction gives the palm normal; flexion then rotates about
  // cross(finger, palmNormal) -- the radial axis -- and spread about the palm
  // normal itself. Which of the two normals is the palm cannot be read off a
  // straight hand at all, so it comes from the body: a hand hanging at the side
  // faces its own thigh, so the palm is the normal pointing back at the
  // midline. Converting both into each bone's local frame makes the result
  // survive whatever the exporter did to the bone axes.
  let hands = null;

  function buildHands() {
    const list = [];
    const wq = new Quaternion();
    const hips = raw('hips');
    const midline = hips ? hips.getWorldPosition(new Vector3()) : new Vector3();
    for (const side of ['left', 'right']) {
      const wrist = raw(`${side}Hand`);
      if (!wrist) continue;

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

      const tipOf = (bones) => bones[bones.length - 1].getWorldPosition(new Vector3());
      const baseOf = (bones) => bones[0].getWorldPosition(new Vector3());
      const dirs = chains.map((c) => tipOf(c).sub(baseOf(c)).normalize());
      const mean = dirs.reduce((a, d) => a.add(d), new Vector3()).normalize();

      // The thumb is the chain pointing furthest from where all the others
      // point. Naming it by its name would only work on this one asset.
      let thumbAt = 0;
      let worst = -1;
      dirs.forEach((d, i) => {
        const s = 1 - d.dot(mean);
        if (s > worst) { worst = s; thumbAt = i; }
      });
      const fingerBase = chains
        .filter((_, i) => i !== thumbAt)
        .reduce((a, c) => a.add(baseOf(c)), new Vector3())
        .multiplyScalar(1 / (chains.length - 1));
      const radial = baseOf(chains[thumbAt]).sub(fingerBase);
      if (radial.lengthSq() < 1e-8) continue;
      radial.normalize();

      // Fanning is measured along the thumb-side axis rather than assumed from
      // hierarchy order, so the index and little finger open away from the
      // middle instead of whichever two happen to be first in the file.
      const along = chains.map((c) => baseOf(c).sub(fingerBase).dot(radial));
      const fanMax = Math.max(...along.filter((_, i) => i !== thumbAt).map(Math.abs), 1e-6);

      // A relaxed hand is not five identical bends: the little finger curls
      // furthest and the index least, and that order is the thumb-side axis
      // read backwards, so it needs no finger names.
      const fa = along.filter((_, i) => i !== thumbAt);
      const aMin = Math.min(...fa), aSpan = Math.max(Math.max(...fa) - aMin, 1e-6);

      // The thumb is the exception. Pressing its tip into the palm plane leaves
      // the splay it is born with, and a relaxed thumb lies along the hand, so
      // its target is the knuckle of whichever finger sits nearest it and the
      // hinge follows from that instead of from the palm normal.
      let indexAt = -1;
      let nearest = -Infinity;
      along.forEach((a, i) => {
        if (i !== thumbAt && a > nearest) { nearest = a; indexAt = i; }
      });

      chains.forEach((bones, i) => {
        const d = dirs[i];
        const palm = new Vector3().crossVectors(d, radial);
        if (palm.lengthSq() < 1e-8) return;
        palm.normalize();
        if (palm.dot(midline.clone().sub(tipOf(bones))) < 0) palm.multiplyScalar(-1);

        const to = i === thumbAt && indexAt >= 0
          ? baseOf(chains[indexAt]).sub(tipOf(bones))
          : palm.clone();
        to.addScaledVector(d, -to.dot(d));
        if (to.lengthSq() < 1e-8) return;
        to.normalize();
        const flexW = new Vector3().crossVectors(d, to).normalize();

        for (let k = 0; k < bones.length; k++) {
          const b = bones[k];
          b.getWorldQuaternion(wq).invert();
          list.push({
            bone: b,
            side,
            rest: b.quaternion.clone(),
            axis: flexW.clone().applyQuaternion(wq).normalize(),
            spreadAxis: palm.clone().applyQuaternion(wq).normalize(),
            // A relaxed hand is not a uniform bend: the proximal joint carries
            // most of it and the tip joint barely moves.
            angle: (i === thumbAt ? THUMB_CURL : FINGER_CURL)[k] ?? 0,
            scale: i === thumbAt ? 1 : 1.22 - 0.37 * ((along[i] - aMin) / aSpan),
            spread: i === thumbAt ? 0 : (along[i] / fanMax) * 0.055,
          });
        }
      });
    }
    return list.length ? list : null;
  }

  const _hq = new Quaternion();

  // The arm's own arc, in one place: +1 is the hand behind her, -1 in front.
  // fk() and poseHands() both read it, because the first version of the hand
  // clench derived sin() where the shoulder derived -cos(), so the fingers
  // tightened at mid-swing instead of at the front of the arc -- a full quarter
  // cycle late, and invisible in any single still.
  function armSwing(th) {
    return -Math.cos(th + GAIT.armLag * Math.PI * 2);
  }

  function poseHands(amp, p) {
    if (!hands) hands = buildHands();
    if (!hands) return;
    const t = p * Math.PI * 2;
    for (const h of hands) {
      // The hand half-clenches as the arm swings forward and relaxes on the
      // back swing; enough to stop the fingers reading as painted on, not enough
      // to turn a walk into a marching arm. The sign is minus because `swing` is
      // -1 in front: written the other way it opened the hand on the forward
      // swing, which at full amplitude reads as reaching rather than walking.
      const swing = armSwing(t + (h.side === 'left' ? Math.PI : 0));
      const grip = 1 - 0.14 * swing * amp;
      _hq.setFromAxisAngle(h.axis, h.angle * h.scale * grip);
      h.bone.quaternion.copy(h.rest).multiply(_hq);
      if (h.spread) {
        _hq.setFromAxisAngle(h.spreadAxis, h.spread);
        h.bone.quaternion.multiply(_hq);
      }
    }
  }

  // A VRoid spring set is authored for a standing avatar: stiffness around 0.5
  // with drag 0.4 and no gravity, which holds the hair within a centimetre of
  // still under a 2 cm pelvis bob. Multipliers rather than absolute values, so
  // the same call lands sensibly on an asset whose author used different ones.
  const _hb2 = new Vector3(0, -1, 0);

  function tuneSprings({ stiffness = 0.34, drag = 0.62, gravity = 2.6 } = {}) {
    const sb = vrm.springBoneManager;
    if (!sb) return 0;
    let n = 0;
    for (const j of sb.joints) {
      const s = j.settings;
      s.stiffness *= stiffness;
      s.dragForce *= drag;
      s.gravityPower = Math.max(0.05, s.gravityPower * gravity);
      s.gravityDir = s.gravityDir || _hb2.clone();
      n++;
    }
    return n;
  }

  function fk(p, amp) {
    const t = p * Math.PI * 2;
    vrm.humanoid.resetNormalizedPose();
    const hb = hipsNode();

    if (hb && restHips) {
      // 参考 three-procedural-locomotion: 骨盆在步态周期中有垂直运动（双支撑期最低，单支撑期最高）
      // 使用 cos(2t) 因为每个周期有两次双支撑期（左右脚着地）
      const verticalBob = -Math.abs(Math.cos(2 * t)) * 0.015 * amp; // 1.5cm 垂直运动幅度
      const sway = Math.cos(t) * GAIT.pelvisSway * amp;
      hb.position.set(restHips.x + sway, restHips.y + verticalBob, restHips.z);
    }

    const a = flip;
    // The lean is posture, not effort: it is the amount this asset's rest spine
    // has to be straightened to put the head back over the hip joints, so the
    // walk and the standing pose carry the same value. Scaling it by speed, as
    // this used to, meant she stood 36 mm further back than she walked and spent
    // the first half a stride folding forward.
    const lean = GAIT.lean;
    const rollBack = Math.cos(t) * GAIT.pelvisRoll * GAIT.rollCancel * amp;
    const posture = basePose(breath(), lean, rollBack);

    for (const side of ['left', 'right']) {
      const sign = side === 'left' ? -1 : 1;
      // The leg arc that solveLegs() now derives from the foot track; the arm
      // simply opposes it. left and right are half a cycle apart, and the leg
      // naming convention is the only thing here that is a guess about the model
      // rather than a fact about walking, so `sign` is the knob to turn if the
      // gait moonwalks.
      const th = t + (side === 'left' ? Math.PI : 0);

      // +1 is the arm behind her, -1 in front. The same value drives all three
      // of its channels -- sagittal swing, abduction, elbow flexion -- so they
      // cannot drift out of phase with each other, and poseHands() reads it off
      // armSwing() rather than re-deriving a fourth one.
      const swing = armSwing(th);
      set(`${side}UpperArm`, swing * GAIT.arm * amp * a, 0,
        sign * (ARM_DOWN - GAIT.armOut * (0.5 + 0.5 * swing) * amp));
      set(`${side}LowerArm`, 0, sign * (ELBOW_REST + (GAIT.elbow - ELBOW_REST) * amp +
        GAIT.elbowSwing * swing * amp) * a, 0);
    }

    set('hips', 0, Math.cos(t) * GAIT.pelvisYaw * amp, -Math.cos(t) * GAIT.pelvisRoll * amp);
    // The torso and head counter the pelvis so the gaze stays on the horizon;
    // without this the whole upper body yaws and she looks drunk.
    set('upperChest', posture.upperChest, -Math.cos(t) * GAIT.torsoCounter * amp,
      Math.cos(t) * GAIT.shoulderRoll * amp);
    // The pitches come from basePose so the standing pose and this one cannot
    // disagree; only the dynamic yaw and roll are added here.
    //
    // The yaw is NEGATIVE because it is a counter: the pelvis turns +cos, the
    // thorax answers -cos, and the head has to answer the same way. Written with
    // the pelvis's own sign it added, and the head swung 15 degrees peak-to-peak
    // every cycle -- she was looking left and right at the rhythm of her steps.
    set('neck', posture.neck, -Math.cos(t) * GAIT.headCounter * amp);
    set('head', 0, -Math.cos(t) * GAIT.headCounter * 0.6 * amp);
  }

  measureLegs();

  function update(dt) {
    dt = Math.min(dt, 1 / 20);
    state.time += dt;
    // Ease the speed so a click-to-move order does not break a ankle.
    state.speed += (state.target - state.speed) * Math.min(1, dt * 6);
    state.heading += state.turn * dt;
    // Distance-locked rather than time-locked, because the feet may not slide.
    // The stride a body can actually take shrinks with speed, so speed below the
    // reference walk buys a shorter step at the same 1.05 s cadence instead of
    // the same step taken faster.
    const v = Math.abs(state.speed);
    const amp = Math.min(1, v / WALK_SPEED);
    state.phase = (state.phase + (dt * v) / Math.max(STRIDE * amp, 1e-3)) % 1;

    root.rotation.y = state.heading;
    if (state.advance) {
      const d = state.speed * dt;
      root.position.x += Math.sin(state.heading) * d;
      root.position.z += Math.cos(state.heading) * d;
    }

    pose(state.phase);
    applyBlink(dt);
    // Spring bones (hair, skirt) integrate here, and they read the hips motion
    // the pose just wrote — which is why the hair lags the body the way the
    // reference does instead of being animated separately.
    vrm.update(dt);
    // Hands go *after* vrm.update, not inside pose(). humanoid.update() copies
    // the normalized rig over every raw bone, and the fingers are not on the
    // normalized map, so anything written to them before this line is erased in
    // the same frame. Verified: writing then calling humanoid.update() yields
    // rotation 0; writing after it holds.
    poseHands(Math.min(1, Math.abs(state.speed) / WALK_SPEED), state.phase);
    return state.time;
  }

  return {
    root,
    vrm,
    state,
    STRIDE,
    WALK_SPEED,
    DUTY,
    TOUCH,
    // Read back out of the asset, exposed so a harness can check the gait
    // against the body rather than against a number in the source.
    rig: { LEG, L1, L2, ANKLE_H, TOE, HEEL, REST, RESTFOOT, RESTHIPY, HIPX, STRIKE, TOE_OFF, STRIDE, GAIT },
    footTarget,
    soleY,
    update,
    pose,
    // Exposed because it is the one part of the pose that has to be applied
    // after vrm.update(); anything driving pose() and vrm.update() by hand
    // (the QA harness's freeze mode, for instance) must call this last too.
    poseHands,
    setSpeed(v) { state.target = v; },
    setTurn(v) { state.turn = v; },
    setHeading(v) { state.heading = v; },
    moveTo(x, z) { root.position.set(x, 0, z); },
  };
}
