import { BackSide, DataTexture, MeshBasicMaterial, MeshPhysicalMaterial, RGBAFormat, RepeatWrapping } from 'three';

const CLOTH = 0xf3ede3;
const HAIR = 0x0c0c10;
const LEATHER = 0x0a0a0c;

function recolorPixels(data, hex) {
  const red = (hex >> 16) & 255;
  const green = (hex >> 8) & 255;
  const blue = hex & 255;
  for (let i = 0; i < data.length; i += 4) {
    const luminance = (data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722) / 255;
    const shade = 0.78 + luminance * 0.22;
    data[i] = Math.round(red * shade);
    data[i + 1] = Math.round(green * shade);
    data[i + 2] = Math.round(blue * shade);
  }
}

export function recolorTexture(texture, hex) {
  if (!texture?.image) return;
  const image = texture.image;
  if (image.data) {
    recolorPixels(image.data, hex);
    texture.needsUpdate = true;
    return;
  }
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  recolorPixels(pixels.data, hex);
  context.putImageData(pixels, 0, 0);
  texture.image = canvas;
  texture.needsUpdate = true;
}

function leatherGrain() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 4;
      const pore = x % 7 === 0 && y % 5 === 0 ? 46 : 0;
      const value = 142 + ((x * 17 + y * 31 + (x * y) % 19) % 38) - pore;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(5, 5);
  texture.needsUpdate = true;
  return texture;
}

export function applyOutfit(vrm) {
  const materials = new Set();
  vrm.scene.traverse((object) => {
    if (!object.isMesh) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material) materials.add(material);
    }
  });
  const leatherTexture = leatherGrain();
  const replacements = new Map();
  for (const material of materials) {
    const name = material.name || '';
    const shoes = name.startsWith('Shoes_');
    if (name.includes('(Outline)')) {
      if (shoes && material.isShaderMaterial) {
        replacements.set(material, new MeshBasicMaterial({
          name, color: 0x050507, side: BackSide,
          transparent: material.transparent, opacity: material.opacity,
        }));
      } else if (shoes) {
        material.color.setHex(0x050507);
        material.needsUpdate = true;
      }
      continue;
    }
    if (shoes) {
      let leather = material;
      if (material.isShaderMaterial) {
        leather = new MeshPhysicalMaterial({
          name, color: LEATHER, roughness: 0.34, metalness: 0.03, envMapIntensity: 0.85,
          bumpMap: leatherTexture, bumpScale: 0.006, clearcoat: 0.18, clearcoatRoughness: 0.28,
          side: material.side, transparent: material.transparent, opacity: material.opacity,
          alphaTest: material.alphaTest, depthWrite: material.depthWrite,
        });
        replacements.set(material, leather);
      }
      leather.color.setHex(LEATHER);
      leather.map = null;
      leather.vertexColors = false;
      leather.roughnessMap = null;
      leather.roughness = 0.34;
      leather.metalness = 0.03;
      leather.envMapIntensity = 0.85;
      leather.bumpMap = leatherTexture;
      leather.bumpScale = 0.006;
      leather.sheen = 0;
      if ('clearcoat' in leather) {
        leather.clearcoat = 0.18;
        leather.clearcoatRoughness = 0.28;
      }
      leather.needsUpdate = true;
      continue;
    }
    const cloth = name.startsWith('Tops_') || name.startsWith('Bottoms_');
    const hair = name.includes('HAIR');
    if (!cloth && !hair) continue;
    const color = cloth ? CLOTH : HAIR;
    if (material.map) {
      recolorTexture(material.map, color);
      material.color.setHex(0xffffff);
    } else {
      material.color.setHex(color);
    }
    material.needsUpdate = true;
  }
  if (replacements.size) {
    vrm.scene.traverse((object) => {
      if (!object.isMesh) return;
      object.material = Array.isArray(object.material)
        ? object.material.map((material) => replacements.get(material) || material)
        : replacements.get(object.material) || object.material;
    });
  }
}
