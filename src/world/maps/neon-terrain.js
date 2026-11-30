import { SITE } from '../../site.js';

export const NEON_ROAD_AMP = 0.012;

export function neonGroundHeight(x) {
  const { ramp, height } = SITE.neon;
  if (x <= ramp.x0) return 0;
  if (x >= ramp.x1) return height;
  return (x - ramp.x0) / (ramp.x1 - ramp.x0) * height;
}

export function neonRoadHeight(x, z) {
  const phase = [1.211336669549346, 6.162228616839275, 0.6358676313329489];
  const relief = Math.sin(x * 0.55 + phase[0]) * Math.cos(z * 0.47 + phase[1]) * NEON_ROAD_AMP
    + Math.sin(x * 1.7 + phase[2]) * Math.cos(z * 2.1 + phase[0]) * NEON_ROAD_AMP * 0.45;
  return neonGroundHeight(x) + relief;
}

export function neonRampCollider() {
  const { ramp } = SITE.neon;
  const run = ramp.x1 - ramp.x0;
  const rise = ramp.height;
  const length = Math.hypot(run, rise);
  const angle = Math.atan2(rise, run);
  const thickness = 0.5;
  const midX = (ramp.x0 + ramp.x1) / 2;
  const centerY = rise / 2 - Math.cos(angle) * thickness / 2;
  return {
    x0: midX - length / 2,
    x1: midX + length / 2,
    z0: ramp.z0,
    z1: ramp.z1,
    y0: centerY - thickness / 2,
    y1: centerY + thickness / 2,
    angle,
    tag: 'neonRamp',
    driveable: true,
  };
}

export function neonRoadColliders() {
  return SITE.neon.roads
    .filter((road) => road.name !== 'ramp')
    .map((road) => ({
      x0: road.x0,
      x1: road.x1,
      z0: road.z0,
      z1: road.z1,
      y0: road.y - 0.4,
      y1: road.y,
      tag: 'neonRoad',
      driveable: true,
      roadName: road.name,
    }));
}

export function neonPlateauCollider() {
  const { bounds, ramp, height } = SITE.neon;
  return {
    x0: ramp.x1,
    x1: bounds.x1,
    z0: bounds.z0,
    z1: bounds.z1,
    y0: height - 0.5,
    y1: height - 0.02,
    tag: 'neonPlateauSafety',
    driveable: true,
  };
}

export function neonRampBarriers() {
  const { ramp } = SITE.neon;
  const count = Math.ceil((ramp.x1 - ramp.x0) / 6);
  const step = (ramp.x1 - ramp.x0) / count;
  const barriers = [];
  for (let i = 0; i < count; i++) {
    const x0 = ramp.x0 + i * step;
    const x1 = i === count - 1 ? ramp.x1 : x0 + step + 0.02;
    const ground = neonGroundHeight((x0 + x1) / 2);
    for (const z0 of [ramp.z0 - 0.30, ramp.z1]) {
      barriers.push({
        x0, x1, z0, z1: z0 + 0.30,
        y0: ground - 0.15,
        y1: ground + 1.60,
        tag: 'neonRampBarrier',
      });
    }
  }
  return barriers;
}
