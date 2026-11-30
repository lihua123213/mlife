import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, Float32BufferAttribute,
  Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3,
} from 'three';
import { SITE } from '../site.js';
import { applyPbr } from '../core/assets.js';
import { box, boxAt, mergeList, metricUV, plane } from '../core/geo.js';
import { canvas } from '../core/texutil.js';
import { buildCatCafeInterior } from './cat-cafe-interior.js';
import {
  catCafeDoorState, catCafeDoorTarget, catCafePrismLayout, catCafeShellBlockers, setCatCafeDoorOpen,
} from './cat-cafe-layout.js';

const B = SITE.catCafe.building;
const D = SITE.catCafe.door;
const F = SITE.catCafe.floor;
const H = 3.25;
const UP = new Vector3(0, 1, 0);

function signTexture() {
  const { c, ctx } = canvas(1536, 256);
  ctx.fillStyle = '#f7ead7';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#d9783b';
  ctx.fillRect(0, 0, 250, c.height);
  ctx.fillRect(c.width - 250, 0, 250, c.height);
  ctx.strokeStyle = '#fff7e8';
  ctx.lineWidth = 16;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(82, 92);
  ctx.lineTo(55, 42);
  ctx.lineTo(112, 68);
  ctx.moveTo(168, 92);
  ctx.lineTo(195, 42);
  ctx.lineTo(138, 68);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(125, 116, 55, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#fff7e8';
  ctx.beginPath();
  ctx.arc(103, 108, 7, 0, Math.PI * 2);
  ctx.arc(147, 108, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(117, 132);
  ctx.lineTo(133, 132);
  ctx.lineTo(125, 143);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#4a2d22';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 104px "Yu Gothic", "Meiryo", "Noto Sans CJK JP", sans-serif';
  ctx.fillText('ひなた猫舎', c.width / 2, 112);
  ctx.font = '600 38px "Yu Gothic", "Meiryo", sans-serif';
  ctx.fillStyle = '#9a5b35';
  ctx.fillText('HINATA  CAT  CAFE', c.width / 2, 196);
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function prismGeometry() {
  const h = 1;
  const a = [-0.05, 0, -0.055];
  const b = [0.05, 0, -0.055];
  const c = [0, 0, 0.055];
  const positions = [];
  const triangle = (p, q, r) => positions.push(...p, ...q, ...r);
  const top = [a[0], h, a[2]];
  const topB = [b[0], h, b[2]];
  const topC = [c[0], h, c[2]];
  triangle(a, c, b);
  triangle(top, topB, topC);
  triangle(a, b, topB); triangle(a, topB, top);
  triangle(b, c, topC); triangle(b, topC, topB);
  triangle(c, a, top); triangle(c, top, topC);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function addBox(group, geometry, material, x, y, z, name = '') {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = name;
  group.add(mesh);
  return mesh;
}

function frameRun(group, material, x, z0, z1, y0, y1) {
  const parts = [];
  const length = z1 - z0;
  const cz = (z0 + z1) / 2;
  parts.push(boxAt(0.12, 0.09, length, x, y0, cz));
  parts.push(boxAt(0.12, 0.09, length, x, y1, cz));
  const count = Math.max(1, Math.round(length / 1.2));
  for (let i = 0; i <= count; i++) {
    const z = z0 + length * i / count;
    parts.push(boxAt(0.12, y1 - y0, 0.07, x, (y0 + y1) / 2, z));
  }
  const merged = mergeList(parts);
  const mesh = new Mesh(merged, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
}

function makeDoorPanel(group, materials) {
  const panel = new Group();
  const width = D.z1 - D.z0;
  const half = width / 2;
  const glass = new Mesh(new BoxGeometry(0.055, D.height - 0.12, half - 0.08), materials.glass);
  glass.position.y = D.height / 2;
  panel.add(glass);
  const rails = [
    boxAt(0.09, 0.07, half, 0, 0.04, 0),
    boxAt(0.09, 0.07, half, 0, D.height - 0.04, 0),
    boxAt(0.09, D.height, 0.06, 0, D.height / 2, -half / 2 + 0.03),
    boxAt(0.09, D.height, 0.06, 0, D.height / 2, half / 2 - 0.03),
    boxAt(0.09, D.height, 0.035, 0, D.height / 2, half / 2 - 0.12),
  ];
  const frame = new Mesh(mergeList(rails), materials.frame);
  frame.castShadow = true;
  panel.add(frame);
  const handle = new Mesh(new BoxGeometry(0.08, 0.34, 0.035), materials.frame);
  handle.position.set(-0.07, D.height * 0.48, half / 2 - 0.18);
  panel.add(handle);
  panel.position.x = B.x0;
  panel.position.y = F;
  group.add(panel);
  return panel;
}

export function buildCatCafe(sets) {
  const group = new Group();
  group.name = 'catCafe';

  const wall = applyPbr(new MeshStandardMaterial({
    color: 0xf2e4cf, roughness: 0.78, metalness: 0.02,
    emissive: 0x3a2416, emissiveIntensity: 0.15,
  }), sets.wall, { normalScale: 0.55 });
  const orange = new MeshStandardMaterial({
    color: 0xd9783b, roughness: 0.4, metalness: 0.18, emissive: 0x32170b, emissiveIntensity: 0.06,
  });
  const cream = new MeshStandardMaterial({
    color: 0xfff1d8, roughness: 0.58, metalness: 0.03, emissive: 0x2a160b, emissiveIntensity: 0.08,
  });
  const frame = new MeshStandardMaterial({ color: 0x4b3328, roughness: 0.3, metalness: 0.72 });
  const roof = applyPbr(new MeshStandardMaterial({ color: 0x58514b, roughness: 0.84 }), sets.asphalt, { normalScale: 0.7 });
  const glass = new MeshStandardMaterial({
    color: 0xffe3c7, roughness: 0.09, metalness: 0.12,
    transparent: true, opacity: 0.24,
  });
  const wood = applyPbr(new MeshStandardMaterial({
    color: 0x5b3424, roughness: 0.48, metalness: 0.03,
  }), sets.wall, { normalScale: 0.35 });
  const fabric = new MeshStandardMaterial({ color: 0xc96f3e, roughness: 0.96 });
  const materials = { wall, orange, cream, frame, roof, glass, wood, fabric };

  const floor = new Mesh(plane(B.x1 - B.x0, B.z1 - B.z0), new MeshStandardMaterial({
    color: 0xd9c3a5, roughness: 0.62, metalness: 0.03,
    emissive: 0x2b180c, emissiveIntensity: 0.05,
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((B.x0 + B.x1) / 2, F + 0.006, (B.z0 + B.z1) / 2);
  floor.receiveShadow = true;
  group.add(floor);

  addBox(group, box(B.x1 - B.x0, H, 0.18), wall,
    (B.x0 + B.x1) / 2, F + H / 2, B.z0 + 0.09, 'catCafeNorthWall');
  addBox(group, box(B.x1 - B.x0, H, 0.18), wall,
    (B.x0 + B.x1) / 2, F + H / 2, B.z1 - 0.09, 'catCafeSouthWall');
  addBox(group, box(B.x1 - B.x0, 0.22, 0.2), orange,
    (B.x0 + B.x1) / 2, F + 0.11, B.z0 + 0.1, 'catCafeNorthKick');
  addBox(group, box(B.x1 - B.x0, 0.22, 0.2), orange,
    (B.x0 + B.x1) / 2, F + 0.11, B.z1 - 0.1, 'catCafeSouthKick');

  for (const z of [B.z0, B.z1]) {
    addBox(group, box(B.x1 - B.x0 + 0.3, 0.18, 0.3), cream,
      (B.x0 + B.x1) / 2, F + H + 0.02, z, 'catCafeWallCap');
    addBox(group, box(B.x1 - B.x0 + 0.3, 0.1, 0.34), orange,
      (B.x0 + B.x1) / 2, F + H + 0.15, z, 'catCafeWallCapTrim');
  }

  const prism = catCafePrismLayout();
  const prismCount = prism.westNorth.count + prism.westSouth.count + prism.east.count;
  const prismMesh = new InstancedMesh(prismGeometry(), glass, prismCount);
  prismMesh.name = 'catCafePrismGlass';
  prismMesh.castShadow = false;
  prismMesh.receiveShadow = true;
  const matrix = new Matrix4();
  const quaternion = new Quaternion();
  const scale = new Vector3(1, H - 0.38, 1);
  let instance = 0;
  for (const run of [prism.westNorth, prism.westSouth, prism.east]) {
    for (const transform of run.transforms) {
      matrix.compose(new Vector3(transform.x, F + 0.24, transform.z), quaternion, scale);
      prismMesh.setMatrixAt(instance++, matrix);
    }
  }
  prismMesh.instanceMatrix.needsUpdate = true;
  group.add(prismMesh);

  frameRun(group, frame, B.x0, B.z0 + 0.18, D.z0, F + 0.2, F + H - 0.08);
  frameRun(group, frame, B.x0, D.z1, B.z1 - 0.18, F + 0.2, F + H - 0.08);
  frameRun(group, frame, B.x1, B.z0 + 0.18, B.z1 - 0.18, F + 0.2, F + H - 0.08);
  addBox(group, box(0.2, 0.22, B.z1 - B.z0), orange, B.x0, F + 0.11, (B.z0 + B.z1) / 2);
  addBox(group, box(0.2, 0.22, B.z1 - B.z0), orange, B.x1, F + 0.11, (B.z0 + B.z1) / 2);
  addBox(group, box(0.22, 0.24, B.z1 - B.z0), cream, B.x0, F + H - 0.02, (B.z0 + B.z1) / 2);
  addBox(group, box(0.22, 0.24, B.z1 - B.z0), cream, B.x1, F + H - 0.02, (B.z0 + B.z1) / 2);

  const doorState = catCafeDoorState();
  const doorPanels = [makeDoorPanel(group, materials), makeDoorPanel(group, materials)];
  const doorFrameParts = [
    boxAt(0.24, D.height + 0.16, 0.1, B.x0, F + (D.height + 0.16) / 2, D.z0),
    boxAt(0.24, D.height + 0.16, 0.1, B.x0, F + (D.height + 0.16) / 2, D.z1),
    boxAt(0.24, 0.12, D.z1 - D.z0 + 0.1, B.x0, F + D.height + 0.08, (D.z0 + D.z1) / 2),
  ];
  const doorFrame = new Mesh(mergeList(doorFrameParts), frame);
  doorFrame.castShadow = true;
  group.add(doorFrame);

  const canopy = new Group();
  canopy.name = 'catCafeCanopy';
  addBox(canopy, box(1.55, 0.16, 5.6), orange, B.x0 - 0.68, F + 3.02, (D.z0 + D.z1) / 2);
  addBox(canopy, box(1.42, 0.05, 5.45), cream, B.x0 - 0.68, F + 2.92, (D.z0 + D.z1) / 2);
  const glow = new MeshBasicMaterial({ color: 0xffd7a0 });
  addBox(canopy, box(0.08, 0.035, 5.1), glow, B.x0 - 1.41, F + 2.9, (D.z0 + D.z1) / 2);
  group.add(canopy);

  const signBack = addBox(group, box(0.16, 0.92, 6.2), orange,
    B.x0 - 0.16, F + 3.72, (D.z0 + D.z1) / 2, 'catCafeSignBack');
  signBack.castShadow = true;
  const sign = new Mesh(new PlaneGeometry(5.95, 0.78), new MeshBasicMaterial({ map: signTexture() }));
  sign.rotation.y = -Math.PI / 2;
  sign.position.set(B.x0 - 0.25, F + 3.72, (D.z0 + D.z1) / 2);
  group.add(sign);

  addBox(group, box(B.x1 - B.x0 + 0.35, 0.18, B.z1 - B.z0 + 0.35), roof,
    (B.x0 + B.x1) / 2, F + H + 0.08, (B.z0 + B.z1) / 2, 'catCafeRoof');
  addBox(group, box(2.2, 0.8, 1.4), roof, B.x0 + 4.2, F + H + 0.56, B.z0 + 2.2, 'catCafeRoofPlant');
  addBox(group, box(1.8, 0.12, 1.0), frame, B.x0 + 4.2, F + H + 1.0, B.z0 + 2.2);
  for (const z of [B.z0 + 1.2, B.z1 - 1.2]) {
    addBox(group, box(0.12, 1.0, 0.12), frame, B.x1 - 0.35, F + H + 0.6, z);
    addBox(group, box(0.5, 0.08, 0.35), cream, B.x1 - 0.35, F + H + 1.1, z);
  }

  const shoulderZ = SITE.tunnel.z - SITE.tunnel.width / 2 - 0.18;
  addBox(group, box(SITE.bounds.x1 - SITE.road.side.x1, 0.12, 0.12), frame,
    (SITE.bounds.x1 + SITE.road.side.x1) / 2, 0.82, shoulderZ, 'catCafeTunnelShoulderRail');
  for (let x = SITE.road.side.x1 + 0.4; x < SITE.bounds.x1; x += 2.0) {
    addBox(group, box(0.1, 0.9, 0.1), frame, x, 0.45, shoulderZ);
  }

  const interior = buildCatCafeInterior(group, sets, materials);
  const shellBlockers = catCafeShellBlockers();
  group.userData.blockers = [...shellBlockers, ...interior.blockers];
  group.userData.doorBlockers = doorState.blockers;
  group.userData.materials = materials;
  group.userData.anchors = interior.anchors;

  function setDoor(value) {
    setCatCafeDoorOpen(doorState, value);
    doorPanels.forEach((panel, index) => { panel.position.z = doorState.panels[index].z; });
    group.userData.doorOpen = doorState.open;
  }
  setDoor(0);

  function update(dt, focus) {
    const target = catCafeDoorTarget(focus.x, focus.z);
    const next = doorState.open + (target - doorState.open) * Math.min(1, dt * 7.5);
    setDoor(next);
  }

  group.userData.setDoor = setDoor;
  group.userData.lights = interior.lights;
  return {
    group, update, setDoor, interior,
    blockers: group.userData.blockers,
    doorBlockers: doorState.blockers,
    anchors: interior.anchors,
    reflectionExclusions: [interior.group],
    setTableAsset: interior.setTableAsset,
    get tableAssetLoaded() { return interior.tableAssetLoaded; },
  };
}
