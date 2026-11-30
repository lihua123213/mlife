import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, MeshStandardMaterial } from 'three';
import { createSnackInteraction } from './snack-interaction.js';

function fixture({ x = 0, z = 0, snacks = [] } = {}) {
  const body = { x, z, y: 0.1, active: true, teleported: false };
  const hand = new Group();
  const chipHand = new Group();
  const modes = [];
  const locks = [];
  const changes = [];
  const anchors = [];
  const materials = {
    film: new MeshStandardMaterial(), snack: new MeshStandardMaterial(), label: new MeshStandardMaterial(),
    skin: new MeshStandardMaterial(), cap: new MeshStandardMaterial(), metal: new MeshStandardMaterial(),
  };
  const store = { userData: {
    snacks,
    materials,
    takeSnack(id) {
      const index = snacks.findIndex(snack => snack.id === id);
      if (index < 0) return false;
      snacks.splice(index, 1);
      return true;
    },
  } };
  const walk = {
    walking: true,
    running: false,
    getBodyState() { return body; },
    setRunLocked(value) { locks.push(value); },
  };
  const avatar = {
    root: new Group(),
    attachSnack(prop) { anchors.push(avatar.snackWeight); hand.add(prop); },
    attachSnackChip(chip) { chipHand.add(chip); },
    setSnack(mode) { modes.push(mode); },
    snackWeight: 1,
    getSnackWeight() { return avatar.snackWeight; },
  };
  const interaction = createSnackInteraction({
    store, walk, avatar: () => avatar,
    onChange() { changes.push({ state: interaction.state, near: interaction.near }); },
  });
  return { interaction, avatar, body, hand, chipHand, modes, locks, changes, anchors, store, materials, snacks, walk };
}

const snack = (id, overrides = {}) => ({
  id, sku: 139, x: 0, y: 1.3, z: 0,
  approachX: 0, approachZ: 1, row: 'front', snack: true,
  ...overrides,
});

function tearDown(t, kit) {
  t.after(() => {
    kit.interaction.dispose();
    for (const material of Object.values(kit.materials)) material.dispose();
  });
}

test('the nearest front snack must be on its outward side and inside the pickup reach', t => {
  const { interaction, body, store, materials } = fixture({ snacks: [
    snack('front', { x: 0, z: 0 }),
    snack('back', { x: 2, z: 0, approachZ: -1 }),
  ] });
  tearDown(t, { interaction, materials });
  body.x = 0; body.z = 0.75;
  interaction.update(1 / 60);
  assert.equal(interaction.near?.id, 'front');

  body.x = 2; body.z = -0.75;
  interaction.update(1 / 60);
  assert.equal(interaction.near?.id, 'back', 'the other shelf face remains reachable');

  body.x = 2; body.z = 0.75;
  interaction.update(1 / 60);
  assert.equal(interaction.near, null, 'standing behind a package is not reaching through the shelf');

  body.x = 0; body.z = 2.2;
  interaction.update(1 / 60);
  assert.equal(interaction.near, null, 'the package is beyond arm reach');

  store.userData.snacks.push(snack('closer', { x: 0.3, z: 0.2 }));
  body.z = 0.75;
  interaction.update(1 / 60);
  assert.equal(interaction.near?.id, 'front', 'ties stay stable instead of flickering between facings');
});

test('first F takes one facing, attaches its package and enters the exact holding prompt state', t => {
  const snacks = [snack('one'), snack('two', { x: 0.4 })];
  const kit = fixture({ snacks });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  assert.equal(kit.interaction.interact(), true);
  assert.equal(kit.interaction.state, 'hold');
  assert.equal(kit.interaction.near, null);
  assert.equal(kit.interaction.prompt, '想吃零食了，要按f哦');
  assert.equal(snacks.length, 1);
  assert.equal(kit.hand.children.length, 1);
  assert.equal(kit.hand.children[0].name, 'held-snack-139');
  assert.equal(kit.hand.children[0].userData.open, false);
  assert.equal(kit.modes.at(-1), 'hold');
  assert.deepEqual(kit.locks, [false]);
});

