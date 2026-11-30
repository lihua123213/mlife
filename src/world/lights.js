import {
  DirectionalLight, Group, HemisphereLight, PointLight, RectAreaLight, SpotLight, Vector3,
} from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { SITE, RES, LOT } from '../site.js';

// Night rig: almost nothing is a "sun". Store fluorescents, sodium-free LED street
// lamp, vending glow and signage carry the whole exposure budget.
export function createLights(renderer) {
  RectAreaLightUniformsLib.init();

  const group = new Group();
  group.name = 'lights';
  const sets = { signage: [], interior: [], street: [], vending: [], signal: [], ambience: [], home: [], cafe: [], neon: [] };
  const add = (light, set, target) => {
    group.add(light);
    if (target) { group.add(target); light.target = target; }
    if (set) sets[set].push(light);
    return light;
  };

  const hemi = new HemisphereLight(0x1d3350, 0x04060a, 0.62);
  hemi.position.set(0, 30, 0);
  add(hemi, 'ambience');

  const moon = new DirectionalLight(0x6f92c8, 0.34);
  moon.position.set(-26, 34, -16);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.camera.left = -26;
  moon.shadow.camera.right = 26;
  moon.shadow.camera.top = 26;
  moon.shadow.camera.bottom = -26;
  moon.shadow.camera.near = 4;
  moon.shadow.camera.far = 90;
  moon.shadow.bias = -0.0006;
  moon.shadow.normalBias = 0.028;
  add(moon, 'ambience');

  for (const [x, y, z, targetZ, color] of [
    [222, 24, -1.6, 3.5, 0xffc27a],
    [300, 28, 20.6, 14.5, 0x8fd8e8],
    [382, 23, -1.6, 3.5, 0xffc27a],
    [466, 30, 20.6, 14.5, 0x8fd8e8],
  ]) {
    const spill = new SpotLight(color, 0, 30, 0.52, 0.9, 2);
    spill.name = 'neonUpperFloorSpill';
    spill.position.set(x, y, z);
    spill.castShadow = false;
    spill.userData.neonIntensity = 1100;
    const target = new Group();
    target.position.set(x, SITE.neon.height + 0.25, targetZ);
    add(spill, 'neon', target);
  }

  // --- store interior: two big soft panels behind the glazing ---
  // Aimed down into the gondolas, not out at the street: a 6.4x2.5 m emitter pointed
  // at the pavement is what washes the wet ground to pure white.
  // RectAreaLight intensity is radiance, so anything past ~3 on a panel this close
  // and this large lands far above white.
  // Two bands, not one: a single row leaves the deep aisles black, which is what
  // made the shop read as a cave from the counter and as a white box from the street.
  // 0.98, down from 1.15: the taller fixtures and the stock rack above them now
  // present a metre more white to the ceiling panels, and that extra bounce is what
  // clipped the top third of every interior frame. The shopfront still reads bright
  // from the pavement because the signage emission, not these, carries that glow.
  for (const z of [SITE.store.z1 - 1.25, SITE.store.z0 + 3.0]) {
    for (const x of [-3.6, 2.9]) {
      const rl = new RectAreaLight(0xfff0d4, 0.98, 6.4, 2.5);
      rl.position.set(x, 2.85, z);
      rl.lookAt(x * 0.55, 0.0, z - 1.9);
      add(rl, 'interior');
    }
  }
  // The two fill points used to hang at 2.9 m and 2.6 m, i.e. 0.4 m under a
  // diffuse ceiling, where a 12 cd light with physical decay delivers 12/0.16 =
  // 75 times the irradiance it does at eye level. That is the white sheet the
  // interior shots kept showing. They came down into the room, and that fixed the
  // floor but put the warm one 0.2 m above the top board of a 2.1 m gondola —
  // 1.26 m from the chip bags and 2.4 m from the base, so every fixture arrived
  // with a scorched crown and a dark skirt. Halfway between, and off to the side
  // of the run it is meant to sell rather than directly over it.
  const innerWarm = new PointLight(0xffd9a0, 6.5, 13, 2);
  innerWarm.position.set(1.5, 2.62, SITE.store.z0 + 3.4);
  add(innerWarm, 'interior');
  const innerCool = new PointLight(0xd8ecff, 4.5, 12, 2);
  innerCool.position.set(4.2, 2.55, -1.9);
  add(innerCool, 'interior');

  // --- awning downlight: the pool of warm light on the wet pavement ---
  // 120 cd at decay 1.7 lands about 21x the irradiance of the street lamp on the
  // slab two metres under it, which is what turned the tactile paving into one
  // flat white sheet in every door-height frame.
  const spillTarget = new SpotLight(0xffe7c4, 72, 20, 0.78, 0.62, 1.7);
  spillTarget.position.set(0.4, SITE.canopy.y - 0.12, 1.45);
  const spillT = new Group();
  spillT.position.set(0.4, 0, 3.6);
  add(spillTarget, 'interior', spillT);

  const spillSide = new SpotLight(0xffeecd, 38, 15, 0.85, 0.7, 1.8);
  spillSide.position.set(8.5, 3.0, -3.0);
  const spillSideT = new Group();
  spillSideT.position.set(9.6, 0, 1.2);
  add(spillSide, 'interior', spillSideT);

  // --- canopy frontage wash ----------------------------------------------
  // One pool at the door is not how a konbini lights its own pavement: the strip of
  // downlights under the canopy runs the whole frontage, and the glazing throws a
  // metre of bright concrete onto the sidewalk from x -7 to x +7. With only the door
  // spill present, everything left of the entrance fell to the hemisphere alone, and
  // the wet shader then crushed that already dim albedo by uWetDark — so the base of
  // the hero shot carried a hard-edged black slab under the shopfront window. It is
  // not a reflection artefact and not a shadow: switch either off and it stays.
  // Decay 1.4 rather than the door's 1.7 because these have to reach the kerb, and
  // 96 cd because a wash that is meant to read as spill, not as a spotlight, has to
  // stay under the street lamp's specular pool in the same frame.
  for (const x of [-3.2, 3.2]) {
    const wash = new SpotLight(0xffe6c0, 96, 14, 0.9, 0.9, 1.4);
    wash.position.set(x, SITE.canopy.y0, 0.55);
    const washT = new Group();
    washT.position.set(x * 1.06, 0, 2.0);
    add(wash, 'interior', washT);
  }

  // --- signage: cool wash thrown out from under the fascia band ---
  // Kept clear of the sign face: a point light half a metre off a white field
  // contributes 1/d^2 of pure clipping and eats the lettering.
  const signGlow = new PointLight(0x9ce8ff, 9, 15, 2);
  signGlow.position.set(0, SITE.elev.glassTop + 0.25, SITE.store.z1 + 1.7);
  add(signGlow, 'signage');
  // The pink rim light has the same rule to obey: at 0.7 m off the sign face its
  // 1/d^2 burned a white hole straight through the right-hand green panel.
  const signGlow2 = new PointLight(0xff7fae, 6, 12, 2);
  signGlow2.position.set(SITE.store.x1 - 0.4, 3.6, SITE.store.z1 + 2.4);
  add(signGlow2, 'signage');
  const roofGlow = new PointLight(0xfff0c8, 12, 22, 2);
  roofGlow.position.set(0, SITE.elev.parapet + 1.6, -2.4);
  add(roofGlow, 'signage');

  // --- street lamp on the corner pole: the hero specular on wet asphalt ---
  const lampTarget = new Group();
  lampTarget.position.set(11.6, 0, 7.4);
  const lamp = new SpotLight(0xcfe4ff, 230, 34, 0.62, 0.72, 1.7);
  lamp.position.set(10.6, 6.55, 2.7);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.camera.near = 1.6;
  lamp.shadow.camera.far = 40;
  lamp.shadow.bias = -0.0009;
  lamp.shadow.normalBias = 0.03;
  add(lamp, 'street', lampTarget);

  const lampFar = new SpotLight(0xbcd6ff, 145, 30, 0.66, 0.75, 1.8);
  lampFar.position.set(-9.1, 6.4, 2.7);
  const lampFarT = new Group();
  lampFarT.position.set(-11.5, 0, 8.6);
  add(lampFar, 'street', lampFarT);

  // --- vending machine glow: the coloured pool on the wet pavement ---
  // These used to sit at z = 0.75, i.e. inside the cabinet, 12 cm in front of the
  // packs. With inverse-square falloff that is ~450× the irradiance a street lamp
  // puts on a wall, so every product in every machine clipped to white and the
  // atlas work was invisible. The light's actual job is the diffuse pool and the
  // specular streak on the sidewalk below the machine, so it lives out over the
  // pavement now, low and forward, where the packs are ~1.5 m away instead of 0.12.
  const vendColors = [0x6fd8ff, 0xffb070, 0x8affc0];
  SITE.vending.forEach((v, i) => {
    const p = new PointLight(vendColors[i % 3], 3.4, 8.5, 2);
    p.position.set(v.x + 0.95, 0.34, SITE.store.z1 + 2.35);
    add(p, 'vending');
  });

  const crossGlow = new PointLight(0xffe2b0, 6, 7, 2);
  crossGlow.position.set(SITE.fixtures.signal.x - 0.2, 2.65, SITE.fixtures.signal.z);
  add(crossGlow, 'signal');

  // --- コーポ・ヨリミチ ------------------------------------------------------
  // The one lit flat in a cold concrete wall is the whole reason the building is
  // worth looking at, so the interior gets the same treatment the shop gets: a big
  // soft panel for the general level, low points for warmth, and nothing bright
  // near a ceiling. 2.42 m is not 3.30 m; a fixture with decay 2 hung at 2.35
  // delivers four times what it does at table height and scorches every shelf top
  // in the room, which is exactly the mistake the gondolas already made.
  const RF = RES.F;
  // 共用部の灯り, straight off RES.lamps: the anchor, the housing residence.js draws
  // and the emitter here come from one table, so a light can no longer exist without
  // a fitting in front of it. They used to be three bare point lights on the hall's
  // centre line — the east side of the stair block — so the 踊り場 five metres west
  // of them received a fifth of the hall's irradiance and every turn read as a black
  // hole.
  //
  // They are area emitters now, not bulbs, and that is the actual root cause of the
  // black frames. A point light 1 m off a 袖壁 hands it its full intensity and hands
  // the wall two metres away a quarter of it, so to reach the far side of a stair
  // well you have to set it hot enough to burn the near side — which is why every
  // earlier attempt here oscillated between a black landing and a white streak with a
  // black skirt. An emitter's irradiance is radiance x solid angle, which stops
  // diverging: the same panel that lifts the far wall leaves the near one intact.
  // Same reason the shop interior works, and the 裏通 wash works.
  for (const lp of RES.lamps) {
    const ceil = lp.kind === 'ceil';
    const rl = new RectAreaLight(ceil ? 0xffe8c8 : 0xffe4c0, lp.i, lp.w, lp.h);
    rl.position.set(lp.x, lp.y - (ceil ? 0.10 : 0.0), lp.z);
    // Straight down for a ceiling fitting; out and a little down for the 袖壁 wash, so
    // the beam crosses the 踊り場 and the flights instead of skimming its own wall.
    rl.lookAt(ceil ? lp.x : lp.x + 3.0, ceil ? lp.y - 2.0 : lp.y - 0.55, lp.z);
    add(rl, 'home');
  }
  // 防犯灯 on the 袖壁 over the 裏通, governed by the 路灯 slider because that is
  // what it is. The fixture itself is a shielded hood: the beam goes down the 袖壁
  // and onto the 三和土, and the 庇 above it stays dark because a real hood never
  // lights its own soffit.
  // It cannot hang next to the wall it is supposed to light. At 0.42 m off the 袖壁
  // with decay 2, the patch of concrete level with the lamp received 12/0.18 = 68
  // times the irradiance of the door mat two metres below it, and the frame showed a
  // hard-edged white streak with a black skirt. So the lamp moves under the 庇's own
  // soffit, 0.60 m clear of the wall, and the cone closes at 20°: the 袖壁 between the
  // lamp and eye height then sits 23-54° off the axis, entirely outside the beam, and
  // the only concrete still in it is the low 袖壁 below the 三和土, which arrives at
  // 1.4 — a lit wall, not a burning one. What the fixture does is put a round warm
  // pool on the 三和土 and let the 防犯灯 below wash the wall.
  const genkan = new SpotLight(0xffd8a8, 18, 8, 0.35, 0.9, 2);
  genkan.position.set(RES.x1 + 0.60, RF[0] + RES.door.h + 0.02, (RES.door.z0 + RES.door.z1) / 2);
  const genkanT = new Group();
  genkanT.position.set(RES.x1 + 0.45, LOT.y, (RES.door.z0 + RES.door.z1) / 2);
  add(genkan, 'home', genkanT);

  // 裏通の光. The moon is a north-west light, so this whole face is permanently
  // back-lit and arrives as a black slab, and every point or spot tried inside the
  // 1.40 m gap scorches the half-metre of concrete nearest to it long before it can
  // reach the 笠木. A soft emitter facing the wall is the only fixture that puts the
  // same luminance on the 門灯's 袖壁 and on the 3F 窓 above it, which is what makes
  // the 打継目地 legible at all — the hooded fixture on the wall is the diegetic
  // excuse for it, and the visible 防犯灯 face is there to sell that.
  const alleyWash = new RectAreaLight(0x9fbfe0, 1.5, 1.30, 3.20);
  alleyWash.position.set(RES.x1 + 0.74, RF[0] + 2.42, -13.10);
  // Tilted about 40° down as well as across: aimed straight at the 外壁 it lights the
  // wall and leaves the 裏通's own surface — the thing this scene is built to show —
  // black under the fixture.
  alleyWash.lookAt(RES.x1 - 0.60, LOT.y, -13.10);
  add(alleyWash, 'street');

  // 搬入口の灯り. The shop's service elevation already has a hooded security lamp, two
  // back-lit 告知板 and a lit transom on it — and every one of those is an emissive
  // face, which lights nothing. So from the 301 窓 the whole west flank arrived as a
  // black plane with three bright dots floating in it. This is the light those dots are
  // supposed to be: a narrow warm cone off the 搬入口 that puts the 袖壁, the 庇 and a
  // long wet streak of 裏路地 into one frame. It hangs 0.52 m off the wall and 0.03 m
  // under the hood, which is far enough that nothing inside 150 mm of it exists.
  const dock = new SpotLight(0xffc98a, 24, 11, 0.60, 0.85, 1.7);
  dock.position.set(SITE.store.x0 - 0.52, 2.52, -4.60);
  const dockT = new Group();
  dockT.position.set(SITE.store.x0 - 2.40, LOT.y, -3.10);
  add(dock, 'street', dockT);

  // 裏庭の面. The 掃き出し窓 looks out over sixty square metres of wet asphalt that
  // nothing was lighting: the moon sits on the far side of the shop, and the room's own
  // 窓 spill only reaches the six metres directly beneath it — which is why the view
  // out of the room was rain and void. A wide, dim, cool emitter laid flat over the yard
  // gives that view a floor and a 樹木枡 to land on, and at four metres up and eight
  // across it never comes close enough to any one surface to burn it.
  const yard = new RectAreaLight(0x8fb0dc, 0.34, 7.60, 6.40);
  yard.position.set(-11.60, 4.20, -5.40);
  yard.lookAt(-11.60, LOT.y, -5.40);
  add(yard, 'street');

  // The ground wash sits below the crown; a soft canopy fill preserves petal colour above it.
  const canopy = new RectAreaLight(0xffe6de, 1.35, 5.0, 4.0);
  canopy.name = 'sakura-canopy-fill';
  canopy.position.set(-14.6, 8.2, -1.6);
  canopy.lookAt(SITE.fixtures.sakura.x, 4.8, SITE.fixtures.sakura.z);
  add(canopy, 'street');

  const roomZ = (RES.room.z0 + RES.room.z1) / 2;
  const roomX = (RES.room.x0 + RES.room.x1) / 2;
  const panel = new RectAreaLight(0xffe6c4, 1.12, 2.60, 1.70);
  panel.position.set(roomX + 0.6, RF[2] + RES.ceilH - 0.06, roomZ + 0.2);
  panel.lookAt(roomX + 0.6, RF[2], roomZ + 0.2);
  add(panel, 'home');
  // General wash for the flat. It is the only fixture in the room far enough from
  // every surface to be allowed to be a point light.
  const fill = new PointLight(0xffd6a0, 3.2, 9, 2);
  fill.position.set(roomX + 0.4, RF[2] + 1.20, roomZ);
  add(fill, 'home');
  // Neither switchable lamp can be a point light. The 机 lamp's shade is 0.13 m wide
  // and its mouth sits 0.35 m above the desk, so a point at the mouth gives the paper
  // cone (0.02 m away) five hundred times the irradiance of the notebook it is meant
  // to light — which is the white ball every frame of 301 has had in it so far, and
  // the 立式ライト's point was worse still: it hung *inside* the linen shade, 0.06 m
  // from an emissive disc, i.e. ~900. What works is putting the apex a couple of
  // centimetres outside the mouth and firing along the shade's own axis: every part
  // of the fixture then sits behind the cone and receives nothing, and the only bright
  // thing left is the pool — which is the whole point of a lamp. The 机 head used to
  // be tipped 0.9 rad, which aimed its beam off the desk onto the floor; 0.32 rad puts
  // the pool centre on the laptop, where a reader would actually point it.
  const deskLamp = new SpotLight(0xffcf94, 0.38, 2.4, 0.72, 0.95, 2);
  deskLamp.position.set(roomX - 0.679, RF[2] + 1.071, roomZ + 1.809);
  deskLamp.lookAt(roomX - 0.761, RF[2] + 0.596, roomZ + 1.675);
  add(deskLamp, 'home');
  const floorLamp = new SpotLight(0xffd9a0, 3.8, 5.2, 0.85, 0.9, 2);
  floorLamp.position.set(roomX - 2.67, RF[2] + 1.34, roomZ + 0.61);
  floorLamp.lookAt(roomX - 2.67, RF[2], roomZ + 0.61);
  add(floorLamp, 'home');
  const strip = new RectAreaLight(0xffeed6, 2.6, 0.45, 1.50);
  strip.position.set(roomX + 2.96, RF[2] + 1.95, roomZ - 0.80);
  strip.lookAt(roomX + 2.96, RF[2] + 0.88, roomZ - 0.80);
  add(strip, 'home');

  // 窓 spill: the reason to have a lit room on a rainy night is what it does to the
  // street below it. Hung just outside the 掃き出し窓, above the balcony slab, and
  // aimed down the alley face so the warm rectangle lands on wet asphalt and on the
  // shop's own roof — no shadow map, because the balcony is supposed to be lit.
  const winSpill = new SpotLight(0xffdcb0, 30, 13, 0.80, 0.95, 1.5);
  winSpill.position.set((RES.win.x0 + RES.win.x1) / 2, RF[2] + 1.50, RES.z1 + 0.48);
  const winSpillT = new Group();
  winSpillT.position.set(RES.win.x0 + 1.0, LOT.y, RES.z1 + 3.8);
  add(winSpill, 'home', winSpillT);

  const mapFocusOffset = new Vector3();
  return {
    group,
    sets,
    shadowLights: [moon, lamp],
    focus: (target) => {
      moon.target.position.copy(target);
      moon.target.updateMatrixWorld();
    },
    setMapFocus(id) {
      const neon = id === 'neon';
      hemi.intensity = neon ? 1.75 : 0.62;
      moon.intensity = neon ? 0.78 : 0.34;
      for (const light of sets.neon) light.intensity = neon ? light.userData.neonIntensity : 0;
      const center = new Vector3();
      if (neon) {
        center.set(
          (SITE.neon.bounds.x0 + SITE.neon.bounds.x1) / 2,
          0,
          (SITE.neon.bounds.z0 + SITE.neon.bounds.z1) / 2,
        );
      }
      const delta = center.clone().sub(mapFocusOffset);
      for (const light of [moon, lamp]) {
        light.position.add(delta);
        light.target.position.add(delta);
        light.target.updateMatrixWorld();
        light.shadow.needsUpdate = true;
      }
      mapFocusOffset.copy(center);
      if (renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
    },
    setShadowResolution(size, lightCount) {
      const casters = [moon, lamp].slice(0, Math.max(0, lightCount));
      [moon, lamp].forEach((l, i) => {
        const on = i < lightCount;
        l.castShadow = on;
        // Dropping a light from the tier (high 2 -> medium 1 -> low 0) left its
        // 1024/2048 shadow render target allocated for the rest of the session.
        if (l.shadow.map && (!on || l.shadow.mapSize.x !== size)) {
          l.shadow.map.dispose();
          l.shadow.map = null;
        }
        if (on && l.shadow.mapSize.x !== size) l.shadow.mapSize.set(size, size);
      });
      const walk = spillTarget;
      walk.castShadow = false;
      return casters;
    },
    positions: {
      lamp: new Vector3(10.6, 6.55, 2.7),
      lampFar: new Vector3(-9.1, 6.4, 2.7),
      spill: new Vector3(0.4, SITE.canopy.y - 0.12, 1.45),
    },
  };
}
