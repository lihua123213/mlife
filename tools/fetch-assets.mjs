// Downloads CC0 PBR material sets + a night HDRI from Poly Haven.
// Writes public/assets/manifest.json describing what actually landed, so the
// runtime can fall back to procedural textures per-material instead of failing.
import { writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const API = 'https://api.polyhaven.com/files/';
const OUT = 'public/assets';

const MATERIALS = [
  { id: 'asphalt_02', name: 'asphalt', size: '2k', label: '车道路面' },
  { id: 'concrete_pavement_02', name: 'sidewalk', size: '2k', label: '人行道混凝土' },
  { id: 'concrete_tiles', name: 'tile', size: '1k', label: '店内瓷砖' },
  { id: 'metal_plate', name: 'metal', size: '1k', label: '金属板' },
  { id: 'painted_concrete_02', name: 'wall', size: '1k', label: '建筑外墙' },
  { id: 'metal_grate_rusty', name: 'grate', size: '1k', label: '排水格栅' },
  { id: 'sakura_bark', name: 'sakura', size: '2k', label: '樱花树皮', normalExt: 'jpg' },
];

const HDRIS = [{ id: 'dikhololo_night', name: 'night_env', size: '2k', label: '夜景环境光' }];

const EXT = { diffuse: 'jpg', normal: 'png', arm: 'jpg' };
const KEY = { diffuse: 'Diffuse', normal: 'nor_gl', arm: 'arm' };

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  await pipeline(res.body, createWriteStream(dest));
  return Math.round((await stat(dest)).size / 1024);
}

async function fetchMeta(id) {
  const res = await fetch(API + id, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`API HTTP ${res.status}`);
  return res.json();
}

function pick(meta, mapKey, size, ext) {
  const bucket = meta[mapKey];
  if (!bucket) return null;
  for (const s of [size, '1k', '512px']) {
    if (bucket[s]?.[ext]) return { url: bucket[s][ext].url, size: s, ext };
    const anyExt = bucket[s] && Object.keys(bucket[s])[0];
    if (anyExt) return { url: bucket[s][anyExt].url, size: s, ext: anyExt };
  }
  return null;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const manifest = { generatedAt: new Date().toISOString(), license: 'Textures: Poly Haven, CC0', materials: {}, hdris: {} };
  let totalKB = 0;

  for (const asset of MATERIALS) {
    const record = (manifest.materials[asset.name] = { source: asset.id, label: asset.label, ok: false, maps: {} });
    let meta;
    try { meta = await fetchMeta(asset.id); } catch (err) { console.warn(`[skip] ${asset.id}: ${err.message}`); continue; }
    for (const role of ['diffuse', 'normal', 'arm']) {
      const ext = role === 'normal' ? asset.normalExt ?? EXT.normal : EXT[role];
      const chosen = pick(meta, KEY[role], asset.size, ext);
      if (!chosen) { console.warn(`     ${asset.id}: no ${role}`); continue; }
      const file = `${asset.name}_${role}.${chosen.ext}`;
      try {
        const kb = await download(chosen.url, join(OUT, file));
        totalKB += kb;
        record.maps[role] = { file, size: chosen.size, kb };
        console.log(`[ok] ${asset.id} ${role.padEnd(7)} ${file} (${kb} KB)`);
      } catch (err) { console.warn(`[fail] ${asset.id} ${role}: ${err.message}`); }
    }
    record.ok = !!record.maps.diffuse && !!record.maps.arm;
  }

  for (const asset of HDRIS) {
    const record = (manifest.hdris[asset.name] = { source: asset.id, label: asset.label, ok: false });
    let meta;
    try { meta = await fetchMeta(asset.id); } catch (err) { console.warn(`[skip] ${asset.id}: ${err.message}`); continue; }
    const chosen = pick(meta, 'hdr', asset.size, 'hdr') ?? pick(meta, 'jpg', '2k', 'jpg');
    if (!chosen) { console.warn(`     ${asset.id}: no usable hdri`); continue; }
    const file = `${asset.name}.${chosen.ext}`;
    try {
      const kb = await download(chosen.url, join(OUT, file));
      totalKB += kb;
      Object.assign(record, { file, size: chosen.size, kb, ok: true });
      console.log(`[ok] ${asset.id} hdri    ${file} (${kb} KB)`);
    } catch (err) { console.warn(`[fail] ${asset.id}: ${err.message}`); }
  }

  manifest.files = (await readdir(OUT)).filter((f) => f !== 'manifest.json');
  manifest.totalMB = +(totalKB / 1024).toFixed(1);
  await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const ready = Object.entries(manifest.materials).filter(([, m]) => m.ok).map(([n]) => n);
  console.log(`\nready materials: ${ready.join(', ') || 'none -> procedural fallback'}`);
  console.log(`downloaded ${manifest.totalMB} MB into ${OUT}`);
}

main().catch((err) => { console.error('fatal:', err); process.exit(1); });
