// Single source of truth for the site plan. All world coordinates in metres.
// +x = east, +z = south (toward the default camera), y = up.
// The store sits on a corner: main road runs E-W in front, side road runs N-S to the right.

export const SITE = {
  store: { x0: -7.0, x1: 7.0, z0: -9.0, z1: 0.0 },
  elev: {
    plinth: 0.22,      // granite kick plate under the glazing
    glassTop: 3.34,
    fasciaTop: 4.06,   // signage band
    parapet: 5.10,
    roofSlab: 5.16,
    ceiling: 3.30,
    interiorFloor: 0.03,
  },
  door: { x0: 2.7, x1: 5.9, frame: 0.16 },
  canopy: { z: 2.05, y: 3.52, y0: 3.34, overhang: 0.35 },
  walk: { front: { z0: 0.0, z1: 3.30 }, right: { x0: 7.0, x1: 10.30 } },
  curb: { height: 0.15, width: 0.30 },
  road: {
    main: { z0: 3.30, z1: 15.20, x0: -42.0, x1: 24.0 },   // E-W, two lanes
    side: { x0: 10.30, x1: 24.0, z0: -34.0, z1: 3.30 },   // N-S
    farWalk: { z0: 15.20, z1: 18.40 },
  },
  lane: {
    mainCenter: 9.25,        // z of the centre line on the main road
    sideCenter: 17.15,       // x of the centre line on the side road
    dash: { len: 3.0, gap: 2.0, width: 0.15 },
    edge: 0.15,
  },
  tunnel: {
    x0: 24, x1: 96, z: 9.25, width: 10, height: 5.5, roadY: 0,
    toNeon: { x0: 58, x1: 62 }, toBase: { x0: 38, x1: 42 }, lightPitch: 12,
  },
  crossA: { x0: 0.6, x1: 5.1, z0: 3.62, z1: 14.88, stripe: 0.45, pitch: 0.75 },
  crossB: { z0: -0.95, z1: 2.05, x0: 10.92, x1: 20.42, stripe: 0.45, pitch: 0.75 },
  stopLine: { x0: 10.9, x1: 20.4, z: -1.35, width: 0.30 },
  fixtures: {
    poleCorner: { x: 9.55, z: 2.62 },
    poleWest: { x: -9.4, z: 2.62 },
    poleFarWest: { x: -31.0, z: 2.62 },
    poleNorth: { x: 9.55, z: -7.4 },
    signal: { x: 10.15, z: 2.15 },
    railing: { z: 3.06, x0: -15.6, x1: -6.2, postPitch: 2.0 },
    railingSide: { x: 10.06, z0: -6.4, z1: -1.9, postPitch: 2.0 },
    // The rack used to stand at x -4.0, i.e. directly in front of the COFFEE and
    // AQUA machines, so a saddle covered the goods the machines exist to show and
    // the queueing space in front of a lit cabinet was occupied. Konbini put the
    // 自転車置場 beside the entrance, not in front of the vending row, so it lives
    // between the last machine and the door now, on a tighter 1.05 m pitch.
    bikeRack: { x: -2.4, z: 1.55, count: 4, pitch: 1.15 },
    drain: { z: 3.42, pitch: 12.0, width: 0.42 },
    // Reserved for the 桜 that comes later: it sits on the sightline out of 301's
    // south window (centre x -11.0 is due south of RES.win), with the konbini's
    // lit frontage falling ~45 deg to the right. Nothing else may be placed here.
    sakura: { x: -11.0, z: -4.2, pit: 1.30 },
    swing: { x: -12.75, z: -7.60, width: 2.30, depth: 1.60, height: 2.70, seatHeight: 0.58 },
    manholes: [
      { x: 3.1, z: 8.4, r: 0.36 },
      { x: -6.2, z: 6.1, r: 0.30 },
      { x: 13.8, z: -5.2, r: 0.33 },
      { x: 8.2, z: 1.2, r: 0.25 },
    ],
  },
  vending: [
    { x: -6.75, kind: 'drink' },
    { x: -4.85, kind: 'coffee' },
    { x: -2.95, kind: 'drink2' },
  ],
  bins: { x: 7.45, z0: -6.2, count: 3 },
  car: { spawn: { x: -10.8, y: 0.62, z: 6.2, yaw: Math.PI / 2 }, reach: 2.35 },
  catCafe: {
    plot: { x0: 24, x1: 44, z0: -22, z1: -2 },
    building: { x0: 26, x1: 42, z0: -20, z1: -4 },
    eastBank: { x0: 24, x1: 46, z0: -24, z1: 3.3 },
    floor: 0.15,
    door: { z0: -13.2, z1: -11.2, height: 2.35 },
  },
  bounds: { x0: -42, x1: 46, z0: -34, z1: 22 },
  // The neon district is a large clockwise one-way circuit on an eight-metre
  // plateau. A real 90 m ramp connects the tunnel to the loop; architecture and
  // collision derive from the same road rectangles.
  neon: {
    bounds: { x0: 96, x1: 520, z0: -220, z1: 220 },
    height: 8,
    spawn: { x: 104, y: 0.62, z: 9.25, yaw: Math.PI / 2 },
    ramp: { x0: 96, x1: 186, z0: 1.25, z1: 17.25, height: 8 },
    roads: [
      { name: 'ramp', x0: 96, x1: 186, z0: 1.25, z1: 17.25, y0: 0, y1: 8 },
      { name: 'main', x0: 186, x1: 500, z0: 1.25, z1: 17.25, y: 8 },
      { name: 'east', x0: 484, x1: 500, z0: -212, z1: 17.25, y: 8 },
      { name: 'top', x0: 194, x1: 500, z0: -212, z1: -196, y: 8 },
      { name: 'west', x0: 194, x1: 210, z0: -212, z1: 17.25, y: 8 },
    ],
  },
};

