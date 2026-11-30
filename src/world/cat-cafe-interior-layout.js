import { SITE } from '../site.js';

const F = SITE.catCafe.floor;
const block = (x0, z0, x1, z1, y1, tag) => ({ x0, z0, x1, z1, y0: F, y1, tag });

export function catCafeLightLayout() {
  return [
    [28.6, -19.2, 30, 13, 1.75], [39.4, -19.2, 30, 13, 1.75],
    [28.6, -4.8, 30, 13, 1.75], [39.4, -4.8, 30, 13, 1.75],
  ];
}

export function catCafeLedLayout() {
  const B = SITE.catCafe.building;
  const D = SITE.catCafe.door;
  const x0 = B.x0 + 0.15;
  const x1 = B.x1 - 0.15;
  const z0 = B.z0 + 0.15;
  const z1 = B.z1 - 0.15;
  const y = F + 2.72;
  return [
    { x0, z0, x1, z1: z0, y },
    { x0, z0: z1, x1, z1, y },
    { x0: x1, z0, x1, z1, y },
    { x0, z0, x1: x0, z1: D.z0, y },
    { x0, z0: D.z1, x1: x0, z1, y },
    { x0, z0: D.z0, x1: x0, z1: D.z1, y: F + 2.48 },
  ];
}

export function catCafeCatPlacements() {
  return [
    { x: 30.2, z: -13.0 },
    { x: 33.8, z: -11.2 },
    { x: 36.8, z: -13.2 },
    { x: 39.8, z: -11.0 },
  ].map(({ x, z }) => ({ x, z, heading: Math.atan2(12.2 + z, 28.5 - x) }));
}

export function catCafeTablePlacements() {
  return [
    { x: 30.6, z: -15.7, scale: 1 },
    { x: 35.7, z: -15.7, scale: 1 },
    { x: 30.6, z: -9.9, scale: 1 },
    { x: 36.2, z: -9.9, scale: 1 },
  ].map((table) => ({
    ...table,
    blocker: block(table.x - 0.48, table.z - 0.48, table.x + 0.48, table.z + 0.48, F + 0.78, 'catCafeTable'),
    chairs: [
      {
        x: table.x - 0.72, z: table.z, rotation: Math.PI / 2,
        blocker: block(table.x - 0.945, table.z - 0.235, table.x - 0.495, table.z + 0.235, F + 0.92, 'catCafeChair'),
      },
      {
        x: table.x + 0.72, z: table.z, rotation: -Math.PI / 2,
        blocker: block(table.x + 0.495, table.z - 0.235, table.x + 0.945, table.z + 0.235, F + 0.92, 'catCafeChair'),
      },
    ],
  }));
}

export function catCafeEnrichmentLayout() {
  return [
    { tag: 'shelves', x: 33.8, z: -19.55, blocker: null },
    { tag: 'board', x: 35.8, z: -19.72, blocker: null },
    { tag: 'hammock', x: 41.15, z: -12.0, blocker: null },
    { tag: 'scratcher', x: 27.2, z: -17.2, blocker: block(26.85, -17.55, 27.55, -16.85, F + 1.35, 'catCafeScratcher') },
    { tag: 'feeding', x: 38.55, z: -15.65, blocker: block(38.0, -16.05, 39.1, -15.25, F + 0.35, 'catCafeFeedingStation') },
    { tag: 'toys', x: 33.8, z: -7.0, blocker: block(33.2, -7.4, 34.4, -6.6, F + 0.55, 'catCafeToyCorner') },
    { tag: 'care', x: 28.0, z: -8.0, blocker: block(27.5, -8.325, 28.5, -7.675, F + 0.95, 'catCafeCareTable') },
    { tag: 'tunnel', x: 27.8, z: -18.2, blocker: block(27.1, -18.75, 28.5, -17.65, F + 0.8, 'catCafeTunnelBed') },
  ];
}

export function catCafeFurnitureBlockers() {
  return [
    block(29.4, -19.75, 39.7, -18.75, F + 0.95, 'catCafeBanquette'),
    block(31.0, -5.25, 40.6, -4.2, F + 1.15, 'catCafeCounter'),
    block(39.55, -17.55, 41.05, -15.95, F + 2.35, 'catCafeTree'),
    block(39.1, -6.9, 40.7, -5.55, F + 0.65, 'catCafeBed'),
    ...catCafeEnrichmentLayout().flatMap((item) => item.blocker ? [item.blocker] : []),
    ...catCafeTablePlacements().flatMap((table) => [table.blocker, ...table.chairs.map((chair) => chair.blocker)]),
  ];
}

export function catCafeAnchors() {
  return {
    bed: { x: 39.9, y: F, z: -7.35 },
    tree: { x: 38.9, y: F, z: -16.75 },
    feeding: { x: 37.7, y: F, z: -15.65 },
    center: { x: 34.0, y: F, z: -12.0 },
    window: { x: 41.1, y: F, z: -10.0 },
  };
}
