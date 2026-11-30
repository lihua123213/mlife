import {
  BoxGeometry, CanvasTexture, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, PointLight, SphereGeometry, SRGBColorSpace, TorusGeometry,
} from 'three';
import { SITE } from '../site.js';
import { box, boxAt, cylinder, mergeList, plane } from '../core/geo.js';
import { canvas } from '../core/texutil.js';
import {
  catCafeAnchors, catCafeEnrichmentLayout, catCafeFurnitureBlockers, catCafeLedLayout, catCafeLightLayout, catCafeTablePlacements,
} from './cat-cafe-interior-layout.js';

const B = SITE.catCafe.building;
const F = SITE.catCafe.floor;

function menuTexture() {
  const { c, ctx } = canvas(768, 1024);
  ctx.fillStyle = '#f7ead7';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#d9783b';
  ctx.lineWidth = 18;
  ctx.strokeRect(24, 24, c.width - 48, c.height - 48);
  ctx.fillStyle = '#4a2d22';
  ctx.textAlign = 'center';
  ctx.font = '700 66px "Yu Gothic", "Meiryo", sans-serif';
  ctx.fillText('ひなた猫舎', c.width / 2, 126);
  ctx.font = '600 30px "Yu Gothic", "Meiryo", sans-serif';
  ctx.fillText('COFFEE & CATS', c.width / 2, 182);
  const rows = [
    ['ブレンドコーヒー', '¥480'], ['カフェラテ', '¥560'], ['抹茶ラテ', '¥580'],
    ['手鞠スペシャル', '¥680'], ['猫クッキー', '¥320'], ['季節のケーキ', '¥620'],
  ];
  ctx.font = '500 32px "Yu Gothic", "Meiryo", sans-serif';
  rows.forEach(([name, price], index) => {
    const y = 300 + index * 96;
    ctx.textAlign = 'left';
    ctx.fillText(name, 76, y);
    ctx.textAlign = 'right';
    ctx.fillText(price, c.width - 76, y);
    ctx.strokeStyle = 'rgba(74,45,34,0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(76, y + 24);
    ctx.lineTo(c.width - 76, y + 24);
    ctx.stroke();
  });
  ctx.textAlign = 'center';
  ctx.font = '500 24px "Yu Gothic", "Meiryo", sans-serif';
  ctx.fillStyle = '#9a5b35';
  ctx.fillText('のんびり、ねこと一緒に。', c.width / 2, 930);
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function mesh(group, geometry, material, x, y, z, name = '') {
  const object = new Mesh(geometry, material);
  object.position.set(x, y, z);
  object.castShadow = true;
  object.receiveShadow = true;
  object.name = name;
  group.add(object);
  return object;
}

function addBanquette(group, materials) {
  const wood = [
    boxAt(10.3, 0.18, 0.82, 34.55, F + 0.22, -19.25),
    boxAt(10.3, 0.62, 0.16, 34.55, F + 0.62, -19.62),
  ];
  mesh(group, mergeList(wood), materials.wood, 0, 0, 0, 'catCafeBanquetteBase');
  const cushion = [
    boxAt(10.0, 0.18, 0.66, 34.55, F + 0.4, -19.2),
    boxAt(10.0, 0.5, 0.16, 34.55, F + 0.68, -19.48),
  ];
  mesh(group, mergeList(cushion), materials.fabric, 0, 0, 0, 'catCafeBanquetteCushion');
  for (let x = 30.0; x < 39.5; x += 0.75) {
    mesh(group, new CylinderGeometry(0.025, 0.025, 0.02, 8), materials.button,
      x, F + 0.72, -19.38);
  }
}

function addChair(group, materials, x, z, rotation) {
  const chair = new Group();
  chair.position.set(x, F, z);
  chair.rotation.y = rotation;
  const wood = [
    boxAt(0.46, 0.07, 0.44, 0, 0.45, 0),
    boxAt(0.46, 0.42, 0.06, 0, 0.68, -0.19),
    boxAt(0.05, 0.45, 0.05, -0.18, 0.225, -0.16),
    boxAt(0.05, 0.45, 0.05, 0.18, 0.225, -0.16),
    boxAt(0.05, 0.45, 0.05, -0.18, 0.225, 0.16),
    boxAt(0.05, 0.45, 0.05, 0.18, 0.225, 0.16),
  ];
  const frame = new Mesh(mergeList(wood), materials.wood);
  frame.castShadow = true;
  chair.add(frame);
  const pad = new Mesh(new BoxGeometry(0.4, 0.055, 0.38), materials.fabric);
  pad.position.y = 0.49;
  pad.castShadow = true;
  chair.add(pad);
  group.add(chair);
}

function addCounter(group, materials) {
  mesh(group, new BoxGeometry(9.6, 0.92, 0.82), materials.wood, 35.8, F + 0.46, -4.72, 'catCafeCounterBody');
  mesh(group, new BoxGeometry(9.75, 0.09, 0.94), materials.stone, 35.8, F + 0.96, -4.72);
  mesh(group, new BoxGeometry(1.25, 0.62, 0.52), materials.metal, 33.0, F + 1.3, -4.78, 'catCafeCoffeeMachine');
  mesh(group, new BoxGeometry(1.05, 0.16, 0.08), materials.frame, 33.0, F + 1.34, -4.48);
  for (const x of [32.65, 33.35]) {
    mesh(group, new CylinderGeometry(0.07, 0.055, 0.12, 16), materials.ceramic, x, F + 1.08, -4.45);
  }
  mesh(group, new BoxGeometry(1.1, 0.28, 0.45), materials.wood, 37.2, F + 1.13, -4.75);
  for (let i = 0; i < 4; i++) {
    mesh(group, new CylinderGeometry(0.06, 0.05, 0.11, 14), materials.ceramic, 36.85 + i * 0.22, F + 1.31, -4.72);
  }
  const menu = new Mesh(new PlaneGeometry(1.15, 1.53), new MeshBasicMaterial({ map: menuTexture() }));
  menu.position.set(39.4, F + 1.95, -4.63);
  group.add(menu);
}

function addCatTree(group, materials) {
  const x = 40.3;
  const z = -16.75;
  mesh(group, new BoxGeometry(1.35, 0.12, 1.35), materials.wood, x, F + 0.06, z, 'catCafeTreeBase');
  for (const [dx, dz, height] of [[-0.42, -0.35, 1.9], [0.38, 0.28, 1.45]]) {
    mesh(group, new CylinderGeometry(0.075, 0.09, height, 14), materials.sisal,
      x + dx, F + height / 2, z + dz);
    for (let y = 0.25; y < height; y += 0.12) {
      mesh(group, new TorusGeometry(0.083, 0.008, 5, 14), materials.rope,
        x + dx, F + y, z + dz).rotation.x = Math.PI / 2;
    }
  }
  for (const [dx, dz, y] of [[-0.25, -0.2, 0.78], [0.18, 0.12, 1.28], [-0.18, 0.22, 1.82]]) {
    mesh(group, new BoxGeometry(0.9, 0.09, 0.72), materials.wood, x + dx, F + y, z + dz);
    mesh(group, new BoxGeometry(0.82, 0.025, 0.64), materials.cushion, x + dx, F + y + 0.055, z + dz);
  }
  mesh(group, new BoxGeometry(0.62, 0.55, 0.58), materials.wood, x + 0.2, F + 1.58, z - 0.25);
  mesh(group, new BoxGeometry(0.4, 0.3, 0.02), materials.frame, x + 0.2, F + 1.55, z + 0.05);
}

function addCatBed(group, materials) {
  mesh(group, new CylinderGeometry(0.62, 0.56, 0.16, 32), materials.wood, 39.9, F + 0.08, -6.2);
  mesh(group, new TorusGeometry(0.53, 0.12, 10, 32), materials.fabric, 39.9, F + 0.23, -6.2).rotation.x = Math.PI / 2;
  mesh(group, new CylinderGeometry(0.46, 0.46, 0.1, 32), materials.cushion, 39.9, F + 0.2, -6.2);
}

function addWallShelves(group, materials, place) {
  const { x, z } = place;
  for (const [index, y] of [1.25, 1.78, 2.28].entries()) {
    mesh(group, new BoxGeometry(2.65 - index * 0.18, 0.08, 0.46), materials.wood,
      x, F + y, z + 0.12, 'catCafeWallShelf');
    mesh(group, new BoxGeometry(2.48 - index * 0.18, 0.045, 0.38), materials.cushion,
      x, F + y + 0.055, z + 0.14);
    for (const dx of [-0.72, 0, 0.72]) {
      mesh(group, new SphereGeometry(0.09 + (index % 2) * 0.015, 14, 10),
        index === 1 ? materials.clay : materials.sage, x + dx, F + y + 0.15, z + 0.12);
    }
  }
}

function addRuleBoard(group, materials, place) {
  const { x, z } = place;
  mesh(group, new BoxGeometry(1.5, 0.88, 0.07), materials.wood, x, F + 2.05, z, 'catCafeRuleBoard');
  mesh(group, new BoxGeometry(1.36, 0.74, 0.025), materials.sage, x, F + 2.05, z + 0.05);
  for (const dx of [-0.28, 0.28]) {
    mesh(group, new CylinderGeometry(0.075, 0.075, 0.018, 16), materials.linen,
      x + dx, F + 2.18, z + 0.075).rotation.x = Math.PI / 2;
    for (const toe of [-0.055, 0, 0.055]) {
      mesh(group, new CylinderGeometry(0.025, 0.025, 0.018, 12), materials.linen,
        x + dx + toe, F + 2.29 - Math.abs(toe) * 0.4, z + 0.075).rotation.x = Math.PI / 2;
    }
  }
  mesh(group, new BoxGeometry(0.78, 0.025, 0.018), materials.linen, x, F + 1.88, z + 0.075);
  mesh(group, new BoxGeometry(0.55, 0.025, 0.018), materials.linen, x, F + 1.79, z + 0.075);
}

function addWindowHammock(group, materials, place) {
  const { x, z } = place;
  mesh(group, new BoxGeometry(0.68, 0.09, 0.96), materials.fabric, x, F + 1.28, z, 'catCafeWindowHammock');
  mesh(group, new BoxGeometry(0.58, 0.07, 0.84), materials.cushion, x - 0.03, F + 1.35, z);
  for (const dz of [-0.36, 0.36]) {
    mesh(group, new CylinderGeometry(0.018, 0.018, 0.62, 10), materials.rope,
      x + 0.32, F + 1.28, z + dz).rotation.z = Math.PI / 2;
    mesh(group, new TorusGeometry(0.12, 0.018, 6, 16), materials.rope,
      x + 0.02, F + 1.2, z + dz).rotation.y = Math.PI / 2;
  }
}

function addScratchingPost(group, materials, place) {
  const { x, z } = place;
  mesh(group, new BoxGeometry(0.66, 0.08, 0.66), materials.wood, x, F + 0.04, z, 'catCafeScratchingPost');
  mesh(group, new CylinderGeometry(0.17, 0.21, 1.12, 18), materials.sisal, x, F + 0.62, z);
  for (let y = 0.16; y < 1.12; y += 0.11) {
    mesh(group, new TorusGeometry(0.185, 0.009, 5, 18), materials.rope, x, F + y, z).rotation.x = Math.PI / 2;
  }
  mesh(group, new BoxGeometry(0.58, 0.08, 0.56), materials.wood, x, F + 1.22, z);
  mesh(group, new BoxGeometry(0.5, 0.045, 0.48), materials.cushion, x, F + 1.28, z);
}

function addFeedingStation(group, materials, place) {
  const { x, z } = place;
  mesh(group, new BoxGeometry(1.02, 0.025, 0.74), materials.sage, x, F + 0.025, z, 'catCafeFeedingStation');
  for (const dx of [-0.25, 0.25]) {
    for (const dz of [-0.18, 0.18]) {
      mesh(group, new CylinderGeometry(0.14, 0.11, 0.075, 20), materials.ceramic, x + dx, F + 0.07, z + dz);
      mesh(group, new TorusGeometry(0.125, 0.014, 6, 20), materials.metal,
        x + dx, F + 0.11, z + dz).rotation.x = Math.PI / 2;
    }
  }
  mesh(group, new CylinderGeometry(0.08, 0.1, 0.22, 16), materials.blue, x + 0.43, F + 0.15, z - 0.28);
}

function addToyCorner(group, materials, place) {
  const { x, z } = place;
  mesh(group, new CylinderGeometry(0.38, 0.31, 0.2, 24), materials.wood, x, F + 0.1, z, 'catCafeToyBasket');
  mesh(group, new TorusGeometry(0.35, 0.035, 8, 24), materials.rope, x, F + 0.22, z).rotation.x = Math.PI / 2;
  for (const [dx, dz, radius, material] of [
    [-0.42, 0.18, 0.1, materials.clay], [0.38, 0.26, 0.08, materials.sage], [0.46, -0.18, 0.11, materials.blue],
  ]) {
    mesh(group, new SphereGeometry(radius, 16, 12), material, x + dx, F + radius, z + dz);
  }
  mesh(group, new CylinderGeometry(0.018, 0.022, 0.78, 10), materials.wood,
    x - 0.48, F + 0.48, z - 0.2).rotation.z = -0.5;
  mesh(group, new BoxGeometry(0.12, 0.22, 0.025), materials.clay,
    x - 0.62, F + 0.88, z - 0.2).rotation.z = -0.35;
}

function addCareTable(group, materials, place) {
  const { x, z } = place;
  mesh(group, new BoxGeometry(0.96, 0.08, 0.62), materials.wood, x, F + 0.74, z, 'catCafeCareTable');
  for (const dx of [-0.38, 0.38]) {
    for (const dz of [-0.22, 0.22]) {
      mesh(group, new BoxGeometry(0.055, 0.7, 0.055), materials.frame, x + dx, F + 0.35, z + dz);
    }
  }
  mesh(group, new BoxGeometry(0.46, 0.035, 0.34), materials.linen, x - 0.12, F + 0.8, z);
  mesh(group, new BoxGeometry(0.24, 0.065, 0.1), materials.blue, x + 0.28, F + 0.83, z - 0.1);
  mesh(group, new CylinderGeometry(0.025, 0.025, 0.28, 10), materials.wood,
    x + 0.28, F + 0.84, z + 0.05).rotation.z = Math.PI / 2;
  for (const dx of [0.31, 0.43]) {
    mesh(group, new CylinderGeometry(0.045, 0.05, 0.18, 14), materials.ceramic, x + dx, F + 0.87, z - 0.2);
  }
}

function addTunnelBed(group, materials, place) {
  const { x, z } = place;
  const arch = mesh(group, new TorusGeometry(0.44, 0.16, 12, 32, Math.PI), materials.fabric,
    x, F + 0.2, z, 'catCafeTunnelBed');
  arch.scale.set(1.25, 1, 2.2);
  const cushion = mesh(group, new CylinderGeometry(0.39, 0.41, 0.07, 28), materials.cushion,
    x, F + 0.06, z);
  cushion.scale.set(1.25, 1, 1.35);
}

function addEnrichment(group, materials) {
  const items = catCafeEnrichmentLayout();
  const at = (tag) => items.find((item) => item.tag === tag);
  addWallShelves(group, materials, at('shelves'));
  addRuleBoard(group, materials, at('board'));
  addWindowHammock(group, materials, at('hammock'));
  addScratchingPost(group, materials, at('scratcher'));
  addFeedingStation(group, materials, at('feeding'));
  addToyCorner(group, materials, at('toys'));
  addCareTable(group, materials, at('care'));
  addTunnelBed(group, materials, at('tunnel'));
}

function addTableFallback(group, materials, table) {
  return [
    mesh(group, new CylinderGeometry(0.46, 0.46, 0.07, 32), materials.wood, table.x, F + 0.55, table.z),
    mesh(group, new CylinderGeometry(0.055, 0.075, 0.53, 12), materials.frame, table.x, F + 0.27, table.z),
    mesh(group, new CylinderGeometry(0.28, 0.32, 0.04, 24), materials.frame, table.x, F + 0.035, table.z),
  ];
}

function mergeStaticMeshes(root, excluded) {
  root.updateMatrixWorld(true);
  const buckets = new Map();
  const originals = [];
  root.traverse((object) => {
    if (!object.isMesh || excluded.has(object)) return;
    const key = object.material.uuid;
    if (!buckets.has(key)) buckets.set(key, { material: object.material, geometries: [] });
    const geometry = object.geometry.clone();
    geometry.applyMatrix4(object.matrixWorld);
    buckets.get(key).geometries.push(geometry);
    originals.push(object);
  });
  for (const object of originals) object.removeFromParent();
  for (const { material, geometries } of buckets.values()) {
    const merged = new Mesh(mergeList(geometries), material);
    merged.castShadow = false;
    merged.receiveShadow = true;
    root.add(merged);
  }
}

function addLedPerimeter(group, materials) {
  const fixtures = [];
  for (const strip of catCafeLedLayout()) {
    const horizontal = Math.abs(strip.x1 - strip.x0) >= Math.abs(strip.z1 - strip.z0);
    const length = Math.hypot(strip.x1 - strip.x0, strip.z1 - strip.z0);
    const x = (strip.x0 + strip.x1) / 2;
    const z = (strip.z0 + strip.z1) / 2;
    const channel = new BoxGeometry(horizontal ? length + 0.08 : 0.09, 0.065, horizontal ? 0.09 : length + 0.08);
    const diffuser = new BoxGeometry(horizontal ? length : 0.035, 0.028, horizontal ? 0.035 : length);
    fixtures.push(mesh(group, channel, materials.frame, x, strip.y, z, 'catCafeLedChannel'));
    fixtures.push(mesh(group, diffuser, materials.led, x, strip.y + 0.042, z, 'catCafeLedStrip'));
  }
  return fixtures;
}

function addContactShadows(group) {
  const { c, ctx } = canvas(128, 128);
  const gradient = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(20,10,5,0.55)');
  gradient.addColorStop(0.45, 'rgba(20,10,5,0.28)');
  gradient.addColorStop(1, 'rgba(20,10,5,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new CanvasTexture(c);
  const material = new MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, side: DoubleSide, opacity: 0.7,
  });
  const spots = [
    [34.55, -19.25, 10.6, 1.5], [35.8, -4.72, 10.0, 1.5],
    [40.3, -16.75, 1.8, 1.8], [39.9, -6.2, 1.5, 1.5],
    ...catCafeTablePlacements().map((table) => [table.x, table.z, 1.25, 1.25]),
    ...catCafeEnrichmentLayout().filter((item) => item.blocker).map((item) => [item.x, item.z, 1.15, 1.0]),
  ];
  for (const [x, z, sx, sz] of spots) {
    const shadow = new Mesh(new PlaneGeometry(1, 1), material);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(x, F + 0.012, z);
    shadow.scale.set(sx, sz, 1);
    group.add(shadow);
  }
}

