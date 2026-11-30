import {
  CanvasTexture, ImageLoader, LinearFilter, LinearMipmapLinearFilter,
  NoColorSpace, RepeatWrapping, SRGBColorSpace,
} from 'three';
import { assetUrl } from '../core/asset-url.js';
import { loadImageSet } from '../core/image-fallback.js';

const CELL = 1024;
export const REF_ATLAS = { cols: 3, rows: 3, cell: CELL };
const COLS = REF_ATLAS.cols;
const ROWS = REF_ATLAS.rows;
const FONT = '"Yu Gothic", "Meiryo", "Noto Sans CJK JP", sans-serif';

const PACKS = [
  {
    key: 'takoyaki', file: 'ref-bag1.webp', crop: [52, 28, 548, 790],
    brand: 'えびせん屋台村', name: 'たこせん', size: '55g',
    front: '#2f5f9a', back: '#e98aa8', ink: '#fff8e8', accent: '#f2d24a',
  },
  {
    key: 'noodle', file: 'ref-cup1.jpg', crop: [18, 8, 492, 974], backCrop: [514, 8, 492, 974],
    brand: 'icio', name: 'クリームラーメン', size: '88g',
    front: '#f2d7b5', back: '#e98aa8', ink: '#7a3a5a', accent: '#fff7e8',
  },
  {
    key: 'beef', file: 'ref-pack1.jpg', crop: [42, 38, 636, 372],
    brand: 'FOODIES', name: '炭烤牛肉', size: '120g',
    front: '#b51f2b', back: '#7f1018', ink: '#fff4df', accent: '#f2c24a',
  },
];

function canvas(size) {
  const element = document.createElement('canvas');
  element.width = size;
  element.height = size;
  return { element, context: element.getContext('2d') };
}

function text(context, value, x, y, size, color, weight = 600, align = 'left') {
  context.font = `${weight} ${size}px ${FONT}`;
  context.fillStyle = color;
  context.textAlign = align;
  context.textBaseline = 'alphabetic';
  context.fillText(value, x, y);
}

function barcode(context, x, y, width, height) {
  context.fillStyle = '#fffdf5';
  context.fillRect(x, y, width, height);
  context.fillStyle = '#2a211c';
  let cursor = x + 8;
  for (let i = 0; cursor < x + width - 8; i++) {
    const bar = 2 + ((i * 7 + 3) % 4);
    if (i % 3 !== 1) context.fillRect(cursor, y + 8, bar, height - 24);
    cursor += bar + 2 + (i % 2);
  }
}

function drawBack(context, pack) {
  context.fillStyle = pack.accent;
  context.fillRect(0, 0, CELL, CELL);
  context.fillStyle = pack.front;
  context.fillRect(0, 0, CELL, 210);
  text(context, pack.brand, CELL / 2, 126, 72, pack.ink, 900, 'center');
  text(context, pack.name, CELL / 2, 315, 76, pack.ink, 900, 'center');
  text(context, `${pack.size}・要冷蔵10℃以下`, CELL / 2, 372, 30, pack.ink, 700, 'center');
  context.strokeStyle = pack.ink;
  context.lineWidth = 3;
  context.strokeRect(70, 420, CELL - 140, 280);
  const lines = [
    '名称：加工食品',
    '原材料名：牛肉、植物油、食塩、香辛料',
    '調味料（アミノ酸等）、酸化防止剤',
    '内容量：表面下部に記載',
    '賞味期限：袋の下部に記載',
    'アレルゲン：小麦・乳成分・大豆',
  ];
  lines.forEach((line, index) => text(context, line, 96, 474 + index * 39, 25, pack.ink, 500));
  text(context, '栄養成分表示（100g当たり）', 78, 764, 30, pack.ink, 800);
  text(context, 'エネルギー 612 kcal   たんぱく質 18.2 g', 78, 812, 25, pack.ink, 500);
  text(context, '脂質 42.6 g   炭水化物 12.4 g   食塩相当量 1.8 g', 78, 854, 25, pack.ink, 500);
  barcode(context, 290, 890, 444, 94);
}

