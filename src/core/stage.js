import {
  Color, FogExp2, NoToneMapping, PCFSoftShadowMap, PerspectiveCamera, Scene,
  SRGBColorSpace, WebGLRenderer,
} from 'three';

export const NIGHT_SKY = 0x070b14;

export function createStage(canvasEl, { fov = 37, near = 0.08, far = 420 } = {}) {
  const renderer = new WebGLRenderer({
    canvas: canvasEl,
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  // Shadows are baked, not simulated. Every shadow caster in this scene is static
  // geometry (kerbs, the shell, poles, railings, parked bikes, cardboard) — the sliding
  // door leaves and the merchandise are explicitly non-casting, the rain is a points
  // cloud, and the two shadow projectors are fixed-position with a fixed target. So the
  // depth pass has the same answer every frame, and three re-derives it on every
  // renderer.render() call: once for the main view and again for the planar reflection,
  // two 2048² maps apiece. Measured at 8 ms per update on the iGPU, i.e. most of the
  // frame, for work that is provably redundant. main.js sets needsUpdate once per
  // quality change instead, which is the only thing that really mutates these maps.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.info.autoReset = false;
  renderer.setClearColor(NIGHT_SKY, 1);

  const scene = new Scene();
  scene.background = new Color(NIGHT_SKY);
  scene.fog = new FogExp2(0x0b1424, 0.019);

  const camera = new PerspectiveCamera(fov, 1, near, far);
  camera.position.set(-9.2, 2.7, 17.5);
  camera.lookAt(1.6, 1.9, -2);

  let vw = 1;
  let vh = 1;
  let pixelRatio = 1;

  return {
    renderer,
    scene,
    camera,
    setPixelRatio(r) {
      pixelRatio = r;
      renderer.setPixelRatio(r);
      this.applySize(vw, vh);
    },
    applySize(w, h) {
      vw = w; vh = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    get size() { return { w: vw, h: vh, dpr: pixelRatio }; },
    setFogDensity(d) { scene.fog.density = d; },
  };
}
