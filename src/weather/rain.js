// ---------------------------------------------------------------------------
// Rain. Four layers, all camera-following and all animated in the vertex shader,
// so a frame costs a handful of uniform writes and no instance uploads:
//
//   1. streaks   one InstancedMesh of camera-facing quads, positions recycled with
//                mod() inside a box centred on uCamPos (no CPU per-drop writes)
//   2. splashes  instanced ground rings on the road/sidewalk plane, biased by the
//                world-space puddle mask authored in textures/masks.js
//   3. drips     a stream off the awning valance plus droplet chains off the lip
//                and the downlight row, with a synced splash under each drip point
//   4. mist      eight soft fbm cards so the neon blooms into the wet air
//
// Everything outputs LINEAR HDR and is added on top of the scene; ACES, bloom and
// the lens droplets are src/core/post.js's job, so there is no sRGB conversion and
// no colorspace_fragment include anywhere in here.
//
// Timing is the SHARED wet.uTime object, so streaks, rings and the ground ripples
// in wet.js run off one clock (main.js already writes it once per frame). Spawn
// density likewise reads the shared wet.uRainRate. Both are read-only in here.
// ---------------------------------------------------------------------------

import {
  AdditiveBlending, CanvasTexture, Color, DoubleSide, Group, InstancedBufferAttribute,
  InstancedMesh, LinearMipmapLinearFilter, NoColorSpace, PlaneGeometry, RepeatWrapping,
  ShaderMaterial, Vector2, Vector3, Vector4,
} from 'three';

import { SITE, RES, lerp } from '../site.js';
import { wet as sharedWet } from '../core/wet.js';
import { fbmField, fieldToCanvas, mulberry } from '../core/texutil.js';

// Tuning. box = the recycled fall volume in metres, fall = terminal speed in m/s,
// blur = the shutter time that stretches a drop into a streak.
const CFG = {
  box: new Vector3(17, 9, 17),
  boxYOff: -1.1,
  fall: 9.0,
  blur: 0.055,
  width: 0.0022,
  nearFade: new Vector2(0.42, 2.0),
  haze: new Vector2(15, 40),
  splashBox: new Vector3(23, 0.5, 23),
  splashFade: new Vector2(24, 58),
  splashSkid: 0.42,
  windGain: new Vector2(3.6, 1.15),
  key: new Vector3(10.6, 6.55, 2.7),        // the corner street lamp: the hero backlight
  mistFade: new Vector2(2.2, 9.0),
  mistFar: 46,
  gain: { streak: 0.34, splash: 0.9, drip: 0.9, dripSplash: 1.5, mist: 0.06 },
  // Where the mask says dry (inside the store, under the awning) the curtain is
  // almost gone rather than merely dimmed: 18 % of a night streak is still
  // readable through a shop window, and rain indoors is not a subtlety.
  shelter: 0.96,
  seed: { streak: 20261119, splash: 73311, drip: 40404, mist: 91337 },
  defaultTier: { rain: 42000, splash: 4600, ripples: 2 },
};

// Site numbers the shaders need. WALK_* match the slab extents authored in
// world/street.js; LIP_* and DL_* land on the awning built in world/store.js.
const WALK_FRONT_X0 = SITE.store.x0 - 15;
const WALK_RIGHT_Z0 = -10.75;
const LIP_Z = SITE.canopy.z - SITE.canopy.overhang * 0.3;
const LIP_Y = SITE.canopy.y0 - 0.06;
const DL_Z = SITE.canopy.z - 0.77;

// --------------------------------------------------------------------------- GLSL

// Camera-facing quad built from the streak's own axis, so nothing needs a matrix
// update. The cross product is guarded: a drop falling straight at the eye cannot
// produce a NaN basis. Declares uCamPos, which the host shaders must not re-declare.
const G_BILLBOARD = /* glsl */`
  uniform vec3 uCamPos;
  vec3 rainBillboard( vec3 centre, vec3 dir, vec3 toCam, vec2 quad, float halfW, float halfL ) {
    vec3 c1 = cross( dir, toCam );
    vec3 c2 = cross( dir, vec3( 0.0, 0.0, 1.0 ) );
    float m = step( 1e-4, length( c1 ) );
    vec3 right = normalize( c1 * m + c2 * ( 1.0 - m ) );
    return centre + right * ( quad.x * 2.0 * halfW ) + dir * ( quad.y * 2.0 * halfL );
  }
`;

// Road is y = 0, the sidewalk slabs are kerb height; every ground-anchored layer
// needs the same two rects to put a ring on the surface it actually lands on.
const G_SURF = /* glsl */`
  uniform vec4 uWalkA;
  uniform vec4 uWalkB;
  uniform vec4 uWalkC;
  uniform float uYRoad;
  uniform float uYWalk;
  uniform float uSplatY;
  float inRect( vec2 p, vec4 r ) {
    return step( r.x, p.x ) * step( p.x, r.z ) * step( r.y, p.y ) * step( p.y, r.w );
  }
  float surfY( vec2 p ) {
    float walk = max( inRect( p, uWalkA ), max( inRect( p, uWalkB ), inRect( p, uWalkC ) ) );
    // street.js crowns the carriageway with crown * |z|^2 * 0.0008, which reaches
    // -0.18 m by z=15. A ring that stays on the flat mirror plane therefore hovers
    // over the far half of the road. The two sine terms are only +/-0.016 m and are
    // deliberately ignored.
    float crown = clamp( -p.y * p.y * 0.0008, -0.30, 0.0 );
    return mix( uYRoad + crown, uYWalk, walk ) + uSplatY;
  }
`;