// ---------------------------------------------------------------------------
// The three-storey flat left-rear of the konbini. Only 301 opens.
//
// Every number the walker needs is here rather than inside residence.js, because
// a stair flight that does not land exactly on a slab is a coordinate mistake and
// those are invisible until someone walks into them. Flight runs are 7 treads x
// 0.25 = 1.75 m for 8 risers x 0.17875, which is what a real 木造 switch-back
// gives you at 2.86 m floor-to-floor.
// ---------------------------------------------------------------------------
export const RES = {
  x0: -15.40, x1: -8.40, z0: -17.40, z1: -10.20,   // 7.00 x 7.20 m footprint
  t: 0.22,                                          // exterior wall
  F: [0.20, 3.06, 5.92],                            // finished floor: 1F / 2F / 3F
  fh: 2.86,
  ceilH: 2.42,
  roofY: 8.78,
  parapet: 9.20,

  // Shared hall on the east side, entered from the alley; the stair block is the
  // north strip and opens off the far end of it.
  hall: { x0: -11.23, x1: -8.62, z0: -14.70, z1: -10.42 },
  door: { z0: -12.00, z1: -11.00, h: 2.16 },      // on the east face (x1), height above 1F

  stair: {
    // flight A rises east -> west, the mid-landing wraps the west end, flight B
    // rises west -> east. The pair repeats one storey up.
    //
    // xHi - xLo is risers x tread, not (risers - 1) x tread: the walker treats a
    // flight as one continuous slope, so the plane has to arrive exactly at the
    // landing height. Spacing the visible treads 0.25 apart and stopping the ramp a
    // riser short leaves a 38 cm step at every landing.
    xHi: -11.23, xLo: -13.23,
    bandA: { z0: -17.18, z1: -15.94 },
    bandB: { z0: -15.94, z1: -14.70 },
    landW: { x0: -15.18, x1: -13.23, z0: -17.18, z1: -14.70 },
    landE: { x0: -11.23, x1: -8.62, z0: -17.18, z1: -14.70 },
    risers: 8, tread: 0.25, rise: 2.86 / 16, width: 1.10,
  },

  // 301 fills the whole south half of the top floor: 6.56 x 4.28 m gross.
  room: { x0: -15.18, x1: -8.62, z0: -14.70, z1: -10.42 },
  roomDoor: { z: -14.70, x0: -10.60, x1: -9.60 },   // in the room's north wall
  genkan: { x0: -10.60, x1: -9.60, z0: -14.70, z1: -14.12 },  // 三和土, inside the door
  win: { z: -10.42, x0: -13.00, x1: -9.00, y0: 5.99, y1: 7.94 },
  balcony: { x0: -13.20, x1: -8.80, z1: -9.55, y: 5.92, rail: 1.05 },
};

