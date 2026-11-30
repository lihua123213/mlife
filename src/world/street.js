import { Color, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SITE, LOT } from '../site.js';
import { boxAt, groundPatch, metricUV } from '../core/geo.js';
import { applyPbr } from '../core/assets.js';
import { makeWetGround, makeWetSolid } from '../core/wet.js';
import { mulberry } from '../core/texutil.js';

function undulate(geom, { amp = 0.012, seed = 7, crown = 0 } = {}) {
  const pos = geom.attributes.position;
  const rnd = mulberry(seed);
  const phase = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    let y = pos.getY(i);
    y += Math.sin(x * 0.55 + phase[0]) * Math.cos(z * 0.47 + phase[1]) * amp;
    y += Math.sin(x * 1.7 + phase[2]) * Math.cos(z * 2.1 + phase[0]) * amp * 0.45;
    if (crown) y += crown * Math.pow(Math.abs(z), 2.0) * 0.0008;
    pos.setY(i, y);
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}
export { undulate };

// The exact height a road-surface decal must sit at, given the patch it lands on.
export const roadSeed = { main: 21, side: 44 };
export function roadAmp(seed) {
  return seed === roadSeed.main ? { amp: 0.011, seed: 21, crown: -1 } : { amp: 0.01, seed: 44, crown: -1 };
}

export function baseBoundaryRails() {
  const { bounds, tunnel } = SITE;
  const northPortal = tunnel.z - tunnel.width / 2;
  const southPortal = tunnel.z + tunnel.width / 2;
  const rail = (x0, z0, x1, z1, tag) => ({
    x0, z0, x1, z1, y0: 0, y1: 1.08, tag,
  });
  return [
    rail(bounds.x0 - 0.12, bounds.z0, bounds.x0 + 0.12, bounds.z1, 'baseBoundaryWest'),
    rail(bounds.x1 - 0.12, bounds.z0, bounds.x1 + 0.12, northPortal, 'baseBoundaryEastNorth'),
    rail(bounds.x1 - 0.12, southPortal, bounds.x1 + 0.12, bounds.z1, 'baseBoundaryEastSouth'),
    rail(bounds.x0, bounds.z0 - 0.12, bounds.x1, bounds.z0 + 0.12, 'baseBoundaryNorth'),
    rail(bounds.x0, bounds.z1 - 0.12, bounds.x1, bounds.z1 + 0.12, 'baseBoundarySouth'),
  ];
}

function addBoundaryRails(group) {
  const rails = baseBoundaryRails();
  const posts = [];
  const bars = [];
  for (const rail of rails) {
    const dx = rail.x1 - rail.x0;
    const dz = rail.z1 - rail.z0;
    const horizontal = dx > dz;
    const length = horizontal ? dx : dz;
    const count = Math.max(1, Math.ceil(length / 2));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      posts.push(boxAt(0.09, 1.05, 0.09,
        rail.x0 + dx * t, 0.525, rail.z0 + dz * t, { metres: 1 }));
    }
    for (const y of [0.48, 0.98]) {
      bars.push(horizontal
        ? boxAt(length + 0.09, 0.055, 0.055, (rail.x0 + rail.x1) / 2, y, (rail.z0 + rail.z1) / 2, { metres: 1 })
        : boxAt(0.055, 0.055, length + 0.09, (rail.x0 + rail.x1) / 2, y, (rail.z0 + rail.z1) / 2, { metres: 1 }));
    }
  }
  const material = new MeshStandardMaterial({ color: 0x343b44, metalness: 0.82, roughness: 0.3 });
  for (const [geometries, name] of [[posts, 'baseBoundaryRailPosts'], [bars, 'baseBoundaryRailBars']]) {
    const merged = mergeGeometries(geometries);
    const mesh = new Mesh(merged, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    for (const geometry of geometries) geometry.dispose();
  }
  group.userData.blockers = rails;
}

