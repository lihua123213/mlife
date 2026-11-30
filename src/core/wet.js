import { Color, Matrix4, MeshStandardMaterial, Vector2, Vector4 } from 'three';
import { MASK_BOUNDS, MASK_SPAN } from '../site.js';

// Uniforms shared by every wet surface so a single per-frame write updates them all.
export const wet = {
  uTime: { value: 0 },
  uWetMask: { value: null },
  uWave: { value: null },
  uReflMap: { value: null },
  uReflMatrix: { value: new Matrix4() },
  uMaskDomain: { value: new Vector4(MASK_BOUNDS.x0, MASK_BOUNDS.z0, MASK_SPAN.x, MASK_SPAN.z) },
  uWetness: { value: 0.88 },
  uPuddle: { value: 0.72 },
  uRipple: { value: 0.8 },
  uRainRate: { value: 0.72 },
  uLayers: { value: 2 },
  uReflStrength: { value: 1 },
  uReflBlur: { value: 0.55 },
  uReflDistort: { value: 0.9 },
  uReflOn: { value: 1 },
  uAspect: { value: 1.7 },
  uFogNear: { value: 18 },
  uFogFar: { value: 90 },
};

const VERT_HEAD = /* glsl */`
  uniform mat4 uReflMatrix;
  uniform float uReflYOffset;
  varying vec3 vWetWorld;
  varying vec4 vWetRefl;
`;

const VERT_BODY = /* glsl */`
  vec4 wetWorldPos = modelMatrix * vec4( transformed, 1.0 );
  vWetWorld = wetWorldPos.xyz;
  // The shared reflection RT is mirrored about y = 0; a surface at height h needs
  // the projection sampled from a camera translated by 2h, so subtract it here.
  vWetRefl = uReflMatrix * ( wetWorldPos - vec4( 0.0, uReflYOffset, 0.0, 0.0 ) );
`;

const FRAG_HEAD = /* glsl */`
  uniform float uTime;
  uniform sampler2D uWetMask;
  uniform sampler2D uWave;
  uniform sampler2D uReflMap;
  uniform vec4 uMaskDomain;
  uniform float uWetness;
  uniform float uPuddle;
  uniform float uRipple;
  uniform float uRainRate;
  uniform float uLayers;
  uniform float uReflStrength;
  uniform float uReflBlur;
  uniform float uReflDistort;
  uniform float uReflOn;
  uniform float uAspect;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uF0;
  uniform float uWetDark;
  uniform float uWetRough;
  uniform float uRippleFreq;
  uniform float uRippleAmp;
  uniform vec3 uWetTint;

  varying vec3 vWetWorld;
  varying vec4 vWetRefl;

  float wetHash21( vec2 p ) {
    p = fract( p * vec2( 123.34, 456.21 ) );
    p += dot( p, p + 45.32 );
    return fract( p.x * p.y );
  }

  vec2 wetHash22( vec2 p ) {
    return vec2( wetHash21( p ), wetHash21( p + 19.19 ) );
  }

  // Expanding drop-impact rings, summed over a jittered grid. Two octaves read as
  // rain on still water without the regular lattice look.
  // The radius is in grid cells, so the caller's ripple frequency sets the metric
  // size: 0.2 cells at freq ~1 is a 20 cm ring, which is what a drop actually throws.
  // Wider bands turn the sum into a field of pasted discs, because the ring is a
  // cylindrical lens that focuses the reflection inside itself.
  vec2 wetRipples( vec2 uv, float t ) {
    vec2 acc = vec2( 0.0 );
    float scale = 1.0;
    for ( int l = 0; l < 2; l ++ ) {
      if ( float( l ) >= uLayers ) break;
      vec2 g = uv * scale;
      vec2 gi = floor( g );
      vec2 gf = fract( g );
      for ( int y = - 1; y <= 1; y ++ ) {
        for ( int x = - 1; x <= 1; x ++ ) {
          vec2 o = vec2( float( x ), float( y ) );
          vec2 cell = gi + o;
          float rnd = wetHash21( cell + float( l ) * 31.7 );
          if ( rnd > uRainRate ) continue;
          vec2 centre = o + wetHash22( cell + 7.31 );
          float phase = fract( t * ( 0.5 + 0.9 * wetHash21( cell + 3.7 ) ) + rnd );
          float d = length( gf - centre );
          float r = phase * 0.2;
          float band = smoothstep( 0.05, 0.0, abs( d - r ) );
          float decay = ( 1.0 - phase ) * ( 1.0 - phase );
          float drop = step( 0.012, d );
          // The shallow depression the ring expands out of. A lone bright annulus
          // has nothing to sit on; the dome inside it is what reads as water.
          float inner = smoothstep( r, 0.0, d ) * 0.45;
          acc += normalize( gf - centre + vec2( 1e-5 ) ) * ( band + inner ) * decay * drop;
        }
      }
      scale *= 2.35;
    }
    return acc * 0.5;
  }

  vec2 wetPerturb( vec2 worldXZ, float wetAmount ) {
    vec2 w1 = texture2D( uWave, worldXZ * 0.055 + vec2( uTime * 0.013, uTime * 0.009 ) ).xy - 0.5;
    vec2 w2 = texture2D( uWave, worldXZ * 0.135 + vec2( - uTime * 0.021, uTime * 0.017 ) ).xy - 0.5;
    vec2 broad = w1 * 1.1 + w2 * 0.75;
    vec2 rings = wetRipples( worldXZ * uRippleFreq, uTime );
    float rippleGate = mix( 0.28, 1.0, uRipple ) * wetAmount;
    return broad * 0.55 * wetAmount + rings * rippleGate;
  }
`;

