import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshStandardMaterial } from 'three';
import { makeWetGround, makeWetSolid, setWetReflectionHeight } from './wet.js';

test('reflection height sync preserves the authored ground plane offset', () => {
  const ground = makeWetGround({ planeHeight: 2 });
  // Mirror plane at 3: a surface authored at 2 is one metre below it.
  setWetReflectionHeight(ground, 3);
  assert.equal(ground.userData.wetLocal.uReflYOffset.value, -2);
  setWetReflectionHeight(ground, 0);
  assert.equal(ground.userData.wetLocal.uReflYOffset.value, 4);
});

test('reflection height sync accepts ground materials and ignores non-reflective solids', () => {
  const ground = makeWetGround({ planeHeight: 0 });
  const solid = makeWetSolid({ color: 0x444444 });
  const plain = new MeshStandardMaterial();

  assert.doesNotThrow(() => setWetReflectionHeight(solid, 8));
  assert.doesNotThrow(() => setWetReflectionHeight(plain, 8));
  setWetReflectionHeight(ground, 8);
  assert.equal(ground.userData.wetLocal.uReflYOffset.value, -16);
});
