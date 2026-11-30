import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatBehavior } from './cat-behavior.js';
import { createCatInteraction } from './cat-interaction.js';

const anchors = {
  center: { x: 34, y: 0.15, z: -12 },
  bed: { x: 39.9, y: 0.15, z: -6.2 },
  feeding: { x: 38.5, y: 0.15, z: -15.6 },
};

function setup() {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 3 });
  const interaction = createCatInteraction({ cat });
  return { cat, interaction };
}

test('the interaction manager selects the nearest of multiple cats', () => {
  const first = createCatBehavior({ anchors, seed: 1 });
  const second = createCatBehavior({ anchors, seed: 2 });
  first.position.x = 30;
  first.position.z = -12;
  second.position.x = 34;
  second.position.z = -12;
  const interaction = createCatInteraction({ cats: [first, second] });
  interaction.update(0.1, { x: 33.5, z: -12 });
  assert.equal(interaction.near, true);
  assert.equal(interaction.handleKey('f'), true);
  assert.equal(interaction.handleKey('1'), true);
  assert.equal(first.interaction, null);
  assert.equal(second.interaction, 'pet');
});

test('losing interaction eligibility cancels the active cat and avatar pose', () => {
  const cat = createCatBehavior({ anchors, seed: 3 });
  let allowed = true;
  const poses = [];
  const interaction = createCatInteraction({
    cats: [cat],
    avatar: { setCatPose(mode, weight) { poses.push({ mode, weight }); } },
    canInteract: () => allowed,
  });
  interaction.update(0.1, { x: 34, z: -12 });
  assert.equal(interaction.choose('pet'), true);
  allowed = false;
  interaction.update(0.1, { x: 34, z: -12 });
  assert.equal(interaction.active, null);
  assert.equal(cat.interaction, null);
  assert.equal(cat.state, 'idle');
  assert.deepEqual(poses.at(-1), { mode: null, weight: 0 });
});

test('the cat interaction menu opens only nearby and routes number keys', () => {
  const { cat, interaction } = setup();
  interaction.update(0.1, { x: 20, z: -12 });
  assert.equal(interaction.near, false);
  assert.equal(interaction.handleKey('f'), false);

  interaction.update(0.1, { x: 34, z: -12 });
  assert.equal(interaction.near, true);
  assert.equal(interaction.handleKey('f'), true);
  assert.equal(interaction.menuOpen, true);
  assert.match(interaction.prompt, /抚摸/);
  assert.match(interaction.prompt, /喂食/);
  assert.match(interaction.prompt, /逗猫/);
  assert.equal(interaction.handleKey('1'), true);
  assert.equal(cat.state, 'pet');
  assert.equal(interaction.active, 'pet');
  assert.equal(interaction.menuOpen, false);
});

test('feed and play interactions run to completion and clear the active state', () => {
  const { cat, interaction } = setup();
  interaction.update(0.1, { x: 34, z: -12 });
  assert.equal(interaction.choose('feed'), true);
  assert.equal(cat.state, 'eat');
  for (let i = 0; i < 60 * 5; i++) {
    cat.update(1 / 60, { x: 34, z: -12 });
    interaction.update(1 / 60, { x: 34, z: -12 });
  }
  assert.equal(interaction.active, null);
  assert.equal(cat.hunger < 0.38, true);

  cat.cooldown = 0;
  assert.equal(interaction.choose('play'), true);
  assert.equal(cat.state, 'play');
  for (let i = 0; i < 60 * 7; i++) {
    cat.update(1 / 60, { x: 34, z: -12 });
    interaction.update(1 / 60, { x: 34, z: -12 });
  }
  assert.equal(interaction.active, null);
});

test('a player outside the interaction room cannot open the menu or choose through glass', () => {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 3 });
  const interaction = createCatInteraction({
    cat,
    canInteract: (player) => !!player?.inside,
  });
  interaction.update(0.1, { x: 34, z: -12, inside: false });
  assert.equal(interaction.near, false);
  assert.equal(interaction.handleKey('f'), false);
  assert.equal(interaction.choose('pet'), false);

  interaction.update(0.1, { x: 34, z: -12, inside: true });
  assert.equal(interaction.near, true);
  assert.equal(interaction.choose('pet'), true);
});

test('a successful cat choice notifies the interaction arbiter once', () => {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 3 });
  let starts = 0;
  const interaction = createCatInteraction({ cat, onStart: () => { starts++; } });
  interaction.update(0.1, { x: 20, z: -12 });
  assert.equal(interaction.choose('pet'), false);
  assert.equal(starts, 0);
  interaction.update(0.1, { x: 34, z: -12 });
  assert.equal(interaction.choose('pet'), true);
  assert.equal(starts, 1);
  assert.equal(interaction.choose('feed'), false, 'an active pet interaction still blocks feeding');
  assert.equal(starts, 1);
});

test('active interaction consumes F and failed menu choices cannot fall through to hotkeys', () => {
  const cat = createCatBehavior({ anchors, blockers: [], seed: 3 });
  const interaction = createCatInteraction({ cat });
  interaction.update(0.1, { x: 34, z: -12 });
  interaction.choose('pet');
  assert.equal(interaction.handleKey('f'), true);
  assert.equal(interaction.menuOpen, false);
  assert.equal(interaction.active, 'pet');

  interaction.cancel();
  cat.cooldown = 999;
  interaction.update(0.1, { x: 34, z: -12 });
  interaction.handleKey('f');
  assert.equal(interaction.menuOpen, true);
  assert.equal(interaction.handleKey('1'), true, 'a failed choice must still consume the number key');
  assert.equal(interaction.active, null);
});

test('escape closes the menu or cancels an active interaction', () => {
  const { cat, interaction } = setup();
  interaction.update(0.1, { x: 34, z: -12 });
  interaction.handleKey('f');
  assert.equal(interaction.handleKey('Escape'), true);
  assert.equal(interaction.menuOpen, false);

  interaction.choose('pet');
  assert.equal(interaction.handleKey('Escape'), true);
  assert.equal(interaction.active, null);
  assert.equal(cat.state, 'idle');
});

test('interaction choice respects behavior range and cooldown', () => {
  const { cat, interaction } = setup();
  interaction.update(0.1, { x: 20, z: -12 });
  assert.equal(interaction.choose('pet'), false);
  interaction.update(0.1, { x: 34, z: -12 });
  assert.equal(interaction.choose('pet'), true);
  assert.equal(interaction.choose('feed'), false);
});
