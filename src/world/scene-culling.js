import { SITE } from '../site.js';

export function collectSceneCullables({ store, props, swing, sakura }) {
  const merchandise = [];
  store?.traverse((object) => {
    if (object.isMesh && object.name.startsWith('merch-')) merchandise.push(object);
  });
  const propsList = [props, swing?.group, sakura?.group].filter(Boolean);
  return {
    merchandise,
    props: propsList,
    visibility: new Map([...merchandise, ...propsList].map((object) => [object, object.visible])),
  };
}

export function isInsideCatCafe(point) {
  const b = SITE.catCafe.building;
  return point.x > b.x0 - 0.6 && point.x < b.x1 + 0.6
    && point.z > b.z0 - 0.6 && point.z < b.z1 + 0.6;
}

export function setSceneCulling(cullables, inside) {
  for (const object of [...cullables.merchandise, ...cullables.props]) {
    object.visible = inside ? false : cullables.visibility.get(object) !== false;
  }
}
