import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatBehavior } from './cat-behavior.js';

const anchors = {
  center: { x: 34, y: 0.15, z: -12 },
  bed: { x: 39.9, y: 0.15, z: -6.2 },
  tree: { x: 40.3, y: 0.15, z: -16.75 },
  feeding: { x: 38.5, y: 0.15, z: -15.6 },
};

test('four cafe cats start in different states and on different timers', () => {
  const cats = [19, 30, 41, 52].map((seed) => createCatBehavior({ anchors, seed }));
  assert.equal(new Set(cats.map((cat) => cat.state)).size, 4);
  assert.equal(new Set(cats.map((cat) => cat.timer.toFixed(2))).size, 4);
});

test('unattended cats cycle through stretching and alert poses as well as idle actions', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 8; seed++) {
    const cat = createCatBehavior({ anchors, seed });
    for (let i = 0; i < 60 * 60; i++) {
      cat.update(1 / 60, { x: 20, z: -12 });
      seen.add(cat.state);
    }
  }
  assert.ok(seen.has('stretch'), 'cats never stretch');
  assert.ok(seen.has('alert'), 'cats never become alert');
  assert.ok(seen.has('groom'));
  assert.ok(seen.has('sit'));
  assert.equal(seen.has('sleep'), false, 'cats must not enter the removed side-lying sleep state');
});

test('a cafe cat wanders near its own showcase spot instead of joining the other cats', () => {
  const home = { x: 30.2, y: 0.15, z: -13.0 };
  const cat = createCatBehavior({ anchors, home, wanderRadius: 1.25, seed: 7 });
  cat.position.x = home.x;
  cat.position.z = home.z;
  let farthest = 0;
  for (let i = 0; i < 60 * 120; i++) {
    cat.update(1 / 60, { x: 20, z: -12 });
    farthest = Math.max(farthest, Math.hypot(cat.position.x - home.x, cat.position.z - home.z));
  }
  assert.ok(farthest <= 1.8, `cat wandered ${farthest.toFixed(2)}m from its showcase spot`);
});

test('cat needs diverge over time so the group does not synchronize into one action', () => {
  const cats = [19, 30, 41, 52].map((seed) => createCatBehavior({ anchors, seed }));
  let divergentSnapshots = 0;
  for (let i = 0; i < 60 * 180; i++) {
    for (const cat of cats) cat.update(1 / 60, { x: 20, z: -12 });
    if (i % 60 === 0 && new Set(cats.map((cat) => cat.state)).size > 1) divergentSnapshots++;
  }
  assert.ok(divergentSnapshots > 30, `cats stayed synchronized; divergent snapshots=${divergentSnapshots}`);
});

test('every chosen walk target for a showcase cat stays inside its home range', () => {
  const home = { x: 30.2, y: 0.15, z: -13.0 };
  const cat = createCatBehavior({ anchors, home, wanderRadius: 1.25, seed: 7 });
  cat.position.x = home.x;
  cat.position.z = home.z;
  cat.hunger = 0.4;
  cat.energy = 0.9;
  let walks = 0;
  for (let i = 0; i < 200; i++) {
    cat.state = 'walk';
    cat.target = null;
    cat.timer = 0;
    cat.update(1 / 60, { x: 20, z: -12 });
    if (cat.state === 'walk') {
      walks++;
      assert.ok(Math.abs(cat.target.x - home.x) <= 1.25 && Math.abs(cat.target.z - home.z) <= 1.25);
    }
  }
  assert.ok(walks > 10);
});

test('showcase cats roam to varied points across a bounded square territory', () => {
  const home = { x: 33.8, y: 0.15, z: -11.2 };
  const radius = 1.6;
  const cat = createCatBehavior({ anchors, home, wanderRadius: radius, seed: 7 });
  const targets = [];
  cat.hunger = 0;
  cat.energy = 1;
  for (let i = 0; i < 600; i++) {
    cat.state = 'walk';
    cat.target = null;
    cat.timer = 0;
    cat.update(1 / 60, { x: 20, z: -12 });
    if (cat.target) targets.push({ ...cat.target });
  }
  assert.ok(new Set(targets.map((target) => `${target.x.toFixed(2)},${target.z.toFixed(2)}`)).size >= 8);
  assert.ok(targets.every((target) => Math.abs(target.x - home.x) <= radius
    && Math.abs(target.z - home.z) <= radius));
  assert.ok(targets.some((target) => Math.abs(target.x - home.x) > radius * 0.8
    && Math.abs(target.z - home.z) > radius * 0.8), 'cat never uses the outer corners of its territory');
});

test('each cat walks at its own randomized pace', () => {
  const speeds = new Set();
  for (let seed = 1; seed <= 12; seed++) {
    const cat = createCatBehavior({ anchors, home: { x: 34, y: 0.15, z: -12 }, seed });
    cat.state = 'walk';
    cat.target = { x: 39, y: 0.15, z: -12 };
    cat.timer = 60;
    cat.update(1 / 60, { x: 20, z: -12 });
    speeds.add(cat.speed.toFixed(3));
  }
  assert.ok(speeds.size >= 5, `cat walk speeds did not vary enough: ${[...speeds].join(', ')}`);
});

