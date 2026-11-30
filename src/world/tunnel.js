import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PointLight } from 'three';
import { SITE } from '../site.js';
import { groundPatch, mergeIndexed, metricUV } from '../core/geo.js';
import { applyPbr } from '../core/assets.js';
import { makeWetGround } from '../core/wet.js';
import { undulate } from './street.js';

const WALL = 0.42;
const CEILING = 0.32;

function addMergedMesh(root, name, geometries, material, { cast = false, receive = false } = {}) {
  const object = new Mesh(mergeIndexed(geometries), material);
  object.name = name;
  object.castShadow = cast;
  object.receiveShadow = receive;
  root.add(object);
  for (const geometry of geometries) {
    if (geometry !== object.geometry) geometry.dispose();
  }
  return object;
}

// A static, open-ended shell around the existing E-W carriageway. The wall
// boxes sit outside the road width, so their inner faces align with its edges.
export function buildTunnel({ sets }) {
  const cfg = SITE.tunnel;
  const root = new Group();
  root.name = 'blackTunnel';
  root.userData.static = true;
  root.userData.interactive = false;

  const length = cfg.x1 - cfg.x0;
  const cx = (cfg.x0 + cfg.x1) / 2;
  const zNorth = cfg.z - cfg.width / 2;
  const zSouth = cfg.z + cfg.width / 2;
  const wallY = cfg.roadY + cfg.height / 2;
  const ceilingY = cfg.roadY + cfg.height + CEILING / 2;
  const shellDepth = cfg.width + WALL * 2;
  const colliders = [];
  const lights = [];

  const roadMaterial = applyPbr(makeWetGround({
    color: 0x858a94,
    roughness: 0.98,
    metalness: 0,
    normalScale: 1.15,
    f0: 0.032,
    wetDark: 0.4,
    wetRough: 0.105,
    rippleFreq: 0.95,
    rippleAmp: 0.5,
    envIntensity: 0.5,
    planeHeight: cfg.roadY,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  }), sets.asphalt, { normalScale: 1.15 });
  roadMaterial.color.setHex(0x565c66);

  const roadGeometry = groundPatch(length, cfg.width, {
    x: cx, y: cfg.roadY, z: cfg.z,
    segX: Math.ceil(length / 2.1), segZ: 6, metres: 2.1,
  });
  metricUV(roadGeometry, 2.1, 'xz');
  undulate(roadGeometry, { amp: 0.011, seed: 21, crown: -1 });
  const road = new Mesh(roadGeometry, roadMaterial);
  road.name = 'tunnelRoad';
  road.receiveShadow = true;
  root.add(road);

  const wallMaterial = applyPbr(new MeshStandardMaterial({
    color: 0x090b0f, roughness: 0.95, metalness: 0.04, envMapIntensity: 0.45,
  }), sets.wall ?? sets.asphalt, { normalScale: 0.85 });
  const ceilingMaterial = wallMaterial.clone();
  ceilingMaterial.color.setHex(0x06070a);

  const boxGeometry = (w, h, d) => {
    const geometry = new BoxGeometry(w, h, d);
    return metricUV(geometry, 1.8);
  };

  const wallNorth = new Mesh(boxGeometry(length, cfg.height, WALL), wallMaterial);
  wallNorth.name = 'tunnelWallNorth';
  wallNorth.position.set(cx, wallY, zNorth - WALL / 2);
  wallNorth.castShadow = wallNorth.receiveShadow = true;
  root.add(wallNorth);

  const wallSouth = new Mesh(boxGeometry(length, cfg.height, WALL), wallMaterial);
  wallSouth.name = 'tunnelWallSouth';
  wallSouth.position.set(cx, wallY, zSouth + WALL / 2);
  wallSouth.castShadow = wallSouth.receiveShadow = true;
  root.add(wallSouth);

  const ceiling = new Mesh(boxGeometry(length, CEILING, shellDepth), ceilingMaterial);
  ceiling.name = 'tunnelCeiling';
  ceiling.position.set(cx, ceilingY, cfg.z);
  ceiling.castShadow = ceiling.receiveShadow = true;
  root.add(ceiling);

  colliders.push(
    { x0: cfg.x0, x1: cfg.x1, z0: zNorth - WALL, z1: zNorth, y0: cfg.roadY, y1: cfg.roadY + cfg.height, tag: 'tunnelWallNorth' },
    { x0: cfg.x0, x1: cfg.x1, z0: zSouth, z1: zSouth + WALL, y0: cfg.roadY, y1: cfg.roadY + cfg.height, tag: 'tunnelWallSouth' },
    { x0: cfg.x0, x1: cfg.x1, z0: zNorth - WALL, z1: zSouth + WALL, y0: cfg.roadY + cfg.height, y1: cfg.roadY + cfg.height + CEILING, tag: 'tunnelCeiling' },
  );

  const frameMaterial = applyPbr(new MeshStandardMaterial({
    color: 0x171b21, roughness: 0.86, metalness: 0.16,
  }), sets.metal ?? sets.asphalt, { normalScale: 0.7 });
  const frameGeometry = (x, w, h, d, y, z) => {
    const geometry = boxGeometry(w, h, d);
    geometry.translate(x, y, z);
    return geometry;
  };
  const portalFrames = [];
  const ribs = [];
  const housings = [];

  // Portal lintels are above driving height; there is deliberately no end wall.
  for (const x of [cfg.x0 + 0.16, cfg.x1 - 0.16]) {
    portalFrames.push(
      frameGeometry(x, 0.32, cfg.height - 0.28, 0.18, wallY - 0.14, zNorth + 0.02),
      frameGeometry(x, 0.32, cfg.height - 0.28, 0.18, wallY - 0.14, zSouth - 0.02),
      frameGeometry(x, 0.32, 0.32, shellDepth, cfg.roadY + cfg.height - 0.16, cfg.z),
    );
  }
  addMergedMesh(root, 'tunnelPortalFrames', portalFrames, frameMaterial, { cast: true, receive: true });

  for (let i = 1; i < 6; i++) {
    const x = cfg.x0 + length * i / 6;
    ribs.push(
      frameGeometry(x, 0.16, cfg.height - 0.18, 0.12, wallY - 0.09, zNorth + 0.01),
      frameGeometry(x, 0.16, cfg.height - 0.18, 0.12, wallY - 0.09, zSouth - 0.01),
      frameGeometry(x, 0.16, 0.18, shellDepth, cfg.roadY + cfg.height - 0.09, cfg.z),
    );
  }
  addMergedMesh(root, 'tunnelRibs', ribs, frameMaterial, { cast: true, receive: true });

  const stripMaterial = new MeshStandardMaterial({
    color: 0xd9ecff, emissive: 0xbadfff, emissiveIntensity: 4.5,
    roughness: 0.32, metalness: 0.05,
  });
  const strips = [];
  const stripLength = Math.min(5.6, cfg.lightPitch * 0.55);
  for (let x = cfg.x0 + cfg.lightPitch / 2; x < cfg.x1; x += cfg.lightPitch) {
    for (const [side, z] of [['north', zNorth + 0.025], ['south', zSouth - 0.025]]) {
      housings.push(frameGeometry(x, stripLength + 0.16, 0.13, 0.065,
        cfg.roadY + 2.72, side === 'north' ? zNorth - 0.015 : zSouth + 0.015));
      strips.push(frameGeometry(x, stripLength, 0.055, 0.035, cfg.roadY + 2.72, z));
    }
  }
  addMergedMesh(root, 'tunnelLightHousings', housings, frameMaterial, { cast: true, receive: true });
  addMergedMesh(root, 'tunnelLightStrips', strips, stripMaterial);

  for (let i = 0; i < 4; i++) {
    const light = new PointLight(0xc4e0ff, 90, 13, 2);
    light.name = `tunnelPointLight_${i}`;
    light.position.set(cfg.x0 + length * (i + 0.5) / 4, cfg.roadY + 3.8, cfg.z);
    light.castShadow = false;
    lights.push(light);
    root.add(light);
  }

  const paintMaterial = makeWetGround({
    color: 0xd8d3bd, roughness: 0.82, metalness: 0,
    wetDark: 0.25, wetRough: 0.24, planeHeight: cfg.roadY,
    reflect: false, polygonOffset: true, polygonOffsetFactor: -1,
  });
  const dash = SITE.lane.dash;
  const dashes = [];
  for (let x = cfg.x0 + dash.len / 2; x + dash.len / 2 <= cfg.x1; x += dash.len + dash.gap) {
    const geometry = groundPatch(dash.len, dash.width, {
      x, y: cfg.roadY + 0.012, z: cfg.z, segX: 2, segZ: 1, metres: 1.6,
    });
    undulate(geometry, { amp: 0.011, seed: 21, crown: -1 });
    dashes.push(geometry);
  }
  const laneDashes = addMergedMesh(root, 'tunnelLaneDashes', dashes, paintMaterial, { receive: true });

  const jointMaterial = new MeshStandardMaterial({ color: 0x050608, roughness: 1 });
  const joints = [];
  for (const x of [42, 66]) {
    const geometry = groundPatch(0.028, cfg.width - WALL * 2, {
      x, y: cfg.roadY + 0.004, z: cfg.z, segX: 1, segZ: 8, metres: 0.6,
    });
    undulate(geometry, { amp: 0.011, seed: 21, crown: -1 });
    joints.push(geometry);
  }
  addMergedMesh(root, 'tunnelExpansionJoints', joints, jointMaterial, { receive: true });

  // These two sample the planar reflection RT, so the mirror pass must not draw
  // them into it (the shell itself can still be reflected).
  return { root, colliders, lights, reflectionExclusions: [road, laneDashes] };
}
