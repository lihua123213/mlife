import { Clock, Group, Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { params } from './params.js';
import { createStage } from './core/stage.js';
import { loadPbrAssets, buildEnvironment } from './core/assets.js';
import { wet, setWetReflectionHeight } from './core/wet.js';
import { PlanarReflection } from './core/reflection.js';
import { createComposer } from './core/post.js';
import { makeWetnessMask, makeWaveNormal } from './textures/masks.js';
import { buildGround } from './world/street.js';
import { buildRoadMarks } from './world/roadmark.js';
import { buildProps } from './world/props.js';
import { buildStore } from './world/store.js';
import { loadChipsPrint } from './world/chips-art.js';
import { loadRefPrints } from './world/ref-art.js';
import { buildResidence } from './world/residence.js';
import { buildCatCafe } from './world/cat-cafe.js';
import { loadCatModels } from './world/cat-model.js';
import { collectSceneCullables, isInsideCatCafe, setSceneCulling } from './world/scene-culling.js';
import { createSakura } from './world/sakura.js';
import { createSwing, createSwingRide } from './world/swing.js';
import { loadCar } from './world/car.js';
import { createCarPhysics } from './world/car-physics.js';
import { createCarRide } from './world/car-ride.js';
import { createDriftEffects } from './world/drift-effects.js';
import { buildTunnel } from './world/tunnel.js';
import { createMapRuntime } from './world/map-runtime.js';
import { createTunnelTransition } from './world/tunnel-transition.js';
import { neonGroundHeight } from './world/maps/neon-terrain.js';
import { SITE, LOT } from './site.js';
import { createLights } from './world/lights.js';
import { createRain } from './weather/rain.js';
import { createPanel } from './ui/panel.js';
import { createWalk } from './ui/walk.js';
import { createAvatar } from './char/avatar.js';
import { createSnackInteraction } from './char/snack-interaction.js';
import { createCatInteraction } from './world/cat-interaction.js';
import { createAudio, tunnelEnclosure } from './audio/index.js';
import { createHotspots } from './ui/hotspots.js';

const dom = {
  canvas: document.getElementById('gl'),
  mapFade: document.getElementById('mapFade'),
  loader: document.getElementById('loader'),
  fill: document.getElementById('loaderFill'),
  status: document.getElementById('loaderStatus'),
  fps: document.getElementById('fps'),
  calls: document.getElementById('calls'),
  hint: document.getElementById('hint'),
  tooltip: document.getElementById('tooltip'),
  badge: document.getElementById('modeBadge'),
  driveHud: document.getElementById('driveHud'),
  driveSpeed: document.getElementById('driveSpeed'),
  driveGear: document.getElementById('driveGear'),
  driveCamera: document.getElementById('driveCamera'),
  driveMap: document.getElementById('driveMap'),
  driveBoost: document.getElementById('driveBoost'),
  driveDrift: document.getElementById('driveDrift'),
  driveRoute: document.getElementById('driveRoute'),
  driveThrottle: document.getElementById('driveThrottle'),
};

const setStatus = (text, pct = 0) => {
  dom.status.textContent = text;
  dom.fill.style.width = `${Math.round(pct * 100)}%`;
};

async function boot() {
  if (!document.createElement('canvas').getContext('webgl2')) {
    setStatus('需要 WebGL 2 支持，请使用较新的浏览器。');
    return;
  }

  setStatus('载入 PBR 材质…', 0.05);
  const [{ sets, envTex, usedFallback }, chipsPrint, refPrint] = await Promise.all([
    loadPbrAssets((p) => setStatus('载入 PBR 材质…', 0.05 + p * 0.5)),
    loadChipsPrint(),
    loadRefPrints(),
  ]);

  setStatus('生成湿度遮罩…', 0.6);
  await new Promise((r) => requestAnimationFrame(() => r()));
  wet.uWetMask.value = makeWetnessMask();
  wet.uWave.value = makeWaveNormal(512);

  setStatus('构建场景…', 0.78);
  const stage = createStage(dom.canvas);
  const { renderer, scene, camera } = stage;
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    setStatus('WebGL 上下文丢失，请刷新页面。');
  });

  const env = buildEnvironment(renderer, envTex);
  if (env) {
    scene.environment = env;
    scene.environmentIntensity = 0.4;
  }

  const lights = createLights(renderer);
  scene.add(lights.group);
  lights.focus(new Vector3(0, 1, -1));

  const baseMapRoot = new Group();
  baseMapRoot.name = 'baseMapRoot';
  const ground = buildGround(sets);
  baseMapRoot.add(ground);
  baseMapRoot.userData.materials = ground.userData.materials;
  const marks = buildRoadMarks(sets);
  baseMapRoot.add(marks);
  const store = buildStore(sets, chipsPrint, refPrint);
  baseMapRoot.add(store);
  const props = buildProps(sets);
  baseMapRoot.add(props);
  // The corner block is added last of the static world so its blockers and its two
  // animated leaves are available to createWalk below.
  const residence = buildResidence(sets);
  baseMapRoot.add(residence);
  const catCafe = buildCatCafe(sets);
  baseMapRoot.add(catCafe.group);
  lights.sets.cafe.push(...catCafe.group.userData.lights);
  try {
    const table = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL || '/'}models/cat-cafe-table/small_wooden_table_01.gltf`);
    catCafe.setTableAsset(table.scene);
  } catch (error) {
    console.warn('Cat cafe table asset fell back to procedural geometry', error);
  }
  let cat = null;
  let cats = [];
  try {
    cats = await loadCatModels({ anchors: catCafe.anchors, blockers: catCafe.blockers });
    cat = cats[0];
    for (const variant of cats) catCafe.group.add(variant.root);
  } catch (error) {
    console.warn('[cat] model load failed; cafe remains available without cats', error);
  }
  const sakura = createSakura({ ...SITE.fixtures.sakura, y: LOT.y, height: 8.5, barkSet: sets.sakura });
  const swing = createSwing({ ...SITE.fixtures.swing, y: LOT.y });
  baseMapRoot.add(sakura.group, swing.group);
  const sceneCullables = collectSceneCullables({ store, props, swing, sakura });
  let sceneCulled = false;
  let insideCatCafe = false;
  scene.add(baseMapRoot);

  // The tunnel is persistent infrastructure, not a map root: runtime swaps must
  // never unmount it or rebuild its shell and lights.
  const tunnel = buildTunnel({ sets });
  scene.add(tunnel.root);

  const rain = createRain({ scene, camera, wet });
  scene.add(rain.group);

  const post = createComposer(renderer, scene, camera, {
    width: window.innerWidth, height: window.innerHeight, samples: params.tier.msaa,
  });

  const refl = new PlanarReflection({ height: 0, scale: params.tier.reflScale, samples: params.tier.reflSamples });
  wet.uReflMap.value = refl.texture;
  wet.uReflMatrix.value = refl.textureMatrix;
  // Road paint sits on the mirror plane itself, so it must not appear in the RT.
  // Rain is additive and already camera-following; mirroring it doubles the streaks
  // and puts splash rings under the wet plane they are supposed to be on top of.
  const exclusions = [ground, marks, rain.group];

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(1.4, 1.7, -1.6);
  controls.enableDamping = true;
  controls.dampingFactor = 0.055;
  controls.minDistance = 2.2;
  controls.maxDistance = 68;
  controls.maxPolarAngle = Math.PI * 0.56;
  controls.minPolarAngle = 0.12;
  controls.panSpeed = 0.6;
  controls.rotateSpeed = 0.58;
  controls.zoomSpeed = 0.8;

  // ---- camera presets -------------------------------------------------------
  // Each entry is a pair of eye/target points rather than an orbit radius, so the
  // same tween works from either camera mode.
  // Absolute eye/target points, as before, plus two that sit inside the corner block
  // — 7.10 is 3F's 5.92 slab plus a seated eye, and the walker's storey filter is
  // what makes that number land on the right floor instead of under the building.
  const presets = [
    { id: 'corner', label: '街角全景', note: '招牌、贩卖机与斑马线同框', pos: [-9.2, 2.7, 17.5], tgt: [1.4, 1.7, -1.6] },
    { id: 'front', label: '正面招牌', note: 'ヨリミチ・マート 24H 灯箱', pos: [2.6, 2.1, 13.0], tgt: [2.0, 3.1, 0.4] },
    { id: 'door', label: '自动门', note: '走近会开门并触发迎客音', pos: [4.3, 1.62, 4.4], tgt: [4.3, 1.5, -1.2] },
    { id: 'inside', label: '店内', note: '货架与收银台', pos: [1.2, 1.62, -3.4], tgt: [-3.4, 1.35, -6.6] },
    { id: 'vending', label: '贩卖机', note: '三套独立程序化贴图', pos: [-4.6, 1.75, 5.4], tgt: [-4.85, 1.5, 0.6] },
    { id: 'cross', label: '斑马线', note: '低机位看行灯与积水', pos: [3.2, 0.9, 12.4], tgt: [2.8, 0.7, 6.2] },
    { id: 'water', label: '水面特写', note: '反射管线的主角视角', pos: [-1.6, 0.42, 8.6], tgt: [2.4, 1.1, 1.2] },
    {
      id: 'home',
      label: '公寓入口',
      note: '里路、門灯与 301 的窗',
      // The 1.40 m 裏通 is too narrow to photograph from inside: parked at x -7.55 the
      // eye sits 0.85 m off the 外壁 and the whole 玄関 is a blur of grazing concrete.
      // Standing in the store's 後場 instead looks back down the alley mouth, so the
      // 門灯 pool, the 表札 and the lit 掃き出し窓 over the balcony are all in one shot.
      pos: [0.6, 1.72, -10.35],
      tgt: [-8.5, 2.9, -11.6],
    },
    {
      id: 'room',
      label: '301 自室',
      note: '主角的家，窗外是便利店',
      // From the 玄関 side of the room, looking back across the 机 toward the glass.
      // Standing in the middle of the flat — the old framing — put the camera 0.6 m
      // from the 掃き出し窓, so the frame was a wall on the right and a railing on the
      // left with no room in it at all. Pulled to the north-west corner instead: the
      // kitchen and the desk are in the foreground, the 桜の 枡 and the store's west
      // 壁 are both inside the same 50° cone, and the window reads as the reason the
      // room has a lamp on.
      pos: [-14.62, 7.72, -14.10],
      tgt: [-10.60, 6.95, -10.60],
      fov: 50,
    },
    {
      id: 'window',
      label: '301 窗外',
      note: '从窗前看回去：便利店西墙与桜の枡',
      // Standing at the 掃き出し窓, which is the shot the whole 3F 平面 was placed to
      // earn: the store's lit west 壁 fills the right sash and the 桜の 枡 — still an
      // empty plot of wet 防水シート, the tree comes later — sits in the same cone so
      // the sightline does not have to move when it does.
      pos: [-11.30, 7.54, -10.96],
      tgt: [-7.79, 6.94, -3.77],
      fov: 48,
    },
    { id: 'garden', label: '樱花后院', note: '雨中的樱花与木座秋千', pos: [-19.0, 5.1, 4.5], tgt: [-11.4, 4.3, -5.0], fov: 50 },
    { id: 'swing', label: '木座秋千', note: '步行碰触木座，让秋千自然摆动', pos: [-14.9, 1.65, -5.0], tgt: [-12.6, 1.1, -7.6], fov: 48 },
  ];

  const tween = { on: false, t: 0, t0: 0, dur: 0.9, fromPos: new Vector3(), toPos: new Vector3(), fromTgt: new Vector3(), toTgt: new Vector3(), fromFov: 50, toFov: 50 };
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

  function applyPreset(p) {
    if (!p) return;
    if (carRide?.driving && !carRide.setMode(false)) {
      flashBadge('请先驶到开阔位置再切换视角');
      return;
    }
    snackInteraction?.cancel();
    catInteraction?.cancel();
    if (swingRide?.riding) swingRide.exit();
    if (walk.walking) walk.enable(false);
    // Preset y values are absolute, which the loop's terrain floor can only check
    // once the tween has landed: that guard reads the surface under the camera's
    // *current* height, so aiming it at a hand-typed 7.10 while the eye is still on
    // the pavement resolves the wrong storey and clamps the shot to the 1F slab.
    tween.fromPos.copy(camera.position);
    tween.fromTgt.copy(controls.target);
    tween.toPos.set(p.pos[0], p.pos[1], p.pos[2]);
    tween.toTgt.set(p.tgt[0], p.tgt[1], p.tgt[2]);
    tween.fromFov = camera.fov;
    tween.toFov = p.fov || tween.fromFov;
    tween.t0 = performance.now();
    tween.t = 0;
    tween.on = true;
    controls.enabled = false;
    flashBadge(p.label);
  }

  function stepTween(now) {
    if (!tween.on) return;
    // Wall clock, not the frame delta: the loop clamps dt to 0.06, which would
    // stretch a 0.9 s move to several seconds whenever the tab is starved.
    tween.t = (now - tween.t0) / tween.dur;
    const k = ease(Math.min(1, tween.t));
    camera.position.lerpVectors(tween.fromPos, tween.toPos, k);
    controls.target.lerpVectors(tween.fromTgt, tween.toTgt, k);
    // The 301 shots are framed as a pair: the wide one needs 50° to get the 床 into
    // the foreground at all, and the default 37 is a telephoto that only shows the
    // 機 and the glass. Without this line a preset's fov is silently ignored.
    camera.fov = tween.fromFov + (tween.toFov - tween.fromFov) * k;
    camera.updateProjectionMatrix();
    camera.lookAt(controls.target);
    // No controls.update() in here: with damping on, OrbitControls recomputes the
    // camera from its own spherical offset every call and would drag it back off
    // the tween path. One update at the end is enough to re-sync its state.
    if (tween.t >= 1) { tween.on = false; controls.enabled = true; controls.update(); }
  }

  // Entering walk mode during a preset move used to capture a mid-tween eye
  // position and fov, while stepTween kept driving the camera and later handed
  // OrbitControls back under the walker. Land the preset first.
  function finishTween() {
    if (!tween.on) return;
    tween.on = false;
    camera.position.copy(tween.toPos);
    controls.target.copy(tween.toTgt);
    camera.fov = tween.toFov;
    camera.updateProjectionMatrix();
    camera.lookAt(controls.target);
    controls.enabled = true;
    controls.update();
  }

  let badgeTimer = 0;
  function flashBadge(text) {
    if (!dom.badge) return;
    dom.badge.textContent = text;
    dom.badge.dataset.show = '1';
    badgeTimer = 1.6;
  }

  function applyQuality() {
    const t = params.tier;
    const dpr = Math.min(window.devicePixelRatio || 1, t.pixelRatio);
    stage.setPixelRatio(dpr);
    const { w, h } = stage.size;
    post.setSize(w, h, dpr);
    post.setSamples(t.msaa);
    refl.configure(t.reflScale, t.reflSamples);
    refl.everyN = t.reflEvery || 1;
    refl.setSize(w * dpr, h * dpr);
    lights.setShadowResolution(t.shadow, t.shadowLights);
    // The one place the baked shadow maps genuinely go stale: the resolution and the
    // number of casters both just changed, and setShadowResolution throws the maps away.
    renderer.shadowMap.needsUpdate = true;
    wet.uLayers.value = t.ripples;
    rain.configure(t);
    for (const m of ground.userData.materials ? Object.values(ground.userData.materials) : []) {
      m.needsUpdate = true;
    }
  }

  // Hysteresis so the auto tier cannot oscillate: it waits for a sustained window
  // of bad frames before stepping down, and only climbs when the frame budget is
  // comfortably free for a long stretch.
  let aqLow = 0;
  let aqHigh = 0;
  function autoQuality() {
    if (!params.autoQuality) { aqLow = 0; aqHigh = 0; return; }
    // Below 10 fps the reading is a stall or a resumed tab, not a machine that is
    // behind; no one watches a scene at that rate long enough to tune for it.
    if (params.fps > 0 && params.fps < 10) return;
    const order = ['low', 'medium', 'high'];
    const i = order.indexOf(params.quality);
    if (params.fps > 0 && params.fps < 26) { aqLow++; aqHigh = 0; } else if (params.fps > 58) { aqHigh++; aqLow = 0; } else { aqLow = 0; aqHigh = 0; }
    if (aqLow > 8 && i > 0) { params.setQuality(order[i - 1]); aqLow = 0; flashBadge(`自动降档 → ${order[i - 1]}`); }
    if (aqHigh > 30 && i < order.length - 1) { params.setQuality(order[i + 1]); aqHigh = 0; flashBadge(`自动升档 → ${order[i + 1]}`); }
  }

  // Coming back from a backgrounded tab hands the loop one enormous frame; the
  // window that follows it is not representative either. Discard the evidence.
  document.addEventListener('visibilitychange', () => {
    aqLow = 0;
    aqHigh = 0;
    fpsAcc = 0;
    fpsFrames = 0;
    if (document.hidden) void audio.suspend().catch(() => {});
    else if (params.audio) {
      void audio.resume().catch(() => {
        params.set('audio', false);
        audio.enable(false);
        syncParams();
      });
    }
  });

  function syncParams() {
    wet.uWetness.value = params.wetness;
    wet.uPuddle.value = params.puddle;
    wet.uRipple.value = params.ripple;
    wet.uRainRate.value = 0.15 + params.rain * 0.85;
    rain.setIntensity(params.rain);
    // params.wind is a 0..1 slider; setWind is signed, so the neutral point of the
    // slider is a light drift rather than dead calm.
    rain.setWind(params.wind);
    wet.uReflStrength.value = params.reflect ? params.reflStrength : 0;
    wet.uReflBlur.value = 0.2 + params.reflBlur * 1.5;
    wet.uReflDistort.value = 0.35 + params.ripple * 1.25;
    wet.uAspect.value = stage.size.w / Math.max(1, stage.size.h);
    refl.enabled = params.reflect;

    const neonFog = mapRuntime?.activeId === 'neon';
  scene.fog.density = (neonFog ? 0.0045 : 0.0065) + params.fog * (neonFog ? 0.016 : 0.026);
    scene.environmentIntensity = 0.16 + params.wetness * 0.3;

    const u = post.look.uniforms;
    u.uExposure.value = params.exposure;
    u.uJapan.value = params.japan;
    u.uGrain.value = params.grain;
    u.uVignette.value = params.vignette;
    u.uAberration.value = params.aberration;
    post.bloom.strength = params.bloom * 1.35;
    post.bloom.threshold = params.bloomThreshold;
    // The droplet refraction layer was authored but never driven; tie it to the
    // switch and to how hard it is actually raining.
    u.uLensAmt.value = params.lensRain ? 0.35 + params.rain * 0.55 : 0;

    audioWeatherState.wetness = params.wetness;
    audio.setRain(params.rain);
    audio.setWind(params.wind);
    audio.setVolume(params.volume);
    hotspots.enabled = params.hotspots;

    const L = params.lit;
    for (const l of lights.sets.signage) l.intensity = l.userData.base * L.signage;
    for (const l of lights.sets.interior) l.intensity = l.userData.base * L.interior;
    for (const l of lights.sets.street) l.intensity = l.userData.base * L.street;
    for (const l of lights.sets.vending) l.intensity = l.userData.base * L.vending;
    for (const l of lights.sets.signal) l.intensity = l.userData.base * L.signal;
    // 住宅 has no mirror in the store rig: without this line the flat stays lit
    // at full strength no matter where the 灯光 slider is.
    for (const l of lights.sets.home) l.intensity = l.userData.base * L.home;
    for (const l of lights.sets.cafe) l.intensity = l.userData.base * L.cafe;
  }

  for (const list of Object.values(lights.sets)) {
    for (const l of list) l.userData.base = l.intensity;
  }

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    stage.applySize(w, h);
    applyQuality();
    syncParams();
  }
  window.addEventListener('resize', resize);

  params.on((key) => {
    if (key === 'quality') { applyQuality(); }
    syncParams();
  });

  // ---- interaction layer ----------------------------------------------------
  // Built before the first resize()/syncParams() pass, because syncParams reads
  // audio and hotspots; the loop would otherwise hit them while still in TDZ.
  const audio = createAudio();
  function enableAudio(on) {
    if (!audio.enable(on)) {
      params.set('audio', false);
      return false;
    }
    if (on) {
      void audio.resume().catch(() => {
        params.set('audio', false);
        audio.enable(false);
        syncParams();
      });
    }
    return true;
  }
  // Started below, after every const that syncParams() reads (audioWeatherState,
  // hotspots) exists. Enabling here and failing (no AudioContext, blocked iframe)
  // emits `audio=false`, which synchronously re-enters syncParams and used to hit
  // those bindings while still in their TDZ.
  let audioGesturePending = params.audio;
  const unlockAudio = () => {
    if (!audioGesturePending) return;
    audioGesturePending = false;
    if (params.audio) {
      void audio.resume().catch(() => {
        params.set('audio', false);
        audio.enable(false);
        syncParams();
      });
    }
  };
  window.addEventListener('pointerdown', unlockAudio, { capture: true, once: true });
  window.addEventListener('keydown', unlockAudio, { capture: true, once: true });
  const audioDriveState = {
    active: false, speedKmh: 0, throttle: 0, boost: false,
    handbrake: false, reverse: false, drifting: false,
  };
  const audioWeatherState = { wetness: params.wetness };
  let swingRide = null;
  let snackInteraction = null;
  let catInteraction = null;
  let car = null;
  let carPhysics = null;
  let carRide = null;
  let driftEffects = null;
  const driftEffectsState = {};
  let mapRuntime = null;
  let tunnelTransition = null;
  function hint() {
    dom.hint.innerHTML = carRide?.prompt
      || catInteraction?.prompt
      || snackInteraction?.prompt
      || (swingRide?.riding
        ? '乘坐秋千 · <kbd>S</kbd> 蹬摆 · <kbd>F</kbd> / <kbd>Esc</kbd> 下车 · 鼠标环绕'
        : snackInteraction?.near
          ? '<kbd>F</kbd> 拾取零食 · WASD 移动 · Shift 跑'
          : swingRide?.near
            ? '<kbd>F</kbd> 乘坐秋千 · WASD 移动 · Shift 跑'
            : !walk.walking
              ? '拖拽旋转 · 滚轮缩放 · <kbd>W</kbd> 进入步行模式'
              : walk.view === 'third'
                ? 'WASD 移动 · Shift 跑 · 鼠标绕人 · <kbd>V</kbd> 第一人称 · <kbd>Esc</kbd> 退出'
                : 'WASD 移动 · Shift 跑 · 鼠标转向 · <kbd>V</kbd> 第三人称 · <kbd>Esc</kbd> 退出');
  }
  const walk = createWalk({
    camera, controls, store, residence, dom, audio,
    extraBlockers: [...(ground.userData.blockers || []), ...swing.group.userData.blockers, ...catCafe.blockers],
    extraDoorBlockers: catCafe.doorBlockers,
    onModeChange: (m) => {
      params.mode = m;
      hint();
      flashBadge(m === 'walk' ? '步行模式 · Esc 退出' : '轨道模式');
    },
  });

  // The character is a 10 MB rig and the scene is interactive in well under a
  // second, so she is not awaited: pressing W before she lands simply gives the
  // first-person controller that existed first, and nothing has to be re-armed
  // afterwards because the walk controller resolves the view every frame.
  let avatar = null;
  createAvatar().then((av) => {
    avatar = av;
    av.show(false);
    scene.add(av.root);
    walk.attachAvatar(av);
    if (cats.length) catInteraction = createCatInteraction({
      cats, avatar: av, scene,
      canInteract: () => walk.walking && insideCatCafe,
      onStart: () => snackInteraction?.cancel(),
    });
    // Debug handle for the gait: read the body's world pose and the planner's
    // feet from the console without a rebuild.
    window.__dbg = { av, walk, scene, camera, renderer };
    // Baked shadow maps predate her, so the one frame she appears is the one frame
    // the map has to be re-rendered or she walks on a shadow left somewhere else.
    renderer.shadowMap.needsUpdate = true;
    console.info(`[avatar] bind ${(av.measured.native * 100).toFixed(1)} cm · `
      + `head top ${av.measured.headTop.toFixed(2)} m · `
      + `gait @drawcall/animate · ${(av.measured.curved)} materials curved`);
    flashBadge('人物就位 · V 切换视角');
  }).catch((err) => console.warn('[avatar] load failed:', err));

  swingRide = createSwingRide({
    swing, walk, camera, controls, avatar: () => avatar,
    onChange: ({ riding, near }) => {
      hint();
      if (riding) flashBadge('已坐上秋千 · S 蹬摆 · F 下车');
      else if (near) flashBadge('F 乘坐秋千');
    },
  });

  snackInteraction = createSnackInteraction({
    store, walk, avatar: () => avatar,
    onChange: hint,
  });

  loadCar().then(async (model) => {
    car = model;
    scene.add(car);
    carPhysics = createCarPhysics({
      geometry: car.userData.geometry,
      colliders: [
        ...store.userData.blockers,
        ...(residence.userData.blockers || []),
        ...swing.group.userData.blockers,
        ...catCafe.blockers,
      ],
      doorBlockers: [...store.userData.doorBlockers, ...catCafe.doorBlockers],
    });
    driftEffects = createDriftEffects({ scene });
    carRide = createCarRide({
      car, physics: carPhysics, walk, camera, controls,
      avatar: () => avatar, swingRide, snackInteraction,
      onDriveStart: () => catInteraction?.cancel(),
      onChange: ({ driving, near }) => {
        params.mode = driving ? 'drive' : walk.walking ? 'walk' : 'orbit';
        hint();
        if (driving) flashBadge('驾驶模式 · C 切换相机');
        else if (near) flashBadge('F 驾驶车辆');
      },
    });
    mapRuntime = createMapRuntime({
      scene, physics: carPhysics,
      persistentColliders: tunnel.colliders,
      loaders: {
        neon: () => import('./world/maps/neon-district.js')
          .then(({ createNeonDistrict }) => createNeonDistrict({ sets })),
      },
      onChange: ({ id }) => {
        lights.setMapFocus(id);
        syncParams();
        renderer.shadowMap.needsUpdate = true;
        carRide.setExitAllowed(id === 'base');
        hint();
      },
    });
    mapRuntime.register('base', {
      id: 'base', name: 'Mlife', root: baseMapRoot,
      physics: {
        spawn: SITE.car.spawn,
        colliders: [
          ...store.userData.blockers,
          ...(residence.userData.blockers || []),
          ...swing.group.userData.blockers,
        ...catCafe.blockers,
        ],
        includeFixtures: true,
      },
      bounds: SITE.bounds,
      reflectionExclusions: [ground, marks],
    });
    await mapRuntime.activate('base');
    tunnelTransition = createTunnelTransition({
      runtime: mapRuntime, carRide, physics: carPhysics, overlay: dom.mapFade,
    });
    try {
      await mapRuntime.load('neon');
    } catch (error) {
      console.warn('[map] neon preload failed; base map remains playable', error);
    }
    renderer.shadowMap.needsUpdate = true;
    flashBadge('车辆就位 · F 驾驶');
    console.info('[car] GrayBlackFerrari ready · Cannon RaycastVehicle');
  }).catch((err) => console.warn('[car] load failed:', err));

  const hotspots = createHotspots({
    camera, dom, enabled: params.hotspots,
    onSelect: (s) => { if (s.preset) applyPreset(presets.find((p) => p.id === s.preset)); },
  });

  createPanel({
    presets,
    onPreset: applyPreset,
    onMode: (m) => {
      if (!m) {
        snackInteraction?.cancel();
        catInteraction?.cancel();
      }
      const wantWalk = m === 'walk';
      // setMode(true) refuses while the car cannot find a legal exit (neon map,
      // tunnel, blocked geometry). Enabling walking anyway left the player both
      // driving and walking, with two controllers fighting over the camera.
      if (wantWalk && carRide && !carRide.setMode(true)) { hint(); return; }
      if (!wantWalk) carRide?.setMode(false);
      swingRide.setMode(wantWalk);
      hint();
    },
    onAudio: (on) => enableAudio(on),
  });

  if (params.audio) enableAudio(true);
  audio.setVolume(params.volume);
  audio.setRain(params.rain);
  audio.setWind(params.wind);

  resize();

  window.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (carRide?.handleKey(e)) return;
    if (catInteraction?.handleKey(e.key)) {
      e.preventDefault();
      hint();
      return;
    }
    const k = e.key;
    if (k === 'f' || k === 'F') {
      if (catInteraction?.active) {
        e.preventDefault();
        return;
      }
      if (snackInteraction?.state) {
        if (!e.repeat) snackInteraction.interact();
        e.preventDefault();
        return;
      }
      if (!e.repeat && snackInteraction?.interact()) {
        catInteraction?.cancel();
        e.preventDefault();
        hint();
        return;
      }
    }
    if (swingRide?.handleKey(e)) return;
    if (k === 'w' || k === 'W') {
      // In walk mode W is throttle, so the toggle only lives on the way in.
      // walk.js's own keydown listener already ran for this event while it was
      // disabled (or was added too late to see it), so seed the held key here or
      // the first step waits for OS key-repeat / a second press.
      if (!walk.walking) { finishTween(); walk.enable(true); walk.hold('w'); }
    }
    if (k === 'r' || k === 'R') applyPreset(presets[0]);
    if (k === 'p' || k === 'P') {
      const on = !params.audio;
      params.set('audio', on);
      enableAudio(on);
    }
    // Go through params: every emit runs syncParams(), which rewrites
    // hotspots.enabled from params.hotspots. Toggling the layer directly made
    // the next slider move silently switch the markers back on.
    if (k === 'o' || k === 'O') params.set('hotspots', !params.hotspots);
    if (k === 'v' || k === 'V') {
      if (!walk.hasAvatar) return;
      flashBadge(walk.toggleView() === 'third' ? '第三人称' : '第一人称');
      hint();
    }
  });
  window.addEventListener('keyup', (e) => {
    carRide?.handleKeyUp(e);
  });

  const clock = new Clock();
  let time = 0;
  let fpsAcc = 0;
  let fpsFrames = 0;
  let gardenShadowElapsed = 0;
  let gardenWasMoving = false;

  // The mirrored pass renders the entire street a second time, and it only has to keep
  // up with the eye. Once the camera has settled, the cached texture is already exactly
  // right: the water motion a still frame shows comes from the ripple normal evaluated
  // at sample time in the ground shader, not from the render target. So an idle camera
  // can afford one refresh in six and hand the rest of that budget back. Any movement
  // at all drops straight back to the tier cadence on the very next frame.
  const prevEye = new Vector3().setScalar(Number.POSITIVE_INFINITY);
  const prevTgt = new Vector3().setScalar(Number.POSITIVE_INFINITY);
  let stillFor = 0;
  let wasStill = false;
  function tuneReflection(dt) {
    const moved = prevEye.distanceToSquared(camera.position) + prevTgt.distanceToSquared(controls.target);
    prevEye.copy(camera.position);
    prevTgt.copy(controls.target);
    // 0.2 mm of travel, which is under a deliberate orbit gesture and under the tail of
    // the damping, so the easing has to finish before the pass counts as idle.
    stillFor = moved < 4e-8 ? stillFor + dt : 0;
    const still = stillFor > 0.34;
    refl.everyN = still ? Math.max(params.tier.reflEvery, 6) : params.tier.reflEvery;
    // Leaving idle, the next frame must be a rendering frame rather than one the modulo
    // skips, or the first thing the user drags past is a stale mirror.
    if (!still && wasStill) refl.frame = -1;
    wasStill = still;
  }

  function updateDriveHud() {
    const active = !!carRide?.driving;
    dom.driveHud.dataset.hidden = active ? '0' : '1';
    dom.driveHud.setAttribute('aria-hidden', active ? 'false' : 'true');
    if (!active) return;
    const speed = carRide.speedKmh;
    dom.driveSpeed.textContent = String(Math.round(Math.abs(speed)));
    dom.driveGear.textContent = carRide.handbrake && Math.abs(speed) < 1
      ? 'P' : speed < -1 ? 'R' : Math.abs(speed) < 1 ? 'N' : 'D';
    dom.driveCamera.textContent = {
      chase: '追尾相机', hood: '引擎盖相机', orbit: '环绕相机',
    }[carRide.cameraMode];
    const mapName = mapRuntime?.active?.name || 'Mlife';
    if (dom.driveMap.textContent !== mapName) dom.driveMap.textContent = mapName;
    const boosting = carRide.boosting && carRide.throttle > 0 && !carRide.reverse;
    dom.driveBoost.dataset.on = boosting ? '1' : '0';
    const telemetry = carPhysics?.driftTelemetry;
    const drifting = !!telemetry?.drifting;
    const driftText = drifting
      ? `DRIFT ${Math.min(100, Math.round(Math.abs(telemetry.slipAngle) * 180 / Math.PI))}°`
      : 'DRIFT';
    if (dom.driveDrift.textContent !== driftText) dom.driveDrift.textContent = driftText;
    dom.driveDrift.dataset.on = drifting ? '1' : '0';
    dom.driveRoute.textContent = carRide.routeHint;
    dom.driveRoute.hidden = !carRide.routeHint;
    dom.driveThrottle.style.transform = `scaleX(${Math.min(1, Math.abs(carRide.throttle))})`;
  }

  renderer.setAnimationLoop(() => {
    // The clamp is for the simulation: a 400 ms hitch after a tab switch must not
    // teleport the walker or freeze the rain solid. It must never reach the frame
    // counter, though, or the readout saturates at 1/0.06 = 17 fps and autoQuality
    // cannot see that the machine is already behind it.
    const dtRaw = clock.getDelta();
    const dt = Math.min(dtRaw, 0.06);
    time += dt;
    stepTween(performance.now());
    walk.update(dt);
    const baseActive = !mapRuntime || mapRuntime.activeId === 'base';
    const body = walk.getBodyState();
    const focus = walk.walking ? body : camera.position;
    insideCatCafe = baseActive && isInsideCatCafe(focus);
    if (insideCatCafe !== sceneCulled) {
      setSceneCulling(sceneCullables, insideCatCafe);
      sceneCulled = insideCatCafe;
    }
    if (baseActive) {
      sakura.update(dt, time, params.wind);
      const contact = swing.update(dt, body, params.wind);
      walk.applyDisplacement(contact.x, contact.z);
      swingRide?.update(dt);
      catCafe.update(dt, focus);
      for (const variant of cats) variant.update(dt, body);
      catInteraction?.update(dt, body);
    }
    snackInteraction?.update(dt, { blocked: !!swingRide?.riding });
    carRide?.update(dt);
    if (driftEffects) {
      const active = carRide?.driving && !carRide.transitionLocked;
      driftEffectsState.chassis = active ? carPhysics.chassis : null;
      driftEffectsState.vehicle = active ? carPhysics.vehicle : null;
      driftEffectsState.telemetry = active ? carPhysics.driftTelemetry : null;
      driftEffects.update(dt, driftEffectsState);
    }
    if (tunnelTransition) {
      // Loading is intentionally frame-driven and never awaited in the render loop.
      tunnelTransition.update(dt).catch((err) => console.error('[map] transition failed:', err));
    }
    updateDriveHud();
    gardenShadowElapsed += dt;
    // Two things move in a scene whose shadow maps are otherwise baked: the swing
    // and, now, the character. One gate serves both, at the same 7 Hz the swing was
    // already living on, and the trailing edge re-bakes on the frame she stops so
    // the shadow she leaves behind is the one under her feet.
    const carMoving = !!carPhysics && (
      carPhysics.chassis.velocity.lengthSquared() > 0.0025
      || carPhysics.chassis.angularVelocity.lengthSquared() > 0.0025
    );
    const moversActive = (baseActive && (swing.moving || swingRide?.riding))
      || walk.avatarMoving || carMoving;
    if ((moversActive && gardenShadowElapsed >= 0.14) || (gardenWasMoving && !moversActive)) {
      renderer.shadowMap.needsUpdate = true;
      gardenShadowElapsed = 0;
    }
    gardenWasMoving = moversActive;
    if (!walk.walking && !tween.on && !carRide?.driving) controls.update();
    // The polar cap is sphere-relative, so a look-up at the fascia or a grazing
    // pass over the asphalt both want phi > 90 deg and the cap has to stay loose.
    // The real guard is this terrain floor: the eye never drops under the surface
    // directly beneath it.
    if (!walk.walking && !carRide?.driving) {
      const floor = walk.terrainY(camera.position.x, camera.position.z) + 0.3;
      if (camera.position.y < floor) {
        camera.position.y = floor;
        camera.lookAt(controls.target);
      }
    }
    wet.uTime.value = time;
    post.look.uniforms.uTime.value = time;
    props.userData.signal.setPhase(time);
    rain.update(dt, time);
    audio.update(dt, audioWeatherState);
    const driving = !!carRide?.driving;
    audioDriveState.active = driving;
    audioDriveState.speedKmh = driving ? carRide.speedKmh : 0;
    audioDriveState.throttle = driving ? carRide.throttle : 0;
    audioDriveState.boost = driving && carRide.throttle > 0 && !carRide.reverse && carRide.boosting;
    audioDriveState.handbrake = driving && carRide.handbrake;
    audioDriveState.reverse = driving && carRide.reverse;
    audioDriveState.drifting = driving && !!carPhysics?.drifting;
    const chassisX = driving && carPhysics ? carPhysics.chassis.position.x : Number.NaN;
    audio.setTunnel(tunnelEnclosure(chassisX, SITE.tunnel));
    audio.setDrive(audioDriveState, dt);
    tuneReflection(dt);
    if (moversActive) refl.everyN = insideCatCafe ? 4 : params.tier.reflEvery;
    const reflectionHeight = mapRuntime?.activeId === 'neon'
      ? neonGroundHeight(camera.position.x)
      : 0;
    refl.height = reflectionHeight;
    for (const material of Object.values(mapRuntime?.active?.root.userData.materials || {})) {
      setWetReflectionHeight(material, reflectionHeight);
    }
    // Ground and paint must never mirror themselves. Map roots supply their own
    // exclusions, so a lazy-loaded wet road is protected on its very first frame.
    exclusions.length = 0;
    exclusions.push(ground, marks, rain.group);
    for (const object of tunnel.reflectionExclusions || []) exclusions.push(object);
    if (cat) exclusions.push(cat.root);
    for (const object of catCafe.reflectionExclusions || []) exclusions.push(object);
    for (const object of mapRuntime?.active?.reflectionExclusions || []) {
      if (!exclusions.includes(object)) exclusions.push(object);
    }
    refl.update(renderer, scene, camera, exclusions);
    hotspots.update(stage.size.w, stage.size.h);
    renderer.info.reset();
    post.composer.render();

    if (badgeTimer > 0) {
      badgeTimer -= dt;
      if (badgeTimer <= 0 && dom.badge) dom.badge.dataset.show = '0';
    }

    // A frame longer than 0.6 s is the scheduler starving the tab, not the GPU falling
    // behind: an occluded or minimised window parks rAF at roughly 1 Hz. The old 0.25 s
    // cut-off threw away the evidence of a genuinely struggling frame too, so a tab
    // actually rendering at 4 fps reported 25, and autoQuality was tuning on a number
    // that had been filtered to look healthy.
    if (!document.hidden && dtRaw < 0.6) {
      fpsAcc += dtRaw;
      fpsFrames++;
    }
    if (fpsAcc > 0.5) {
      params.fps = Math.round(fpsFrames / fpsAcc);
      dom.fps.textContent = String(params.fps);
      dom.calls.textContent = `${renderer.info.render.calls} calls · ${renderer.info.render.triangles.toLocaleString()} tri · refl ${refl.renderTarget.width}×${refl.renderTarget.height}`;
      autoQuality(dt);
      fpsAcc = 0;
      fpsFrames = 0;
    }
  });

  setStatus(usedFallback.length ? `部分素材回退：${usedFallback.join('/')}` : '就绪', 1);
  setTimeout(() => { dom.loader.dataset.done = '1'; }, 260);

  window.__scene = {
    stage, scene, camera, controls, refl, post, ground, marks, store, props, residence,
    baseMapRoot, tunnel, catCafe, cat, cats,
    get catInteraction() { return catInteraction; },
    get mapRuntime() { return mapRuntime; },
    get tunnelTransition() { return tunnelTransition; },
    sakura, swing, swingRide, snackInteraction, rain, lights, params, wet, sets,
    syncParams, applyQuality, walk, audio, hotspots, presets, applyPreset,
    get avatar() { return avatar; },
    get car() { return car; },
    get carPhysics() { return carPhysics; },
    get carRide() { return carRide; },
    get driftEffects() { return driftEffects; },
  };
}

boot().catch((err) => {
  console.error(err);
  dom.status.textContent = `启动失败：${err.message}`;
  dom.fill.style.background = '#ff6b6b';
});
