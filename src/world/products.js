// ---------------------------------------------------------------------------
// Store merchandise: individually modelled konbini SKUs instead of flat cards.
//
// Two ideas carry this file. The first is that a package is only legible if its
// artwork is authored at the density it will be viewed at, so every SKU owns one
// cell of a single 3072^2 atlas and the cell is laid out in that package's own
// proportions: a sleeve SKU gets a horizontal wrap band (u = around the bottle,
// v = up the label) in the cell's lower part, a face SKU gets a front panel plus
// a gusset strip and a back with its own barcode.
//
// The second is that a real shelf is not random. It runs two to five identical
// facings of one SKU, then a gap where somebody took the last one, then moves on;
// and behind the front row a second row stands half a step higher so only its
// shoulders show. That block structure is what makes a shelf read as merchandise
// rather than as a colour sample.
//
// Packages merge into four indexed meshes (label / skin / cap / metal), so about
// two thousand of them cost four draw calls and no shadow pass.
//
// Every brand here is invented. The store's own family (ヨリミチ) signs its
// private label; the rest are generic fictional names. No real trademark, logo
// or trade dress is reproduced.
// ---------------------------------------------------------------------------

import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, LatheGeometry,
  BoxGeometry, ExtrudeGeometry, Shape, Path, SRGBColorSpace, Vector2,
} from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvas, mulberry } from '../core/texutil.js';
import { mergeIndexed } from '../core/geo.js';
import { buildChipBag } from './chips.js';
import { REF_ATLAS } from './ref-art.js';

// Two cells per shelf board of stock backdrop plus ~106 SKUs: an 8x8 grid was
// full at 60 products and the extra indices wrapped onto the drink labels.
// 16 rows is the ceiling the entrance snack wall and the second PET family fit
// under; a full cell costs 256*256*4 = 256 KB of VRAM, so the grid is the only
// real budget knob in this file.
const COLS = 14;
const ROWS = 16;
const CELL = 256;

// The printed wrap band of a sleeve occupies the bottom BAND_V of its cell.
const BAND_V = 0.46;

const JP = (size, weight = 700) => `${weight} ${size}px "Yu Gothic", "Meiryo", "Noto Sans CJK JP", sans-serif`;

// ---------------------------------------------------------------- SKU table
// w/h/d are the real package dimensions in metres: 500 ml PET is 65 x 205 mm,
// a 350 ml can 66 x 115, a cup noodle 96 x 107, a snack bag about 120 x 200.