// Shared puddle/damp/gutter mask (r puddle, g damp, b gutter) -> how wet this exact
// spot is. Same channels and same domain as wet.js, so mask features line up.
const G_MASK = /* glsl */`
  uniform sampler2D uWetMask;
  uniform vec4 uMaskDomain;
  uniform float uPuddle;
  uniform float uWetness;
  float maskWet( vec2 worldXZ ) {
    vec2 muv = ( worldXZ - uMaskDomain.xy ) / uMaskDomain.zw;
    vec4 m = texture2D( uWetMask, muv );
    return clamp( m.r * uPuddle * 1.5 + m.g * uWetness * 0.85 + m.b * 0.6, 0.0, 1.6 );
  }
`;

const STREAK_VS = /* glsl */`
  attribute vec4 aSeed;   // x: east, y: south, z: up, w: speed factor (all in [0,1))
  attribute vec4 aLook;   // x: width, y: brightness, z: length, w: slant jitter
  uniform float uTime;
  uniform vec3 uBox;
  uniform float uBoxYOff;
  uniform float uWindNow;
  uniform vec2 uWindGain;
  uniform float uFall;
  uniform float uBlur;
  uniform float uWidth;
  uniform vec2 uNearFade;
  uniform vec2 uHaze;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uRainAmt;
  uniform float uRainRate;
  uniform float uGain;
  uniform vec2 uKeyAz;
  uniform vec3 uTintCool;
  uniform vec3 uTintWarm;
  uniform float uShelter;
  uniform float uShelterY;
  uniform float uHaveMask;
  uniform vec4 uRoof;
  uniform vec4 uRoofB;
  uniform float uRoofAY;
  uniform float uRoofBY;
  varying vec4 vCol;
  varying vec2 vUvS;

  void main() {
    float speed = uFall * ( 0.70 + aSeed.w * 0.72 );
    float jitter = 1.0 + ( aLook.w - 0.5 ) * 0.45;
    vec3 vel = vec3( uWindNow * uWindGain.x * jitter, -speed, uWindNow * uWindGain.y * jitter );

    // Recycled fall: seeded origin plus integrated velocity, wrapped per axis in a
    // box that rides with the camera. Continuous flow for free.
    vec3 span = uBox * 2.0;
    vec3 origin = vec3( aSeed.x, aSeed.z, aSeed.y ) * span - uBox;
    vec3 rel = mod( origin + vel * uTime, span ) - uBox;
    rel.y += uBoxYOff;
    vec3 centre = uCamPos + rel;

    vec3 toCam = uCamPos - centre;
    float dist = length( toCam );
    vec3 dir = vel / max( length( vel ), 1e-4 );

    float widen = 1.0 + dist * 0.03;                    // distant drops blur out
    vec3 wp = rainBillboard( centre, dir, toCam, position.xy,
      uWidth * aLook.x * widen * 0.5, speed * uBlur * aLook.z * 0.5 );
    gl_Position = projectionMatrix * viewMatrix * vec4( wp, 1.0 );

    // Distance grading: nothing inside the near fade (a drop on the lens belongs to
    // the post pass), haze instead of scratches far away, then the scene fog.
    float nearF = smoothstep( uNearFade.x, uNearFade.y, dist );
    float haze = 1.0 - smoothstep( uHaze.x, uHaze.y, dist );
    float fogF = 1.0 - smoothstep( uFogNear, uFogFar, dist );

    // Awning shelter: the dampness channel is authored near zero under the canopy
    // and inside the store, so the curtain thins where the pavement stays dry.
    float damp = texture2D( uWetMask, ( centre.xz - uMaskDomain.xy ) / uMaskDomain.zw ).g;
    // The 公寓 is a closed box from 三和土 to 笠木 and this pass has no occlusion to
    // lean on, so its footprint is switched off the same way the canopy switches off
    // the pavement under it. Standing in 301 otherwise puts the whole curtain across
    // the room, and a window with rain in front of it from the inside is not a window.
    float roofed = step( uRoof.x, centre.x ) * step( centre.x, uRoof.z )
                 * step( uRoof.y, centre.z ) * step( centre.z, uRoof.w )
                 * ( 1.0 - step( uRoofAY, centre.y ) );
    float roofedB = step( uRoofB.x, centre.x ) * step( centre.x, uRoofB.z )
                  * step( uRoofB.y, centre.z ) * step( centre.z, uRoofB.w )
                  * ( 1.0 - step( uRoofBY, centre.y ) );
    roofed = max( roofed, roofedB );
    float canopy = ( 1.0 - step( uShelterY, centre.y ) )
                 * ( 1.0 - smoothstep( 0.03, 0.30, damp ) ) * uShelter * uHaveMask;
    float shelter = max( canopy, roofed );

    // Cheap backlight: the sheet only flares when it is driven across the key
    // azimuth, so a gust in front of the lamp lights the whole curtain up.
    vec2 slant = vec2( vel.x, vel.z );
    float back = clamp( dot( slant / max( length( slant ), 1e-4 ), uKeyAz ), 0.0, 1.0 );
    float lit = 0.5 + 1.1 * back * back * back;

    float a = nearF * haze * fogF * ( 1.0 - shelter ) * lit * aLook.y;
    a *= uGain * uRainAmt * mix( 0.30, 1.0, clamp( uRainRate, 0.0, 1.0 ) ) / ( 1.0 + dist * 0.02 );
    vCol = vec4( mix( uTintCool, uTintWarm, back * 0.65 ) * a, a );
    vUvS = position.xy + 0.5;
  }
`;

