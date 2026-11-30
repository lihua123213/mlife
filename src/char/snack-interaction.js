import { createSnackProp } from './snack-prop.js';
import { SNACK_DURATIONS } from './snack-pose.js';

const PICKUP_REACH = 0.9;
const OPEN_DURATION = 1.25;
const CHIP_REACH_DURATION = 0.58;
const EAT_DURATION = SNACK_DURATIONS.eat * 3;
// The pose layer owns the arm only once this is blended in; until then the hand
// is still where the gait put it.
const SETTLED_WEIGHT = 0.99;

export function createSnackInteraction({ store, walk, avatar, onChange }) {
  let state = null;
  let near = null;
  let prop = null;
  let openingTime = 0;
  let eatTime = 0;
  let chipTaken = false;
  let anchored = false;
  let takenId = null;
  let blocked = false;
  let disposed = false;

  function notify() {
    onChange?.({ state, near });
  }

  function setState(next) {
    if (state === next) return;
    state = next;
    avatar()?.setSnack(next);
    notify();
  }

  function setLock(value) {
    walk.setRunLocked(value);
  }

  function releaseProp() {
    if (!prop) return;
    const chip = prop.userData.chip;
    prop.removeFromParent();
    chip?.removeFromParent();
    prop.traverse(object => object.geometry?.dispose());
    chip?.geometry?.dispose();
    prop.userData.opening?.traverse(object => {
      if (Array.isArray(object.material)) object.material.forEach(material => material.dispose());
      else object.material?.dispose();
    });
    prop.userData.chip?.material?.dispose();
    prop = null;
  }

  function cancel() {
    if (!state && !prop) return;
    // A snack taken but never opened was removed from both the shelf geometry
    // and the inventory. Put it back, or running away while holding a bag
    // deleted it from the shop permanently. Reaching 'eat' means it is consumed.
    if (takenId && state !== 'eat') store.userData.restoreSnack?.(takenId);
    takenId = null;
    openingTime = 0;
    eatTime = 0;
    chipTaken = false;
    anchored = false;
    setState(null);
    releaseProp();
    setLock(false);
    notify();
  }

  function findNear() {
    if (!walk.walking || !avatar()) return null;
    const body = walk.getBodyState();
    if (!body.active) return null;
    let best = null;
    let bestDistance = PICKUP_REACH;
    for (const snack of store.userData.snacks || []) {
      if (!snack.snack || snack.row !== 'front') continue;
      const offsetX = body.x - snack.x;
      const offsetZ = body.z - snack.z;
      if (offsetX * snack.approachX + offsetZ * snack.approachZ < 0.18) continue;
      const distance = Math.hypot(body.x - snack.x - snack.approachX * 0.55,
        body.z - snack.z - snack.approachZ * 0.55);
      if (distance > bestDistance || (distance === bestDistance && (!best || snack.id < best.id))) continue;
      best = snack;
      bestDistance = distance;
    }
    return best;
  }

  function update(dt, options = {}) {
    if (disposed) return;
    blocked = !!options.blocked;
    if (!walk.walking || blocked) {
      near = null;
      cancel();
      return;
    }
    if ((state === 'hold' || state === 'open') && walk.running) {
      cancel();
      return;
    }
    if (prop && !anchored) {
      // Anchor last at the settled hand: the grip is measured off the palm, so a
      // package frozen mid-swing keeps whatever tilt the strand left it with.
      avatar().attachSnack(prop);
      if (avatar().getSnackWeight() >= SETTLED_WEIGHT) anchored = true;
    }
    if (state === 'open') {
      openingTime += Math.min(dt, 1 / 20);
      if (openingTime >= OPEN_DURATION) {
        openingTime = 0;
        eatTime = 0;
        setState('eat');
        setLock(true);
      }
    } else if (state === 'eat') {
      eatTime += Math.min(dt, 1 / 20);
      if (eatTime >= EAT_DURATION) {
        cancel();
        return;
      }
      if (!chipTaken && eatTime >= CHIP_REACH_DURATION && avatar().attachSnackChip(prop.userData.chip)) {
        chipTaken = true;
      }
    }
    if (state) {
      near = null;
      return;
    }
    const next = findNear();
    if (next?.id !== near?.id) {
      near = next;
      notify();
    }
  }

  function interact() {
    if (disposed || blocked || !walk.walking || walk.running) return false;
    if (state === 'hold') {
      prop.setOpen(true);
      openingTime = 0;
      eatTime = 0;
      setState('open');
      return true;
    }
    if (state === 'eat') {
      cancel();
      return true;
    }
    if (state) return false;
    near = findNear();
    if (!near) return false;
    const snack = near;
    if (!store.userData.takeSnack(snack.id)) return false;
    takenId = snack.id;
    const mats = store.userData.materials;
    prop = createSnackProp(snack.sku, {
      film: mats.chipFilm, snack: mats.snackFilm, label: mats.skuLabel,
      skin: mats.skuSkin, cap: mats.skuCap, metal: mats.skuMetal, refFilm: mats.refFilm,
    });
    anchored = false;
    avatar().attachSnack(prop);
    near = null;
    setState('hold');
    setLock(false);
    notify();
    return true;
  }

  return {
    get state() { return state; },
    get near() { return near; },
    get prop() { return prop; },
    get prompt() {
      if (state === 'eat') return '按f结束进食';
      return state === 'hold' || state === 'open' ? '想吃零食了，要按f哦' : '';
    },
    get disposed() { return disposed; },
    update,
    interact,
    cancel,
    setRunLocked: setLock,
    dispose() {
      if (disposed) return;
      cancel();
      near = null;
      disposed = true;
      notify();
    },
  };
}
