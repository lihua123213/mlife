import test from 'node:test';
import assert from 'node:assert/strict';
import { createTunnelTransition } from './tunnel-transition.js';

const FADE = 0.25;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function rig({ x = 60, z = 9.25, vx = 4, driving = true, locked = false, activate } = {}) {
  const calls = [];
  const lockChanges = [];
  const carRide = {
    driving,
    transitionLocked: locked,
    setTransitionLock(on) {
      this.transitionLocked = on;
      lockChanges.push(on);
    },
  };
  const physics = { chassis: { position: { x, z }, velocity: { x: vx } } };
  const runtime = {
    async activate(id) {
      calls.push(id);
      return activate?.(id);
    },
  };
  const attributes = new Map();
  const overlay = {
    style: { opacity: '0' },
    setAttribute(name, value) { attributes.set(name, String(value)); },
  };
  const transition = createTunnelTransition({
    runtime, carRide, physics, overlay, fadeSeconds: FADE,
  });
  return { transition, carRide, physics, runtime, overlay, attributes, calls, lockChanges };
}

async function complete(transition) {
  await transition.update(FADE);
  await transition.update(FADE);
}

test('the overlay blocks pointer input and leaves the accessibility tree only while visible', async () => {
  const { transition, overlay, attributes } = rig();

  assert.equal(overlay.style.opacity, '0');
  assert.equal(overlay.style.pointerEvents, 'none');
  assert.equal(attributes.get('aria-hidden'), 'true');

  await transition.update(FADE / 2);
  assert.equal(Number(overlay.style.opacity), 0.5);
  assert.equal(overlay.style.pointerEvents, 'auto');
  assert.equal(attributes.get('aria-hidden'), 'false');

  await transition.update(FADE / 2);
  assert.equal(transition.state, 'fadeIn');
  assert.equal(overlay.style.opacity, '1');
  assert.equal(overlay.style.pointerEvents, 'auto');
  assert.equal(attributes.get('aria-hidden'), 'false');

  await transition.update(FADE / 2);
  assert.equal(Number(overlay.style.opacity), 0.5);
  assert.equal(overlay.style.pointerEvents, 'auto');
  assert.equal(attributes.get('aria-hidden'), 'false');

  await transition.update(FADE / 2);
  assert.equal(transition.state, 'idle');
  assert.equal(overlay.style.opacity, '0');
  assert.equal(overlay.style.pointerEvents, 'none');
  assert.equal(attributes.get('aria-hidden'), 'true');
});

test('+X enters neon and -X enters base through a locked fade/load/fade sequence', async () => {
  for (const [x, vx, target, direction] of [
    [60, 4, 'neon', '+x'],
    [40, -4, 'base', '-x'],
  ]) {
    const loaded = [];
    const { transition, carRide, overlay, calls, lockChanges } = rig({
      x,
      vx,
      activate(id) {
        loaded.push({ id, state: transition.state, locked: carRide.transitionLocked, opacity: Number(overlay.style.opacity) });
      },
    });
    assert.equal(transition.state, 'idle');
    assert.equal(transition.direction, null);
    assert.equal(transition.transitionCount, 0);

    await transition.update(FADE);
    assert.equal(transition.state, 'fadeIn');
    assert.equal(transition.direction, direction);
    assert.equal(overlay.style.opacity, '1');
    assert.equal(carRide.transitionLocked, true);
    assert.deepEqual(loaded, [{ id: target, state: 'loading', locked: true, opacity: 1 }]);
    assert.deepEqual(calls, [target]);
    assert.deepEqual(lockChanges, [true]);

    await transition.update(FADE);
    assert.equal(transition.state, 'idle');
    assert.equal(transition.direction, null);
    assert.equal(transition.transitionCount, 1);
    assert.equal(overlay.style.opacity, '0');
    assert.equal(carRide.transitionLocked, false);
    assert.deepEqual(lockChanges, [true, false]);
  }
});

test('loading stays locked and concurrent updates cannot start a second transition', async () => {
  const activation = deferred();
  const { transition, carRide, overlay, calls } = rig({ activate: () => activation.promise });
  const updating = transition.update(FADE);
  assert.equal(transition.state, 'loading');
  assert.equal(carRide.transitionLocked, true);
  assert.equal(overlay.style.opacity, '1');

  await transition.update(FADE);
  assert.equal(transition.state, 'loading');
  assert.deepEqual(calls, ['neon']);
  assert.equal(overlay.style.opacity, '1');

  activation.resolve();
  await updating;
  assert.equal(transition.state, 'fadeIn');
  assert.equal(carRide.transitionLocked, true);
  await transition.update(FADE);
  assert.equal(transition.state, 'idle');
  assert.equal(carRide.transitionLocked, false);
  assert.equal(transition.transitionCount, 1);
});

test('walking, an existing lock, wrong-way motion, and positions outside a portal do not trigger', async () => {
  for (const options of [
    { driving: false },
    { locked: true },
    { vx: -4 },
    { x: 57.99 },
    { x: 62.01 },
    { z: 3.5 },
    { z: 15.0 },
    { vx: 0 },
  ]) {
    const { transition, carRide, calls, overlay, lockChanges } = rig(options);
    await transition.update(FADE);
    assert.equal(transition.state, 'idle');
    assert.equal(transition.transitionCount, 0);
    assert.deepEqual(calls, []);
    assert.deepEqual(lockChanges, []);
    assert.equal(overlay.style.opacity, '0');
    assert.equal(carRide.transitionLocked, options.locked ?? false);
  }
});

test('a completed transition applies a two-second cooldown before the same portal can fire again', async () => {
  const { transition, calls } = rig();
  await complete(transition);
  assert.equal(transition.transitionCount, 1);

  await transition.update(1.99);
  assert.deepEqual(calls, ['neon']);
  assert.equal(transition.state, 'idle');
  await transition.update(0.01);
  assert.deepEqual(calls, ['neon']);
  await transition.update(0);
  assert.equal(transition.state, 'fadeOut');
  assert.deepEqual(calls, ['neon']);

  await transition.update(FADE);
  await transition.update(FADE);
  assert.deepEqual(calls, ['neon', 'neon']);
  assert.equal(transition.transitionCount, 2);
});

test('a rejected activation fades back in, unlocks, stays idle, and rethrows the original error', async () => {
  const failure = new Error('map load failed');
  const { transition, carRide, overlay, lockChanges, calls } = rig({
    activate: () => Promise.reject(failure),
  });

  await transition.update(FADE);
  assert.equal(transition.state, 'fadeIn');
  assert.equal(transition.direction, '+x');
  assert.equal(carRide.transitionLocked, true);
  assert.equal(overlay.style.opacity, '1');
  assert.equal(transition.transitionCount, 0);

  await assert.rejects(transition.update(FADE), (error) => error === failure);
  assert.equal(transition.state, 'idle');
  assert.equal(transition.direction, null);
  assert.equal(carRide.transitionLocked, false);
  assert.equal(overlay.style.opacity, '0');
  assert.equal(transition.transitionCount, 0);
  assert.deepEqual(lockChanges, [true, false]);
  await transition.update(FADE);
  assert.deepEqual(calls, ['neon'], 'a failed transition must cool down before retrying');
});
