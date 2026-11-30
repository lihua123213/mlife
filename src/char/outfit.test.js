import test from 'node:test';
import assert from 'node:assert/strict';
import { DataTexture, Group, Mesh, MeshStandardMaterial, RGBAFormat, ShaderMaterial, SphereGeometry } from 'three';
import { applyOutfit, recolorTexture } from './outfit.js';

function fixture() {
  const scene = new Group();
  const makeMesh = (name, materialName) => {
    const material = new MeshStandardMaterial({ name: materialName });
    const outline = new MeshStandardMaterial({ name: `${materialName} (Outline)` });
    const mesh = new Mesh(new SphereGeometry(0.1), [material, outline]);
    mesh.name = name;
    scene.add(mesh);
    return { mesh, material, outline };
  };
  const top = makeMesh('Body_4', 'Tops_01_CLOTH');
  const bottoms = makeMesh('Body_2', 'Bottoms_01_CLOTH');
  const shoes = makeMesh('Body_3', 'Shoes_01_CLOTH');
  shoes.material.vertexColors = true;
  const hair = makeMesh('Hair', 'Hair_00_HAIR');
  const skin = makeMesh('Body', 'Body_00_SKIN');
  return { vrm: { scene }, top, bottoms, shoes, hair, skin };
}

test('the original clothing meshes and materials stay in place', () => {
  const { vrm, top, bottoms, shoes } = fixture();
  const topMaterial = top.mesh.material;
  const bottomMaterial = bottoms.mesh.material;
  const shoeMaterial = shoes.mesh.material;
  applyOutfit(vrm);
  assert.equal(top.mesh.visible, true);
  assert.equal(bottoms.mesh.visible, true);
  assert.equal(top.mesh.material, topMaterial);
  assert.equal(bottoms.mesh.material, bottomMaterial);
  assert.equal(shoes.mesh.material, shoeMaterial);
  assert.equal(vrm.scene.children.length, 5, 'no replacement clothing geometry may be added');
});

test('original clothes become off-white, hair black and shoes black leather', () => {
  const { vrm, top, bottoms, shoes, hair, skin } = fixture();
  const skinColor = skin.material.color.getHex();
  applyOutfit(vrm);
  assert.equal(top.material.color.getHexString(), 'f3ede3');
  assert.equal(bottoms.material.color.getHexString(), 'f3ede3');
  assert.equal(hair.material.color.getHexString(), '0c0c10');
  assert.equal(shoes.material.color.getHexString(), '0a0a0c');
  assert.equal(skin.material.color.getHex(), skinColor);
});

test('shoe leather uses fine grain and a smooth clear-coated PBR response', () => {
  const { vrm, shoes } = fixture();
  applyOutfit(vrm);
  assert.ok(shoes.material.roughness >= 0.3 && shoes.material.roughness <= 0.4);
  assert.ok(shoes.material.metalness >= 0.01 && shoes.material.metalness <= 0.08);
  assert.ok(shoes.material.envMapIntensity <= 1);
  assert.ok(shoes.material.bumpMap, 'shoe leather needs a grain bump map');
  assert.ok(shoes.material.bumpScale > 0 && shoes.material.bumpScale < 0.02);
  assert.equal(shoes.material.sheen, 0);
  assert.equal(shoes.material.vertexColors, false, 'old blue shoe vertex colors must not survive');
  assert.equal(shoes.outline.color.getHexString(), '050507');
});

test('VRM shoe shader materials are replaced by real black leather PBR materials', () => {
  const { vrm, shoes } = fixture();
  const original = new ShaderMaterial({ name: 'Shoes_01_CLOTH' });
  const outline = new ShaderMaterial({ name: 'Shoes_01_CLOTH (Outline)' });
  shoes.mesh.material = [original, outline];
  applyOutfit(vrm);
  const [leather, edge] = shoes.mesh.material;
  assert.equal(leather.isMeshPhysicalMaterial, true);
  assert.equal(leather.color.getHexString(), '0a0a0c');
  assert.equal(leather.roughness, 0.34);
  assert.ok(leather.bumpMap);
  assert.equal(edge.isMeshBasicMaterial, true);
  assert.equal(edge.color.getHexString(), '050507');
});

test('clothing textures are recolored while preserving alpha and fold shading', () => {
  const texture = new DataTexture(new Uint8Array([
    255, 255, 255, 255,
    0, 0, 0, 96,
    128, 128, 128, 180,
    255, 255, 255, 0,
  ]), 4, 1, RGBAFormat);
  texture.needsUpdate = true;
  recolorTexture(texture, 0xf3ede3);
  const data = texture.image.data;
  assert.deepEqual([...data.slice(0, 4)], [243, 237, 227, 255]);
  assert.deepEqual([...data.slice(4, 8)], [190, 185, 177, 96]);
  assert.deepEqual([...data.slice(8, 12)], [216, 211, 202, 180]);
  assert.deepEqual([...data.slice(12, 16)], [243, 237, 227, 0]);
});