const SKUS = [
  // ---- 0..9 飲料: tea, water, juice ---------------------------------------
  { n: 'ヨリミチ緑茶', b: 'Y・M', s: '500ml', k: 'bottle', w: 0.066, h: 0.205, d: 0.066, g: ['#f4f1e4', '#dfe6cf'], ink: '#12401f', cap: '#2f7a3c', drink: '#6f9a3f', art: 'leaf', price: 158 },
  { n: 'つゆ星天然水', b: 'つゆ星', s: '550ml', k: 'bottle', w: 0.068, h: 0.215, d: 0.068, g: ['#eaf6fb', '#cfe8f5'], ink: '#0b4f7a', cap: '#2f8fd0', drink: '#cfe4f0', art: 'drop', price: 120 },
  { n: '極緑茶 濃', b: 'Y・M', s: '500ml', k: 'bottle', w: 0.066, h: 0.205, d: 0.066, g: ['#0d2b18', '#1b4a28'], ink: '#eaf6d8', cap: '#14532a', drink: '#4a7028', art: 'leaf', price: 168 },
  { n: '麦茶の時間', b: 'むぎ', s: '600ml', k: 'bottle', w: 0.072, h: 0.222, d: 0.072, g: ['#f3e9d2', '#e2cfa4'], ink: '#5c3b14', cap: '#a4783a', drink: '#a8783a', art: 'wheat', price: 138 },
  { n: 'ヨリミチ紅茶', b: 'Y・M', s: '500ml', k: 'bottle', w: 0.066, h: 0.205, d: 0.066, g: ['#f7f2ea', '#e6d3b4'], ink: '#7a3512', cap: '#c08a4a', drink: '#b07a3a', art: 'tea', price: 150 },
  { n: 'ひる下 CHAI', b: 'ひる下', s: '500ml', k: 'bottle', w: 0.066, h: 0.205, d: 0.066, g: ['#fdf4e2', '#f0c98a'], ink: '#8c3a10', cap: '#d09a3a', drink: '#c89048', art: 'spice', price: 155 },
  { n: '晴れオレンジ', b: '晴れ', s: '350ml', k: 'bottle', w: 0.066, h: 0.164, d: 0.066, g: ['#fff4d8', '#ffd06a'], ink: '#b35a06', cap: '#e08a1e', drink: '#e08a20', art: 'orange', price: 145 },
  { n: '赤トマト100', b: 'あか', s: '350ml', k: 'bottle', w: 0.066, h: 0.164, d: 0.066, g: ['#fff0ec', '#f7c8bc'], ink: '#a81616', cap: '#c92f24', drink: '#b02a1a', art: 'tomato', price: 165 },
  { n: '鉄分グレープ', b: '鉄', s: '350ml', k: 'bottle', w: 0.064, h: 0.16, d: 0.064, g: ['#f4ecfa', '#d8c2ee'], ink: '#4b1a72', cap: '#6d3aa0', drink: '#5a2a7a', art: 'grape', price: 170 },
  { n: '夜ふし水', b: 'よる', s: '350ml', k: 'bottle', w: 0.064, h: 0.16, d: 0.064, g: ['#eef1fb', '#c9d4f0'], ink: '#1b2a6b', cap: '#39489e', drink: '#cfe0f2', art: 'moon', price: 175 },

  // ---- 10..19 飲料: coffee, functional, cans ------------------------------
  { n: 'モリノ珈琲', b: 'モリノ', s: '500ml 無糖', k: 'bottle', w: 0.066, h: 0.205, d: 0.066, g: ['#efe6d8', '#c9a97c'], ink: '#3a2210', cap: '#6b4326', drink: '#2f1a0e', art: 'bean', price: 150 },
  { n: '乳酸菌白時間', b: 'はく', s: '400ml', k: 'bottle', w: 0.062, h: 0.185, d: 0.062, g: ['#fbfbfd', '#e4ecf6'], ink: '#2a5f9e', cap: '#4a86c4', drink: '#efe8d8', art: 'milk', price: 160 },
  { n: 'SPORTS Y', b: 'SPORTS', s: '500ml', k: 'bottle', w: 0.068, h: 0.205, d: 0.068, g: ['#e8f7fb', '#bfe6f2'], ink: '#0a6a86', cap: '#28a8c8', drink: '#cfe8f0', art: 'bolt', price: 155 },
  { n: 'ヨリパワ GOLD', b: 'ヨリ', s: '100ml', k: 'bottle', w: 0.05, h: 0.115, d: 0.05, g: ['#3a2a12', '#8a6a22'], ink: '#ffe9a8', cap: '#c8a23a', drink: '#a8842f', art: 'bolt', price: 220 },
  { n: '黒酢の力', b: 'くろ', s: '125ml', k: 'bottle', w: 0.052, h: 0.125, d: 0.052, g: ['#1b1418', '#4a2a20'], ink: '#f6d9a8', cap: '#8a5a2a', drink: '#3a2014', art: 'drop', price: 198 },
  { n: '梅しごと', b: 'うめ', s: '125ml', k: 'bottle', w: 0.052, h: 0.125, d: 0.052, g: ['#fdeef2', '#f4c6d4'], ink: '#a02a4a', cap: '#d0567a', drink: '#c86a8a', art: 'plum', price: 190 },
  { n: 'Y-COLA', b: 'Y', s: '500ml', k: 'bottle', w: 0.066, h: 0.205, d: 0.066, g: ['#c8202b', '#8c0f18'], ink: '#fff6f2', cap: '#b01d24', drink: '#5e2611', art: 'swirl', price: 150 },
  { n: '黄金ラガー', b: 'MAC', s: '350ml', k: 'can', w: 0.066, h: 0.115, d: 0.066, g: ['#f2d488', '#c89a2a'], ink: '#5a3a06', cap: '#d8b856', drink: '#d8b856', art: 'wheat', price: 218 },
  { n: 'Y-COLA CAN', b: 'Y', s: '350ml', k: 'can', w: 0.066, h: 0.115, d: 0.066, g: ['#d0242c', '#8e1016'], ink: '#fff2ee', cap: '#c8c8cc', drink: '#c8202b', art: 'swirl', price: 148 },
  { n: 'モリノ CAN', b: 'モリノ', s: '350ml', k: 'can', w: 0.066, h: 0.115, d: 0.066, g: ['#4a2c16', '#2a170c'], ink: '#f6e2c2', cap: '#c0a070', drink: '#4a2c16', art: 'bean', price: 148 },

  // ---- 20..27 乳・デザート -------------------------------------------------
  { n: '豆平牛乳', b: '豆平', s: '900ml', k: 'carton', w: 0.086, h: 0.186, d: 0.06, g: ['#f6fafc', '#d6e8f6'], ink: '#12468a', cap: '#2a6ec0', drink: '#f4f6f8', art: 'milk', price: 258 },
  { n: '豆平珈琲乳', b: '豆平', s: '200ml', k: 'carton', w: 0.054, h: 0.128, d: 0.038, g: ['#f2e6d4', '#c8a274'], ink: '#4a2a10', cap: '#8a5a2a', drink: '#d8c8a8', art: 'bean', price: 138 },
  { n: '朝のヨーグルト', b: 'あさ', s: '112g', k: 'tub', w: 0.074, h: 0.062, d: 0.074, g: ['#fbfdff', '#e2ecf6'], ink: '#1a5a9e', cap: '#e85a6a', drink: '#f6f4ee', art: 'berry', price: 158 },
  { n: '玉響プリン', b: 'たま', s: '120g', k: 'tub', w: 0.078, h: 0.058, d: 0.078, g: ['#f8e8c8', '#d8a85a'], ink: '#6a3a0a', cap: '#c04a2a', drink: '#e0b060', art: 'caramel', price: 198 },
  { n: '生クリーム', b: 'なま', s: '200ml', k: 'bottle', w: 0.056, h: 0.14, d: 0.056, g: ['#fdfdfd', '#e6ecf2'], ink: '#2a4a7a', cap: '#3a6ab0', drink: '#f6f2e8', art: 'milk', price: 210 },
  { n: 'ヨグドリンク', b: 'あさ', s: '400ml', k: 'bottle', w: 0.062, h: 0.185, d: 0.062, g: ['#fff6f8', '#f2d8e2'], ink: '#a03a5a', cap: '#d86a8a', drink: '#f8f2ea', art: 'berry', price: 165 },
  { n: '野菜ジュース', b: 'やさい', s: '350ml', k: 'bottle', w: 0.064, h: 0.164, d: 0.064, g: ['#f2f8e4', '#cfe2a8'], ink: '#3a6a1a', cap: '#6aa03a', drink: '#7a9a30', art: 'leaf', price: 172 },
  { n: 'スパーク Y', b: 'Y', s: '350ml', k: 'can', w: 0.066, h: 0.115, d: 0.066, g: ['#eef4fa', '#bcd4e8'], ink: '#1a4a7a', cap: '#c4ccd4', drink: '#dce8f4', art: 'bubble', price: 145 },

  // ---- 28..37 お菓子 -------------------------------------------------------
  { n: '厚切りしお', b: 'やま', s: '75g', k: 'bag', w: 0.12, h: 0.205, d: 0.055, g: ['#f8d84a', '#e8b41e'], ink: '#3a2a06', cap: '#f2f2f2', drink: '#e8c040', art: 'chip', price: 168 },
  { n: 'あおのり塩', b: 'やま', s: '70g', k: 'bag', w: 0.118, h: 0.2, d: 0.055, g: ['#1c5a34', '#0d3a1e'], ink: '#e8f6d8', cap: '#d8e8c8', drink: '#2a5a30', art: 'weed', price: 165 },
  { n: 'チーズ星', b: '三ヨリ', s: '60g', k: 'bag', w: 0.115, h: 0.195, d: 0.05, g: ['#d8342a', '#f6f2ea'], ink: '#3a1006', cap: '#f6d84a', drink: '#e8b83a', art: 'cheese', price: 158 },
  { n: 'ぽりぽりペッパー', b: 'こし', s: '68g', k: 'bag', w: 0.12, h: 0.2, d: 0.052, g: ['#f6e43a', '#3aa85a'], ink: '#1a2a10', cap: '#f2f2f2', drink: '#e8d050', art: 'pepper', price: 162 },
  { n: '枝豆スナック', b: 'えだ', s: '55g', k: 'bag', w: 0.11, h: 0.185, d: 0.048, g: ['#7ab040', '#4a8020'], ink: '#f6fbe8', cap: '#e8f0d0', drink: '#6a9a38', art: 'bean', price: 148 },
  { n: '街角ビスケット', b: 'Y・M', s: '12枚', k: 'bag', w: 0.135, h: 0.17, d: 0.045, g: ['#f6ead2', '#d8b884'], ink: '#5a3a12', cap: '#c9382f', drink: '#d8b884', art: 'cookie', price: 198 },
  { n: 'とけるチョコ', b: 'とけ', s: '48g', k: 'bag', w: 0.1, h: 0.16, d: 0.04, g: ['#4a2a18', '#2a1408'], ink: '#f8e8d0', cap: '#e08ab0', drink: '#3a2014', art: 'choco', price: 188 },
  { n: 'えびせんヨリ村', b: 'ヨリ村', s: '56g', k: 'bag', w: 0.115, h: 0.19, d: 0.05, g: ['#1f3f7a', '#f6f2e8'], ink: '#0d1f4a', cap: '#e85a3a', drink: '#e8d8b0', art: 'shrimp', price: 155 },
  { n: 'ミックスナッツ', b: 'やく', s: '100g', k: 'bag', w: 0.115, h: 0.175, d: 0.05, g: ['#2a5a8a', '#f0e6d0'], ink: '#123a5a', cap: '#e0a03a', drink: '#c8a868', art: 'nut', price: 268 },
  { n: 'コーンポタ', b: 'やま', s: '62g', k: 'bag', w: 0.118, h: 0.198, d: 0.052, g: ['#f6e8c8', '#e0b85a'], ink: '#7a4a10', cap: '#f6f2ea', drink: '#e8c878', art: 'corn', price: 165 },

  // ---- 38..43 即席めん ----------------------------------------------------
  { n: 'ヨリメン 醤油', b: 'ヨリメン', s: '94g', k: 'cup', w: 0.096, h: 0.107, d: 0.096, g: ['#f6ecd8', '#d8b878'], ink: '#7a3a08', cap: '#c8342a', drink: '#e8d8b0', art: 'ramen', price: 218 },
  { n: 'ヨリメン みそ', b: 'ヨリメン', s: '96g', k: 'cup', w: 0.096, h: 0.107, d: 0.096, g: ['#e8d2b0', '#a86a30'], ink: '#f8ecd0', cap: '#3a7a3a', drink: '#c8a068', art: 'ramen', price: 228 },
  { n: '海老の力', b: 'えび', s: '78g', k: 'cup', w: 0.096, h: 0.107, d: 0.096, g: ['#f8f2e8', '#e08a5a'], ink: '#a82a1a', cap: '#d8542a', drink: '#e8c8a8', art: 'shrimp', price: 238 },
  { n: 'カレーうどん', b: 'かれ', s: '88g', k: 'cup', w: 0.096, h: 0.107, d: 0.096, g: ['#f2e2b4', '#c89a2a'], ink: '#6a4008', cap: '#e07a2a', drink: '#e0c070', art: 'ramen', price: 248 },
  { n: '冷やし麺', b: 'ひや', s: '80g', k: 'cup', w: 0.096, h: 0.107, d: 0.096, g: ['#e6f2f8', '#a8d0e2'], ink: '#1a5a7a', cap: '#3aa0c8', drink: '#d0e4ee', art: 'ramen', price: 258 },
  { n: 'パック麺', b: 'ヨリメン', s: '110g', k: 'bag', w: 0.13, h: 0.16, d: 0.055, g: ['#f6ecd8', '#c8a868'], ink: '#6a3a08', cap: '#c8342a', drink: '#e0d0a8', art: 'ramen', price: 148 },

  // ---- 44..51 おにぎり・総菜 ----------------------------------------------
  { n: '梅干し', b: 'Y・M', s: '110g', k: 'onigiri', w: 0.108, h: 0.056, d: 0.096, g: ['#f8f8f4', '#eceae2'], ink: '#a02a3a', cap: '#20301f', drink: '#f4f2ea', art: 'plum', price: 150 },
  { n: 'しゃけ', b: 'Y・M', s: '115g', k: 'onigiri', w: 0.108, h: 0.056, d: 0.096, g: ['#f8f4f0', '#f2e2d2'], ink: '#c04a1a', cap: '#20301f', drink: '#f4ece2', art: 'salmon', price: 168 },
  { n: 'ツナマヨ', b: 'Y・M', s: '110g', k: 'onigiri', w: 0.108, h: 0.056, d: 0.096, g: ['#faf8f0', '#eee4c8'], ink: '#7a5a1a', cap: '#20301f', drink: '#f6f2e4', art: 'egg', price: 165 },
  { n: '明太チーズ', b: 'Y・M', s: '112g', k: 'onigiri', w: 0.108, h: 0.056, d: 0.096, g: ['#fdf6ea', '#f4e0b0'], ink: '#c04a2a', cap: '#20301f', drink: '#f8ecd0', art: 'cheese', price: 178 },
  { n: 'タマゴサンド', b: 'Y・M', s: '2切', k: 'sandwich', w: 0.1, h: 0.042, d: 0.085, g: ['#faf4e2', '#eadaa8'], ink: '#8a6a1a', cap: '#f2f2f2', drink: '#f6f0e0', art: 'egg', price: 298 },
  { n: '幕の内弁当', b: 'Y・M', s: '680g', k: 'tray', w: 0.155, h: 0.05, d: 0.13, g: ['#1c3a5a', '#0e2438'], ink: '#f6f2e8', cap: '#e8eef4', drink: '#dfe6ee', art: 'bento', price: 598 },
  { n: '唐揚げ弁当', b: 'Y・M', s: '720g', k: 'tray', w: 0.15, h: 0.05, d: 0.125, g: ['#c8342a', '#8e1a12'], ink: '#fff2e8', cap: '#f2f2f2', drink: '#e4e8ec', art: 'bento', price: 548 },
  { n: 'ハムカツ弁当', b: 'Y・M', s: '700g', k: 'tray', w: 0.15, h: 0.05, d: 0.125, g: ['#e8d8b0', '#c8a868'], ink: '#5a3a10', cap: '#f0f0f0', drink: '#e0e4e8', art: 'bento', price: 528 },

  // ---- 52..59 日用雑貨・漫画 ---------------------------------------------
  { n: 'ティッシュ3箱', b: 'Y・M', s: '3箱', k: 'carton', w: 0.19, h: 0.095, d: 0.1, g: ['#eef4fa', '#c8d8ea'], ink: '#2a4a7a', cap: '#f6f6f6', drink: '#eef2f6', art: 'stack', price: 228 },
  { n: '歯みがきペースト', b: 'シカ', s: '70g', k: 'tube', w: 0.042, h: 0.17, d: 0.03, g: ['#f8f8fa', '#d8e8d8'], ink: '#1a6a4a', cap: '#e85a3a', drink: '#f2f4f6', art: 'paste', price: 348 },
  { n: 'ヨリClean', b: 'Y', s: '500ml', k: 'bottle', w: 0.075, h: 0.2, d: 0.06, g: ['#eafaf0', '#a8dcc0'], ink: '#0d5a3a', cap: '#2ecf74', drink: '#7fbf98', art: 'drop', price: 398 },
  { n: '使い捨てカイロ', b: 'ぽか', s: '10個', k: 'carton', w: 0.13, h: 0.15, d: 0.05, g: ['#f8d8a8', '#e08a3a'], ink: '#8a3a0a', cap: '#f2e8d8', drink: '#f0d8b0', art: 'bolt', price: 480 },
  { n: 'カミソリ3本', b: 'Y', s: '3本', k: 'carton', w: 0.09, h: 0.14, d: 0.035, g: ['#dfe6ee', '#9aa8b8'], ink: '#1a2a3a', cap: '#2a3a4a', drink: '#d8dee6', art: 'blade', price: 428 },
  { n: 'ヨリコミ 1', b: 'Y', s: 'JC440', k: 'book', w: 0.112, h: 0.15, d: 0.028, g: ['#f6f2e8', '#d8ceb8'], ink: '#1a1410', cap: '#c9382f', drink: '#e8e2d2', art: 'bolt', price: 440 },
  { n: '週刊ヨリ誌', b: 'SHU', s: '580', k: 'book', w: 0.215, h: 0.29, d: 0.014, g: ['#e8f0f8', '#b8c8dc'], ink: '#0d2a4a', cap: '#e85a3a', drink: '#dce4ee', art: 'press', price: 580 },
  { n: '女性ヨリ誌', b: 'JO', s: '690', k: 'book', w: 0.21, h: 0.27, d: 0.016, g: ['#fbeef2', '#e8c0d0'], ink: '#7a1a4a', cap: '#d86a9a', drink: '#f4e4ea', art: 'press', price: 690 },

  // ---- 60..75 お菓子: ポテトチップス・スナック (大袋あり) ----------------
  { n: '大玉コンソメ', b: 'やま', s: '150g', k: 'bag', w: 0.155, h: 0.235, d: 0.07, g: ['#f7cf3f', '#d99a12'], ink: '#3a2606', cap: '#f8f2df', drink: '#e8bf4a', art: 'chip', price: 228 },
  { n: '焦がしバタ', b: 'やま', s: '95g', k: 'bag', w: 0.13, h: 0.215, d: 0.06, g: ['#f0d9a2', '#bf8a33'], ink: '#4a2c0c', cap: '#e9c46a', drink: '#d8a856', art: 'chip', price: 198 },
  { n: '海塩ポテト', b: 'しお', s: '75g', k: 'bag', w: 0.125, h: 0.21, d: 0.055, g: ['#faf5e6', '#d6c9a1'], ink: '#26374a', cap: '#8fb6cf', drink: '#e6dcbf', art: 'chip', price: 178 },
  { n: '細切ポテト', b: 'しお', s: '60g', k: 'bag', w: 0.11, h: 0.19, d: 0.048, g: ['#f8efc8', '#dcc46a'], ink: '#4a3a10', cap: '#f2a03a', drink: '#e8d28a', art: 'chip', price: 158 },
  { n: '梅しお粒', b: 'うめ', s: '68g', k: 'bag', w: 0.118, h: 0.2, d: 0.052, g: ['#fbe3ea', '#e79ab4'], ink: '#8e2140', cap: '#d5566f', drink: '#e8b0bd', art: 'plum', price: 172 },
  { n: '焼きのり濃', b: 'やま', s: '70g', k: 'bag', w: 0.12, h: 0.2, d: 0.055, g: ['#12351f', '#08210f'], ink: '#e6f4d9', cap: '#4f8a3a', drink: '#2a5a30', art: 'weed', price: 188 },
  { n: '黒うずしお', b: 'こし', s: '62g', k: 'bag', w: 0.118, h: 0.198, d: 0.05, g: ['#22252c', '#0e1014'], ink: '#e8e2d0', cap: '#c08a2a', drink: '#4a4a4a', art: 'pepper', price: 168 },
  { n: 'たらこバタ', b: 'ヨリ村', s: '64g', k: 'bag', w: 0.118, h: 0.2, d: 0.052, g: ['#f9c9b4', '#e0725a'], ink: '#8e2a1a', cap: '#f5f0e4', drink: '#d8785a', art: 'salmon', price: 175 },
  { n: '山菜ワサビ', b: 'やま', s: '60g', k: 'bag', w: 0.115, h: 0.195, d: 0.05, g: ['#cfe4a5', '#7ba53a'], ink: '#28440f', cap: '#eaf5d8', drink: '#88ac4a', art: 'leaf', price: 172 },
  { n: '粒コーン', b: 'やま', s: '66g', k: 'bag', w: 0.12, h: 0.2, d: 0.054, g: ['#fbe8a6', '#e6b52c'], ink: '#6a4408', cap: '#f7f2dc', drink: '#e8c34a', art: 'corn', price: 165 },
  { n: 'えび塩大盛', b: 'ヨリ村', s: '140g', k: 'bag', w: 0.152, h: 0.23, d: 0.068, g: ['#1c3d78', '#f6efe2'], ink: '#0c1d46', cap: '#e8573a', drink: '#e6d6ae', art: 'shrimp', price: 238 },
  { n: 'イカすみ', b: 'イカ', s: '58g', k: 'bag', w: 0.112, h: 0.19, d: 0.048, g: ['#2b2a35', '#141319'], ink: '#e9e4f2', cap: '#7a6f9a', drink: '#3a3742', art: 'squid', price: 158 },
  { n: 'プチチーズ', b: '三ヨリ', s: '46g', k: 'bag', w: 0.108, h: 0.185, d: 0.046, g: ['#e03a2c', '#f8f3e6'], ink: '#3a1206', cap: '#f6d84a', drink: '#e8b83a', art: 'cheese', price: 150 },
  { n: 'かため棒', b: 'こし', s: '72g', k: 'bag', w: 0.115, h: 0.195, d: 0.05, g: ['#f6e2b0', '#c99a4a'], ink: '#4a2f10', cap: '#8fbf6a', drink: '#e0c48a', art: 'stick', price: 148 },
  { n: 'カレー味棒', b: 'かれ', s: '78g', k: 'bag', w: 0.118, h: 0.2, d: 0.052, g: ['#e8b552', '#a86a1e'], ink: '#3a2206', cap: '#f6f0dc', drink: '#d89a3a', art: 'stick', price: 152 },
  { n: 'スナック束', b: 'やま', s: '130g', k: 'bag', w: 0.108, h: 0.245, d: 0.05, g: ['#f8e3a0', '#e0913a'], ink: '#4a2a08', cap: '#c9382f', drink: '#e8c078', art: 'stick', price: 218 },

  // ---- 76..85 お菓子: ビスケット・クッキー・チョコ ----------------------
  { n: 'バターサンド', b: 'Y・M', s: '12枚', k: 'carton', w: 0.19, h: 0.075, d: 0.09, g: ['#f7ecd6', '#d9b678'], ink: '#5a3a12', cap: '#c9382f', drink: '#e2c79a', art: 'biscuit', price: 398 },
  { n: '朝のビスケ', b: 'あさ', s: '16枚', k: 'carton', w: 0.2, h: 0.085, d: 0.095, g: ['#f6e6c4', '#cfa460'], ink: '#5a3a12', cap: '#3a7a9a', drink: '#dcc090', art: 'biscuit', price: 348 },
  { n: 'シュガービス', b: 'やま', s: '150g', k: 'bag', w: 0.13, h: 0.2, d: 0.058, g: ['#f7f3ea', '#dcc9a4'], ink: '#4a3a1c', cap: '#e8573a', drink: '#e2d2ae', art: 'biscuit', price: 198 },
  { n: '抹茶サンク', b: 'まっ', s: '10枚', k: 'carton', w: 0.185, h: 0.07, d: 0.085, g: ['#e8f2e0', '#a8cfa0'], ink: '#1f4a28', cap: '#2f7a4a', drink: '#bcd8a8', art: 'biscuit', price: 298 },
  { n: '巨峰クッキー', b: 'きょ', s: '9枚', k: 'carton', w: 0.18, h: 0.072, d: 0.085, g: ['#efe4f8', '#c3a2dc'], ink: '#4a1f6a', cap: '#6d3aa0', drink: '#d0bce4', art: 'cookie', price: 328 },
  { n: '小枝ヨリ', b: 'Y・M', s: '14本', k: 'carton', w: 0.09, h: 0.19, d: 0.05, g: ['#3a2418', '#1d1108'], ink: '#f6e2c0', cap: '#c9382f', drink: '#8a5a30', art: 'stick', price: 258 },
  { n: 'チョコがけ棒', b: 'とけ', s: '12本', k: 'carton', w: 0.088, h: 0.185, d: 0.048, g: ['#4a2a18', '#2a1408'], ink: '#f8e8d0', cap: '#e08ab0', drink: '#3a2014', art: 'choco', price: 228 },
  { n: 'チョコボー', b: 'とけ', s: '26粒', k: 'tub', w: 0.1, h: 0.075, d: 0.1, g: ['#3f2416', '#241207'], ink: '#f6e0c4', cap: '#d84a6a', drink: '#4a2a18', art: 'choco', price: 348 },
  { n: 'アーモンド焙', b: 'やく', s: '40g', k: 'tub', w: 0.082, h: 0.088, d: 0.082, g: ['#3a6a9a', '#dbe8f4'], ink: '#0f2a44', cap: '#e0a03a', drink: '#c8a868', art: 'nut', price: 228 },
  { n: 'キャラメル粒', b: 'かる', s: '18粒', k: 'carton', w: 0.165, h: 0.062, d: 0.075, g: ['#f6dfae', '#d99a4a'], ink: '#6a3a08', cap: '#c8542a', drink: '#e8b878', art: 'caramel', price: 268 },

  // ---- 86..97 即席めん: 大カップ・汁なし・袋麺 --------------------------
  { n: 'ヨリメン大', b: 'ヨリメン', s: '132g', k: 'cup', w: 0.112, h: 0.13, d: 0.112, g: ['#f7ead2', '#d3a860'], ink: '#6a3406', cap: '#c9342a', drink: '#e6d2a8', art: 'ramen', price: 268 },
  { n: '担担ヨリメ', b: 'ヨリメン', s: '118g', k: 'cup', w: 0.1, h: 0.115, d: 0.1, g: ['#e8cfae', '#a45a2a'], ink: '#fbead0', cap: '#d8542a', drink: '#c89058', art: 'ramen', price: 298 },
  { n: 'キムチチゲ', b: 'ヨリメン', s: '122g', k: 'cup', w: 0.1, h: 0.115, d: 0.1, g: ['#f6e2d8', '#d9553a'], ink: '#7a1d0e', cap: '#3a7a3a', drink: '#d8785a', art: 'ramen', price: 288 },
  { n: '豚骨白湯', b: 'はる', s: '126g', k: 'cup', w: 0.1, h: 0.115, d: 0.1, g: ['#f8f4ec', '#d8cdb8'], ink: '#4a3a20', cap: '#c8342a', drink: '#efe6d2', art: 'ramen', price: 278 },
  { n: '海鮮スープ', b: 'うみ', s: '105g', k: 'cup', w: 0.098, h: 0.11, d: 0.098, g: ['#e2f0f6', '#8fb8cc'], ink: '#0f3a52', cap: '#e8573a', drink: '#cfe4ee', art: 'shrimp', price: 288 },
  { n: '冷し中華', b: 'ひや', s: '130g', k: 'cup', w: 0.105, h: 0.12, d: 0.105, g: ['#e4f2f8', '#9cc8da'], ink: '#12506a', cap: '#3aa0c8', drink: '#cfe4ee', art: 'ramen', price: 298 },
  { n: '汁なし坦々', b: 'ヨリメン', s: '142g', k: 'cup', w: 0.108, h: 0.105, d: 0.108, g: ['#f2ddc0', '#c1762a'], ink: '#4a2008', cap: '#3a3a3a', drink: '#d8a86a', art: 'ramen', price: 328 },
  { n: 'ソース焼麺', b: 'やき', s: '135g', k: 'tray', w: 0.16, h: 0.055, d: 0.135, g: ['#f6e8c8', '#caa050'], ink: '#5a3408', cap: '#c9382f', drink: '#e0c48a', art: 'noodle', price: 328 },
  { n: '塩焼きそば', b: 'やき', s: '130g', k: 'tray', w: 0.158, h: 0.052, d: 0.132, g: ['#f2f0e4', '#cfd0b8'], ink: '#3a4030', cap: '#8fb6cf', drink: '#e6e2cc', art: 'noodle', price: 318 },
  { n: '袋麺醤油', b: 'ヨリメン', s: '2人前', k: 'bag', w: 0.15, h: 0.185, d: 0.06, g: ['#f7eeda', '#cfa868'], ink: '#5f3406', cap: '#c9382f', drink: '#e2d2a8', art: 'ramen', price: 198 },
  { n: '袋麺みそ', b: 'ヨリメン', s: '2人前', k: 'bag', w: 0.15, h: 0.185, d: 0.06, g: ['#ecd6b2', '#a8692e'], ink: '#f8eed4', cap: '#3a7a3a', drink: '#c8a068', art: 'ramen', price: 208 },
  { n: '鍋麺白湯', b: 'なべ', s: '3人前', k: 'bag', w: 0.165, h: 0.205, d: 0.068, g: ['#f6f0e2', '#d9c39a'], ink: '#3a2a10', cap: '#e0a03a', drink: '#e8dcc0', art: 'ramen', price: 298 },

  // ---- 98..105 パン・シリアル・アイス ------------------------------------
  { pk: 'pan', n: '食パンヨリ', b: 'Y・M', s: '6枚切', k: 'bag', w: 0.13, h: 0.19, d: 0.075, g: ['#f8f0dc', '#e0c79a'], ink: '#5a3a12', cap: '#c9382f', drink: '#f0e4c8', art: 'bread', price: 198 },
  { pk: 'pan', n: 'クリームパン', b: 'Y・M', s: '1個', k: 'bag', w: 0.118, h: 0.165, d: 0.055, g: ['#f8ecd2', '#d8b070'], ink: '#5a3a12', cap: '#e8573a', drink: '#f6f0dc', art: 'bread', price: 138 },
  { pk: 'pan', n: 'メロンパン', b: 'Y・M', s: '1個', k: 'bag', w: 0.115, h: 0.16, d: 0.055, g: ['#f6e8c8', '#c9a45a'], ink: '#4a3a10', cap: '#5aa86a', drink: '#efe0bc', art: 'bread', price: 128 },
  { pk: 'pan', n: 'あんドヨリ', b: 'Y・M', s: '1個', k: 'bag', w: 0.112, h: 0.155, d: 0.05, g: ['#f4ead6', '#c9b084'], ink: '#4a2a18', cap: '#8a5a3a', drink: '#e8dcc0', art: 'bread', price: 132 },
  { n: '朝のシリアル', b: 'あさ', s: '420g', k: 'carton', w: 0.19, h: 0.26, d: 0.06, g: ['#f8f0d8', '#e0a83a'], ink: '#4a3008', cap: '#2f7a4a', drink: '#f0e2c0', art: 'cereal', price: 448 },
  { n: 'チョコリング', b: 'あさ', s: '380g', k: 'carton', w: 0.185, h: 0.25, d: 0.058, g: ['#e9dcc8', '#8a5a30'], ink: '#f6e8d2', cap: '#d84a6a', drink: '#d8c0a0', art: 'cereal', price: 478 },
  { n: 'バニラアイス', b: 'なま', s: '200ml', k: 'tub', w: 0.09, h: 0.095, d: 0.09, g: ['#fbf6ea', '#e6d8bc'], ink: '#4a3a20', cap: '#3a6ab0', drink: '#f6f0dc', art: 'icecream', price: 268 },
  { n: 'ヨリミチアイス', b: 'Y・M', s: '220ml', k: 'tub', w: 0.092, h: 0.1, d: 0.092, g: ['#3f2416', '#1e1108'], ink: '#f6e0c4', cap: '#c9382f', drink: '#4a2a18', art: 'icecream', price: 298 },

  // ---- 106..128 日用雑貨 ---------------------------------------------------
  // The goods bay was the emptiest aisle in the shop: five SKUs dealt across four
  // bays means every board shows the same three boxes twice. Thirty-odd facings
  // of the actual non-food range, in the shapes they are really sold in.
  { n: '除菌スプレー', b: 'Y・M', s: '250ml', k: 'bottle', w: 0.064, h: 0.19, d: 0.06, g: ['#e8f3fb', '#8fc4e8'], ink: '#0b4a74', cap: '#2f8fd0', drink: '#bfe2f6', art: 'spray', price: 418 },
  { n: '泡ハンドソープ', b: 'あわ', s: '250ml', k: 'bottle', w: 0.068, h: 0.17, d: 0.062, g: ['#f6fbf7', '#a9dcc3'], ink: '#0d5a3a', cap: '#2ecf74', drink: '#e4f7ec', art: 'soap', price: 298 },
  { n: 'つめか洗剤Y', b: 'Y', s: '900ml', k: 'bottle', w: 0.08, h: 0.21, d: 0.062, g: ['#eafaf0', '#5fbf9a'], ink: '#0a4a34', cap: '#12a06a', drink: '#a8e6c8', art: 'soap', price: 348 },
  { n: '柔軟仕上げ剤', b: 'ふわ', s: '550ml', k: 'bottle', w: 0.082, h: 0.205, d: 0.064, g: ['#fbeef6', '#e0a0cf'], ink: '#7a1a5a', cap: '#d86aa8', drink: '#f6dcef', art: 'soap', price: 398 },
  { n: '台所用スポンジ', b: 'Y・M', s: '3個', k: 'tray', w: 0.115, h: 0.052, d: 0.078, g: ['#eaf6ee', '#7fc4a0'], ink: '#14502f', cap: '#f2d24a', drink: '#f4e4b8', art: 'dish', price: 128 },
  { n: 'キッチンラップ', b: 'Y・M', s: '30cm50m', k: 'carton', w: 0.118, h: 0.062, d: 0.062, g: ['#eef4fa', '#b6cbe4'], ink: '#1d3f6a', cap: '#e8eef4', drink: '#dfe8f2', art: 'stack', price: 198 },
  { n: 'アルミ箔30cm', b: 'Y・M', s: '3m', k: 'carton', w: 0.12, h: 0.06, d: 0.06, g: ['#e6eaef', '#aab4c0'], ink: '#2b323a', cap: '#d8dee6', drink: '#eef1f4', art: 'stack', price: 178 },
  { pk: 'goods', n: 'ごみ袋45L', b: 'よご', s: '45枚', k: 'bag', w: 0.135, h: 0.175, d: 0.05, g: ['#3f4a38', '#22281e'], ink: '#e8f0d8', cap: '#8fa07a', drink: '#5c6a52', art: 'stack', price: 248 },
  { n: 'やわらかトイレットペーパー', b: 'Y・M', s: '12ロール', k: 'tub', w: 0.15, h: 0.13, d: 0.15, g: ['#fbf7ee', '#e2d4bd'], ink: '#5a4626', cap: '#4a90c8', drink: '#f6f1e6', art: 'stack', price: 598 },
  { n: 'キッチンタオル2組', b: 'Y・M', s: '2ロール', k: 'carton', w: 0.13, h: 0.135, d: 0.07, g: ['#f4f8fb', '#cfe0ee'], ink: '#1b4a6e', cap: '#68b6e0', drink: '#f7f9f6', art: 'stack', price: 228 },
  { pk: 'goods', n: '不織布マスク10枚', b: 'かお', s: '10枚', k: 'bag', w: 0.145, h: 0.16, d: 0.045, g: ['#f2f6f8', '#bcd2dc'], ink: '#22485a', cap: '#7fb0c8', drink: '#e8eef2', art: 'bubble', price: 328 },
  { n: 'ペットシーツ20枚', b: 'いぬ', s: '20枚', k: 'carton', w: 0.2, h: 0.09, d: 0.085, g: ['#fdf6e6', '#dcc08a'], ink: '#6a4a12', cap: '#c88a3a', drink: '#f6ecd6', art: 'stack', price: 498 },
  { n: '乾電池 単4 4本', b: 'Y・M', s: '4本', k: 'tray', w: 0.092, h: 0.05, d: 0.062, g: ['#2b3a52', '#141c2a'], ink: '#f2e9c8', cap: '#e0b23a', drink: '#3a4a66', art: 'battery', price: 298 },
  { n: 'LEDボール電球', b: 'あか', s: '60W形', k: 'can', w: 0.062, h: 0.112, d: 0.062, g: ['#f7f9fb', '#d2dbe4'], ink: '#1c2a3a', cap: '#e6b422', drink: '#f8f2d0', art: 'bolt', price: 448 },
  { n: '消臭スプレー', b: 'きり', s: '400ml', k: 'can', w: 0.066, h: 0.19, d: 0.066, g: ['#eef7f2', '#9ecfbe'], ink: '#12503a', cap: '#2f8f6a', drink: '#dff0e6', art: 'spray', price: 498 },
  { n: '制汗スプレー', b: 'ひや', s: '150ml', k: 'can', w: 0.056, h: 0.16, d: 0.056, g: ['#e8f4fb', '#7fb6dd'], ink: '#0b4670', cap: '#2f9fd8', drink: '#cfe9f8', art: 'spray', price: 548 },
  { n: '虫よけスプレー', b: 'まぶ', s: '200ml', k: 'can', w: 0.064, h: 0.175, d: 0.064, g: ['#f6fbe8', '#bcd86a'], ink: '#3a5a12', cap: '#7ab01f', drink: '#e8f4c0', art: 'spray', price: 528 },
  { n: 'ハンドクリーム', b: 'しお', s: '60g', k: 'tube', w: 0.042, h: 0.14, d: 0.03, g: ['#fbf3ea', '#e8c49a'], ink: '#6a4018', cap: '#c98a3a', drink: '#f8ecd8', art: 'paste', price: 398 },
  { n: '日焼け止め蜜', b: 'ひかり', s: '50g', k: 'tube', w: 0.046, h: 0.155, d: 0.032, g: ['#fff8e2', '#f2cf5a'], ink: '#6a4a08', cap: '#e8a01c', drink: '#fdf0c0', art: 'paste', price: 698 },
  { n: 'コンタクト洗浄液', b: 'めぶ', s: '500ml', k: 'bottle', w: 0.06, h: 0.15, d: 0.055, g: ['#eef8fb', '#a8d8e4'], ink: '#115a6a', cap: '#3fb4c8', drink: '#dcf2f8', art: 'drop', price: 780 },
  { n: '綿棒180本', b: 'みみ', s: '180本', k: 'tub', w: 0.072, h: 0.125, d: 0.072, g: ['#fbf8f4', '#e2dcd0'], ink: '#3a3630', cap: '#c8b8a0', drink: '#f6f2ea', art: 'bubble', price: 218 },
  { pk: 'goods', n: '手拭い木綿', b: 'てふ', s: '1枚', k: 'bag', w: 0.12, h: 0.15, d: 0.035, g: ['#eaf2f8', '#4a86b4'], ink: '#0d3a5a', cap: '#2f6a98', drink: '#c8dcec', art: 'towel', price: 350 },
  { pk: 'goods', n: '靴下 白3足', b: 'Y・M', s: '23-25cm', k: 'bag', w: 0.118, h: 0.145, d: 0.04, g: ['#f8f8f6', '#d8dade'], ink: '#2a2e36', cap: '#8a94a2', drink: '#f2f2f0', art: 'towel', price: 550 },

  // ---- 129..138 補充:乳・総菜・雑誌 ---------------------------------------
  { n: '無糖豆乳', b: 'だい', s: '200ml', k: 'bottle', w: 0.062, h: 0.185, d: 0.058, g: ['#f8f6ec', '#dfe0c8'], ink: '#4a4a26', cap: '#3f7fb8', drink: '#f6f3e4', art: 'milk', price: 198 },
  { n: 'ギリシャ風ヨーグルト', b: 'つく', s: '150g', k: 'tub', w: 0.09, h: 0.09, d: 0.09, g: ['#f8fbfd', '#cfe2ee'], ink: '#14486a', cap: '#3fa0d8', drink: '#f6f9fb', art: 'milk', price: 258 },
  { n: '杏仁風プリン', b: 'あん', s: '160g', k: 'tub', w: 0.088, h: 0.086, d: 0.088, g: ['#fdf6e8', '#f0dcae'], ink: '#7a5410', cap: '#e8b422', drink: '#faf0d8', art: 'swirl', price: 268 },
  { n: '照り焼きチキンバゲット', b: 'Y・M', s: '1本', k: 'sandwich', w: 0.155, h: 0.05, d: 0.07, g: ['#f6e2c0', '#d8a05a'], ink: '#6a3a08', cap: '#f2e8d8', drink: '#f8ecd4', art: 'salmon', price: 340 },
  { n: 'ポテトサラダ', b: 'Y・M', s: '160g', k: 'tray', w: 0.13, h: 0.046, d: 0.11, g: ['#f8f2d8', '#e2d09a'], ink: '#5a4a14', cap: '#e8eef4', drink: '#f6f0d0', art: 'bento', price: 320 },
  { n: '厚焼き玉子', b: 'Y・M', s: '1/2本', k: 'tray', w: 0.125, h: 0.044, d: 0.09, g: ['#fdf3d0', '#f0d06a'], ink: '#6a5010', cap: '#f4ecd0', drink: '#faeab8', art: 'egg', price: 198 },
  { n: 'ヨリコミ 少年篇', b: 'Y', s: 'JC440', k: 'book', w: 0.118, h: 0.178, d: 0.03, g: ['#f6f0e2', '#dcc89a'], ink: '#1a1410', cap: '#2f7fd0', drink: '#e8e2d2', art: 'bolt', price: 440 },
  { n: 'ヨリコミ 青年篇', b: 'Y', s: 'JC580', k: 'book', w: 0.12, h: 0.18, d: 0.034, g: ['#efeae2', '#b8ada0'], ink: '#12100e', cap: '#c9382f', drink: '#e0d8c8', art: 'press', price: 580 },
  { n: '週刊グルメ', b: 'GRME', s: '690', k: 'book', w: 0.212, h: 0.285, d: 0.014, g: ['#f8eee2', '#e0b888'], ink: '#5a2a08', cap: '#e07a2a', drink: '#f4e6d2', art: 'noodle', price: 690 },
  { n: '月刊ヨリ服', b: 'FASH', s: '780', k: 'book', w: 0.215, h: 0.29, d: 0.018, g: ['#f6eef4', '#d8b0cc'], ink: '#5a1040', cap: '#d86aa8', drink: '#f2e2ec', art: 'press', price: 780 },

  // ---- 139..168 定番スナック・即席めん ------------------------------------
  // These are brand *families*, not a grab bag: one maker, one ribbon colour, one
  // layout, and the flavour carries the difference. That is what a real お菓子
  // gondola looks like, and what a shuffled pool of unrelated SKUs never gives.
  { n: 'ポテ星 うましお', b: 'ポテ星', s: '75g', k: 'bag', w: 0.172, h: 0.238, d: 0.112, g: ['#ffe000', '#e0a01a'], ink: '#3a2a06', cap: '#c9382f', drink: '#e8c040', art: 'chip', price: 168 },
  { n: 'ポテ星 濃バター', b: 'ポテ星', s: '72g', k: 'bag', w: 0.17, h: 0.235, d: 0.109, g: ['#ffe000', '#d8a83a'], ink: '#4a3008', cap: '#c9382f', drink: '#e8c86a', art: 'chip', price: 178 },
  { n: 'ポテ星 のりしお', b: 'ポテ星', s: '70g', k: 'bag', w: 0.17, h: 0.235, d: 0.109, g: ['#078846', '#0f2a16'], ink: '#e8f6d8', cap: '#c9382f', drink: '#2a5a30', art: 'weed', price: 172 },
  { n: 'ポテ星 焦がし醤油', b: 'ポテ星', s: '72g', k: 'bag', w: 0.17, h: 0.235, d: 0.109, g: ['#ca6418', '#3a1d0e'], ink: '#f8e8c8', cap: '#c9382f', drink: '#6a3a14', art: 'chip', price: 175 },
  { n: 'ポテ星 コンソメ', b: 'ポテ星', s: '75g', k: 'bag', w: 0.172, h: 0.238, d: 0.112, g: ['#ca6418', '#c05a10'], ink: '#3a1e04', cap: '#c9382f', drink: '#e8a83a', art: 'chip', price: 168 },
  { n: 'ポテ星 旨辛チリ', b: 'ポテ星', s: '68g', k: 'bag', w: 0.168, h: 0.232, d: 0.107, g: ['#cf1a21', '#8a1408'], ink: '#fde8d8', cap: '#c9382f', drink: '#d84a20', art: 'pepper', price: 172 },
  { n: 'ポテ星 とろけるチーズ', b: 'ポテ星', s: '66g', k: 'bag', w: 0.17, h: 0.235, d: 0.109, g: ['#ffad08', '#e09a1a'], ink: '#4a2e06', cap: '#c9382f', drink: '#f0c83a', art: 'cheese', price: 182 },
  { n: 'ポテ星 紅いも', b: 'ポテ星', s: '70g', k: 'bag', w: 0.168, h: 0.232, d: 0.107, g: ['#94329e', '#7a2a62'], ink: '#fde8f4', cap: '#c9382f', drink: '#b05a90', art: 'plum', price: 178 },
  { n: 'ポテ星 わさび', b: 'ポテ星', s: '60g', k: 'bag', w: 0.165, h: 0.228, d: 0.104, g: ['#078846', '#5a8a24'], ink: '#1c3008', cap: '#c9382f', drink: '#8ab84a', art: 'leaf', price: 175 },
  { n: 'ポテ星 大盛塩', b: 'ポテ星', s: '140g', k: 'bag', w: 0.185, h: 0.252, d: 0.124, g: ['#ffe000', '#cfa83a'], ink: '#3a2a06', cap: '#c9382f', drink: '#e8d06a', art: 'chip', price: 288 },
  { n: 'ぽり星 えび塩', b: 'ぽり星', s: '68g', k: 'bag', w: 0.152, h: 0.238, d: 0.078, g: ['#f0d08a', '#c8860f'], ink: '#4a2c06', cap: '#e0a52a', drink: '#e8c878', art: 'shrimp', price: 158 },
  { n: 'ぽり星 バター醤油', b: 'ぽり星', s: '70g', k: 'bag', w: 0.15, h: 0.235, d: 0.076, g: ['#e8c06a', '#a8621a'], ink: '#f8ecd0', cap: '#e0a52a', drink: '#d8a84a', art: 'shrimp', price: 162 },
  { n: 'ヨリビス 発酵バター', b: 'ヨリビス', s: '12枚', k: 'box', pk: 'win', w: 0.16, h: 0.205, d: 0.062, g: ['#f2e2c0', '#c9a45a'], ink: '#4a2e08', cap: '#c9382f', drink: '#e8d0a0', art: 'biscuit', price: 228 },
  { n: 'ヨリビス チョコチップ', b: 'ヨリビス', s: '10枚', k: 'box', pk: 'win', w: 0.158, h: 0.202, d: 0.06, g: ['#d8b884', '#8a5a2a'], ink: '#f6e8cc', cap: '#5a3a1c', drink: '#c8a878', art: 'cookie', price: 218 },
  { n: 'ヨリビス ショート', b: 'ヨリビス', s: '9個', k: 'box', pk: 'win', w: 0.155, h: 0.2, d: 0.058, g: ['#f6ead2', '#d8b884'], ink: '#5a3a12', cap: '#e8a0b4', drink: '#f0e0c0', art: 'biscuit', price: 238 },
  { n: 'とけ星 ミルク', b: 'とけ星', s: '42g', k: 'box', w: 0.115, h: 0.165, d: 0.038, g: ['#e8d8b8', '#b08a5a'], ink: '#3a2408', cap: '#7fb0d8', drink: '#e8dcc0', art: 'choco', price: 188 },
  { n: 'とけ星 ビター', b: 'とけ星', s: '42g', k: 'box', w: 0.115, h: 0.165, d: 0.038, g: ['#5a3a24', '#2a1408'], ink: '#f6e4cc', cap: '#c9382f', drink: '#4a2a16', art: 'choco', price: 198 },
  { n: 'のり星 味付けのり', b: 'のり星', s: '8枚', k: 'box', w: 0.13, h: 0.175, d: 0.045, g: ['#1c3a24', '#0a1c10'], ink: '#e8f6d8', cap: '#e0a52a', drink: '#2a5a30', art: 'weed', price: 268 },
  { n: '星キャン ソーダ', b: '星キャン', s: '58g', k: 'bag', w: 0.13, h: 0.21, d: 0.07, g: ['#bfe4f0', '#7ab8d0'], ink: '#0f3a4a', cap: '#e85a8a', drink: '#cfeaf4', art: 'candy', price: 148 },
  { n: 'ワファー バニラ', b: 'とけ星', s: '18本', k: 'box', w: 0.12, h: 0.19, d: 0.045, g: ['#f6e8c8', '#d8b06a'], ink: '#4a3008', cap: '#8a5a3a', drink: '#f0dcb0', art: 'wafer', price: 168 },
  // 袋麺: a wide flat two-serving bag, photographed as a bowl with a chopstick lift.
  { n: 'ヨリメン 醤油', b: 'ヨリメン', s: '2食入', k: 'bag', w: 0.175, h: 0.24, d: 0.085, g: ['#e8b84a', '#a86a1a'], ink: '#3a2004', cap: '#c9382f', drink: '#e8c060', art: 'ramen', price: 198 },
  { n: 'ヨリメン みそ', b: 'ヨリメン', s: '2食入', k: 'bag', w: 0.175, h: 0.24, d: 0.085, g: ['#d8963a', '#8a4a12'], ink: '#f8e8cc', cap: '#c9382f', drink: '#d8a040', art: 'ramen', price: 208 },
  { n: 'ヨリメン 塩', b: 'ヨリメン', s: '2食入', k: 'bag', w: 0.172, h: 0.238, d: 0.083, g: ['#f0ead8', '#c8bfa0'], ink: '#3a3418', cap: '#3f7fb8', drink: '#f0e8d0', art: 'ramen', price: 198 },
  { n: 'ヨリメン 豚骨', b: 'ヨリメン', s: '2食入', k: 'bag', w: 0.175, h: 0.24, d: 0.085, g: ['#f6efe0', '#d0c0a0'], ink: '#2a2418', cap: '#c9382f', drink: '#f6f0e4', art: 'ramen', price: 228 },
  { n: 'ヨリメン カレー', b: 'ヨリメン', s: '2食入', k: 'bag', w: 0.172, h: 0.238, d: 0.083, g: ['#e0a02a', '#8a5a10'], ink: '#f8ecd0', cap: '#e0a52a', drink: '#e8b83a', art: 'ramen', price: 218 },
  { n: 'ヨリメン 坦々', b: 'ヨリメン', s: '2食入', k: 'bag', w: 0.172, h: 0.238, d: 0.083, g: ['#c8482a', '#6a1e10'], ink: '#fde8d8', cap: '#e8a01c', drink: '#c8502a', art: 'ramen', price: 228 },
  { n: 'カップヨリメン 醤油', b: 'ヨリメン', s: '92g', k: 'cup', w: 0.098, h: 0.108, d: 0.098, g: ['#e8b84a', '#a86a1a'], ink: '#3a2004', cap: '#c9382f', drink: '#e8c060', art: 'ramen', price: 168 },
  { n: 'カップヨリメン 豚骨', b: 'ヨリメン', s: '88g', k: 'cup', w: 0.098, h: 0.108, d: 0.098, g: ['#f6efe0', '#d0bfa0'], ink: '#2a2418', cap: '#c9382f', drink: '#f6f0e4', art: 'ramen', price: 178 },
  { n: 'カップヨリメン カレー', b: 'ヨリメン', s: '90g', k: 'cup', w: 0.098, h: 0.108, d: 0.098, g: ['#e0a02a', '#8a5a10'], ink: '#f8ecd0', cap: '#e0a52a', drink: '#e8b83a', art: 'ramen', price: 175 },
  { n: 'カップヨリメン えびみそ', b: 'ヨリメン', s: '94g', k: 'cup', w: 0.098, h: 0.108, d: 0.098, g: ['#f0c08a', '#c06a2a'], ink: '#4a1e08', cap: '#e8573a', drink: '#f0d0a0', art: 'ramen', price: 182 },

  // ---- 169..174 桶形ポテトスナック ---------------------------------------
  // The canister line of the same maker as the bags: identical ribbon colour,
  // identical plate, one flavour each. They are the tallest thing on a chip
  // gondola and the only package in the store whose print is a single vertical
  // column, which is why they get their own archetype instead of a cup.
  { n: 'ポテ星桶 クラシック', b: 'ポテ星', s: '62g', k: 'stick', w: 0.072, h: 0.208, d: 0.072, g: ['#f7d24f', '#c98a12'], ink: '#3a2a06', cap: '#c9382f', drink: '#e8c040', art: 'chip', price: 168 },
  { n: 'ポテ星桶 うましお', b: 'ポテ星', s: '58g', k: 'stick', w: 0.072, h: 0.208, d: 0.072, g: ['#f8ecc8', '#d9b95a'], ink: '#4a3a10', cap: '#c9382f', drink: '#f0e0b0', art: 'chip', price: 168 },
  { n: 'ポテ星桶 のりしお', b: 'ポテ星', s: '56g', k: 'stick', w: 0.072, h: 0.208, d: 0.072, g: ['#2f5a3a', '#0d2414'], ink: '#e8f6d8', cap: '#c9382f', drink: '#2a5a30', art: 'weed', price: 172 },
  { n: 'ポテ星桶 コンソメ', b: 'ポテ星', s: '60g', k: 'stick', w: 0.072, h: 0.208, d: 0.072, g: ['#f0a52a', '#a8480a'], ink: '#3a1e04', cap: '#c9382f', drink: '#e8a83a', art: 'chip', price: 168 },
  { n: 'ポテ星桶 濃厚チーズ', b: 'ポテ星', s: '54g', k: 'stick', w: 0.072, h: 0.208, d: 0.072, g: ['#f6d84a', '#d8961a'], ink: '#4a2e06', cap: '#8a3f9a', drink: '#f0c83a', art: 'cheese', price: 182 },
  { n: 'ポテ星桶 わさび', b: 'ポテ星', s: '52g', k: 'stick', w: 0.072, h: 0.208, d: 0.072, g: ['#a8d05a', '#4f7a1e'], ink: '#1c3008', cap: '#3a7a3a', drink: '#8ab84a', art: 'leaf', price: 175 },

  // ---- 175..178 冷蔵蛋白: 真空パック --------------------------------------
  // The only package in the store that is a flat glossy slab rather than a bag,
  // a box or a cup. Film-tight, corners clipped, the product pressed against the
  // window, so the print is a photograph with a band over it rather than art.
  { n: '厚切ハム', b: 'Y・M', s: '4枚', k: 'vac', w: 0.132, h: 0.116, d: 0.028, g: ['#f7ded4', '#d98a72'], ink: '#8a2418', cap: '#c9382f', drink: '#e8a894', art: 'ham', price: 268 },
  { n: 'チキンウインナー', b: 'ヨリミチ', s: '4本', k: 'vac', w: 0.126, h: 0.142, d: 0.032, g: ['#f8e6c8', '#d4703a'], ink: '#6a2a08', cap: '#e0a52a', drink: '#dc9464', art: 'sausage', price: 238 },
  { n: 'あらびきソーセージ', b: 'ヨリミチ', s: '3本', k: 'vac', w: 0.124, h: 0.138, d: 0.034, g: ['#f2d4ac', '#a8542a'], ink: '#f8e8cc', cap: '#8a3f9a', drink: '#c47a4c', art: 'sausage', price: 318 },
  { n: 'スモークベーコン', b: 'Y・M', s: '3枚', k: 'vac', w: 0.13, h: 0.112, d: 0.026, g: ['#efd2a8', '#8e4a22'], ink: '#3c1a08', cap: '#c9382f', drink: '#b8663a', art: 'ham', price: 348 },

  // ---- 179..181 果実ゼリー: 透明カップ ------------------------------------
  // A domed foil lid over a clear cup, so the print's whole job is the fruit
  // suspended in the gel. Same tub archetype as the yoghurts, different lid.
  { n: '果実ゼリー 白桃', b: 'たま', s: '180g', k: 'tub', pp: 'jelly', w: 0.078, h: 0.086, d: 0.078, g: ['#fdeaf0', '#f3a8c4'], ink: '#9c2f5e', cap: '#e85a8a', drink: '#fbcfdd', art: 'peach', price: 168 },
  { n: '果実ゼリー ぶどう', b: 'たま', s: '180g', k: 'tub', pp: 'jelly', w: 0.078, h: 0.086, d: 0.078, g: ['#f0e6fa', '#b183d8'], ink: '#43186e', cap: '#6d3aa0', drink: '#d9c2ee', art: 'grape', price: 168 },
  { n: '果実ゼリー みかん', b: 'たま', s: '180g', k: 'tub', pp: 'jelly', w: 0.078, h: 0.086, d: 0.078, g: ['#fff2dc', '#f5b445'], ink: '#93490a', cap: '#e08a1e', drink: '#fbd79a', art: 'orange', price: 158 },

  // ---- 182..184 飲むゼリー: spout pouch ----------------------------------
  { n: '飲むゼリー 白桃', b: 'あさ', s: '180g', k: 'spout', w: 0.078, h: 0.162, d: 0.044, g: ['#fdeef4', '#eeb3c9'], ink: '#9c3059', cap: '#e85a8a', drink: '#f8dbe6', art: 'peach', price: 158 },
  { n: '飲むゼリー ヨーグルト', b: 'あさ', s: '180g', k: 'spout', w: 0.078, h: 0.162, d: 0.044, g: ['#f9f6ee', '#dbe6ef'], ink: '#2a5f9e', cap: '#4a86c4', drink: '#f4efe2', art: 'milk', price: 148 },
  { n: '飲むゼリー マンゴー', b: 'あさ', s: '180g', k: 'spout', w: 0.078, h: 0.162, d: 0.044, g: ['#fff2d4', '#f0aa2e'], ink: '#8a4a06', cap: '#e08a1e', drink: '#fbd98c', art: 'mango', price: 168 },

  // ---- 185..187 ジャーキー: マットパウチ ----------------------------------
  // Matte kraft-front stand-up pouches: the anti-gloss. Three of these in a row
  // read as a protein corner, which is what the entrance wall was missing.
  { n: '熟成ビーフジャーキー', b: 'やく', s: '42g', k: 'bag', pp: 'jerky', w: 0.118, h: 0.176, d: 0.058, g: ['#a8734a', '#5c351c'], ink: '#ffeec8', cap: '#c9382f', drink: '#9c4a2c', art: 'jerky', price: 428 },
  { n: 'はちみつジャーキー', b: 'やく', s: '40g', k: 'bag', pp: 'jerky', w: 0.118, h: 0.176, d: 0.058, g: ['#d3a458', '#7c4a1e'], ink: '#fff6dc', cap: '#e0a52a', drink: '#c08a3c', art: 'jerky', price: 448 },
  { n: '豚あぶりジャーキー', b: 'やく', s: '45g', k: 'bag', pp: 'jerky', w: 0.118, h: 0.176, d: 0.058, g: ['#c2603f', '#6e2614'], ink: '#ffe4c4', cap: '#e8573a', drink: '#b8492e', art: 'jerky', price: 398 },

  // ---- 188..191 チョコ: 板 / 袋 -------------------------------------------
  { n: 'なまチョコミルク', b: 'とけ星', s: '26粒', k: 'box', pp: 'bar', w: 0.086, h: 0.158, d: 0.019, g: ['#f0dcb4', '#a2703c'], ink: '#5a3416', cap: '#7fb0d8', drink: '#c09a6a', art: 'choco', price: 218 },
  { n: 'なまチョコ88%', b: 'とけ星', s: '24粒', k: 'box', pp: 'bar', w: 0.086, h: 0.158, d: 0.019, g: ['#6a4028', '#33190e'], ink: '#f2d9ae', cap: '#c9382f', drink: '#5c3520', art: 'choco', price: 248 },
  { n: 'カカオボール', b: 'とけ星', s: '52g', k: 'bag', w: 0.134, h: 0.196, d: 0.07, g: ['#9a6538', '#4a2612'], ink: '#ffeccb', cap: '#e0a52a', drink: '#8a5a34', art: 'choco', price: 178 },
  { n: 'プレッツェルチョコ', b: 'とけ星', s: '48g', k: 'bag', w: 0.134, h: 0.196, d: 0.07, g: ['#d9a55e', '#7a4416'], ink: '#fff1d4', cap: '#8a3f9a', drink: '#c08a4a', art: 'cookie', price: 188 },

  // ---- 192..195 干脆面: 一口サイズのもっちり麺 ----------------------------
  // Eaten dry out of the packet, so the bag is small and squat and the food
  // photo is a broken noodle block with the seasoning dust on it.
  { n: 'ガリ麺 醤油', b: 'ヨリミチ食品', s: '72g', k: 'bag', w: 0.122, h: 0.172, d: 0.056, g: ['#e8b84a', '#9a5a12'], ink: '#3a1e04', cap: '#c9382f', drink: '#d8a94a', art: 'noodleblock', claim: '醤油だれ直がけ', price: 128 },
  { n: 'ガリ麺 のり塩', b: 'ヨリミチ食品', s: '68g', k: 'bag', w: 0.122, h: 0.172, d: 0.056, g: ['#4a8a5e', '#1d4d2e'], ink: '#f0fada', cap: '#3a7a3a', drink: '#3a7a4a', art: 'noodleblock', claim: '青のりしお味', price: 128 },
  { n: 'ガリ麺 コンソメ', b: 'ヨリミチ食品', s: '70g', k: 'bag', w: 0.122, h: 0.172, d: 0.056, g: ['#f0a52a', '#8a3a06'], ink: '#fff0d0', cap: '#e8573a', drink: '#e09a2a', art: 'noodleblock', claim: 'コンソメまるごと', price: 132 },
  { n: 'ガリ麺 わさび', b: 'ヨリミチ食品', s: '66g', k: 'bag', w: 0.122, h: 0.172, d: 0.056, g: ['#a8d05a', '#3f6a14'], ink: '#12280a', cap: '#3a7a3a', drink: '#8ab84a', art: 'noodleblock', claim: 'ツーンとわさび', price: 138 },

  // ---- 196..201 飲料 第二弾: the five PET finishes ------------------------
  // Each of these is a different bottle silhouette *and* a different label
  // layout, which is the whole point: the drinks run used to be one shape in
  // twenty colours.
  { n: '茉莉緑茶', b: 'Y・M', s: '500ml', k: 'bottle', bs: 'tea', lp: 'vertical', w: 0.062, h: 0.216, d: 0.062, g: ['#f4f8e6', '#cfe4a8'], ink: '#2c5c22', cap: '#4a8a3a', drink: '#a8c46a', art: 'jasmine', price: 148 },
  { n: '岩ウーロン', b: 'いわ', s: '500ml', k: 'bottle', bs: 'tea', lp: 'vertical', w: 0.062, h: 0.216, d: 0.062, g: ['#eef3f6', '#c4d3dd'], ink: '#1d3a4a', cap: '#2f6a72', drink: '#8a5a2a', art: 'leaf', price: 152 },
  { n: 'Y-ライム', b: 'Y', s: '500ml', k: 'bottle', bs: 'cola', lp: 'fresh', w: 0.066, h: 0.208, d: 0.066, g: ['#d8f0c8', '#3f8a3a'], ink: '#f6ffe8', cap: '#2f7a3c', drink: '#cfe8bc', art: 'lime', price: 150 },
  { n: 'Y-クリア', b: 'Y', s: '500ml', k: 'bottle', bs: 'cola', lp: 'script', w: 0.066, h: 0.208, d: 0.066, g: ['#eaf6fb', '#8fc8e0'], ink: '#0b4f7a', cap: '#2f8fd0', drink: '#dff0f8', art: 'bubble', price: 148 },
  { n: 'モリノブラック 大', b: 'モリノ', s: '900ml', k: 'bottle', bs: 'sport', lp: 'ribbon', w: 0.072, h: 0.215, d: 0.072, g: ['#2b1d14', '#120a06'], ink: '#f2dcae', cap: '#8a5a2a', drink: '#2f1a0e', art: 'bean', price: 168 },
  { n: '豆平牛乳 PET', b: '豆平', s: '900ml', k: 'bottle', bs: 'milk', lp: 'dairy', w: 0.077, h: 0.232, d: 0.077, g: ['#f8fbfd', '#d6e6f4'], ink: '#12468a', cap: '#2a6ec0', drink: '#f6f7f6', art: 'milk', price: 238 },

  // ---- 202..204 the three that make the entrance wall's boards come out even --
  { n: '果実ゼリー りんご', b: 'たま', s: '180g', k: 'tub', pp: 'jelly', w: 0.078, h: 0.086, d: 0.078, g: ['#f4fae4', '#cfe08a'], ink: '#4a6a1a', cap: '#8ab84a', drink: '#e8f2c8', art: 'apple', price: 158 },
  { n: '豆平飲むヨーグルト', b: '豆平', s: '180g', k: 'spout', w: 0.078, h: 0.162, d: 0.044, g: ['#f7fbfd', '#cfe2f0'], ink: '#1b4f7a', cap: '#4a86c4', drink: '#f6f2e8', art: 'milk', price: 158 },
  { n: '粗挽き胡椒ハム', b: 'Y・M', s: '4枚', k: 'vac', w: 0.132, h: 0.116, d: 0.028, g: ['#f2dcc8', '#c07a58'], ink: '#4a2410', cap: '#8a3f9a', drink: '#d89a7a', art: 'ham', price: 288 },

  // ---- 205..208 苏打饼干: 四角シーンの平袋 --------------------------------
  // A soda cracker is sold in a flat sleeve, not a gas-filled chip bag: wide,
  // short and thin, because the contents are stacked biscuits rather than a
  // pillow of air. Four flavours of one maker in the four colours the range
  // really ships in — cobalt for salt, burnt orange for shiitake, gold for
  // butter, green for seaweed — so the board reads as one family at three
  // metres and as four distinct products at half a metre.
  // Names, maker and artwork here are invented; only the bag's form factor,
  // label zoning and print grammar follow the real category.
  { n: 'ソーダ亭 塩', b: 'ヨリミチ製菓', s: '115g', k: 'bag', w: 0.152, h: 0.198, d: 0.046, g: ['#2f86d6', '#0e3f6e'], ink: '#f4f9ff', cap: '#f2c318', drink: '#cfe6fb', art: 'cracker', claim: '藻塩だけの塩気', price: 218 },
  { n: 'ソーダ亭 椎茸', b: 'ヨリミチ製菓', s: '112g', k: 'bag', w: 0.152, h: 0.198, d: 0.046, g: ['#c8501e', '#6d2408'], ink: '#fff0d8', cap: '#f2d24a', drink: '#d8875a', art: 'cracker', claim: '国産椎茸だし香る', price: 228 },
  { n: 'ソーダ亭 バター', b: 'ヨリミチ製菓', s: '110g', k: 'bag', w: 0.152, h: 0.198, d: 0.046, g: ['#f0b01e', '#a05a06'], ink: '#3a2204', cap: '#e8573a', drink: '#f6d98a', art: 'cracker', price: 238 },
  { n: 'ソーダ亭 海苔', b: 'ヨリミチ製菓', s: '108g', k: 'bag', w: 0.152, h: 0.198, d: 0.046, g: ['#1f9a5a', '#0b4a34'], ink: '#eafff2', cap: '#e8d84a', drink: '#7fc8a0', art: 'cracker', claim: '有明産のり使用', price: 228 },
  { n: 'ポテト スモークBBQ', b: 'ポテト', s: '75g', k: 'bag', w: 0.172, h: 0.238, d: 0.112, g: ['#ca6418', '#682608'], ink: '#fff1d4', cap: '#6c2114', drink: '#cf7423', art: 'chip', price: 188 },
  { n: 'ポテト サワークリームオニオン', b: 'ポテト', s: '70g', k: 'bag', w: 0.17, h: 0.235, d: 0.109, g: ['#0c63d5', '#153675'], ink: '#fffbea', cap: '#194d98', drink: '#67a4e4', art: 'chip', price: 198 },

  // ---- 211..213 用户参考包装: 专用高清印刷与立体轮廓 ---------------------
  { n: 'たこせん', b: 'えびせん屋台村', s: '55g', k: 'refbag', ref: 'takoyaki', w: 0.142, h: 0.218, d: 0.072, g: ['#2f5f9a', '#e98aa8'], ink: '#fff8e8', cap: '#f2d24a', drink: '#2f5f9a', art: 'shrimp', price: 198 },
  { n: 'クリームラーメン', b: 'icio', s: '88g', k: 'refpouch', ref: 'noodle', w: 0.116, h: 0.224, d: 0.062, g: ['#f2d7b5', '#e98aa8'], ink: '#7a3a5a', cap: '#fff7e8', drink: '#f2d7b5', art: 'ramen', price: 228 },
  { n: '炭烤牛肉', b: 'FOODIES', s: '120g', k: 'refvac', ref: 'beef', w: 0.192, h: 0.116, d: 0.034, g: ['#b51f2b', '#7f1018'], ink: '#fff4df', cap: '#f2c24a', drink: '#b51f2b', art: 'ham', price: 398 },
];

