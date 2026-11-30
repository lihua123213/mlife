import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, PerspectiveCamera, Scene } from 'three';
import { PlanarReflection } from './reflection.js';

function fixture(t, everyN = 2) {
  const reflection = new PlanarReflection();
  reflection.everyN = everyN;
  const camera = new PerspectiveCamera();
  camera.position.set(0, 2, 4);
  camera.updateMatrixWorld();
  const scene = new Scene();
  const renderer = {
    xr: { enabled: false },
    renders: 0,
    getRenderTarget() { return null; },
    setRenderTarget() {},
    render() { this.renders++; },
  };
  t.after(() => reflection.renderTarget.dispose());
  return { reflection, camera, scene, renderer };
}

test('a configured reflection renders on a skipped frame and then resumes caching', (t) => {
  const { reflection, camera, scene, renderer } = fixture(t);
  const update = () => reflection.update(renderer, scene, camera);

  assert.equal(update(), true);
  assert.equal(update(), true);
  assert.equal(renderer.renders, 2);

  reflection.configure(0.85, 0);
  assert.equal(update(), true, 'dirty reflection must bypass the frame cache');
  assert.equal(renderer.renders, 3);
  assert.equal(reflection._dirty, false, 'a successful render consumes the dirty flag');

  assert.equal(update(), true);
  assert.equal(renderer.renders, 4);
  assert.equal(update(), true, 'a clean reflection may still reuse its cached frame');
  assert.equal(renderer.renders, 4);
});

test('the reflection pass preserves a pending main-view shadow update', (t) => {
  const { reflection, camera, scene, renderer } = fixture(t);
  const excluded = new Group();
  scene.add(excluded);
  renderer.shadowMap = {
    autoUpdate: false,
    needsUpdate: true,
  };
  renderer.render = function () {
    this.renders++;
    this.shadowMap.needsUpdate = false;
  };

  assert.equal(reflection.update(renderer, scene, camera, [excluded]), true);
  assert.equal(renderer.shadowMap.needsUpdate, true,
    'the main composer must still bake shadows with reflection exclusions visible');
});

test('cached reflection frames still update the texture matrix as the camera moves', (t) => {
  const { reflection, camera, scene, renderer } = fixture(t, 3);
  reflection.update(renderer, scene, camera);
  const previous = reflection.textureMatrix.clone();
  const renders = renderer.renders;
  camera.position.x = 2;
  camera.updateMatrixWorld();

  assert.equal(reflection.update(renderer, scene, camera), true);
  assert.equal(renderer.renders, renders, 'the cached color target should still be reused');
  assert.equal(reflection.textureMatrix.equals(previous), false,
    'a skipped render must not leave the wet-ground sampling matrix behind');
});

test('the reflection pass refreshes a moved camera matrix before mirroring', (t) => {
  const { reflection, camera, scene, renderer } = fixture(t);
  camera.position.set(2, 2, 4);
  reflection.update(renderer, scene, camera);
  assert.ok(Math.abs(reflection.virtualCamera.position.x - 2) < 1e-6,
    'the mirrored camera used a stale world matrix');
});

test('a renderer failure restores exclusions and global render state', (t) => {
  const { reflection, camera, scene, renderer } = fixture(t);
  const excluded = new Group();
  scene.add(excluded);
  const previousTarget = {};
  renderer.getRenderTarget = () => previousTarget;
  renderer.xr.enabled = true;
  renderer.shadowMap = { needsUpdate: true };
  renderer.render = () => { throw new Error('renderer failed'); };

  assert.throws(() => reflection.update(renderer, scene, camera, [excluded]), /renderer failed/);
  assert.equal(excluded.visible, true);
  assert.equal(renderer.xr.enabled, true);
  assert.equal(renderer.shadowMap.needsUpdate, true);
  assert.notEqual(reflection._lastGood, true);
});

test('a failed dirty reflection remains dirty and retries on the next skipped frame', (t) => {
  const { reflection, camera, scene, renderer } = fixture(t, 3);
  const update = () => reflection.update(renderer, scene, camera);

  assert.equal(update(), true);
  assert.equal(update(), true);
  assert.equal(renderer.renders, 1);
  assert.equal(update(), true);
  assert.equal(renderer.renders, 2);

  reflection.configure(0.85, 0);
  camera.position.y = -2;
  camera.updateMatrixWorld();
  assert.equal(update(), false, 'a camera below the mirror plane cannot render');
  assert.equal(reflection._dirty, true, 'failed updates must not consume the dirty flag');
  assert.equal(renderer.renders, 2);

  camera.position.y = 2;
  camera.updateMatrixWorld();
  assert.equal(update(), true, 'the pending dirty update must retry between cadence frames');
  assert.equal(renderer.renders, 3);
  assert.equal(reflection._dirty, false);
});
