// ---------------------------------------------------------------------------
// Where the hands go while she eats.
//
// This layer is written straight onto the VRM's normalized bones, not onto the
// Xbot clips. That is deliberate: the retarget in vrm-clips.js copies a source
// bone's rotation *relative to its own pelvis* onto the matching normalized
// bone, so an angle authored on `mixamorig:LeftArm` means something in the
// robot's joint axes and something else entirely in hers. Tuning those angles
// against what her arm then did was guesswork — which is how the bag ended up
// skewered through the hand and the feeding arm ended up slapping her face.
//
// Here the wrist is *commanded*: a point in her own body frame, metres from her
// own pelvis. A two-bone solve turns that point into upper- and lower-arm
// rotations, so the grip stays where it was drawn no matter what the gait is
// doing under it, and the tests can assert on where her hand actually lands.
//
// The bone frames are read off the rig rather than assumed. Measured on the
// shipped VRM, with every normalized bone at identity, each bone's local axes
// coincide with the body axes and the arm chain runs along X — out to +X on her
// left, out to -X on her right. In the hand, fingers still run along ±X, the
// knuckle line along Z with the index at +Z, and the palm faces local -Y.
// ---------------------------------------------------------------------------

import { Matrix4, Quaternion, Vector3 } from 'three';

export const SNACK_DURATIONS = { hold: 3.2, open: 1.25, eat: 2.4 };

// Root-local offset from the head bone to her lips, taken off the mesh bounds:
// the face front sits at z +0.09 and the mouth line below the eye line.
export const HEAD_MOUTH_OFFSET = [0, -0.061, 0.085];

// The bag hand. Held in front of the sternum — not out at her left — because the
// free hand has to reach its mouth on a normal arm's length. The palm lies flat
// against the bag's left face, so the package sits on the centre line.
const BAG_HAND = {
  grip: [0.090, 1.055, 0.255],
  pole: [0.30, -0.90, -0.10],
  fin: [0.10, -0.35, 0.93],
  palm: [-0.85, -0.20, 0.35],
  curl: 0.85,
  pinch: 0.45,
};

const BAG_HAND_RAISED = {
  grip: [0.090, 1.068, 0.248],
  pole: [0.30, -0.90, -0.10],
  fin: [0.10, -0.35, 0.93],
  palm: [-0.85, -0.20, 0.35],
  curl: 0.85,
  pinch: 0.45,
};

// Right hand at rest while the snack layer owns it: hanging, a little forward.
const FREE_REST = {
  grip: [-0.150, 0.900, 0.075],
  pole: [-0.80, -0.35, 0.15],
  fin: [0.20, -0.90, 0.35],
  palm: [-0.85, -0.05, -0.50],
  curl: 0.22,
  pinch: 0.05,
};

// Fingers into the top of the bag, thumb hooked over the rim. This is the far
// end of the right arm's reach, so the package has to be on the centre line for
// it to be reachable at all.
const FREE_AT_BAG = {
  grip: [0.060, 1.185, 0.330],
  pole: [-0.45, -0.55, 0.35],
  fin: [0.60, -0.45, 0.45],
  palm: [-0.35, 0.60, -0.72],
  curl: 0.60,
  pinch: 0.65,
};

// The chip at her lips: approached from below and to the right, so nothing ever
// passes over the face on the way in.
const FREE_AT_MOUTH = {
  grip: [0.020, 1.290, 0.105],
  pole: [-0.62, -0.42, 0.30],
  fin: [-0.20, 0.42, -0.88],
  palm: [-0.30, 0.85, 0.42],
  curl: 0.85,
  pinch: 0.95,
};

const FREE_LIFT = {
  grip: [0.010, 1.175, 0.150],
  pole: [-0.58, -0.48, 0.34],
  fin: [0.10, 0.05, -0.99],
  palm: [-0.40, 0.75, -0.53],
  curl: 0.70,
  pinch: 0.85,
};

const FREE_LOW = {
  grip: [-0.060, 1.020, 0.170],
  pole: [-0.72, -0.45, 0.25],
  fin: [0.30, -0.65, 0.70],
  palm: [-0.70, 0.15, -0.70],
  curl: 0.40,
  pinch: 0.40,
};