const FRAG_EVAL = /* glsl */`
  #include <map_fragment>
  vec2 wetMaskUV = ( vWetWorld.xz - uMaskDomain.xy ) / uMaskDomain.zw;
  vec4 wetMask = texture2D( uWetMask, wetMaskUV );
  // .r puddle depth, .g dampness (0 under cover), .b gutter/drip line, .a oil sheen
  float wetPuddle = clamp( wetMask.r * uPuddle * 1.4, 0.0, 1.0 );
  float wetBase = clamp( wetMask.g * uWetness * 1.15 + wetMask.b * 0.55, 0.0, 1.0 );
  float wetNow = clamp( max( wetBase, wetPuddle ), 0.0, 1.0 );
  vec2 wetPerturbV = wetPerturb( vWetWorld.xz, wetNow );
  diffuseColor.rgb *= mix( 1.0, uWetDark, wetNow * 0.85 );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * uWetTint, wetNow * 0.35 );
`;

const FRAG_ROUGH = /* glsl */`
  #include <roughnessmap_fragment>
  roughnessFactor = mix( roughnessFactor, uWetRough * mix( 1.0, 0.28, wetPuddle ), wetNow );
`;

const FRAG_NORMAL = /* glsl */`
  #include <normal_fragment_maps>
  vec3 wetWorldN = normalize( vec3( wetPerturbV.x * uRippleAmp, 1.0, wetPerturbV.y * uRippleAmp ) );
  vec3 wetViewN = normalize( ( viewMatrix * vec4( wetWorldN, 0.0 ) ).xyz );
  normal = normalize( mix( normal, wetViewN, wetNow ) );
`;

const FRAG_REFLECT = /* glsl */`
  #include <opaque_fragment>
  vec3 wetV = normalize( cameraPosition - vWetWorld );
  float wetNV = clamp( dot( wetWorldN, wetV ), 0.0, 1.0 );
  float wetFres = uF0 + ( 1.0 - uF0 ) * pow( 1.0 - wetNV, 4.6 );
  wetFres *= 1.0 + wetPuddle * 1.6;
  float wetDist = length( cameraPosition - vWetWorld );
  float wetFade = 1.0 - smoothstep( uFogNear, uFogFar, wetDist );
  vec2 wetRuv = vWetRefl.xy / max( vWetRefl.w, 1e-4 );
  vec2 wetOff = wetPerturbV * uReflDistort * mix( 0.35, 1.0, wetPuddle + 0.2 ) / max( wetDist * 0.16, 1.0 );
  wetRuv += vec2( wetOff.x / uAspect, wetOff.y );
  float wetInside = ( 1.0 - step( 0.5, abs( wetRuv.x - 0.5 ) ) ) * ( 1.0 - step( 0.5, abs( wetRuv.y - 0.5 ) ) );
  float wetBlur = uReflBlur * ( 0.0016 + wetDist * 0.00055 ) * ( 0.35 + roughnessFactor * 1.9 );
  vec3 wetReflCol = texture2D( uReflMap, wetRuv ).rgb;
  wetReflCol += texture2D( uReflMap, wetRuv + vec2( wetBlur, wetBlur * 0.35 ) ).rgb;
  wetReflCol += texture2D( uReflMap, wetRuv + vec2( - wetBlur, wetBlur * 0.6 ) ).rgb;
  wetReflCol += texture2D( uReflMap, wetRuv + vec2( wetBlur * 0.4, - wetBlur ) ).rgb;
  wetReflCol += texture2D( uReflMap, wetRuv + vec2( - wetBlur * 0.7, - wetBlur * 0.5 ) ).rgb;
  wetReflCol *= 0.2;
  wetReflCol *= uWetTint * 0.55 + 0.45;
  gl_FragColor.rgb += wetReflCol * wetFres * wetNow * uReflStrength * uReflOn * wetInside * wetFade * 1.25;
`;

