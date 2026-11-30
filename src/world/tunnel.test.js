import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import {
  Box3, BoxGeometry, DataTexture, Mesh, PlaneGeometry, PointLight, Vector3,
} from 'three';
import { SITE } from '../site.js';

// Vite supplies import.meta.env in the browser; provide only that constant to
// the shared asset module when these geometry tests run directly under Node.
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith('/src/core/assets.js')) return result;
    const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString();
    return { ...result, source: source.replace('import.meta.env.BASE_URL', "'/'") };
  },
});
const { buildTunnel } = await import('./tunnel.js');

function texture() {
  return new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
}

function sets() {
  return { asphalt: { diffuse: texture(), normal: texture(), arm: texture() } };
}

function drawObjects(root) {
  const found = [];
  root.traverse((object) => {
    if (object.isMesh) found.push(object);
  });
  return found;
}

test('the tunnel defaults preserve the main-road alignment and both portal ranges', () => {
  assert.deepEqual(SITE.tunnel, {
    x0: 24,
    x1: 96,
    z: 9.25,
    width: 10,
    height: 5.5,
    roadY: 0,
    toNeon: { x0: 58, x1: 62 },
    toBase: { x0: 38, x1: 42 },
    lightPitch: 12,
  });
  assert.equal(SITE.tunnel.z, SITE.lane.mainCenter);
});

test('the black tunnel is a real three-dimensional shell spanning exactly x0 to x1', () => {
  const { root } = buildTunnel({ sets: sets() });
  root.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(root);
  const size = bounds.getSize(new Vector3());

  assert.equal(root.name, 'blackTunnel');
  assert.ok(Math.abs(bounds.min.x - 24) < 1e-9, `west bound was ${bounds.min.x}`);
  assert.ok(Math.abs(bounds.max.x - 96) < 1e-9, `east bound was ${bounds.max.x}`);
  assert.ok(size.y >= 5.5, 'walls and ceiling must have real height');
  assert.ok(size.z >= 10, 'the shell must have real depth');

  for (const name of ['tunnelWallNorth', 'tunnelWallSouth', 'tunnelCeiling']) {
    const object = root.getObjectByName(name);
    assert.ok(object instanceof Mesh, `${name} must be geometry`);
    assert.ok(object.geometry instanceof BoxGeometry, `${name} must not be a flat plane`);
    object.geometry.computeBoundingBox();
    const dimensions = object.geometry.boundingBox.getSize(new Vector3());
    assert.ok(dimensions.x > 0 && dimensions.y > 0 && dimensions.z > 0);
  }
});

test('the wet road patch uses metric asphalt PBR and matches the tunnel footprint', () => {
  const asphalt = sets().asphalt;
  const { root } = buildTunnel({ sets: { asphalt } });
  const road = root.getObjectByName('tunnelRoad');
  assert.ok(road instanceof Mesh);
  assert.ok(road.geometry instanceof PlaneGeometry);
  assert.equal(road.receiveShadow, true);
  assert.equal(road.material.defines.WETGROUND, 1);
  assert.equal(road.material.map, asphalt.diffuse);
  assert.equal(road.material.normalMap, asphalt.normal);
  assert.equal(road.material.roughnessMap, asphalt.arm);

  road.geometry.computeBoundingBox();
  const bounds = road.geometry.boundingBox;
  const size = bounds.getSize(new Vector3());
  const center = bounds.getCenter(new Vector3());
  assert.ok(Math.abs(size.x - 72) < 1e-9);
  assert.ok(Math.abs(size.z - 10) < 1e-9);
  assert.ok(Math.abs(center.x - 60) < 1e-9);
  assert.ok(Math.abs(center.z - 9.25) < 1e-9);
  assert.ok(road.geometry.attributes.uv.count > 4, 'the road must be subdivided for wet detail');
});

