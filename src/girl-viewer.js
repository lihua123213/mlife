// Minimal transparent-background viewer for the konbini character.
// Reuses the project's own VRM loader and gait engine so the model, the
// materials and the walk cycle are the shipped ones — nothing is re-modelled.
import {
  Scene, PerspectiveCamera, WebGLRenderer, HemisphereLight, DirectionalLight,
  Group, Vector3, Vector2, Quaternion, Euler, MathUtils, Clock,
  Mesh, MeshBasicMaterial, MeshPhysicalMaterial, LatheGeometry,
  CylinderGeometry, TorusGeometry, ConeGeometry, SphereGeometry,
  CanvasTexture, PlaneGeometry, SRGBColorSpace, DoubleSide, AdditiveBlending,
} from 'three';
import { loadGirl } from './char/vrm-girl.js';
import { createWalker } from './char/vrm-girl-animate.js';
import { assetUrl } from './core/asset-url.js';

const canvas = document.getElementById('stage');
const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = SRGBColorSpace;

const scene = new Scene();
const camera = new PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.05, 200);

scene.add(new HemisphereLight(0xf2f7ff, 0x2b303a, 2.1));
const keyLight = new DirectionalLight(0xfff3e4, 2.4);
keyLight.position.set(2.6, 4.6, 3.4);
scene.add(keyLight);
const rimLight = new DirectionalLight(0x9ec8ff, 1.9);
rimLight.position.set(-3.0, 2.6, -3.6);
scene.add(rimLight);
const fillLight = new DirectionalLight(0xffd9b8, 0.7);
fillLight.position.set(-1.6, 1.4, 3.2);
scene.add(fillLight);

/* ---------------------------------------------------------------- loader */
const statusEl = document.getElementById('status');
const loaderEl = document.getElementById('loader');

function setStatus(t) { if (statusEl) statusEl.textContent = t; }

let walker = null;
let vrm = null;
let umbrella = null;
let handBone = null;
let rawUpperArm = null;
let rawForeArm = null;

const clock = new Clock();
const state = {
  pos: new Vector3(0, 0, 0),
  vel: new Vector3(),
  speed: 0,
  heading: 0,
};

const umbrellaWorldQ = new Quaternion().setFromEuler(new Euler(0.05, 0.0, -0.06, 'YXZ'));
const _q = new Quaternion();

/* ---------------------------------------------------------------- input */
const keys = new Set();
const KEYMAP = {
  KeyW: 'fwd', ArrowUp: 'fwd', KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  ShiftLeft: 'run', ShiftRight: 'run',
};
addEventListener('keydown', (e) => {
  const k = KEYMAP[e.code];
  if (k) { keys.add(k); e.preventDefault(); document.body.classList.add('engaged'); }
});
addEventListener('keyup', (e) => { const k = KEYMAP[e.code]; if (k) { keys.delete(k); e.preventDefault(); } });
addEventListener('blur', () => keys.clear());

const cam = { yaw: 0.42, pitch: 0.115, dist: 5.4, targetY: 0.92 };
let dragging = false, lx = 0, ly = 0;
canvas.addEventListener('pointerdown', (e) => {
  dragging = true; lx = e.clientX; ly = e.clientY;
  canvas.setPointerCapture(e.pointerId);
  document.body.classList.add('engaged');
});
canvas.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  cam.yaw -= (e.clientX - lx) * 0.0055;
  cam.pitch = MathUtils.clamp(cam.pitch + (e.clientY - ly) * 0.0035, -0.1, 0.85);
  lx = e.clientX; ly = e.clientY;
});
const end = () => { dragging = false; };
canvas.addEventListener('pointerup', end);
canvas.addEventListener('pointercancel', end);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  cam.dist = MathUtils.clamp(cam.dist + e.deltaY * 0.002, 1.6, 9);
}, { passive: false });

/* ---------------------------------------------------------------- shadow */
function blobTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.26)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}
const shadow = new Mesh(
  new PlaneGeometry(0.95, 0.95),
  new MeshBasicMaterial({ map: blobTexture(), transparent: true, opacity: 0.5, depthWrite: false })
);
shadow.rotation.x = -Math.PI / 2;
shadow.position.y = 0.003;
scene.add(shadow);

