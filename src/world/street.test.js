import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { SITE } from '../site.js';

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith('/src/core/assets.js')) return result;
    const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString();
    return { ...result, source: source.replace('import.meta.env.BASE_URL', "'/'") };
  },
});
const { baseBoundaryRails } = await import('./street.js');

test('base map rails enclose the outer bounds while leaving the tunnel corridor open', () => {
  const rails = baseBoundaryRails();
  assert.equal(rails.length, 5);
  assert.ok(rails.every((rail) => rail.y1 >= 1));
  const tunnelCenter = { x: SITE.bounds.x1, z: SITE.tunnel.z };
  const blocked = rails.some((rail) => (
    tunnelCenter.x > rail.x0 && tunnelCenter.x < rail.x1
    && tunnelCenter.z > rail.z0 && tunnelCenter.z < rail.z1
  ));
  assert.equal(blocked, false, 'the tunnel corridor must not be railed off');
  assert.ok(rails.some((rail) => rail.tag === 'baseBoundaryEastNorth'));
  assert.ok(rails.some((rail) => rail.tag === 'baseBoundaryEastSouth'));
});
