// ---------------------------------------------------------------------------
// Walking. Deliberately not a physics engine: the player is a 0.32 m
// radius cylinder that slides along axis-aligned boxes, and the floor is a closed
// form over the site plan rather than a raycast against the meshes. That keeps the
// controller deterministic (no tunnelling through the glazing at 60 fps) and lets
// the store be entered through its door without any collider authoring.
//
// The controller owns the camera only while it is enabled; on exit it hands the
// camera back by re-aiming OrbitControls at wherever the walker is standing, so
// switching modes never snaps the view.
//
// It is also the single owner of the body's position when the VRM avatar is
// attached — the gait in char/avatar.js is driven by the ground speed this file
// actually allowed, so the collision solver and the feet cannot disagree about
// whether she moved. The view defaults to third person behind her; `view` switches
// to the eye-in-skull camera that this controller used to be all by itself.
//
// Storeys. The original plan was a single sheet of ground with three candidate
// heights, and every one of those heights was a function of (x, z) alone, so there
// was no such thing as "which floor am I on". Walking up into 301 needs that idea,
// and bolting a second vertical axis onto the existing formula would have made the
// answer depend on evaluation order. So instead the walker now keeps `feet` as
// state: a surface only counts if it lies within RISE of where the feet already
// are, and the nearest such surface wins. A stair is then just a surface whose
// height varies along its run, which is why the flights below are ramps rather than
// step colliders — they read continuously, cost nothing per frame, and cannot
// stutter the eye.
// ---------------------------------------------------------------------------

import { Vector3 } from 'three';
import { SITE, RES, LOT } from '../site.js';

const EYE = 1.62;
const RADIUS = 0.32;
const WALK_SPEED = 1.75;
const RUN_SPEED = 3.3;
// Third person, which is the default view now that there is a body to look at.
// The camera trails the walker on a mouse-driven orbit rather than sitting in her
// skull, so it needs its own geometry: a lever arm, a focal length, and a much
// tighter pitch window — the first-person range is for eyes in a head, and on a
// 3.2 m lever looking up 60 degrees puts the camera under the road.
const CAM_DIST = 3.2;
const CAM_MAX_FOLLOW = 4.8;
const CAM_RECOVER_TIME = 0.28;
// The orbit camera's 37 degrees is an architectural focal length: it flattens a
// street and keeps a shop's frontage square. On that focal length a full body needs
// 5.6 m of clear space behind her, which no room in this site has, so the chase view
// borrows the focal length the scene's own presets use and stands closer.
const CAM_FOV = 46;
const CAM_R = 0.10;
// Reference boom length for close-view framing compression.
const CAM_MIN = 0.38;
const CAM_PADDING = CAM_R + 0.06;
// Where the occlusion march starts. Thin walls still have to be found before the
// boom can decide whether a rear view fits at all.
const CAM_SCAN = 0.14;
// Measured from the feet, so a stair, a kerb and the shop floor all carry the camera
// with the body. Just under her own eye line: the frame wants a strip of wet ground
// below her, because that is where this scene's reflection lives.
const CAM_PIVOT = 1.05;
const CAMERA_IGNORED_TAGS = new Set(['pole', 'signal', 'railMain', 'railSide', 'rack', 'treePit', 'bins']);
const CAM_UP = 0.42;
const CAM_DOWN = -0.85;
// Her speeds, and Shift is the only way to exceed them. The gait is no longer
// authored: @drawcall/animate plans the steps from these numbers (cadence grows
// with the square root of speed, as in motion capture) and pins every planted
// sole to its spot on the ground, so she never skates whatever speed she is
// given. The first-person walker keeps its own faster pace because it has no
// body to keep in step with.
// The clip set's own authored speeds. The walk and run cycles were recorded at
// these ground speeds, so playing them at one times scale keeps the soles on the
// ground; any other pace is reached by scaling playback, which the clip driver
// does from the actual speed every frame.
const AV_WALK = 1.55;
const AV_RUN = 3.6;
// How far above or below the feet a surface may sit and still count as "the floor
// you are on". Has to clear one flight's rise (1.43 m) so a stair keeps hold of you
// mid-run, and stay under a full storey (2.86 m) so the 2F slab cannot steal you off
// the 1F hall while you walk beneath it.
const RISE = 1.70;
// Below this, follow the surface exactly instead of easing toward it. Stair ramps
// move the eye a few centimetres per frame, and an 11 Hz ease lagging a 30-degree
// ramp reads as wading through treacle; a kerb lip is bigger than this and still
// wants the ease, so it reads as a step.
const SNAP = 0.10;
// A wall only stops you if its top is more than this above your feet. Also the
// tolerance used to decide which storey a wall belongs to.
const TOL = 0.35;
// Crown height. A band that starts above this is over your head, so you can pass
// under it — which is how the entrance stays open on 1F while the same footprint is
// solid wall two storeys up.
const HEAD = 1.80;

const S = SITE.store;
const E = SITE.elev;
const FRONT = S.z1;
const F = RES.F;
const MID = F.map((y) => y + RES.stair.risers * RES.stair.rise);

// ------------------------------------------------------------------ colliders
// Each box is { x0, z0, x1, z1, y0, y1 } in plan plus the band of heights it
// occupies. y0/y1 default to "the whole scene", which is what every street and
// store collider already means.

function box(x0, z0, x1, z1, tag = 'wall', y0 = -1e3, y1 = 1e3) {
  return { x0, z0, x1, z1, tag, y0, y1 };
}