// Everything at street level that receives the planar reflection.
export function buildGround(sets) {
  const group = new Group();
  group.name = 'wetGround';

  const asphaltMat = applyPbr(
    makeWetGround({
      color: 0x8d9198,
      roughness: 0.98,
      metalness: 0.0,
      normalScale: 1.15,
      f0: 0.03,
      wetDark: 0.3,
      wetRough: 0.115,
      rippleFreq: 0.95,
      rippleAmp: 0.5,
      envIntensity: 0.5,
      planeHeight: 0,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    }),
    sets.asphalt,
    { normalScale: 1.15 },
  );
  asphaltMat.color = new Color(0x6e727a);

  const concreteMat = applyPbr(
    makeWetGround({
      color: 0xb9b7b1,
      roughness: 0.96,
      metalness: 0.0,
      normalScale: 0.9,
      f0: 0.028,
      wetDark: 0.44,
      wetRough: 0.15,
      rippleFreq: 1.0,
      rippleAmp: 0.42,
      envIntensity: 0.45,
      planeHeight: SITE.curb.height,
    }),
    sets.sidewalk,
    { normalScale: 0.95 },
  );

  const add = (geom, mat, name) => {
    const m = new Mesh(geom, mat);
    m.receiveShadow = true;
    m.name = name;
    group.add(m);
    return m;
  };

  const mainRoad = groundPatch(
    SITE.road.main.x1 - SITE.road.main.x0,
    SITE.road.main.z1 - SITE.road.main.z0,
    {
      x: (SITE.road.main.x0 + SITE.road.main.x1) / 2,
      z: (SITE.road.main.z0 + SITE.road.main.z1) / 2,
      segX: 26,
      segZ: 26,
      metres: 2.1,
    },
  );
  undulate(mainRoad, { amp: 0.011, seed: 21, crown: -1 });
  add(mainRoad, asphaltMat, 'roadMain');

  const sideRoad = groundPatch(
    SITE.road.side.x1 - SITE.road.side.x0,
    SITE.road.side.z1 - SITE.road.side.z0,
    {
      x: (SITE.road.side.x0 + SITE.road.side.x1) / 2,
      z: (SITE.road.side.z0 + SITE.road.side.z1) / 2,
      segX: 20,
      segZ: 30,
      metres: 2.1,
    },
  );
  undulate(sideRoad, { amp: 0.01, seed: 44, crown: -1 });
  add(sideRoad, asphaltMat, 'roadSide');

  // 29 m centred at -7.5 left the near-side pavement absent from x -42..-22
  // while the main road and the far-west pole continued; the pole's collar
  // floated over a hole. Cover the full west edge of SITE.bounds.
  const walkFront = groundPatch(
    SITE.store.x1 - SITE.bounds.x0,
    SITE.walk.front.z1 - SITE.walk.front.z0,
    {
      x: (SITE.bounds.x0 + SITE.store.x1) / 2,
      z: (SITE.walk.front.z0 + SITE.walk.front.z1) / 2,
      segX: 26, segZ: 4, metres: 2.4,
    },
  );
  undulate(walkFront, { amp: 0.006, seed: 5 });
  const walkRight = groundPatch(
    SITE.walk.right.x1 - SITE.walk.right.x0,
    10.75,
    {
      x: (SITE.walk.right.x0 + SITE.walk.right.x1) / 2,
      z: -5.375,
      segX: 4,
      segZ: 12,
      metres: 2.4,
    },
  );
  undulate(walkRight, { amp: 0.006, seed: 9 });
  const walkCorner = groundPatch(
    SITE.walk.right.x1 - SITE.store.x1,
    SITE.walk.front.z1,
    { x: (SITE.store.x1 + SITE.walk.right.x1) / 2, z: SITE.walk.front.z1 / 2, segX: 4, segZ: 4, metres: 2.4 },
  );
  const walkFar = groundPatch(
    SITE.road.main.x1 - SITE.road.main.x0,
    SITE.road.farWalk.z1 - SITE.road.farWalk.z0,
    {
      x: (SITE.road.main.x0 + SITE.road.main.x1) / 2,
      z: (SITE.road.farWalk.z0 + SITE.road.farWalk.z1) / 2,
      segX: 20,
      segZ: 2,
      metres: 2.4,
    },
  );
  for (const g of [walkFront, walkRight, walkCorner, walkFar]) {
    g.translate(0, SITE.curb.height, 0);
    metricUV(g, 2.4, 'xz');
    add(g, concreteMat, 'sidewalk');
  }

  const bank = SITE.catCafe.eastBank;
  const eastBank = groundPatch(bank.x1 - bank.x0, bank.z1 - bank.z0, {
    x: (bank.x0 + bank.x1) / 2, z: (bank.z0 + bank.z1) / 2,
    segX: 12, segZ: 24, metres: 2.4,
  });
  undulate(eastBank, { amp: 0.006, seed: 73 });
  eastBank.translate(0, SITE.curb.height, 0);
  metricUV(eastBank, 2.4, 'xz');
  add(eastBank, concreteMat, 'catCafeEastBank');

  const roadEndCurb = groundPatch(SITE.curb.width, bank.z1 - bank.z0, {
    x: bank.x0, z: (bank.z0 + bank.z1) / 2, segX: 1, segZ: 24, metres: 0.6,
  });
  roadEndCurb.translate(0, SITE.curb.height + 0.006, 0);
  metricUV(roadEndCurb, 0.6, 'xz');
  add(roadEndCurb, concreteMat, 'catCafeRoadEndCurb');

  // ------------------------------------------------------------- back of house
  // The alley, the yard west of the shop and the strip behind it. buildGround never
  // covered any of this, so the walker standing at x -11 / z -5 was already floating
  // over a hole, and the reason the mirror stops dead at the kerb line was simply
  // that nothing was ever drawn there. Same wet shader, same puddle mask, one
  // height lower than the pavement so the alley reads as the drained low ground it
  // is — which is what lets the whole 街角 reflection continue into the lane.
  const lotMat = applyPbr(
    makeWetGround({
      color: 0x7d8087,
      roughness: 0.97,
      metalness: 0.0,
      normalScale: 1.25,
      f0: 0.032,
      wetDark: 0.34,
      wetRough: 0.135,
      rippleFreq: 1.05,
      rippleAmp: 0.55,
      envIntensity: 0.5,
      planeHeight: LOT.y,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    }),
    sets.asphalt,
    { normalScale: 1.25 },
  );
  lotMat.color = new Color(0x595d64);

  const lotPatch = (r, segX, segZ, name) => {
    const g = groundPatch(r.x1 - r.x0, r.z1 - r.z0, {
      x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, segX, segZ, metres: 1.6,
    });
    undulate(g, { amp: 0.005, seed: 31 + name.length });
    g.translate(0, LOT.y, 0);
    add(g, lotMat, name);
    return g;
  };
  lotPatch(LOT.yard, 10, 14, 'lotYard');
  lotPatch(LOT.alley, 2, 16, 'lotAlley');
  lotPatch(LOT.rear, 12, 2, 'lotRear');

  // 側溝 along the alley's east side, carrying the lane toward the street gully.
  const drainMat = applyPbr(
    makeWetSolid({
      color: 0x6b6f76, roughness: 0.88, metalness: 0.05,
      wetBias: 0.9, wetDark: 0.4, wetRough: 0.18, envIntensity: 0.7,
    }),
    sets.grate,
    { normalScale: 0.5 },
  );
  const dl = { x0: LOT.alley.x1 - 0.30, x1: LOT.alley.x1 - 0.02, z0: LOT.alley.z0 + 0.4, z1: 0.10 };
  const trough = new Mesh(
    groundPatch(dl.x1 - dl.x0, dl.z1 - dl.z0, {
      x: (dl.x0 + dl.x1) / 2, z: (dl.z0 + dl.z1) / 2, segX: 1, segZ: 8, metres: 0.6,
    }),
    drainMat,
  );
  trough.position.y = LOT.y + 0.005;
  trough.receiveShadow = true;
  trough.name = 'lotDrain';
  group.add(trough);

  // Reserved for the 桜: a 街渠树枡 with its cast grille, set into the paving so the
  // sightline out of 301 already has something to land on.
  const sk = SITE.fixtures.sakura;
  const pit = sk.pit;
  const collar = new Mesh(
    groundPatch(pit, pit, { x: sk.x, z: sk.z, segX: 1, segZ: 1, metres: 0.8 }),
    concreteMat,
  );
  collar.position.y = LOT.y + 0.012;
  collar.receiveShadow = true;
  collar.name = 'sakuraPit';
  group.add(collar);

  addBoundaryRails(group);
  group.userData.materials = { asphaltMat, concreteMat, lotMat };
  return group;
}

export function groundExclusions(groundGroup) {
  return [groundGroup];
}

export const _v = new Vector3();