const STREAK_FS = /* glsl */`
  varying vec4 vCol;
  varying vec2 vUvS;
  void main() {
    float ex = abs( vUvS.x - 0.5 ) * 2.0;
    float soft = max( 1.0 - ex * ex, 0.0 );
    float core = pow( soft, 5.0 );
    float head = vUvS.y;                                 // 1 at the leading end
    float taper = smoothstep( 0.0, 0.34, head ) * ( 0.26 + 0.74 * head );
    // The halo term is deliberately small: it is what turns a thin drop into a fat
    // rod once bloom is layered on top.
    float p = ( core * 1.0 + soft * 0.12 ) * taper;
    gl_FragColor = vec4( vCol.rgb * p, 1.0 );
  }
`;

// Expanding annulus, pure procedural (no atlas): one crest, a faint second ring
// behind it, an impact dot. Everything fades in and out - no discard.
const RING_FS = /* glsl */`
  uniform float uSplashLayers;
  varying vec4 vCol;                                     // rgb premultiplied, a = life
  varying vec2 vLocal;
  void main() {
    float life = vCol.a;
    float d = length( vLocal );
    float w = 0.05 + 0.09 * life;
    float band = smoothstep( w, 0.0, abs( d - life ) );
    float second = smoothstep( w * 1.5, 0.0, abs( d - life * 0.55 ) )
      * step( 1.5, uSplashLayers ) * 0.42;
    float impact = ( 1.0 - smoothstep( 0.0, 0.1, d ) )
      * ( 1.0 - smoothstep( 0.0, 0.30, life ) ) * 0.7;
    float crest = 1.0 - smoothstep( life, life + 0.07, d );
    float fade = pow( 1.0 - life, 1.5 ) * smoothstep( 0.0, 0.05, life );
    float p = ( band + second + impact ) * crest * fade;
    gl_FragColor = vec4( vCol.rgb * p, 1.0 );
  }
`;

const SPLASH_VS = /* glsl */`
  attribute vec4 aSeed;   // x,y: origin in box [0,1); z: radius; w: lifetime (0.35-0.6 s)
  attribute vec4 aRand;   // x: phase, y: spawn threshold, z: brightness, w: spare
  uniform float uTime;
  uniform vec3 uBox;
  uniform vec3 uCamPos;
  uniform float uWindNow;
  uniform vec2 uWindGain;
  uniform float uSplashSkid;
  uniform vec2 uSplashFade;
  uniform float uRainAmt;
  uniform float uRainRate;
  uniform float uGain;
  uniform vec3 uTintCool;
  uniform vec3 uTintWarm;
  varying vec4 vCol;
  varying vec2 vLocal;

  void main() {
    float life = fract( uTime / max( aSeed.w, 0.05 ) + aRand.x );
    vec2 span = uBox.xz * 2.0;
    vec2 origin = vec2( aSeed.x, aSeed.y ) * span - uBox.xz;
    // The impact skids downwind over its own short life, then restarts: no wrap pop.
    vec2 rel = mod( origin + uWindNow * uWindGain * life * uSplashSkid, span ) - uBox.xz;
    vec2 wxz = uCamPos.xz + rel;
    vLocal = position.xz * 2.0;
    // Written out axis by axis on purpose: vec3( vec2, float ) would pack the world
    // XZ pair into XY and hang every ring on a vertical wall at y = worldZ.
    vec3 wp = vec3( wxz.x + vLocal.x * aSeed.z, surfY( wxz ), wxz.y + vLocal.y * aSeed.z );
    gl_Position = projectionMatrix * viewMatrix * vec4( wp, 1.0 );

    // Impacts concentrate where the mask says the ground is genuinely wet, and the
    // spawn gate reuses the very uRainRate that drives the ripples in wet.js.
    float wetv = maskWet( wxz );
    float alive = step( aRand.y, clamp( uRainRate * ( 0.28 + 0.72 * wetv ), 0.0, 1.0 ) );
    float fade = 1.0 - smoothstep( uSplashFade.x, uSplashFade.y, length( wp - uCamPos ) );
    float b = alive * uRainAmt * uGain * aRand.z * fade * ( 0.30 + 0.85 * wetv );
    vCol = vec4( mix( uTintCool, uTintWarm, clamp( wetv * 0.35, 0.0, 0.7 ) ) * b, life );
  }
`;

