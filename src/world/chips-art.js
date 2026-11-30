import { CanvasTexture, ImageLoader, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, SRGBColorSpace } from 'three';
import { assetUrl } from '../core/asset-url.js';
import { loadImageSet } from '../core/image-fallback.js';

const CELL = 1024;
const IVORY = '#fff5d1';
const INK = '#573311';
const FONT = '"Yu Gothic", "Meiryo", sans-serif';
// Explicit atlas slots leave the shared back (10), seal (11), and spare cells intact.
const FLAVORS = {
  0: {
    name: 'うましお', weight: '75g', source: 'base', color: '#ffe000', ink: '#64380e',
    header: 'classic', plate: '#d82d1c', accent: '#fff5d1', accentInk: '#64380e',
    english: 'SEA SALT / LIGHT & CRISP', badge: 'CLASSIC', note: '塩の旨み、すっきり。',
  },
  1: {
    name: '濃バター', weight: '72g', source: 'base', color: '#efb83b', ink: '#61330f',
    header: 'dark', plate: '#60321d', accent: '#fff1bb', accentInk: '#61330f',
    english: 'RICH BUTTER / GOLDEN POTATO', badge: 'RICH', note: 'バターの豊かなコク',
  },
  2: {
    name: 'のりしお', weight: '70g', source: 'greenBlue', panel: 0, color: '#078747', ink: '#fffbed',
    header: 'classic', plate: '#c92927', accent: '#fff0be', accentInk: '#164c30',
    english: 'SEAWEED / SEA SALT', badge: 'SEAWEED', note: '青のりの香りと塩の旨み',
  },
  3: {
    name: '焦がし醤油', weight: '72g', source: 'chiliBbq', panel: 1, color: '#763b24', ink: '#fff5d9',
    header: 'dark', plate: '#31211c', accent: '#f6c266', accentInk: '#542d16',
    english: 'ROASTED SOY / SAVORY POTATO', badge: 'ROASTED', note: '香ばしい醤油の風味',
  },
  4: {
    name: 'コンソメ', weight: '75g', source: 'chiliBbq', panel: 1, color: '#e77319', ink: '#492514',
    header: 'classic', plate: '#b32c1e', accent: '#fff1cf', accentInk: '#63321c',
    english: 'CONSOMME / ONION & SPICE', badge: 'UMAMI', note: '野菜とお肉の旨み',
  },
  5: {
    name: '旨辛チリ', weight: '68g', source: 'chiliBbq', panel: 0, color: '#cb2027', ink: '#fffbed',
    header: 'dark', plate: '#302422', accent: '#ffe59c', accentInk: '#7c211b',
    english: 'RED CHILI / BOLD & SPICY', badge: 'HOT', note: '唐辛子のあとひく辛さ',
  },
  6: {
    name: 'とろけるチーズ', weight: '66g', source: 'purpleCheddar', panel: 1, color: '#f5aa28', ink: '#63370d',
    header: 'classic', plate: '#b83b21', accent: '#fff0ca', accentInk: '#63370d',
    english: 'CHEDDAR / RICH & MELTY', badge: 'CHEESY', note: 'まろやかチーズのコク',
  },
  7: {
    name: '紅いも', weight: '70g', source: 'purpleCheddar', panel: 0, color: '#91329b', ink: '#fff7ea',
    header: 'dark', plate: '#38213e', accent: '#f2cfe8', accentInk: '#592754',
    english: 'PURPLE POTATO / MELLOW & CRISP', badge: 'PURPLE', note: '紅いものやさしい甘み',
  },
  8: {
    name: 'わさび', weight: '60g', source: 'greenBlue', panel: 0, color: '#a8ce40', ink: '#253d14',
    header: 'dark', plate: '#17472e', accent: '#fff5d1', accentInk: '#253d14',
    english: 'WASABI / FRESH GREEN HEAT', badge: 'WASABI', note: 'わさびの爽やかな辛さ',
  },
  9: {
    name: '大盛塩', weight: '140g', source: 'base', color: '#f8ce28', ink: '#62380e',
    header: 'classic', plate: '#ce2c1d', accent: '#283f70', accentInk: '#fff5d1',
    english: 'SEA SALT / BIG SIZE 140g', badge: 'BIG PACK', note: 'たっぷり楽しむ塩の旨み',
  },
  12: {
    name: 'スモークBBQ', weight: '75g', source: 'chiliBbq', panel: 1, color: '#c95816', ink: '#fffbed',
    header: 'dark', plate: '#292722', accent: '#ffcb66', accentInk: '#512713',
    english: 'SMOKY BBQ / ONION & BLACK PEPPER', badge: 'SMOKY', note: 'スモーク香る、香ばしい旨み',
  },
  13: {
    name: 'サワークリーム', weight: '70g', source: 'greenBlue', panel: 1, color: '#0b5ed5', ink: '#fffbed',
    header: 'dark', plate: '#142f69', accent: '#d8f0c9', accentInk: '#193d33',
    english: 'SOUR CREAM / ONION & CHIVES', badge: 'CREAMY', note: 'サワークリームとオニオンのコク',
  },
};

