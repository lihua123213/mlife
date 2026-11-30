import {
  BufferGeometry, CircleGeometry, DoubleSide, Float32BufferAttribute,
  Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, RingGeometry, Vector3,
} from 'three';
import { buildSku, getSku } from '../world/products.js';

export function buildChipGeometry() {
  const positions = [], colors = [], indices = [];
  const segments = 18;
  const rings = [0, 0.34, 0.68, 1];
  const top = (ring, segment) => ring * (segments + 1) + segment;
  for (const radius of rings) {
    for (let segment = 0; segment <= segments; segment++) {
      const angle = segment / segments * Math.PI * 2;
      const wobble = 1 + 0.045 * Math.sin(angle * 5) + 0.025 * Math.cos(angle * 3);
      const x = Math.cos(angle) * 0.032 * radius * wobble;
      const z = Math.sin(angle) * 0.021 * radius * wobble;
      const curl = 0.0042 * (x / 0.032) ** 2 - 0.0018 * (z / 0.021) ** 2
        + 0.0007 * Math.sin(angle * 3) * radius ** 2;
      const y = 0.0011 + curl;
      const shade = 0.92 - radius * 0.12 + 0.05 * Math.sin(angle * 4);
      for (const thickness of [0, -0.0015]) {
        positions.push(x, y + thickness, z);
        colors.push(shade, shade * 0.68, shade * 0.20);
      }
    }
  }
  for (let ring = 0; ring < rings.length - 1; ring++) {
    for (let segment = 0; segment < segments; segment++) {
      const a = top(ring, segment), b = top(ring + 1, segment);
      const c = top(ring, segment + 1), d = top(ring + 1, segment + 1);
      indices.push(a, c, b, c, d, b);
      indices.push(a + 1, b + 1, c + 1, c + 1, b + 1, d + 1);
    }
  }
  for (let segment = 0; segment < segments; segment++) {
    const a = top(rings.length - 1, segment), b = top(rings.length - 1, segment + 1);
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  for (let ring = 0; ring < rings.length - 1; ring++) {
    const a = top(ring, 0), b = top(ring + 1, 0);
    const c = top(ring, segments), d = top(ring + 1, segments);
    indices.push(a, a + 1, b, b, a + 1, b + 1);
    indices.push(c, d, c + 1, d, d + 1, c + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function createSnackProp(skuIndex, materials, { open = false } = {}) {
  const sku = getSku(skuIndex);
  if (!sku) throw new Error(`Unknown snack SKU ${skuIndex}`);
  const prop = new Group();
  prop.name = `held-snack-${skuIndex}`;
  const bag = new Group();
  bag.name = 'snack-bag';
  for (const part of buildSku(sku)) {
    const mesh = new Mesh(part.geo, materials[part.bucket]);
    mesh.castShadow = true;
    bag.add(mesh);
  }
  prop.add(bag);

  const opening = new Group();
  opening.name = 'open-mouth';
  opening.position.y = sku.h * 0.965;
  const interior = new Mesh(
    new CircleGeometry(1, 24),
    new MeshStandardMaterial({ color: 0x241307, roughness: 1, side: DoubleSide }),
  );
  interior.rotation.x = -Math.PI / 2;
  interior.scale.set(sku.w * 0.38, sku.d * 0.34, 1);
  const rim = new Mesh(
    new RingGeometry(0.92, 1, 24),
    new MeshStandardMaterial({ color: 0xd6ad63, roughness: 0.88, side: DoubleSide }),
  );
  rim.rotation.x = -Math.PI / 2;
  rim.scale.copy(interior.scale);
  rim.position.y = 0.0007;
  opening.add(interior, rim);
  prop.add(opening);

  const chip = new Mesh(buildChipGeometry(), new MeshStandardMaterial({
    vertexColors: true, roughness: 0.82, metalness: 0, side: DoubleSide,
  }));
  chip.name = 'carried-chip';
  chip.position.set(sku.w * 0.12, sku.h * 0.94, sku.d * 0.12);
  chip.rotation.set(-0.3, 0.4, -0.18);
  chip.castShadow = true;
  prop.add(chip);

  function setOpen(value) {
    opening.visible = !!value;
    chip.visible = !!value;
    prop.userData.open = !!value;
  }
  prop.userData.bag = bag;
  prop.userData.height = sku.h;
  prop.userData.width = sku.w;
  prop.userData.depth = sku.d;
  prop.userData.opening = opening;
  prop.userData.chip = chip;
  prop.userData.setOpen = setOpen;
  prop.setOpen = setOpen;
  setOpen(open);
  return prop;
}

// The bag is modelled standing: its origin is the bottom seal and the body runs
// up to y = height. So a hold is defined by where the fist sits *up* that body,
// not by where the bag's origin lands. Measuring the palm along the hand→finger
// line — which the old code did — put the whole 238 mm of packaging above the
// wrist, so the forearm came out of the bottom of the bag like a handle.
//
// What clears the arm is an offset along the *palm normal*, the direction the
// fingers curl, which is local -Y on both hands as measured on the shipped rig.
// The bag then rests on the palm with its back face a centimetre or two in front
// of the wrist: the forearm stays outside the volume whatever the hand is aimed
// at, while the curled fingers cross in front of it. That is a grip, not a skewer.
const GRIP_FRACTION = 0.30;
// Wrist to the surface of the palm, along that normal.
const PALM_SURFACE = 0.030;
// The bag stands off the palm by more than its own half-depth, so the wrist is
// always clear of the volume even where the lean and the turn eat into it. The
// pillow of a real bag presses into the hand rather than the hand through it.
const PALM_STANDOFF = 0.014;
// Top tipped back toward her, so the mouth faces her eyes instead of the ceiling.
const BAG_LEAN = -0.12;
// And turned out of the palm, so the print faces the room rather than her ribs:
// a bag gripped flat against the chest hides everything that says which snack it is.
const BAG_OUTWARD = 0.60;
const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);

export function mountSnackProp(prop, hand, root) {
  root.updateWorldMatrix(true, true);
  const handRotation = hand.getWorldQuaternion(new Quaternion());
  const rootRotation = root.getWorldQuaternion(new Quaternion());
  const handPosition = hand.getWorldPosition(new Vector3());
  const palmNormal = new Vector3(0, -1, 0).applyQuaternion(handRotation);
  const up = new Vector3(0, 1, 0).applyQuaternion(rootRotation);
  const right = new Vector3(1, 0, 0).applyQuaternion(rootRotation);
  // Which hand this is, read off the way its own X lies against her body, so the
  // bag turns to the centre line on either side without the caller naming it.
  const side = Math.sign(new Vector3(1, 0, 0).applyQuaternion(handRotation).dot(right)) || 1;

  // The bag's label faces where her palm faces, flattened to horizontal. Tying the
  // package to the palm rather than to the body is what keeps the arm behind it:
  // whatever way the wrist turns, the offset below runs along the bag's own depth.
  const face = palmNormal.clone().addScaledVector(up, -palmNormal.dot(up));
  if (face.lengthSq() < 1e-4) face.set(0, 0, 1).applyQuaternion(rootRotation);
  face.normalize();
  const basis = new Matrix4().makeBasis(new Vector3().crossVectors(up, face), up, face);
  const bagRotation = new Quaternion().setFromRotationMatrix(basis)
    .multiply(new Quaternion().setFromAxisAngle(X_AXIS, BAG_LEAN)
      .multiply(new Quaternion().setFromAxisAngle(Y_AXIS, BAG_OUTWARD * side)));

  const center = handPosition.clone()
    .addScaledVector(palmNormal, PALM_SURFACE + PALM_STANDOFF)
    .addScaledVector(face, prop.userData.depth * 0.5)
    .addScaledVector(up, -prop.userData.height * GRIP_FRACTION);
  prop.position.copy(hand.worldToLocal(center));
  prop.quaternion.copy(handRotation.invert().multiply(bagRotation));
  hand.add(prop);
}

export function mountSnackChip(chip, hand, fingertip, root) {
  root.updateWorldMatrix(true, true);
  const handRotation = hand.getWorldQuaternion(new Quaternion());
  const rootRotation = root.getWorldQuaternion(new Quaternion());
  const direction = fingertip.getWorldPosition(new Vector3()).sub(hand.getWorldPosition(new Vector3()));
  if (direction.lengthSq() < 1e-8) direction.set(1, 0, 0);
  direction.normalize().multiplyScalar(0.05).applyQuaternion(handRotation.clone().invert());
  chip.position.copy(direction);
  chip.quaternion.copy(handRotation.invert().multiply(rootRotation));
  hand.add(chip);
}