test('side-wall and ceiling colliders enclose the shell without closing either portal', () => {
  const { colliders } = buildTunnel({ sets: sets() });
  assert.equal(colliders.length, 3);
  const walls = colliders.filter((collider) => collider.tag.startsWith('tunnelWall'));
  const ceiling = colliders.find((collider) => collider.tag === 'tunnelCeiling');
  assert.equal(walls.length, 2);
  assert.ok(ceiling);

  for (const wall of walls) {
    assert.equal(wall.x0, 24);
    assert.equal(wall.x1, 96);
    assert.equal(wall.y0, 0);
    assert.equal(wall.y1, 5.5);
    assert.ok(wall.z1 - wall.z0 > 0);
    assert.ok(wall.z1 <= 9.25 || wall.z0 >= 9.25, 'a wall must stay outside the carriageway');
  }
  assert.equal(ceiling.x0, 24);
  assert.equal(ceiling.x1, 96);
  assert.equal(ceiling.y0, 5.5);
  assert.ok(ceiling.y1 > ceiling.y0);
  assert.ok(ceiling.z0 < 9.25 && ceiling.z1 > 9.25);

  for (const portalX of [24, 96]) {
    const obstruction = colliders.find((collider) => (
      collider.x0 <= portalX && collider.x1 >= portalX
      && collider.z0 < 8.75 && collider.z1 > 9.75
      && collider.y0 <= 0.5 && collider.y1 >= 2
    ));
    assert.equal(obstruction, undefined, `the ${portalX} portal must remain drivable`);
  }
});

test('both walls carry merged emissive strips and a small non-shadow point-light array', () => {
  const { root, lights } = buildTunnel({ sets: sets() });
  const strips = root.getObjectByName('tunnelLightStrips');
  assert.ok(strips instanceof Mesh);
  assert.equal(strips.geometry.index.count / 3, 144, 'all twelve light-strip boxes must be preserved');
  assert.ok(strips.material.emissiveIntensity > 0);
  assert.notEqual(strips.material.emissive.getHex(), 0x000000);
  strips.geometry.computeBoundingBox();
  const bounds = strips.geometry.boundingBox;
  assert.ok(Math.abs(bounds.min.x - 27.2) < 1e-5);
  assert.ok(Math.abs(bounds.max.x - 92.8) < 1e-5);
  assert.ok(Math.abs(bounds.min.y - 2.6925) < 1e-5);
  assert.ok(Math.abs(bounds.max.y - 2.7475) < 1e-5);
  assert.ok(Math.abs(bounds.min.z - 4.2575) < 1e-5);
  assert.ok(Math.abs(bounds.max.z - 14.2425) < 1e-5);

  assert.equal(lights.length, 4);
  for (const light of lights) {
    assert.ok(light instanceof PointLight);
    assert.equal(light.castShadow, false);
    assert.ok(light.intensity > 0);
    assert.ok(light.position.x > 24 && light.position.x < 96);
    assert.ok(light.position.y > 1 && light.position.y < 5.5);
  }
});

test('repeated tunnel details are merged into fewer than twenty mesh draw objects', () => {
  const { root } = buildTunnel({ sets: sets() });
  assert.equal(root.userData.static, true);
  assert.equal(root.userData.interactive, false);
  assert.equal(root.userData.update, undefined);

  const objects = drawObjects(root);
  assert.ok(objects.length < 20, `the tunnel still has ${objects.length} mesh draw objects`);
  const groups = [
    ['tunnelPortalFrames', 72],
    ['tunnelRibs', 180],
    ['tunnelLightHousings', 144],
    ['tunnelLightStrips', 144],
    ['tunnelLaneDashes', 56],
    ['tunnelExpansionJoints', 32],
  ];
  const merged = [];
  for (const [name, triangles] of groups) {
    const object = root.getObjectByName(name);
    assert.ok(object instanceof Mesh, `${name} must be one merged or instanced draw object`);
    assert.equal(object.geometry.index.count / 3, triangles, `${name} lost geometric detail`);
    assert.ok(object.position.lengthSq() < 1e-12, `${name} must retain world-space geometry`);
    merged.push(object);
  }
  assert.equal(merged[0].material, merged[1].material);
  assert.equal(merged[0].material, merged[2].material, 'frames, ribs, and housings share one material');
});