SKUS.forEach((s, i) => {
  s._i = i;
  // Geometry and stockSlot share d, so normalize once to keep both rows inside the shelf.
  if (s.k === 'bag' && !s.pk) s.d = Math.max(s.d, Math.ceil(s.w * 560) / 1000);
});

export function getSku(index) { return SKUS[index]; }

export function isSnackSku(sku) {
  if (!sku) return false;
  if (sku.ref) return sku.ref === 'takoyaki';
  return sku.k === 'bag' && (!sku.pk || (sku._i >= 139 && sku._i <= 148) || sku._i === 209 || sku._i === 210);
}

// ------------------------------------------------------------- pictograms
// One small drawn mark per flavour family. This is what makes a label read as a
// specific product instead of a coloured rectangle.

const ART = {
  leaf(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x, y - s * 0.5);
    ctx.quadraticCurveTo(x + s * 0.55, y - s * 0.2, x + s * 0.1, y + s * 0.55);
    ctx.quadraticCurveTo(x - s * 0.5, y + s * 0.1, x, y - s * 0.5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.beginPath(); ctx.moveTo(x - s * 0.12, y + s * 0.4); ctx.lineTo(x + s * 0.2, y - s * 0.34); ctx.stroke();
  },
  weed(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    for (let i = 0; i < 4; i++) {
      const a = i * 1.6;
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * s * 0.24, y + Math.sin(a) * s * 0.2, s * 0.3, s * 0.16, a, 0, 6.3);
      ctx.fill();
    }
  },
  drop(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x, y - s * 0.55);
    ctx.quadraticCurveTo(x + s * 0.45, y + s * 0.1, x, y + s * 0.5);
    ctx.quadraticCurveTo(x - s * 0.45, y + s * 0.1, x, y - s * 0.55);
    ctx.fill();
  },
  orange(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(x, y, s * 0.45, 0, 6.3); ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, s * 0.45, 0, 6.3); ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = Math.max(1, s * 0.045);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 6.283;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * s * 0.5, y + Math.sin(a) * s * 0.5); ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = '#2f7a3c';
    ctx.beginPath(); ctx.ellipse(x + s * 0.2, y - s * 0.5, s * 0.18, s * 0.09, -0.5, 0, 6.3); ctx.fill();
  },
  tomato(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x, y + s * 0.05, s * 0.46, s * 0.4, 0, 0, 6.3); ctx.fill();
    ctx.fillStyle = '#2f7a3c';
    for (let i = 0; i < 5; i++) {
      const a = -1.57 + i * 1.257;
      ctx.beginPath();
      ctx.moveTo(x, y - s * 0.3);
      ctx.lineTo(x + Math.cos(a) * s * 0.34, y - s * 0.3 + Math.sin(a) * s * 0.24);
      ctx.lineTo(x + Math.cos(a + 0.3) * s * 0.1, y - s * 0.24);
      ctx.fill();
    }
  },
  grape(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    const r = s * 0.16;
    for (const [dx, dy] of [[0, -0.24], [-0.18, 0], [0.18, 0], [0, 0.22], [-0.09, -0.02], [0.09, -0.02]]) {
      ctx.beginPath(); ctx.arc(x + dx * s, y + dy * s, r, 0, 6.3); ctx.fill();
    }
    ctx.strokeStyle = '#4a7a2a'; ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.beginPath(); ctx.moveTo(x, y - s * 0.34); ctx.lineTo(x + s * 0.12, y - s * 0.52); ctx.stroke();
  },
  wheat(ctx, x, y, s, c) {
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1.2, s * 0.07);
    ctx.beginPath(); ctx.moveTo(x, y + s * 0.5); ctx.lineTo(x, y - s * 0.5); ctx.stroke();
    ctx.fillStyle = c;
    for (let i = 0; i < 4; i++) {
      const yy = y - s * 0.42 + i * s * 0.22;
      for (const d of [-1, 1]) {
        ctx.beginPath(); ctx.ellipse(x + d * s * 0.15, yy, s * 0.1, s * 0.16, d * 0.4, 0, 6.3); ctx.fill();
      }
    }
  },
  tea(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x, y + s * 0.18, s * 0.44, s * 0.3, 0, Math.PI, 6.283); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x, y + s * 0.18, s * 0.44, s * 0.14, 0, 0, 6.3); ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, s * 0.06);
    ctx.beginPath(); ctx.moveTo(x + s * 0.4, y + s * 0.05); ctx.lineTo(x + s * 0.6, y + s * 0.2); ctx.stroke();
  },
  spice(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    for (let i = 0; i < 7; i++) {
      ctx.beginPath(); ctx.arc(x + (i - 3) * s * 0.13, y + Math.sin(i * 1.7) * s * 0.2, s * 0.08, 0, 6.3); ctx.fill();
    }
  },
  bean(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    for (const d of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(x + d * s * 0.2, y, s * 0.24, s * 0.34, d * 0.4, 0, 6.3); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = Math.max(1, s * 0.05);
    for (const d of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x + d * s * 0.2, y - s * 0.26); ctx.lineTo(x + d * s * 0.2, y + s * 0.26); ctx.stroke(); }
  },
  milk(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.3, y - s * 0.4); ctx.lineTo(x + s * 0.3, y - s * 0.4);
    ctx.lineTo(x + s * 0.24, y + s * 0.44); ctx.lineTo(x - s * 0.24, y + s * 0.44);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.ellipse(x, y - s * 0.4, s * 0.3, s * 0.1, 0, 0, 6.3); ctx.fill();
  },
  berry(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    for (const [dx, dy] of [[-0.2, 0.05], [0.16, -0.02], [-0.02, 0.26]]) {
      ctx.beginPath(); ctx.arc(x + dx * s, y + dy * s, s * 0.19, 0, 6.3); ctx.fill();
    }
    ctx.fillStyle = '#3a8a3a';
    ctx.beginPath(); ctx.ellipse(x + s * 0.02, y - s * 0.26, s * 0.16, s * 0.07, 0.3, 0, 6.3); ctx.fill();
  },
  cheese(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.42, y + s * 0.3); ctx.lineTo(x + s * 0.42, y + s * 0.3); ctx.lineTo(x, y - s * 0.36);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.arc(x - s * 0.1, y + s * 0.12, s * 0.08, 0, 6.3); ctx.fill();
    ctx.beginPath(); ctx.arc(x + s * 0.14, y + s * 0.02, s * 0.06, 0, 6.3); ctx.fill();
  },
  chip(ctx, x, y, s, c) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.32);
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(0, 0, s * 0.46, s * 0.34, 0, 0, 6.3); ctx.fill();
    // the curl: a shaded lower edge is what turns a disc into a ridged slice
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.beginPath(); ctx.ellipse(0, s * 0.09, s * 0.44, s * 0.17, 0, 0, Math.PI); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    ctx.lineWidth = Math.max(1, s * 0.03);
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * s * 0.15, -s * 0.29);
      ctx.quadraticCurveTo(i * s * 0.15 + s * 0.06, 0, i * s * 0.15, s * 0.29);
      ctx.stroke();
    }
    ctx.restore();
  },
  pepper(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath(); ctx.arc(x + Math.sin(i * 2.3) * s * 0.36, y + Math.cos(i * 1.9) * s * 0.3, s * 0.1, 0, 6.3); ctx.fill();
    }
  },
  corn(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x, y, s * 0.26, s * 0.46, 0, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    for (let r = 0; r < 5; r++) ctx.fillRect(x - s * 0.24, y - s * 0.36 + r * s * 0.17, s * 0.48, s * 0.04);
  },
  nut(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    for (const [dx, dy, rx] of [[-0.22, 0.1, 0.22], [0.18, 0.16, 0.18], [0.02, -0.2, 0.24]]) {
      ctx.beginPath(); ctx.ellipse(x + dx * s, y + dy * s, s * rx, s * rx * 0.8, 0.4, 0, 6.3); ctx.fill();
    }
  },
  shrimp(ctx, x, y, s, c) {
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1.6, s * 0.16); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(x, y, s * 0.34, 0.5, 4.2); ctx.stroke();
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.3, y - s * 0.2); ctx.lineTo(x + s * 0.52, y - s * 0.4); ctx.lineTo(x + s * 0.44, y - s * 0.02);
    ctx.fill();
    ctx.beginPath(); ctx.arc(x - s * 0.24, y - s * 0.24, s * 0.06, 0, 6.3); ctx.fill();
    ctx.lineCap = 'butt';
  },
  noodle(ctx, x, y, s, c) {
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1.2, s * 0.07);
    for (let i = 0; i < 4; i++) {
      const yy = y - s * 0.3 + i * s * 0.2;
      ctx.beginPath();
      ctx.moveTo(x - s * 0.42, yy);
      for (let k = 1; k <= 4; k++) {
        ctx.quadraticCurveTo(x - s * 0.42 + (k - 0.5) * s * 0.21, yy + (k % 2 ? s * 0.1 : -s * 0.1), x - s * 0.42 + k * s * 0.21, yy);
      }
      ctx.stroke();
    }
  },
  // The 泡面 hero shot: a bowl with a chopstick lift. Every noodle package in a
  // Japanese shop is this same picture with a different topping, and it is the one
  // thing a shopper reads at 30 cm, so it gets the whole window.
  ramen(ctx, x, y, s, c, c2, acc) {
    const noodleTone = c || '#f2d79a';
    const broth = c2 || shade(noodleTone, -0.3);
    const rim = acc || '#c9382f';
    ctx.fillStyle = '#f4f0e6';
    ctx.beginPath();
    ctx.moveTo(x - s * 0.5, y - s * 0.04);
    ctx.quadraticCurveTo(x, y + s * 0.6, x + s * 0.5, y - s * 0.04);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.46, y + s * 0.12);
    ctx.quadraticCurveTo(x, y + s * 0.46, x + s * 0.46, y + s * 0.12);
    ctx.lineTo(x + s * 0.42, y + s * 0.2);
    ctx.quadraticCurveTo(x, y + s * 0.52, x - s * 0.42, y + s * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2a2620';
    ctx.beginPath(); ctx.ellipse(x, y - s * 0.04, s * 0.5, s * 0.2, 0, 0, 6.3); ctx.fill();
    ctx.fillStyle = broth;
    ctx.beginPath(); ctx.ellipse(x, y - s * 0.05, s * 0.45, s * 0.16, 0, 0, 6.3); ctx.fill();
    // noodles lying in the broth
    ctx.strokeStyle = noodleTone;
    ctx.lineWidth = Math.max(1, s * 0.045);
    for (let i = 0; i < 4; i++) {
      const yy = y - s * 0.11 + i * s * 0.045;
      ctx.beginPath();
      ctx.moveTo(x - s * 0.36, yy);
      for (let k = 1; k <= 4; k++) {
        ctx.quadraticCurveTo(x - s * 0.36 + (k - 0.5) * s * 0.18, yy + (k % 2 ? s * 0.03 : -s * 0.03),
          x - s * 0.36 + k * s * 0.18, yy);
      }
      ctx.stroke();
    }
    // toppings: chashu, narutomaki, half egg, nori, scallion
    ctx.fillStyle = '#e8d8bc';
    ctx.beginPath(); ctx.ellipse(x - s * 0.22, y - s * 0.07, s * 0.14, s * 0.07, -0.2, 0, 6.3); ctx.fill();
    ctx.strokeStyle = 'rgba(120,70,40,0.6)'; ctx.lineWidth = Math.max(1, s * 0.02);
    ctx.beginPath(); ctx.ellipse(x - s * 0.22, y - s * 0.07, s * 0.14, s * 0.07, -0.2, 0, 6.3); ctx.stroke();
    ctx.fillStyle = '#f8f6f0';
    ctx.beginPath(); ctx.arc(x + s * 0.2, y - s * 0.08, s * 0.09, 0, 6.3); ctx.fill();
    ctx.strokeStyle = rim; ctx.lineWidth = Math.max(1, s * 0.022);
    ctx.beginPath(); ctx.arc(x + s * 0.2, y - s * 0.08, s * 0.05, 0.4, 4.4); ctx.stroke();
    ctx.fillStyle = '#f8f0dc';
    ctx.beginPath(); ctx.ellipse(x + s * 0.02, y + s * 0.02, s * 0.11, s * 0.06, 0.2, 0, 6.3); ctx.fill();
    ctx.fillStyle = '#e8a02a';
    ctx.beginPath(); ctx.ellipse(x + s * 0.02, y + s * 0.02, s * 0.055, s * 0.035, 0.2, 0, 6.3); ctx.fill();
    ctx.fillStyle = '#1c2a1e';
    ctx.fillRect(x - s * 0.44, y - s * 0.2, s * 0.16, s * 0.13);
    ctx.fillStyle = '#5aa63a';
    for (let k = 0; k < 5; k++) {
      ctx.beginPath();
      ctx.arc(x - s * 0.1 + k * s * 0.07, y - s * 0.14 + (k % 2) * s * 0.06, s * 0.022, 0, 6.3);
      ctx.fill();
    }
    // the lift: chopsticks carrying a bundle up out of the bowl
    ctx.strokeStyle = '#8a5a2c';
    ctx.lineWidth = Math.max(1.4, s * 0.035);
    ctx.beginPath(); ctx.moveTo(x + s * 0.1, y - s * 0.52); ctx.lineTo(x + s * 0.44, y - s * 0.9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + s * 0.2, y - s * 0.5); ctx.lineTo(x + s * 0.5, y - s * 0.84); ctx.stroke();
    ctx.strokeStyle = noodleTone;
    ctx.lineWidth = Math.max(1.2, s * 0.04);
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.moveTo(x + s * (0.12 + k * 0.035), y - s * 0.5);
      ctx.quadraticCurveTo(x + s * (0.02 + k * 0.04), y - s * 0.3, x + s * (0.06 + k * 0.05), y - s * 0.1);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.beginPath(); ctx.ellipse(x - s * 0.12, y - s * 0.12, s * 0.16, s * 0.04, -0.3, 0, 6.3); ctx.fill();
  },
  egg(ctx, x, y, s, c) {
    ctx.fillStyle = '#f8f4e8';
    ctx.beginPath(); ctx.ellipse(x, y, s * 0.34, s * 0.42, 0, 0, 6.3); ctx.fill();
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(x, y + s * 0.04, s * 0.19, 0, 6.3); ctx.fill();
  },
  plum(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(x, y, s * 0.36, 0, 6.3); ctx.fill();
    ctx.strokeStyle = '#3a6a2a'; ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.beginPath(); ctx.moveTo(x, y - s * 0.36); ctx.lineTo(x + s * 0.14, y - s * 0.54); ctx.stroke();
  },
  salmon(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x, y, s * 0.44, s * 0.28, -0.2, 0, 6.3); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = Math.max(1, s * 0.05);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(x - s * 0.3 + i * s * 0.24, y - s * 0.24);
      ctx.lineTo(x - s * 0.36 + i * s * 0.24, y + s * 0.24);
      ctx.stroke();
    }
  },
  cookie(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(x, y, s * 0.4, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(90,60,20,0.5)';
    for (let i = 0; i < 5; i++) {
      ctx.beginPath(); ctx.arc(x + Math.cos(i * 1.3) * s * 0.2, y + Math.sin(i * 1.3) * s * 0.2, s * 0.06, 0, 6.3); ctx.fill();
    }
  },
  choco(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.fillRect(x - s * 0.34, y - s * 0.24, s * 0.68, s * 0.48);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = Math.max(1, s * 0.04);
    ctx.strokeRect(x - s * 0.34, y - s * 0.24, s * 0.34, s * 0.24);
  },
  caramel(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x, y + s * 0.1, s * 0.4, s * 0.26, 0, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(90,40,10,0.8)';
    ctx.beginPath(); ctx.ellipse(x, y - s * 0.06, s * 0.34, s * 0.14, 0, 0, 6.3); ctx.fill();
  },
  bento(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.fillRect(x - s * 0.44, y - s * 0.3, s * 0.4, s * 0.6);
    ctx.fillRect(x + s * 0.02, y - s * 0.3, s * 0.42, s * 0.26);
    ctx.fillRect(x + s * 0.02, y + s * 0.04, s * 0.42, s * 0.26);
  },
  swirl(ctx, x, y, s, c) {
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1.4, s * 0.09);
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * 5.2;
      const r = s * 0.08 + i * s * 0.016;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  },
  bubble(ctx, x, y, s, c) {
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, s * 0.05);
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.arc(x + Math.sin(i * 2.1) * s * 0.34, y + (i - 2.5) * s * 0.18, s * (0.06 + (i % 3) * 0.05), 0, 6.3);
      ctx.stroke();
    }
  },
  moon(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(x, y, s * 0.36, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(20,30,70,0.9)';
    ctx.beginPath(); ctx.arc(x + s * 0.16, y - s * 0.08, s * 0.32, 0, 6.3); ctx.fill();
  },
  bolt(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.1, y - s * 0.5); ctx.lineTo(x - s * 0.28, y + s * 0.06); ctx.lineTo(x - s * 0.02, y + s * 0.06);
    ctx.lineTo(x - s * 0.12, y + s * 0.5); ctx.lineTo(x + s * 0.3, y - s * 0.1); ctx.lineTo(x + s * 0.04, y - s * 0.1);
    ctx.closePath(); ctx.fill();
  },
  stack(ctx, x, y, s, c) {
    // Tissue: three shrink-wrapped boxes stepped over each other, tuft on top.
    for (let i = 0; i < 3; i++) {
      const w = s * (0.88 - i * 0.09);
      const yy = y + s * 0.34 - i * s * 0.3;
      ctx.fillStyle = c;
      roundRect(ctx, x - w / 2, yy - s * 0.12, w, s * 0.24, s * 0.05);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.34)';
      ctx.fillRect(x - w / 2, yy - s * 0.12, w, s * 0.05);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(1, s * 0.055);
    ctx.beginPath();
    ctx.moveTo(x - s * 0.14, y - s * 0.38);
    ctx.quadraticCurveTo(x - s * 0.02, y - s * 0.62, x + s * 0.15, y - s * 0.44);
    ctx.stroke();
  },
  paste(ctx, x, y, s, c) {
    // Toothpaste standing on its cap: crimped shoulder, tapered body, screw cap.
    ctx.fillStyle = c;
    ctx.fillRect(x - s * 0.36, y - s * 0.48, s * 0.72, s * 0.12);
    ctx.beginPath();
    ctx.moveTo(x - s * 0.3, y - s * 0.36);
    ctx.lineTo(x + s * 0.3, y - s * 0.36);
    ctx.lineTo(x + s * 0.17, y + s * 0.2);
    ctx.lineTo(x - s * 0.17, y + s * 0.2);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    for (let i = 0; i < 4; i++) ctx.fillRect(x - s * 0.34, y - s * 0.46 + i * s * 0.028, s * 0.68, s * 0.01);
    ctx.fillStyle = c;
    roundRect(ctx, x - s * 0.19, y + s * 0.2, s * 0.38, s * 0.27, s * 0.05);
    ctx.fill();
  },
  blade(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    roundRect(ctx, x - s * 0.1, y - s * 0.12, s * 0.2, s * 0.58, s * 0.08);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - s * 0.3, y - s * 0.14);
    ctx.lineTo(x + s * 0.3, y - s * 0.14);
    ctx.lineTo(x + s * 0.21, y - s * 0.46);
    ctx.lineTo(x - s * 0.21, y - s * 0.46);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = Math.max(1, s * 0.045);
    for (let i = 0; i < 3; i++) {
      const yy = y - s * 0.39 + i * s * 0.08;
      ctx.beginPath(); ctx.moveTo(x - s * 0.22, yy); ctx.lineTo(x + s * 0.22, yy); ctx.stroke();
    }
  },
  press(ctx, x, y, s, c) {
    // Magazine cover thumbnail: masthead bar, bust, two teaser lines.
    const w = s * 0.74, h = s * 0.98;
    ctx.fillStyle = c;
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fillRect(x - w / 2 + 1.5, y - h / 2 + 1.5, w - 3, h * 0.15);
    ctx.beginPath(); ctx.arc(x, y + h * 0.03, w * 0.19, 0, 6.3); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x, y + h * 0.44, w * 0.35, h * 0.22, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(x - w * 0.42, y - h * 0.1, w * 0.26, h * 0.055);
    ctx.fillRect(x - w * 0.42, y + h * 0.02, w * 0.34, h * 0.055);
  },
  // ---- pictograms for the goods added when the shelving went taller --------
  // Each one is a silhouette, not an illustration: it sits in a 40 px window on a
  // package face that is 12 cm wide in the world, so anything finer than a shape
  // and a highlight is lost.
  squid(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.3, y - s * 0.16); ctx.lineTo(x, y - s * 0.46); ctx.lineTo(x + s * 0.3, y - s * 0.16);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x, y + s * 0.02, s * 0.26, s * 0.2, 0, 0, 6.3); ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1.2, s * 0.07); ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const tx = x - s * 0.18 + i * s * 0.12;
      ctx.beginPath();
      ctx.moveTo(tx, y + s * 0.18);
      ctx.quadraticCurveTo(tx + s * 0.05, y + s * 0.34, tx - s * 0.03, y + s * 0.48);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  },
  stick(ctx, x, y, s, c) {
    // Bundled sticks: one repeated bar at a slight fan is what a snack box shows.
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = c;
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.rotate(-0.26 + i * 0.13);
      roundRect(ctx, -s * 0.06, -s * 0.44, s * 0.12, s * 0.88, s * 0.05);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(-s * 0.34, s * 0.04, s * 0.68, s * 0.09);
    ctx.restore();
  },
  biscuit(ctx, x, y, s, c) {
    // A sandwich biscuit seen from the edge: two wafers, cream in between, and
    // the docked holes that say "biscuit" at any size.
    ctx.fillStyle = c;
    roundRect(ctx, x - s * 0.42, y - s * 0.34, s * 0.84, s * 0.24, s * 0.06); ctx.fill();
    roundRect(ctx, x - s * 0.42, y + s * 0.1, s * 0.84, s * 0.24, s * 0.06); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillRect(x - s * 0.4, y - s * 0.09, s * 0.8, s * 0.19);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath(); ctx.arc(x - s * 0.3 + i * s * 0.2, y - s * 0.22, s * 0.03, 0, 6.3); ctx.fill();
      ctx.beginPath(); ctx.arc(x - s * 0.3 + i * s * 0.2, y + s * 0.22, s * 0.03, 0, 6.3); ctx.fill();
    }
  },
  cracker(ctx, x, y, s, c) {
    // A soda cracker, not a biscuit: a short wide rectangle with a docked face and
    // a laminated side. The three pale strata along the bottom edge are the tell —
    // the dough is folded, so the baked edge shows the layers — and the 3x2 dock
    // grid is what a biscuit's single centre hole never looks like.
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.13);
    ctx.fillStyle = c;
    roundRect(ctx, -s * 0.46, -s * 0.3, s * 0.92, s * 0.6, s * 0.07); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 2; j++) {
        ctx.beginPath();
        ctx.arc(-s * 0.28 + i * s * 0.28, -s * 0.11 + j * s * 0.22, s * 0.033, 0, 6.3);
        ctx.fill();
      }
    }
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(-s * 0.43, s * 0.15, s * 0.86, s * 0.028);
    ctx.fillRect(-s * 0.43, s * 0.22, s * 0.86, s * 0.02);
    ctx.strokeStyle = 'rgba(0,0,0,0.24)';
    ctx.lineWidth = Math.max(1, s * 0.032);
    roundRect(ctx, -s * 0.46, -s * 0.3, s * 0.92, s * 0.6, s * 0.07); ctx.stroke();
    ctx.restore();
  },
  bread(ctx, x, y, s, c) {
    // Loaf with a domed crust and a scored top; the slice leaning on it is what
    // makes it read as sliced bread rather than a melon pan.
    ctx.fillStyle = c;
    roundRect(ctx, x - s * 0.44, y - s * 0.1, s * 0.72, s * 0.42, s * 0.08); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - s * 0.44, y - s * 0.08);
    ctx.quadraticCurveTo(x - s * 0.08, y - s * 0.52, x + s * 0.28, y - s * 0.08);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    roundRect(ctx, x + s * 0.16, y - s * 0.16, s * 0.28, s * 0.5, s * 0.06); ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, s * 0.045);
    roundRect(ctx, x + s * 0.16, y - s * 0.16, s * 0.28, s * 0.5, s * 0.06); ctx.stroke();
  },
  cereal(ctx, x, y, s, c) {
    // Bowl in perspective with three loops riding above the milk line.
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.42, y - s * 0.02);
    ctx.quadraticCurveTo(x, y + s * 0.52, x + s * 0.42, y - s * 0.02);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath(); ctx.ellipse(x, y - s * 0.04, s * 0.42, s * 0.12, 0, 0, 6.3); ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1.4, s * 0.08);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(x - s * 0.22 + i * s * 0.22, y - s * 0.3, s * 0.11, 0, 6.3);
      ctx.stroke();
    }
  },
  icecream(ctx, x, y, s, c) {
    // Stacked scoop over a tub, with the wafer stick that says ice cream bar.
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.3, y + s * 0.12);
    ctx.lineTo(x + s * 0.3, y + s * 0.12);
    ctx.lineTo(x + s * 0.22, y + s * 0.46);
    ctx.lineTo(x - s * 0.22, y + s * 0.46);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(x - s * 0.13, y - s * 0.06, s * 0.19, 0, 6.3); ctx.fill();
    ctx.beginPath(); ctx.arc(x + s * 0.14, y - s * 0.1, s * 0.17, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.beginPath(); ctx.arc(x - s * 0.16, y - s * 0.12, s * 0.06, 0, 6.3); ctx.fill();
    ctx.fillRect(x - s * 0.02, y - s * 0.48, s * 0.05, s * 0.24);
  },
  spray(ctx, x, y, s, c) {
    // Trigger sprayer: neck, pistol grip and a fan of mist.
    ctx.fillStyle = c;
    roundRect(ctx, x - s * 0.22, y - s * 0.08, s * 0.44, s * 0.54, s * 0.07); ctx.fill();
    ctx.fillRect(x - s * 0.1, y - s * 0.26, s * 0.2, s * 0.2);
    ctx.beginPath();
    ctx.moveTo(x - s * 0.1, y - s * 0.26); ctx.lineTo(x + s * 0.26, y - s * 0.3);
    ctx.lineTo(x + s * 0.26, y - s * 0.18); ctx.lineTo(x - s * 0.1, y - s * 0.14);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(x + s * (0.34 + i * 0.08), y - s * (0.24 - i * 0.09), s * (0.03 + i * 0.012), 0, 6.3);
      ctx.fill();
    }
  },
  soap(ctx, x, y, s, c) {
    // Pump bottle with a bar leaning against it: the washing-up corner.
    ctx.fillStyle = c;
    roundRect(ctx, x - s * 0.3, y - s * 0.16, s * 0.36, s * 0.62, s * 0.06); ctx.fill();
    ctx.fillRect(x - s * 0.2, y - s * 0.3, s * 0.16, s * 0.14);
    ctx.fillRect(x - s * 0.3, y - s * 0.36, s * 0.34, s * 0.07);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    roundRect(ctx, x + s * 0.06, y + s * 0.12, s * 0.3, s * 0.34, s * 0.08); ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(1.2, s * 0.05);
    ctx.beginPath(); ctx.arc(x + s * 0.2, y + s * 0.0, s * 0.11, 0, 6.3); ctx.stroke();
  },
  dish(ctx, x, y, s, c) {
    // Two stacked sponges over a plate rim.
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x, y + s * 0.26, s * 0.46, s * 0.14, 0, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    roundRect(ctx, x - s * 0.3, y - s * 0.1, s * 0.42, s * 0.24, s * 0.05); ctx.fill();
    ctx.fillStyle = c;
    ctx.save(); ctx.translate(x + s * 0.08, y - s * 0.26); ctx.rotate(-0.14);
    roundRect(ctx, -s * 0.22, -s * 0.1, s * 0.44, s * 0.22, s * 0.05); ctx.fill(); ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (let i = 0; i < 3; i++) ctx.fillRect(x - s * 0.28 + i * s * 0.14, y - s * 0.04, s * 0.05, s * 0.1);
  },
  battery(ctx, x, y, s, c) {
    // Two cells with caps and a plus on the body.
    for (let i = 0; i < 2; i++) {
      const cx = x - s * 0.2 + i * s * 0.4;
      ctx.fillStyle = c;
      roundRect(ctx, cx - s * 0.16, y - s * 0.3, s * 0.32, s * 0.62, s * 0.05); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillRect(cx - s * 0.07, y - s * 0.37, s * 0.14, s * 0.08);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(cx - s * 0.11, y - s * 0.04, s * 0.22, s * 0.05);
      ctx.fillRect(cx - s * 0.05, y - s * 0.14, s * 0.1, s * 0.05);
    }
  },
  towel(ctx, x, y, s, c) {
    // Folded cloth: three stacked bands with a woven stripe across the face.
    ctx.fillStyle = c;
    for (let i = 0; i < 3; i++) {
      roundRect(ctx, x - s * 0.38, y - s * 0.3 + i * s * 0.22, s * 0.76, s * 0.2, s * 0.04);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(x - s * 0.38, y - s * 0.24 + i * s * 0.22, s * 0.76, s * 0.035);
      ctx.fillStyle = c;
    }
  },
  candy(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x, y, s * 0.3, s * 0.2, 0, 0, 6.3); ctx.fill();
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + side * s * 0.28, y);
      ctx.lineTo(x + side * s * 0.5, y - s * 0.18);
      ctx.lineTo(x + side * s * 0.44, y);
      ctx.lineTo(x + side * s * 0.5, y + s * 0.18);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.ellipse(x - s * 0.08, y - s * 0.07, s * 0.12, s * 0.05, -0.4, 0, 6.3); ctx.fill();
  },
  wafer(ctx, x, y, s, c) {
    for (let i = 0; i < 3; i++) {
      const yy = y - s * 0.2 + i * s * 0.2;
      ctx.fillStyle = c;
      roundRect(ctx, x - s * 0.36, yy, s * 0.72, s * 0.14, s * 0.03);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      ctx.fillRect(x - s * 0.36, yy + s * 0.14, s * 0.72, s * 0.05);
      ctx.strokeStyle = 'rgba(120,80,30,0.35)';
      ctx.lineWidth = Math.max(1, s * 0.02);
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.moveTo(x - s * 0.3 + k * s * 0.2, yy);
        ctx.lineTo(x - s * 0.3 + k * s * 0.2, yy + s * 0.14);
        ctx.stroke();
      }
    }
  },
  jelly(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.4, y + s * 0.24);
    ctx.quadraticCurveTo(x - s * 0.36, y - s * 0.34, x, y - s * 0.34);
    ctx.quadraticCurveTo(x + s * 0.36, y - s * 0.34, x + s * 0.4, y + s * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(90,50,20,0.75)';
    ctx.beginPath(); ctx.ellipse(x, y - s * 0.28, s * 0.3, s * 0.11, 0, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.ellipse(x - s * 0.14, y - s * 0.04, s * 0.09, s * 0.18, 0.3, 0, 6.3); ctx.fill();
  },
  popcorn(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    for (const [dx, dy, r] of [[-0.2, 0.06, 0.2], [0.06, -0.14, 0.22], [0.24, 0.08, 0.18], [-0.02, 0.16, 0.17], [0.14, 0.02, 0.15]]) {
      ctx.beginPath();
      ctx.arc(x + dx * s, y + dy * s, r * s, 0, 6.3);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.arc(x - s * 0.04, y - s * 0.1, s * 0.07, 0, 6.3); ctx.fill();
  },
  // ---- chilled-protein and jelly marks -------------------------------------
  ham(ctx, x, y, s, c) {
    // three overlapping slices, the middle one lifted and edged in white so the
    // stack reads as separate slices rather than one blob
    for (let i = 0; i < 3; i++) {
      const ox = x + (i - 1) * s * 0.19, oy = y + (i === 1 ? -s * 0.1 : s * 0.06);
      const tilt = 0.2 - i * 0.16;
      ctx.fillStyle = c;
      ctx.beginPath(); ctx.ellipse(ox, oy, s * 0.2, s * 0.26, tilt, 0, 6.3); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = Math.max(1, s * 0.035);
      ctx.beginPath(); ctx.ellipse(ox, oy, s * 0.2, s * 0.26, tilt, 0, 6.3); ctx.stroke();
    }
  },
  sausage(ctx, x, y, s, c) {
    ctx.strokeStyle = c; ctx.lineWidth = Math.max(2, s * 0.24); ctx.lineCap = 'round';
    for (let i = 0; i < 2; i++) {
      const oy = y + (i - 0.5) * s * 0.34;
      ctx.beginPath();
      ctx.moveTo(x - s * 0.34, oy + s * 0.06);
      ctx.quadraticCurveTo(x, oy - s * 0.16, x + s * 0.34, oy + s * 0.04);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.beginPath(); ctx.ellipse(x - s * 0.1, y - s * 0.2, s * 0.13, s * 0.035, -0.25, 0, 6.3); ctx.fill();
  },
  jerky(ctx, x, y, s, c) {
    // torn-edged strips: a rectangle per slice with a notch bitten out of one end
    for (let i = 0; i < 3; i++) {
      const oy = y + (i - 1) * s * 0.28;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(x - s * 0.38, oy - s * 0.1);
      ctx.lineTo(x + s * 0.3, oy - s * 0.14);
      ctx.lineTo(x + s * 0.38, oy + s * 0.04);
      ctx.lineTo(x - s * 0.26, oy + s * 0.12);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,240,220,0.45)'; ctx.lineWidth = Math.max(1, s * 0.022);
      ctx.beginPath();
      ctx.moveTo(x - s * 0.3, oy + s * 0.02); ctx.lineTo(x + s * 0.3, oy - s * 0.03);
      ctx.stroke();
    }
  },
  noodleblock(ctx, x, y, s, c) {
    // A 干脆面 cake: a compressed square nest with a pressed rim, wavy noodles
    // across the face and a broken corner. The old mark was four loose strokes and
    // nothing behind them, so at label size it read as a squiggle instead of as the
    // block the packet is actually sold in.
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(0.1);
    ctx.fillStyle = c;
    roundRect(ctx, -s * 0.42, -s * 0.4, s * 0.84, s * 0.8, s * 0.1); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.34)';
    ctx.lineWidth = Math.max(1.2, s * 0.055);
    ctx.lineCap = 'round';
    for (let r = 0; r < 6; r++) {
      const oy = -s * 0.31 + r * s * 0.124;
      ctx.beginPath();
      for (let i = 0; i <= 7; i++) {
        const px = -s * 0.35 + i * s * 0.117;
        const py = oy + (i % 2 ? -s * 0.032 : s * 0.032);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    // the corner somebody snapped off: a fresh, pale break with two crumbs under it
    ctx.fillStyle = 'rgba(255,246,224,0.62)';
    ctx.beginPath();
    ctx.moveTo(s * 0.42, -s * 0.4);
    ctx.lineTo(s * 0.14, -s * 0.4);
    ctx.lineTo(s * 0.42, -s * 0.12);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = c;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(s * (0.5 - k * 0.09), s * (0.46 + k * 0.03), s * 0.045, 0, 6.3);
      ctx.fill();
    }
    ctx.restore();
  },
  jasmine(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 6.283 - 1.57;
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * s * 0.2, y + Math.sin(a) * s * 0.2, s * 0.13, s * 0.09, a, 0, 6.3);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,220,90,0.95)';
    ctx.beginPath(); ctx.arc(x, y, s * 0.1, 0, 6.3); ctx.fill();
  },
  lime(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(x, y, s * 0.38, 0, 6.3); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.beginPath(); ctx.arc(x, y, s * 0.3, 0, 6.3); ctx.stroke();
    ctx.lineWidth = Math.max(1, s * 0.035);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * 6.283;
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * s * 0.29, y + Math.sin(a) * s * 0.29); ctx.stroke();
    }
  },
  peach(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x - s * 0.13, y, s * 0.27, 0, 6.3);
    ctx.arc(x + s * 0.14, y + s * 0.02, s * 0.25, 0, 6.3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(180,70,90,0.55)'; ctx.lineWidth = Math.max(1, s * 0.04);
    ctx.beginPath(); ctx.moveTo(x, y - s * 0.24); ctx.quadraticCurveTo(x - s * 0.08, y, x + s * 0.02, y + s * 0.24); ctx.stroke();
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x + s * 0.16, y - s * 0.3, s * 0.13, s * 0.06, -0.5, 0, 6.3); ctx.fill();
  },
  apple(ctx, x, y, s, c) {
    // two lobes and a stem: the only fruit mark with a notch at the top
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x - s * 0.15, y + s * 0.04, s * 0.25, 0, 6.3);
    ctx.arc(x + s * 0.15, y + s * 0.04, s * 0.25, 0, 6.3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(90,50,20,0.8)'; ctx.lineWidth = Math.max(1.4, s * 0.05);
    ctx.beginPath();
    ctx.moveTo(x, y - s * 0.18); ctx.quadraticCurveTo(x + s * 0.04, y - s * 0.34, x + s * 0.14, y - s * 0.4);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.beginPath(); ctx.ellipse(x - s * 0.18, y - s * 0.06, s * 0.07, s * 0.12, 0.4, 0, 6.3); ctx.fill();
  },
  mango(ctx, x, y, s, c) {
    // a cheeked slice with the stone-side curve, so it cannot be mistaken for
    // the orange round used by the juice bottles
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.34, y + s * 0.18);
    ctx.quadraticCurveTo(x - s * 0.3, y - s * 0.34, x + s * 0.12, y - s * 0.3);
    ctx.quadraticCurveTo(x + s * 0.42, y - s * 0.24, x + s * 0.3, y + s * 0.12);
    ctx.quadraticCurveTo(x + s * 0.1, y + s * 0.4, x - s * 0.34, y + s * 0.18);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = Math.max(1, s * 0.045);
    ctx.beginPath();
    ctx.moveTo(x - s * 0.22, y + s * 0.06);
    ctx.quadraticCurveTo(x, y - s * 0.12, x + s * 0.2, y + s * 0.02);
    ctx.stroke();
  },
  // A blank white window reads as unfinished artwork rather than packaging, so the
  // fallback draws an anonymous wrapped product instead of nothing.
  none(ctx, x, y, s, c) {
    ctx.fillStyle = c;
    roundRect(ctx, x - s * 0.3, y - s * 0.36, s * 0.6, s * 0.72, s * 0.1);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(x - s * 0.24, y - s * 0.06, s * 0.48, s * 0.1);
  },
};