function drawSide(context, pack) {
  const gradient = context.createLinearGradient(0, 0, CELL, 0);
  gradient.addColorStop(0, pack.back);
  gradient.addColorStop(0.45, pack.front);
  gradient.addColorStop(1, pack.back);
  context.fillStyle = gradient;
  context.fillRect(0, 0, CELL, CELL);
  context.fillStyle = 'rgba(255,255,255,0.09)';
  for (let x = 30; x < CELL; x += 54) context.fillRect(x, 0, 8, CELL);
  context.save();
  context.translate(CELL / 2, CELL / 2);
  context.rotate(-Math.PI / 2);
  text(context, pack.brand, 0, 22, 54, pack.ink, 900, 'center');
  context.restore();
}

function extrudeCell(context, source, x, y) {
  const pad = 10;
  const inner = CELL - pad * 2;
  context.drawImage(source, x + pad, y + pad, 1, inner, x, y + pad, pad, inner);
  context.drawImage(source, x + CELL - pad - 1, y + pad, 1, inner, x + CELL - pad, y + pad, pad, inner);
  context.drawImage(source, x, y + pad, CELL, 1, x, y, CELL, pad);
  context.drawImage(source, x, y + CELL - pad - 1, CELL, 1, x, y + CELL - pad, CELL, pad);
}

function makeRoughness() {
  const { element, context } = canvas(256);
  const image = context.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const wrinkle = Math.sin(x * 0.11 + Math.sin(y * 0.07) * 2) * 7
        + Math.sin(y * 0.19 + x * 0.03) * 4;
      const value = Math.round(202 + wrinkle);
      const offset = (y * 256 + x) * 4;
      image.data[offset] = value;
      image.data[offset + 1] = value;
      image.data[offset + 2] = value;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(element);
  texture.colorSpace = NoColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(3, 3);
  texture.anisotropy = 8;
  return texture;
}

function fallbackPackImage(pack) {
  const element = document.createElement('canvas');
  element.width = 640;
  element.height = 1024;
  const context = element.getContext('2d');
  context.fillStyle = pack.front;
  context.fillRect(0, 0, element.width, element.height);
  context.fillStyle = pack.ink;
  context.textAlign = 'center';
  context.font = '700 54px sans-serif';
  context.fillText(pack.brand, element.width / 2, 220);
  context.font = '700 44px sans-serif';
  context.fillText(pack.name, element.width / 2, 310);
  return element;
}

export async function loadRefPrints() {
  const loader = new ImageLoader();
  const images = await loadImageSet(
    loader,
    PACKS.map((pack) => assetUrl(`assets/${pack.file}`)),
    (_file, index) => fallbackPackImage(PACKS[index]),
  );
  const atlas = document.createElement('canvas');
  atlas.width = COLS * CELL;
  atlas.height = ROWS * CELL;
  const atlasContext = atlas.getContext('2d');
  atlasContext.imageSmoothingEnabled = true;
  atlasContext.imageSmoothingQuality = 'high';

  PACKS.forEach((pack, index) => {
    const x = index * CELL;
    for (let row = 0; row < ROWS; row++) {
      const y = row * CELL;
      atlasContext.save();
      atlasContext.beginPath();
      atlasContext.rect(x, y, CELL, CELL);
      atlasContext.clip();
      if (row === 0) {
        atlasContext.drawImage(images[index], ...pack.crop, x, y, CELL, CELL);
      } else if (row === 1 && pack.backCrop) {
        atlasContext.drawImage(images[index], ...pack.backCrop, x, y, CELL, CELL);
      } else if (row === 1) {
        atlasContext.translate(x, y);
        drawBack(atlasContext, pack);
      } else {
        atlasContext.translate(x, y);
        drawSide(atlasContext, pack);
      }
      atlasContext.restore();
      extrudeCell(atlasContext, atlas, x, y);
    }
  });

  const map = new CanvasTexture(atlas);
  map.colorSpace = SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 16;
  return { map, roughnessMap: makeRoughness(), cols: COLS, rows: ROWS };
}