// Eave drips: a stub of stream hanging off the lip plus a chain of droplets that
// accelerates down to the landing height. 42 instances in total.
const DRIP_VS = /* glsl */`
  attribute vec4 aPos;     // x: east, y: south, z: top, w: landing height
  attribute vec4 aMotion;  // x: phase, y: rate, z: size, w: kind (0 droplet / 1 stream)
  attribute vec4 aLook;    // x: spawn threshold, y: brightness, z: wobble seed, w: spare
  uniform float uTime;
  uniform float uWindNow;
  uniform vec2 uWindGain;
  uniform float uBlur;
  uniform float uGain;
  uniform float uRainAmt;
  uniform float uKeyGain;
  uniform vec2 uKeyAz;
  uniform vec3 uTintCool;
  uniform vec3 uTintWarm;
  varying vec4 vCol;
  varying vec2 vUvS;

  void main() {
    float stream = step( 0.5, aMotion.w );
    float ph = fract( uTime * aMotion.y + aMotion.x );
    float t = mix( ph, 0.5, stream );
    float h = max( aPos.z - aPos.w, 0.1 );
    float fallDist = h * ( t * t * 0.86 + t * 0.14 );
    float v = mix( 4.43 * sqrt( max( fallDist, 0.05 ) ), 2.4, stream );

    // The slant grows with the time spent in the air, so wind bends the lower half
    // of a long drop harder than its head - the tell that the stream is moving.
    float drift = uWindNow * ( 1.0 - stream );
    vec2 wOff = drift * uWindGain * ( fallDist * 0.2 );
    vec3 centre = vec3( aPos.x + wOff.x, aPos.z - fallDist, aPos.y + wOff.y );
    centre.x += sin( uTime * 5.3 + aLook.z * 6.283 ) * 0.012 * stream;

    vec3 dir = normalize( vec3( drift * uWindGain.x * 0.35 + uWindNow * 0.1, -v, drift * uWindGain.y * 0.35 ) );
    vec3 toCam = uCamPos - centre;
    float dist = length( toCam );
    float len = mix( v * uBlur, 0.30 + 0.18 * sin( uTime * 2.7 + aLook.z * 4.1 ), stream );
    vec3 wp = rainBillboard( centre, dir, toCam, position.xy,
      aMotion.z * mix( 1.0, 1.9, stream ) * 0.5, len * 0.5 );
    gl_Position = projectionMatrix * viewMatrix * vec4( wp, 1.0 );

    // Drips keep running for a while after the rain eases off: mix() holds a floor
    // under the spawn threshold so the eave never goes completely dry.
    float alive = step( aLook.x, mix( 0.30, 1.05, clamp( uRainAmt, 0.0, 1.0 ) ) );
    vec2 slant = vec2( dir.x, dir.z );
    float back = clamp( dot( slant / max( length( slant ), 1e-4 ), uKeyAz ), 0.0, 1.0 );
    float nearF = smoothstep( 0.25, 1.1, dist );
    float b = alive * uGain * uKeyGain * aLook.y * nearF * ( 0.6 + 0.8 * back ) / ( 1.0 + dist * 0.03 );
    vCol = vec4( mix( uTintCool, uTintWarm, 0.25 + back * 0.55 ) * b, b );
    vUvS = position.xy + 0.5;
  }
`;

const DRIP_SPLASH_VS = /* glsl */`
  attribute vec4 aPos;     // x: east, y: landing height, z: south, w: max radius
  attribute vec4 aMotion;  // x: phase, y: rate, z: brightness, w: spare
  uniform float uTime;
  uniform float uGain;
  uniform float uKeyGain;
  uniform float uRainAmt;
  uniform float uRainRate;
  uniform vec3 uTintCool;
  uniform vec3 uTintWarm;
  varying vec4 vCol;
  varying vec2 vLocal;

  void main() {
    // Same clock and rate as the chain above, so a ring opens exactly when a drop
    // lands instead of free-running.
    float life = fract( uTime * aMotion.y + aMotion.x );
    vLocal = position.xz * 2.0;
    vec3 wp = vec3( aPos.x + vLocal.x * aPos.w, aPos.y, aPos.z + vLocal.y * aPos.w );
    gl_Position = projectionMatrix * viewMatrix * vec4( wp, 1.0 );

    float wetv = maskWet( wp.xz );
    float b = uGain * uKeyGain * aMotion.z * uRainAmt
      * ( 0.35 + 0.75 * wetv ) * clamp( 0.25 + uRainRate, 0.0, 1.0 );
    vCol = vec4( mix( uTintCool, uTintWarm, 0.35 ) * b, life );
  }
`;

const MIST_VS = /* glsl */`
  attribute vec4 aPos;     // x,y,z: centre, w: half size
  attribute vec4 aMotion;  // x: rise rate, y: phase, z: drift seed, w: noise scale
  attribute vec4 aLook;    // x: brightness, y: warm mix, z: spare, w: spare
  uniform float uTime;
  uniform vec3 uCamPos;
  uniform vec3 uKeyDir;
  uniform float uWindNow;
  uniform vec2 uWindGain;
  uniform float uGain;
  uniform float uRainAmt;
  uniform float uKeyGain;
  uniform vec2 uMistFade;
  uniform float uMistFar;
  uniform vec3 uTintCool;
  uniform vec3 uTintWarm;
  varying vec4 vCol;
  varying vec2 vUvM;
  varying vec2 vScroll;

  void main() {
    float rise = fract( uTime * aMotion.x + aMotion.y );
    vec3 world = aPos.xyz;
    world.y += rise * aPos.w * 0.5;
    world.x += sin( uTime * 0.13 + aMotion.z * 6.283 ) * 0.6 + uWindNow * uWindGain.x * 0.35;
    world.z += cos( uTime * 0.11 + aMotion.z * 4.1 ) * 0.5 + uWindNow * uWindGain.y * 0.25;

    // View-space billboard: the projected centre already carries the inverse-view
    // basis, so a card needs no matrix work per frame.
    float size = aPos.w * ( 0.78 + 0.62 * rise );
    vec4 mv = viewMatrix * vec4( world, 1.0 );
    mv.xy += position.xy * size;
    gl_Position = projectionMatrix * mv;

    vec3 toCard = world - uCamPos;
    float dist = length( toCard );
    float fade = smoothstep( uMistFade.x, uMistFade.y, dist )
      * ( 1.0 - smoothstep( uMistFar * 0.35, uMistFar, dist ) );
    float b = aLook.x * uGain * uKeyGain * fade * sin( rise * 3.1416 ) * ( 0.45 + 0.8 * uRainAmt );
    // Cards that line up with the corner lamp catch its warm bloom; the rest stay
    // in the cool rain tone. The divisor is floored so a card at the eye cannot
    // divide by zero and poison the colour with NaN.
    float facing = clamp( dot( toCard, uKeyDir ) / max( dist, 1e-3 ), 0.0, 1.0 );
    vCol = vec4( mix( uTintCool, uTintWarm, clamp( aLook.y + facing * 0.22, 0.0, 1.0 ) ) * b, b );
    vUvM = uv;
    vScroll = vec2( aMotion.w, aMotion.z * 3.7 );
  }
`;

