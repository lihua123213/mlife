import { BufferGeometry, Color, Float32BufferAttribute } from 'three';

const TAU = Math.PI * 2;

export function buildChipBag({ w, h, d, _i, g = ['#ffe000'] }) {
  const flavour = _i >= 209 ? _i - 199 : _i - 139;
  const frontCell = flavour < 10 ? flavour : flavour + 2;
  const phase = flavour * 0.73;
  const sealColor = new Color(g[0]);
  const positions = [], uvs = [], colors = [], indices = [];
  const vertex = (x, y, z, u, v, cell) => {
    const index = positions.length / 3;
    positions.push(x, y, z);
    if (cell === 11) colors.push(sealColor.r, sealColor.g, sealColor.b);
    else colors.push(1, 1, 1);
    uvs.push((cell % 4 + (12 + u * 1000) / 1024) / 4,
      (3 - Math.floor(cell / 4) + (12 + v * 1000) / 1024) / 4);
    return index;
  };
  const grid = (nx, ny, sample, reverse = false) => {
    const base = positions.length / 3;
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) sample(i / nx, j / ny, i, j);
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = base + j * (nx + 1) + i;
        const b = a + nx + 1;
        if (reverse) indices.push(a, b, a + 1, a + 1, b, b + 1);
        else indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    return base;
  };
  const surface = (u, t, sign) => {
    const belly = Math.sin(Math.PI * t);
    const edge = Math.max(0, 1 - u * u);
    const shoulder = Math.exp(-(((t - 0.09) / 0.13) ** 2)) + Math.exp(-(((t - 0.91) / 0.13) ** 2));
    const folds = (Math.sin(u * 23 + t * 17 + phase) * 0.0014
      + Math.sin(u * 47 - t * 23 + phase) * 0.0006) * shoulder * belly * edge
      + Math.sin(t * 39 + u * 11 + phase) * 0.0009 * Math.abs(u) ** 3 * belly * edge;
    const depth = 0.00042 + d * 0.49 * belly ** 0.48 * edge ** 0.52 + folds;
    return [u * w * 0.5 * (1 - 0.055 * belly + 0.008 * Math.sin(t * TAU + phase) * belly),
      h * (0.045 + t * 0.91),
      sign * depth + Math.sin(t * Math.PI) * Math.sin(u * 3 + phase) * d * 0.014];
  };
  const sides = [];
  for (const sign of [1, -1]) {
    const cell = sign > 0 ? frontCell : 10;
    const start = grid(32, 28, (u, t) => {
      const point = surface(u * 2 - 1, t, sign);
      vertex(...point, sign > 0 ? u : 1 - u, t, cell);
    }, sign < 0);
    sides.push(start);
  }
  for (let row = 0; row < 28; row++) {
    for (const edge of [0, 32]) {
      const a = sides[0] + row * 33 + edge;
      const b = sides[1] + row * 33 + edge;
      if (edge === 0) indices.push(a, a + 33, b, b, a + 33, b + 33);
      else indices.push(a, b, a + 33, b, b + 33, a + 33);
    }
  }
  for (const top of [false, true]) {
    const starts = [];
    for (const sign of [1, -1]) {
      const base = grid(64, 3, (u, v, i) => {
        const tooth = i % 2 ? 0.00085 : 0;
        const distance = tooth * (1 - v) + h * 0.045 * v;
        const y = top ? h - distance : distance;
        const pleat = (Math.cos(i * Math.PI) * 0.00014 + Math.sin(u * 26 + phase) * 0.0001) * (1 - v);
        vertex((u - 0.5) * w, y, sign * (0.00042 + pleat), u, top ? v : 1 - v, 11);
      }, top ? sign > 0 : sign < 0);
      starts.push(base);
    }
    for (let i = 0; i < 64; i++) {
      const a = starts[0] + i;
      const b = starts[1] + i;
      if (top) indices.push(a, a + 1, b, a + 1, b + 1, b);
      else indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
    for (const edge of [0, 64]) {
      for (let row = 0; row < 3; row++) {
        const a = starts[0] + row * 65 + edge;
        const b = starts[1] + row * 65 + edge;
        const reverse = top ? edge === 0 : edge === 64;
        if (reverse) indices.push(a, b, a + 65, b, b + 65, a + 65);
        else indices.push(a, a + 65, b, b, a + 65, b + 65);
      }
    }
  }
  grid(4, 28, (u, t) => {
    const x = w * (u - 0.5) * 0.065;
    const point = surface(x / (w * 0.5), t, -1);
    point[2] -= 0.00028 + Math.sin(u * Math.PI) * 0.0013 * Math.sin(t * Math.PI);
    vertex(...point, u, t, 11);
  }, true);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
