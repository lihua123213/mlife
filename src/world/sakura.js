import {
  Box3, BufferGeometry, CatmullRomCurve3, Color, CubicBezierCurve3, DataTexture,
  DoubleSide, DynamicDrawUsage, Float32BufferAttribute, Group, InstancedMesh,
  LinearMipmapLinearFilter, Matrix4, Mesh, MeshStandardMaterial, Quaternion,
  RepeatWrapping, Sphere, SRGBColorSpace, Vector3,
} from 'three';
import { mergeGeometries } from '../core/geo.js';
import { mulberry } from '../core/texutil.js';
import { makeWetSolid } from '../core/wet.js';

const TAU = Math.PI * 2;
const UP = new Vector3(0, 1, 0);
const WHITE = new Color(0xffffff);
const PETAL_LENGTH = 0.04;
const MAX_FALLING = 8;
let textures;

function texture(data, size, color = false, repeat = false) {
  const result = new DataTexture(data, size, size);
  if (color) result.colorSpace = SRGBColorSpace;
  if (repeat) result.wrapS = result.wrapT = RepeatWrapping;
  result.generateMipmaps = true;
  result.minFilter = LinearMipmapLinearFilter;
  result.anisotropy = 4;
  result.needsUpdate = true;
  return result;
}

// Raw texels also support offline assets and construction without a DOM.
function makeTextures() {
  if (textures) return textures;
  const size = 512;
  const rnd = mulberry(0x5a4b28);
  const field = new Float32Array(size * size);
  const scars = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(albedo.length);
  const rough = new Uint8Array(albedo.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size * TAU;
      const v = y / size * TAU;
      field[y * size + x] = 0.48 + 0.06 * Math.sin(u * 17 + 0.6 * Math.sin(v * 3))
        + 0.035 * Math.sin(u * 39 + Math.sin(v * 2)) + (rnd() - 0.5) * 0.045;
    }
  }
  for (let i = 0; i < 350; i++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const width = 2 + rnd() * 17;
    const height = 0.6 + rnd() * 1.5;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -Math.ceil(width); dx <= width; dx++) {
        const d = (dx / width) ** 2 + (dy / height) ** 2;
        if (d > 1) continue;
        const x = (Math.floor(cx + dx) + size) % size;
        const y = (Math.floor(cy + dy) + size) % size;
        const at = y * size + x;
        const amount = Math.sqrt(1 - d);
        scars[at] = Math.max(scars[at], amount);
        field[at] -= amount * 0.17;
      }
    }
  }
  const at = (x, y) => field[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      const p = index * 4;
      const grain = (field[index] - 0.45) * 58;
      const lenticel = scars[index] * 58;
      albedo[p] = 91 + grain + lenticel;
      albedo[p + 1] = 69 + grain * 0.8 + lenticel * 0.86;
      albedo[p + 2] = 61 + grain * 0.72 + lenticel * 0.65;
      albedo[p + 3] = 255;
      const nx = (at(x - 1, y) - at(x + 1, y)) * 3.8;
      const ny = (at(x, y - 1) - at(x, y + 1)) * 3.8;
      const length = Math.hypot(nx, ny, 1);
      normal[p] = (nx / length * 0.5 + 0.5) * 255;
      normal[p + 1] = (ny / length * 0.5 + 0.5) * 255;
      normal[p + 2] = (1 / length * 0.5 + 0.5) * 255;
      normal[p + 3] = 255;
      rough[p] = rough[p + 1] = rough[p + 2] = 162 + field[index] * 62 - scars[index] * 20;
      rough[p + 3] = 255;
    }
  }

  // Left: pink petal with longitudinal veins. Right: radial stamens / pollen.
  // Silhouettes are geometry, not alpha-blended cards or circular billboard blobs.
  const blossom = new Uint8Array(albedo.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const v = y / (size - 1);
      const p = (y * size + x) * 4;
      let r, g, b;
      if (u < 0.75) {
        const across = (u / 0.72 - 0.5) * 2;
        const fade = Math.min(1, v * 1.05 + Math.abs(across) * 0.12);
        const vein = Math.pow(Math.max(0, Math.cos(Math.atan2(across, v + 0.22) * 25 + v * 0.8)), 22);
        const grain = (rnd() - 0.5) * 5;
        r = 249 + fade * 5 - vein * 6 + grain;
        g = 90 + fade * 94 - vein * 10 + grain;
        b = 161 + fade * 80 - vein * 8 + grain;
      } else {
        const dx = (u - 0.875) / 0.115;
        const dy = (v - 0.4) / 0.37;
        const radius = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        const filament = Math.pow(Math.max(0, Math.cos(angle * 17)), 34);
        const pollen = filament * Math.exp(-(((radius - 0.72) / 0.13) ** 2));
        const gold = Math.min(1, filament * 0.62 + pollen);
        r = 181 + gold * 65;
        g = 47 + gold * 157;
        b = 89 + gold * 62;
        if (u > 0.967 && v > 0.92) { r = 255; g = 255; b = 255; }
      }
      blossom[p] = r;
      blossom[p + 1] = g;
      blossom[p + 2] = b;
      blossom[p + 3] = 255;
    }
  }
  textures = {
    bark: texture(albedo, size, true, true),
    normal: texture(normal, size, false, true),
    rough: texture(rough, size, false, true),
    blossom: texture(blossom, size, true),
  };
  return textures;
}

