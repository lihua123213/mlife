// ---------------------------------------------------------------------------
// The person in the scene. vrm-girl.js owns the loader, vrm-girl-animate.js owns
// the body and the gait; this file owns the two facts that are specific to the
// konbini: the material fixes the night lighting needs, and the hand-off with
// walk.js.
//
// The gait is not authored here any more. @drawcall/animate poses a humanoid
// every frame from goals — the feet on their tracks, the pelvis over the
// capsule — and takes the character's proportions off the rig it carries. That
// is why the rig is never scaled: the library measures it once, in its own
// metres, and a scale applied afterwards would put native-metre steps on scaled
// legs. Her standing height is 1.615 m as exported, which is within 5 mm of the
// 1.62 m this site was laid out around, so the scene stays honest as it is.
// ---------------------------------------------------------------------------

import { Box3 } from 'three';
import { loadGirl } from './vrm-girl.js';
import { createClipWalker } from './vrm-clips.js';
import { mountSnackChip, mountSnackProp } from './snack-prop.js';
import { applyCatPose } from './cat-pose.js';
import { applyOutfit } from './outfit.js';
import { attachHairClip } from './hair-clip.js';
import { assetUrl } from '../core/asset-url.js';

export const HEAD_TOP = 1.62;
const TURN_GAIN = 9.0;
// A spot turn at standing is a pirouette, so the pivot is slower than the
// steering she gets under way. The planner also takes real steps to turn, so
// this is a request rather than a snap.
const TURN_MAX = 3.4;