// phase, right-hand frame. The left hand holds the bag through all of it.
const KEYS = {
  hold: [
    [0, FREE_REST], [0.5, { ...FREE_REST, grip: [-0.150, 0.908, 0.082] }], [1, FREE_REST],
  ],
  open: [
    [0, FREE_REST],
    [0.25, FREE_AT_BAG],
    [0.45, { ...FREE_AT_BAG, grip: [0.050, 1.210, 0.330], fin: [0.45, -0.25, 0.75], curl: 0.20, pinch: 0.35 }],
    [0.65, { ...FREE_AT_BAG, grip: [0.030, 1.230, 0.345], fin: [0.55, -0.35, 0.60], curl: 0.75, pinch: 0.80 }],
    [1, FREE_REST],
  ],
  eat: [
    [0, FREE_REST],
    [0.12, FREE_AT_BAG],
    [0.24, { ...FREE_AT_BAG, curl: 0.55, pinch: 0.80 }],
    [0.40, FREE_LIFT],
    [0.52, FREE_AT_MOUTH],
    [0.66, { ...FREE_AT_MOUTH, grip: [0.024, 1.283, 0.112] }],
    [0.82, FREE_LOW],
    [1, FREE_REST],
  ],
};

const LEFT_KEYS = { hold: [[0, BAG_HAND], [0.5, BAG_HAND_RAISED], [1, BAG_HAND]], open: [[0, BAG_HAND]], eat: [[0, BAG_HAND], [0.5, BAG_HAND_RAISED], [1, BAG_HAND]] };

const FINGERS = ['Index', 'Middle', 'Ring', 'Little'];
// Radians per joint at a full curl, proximal to distal.
const CURL_ANGLE = [0.95, 0.85, 0.55];
const THUMB_SWING = 0.85;
const THUMB_CURL = [0.55, 0.45];

const _target = new Vector3(), _shoulder = new Vector3();
const _toPole = new Vector3(), _dir = new Vector3();
const _elbow = new Vector3(), _upperDir = new Vector3(), _lowerDir = new Vector3();
const _normal = new Vector3(), _x = new Vector3(), _y = new Vector3(), _z = new Vector3();
const _fin = new Vector3(), _palm = new Vector3(), _tmp = new Vector3();
const _q = new Quaternion(), _pq = new Quaternion(), _rootQ = new Quaternion(), _basis = new Matrix4();
const Z_AXIS = new Vector3(0, 0, 1);
const Y_AXIS = new Vector3(0, 1, 0);

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function frameAt(keys, phase) {
  if (keys.length === 1) return keys[0][1];
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] < phase) i++;
  const [pa, a] = keys[i];
  const [pb, b] = keys[i + 1];
  const t = smooth(pa, pb, phase);
  if (a === b || t === 0) return a;
  return {
    grip: a.grip.map((v, k) => v + (b.grip[k] - v) * t),
    pole: a.pole.map((v, k) => v + (b.pole[k] - v) * t),
    fin: a.fin.map((v, k) => v + (b.fin[k] - v) * t),
    palm: a.palm.map((v, k) => v + (b.palm[k] - v) * t),
    curl: a.curl + (b.curl - a.curl) * t,
    pinch: a.pinch + (b.pinch - a.pinch) * t,
  };
}

