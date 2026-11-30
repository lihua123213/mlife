import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createLights } from './lights.js';

function pose(lights) {
  return lights.shadowLights.map((light) => ({
    position: light.position.clone(),
    target: light.target.position.clone(),
  }));
}

function translated(points, x) {
  return points.map((point) => point.clone().add(new Vector3(x, 0, 0)).toArray());
}

function assertPointsClose(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((point, index) => {
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(Math.abs(point[axis] - expected[index][axis]) < 1e-9,
        `point ${index} axis ${axis}: ${point[axis]} != ${expected[index][axis]}`);
    }
  });
}

test('setMapFocus moves both shadow rigs to neon and back without changing their relative offsets', () => {
  const renderer = { shadowMap: { needsUpdate: false } };
  const lights = createLights(renderer);
  assert.equal(typeof lights.setMapFocus, 'function', 'map changes need a shadow-rig focus API');
  lights.focus(new Vector3(0, 1, -1));
  const base = pose(lights);
  const basePoints = base.flatMap(({ position, target }) => [position, target]);

  lights.setMapFocus('neon');

  const neon = pose(lights);
  assertPointsClose(
    neon.flatMap(({ position, target }) => [position, target]).map((point) => point.toArray()),
    translated(basePoints, 308),
  );
  for (let i = 0; i < base.length; i++) {
    assert.deepEqual(neon[i].position.clone().sub(neon[i].target),
      base[i].position.clone().sub(base[i].target));
  }
  assert.equal(renderer.shadowMap.needsUpdate, true);

  renderer.shadowMap.needsUpdate = false;
  lights.setMapFocus('base');

  assertPointsClose(
    pose(lights).flatMap(({ position, target }) => [position, target]).map((point) => point.toArray()),
    basePoints.map((point) => point.toArray()),
  );
  assert.equal(renderer.shadowMap.needsUpdate, true);
});

test('neon map keeps the light collection stable to avoid a shader recompile hitch', () => {
  const lights = createLights({ shadowMap: { needsUpdate: false } });
  for (const list of Object.values(lights.sets)) {
    for (const light of list) assert.equal(light.visible, true);
  }

  lights.setMapFocus('neon');

  for (const [name, list] of Object.entries(lights.sets)) {
    for (const light of list) assert.equal(light.visible, true, `${name} must stay in the shader light set`);
  }

  lights.setMapFocus('base');
  for (const [name, list] of Object.entries(lights.sets)) {
    for (const light of list) assert.equal(light.visible, true, `${name} must remain visible on the base map`);
  }
});

test('neon raises cool ambient fill without changing the light collection or base exposure', () => {
  const lights = createLights({ shadowMap: { needsUpdate: false } });
  const hemi = lights.sets.ambience.find((light) => light.isHemisphereLight);
  const moon = lights.sets.ambience.find((light) => light.isDirectionalLight);
  assert.equal(hemi.intensity, 0.62);
  assert.equal(moon.intensity, 0.34);
  const lightCount = lights.group.children.length;

  lights.setMapFocus('neon');
  assert.ok(hemi.intensity >= 1.5, 'the large neon facades need a readable cool ambient fill');
  assert.ok(moon.intensity >= 0.7, 'the distant street canyon needs directional shape');
  assert.equal(lights.group.children.length, lightCount);

  lights.setMapFocus('base');
  assert.equal(hemi.intensity, 0.62);
  assert.equal(moon.intensity, 0.34);
});

test('neon has persistent upper-floor spotlights that only light the neon map', () => {
  const lights = createLights({ shadowMap: { needsUpdate: false } });
  assert.ok(Array.isArray(lights.sets.neon));
  assert.ok(lights.sets.neon.length >= 4);
  for (const light of lights.sets.neon) {
    assert.equal(light.isSpotLight, true);
    assert.equal(light.castShadow, false);
    assert.ok(light.position.y >= 18, 'upper-floor spill must start above the storefront band');
    assert.equal(light.intensity, 0, 'neon spill must stay dark on the base map');
  }
  const count = lights.group.children.length;
  lights.setMapFocus('neon');
  assert.ok(lights.sets.neon.every((light) => light.intensity > 0));
  assert.equal(lights.group.children.length, count, 'map changes must not add or remove lights');
  lights.setMapFocus('base');
  assert.ok(lights.sets.neon.every((light) => light.intensity === 0));
});

test('repeated map focus requests do not accumulate translation', () => {
  const lights = createLights({ shadowMap: { needsUpdate: false } });
  assert.equal(typeof lights.setMapFocus, 'function');
  lights.setMapFocus('neon');
  const first = pose(lights);
  lights.setMapFocus('neon');
  assert.deepEqual(pose(lights), first);
  lights.setMapFocus(null);
  assertPointsClose(pose(lights).map(({ position }) => position.toArray()), [
    [-26, 34, -16],
    [10.6, 6.55, 2.7],
  ]);
});