// ---------------------------------------------------------------------------
// 灯器 anchors — one table, read by both builders.
//
// Every residence light used to be a bare coordinate inside lights.js with no
// fixture mesh behind it, and the stairwell had no ceiling to hang one from. The
// result was a bulb that was not there, aimed at a room that was not closed: you
// reached a 踊り場 and the whole frame was black. Listing the fittings here means
// residence.js builds them and lights.js hangs them, and the two can no longer
// disagree about where a light is.
//
// `y` is the surface the fitting mounts to. `w`/`h` are the emitter's own size and
// `i` its radiance, and they have to be set together, because what a surface
// receives is radiance x solid angle: a 0.16 m² fitting 2.3 m over a floor covers
// 3% of it and needs i ~30 to land a full unit, while the 1.4 m² square high in the
// well covers ten times as much and needs a tenth of that. Size is therefore the
// only honest way to reach across a room, since an emitter that faces a surface
// never burns the one it is bolted to.
// ---------------------------------------------------------------------------
const HX = (RES.hall.x0 + RES.hall.x1) / 2;   // -9.93 — the hall / landE centre line
const MX = (RES.stair.landW.x0 + RES.stair.landW.x1) / 2;   // -14.21 — the west 踊り場
const LZ = (RES.stair.landE.z0 + RES.stair.landE.z1) / 2;
const MZ = (RES.stair.landW.z0 + RES.stair.landW.z1) / 2;
const RISE = RES.stair.risers * RES.stair.rise;
// Soffit of the landing slab one flight above, which is the only ceiling a
// 踊り場 ever has in a switch-back well.
const landCeil = (k) => RES.F[k] + RISE - 0.22;

RES.lamps = [
  { kind: 'ceil', x: HX, y: RES.F[0] + RES.ceilH, z: (RES.hall.z0 + RES.hall.z1) / 2, w: 0.40, h: 0.40, i: 30 },
  { kind: 'ceil', x: HX, y: RES.F[0] + RES.ceilH, z: LZ, w: 0.40, h: 0.40, i: 28 },
  { kind: 'ceil', x: MX, y: landCeil(1), z: MZ, w: 0.40, h: 0.40, i: 36 },
  { kind: 'ceil', x: HX, y: RES.F[1] + RES.ceilH, z: LZ, w: 0.40, h: 0.40, i: 30 },
  // The 2F 踊り場 opens to the top ceiling, four metres up, so nothing mounted above
  // it is close enough to be the light you see when you get there. A batten on the
  // 袖壁 beside the turn is what these stairwells have, and because it faces east its
  // own wall receives almost nothing from it — the property that lets it be bright
  // without scorching the plaster around it, which no bulb on a bracket can do at
  // this range.
  //
  // It hangs high. The housing is 0.11 m off the wall and the walker's body radius is
  // 0.32 m, so anything on this wall below about 2.1 m of clear space ends up 0.2 m
  // from a face travelling at eye height: the frame fills with resin diffuser and the
  // turn looks like a wall. 2.30 m above the landing puts the diffuser's mouth just
  // over the head of the tallest person who will ever use it, which is also where a
  // real 踊り場灯 sits.
  { kind: 'wall', x: RES.x0 + RES.t + 0.10, y: RES.F[1] + RISE + 2.30, z: MZ, w: 0.90, h: 0.24, i: 22 },
  // 階段室の灯り: the one high fitting. Both flights and the upper 踊り場 live in a
  // shaft with no soffit in between, so every fitting below them leaves the whole
  // upper half of the frame in darkness. It is large rather than bright for the same
  // reason the shop's panels are: 1.4 m² of emitter 3.8 m down lands a full unit on
  // the landing, and a 0.4 m fitting would have to be thirty times as hot to do it.
  { kind: 'ceil', x: (RES.stair.xLo + RES.stair.xHi) / 2, y: RES.F[2] + RES.ceilH, z: MZ, w: 1.20, h: 1.20, i: 9.5 },
  { kind: 'ceil', x: HX, y: RES.F[2] + RES.ceilH, z: LZ, w: 0.40, h: 0.40, i: 30 },
];

// Ground that buildGround never covered: the alley, the yard west of the shop and
// the strip behind it. All three sit under the same wet-reflection shader as the
// street, so the puddle mirror the scene is built around continues into the alley.
export const LOT = {
  y: 0.10,
  alley: { x0: -8.40, x1: -7.00, z0: -17.80, z1: 0.20 },
  yard: { x0: -16.60, x1: -8.40, z0: -17.80, z1: 0.20 },
  rear: { x0: -7.00, x1: 7.80, z0: -11.60, z1: -9.00 },
};

// Wetness spans the base map and the tunnel map. Gameplay collision and walking
// bounds intentionally remain on SITE.bounds.
export const MASK_BOUNDS = { x0: -42, x1: 520, z0: -220, z1: 220 };
export const MASK_SPAN = {
  x: MASK_BOUNDS.x1 - MASK_BOUNDS.x0,
  z: MASK_BOUNDS.z1 - MASK_BOUNDS.z0,
};

// Backward-compatible name for existing mask-domain consumers.
export const SPAN = MASK_SPAN;

// World-space -> mask-UV for the site-wide puddle mask.
export function toMaskUV(x, z, target) {
  target.x = (x - MASK_BOUNDS.x0) / MASK_SPAN.x;
  target.y = (z - MASK_BOUNDS.z0) / MASK_SPAN.z;
  return target;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
