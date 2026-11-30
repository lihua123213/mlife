import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AnimationClip, AnimationMixer, Group, Object3D, QuaternionKeyframeTrack, VectorKeyframeTrack,
} from 'three';
import { createSnackClipSet, createSnackPlayback, makeLowerBodyClip } from './snack-clips.js';
import { SNACK_DURATIONS } from './snack-pose.js';

// The arms are no longer authored here — snack-pose.js owns them and writes
// straight onto her own normalized bones. What is left is the gait that carries
// under the snack performance, and the clock that tells the pose layer where in
// the performance it is.
function bone(parent, name) {
  const node = new Object3D();
  node.name = name;
  parent.add(node);
  return node;
}

function rig() {
  const root = new Group();
  const hips = bone(root, 'mixamorigHips');
  const spine = bone(hips, 'mixamorigSpine2');
  bone(spine, 'mixamorigLeftArm');
  bone(hips, 'mixamorigLeftUpLeg');
  root.updateMatrixWorld(true);
  return root;
}

function originalClip(name) {
  return new AnimationClip(name, 1.2, [
    new QuaternionKeyframeTrack('mixamorigLeftArm.quaternion', [0, 1.2], [0, 0, 0, 1, 0, 0, 0, 1]),
    new QuaternionKeyframeTrack('mixamorigLeftUpLeg.quaternion', [0, 1.2], [0, 0, 0, 1, 0, 0, 0, 1]),
    new VectorKeyframeTrack('mixamorigHips.position', [0, 1.2], [0, 1, 0, 0, 1.05, 0]),
  ]);
}

const UPPER_BODY = /(?:Spine|Neck|Head|Shoulder|Arm|ForeArm|Hand)\./;

test('the snack clip set carries nothing but the lower body of each gait', () => {
  const originals = ['Idle', 'Walk', 'Run'].map(originalClip);
  const clips = createSnackClipSet(originals);
  assert.deepEqual(Object.keys(clips).sort(), ['idleLower', 'runLower', 'walkLower']);
  for (const [name, clip] of Object.entries(clips)) {
    assert.ok(clip.tracks.length, `${name} must keep the gait tracks`);
    assert.ok(clip.tracks.every(track => !UPPER_BODY.test(track.name)),
      `${name} must not reach above the waist, where the pose layer works`);
  }
  assert.equal(originals[1].tracks.length, 3, 'filtering must not mutate the authored clip');
  const lower = makeLowerBodyClip(originals[1]);
  assert.equal(lower.duration, originals[1].duration);
  assert.deepEqual(lower.tracks.map(track => track.name).sort(),
    ['mixamorigHips.position', 'mixamorigLeftUpLeg.quaternion']);
});

function setup() {
  const root = rig();
  const originals = ['Idle', 'Walk', 'Run'].map(originalClip);
  const mixer = new AnimationMixer(root);
  const base = Object.fromEntries(originals.map(clip => [clip.name.toLowerCase(), mixer.clipAction(clip)]));
  const playback = createSnackPlayback(mixer, {
    base, clips: createSnackClipSet(originals), walkSpeed: 1.55, runSpeed: 3.6,
  });
  return { mixer, base, playback };
}

test('eating keeps the walking lower body running and mutes the whole-body clips', () => {
  const { base, playback } = setup();
  playback.setMode('eat');
  playback.update(1, 1.55);
  assert.equal(playback.mode, 'eat');
  assert.equal(base.idle.getEffectiveWeight(), 0);
  assert.equal(base.walk.getEffectiveWeight(), 0);
  assert.equal(base.run.getEffectiveWeight(), 0);
  assert.ok(playback.actions.walkLower.getEffectiveWeight() > 0.99);
  assert.ok(Math.abs(playback.actions.walkLower.getEffectiveTimeScale() - 1) < 1e-6);
  assert.ok(playback.weight > 0.99, 'the pose layer must be fully blended in at walking speed');

  playback.update(0.2, 0);
  assert.ok(playback.actions.idleLower.getEffectiveWeight() > 0.99,
    'standing while eating still needs the idle hips');
  assert.equal(playback.actions.walkLower.getEffectiveWeight(), 0);

  playback.setMode(null);
  playback.update(1, 0);
  assert.ok(base.idle.getEffectiveWeight() > 0.99, 'leaving the snack restores the normal gait');
  assert.equal(playback.actions.eat, undefined, 'no eating clip is played any more');
  assert.ok(playback.weight < 0.02, 'the pose layer must blend back out');
});

test('the mode clock runs the eating cycle round and round', () => {
  const { playback } = setup();
  playback.setMode('eat');
  playback.update(1 / 60, 1.55);
  const frames = Math.round(SNACK_DURATIONS.eat * 60);
  for (let i = 0; i < frames / 2; i++) playback.update(1 / 60, 1.55);
  assert.ok(Math.abs(playback.phase - 0.5) < 0.02, `half a cycle reads ${playback.phase.toFixed(3)}`);
  for (let i = 0; i < frames / 2 + frames * 0.75; i++) playback.update(1 / 60, 1.55);
  assert.ok(playback.phase > 0.7 && playback.phase < 0.8,
    `the cycle must wrap rather than stop, reads ${playback.phase.toFixed(3)}`);
});

test('opening is a one-shot that holds its finished pose until eating begins', () => {
  const { playback } = setup();
  playback.setMode('open');
  for (let i = 0; i < Math.ceil(SNACK_DURATIONS.open * 60) + 30; i++) playback.update(1 / 60, 0);
  assert.equal(playback.phase, 1, 'the bag stays open at the end of the one-shot');
  playback.setMode('eat');
  assert.equal(playback.phase, 0, 'each mode starts its own performance from the top');
  playback.setMode('hold');
  assert.equal(playback.phase, 0);
});