function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Chips print requires a Canvas 2D context.');
  return { canvas, context };
}

function text(context, value, x, y, size, color = INK, weight = 600, align = 'left') {
  context.font = `${weight} ${size}px ${FONT}`;
  context.fillStyle = color;
  context.textAlign = align;
  context.textBaseline = 'alphabetic';
  context.fillText(value, x, y);
}

function line(context, x1, y1, x2, y2, color = INK, width = 2) {
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function drawFront(context, image, flavor) {
  // Each paired source has two 768 x 1024 panels. Crop before printing, never
  // squeeze both flavors into one cell. UVs restore the square to pouch aspect.
  const sourceWidth = flavor.source === 'base' ? image.width : image.width / 2;
  context.drawImage(image, (flavor.panel || 0) * sourceWidth, 0, sourceWidth, image.height, 0, 0, CELL, CELL);

  // Flat inks stay in the empty header/footer; the ingredient photo is untouched.
  context.fillStyle = flavor.color;
  context.fillRect(0, 0, CELL, 424);
  context.beginPath();
  context.moveTo(0, 908);
  context.quadraticCurveTo(512, 890, CELL, 904);
  context.lineTo(CELL, CELL);
  context.lineTo(0, CELL);
  context.closePath();
  context.fill();

  // A full-width contrasting swoosh reads as packaging, not a tiny flavor label.
  context.fillStyle = flavor.accent;
  context.beginPath();
  context.moveTo(0, 246);
  context.quadraticCurveTo(490, 111, CELL, 119);
  context.lineTo(CELL, 185);
  context.quadraticCurveTo(493, 157, 0, 392);
  context.closePath();
  context.fill();
  text(context, 'じゃがいものおいしさ、そのまま。', 70, 86, 26, flavor.ink, 700);
  line(context, 70, 106, 745, 106, flavor.accent, 2);

  context.fillStyle = flavor.accent;
  context.fillRect(789, 43, 169, 65);
  text(context, 'THIN CRISP', 873, 67, 16, flavor.accentInk, 700, 'center');
  text(context, flavor.badge, 873, 94, 21, flavor.accentInk, 900, 'center');

  context.beginPath();
  if (flavor.header === 'classic') {
    context.moveTo(123, 146);
    context.bezierCurveTo(326, 113, 677, 114, 888, 141);
    context.bezierCurveTo(906, 184, 904, 263, 875, 313);
    context.bezierCurveTo(646, 328, 371, 325, 143, 314);
    context.bezierCurveTo(117, 277, 103, 191, 123, 146);
  } else {
    context.moveTo(126, 127);
    context.lineTo(903, 137);
    context.lineTo(881, 319);
    context.lineTo(109, 308);
  }
  context.closePath();
  context.fillStyle = flavor.plate;
  context.fill();
  context.strokeStyle = flavor.accent;
  context.lineWidth = 4;
  context.lineJoin = 'round';
  context.stroke();

  // Solid high-contrast vector type, with no blur or shadow over the food.
  text(context, 'ポテト', 512, 216, 96, '#fff9e8', 900, 'center');
  text(context, 'チップス', 512, 305, 100, '#fff9e8', 900, 'center');

  context.fillStyle = flavor.accent;
  context.beginPath();
  context.moveTo(154, 341);
  context.lineTo(861, 330);
  context.lineTo(876, 391);
  context.lineTo(169, 402);
  context.closePath();
  context.fill();
  text(context, flavor.name, 512, 383, 50, flavor.accentInk, 900, 'center');
  text(context, flavor.english, 512, 419, 20, flavor.ink, 700, 'center');

  text(context, '薄切り・サクッと軽い', 512, 928, 26, flavor.ink, 800, 'center');
  text(context, flavor.note, 512, 959, 22, flavor.ink, 600, 'center');
  text(context, `NET ${flavor.weight}`, 937, 989, 26, flavor.ink, 800, 'right');
  text(context, '写真はイメージです。', 70, 989, 17, flavor.ink, 500);
}

function drawRecycling(context, x, y, label, square) {
  context.save();
  context.translate(x, y);
  context.strokeStyle = INK;
  context.fillStyle = INK;
  context.lineWidth = 4;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  const count = square ? 4 : 3;
  for (let side = 0; side < count; side += 1) {
    context.save();
    context.rotate((side * Math.PI * 2) / count);
    context.beginPath();
    if (square) {
      context.moveTo(-25, -34);
      context.lineTo(30, -34);
      context.lineTo(30, -16);
      context.stroke();
      context.beginPath();
      context.moveTo(23, -21);
      context.lineTo(30, -10);
      context.lineTo(37, -21);
    } else {
      context.moveTo(-24, -18);
      context.lineTo(-2, -45);
      context.lineTo(22, -7);
      context.stroke();
      context.beginPath();
      context.moveTo(11, -10);
      context.lineTo(26, 0);
      context.lineTo(27, -18);
    }
    context.closePath();
    context.fill();
    context.restore();
  }
  text(context, label, 0, 8, square ? 22 : 17, INK, 800, 'center');
  context.restore();
}

function drawBarcode(context) {
  const digits = '2000000000015';
  const left = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const alternate = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
  const parity = 'LLGGLG';
  let bars = '101';
  for (let index = 0; index < 6; index += 1) {
    bars += (parity[index] === 'L' ? left : alternate)[Number(digits[index + 1])];
  }
  bars += '01010';
  for (let index = 7; index < 13; index += 1) {
    bars += left[Number(digits[index])].replace(/[01]/g, (bit) => bit === '0' ? '1' : '0');
  }
  bars += '101';

  context.fillStyle = '#fffdf0';
  context.fillRect(494, 785, 468, 165);
  context.fillStyle = '#302616';
  for (let index = 0; index < bars.length; index += 1) {
    if (bars[index] === '0') continue;
    const guard = index < 3 || (index >= 45 && index < 50) || index >= 92;
    context.fillRect(542 + index * 4, 804, 4, guard ? 105 : 94);
  }
  context.font = '500 26px monospace';
  context.textAlign = 'center';
  context.fillText(digits[0], 519, 935);
  for (let index = 0; index < 6; index += 1) {
    context.fillText(digits[index + 1], 554 + (index + 0.5) * 28, 935);
    context.fillText(digits[index + 7], 742 + (index + 0.5) * 28, 935);
  }
}

function drawBack(context) {
  context.fillStyle = IVORY;
  context.fillRect(0, 0, CELL, CELL);
  // Keep x=471..553 unprinted for the centered rear seam, between both columns.
  text(context, 'ポテトチップス', 260, 110, 43, INK, 900, 'center');
  text(context, 'じゃがいものおいしさを、', 260, 153, 24, INK, 600, 'center');
  text(context, '薄く、軽やかに。', 260, 187, 24, INK, 600, 'center');

  context.fillStyle = '#fff2bd';
  context.fillRect(574, 80, 388, 464);
  context.strokeStyle = '#aa771b';
  context.lineWidth = 2;
  context.strokeRect(575, 81, 386, 462);
  text(context, '商品情報', 594, 121, 28, INK, 800);
  line(context, 594, 138, 942, 138, '#bb923e', 2);
  const details = [
    '名称：スナック菓子',
    '原材料名：じゃがいも（国産）、',
    '植物油、食塩、砂糖、香辛料／',
    '調味料（アミノ酸等）',
    '内容量：表面下部に記載',
    '賞味期限：袋の下部に記載',
    'アレルゲン（共通設備）：',
    '小麦・乳成分・大豆',
    '※原材料・アレルゲンは',
    'フレーバーにより異なります。',
  ];
  details.forEach((value, index) => text(context, value, 594, 177 + index * 36, 22, INK, 500));

  context.fillStyle = '#fff6d6';
  context.fillRect(62, 218, 394, 241);
  context.strokeStyle = '#aa771b';
  context.strokeRect(63, 219, 392, 239);
  text(context, '栄養成分表示（100g当たり）', 82, 254, 22, INK, 800);
  line(context, 82, 268, 435, 268, '#bb923e', 2);
  const nutrition = [
    ['エネルギー', '554 kcal'],
    ['たんぱく質', '5.4 g'],
    ['脂質', '35.2 g'],
    ['炭水化物', '53.8 g'],
    ['食塩相当量', '1.1 g'],
  ];
  nutrition.forEach(([label, value], index) => {
    const y = 301 + index * 33;
    text(context, label, 82, y, 23, INK, 500);
    text(context, value, 435, y, 23, INK, 600, 'right');
  });
  text(context, '栄養成分は標準品の目安です。', 76, 488, 20, '#775114', 500);

  text(context, '保存とお召し上がり方', 76, 548, 26, INK, 800);
  const storage = [
    '直射日光・高温多湿を避けて',
    '保存してください。',
    '開封後はお早めに',
    'お召し上がりください。',
    '袋のふちで手を切らないよう',
    'お気をつけください。',
  ];
  storage.forEach((value, index) => text(context, value, 76, 587 + index * 32, 23, INK, 500));

  text(context, 'おいしさを守るために', 585, 590, 26, INK, 800);
  const notes = [
    '袋には窒素ガスを充填しています。',
    '袋の中の空間は、チップスの割れを',
    '防ぐためのものです。',
    'じゃがいもの色や形には個体差が',
    'ありますが、品質に問題ありません。',
  ];
  notes.forEach((value, index) => text(context, value, 585, 629 + index * 29, 21, INK, 500));

  drawRecycling(context, 139, 862, 'プラ', true);
  drawRecycling(context, 313, 862, '分別', false);
  text(context, '袋：PP・PE', 139, 924, 20, INK, 600, 'center');
  text(context, '地域の分別方法へ', 313, 924, 18, INK, 600, 'center');
  context.save();
  context.translate(169, 0);
  context.scale(0.822, 1);
  drawBarcode(context);
  context.restore();
  text(context, '賞味期限 2027.06  /  LOT A0618', 762, 982, 20, INK, 600, 'center');
}

function drawHeatseal(context) {
  // Achromatic print allows per-flavor vertex colors to tint the shared seal.
  context.fillStyle = '#fafafa';
  context.fillRect(0, 0, CELL, CELL);
  for (let x = 14; x < CELL; x += 12) {
    line(context, x, 0, x, CELL, '#e8e8e8', 2);
  }
  context.strokeStyle = '#dedede';
  context.lineWidth = 3;
  context.strokeRect(26, 26, 972, 972);
  line(context, 43, 43, 981, 43, '#e4e4e4', 2);
  line(context, 43, 981, 981, 981, '#e4e4e4', 2);
  for (const x of [54, 970]) {
    context.beginPath();
    context.moveTo(x, 476);
    context.lineTo(x + (x < 512 ? 16 : -16), 490);
    context.lineTo(x, 504);
    context.strokeStyle = '#d4d4d4';
    context.lineWidth = 3;
    context.stroke();
  }
}

function extrudeCell(context, canvas, x, y) {
  const pad = 12;
  const inner = CELL - pad * 2;
  context.drawImage(canvas, x + pad, y + pad, 1, inner, x, y + pad, pad, inner);
  context.drawImage(canvas, x + CELL - pad - 1, y + pad, 1, inner, x + CELL - pad, y + pad, pad, inner);
  context.drawImage(canvas, x, y + pad, CELL, 1, x, y, CELL, pad);
  context.drawImage(canvas, x, y + CELL - pad - 1, CELL, 1, x, y + CELL - pad, CELL, pad);
}

function makeRoughness() {
  const { canvas, context } = makeCanvas(512);
  const image = context.createImageData(512, 512);
  const ridge = (distance, width) => Math.exp(-((distance / width) ** 2));
  for (let y = 0; y < 512; y += 1) {
    for (let x = 0; x < 512; x += 1) {
      const slot = Math.floor(y / 128) * 4 + Math.floor(x / 128);
      const u = (Math.max(2, Math.min(125, x % 128)) + 0.5) / 128;
      const v = (Math.max(2, Math.min(125, y % 128)) + 0.5) / 128;
      const phase = slot * 0.73;
      const sideSeal = ridge(Math.min(u, 1 - u), 0.049);
      const endSeal = ridge(Math.min(v, 1 - v), 0.061);
      const leftCrease = ridge(u - 0.069 - Math.sin(v * 13 + phase) * 0.009, 0.015);
      const rightCrease = ridge(u - 0.933 - Math.sin(v * 11 + phase) * 0.008, 0.013);
      const topCrease = ridge(v - 0.068 - Math.sin(u * 15 + phase) * 0.007, 0.012);
      const bottomCrease = ridge(v - 0.935 - Math.sin(u * 12 + phase) * 0.006, 0.012);
      const variation = 2.7 * Math.sin(u * 9 + phase) * Math.cos(v * 7) + 1.6 * Math.sin(v * 17 + u * 5);
      const value = Math.round(Math.max(190, Math.min(245,
        200 + variation + 15 * sideSeal + 27 * endSeal
        + 7 * (leftCrease + rightCrease) + 6 * (topCrease + bottomCrease)
        + (slot === 11 ? 6 : 0),
      )));
      const offset = (y * 512 + x) * 4;
      image.data[offset] = value;
      image.data[offset + 1] = value;
      image.data[offset + 2] = value;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = NoColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function fallbackPrintImage() {
  const { canvas, context } = makeCanvas(512);
  context.fillStyle = IVORY;
  context.fillRect(0, 0, 512, 512);
  return canvas;
}

export async function loadChipsPrint() {
  const loader = new ImageLoader();
  const files = [
    'chips-print-base.webp',
    'chips-green-blue.webp',
    'chips-chili-bbq.webp',
    'chips-purple-cheddar.webp',
  ];
  const [base, greenBlue, chiliBbq, purpleCheddar] = await loadImageSet(
    loader,
    files.map((file) => assetUrl(`assets/${file}`)),
    fallbackPrintImage,
  );
  const images = { base, greenBlue, chiliBbq, purpleCheddar };
  const { canvas, context } = makeCanvas(4096);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  for (let slot = 0; slot < 16; slot += 1) {
    const x = (slot % 4) * CELL;
    const y = Math.floor(slot / 4) * CELL;
    context.save();
    context.translate(x, y);
    context.beginPath();
    context.rect(0, 0, CELL, CELL);
    context.clip();
    context.fillStyle = IVORY;
    context.fillRect(0, 0, CELL, CELL);
    const flavor = FLAVORS[slot];
    if (flavor) drawFront(context, images[flavor.source], flavor);
    else if (slot === 10) drawBack(context);
    else if (slot === 11) drawHeatseal(context);
    context.restore();
    extrudeCell(context, canvas, x, y);
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 16;
  const roughnessMap = makeRoughness();
  return { map, roughnessMap };
}