function geometry(positions, indices, uvs, colors) {
  const result = new BufferGeometry();
  result.setAttribute('position', new Float32BufferAttribute(positions, 3));
  result.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  result.setAttribute('color', new Float32BufferAttribute(colors, 3));
  result.setIndex(indices);
  result.computeVertexNormals();
  return result;
}

function petalGeometry() {
  const rows = [
    [0, 0, 0],
    [-0.17, 0.035, 0.15], [0, 0.009, 0.16], [0.17, 0.035, 0.15],
    [-0.31, 0.075, 0.34], [0, 0.028, 0.36], [0.31, 0.075, 0.34],
    [-0.42, 0.135, 0.55], [0, 0.065, 0.58], [0.42, 0.135, 0.55],
    [-0.46, 0.205, 0.75], [0, 0.12, 0.76], [0.46, 0.205, 0.75],
    [-0.37, 0.27, 0.90], [0, 0.21, 0.86], [0.37, 0.27, 0.90],
    [-0.20, 0.30, 0.985], [0, 0.265, 0.925], [0.20, 0.30, 0.985],
  ];
  const pos = [], uv = [], colors = [];
  for (const [x, y, z] of rows) {
    pos.push(x * PETAL_LENGTH, y * PETAL_LENGTH, z * PETAL_LENGTH);
    uv.push((x / 0.95 + 0.5) * 0.72, z);
    colors.push(1, 1, 1);
  }
  const indices = [0, 1, 2, 0, 2, 3];
  for (let row = 0; row < (rows.length - 1) / 3 - 1; row++) {
    for (let column = 0; column < 2; column++) {
      const a = 1 + row * 3 + column;
      indices.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
    }
  }
  return geometry(pos, indices, uv, colors);
}

