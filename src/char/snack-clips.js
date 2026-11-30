import { AnimationClip } from 'three';
import { SNACK_DURATIONS } from './snack-pose.js';

const LOWER_BODY = /(?:Hips|LeftUpLeg|RightUpLeg|LeftLeg|RightLeg|LeftFoot|RightFoot|LeftToeBase)$/;
const LOWER_CLIPS = ['idleLower', 'walkLower', 'runLower'];

export function makeLowerBodyClip(clip) {
  return new AnimationClip(`${clip.name}_Lower`, clip.duration, clip.tracks
    .filter(track => LOWER_BODY.test(track.name.split('.')[0]))
    .map(track => track.clone()));
}

// Her own gait carries the legs while she eats. The arms are not here at all:
// they are commanded in her body frame by snack-pose.js, and an authored clip on
// the source skeleton would fight it bone for bone.
export function createSnackClipSet(originals) {
  const find = name => originals.find(item => item.name.toLowerCase() === name);
  const idle = find('idle'), walk = find('walk'), run = find('run');
  return {
    idleLower: idle && makeLowerBodyClip(idle),
    walkLower: walk && makeLowerBodyClip(walk),
    runLower: run && makeLowerBodyClip(run),
  };
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function createSnackPlayback(mixer, { base, clips, walkSpeed, runSpeed }) {
  const actions = {};
  for (const name of LOWER_CLIPS) {
    if (!clips[name]) continue;
    const action = mixer.clipAction(clips[name]);
    action.play();
    action.setEffectiveWeight(0);
    actions[name] = action;
  }
  let mode = null;
  let weight = 0;
  let clock = 0;
  return {
    actions,
    get mode() { return mode; },
    get weight() { return weight; },
    // Where the performance is, 0..1, for the pose layer to read its keys from.
    get phase() {
      const duration = SNACK_DURATIONS[mode];
      if (!duration) return 0;
      return mode === 'open'
        ? Math.min(1, clock / duration)
        : (clock % duration) / duration;
    },
    setMode(next) {
      if (next === mode) return;
      mode = next;
      clock = 0;
    },
    update(dt, speed) {
      if (mode) clock += dt;
      weight += ((mode ? 1 : 0) - weight) * Math.min(1, dt * 8);
      const up = smooth(0.04, 0.5, speed);
      const run = smooth(1.9, 2.6, speed);
      base.idle?.setEffectiveWeight((1 - weight) * (1 - up));
      base.walk?.setEffectiveWeight((1 - weight) * up * (1 - run));
      base.run?.setEffectiveWeight((1 - weight) * up * run);
      // The base gait needs the same speed-matched playback as the lower-body
      // snack clips, or the feet skate whenever ground speed differs from the
      // authored clip speed (acceleration, wall slowdown, walk/run blend).
      base.walk?.setEffectiveTimeScale(Math.max(0.15, Math.min(1.6, speed / walkSpeed)));
      base.run?.setEffectiveTimeScale(Math.max(0.4, Math.min(1.5, speed / runSpeed)));
      actions.idleLower?.setEffectiveWeight(weight * (1 - up));
      actions.walkLower?.setEffectiveWeight(weight * up * (1 - run));
      actions.runLower?.setEffectiveWeight(weight * up * run);
      actions.walkLower?.setEffectiveTimeScale(Math.max(0.15, Math.min(1.6, speed / walkSpeed)));
      actions.runLower?.setEffectiveTimeScale(Math.max(0.4, Math.min(1.5, speed / runSpeed)));
    },
  };
}
