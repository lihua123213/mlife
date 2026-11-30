import {
  ExtrudeGeometry, Group, Mesh, MeshPhysicalMaterial, Quaternion, Shape, SphereGeometry, Vector3,
} from 'three';

function starGeometry(radius, depth) {
  const shape = new Shape();
  for (let point = 0; point < 10; point++) {
    const angle = Math.PI / 2 + point * Math.PI / 5;
    const length = point % 2 === 0 ? radius : radius * 0.46;
    const x = Math.cos(angle) * length;
    const y = Math.sin(angle) * length;
    if (point === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    bevelEnabled: true,
    bevelThickness: 0.0015,
    bevelSize: 0.0015,
    bevelSegments: 2,
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

function addMesh(group, geometry, material, name, z = 0) {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.position.z = z;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
}

export function attachHairClip(vrm) {
  const bone = vrm?.scene?.getObjectByName('J_Sec_Hair2_04');
  if (!bone) return null;
  vrm.scene.updateMatrixWorld(true);
  const clip = new Group();
  clip.name = 'hairClipStar';
  const worldPosition = bone.getWorldPosition(new Vector3()).add(new Vector3(0.022, 0.008, 0.028));
  clip.position.copy(bone.worldToLocal(worldPosition));
  const facing = new Quaternion().setFromUnitVectors(
    new Vector3(0, 0, 1),
    new Vector3(0.55, 0.05, 0.83).normalize(),
  );
  clip.quaternion.copy(bone.getWorldQuaternion(new Quaternion()).invert().multiply(facing));
  addMesh(clip, starGeometry(0.037, 0.004), new MeshPhysicalMaterial({
    color: 0x3a241d, roughness: 0.32, metalness: 0.02, clearcoat: 0.5, clearcoatRoughness: 0.2,
  }), 'hairClipBacking', -0.002);
  addMesh(clip, starGeometry(0.032, 0.005), new MeshPhysicalMaterial({
    color: 0xe89a8d, roughness: 0.28, metalness: 0.01, clearcoat: 0.45, clearcoatRoughness: 0.18,
  }), 'hairClipStarFace', 0.003);
  addMesh(clip, new SphereGeometry(0.0085, 16, 12), new MeshPhysicalMaterial({
    color: 0xffd79a, roughness: 0.2, metalness: 0.12, clearcoat: 0.6, clearcoatRoughness: 0.12,
  }), 'hairClipPearl', 0.009);
  bone.add(clip);
  return clip;
}
