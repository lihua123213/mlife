import { CanvasTexture, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace } from 'three';
import { canvas, mulberry, normalFromField } from '../core/texutil.js';
import { makeWetSolid } from '../core/wet.js';

function texture(source, color = false) {
  const map = new CanvasTexture(source);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.anisotropy = 8;
  if (color) map.colorSpace = SRGBColorSpace;
  return map;
}

function woodMaps() {
  const size = 1024;
  const { c, ctx } = canvas(size);
  const { c: rc, ctx: rctx } = canvas(size);
  const image = ctx.createImageData(size, size);
  const rough = rctx.createImageData(size, size);
  const field = new Float32Array(size * size);
  const random = mulberry(77134);
  const knots = [[0.24, 0.18], [0.48, 0.46], [0.37, 0.74]];
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      const x = u / size;
      const y = v / size;
      const end = x > 0.75;
      let knot = 0;
      let heart = 0;
      for (const [cx, cy] of knots) {
        const dx = (x - cx) / 0.095;
        const dy = (y - cy) / 0.025;
        knot += Math.exp(-dx * dx * 0.7 - dy * dy * 0.55);
        heart += Math.exp(-dx * dx * 3 - dy * dy * 3.8);
      }
      const grainCoord = end
        ? Math.hypot((x - 0.855) * 3.6, (y - 0.36) * 0.68) * 76
        : y * 68 + Math.sin(x * 8.1 + y * 12) * 0.9 + Math.sin(x * 21 + y * 5) * 0.23 + knot * 3.8;
      const grain = Math.sin(grainCoord * Math.PI * 2);
      const fine = Math.sin(grainCoord * Math.PI * 6.1 + x * 21);
      const ridge = Math.pow(Math.max(0, grain), 10);
      const noise = random() - 0.5;
      const tide = 0.5 + 0.5 * Math.sin(x * 9 + y * 37 + knot * 2);
      const shade = grain * 10 + fine * 3 - ridge * 26 + noise * 7 - heart * 42 - tide * 12;
      const i = v * size + u;
      const p = i * 4;
      image.data[p] = 173 + shade;
      image.data[p + 1] = 126 + shade * 0.8;
      image.data[p + 2] = 79 + shade * 0.56;
      image.data[p + 3] = 255;
      field[i] = 0.48 + grain * 0.065 - ridge * 0.15 + noise * 0.06;
      const r = 166 + ridge * 32 + noise * 17;
      rough.data[p] = rough.data[p + 1] = rough.data[p + 2] = r;
      rough.data[p + 3] = 255;
    }
  }
  for (let drop = 0; drop < 180; drop++) {
    const cx = Math.floor(random() * size * 0.73);
    const cy = Math.floor(random() * size);
    const radius = 2 + random() * 5;
    for (let dy = -Math.ceil(radius); dy <= radius; dy++) {
      for (let dx = -Math.ceil(radius); dx <= radius; dx++) {
        const d = (dx * dx + dy * dy) / (radius * radius);
        if (d >= 1) continue;
        const xx = (cx + dx + size) % size;
        const yy = (cy + dy + size) % size;
        const index = yy * size + xx;
        const bead = (1 - d) ** 2;
        field[index] += bead * 0.19;
        const wetRoughness = 166 - bead * 76;
        rough.data[index * 4] = rough.data[index * 4 + 1] = rough.data[index * 4 + 2] = wetRoughness;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  rctx.putImageData(rough, 0, 0);
  for (let i = 0; i < 95; i++) {
    const x = random() * size * 0.73;
    const y = random() * size;
    ctx.strokeStyle = `rgba(55,39,24,${0.08 + random() * 0.14})`;
    ctx.lineWidth = 0.6 + random();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + 20, y + 1, x + 40, y - 1, x + 25 + random() * 110, y + random());
    ctx.stroke();
  }
  return { map: texture(c, true), normalMap: texture(normalFromField(size, field, 1.8)), roughnessMap: texture(rc) };
}

function paintMaps() {
  const size = 256;
  const { c, ctx } = canvas(size);
  const image = ctx.createImageData(size, size);
  const field = new Float32Array(size * size);
  const random = mulberry(9461);
  for (let i = 0; i < size * size; i++) {
    const n = random() - 0.5;
    image.data[i * 4] = 91 + n * 16;
    image.data[i * 4 + 1] = 119 + n * 16;
    image.data[i * 4 + 2] = 108 + n * 15;
    image.data[i * 4 + 3] = 255;
    field[i] = 0.5 + n * 0.065;
  }
  ctx.putImageData(image, 0, 0);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = i % 3 ? 'rgba(43,55,52,.48)' : 'rgba(121,91,65,.4)';
    ctx.fillRect(random() * size, random() * size, 0.6 + random() * 1.8, 1 + random() * 5);
  }
  return { map: texture(c, true), normalMap: texture(normalFromField(size, field, 0.7)) };
}

export function createSwingMaterials() {
  const wood = makeWetSolid({
    ...woodMaps(), color: 0xffffff, roughness: 0.93, metalness: 0,
    normalScale: 0.5, wetDark: 0.78, wetRough: 0.28, wetBias: 0.72,
    wetTint: 0xe1dad0, envIntensity: 0.85,
  });
  const paint = makeWetSolid({
    ...paintMaps(), color: 0xffffff, roughness: 0.64, metalness: 0.38,
    normalScale: 0.3, wetDark: 0.83, wetRough: 0.24, envIntensity: 1,
  });
  const metal = makeWetSolid({
    color: 0x9cabae, roughness: 0.34, metalness: 0.87,
    wetDark: 0.88, wetRough: 0.22, wetBias: 0.3, envIntensity: 1,
  });
  const rubber = new MeshStandardMaterial({ color: 0x20292b, roughness: 0.88, metalness: 0 });
  return { wood, paint, metal, rubber };
}