const MIST_FS = /* glsl */`
  uniform sampler2D uMistTex;
  uniform float uTime;
  varying vec4 vCol;
  varying vec2 vUvM;
  varying vec2 vScroll;
  void main() {
    vec2 nuv = ( vUvM - 0.5 ) * vScroll.x + vScroll.y + vec2( uTime * 0.014, -uTime * 0.021 );
    float n1 = texture2D( uMistTex, nuv ).r;
    float n2 = texture2D( uMistTex, nuv * 0.47 + vec2( 0.31, 0.77 )
      - vec2( uTime * 0.008, uTime * 0.012 ) ).r;
    // Two octaves multiplied together keep the card wispy: a single sample turns a
    // big quad into a soft bokeh disc, which is exactly the wrong look.
    float n = n1 * 0.55 + n1 * n2 * 1.25;
    float rim = 1.0 - smoothstep( 0.04, 0.5, length( vUvM - 0.5 ) );
    float p = pow( max( rim, 0.0 ), 2.3 ) * ( 0.10 + 1.5 * n );
    gl_FragColor = vec4( vCol.rgb * p, 1.0 );
  }
`;

// ----------------------------------------------------------------- plumbing

function quad(flat) {
  const g = new PlaneGeometry(1, 1);
  if (flat) g.rotateX(-Math.PI / 2);
  return g;
}

function softNoiseTexture() {
  const size = 256;                                  // rain canvases stay <= 512
  const field = fbmField(size, {
    seed: 6107, octaves: [2, 4, 8, 16, 32, 64], gains: [1, 0.62, 0.38, 0.22, 0.12, 0.07], warp: 0.5,
  });
  const tex = new CanvasTexture(fieldToCanvas(size, field, { lo: 0.12, hi: 0.92, channel: 'l' }));
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.colorSpace = NoColorSpace;                     // raw data, the tint is a uniform
  tex.minFilter = LinearMipmapLinearFilter;
  tex.name = 'RainMistNoise';
  return tex;
}

function instanced(base, material, attrs, count, name) {
  const g = base.clone();
  for (const key in attrs) {
    const a = attrs[key];
    g.setAttribute(key, new InstancedBufferAttribute(a.array, a.itemSize, false));
  }
  const m = new InstancedMesh(g, material, count);
  // The field is authored in world space around uCamPos, so the stock instance
  // bound is meaningless - and InstancedMesh ships with a default boundingSphere
  // that would cull the whole layer away.
  m.frustumCulled = false;
  m.castShadow = false;
  m.receiveShadow = false;
  m.name = name;
  m.renderOrder = 6;
  m.userData.reflectionSkip = true;
  return m;
}

// --------------------------------------------------------------------- layers

