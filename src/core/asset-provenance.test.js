import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';

const inventory = JSON.parse(readFileSync(new URL('../../public/models/ASSET_PROVENANCE.json', import.meta.url), 'utf8'));

const family = (id) => {
  const entry = inventory.assets.find((asset) => asset.id === id);
  assert.ok(entry, `missing provenance entry: ${id}`);
  return entry;
};

test('every shipped third-party asset has a release status and evidence', () => {
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.reviewedOn, '2026-11-29');
  for (const asset of inventory.assets.filter((entry) => entry.id !== 'procedural-content')) {
    assert.ok(asset.label, `${asset.id}: label`);
    assert.ok(asset.status, `${asset.id}: status`);
    assert.ok(asset.rightsHolder, `${asset.id}: rights holder`);
    assert.ok(asset.license, `${asset.id}: license`);
    assert.ok(asset.source, `${asset.id}: source`);
    assert.ok(asset.files.length, `${asset.id}: files`);
  }
});

test('all concrete provenance file paths exist in the release tree', () => {
  for (const asset of inventory.assets) {
    for (const file of asset.files) {
      if (file.includes('*')) continue;
      assert.ok(existsSync(new URL(`../../public/${file}`, import.meta.url)), `${asset.id}: missing ${file}`);
    }
  }
});

test('cat attribution preserves author, source, license, and modifications', () => {
  const cat = family('cats');
  assert.equal(cat.status, 'cleared');
  assert.equal(cat.license, 'CC-BY-4.0');
  assert.match(cat.attribution, /Evil_Katz/);
  assert.match(cat.attribution, /Murdered: Soul Suspect/);
  assert.match(cat.attribution, /modif|recolor|normaliz/i);
  assert.ok(cat.licenseUrl);
  assert.ok(cat.files.includes('models/cats/LICENSE-CAT-CC-BY.txt'));
});

test('Ferrari remains blocked until redistribution rights are established', () => {
  const car = family('ferrari');
  assert.equal(car.status, 'blocked');
  assert.match(car.reason, /disabled|停用|license|授权/i);
  assert.equal(inventory.publicationBlockers.includes('ferrari'), true);
});

test('Mixamo is restricted to integration in the finished game', () => {
  const clips = family('mixamo-xbot');
  assert.equal(clips.status, 'conditional');
  assert.match(clips.conditions.join(' '), /raw|原始|standalone|单独/i);
  assert.match(clips.conditions.join(' '), /game|游戏/i);
});

test('user-supplied packaging artwork is not represented as independently cleared', () => {
  const art = family('packaging-artwork');
  assert.equal(art.status, 'conditional');
  assert.match(art.conditions.join(' '), /rights|授权|owner|permission|权利人/i);
  assert.deepEqual(art.files, [
    'assets/ref-bag1.webp',
    'assets/ref-cup1.jpg',
    'assets/ref-pack1.jpg',
    'assets/chips-chili-bbq.webp',
    'assets/chips-green-blue.webp',
    'assets/chips-print-base.webp',
    'assets/chips-purple-cheddar.webp',
  ]);
});