function blossomGeometry(petal) {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const part = petal.clone();
    part.translate(0, 0, 0.0025);
    part.rotateY(i * TAU / 5);
    parts.push(part);
  }
  const pos = [0, 0.0065, 0], uv = [0.875, 0.4], colors = [1, 1, 1], indices = [];
  for (let i = 0; i < 10; i++) {
    const a = i * TAU / 10;
    pos.push(Math.sin(a) * 0.0045, 0.001, Math.cos(a) * 0.0045);
    uv.push(0.875 + Math.sin(a) * 0.113, 0.4 + Math.cos(a) * 0.365);
    colors.push(1, 1, 1);
    indices.push(0, i + 1, (i + 1) % 10 + 1);
  }
  // A real tapered pedicel/calyx reaches the supporting twig, not a floating disc.
  for (let i = 0; i < 5; i++) {
    const a = i * TAU / 5;
    const b = (i + 1) * TAU / 5;
    const offset = pos.length / 3;
    pos.push(0, -0.022, 0, Math.sin(a) * 0.003, 0, Math.cos(a) * 0.003,
      Math.sin(b) * 0.003, 0, Math.cos(b) * 0.003);
    uv.push(0.998, 0.998, 0.998, 0.998, 0.998, 0.998);
    colors.push(0.15, 0.068, 0.037, 0.23, 0.105, 0.068, 0.23, 0.105, 0.068);
    indices.push(offset, offset + 1, offset + 2);
  }
  const gold = new Color(0xf5d57b);
  const filament = new Color(0xffe8bd);
  for (let stamen = 0; stamen < 5; stamen++) {
    const angle = stamen * TAU / 5 + 0.3;
    const sx = Math.sin(angle) * 0.0031;
    const sz = Math.cos(angle) * 0.0031;
    const tip = new Vector3(sx * 1.35, 0.012 + stamen % 3 * 0.001, sz * 1.35);
    for (let side = 0; side < 3; side++) {
      const a = side * TAU / 3;
      const b = (side + 1) * TAU / 3;
      const start = pos.length / 3;
      pos.push(sx + Math.sin(a) * 0.0004, 0.004, sz + Math.cos(a) * 0.0004,
        sx + Math.sin(b) * 0.0004, 0.004, sz + Math.cos(b) * 0.0004, tip.x, tip.y, tip.z);
      for (let v = 0; v < 3; v++) { uv.push(0.998, 0.998); colors.push(filament.r, filament.g, filament.b); }
      indices.push(start, start + 1, start + 2);
    }
    const start = pos.length / 3;
    for (const [dx, dy, dz] of [[1, 0.6, 1], [-1, 0.6, -1], [-1, -0.6, 1], [1, -0.6, -1]]) {
      pos.push(tip.x + dx * 0.0011, tip.y + dy * 0.0011, tip.z + dz * 0.0011);
      uv.push(0.998, 0.998);
      colors.push(gold.r, gold.g, gold.b);
    }
    indices.push(start, start + 1, start + 2, start, start + 3, start + 1,
      start, start + 2, start + 3, start + 1, start + 3, start + 2);
  }
  parts.push(geometry(pos, indices, uv, colors));
  const result = mergeGeometries(parts, false);
  parts.forEach((part) => part.dispose());
  return result;
}

function bezier(a, b, bend = 0.15) {
  const delta = b.clone().sub(a);
  const c1 = a.clone().addScaledVector(delta, 0.33);
  const c2 = a.clone().addScaledVector(delta, 0.72);
  c1.y += bend;
  c2.x += bend * 0.28;
  c2.z -= bend * 0.34;
  return new CubicBezierCurve3(a.clone(), c1, c2, b.clone());
}