function buildColliders(shelfBlocks = [], blockers = []) {
  const list = [];
  const doorL = SITE.door.x0;
  const doorR = SITE.door.x1;
  const t = 0.30;

  for (const b of shelfBlocks) list.push(box(b.x0, b.z0, b.x1, b.z1, 'fixture', b.y0, b.y1));
  for (const b of blockers) {
    if (b.bands) {
      for (const band of b.bands) list.push(box(b.x0, band.z0, b.x1, band.z1, b.tag || 'prop', band.y0, band.y1));
    } else {
      list.push(box(b.x0, b.z0, b.x1, b.z1, b.tag || 'prop', b.y0, b.y1));
    }
  }

  // Store shell. The front wall is split so the sliding door is the only opening.
  list.push(box(S.x0 - 0.1, FRONT - t, doorL - 0.08, FRONT + t, 'frontL'));
  list.push(box(doorR + 0.08, FRONT - t, S.x1 + 0.1, FRONT + t, 'frontR'));
  list.push(box(S.x0 - t, S.z0 - t, S.x0 + 0.06, FRONT + t, 'west'));
  list.push(box(S.x1 - 0.06, S.z0 - t, S.x1 + t, FRONT + t, 'east'));
  list.push(box(S.x0 - t, S.z0 - t, S.x1 + t, S.z0 + 0.06, 'back'));

  // Railings along the kerb: they read as a fence, so they have to stop you.
  //
  // The tops below are the heights the geometry actually reaches, and they are here
  // for the camera's benefit rather than the body's. A body only cares that a top
  // clears a step, so ±1e3 was always good enough for it; a lens at 1.4 m cares
  // very much, because a knee-high railing that is treated as a wall drags the
  // camera into her back every time she walks along the kerb.
  const r = SITE.fixtures.railing;
  list.push(box(r.x0, r.z - 0.09, r.x1, r.z + 0.09, 'railMain', undefined, 1.05));
  const rs = SITE.fixtures.railingSide;
  list.push(box(rs.x - 0.09, rs.z0, rs.x + 0.09, rs.z1, 'railSide', undefined, 1.05));

  // Fixed street furniture, inflated to a comfortable bump.
  const f = SITE.fixtures;
  for (const p of [f.poleCorner, f.poleWest, f.poleNorth, f.poleFarWest, f.signal]) {
    list.push(box(p.x - 0.26, p.z - 0.26, p.x + 0.26, p.z + 0.26, 'pole'));
  }
  // The tree pit the 桜 will grow out of is reserved ground, and a planter set into
  // the paving is exactly the kind of thing you clip through if nobody boxes it.
  list.push(box(f.sakura.x - f.sakura.pit / 2, f.sakura.z - f.sakura.pit / 2,
    f.sakura.x + f.sakura.pit / 2, f.sakura.z + f.sakura.pit / 2, 'treePit', LOT.y, LOT.y + 0.5));
  const br = f.bikeRack;
  // count is the number of hoops, so the last one sits at (count - 1) * pitch;
  // using count here hung a metre of invisible rail over the pavement.
  // 1.10 is the top of a saddle in the hoop, not the hoop itself.
  list.push(box(br.x - 0.5, br.z - 0.45, br.x + (br.count - 1) * br.pitch + 0.35, br.z + 0.45, 'rack', undefined, 1.10));

  // Vending machines and the bin station stand against the west/east faces.
  // A machine is 1.85 m of enamel: it is a wall from a camera's point of view, and
  // saying so is what makes the number do work here rather than just describe prop.
  // props.js centres each machine at v.x + 0.95 with a 1.14 m body, so it spans
  // v.x+0.38 .. v.x+1.52. The old collider sat 0.95 m west of the enamel: the
  // player walked through most of the machine and hit an invisible wall beside it.
  for (const v of SITE.vending) {
    list.push(box(v.x + 0.38, FRONT + 0.05, v.x + 1.52, FRONT + 0.95, 'vend', undefined, 2.02));
  }
  // Bins run from z0-0.52 (mesh screen) to z0+2.1 (last unit + lid); the old
  // collider was shifted 2.4 m north and covered a hole in the pavement.
  const b = SITE.bins;
  list.push(box(b.x - 0.45, b.z0 - 0.55, b.x + 0.55, b.z0 + 2.2, 'bins', undefined, 1.05));

  for (const c of residenceShell()) list.push(c);

  return list;
}

// The flat's front door is a moving obstacle, not a static box: it is a leaf a
// metre long hanging off a hinge, so the thing to test against is the segment
// from the hinge to wherever the free edge has swung to. A box alone is wrong
// twice over — the doorway is passable while the leaf stands open inside it,
// and the open leaf itself is a metre of solid board laid along the hall, which
// is exactly where someone walks as they come in.
const DOOR = {
  hx: RES.x1 - 0.055,                     // hinge line, in the wall's inner third
  z0: RES.door.z0,
  w: RES.door.z1 - RES.door.z0,           // 1.00 m leaf
  swing: 1.52,                            // matches the mesh's own set()
  half: 0.035,                            // half the leaf's thickness, plus trim
};
const DOOR_HIT = { tag: 'homeDoor' };

function distToSegment(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az;
  const wx = px - ax, wz = pz - az;
  const len2 = vx * vx + vz * vz;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / len2)) : 0;
  return Math.hypot(wx - vx * t, wz - vz * t);
}

