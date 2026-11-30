export function createMapRuntime({ scene, physics, loaders = {}, persistentColliders = [], onChange } = {}) {
  const descriptors = new Map();
  const pending = new Map();
  let active = null;
  let activationQueue = Promise.resolve();

  function register(id, descriptor) {
    descriptors.set(id, descriptor);
    return descriptor;
  }

  async function load(id) {
    if (descriptors.has(id)) return descriptors.get(id);
    if (pending.has(id)) return pending.get(id);

    const loader = loaders[id];
    if (typeof loader !== 'function') throw new Error(`Unknown map loader: ${id}`);

    const loading = Promise.resolve()
      .then(() => loader())
      .then((descriptor) => {
        descriptors.set(id, descriptor);
        return descriptor;
      })
      .finally(() => pending.delete(id));
    pending.set(id, loading);
    return loading;
  }

  function deactivate() {
    if (active) scene.remove(active.root);
    physics.clearMap?.();
    active = null;
    onChange?.({ id: null, name: null, active: null });
  }

  function withPersistentColliders(descriptor) {
    return persistentColliders.length
      ? {
        ...descriptor,
        colliders: [...(descriptor?.colliders || []), ...persistentColliders],
      }
      : descriptor;
  }

  function activate(id, { preserveCar = false } = {}) {
    // Start loads together, but commit map swaps in call order. A slow earlier
    // request must never overwrite a later request that finished loading first.
    const loaded = load(id).then(
      (descriptor) => ({ descriptor }),
      (error) => ({ failed: true, error }),
    );
    const activation = activationQueue
      .then(() => loaded)
      .then(({ descriptor, failed, error }) => {
        if (failed) throw error;
        if (active?.id === id) return active;
        const previous = active;
        let notifying = false;
        try {
          if (previous) scene.remove(previous.root);
          scene.add(descriptor.root);
          physics.setMap(withPersistentColliders(descriptor.physics), { reset: !preserveCar });
          active = descriptor;
          notifying = true;
          onChange?.({ id: descriptor.id, name: descriptor.name, active: descriptor });
          notifying = false;
          return descriptor;
        } catch (error) {
          scene.remove(descriptor.root);
          if (previous) {
            scene.add(previous.root);
            try {
              physics.setMap(withPersistentColliders(previous.physics), { reset: false });
            } catch (rollbackError) {
              throw new AggregateError([error, rollbackError], 'Map activation and rollback both failed');
            }
            active = previous;
            if (notifying) onChange?.({ id: previous.id, name: previous.name, active: previous });
          } else {
            physics.clearMap?.();
            active = null;
          }
          throw error;
        }
      });
    activationQueue = activation.catch(() => {});
    return activation;
  }

  return {
    register,
    load,
    activate,
    deactivate,
    get active() { return active; },
    get activeId() { return active?.id ?? null; },
  };
}