function shapeTree() {
  const rnd = mulberry(0x7ab423);
  const trunk = new CatmullRomCurve3([
    new Vector3(0, 0, 0), new Vector3(0.1, 0.7, 0.03),
    new Vector3(-0.13, 1.65, 0.1), new Vector3(-0.2, 2.8, 0.04),
    new Vector3(0.09, 3.7, -0.18), new Vector3(0.25, 4.9, -0.05),
    new Vector3(0.13, 5.8, 0.1),
  ]);
  const trunkParts = [{ curve: trunk, start: 0.31, end: 0.016, steps: 112, radial: 64, flare: true }];
  for (let i = 0; i < 8; i++) {
    const angle = i * TAU / 8 + rnd() * 0.22;
    const end = new Vector3(Math.cos(angle) * (0.63 + rnd() * 0.35), 0.003, Math.sin(angle) * (0.66 + rnd() * 0.3));
    const root = bezier(new Vector3(Math.cos(angle) * 0.15, 0.18, Math.sin(angle) * 0.15), end, -0.06);
    trunkParts.push({ curve: root, start: 0.105 + rnd() * 0.025, end: 0.008, steps: 16, radial: 12 });
  }
  const sectors = [];
  const angles = [0.22, 1.47, 2.76, 3.96, 5.24];
  const heights = [4.65, 5.1, 4.9, 5.55, 5.85];
  for (let s = 0; s < 5; s++) {
    const angle = angles[s];
    const anchor = trunk.getPoint(0.34 + s * 0.075);
    const reach = [1.95, 1.8, 2.0, 1.9, 1.7][s];
    const tip = new Vector3(Math.cos(angle) * reach, heights[s], Math.sin(angle) * reach);
    const main = bezier(anchor, tip, 0.32);
    const branches = [{ curve: main, start: 0.135 - s * 0.012, end: 0.011, steps: 22, radial: 11 }];
    const shoots = [];
    for (let j = 0; j < 22; j++) {
      const t = 0.20 + (j + rnd() * 0.35) / 22 * 0.78;
      const start = main.getPoint(t);
      const azimuth = angle + (j % 2 ? 1 : -1) * (0.42 + rnd() * 1.1);
      const length = 0.75 + rnd() * 0.65;
      const end = start.clone().add(new Vector3(Math.cos(azimuth) * length,
        0.25 + rnd() * 0.85, Math.sin(azimuth) * length));
      const secondary = bezier(start, end, 0.17 + rnd() * 0.1);
      branches.push({ curve: secondary, start: 0.027 * (1 - t * 0.3), end: 0.0035, steps: 10, radial: 6 });
      for (let k = 0; k < 6; k++) {
        const base = secondary.getPoint(0.24 + k / 5 * 0.73);
        const yaw = azimuth + (k % 2 ? 1 : -1) * (0.55 + rnd() * 0.75);
        const span = 0.24 + rnd() * 0.3;
        const rise = k >= 4 ? -0.06 + rnd() * 0.16 : 0.1 + rnd() * 0.32;
        const top = base.clone().add(new Vector3(Math.cos(yaw) * span, rise, Math.sin(yaw) * span));
        const twig = bezier(base, top, 0.075);
        branches.push({ curve: twig, start: 0.0052, end: 0.0009, steps: 4, radial: 4 });
        for (let n = 0; n < 18; n++) {
          shoots.push({ curve: twig, t: 0.10 + Math.floor(n / 3) * 0.16 + rnd() * 0.08 });
        }
      }
    }
    sectors.push({ anchor, branches, shoots });
  }
  const paths = [...trunkParts, ...sectors.flatMap((sector) => sector.branches)];
  const bounds = new Box3();
  for (const path of paths) {
    for (let j = 0; j <= 24; j++) bounds.expandByPoint(path.curve.getPoint(j / 24));
  }
  const scale = new Vector3(5.6 / (bounds.max.x - bounds.min.x), 6.9 / bounds.max.y,
    5.0 / (bounds.max.z - bounds.min.z));
  for (const { curve } of paths) {
    const points = curve.isCatmullRomCurve3 ? curve.points : [curve.v0, curve.v1, curve.v2, curve.v3];
    points.forEach((point) => point.multiply(scale));
    curve.updateArcLengths();
  }
  sectors.forEach((sector) => sector.anchor.multiply(scale));
  return { trunkParts, sectors };
}

