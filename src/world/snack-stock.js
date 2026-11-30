export function createSnackInventory(runs) {
  const snacks = [];
  const owners = new Map();
  // Zeroed index slices, kept so an uneaten pickup can be put back.
  const taken = new Map();
  for (const run of runs) {
    for (const placement of run.placements) {
      if (!placement.snack || placement.row !== 'front') continue;
      const id = `${run.key}|${placement.id}`;
      snacks.push({ ...placement, id, localId: placement.id, runKey: run.key });
      owners.set(id, { run, placement });
    }
  }
  return {
    snacks,
    takeSnack(id) {
      const owner = owners.get(id);
      if (!owner || owner.run.excluded.has(owner.placement.id)) return false;
      owner.run.excluded.add(owner.placement.id);
      const ranges = owner.run.ranges[owner.placement.id];
      const saved = [];
      for (const [bucket, range] of Object.entries(ranges)) {
        const geometryIndex = owner.run.meshes.get(bucket)?.geometry.index;
        if (!geometryIndex) continue;
        const start = range[0];
        saved.push({ index: geometryIndex, start, data: geometryIndex.array.slice(start, start + range[1]) });
        geometryIndex.array.fill(0, start, start + range[1]);
        geometryIndex.needsUpdate = true;
      }
      taken.set(id, saved);
      const index = snacks.findIndex(snack => snack.id === id);
      if (index >= 0) snacks.splice(index, 1);
      return true;
    },
    restoreSnack(id) {
      const owner = owners.get(id);
      if (!owner || !owner.run.excluded.has(owner.placement.id)) return false;
      owner.run.excluded.delete(owner.placement.id);
      for (const { index, start, data } of taken.get(id) || []) {
        index.array.set(data, start);
        index.needsUpdate = true;
      }
      taken.delete(id);
      if (!snacks.some(snack => snack.id === id)) {
        snacks.push({ ...owner.placement, id, localId: owner.placement.id, runKey: owner.run.key });
      }
      return true;
    },
  };
}
