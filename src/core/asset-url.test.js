import test from 'node:test';
import assert from 'node:assert/strict';
import { assetUrl } from './asset-url.js';
import { loadImageSet } from './image-fallback.js';

test('asset URLs respect relative and subpath deployment bases', () => {
  assert.equal(assetUrl('models/sample.vrm', './'), './models/sample.vrm');
  assert.equal(assetUrl('/models/ferrari.glb', './release/'), './release/models/ferrari.glb');
  assert.equal(assetUrl('assets/chips.png', '/games/konbini/'), '/games/konbini/assets/chips.png');
  assert.equal(assetUrl('models/draco/gltf/', '/'), '/models/draco/gltf/');
});

test('optional image sets keep fulfilled assets and substitute only failed files', async () => {
  const good = { width: 32, height: 32 };
  const fallback = { width: 16, height: 16 };
  const loader = {
    async loadAsync(url) {
      if (url.endsWith('missing.png')) throw new Error('not found');
      return good;
    },
  };
  const result = await loadImageSet(loader, ['good.png', 'missing.png'], () => fallback);
  assert.deepEqual(result, [good, fallback]);
});