// Ground-plane wet material: planar reflection + rain ripples + puddle mask.
export function makeWetGround(options = {}) {
  const {
    color = 0xffffff, roughness = 0.92, metalness = 0.0,
    map = null, normalMap = null, armMap = null,
    normalScale = 1.0, uvScale = 1.0,
    f0 = 0.035, wetDark = 0.34, wetRough = 0.075,
    rippleFreq = 0.62, rippleAmp = 0.55, wetTint = 0x9fb4d4,
    planeHeight = 0, reflect = true, envIntensity = 0.55, ...rest
  } = options;

  const mat = new MeshStandardMaterial({
    color, roughness, metalness, map, normalMap,
    normalScale: new Vector2(normalScale, normalScale),
    envMapIntensity: envIntensity,
    ...rest,
  });
  if (armMap) {
    mat.roughnessMap = armMap;
    mat.aoMap = armMap;
    mat.aoMapIntensity = 0.85;
  }

  const local = {
    uF0: { value: f0 },
    uWetDark: { value: wetDark },
    uWetRough: { value: wetRough },
    uRippleFreq: { value: rippleFreq },
    uRippleAmp: { value: rippleAmp },
    uWetTint: { value: new Color(wetTint) },
    uReflYOffset: { value: planeHeight * 2 },
  };

  mat.defines = { WETGROUND: 1 };
  if (reflect) mat.defines.WETREFL = 1;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wet, local);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERT_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
      .replace('#include <map_fragment>', FRAG_EVAL)
      .replace('#include <roughnessmap_fragment>', FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', FRAG_NORMAL);
    if (reflect) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', FRAG_REFLECT);
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => `wetGround|${reflect ? 1 : 0}`;
  mat.userData.uvScale = uvScale;
  mat.userData.wetLocal = local;
  mat.userData.wetBaseReflectionHeight = planeHeight;
  return mat;
}

// Vertical / non-planar wet surfaces: no ripple integration, no planar reflection,
// just water-darkened albedo, sharpened specular and environment reflection.
export function makeWetSolid(options = {}) {
  const {
    color = 0xffffff, roughness = 0.8, metalness = 0.1,
    map = null, normalMap = null, armMap = null, normalScale = 1.0,
    wetDark = 0.62, wetRough = 0.22, wetBias = 0.75, envIntensity = 0.9,
    wetTint = 0x9fb4d4, ...rest
  } = options;

  const mat = new MeshStandardMaterial({
    color, roughness, metalness, map, normalMap,
    normalScale: new Vector2(normalScale, normalScale),
    envMapIntensity: envIntensity, ...rest,
  });
  if (armMap) { mat.roughnessMap = armMap; mat.aoMap = armMap; mat.aoMapIntensity = 0.7; }

  const local = {
    uWetDark: { value: wetDark },
    uWetRough: { value: wetRough },
    uWetBias: { value: wetBias },
    uWetTint: { value: new Color(wetTint) },
  };
  mat.defines = { WETSOLID: 1 };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uWetness: wet.uWetness, uPuddle: wet.uPuddle, uMaskDomain: wet.uMaskDomain }, local);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        uniform float uWetness; uniform float uPuddle; uniform vec4 uMaskDomain;
        uniform float uWetDark; uniform float uWetRough; uniform float uWetBias; uniform vec3 uWetTint;
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */`
        #include <roughnessmap_fragment>
        // Same factor as the albedo above: a running film on a facade still takes a
        // street lamp as a sheen, it just does not become a mirror.
        roughnessFactor = mix( roughnessFactor, uWetRough, solidWetA );
      `)
      .replace('#include <map_fragment>', /* glsl */`
        #include <map_fragment>
        // Rain runs down a facade; it does not pool on it. The old version applied the
        // same albedo crush to every face of a WETSOLID, so the store's vertical render
        // wall lost 22% of its brightness for being a wall — and because the planar
        // mirror is faithful, that darkened wall is what came back as a black slab in
        // the middle of the wet asphalt, i.e. a hole in the hero shot.
        // wetFace is 1 for an up-facing surface and 0 for a vertical one. Both normals
        // are in view space, so the dot product is rotation-invariant and needs no
        // extra varying. map_fragment runs before roughnessmap_fragment in the standard
        // chain, which is why the roughness block below reuses these two locals.
        #ifdef FLAT_SHADED
          float wetFace = 1.0;
        #else
          vec3 wetUpV = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
          float wetFace = clamp( dot( normalize( vNormal ), wetUpV ), 0.0, 1.0 );
          wetFace = smoothstep( 0.12, 0.62, wetFace );
        #endif
        float solidWetA = clamp( uWetness * uWetBias + uPuddle * 0.25, 0.0, 1.0 ) * mix( 0.2, 1.0, wetFace );
        diffuseColor.rgb *= mix( 1.0, uWetDark, solidWetA * 0.75 );
        diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * uWetTint, solidWetA * 0.3 );
      `);
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => 'wetSolid';
  mat.userData.wetLocal = local;
  return mat;
}

export function setWetReflectionHeight(material, height) {
  const offset = material?.userData?.wetLocal?.uReflYOffset;
  // The reflection RT is mirrored about y = height, so a surface at `base` needs
  // the projection offset by 2 * (base - height). Adding the two instead
  // double-counted the plane on the neon map (8 + 8 -> 32 m of error).
  if (offset) offset.value = ((material.userData.wetBaseReflectionHeight || 0) - height) * 2;
}