// ------------------------------------------------------------- atlas layout
// Canvas y grows downward while texture v grows upward (flipY is left on), so
// the bottom of a cell is what a sleeve cylinder maps to v ~ 0.

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function barcode(ctx, x, y, w, h, rnd) {
  ctx.fillStyle = '#fdfdfc';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#15161a';
  const unit = Math.max(1, w * 0.012);
  let cx = x + w * 0.05;
  while (cx < x + w * 0.9) {
    const bw = unit * (1 + ((rnd() * 2) | 0));
    ctx.fillRect(cx, y + h * 0.08, bw, h * 0.62);
    cx += bw + unit * (1 + ((rnd() * 2) | 0));
  }
  ctx.font = JP(Math.max(6, h * 0.22), 700);
  ctx.textAlign = 'center';
  ctx.fillText(`49${(((rnd() * 1e11) | 0) + 10000000000).toString().slice(0, 11)}`, x + w / 2, y + h * 0.97);
  ctx.textAlign = 'left';
}

function nutritionTable(ctx, x, y, w, h, rnd) {
  ctx.fillStyle = 'rgba(255,255,255,0.93)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(30,30,40,0.75)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  const rows = 5;
  ctx.beginPath();
  for (let i = 1; i < rows; i++) { ctx.moveTo(x, y + (i * h) / rows); ctx.lineTo(x + w, y + (i * h) / rows); }
  ctx.moveTo(x + w * 0.52, y); ctx.lineTo(x + w * 0.52, y + h);
  ctx.stroke();
  ctx.fillStyle = 'rgba(24,24,32,0.85)';
  for (let i = 0; i < rows; i++) {
    const yy = y + (i * h) / rows + (h / rows) * 0.62;
    ctx.fillRect(x + w * 0.06, yy, w * (0.2 + rnd() * 0.2), Math.max(1.2, h * 0.06));
    ctx.fillRect(x + w * 0.58, yy, w * (0.12 + rnd() * 0.24), Math.max(1.2, h * 0.06));
  }
}