export function createRain({ scene, camera, wet: wetArg } = {}) {
  const W = wetArg || sharedWet;

  const group = new Group();
  group.name = 'rain';

  // uKeyDir: unit vector from the wet ground toward the corner lamp. Its horizontal
  // projection uKeyAz is what the streak and drip shaders use for the backlight
  // term, so the neon-facing side of a gust is the side that flares.
  const key = new Vector3().copy(CFG.key).normalize();
  const keyAz = new Vector2(key.x, key.z);
  keyAz.multiplyScalar(1 / Math.max(keyAz.length(), 1e-4));

  // One uniform map shared by all five programs (same trick as core/wet.js: the
  // values are objects, so one write moves every layer). Entries whose name means
  // something different per layer live in `locals` below and shadow these.
  const U = {
    // borrowed from core/wet.js - read here, never written
    uTime: W.uTime,
    uRainRate: W.uRainRate,
    uWetMask: W.uWetMask,
    uMaskDomain: W.uMaskDomain,
    uPuddle: W.uPuddle,
    uWetness: W.uWetness,
    uFogNear: W.uFogNear,
    uFogFar: W.uFogFar,
    // rain's own
    uCamPos: { value: new Vector3() },
    uWindNow: { value: 0 },
    uRainAmt: { value: 0.72 },
    uKeyGain: { value: 1 },
    uKeyAz: { value: keyAz },
    uKeyDir: { value: key },
    uHaveMask: { value: 0 },
    uBox: { value: CFG.box.clone() },
    uBoxYOff: { value: CFG.boxYOff },
    uWindGain: { value: CFG.windGain.clone() },
    uFall: { value: CFG.fall },
    uBlur: { value: CFG.blur },
    uWidth: { value: CFG.width },
    uNearFade: { value: CFG.nearFade.clone() },
    uHaze: { value: CFG.haze.clone() },
    uShelter: { value: CFG.shelter },
    uShelterY: { value: SITE.elev.glassTop + 0.05 },
    uRoof: { value: new Vector4(RES.x0, RES.z0, RES.x1, RES.z1) },
    uRoofB: { value: new Vector4(SITE.catCafe.building.x0, SITE.catCafe.building.z0, SITE.catCafe.building.x1, SITE.catCafe.building.z1) },
    uRoofAY: { value: RES.parapet },
    uRoofBY: { value: SITE.catCafe.floor + 3.25 },
    uTintCool: { value: new Color(0xaec9e8) },
    uTintWarm: { value: new Color(0xffd2a2) },
    uWalkA: { value: new Vector4(WALK_FRONT_X0, SITE.walk.front.z0, SITE.walk.right.x0, SITE.walk.front.z1) },
    uWalkB: { value: new Vector4(SITE.walk.right.x0, WALK_RIGHT_Z0, SITE.walk.right.x1, SITE.walk.front.z1) },
    uWalkC: { value: new Vector4(SITE.catCafe.eastBank.x0, SITE.catCafe.eastBank.z0, SITE.catCafe.eastBank.x1, SITE.catCafe.eastBank.z1) },
    uYRoad: { value: 0 },
    uYWalk: { value: SITE.curb.height },
    uSplatY: { value: 0.004 },
    uSplashSkid: { value: CFG.splashSkid },
    uSplashFade: { value: CFG.splashFade.clone() },
    uSplashLayers: { value: 2 },
    uMistFade: { value: CFG.mistFade.clone() },
    uMistFar: { value: CFG.mistFar },
    uMistTex: { value: softNoiseTexture() },
  };

  // Per-layer overrides: amplitude, and the fall volume (rings want a wide flat
  // box, streaks want a tall one).
  const locals = {
    streak: { uGain: { value: CFG.gain.streak } },
    splash: { uGain: { value: CFG.gain.splash }, uBox: { value: CFG.splashBox.clone() } },
    drip: { uGain: { value: CFG.gain.drip } },
    dripSplash: { uGain: { value: CFG.gain.dripSplash } },
    mist: { uGain: { value: CFG.gain.mist } },
  };

  function makeMaterial(name, vs, fs) {
    return new ShaderMaterial({
      uniforms: Object.assign({}, U, locals[name]),
      vertexShader: vs,
      fragmentShader: fs,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      side: DoubleSide,
      toneMapped: false,
      fog: false,
    });
  }

  const mats = {
    streak: makeMaterial('streak', `${G_BILLBOARD}${G_MASK}\n${STREAK_VS}`, STREAK_FS),
    splash: makeMaterial('splash', `${G_SURF}${G_MASK}\n${SPLASH_VS}`, RING_FS),
    drip: makeMaterial('drip', `${G_BILLBOARD}\n${DRIP_VS}`, STREAK_FS),
    dripSplash: makeMaterial('dripSplash', `${G_MASK}\n${DRIP_SPLASH_VS}`, RING_FS),
    mist: makeMaterial('mist', MIST_VS, MIST_FS),
  };

  // Rain takes its colour from the night fog so the haze and the drops agree.
  if (scene && scene.fog && scene.fog.color) {
    U.uTintCool.value.lerp(scene.fog.color, 0.22);
  }

  const streakQuad = quad(false);
  const flatQuad = quad(true);

  // ---- instance buffers -----------------------------------------------------
  // Deterministic: instance i always draws the same seed whatever tier is running,
  // so a quality switch never re-shuffles the sky.
  function streakAttrs(n) {
    const rnd = mulberry(CFG.seed.streak);
    const seed = new Float32Array(n * 4);
    const look = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      seed[p] = rnd();
      seed[p + 1] = rnd();
      seed[p + 2] = rnd();
      seed[p + 3] = rnd();
      const hero = rnd();                             // a few fat drops near the lens
      look[p] = 0.62 + rnd() * 1.05 + hero * hero * hero * 1.5;
      look[p + 1] = 0.45 + rnd() * 0.95;
      look[p + 2] = 0.6 + rnd() * 0.95;
      look[p + 3] = rnd();
    }
    return { aSeed: { array: seed, itemSize: 4 }, aLook: { array: look, itemSize: 4 } };
  }

  function splashAttrs(n) {
    const rnd = mulberry(CFG.seed.splash);
    const seed = new Float32Array(n * 4);
    const rand = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      seed[p] = rnd();                                // origin east
      seed[p + 1] = rnd();                            // origin south
      seed[p + 2] = 0.07 + rnd() * 0.17;              // radius (m): a drop throws a
      // ring about the width of a hand, not a manhole cover. At the old 0.16-0.58 m
      // the near field filled with grey saucers that survived the whole life of the
      // splash, and the hero reflection shot was a plate of them.
      seed[p + 3] = 0.35 + rnd() * 0.25;              // life 0.35-0.60 s
      rand[p] = rnd();                                // phase
      rand[p + 1] = rnd();                            // spawn threshold vs uRainRate
      rand[p + 2] = 0.45 + rnd() * 1.0;               // brightness
      rand[p + 3] = 0;
    }
    return { aSeed: { array: seed, itemSize: 4 }, aRand: { array: rand, itemSize: 4 } };
  }

  // Drip lines: five off the valance lip, one off the corner shelf, one under the
  // vending/downlight row. Everything derived from SITE.canopy / SITE.store /
  // SITE.vending so it moves with the site plan.
  const dripLines = [];
  for (let i = 0; i < 5; i++) {
    dripLines.push({
      x: lerp(SITE.store.x0 + 0.75, SITE.store.x1 - 1.25, i / 4),
      z: LIP_Z,
      yTop: LIP_Y,
      rate: 1.35 + i * 0.17,
    });
  }
  dripLines.push({ x: SITE.store.x1 + 0.35, z: SITE.canopy.z - 0.55, yTop: SITE.canopy.y0 - 0.02, rate: 1.05 });
  dripLines.push({ x: SITE.vending[1].x + 0.9, z: DL_Z, yTop: SITE.canopy.y0 - 0.06, rate: 1.62 });

  const DROPS_PER_LINE = 5;
  const dripCount = dripLines.length * (DROPS_PER_LINE + 1);   // + the stream on the lip

  // Where a drip lands: kerb height on the sidewalk slabs, road level otherwise.
  function landingY(x, z) {
    const front = z >= SITE.walk.front.z0 && z <= SITE.walk.front.z1
      && x >= WALK_FRONT_X0 && x <= SITE.walk.right.x0;
    const right = x >= SITE.walk.right.x0 && x <= SITE.walk.right.x1
      && z >= WALK_RIGHT_Z0 && z <= SITE.walk.front.z1;
    const bank = SITE.catCafe.eastBank;
    const east = x >= bank.x0 && x <= bank.x1 && z >= bank.z0 && z <= bank.z1;
    return (front || right || east ? SITE.curb.height : 0) + 0.006;
  }

  function dripAttrs() {
    const rnd = mulberry(CFG.seed.drip);
    const pos = new Float32Array(dripCount * 4);
    const motion = new Float32Array(dripCount * 4);
    const look = new Float32Array(dripCount * 4);
    let i = 0;
    for (const line of dripLines) {
      const land = landingY(line.x, line.z);
      for (let d = 0; d <= DROPS_PER_LINE; d++) {
        const stream = d === 0 ? 1 : 0;
        const p = i * 4;
        pos[p] = line.x + (rnd() - 0.5) * 0.16;
        pos[p + 1] = line.z + (rnd() - 0.5) * 0.10;
        pos[p + 2] = line.yTop;
        pos[p + 3] = land;
        motion[p] = d / DROPS_PER_LINE + rnd() * 0.05;  // evenly spaced chain
        motion[p + 1] = line.rate * (0.85 + rnd() * 0.3);
        motion[p + 2] = stream ? 0.011 : 0.005 + rnd() * 0.005;
        motion[p + 3] = stream;
        look[p] = rnd() * 0.85;                         // spawn threshold
        look[p + 1] = 0.7 + rnd() * 0.7;
        look[p + 2] = rnd();
        look[p + 3] = 0;
        i++;
      }
    }
    return {
      aPos: { array: pos, itemSize: 4 },
      aMotion: { array: motion, itemSize: 4 },
      aLook: { array: look, itemSize: 4 },
    };
  }

  function dripSplashAttrs() {
    const rnd = mulberry(CFG.seed.drip + 7);
    const n = dripLines.length;
    const pos = new Float32Array(n * 4);
    const motion = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const line = dripLines[i];
      const p = i * 4;
      pos[p] = line.x;
      pos[p + 1] = landingY(line.x, line.z);
      pos[p + 2] = line.z;
      pos[p + 3] = 0.14 + rnd() * 0.1;
      motion[p] = 0;                                    // opens as the chain lands
      motion[p + 1] = line.rate;
      motion[p + 2] = 0.8 + rnd() * 0.5;
      motion[p + 3] = 0;
    }
    return {
      aPos: { array: pos, itemSize: 4 },
      aMotion: { array: motion, itemSize: 4 },
    };
  }

  // Mist cards: roof plant plumes, the coffee vent by the vending row, glow off the
  // wet crossing, a halo under the corner lamp, steam at the side-road kerb.
  const mistCards = [
    { x: -4.4, y: SITE.elev.roofSlab + 1.15, z: SITE.store.z0 + 2.8, s: 1.6, rise: 0.055, warm: 0.25, b: 0.75 },
    { x: -2.8, y: SITE.elev.roofSlab + 1.30, z: SITE.store.z0 + 2.8, s: 1.3, rise: 0.045, warm: 0.20, b: 0.60 },
    { x: -1.2, y: SITE.elev.roofSlab + 1.05, z: SITE.store.z0 + 2.8, s: 1.5, rise: 0.062, warm: 0.30, b: 0.65 },
    { x: SITE.vending[1].x + 0.95, y: 1.55, z: SITE.store.z1 + 0.85, s: 0.85, rise: 0.090, warm: 0.75, b: 1.00 },
    { x: (SITE.crossA.x0 + SITE.crossA.x1) / 2, y: 0.45, z: (SITE.crossA.z0 + SITE.crossA.z1) / 2, s: 2.8, rise: 0.018, warm: 0.15, b: 0.42 },
    { x: -6.5, y: 0.42, z: SITE.road.main.z0 + 0.9, s: 2.4, rise: 0.020, warm: 0.20, b: 0.38 },
    { x: SITE.fixtures.poleCorner.x, y: 4.20, z: SITE.fixtures.poleCorner.z, s: 1.8, rise: 0.030, warm: 0.55, b: 0.80 },
    { x: SITE.road.side.x0 + 2.2, y: 0.55, z: -3.4, s: 2.3, rise: 0.022, warm: 0.12, b: 0.34 },
  ];

  function mistAttrs() {
    const rnd = mulberry(CFG.seed.mist);
    const n = mistCards.length;
    const pos = new Float32Array(n * 4);
    const motion = new Float32Array(n * 4);
    const look = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const c = mistCards[i];
      const p = i * 4;
      pos[p] = c.x; pos[p + 1] = c.y; pos[p + 2] = c.z; pos[p + 3] = c.s;
      motion[p] = c.rise;
      motion[p + 1] = rnd();
      motion[p + 2] = rnd();
      motion[p + 3] = 2.2 + rnd() * 2.6;                // fbm repeats across the card
      look[p] = c.b;
      look[p + 1] = c.warm;
      look[p + 2] = 0;
      look[p + 3] = 0;
    }
    return {
      aPos: { array: pos, itemSize: 4 },
      aMotion: { array: motion, itemSize: 4 },
      aLook: { array: look, itemSize: 4 },
    };
  }

  // ---- meshes ---------------------------------------------------------------
  // Runtime state, declared before the first build() so applyDensity() can read it.
  let rainAmt = 0.72;
  let rainTarget = 0.72;
  let wind = 0;
  let windTarget = 0;
  let maskReady = false;
  let lastSharedTime = -1;

  const layers = { streak: null, splash: null, drip: null, dripSplash: null, mist: null };
  let rainBase = 0;
  let splashBase = 0;

  function drop(layer) {
    const m = layers[layer];
    if (!m) return;
    group.remove(m);
    m.dispose();
    m.geometry.dispose();
    layers[layer] = null;
  }

  function applyDensity() {
    const f = 0.1 + 0.9 * rainAmt;
    if (layers.streak) {
      const n = Math.max(64, (rainBase * f) | 0);
      if (layers.streak.count !== n) layers.streak.count = n;
    }
    if (layers.splash) {
      const s = Math.max(16, (splashBase * f) | 0);
      if (layers.splash.count !== s) layers.splash.count = s;
    }
  }

  function build(counts) {
    if (rainBase !== counts.rain) {
      drop('streak');
      rainBase = counts.rain;
      layers.streak = instanced(streakQuad, mats.streak, streakAttrs(rainBase), rainBase, 'rainStreaks');
      group.add(layers.streak);
    }
    if (splashBase !== counts.splash) {
      drop('splash');
      splashBase = counts.splash;
      layers.splash = instanced(flatQuad, mats.splash, splashAttrs(splashBase), splashBase, 'rainSplashes');
      group.add(layers.splash);
    }
    applyDensity();
  }

  // Counts do not depend on the tier, so these three are built once.
  layers.drip = instanced(streakQuad, mats.drip, dripAttrs(), dripCount, 'rainDrips');
  layers.dripSplash = instanced(flatQuad, mats.dripSplash, dripSplashAttrs(), dripLines.length, 'rainDripSplashes');
  layers.mist = instanced(streakQuad, mats.mist, mistAttrs(), mistCards.length, 'rainMist');
  layers.mist.renderOrder = 4;
  layers.drip.renderOrder = 7;
  layers.dripSplash.renderOrder = 7;
  group.add(layers.drip);
  group.add(layers.dripSplash);
  group.add(layers.mist);

  build(CFG.defaultTier);

  // The offscreen reflection pass hides this whole group - streaks mirrored into a
  // puddle read as scratches and the box would not match the mirrored camera. The
  // flag is on the group and on every child; nothing here relies on the group's own
  // visibility, so the integrator can hide either one.
  group.userData.reflectionSkip = true;
  group.userData.layers = layers;
  group.userData.uniforms = U;

  // ---- runtime behaviour ----------------------------------------------------
  function setIntensity(v) {
    rainTarget = v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function setWind(v) {
    windTarget = v < -1 ? -1 : v > 1 ? 1 : v;
  }

  function configure(tier) {
    const t = tier || CFG.defaultTier;
    const rain = Math.max(64, Math.floor(t.rain == null ? CFG.defaultTier.rain : t.rain));
    const splash = Math.max(16, Math.floor(t.splash == null ? CFG.defaultTier.splash : t.splash));
    const ripples = t.ripples == null ? 2 : t.ripples;
    U.uSplashLayers.value = ripples > 1 ? 2 : 1;
    // wet.js integrates fewer ripple octaves when ripples < 2, so keep the ring
    // population with it instead of over-sparking a calmer surface.
    locals.splash.uGain.value = CFG.gain.splash * (ripples > 1 ? 1 : 0.85);
    locals.streak.uGain.value = CFG.gain.streak * (ripples > 1 ? 1 : 0.94);
    build({ rain, splash });
  }

  function update(dt, time) {
    const d = dt > 0 ? (dt > 0.06 ? 0.06 : dt) : 0;
    rainAmt += (rainTarget - rainAmt) * (d * 2.5 > 1 ? 1 : d * 2.5);
    wind += (windTarget - wind) * (d * 1.2 > 1 ? 1 : d * 1.2);

    // The animation clock is the shared wet.uTime, so the streaks, the rings and the
    // ground ripples in wet.js can never drift apart. If the host ever stops driving
    // it, keep it moving here so the weather cannot freeze; while the host writes it
    // each frame this is a no-op.
    if (W.uTime) {
      const shared = W.uTime.value;
      if (shared === lastSharedTime) W.uTime.value = shared + d;
      else lastSharedTime = shared;
    }

    // Fail-safe: the shelter term needs the authored mask. Until it exists, rain
    // ignores it rather than vanishing under a zero texture.
    if (!maskReady && W.uWetMask.value) {
      maskReady = true;
      U.uHaveMask.value = 1;
    }

    // Two slow octaves of gusting: the curtain keeps breathing with the slider still.
    const gust = Math.sin(time * 0.21) * 0.62 + Math.sin(time * 0.53 + 1.7) * 0.27
      + Math.sin(time * 0.13 + 4.2) * 0.45;
    U.uWindNow.value = wind + gust * 0.09 * (0.3 + 0.7 * rainAmt);
    U.uRainAmt.value = rainAmt;
    U.uKeyGain.value = 0.85 + 0.4 * rainAmt;

    // The field rides the camera: one Vector3 write per frame.
    if (camera) {
      if (camera.parent) {
        U.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
      } else {
        const p = camera.position;
        U.uCamPos.value.set(p.x, p.y, p.z);
      }
    }

    // Density follows intensity by drawing fewer instances - changing `count` is
    // free, 42k per-frame CPU writes would not be.
    applyDensity();
  }

  return {
    group,
    uniforms: U,
    update,
    setIntensity,
    setWind,
    configure,
    // Read-only extras for the integrator's HUD / debugging.
    get counts() {
      return {
        streaks: layers.streak ? layers.streak.count : 0,
        splashes: layers.splash ? layers.splash.count : 0,
        drips: dripCount,
        dripSplashes: dripLines.length,
        mist: mistCards.length,
      };
    },
    dispose() {
      drop('streak');
      drop('splash');
      drop('drip');
      drop('dripSplash');
      drop('mist');
      streakQuad.dispose();
      flatQuad.dispose();
      for (const k in mats) mats[k].dispose();
      if (U.uMistTex.value) U.uMistTex.value.dispose();
      if (group.parent) group.parent.remove(group);
    },
  };
}
