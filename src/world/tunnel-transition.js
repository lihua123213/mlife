import { SITE } from '../site.js';

const COOLDOWN_SECONDS = 2;

// Frame-driven and deterministic: each call advances at most one fade phase,
// while `running` prevents overlapping loads when update() is not awaited.
export function createTunnelTransition({
  runtime, carRide, physics, overlay, config = SITE.tunnel, fadeSeconds = 0.65,
}) {
  let state = 'idle';
  let direction = null;
  let transitionCount = 0;
  let cooldown = 0;
  let running = false;
  let fadeElapsed = 0;
  let targetId = null;
  let recoveryPending = false;
  let recoveryError;
  const duration = Math.max(0, fadeSeconds);

  function setOverlayOpacity(value) {
    const opacity = Math.max(0, Math.min(1, value));
    const visible = opacity > 0;
    overlay.style.opacity = String(opacity);
    overlay.style.pointerEvents = visible ? 'auto' : 'none';
    overlay.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  setOverlayOpacity(0);

  function fadeTo(from, to, dt) {
    if (duration === 0) {
      setOverlayOpacity(to);
      return true;
    }
    fadeElapsed += Math.max(0, dt);
    const t = Math.min(1, fadeElapsed / duration);
    setOverlayOpacity(from + (to - from) * t);
    return t === 1;
  }

  function detect() {
    const x = physics.chassis.position.x;
    const z = physics.chassis.position.z;
    const vx = physics.chassis.velocity.x;
    if (Math.abs(z - config.z) > config.width / 2) return null;
    // Only a crossing into the *other* map is a transition. Without this, turning
    // around inside the tunnel (or driving back through the entry portal) faded
    // the screen to black, froze the car for the fade, and "activated" the map
    // that was already active, which map-runtime answers as a no-op.
    const active = runtime.activeId;
    if (vx > 0 && active !== 'neon' && x >= config.toNeon.x0 && x <= config.toNeon.x1) {
      return { direction: '+x', targetId: 'neon' };
    }
    if (vx < 0 && active !== 'base' && x >= config.toBase.x0 && x <= config.toBase.x1) {
      return { direction: '-x', targetId: 'base' };
    }
    return null;
  }

  function finishFadeIn() {
    const failed = recoveryPending;
    const error = recoveryError;
    recoveryPending = false;
    recoveryError = undefined;
    state = 'idle';
    direction = null;
    targetId = null;
    setOverlayOpacity(0);
    carRide.setTransitionLock(false);
    cooldown = COOLDOWN_SECONDS;
    if (failed) throw error;
    transitionCount++;
  }

  async function update(dt) {
    if (running) return;
    running = true;
    try {
      if (state === 'idle') {
        const remaining = Math.max(0, cooldown - Math.max(0, dt));
        cooldown = remaining < 1e-9 ? 0 : remaining;
        if (cooldown > 0 || !carRide.driving || carRide.transitionLocked) return;
        const trigger = detect();
        if (!trigger) return;

        direction = trigger.direction;
        targetId = trigger.targetId;
        carRide.setTransitionLock(true);
        state = 'fadeOut';
        fadeElapsed = 0;
      }

      if (state === 'fadeOut') {
        if (!fadeTo(0, 1, dt)) return;
        state = 'loading';
        fadeElapsed = 0;
        setOverlayOpacity(1);
        try {
          await runtime.activate(targetId, { preserveCar: true });
        } catch (error) {
          // Keep the black screen up while recovering. The update that finishes
          // this fade rethrows, so callers still observe the original failure.
          recoveryPending = true;
          recoveryError = error;
        }
        state = 'fadeIn';
        fadeElapsed = 0;
        if (duration === 0) finishFadeIn();
        return;
      }

      if (state === 'fadeIn') {
        if (!fadeTo(1, 0, dt)) return;
        finishFadeIn();
      }
    } finally {
      running = false;
    }
  }

  return {
    update,
    get state() { return state; },
    get direction() { return direction; },
    get transitionCount() { return transitionCount; },
  };
}
