import { SITE, clamp } from '../site.js';

const B = SITE.catCafe.building;
const D = SITE.catCafe.door;
const F = SITE.catCafe.floor;
const WALL = 0.18;
const TOP = F + 3.25;

const blocker = (x0, z0, x1, z1, tag, y0 = F, y1 = TOP) => ({
  x0, z0, x1, z1, y0, y1, tag,
});

export function catCafeShellBlockers() {
  return [
    blocker(B.x0, B.z0, B.x1, B.z0 + WALL, 'catCafeNorth'),
    blocker(B.x0, B.z1 - WALL, B.x1, B.z1, 'catCafeSouth'),
    blocker(B.x0, B.z0 + WALL, B.x0 + WALL, D.z0, 'catCafeWest'),
    blocker(B.x0, D.z1, B.x0 + WALL, B.z1 - WALL, 'catCafeWest'),
    blocker(B.x1 - WALL, B.z0 + WALL, B.x1, B.z1 - WALL, 'catCafeEastGlass'),
    blocker(B.x0, D.z0, B.x0 + WALL, D.z1, 'catCafeDoorHead', F + D.height, TOP),
  ];
}

export function catCafeDoorState() {
  const center = (D.z0 + D.z1) / 2;
  const half = (D.z1 - D.z0) / 2;
  const x0 = B.x0 - 0.06;
  const x1 = B.x0 + 0.14;
  return {
    open: 0,
    center,
    half,
    panels: [
      { closedZ: center - half / 2, dir: -1, width: half },
      { closedZ: center + half / 2, dir: 1, width: half },
    ],
    blockers: [
      blocker(x0, D.z0, x1, center, 'catCafeDoor', F, F + D.height),
      blocker(x0, center, x1, D.z1, 'catCafeDoor', F, F + D.height),
    ],
  };
}

export function setCatCafeDoorOpen(state, value) {
  state.open = clamp(value, 0, 1);
  state.panels.forEach((panel, index) => {
    const z = panel.closedZ + panel.dir * panel.width * state.open;
    panel.z = z;
    const collider = state.blockers[index];
    collider.z0 = z - panel.width / 2;
    collider.z1 = z + panel.width / 2;
  });
  return state;
}

function prismRun(x, z0, z1) {
  const pitch = 0.12;
  const count = Math.max(1, Math.floor((z1 - z0) / pitch));
  const step = (z1 - z0) / count;
  const transforms = Array.from({ length: count }, (_, index) => ({
    x,
    z: z0 + step * (index + 0.5),
    rotationY: 0,
  }));
  return { count, transforms };
}

export function catCafePrismLayout() {
  return {
    westNorth: prismRun(B.x0, B.z0 + WALL, D.z0),
    westSouth: prismRun(B.x0, D.z1, B.z1 - WALL),
    east: prismRun(B.x1, B.z0 + WALL, B.z1 - WALL),
  };
}

export function catCafeFloorY(x, z) {
  return x >= B.x0 && x <= B.x1 && z >= B.z0 && z <= B.z1 ? F : null;
}

export function catCafeDoorTarget(x, z) {
  return Math.hypot(x - B.x0, z - (D.z0 + D.z1) / 2) < 3.6 ? 1 : 0;
}
