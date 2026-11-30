import test from 'node:test';
import assert from 'node:assert/strict';
import { DataTexture } from 'three';
import { createLensDropTexture } from './post.js';

test('lens rain has a real droplet mask and refraction vector texture', () => {
  const texture = createLensDropTexture();
  assert.ok(texture instanceof DataTexture);
  assert.equal(texture.image.width, 256);
  assert.equal(texture.image.height, 256);
  const data = texture.image.data;
  let masked = 0;
  let refracted = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 0) masked++;
    if (data[i + 1] !== 128 || data[i + 2] !== 128) refracted++;
  }
  assert.ok(masked > 100 && masked < data.length / 4 / 2);
  assert.ok(refracted > 100);
});
