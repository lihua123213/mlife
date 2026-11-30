import { SITE, clamp } from '../site.js';

const DURATIONS = { pet: 3.2, feed: 4.6, play: 6.0 };
const STATE_ANIM = {
  idle: 'idle', sit: 'sit', groom: 'groom', stretch: 'idle', alert: 'idle',
  playful: 'play', walk: 'walk', eat: 'eat', pet: 'pet', play: 'play',
};
const INITIAL_STATES = ['idle', 'sit', 'groom', 'alert'];

function rng(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createCatBehavior({ anchors, blockers = [], seed = 1, home = null, wanderRadius = 1.25 } = {}) {
  const random = rng(seed);
  const B = SITE.catCafe.building;
  const start = home || anchors.center || anchors.bed;
  const cat = {
    state: INITIAL_STATES[seed % INITIAL_STATES.length],
    timer: 1.6 + (seed % 7) * 0.43,
    position: { x: start.x, y: start.y, z: start.z },
    target: null,
    heading: 0,
    speed: 0,
    hunger: 0.26 + (seed % 7) * 0.07,
    energy: 0.72 + (seed % 5) * 0.045,
    affection: 0.12 + (seed % 4) * 0.05,
    cooldown: 0,
    interaction: null,
    walkSpeed: 0.32 + random() * 0.22,
  };

  function blocked(x, z, ignored = null) {
    const radius = 0.16;
    return blockers.some((b) => b !== ignored && x > b.x0 - radius && x < b.x1 + radius
      && z > b.z0 - radius && z < b.z1 + radius);
  }

  function chooseAnchor() {
    if (home) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const x = home.x + (random() * 2 - 1) * wanderRadius;
        const z = home.z + (random() * 2 - 1) * wanderRadius;
        if (x > B.x0 + 0.35 && x < B.x1 - 0.35 && z > B.z0 + 0.35 && z < B.z1 - 0.35
          && !blocked(x, z)) return { x, y: home.y, z };
      }
      return { ...home };
    }
    const list = Object.values(anchors);
    return { ...list[Math.floor(random() * list.length)] };
  }

  function chooseState() {
    cat.target = null;
    if (cat.energy < 0.28) {
      cat.state = 'sit';
      cat.timer = 8 + random() * 5;
      return;
    }
    const roll = random();
    if (cat.hunger > 0.72 && random() < 0.35) {
      if (home) {
        cat.state = 'eat';
        cat.timer = 4 + random() * 3;
      } else {
        cat.state = 'walk';
        cat.target = { ...anchors.feeding };
        cat.timer = Math.max(8, Math.hypot(cat.target.x - cat.position.x, cat.target.z - cat.position.z) / cat.walkSpeed + 2);
      }
    } else if (roll < 0.05) {
      cat.state = 'idle';
      cat.timer = 1.6 + random() * 2.2;
    } else if (roll < 0.15) {
      cat.state = 'sit';
      cat.timer = 3.5 + random() * 3.5;
    } else if (roll < 0.32) {
      cat.state = 'groom';
      cat.timer = 4 + random() * 3.5;
    } else if (roll < 0.44) {
      cat.state = 'stretch';
      cat.timer = 1.8 + random() * 2.2;
    } else if (roll < 0.54) {
      cat.state = 'alert';
      cat.timer = 1.8 + random() * 2.6;
    } else if (roll < 0.64) {
      cat.state = 'playful';
      cat.timer = 2.8 + random() * 2.8;
    } else if (roll < 0.69) {
      cat.state = 'idle';
      cat.timer = 2 + random() * 3;
    } else {
      cat.state = 'walk';
      cat.target = chooseAnchor();
      cat.timer = Math.max(8, Math.hypot(cat.target.x - cat.position.x, cat.target.z - cat.position.z) / cat.walkSpeed + 2);
    }
  }

  function finishInteraction() {
    if (cat.interaction === 'pet') cat.affection = clamp(cat.affection + 0.22, 0, 1);
    if (cat.interaction === 'feed') {
      cat.hunger = clamp(cat.hunger - 0.36, 0, 1);
      cat.affection = clamp(cat.affection + 0.12, 0, 1);
    }
    if (cat.interaction === 'play') {
      cat.affection = clamp(cat.affection + 0.26, 0, 1);
      cat.energy = clamp(cat.energy - 0.16, 0, 1);
    }
    cat.interaction = null;
    cat.cooldown = 4.5;
    cat.state = 'idle';
    cat.timer = 2.2;
  }

  function move(dt) {
    if (!cat.target) {
      cat.speed = 0;
      return;
    }
    const dx = cat.target.x - cat.position.x;
    const dz = cat.target.z - cat.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.18) {
      cat.position.x = cat.target.x;
      cat.position.z = cat.target.z;
      cat.target = null;
      cat.speed = 0;
      chooseState();
      return;
    }
    const base = Math.atan2(-dz, dx);
    const pace = cat.state === 'walk' ? cat.walkSpeed : 0.65;
    const targetBlock = distance < 0.95 ? blockers.find((b) => (
      cat.target.x > b.x0 && cat.target.x < b.x1 && cat.target.z > b.z0 && cat.target.z < b.z1
    )) : null;
    let moved = false;
    for (const offset of [0, 0.55, -0.55, 1.05, -1.05, 1.55, -1.55]) {
      const angle = base + offset;
      const nx = cat.position.x + Math.cos(angle) * pace * dt;
      const nz = cat.position.z - Math.sin(angle) * pace * dt;
      if (nx < B.x0 + 0.35 || nx > B.x1 - 0.35 || nz < B.z0 + 0.35 || nz > B.z1 - 0.35) continue;
      if (blocked(nx, nz, targetBlock)) continue;
      cat.position.x = nx;
      cat.position.z = nz;
      cat.heading = angle;
      cat.speed = pace;
      moved = true;
      break;
    }
    if (!moved) cat.speed = 0;
  }

  function update(dt, player) {
    cat.cooldown = Math.max(0, cat.cooldown - dt);
    cat.hunger = clamp(cat.hunger + dt / (170 + (seed % 5) * 35), 0, 1);
    cat.energy = clamp(cat.energy - dt / (240 + (seed % 3) * 45), 0, 1);
    if (cat.state === 'sit') cat.energy = clamp(cat.energy + dt / (24 + (seed % 4) * 3), 0, 1);

    if (cat.interaction) {
      cat.timer -= dt;
      cat.speed = 0;
      if (player) cat.heading = Math.atan2(-(player.z - cat.position.z), player.x - cat.position.x);
      if (cat.timer <= 0) finishInteraction();
      return;
    }

    const near = player && Math.hypot(player.x - cat.position.x, player.z - cat.position.z) < 1.15;
    if (near && (cat.state === 'groom' || cat.state === 'stretch' || cat.state === 'playful')) {
      cat.state = 'idle';
      cat.timer = 2.4;
      cat.target = null;
    }
    if (near) cat.heading = Math.atan2(-(player.z - cat.position.z), player.x - cat.position.x);

    cat.timer -= dt;
    if (cat.state === 'walk') move(dt);
    else cat.speed = 0;
    if (cat.timer <= 0) chooseState();
  }

  function requestInteraction(type, player) {
    if (!DURATIONS[type] || cat.cooldown > 0 || cat.interaction) return false;
    if (!player || Math.hypot(player.x - cat.position.x, player.z - cat.position.z) > 1.8) return false;
    cat.interaction = type;
    cat.state = type === 'feed' ? 'eat' : type;
    cat.timer = DURATIONS[type];
    cat.target = null;
    cat.speed = 0;
    return true;
  }

  cat.update = update;
  cat.requestInteraction = requestInteraction;
  cat.cancelInteraction = () => {
    cat.interaction = null;
    cat.state = 'idle';
    cat.timer = 1.8;
    cat.cooldown = 1.2;
    cat.speed = 0;
  };
  cat.getAnimation = () => STATE_ANIM[cat.state] || 'idle';
  return cat;
}
