import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Euler, Group, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { SKUS } from '../world/products.js';
import { buildChipGeometry, createSnackProp, mountSnackChip, mountSnackProp } from './snack-prop.js';

const materials = () => ({
  label: new MeshBasicMaterial(), snack: new MeshBasicMaterial(), skin: new MeshBasicMaterial(),
  cap: new MeshBasicMaterial(), metal: new MeshBasicMaterial(), film: new MeshBasicMaterial(),
});

test('held potato packaging uses the catalogue bag geometry and supplied print material', () => {
  const mats = materials();
  const prop = createSnackProp(139, mats);
  const sku = SKUS[139];
  const meshes = [];
  prop.traverse(object => { if (object.isMesh) meshes.push(object); });
  const film = meshes.find(mesh => mesh.material === mats.film);
  assert.ok(film, 'the detailed potato bag must reuse the printed film bucket');
  assert.ok(film.geometry.attributes.position.count > 3000);
  const size = new Box3().setFromObject(prop.userData.bag).getSize(new Vector3());
  assert.ok(size.x > sku.w * 0.9 && size.x <= sku.w * 1.05);
  assert.ok(size.y > sku.h * 0.9 && size.y <= sku.h * 1.05);
  assert.ok(size.z > sku.d * 0.9 && size.z <= sku.d * 1.05);
});

test('opening the held bag reveals its mouth and chip while sealing hides both', () => {
  const prop = createSnackProp(139, materials(), { open: true });
  assert.equal(prop.userData.opening.visible, true);
  assert.equal(prop.userData.chip.visible, true);
  prop.setOpen(false);
  assert.equal(prop.userData.opening.visible, false);
  assert.equal(prop.userData.chip.visible, false);
  prop.setOpen(true);
  assert.equal(prop.userData.opening.visible, true);
  assert.equal(prop.userData.chip.visible, true);
});

test('the carried chip is finite, palm-sized and gently curved rather than a flat polygon', () => {
  const geometry = buildChipGeometry();
  const p = geometry.attributes.position;
  assert.ok(p.count > 80);
  for (let i = 0; i < p.count; i++) {
    assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)));
  }
  const size = new Box3().setFromBufferAttribute(p).getSize(new Vector3());
  assert.ok(size.x > 0.04 && size.x < 0.075, `chip width ${size.x}`);
  assert.ok(size.z > 0.025 && size.z < 0.055, `chip depth ${size.z}`);
  assert.ok(size.y > 0.0015 && size.y < 0.012, `chip curvature ${size.y}`);
  geometry.dispose();
});

test('the bag is gripped in the fist rather than skewered on the arm', () => {
  const root = new Group();
  root.rotation.y = 0.7;
  const arm = new Group();
  arm.position.set(-0.25, 1.2, 0.1);
  arm.quaternion.setFromEuler(new Euler(0.4, 0, -1.1));
  const hand = new Group();
  hand.position.set(-0.22, -0.05, 0);
  arm.add(hand);
  const fingertip = new Group();
  fingertip.position.set(0.08, 0, 0);
  hand.add(fingertip);
  root.add(arm);
  const prop = createSnackProp(139, materials());
  mountSnackProp(prop, hand, root);
  root.updateMatrixWorld(true);
  assert.equal(prop.parent, hand);

  // Measured in the bag's own frame, where the package occupies x ±w/2, y 0..h and
  // z ±d/2, and the label faces +z. A world-space box would grow with the hold's own
  // yaw and lean, which is not what is being checked here.
  const sku = SKUS[139];
  const world = (out) => hand.getWorldPosition(out);
  const toBag = (point) => prop.worldToLocal(point);
  const wrist = toBag(world(new Vector3()));
  // The pad of the palm: measured across it, not along the fingers, because the pad
  // is the surface a held package rests against. PALM_DEPTH is how far that pad sits
  // out from the wrist bone on a real hand.
  const PALM_DEPTH = 0.030;
  const palmNormal = new Vector3(0, -1, 0).applyQuaternion(hand.getWorldQuaternion(new Quaternion()));
  const palm = toBag(world(new Vector3()).addScaledVector(palmNormal, PALM_DEPTH));

  // The whole point of the redo: the bag volume used to swallow the wrist, so the
  // arm came up through the packaging like a handle. The wrist belongs behind the
  // back face, and the pad of the palm is what meets it.
  assert.ok(wrist.z < -sku.d * 0.5,
    `the wrist must clear the back of the bag, z ${wrist.z.toFixed(3)} of -${(sku.d * 0.5).toFixed(3)} m`);
  assert.ok(Math.abs(palm.z + sku.d * 0.5) < 0.02,
    `the palm must be against the bag, offset ${(palm.z + sku.d * 0.5).toFixed(3)} m`);
  assert.ok(Math.abs(wrist.x) < sku.w * 0.5, `the arm must not stand off to one side, x ${wrist.x.toFixed(3)} m`);

  // A one-hand hold grips the lower third, so the mouth stays clear above the fist.
  const grip = palm.y / sku.h;
  assert.ok(grip > 0.02 && grip < 0.55, `the fist sits ${grip.toFixed(2)} of the way up the bag`);
  assert.ok(wrist.y < sku.h * 0.6,
    `she holds the bag low enough that it rises above the fist, wrist y ${wrist.y.toFixed(3)} m`);

  const up = new Vector3(0, 1, 0).applyQuaternion(prop.getWorldQuaternion(new Quaternion()));
  const expectedUp = new Vector3(0, 1, 0).applyQuaternion(root.quaternion);
  assert.ok(up.angleTo(expectedUp) < 0.35, `bag started tilted ${up.angleTo(expectedUp)} rad`);

  const before = prop.getWorldPosition(new Vector3()).clone();
  arm.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.35));
  root.updateMatrixWorld(true);
  const moved = prop.getWorldPosition(new Vector3());
  assert.ok(moved.distanceTo(before) > 0.04, 'the prop must be bone-driven rather than left at its pickup point');
});

test('the extracted chip rides between the free-hand fingers with a readable top face', () => {
  const root = new Group();
  root.rotation.y = -0.4;
  const hand = new Group();
  hand.position.set(0.3, 1.3, 0.2);
  hand.quaternion.setFromEuler(new Euler(0.2, 0.3, -1.2));
  const fingertip = new Group();
  fingertip.position.set(0.07, 0.01, 0);
  hand.add(fingertip);
  root.add(hand);
  const material = new MeshBasicMaterial();
  const chip = new Mesh(buildChipGeometry(), material);
  mountSnackChip(chip, hand, fingertip, root);
  root.updateMatrixWorld(true);
  assert.equal(chip.parent, hand);
  const chipPosition = chip.getWorldPosition(new Vector3());
  const fingerPosition = fingertip.getWorldPosition(new Vector3());
  assert.ok(chipPosition.distanceTo(fingerPosition) < 0.025, 'the chip must sit at the fingertips, not remain in the bag');
  const normal = new Vector3(0, 1, 0).applyQuaternion(chip.getWorldQuaternion(new Quaternion()));
  const up = new Vector3(0, 1, 0).applyQuaternion(root.quaternion);
  assert.ok(normal.angleTo(up) < 0.25, 'the curved top must remain visible while the hand turns');
  const before = chipPosition.clone();
  hand.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.3));
  root.updateMatrixWorld(true);
  assert.ok(chip.getWorldPosition(new Vector3()).distanceTo(before) > 0.008);
  chip.geometry.dispose();
  material.dispose();
});