/* ---------------------------------------------------------------- umbrella */
function buildUmbrella() {
  const g = new Group();

  const clearMat = new MeshPhysicalMaterial({
    color: 0xdfeaff, transparent: true, opacity: 0.22,
    roughness: 0.12, metalness: 0, side: DoubleSide, depthWrite: false,
  });
  const ribMat = new MeshBasicMaterial({ color: 0xf4f8ff, transparent: true, opacity: 0.92 });
  const shaftMat = new MeshBasicMaterial({ color: 0xeceff4 });

  const TOP = 0.66;

  const shaft = new Mesh(new CylinderGeometry(0.0085, 0.0085, TOP + 0.12, 10), shaftMat);
  shaft.position.y = (TOP - 0.12) / 2;
  g.add(shaft);

  const profile = [
    [0.006, 0.0], [0.10, 0.0], [0.21, 0.0], [0.33, 0.0],
  ];
  // dome: apex at TOP+0.20, rim at TOP
  const pts = [
    new Vector2(0.004, TOP + 0.205),
    new Vector2(0.095, TOP + 0.188),
    new Vector2(0.195, TOP + 0.158),
    new Vector2(0.300, TOP + 0.112),
    new Vector2(0.390, TOP + 0.062),
    new Vector2(0.450, TOP + 0.018),
    new Vector2(0.470, TOP - 0.004),
  ];
  const canopy = new Mesh(new LatheGeometry(pts, 44), clearMat);
  canopy.renderOrder = 3;
  g.add(canopy);

  const rim = new Mesh(new TorusGeometry(0.466, 0.003, 6, 48), ribMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = TOP - 0.006;
  g.add(rim);

  const apex = new Mesh(new ConeGeometry(0.014, 0.05, 10), shaftMat);
  apex.position.y = TOP + 0.228;
  g.add(apex);

  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const from = new Vector3(Math.cos(a) * 0.012, TOP + 0.196, Math.sin(a) * 0.012);
    const to = new Vector3(Math.cos(a) * 0.463, TOP - 0.004, Math.sin(a) * 0.463);
    const d = new Vector3().subVectors(to, from);
    const rib = new Mesh(new CylinderGeometry(0.0032, 0.0032, d.length(), 5), ribMat);
    rib.position.copy(from).addScaledVector(d, 0.5);
    rib.quaternion.setFromUnitVectors(up, d.clone().normalize());
    g.add(rib);
  }

  const handle = new Mesh(new TorusGeometry(0.034, 0.0095, 8, 20, Math.PI * 1.05), shaftMat);
  handle.position.y = -0.105;
  handle.rotation.set(Math.PI / 2, 0, Math.PI);
  g.add(handle);

  return g;
}

/* ---------------------------------------------------------------- boot */
async function boot() {
  setStatus('载入 VRM 模型…');
  const res = await loadGirl(assetUrl('models/sample.vrm'));
  vrm = res.vrm;

  // VRoid exports the front hair with a strong emissive; kill it so she is lit
  // by the scene and not glowing on her own.
  const drawnMats = new Set();
  vrm.scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
      if (m) drawnMats.add(m);
    }
  });
  for (const m of drawnMats) {
    const e = m.uniforms?.emissive?.value;
    if (e?.isColor && (e.r || e.g || e.b)) e.setRGB(0, 0, 0);
  }

  setStatus('构建步态…');
  walker = createWalker(vrm, { groundHeight: () => 0 });
  walker.root.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    if (o.isSkinnedMesh) o.frustumCulled = false;
  });
  scene.add(walker.root);

  walker.place(0, 0, 0);
  walker.setSpeed(0);
  walker.setHeading(0);
  walker.update(0.016);

  rawUpperArm = vrm.humanoid.getRawBoneNode('rightUpperArm');
  rawForeArm = vrm.humanoid.getRawBoneNode('rightLowerArm');
  handBone = vrm.humanoid.getRawBoneNode('rightHand');
  if (handBone) {
    umbrella = buildUmbrella();
    handBone.add(umbrella);
    umbrella.position.set(0, 0, 0);
    umbrella.scale.setScalar(1);
  }

  loaderEl?.classList.add('done');
  document.body.classList.add('ready');
}