export function createSnackPoseApplier({ bones, root }) {
  // Turns a commanded wrist point into the two bones above it, then writes all
  // three as absolute local rotations blended by `weight`.
  function poseArm(side, frame, weight) {
    const upper = bones[`${side}UpperArm`];
    const lower = bones[`${side}LowerArm`];
    const hand = bones[`${side}Hand`];
    if (!upper || !lower || !hand) return;
    const l1 = lower.position.length();
    const l2 = hand.position.length();
    if (!(l1 > 0.01 && l2 > 0.01)) return;
    // Her right chain is laid out along local -X, so the bone's own axis has to
    // be negated for the same world direction; taking it off the rig instead of
    // naming the side keeps this correct if the rig is ever re-exported mirrored.
    const chain = Math.sign(lower.position.x) || 1;

    upper.getWorldPosition(_shoulder);
    root.localToWorld(_target.set(frame.grip[0], frame.grip[1], frame.grip[2]));
    _dir.subVectors(_target, _shoulder);
    const full = l1 + l2;
    let reach = _dir.length();
    if (reach < 1e-5) return;
    // Folded past the elbow's own radius or stretched past the shoulder's.
    reach = Math.min(reach, full * 0.995);
    reach = Math.max(reach, Math.abs(l1 - l2) + 0.02);
    // Kept as a unit vector from here: the pole is projected out of it and the
    // elbow offset is solved against it, both of which only hold for |dir| = 1.
    _dir.divideScalar(_dir.length());
    _target.copy(_shoulder).addScaledVector(_dir, reach);

    // `pole` is a body-frame direction, so it turns with her but does not
    // translate: carry it as a vector, not a point.
    root.getWorldQuaternion(_rootQ);
    _toPole.set(frame.pole[0], frame.pole[1], frame.pole[2]).normalize().applyQuaternion(_rootQ);
    _toPole.addScaledVector(_dir, -_toPole.dot(_dir));
    if (_toPole.lengthSq() < 1e-8) _toPole.set(0, 0, 1).addScaledVector(_dir, -_dir.z);
    _toPole.normalize();

    const a = (l1 * l1 - l2 * l2 + reach * reach) / (2 * reach);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    _elbow.copy(_shoulder).addScaledVector(_dir, a).addScaledVector(_toPole, h);

    _upperDir.subVectors(_elbow, _shoulder).normalize();
    _lowerDir.subVectors(_target, _elbow).normalize();
    // The bend plane keeps its normal through the elbow, so the forearm cannot
    // roll onto the wrong side of the joint mid-solve.
    _normal.crossVectors(_toPole, _dir).normalize();

    writeFrame(upper, _upperDir, _normal, chain, weight);
    writeFrame(lower, _lowerDir, _normal, chain, weight);

    _fin.set(frame.fin[0], frame.fin[1], frame.fin[2]).normalize().applyQuaternion(_rootQ);
    // Both are authored in her body frame, like `pole`, and both have to leave it
    // the same way: leaving the palm in world axes is what made the hand roll
    // wrong the moment she faced anywhere but down +Z.
    _palm.set(frame.palm[0], frame.palm[1], frame.palm[2]).normalize().applyQuaternion(_rootQ);
    _tmp.copy(_fin).multiplyScalar(_palm.dot(_fin));
    _palm.sub(_tmp).normalize();
    _y.copy(_palm).multiplyScalar(-1);
    _x.copy(_fin).multiplyScalar(chain);
    _z.crossVectors(_x, _y).normalize();
    _y.crossVectors(_z, _x).normalize();
    writeFrameTo(hand, _x, _y, _z, weight);

    poseFingers(side, frame, weight);
  }

  // A bone whose child lies along local X times `chain`: the columns are the axes
  // we want the bone's own X/Y/Z to land on, in world space.
  function writeFrame(bone, x, normal, chain, weight) {
    _z.copy(normal);
    _x.copy(x).multiplyScalar(chain);
    _y.crossVectors(_z, _x).normalize();
    writeFrameTo(bone, _x, _y, _z, weight);
  }

  function writeFrameTo(bone, x, y, z, weight) {
    _basis.makeBasis(x, y, z);
    _q.setFromRotationMatrix(_basis);
    const parent = bone.parent;
    if (parent) {
      parent.getWorldQuaternion(_pq).invert();
      _q.premultiply(_pq);
    }
    bone.quaternion.slerp(_q, weight);
  }

  function poseFingers(side, frame, weight) {
    // Fingers curl toward the palm, which is local -Y, so the bend is about Z:
    // negative on the left where the chain runs +X, positive on the right.
    const sign = side === 'left' ? -1 : 1;
    for (const finger of FINGERS) {
      for (let j = 0; j < CURL_ANGLE.length; j++) {
        const bone = bones[`${side}${finger}${['Proximal', 'Intermediate', 'Distal'][j]}`];
        if (!bone) continue;
        _q.setFromAxisAngle(Z_AXIS, sign * frame.curl * CURL_ANGLE[j]);
        bone.quaternion.slerp(_q, weight);
      }
    }
    const meta = bones[`${side}ThumbMetacarpal`];
    const proximal = bones[`${side}ThumbProximal`];
    const distal = bones[`${side}ThumbDistal`];
    // The thumb swings across the palm on the opposite sense: it has to travel
    // toward the fingertips, which is +Z-to-X on the left and +Z-to--X on right.
    if (meta) {
      _q.setFromAxisAngle(Y_AXIS, -sign * frame.pinch * THUMB_SWING);
      meta.quaternion.slerp(_q, weight);
    }
    for (const [bone, angle] of [[proximal, THUMB_CURL[0]], [distal, THUMB_CURL[1]]]) {
      if (!bone) continue;
      _q.setFromAxisAngle(Z_AXIS, sign * frame.pinch * angle);
      bone.quaternion.slerp(_q, weight);
    }
  }

  return function applySnackPose({ mode, phase = 0, weight = 0 }) {
    if (!mode || weight <= 0) return;
    const keys = KEYS[mode];
    if (!keys) return;
    root.updateMatrixWorld(true);
    poseArm('left', frameAt(LEFT_KEYS[mode] || [[0, BAG_HAND]], phase), weight);
    poseArm('right', frameAt(keys, phase), weight);
  };
}
