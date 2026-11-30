import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import * as catModel from './cat-model.js';

const { CAT_VARIANTS, prepareCatModel } = catModel;

function glbJson(path) {
  const data = fs.readFileSync(path);
  const length = data.readUInt32LE(12);
  return JSON.parse(data.subarray(20, 20 + length).toString());
}

test('prepared cats fit the smaller cafe display proportions', () => {
  assert.equal(typeof prepareCatModel, 'function');
  const source = new Group();
  source.add(new Mesh(new BoxGeometry(1.69, 0.815, 0.302), new MeshStandardMaterial()));
  const { root } = prepareCatModel({ scene: source, animations: [] }, CAT_VARIANTS[0]);
  const size = new Box3().setFromObject(root).getSize(new Vector3());
  assert.ok(size.y < 0.60, `cat height=${size.y}`);
  assert.ok(size.x < 1.15, `cat length=${size.x}`);
  assert.ok(size.y / size.x >= 0.55, `cat torso is too flat: height/length=${size.y / size.x}`);
  assert.ok(size.z / size.x >= 0.20, `cat torso is too narrow: width/length=${size.z / size.x}`);
});

test('prepared source clips stay disabled so the standing bind pose is not replaced by a sit cycle', () => {
  const source = new Group();
  source.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
  const model = prepareCatModel({ scene: source, animations: [{ name: 'idle', duration: 1, tracks: [] }] }, CAT_VARIANTS[0]);
  const action = model.actions.get('idle');
  assert.equal(action.isRunning(), false);
  assert.equal(action.getEffectiveWeight(), 0);
});

test('four distinct realistic cat variants are installed with rigs and idle clips', () => {
  assert.equal(CAT_VARIANTS.length, 4);
  assert.equal(new Set(CAT_VARIANTS.map((variant) => variant.id)).size, 4);
  for (const variant of CAT_VARIANTS) {
    const path = new URL(`../../public/models/cats/${variant.id}.glb`, import.meta.url);
    const json = glbJson(path);
    const clips = new Set(json.animations?.map((clip) => clip.name));
    assert.ok(clips.has('idle'), `${variant.id} is missing its idle clip`);
    assert.ok(json.nodes?.some((node) => node.name === 'GLTF_created_0'));
    assert.ok(json.skins?.length > 0, `${variant.id} is not rigged`);
    assert.ok(json.materials?.length >= 3, `${variant.id} lost its PBR materials`);
  }
});