/* ---------------------------------------------------------------- loop */
function shortAngle(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/* Aim a raw bone in world space: rotates it about its own pivot so the vector
   to its first bone-child lines up with worldDir. */
const _v1 = new Vector3(), _v2 = new Vector3(), _pq = new Quaternion(), _m = new Quaternion();
function aimBoneWorld(bone, worldDir) {
  if (!bone) return;
  const child = bone.children.find((c) => c.isBone);
  if (!child) return;
  bone.updateWorldMatrix(true, false);
  child.updateWorldMatrix(true, false);
  const from = child.getWorldPosition(_v1).sub(bone.getWorldPosition(_v2)).normalize();
  const to = worldDir.clone().normalize();
  const q = new Quaternion().setFromUnitVectors(from, to);
  const parentQ = bone.parent.getWorldQuaternion(_pq);
  const m = parentQ.clone().invert().multiply(q).multiply(parentQ);
  bone.quaternion.premultiply(m);
}

const ARM_UP = new Vector3(0.16, -0.94, 0.30);   // shoulder -> elbow
const ARM_FORE = new Vector3(0.10, 0.16, 0.98);  // elbow -> wrist

function poseUmbrellaArm() {
  if (!rawUpperArm) return;
  aimBoneWorld(rawUpperArm, ARM_UP);
  aimBoneWorld(rawForeArm, ARM_FORE);
}

const WALK = 1.45;
const RUN = 3.2;
const camTarget = new Vector3(0, cam.targetY, 0);
const camPos = new Vector3();
let firstFrame = true;

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);

  if (walker) {
    const fwd = new Vector3(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
    const right = new Vector3(-fwd.z, 0, fwd.x);
    const wish = new Vector3();
    if (keys.has('fwd')) wish.add(fwd);
    if (keys.has('back')) wish.sub(fwd);
    if (keys.has('right')) wish.add(right);
    if (keys.has('left')) wish.sub(right);

    const running = keys.has('run') && wish.lengthSq() > 0;
    const max = running ? RUN : WALK;
    if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(max);

    const rate = 1 - Math.exp(-(wish.lengthSq() > 0 ? 12 : 9) * dt);
    state.vel.lerp(wish, rate);
    if (state.vel.lengthSq() < 1e-5) state.vel.set(0, 0, 0);

    state.pos.addScaledVector(state.vel, dt);
    state.speed = state.vel.length();

    walker.place(state.pos.x, 0, state.pos.z);
    if (state.speed > 0.05) {
      const want = Math.atan2(state.vel.x, state.vel.z);
      walker.setTurn(MathUtils.clamp(shortAngle(walker.state.heading, want) * 9, -3.4, 3.4));
    } else {
      walker.setTurn(0);
    }
    walker.setSpeed(state.speed);
    walker.update(dt);

    poseUmbrellaArm();

    // Keep the umbrella upright in world space however the arm swings.
    if (umbrella) {
      vrm.scene.updateMatrixWorld(true);
      handBone.getWorldQuaternion(_q).invert().multiply(umbrellaWorldQ);
      umbrella.quaternion.copy(_q);
    }

    shadow.position.set(state.pos.x, 0.003, state.pos.z);
    shadow.material.opacity = 0.34 + 0.14 * Math.min(1, state.speed / WALK);

    const hudSpeed = document.getElementById('speedVal');
    if (hudSpeed) hudSpeed.textContent = state.speed.toFixed(2);
    const bar = document.getElementById('speedBar');
    if (bar) bar.style.transform = `scaleX(${Math.min(1, state.speed / RUN)})`;
    const mode = document.getElementById('modeVal');
    if (mode) mode.textContent = state.speed < 0.06 ? 'IDLE' : (state.speed > (WALK + RUN) / 2 ? 'RUN' : 'WALK');

    const capEls = document.querySelectorAll('[data-key]');
    capEls.forEach((el) => el.classList.toggle('on', keys.has(el.dataset.key)));
  }

  /* camera */
  const wantTarget = new Vector3(state.pos.x, cam.targetY, state.pos.z);
  if (firstFrame) { camTarget.copy(wantTarget); firstFrame = false; }
  else camTarget.lerp(wantTarget, 1 - Math.exp(-8 * dt));

  const cp = Math.cos(cam.pitch);
  const want = new Vector3(
    Math.sin(cam.yaw) * cp * cam.dist,
    Math.sin(cam.pitch) * cam.dist + 0.25,
    Math.cos(cam.yaw) * cp * cam.dist
  ).add(camTarget);
  camPos.lerp(want, 1 - Math.exp(-9 * dt));
  camera.position.copy(camPos);
  camera.lookAt(camTarget);

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* background switch */
document.querySelectorAll('[data-bg]').forEach((b) => {
  b.addEventListener('click', () => {
    document.body.dataset.bg = b.dataset.bg;
    document.querySelectorAll('[data-bg]').forEach((x) => x.classList.toggle('active', x === b));
  });
});

boot().then(() => {
  camPos.set(3, 2, 4);
  frame();
}).catch((err) => {
  console.error(err);
  setStatus('加载失败：' + err.message);
});