// The flat's own envelope. Every opening is expressed as a height band rather than
// as a hole in the plan, which is what lets the shared entrance be the only gap on
// 1F while the same footprint stays solid two storeys up.
function residenceShell() {
  const R = RES;
  const out = [];
  const top = R.parapet;
  const hh = R.ceilH;
  // East face, off the alley, split around the entrance.
  out.push(box(R.x1 - R.t, R.z0, R.x1, R.door.z0, 'resE-n'));
  out.push(box(R.x1 - R.t, R.door.z1, R.x1, R.z1, 'resE-s'));
  out.push(box(R.x1 - R.t, R.door.z0, R.x1, R.door.z1, 'resHead', F[0] + R.door.h, top));
  // The other three faces are solid the whole height: the windows on them are
  // 網戸 and glass, not something you climb out of.
  out.push(box(R.x0, R.z0, R.x0 + R.t, R.z1, 'resW'));
  out.push(box(R.x0, R.z0, R.x1, R.z0 + R.t, 'resN'));
  out.push(box(R.x0, R.z1 - R.t, R.x1, R.z1, 'resS'));

  // Corridor's west wall, 1F and 2F only. On 3F that footprint is inside 301, so
  // leaving the band out is what stops an invisible wall crossing the living room.
  for (const k of [0, 1]) {
    out.push(box(ST.xHi - 0.10, R.hall.z0, ST.xHi, R.hall.z1, `hallW${k}`, F[k], F[k] + hh));
  }
  // A switch-back has a spine wall between its two flights. Without it the ramp
  // below and the ramp above sit 1.43 m apart in the same plan strip, inside RISE of
  // each other, so sidestepping off flight A quietly lifted you onto flight B and
  // then dropped you off its far edge.
  //
  // It has to be one box the full height of the shaft, not one per storey. `hits()`
  // discards a collider whose top is within a step of the feet, which is right for a
  // wall on the storey you are standing on and wrong for a spine: on the last tread
  // of flight B' the feet are exactly at F[2], so a spine that stopped at F[2] was
  // skipped, and stepping north there let the walker fall 1.4 m onto flight A' below.
  out.push(box(ST.xLo, ST.bandB.z0 - 0.06, ST.xHi, ST.bandB.z0 + 0.06, 'spine', F[0], F[2] + hh));
  // The flights' southern cheek, on the line z = 廊下北端. North of it is the stair;
  // south of it is the 前室 two storeys down at 1F, 201 at 2F and 301 at 3F, so the
  // same line is a wall on every storey and one box covers all three. It had no
  // collider at all over the flights' own x range — `railW` starts at 踊り場西端 — and
  // sidestepping off flight B there was a 2.2 m drop onto the ground slab.
  out.push(box(ST.xLo, R.hall.z0 - 0.06, ST.xHi, R.hall.z0 + 0.06, 'flightS', F[0], F[2] + hh));
  // 3F's west edge of the top landing, over flight A'. It stays open one storey down,
  // because that is where both flights arrive, so the band starts at F[2].
  out.push(box(ST.xHi - 0.06, ST.landW.z0, ST.xHi + 0.06, ST.bandB.z0, 'railE2', F[2], F[2] + 1.02));
  // The ground flight's east face, at the height of the 1F floor it stands on. Left
  // open, 前室 westward became a walk-in concrete slab: the walker stopped 1.6 m above
  // the ground inside flight B and the frame went grey.
  out.push(box(ST.xHi - 0.08, ST.bandB.z0, ST.xHi, ST.bandB.z1, 'flightB0', F[0], F[0] + 1.58));
  for (const k of [0, 1]) {
    // Open edge of the half-landing: the void down to the flight below.
    out.push(box(ST.landW.x0, R.hall.z0 - 0.06, ST.landW.x1, R.hall.z0, `railW${k}`, MID[k], MID[k] + 1.02));
  }
  // 201's frontage across the south of the second-floor landing. Shut, unlit, and
  // solid enough that nobody wonders what is down there.
  out.push(box(ST.landE.x0, R.hall.z0 - 0.10, ST.landE.x1, R.hall.z0, 'u201', F[1], F[1] + hh));

  // 3F: the wall between the top landing and 301, opened for the front door.
  const d = R.roomDoor;
  const zb = d.z;
  out.push(box(ST.landE.x0, zb - 0.10, d.x0, zb, 'rmW-of', F[2], F[2] + hh));
  out.push(box(d.x1, zb - 0.10, ST.landE.x1, zb, 'rmW-od', F[2], F[2] + hh));
  out.push(box(d.x0, zb - 0.10, d.x1, zb, 'rmHead', F[2] + 2.05, F[2] + hh));
  return out;
}

// ---------------------------------------------------------------------- floor
// Walkable plates and stair ramps, both derived from the RES table so residence.js
// can move a landing and the walker follows without a second edit here.
//
// The plan is otherwise three surfaces: the crowned carriageway, the kerbed
// sidewalk, and the raised shop floor.

const ST = RES.stair;

// Interior walkable surfaces. The ground floor is one slab under the whole shell,
// which is what makes the space beneath the flights 自転車置場 rather than a hole in
// the world; above it only the landings, the flights and 301 exist, because the
// other two units are shut and unlit and a plate you cannot reach is just a way to
// fall down one.
const INNER = { x0: RES.x0 + RES.t, x1: RES.x1 - RES.t, z0: RES.z0 + RES.t, z1: RES.z1 - RES.t };

const PLATES = [
  { ...INNER, y: F[0] },
  { ...ST.landW, y: MID[0] },
  { ...ST.landE, y: F[1] },
  { ...ST.landW, y: MID[1] },
  { ...ST.landE, y: F[2] },
  // 301 itself, entered off the top landing.
  { ...RES.room, y: F[2] },
  // The raised pavement opposite the shop is drawn at kerb height; without a
  // walkable plate the body falls to the road crown and clips through its top.
  {
    x0: SITE.road.main.x0, x1: SITE.road.main.x1,
    z0: SITE.road.farWalk.z0, z1: SITE.road.farWalk.z1,
    y: SITE.curb.height,
  },
];

// Flight A climbs away from the corridor end toward the west, flight B climbs back
// east one storey up. ya is the height at x0 (the west edge), yb at x1 (the east).
const RAMPS = [0, 1].flatMap((k) => [
  { x0: ST.xLo, x1: ST.xHi, ...ST.bandA, ya: MID[k], yb: F[k] },
  { x0: ST.xLo, x1: ST.xHi, ...ST.bandB, ya: MID[k], yb: F[k + 1] },
]);
for (const r of RAMPS) r.run = r.x1 - r.x0;