test('second F opens the package and transitions to eating after the authored opening clip', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.interaction.interact();
  assert.equal(kit.interaction.interact(), true);
  assert.equal(kit.interaction.state, 'open');
  assert.equal(kit.interaction.prop.userData.open, true);
  assert.equal(kit.modes.at(-1), 'open');
  assert.ok(kit.interaction.prop.userData.chip.parent === kit.interaction.prop, 'opening shows the chip at the bag mouth');

  kit.interaction.update(0.05);
  assert.equal(kit.interaction.state, 'open');
  assert.equal(kit.interaction.interact(), false, 'opening owns F until its one-shot clip completes');
  for (let frame = 0; frame < 24; frame++) kit.interaction.update(0.05);
  assert.equal(kit.interaction.state, 'eat');
  assert.equal(kit.modes.at(-1), 'eat');
  assert.ok(kit.interaction.prop.userData.chip.parent === kit.interaction.prop,
    'the chip stays at the bag mouth while the free hand reaches for it');
  assert.deepEqual(kit.locks, [false, true]);

  for (let frame = 0; frame < 8; frame++) kit.interaction.update(0.05);
  assert.ok(kit.interaction.prop.userData.chip.parent === kit.interaction.prop,
    'the reach is not skipped at the start of the eating loop');
  for (let frame = 0; frame < 4; frame++) kit.interaction.update(0.05);
  assert.ok(kit.interaction.prop.userData.chip.parent === kit.chipHand,
    'the chip transfers only after the free hand reaches the bag');

  kit.body.z = 8;
  kit.interaction.update(1 / 60);
  assert.equal(kit.interaction.state, 'eat', 'eating and walking no longer depend on standing beside the shelf');
});

test('the bag stays re-anchored until the hold pose has taken the arm over', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.avatar.snackWeight = 0;
  kit.interaction.interact();
  assert.equal(kit.anchors.length, 1, 'pickup anchors the package to the hand');

  for (const weight of [0.1, 0.3, 0.7, 0.95]) {
    kit.avatar.snackWeight = weight;
    kit.interaction.update(1 / 60);
  }
  // The grip is measured off the palm, so a package anchored while the arm is
  // still swinging in from a strand lands against the forearm instead of the fist.
  assert.deepEqual(kit.anchors, [0, 0.1, 0.3, 0.7, 0.95]);

  kit.avatar.snackWeight = 1;
  kit.interaction.update(1 / 60);
  assert.deepEqual(kit.anchors, [0, 0.1, 0.3, 0.7, 0.95, 1],
    'the last anchor must be taken from the hand once the pose owns it');
  for (let frame = 0; frame < 30; frame++) kit.interaction.update(1 / 60);
  assert.equal(kit.anchors.length, 6, 'once gripped the package stops drifting in the fist');
});

test('opening timing follows the same bounded animation time step at low frame rates', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.interaction.interact();
  kit.interaction.interact();

  for (let frame = 0; frame < 24; frame++) {
    kit.interaction.update(0.1);
    assert.equal(kit.interaction.state, 'open', `frame ${frame + 1} must not finish the opening clip early`);
  }
  kit.interaction.update(0.1);
  assert.equal(kit.interaction.state, 'eat');
});

test('running during holding cancels the snack and releases its animation and movement lock', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.interaction.interact();
  kit.interaction.setRunLocked(true);
  kit.walk.running = true;
  kit.interaction.update(1 / 60);
  assert.equal(kit.interaction.state, null);
  assert.equal(kit.interaction.prop, null);
  assert.equal(kit.hand.children.length, 0);
  assert.equal(kit.chipHand.children.length, 0);
  assert.equal(kit.modes.at(-1), null);
  assert.equal(kit.locks.at(-1), false);
});

test('pressing F while already running cannot consume a facing', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.walk.running = true;
  kit.interaction.update(1 / 60);
  assert.equal(kit.interaction.interact(), false);
  assert.equal(kit.interaction.state, null);
  assert.equal(kit.interaction.prop, null);
  assert.equal(kit.snacks.length, 1);
});