function outlinedText(ctx, text, x, y, size, fill, stroke, lw) {
  ctx.font = JP(size, 900);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (stroke) {
    ctx.lineWidth = lw || Math.max(2, size * 0.14);
    ctx.strokeStyle = stroke;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

// Draw text left-aligned, shrinking until it fits maxW.
function fitText(ctx, text, x, y, maxW, size, fill) {
  let s = size;
  ctx.font = JP(s, 900);
  while (ctx.measureText(text).width > maxW && s > 6) {
    s -= 1;
    ctx.font = JP(s, 900);
  }
  ctx.fillStyle = fill;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
  ctx.textBaseline = 'alphabetic';
}

// ------------------------------------------------------------- label colour
// Konbini packaging is a saturated field with a big name plate, not a pastel
// wash. The authored g[] pairs sit far too light for a 12 cm bag, which is what
// made a whole aisle read as unprinted cardboard, so every field, plate and band
// is pushed into poster range here rather than SKU by SKU.
//
// Done with a local hex parse rather than THREE.Color because Color works in
// linear space and would shift the hues on the way through.
const hexRGB = (h) => {
  const n = parseInt(String(h).replace('#', ''), 16);
  const short = String(h).length === 4;
  return short
    ? [((n >> 8) & 15) * 17, ((n >> 4) & 15) * 17, (n & 15) * 17]
    : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function toHsl([r, g, b]) {
  const rr = r / 255; const gg = g / 255; const bb = b / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === rr ? (gg - bb) / d + (gg < bb ? 6 : 0)
    : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
  return [h / 6, s, l];
}

function fromHsl(h, s, l) {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const ch = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const to255 = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `#${[ch(h + 1 / 3), ch(h), ch(h - 1 / 3)].map((v) => to255(v).toString(16).padStart(2, '0')).join('')}`;
}

// Richen a colour without moving its hue: lift saturation, pull lightness down
// into print range. A near-white field gets only a little saturation because a
// milk carton really is white — the name plate below it carries the punch.
function vivid(hex, sMin = 0.44, sBoost = 1.5, lCap = 0.5) {
  const [h, s0, l0] = toHsl(hexRGB(hex));
  const s = Math.min(1, Math.max(s0 * sBoost, s0 > 0.3 ? sMin : s0 + 0.14));
  const l = Math.max(0.14, Math.min(l0, lCap));
  return fromHsl(h, s, l);
}

const luma = (hex) => { const [r, g, b] = hexRGB(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

// Lighten (d > 0) or darken (d < 0) a hex in place, hue and saturation kept.
function shade(hex, d) {
  const [h, s, l] = toHsl(hexRGB(hex));
  return fromHsl(h, s, Math.max(0.04, Math.min(0.97, l + d)));
}

// The single most recognisable thing on a Japanese package: a solid plate behind
// the product name. Light fields get an ink plate with white type, dark fields
// get a white plate with coloured type, so the name always has maximum contrast.
function namePlate(ctx, x, y, w, h, text, field, sku, size) {
  const light = luma(field) > 0.58;
  const bg = light ? vivid(sku.ink, 0.5, 1.3, 0.34) : '#f8f6ef';
  const fg = light ? '#fdfcf6' : vivid(sku.ink, 0.6, 1.2, 0.24);
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, h * 0.16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 2;
  roundRect(ctx, x + 2, y + 2, w - 4, h - 4, h * 0.14);
  ctx.stroke();
  let s = size;
  ctx.font = JP(s, 900);
  while (ctx.measureText(text).width > w * 0.88 && s > 12) { s -= 1; ctx.font = JP(s, 900); }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h * 0.54);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

// Corner banner: 期間限定 / 新発売 sits on a diagonal ribbon over the top-right
// of about a third of the range, which is how a real shelf breaks up repetition.
// It used to be CELL*0.42 long, which put its left tip on the centre line of the
// pack — right across the product name — so a flagged flavour was the one you
// could not read. A real corner flag is a corner flag: short, thin, and only
// overlapping the tail of the brand band.
const FLAGS = ['期間限定', '新発売', '大盛', 'ヨリミチ推奨', '数量限定'];
function promoFlag(ctx, ox, oy, fw, cellTop, i) {
  if (i % 3 !== 1) return;
  const text = FLAGS[i % FLAGS.length];
  const w = CELL * 0.27;
  const h = CELL * 0.075;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, cellTop, fw, CELL * 0.5);
  ctx.clip();
  ctx.translate(ox + fw * 1.0, cellTop + CELL * 0.03);
  ctx.rotate(-0.34);
  ctx.fillStyle = i % 6 === 1 ? '#c8202b' : '#e8a01c';
  roundRect(ctx, -w, -h / 2, w, h, 4);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = JP(h * 0.66, 900);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, -w / 2, 1);
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

// The food itself, at the size a shopper actually reads it: a dark plate with a
// rim, a specular streak, and the pictogram drawn large enough to identify.
function foodWindow(ctx, x, y, w, h, sku, art, i) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const grd = ctx.createRadialGradient(cx, cy - h * 0.2, h * 0.1, cx, cy, w * 0.62);
  grd.addColorStop(0, '#4a4d58');
  grd.addColorStop(1, '#1d1f26');
  ctx.fillStyle = grd;
  ctx.beginPath();
  ctx.ellipse(cx, cy, w * 0.5, h * 0.5, 0, 0, 6.3);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.lineWidth = Math.max(1.5, h * 0.035);
  ctx.beginPath();
  ctx.ellipse(cx, cy, w * 0.5, h * 0.5, 0, Math.PI * 1.05, Math.PI * 1.85);
  ctx.stroke();
  const food = vivid(sku.drink || sku.g[1], 0.55, 1.35, 0.6);
  const s = h * 0.92;
  ART[sku.art || 'none'](ctx, cx - w * 0.24, cy + h * 0.06, s * 0.78, food);
  ART[sku.art || 'none'](ctx, cx + w * 0.22, cy + h * 0.02, s * 0.92, food);
  ART[sku.art || 'none'](ctx, cx - w * 0.02, cy - h * 0.16, s * 0.7, vivid(sku.cap, 0.5, 1.2, 0.66));
  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  ctx.beginPath();
  ctx.ellipse(cx - w * 0.16, cy - h * 0.22, w * 0.16, h * 0.07, -0.5, 0, 6.3);
  ctx.fill();
  if (i % 2 === 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = Math.max(1.4, h * 0.03);
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      const sx = cx + w * (0.1 + k * 0.14);
      ctx.moveTo(sx, y + h * 0.96);
      ctx.quadraticCurveTo(sx + w * 0.05, y + h * 0.7, sx - w * 0.02, y + h * 0.42);
      ctx.stroke();
    }
  }
}

// A package photo is not the package's colour. Fried chips are golden, broth is
// brown, a biscuit is tan; the field colours only carry the flavour. Painting the
// food in sku.g[1] is what made a shrimp bag look green and a whole aisle read as
// printed cardboard rather than as food.
const FOOD_TONE = {
  chip: ['#f3c76b', '#b0702a'],
  stick: ['#eec079', '#a2682a'],
  corn: ['#f6d465', '#c08c1c'],
  cheese: ['#f7d15e', '#cf9618'],
  shrimp: ['#f07a48', '#a83c1c'],
  squid: ['#5a5666', '#1e1c28'],
  weed: ['#3f5a34', '#14260f'],
  nut: ['#dba55c', '#8a5424'],
  bean: ['#94c256', '#48762a'],
  pepper: ['#d99a4a', '#74461a'],
  plum: ['#e08aa0', '#a4385c'],
  salmon: ['#f08a5a', '#bc4a22'],
  leaf: ['#7ab64a', '#386a24'],
  cookie: ['#e8bd7a', '#a26c2c'],
  biscuit: ['#eec894', '#ac7634'],
  cracker: ['#f4e0ae', '#a8763a'],
  choco: ['#7d4626', '#38190c'],
  bread: ['#f0cf94', '#ac7634'],
  noodle: ['#f2d79a', '#bd8a34'],
  ramen: ['#f2d79a', '#bd8a34'],
  candy: ['#f28ab0', '#ac3a6c'],
  wafer: ['#f0d8a8', '#b4834a'],
  jelly: ['#f2a86a', '#bc5a2c'],
  popcorn: ['#f6e0a0', '#c49c34'],
  egg: ['#f6e8c8', '#e0a83a'],
  drop: ['#cfe8f5', '#7aa8c8'],
  noodleblock: ['#eec274', '#a86a24'],
  ham: ['#f3b6ac', '#b95a4e'],
  sausage: ['#e79a62', '#9c4a20'],
  jerky: ['#a8462c', '#571c10'],
  jasmine: ['#f6f2df', '#c8bd8a'],
  lime: ['#d5ee9a', '#5f9a2c'],
  peach: ['#ffd0dd', '#e2688f'],
  mango: ['#ffd45e', '#ef8a10'],
  apple: ['#d8e88a', '#6ea02e'],
  none: ['#d8cfc0', '#8a7f70'],
};

// Anything served hot gets steam; the rest is dry goods.
const STEAMED = ['noodle', 'ramen', 'corn', 'egg', 'bread', 'jelly', 'bean'];

// The food, photographed: a lit table plane, a plate, a pile of pieces each drawn
// in three passes (cast shadow, body, lit face, specular), flavour garnish over it
// and steam off the top. Uses the package's own rnd so a bay of one SKU still gets
// slightly different piles instead of one identical sticker repeated.
function foodPhoto(ctx, x, y, w, h, sku, rnd, i = 0) {
  const art = sku.art || 'none';
  const tone = FOOD_TONE[art] || FOOD_TONE.none;
  const accent = vivid(sku.g[0], 0.55, 1.3, 0.5);
  const cx = x + w / 2;
  const cy = y + h * 0.56;

  // The food field used to be a fixed near-black studio sweep, which is why the
  // lower two thirds of every bright bag in the shop was the same charcoal
  // rectangle no matter what colour the pack above it was. A real pack tints its
  // own food field with the deepest colour of its range, so the field now comes
  // from the package and only keeps enough depth for a white plate to read.
  const field = vivid(sku.g[1] || '#22242e', 0.66, 1.3, 0.3);
  const bg = ctx.createLinearGradient(0, y, 0, y + h);
  bg.addColorStop(0, shade(field, 0.14));
  bg.addColorStop(0.55, field);
  bg.addColorStop(1, shade(field, -0.2));
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  const key = ctx.createRadialGradient(cx - w * 0.16, cy - h * 0.32, h * 0.05, cx, cy, w * 0.7);
  key.addColorStop(0, 'rgba(255,242,214,0.4)');
  key.addColorStop(1, 'rgba(255,242,214,0)');
  ctx.fillStyle = key;
  ctx.fillRect(x, y, w, h);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  if (art === 'ramen') {
    ART.ramen(ctx, cx, cy, Math.min(w * 0.92, h * 1.12), tone[0], tone[1], accent);
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath(); ctx.ellipse(cx, cy + h * 0.34, w * 0.44, h * 0.13, 0, 0, 6.3); ctx.fill();
    const pl = ctx.createLinearGradient(cx - w * 0.4, cy - h * 0.2, cx + w * 0.4, cy + h * 0.3);
    pl.addColorStop(0, '#f5f3ed');
    pl.addColorStop(0.5, '#d8d6ce');
    pl.addColorStop(1, '#96948e');
    ctx.fillStyle = pl;
    ctx.beginPath(); ctx.ellipse(cx, cy + h * 0.18, w * 0.42, h * 0.22, 0, 0, 6.3); ctx.fill();

    const n = 5 + (i % 3);
    const s = h * (0.5 - n * 0.018);
    for (let k = 0; k < n; k++) {
      const a = -2.4 + (k / Math.max(1, n - 1)) * 4.5;
      const px = cx + Math.cos(a) * w * 0.21 * (k % 2 ? 1 : 0.66);
      const py = cy + h * 0.08 - (k % 2 ? 0 : h * 0.1) + Math.sin(a) * h * 0.03;
      const sc = s * (0.8 + ((k * 37) % 11) / 30);
      ctx.globalAlpha = 0.45;
      ART[art](ctx, px + sc * 0.07, py + sc * 0.1, sc, '#000000');
      ctx.globalAlpha = 1;
      ART[art](ctx, px, py, sc, tone[1]);
      ART[art](ctx, px - sc * 0.05, py - sc * 0.07, sc * 0.8, tone[0]);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.ellipse(px - sc * 0.13, py - sc * 0.17, sc * 0.12, sc * 0.05, -0.5, 0, 6.3);
      ctx.fill();
    }
    // two pieces caught mid-air over the pile: the single most repeated move in
    // snack packaging photography, and the one that makes a flat bag look filled.
    if (art === 'chip' || art === 'stick' || art === 'candy' || art === 'popcorn' || art === 'nut') {
      for (let k = 0; k < 2; k++) {
        const sc = s * 0.62;
        ART[art](ctx, cx + w * (k ? 0.3 : -0.32), cy - h * (k ? 0.3 : 0.36), sc, tone[1]);
        ART[art](ctx, cx + w * (k ? 0.29 : -0.33), cy - h * (k ? 0.32 : 0.38), sc * 0.8, tone[0]);
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = Math.max(1.2, h * 0.02);
    ctx.beginPath();
    ctx.ellipse(cx, cy + h * 0.18, w * 0.42, h * 0.22, 0, Math.PI * 1.02, Math.PI * 1.92);
    ctx.stroke();
  }

  // garnish: flavour powder, salt, herb flecks
  for (let k = 0; k < 16; k++) {
    const gx = cx + (rnd() - 0.5) * w * 0.66;
    const gy = cy + (rnd() - 0.5) * h * 0.5;
    const gr = Math.max(0.8, h * (0.008 + rnd() * 0.016));
    ctx.fillStyle = k % 3 === 0 ? 'rgba(255,255,255,0.8)' : accent;
    ctx.beginPath(); ctx.arc(gx, gy, gr, 0, 6.3); ctx.fill();
  }
  // Steam only over something that is actually hot. The second half of this test
  // used to be `i % 2 === 0`, which put three wisps rising off every even-numbered
  // SKU in the catalogue — cold chips, and now cold crackers.
  if (STEAMED.indexOf(art) >= 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = Math.max(1.4, h * 0.026);
    for (let k = 0; k < 3; k++) {
      const sx = cx + w * (-0.16 + k * 0.16);
      ctx.beginPath();
      ctx.moveTo(sx, cy - h * 0.12);
      ctx.quadraticCurveTo(sx + w * 0.07, cy - h * 0.34, sx - w * 0.03, cy - h * 0.52);
      ctx.stroke();
    }
  }
  ctx.restore();

  // the photo sits in a soft vignette so its edges do not cut the print field.
  // It used to be pure black at 0.5/0.45, which undid the coloured field on both
  // edges and put the charcoal band back; a darkened version of the same hue
  // keeps the seam invisible without draining the colour out of the pack.
  const vg = ctx.createLinearGradient(0, y, 0, y + h);
  const v0 = hexRGB(shade(field, -0.26));
  const vs = `${Math.round(v0[0])},${Math.round(v0[1])},${Math.round(v0[2])},`;
  vg.addColorStop(0, `rgba(${vs}0.5)`);
  vg.addColorStop(0.16, `rgba(${vs}0)`);
  vg.addColorStop(0.86, `rgba(${vs}0)`);
  vg.addColorStop(1, `rgba(${vs}0.42)`);
  ctx.fillStyle = vg;
  ctx.fillRect(x, y, w, h);
}

// The wrap band of a bottle: this is the readable part, so it gets the density.
function drawSleeve(ctx, ox, oy, sku, rnd, i = 0) {
  const bh = Math.round(CELL * BAND_V);
  const by = oy + CELL - bh;
  const f0 = vivid(sku.g[0], 0.46, 1.45, 0.62);
  const f1 = vivid(sku.g[1], 0.56, 1.4, 0.34);
  const lp = sku.lp || (sku.k === 'can' ? 'ribbon'
    : sku.art === 'swirl' || sku.art === 'bubble' ? 'script'
    : sku.art === 'milk' ? 'dairy'
    : sku.art === 'leaf' || sku.art === 'wheat' || sku.art === 'jasmine' ? 'vertical'
    : sku.art === 'orange' || sku.art === 'grape' || sku.art === 'tomato' || sku.art === 'lime' || sku.art === 'peach' || sku.art === 'mango' ? 'fresh'
    : 'ribbon');

  // The field. Every layout below paints onto this, so the families still differ
  // by colour and only agree on the wrap geometry.
  const grd = ctx.createLinearGradient(0, by, 0, by + bh);
  if (lp === 'dairy') {
    grd.addColorStop(0, '#fbfdff');
    grd.addColorStop(0.72, '#f2f7fc');
    grd.addColorStop(1, '#dfeaf5');
  } else if (lp === 'vertical') {
    grd.addColorStop(0, shade(f0, 0.06));
    grd.addColorStop(0.5, f0);
    grd.addColorStop(1, shade(f0, -0.05));
  } else {
    grd.addColorStop(0, f0);
    grd.addColorStop(0.55, f1);
    grd.addColorStop(1, f0);
  }
  ctx.fillStyle = grd;
  ctx.fillRect(ox, by, CELL, bh);
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(ox, by, CELL, 2);
  ctx.fillRect(ox, by + bh - 2, CELL, 2);

  ctx.save();
  ctx.beginPath(); ctx.rect(ox, by, CELL, bh); ctx.clip();

  if (lp === 'script') {
    // A cola wrap is one diagonal cut of light across a flat colour, and nothing
    // else: the mark has to survive being 20 mm wide on a shelf edge.
    ctx.fillStyle = 'rgba(255,255,255,0.17)';
    ctx.beginPath();
    ctx.moveTo(ox, by + bh * 0.74); ctx.lineTo(ox + CELL, by + bh * 0.36);
    ctx.lineTo(ox + CELL, by + bh * 0.52); ctx.lineTo(ox, by + bh * 0.92);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = Math.max(3, bh * 0.055);
    ctx.beginPath();
    ctx.moveTo(ox + CELL * 0.02, by + bh * 0.66);
    ctx.bezierCurveTo(ox + CELL * 0.3, by + bh * 0.42, ox + CELL * 0.66, by + bh * 0.86, ox + CELL * 1.02, by + bh * 0.5);
    ctx.stroke();
  } else if (lp === 'fresh') {
    // juice and clear soda: an upward splash, drawn as arcs fanning from a point
    // below the band so they read as fluid coming up through the label
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = Math.max(2, bh * 0.03);
    for (let k = 0; k < 5; k++) {
      ctx.beginPath();
      ctx.arc(ox + CELL * (0.2 + k * 0.16), by + bh * 1.5, bh * (0.9 + k * 0.07), -2.5, -0.7);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.ellipse(ox + CELL * 0.5, by + bh * 0.52, CELL * 0.44, bh * 0.3, 0, 0, 6.3);
    ctx.fill();
  } else if (lp === 'dairy') {
    // milk: a hard blue band at the top of the wrap and a horizon line, because
    // dairy cases are the one place a label is allowed to be mostly white
    ctx.fillStyle = shade(f1, -0.16);
    ctx.fillRect(ox, by, CELL, bh * 0.2);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(ox, by + bh * 0.2, CELL, 2);
    ctx.fillStyle = 'rgba(120,170,215,0.22)';
    ctx.beginPath();
    ctx.moveTo(ox, by + bh * 0.8);
    ctx.quadraticCurveTo(ox + CELL * 0.5, by + bh * 0.6, ox + CELL, by + bh * 0.82);
    ctx.lineTo(ox + CELL, by + bh); ctx.lineTo(ox, by + bh);
    ctx.closePath(); ctx.fill();
  } else {
    // ribbon and vertical share the diagonal accent the current bottles have
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.moveTo(ox, by + bh * 0.72); ctx.lineTo(ox + CELL, by + bh * 0.5);
    ctx.lineTo(ox + CELL, by + bh * 0.62); ctx.lineTo(ox, by + bh * 0.86);
    ctx.closePath(); ctx.fill();
    if (lp === 'vertical') {
      ctx.strokeStyle = 'rgba(180,150,80,0.6)';
      ctx.lineWidth = Math.max(1.5, bh * 0.014);
      ctx.strokeRect(ox + CELL * 0.06, by + bh * 0.08, CELL * 0.88, bh * 0.84);
    }
  }
  ctx.restore();

  // Back panel first, then the faces paint over the overlap.
  nutritionTable(ctx, ox + CELL * 0.14, by + bh * 0.14, CELL * 0.19, bh * 0.68, rnd);
  barcode(ctx, ox + CELL * 0.66, by + bh * 0.52, CELL * 0.18, bh * 0.32, rnd);

  const inkOn = lp === 'vertical' || lp === 'fresh' || lp === 'dairy' ? sku.ink : '#f6f2e6';
  const face = (cx) => {
    if (lp === 'vertical') {
      // The unsweetened-tea layout: no picture of the drink at all. The name runs
      // down the wrap in tall mincho, the leaf mark sits small at the foot, and
      // the whole thing is held apart by air.
      ctx.fillStyle = 'rgba(252,250,242,0.94)';
      roundRect(ctx, cx - CELL * 0.44, by + bh * 0.06, CELL * 0.2, bh * 0.12, 3);
      ctx.fill();
      ctx.fillStyle = inkOn;
      ctx.font = JP(Math.max(8, bh * 0.1), 700);
      ctx.fillText(sku.b, cx - CELL * 0.432, by + bh * 0.15);
      const chars = sku.n.split(' ');
      const word = (chars[1] || chars[0]).slice(0, 4);
      const gs = Math.min(bh * 0.3, CELL * 0.16);
      ctx.textAlign = 'center';
      ctx.fillStyle = inkOn;
      ctx.font = JP(gs, 900);
      for (let k = 0; k < word.length; k++) {
        ctx.fillText(word[k], cx - CELL * 0.22, by + bh * 0.3 + gs * (k + 0.82));
      }
      if (chars[1]) {
        ctx.font = JP(gs * 0.44, 800);
        for (let k = 0; k < Math.min(4, chars[0].length); k++) {
          ctx.fillText(chars[0][k], cx - CELL * 0.03, by + bh * 0.28 + gs * 0.46 * (k + 0.8));
        }
      }
      ctx.fillStyle = 'rgba(252,250,242,0.92)';
      ctx.beginPath(); ctx.arc(cx + CELL * 0.28, by + bh * 0.28, bh * 0.13, 0, 6.3); ctx.fill();
      ctx.strokeStyle = inkOn; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(cx + CELL * 0.28, by + bh * 0.28, bh * 0.13, 0, 6.3); ctx.stroke();
      ctx.fillStyle = inkOn;
      ctx.font = JP(bh * 0.1, 800);
      ctx.fillText('特選', cx + CELL * 0.28, by + bh * 0.31);
      ART[sku.art || 'leaf'](ctx, cx + CELL * 0.26, by + bh * 0.66, bh * 0.4, vivid(sku.drink || sku.g[1], 0.6, 1.25, 0.42));
      ctx.fillStyle = inkOn;
      ctx.font = JP(Math.max(8, bh * 0.11), 700);
      ctx.fillText(sku.s, cx - CELL * 0.22, by + bh * 0.92);
      ctx.textAlign = 'left';
      return;
    }
    if (lp === 'dairy') {
      ctx.textAlign = 'center';
      ctx.fillStyle = shade(f1, -0.2);
      ctx.font = JP(Math.max(8, bh * 0.1), 800);
      ctx.fillText(sku.b, cx, by + bh * 0.14);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath(); ctx.ellipse(cx, by + bh * 0.42, CELL * 0.3, bh * 0.24, 0, 0, 6.3); ctx.fill();
      ctx.strokeStyle = shade(f1, -0.1); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(cx, by + bh * 0.42, CELL * 0.3, bh * 0.24, 0, 0, 6.3); ctx.stroke();
      ART[sku.art || 'milk'](ctx, cx - CELL * 0.16, by + bh * 0.42, bh * 0.34, vivid(sku.cap, 0.5, 1.2, 0.5));
      ctx.fillStyle = sku.ink;
      ctx.font = JP(bh * 0.24, 900);
      ctx.fillText(sku.n.split(' ')[0], cx + CELL * 0.05, by + bh * 0.5);
      ctx.fillStyle = 'rgba(20,60,110,0.9)';
      roundRect(ctx, cx - CELL * 0.2, by + bh * 0.66, CELL * 0.4, bh * 0.16, 3);
      ctx.fill();
      ctx.fillStyle = '#fdfefe';
      ctx.font = JP(bh * 0.11, 800);
      ctx.fillText('成分無調整・' + sku.s, cx, by + bh * 0.775);
      ctx.textAlign = 'left';
      return;
    }
    ctx.fillStyle = vivid(sku.ink, 0.55, 1.3, 0.3);
    roundRect(ctx, cx - CELL * 0.46, by + bh * 0.05, CELL * 0.2, bh * 0.13, 3);
    ctx.fill();
    ctx.fillStyle = '#fdfcf6';
    ctx.font = JP(Math.max(9, bh * 0.12), 700);
    ctx.fillText(sku.b, cx - CELL * 0.45, by + bh * 0.155);

    if (lp === 'script') {
      // the name IS the picture: heavy, italic, running along the swoosh
      ctx.save();
      ctx.translate(cx, by + bh * 0.42);
      ctx.rotate(-0.11);
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = Math.max(2, bh * 0.05);
      ctx.font = JP(bh * 0.42, 900);
      ctx.strokeText(sku.n.split(' ')[0], 0, 0);
      ctx.fillStyle = '#fdfaf6';
      ctx.fillText(sku.n.split(' ')[0], 0, 0);
      ctx.font = JP(bh * 0.14, 800);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(sku.s, 0, bh * 0.24);
      ctx.restore();
      ctx.textAlign = 'left';
      ART[sku.art || 'swirl'](ctx, cx - CELL * 0.36, by + bh * 0.74, bh * 0.34, 'rgba(255,255,255,0.7)');
      return;
    }

    // the drink, large, on a light disc
    const fx = cx + CELL * (lp === 'fresh' ? 0.24 : 0.28);
    const fy = by + bh * 0.46;
    if (lp !== 'fresh') {
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      ctx.beginPath(); ctx.ellipse(fx, fy, CELL * 0.19, bh * 0.34, 0, 0, 6.3); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(fx, fy, CELL * 0.19, bh * 0.34, 0, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
    }
    ART[sku.art || 'none'](ctx, fx, fy, bh * (lp === 'fresh' ? 1.1 : 0.86), vivid(sku.drink || sku.g[1], 0.6, 1.3, lp === 'fresh' ? 0.62 : 0.5));
    if (lp === 'fresh') {
      ART[sku.art === 'lime' ? 'leaf' : 'drop'](ctx, fx + CELL * 0.14, fy - bh * 0.3, bh * 0.34, 'rgba(255,255,255,0.75)');
    }

    namePlate(ctx, cx - CELL * 0.46, by + bh * 0.24, CELL * 0.46, bh * 0.3, sku.n, lp === 'fresh' ? '#fffdf4' : f1, sku, bh * 0.24);
    const second = sku.n.split(' ')[1];
    ctx.fillStyle = '#f6f2e6';
    ctx.font = JP(Math.max(9, bh * 0.11), 700);
    ctx.fillText(second || sku.s, cx - CELL * 0.45, by + bh * 0.68);
    fitText(ctx, sku.s, cx - CELL * 0.44, by + bh * 0.88, CELL * 0.3, bh * 0.13, '#f6f2e6');
  };

  // Two readable faces per wrap: one at u = 0.5, one straddling the seam.
  face(ox + CELL * 0.5);
  ctx.save(); ctx.beginPath(); ctx.rect(ox, by, CELL * 0.22, bh); ctx.clip(); face(ox); ctx.restore();
  ctx.save(); ctx.beginPath(); ctx.rect(ox + CELL * 0.78, by, CELL * 0.22, bh); ctx.clip(); face(ox + CELL); ctx.restore();
  promoFlag(ctx, ox, by, CELL * 0.78, by, i);

  // Condensation. A chilled PET bottle sweats, and the droplets are the single
  // cheapest cue that the drink came out of the case rather than the shelf.
  if (lp !== 'dairy') {
    ctx.save();
    ctx.beginPath(); ctx.rect(ox, by, CELL, bh); ctx.clip();
    for (let k = 0; k < 34; k++) {
      const dx = ox + rnd() * CELL;
      const dy = by + rnd() * bh;
      const dr = Math.max(0.8, bh * (0.008 + rnd() * 0.026));
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.beginPath(); ctx.ellipse(dx, dy, dr, dr * 1.25, 0, 0, 6.3); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath(); ctx.ellipse(dx - dr * 0.3, dy - dr * 0.5, dr * 0.34, dr * 0.24, 0, 0, 6.3); ctx.fill();
    }
    ctx.restore();
  }

  // Cap art lives in the free strip above the band: canvas top = v 1.
  const cs = CELL * 0.13;
  const cx = ox + CELL * 0.86;
  const cy = oy + CELL * 0.03;
  ctx.fillStyle = sku.cap;
  ctx.beginPath(); ctx.arc(cx + cs / 2, cy + cs / 2, cs / 2, 0, 6.3); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx + cs / 2, cy + cs / 2, cs * 0.3, 0, 6.3); ctx.stroke();
}

// Front | gusset | back for bags, cartons, trays and books.
function drawFace(ctx, ox, oy, sku, rnd, i = 0) {
  const fw = CELL * 0.78;
  const gw = CELL * 0.14;
  const bw = CELL - fw - gw;

  const f0 = vivid(sku.g[0]);
  const f1 = vivid(sku.g[1]);
  const grd = ctx.createLinearGradient(0, oy, 0, oy + CELL);
  grd.addColorStop(0, f0);
  grd.addColorStop(0.5, f1);
  grd.addColorStop(1, f0);
  ctx.fillStyle = grd;
  ctx.fillRect(ox, oy, fw, CELL);

  const isBag = sku.k === 'bag';
  if (isBag) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(ox, oy, fw, CELL * 0.05);
    ctx.fillRect(ox, oy + CELL * 0.95, fw, CELL * 0.05);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (let k = 0; k < 26; k++) ctx.fillRect(ox + (k * fw) / 26, oy + CELL * 0.048, 2, 4);
    ctx.fillStyle = 'rgba(20,22,28,0.6)';
    roundRect(ctx, ox + fw * 0.42, oy + CELL * 0.008, fw * 0.16, CELL * 0.026, 6);
    ctx.fill();
  }

  // A printed field needs a hard top light and a bottom shade, otherwise a
  // 30-cm-tall bag of chips reads as flat unprinted card.
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.fillRect(ox, oy + CELL * 0.06, fw, CELL * 0.2);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(ox, oy + CELL * 0.78, fw, CELL * 0.12);

  ctx.fillStyle = vivid(sku.cap, 0.5, 1.3, 0.42);
  roundRect(ctx, ox + fw * 0.05, oy + CELL * 0.075, fw * 0.3, CELL * 0.075, 4);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2;
  roundRect(ctx, ox + fw * 0.05, oy + CELL * 0.075, fw * 0.3, CELL * 0.075, 4);
  ctx.stroke();
  ctx.fillStyle = '#fdfcf6';
  ctx.font = JP(15, 700);
  ctx.fillText(sku.b, ox + fw * 0.08, oy + CELL * 0.129);

  // Name plate: the big block of contrast that makes a bay of bags legible.
  namePlate(ctx, ox + fw * 0.06, oy + CELL * (isBag ? 0.185 : 0.2), fw * 0.88, CELL * 0.15,
    sku.n, f0, sku, isBag ? 30 : 34);

  ctx.save();
  ctx.translate(ox + fw * 0.5, oy + CELL * 0.4);
  ctx.rotate(-0.04);
  ctx.font = `italic 700 ${20}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.fillStyle = luma(f0) > 0.5 ? 'rgba(20,22,30,0.9)' : 'rgba(255,255,255,0.95)';
  ctx.fillText(sku.s, 0, 0);
  ctx.restore();

  // product window: the actual food, at real size, on a dark plate
  foodWindow(ctx, ox + fw * 0.07, oy + CELL * 0.45, fw * 0.86, CELL * 0.28, sku, sku.art, i);

  promoFlag(ctx, ox, oy, fw, oy, i);

  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.fillRect(ox, oy + CELL * 0.9, fw, CELL * 0.1);
  ctx.fillStyle = f1;
  ctx.fillRect(ox, oy + CELL * 0.9, fw * 0.26, CELL * 0.1);
  ctx.fillStyle = 'rgba(30,30,40,0.75)';
  ctx.font = JP(12, 700);
  ctx.fillText(sku.s, ox + fw * 0.04, oy + CELL * 0.962);
  for (let k = 0; k < 3; k++) ctx.fillRect(ox + fw * (0.4 + k * 0.19), oy + CELL * 0.945, fw * 0.13, 3);

  ctx.fillStyle = shade(f1, -0.12);
  ctx.fillRect(ox + fw, oy, gw, CELL);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(ox + fw, oy, gw, CELL);
  ctx.save();
  ctx.translate(ox + fw + gw * 0.55, oy + CELL * 0.5);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = JP(13, 700);
  ctx.textAlign = 'center';
  ctx.fillText(sku.n, 0, 0);
  ctx.restore();

  const bx = ox + fw + gw;
  ctx.fillStyle = shade(f0, -0.05);
  ctx.fillRect(bx, oy, bw, CELL);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(bx + 2, oy + CELL * 0.06, bw - 4, CELL * 0.5);
  nutritionTable(ctx, bx + 3, oy + CELL * 0.08, bw - 6, CELL * 0.44, rnd);
  ctx.save();
  ctx.translate(bx + bw * 0.5, oy + CELL * 0.78);
  ctx.rotate(-Math.PI / 2);
  barcode(ctx, -CELL * 0.16, -bw * 0.3, CELL * 0.32, bw * 0.6, rnd);
  ctx.restore();
}

// The snack-bag grammar, which is a different document from a carton: crimped
// seals top and bottom, a sun arc behind a ribbon brand block, the product name
// in huge outlined type, a diagonal flavour band, the food photographed across
// the lower two thirds, and a weight badge. Reusing the carton layout for bags is
// what made the whole お菓子 aisle read as a row of medicine boxes.
function drawSnackBag(ctx, ox, oy, sku, rnd, i = 0) {
  const fw = CELL * 0.78;
  const f0 = vivid(sku.g[0], 0.5, 1.5, 0.55);
  const f1 = vivid(sku.g[1], 0.6, 1.45, 0.34);
  const cx = ox + fw / 2;
  const isMen = sku.art === 'ramen' || sku.art === 'noodle';
  // A brand family sells itself with one claim repeated across every flavour, so
  // the band text comes from the food. A SKU may override it when the flavour has
  // something of its own to say — otherwise the shiitake pack advertises butter.
  const claim = sku.claim
    || (isMen ? '熱湯3分・つゆまで本気'
    : sku.art === 'chip' ? 'じゃがいも国産100%'
    : sku.art === 'shrimp' ? 'えびの旨みぎゅっと'
    : sku.art === 'weed' ? '有明産のり使用'
    : sku.art === 'cheese' ? 'チーズたっぷり6倍'
    : sku.art === 'stick' ? 'ぽりぽり食感そのまま'
    : sku.art === 'nut' ? '無塩・素焼きミックス'
    : sku.art === 'corn' ? '甜玉米の甘みそのまま'
    : sku.art === 'noodleblock' ? 'そのままパリッ・油不使用'
    : sku.art === 'choco' ? 'ベルギー産カカオ使用'
    : sku.art === 'cracker' ? '発酵バターと藻塩'
    : sku.art === 'cookie' ? '塩気と甘みのあいだ'
    : 'うまみぎゅっと一袋');
  const maker = isMen || sku.art === 'noodleblock' ? 'ヨリミチ食品'
    : sku.art === 'choco' || sku.art === 'cookie' ? 'ヨリミチ製菓・チョコ工房' : 'ヨリミチ製菓';
  const tagline = sku.tagline
    || (isMen ? 'ノンフライめん・1人前'
    : sku.art === 'noodleblock' ? 'かみしめるほど出るだしの袋麺'
    : sku.art === 'cracker' ? '三つ折り生地・12枚入'
    : 'うまさたっぷり・国産ポテト使用');

  const grd = ctx.createLinearGradient(ox, oy, ox + fw * 0.45, oy + CELL);
  grd.addColorStop(0, shade(f0, 0.13));
  grd.addColorStop(0.5, f0);
  grd.addColorStop(1, f1);
  ctx.fillStyle = grd;
  ctx.fillRect(ox, oy, fw, CELL);

  // Sun arc: the rays have to be clipped to the brand zone or they cut across the
  // food photo and it stops looking like a photograph.
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, fw, CELL * 0.44);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  const rx = cx;
  const ry = oy + CELL * 0.27;
  for (let k = 0; k < 16; k++) {
    const a0 = (k / 16) * 6.283 + 0.2;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.arc(rx, ry, CELL * 1.2, a0, a0 + 0.19);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  foodPhoto(ctx, ox + fw * 0.02, oy + CELL * 0.44, fw * 0.96, CELL * 0.42, sku, rnd, i);

  // Heat-sealed film: a pale crimp band with a zigzag and a tear notch on each
  // side. The geometry carries a plain seal bar; this is the print on it.
  const crimp = (yc, dir) => {
    ctx.fillStyle = 'rgba(246,244,236,0.9)';
    ctx.fillRect(ox, yc, fw, CELL * 0.05);
    ctx.fillStyle = 'rgba(30,32,40,0.5)';
    for (let k = 0; k < 30; k++) {
      const zx = ox + (k * fw) / 30;
      ctx.beginPath();
      ctx.moveTo(zx, yc + CELL * 0.05);
      ctx.lineTo(zx + fw / 60, yc + CELL * 0.05 - dir * CELL * 0.018);
      ctx.lineTo(zx + 2 * fw / 60, yc + CELL * 0.05);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = shade(f1, -0.18);
    ctx.fillRect(ox, yc + (dir > 0 ? CELL * 0.05 : -CELL * 0.012), fw, CELL * 0.012);
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#141620';
      ctx.beginPath();
      ctx.moveTo(cx + side * fw * 0.5, yc + CELL * 0.018);
      ctx.lineTo(cx + side * fw * 0.44, yc + CELL * 0.036);
      ctx.lineTo(cx + side * fw * 0.5, yc + CELL * 0.05);
      ctx.closePath();
      ctx.fill();
    }
  };
  crimp(oy, 1);
  crimp(oy + CELL * 0.95, -1);

  // Ribbon brand block: one colour for the whole family, so a shopper reads the
  // brand across four flavours instead of four unrelated products.
  const rbw = fw * 0.54;
  const rbh = CELL * 0.082;
  const rby = oy + CELL * 0.088;
  ctx.save();
  ctx.translate(cx, rby + rbh / 2);
  ctx.rotate(-0.035);
  const ribbon = vivid(sku.cap, 0.58, 1.4, 0.4);
  ctx.fillStyle = shade(ribbon, -0.16);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * rbw * 0.5, -rbh * 0.5);
    ctx.lineTo(side * rbw * 0.68, 0);
    ctx.lineTo(side * rbw * 0.5, rbh * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = ribbon;
  roundRect(ctx, -rbw / 2, -rbh / 2, rbw, rbh, rbh * 0.22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 2;
  roundRect(ctx, -rbw / 2 + 2, -rbh / 2 + 2, rbw - 4, rbh - 4, rbh * 0.2);
  ctx.stroke();
  ctx.fillStyle = '#fdfcf6';
  ctx.font = JP(rbh * 0.66, 900);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sku.b, 0, 1);
  ctx.restore();

  // Product name: the biggest thing on the bag, outlined so it survives both a
  // dark field and the highlight wash above it.
  const parts = String(sku.n).split(' ');
  const dark = luma(f0) < 0.42;
  const inkFill = dark ? '#fdfaf2' : '#fffdf6';
  const inkEdge = dark ? shade(f1, -0.2) : 'rgba(24,22,30,0.92)';
  ctx.textAlign = 'center';
  if (parts.length > 1 && String(sku.n).length > 6) {
    outlinedText(ctx, parts[0], cx, oy + CELL * 0.205, CELL * 0.098, inkFill, inkEdge);
    outlinedText(ctx, parts.slice(1).join(' '), cx, oy + CELL * 0.288, CELL * 0.086, inkFill, inkEdge);
  } else {
    outlinedText(ctx, sku.n, cx, oy + CELL * 0.245, CELL * 0.112, inkFill, inkEdge);
  }

  // Diagonal flavour band carrying the weight, drawn edge to edge so it reads as
  // a band of the bag and not as a sticker.
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, fw, CELL);
  ctx.clip();
  ctx.translate(cx, oy + CELL * 0.352);
  ctx.rotate(-0.06);
  ctx.fillStyle = shade(f1, -0.06);
  ctx.fillRect(-fw, -CELL * 0.035, fw * 2, CELL * 0.07);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(-fw, -CELL * 0.035, fw * 2, CELL * 0.011);
  ctx.fillStyle = '#fdfcf6';
  ctx.font = JP(CELL * 0.045, 900);
  ctx.textBaseline = 'middle';
  ctx.fillText(claim, 0, CELL * 0.008);
  ctx.restore();

  // 内容量 disc. Japanese packages never print a price — that is the shelf rail's
  // job — so the corner badge carries the weight, which is what a shopper checks.
  const br = CELL * 0.058;
  ctx.fillStyle = '#fdfcf6';
  ctx.beginPath();
  ctx.arc(ox + fw * 0.115, oy + CELL * 0.895, br, 0, 6.3);
  ctx.fill();
  ctx.strokeStyle = shade(f1, -0.12);
  ctx.lineWidth = Math.max(1.5, br * 0.16);
  ctx.beginPath();
  ctx.arc(ox + fw * 0.115, oy + CELL * 0.895, br * 0.8, 0, 6.3);
  ctx.stroke();
  ctx.fillStyle = '#1c1e26';
  ctx.font = JP(br * 0.82, 900);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sku.s, ox + fw * 0.115, oy + CELL * 0.897);
  ctx.font = JP(br * 0.36, 700);
  ctx.fillText('内容量', ox + fw * 0.115, oy + CELL * 0.926);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(253,252,246,0.92)';
  ctx.font = JP(CELL * 0.032, 700);
  ctx.fillText(maker, ox + fw * 0.2, oy + CELL * 0.874);
  ctx.fillText(tagline, ox + fw * 0.2, oy + CELL * 0.912);
  for (let k = 0; k < 3; k++) {
    ctx.fillStyle = 'rgba(20,22,30,0.45)';
    ctx.fillRect(ox + fw * (0.66 + k * 0.09), oy + CELL * 0.9, fw * 0.055, 3);
  }

  promoFlag(ctx, ox, oy, fw, oy, i);

  // Gusset and back: the gusset is a darker fold of the same film, the back is
  // the legal panel every bag carries.
  sideAndBack(ctx, ox, oy, sku, rnd, f0, f1);
}

// The two narrow faces behind a package's front: a folded side carrying the
// vertical name, and the legal panel with nutrition and barcode.
function sideAndBack(ctx, ox, oy, sku, rnd, f0, f1) {
  const fw = CELL * 0.78;
  const gw = CELL * 0.14;
  const bw = CELL - fw - gw;
  ctx.fillStyle = shade(f1, -0.14);
  ctx.fillRect(ox + fw, oy, gw, CELL);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(ox + fw, oy, gw, CELL);
  ctx.save();
  ctx.translate(ox + fw + gw * 0.55, oy + CELL * 0.5);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = JP(13, 700);
  ctx.textAlign = 'center';
  ctx.fillText(sku.n, 0, 0);
  ctx.restore();

  const bx = ox + fw + gw;
  ctx.fillStyle = shade(f0, -0.06);
  ctx.fillRect(bx, oy, bw, CELL);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillRect(bx + 1, oy + CELL * 0.08, bw - 2, CELL * 0.52);
  nutritionTable(ctx, bx + 2, oy + CELL * 0.1, bw - 4, CELL * 0.46, rnd);
  ctx.save();
  ctx.translate(bx + bw * 0.5, oy + CELL * 0.78);
  ctx.rotate(-Math.PI / 2);
  barcode(ctx, -CELL * 0.16, -bw * 0.3, CELL * 0.32, bw * 0.6, rnd);
  ctx.restore();
}

// A biscuit box sells the biscuits: brand band, a printed window with the tray
// showing through the film, name plate across the bottom.
// ------------------------------------------------------ chilled protein pack
// A vacuum pack is a photograph with a band welded over it. The product fills
// the face because there is no air left to hold a margin, the film draws into
// the corner clips, and the only printing that survives is a brand plate and a
// weight. None of the snack-bag grammar applies, so it gets its own renderer.
function drawVac(ctx, ox, oy, sku, rnd, i = 0) {
  const fw = CELL * 0.78;
  const cx = ox + fw / 2;
  const f0 = vivid(sku.g[0], 0.4, 1.3, 0.68);
  const f1 = vivid(sku.g[1], 0.5, 1.24, 0.46);
  const hot = sku.cap;

  ctx.save();
  ctx.beginPath(); ctx.rect(ox, oy, fw, CELL); ctx.clip();
  const grd = ctx.createLinearGradient(ox, oy, ox + fw * 0.55, oy + CELL);
  grd.addColorStop(0, f0);
  grd.addColorStop(1, f1);
  ctx.fillStyle = grd;
  ctx.fillRect(ox, oy, fw, CELL);

  // the contents, pressed flat against the window side of the film
  ctx.globalAlpha = 0.95;
  if (sku.art === 'sausage') {
    for (let k = 0; k < 4; k++) {
      const yy = oy + CELL * (0.19 + k * 0.19);
      ctx.fillStyle = k % 2 ? shade(f1, -0.05) : shade(f1, -0.13);
      roundRect(ctx, ox + fw * 0.09, yy, fw * 0.82, CELL * 0.14, CELL * 0.07);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,244,228,0.42)';
      ctx.beginPath();
      ctx.ellipse(cx, yy + CELL * 0.035, fw * 0.33, CELL * 0.016, 0, 0, 6.3);
      ctx.fill();
      // the twisted ends of a linked casing
      ctx.fillStyle = shade(f1, -0.24);
      ctx.fillRect(ox + fw * 0.055, yy + CELL * 0.055, fw * 0.04, CELL * 0.03);
      ctx.fillRect(ox + fw * 0.905, yy + CELL * 0.055, fw * 0.04, CELL * 0.03);
    }
  } else {
    for (let k = 0; k < 4; k++) {
      const yy = oy + CELL * (0.16 + k * 0.2);
      ctx.fillStyle = k % 2 ? shade(f1, -0.04) : shade(f1, -0.15);
      ctx.beginPath();
      ctx.moveTo(ox + fw * 0.07, yy + CELL * 0.05);
      ctx.quadraticCurveTo(cx, yy - CELL * 0.055, ox + fw * 0.93, yy + CELL * 0.035);
      ctx.quadraticCurveTo(cx, yy + CELL * 0.19, ox + fw * 0.07, yy + CELL * 0.05);
      ctx.closePath();
      ctx.fill();
      // the fat line along the top of each slice
      ctx.strokeStyle = 'rgba(255,247,238,0.62)';
      ctx.lineWidth = CELL * 0.014;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // Film. Without the draw-seam wrinkles and one long sheen a vacuum pack is
  // indistinguishable from a printed card.
  ctx.strokeStyle = 'rgba(255,255,255,0.34)';
  ctx.lineWidth = CELL * 0.007;
  for (let k = 0; k < 9; k++) {
    const t = k / 9;
    const ex = ox + fw * (t < 0.5 ? 0.02 + t * 0.24 : 0.76 + (t - 0.5) * 0.24);
    const ey = oy + CELL * (0.06 + ((k * 0.37) % 0.86));
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.quadraticCurveTo(ex + fw * 0.05, ey + CELL * 0.03, ex + fw * 0.1, ey + CELL * 0.005);
    ctx.stroke();
  }
  const sg = ctx.createLinearGradient(ox, 0, ox + fw, 0);
  sg.addColorStop(0, 'rgba(255,255,255,0.36)');
  sg.addColorStop(0.16, 'rgba(255,255,255,0.05)');
  sg.addColorStop(0.6, 'rgba(0,0,0,0.02)');
  sg.addColorStop(0.8, 'rgba(255,255,255,0.24)');
  sg.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = sg;
  ctx.fillRect(ox, oy, fw, CELL);

  // Brand plate: a square-edged cream band, because a flexo press prints a rule
  // across the pack rather than a ribbon over the photo.
  const py = oy + CELL * 0.3;
  ctx.save();
  ctx.translate(cx, py + CELL * 0.1);
  ctx.rotate(-0.018);
  ctx.fillStyle = 'rgba(252,248,240,0.95)';
  ctx.fillRect(-fw * 0.47, -CELL * 0.1, fw * 0.94, CELL * 0.2);
  ctx.fillStyle = hot;
  ctx.fillRect(-fw * 0.47, -CELL * 0.1, fw * 0.94, CELL * 0.045);
  ctx.textAlign = 'center';
  ctx.fillStyle = shade(hot, -0.15);
  ctx.font = JP(CELL * 0.03, 800);
  ctx.fillText('ヨリミチチルド', 0, -CELL * 0.062);
  ctx.fillStyle = sku.ink;
  ctx.font = JP(CELL * 0.088, 900);
  ctx.fillText(sku.n, 0, CELL * 0.043);
  ctx.fillStyle = 'rgba(60,50,44,0.72)';
  ctx.font = JP(CELL * 0.031, 700);
  ctx.fillText(`${sku.s}・要冷蔵10℃以下`, 0, CELL * 0.078);
  ctx.restore();

  // weight disc, bottom right, the one round mark on an otherwise square pack
  ctx.fillStyle = hot;
  ctx.beginPath(); ctx.arc(ox + fw * 0.82, oy + CELL * 0.83, CELL * 0.072, 0, 6.3); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = CELL * 0.008;
  ctx.beginPath(); ctx.arc(ox + fw * 0.82, oy + CELL * 0.83, CELL * 0.058, 0, 6.3); ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fffaef';
  ctx.font = JP(CELL * 0.042, 900);
  ctx.fillText(sku.s, ox + fw * 0.82, oy + CELL * 0.845);
  ctx.textAlign = 'left';
  ctx.restore();

  // the folded clear rim the sealer actually leaves behind
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = CELL * 0.02;
  ctx.strokeRect(ox + CELL * 0.01, oy + CELL * 0.01, fw - CELL * 0.02, CELL - CELL * 0.02);
  sideAndBack(ctx, ox, oy, sku, rnd, f0, f1);
}

// ------------------------------------------------------- 飲むゼリー spout pouch
// A stand-up pouch reads as a soft rectangular cushion: the art runs off all
// four edges, the corners are rounded by the fill, and a block of gusset shows
// on one side. The print is centred on the true front panel, which the geometry
// maps to the middle of the cell, so the outer thirds only ever reach the seal.
function drawSpout(ctx, ox, oy, sku, rnd, i = 0) {
  const p0 = ox + CELL * 0.21;
  const pw = CELL * 0.58;
  const cx = p0 + pw / 2;
  const f0 = vivid(sku.g[0], 0.34, 1.24, 0.8);
  const f1 = vivid(sku.g[1], 0.46, 1.22, 0.58);
  const hot = sku.cap;

  // full-cell field so the gusset and the seals carry the same colour
  const bg = ctx.createLinearGradient(ox, oy, ox + CELL, oy + CELL);
  bg.addColorStop(0, f0);
  bg.addColorStop(1, f1);
  ctx.fillStyle = bg;
  ctx.fillRect(ox, oy, CELL, CELL);

  ctx.save();
  ctx.beginPath();
  roundRect(ctx, p0, oy + CELL * 0.015, pw, CELL * 0.97, CELL * 0.05);
  ctx.clip();
  ctx.fillStyle = bg;
  ctx.fillRect(p0, oy, pw, CELL);

  // a pale halo behind the fruit so the name has something to sit on
  const hg = ctx.createRadialGradient(cx, oy + CELL * 0.3, 0, cx, oy + CELL * 0.3, pw * 0.62);
  hg.addColorStop(0, 'rgba(255,255,255,0.85)');
  hg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(p0, oy, pw, CELL);

  // the fruit, drawn oversized and tilted: it should look too big for the pack
  ctx.save();
  ctx.translate(cx, oy + CELL * 0.31);
  ctx.rotate(-0.2);
  const asz = pw * 0.86;
  if (sku.art === 'peach' || sku.art === 'orange' || sku.art === 'mango' || sku.art === 'grape' || sku.art === 'apple') {
    const pal = { peach: ['#f8bccf', '#e2688f'], orange: ['#ffca62', '#ec7f18'], mango: ['#ffd45e', '#f08a10'], grape: ['#b791dd', '#632e93'], apple: ['#95c93c', '#31752d'] }[sku.art];
    ctx.fillStyle = pal[0];
    ctx.beginPath(); ctx.arc(0, 0, asz * 0.3, 0, 6.3); ctx.fill();
    ctx.fillStyle = pal[1];
    ctx.beginPath(); ctx.arc(asz * 0.11, -asz * 0.1, asz * 0.22, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.ellipse(-asz * 0.11, asz * 0.08, asz * 0.09, asz * 0.15, 0.5, 0, 6.3); ctx.fill();
    ctx.fillStyle = '#4d8f38';
    ctx.beginPath(); ctx.ellipse(asz * 0.05, -asz * 0.3, asz * 0.15, asz * 0.06, -0.5, 0, 6.3); ctx.fill();
  } else {
    // yoghurt: a swirl of the drink itself with a berry on top
    ctx.fillStyle = '#f7f1e2';
    ctx.beginPath(); ctx.arc(0, 0, asz * 0.29, 0, 6.3); ctx.fill();
    ctx.strokeStyle = '#e2d3b6'; ctx.lineWidth = asz * 0.055;
    ctx.beginPath();
    for (let k = 0; k <= 22; k++) {
      const a = (k / 22) * 4.6;
      const rr = asz * 0.06 + k * asz * 0.011;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.fillStyle = '#c8395f';
    ctx.beginPath(); ctx.arc(asz * 0.16, -asz * 0.2, asz * 0.075, 0, 6.3); ctx.fill();
  }
  ctx.restore();

  // name block
  ctx.textAlign = 'center';
  ctx.fillStyle = hot;
  roundRect(ctx, cx - pw * 0.36, oy + CELL * 0.49, pw * 0.72, CELL * 0.052, CELL * 0.026);
  ctx.fill();
  ctx.fillStyle = '#fffbf2';
  ctx.font = JP(CELL * 0.03, 800);
  ctx.fillText('飲むタイプ', cx, oy + CELL * 0.526);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = JP(CELL * 0.033, 700);
  ctx.fillText(sku.b, cx, oy + CELL * 0.585);
  ctx.strokeStyle = 'rgba(60,50,44,0.5)'; ctx.lineWidth = 2;
  const nw = pw * 0.9;
  ctx.beginPath();
  ctx.moveTo(cx - nw / 2, oy + CELL * 0.598); ctx.lineTo(cx + nw / 2, oy + CELL * 0.598);
  ctx.stroke();
  ctx.fillStyle = shade(hot, -0.2);
  ctx.font = JP(CELL * 0.082, 900);
  ctx.fillText(sku.n.replace(/^飲むゼリー /, ''), cx, oy + CELL * 0.682);
  ctx.fillStyle = 'rgba(70,58,50,0.74)';
  ctx.font = JP(CELL * 0.03, 700);
  ctx.fillText('果肉入り・よく冷やしてお召しあがりください', cx, oy + CELL * 0.726);
  ctx.font = JP(CELL * 0.038, 800);
  ctx.fillText(sku.s, cx, oy + CELL * 0.8);
  ctx.textAlign = 'left';

  // the pouch bulges: a bright vertical at a fifth, a dark fold at four fifths
  const wg = ctx.createLinearGradient(p0, 0, p0 + pw, 0);
  wg.addColorStop(0, 'rgba(0,0,0,0.28)');
  wg.addColorStop(0.12, 'rgba(255,255,255,0.2)');
  wg.addColorStop(0.3, 'rgba(255,255,255,0.02)');
  wg.addColorStop(0.72, 'rgba(0,0,0,0.04)');
  wg.addColorStop(0.9, 'rgba(0,0,0,0.24)');
  wg.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.fillStyle = wg;
  ctx.fillRect(p0, oy, pw, CELL);
  ctx.restore();

  // top and bottom seal bars
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillRect(ox, oy, CELL, CELL * 0.035);
  ctx.fillRect(ox, oy + CELL * 0.965, CELL, CELL * 0.035);
  ctx.strokeStyle = 'rgba(120,110,102,0.5)'; ctx.lineWidth = 2;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(ox + 6, oy + CELL * 0.052); ctx.lineTo(ox + CELL - 6, oy + CELL * 0.052);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(40,34,30,0.5)';
  ctx.font = JP(CELL * 0.026, 700);
  ctx.textAlign = 'right';
  ctx.fillText('ヨリミチ乳業', ox + CELL * 0.97, oy + CELL * 0.93);
  ctx.textAlign = 'left';
}

// ------------------------------------------------------------- jerky pouch
// Matte kraft, vertical type and a die-cut window: the printed language of
// anything dried and protein-heavy, and the only no-gloss finish in the store.
function drawJerky(ctx, ox, oy, sku, rnd, i = 0) {
  const fw = CELL * 0.78;
  const cx = ox + fw / 2;
  const f0 = sku.g[0];
  const f1 = sku.g[1];
  const hot = sku.cap;
  // keep the deep base colour instead of the snack bags' forced brightness
  const grd = ctx.createLinearGradient(ox, oy, ox + fw * 0.4, oy + CELL);
  grd.addColorStop(0, shade(f0, 0.06));
  grd.addColorStop(1, shade(f1, -0.02));

  ctx.save();
  ctx.beginPath(); ctx.rect(ox, oy, fw, CELL); ctx.clip();
  ctx.fillStyle = grd;
  ctx.fillRect(ox, oy, fw, CELL);
  // kraft fibre: a speckle pass, which is what kills the plastic look
  ctx.globalAlpha = 0.09;
  for (let k = 0; k < 900; k++) {
    ctx.fillStyle = k % 3 ? '#ffffff' : '#000000';
    ctx.fillRect(ox + rnd() * fw, oy + rnd() * CELL, 1.6, 1.6);
  }
  ctx.globalAlpha = 1;

  // gold rule under the seal
  ctx.fillStyle = 'rgba(226,188,92,0.92)';
  ctx.fillRect(ox, oy + CELL * 0.085, fw, CELL * 0.016);
  ctx.fillStyle = 'rgba(226,188,92,0.55)';
  ctx.fillRect(ox, oy + CELL * 0.905, fw, CELL * 0.009);

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,246,226,0.92)';
  ctx.font = JP(CELL * 0.034, 800);
  ctx.fillText('特 選', cx, oy + CELL * 0.062);
  ctx.textAlign = 'left';

  // vertical product name down the left, one glyph per line
  const chars = sku.n.replace(/ジャーキー/, '').split('');
  const size = Math.min(CELL * 0.098, (CELL * 0.68) / chars.length);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,247,231,0.97)';
  ctx.font = JP(size, 900);
  ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
  for (let k = 0; k < chars.length; k++) {
    ctx.fillText(chars[k], ox + fw * 0.2, oy + CELL * 0.2 + size * (k + 0.85));
  }
  ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

  // the window: a rounded square cut, with the strips stacked inside it
  const wx = ox + fw * 0.42, wy = oy + CELL * 0.2, ws = fw * 0.48;
  ctx.fillStyle = 'rgba(14,8,4,0.88)';
  roundRect(ctx, wx, wy, ws, ws * 1.12, CELL * 0.03);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, wx, wy, ws, ws * 1.12, CELL * 0.03);
  ctx.clip();
  const ig = ctx.createLinearGradient(wx, wy, wx, wy + ws);
  ig.addColorStop(0, '#4a2415');
  ig.addColorStop(1, '#1a0c06');
  ctx.fillStyle = ig;
  ctx.fillRect(wx, wy, ws, ws * 1.12);
  for (let k = 0; k < 6; k++) {
    const bx = wx + ws * (0.08 + (k % 3) * 0.3);
    const by = wy + ws * (0.12 + Math.floor(k / 3) * 0.46);
    ctx.save();
    ctx.translate(bx + ws * 0.16, by + ws * 0.16);
    ctx.rotate(-0.22 + (k % 3) * 0.16);
    ART.jerky(ctx, 0, 0, ws * 0.5, vivid(hot, 0.42, 1.05, 0.44));
    ctx.restore();
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,246,226,0.5)'; ctx.lineWidth = CELL * 0.01;
  roundRect(ctx, wx, wy, ws, ws * 1.12, CELL * 0.03);
  ctx.stroke();
  // cellophane across the cut
  const cg = ctx.createLinearGradient(wx, wy, wx + ws, wy + ws);
  cg.addColorStop(0, 'rgba(255,255,255,0.26)');
  cg.addColorStop(0.42, 'rgba(255,255,255,0.02)');
  cg.addColorStop(1, 'rgba(255,255,255,0.14)');
  ctx.fillStyle = cg;
  roundRect(ctx, wx, wy, ws, ws * 1.12, CELL * 0.03);
  ctx.fill();

  // tail of the name + the claim, set under the window
  ctx.fillStyle = 'rgba(255,247,231,0.95)';
  ctx.font = JP(CELL * 0.072, 900);
  ctx.fillText('ジャーキー', ox + fw * 0.42, oy + CELL * 0.85);
  ctx.fillStyle = hot;
  ctx.fillRect(ox + fw * 0.42, oy + CELL * 0.868, fw * 0.5, CELL * 0.008);
  ctx.fillStyle = 'rgba(255,244,220,0.8)';
  ctx.font = JP(CELL * 0.028, 700);
  ctx.fillText('国産牛・無添加仕上げ', ox + fw * 0.42, oy + CELL * 0.905);
  ctx.textAlign = 'left';

  // matte laminate: a much shallower wrap gradient than a glossy snack bag
  const mg = ctx.createLinearGradient(ox, 0, ox + fw, 0);
  mg.addColorStop(0, 'rgba(255,255,255,0.07)');
  mg.addColorStop(0.4, 'rgba(255,255,255,0.02)');
  mg.addColorStop(1, 'rgba(0,0,0,0.2)');
  ctx.fillStyle = mg;
  ctx.fillRect(ox, oy, fw, CELL);

  // crimp band with the tear notches
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fillRect(ox, oy, fw, CELL * 0.042);
  ctx.fillRect(ox, oy + CELL * 0.958, fw, CELL * 0.042);
  ctx.restore();
  sideAndBack(ctx, ox, oy, sku, rnd, f0, f1);
}

// --------------------------------------------------------- chocolate bar foil
// A foil-and-paper bar: the wrapper is a dark field, the brand sits in a ruled
// plate and the bottom strip is torn so the foil shows through.
function drawBar(ctx, ox, oy, sku, rnd, i = 0) {
  const fw = CELL * 0.78;
  const cx = ox + fw / 2;
  const f0 = vivid(sku.g[0], 0.3, 1.15, 0.62);
  const f1 = vivid(sku.g[1], 0.34, 1.1, 0.34);
  const hot = sku.cap;
  const gold = 'rgba(216,178,88,0.95)';

  ctx.save();
  ctx.beginPath(); ctx.rect(ox, oy, fw, CELL); ctx.clip();
  const grd = ctx.createLinearGradient(ox, oy, ox + fw * 0.7, oy + CELL);
  grd.addColorStop(0, shade(f0, 0.1));
  grd.addColorStop(0.5, f0);
  grd.addColorStop(1, f1);
  ctx.fillStyle = grd;
  ctx.fillRect(ox, oy, fw, CELL);

  // the paper folds light in long verticals, not the round highlight of a bag
  for (let k = 0; k < 4; k++) {
    const fx = ox + fw * (0.12 + k * 0.25);
    const fg = ctx.createLinearGradient(fx - fw * 0.05, 0, fx + fw * 0.05, 0);
    fg.addColorStop(0, 'rgba(255,255,255,0)');
    fg.addColorStop(0.5, 'rgba(255,255,255,0.11)');
    fg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = fg;
    ctx.fillRect(fx - fw * 0.05, oy, fw * 0.1, CELL);
  }

  // ruled plate with the brand
  ctx.strokeStyle = gold; ctx.lineWidth = CELL * 0.008;
  ctx.strokeRect(ox + fw * 0.1, oy + CELL * 0.2, fw * 0.8, CELL * 0.34);
  ctx.strokeRect(ox + fw * 0.118, oy + CELL * 0.218, fw * 0.764, CELL * 0.304);
  ctx.fillStyle = 'rgba(18,10,6,0.32)';
  ctx.fillRect(ox + fw * 0.118, oy + CELL * 0.218, fw * 0.764, CELL * 0.304);

  ctx.textAlign = 'center';
  ctx.fillStyle = gold;
  ctx.font = JP(CELL * 0.03, 800);
  ctx.fillText(sku.b, cx, oy + CELL * 0.278);
  ctx.fillStyle = sku.ink;
  ctx.font = JP(CELL * 0.062, 900);
  const short = sku.n.replace(/^なまチョコ/, '');
  ctx.fillText(short.slice(0, 6), cx, oy + CELL * 0.368);
  if (short.length > 6) {
    ctx.font = JP(CELL * 0.046, 900);
    ctx.fillText(short.slice(6), cx, oy + CELL * 0.428);
  }
  ctx.fillStyle = 'rgba(255,246,228,0.75)';
  ctx.font = JP(CELL * 0.026, 700);
  ctx.fillText(sku.s, cx, oy + CELL * 0.505);

  // the cocoa row: three squares breaking out of the bottom of the plate
  for (let k = 0; k < 3; k++) {
    const bx = ox + fw * (0.26 + k * 0.24);
    ctx.save();
    ctx.translate(bx, oy + CELL * 0.66);
    ctx.rotate(-0.1 + k * 0.1);
    ctx.fillStyle = shade(f1, -0.12);
    roundRect(ctx, -fw * 0.085, -CELL * 0.055, fw * 0.17, CELL * 0.11, CELL * 0.012);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,236,204,0.22)'; ctx.lineWidth = 2;
    ctx.strokeRect(-fw * 0.085, -CELL * 0.055, fw * 0.17, CELL * 0.11);
    ctx.fillStyle = 'rgba(255,244,222,0.16)';
    ctx.fillRect(-fw * 0.085, -CELL * 0.055, fw * 0.17, CELL * 0.02);
    ctx.restore();
  }
  ctx.restore();
  sideAndBack(ctx, ox, oy, sku, rnd, f0, f1);
}

// ------------------------------------------------------------- fruit jelly cup
// Same mould as a yoghurt tub, nothing in common with one on the artwork: the
// wall is clear, so the whole face is the gel itself with fruit hanging in it,
// and the lid is a dome of printed foil rather than a flat seal.
function drawJelly(ctx, ox, oy, sku, rnd, i = 0) {
  const lidH = CELL * 0.24;
  const by = oy + lidH;
  const bh = CELL - lidH;
  const cx = ox + CELL / 2;
  const gel = vivid(sku.drink, 0.55, 1.5, 0.66);
  const deep = vivid(sku.g[1], 0.5, 1.25, 0.5);
  const hot = sku.cap;

  ctx.save();
  ctx.beginPath(); ctx.rect(ox, by, CELL, bh); ctx.clip();
  // the gel: light at the top where the lid catches the case lamps, denser below
  const gg = ctx.createLinearGradient(0, by, 0, by + bh);
  gg.addColorStop(0, shade(gel, 0.16));
  gg.addColorStop(0.55, gel);
  gg.addColorStop(1, deep);
  ctx.fillStyle = gg;
  ctx.fillRect(ox, by, CELL, bh);

  // suspended fruit, at three depths so the cup reads as a volume
  const kinds = {
    peach: ['#ffd0dd', '#e8789c'], grape: ['#c9a2ea', '#6a3a9a'],
    orange: ['#ffce6e', '#ef8a1e'], apple: ['#f0f2a8', '#79ac33'],
    mango: ['#ffd76a', '#ef9a1a'],
  }[sku.art] || ['#ffd0dd', '#e8789c'];
  for (let k = 0; k < 7; k++) {
    const t = k / 7;
    const px = ox + CELL * (0.14 + ((k * 0.37) % 0.72));
    const py = by + bh * (0.2 + ((k * 0.29) % 0.62));
    const pr = CELL * (0.036 + (k % 3) * 0.012);
    const soft = k > 3;
    ctx.globalAlpha = soft ? 0.4 : 0.92;
    ctx.fillStyle = soft ? kinds[0] : kinds[1];
    ctx.beginPath();
    ctx.moveTo(px - pr, py + pr * 0.4);
    ctx.lineTo(px + pr * 0.9, py - pr * 0.5);
    ctx.lineTo(px + pr, py + pr * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // a syrup level and the air gap under the lid
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fillRect(ox, by + bh * 0.055, CELL, bh * 0.03);
  // the vertical sheen a clear cup always has on one side
  const sg = ctx.createLinearGradient(ox, 0, ox + CELL, 0);
  sg.addColorStop(0, 'rgba(255,255,255,0.44)');
  sg.addColorStop(0.14, 'rgba(255,255,255,0.06)');
  sg.addColorStop(0.6, 'rgba(0,0,0,0.05)');
  sg.addColorStop(0.78, 'rgba(255,255,255,0.36)');
  sg.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.fillStyle = sg;
  ctx.fillRect(ox, by, CELL, bh);

  // the label is a paper belly band over the clear cup, so it only covers the
  // middle of the wrap and leaves gel showing above and below it. At 0.52 tall
  // the white paper ate the cup and a shelf of them read as styrofoam containers.
  const ly = by + bh * 0.3, lh = bh * 0.42;
  ctx.fillStyle = 'rgba(253,250,244,0.96)';
  ctx.fillRect(ox, ly, CELL, lh);
  ctx.fillStyle = hot;
  ctx.fillRect(ox, ly, CELL, lh * 0.14);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fffaf0';
  ctx.font = JP(lh * 0.085, 800);
  ctx.fillText('果実入りゼリー', cx, ly + lh * 0.108);
  ctx.fillStyle = shade(hot, -0.14);
  ctx.font = JP(lh * 0.3, 900);
  ctx.fillText(sku.n.replace('果実ゼリー ', ''), cx, ly + lh * 0.47);
  ctx.fillStyle = 'rgba(90,70,64,0.78)';
  ctx.font = JP(lh * 0.12, 700);
  ctx.fillText(`${sku.s}・${sku.b}製`, cx, ly + lh * 0.68);
  barcode(ctx, cx - CELL * 0.16, ly + lh * 0.74, CELL * 0.32, lh * 0.2, rnd);
  ctx.textAlign = 'left';
  // band edges: the two seams where the paper wraps the cup
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(ox, ly, CELL, 2);
  ctx.fillRect(ox, ly + lh - 2, CELL, 2);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(ox, ly + 2, CELL, 3);
  ctx.restore();

  // domed foil lid: a radial shine instead of the flat cup's linear one
  ctx.fillStyle = '#e6e6ea';
  ctx.fillRect(ox, oy, CELL, lidH);
  const mg = ctx.createRadialGradient(cx - CELL * 0.12, oy + lidH * 0.3, 0, cx, oy + lidH * 0.5, CELL * 0.6);
  mg.addColorStop(0, 'rgba(255,255,255,0.95)');
  mg.addColorStop(0.55, 'rgba(226,228,234,0.5)');
  mg.addColorStop(1, 'rgba(120,124,136,0.5)');
  ctx.fillStyle = mg;
  ctx.fillRect(ox, oy, CELL, lidH);
  ctx.strokeStyle = 'rgba(110,110,124,0.8)'; ctx.lineWidth = 3;
  ctx.strokeRect(ox + 4, oy + 4, CELL - 8, lidH - 8);
  ctx.fillStyle = hot;
  ctx.beginPath(); ctx.arc(ox + CELL * 0.5, oy + lidH * 0.5, lidH * 0.27, 0, 6.3); ctx.fill();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fffdf6';
  ctx.font = JP(lidH * 0.19, 900);
  ctx.fillText('ひきあげて', ox + CELL * 0.5, oy + lidH * 0.55);
  ctx.font = JP(lidH * 0.12, 700);
  ctx.fillText('よく冷やして', ox + CELL * 0.22, oy + lidH * 0.78);
  ctx.fillText(sku.b, ox + CELL * 0.78, oy + lidH * 0.78);
  ctx.textAlign = 'left';
  // the pull tab
  ctx.fillStyle = shade(hot, -0.2);
  ctx.beginPath();
  ctx.ellipse(ox + CELL * 0.88, oy + lidH * 0.28, CELL * 0.055, CELL * 0.028, -0.4, 0, 6.3);
  ctx.fill();
}

function drawWindowBox(ctx, ox, oy, sku, rnd, i = 0) {
  const fw = CELL * 0.78;
  const f0 = vivid(sku.g[0], 0.5, 1.4, 0.6);
  const f1 = vivid(sku.g[1], 0.55, 1.4, 0.4);
  const cx = ox + fw / 2;
  const grd = ctx.createLinearGradient(ox, oy, ox, oy + CELL);
  grd.addColorStop(0, f0);
  grd.addColorStop(1, f1);
  ctx.fillStyle = grd;
  ctx.fillRect(ox, oy, fw, CELL);

  ctx.fillStyle = vivid(sku.cap, 0.55, 1.35, 0.36);
  ctx.fillRect(ox, oy, fw, CELL * 0.16);
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillRect(ox, oy + CELL * 0.152, fw, CELL * 0.008);
  ctx.fillStyle = '#fdfcf6';
  ctx.font = JP(CELL * 0.078, 900);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sku.b, cx, oy + CELL * 0.084);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const wx = ox + fw * 0.1;
  const wy = oy + CELL * 0.21;
  const ww = fw * 0.8;
  const wh = CELL * 0.44;
  ctx.fillStyle = '#14161c';
  roundRect(ctx, wx, wy, ww, wh, ww * 0.06);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, wx, wy, ww, wh, ww * 0.06);
  ctx.clip();
  const tone = FOOD_TONE[sku.art] || FOOD_TONE.biscuit;
  for (let k = 0; k < 6; k++) {
    const px = wx + ww * (0.2 + (k % 3) * 0.3);
    const py = wy + wh * (0.3 + Math.floor(k / 3) * 0.4);
    const sc = ww * 0.32;
    ctx.globalAlpha = 0.45;
    ART[sku.art](ctx, px + sc * 0.06, py + sc * 0.08, sc, '#000000');
    ctx.globalAlpha = 1;
    ART[sku.art](ctx, px, py, sc, tone[1]);
    ART[sku.art](ctx, px - sc * 0.04, py - sc * 0.05, sc * 0.8, tone[0]);
  }
  // printed gloss over the film: three bands at different angles is what makes a
  // window read as cellophane rather than as a dark rectangle.
  const gl = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
  gl.addColorStop(0, 'rgba(255,255,255,0.3)');
  gl.addColorStop(0.3, 'rgba(255,255,255,0.04)');
  gl.addColorStop(0.52, 'rgba(255,255,255,0.24)');
  gl.addColorStop(0.7, 'rgba(255,255,255,0.02)');
  gl.addColorStop(1, 'rgba(255,255,255,0.16)');
  ctx.fillStyle = gl;
  ctx.fillRect(wx, wy, ww, wh);
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 2;
  roundRect(ctx, wx, wy, ww, wh, ww * 0.06);
  ctx.stroke();

  namePlate(ctx, ox + fw * 0.06, oy + CELL * 0.69, fw * 0.88, CELL * 0.13, sku.n, f1, sku, 26);
  ctx.fillStyle = 'rgba(253,252,246,0.92)';
  ctx.font = JP(CELL * 0.038, 700);
  ctx.fillText(`${sku.s}・ヨリミチ製菓`, ox + fw * 0.08, oy + CELL * 0.9);
  promoFlag(ctx, ox, oy, fw, oy, i);
  sideAndBack(ctx, ox, oy, sku, rnd, f0, f1);
}

// Cup noodle and dessert tub: printed body plus a foil lid in the top strip.
// Cup noodles do not print like the ice-cream cups beside them. On the real pack
// the bowl photo owns the body, the cook time is the largest number on it, and the
// foil lid carries the 湯切り arrows because pouring the hot water off is the one
// thing the customer has to be told. Reusing drawCup's white oval of artwork was
// the second half of the "药盒" read, after the bags.
function drawCupMen(ctx, ox, oy, sku, rnd, i = 0) {
  const lidH = CELL * 0.22;
  const by = oy + lidH;
  const bh = CELL - lidH;
  const f0 = vivid(sku.g[0], 0.5, 1.45, 0.5);
  const f1 = vivid(sku.g[1], 0.6, 1.4, 0.32);
  const hot = '#c9382f';

  const grd = ctx.createLinearGradient(0, by, 0, by + bh);
  grd.addColorStop(0, f0);
  grd.addColorStop(0.45, f1);
  grd.addColorStop(1, shade(f1, -0.34));
  ctx.fillStyle = grd;
  ctx.fillRect(ox, by, CELL, bh);

  // The bowl is a photo printed *on* the sleeve, not a hole cut into it. Without
  // the cream mount the near-black backdrop took over the whole cup and 9 cm of
  // it read as one dark cylinder.
  const pxc = ox + CELL * 0.19, pyc = by + bh * 0.4, pw = CELL * 0.62, ph = bh * 0.5;
  ctx.fillStyle = 'rgba(252,246,232,0.92)';
  ctx.fillRect(pxc - 5, pyc - 5, pw + 10, ph + 10);
  foodPhoto(ctx, pxc, pyc, pw, ph, sku, rnd, i);

  const parts = sku.n.split(' ');
  const tail = parts[parts.length - 1];
  const head = sku.b || parts.slice(0, -1).join(' ');
  // One design per revolution. The hero faces the aisle and the legal print faces
  // the wall; repeating the name three times around a 9 cm cup laid each copy's
  // lettering over its neighbour's, which is the smear the cups arrived with.
  ctx.fillStyle = 'rgba(16,17,22,0.82)';
  ctx.fillRect(ox, by + bh * 0.015, CELL, bh * 0.3);
  const fcx = ox + CELL * 0.5;
  ctx.textAlign = 'center';
  ctx.font = JP(bh * 0.085, 800);
  ctx.fillStyle = vivid(sku.cap, 0.55, 1.5, 0.68);
  ctx.fillText(head, fcx, by + bh * 0.11);
  let ts = bh * 0.16;
  ctx.font = JP(ts, 900);
  while (ctx.measureText(tail).width > CELL * 0.58 && ts > 10) {
    ts -= 1;
    ctx.font = JP(ts, 900);
  }
  outlinedText(ctx, tail, fcx, by + bh * 0.235, ts, '#fdf6e6', '#1b1206', Math.max(2, ts * 0.2));
  ctx.textAlign = 'left';
  for (const cx of [ox, ox + CELL]) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - CELL * 0.25, by, CELL * 0.5, bh);
    ctx.clip();
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(252,246,232,0.9)';
    ctx.font = JP(bh * 0.075, 800);
    ctx.fillText('作り方', cx, by + bh * 0.35);
    nutritionTable(ctx, cx - CELL * 0.23, by + bh * 0.42, CELL * 0.21, bh * 0.34, rnd);
    barcode(ctx, cx + CELL * 0.01, by + bh * 0.44, CELL * 0.2, bh * 0.3, rnd);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = JP(bh * 0.07, 700);
    ctx.fillText(sku.s, cx, by + bh * 0.84);
    ctx.fillText('ヨリミチ食品', cx, by + bh * 0.91);
    ctx.textAlign = 'left';
    ctx.restore();
  }

  // cone shading, drawn over the print so the bowl darkens as it turns away
  const rg = ctx.createLinearGradient(ox, 0, ox + CELL, 0);
  rg.addColorStop(0, 'rgba(0,0,0,0.36)');
  rg.addColorStop(0.28, 'rgba(255,255,255,0.15)');
  rg.addColorStop(0.55, 'rgba(255,255,255,0.04)');
  rg.addColorStop(1, 'rgba(0,0,0,0.38)');
  ctx.fillStyle = rg;
  ctx.fillRect(ox, by, CELL, bh);
  ctx.fillStyle = 'rgba(255,255,255,0.4)';
  ctx.fillRect(ox, by + bh * 0.015, CELL, bh * 0.035);

  // The cook-time disc sits on the front, overlapping the photo's corner the way
  // a real sleeve does; on the back it would land in the middle of the 作り方.
  const bx = ox + CELL * 0.68;
  const byy = by + bh * 0.37;
  const br = CELL * 0.085;
  ctx.fillStyle = '#fffaf0';
  ctx.beginPath(); ctx.arc(bx, byy, br * 1.14, 0, 6.3); ctx.fill();
  ctx.fillStyle = hot;
  ctx.beginPath(); ctx.arc(bx, byy, br, 0, 6.3); ctx.fill();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fffdf7';
  ctx.font = JP(br * 1.0, 900);
  ctx.fillText('3分', bx, byy + br * 0.42);
  ctx.font = JP(br * 0.4, 700);
  ctx.fillText('熱湯', bx, byy - br * 0.42);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#eae7df';
  ctx.fillRect(ox, oy, CELL, lidH);
  const mg = ctx.createLinearGradient(ox, 0, ox + CELL, 0);
  mg.addColorStop(0, 'rgba(0,0,0,0.15)');
  mg.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  mg.addColorStop(1, 'rgba(0,0,0,0.17)');
  ctx.fillStyle = mg;
  ctx.fillRect(ox, oy, CELL, lidH);
  ctx.strokeStyle = 'rgba(118,118,132,0.75)';
  ctx.lineWidth = 3;
  ctx.strokeRect(ox + 4, oy + 4, CELL - 8, lidH - 8);
  ctx.fillStyle = hot;
  ctx.fillRect(ox + CELL * 0.07, oy + lidH * 0.13, CELL * 0.86, lidH * 0.36);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fffdf6';
  ctx.font = JP(lidH * 0.21, 800);
  ctx.fillText('ふたを少しはずして熱湯を注ぐ', ox + CELL * 0.5, oy + lidH * 0.37);
  ctx.setLineDash([9, 7]);
  ctx.strokeStyle = 'rgba(72,72,86,0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ox + 10, oy + lidH * 0.86);
  ctx.lineTo(ox + CELL - 10, oy + lidH * 0.86);
  ctx.stroke();
  ctx.setLineDash([]);
  const arrow = (ax, ay, s, dir) => {
    ctx.save();
    ctx.translate(ax, ay);
    ctx.scale(dir, 1);
    ctx.strokeStyle = 'rgba(58,58,72,0.92)';
    ctx.lineWidth = Math.max(2, s * 0.18);
    ctx.beginPath();
    ctx.moveTo(-s, -s * 0.55);
    ctx.quadraticCurveTo(s * 0.1, -s * 0.95, s * 0.7, s * 0.05);
    ctx.stroke();
    ctx.fillStyle = 'rgba(58,58,72,0.92)';
    ctx.beginPath();
    ctx.moveTo(s * 0.9, s * 0.3);
    ctx.lineTo(s * 0.32, s * 0.06);
    ctx.lineTo(s * 0.78, -s * 0.4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  arrow(ox + CELL * 0.22, oy + lidH * 0.68, lidH * 0.17, 1);
  arrow(ox + CELL * 0.78, oy + lidH * 0.68, lidH * 0.17, -1);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(52,52,66,0.95)';
  ctx.font = JP(lidH * 0.19, 800);
  ctx.fillText('湯切り', ox + CELL * 0.5, oy + lidH * 0.72);
  ctx.textAlign = 'left';
}

function drawCup(ctx, ox, oy, sku, rnd, i = 0) {
  if (sku.art === 'ramen') return drawCupMen(ctx, ox, oy, sku, rnd, i);
  const lidH = CELL * 0.24;
  const by = oy + lidH;
  const bh = CELL - lidH;
  const f0 = vivid(sku.g[0], 0.48, 1.45, 0.56);
  const f1 = vivid(sku.g[1], 0.58, 1.4, 0.32);
  const grd = ctx.createLinearGradient(0, by, 0, by + bh);
  grd.addColorStop(0, f1);
  grd.addColorStop(0.42, f0);
  grd.addColorStop(1, f1);
  ctx.fillStyle = grd;
  ctx.fillRect(ox, by, CELL, bh);
  // A cup is a cone: the horizontal light ramp is what sells the round.
  const rg = ctx.createLinearGradient(ox, 0, ox + CELL, 0);
  rg.addColorStop(0, 'rgba(0,0,0,0.32)');
  rg.addColorStop(0.3, 'rgba(255,255,255,0.2)');
  rg.addColorStop(0.55, 'rgba(255,255,255,0.06)');
  rg.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = rg;
  ctx.fillRect(ox, by, CELL, bh);
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillRect(ox, by + bh * 0.04, CELL, bh * 0.05);

  nutritionTable(ctx, ox + CELL * 0.14, by + bh * 0.3, CELL * 0.19, bh * 0.44, rnd);
  barcode(ctx, ox + CELL * 0.68, by + bh * 0.7, CELL * 0.17, bh * 0.2, rnd);

  const face = (cx) => {
    const parts = sku.n.split(' ');
    namePlate(ctx, cx - CELL * 0.36, by + bh * 0.12, CELL * 0.72, bh * 0.19,
      parts[0], f0, sku, bh * 0.19);
    const second = parts[1];
    if (second) {
      ctx.font = JP(Math.max(12, bh * 0.13), 900);
      ctx.textAlign = 'center';
      ctx.fillStyle = luma(f0) > 0.55 ? 'rgba(24,26,34,0.95)' : 'rgba(255,255,255,0.96)';
      ctx.fillText(second, cx, by + bh * 0.4);
      ctx.textAlign = 'left';
    }
    ctx.fillStyle = 'rgba(255,255,255,0.86)';
    ctx.beginPath(); ctx.ellipse(cx, by + bh * 0.72, CELL * 0.3, bh * 0.26, 0, 0, 6.3); ctx.fill();
    ART[sku.art || 'none'](ctx, cx, by + bh * 0.7, bh * 0.52, vivid(sku.drink || sku.cap || sku.g[1], 0.62, 1.3, 0.5));
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(cx, by + bh * 0.72, CELL * 0.3, bh * 0.26, 0, 0, 6.3); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = JP(12, 700);
    ctx.fillText(sku.s, cx - CELL * 0.44, by + bh * 0.1);
  };
  face(ox + CELL * 0.5);
  ctx.save(); ctx.beginPath(); ctx.rect(ox, by, CELL * 0.15, bh); ctx.clip(); face(ox); ctx.restore();
  ctx.save(); ctx.beginPath(); ctx.rect(ox + CELL * 0.85, by, CELL * 0.15, bh); ctx.clip(); face(ox + CELL); ctx.restore();

  // foil lid: rim, tab and a printed band, not a blank card
  ctx.fillStyle = '#e9e6df';
  ctx.fillRect(ox, oy, CELL, lidH);
  ctx.fillStyle = 'rgba(190,190,198,0.6)';
  ctx.fillRect(ox, oy + lidH * 0.72, CELL, lidH * 0.28);
  ctx.strokeStyle = 'rgba(110,110,122,0.7)';
  ctx.lineWidth = 3;
  ctx.strokeRect(ox + 5, oy + 5, CELL - 10, lidH - 10);
  ctx.fillStyle = f0;
  ctx.fillRect(ox + CELL * 0.08, oy + lidH * 0.14, CELL * 0.84, lidH * 0.5);
  ctx.fillStyle = '#fdfcf6';
  ctx.font = JP(16, 900);
  ctx.textAlign = 'center';
  ctx.fillText(sku.n, ox + CELL / 2, oy + lidH * 0.52);
  ctx.textAlign = 'left';
  ctx.fillStyle = vivid(sku.cap, 0.5, 1.3, 0.45);
  ctx.beginPath(); ctx.arc(ox + CELL * 0.9, oy + lidH * 0.3, CELL * 0.05, 0, 6.3); ctx.fill();
}

// A chip canister is a cardboard tube, and a tube only ever shows one face of its
// print at a time, so the layout is a single vertical column read top to bottom:
// maker plate, flavour ribbon, then the product photograph. drawCup's white oval of
// artwork pasted onto a stick reads as a dessert cup wearing a hat, which is exactly
// what these looked like before they had their own grammar.
function drawStick(ctx, ox, oy, sku, rnd, i = 0) {
  const rimH = CELL * 0.1;
  const by = oy + rimH;
  const bh = CELL - rimH;
  const f0 = vivid(sku.g[0], 0.52, 1.5, 0.55);
  const f1 = vivid(sku.g[1], 0.62, 1.42, 0.3);
  const grd = ctx.createLinearGradient(0, by, 0, by + bh);
  grd.addColorStop(0, f0);
  grd.addColorStop(0.5, f1);
  grd.addColorStop(1, f0);
  ctx.fillStyle = grd;
  ctx.fillRect(ox, by, CELL, bh);
  // The tube's own shading: a print on a cylinder never keeps its brightness across
  // the wrap, and the two edges fall away before the curvature does.
  const rg = ctx.createLinearGradient(ox, 0, ox + CELL, 0);
  rg.addColorStop(0, 'rgba(0,0,0,0.38)');
  rg.addColorStop(0.26, 'rgba(255,255,255,0.24)');
  rg.addColorStop(0.52, 'rgba(255,255,255,0.04)');
  rg.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.fillStyle = rg;
  ctx.fillRect(ox, by, CELL, bh);

  const flavour = (sku.n.split(' ')[1] || sku.n);
  const face = (cx) => {
    namePlate(ctx, cx - CELL * 0.33, by + bh * 0.045, CELL * 0.66, bh * 0.13, sku.b, f0, sku, bh * 0.13);

    // The ribbon is a band that physically wraps the tube, so it is cut on a
    // slant and its ends disappear into the cylinder's own shade.
    const ry = by + bh * 0.215;
    ctx.fillStyle = vivid(sku.cap, 0.62, 1.32, 0.4);
    ctx.beginPath();
    ctx.moveTo(cx - CELL * 0.45, ry + bh * 0.012);
    ctx.lineTo(cx + CELL * 0.45, ry - bh * 0.012);
    ctx.lineTo(cx + CELL * 0.45, ry + bh * 0.115);
    ctx.lineTo(cx - CELL * 0.45, ry + bh * 0.14);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fdfcf6';
    ctx.font = JP(bh * 0.095, 900);
    ctx.textAlign = 'center';
    ctx.fillText(flavour, cx, ry + bh * 0.108);
    ctx.textAlign = 'left';

    // The reason the product exists in a tube at all: every chip is pressed into
    // the same saddle and stacked, so the photograph shows a column of them, not
    // a pile. Drawn as nested arcs in the flavour colour, rimmed in white.
    const sy = by + bh * 0.86;
    const rx = CELL * 0.26;
    const stackCol = vivid(sku.drink || sku.g[0], 0.6, 1.34, 0.5);
    for (let s = 0; s < 6; s++) {
      const t = s / 5;
      const y = sy - t * bh * 0.3;
      const w = rx * (1 - t * 0.22);
      ctx.fillStyle = s % 2 ? stackCol : vivid(stackCol, 0.5, 1.18, 0.62);
      ctx.beginPath();
      ctx.ellipse(cx, y, w, bh * 0.052, 0, 0, 6.3);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.beginPath();
      ctx.ellipse(cx, y + bh * 0.012, w * 0.9, bh * 0.02, 0, 0, Math.PI);
      ctx.fill();
    }
    ART[sku.art || 'chip'](ctx, cx + CELL * 0.3, sy - bh * 0.3, bh * 0.16, vivid(sku.cap, 0.55, 1.3, 0.5));

    ctx.fillStyle = luma(f0) > 0.5 ? 'rgba(28,26,20,0.92)' : 'rgba(255,255,255,0.94)';
    ctx.font = JP(bh * 0.062, 800);
    ctx.fillText(sku.s, cx - CELL * 0.42, by + bh * 0.035);
  };
  face(ox + CELL * 0.5);
  // The seam windows match the sleeve's 0.22. At 0.14 the front of a canister only
  // carried the middle of the nameplate and ribbon, which is why a row of them read
  // as two bands of text sitting on a blank gold tube with no chips in sight.
  ctx.save(); ctx.beginPath(); ctx.rect(ox, by, CELL * 0.22, bh); ctx.clip(); face(ox); ctx.restore();
  ctx.save(); ctx.beginPath(); ctx.rect(ox + CELL * 0.78, by, CELL * 0.22, bh); ctx.clip(); face(ox + CELL); ctx.restore();

  // The legal print goes on the back of the tube. The readable face of a wrap is
  // the seam — the two clipped copies above meet across u = 0/1 and form the one
  // panel the shopper actually sees — so a nutrition table at u = 0.03 and a barcode
  // at u = 0.88 landed dead centre of every canister in the shop and buried the chip
  // stack under a slab of stripes. u = 0.5 is the antipode and never faces the aisle.
  nutritionTable(ctx, ox + CELL * 0.3, by + bh * 0.42, CELL * 0.1, bh * 0.4, rnd);
  barcode(ctx, ox + CELL * 0.58, by + bh * 0.5, CELL * 0.1, bh * 0.3, rnd);

  // The label is glued to the tube and stops short of the rolled rim, so its top
  // edge is a hard line rather than a fade.
  ctx.fillStyle = 'rgba(20,18,14,0.5)';
  ctx.fillRect(ox, by - 2, CELL, 2);
  ctx.fillStyle = vivid(sku.cap, 0.55, 1.3, 0.42);
  ctx.fillRect(ox, by + bh * 0.02, CELL, bh * 0.014);
}

// Onigiri film: white field, nori band along the bottom, filling name.
function drawWrap(ctx, ox, oy, sku, rnd, i = 0) {
  ctx.fillStyle = '#f7f4ea';
  ctx.fillRect(ox, oy, CELL, CELL);
  ctx.fillStyle = 'rgba(0,0,0,0.045)';
  for (let k = 0; k < 60; k++) ctx.fillRect(ox + ((k * 37) % CELL), oy + ((k * 61) % CELL), 3, 3);
  ctx.fillStyle = '#20301f';
  ctx.fillRect(ox, oy + CELL * 0.6, CELL, CELL * 0.4);
  ctx.fillStyle = 'rgba(90,120,80,0.35)';
  for (let k = 0; k < 12; k++) ctx.fillRect(ox + (k * CELL) / 12, oy + CELL * 0.64, CELL / 24, CELL * 0.32);
  const acc = vivid(sku.g[0], 0.5, 1.4, 0.5);
  ctx.fillStyle = acc;
  ctx.fillRect(ox, oy + CELL * 0.05, CELL, CELL * 0.06);
  namePlate(ctx, ox + CELL * 0.06, oy + CELL * 0.16, CELL * 0.88, CELL * 0.18, sku.n, '#f7f4ea', sku, 36);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = JP(14, 700);
  ctx.fillText(sku.b, ox + CELL * 0.06, oy + CELL * 0.44);
  ART[sku.art || 'none'](ctx, ox + CELL * 0.72, oy + CELL * 0.47, CELL * 0.3, vivid(sku.drink || sku.cap || sku.g[1], 0.6, 1.3, 0.5));
  ctx.fillStyle = '#f2efe4';
  ctx.font = JP(13, 700);
  ctx.fillText(sku.s, ox + CELL * 0.06, oy + CELL * 0.87);
  promoFlag(ctx, ox, oy, CELL * 0.62, oy, i);
  barcode(ctx, ox + CELL * 0.56, oy + CELL * 0.76, CELL * 0.36, CELL * 0.1, rnd);
}

export function makeSkuAtlas(seed = 90210) {
  const { c, ctx } = canvas(COLS * CELL, ROWS * CELL);
  const rnd = mulberry(seed);
  ctx.fillStyle = '#dfe3e8';
  ctx.fillRect(0, 0, c.width, c.height);
  SKUS.forEach((sku, i) => {
    const ox = (i % COLS) * CELL;
    const oy = Math.floor(i / COLS) * CELL;
    ctx.save();
    ctx.beginPath(); ctx.rect(ox, oy, CELL, CELL); ctx.clip();
    if (sku.ref) {
      ctx.fillStyle = sku.g[0];
      ctx.fillRect(ox, oy, CELL, CELL);
      ctx.restore();
      return;
    }
    // pp overrides the archetype's default print: a jelly cup and a yoghurt cup
    // are the same mould with nothing in common on the artwork.
    if (sku.pp === 'vac') drawVac(ctx, ox, oy, sku, rnd, i);
    else if (sku.pp === 'spout') drawSpout(ctx, ox, oy, sku, rnd, i);
    else if (sku.pp === 'jerky') drawJerky(ctx, ox, oy, sku, rnd, i);
    else if (sku.pp === 'bar') drawBar(ctx, ox, oy, sku, rnd, i);
    else if (sku.pp === 'jelly') drawJelly(ctx, ox, oy, sku, rnd, i);
    else if (sku.k === 'bottle' || sku.k === 'can') drawSleeve(ctx, ox, oy, sku, rnd, i);
    else if (sku.k === 'cup' || sku.k === 'tub') drawCup(ctx, ox, oy, sku, rnd, i);
    else if (sku.k === 'stick') drawStick(ctx, ox, oy, sku, rnd, i);
    else if (sku.k === 'spout') drawSpout(ctx, ox, oy, sku, rnd, i);
    else if (sku.k === 'vac') drawVac(ctx, ox, oy, sku, rnd, i);
    else if (sku.k === 'onigiri' || sku.k === 'sandwich') drawWrap(ctx, ox, oy, sku, rnd, i);
    // pk marks the bags that are not snacks: a garbage bag, a mask pack and a
    // bread bag all keep the carton layout, which is what they actually print.
    else if (sku.pk === 'win') drawWindowBox(ctx, ox, oy, sku, rnd, i);
    else if (sku.k === 'bag' && !sku.pk) drawSnackBag(ctx, ox, oy, sku, rnd, i);
    else drawFace(ctx, ox, oy, sku, rnd, i);
    ctx.restore();
  });
  const t = new CanvasTexture(c);
  t.anisotropy = 16;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return { texture: t, cols: COLS, rows: ROWS };
}

// ------------------------------------------------------------------- UV
// Cell-local 0..1 UVs -> a sub-rect of one atlas cell. v flips with the canvas,
// exactly like store.js's atlasUV. Inset by half a texel: packages stand shoulder
// to shoulder, so an unwrapped edge pulled the neighbouring SKU's colours straight
// through the seam as soon as the mip level dropped below one.
const PAD = 0.5 / CELL;

function rectUV(geom, index, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
  const col = index % COLS;
  const row = Math.floor(index / COLS);
  const uv = geom.attributes.uv;
  const a = u0 + PAD;
  const b = u1 - PAD;
  const lo = v0 + PAD;
  const hi = v1 - PAD;
  for (let i = 0; i < uv.count; i++) {
    const u = a + uv.getX(i) * (b - a);
    const v = lo + uv.getY(i) * (hi - lo);
    uv.setXY(i, (u + col) / COLS, (v + (ROWS - 1 - row)) / ROWS);
  }
  uv.needsUpdate = true;
  return geom;
}

// BoxGeometry face order +x, -x, +y, -y, +z, -z. Each face keeps its own 0..1 UV
// span however many segments it has, so the rect is applied per group rather than
// per four-vertex block — a subdivided pillow bag needs the same treatment as a
// plain carton. Vertices repeat inside a group's index, hence the seen mask: the
// remap is not idempotent.
function boxFaces(geom, index, rects) {
  const uv = geom.attributes.uv;
  const idx = geom.index;
  const seen = new Uint8Array(uv.count);
  for (let f = 0; f < geom.groups.length; f++) {
    const grp = geom.groups[f];
    const r = rects[f];
    for (let i = grp.start; i < grp.start + grp.count; i++) {
      const v = idx ? idx.getX(i) : i;
      if (seen[v]) continue;
      seen[v] = 1;
      uv.setXY(v, r[0] + uv.getX(v) * (r[2] - r[0]), r[1] + uv.getY(v) * (r[3] - r[1]));
    }
  }
  return rectUV(geom, index, 0, 0, 1, 1);
}

// Front, back, two gussets, top crimp, bottom crimp of a wrapped package.
const BOX_RECTS = [
  [0.78, 0, 0.92, 1], [0.78, 0, 0.92, 1],
  [0, 0.94, 0.78, 1], [0, 0, 0.78, 0.06],
  [0, 0, 0.78, 1], [0.92, 0, 1, 1],
];

const _col = new Color();

function paintFlat(geom, hex) {
  _col.set(hex);
  const n = geom.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = _col.r;
    arr[i * 3 + 1] = _col.g;
    arr[i * 3 + 2] = _col.b;
  }
  geom.setAttribute('color', new BufferAttribute(arr, 3));
  return geom;
}

// PET is filled to a line: drink below, pale empty bottle above it.
function paintFill(geom, ySplit, below, above) {
  const pos = geom.attributes.position;
  const n = pos.count;
  const arr = new Float32Array(n * 3);
  const cb = new Color(below);
  const ca = new Color(above);
  for (let i = 0; i < n; i++) {
    const c = pos.getY(i) > ySplit ? ca : cb;
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geom.setAttribute('color', new BufferAttribute(arr, 3));
  return geom;
}

// ------------------------------------------------------------------ shapes
// Builders return [{ geo, bucket }]. Local space: standing on y = 0, facing +z.

// Five PET finishes. A drinks run that is one silhouette in twenty colours reads
// as a colour test chart; the shape is what the eye sorts a shelf by first, so
// the bottle is chosen before the label is drawn.
//   std    the ordinary 500 ml round, gently tapered at the shoulder
//   tea    the slim tall 無糖茶 column with a hard corner at the shoulder
//   cola   a pinched waist with two rib bands, moulded to be gripped
//   sport  a fat short body, a wide mouth and a tapered pull-spout shoulder
//   milk   an opaque round-shouldered 900 ml with a tall neck ring
// The label band is a contiguous sub-profile of the same lathe points, so it sits
// on the taper instead of floating off it as a straight cylinder did.
function bottleParts(sku) {
  const r = sku.d / 2;
  const h = sku.h;
  // A 66 mm bottle is a handful of pixels from the aisle: nine radial segments is
  // already past what the silhouette can show, and the whole shelf costs a third
  // of the triangles it would at twelve.
  const seg = h > 0.18 ? 9 : 8;
  const bs = sku.bs || (sku.art === 'swirl' || sku.art === 'lime' || sku.art === 'bubble' ? 'cola'
    : sku.art === 'leaf' || sku.art === 'jasmine' || sku.art === 'tea' ? 'tea'
    : sku.art === 'milk' ? 'milk'
    : sku.art === 'bolt' ? 'sport' : 'std');

  let pts;
  let ribs = [];
  if (bs === 'tea') {
    pts = [
      [0.74, 0], [0.9, h * 0.018], [0.99, h * 0.05], [1, h * 0.075],
      [1, h * 0.68], [0.96, h * 0.735], [0.66, h * 0.79], [0.45, h * 0.815],
      [0.43, h * 0.9], [0.43, h * 0.972], [0.47, h],
    ];
    ribs = [h * 0.755, h * 0.79];
  } else if (bs === 'cola') {
    pts = [
      [0.72, 0], [0.9, h * 0.02], [0.99, h * 0.055], [1, h * 0.13],
      [0.99, h * 0.28], [0.86, h * 0.4], [0.8, h * 0.47], [0.87, h * 0.56],
      [0.99, h * 0.63], [0.95, h * 0.69], [0.6, h * 0.765], [0.42, h * 0.81],
      [0.41, h * 0.92], [0.41, h * 0.974], [0.45, h],
    ];
    // the two moulded grip bands a carbonated bottle has to have to hold CO2
    ribs = [h * 0.315, h * 0.345, h * 0.655, h * 0.682];
  } else if (bs === 'sport') {
    pts = [
      [0.8, 0], [0.96, h * 0.022], [1, h * 0.06], [1, h * 0.56],
      [0.97, h * 0.63], [0.86, h * 0.7], [0.72, h * 0.745], [0.66, h * 0.78],
      [0.65, h * 0.9], [0.65, h * 0.962], [0.69, h],
    ];
    ribs = [h * 0.765];
  } else if (bs === 'milk') {
    // A 900 ml milk PET is a slab with a wide screw mouth, not a carafe. The
    // first pass narrowed the neck to 0.42 r, which turned every one of them
    // into a ceramic vase standing on the dairy board.
    pts = [
      [0.8, 0], [0.96, h * 0.02], [1, h * 0.055], [1, h * 0.68],
      [0.98, h * 0.75], [0.88, h * 0.805], [0.72, h * 0.845],
      [0.62, h * 0.862], [0.68, h * 0.87], [0.68, h * 0.905], [0.62, h * 0.912],
      [0.62, h * 0.978], [0.66, h],
    ];
  } else {
    pts = [
      [0.76, 0], [0.94, h * 0.02], [1, h * 0.055], [1, h * 0.52],
      [0.95, h * 0.62], [0.66, h * 0.73], [0.44, h * 0.795], [0.43, h * 0.93],
      [0.43, h * 0.972], [0.46, h],
    ];
    ribs = [h * 0.755];
  }
  const profile = pts.map(([k, y]) => new Vector2(r * k, y));

  // Where each finish actually carries its label. Slim unsweetened tea runs the
  // sleeve high and long; the cola keeps it short so the waist reads.
  const band = {
    std: [0.30, 0.68], tea: [0.27, 0.71], cola: [0.315, 0.665],
    sport: [0.24, 0.7], milk: [0.24, 0.72],
  }[bs];

  const body = paintFill(new LatheGeometry(profile, seg), h * band[1],
    bs === 'milk' ? '#f6f8f7' : sku.drink, bs === 'milk' ? '#eef4fa' : '#e9f1f6');

  // Sleeve: take the slice of the profile the label covers, at the same radii, so
  // it sits on the taper instead of bridging it. The two ends are interpolated
  // onto the exact band heights, because a printed sleeve edge is a straight line.
  const radiusAt = (y) => {
    for (let k = 1; k < profile.length; k++) {
      if (profile[k].y >= y) {
        const a = profile[k - 1], b = profile[k];
        const t = (y - a.y) / Math.max(1e-6, b.y - a.y);
        return a.x + (b.x - a.x) * t;
      }
    }
    return profile[profile.length - 1].x;
  };
  const sub = [new Vector2(radiusAt(h * band[0]), h * band[0])];
  for (const p of profile) if (p.y > h * band[0] && p.y < h * band[1]) sub.push(new Vector2(p.x, p.y));
  sub.push(new Vector2(radiusAt(h * band[1]), h * band[1]));
  const sleeveGeo = new LatheGeometry(sub.map((p) => new Vector2(p.x * 1.018, p.y)), seg);
  rectUV(sleeveGeo, sku._i, 0, 0, 1, BAND_V);

  const parts = [
    { geo: body, bucket: 'skin' },
    { geo: sleeveGeo, bucket: 'label' },
  ];

  // Moulded grip ribs: thin tori are wasted geometry at this size, so they go on
  // as slightly fatter rings of the same lathe radius in the PET bucket.
  for (const ry of ribs) {
    const rr = r * (bs === 'sport' ? 0.99 : 1.005);
    const ring = paintFlat(new CylinderGeometry(rr, rr, h * 0.012, seg), '#dfeaf1');
    ring.translate(0, ry, 0);
    parts.push({ geo: ring, bucket: 'skin' });
  }

  // Cap: a 28 mm finish on a 66 mm body, ribbed, with the tamper ring below it.
  // The milk and sport mouths are moulded wider than a tea finish, so they get a
  // wider cap clamp or the lid reads as a thimble dropped on the neck.
  const neckR = profile[profile.length - 2].x;
  const cr = Math.min(neckR * 1.24, r * (bs === 'milk' || bs === 'sport' ? 0.74 : 0.62));
  const capH = h * (bs === 'sport' ? 0.045 : 0.058);
  const cap = new CylinderGeometry(cr, cr, capH, 12);
  cap.translate(0, h + capH * 0.42, 0);
  parts.push({ geo: paintFlat(cap, sku.cap), bucket: 'cap' });
  const ring = paintFlat(new CylinderGeometry(cr * 0.96, cr * 0.92, capH * 0.26, 12), sku.cap);
  ring.translate(0, h - capH * 0.02, 0);
  parts.push({ geo: ring, bucket: 'cap' });

  // The base petaloid curve, which is the only reason a PET bottle stands up.
  const foot = paintFlat(new CylinderGeometry(r * 0.86, r * 0.62, h * 0.014, seg), '#cfdde6');
  foot.translate(0, h * 0.004, 0);
  parts.push({ geo: foot, bucket: 'skin' });
  return parts;
}

function canParts(sku) {
  const r = sku.d / 2;
  const h = sku.h;
  const body = new CylinderGeometry(r, r, h * 0.96, 10, 1, true);
  body.translate(0, h * 0.49, 0);
  // A can has no clear PET: the print is the body, so the whole wrap band art
  // goes on the cylinder. Its 1.8:1 circumference/height against the band's
  // 2.2:1 is the one small stretch in this file.
  rectUV(body, sku._i, 0, 0, 1, BAND_V);
  const top = paintFlat(new CylinderGeometry(r * 0.95, r * 0.9, 0.006, 10), '#c6cad0');
  top.translate(0, h - 0.003, 0);
  const tab = paintFlat(new BoxGeometry(0.012, 0.003, 0.02), '#aeb4bc');
  tab.translate(0, h + 0.002, 0);
  const base = paintFlat(new CylinderGeometry(r, r * 0.94, 0.005, 10), sku.g[1]);
  base.translate(0, 0.0025, 0);
  return [
    { geo: body, bucket: 'label' },
    { geo: top, bucket: 'metal' },
    { geo: tab, bucket: 'metal' },
    { geo: base, bucket: 'metal' },
  ];
}

function cupParts(sku) {
  const r = sku.d / 2;
  const h = sku.h;
  const pts = [
    new Vector2(r * 0.68, 0),
    new Vector2(r * 0.78, h * 0.04),
    new Vector2(r * 0.9, h * 0.32),
    new Vector2(r, h * 0.84),
    new Vector2(r * 1.05, h * 0.92),
    new Vector2(r * 1.02, h),
  ];
  const lidV = 0.24;
  const body = new LatheGeometry(pts, 11);
  rectUV(body, sku._i, 0, 0, 1, 1 - lidV);
  const lid = new CylinderGeometry(r * 1.02, r * 1.02, 0.004, 11);
  lid.translate(0, h + 0.001, 0);
  rectUV(lid, sku._i, 0, 1 - lidV, 1, 1);
  return [
    { geo: body, bucket: 'label' },
    { geo: lid, bucket: 'label' },
  ];
}

function refCellUV(u, v, row, col) {
  const pad = 0.5 / REF_ATLAS.cell;
  u = Math.max(0, Math.min(1, u));
  v = Math.max(0, Math.min(1, v));
  return new Vector2(
    (col + pad + u * (1 - pad * 2)) / REF_ATLAS.cols,
    (v * (1 - pad * 2) + pad + REF_ATLAS.rows - 1 - row) / REF_ATLAS.rows,
  );
}

function refUVGenerator(sku) {
  const col = sku._i - 211;
  return {
    generateTopUV(_geometry, vertices, a, b, c) {
      return [a, b, c].map((index) => {
        const x = vertices[index * 3];
        const y = vertices[index * 3 + 1];
        const z = vertices[index * 3 + 2];
        const front = z > sku.d * 0.5;
        const u = front ? x / sku.w + 0.5 : 1 - (x / sku.w + 0.5);
        return refCellUV(u, y / sku.h, front ? 0 : 1, col);
      });
    },
    generateSideWallUV(_geometry, vertices, a, b, c, d) {
      return [a, b, c, d].map((index) => {
        const x = vertices[index * 3];
        const y = vertices[index * 3 + 1];
        const u = (Math.atan2(y - sku.h * 0.5, x) + Math.PI) / (Math.PI * 2);
        return refCellUV(u, y / sku.h, 2, col);
      });
    },
  };
}

function refPouchShape(sku, noodle) {
  const { w, h } = sku;
  const shape = new Shape();
  shape.moveTo(-w * 0.38, 0);
  shape.quadraticCurveTo(-w * 0.5, 0, -w * 0.5, h * 0.09);
  shape.lineTo(-w * 0.5, h * 0.7);
  shape.quadraticCurveTo(-w * 0.5, h * 0.84, -w * (noodle ? 0.34 : 0.32), h * 0.9);
  shape.lineTo(-w * (noodle ? 0.3 : 0.27), h * 0.97);
  shape.quadraticCurveTo(-w * 0.18, h, 0, h * 0.985);
  shape.quadraticCurveTo(w * 0.18, h, w * (noodle ? 0.3 : 0.27), h * 0.97);
  shape.lineTo(w * (noodle ? 0.34 : 0.32), h * 0.9);
  shape.quadraticCurveTo(w * 0.5, h * 0.84, w * 0.5, h * 0.7);
  shape.lineTo(w * 0.5, h * 0.09);
  shape.quadraticCurveTo(w * 0.5, 0, w * 0.38, 0);
  shape.closePath();
  const hole = new Path();
  hole.absellipse(0, h * 0.915, w * 0.042, h * 0.017, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  return shape;
}

function refVacShape(sku) {
  const { w, h } = sku;
  const r = Math.min(w, h) * 0.1;
  const shape = new Shape();
  shape.moveTo(-w / 2 + r, 0);
  shape.lineTo(w / 2 - r, 0);
  shape.quadraticCurveTo(w / 2, 0, w / 2, r);
  shape.lineTo(w / 2, h - r);
  shape.quadraticCurveTo(w / 2, h, w / 2 - r, h);
  shape.lineTo(-w / 2 + r, h);
  shape.quadraticCurveTo(-w / 2, h, -w / 2, h - r);
  shape.lineTo(-w / 2, r);
  shape.quadraticCurveTo(-w / 2, 0, -w / 2 + r, 0);
  shape.closePath();
  return shape;
}

function refParts(sku) {
  const shape = sku.ref === 'beef' ? refVacShape(sku) : refPouchShape(sku, sku.ref === 'noodle');
  const depth = sku.d * 0.86;
  const extruded = new ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    curveSegments: 12,
    bevelEnabled: true,
    bevelThickness: Math.min(0.002, sku.d * 0.07),
    bevelSize: Math.min(0.002, sku.w * 0.015),
    bevelSegments: 2,
    UVGenerator: refUVGenerator(sku),
  });
  extruded.translate(0, 0, -depth / 2);
  const body = mergeVertices(extruded, 1e-5);
  extruded.dispose();
  body.computeVertexNormals();
  const parts = [{ geo: body, bucket: 'refFilm' }];
  if (sku.ref === 'beef') {
    for (const y of [0.025, 0.975]) {
      const flange = paintFlat(new BoxGeometry(sku.w * 1.025, sku.h * 0.05, sku.d * 0.52), '#f7eee2');
      flange.translate(0, sku.h * y, 0);
      parts.push({ geo: flange, bucket: 'cap' });
    }
  } else {
    const seal = paintFlat(new BoxGeometry(sku.w * 0.64, sku.h * 0.022, sku.d * 0.24), sku.cap);
    seal.translate(0, sku.h * 0.982, 0);
    parts.push({ geo: seal, bucket: 'cap' });
    const foot = paintFlat(new BoxGeometry(sku.w * 0.78, sku.h * 0.02, sku.d * 0.72), sku.g[1]);
    foot.translate(0, sku.h * 0.01, 0);
    parts.push({ geo: foot, bucket: 'cap' });
  }
  return parts;
}

// Everything in this file stands on y = 0 because that is where the shelf board
// is; BoxGeometry is centred, so a carton left as built sat half inside the
// board and its printed lower half went missing behind the nosing.
function boxParts(sku) {
  const g = new BoxGeometry(sku.w, sku.h, sku.d);
  g.translate(0, sku.h / 2, 0);
  boxFaces(g, sku._i, BOX_RECTS);
  return [{ geo: g, bucket: 'label' }];
}

// A pillow bag: both ends are crimped flat and the middle puffs out. Squeezing
// the depth by a profile that falls to a fifth at the seals bows the front face
// off-plane, and computeVertexNormals then shades that bow — which is the whole
// read of a snack bag. A plain carton in the same print says breakfast cereal.
function pillow(w, h, d) {
  const g = new BoxGeometry(w, h, d * 1.18, 3, 5, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = (p.getX(i) / (w / 2)) ** 2;
    const v = (p.getY(i) / (h / 2)) ** 2;
    p.setZ(i, p.getZ(i) * Math.max(0.19, (1 - 0.66 * u) * (1 - 0.3 * v)));
  }
  g.computeVertexNormals();
  g.translate(0, h / 2, 0);
  return g;
}

// A triangular prism with an index buffer, so it survives mergeIndexed: three
// flat sides and two ends. Onigiri and a cut sandwich are this shape.
function prism(w, h, d) {
  const hw = w / 2;
  const hd = d / 2;
  const tip = hd * 0.3;
  const A = [[-hw, 0, hd], [hw, 0, hd], [0, h, tip]];
  const B = [[-hw, 0, -hd], [hw, 0, -hd], [0, h, -tip]];
  const pos = [];
  const uv = [];
  const idx = [];
  const quad = (p0, p1, p2, p3, u0, v0, u1, v1) => {
    const i0 = pos.length / 3;
    pos.push(...p0, ...p1, ...p2, ...p3);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  };
  const tri = (p0, p1, p2, u0, v0, u1, v1, u2, v2) => {
    const i0 = pos.length / 3;
    pos.push(...p0, ...p1, ...p2);
    uv.push(u0, v0, u1, v1, u2, v2);
    idx.push(i0, i0 + 1, i0 + 2);
  };
  tri(A[0], A[1], A[2], 0, 0, 1, 0, 0.5, 1);
  tri(B[1], B[0], B[2], 0.92, 0, 1, 0, 0.96, 1);
  quad(A[0], A[1], B[1], B[0], 0, 0, 0.78, 0, 0.78, 1, 0, 1);
  quad(A[1], A[2], B[2], B[1], 0, 0, 0.78, 0, 0.78, 1, 0, 1);
  quad(A[2], A[0], B[0], B[2], 0, 0, 0.78, 0, 0.78, 1, 0, 1);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function tubeParts(sku) {
  const body = new CylinderGeometry(sku.w * 0.42, sku.w * 0.42, sku.h * 0.92, 10, 1, true);
  body.translate(0, sku.h * 0.46, 0);
  rectUV(body, sku._i, 0, 0, 0.78, 1);
  const cap = paintFlat(new CylinderGeometry(sku.w * 0.28, sku.w * 0.28, sku.h * 0.08, 8), sku.cap);
  cap.translate(0, sku.h * 0.96, 0);
  const crimp = paintFlat(new BoxGeometry(sku.w * 0.8, sku.h * 0.05, sku.w * 0.28), sku.g[0]);
  crimp.translate(0, sku.h * 0.025, 0);
  return [
    { geo: body, bucket: 'label' },
    { geo: cap, bucket: 'cap' },
    { geo: crimp, bucket: 'cap' },
  ];
}

function trayParts(sku) {
  const parts = boxParts(sku);
  const lid = paintFlat(new BoxGeometry(sku.w * 1.01, sku.h * 0.46, sku.d * 1.01), sku.cap);
  lid.translate(0, sku.h * 0.72, 0);
  parts.push({ geo: lid, bucket: 'skin' });
  return parts;
}

// A gas-filled snack bag is fat through the middle third and pinched flat into
// its seals. pillow() kept 70% of its depth right up to the seal, which is the
// silhouette of a carton of milk, not of a bag of chips.
function pouch(w, h, d) {
  const g = new BoxGeometry(w, h, d, 8, 12, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = (p.getX(i) / (w / 2)) ** 2;
    const t = p.getY(i) / h + 0.5;
    const pinch = Math.max(0.1, Math.sin(Math.PI * Math.min(0.985, Math.max(0.015, t))) ** 1.6);
    p.setZ(i, p.getZ(i) * (1 - 0.5 * u) * pinch);
    // the shoulders curve in over the seal instead of meeting it at a right angle
    p.setY(i, p.getY(i) * (1 - 0.05 * u));
  }
  g.computeVertexNormals();
  g.translate(0, h / 2, 0);
  return g;
}

function bagParts(sku) {
  const snack = !sku.pk;
  const body = snack ? pouch(sku.w, sku.h, sku.d) : pillow(sku.w, sku.h, sku.d);
  boxFaces(body, sku._i, BOX_RECTS);
  const parts = [{ geo: body, bucket: snack ? 'snack' : 'label' }];
  const seal = paintFlat(new BoxGeometry(sku.w * 0.9, sku.h * 0.055, sku.d * 0.2), sku.cap);
  seal.translate(0, sku.h * 0.945, 0);
  parts.push({ geo: seal, bucket: 'cap' });
  const base = paintFlat(new BoxGeometry(sku.w * 0.88, sku.h * 0.03, sku.d * 0.3), sku.g[1]);
  base.translate(0, sku.h * 0.012, 0);
  parts.push({ geo: base, bucket: 'cap' });
  if (snack && sku.h > 0.215) {
    // A big bag is gathered and twisted at the neck rather than flat-sealed, and
    // that knot is the most recognisable silhouette on a chip shelf.
    const knot = paintFlat(new BoxGeometry(sku.w * 0.26, sku.h * 0.07, sku.d * 0.26), sku.cap);
    knot.rotateZ(0.55);
    knot.translate(0, sku.h * 1.004, 0);
    parts.push({ geo: knot, bucket: 'cap' });
  }
  return parts;
}

// Cardboard canister. CylinderGeometry with two radii is a solid cone with caps, so
// the printed wall has to be open-ended or the "label" becomes a disc at each end.
// The rolled rim is the only part that catches the ceiling strips, which is what
// gives a row of them their repeated highlight down the board.
function stickParts(sku) {
  const r = sku.d / 2;
  const h = sku.h;
  const body = new CylinderGeometry(r, r * 0.985, h * 0.885, 12, 1, true);
  body.translate(0, h * 0.45, 0);
  rectUV(body, sku._i, 0, 0, 1, 0.9);
  const rim = new CylinderGeometry(r * 1.07, r * 1.0, h * 0.05, 12);
  rim.translate(0, h * 0.915, 0);
  const lid = paintFlat(new CylinderGeometry(r * 1.0, r * 1.0, 0.004, 12), '#ded9d0');
  lid.translate(0, h * 0.942, 0);
  const tab = paintFlat(new BoxGeometry(r * 0.46, 0.005, r * 0.4), sku.cap);
  tab.translate(0, h * 0.946, r * 0.26);
  const base = paintFlat(new CylinderGeometry(r * 0.985, r * 0.84, h * 0.035, 12), sku.g[1]);
  base.translate(0, h * 0.012, 0);
  return [
    { geo: body, bucket: 'label' },
    { geo: rim, bucket: 'metal' },
    { geo: lid, bucket: 'skin' },
    { geo: tab, bucket: 'cap' },
    { geo: base, bucket: 'cap' },
  ];
}

// A vacuum-sealed tray of slices. The read is a slab whose face is slightly
// concave where the film was pulled down over the meat, with a welded flange
// and two corner clips standing off the board.
function vacParts(sku) {
  const { w, h, d } = sku;
  const g = new BoxGeometry(w, h, d, 5, 5, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / (w / 2);
    const v = p.getY(i) / (h / 2);
    const edge = Math.max(Math.abs(u), Math.abs(v));
    // the film stands proud at the seal and dips over the middle of the pack
    const dip = 1 - 0.3 * (1 - Math.min(1, edge)) ** 2;
    p.setZ(i, p.getZ(i) * dip);
    // rounded corners so a stack of them does not read as cut card
    if (edge > 0.86) {
      const k = 1 - (edge - 0.86) * 1.1;
      p.setX(i, u * (w / 2) * k);
      p.setY(i, v * (h / 2) * k);
    }
  }
  g.computeVertexNormals();
  boxFaces(g, sku._i, BOX_RECTS);
  g.translate(0, h / 2, 0);
  const parts = [{ geo: g, bucket: 'label' }];
  // welded flange along the top and bottom, and the two corner clips a
  // vacuum pack is hung by
  const flange = paintFlat(new BoxGeometry(w * 1.06, h * 0.05, d * 0.34), '#fbf8f3');
  flange.translate(0, h * 0.985, 0);
  parts.push({ geo: flange, bucket: 'cap' });
  const flange2 = paintFlat(new BoxGeometry(w * 1.06, h * 0.05, d * 0.34), '#f2eee8');
  flange2.translate(0, h * 0.015, 0);
  parts.push({ geo: flange2, bucket: 'cap' });
  for (const sx of [-1, 1]) {
    const clip = paintFlat(new BoxGeometry(w * 0.05, h * 0.16, d * 0.22), '#efe9e0');
    clip.translate(sx * w * 0.55, h * 0.9, 0);
    parts.push({ geo: clip, bucket: 'cap' });
  }
  return parts;
}

// A stand-up spouted pouch: a soft rounded rectangle with a gusset behind it
// and a hard plastic cap sticking out of one top corner.
function spoutParts(sku) {
  const { w, h, d } = sku;
  const body = pillow(w, h * 0.94, d);
  boxFaces(body, sku._i, BOX_RECTS);
  const parts = [{ geo: body, bucket: 'label' }];
  const seal = paintFlat(new BoxGeometry(w * 1.02, h * 0.06, d * 0.3), '#efe7dc');
  seal.translate(0, h * 0.945, 0);
  parts.push({ geo: seal, bucket: 'cap' });
  // the base gusset the pouch stands open on
  const foot = paintFlat(new BoxGeometry(w * 0.9, h * 0.045, d * 0.72), sku.g[1]);
  foot.translate(0, h * 0.016, 0);
  parts.push({ geo: foot, bucket: 'cap' });
  // the spout is on the right of the seal, but it is on the right of the pack, so
  // it needs to move with the yaw: the planogram turns every SKU a different
  // amount, and a cap welded to +x would end up pointing down the aisle.
  const neck = paintFlat(new CylinderGeometry(w * 0.14, w * 0.15, h * 0.05, 8), '#f4efe6');
  neck.translate(w * 0.26, h * 0.98, 0);
  parts.push({ geo: neck, bucket: 'cap' });
  const cap = paintFlat(new CylinderGeometry(w * 0.17, w * 0.17, h * 0.055, 10), sku.cap);
  cap.translate(w * 0.26, h * 1.022, 0);
  parts.push({ geo: cap, bucket: 'cap' });
  return parts;
}

export function buildSku(sku) {
  if (sku.ref) return refParts(sku);
  if ((sku._i >= 139 && sku._i <= 148) || sku._i === 209 || sku._i === 210) {
    return [{ geo: buildChipBag(sku), bucket: 'film' }];
  }
  switch (sku.k) {
    case 'bottle': return bottleParts(sku);
    case 'can': return canParts(sku);
    case 'cup': case 'tub': return cupParts(sku);
    case 'stick': return stickParts(sku);
    case 'bag': return bagParts(sku);
    case 'vac': return vacParts(sku);
    case 'spout': return spoutParts(sku);
    case 'tray': return trayParts(sku);
    case 'tube': return tubeParts(sku);
    case 'onigiri': case 'sandwich':
      return [{ geo: rectUV(prism(sku.w, sku.h, sku.d), sku._i), bucket: 'label' }];
    default: return boxParts(sku);
  }
}

// ------------------------------------------------------------- planogram
// A category is a facing order, not a random draw.

export const CATS = {
  // The beverage run is ordered by *family*, three SKUs per board, because the
  // previous shuffle put green tea next to energy drinks next to tomato juice and
  // the wall read as a jumble. band: 3 deals each shelf board one consecutive
  // slice of this list, so a board is one maker's range and the aisle sorts
  // itself by colour temperature as it climbs.
  //
  // Within that, the list also descends in bottle height. A board that mixes a
  // 232 mm milk PET with a 140 ml cream bottle looks like a shop mid-restock no
  // matter how tidy the families are, and real planograms put the tall formats
  // on the upper boards for exactly that reason.
  drink: {
    skus: [
      201, 3, 196, // 大瓶: 乳・麦・茉莉
      197, 1, 0, // 烏龍・水・緑茶
      2, 4, 5, // 緑茶・紅茶・チャイ
      10, 16, 198, // 珈琲・炭酸
      199, 12, 11, // クリア・スポーツ・乳酸菌
      6, 7, 8, // 果汁
    ],
    back: 0.85, rail: 'COLD', header: '飲料', order: 'seq', band: 3,
  },
  // What the glass-door cases actually hold: cans and the short bottles, which is
  // also the only place the 100 ml functional line appears. Descending height, so
  // the tall coffee bottle gets its own board rather than standing in a row of cans.
  cold: {
    skus: [200, 9, 14, 15, 13, 17, 19, 18],
    back: 0.75, rail: 'COLD', header: '冷蔵飲料', order: 'seq', band: 3,
  },
  dairy: { skus: [20, 21, 22, 23, 24, 25, 26, 27, 129, 130, 131], back: 0.7, rail: 'COLD', header: '乳・デザート' },
  // The chip blocks come first, then the boxed biscuits: a real gondola runs its
  // bags at eye level and the light boxes above them, so the order inside the list
  // is the order down the bay.
  snack: { skus: [28, 29, 30, 31, 32, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 33, 34, 35, 36, 37, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85], back: 0.4, rail: 'PLAIN', header: 'お菓子' },
  noodle: { skus: [38, 39, 40, 41, 42, 86, 87, 88, 89, 90, 91, 92, 96, 97, 43, 93, 94, 95], back: 0.55, rail: 'HOT', header: '即席めん' },
  // The two brand families. A real お菓子 gondola is faced by maker, not mixed:
  // one flavour standing three or four copies wide, stepping to the next flavour
  // as it climbs, and a different run of the same family on the next bay. order
  // 'seq' deals the list as written instead of shuffling it, which is the whole
  // difference between a snack wall and a bag of scraps.
  chips: {
    // The canister line sits inside the maker block rather than after it: a bay is
    // 4 units x 6 levels = 24 slots, so anything past the 24th SKU in a seq run is
    // simply never placed, and appending a family to the end of the list is how the
    // tubes vanished without an error.
    skus: [139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 209, 210, 149, 150, 169, 170, 171, 172, 173, 174, 157, 158, 151, 152, 153, 154, 155, 156],
    back: 0.4, rail: 'PLAIN', header: 'ポテトスナック', order: 'seq',
  },
  men: {
    skus: [159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 38, 39, 40, 41, 42, 43],
    back: 0.55, rail: 'HOT', header: 'めん類', order: 'seq',
  },
  refpacks: {
    skus: [211, 212, 213],
    back: 0.35, rail: 'PLAIN', header: '旅するおやつ', order: 'seq', band: 1, single: true,
  },
  deli: { skus: [44, 45, 46, 47, 48, 49, 50, 51, 132, 133, 134], back: 0.3, rail: 'COLD', header: 'おにぎり・総菜' },
  // The run a customer reaches first. Six boards, each dealt one maker line at a
  // time: chilled protein packs, chocolate, the dry noodle bags, the jerky and
  // sausages, the fruit jellies, the drinking jellies. All of it shelf-stable
  // packaging a real konbini sells outside the fridge — the sausage packs and the
  // long-life jelly cups are ambient goods, not cold chain.
  //
  // back is deliberately high here. At 0.34 every board had a second row on only
  // a third of its facings, so the gaps showed the dark backboard straight
  // through the run and the entrance read as half-empty.
  okashi: {
    skus: [
      175, 176, 177, 204, // ハム・ソーセージ
      188, 189, 190, 191, // チョコ
      192, 193, 194, 195, // 干脆面
      185, 186, 187, 178, // ジャーキー・ソー
      179, 180, 181, 202, // 果実ゼリー
      182, 183, 184, 203, // 飲むゼリー
    ],
    back: 0.85, rail: 'PLAIN', header: 'おやつ・おかず', order: 'seq', band: 4,
  },
  // Two drink SKUs used to stand in for the whole non-food range, which is why
  // the goods aisle looked like the beverage aisle repeated. It has 28 of its own
  // now, in the shapes the category is actually sold in.
  goods: { skus: [52, 53, 54, 55, 56, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128], back: 0.4, rail: 'PLAIN', header: '日用雑貨' },
  press: { skus: [57, 58, 59, 135, 136, 137, 138], back: 0, rail: 'PLAIN', header: '漫画・雑誌' },
  // The east wall. This run used to carry パン・冷菓 — flat cereal cartons in one
  // muddy orange band, the dullest surface in the shop and the first thing the
  // door sees. It is now the two dry-snack families that are actually sold in a
  // bag: the soda-cracker sleeves and the small crispy-noodle packs. Both are the
  // same height, so `band: 4` hands every board one family and steps to the other
  // as the run climbs, which is what makes it read as a faced wall rather than a
  // shuffled pile. The bread and ice-cream SKUs this replaced are off the
  // planogram; the user asked for this row to become those two products.
  crackmen: {
    skus: [205, 206, 207, 208, 192, 193, 194, 195],
    back: 0.8, rail: 'PLAIN', header: 'ビスケ・ガリ麺', order: 'seq', band: 4,
  },
};

// One placement: record the cached shape and its world transform. Geometry is
// merged afterwards so a picked facing can be excluded without re-running the
// shelf's random layout.
function place(cache, sku, lx, y, lz, yaw, slot, row, out) {
  const cos = Math.cos(slot.rot);
  const sin = Math.sin(slot.rot);
  // slot.lx is the bay's centre within the run and lx is the facing's offset
  // inside that bay. Omitting slot.lx put every bay's merchandise on the run
  // origin, so a four-unit gondola showed one crowded bay and three bare ones.
  const px = slot.lx + lx;
  const wx = slot.gx + px * cos + lz * sin;
  const wz = slot.gz - px * sin + lz * cos;
  // The bay's own rotation has to turn the package as well as its position:
  // rotating only by yaw left every product in the deli and dairy runs square to
  // the world, so a turned gondola showed the customer its nutrition table.
  const spin = slot.rot + yaw;
  out.placements.push({
    id: out.placements.length,
    sku: sku._i,
    parts: cache,
    x: wx,
    y: y + sku.h / 2,
    z: wz,
    yaw: spin,
    row,
    snack: isSnackSku(sku),
    approachX: slot.side * sin,
    approachZ: slot.side * cos,
  });
}

export function rebuildMerchandise(placements, excluded = new Set(), ranges = null) {
  const buckets = { label: [], snack: [], skin: [], cap: [], metal: [], film: [], refFilm: [] };
  const offsets = {};
  for (const p of placements) {
    if (excluded.has(p.id)) continue;
    for (const part of p.parts) {
      const g = part.geo.clone();
      if (p.yaw !== 0) g.rotateY(p.yaw);
      g.translate(p.x, p.y - getSku(p.sku).h / 2, p.z);
      if (ranges) {
        const start = offsets[part.bucket] || 0;
        const count = g.index?.count ?? g.attributes.position.count;
        const byBucket = (ranges[p.id] ||= {});
        const existing = byBucket[part.bucket];
        // Several parts of one package can share a bucket (a pouch's body plus
        // its seal/base/knot strips are all 'cap'), and they are pushed
        // contiguously. Replace-on-write kept only the last range, so picking
        // the snack zeroed the strips but left the bag floating on the shelf.
        if (existing) existing[1] = start + count - existing[0];
        else byBucket[part.bucket] = [start, count];
        offsets[part.bucket] = start + count;
      }
      buckets[part.bucket].push(g);
    }
  }
  const geo = {};
  for (const [k, list] of Object.entries(buckets)) geo[k] = mergeIndexed(list);
  return geo;
}

function shuffleIdx(arr, seed) {
  const r = mulberry((seed | 0) + 7);
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = (r() * (i + 1)) | 0;
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function stockSlot(slot, out, rnd) {
  const cat = CATS[slot.cat] || CATS.drink;
  const fit = cat.skus.filter((i) => SKUS[i].h * 1.06 <= slot.maxH);
  if (!fit.length) return;
  // The bay is dealt from a shuffled deck instead of walking cat.skus in order.
  // Sequential dealing over a pool of seven is what printed the same four chip
  // bags eight times across one gondola. Re-shuffling when the deck runs out
  // keeps a long board varied without ever doubling a facing back onto itself.
  //
  // A brand family is the exception: there the order in the list *is* the facing
  // plan, so the deck keeps it and only its starting point rotates. Stepping one
  // flavour per board and four per bay makes each column read as one maker's
  // range rather than eight unrelated bags glued together.
  const seq = cat.order === 'seq';
  let deck = shuffleIdx(fit, slot.seed);
  if (seq) {
    // Two ways to keep a family together. The default steps one flavour per
    // board within a bay, which is right for a chip wall where the maker changes
    // down the column. `band` instead hands each shelf board one consecutive
    // slice of the list, which is how a drinks run is faced: you read a drinks
    // aisle across, not up.
    const off = (cat.band
      ? (slot.l ?? 0) * cat.band + (slot.u ?? 0)
      : (slot.u ?? 0) * 4 + (slot.l ?? 0) + (slot.side > 0 ? 0 : 2)) % fit.length;
    deck = fit.slice(off).concat(fit.slice(0, off));
  }
  const maxBlock = seq ? 4 : fit.length >= 12 ? 3 : 2;
  let d = 0;
  const halfW = slot.w / 2;
  let x = -halfW + 0.012;
  let guard = 0;
  while (x < halfW - 0.03 && guard++ < 48) {
    if (d >= deck.length) {
      d = 0;
      if (!seq) deck.push(...shuffleIdx(fit, slot.seed + guard * 31));
    }
    const idx = deck[d++];
    const sku = SKUS[idx];
    // a facing gap: somebody took the last one. Only on a double-deep board —
    // on a single row like a case crown there is nothing behind the hole, so it
    // reads as a broken fixture instead of as stock that sold.
    if (!slot.noBack && rnd() < 0.07) { x += 0.05 + rnd() * 0.05; continue; }
    const cache = out.cache.get(idx) || buildSku(sku);
    if (!out.cache.has(idx)) out.cache.set(idx, cache);
    const block = sku.k === 'book' ? 2 + ((rnd() * 2) | 0)
      : seq ? 3 + ((rnd() * 2) | 0)
      : 1 + ((rnd() * maxBlock) | 0);
    const front = slot.side * (slot.d / 2 - sku.d / 2 - 0.014);
    const yaw = (slot.side > 0 ? 0 : Math.PI) + (rnd() - 0.5) * 0.09;
    // A hook strip hangs the bag from its seal, so the package is measured down
    // from the rod instead of standing on a board at slot.y.
    const yy = slot.hang ? slot.y - sku.h : slot.y;
    let placed = 0;
    for (let f = 0; f < block; f++) {
      if (x + sku.w > halfW - 0.006) break;
      place(cache, sku, x + sku.w / 2, yy, front, yaw, slot, 'front', out);
      x += sku.w + 0.004;
      placed++;
    }
    if (!placed) break;
    // second row, half a step up so only its shoulders clear the front row
    if (cat.back && !slot.noBack && rnd() < cat.back && slot.d > 0.34) {
      const back = slot.side * (slot.d / 2 - sku.d * 1.5 - 0.014);
      const bx = x - placed * (sku.w + 0.004);
      for (let f = 0; f < placed; f++) {
        place(cache, sku, bx + f * (sku.w + 0.004) + sku.w / 2, slot.y + 0.05, back, yaw, slot, 'back', out);
      }
    }
    x += 0.006;
    if (cat.single) break;
  }
}

// slots: [{ gx, gz, rot, side, y, w, d, maxH, cat, seed }] in store-local space.
export function buildMerchandise(slots, rnd) {
  const ctx = { cache: new Map(), placements: [] };
  for (const slot of slots) stockSlot(slot, ctx, rnd);
  const ranges = {};
  const geo = rebuildMerchandise(ctx.placements, new Set(), ranges);
  return {
    geo,
    items: ctx.cache.size,
    parts: ctx.placements.reduce((sum, p) => sum + p.parts.length, 0),
    placements: ctx.placements,
    ranges,
  };
}

// ---------------------------------------------------------- rails & headers
// The price rail is the most legible thing in a Japanese shop: white cards, red
// numerals, and a HOT or COLD band running the whole shelf edge.

export function makeRailAtlas(seed = 5) {
  const cols = 4;
  const rows = 3;
  const cell = 256;
  const { c, ctx } = canvas(cols * cell, rows * cell);
  const rnd = mulberry(seed);
  const kinds = ['HOT', 'COLD', 'PLAIN'];
  for (let r = 0; r < rows; r++) {
    const kind = kinds[r];
    for (let col = 0; col < cols; col++) {
      const ox = col * cell;
      const oy = r * cell;
      ctx.fillStyle = '#f4f5f7';
      ctx.fillRect(ox, oy, cell, cell);
      let cardsY = oy + cell * 0.1;
      if (kind !== 'PLAIN') {
        ctx.fillStyle = kind === 'HOT' ? '#c8202b' : '#1f5fa8';
        ctx.fillRect(ox, oy + cell * 0.05, cell, cell * 0.36);
        ctx.fillStyle = '#fff';
        ctx.font = JP(26, 900);
        ctx.textAlign = 'center';
        ctx.fillText(kind === 'HOT' ? 'あったか〜い! HOT' : 'つめた〜い! COLD', ox + cell / 2, oy + cell * 0.3);
        ctx.textAlign = 'left';
        cardsY = oy + cell * 0.46;
      }
      const n = 4;
      for (let i = 0; i < n; i++) {
        const cw = cell / n - 6;
        const cx = ox + 3 + i * (cell / n);
        const ch = kind === 'PLAIN' ? cell * 0.7 : cell * 0.42;
        ctx.fillStyle = '#fdfdfb';
        ctx.fillRect(cx, cardsY, cw, ch);
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.lineWidth = 1;
        ctx.strokeRect(cx + 0.5, cardsY + 0.5, cw - 1, ch - 1);
        const price = 108 + ((rnd() * 40) | 0) * 10;
        ctx.fillStyle = '#16181d';
        ctx.font = JP(13, 700);
        ctx.fillText('¥', cx + 4, cardsY + ch * 0.34);
        ctx.fillStyle = '#c8202b';
        ctx.font = JP(24, 900);
        ctx.fillText(String(price), cx + 15, cardsY + ch * 0.6);
        ctx.fillStyle = 'rgba(20,20,26,0.55)';
        ctx.fillRect(cx + 4, cardsY + ch * 0.76, cw * 0.7, 3);
        if (rnd() < 0.35) {
          ctx.fillStyle = '#e83a2a';
          ctx.fillRect(cx + cw * 0.56, cardsY + 2, cw * 0.4, ch * 0.22);
          ctx.fillStyle = '#fff';
          ctx.font = JP(10, 700);
          ctx.fillText('50円引', cx + cw * 0.58, cardsY + ch * 0.18);
        }
      }
    }
  }
  const t = new CanvasTexture(c);
  t.anisotropy = 8;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return { texture: t, cols, rows, rowOf: { HOT: 0, COLD: 1, PLAIN: 2 } };
}

export function makeHeaderAtlas(seed = 6) {
  const list = Object.values(CATS).map((cat) => cat.header);
  // One cell per category, so a header added to CATS cannot fall off the strip.
  const cols = Math.max(1, list.length);
  const rows = 1;
  // Square cells were the mistake here: the card is a wide band, so a 256 px
  // square stretched 4.8x across turned the brand stripe into a pillar and the
  // category name into a smear. Draw at the aspect the card actually has.
  const cw = 512;
  const cell = 128;
  const { c, ctx } = canvas(cols * cw, rows * cell);
  list.forEach((header, i) => {
    const ox = i * cw;
    const oy = 0;
    ctx.fillStyle = '#f5faf6';
    ctx.fillRect(ox, oy, cw, cell);
    ctx.fillStyle = '#2ecf74';
    ctx.fillRect(ox, oy, 30, cell);
    ctx.fillStyle = '#0d1a12';
    ctx.font = JP(58, 900);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(header, ox + 52, oy + cell * 0.42);
    ctx.fillStyle = '#0b2f4a';
    ctx.font = JP(26, 700);
    ctx.fillText('ヨリミチ・マート', ox + 54, oy + cell * 0.78);
    ctx.fillStyle = 'rgba(46,207,116,0.9)';
    ctx.fillRect(ox + 52, oy + cell * 0.58, cw - 74, 4);
    ctx.textBaseline = 'alphabetic';
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oy + 0.5, cw - 1, cell - 1);
  });
  const t = new CanvasTexture(c);
  t.anisotropy = 8;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  // One cell per category, so store.js can address a header by index.
  return { texture: t, cols, rows, cellOf: list.reduce((m, h, i) => (m[h] = i, m), {}) };
}

// The outward end of a gondola run faces the main aisle and is the largest flat
// surface in the shop. It used to be bare grey carcass with a small poster stuck
// in the middle of it, which is why every interior frame had an unpainted slab in
// it. One portrait cell per category, coloured and worded from that category's own
// SKUs, so a biscuit run can no longer advertise coffee.
//
// The top 30% of the cell is deliberately only field and rays: store.js crops the
// cell from the bottom up when the panel is shorter than the cell's 1:4 aspect, so
// anything important drawn near the top would be the first thing cut.
export function makeEndBannerAtlas() {
  const cats = Object.values(CATS);
  const cw = 256;
  const ch = 1024;
  const { c, ctx } = canvas(cats.length * cw, ch);
  const WORDS = ['おすすめ', '新発売', '期間限定', 'まとめ買い', '本日のお買い得', 'ポイント2倍'];
  cats.forEach((cat, i) => {
    const ox = i * cw;
    // The banner takes the range's own dominant package colour, so the wall and
    // its end panel read as one promotion rather than as signage next to goods.
    const tally = new Map();
    const arts = new Map();
    for (const idx of cat.skus) {
      const sku = SKUS[idx];
      if (!sku) continue;
      if (sku.g && sku.g[0]) tally.set(sku.g[0], (tally.get(sku.g[0]) || 0) + 1);
      if (sku.art && ART[sku.art]) arts.set(sku.art, (arts.get(sku.art) || 0) + 1);
    }
    const pick = (map, dflt) => {
      let best = -1;
      let out = dflt;
      for (const [k, n] of map) if (n > best) { best = n; out = k; }
      return out;
    };
    // The banner takes the loudest colour on the shelf. Counting SKUs alone is a
    // tie and a tie used to fall to whichever flavour was declared first, which put
    // a cobalt panel on a red and gold biscuit wall — so the count is weighted by
    // saturation. Two gates matter: a pale pack colour cannot carry a promo panel
    // (cream pushed to full saturation is just brown), and a dark one turns the
    // end of a run into a black hole, which is exactly what nine of these twelve
    // were. Only hues that are both strong and light enough compete, and the
    // winner is lifted to a bright banner value rather than kept at pack depth.
    let dom = '#2ecf74';
    let domScore = -1;
    for (const [g, n] of tally) {
      const [, s, l] = toHsl(hexRGB(g));
      if (s < 0.45 || l < 0.34 || l > 0.9) continue;
      const score = n * (0.35 + s) * (0.4 + l);
      if (score > domScore) { domScore = score; dom = g; }
    }
    const field = vivid(dom, 0.8, 1.3, 0.48);
    const deep = shade(field, -0.2);
    const art = pick(arts, 'chip');

    ctx.fillStyle = field;
    ctx.fillRect(ox, 0, cw, ch);

    // sunburst behind the mark, centred on the medallion so the rays fan out of it
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, 0, cw, ch);
    ctx.clip();
    ctx.translate(ox + cw / 2, ch * 0.62);
    ctx.fillStyle = shade(field, 0.34);
    for (let k = 0; k < 18; k++) {
      ctx.rotate(Math.PI / 9);
      ctx.globalAlpha = k % 2 ? 0.2 : 0.36;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(cw * 0.055, -ch * 0.5);
      ctx.lineTo(-cw * 0.055, -ch * 0.5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // headline plate: a white slab the promo word sits on, the way a 山積み card does
    const word = WORDS[i % WORDS.length];
    const pw = cw * 0.88;
    const ph = ch * 0.115;
    const ptop = ch * 0.335;
    ctx.fillStyle = '#fdfaf2';
    roundRect(ctx, ox + (cw - pw) / 2, ptop, pw, ph, ph * 0.18);
    ctx.fill();
    ctx.strokeStyle = deep;
    ctx.lineWidth = 6;
    roundRect(ctx, ox + (cw - pw) / 2 + 3, ptop + 3, pw - 6, ph - 6, ph * 0.15);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let fs = ph * 0.62;
    ctx.font = JP(fs, 900);
    while (fs > ph * 0.3 && ctx.measureText(word).width > pw * 0.86) {
      fs -= 2;
      ctx.font = JP(fs, 900);
    }
    ctx.fillStyle = deep;
    ctx.fillText(word, ox + cw / 2, ptop + ph * 0.54);

    // the medallion: a paper disc with one pictogram of the goods on the shelf.
    // The mark fills most of the disc — at half size it read as a speck, and it
    // takes the food's own tone rather than the banner colour so the disc shows
    // something edible instead of a swatch of the background.
    const my = ch * 0.62;
    const r = cw * 0.4;
    ctx.fillStyle = '#f7f2e4';
    ctx.beginPath();
    ctx.arc(ox + cw / 2, my, r, 0, 6.3);
    ctx.fill();
    ctx.strokeStyle = deep;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(ox + cw / 2, my, r - 4, 0, 6.3);
    ctx.stroke();
    const tone = FOOD_TONE[art] || FOOD_TONE.none;
    ART[art](ctx, ox + cw / 2, my, r * 2.1, tone[1]);
    ART[art](ctx, ox + cw / 2 - r * 0.1, my - r * 0.12, r * 1.68, tone[0]);

    // category name band, then the store's own name at the foot
    ctx.fillStyle = 'rgba(14,16,22,0.82)';
    ctx.fillRect(ox, ch * 0.805, cw, ch * 0.085);
    ctx.fillStyle = '#fdfcf6';
    let hs = ch * 0.058;
    ctx.font = JP(hs, 900);
    while (hs > ch * 0.024 && ctx.measureText(cat.header).width > cw * 0.88) {
      hs -= 2;
      ctx.font = JP(hs, 900);
    }
    ctx.fillText(cat.header, ox + cw / 2, ch * 0.8475);
    ctx.fillStyle = '#fdfcf6';
    ctx.font = JP(ch * 0.034, 700);
    ctx.fillText('ヨリミチ・マート', ox + cw / 2, ch * 0.93);
    // A printed panel, not painted metal: a paper margin and a sheen that falls
    // off to the right, which is what makes it look attached to a surface.
    ctx.strokeStyle = 'rgba(248,246,238,0.88)';
    ctx.lineWidth = 10;
    ctx.strokeRect(ox + 5, 5, cw - 10, ch - 10);
    const sheen = ctx.createLinearGradient(ox, 0, ox + cw, 0);
    sheen.addColorStop(0, 'rgba(255,255,255,0.13)');
    sheen.addColorStop(0.35, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.82, 'rgba(0,0,0,0.1)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.2)');
    ctx.fillStyle = sheen;
    ctx.fillRect(ox, 0, cw, ch);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
  });
  const t = new CanvasTexture(c);
  t.anisotropy = 8;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return { texture: t, cols: cats.length, rows: 1, cellOf: cats.reduce((m, cat, i) => (m[cat.header] = i, m), {}) };
}

export { SKUS };