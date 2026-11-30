import {
  ClampToEdgeWrapping, DataTexture, HalfFloatType, LinearFilter, NoToneMapping, RGBAFormat,
  ShaderMaterial, UnsignedByteType, Vector2, WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

export function createLensDropTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  let seed = 0x51f15e;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < data.length; i += 4) {
    data[i + 1] = 128;
    data[i + 2] = 128;
    data[i + 3] = 255;
  }
  for (let drop = 0; drop < 90; drop++) {
    const cx = random() * size;
    const cy = random() * size;
    const radius = 2 + random() * 5;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(size - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(size - 1, Math.ceil(cy + radius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / radius;
        const dy = (y - cy) / radius;
        const distance = Math.hypot(dx, dy);
        if (distance >= 1) continue;
        const mask = (1 - distance) ** 2;
        const offset = (y * size + x) * 4;
        data[offset] = Math.max(data[offset], Math.round(mask * 255));
        data[offset + 1] = Math.max(0, Math.min(255, Math.round(128 + dx * 96 * mask)));
        data[offset + 2] = Math.max(0, Math.min(255, Math.round(128 + dy * 96 * mask)));
      }
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

const LookShader = {
  name: 'NightLook',
  uniforms: {
    tDiffuse: { value: null },
    uExposure: { value: 1 },
    uJapan: { value: 0.66 },
    uGrain: { value: 0.5 },
    uVignette: { value: 0.55 },
    uAberration: { value: 0.5 },
    uTime: { value: 0 },
    uResolution: { value: new Vector2(1920, 1080) },
    uLensDrops: { value: null },
    uLensAmt: { value: 0 },
    uSat: { value: 1.06 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUvLook;
    void main() {
      vUvLook = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }
  `,
  fragmentShader: /* glsl */`
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform sampler2D uLensDrops;
    uniform float uExposure;
    uniform float uJapan;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uAberration;
    uniform float uTime;
    uniform float uLensAmt;
    uniform float uSat;
    uniform vec2 uResolution;
    varying vec2 vUvLook;

    vec3 aces( vec3 x ) {
      const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
      return clamp( ( x * ( a * x + b ) ) / ( x * ( c * x + d ) + e ), 0.0, 1.0 );
    }
    vec3 toSRGB( vec3 c ) {
      return mix( c * 12.92, 1.055 * pow( max( c, vec3( 0.0 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, step( vec3( 0.0031308 ), c ) );
    }
    float hash12( vec2 p ) {
      vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
      p3 += dot( p3, p3.yzx + 33.33 );
      return fract( ( p3.x + p3.y ) * p3.z );
    }

    vec3 japanLook( vec3 c, float amt ) {
      float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
      // cool lifted shadows, warm-cyan highlights: the Konishiroku-in-film-at-night curve
      vec3 shadowTint = vec3( 0.055, 0.085, 0.155 );
      vec3 highTint = vec3( 1.02, 1.005, 0.945 );
      c += shadowTint * pow( 1.0 - l, 2.2 ) * 0.42 * amt;
      c *= mix( vec3( 1.0 ), highTint, amt * smoothstep( 0.35, 1.0, l ) );
      // neon separation: push cyan/green, pull magenta out of the mid-reds
      float mx = max( c.r, max( c.g, c.b ) );
      float mn = min( c.r, min( c.g, c.b ) );
      float sat = mx - mn;
      float hueR = step( c.r, max( c.g, c.b ) );
      c = mix( c, c * vec3( 0.93, 1.05, 1.10 ), amt * hueR * 0.55 );
      c = mix( c, c * vec3( 1.06, 1.01, 0.93 ), amt * ( 1.0 - hueR ) * 0.4 * step( 0.05, sat ) );
      float l2 = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
      c = mix( vec3( l2 ), c, mix( 1.0, 1.13, amt ) * uSat );
      // soft filmic toe so blacks stay transparent-dark instead of crushed
      c = c * ( 1.0 - 0.045 * amt ) + vec3( 0.008, 0.011, 0.019 ) * amt;
      return c;
    }

    void main() {
      vec2 uv = vUvLook;
      vec2 cc = uv - 0.5;
      float r2 = dot( cc, cc );
      float ab = uAberration * 0.0042 * r2;
      vec3 col;
      col.r = texture2D( tDiffuse, uv + cc * ab ).r;
      col.g = texture2D( tDiffuse, uv ).g;
      col.b = texture2D( tDiffuse, uv - cc * ab ).b;

      col = aces( col * uExposure );

      if ( uLensAmt > 0.001 ) {
        vec3 lens = texture2D( uLensDrops, uv ).rgb;
        float ref = lens.r;
        vec2 off = ( lens.gb - 0.5 ) * 0.018;
        vec3 refr = aces( texture2D( tDiffuse, uv + off ).rgb * uExposure );
        col = mix( col, mix( col * 0.8, refr * 1.1, ref ), clamp( ref * uLensAmt, 0.0, 1.0 ) );
        col += lens.r * 0.045 * uLensAmt;
      }

      col = japanLook( col, uJapan );

      float vig = smoothstep( 0.95, 0.24, r2 * 1.65 );
      col *= mix( 1.0, vig, uVignette * 0.85 );

      float g = hash12( uv * uResolution + vec2( uTime * 60.0, uTime * 37.0 ) ) - 0.5;
      float lum = dot( col, vec3( 0.299, 0.587, 0.114 ) );
      col += g * uGrain * 0.055 * ( 1.0 - lum * 0.55 );

      gl_FragColor = vec4( max( col, vec3( 0.0 ) ), 1.0 );
      #include <colorspace_fragment>
    }
  `,
};

export function createComposer(renderer, scene, camera, { width, height, samples = 4 }) {
  const size = new Vector2(width, height);
  const rt = new WebGLRenderTarget(size.x, size.y, {
    type: HalfFloatType,
    samples,
    depthBuffer: true,
    stencilBuffer: false,
  });
  rt.texture.name = 'ComposerHDR';
  const composer = new EffectComposer(renderer, rt);
  composer.setSize(size.x, size.y);

  const renderPass = new RenderPass(scene, camera);
  renderPass.clearAlpha = 0;
  composer.addPass(renderPass);

  const bloom = new UnrealBloomPass(new Vector2(size.x, size.y), 0.4, 0.55, 1.2);
  composer.addPass(bloom);

  const look = new ShaderPass(LookShader);
  look.uniforms.uLensDrops.value = createLensDropTexture();
  look.renderToScreen = true;
  composer.addPass(look);

  renderer.toneMapping = NoToneMapping;

  return {
    composer,
    bloom,
    look,
    samples,
    setSamples(next) {
      if (next === this.samples) return;
      this.samples = next;
      composer.renderTarget1.samples = next;
      composer.renderTarget2.samples = next;
      composer.renderTarget1.dispose();
      composer.renderTarget2.dispose();
    },
    setSize(cssWidth, cssHeight, pixelRatio) {
      if (pixelRatio && composer._pixelRatio !== pixelRatio) composer.setPixelRatio(pixelRatio);
      composer.setSize(cssWidth, cssHeight);
      const ef = composer._pixelRatio;
      look.uniforms.uResolution.value.set(cssWidth * ef, cssHeight * ef);
    },
  };
}
