import { AnimationMixer, Color, Group, LoopOnce, LoopRepeat, MeshPhysicalMaterial, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SITE } from '../site.js';
import { createCatBehavior } from './cat-behavior.js';
import { catCafeCatPlacements } from './cat-cafe-interior-layout.js';
import { createCatMotion } from './cat-motion.js';
import { assetUrl } from '../core/asset-url.js';

const SCALE = Object.freeze({ x: 0.56, y: 0.68, z: 0.68 });
const GROUND_OFFSET = 0.002;
const ONE_SHOT = new Set(['jump', 'attack', 'hit', 'death', 'call']);
export const CAT_VARIANTS = Object.freeze([
  { id: 'orange_tabby', label: '橘狸' },
  { id: 'silver_tabby', label: '银狸' },
  { id: 'black_shorthair', label: '黑短毛' },
  { id: 'white_longhair', label: '白长毛' },
]);

export function prepareCatModel(gltf, variant) {
  const root = gltf.scene;
  root.name = `catCafeCat_${variant.id}`;
  root.scale.set(SCALE.x, SCALE.y, SCALE.z);
  root.traverse((object) => {
    if (!object.isMesh) return;
    if (object.name === 'cat_LOD1') object.visible = false;
    if (object.material?.name === 'Material_81') {
      const source = object.material;
      object.material = new MeshPhysicalMaterial({
        color: source.color,
        map: source.map,
        normalMap: source.normalMap,
        normalScale: source.normalScale,
        roughnessMap: source.roughnessMap,
        roughness: source.roughness,
        metalness: source.metalness,
        vertexColors: source.vertexColors,
        sheen: 0.55,
        sheenColor: new Color(0xffd2a0),
        sheenRoughness: 0.78,
      });
    }
    object.castShadow = object.name !== 'cat_LOD1';
    object.receiveShadow = true;
    object.frustumCulled = false;
  });
  const mixer = new AnimationMixer(root);
  const actions = new Map();
  for (const clip of gltf.animations) {
    const action = mixer.clipAction(clip);
    action.setEffectiveWeight(0);
    action.setLoop(ONE_SHOT.has(clip.name) ? LoopOnce : LoopRepeat, Infinity);
    action.clampWhenFinished = ONE_SHOT.has(clip.name);
    actions.set(clip.name, action);
  }
  return { root, mixer, actions };
}

async function loadVariant(variant, index, options) {
  const loader = new GLTFLoader();
  const base = assetUrl('models/cats/');
  const gltf = await loader.loadAsync(`${base}${variant.id}.glb`);
  const model = prepareCatModel(gltf, variant);
  model.mixer.update(0);
  const motion = createCatMotion(model.root, index * 1.73);
  const spawnPoint = catCafeCatPlacements()[index];
  const behavior = createCatBehavior({
    ...options,
    seed: 19 + index * 11,
    home: spawnPoint,
    wanderRadius: 1.45,
  });
  if (spawnPoint) {
    behavior.position.x = spawnPoint.x;
    behavior.position.z = spawnPoint.z;
    behavior.heading = spawnPoint.heading;
  }
  behavior.speed = 0;
  behavior.target = null;
  const desired = new Vector3();

  function update(dt, player) {
    behavior.update(dt, player);
    desired.set(behavior.position.x, SITE.catCafe.floor + GROUND_OFFSET, behavior.position.z);
    model.root.position.copy(desired);
    model.root.rotation.y = behavior.heading;
    motion.update(behavior.state, dt, behavior.speed);
  }
  return {
    ...variant,
    root: model.root,
    behavior,
    actions: model.actions,
    update,
    requestInteraction: behavior.requestInteraction,
    cancelInteraction: behavior.cancelInteraction,
    get state() { return behavior.state; },
    get position() { return behavior.position; },
  };
}

export async function loadCatModels(options = {}) {
  // One broken/missing variant used to reject the whole batch and leave the café
  // with no cats at all. Keep whichever variants loaded.
  const results = await Promise.allSettled(
    CAT_VARIANTS.map((variant, index) => loadVariant(variant, index, options)),
  );
  const cats = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') cats.push(result.value);
    else console.warn(`[cat] ${CAT_VARIANTS[index].id} failed to load`, result.reason);
  });
  return cats;
}

export async function loadCatModel(options = {}) {
  return (await loadCatModels(options))[0];
}