test('eating keeps Shift at walking pace while allowing ordinary movement', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.interaction.interact();
  kit.interaction.interact();
  for (let frame = 0; frame < 26; frame++) kit.interaction.update(0.05);
  assert.equal(kit.interaction.state, 'eat');
  assert.equal(kit.locks.at(-1), true);

  const changes = kit.changes.length;
  kit.body.z += 0.03;
  kit.interaction.update(1 / 60);
  assert.equal(kit.interaction.state, 'eat', 'the run lock leaves ordinary walking available');
  assert.equal(kit.changes.length, changes, 'walking does not spam state callbacks');
});

test('pressing F while eating ends the interaction and releases both hands', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.interaction.interact();
  kit.interaction.interact();
  for (let frame = 0; frame < 40; frame++) kit.interaction.update(0.05);
  assert.equal(kit.interaction.state, 'eat');
  assert.equal(kit.interaction.prompt, '按f结束进食');
  assert.ok(kit.interaction.prop.userData.chip.parent === kit.chipHand);

  assert.equal(kit.interaction.interact(), true);
  assert.equal(kit.interaction.state, null);
  assert.equal(kit.interaction.prop, null);
  assert.equal(kit.interaction.prompt, '');
  assert.equal(kit.hand.children.length, 0);
  assert.equal(kit.chipHand.children.length, 0);
  assert.equal(kit.modes.at(-1), null);
  assert.equal(kit.locks.at(-1), false);
  assert.equal(kit.snacks.length, 0, 'ending does not put the opened package back on the shelf');
});

test('eating ends automatically after three complete feeding cycles', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.interaction.interact();
  kit.interaction.interact();
  for (let frame = 0; frame < 26; frame++) kit.interaction.update(0.05);
  assert.equal(kit.interaction.state, 'eat');

  for (let frame = 0; frame < 143; frame++) kit.interaction.update(0.05);
  assert.equal(kit.interaction.state, 'eat', 'two complete cycles must not end the snack early');
  kit.interaction.update(0.05);
  assert.equal(kit.interaction.state, null);
  assert.equal(kit.interaction.prop, null);
  assert.equal(kit.hand.children.length, 0);
  assert.equal(kit.chipHand.children.length, 0);
  assert.equal(kit.modes.at(-1), null);
  assert.equal(kit.locks.at(-1), false);
});

test('leaving walking mode clears the hand, animation, timer and run lock', t => {
  const kit = fixture({ snacks: [snack('one')] });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.interaction.interact();
  kit.interaction.interact();
  kit.interaction.update(0.8);
  kit.walk.walking = false;
  kit.interaction.update(1 / 60);
  assert.equal(kit.interaction.state, null);
  assert.equal(kit.interaction.prop, null);
  assert.equal(kit.hand.children.length, 0);
  assert.equal(kit.chipHand.children.length, 0);
  assert.equal(kit.modes.at(-1), null);
  assert.equal(kit.locks.at(-1), false);
  kit.interaction.update(5);
  assert.equal(kit.interaction.state, null, 'the opening timer cannot resurrect a cancelled prop');
});

test('unavailable avatar or swing ownership blocks pickup without consuming stock', t => {
  const snacks = [snack('one')];
  const kit = fixture({ snacks });
  tearDown(t, kit);
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60, { blocked: true });
  assert.equal(kit.interaction.near, null);
  assert.equal(kit.interaction.interact(), false);
  assert.equal(snacks.length, 1);
});

test('disposing an interaction removes its prop without touching shared shelf materials', t => {
  const kit = fixture({ snacks: [snack('one')] });
  kit.body.z = 0.75;
  kit.interaction.update(1 / 60);
  kit.interaction.interact();
  const prop = kit.interaction.prop;
  let disposed = 0;
  prop.traverse(object => { if (object.geometry) object.geometry.addEventListener('dispose', () => disposed++); });
  const shared = kit.materials.film;
  const sharedDispose = shared.dispose.bind(shared);
  let sharedDisposals = 0;
  shared.dispose = () => { sharedDisposals++; sharedDispose(); };
  kit.interaction.dispose();
  assert.equal(kit.hand.children.length, 0);
  assert.equal(kit.interaction.prop, null);
  assert.ok(disposed > 0, 'owned package and chip geometry must be released');
  assert.equal(sharedDisposals, 0);
  shared.dispose();
  for (const material of Object.values(kit.materials)) material.dispose();
});
