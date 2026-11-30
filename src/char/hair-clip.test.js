import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Group, Vector3 } from 'three';

const hairClip = await import('./hair-clip.js').catch(() => null);

function fixture() {
  const scene = new Group();
  const bone = new Group();
  bone.name = 'J_Sec_Hair2_04';
  bone.position.set(0.074, 1.473, 0.045);
  scene.add(bone);
  return { vrm: { scene }, bone };
}

test('a small star clip attaches to the side hair bone and follows it', () => {
  assert.ok(hairClip, 'hair clip module is missing');
  const { vrm, bone } = fixture();
  const clip = hairClip.attachHairClip(vrm);
  assert.ok(clip);
  assert.equal(clip.parent, bone);
  assert.equal(clip.name, 'hairClipStar');
  vrm.scene.updateMatrixWorld(true);
  const size = new Box3().setFromObject(clip).getSize(new Vector3());
  assert.ok(size.x > 0.04 && size.x < 0.09, `clip width=${size.x}`);
  assert.ok(size.y > 0.04 && size.y < 0.09, `clip height=${size.y}`);
  const before = clip.getWorldPosition(new Vector3());
  bone.position.x += 0.2;
  vrm.scene.updateMatrixWorld(true);
  const after = clip.getWorldPosition(new Vector3());
  assert.ok(Math.abs(after.x - before.x - 0.2) < 1e-6, 'clip must inherit the hair spring motion');
});

test('the clip uses painted resin and a pearl-like center rather than flat cloth', () => {
  const { vrm } = fixture();
  const clip = hairClip.attachHairClip(vrm);
  const materials = [];
  clip.traverse((object) => { if (object.isMesh) materials.push(object.material); });
  assert.ok(materials.every((material) => material.isMeshPhysicalMaterial));
  assert.ok(materials.some((material) => material.clearcoat > 0.2));
  assert.ok(materials.some((material) => material.roughness < 0.35));
});

test('a missing side hair bone leaves the avatar unchanged', () => {
  const scene = new Group();
  assert.equal(hairClip.attachHairClip({ scene }), null);
  assert.equal(scene.children.length, 0);
});
