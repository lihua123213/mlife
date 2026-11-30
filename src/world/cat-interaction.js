import {
  ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, Vector3,
} from 'three';

const DURATIONS = { pet: 3.2, feed: 4.6, play: 6.0 };
const handPosition = new Vector3();
const TREAT_GEOMETRY = new SphereGeometry(0.035, 10, 8);
const TREAT_MATERIAL = new MeshStandardMaterial({ color: 0x9b5d31, roughness: 0.8 });
const WAND_STICK_GEOMETRY = new CylinderGeometry(0.006, 0.008, 0.48, 8);
const WAND_STICK_MATERIAL = new MeshStandardMaterial({ color: 0x6b432b, roughness: 0.7 });
const WAND_FEATHER_GEOMETRY = new ConeGeometry(0.045, 0.16, 8);
const WAND_FEATHER_MATERIAL = new MeshStandardMaterial({ color: 0xe08a45, roughness: 0.9 });

function makeTreat() {
  const group = new Group();
  const mesh = new Mesh(TREAT_GEOMETRY, TREAT_MATERIAL);
  mesh.scale.set(1, 0.65, 1.35);
  group.add(mesh);
  return group;
}

function makeWand() {
  const group = new Group();
  const stick = new Mesh(WAND_STICK_GEOMETRY, WAND_STICK_MATERIAL);
  stick.rotation.z = Math.PI / 2;
  group.add(stick);
  const feather = new Mesh(WAND_FEATHER_GEOMETRY, WAND_FEATHER_MATERIAL);
  feather.rotation.z = -Math.PI / 2;
  feather.position.x = 0.3;
  group.add(feather);
  return group;
}

export function createCatInteraction({
  cat, cats, avatar = null, scene = null, canInteract = () => true, onStart = () => {},
}) {
  const candidates = (Array.isArray(cats) && cats.length ? cats : cat ? [cat] : []).filter(Boolean);
  let nearCat = null;
  let activeCat = null;
  let menuOpen = false;
  let active = null;
  let timer = 0;
  let elapsed = 0;
  let player = null;
  let prop = null;
  let floorTreat = null;

  function positionOf(target) {
    return target?.position || target?.behavior?.position || null;
  }

  function distanceTo(target) {
    const position = positionOf(target);
    return position && player ? Math.hypot(position.x - player.x, position.z - player.z) : Infinity;
  }

  // Keep in step with cat-behavior.js requestInteraction(), which rejects past
  // 1.8 m. A wider prompt radius showed "F 与猫互动" where every menu choice
  // silently failed.
  function nearest(maxDistance = 1.8) {
    if (!player || !canInteract(player)) return null;
    let best = null;
    let bestDistance = maxDistance;
    for (const candidate of candidates) {
      const distance = distanceTo(candidate);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    return best;
  }

  function clearProp() {
    if (prop && scene) scene.remove(prop);
    if (floorTreat && scene) scene.remove(floorTreat);
    prop = null;
    floorTreat = null;
  }

  function showProp(type) {
    clearProp();
    if (!scene) return;
    if (type === 'feed') {
      prop = makeTreat();
      floorTreat = makeTreat();
      floorTreat.visible = false;
      scene.add(prop, floorTreat);
    }
    if (type === 'play') {
      prop = makeWand();
      scene.add(prop);
    }
  }

  function finish() {
    active = null;
    activeCat = null;
    timer = 0;
    clearProp();
    avatar?.setCatPose(null, 0, 0);
  }

  function cancel() {
    if (activeCat) activeCat.cancelInteraction?.();
    finish();
    menuOpen = false;
  }

  function choose(type) {
    const target = activeCat || nearCat || nearest();
    if (!DURATIONS[type] || !target || !canInteract(player) || !target.requestInteraction(type, player)) return false;
    activeCat = target;
    active = type;
    timer = DURATIONS[type];
    elapsed = 0;
    menuOpen = false;
    onStart(type);
    showProp(type);
    return true;
  }

  function handleKey(key) {
    const k = String(key || '').toLowerCase();
    if (menuOpen) {
      if (k === 'escape') {
        menuOpen = false;
        return true;
      }
      if (k === '1') { choose('pet'); return true; }
      if (k === '2') { choose('feed'); return true; }
      if (k === '3') { choose('play'); return true; }
      if (k === 'f') {
        menuOpen = false;
        return true;
      }
      return false;
    }
    if (k === 'escape' && active) {
      cancel();
      return true;
    }
    if (k === 'f' && active) return true;
    if (k === 'f' && nearCat) {
      menuOpen = true;
      return true;
    }
    return false;
  }

  function update(dt, nextPlayer) {
    player = nextPlayer;
    if (activeCat && (!canInteract(player) || distanceTo(activeCat) > 2.1)) cancel();
    nearCat = activeCat || nearest();
    if (!nearCat && menuOpen) menuOpen = false;

    if (active) {
      timer = Math.max(0, timer - dt);
      elapsed += dt;
      const weight = Math.min(1, 0.25 + elapsed * 3, timer * 2.5);
      avatar?.setCatPose(active, weight, elapsed);
      if (timer <= 0) finish();
    } else {
      avatar?.setCatPose(null, 0, 0);
    }

    const position = positionOf(activeCat);
    if (prop && avatar && scene && position) {
      avatar.root.updateMatrixWorld(true);
      const hand = avatar.bones.find((bone) => bone.name === 'rightHand')?.n;
      if (hand) {
        hand.getWorldPosition(handPosition);
        prop.position.copy(handPosition);
        prop.rotation.set(0, avatar.heading, active === 'play' ? Math.sin(elapsed * 5.2) * 0.35 : 0);
      }
      if (active === 'feed' && floorTreat) {
        const dropped = elapsed > 1.45;
        prop.visible = !dropped;
        floorTreat.visible = dropped;
        if (dropped) {
          floorTreat.position.set(
            position.x + Math.sin(avatar.heading) * 0.38,
            0.19,
            position.z + Math.cos(avatar.heading) * 0.38,
          );
        }
      }
    }
  }

  return {
    update,
    handleKey,
    choose,
    cancel,
    get near() { return !!nearCat; },
    get menuOpen() { return menuOpen; },
    get active() { return active; },
    get prompt() {
      if (active) {
        const label = { pet: '抚摸', feed: '喂食', play: '逗猫' }[active];
        return `${label}中 · <kbd>Esc</kbd> 取消`;
      }
      if (menuOpen) return '<kbd>1</kbd> 抚摸 · <kbd>2</kbd> 喂食 · <kbd>3</kbd> 逗猫 · <kbd>Esc</kbd> 关闭';
      if (nearCat) return '<kbd>F</kbd> 与猫互动 · WASD 移动';
      return '';
    },
  };
}