const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export async function createAvatar({ url = assetUrl('models/sample.vrm'), clips = assetUrl('models/Xbot.glb') } = {}) {
  const { vrm } = await loadGirl(url);
  applyOutfit(vrm);
  attachHairClip(vrm);

  const bind = new Box3().setFromObject(vrm.scene);
  const native = bind.max.y - bind.min.y;

  // Her motion is the Xbot clip set now — idle / walk / run, played and copied
  // onto this rig. The body is ours; only the animation is borrowed.
  const walker = await createClipWalker(vrm, { url: clips });
  walker.root.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    // One skinned character: skipping its frustum test costs nothing and saves
    // her from being dropped whenever the bind-pose bounds fall outside the view.
    if (o.isSkinnedMesh) o.frustumCulled = false;
  });
  // The materials that are actually drawn are taken off the meshes, not from
  // vrm.materials. That list is the loader's own record and this asset's outline
  // pass leaves it holding parallel copies: patching it changes nothing on screen,
  // which is how both fixes below were written, shipped, and saw no effect at all.
  const drawn = new Set();
  vrm.scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) drawn.add(m);
  });

  // VRoid exports the front hair carrying its own light — this asset ships an
  // emissive of 0xdb8a3b at full strength — because in a character viewer that
  // stands in for the studio lamp the model was posed under. Out here it makes her
  // head a lamp in its own right, and since the value is above the scene's bloom
  // threshold it haloed instead of lit. Nothing worn by a person should be bright
  // enough to bloom in a rain scene at night; she is lit by the shop or she is not
  // in the shop.
  for (const m of drawn) {
    const e = m.uniforms?.emissive?.value;
    if (e?.isColor && (e.r !== 0 || e.g !== 0 || e.b !== 0)) e.setRGB(0, 0, 0);
  }
  // This scene is exposed for wet asphalt. Its fixtures deliberately run far above
  // what a surface can hold, because that surplus is exactly what makes the pavement
  // mirror and the signage bloom. A person is a mid-grey object dropped into that
  // range: on the linear response the scene gives, she read as a black cutout in the
  // street and as a lamp with a halo at the door, and no single multiplier fixes both
  // because the two ends are decades apart.
  //
  // MToon has no exposure control, so the response goes on her own materials: a
  // per-channel log, in linear space, before postCorrection does the colour-space
  // conversion. A log keeps tone where an exponential shoulder runs out of headroom —
  // the door still reads brighter than the street, it just stops leaving the frame —
  // and it stays under the bloom threshold, so the neon is allowed to glow and she is
  // not. Nothing in the scene is touched; only how her surfaces answer it.
  const ANCHOR = 'gl_FragColor = vec4( col, diffuseColor.a );';
  const CURVE = 'col = log2( 1.0 + col * 8.0 ) / 6.0;';
  const patchable = new Set([...drawn].filter((m) => m.fragmentShader?.includes(ANCHOR)));
  let curved = 0;
  for (const m of patchable) {
    const src = m.fragmentShader;
    if (!src || !src.includes(ANCHOR)) continue;
    // The last copy, not the first. MToon ships a second, identical line inside a
    // DEBUG_LITSHADERATE branch that never compiles, and rim and emission are both
    // folded in after the lighting term — so replacing the first match puts the curve
    // where the compiler throws it away. That is how this patch reported 20 of 20 and
    // changed nothing on screen.
    const at = src.lastIndexOf(ANCHOR);
    m.fragmentShader = `${src.slice(0, at)}${CURVE}\n  ${src.slice(at)}`;
    m.needsUpdate = true;
    curved++;
  }
  if (curved !== patchable.size) console.warn(`[avatar] exposure curve on ${curved} of ${patchable.size} MToon materials`);

  let want = walker.state.heading;
  let live = true;
  let catPose = { mode: null, weight: 0, time: 0 };
  const catBones = Object.fromEntries(walker.bones.map((bone) => [bone.name, bone.n]));

  return {
    root: walker.root,
    vrm,
    bones: walker.bones,
    measured: { native, scale: 1, feet: bind.min.y, headTop: bind.max.y, curved },

    get speed() { return walker.state.speed; },
    get heading() { return walker.state.heading; },
    get moving() { return live && Math.abs(walker.state.speed) > 0.05; },

    // walk.js owns the position: it is what knows about colliders, kerbs, stair
    // ramps and the 30 mm shop floor. The gait is told where that ground point is
    // rather than being asked to move her, so a foot that hits a shelf stops where
    // the body stops.
    place(x, y, z) { walker.place(x, y, z); },
    show(on) { live = !!on; walker.root.visible = live; },
    // Aim her at a plan direction; she turns to it over the following frames.
    faceTo(dx, dz) { if (dx || dz) want = Math.atan2(dx, dz); },
    // ...or be at it now, for a teleport, where a spin across the room is wrong.
    faceNow(dx, dz) {
      if (!dx && !dz) return;
      want = Math.atan2(dx, dz);
      walker.setHeading(want);
      walker.setTurn(0);
    },

    // A hidden pose is a stale pose: drop the carried velocity so she reappears
    // standing rather than mid-step.
    settle() { walker.settle(); },
    setSeated(on) { walker.setSeated(on); },
    setSnack(mode) { walker.setSnack(mode); },
    getSnackWeight() { return walker.getSnackWeight(); },
    setCatPose(mode, weight = 1, time = 0) { catPose = { mode, weight, time }; },
    attachSnack(prop) {
      const hand = walker.bones.find(bone => bone.name === 'leftHand')?.n;
      if (!hand) return false;
      mountSnackProp(prop, hand, walker.root);
      return true;
    },
    attachSnackChip(chip) {
      const hand = walker.bones.find(bone => bone.name === 'rightHand')?.n;
      const fingertip = walker.bones.find(bone => bone.name === 'rightIndexDistal')?.n
        || walker.bones.find(bone => bone.name === 'rightIndexIntermediate')?.n;
      if (!hand || !fingertip) return false;
      mountSnackChip(chip, hand, fingertip, walker.root);
      return true;
    },
    kick() { walker.kick(); },

    updateSeated(dt, pose) {
      if (!live) return;
      walker.setSeated(true, pose);
      walker.update(dt);
    },

    updateEntry(dt, pose) {
      if (!live) return;
      walker.updateEntry(dt, pose);
    },

    // groundSpeed is the metres-per-second the collision solver actually allowed,
    // which is the only number that keeps the soles glued to the floor.
    update(dt, groundSpeed) {
      if (!live) return;
      walker.setSpeed(groundSpeed);
      const err = wrapPi(want - walker.state.heading);
      walker.setTurn(Math.max(-TURN_MAX, Math.min(TURN_MAX, err * TURN_GAIN)));
      walker.update(dt);
      catPose.time += dt;
      applyCatPose(catBones, catPose.mode, catPose.weight, catPose.time);
      vrm.update(0);
    },
  };
}