// Curved, tapering tubes with a slightly fluted cross-section, rather than a stack
// of cylinders. Radius is continuous; child roots penetrate their parent wood.
function branchGeometry({ curve, start, end, steps, radial, flare = false }, origin) {
  const frames = curve.computeFrenetFrames(steps, false);
  const pos = [], uv = [], colors = [], indices = [];
  const length = curve.getLength();
  const tint = new Color(start > 0.04 ? 0xffffff : 0xd2aaa4);
  const knots = flare ? [[0.17, 2.4], [0.34, 4.7], [0.51, 0.8]] : [];
  const wraps = flare ? Math.max(1, Math.round(TAU * start / 1.35)) : TAU * start / 1.35;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const centre = curve.getPointAt(t).sub(origin);
    const radius = (end + (start - end) * (1 - t) ** 1.22) * (flare ? 1 + 0.28 * Math.exp(-t * 30) : 1);
    for (let j = 0; j <= radial; j++) {
      const angle = j * TAU / radial;
      let flute = 1 + Math.sin(angle * 5 + t * 4) * (flare ? 0.075 : 0.025);
      if (flare) {
        flute += Math.sin(angle * 11 + t * 38 + Math.sin(angle * 3) * 0.7) * 0.016
          + Math.sin(angle * 23 - t * 57) * 0.007;
        for (const [height, azimuth] of knots) {
          const delta = Math.atan2(Math.sin(angle - azimuth), Math.cos(angle - azimuth));
          const d = Math.hypot(delta / 0.32, (t - height) / 0.032);
          flute += 0.17 * Math.exp(-((d - 0.85) ** 2) * 9) - 0.095 * Math.exp(-d * d * 7);
        }
      }
      const point = centre.clone()
        .addScaledVector(frames.normals[i], Math.cos(angle) * radius * flute)
        .addScaledVector(frames.binormals[i], Math.sin(angle) * radius * flute);
      pos.push(point.x, point.y, point.z);
      uv.push(j / radial * wraps, t * length / 1.35);
      colors.push(tint.r, tint.g, tint.b);
      if (i < steps && j < radial) {
        const a = i * (radial + 1) + j;
        const b = a + radial + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  // Close branch tips; child intersections hide their root caps inside the parent.
  for (let j = 1; j < radial - 1; j++) {
    const tip = steps * (radial + 1);
    indices.push(tip, tip + j, tip + j + 1);
  }
  const result = geometry(pos, indices, uv, colors);
  const normals = result.attributes.normal;
  const average = new Vector3();
  const other = new Vector3();
  for (let i = 0; i <= steps; i++) {
    const a = i * (radial + 1);
    const b = a + radial;
    average.fromBufferAttribute(normals, a).add(other.fromBufferAttribute(normals, b)).normalize();
    normals.setXYZ(a, average.x, average.y, average.z);
    normals.setXYZ(b, average.x, average.y, average.z);
  }
  return result;
}

function woodMesh(paths, origin, material, name) {
  const parts = paths.map((path) => branchGeometry(path, origin));
  const merged = mergeGeometries(parts, false);
  parts.forEach((part) => part.dispose());
  const mesh = new Mesh(merged, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function flowerMaterial(map, uniforms) {
  const mat = new MeshStandardMaterial({
    map, color: 0xffffff, vertexColors: true, roughness: 0.68, metalness: 0,
    side: DoubleSide, envMapIntensity: 0.85,
  });
  // Tiny per-blossom flutter is entirely GPU-side. Both positions and normals
  // rotate; supporting branches use a much slower CPU-side sway.
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      uniform float uSakuraTime;
      uniform float uSakuraWind;
      mat3 sakuraFlutter() {
        float phase = instanceMatrix[3].x * 9.7 + instanceMatrix[3].z * 7.1;
        float a = sin(uSakuraTime * 1.15 + phase) * 0.065 * uSakuraWind;
        float s = sin(a), c = cos(a);
        return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
      }
    `).replace('#include <beginnormal_vertex>', `
      #include <beginnormal_vertex>
      objectNormal = sakuraFlutter() * objectNormal;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      transformed = sakuraFlutter() * transformed;
    `);
  };
  mat.customProgramCacheKey = () => 'sakura-cupped-blossom-v1';
  return mat;
}

/** A metre-scale flowering cherry; all geometry and petal motion are tree-local. */
export function createSakura({ x = -11, z = -4.2, y = 0.1, height = 8.5, barkSet } = {}) {
  const group = new Group();
  group.name = 'sakura';
  group.position.set(x, y, z);
  group.scale.setScalar(height / 7);
  const maps = makeTextures();
  if (barkSet?.fallback) barkSet = null;
  const bark = makeWetSolid({
    map: barkSet?.diffuse ?? maps.bark, normalMap: barkSet?.normal ?? maps.normal,
    armMap: barkSet?.arm, roughnessMap: barkSet?.arm ?? maps.rough,
    vertexColors: true, color: 0xffffff, roughness: 0.96, metalness: 0,
    normalScale: 1.05, wetDark: 0.8, wetRough: 0.58, wetBias: 0.75,
    wetTint: 0xe3dce0, envIntensity: 0.42,
  });
  const uniforms = { uSakuraTime: { value: 0 }, uSakuraWind: { value: 0.22 } };
  const bloomMaterial = flowerMaterial(maps.blossom, uniforms);
  const looseMaterial = new MeshStandardMaterial({
    map: maps.blossom, vertexColors: true, color: 0xf1bad2, roughness: 0.64,
    metalness: 0, side: DoubleSide, envMapIntensity: 0.75,
  });
  const petal = petalGeometry();
  const bloom = blossomGeometry(petal);
  const layout = shapeTree();
  group.add(woodMesh(layout.trunkParts, new Vector3(), bark, 'sakura-trunk'));
  const rnd = mulberry(0x34c9d1);
  const orient = new Quaternion();
  const spin = new Quaternion();
  const scale = new Vector3();
  const matrix = new Matrix4();
  const tints = [0xfff4f7, 0xffe4ef, 0xffeaf3, 0xffe0eb, 0xfff0f5].map((hex) => new Color(hex));
  const limbs = [];
  const sources = [];
  for (const sector of layout.sectors) {
    const limb = new Group();
    limb.name = 'sakura-limb';
    limb.position.copy(sector.anchor);
    limb.add(woodMesh(sector.branches, sector.anchor, bark, 'sakura-branches'));
    const blossoms = new InstancedMesh(bloom, bloomMaterial, sector.shoots.length);
    blossoms.name = 'sakura-blossoms';
    blossoms.receiveShadow = true;
    for (let i = 0; i < sector.shoots.length; i++) {
      const shoot = sector.shoots[i];
      const direction = new Vector3((rnd() - 0.5) * 1.8,
        rnd() < 0.15 ? -0.3 : 0.18 + rnd() * 1.1, (rnd() - 0.5) * 1.8).normalize();
      const size = 0.78 + rnd() * 0.37;
      const point = shoot.curve.getPoint(shoot.t).addScaledVector(direction, 0.022 * size);
      sources.push(point.clone());
      orient.setFromUnitVectors(UP, direction);
      spin.setFromAxisAngle(UP, rnd() * TAU);
      orient.multiply(spin);
      scale.setScalar(size);
      matrix.compose(point.sub(sector.anchor), orient, scale);
      blossoms.setMatrixAt(i, matrix);
      const tint = tints[Math.floor(rnd() * tints.length)].clone().lerp(WHITE, rnd() * 0.12);
      blossoms.setColorAt(i, tint);
    }
    blossoms.instanceMatrix.needsUpdate = true;
    blossoms.instanceColor.needsUpdate = true;
    blossoms.computeBoundingSphere();
    // Reserve the sub-millimetre shader flutter beyond the static instance bounds.
    blossoms.boundingSphere.radius += 0.012;
    limb.add(blossoms);
    limbs.push(limb);
    group.add(limb);
  }

  const litter = new InstancedMesh(petal, looseMaterial, 112);
  litter.name = 'sakura-ground-petals';
  litter.receiveShadow = true;
  for (let i = 0; i < litter.count; i++) {
    const angle = rnd() * TAU;
    const radius = 0.48 + Math.sqrt(rnd()) * 1.98;
    const position = new Vector3(Math.cos(angle) * radius, 0.008 + rnd() * 0.003, Math.sin(angle) * radius);
    orient.setFromAxisAngle(UP, rnd() * TAU);
    scale.set(0.72 + rnd() * 0.35, 0.2, 0.72 + rnd() * 0.35);
    matrix.compose(position, orient, scale);
    litter.setMatrixAt(i, matrix);
    litter.setColorAt(i, tints[i % tints.length]);
  }
  litter.instanceMatrix.needsUpdate = true;
  litter.instanceColor.needsUpdate = true;
  group.add(litter);

  const falling = new InstancedMesh(petal, looseMaterial, MAX_FALLING);
  falling.name = 'sakura-falling-petals';
  falling.instanceMatrix.setUsage(DynamicDrawUsage);
  falling.count = 0;
  falling.boundingSphere = new Sphere(new Vector3(0, 3.5, 0), 5);
  falling.boundingBox = new Box3(new Vector3(-3, 0, -3), new Vector3(3, 7.1, 3));
  group.add(falling);
  const randomMotion = mulberry(0x4ca57);
  const particles = [];
  let clock = 0;
  let nextPetal = 1.4;
  const position = new Vector3();
  const axis = new Vector3(0.7, 0.25, 0.3).normalize();
  const landing = 0.009;

  function update(dt, time, wind = 0.22) {
    const strength = Number.isFinite(wind) ? Math.max(0, Math.min(1, wind)) : 0.22;
    const elapsed = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
    clock += elapsed;
    const now = Number.isFinite(time) ? time : clock;
    uniforms.uSakuraTime.value = now;
    uniforms.uSakuraWind.value = strength;
    for (let i = 0; i < limbs.length; i++) {
      const phase = i * 1.73;
      limbs[i].rotation.z = (Math.sin(now * 0.52 + phase) + 0.24 * Math.sin(now * 1.11 + phase)) * 0.006 * strength;
      limbs[i].rotation.x = Math.sin(now * 0.41 + phase + 0.8) * 0.0035 * strength;
    }
    // Keep a quiet cadence independent of frame rate. Large dt is capped so a
    // background-tab resume cannot release accumulated minutes of blossom snow.
    while (clock >= nextPetal) {
      if (particles.length < MAX_FALLING) {
        const origin = sources[Math.floor(randomMotion() * sources.length)].clone();
        const speed = 0.44 + randomMotion() * 0.2;
        particles.push({
          origin, born: nextPetal, speed, duration: (origin.y - landing) / speed,
          phase: randomMotion() * TAU, yaw: randomMotion() * TAU,
          size: 0.75 + randomMotion() * 0.3, wind: strength,
        });
      }
      nextPetal += 3.2 + randomMotion() * 2.7;
    }
    let active = 0;
    for (let i = particles.length - 1; i >= 0; i--) {
      const particle = particles[i];
      const age = clock - particle.born;
      if (age > particle.duration + 3.5) { particles.splice(i, 1); continue; }
    }
    for (const particle of particles) {
      const age = clock - particle.born;
      const fallTime = Math.min(age, particle.duration);
      const landed = age >= particle.duration;
      const flutter = Math.sin(fallTime * 1.6 + particle.phase) - Math.sin(particle.phase);
      const settle = Math.min(1, fallTime * 0.7);
      position.copy(particle.origin);
      position.x += (flutter * 0.105 + Math.tanh(fallTime * 0.18) * particle.wind * 0.32) * settle;
      position.z += (Math.cos(fallTime * 1.25 + particle.phase) - Math.cos(particle.phase)) * 0.1 * settle;
      const distance = Math.hypot(position.x, position.z);
      if (distance > 2.87) { position.x *= 2.87 / distance; position.z *= 2.87 / distance; }
      position.y = Math.max(landing, particle.origin.y - particle.speed * fallTime);
      orient.setFromAxisAngle(UP, particle.yaw);
      // Flatten gradually during the final 25 cm rather than flipping on impact.
      const lift = Math.min(1, (position.y - landing) / 0.25);
      spin.setFromAxisAngle(axis, Math.sin(fallTime * 2.2 + particle.phase) * 0.9 * lift);
      orient.multiply(spin);
      scale.set(particle.size, landed ? 0.2 : 0.2 + lift * 0.8, particle.size);
      matrix.compose(position, orient, scale);
      falling.setMatrixAt(active++, matrix);
    }
    falling.count = active;
    falling.instanceMatrix.needsUpdate = true;
  }
  return { group, update };
}