// Everything at street level that is not the site sheet: the alley, the yard west of
// the shop and the strip behind it. buildGround never covered these, so before the
// flat existed the walker was already standing on nothing back here.
const inRect = (x, z, r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;

function groundY(x, z) {
  if (x > S.x0 + 0.2 && x < S.x1 - 0.2 && z > S.z0 + 0.2 && z < FRONT + 0.1) return E.plinth;
  if (inRect(x, z, SITE.catCafe.building)) return SITE.catCafe.floor;
  if (inRect(x, z, SITE.catCafe.eastBank)) return SITE.curb.height;
  if (inRect(x, z, SITE.road.farWalk)) return SITE.curb.height;
  const wf = SITE.walk.front;
  const wr = SITE.walk.right;
  const onWalk = (z >= wf.z0 && z <= wf.z1 && x >= SITE.bounds.x0 && x <= SITE.bounds.x1)
    || (x >= wr.x0 && x <= wr.x1 && z >= SITE.bounds.z0 && z <= SITE.walk.front.z0);
  if (onWalk) return SITE.curb.height;
  if (inRect(x, z, LOT.alley) || inRect(x, z, LOT.yard) || inRect(x, z, LOT.rear)) return LOT.y;
  // Same crown term world/street.js displaces the asphalt with.
  return Math.max(-0.34, -z * z * 0.0008);
}

// The surface the walker is standing on, given where its feet already are. Returns
// null when the plan has nothing to offer at that height, which the caller reads as
// "go back to the site sheet".
function surfaceAt(x, z, feet) {
  let best = null;
  const score = (y) => Math.abs(y - feet);
  for (const p of PLATES) {
    if (!inRect(x, z, p)) continue;
    const d = score(p.y);
    if (d <= RISE && (best === null || d < best)) best = p.y;
  }
  for (const r of RAMPS) {
    if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue;
    const t = (x - r.x0) / r.run;
    const y = r.ya + (r.yb - r.ya) * t;
    const d = score(y);
    if (d <= RISE && (best === null || d < best)) best = y;
  }
  return best;
}

// -------------------------------------------------------------------- control

export function createWalk({ camera, controls, store, residence, dom, onModeChange, audio, extraBlockers = [], extraDoorBlockers = [] }) {
  const colliders = buildColliders(
    store.userData.blockers,
    [...(residence?.userData?.blockers || []), ...extraBlockers],
  );
  const dynamicBlockers = [];
  const storeDoors = store.userData.doorBlockers || [];
  const liveDoors = [...storeDoors, ...extraDoorBlockers];
  const setDoor = residence?.userData?.setDoor || null;
  const setInner = residence?.userData?.setInner || null;
  const roomDoorCollider = { x0: 0, x1: 0, z0: 0, z1: 0, y0: RES.F[2], y1: RES.F[2] + 2.08, tag: 'roomDoor' };
  if (setInner) liveDoors.push(roomDoorCollider);
  function syncRoomDoor(value) {
    const rd = RES.roomDoor;
    const width = rd.x1 - rd.x0;
    const angle = value * 1.52;
    const hingeX = rd.x1;
    const hingeZ = rd.z + 0.03;
    const freeX = hingeX - width * Math.cos(angle);
    const freeZ = hingeZ + width * Math.sin(angle);
    roomDoorCollider.x0 = Math.min(hingeX, freeX) - 0.025;
    roomDoorCollider.x1 = Math.max(hingeX, freeX) + 0.025;
    roomDoorCollider.z0 = Math.min(hingeZ, freeZ) - 0.025;
    roomDoorCollider.z1 = Math.max(hingeZ, freeZ) + 0.025;
  }
  syncRoomDoor(0);
  const keys = new Set();
  let yaw = 0;
  let pitch = 0;
  let enabled = false;
  let runLocked = false;
  let running = false;
  let speed = 0;
  let bob = 0;
  let feet = camera.position.y - EYE;
  let smoothY = surfaceAt(camera.position.x, camera.position.z, feet) ?? groundY(camera.position.x, camera.position.z);
  let doorTarget = 0;
  let doorValue = 0;
  let homeTarget = 0;
  let homeValue = 0;
  let roomTarget = 0;
  let roomValue = 0;
  const pos = new Vector3(4.3, 0, 6.4);
  let bodyTeleported = true;
  let avatar = null;
  let view = 'third';
  let camPull = CAM_DIST;
  let cameraBlockedFor = 0;
  const closeCamera = new Vector3();
  const cameraPivot = new Vector3();
  const cameraFrom = new Vector3();
  const cameraStep = new Vector3();
  const cameraTarget = new Vector3();

  function syncFromCamera() {
    bodyTeleported = true;
    pos.set(camera.position.x, 0, camera.position.z);
    const dir = new Vector3();
    camera.getWorldDirection(dir);
    yaw = Math.atan2(-dir.x, -dir.z);
    pitch = Math.asin(Math.max(-0.98, Math.min(0.98, dir.y)));
    // The eye height is the only clue to which storey a preset dropped us on, and
    // ignoring it used to be harmless because there was one floor. Take the camera's
    // word for it first, then fall back to the site sheet.
    feet = camera.position.y - EYE;
    smoothY = surfaceAt(pos.x, pos.z, feet) ?? groundY(pos.x, pos.z);
    if (avatar) {
      // She takes the position the orbit eye was framing, at the height the plan
      // says is under it, and starts facing the way the camera was already looking:
      // entering walk mode must never be a cut, and a 180 degree spin to get
      // oriented is exactly the cut the hand-back below goes to trouble to avoid.
      avatar.place(pos.x, smoothY, pos.z);
      avatar.faceNow(-Math.sin(yaw), -Math.cos(yaw));
      avatar.show(view === 'third');
    }
    camPull = CAM_DIST;
    cameraBlockedFor = 0;
    anchorChaseCamera();
    clampPitch();
    applyFov();
  }

  // The leaf as it stands this frame: a segment from the fixed hinge to the free
// edge, in the same angle the mesh is drawn at.
  const _seg = [0, 0, 0, 0];
  function doorBlocks(x, z, r) {
    const a = homeValue * DOOR.swing;
    _seg[0] = DOOR.hx;
    _seg[1] = DOOR.z0;
    _seg[2] = DOOR.hx - DOOR.w * Math.sin(a);
    _seg[3] = DOOR.z0 + DOOR.w * Math.cos(a);
    return distToSegment(x, z, _seg[0], _seg[1], _seg[2], _seg[3]) < r + DOOR.half;
  }

  function hits(x, z, lvl, ignoredTags = null) {
    if (!ignoredTags?.has('homeDoor') && doorBlocks(x, z, RADIUS)) return DOOR_HIT;
    for (const c of liveDoors) {
      if (ignoredTags?.has(c.tag)) continue;
      if (c.y1 <= lvl + TOL || c.y0 >= lvl + HEAD) continue;
      if (x + RADIUS > c.x0 && x - RADIUS < c.x1 && z + RADIUS > c.z0 && z - RADIUS < c.z1) return c;
    }
    for (const c of colliders) {
      if (ignoredTags?.has(c.tag)) continue;
      // A wall belongs to the storey it stands on. It only counts if its top still
      // clears the feet by more than a step and its base is not above the head, so a
      // 2F partition cannot fence off a 1F corridor and a lintel stays walk-under.
      if (c.y1 <= lvl + TOL || c.y0 >= lvl + HEAD) continue;
      if (x + RADIUS > c.x0 && x - RADIUS < c.x1 && z + RADIUS > c.z0 && z - RADIUS < c.z1) return c;
    }
    for (const c of dynamicBlockers) {
      if (ignoredTags?.has(c.tag)) continue;
      if (c.y1 <= lvl + TOL || c.y0 >= lvl + HEAD) continue;
      if (x + RADIUS > c.x0 && x - RADIUS < c.x1 && z + RADIUS > c.z0 && z - RADIUS < c.z1) return c;
    }
    return null;
  }

  function tryMove(dx, dz, lvl) {
    // Axis-separated so a foot that catches a wall slides along it instead of
    // stopping dead.
    const px = pos.x; const pz = pos.z;
    // A position that is already inside a box (a preset dropped us in the bike
    // rack, say) would reject both single-axis moves and trap the player, so when
    // we start embedded any move that loosens the overlap is allowed through.
    const stuck = hits(px, pz, lvl);
    const clear = (x, z) => {
      const h = hits(x, z, lvl);
      if (!h) {
        const distance = Math.hypot(x - px, z - pz);
        const steps = Math.max(1, Math.ceil(distance / 0.05));
        for (let step = 1; step < steps; step++) {
          const t = step / steps;
          if (hits(px + (x - px) * t, pz + (z - pz) * t, lvl)) return false;
        }
        return true;
      }
      if (h !== stuck) return false;
      return Math.hypot(x - px, z - pz) > 0.001;
    };
    pos.x = px + dx;
    if (!clear(pos.x, pz)) pos.x = px;
    pos.z = pz + dz;
    if (!clear(pos.x, pos.z)) pos.z = pz;
    pos.x = Math.max(SITE.bounds.x0 + 2, Math.min(SITE.bounds.x1 - 2, pos.x));
    pos.z = Math.max(SITE.bounds.z0 + 2, Math.min(SITE.bounds.z1 - 2, pos.z));
  }

  // -------------------------------------------------------- chase camera
  // The camera tests against the walker's own collider list rather than growing a
  // second idea of what a room is, but it answers a different question: `hits` asks
  // "would this clip the body, given where its feet are", and this asks "is there
  // solid material at this exact point". That only works because the low fixtures
  // declare the height they reach — a full-height box is a wall to a lens that is
  // 1.4 m off the floor, whether it is a brick or a bicycle.
  function solidAt(x, z, y) {
    // Dynamic door leaves are not camera occluders: a door closing behind the
    // walker must not pin the spring arm on the far side of the threshold.
    for (const c of colliders) {
      if (CAMERA_IGNORED_TAGS.has(c.tag)) continue;
      if (y < c.y0 - 0.02 || y > c.y1 - 0.02) continue;
      if (x + CAM_R > c.x0 && x - CAM_R < c.x1 && z + CAM_R > c.z0 && z - CAM_R < c.z1) return c;
    }
    for (const c of dynamicBlockers) {
      if (y < c.y0 - 0.02 || y > c.y1 - 0.02) continue;
      if (x + CAM_R > c.x0 && x - CAM_R < c.x1 && z + CAM_R > c.z0 && z - CAM_R < c.z1) return c;
    }
    return null;
  }

  // March the lever out from the shoulder and stop short of the first thing in the
  // way. The 5 cm step resolves the apartment's 22 cm shells without letting the
  // lens skip a thin wall between samples.
  function blockedAt(x, z, y, dx, dy, dz, far) {
    for (let s = CAM_SCAN; s <= far; s += 0.05) {
      const px = x + dx * s;
      const pz = z + dz * s;
      const py = y + dy * s;
      if (solidAt(px, pz, py)) return s;
    }
    return null;
  }

  // The chase view cannot use the first-person range: on a 3.2 m lever, pitch is
  // an orbit, not a glance, and past these limits the camera goes under the surface
  // she is standing on or into the back of her own head.
  function clampPitch() {
    const lo = view === 'third' && avatar ? CAM_DOWN : -1.35;
    const hi = view === 'third' && avatar ? CAM_UP : 1.35;
    pitch = Math.max(lo, Math.min(hi, pitch));
  }

  function closeCameraSpot(ty) {
    const cp = Math.cos(pitch);
    const dx = Math.sin(yaw) * cp;
    const dy = -Math.sin(pitch);
    const dz = Math.cos(yaw) * cp;
    for (const radius of [0.72, 0.58, 0.46]) {
      const x = pos.x + dx * radius;
      const z = pos.z + dz * radius;
      const floor = surfaceAt(x, z, smoothY) ?? groundY(x, z);
      const y = Math.max(ty + 0.18, floor + 0.32);
      if (solidAt(x, z, y)) continue;
      if (blockedAt(pos.x, pos.z, ty, dx, dy, dz, radius) !== null) continue;
      closeCamera.set(x, y, z);
      return closeCamera;
    }
    closeCamera.set(pos.x + dx * 0.22, Math.max(ty + 0.65, (surfaceAt(pos.x, pos.z, smoothY) ?? groundY(pos.x, pos.z)) + 0.32), pos.z + dz * 0.22);
    return closeCamera;
  }

  // Orbit presets and teleports are discontinuities rather than chase-camera
  // motion. Re-anchor them to a clear close spot so the next lens move has a
  // nearby safe origin; ordinary frame-to-frame motion is always swept below.
  function anchorChaseCamera() {
    if (!avatar || view !== 'third') return;
    const close = closeCameraSpot(smoothY + CAM_PIVOT);
    if (!solidAt(close.x, close.z, close.y)) camera.position.copy(close);
  }

  // A safe destination is not enough: a sharp turn can put a wall between the
  // previous lens position and that destination. Walk the whole displacement in
  // 5 cm samples and keep the last clear point instead of clipping across it.
  function moveCameraSafely(target) {
    cameraFrom.copy(camera.position);
    const distance = cameraFrom.distanceTo(target);
    const steps = Math.max(1, Math.ceil(distance / 0.05));
    for (let step = 1; step <= steps; step++) {
      cameraStep.lerpVectors(cameraFrom, target, step / steps);
      if (solidAt(cameraStep.x, cameraStep.z, cameraStep.y)) break;
      camera.position.copy(cameraStep);
    }
    return cameraFrom.distanceTo(camera.position);
  }

  function chaseCamera(dt) {
    const ty = smoothY + CAM_PIVOT;
    const cp = Math.cos(pitch);
    const dy = -Math.sin(pitch);
    const dx = Math.sin(yaw) * cp;
    const dz = Math.cos(yaw) * cp;
    const stop = blockedAt(pos.x, pos.z, ty, dx, dy, dz, CAM_DIST);
    const want = stop === null ? CAM_DIST : Math.max(0.04, stop - CAM_PADDING);
    camPull += (want - camPull) * Math.min(1, dt * (want < camPull ? 22 : 7));
    let pull = Math.min(camPull, want);
    let cx = pos.x + dx * pull;
    let cz = pos.z + dz * pull;
    let cy = ty + dy * pull;
    for (let attempt = 0; attempt < 8; attempt++) {
      const compression = Math.max(0, Math.min(1, (1.0 - pull) / (1.0 - CAM_MIN)));
      cy = ty + dy * pull + compression * 0.18;
      const floor = surfaceAt(cx, cz, smoothY) ?? groundY(cx, cz);
      if (cy < floor + 0.32) cy = floor + 0.32;
      if (!solidAt(cx, cz, cy)) break;
      pull = Math.max(0.04, pull - 0.05);
      cx = pos.x + dx * pull;
      cz = pos.z + dz * pull;
    }
    if (pull < 0.46 || solidAt(cx, cz, cy)) {
      cameraTarget.copy(closeCameraSpot(ty));
    } else {
      cameraTarget.set(cx, cy, cz);
    }
    cameraPivot.set(pos.x, ty, pos.z);
    const targetDistance = camera.position.distanceTo(cameraTarget);
    const moved = moveCameraSafely(cameraTarget);
    const progress = targetDistance > 0.04 ? moved / targetDistance : 1;
    cameraBlockedFor = progress < 0.15 ? cameraBlockedFor + Math.min(dt, 0.06) : 0;
    if (camera.position.distanceTo(cameraPivot) > CAM_MAX_FOLLOW || cameraBlockedFor > CAM_RECOVER_TIME) {
      const close = closeCameraSpot(ty);
      if (!solidAt(close.x, close.z, close.y)) camera.position.copy(close);
      else camera.position.set(pos.x + dx * 0.22, ty + 0.65, pos.z + dz * 0.22);
      camPull = camera.position.distanceTo(cameraPivot);
      cameraBlockedFor = 0;
    }
    const compression = Math.max(0, Math.min(1, (1.0 - pull) / (1.0 - CAM_MIN)));
    camera.lookAt(pos.x, ty + 0.1 + compression * 0.12, pos.z);
  }

  // The chase lens wants a wider angle than an orbit eye, and the orbit eye wants
  // its own back afterwards. The fov is shared, single-valued state that presets
  // also write, so it is saved on the way into third person and put back on the way
  // out — setting it from a constant in both directions would overwrite whatever a
  // preset last left there and make the street look different after a walk than
  // before one.
  let fovSaved = null;
  function applyFov() {
    const third = !!(avatar && view === 'third' && enabled);
    if (third) {
      if (fovSaved === null) fovSaved = camera.fov;
      if (camera.fov !== CAM_FOV) {
        camera.fov = CAM_FOV;
        camera.updateProjectionMatrix();
      }
    } else if (fovSaved !== null) {
      if (camera.fov !== fovSaved) {
        camera.fov = fovSaved;
        camera.updateProjectionMatrix();
      }
      fovSaved = null;
    }
  }

  function onKey(e, down) {
    if (!enabled) return;
    // The settings panel is full of range inputs and checkboxes. Without this,
    // an arrow key meant for a focused slider also becomes a strafe key.
    if (e.isComposing) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.target && e.target.isContentEditable) return;
    const k = e.key.toLowerCase();
    if (down) keys.add(k); else keys.delete(k);
    // Esc only: Q is the car's right-door key and both handlers see the same
    // keydown, so treating Q as "leave walk" here cancelled walking while the
    // door was opening.
    if (down && k === 'escape') { enable(false); }
  }
  const kd = (e) => onKey(e, true);
  const ku = (e) => onKey(e, false);

  // Registered once, not from enable(): a listener added inside a keydown
  // handler never receives that same event, so the W that entered walk mode
  // used to be lost until the OS repeated the key.
  window.addEventListener('keydown', kd);
  window.addEventListener('keyup', ku);
  const clearKeys = () => keys.clear();
  window.addEventListener('blur', clearKeys);

  function rotateBy(dx, dy) {
    yaw -= dx * 0.0022;
    pitch -= dy * 0.0021;
    clampPitch();
  }

  function onMouseMove(e) {
    if (!enabled || document.pointerLockElement !== dom.canvas) return;
    rotateBy(e.movementX, e.movementY);
  }

  // Drag-to-look fallback for contexts where pointer lock is unavailable or
  // rejected (an iframe without allow="pointer-lock", Safari, touch). The old
  // comment claimed mousemove covered this; it early-returned on every unlocked
  // event, so walk mode could not turn the head at all in those cases.
  let dragging = false;
  let dragX = 0;
  let dragY = 0;
  const onPointerDown = (e) => {
    if (!enabled || e.target !== dom.canvas || document.pointerLockElement === dom.canvas) return;
    dragging = true;
    dragX = e.clientX;
    dragY = e.clientY;
    try { dom.canvas.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
  };
  const onPointerMove = (e) => {
    if (!enabled || !dragging || document.pointerLockElement === dom.canvas) return;
    rotateBy(e.clientX - dragX, e.clientY - dragY);
    dragX = e.clientX;
    dragY = e.clientY;
  };
  const onPointerUp = () => { dragging = false; };
  window.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);

  function lockPointer() {
    if (!enabled || document.pointerLockElement === dom.canvas) return;
    // Chrome returns a promise here and rejects it when the call is not tied to a
    // real gesture (e.g. switching modes from the panel). Losing the lock is fine —
    // dragging still turns the head via the mousemove path.
    try {
      const p = dom.canvas.requestPointerLock?.();
      if (p && p.catch) p.catch(() => {});
    } catch { /* ignore */ }
  }
  const click = () => lockPointer();

  function enable(on) {
    if (on === enabled) return;
    enabled = on;
    if (on) {
      syncFromCamera();
      keys.clear();
      dragging = false;
      // Dismounting a car/swing re-enables walking without going through
      // toggleView; apply the current view here so first person never leaves her
      // model drawn around the camera.
      if (avatar) avatar.show(view === 'third');
      window.addEventListener('mousemove', onMouseMove);
      dom.canvas.addEventListener('click', click);
      controls.enabled = false;
      lockPointer();
    } else {
      keys.clear();
      dragging = false;
      window.removeEventListener('mousemove', onMouseMove);
      dom.canvas.removeEventListener('click', click);
      if (document.pointerLockElement === dom.canvas) document.exitPointerLock();
      if (avatar) avatar.show(false);
      applyFov();
      // Hand the camera back: orbit around the spot the walker is standing on.
      camera.position.set(pos.x, smoothY + EYE, pos.z);
      const fwd = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
      controls.target.copy(camera.position).addScaledVector(fwd, 3.2);
      controls.target.y = smoothY + 1.3;
      controls.enabled = true;
      controls.update();
    }
    if (onModeChange) onModeChange(on ? 'walk' : 'orbit');
  }

  function update(dt) {
    // The door answers to the orbit camera too, so walking up to the shop while
    // still in orbit mode still gets it to slide open.
    const d = store.userData.doorCenter;
    const cx = enabled ? pos.x : camera.position.x;
    const cz = enabled ? pos.z : camera.position.z;
    // The body owns the walking sensor. The chase camera trails 3.2 m behind and
    // used to fire only after the walker had already crossed the threshold.
    const reach = enabled ? 3.0 : 4.6;
    const near = Math.hypot(cx - d.x, cz - d.z) < reach;
    const inGap = cx > store.userData.doorRange.x0 && cx < store.userData.doorRange.x1;
    const next = near && inGap ? 1 : 0;
    // The konbini door melody fires on the sensor transition, not on the leaf
    // motion, so it lands once per approach rather than every frame of the slide.
    if (next !== doorTarget && audio) audio.chime(next === 1);
    doorTarget = next;
    doorValue += (doorTarget - doorValue) * Math.min(1, dt * 7.5);
    store.userData.setDoor(doorValue);

    // The flat's front door is a hinged 引戸 on the alley face. It swings for anyone
    // who walks up to it from either side, so the stair is always reachable without
    // a prompt or a key.
    if (setDoor) {
      const dm = (RES.door.z0 + RES.door.z1) / 2;
      const hx = RES.x1;
      // Measured from the BODY, not the lens. The chase camera trails her by
      // 3.2 m, so a camera-distance trigger never fires until she is already
      // past the plane — you could walk in through a shut door and watch it
      // swing open behind you. 2.8 m gives the leaf time to finish its swing
      // before she arrives, at a walk or at a run.
      const bx = enabled ? pos.x : cx;
      const bz = enabled ? pos.z : cz;
      const h = Math.hypot(bx - hx, bz - dm) < 2.8;
      const hn = h ? 1 : 0;
      homeTarget = hn;
      homeValue += (homeTarget - homeValue) * Math.min(1, dt * 3.6);
      setDoor(homeValue);

      // A leaf swinging into someone pushes them aside. The walker only tests its
      // colliders when it moves, so a player who stops at the threshold would
      // otherwise stand inside the board for as long as they stood still — the
      // one case the movement-time test cannot cover.
      if (enabled && doorBlocks(pos.x, pos.z, RADIUS)) {
        const a = homeValue * DOOR.swing;
        const ex = DOOR.hx - DOOR.w * Math.sin(a);
        const ez = DOOR.z0 + DOOR.w * Math.cos(a);
        const vx = ex - DOOR.hx, vz = ez - DOOR.z0;
        const len2 = vx * vx + vz * vz;
        const t = len2 > 1e-9
          ? Math.max(0, Math.min(1, ((pos.x - DOOR.hx) * vx + (pos.z - DOOR.z0) * vz) / len2))
          : 0;
        let dx = pos.x - (DOOR.hx + vx * t);
        let dz = pos.z - (DOOR.z0 + vz * t);
        const gap = Math.hypot(dx, dz);
        const clear = RADIUS + DOOR.half;
        if (gap < 1e-4) { dx = 0; dz = 1; } else { dx /= gap; dz /= gap; }
        // tryMove applies it through the colliders, so a push into a wall stops
        // at the wall. The avatar is placed from pos later in this same frame.
        tryMove(dx * (clear - gap + 0.002), dz * (clear - gap + 0.002), smoothY);
      }
    }

    // 301's leaf hangs in a hole that the collider already lets you walk through, so
    // a closed 建具 here is the same invisible-wall bug the konbini entry had. It
    // swings for whoever stands in the doorway, from either side, and the height test
    // is what stops the 2F landing from sliding it open two metres below.
    //
    // The reach has to be a good deal longer than the door is wide and the swing fast
    // enough to finish inside it. At 1.75 m/s the walk from the trigger to the leaf is
    // only about half a second, and an exponential ease covers its last decimetres
    // slowly — so the old 1.9 m / 3.2 s⁻¹ pair still had the leaf three-quarters shut
    // when the body arrived, and the camera passed through the 丸透し. Now the leaf is
    // effectively open before you reach the plane, which is also how an empty 建具
    // behaves when someone comes up the stairs.
    if (setInner) {
      const rd = RES.roomDoor;
      const inDoor = Math.hypot(cx - (rd.x0 + rd.x1) / 2, cz - rd.z) < 2.6;
      const onLevel = smoothY > RES.F[2] - 0.5 && smoothY < RES.F[2] + 2.2;
      roomTarget = inDoor && onLevel ? 1 : 0;
      roomValue += (roomTarget - roomValue) * Math.min(1, dt * 6.5);
      setInner(roomValue);
      syncRoomDoor(roomValue);
    }

    if (!enabled) {
      running = false;
      speed = 0;
      return;
    }

    const f = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const rgt = new Vector3(f.z, 0, -f.x);
    let mx = 0; let mz = 0;
    if (keys.has('w') || keys.has('arrowup')) { mx += f.x; mz += f.z; }
    if (keys.has('s') || keys.has('arrowdown')) { mx -= f.x; mz -= f.z; }
    if (keys.has('a') || keys.has('arrowleft')) { mx += rgt.x; mz += rgt.z; }
    if (keys.has('d') || keys.has('arrowright')) { mx -= rgt.x; mz -= rgt.z; }
    const len = Math.hypot(mx, mz);
    running = keys.has('shift') && !runLocked;
    const hers = !!avatar && view === 'third';
    const pace = (running ? (hers ? AV_RUN : RUN_SPEED) : (hers ? AV_WALK : WALK_SPEED)) * dt;
    const fromX = pos.x; const fromZ = pos.z;
    if (len > 0.001) {
      tryMove((mx / len) * pace, (mz / len) * pace, smoothY);
      bob += pace * (running ? 2.4 : 1.9);
    }
    // What the body actually covered, after the walls got a vote. Feeding the gait
    // the throttle instead would have her cycling a full stride against a closed
    // door, which is the skating this whole controller exists to prevent.
    const moved = Math.hypot(pos.x - fromX, pos.z - fromZ);
    speed = len > 0.001 ? Math.min(moved / Math.max(dt, 1e-4), RUN_SPEED * 1.6) : 0;
    // Feet first, then the surface under them: asking surfaceAt for the previous
    // frame's height is what keeps a stair continuous and what stops the 2F slab
    // claiming you as you pass underneath it.
    feet = smoothY;
    const candidate = surfaceAt(pos.x, pos.z, feet);
    const targetY = candidate ?? groundY(pos.x, pos.z);
    const dy = targetY - smoothY;
    if (Math.abs(dy) < SNAP) smoothY += dy;
    else if (Math.abs(dy) < RISE) smoothY += dy * Math.min(1, dt * 11);
    else smoothY = targetY;
    if (avatar) {
      if (len > 0.001) avatar.faceTo(mx / len, mz / len);
      avatar.place(pos.x, smoothY, pos.z);
      avatar.update(dt, speed);
      if (view === 'third') {
        // No head bob here on purpose: the body already bobs, and the two add up
        // into a camera that never settles.
        chaseCamera(dt);
        return;
      }
    }

    const bobY = Math.sin(bob * 3.4) * 0.026 * (len > 0.001 ? 1 : 0);
    const bobX = Math.cos(bob * 1.7) * 0.014 * (len > 0.001 ? 1 : 0);

    camera.position.set(pos.x + bobX, smoothY + EYE + bobY, pos.z);
    camera.rotation.set(0, 0, 0, 'YXZ');
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
  }

  return {
    enable,
    // Seed a key that was already down when a mode switch consumed its event
    // (main.js enters walk mode from the same W keydown).
    hold(key) { if (enabled) keys.add(String(key).toLowerCase()); },
    update,
    getBodyState() {
      const state = { active: enabled, x: pos.x, y: smoothY, z: pos.z, teleported: bodyTeleported };
      bodyTeleported = false;
      return state;
    },
    setDynamicBlockers(list) {
      dynamicBlockers.length = 0;
      dynamicBlockers.push(...list);
    },
    canTravelTo(x0, z0, x1, z1, feet, ignoredTags = []) {
      const ignored = new Set(ignoredTags);
      const distance = Math.hypot(x1 - x0, z1 - z0);
      const steps = Math.max(1, Math.ceil(distance / 0.05));
      for (let step = 0; step <= steps; step++) {
        const t = step / steps;
        if (hits(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, feet, ignored)) return false;
      }
      return true;
    },
    applyDisplacement(dx, dz) {
      if (!enabled || (!dx && !dz)) return;
      const px = pos.x;
      const pz = pos.z;
      tryMove(dx, dz, smoothY);
      camera.position.x += pos.x - px;
      camera.position.z += pos.z - pz;
      // The camera moved by the same delta it was given, which is only true while
      // nothing stopped her. Re-derive it, or a swing that shoulders her aside
      // leaves the body a stride behind the lens for the rest of the walk.
      if (avatar) avatar.place(pos.x, smoothY, pos.z);
    },
    get walking() { return enabled; },
    get running() { return running; },
    get speed() { return speed; },
    get runLocked() { return runLocked; },
    setRunLocked(value) { runLocked = !!value; },
    get doorOpen() { return doorValue; },
    get homeOpen() { return homeValue; },
    teleport(x, z, toFeet) {
      // Presets and hotspots hand us a coordinate, not a clearance. Push the point
      // out of whatever it landed inside so the first W press is not eaten.
      // toFeet is the storey the shot belongs to; without it a preset aimed at 301
      // would resolve against the site sheet and drop the camera into the building.
      let px = x;
      let pz = z;
      const lvl = toFeet ?? surfaceAt(x, z, camera.position.y - EYE) ?? groundY(x, z);
      for (let i = 0; i < 6; i++) {
        const h = hits(px, pz, lvl);
        if (!h) break;
        if (h === DOOR_HIT) {
          // A door leaf is a segment, not a box: pushing relative to absent box
          // bounds used to turn an exact hit on the leaf into NaN. Use the nearest
          // point on the current segment, with a deterministic normal on the leaf
          // itself (including its endpoints), then let the remaining box passes
          // resolve the doorway jamb.
          const ax = _seg[0], az = _seg[1];
          const vx = _seg[2] - ax, vz = _seg[3] - az;
          const len2 = vx * vx + vz * vz;
          const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2)) : 0;
          let dx = px - (ax + vx * t);
          let dz = pz - (az + vz * t);
          const gap = Math.hypot(dx, dz);
          if (gap < 1e-4) {
            const len = Math.sqrt(len2);
            dx = len > 1e-9 ? -vz / len : 1;
            dz = len > 1e-9 ? vx / len : 0;
          } else {
            dx /= gap; dz /= gap;
          }
          const push = RADIUS + DOOR.half - gap + 0.002;
          px += dx * push;
          pz += dz * push;
          continue;
        }
        const cx = (h.x0 + h.x1) / 2;
        const cz = (h.z0 + h.z1) / 2;
        const dx = px - cx;
        const dz = pz - cz;
        if (Math.abs(dx) / (h.x1 - h.x0) > Math.abs(dz) / (h.z1 - h.z0)) {
          px = dx >= 0 ? h.x1 + RADIUS + 0.02 : h.x0 - RADIUS - 0.02;
        } else {
          pz = dz >= 0 ? h.z1 + RADIUS + 0.02 : h.z0 - RADIUS - 0.02;
        }
      }
      pos.set(px, 0, pz);
      bodyTeleported = true;
      smoothY = surfaceAt(px, pz, lvl) ?? groundY(px, pz);
      feet = smoothY;
      if (avatar) {
        avatar.place(px, smoothY, pz);
        avatar.faceNow(-Math.sin(yaw), -Math.cos(yaw));
        avatar.settle();
      }
      camPull = CAM_DIST;
      cameraBlockedFor = 0;
      if (enabled) anchorChaseCamera();
      if (!enabled) {
        camera.position.set(px, smoothY + EYE, pz);
        controls.target.set(px - Math.sin(yaw) * 3, smoothY + 1.3, pz - Math.cos(yaw) * 3);
        controls.update();
      }
    },
    look(dx, dz) {
      yaw = Math.atan2(-dx, -dz);
      if (avatar) {
        avatar.faceNow(-Math.sin(yaw), -Math.cos(yaw));
        avatar.settle();
      }
    },
    terrainY: (x, z) => surfaceAt(x, z, camera.position.y - EYE) ?? groundY(x, z),
    // The avatar resolves over the network some seconds after the scene is live,
    // long after this controller has been built, so it arrives by callback rather
    // than as a constructor argument.
    attachAvatar(av) {
      avatar = av;
      clampPitch();
      applyFov();
      if (enabled && view === 'third') {
        anchorChaseCamera();
        avatar.place(pos.x, smoothY, pos.z);
        avatar.faceNow(-Math.sin(yaw), -Math.cos(yaw));
        avatar.settle();
        avatar.show(true);
      }
      return avatar;
    },
    get hasAvatar() { return !!avatar; },
    get view() { return avatar ? view : 'first'; },
    toggleView() {
      if (!avatar) return view;
      view = view === 'third' ? 'first' : 'third';
      // Her own head is the camera in first person, so she has to stop being
      // drawable rather than be drawn from the inside.
      avatar.show(view === 'third');
      clampPitch();
      applyFov();
      return view;
    },
    // The shadow maps in this scene are baked, not per-frame: stage.js parks
    // renderer.shadowMap.autoUpdate and main.js only spends a re-render when
    // something is actually moving. A walking person is the second such thing.
    get avatarMoving() { return !!(enabled && avatar && view === 'third' && avatar.moving); },
  };
}
