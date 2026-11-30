import {
  ClampToEdgeWrapping, HalfFloatType, LinearFilter, Matrix4, PerspectiveCamera,
  Plane, RGBAFormat, Vector3, Vector4, WebGLRenderTarget,
} from 'three';

const normal = new Vector3(0, 1, 0);
const planePos = new Vector3();
const cameraWorldPosition = new Vector3();
const view = new Vector3();
const target = new Vector3();
const lookAtPosition = new Vector3();
const clipPlane = new Vector4();
const q = new Vector4();
const rotationMatrix = new Matrix4();
const reflectorPlane = new Plane();
const BIAS = new Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0,
);

// Mirrored render of the scene about a horizontal plane, consumed by the wet
// ground shader. Math follows the proven approach in three's Reflector, with an
// oblique near plane (Lengyel) so nothing below street level leaks in.
export class PlanarReflection {
  constructor({ height = 0, scale = 0.85, samples = 4, clipBias = 0.003 } = {}) {
    this.height = height;
    this.scale = scale;
    this.clipBias = clipBias;
    this.textureMatrix = new Matrix4();
    this.virtualCamera = new PerspectiveCamera();
    this.renderTarget = new WebGLRenderTarget(4, 4, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
      samples,
    });
    this.renderTarget.texture.name = 'WetReflection';
    this.enabled = true;
    this.frame = 0;
    this.everyN = 1;
  }

  get texture() { return this.renderTarget.texture; }

  configure(scale, samples) {
    this.scale = scale;
    if (this.renderTarget.samples !== samples) {
      this.renderTarget.samples = samples;
      this.renderTarget.dispose();
    }
    this._dirty = true;
  }

  setSize(width, height) {
    const w = Math.max(4, Math.round(width * this.scale));
    const h = Math.max(4, Math.round(height * this.scale));
    if (this.renderTarget.width !== w || this.renderTarget.height !== h) {
      this.renderTarget.setSize(w, h);
    }
  }

  update(renderer, scene, camera, exclusions = []) {
    if (!this.enabled) return false;
    this.frame++;
    camera.updateMatrixWorld();

    planePos.set(0, this.height, 0);
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(planePos, cameraWorldPosition);
    if (view.dot(normal) > 0) return false;
    view.reflect(normal).negate().add(planePos);

    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);
    target.subVectors(planePos, lookAtPosition).reflect(normal).negate().add(planePos);

    const vCam = this.virtualCamera;
    vCam.copy(camera);
    vCam.position.copy(view);
    vCam.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal).normalize();
    vCam.lookAt(target);
    vCam.updateMatrixWorld();
    vCam.matrixWorldInverse.copy(vCam.matrixWorld).invert();
    vCam.projectionMatrix.copy(camera.projectionMatrix);

    this.textureMatrix.copy(BIAS);
    this.textureMatrix.multiply(vCam.projectionMatrix);
    this.textureMatrix.multiply(vCam.matrixWorldInverse);

    reflectorPlane.setFromNormalAndCoplanarPoint(normal, planePos);
    reflectorPlane.applyMatrix4(vCam.matrixWorldInverse);
    clipPlane.set(
      reflectorPlane.normal.x, reflectorPlane.normal.y,
      reflectorPlane.normal.z, reflectorPlane.constant,
    );
    const P = vCam.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + P.elements[8]) / P.elements[0];
    q.y = (Math.sign(clipPlane.y) + P.elements[9]) / P.elements[5];
    q.z = -1.0;
    q.w = (1.0 + P.elements[10]) / P.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
    P.elements[2] = clipPlane.x;
    P.elements[6] = clipPlane.y;
    P.elements[10] = clipPlane.z + 1.0 - this.clipBias;
    P.elements[14] = clipPlane.w;
    vCam.projectionMatrixInverse.copy(P).invert();

    if (this.frame % this.everyN !== 0 && this._lastGood && !this._dirty) return true;

    const hidden = [];
    for (const obj of exclusions) if (obj && obj.visible) { obj.visible = false; hidden.push(obj); }

    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevShadowNeedsUpdate = renderer.shadowMap?.needsUpdate;
    try {
      renderer.xr.enabled = false;
      renderer.setRenderTarget(this.renderTarget);
      renderer.render(scene, vCam);
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.xr.enabled = prevXr;
      if (renderer.shadowMap) renderer.shadowMap.needsUpdate = prevShadowNeedsUpdate;
      for (const obj of hidden) obj.visible = true;
    }
    this._lastGood = true;
    this._dirty = false;
    return true;
  }
}