export function buildCatCafeInterior(host, sets, materials) {
  const group = new Group();
  group.name = 'catCafeInterior';
  host.add(group);
  const wood = materials.wood.clone();
  wood.emissive.set(0x2a1509);
  wood.emissiveIntensity = 0.08;
  const fabric = materials.fabric.clone();
  fabric.emissive.set(0x32170b);
  fabric.emissiveIntensity = 0.07;
  const local = {
    wood,
    fabric,
    cushion: new MeshStandardMaterial({ color: 0xf3d7b5, roughness: 0.92, emissive: 0x2c1a0e, emissiveIntensity: 0.06 }),
    button: new MeshStandardMaterial({ color: 0x8a4f32, roughness: 0.6 }),
    stone: new MeshStandardMaterial({ color: 0xe8ddca, roughness: 0.38, metalness: 0.04 }),
    metal: new MeshStandardMaterial({ color: 0x8d969b, roughness: 0.26, metalness: 0.88 }),
    ceramic: new MeshStandardMaterial({ color: 0xfff4df, roughness: 0.24 }),
    sisal: new MeshStandardMaterial({ color: 0xb99a6b, roughness: 0.95 }),
    rope: new MeshStandardMaterial({ color: 0x8f7350, roughness: 1 }),
    sage: new MeshStandardMaterial({ color: 0x738b72, roughness: 0.88 }),
    clay: new MeshStandardMaterial({ color: 0xc7744f, roughness: 0.78 }),
    blue: new MeshStandardMaterial({ color: 0x6f94a6, roughness: 0.72 }),
    linen: new MeshStandardMaterial({ color: 0xf1e5cf, roughness: 0.96 }),
    led: new MeshStandardMaterial({
      color: 0xffe8c5, emissive: 0xffd39a, emissiveIntensity: 2.4, roughness: 0.35,
    }),
    frame: materials.frame,
  };

  const rug = new Mesh(plane(10.5, 8.2), new MeshStandardMaterial({
    color: 0xb96845, roughness: 1, emissive: 0x32160b, emissiveIntensity: 0.06,
  }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(34.2, F + 0.006, -12.2);
  rug.receiveShadow = true;
  group.add(rug);

  addBanquette(group, local);
  addCounter(group, local);
  const tables = catCafeTablePlacements();
  const fallbackTables = [];
  for (const table of tables) {
    fallbackTables.push(...addTableFallback(group, local, table));
    for (const chair of table.chairs) addChair(group, local, chair.x, chair.z, chair.rotation);
  }
  addCatTree(group, local);
  addCatBed(group, local);
  addEnrichment(group, local);

  const lights = [];
  for (const [x, z, intensity, distance, decay] of catCafeLightLayout()) {
    const light = new PointLight(0xffd6a1, intensity, distance, decay);
    light.position.set(x, F + 2.45, z);
    light.userData.base = intensity;
    group.add(light);
    lights.push(light);
  }
  const fixtures = addLedPerimeter(group, local);

  mergeStaticMeshes(group, new Set(fallbackTables));
  addContactShadows(group);

  let tableAssetLoaded = false;
  function setTableAsset(asset) {
    for (const fallback of fallbackTables) fallback.visible = false;
    tables.forEach((table, index) => {
      const clone = asset.clone(true);
      clone.position.set(table.x, F, table.z);
      clone.scale.setScalar(table.scale);
      clone.rotation.y = index * 0.35;
      clone.traverse((object) => {
        if (object.isMesh) {
          object.castShadow = true;
          object.receiveShadow = true;
        }
      });
      group.add(clone);
    });
    tableAssetLoaded = true;
  }

  return {
    group,
    blockers: catCafeFurnitureBlockers(),
    anchors: catCafeAnchors(),
    lights,
    fixtures,
    setTableAsset,
    get tableAssetLoaded() { return tableAssetLoaded; },
  };
}