test('hungry cats still wander instead of eating forever', () => {
  const cat = createCatBehavior({ anchors, home: { x: 34, y: 0.15, z: -12 }, seed: 19 });
  cat.hunger = 0.9;
  cat.energy = 1;
  const states = new Set();
  for (let i = 0; i < 300; i++) {
    cat.state = 'idle';
    cat.timer = 0;
    cat.update(1 / 60, { x: 20, z: -12 });
    states.add(cat.state);
  }
  assert.ok(states.has('eat'));
  assert.ok(states.has('walk'), 'high hunger must not trap the cat in an endless eating state');
});

test('an unattended cat cycles through natural idle behaviors', () => {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 4 });
  const seen = new Set();
  for (let i = 0; i < 60 * 30; i++) {
    cat.update(1 / 60, { x: 20, z: -12 });
    seen.add(cat.state);
  }
  assert.ok(seen.has('idle'));
  assert.ok(seen.has('groom') || seen.has('sit'));
  assert.ok(cat.energy >= 0 && cat.energy <= 1);
  assert.ok(cat.hunger >= 0 && cat.hunger <= 1);
});

test('walking moves the cat to its anchor without crossing furniture', () => {
  const cat = createCatBehavior({
    anchors,
    blockers: [{ x0: 36.5, x1: 37.5, z0: -12.5, z1: -11.5 }],
    seed: 8,
  });
  cat.requestInteraction('play', { x: 34, z: -12 });
  cat.update(0.1, { x: 34, z: -12 });
  cat.interaction = null;
  cat.state = 'walk';
  cat.target = { ...anchors.bed };
  cat.timer = 60;
  for (let i = 0; i < 60 * 30; i++) {
    cat.update(1 / 60, { x: 20, z: -12 });
    if (Math.hypot(cat.position.x - anchors.bed.x, cat.position.z - anchors.bed.z) < 0.3) break;
  }
  const blocker = { x0: 36.5, x1: 37.5, z0: -12.5, z1: -11.5 };
  const inside = cat.position.x > blocker.x0 - 0.12 && cat.position.x < blocker.x1 + 0.12
    && cat.position.z > blocker.z0 - 0.12 && cat.position.z < blocker.z1 + 0.12;
  assert.equal(inside, false, `cat walked through furniture at ${JSON.stringify(cat.position)}`);
  assert.ok(Math.hypot(cat.position.x - anchors.bed.x, cat.position.z - anchors.bed.z) < 0.8);
});

test('walk headings follow the model local +X forward axis', () => {
  for (const [target, expected] of [
    [{ x: 1, z: 0 }, 0],
    [{ x: 0, z: 1 }, -Math.PI / 2],
  ]) {
    const cat = createCatBehavior({ anchors, blockers: [], seed: 8 });
    cat.state = 'walk';
    cat.target = { ...anchors.center, x: anchors.center.x + target.x, z: anchors.center.z + target.z };
    cat.timer = 60;
    cat.update(1 / 60, { x: 20, z: -12 });
    const error = Math.abs(Math.atan2(Math.sin(cat.heading - expected), Math.cos(cat.heading - expected)));
    assert.ok(error < 1e-6, `heading ${cat.heading} does not face +X-model toward ${JSON.stringify(target)}`);
  }
});

test('low-energy cats sit instead of entering the removed side-lying sleep state', () => {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 1 });
  cat.energy = 0.1;
  cat.state = 'idle';
  cat.timer = 0;
  cat.update(1 / 60, { x: 20, z: -12 });
  assert.equal(cat.state, 'sit');
});

test('pet feed and play interactions have duration feedback and cooldown', () => {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 2 });
  const player = { x: 34, z: -12 };
  assert.equal(cat.requestInteraction('pet', player), true);
  assert.equal(cat.state, 'pet');
  assert.equal(cat.requestInteraction('feed', player), false);
  for (let i = 0; i < 60 * 4; i++) cat.update(1 / 60, player);
  assert.equal(cat.state, 'idle');
  assert.ok(cat.affection > 0.2);
  assert.ok(cat.cooldown > 0);

  cat.cooldown = 0;
  const hunger = cat.hunger;
  assert.equal(cat.requestInteraction('feed', player), true);
  for (let i = 0; i < 60 * 5; i++) cat.update(1 / 60, player);
  assert.ok(cat.hunger < hunger);

  cat.cooldown = 0;
  assert.equal(cat.requestInteraction('play', player), true);
  assert.equal(cat.state, 'play');
});

test('interactions require the player to be close and cannot be spammed', () => {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 1 });
  assert.equal(cat.requestInteraction('pet', { x: 20, z: -12 }), false);
  assert.equal(cat.requestInteraction('pet', { x: 34, z: -12 }), true);
  assert.equal(cat.requestInteraction('pet', { x: 34, z: -12 }), false);
});

test('cancelling an interaction returns the cat to idle with a short cooldown', () => {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 1 });
  cat.requestInteraction('play', { x: 34, z: -12 });
  cat.cancelInteraction();
  assert.equal(cat.state, 'idle');
  assert.equal(cat.interaction, null);
  assert.ok(cat.cooldown > 0 && cat.cooldown < 2);
});
