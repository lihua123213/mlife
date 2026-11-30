import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, SphereGeometry } from 'three';
import { collectSceneCullables, isInsideCatCafe, setSceneCulling } from './scene-culling.js';

function object(name) {
  const mesh = new Mesh(new SphereGeometry(0.1), undefined);
  mesh.name = name;
  return mesh;
}

test('only heavy scene content is registered for cat cafe culling', () => {
  const root = new Group();
  const merch = object('merch-snack');
  const shell = object('storeShell');
  const prop = object('streetProp');
  root.add(merch, shell, prop);
  const cullables = collectSceneCullables({ store: root, props: new Group() });
  assert.deepEqual(cullables.merchandise, [merch]);
  assert.deepEqual(cullables.merchandise.includes(shell), false);
});

test('entering the cafe hides merchandise and street props and leaving restores them', () => {
  const merch = object('merch-snack');
  const props = new Group();
  const cullables = { merchandise: [merch], props: [props], visibility: new Map([[merch, true], [props, true]]) };
  assert.equal(isInsideCatCafe({ x: 34, z: -12 }), true);
  assert.equal(isInsideCatCafe({ x: 24.5, z: -12 }), false);
  setSceneCulling(cullables, true);
  assert.equal(merch.visible, false);
  assert.equal(props.visible, false);
  setSceneCulling(cullables, false);
  assert.equal(merch.visible, true);
  assert.equal(props.visible, true);

  merch.visible = false;
  cullables.visibility.set(merch, false);
  setSceneCulling(cullables, true);
  setSceneCulling(cullables, false);
  assert.equal(merch.visible, false, 'culling must preserve originally hidden objects');
});
