// ---------------------------------------------------------------------------
// Hotspots: world-anchored labels that double as camera shortcuts. They are DOM,
// not sprites, so the text stays crisp and screen-reader reachable, and they are
// positioned from a single projected point per anchor.
//
// There is no depth test against the scene. Instead an anchor fades out by
// distance and hides when it falls behind the camera, which is enough to keep the
// overlay legible without a per-frame raycast for every label.
// ---------------------------------------------------------------------------

import { Vector3 } from 'three';
import { SITE, RES } from '../site.js';

const V = new Vector3();

export function createHotspots({ camera, dom, onSelect, enabled }) {
  const layer = document.createElement('div');
  layer.className = 'hotspots';
  layer.setAttribute('aria-label', '场景兴趣点');
  document.body.append(layer);

  const spots = [
    {
      id: 'sign', at: [0, SITE.elev.fasciaTop + 0.5, SITE.store.z1 + 0.5],
      title: 'ヨリミチ・マート 24H',
      body: '招牌是绿色 LED 灯箱，夜间常亮。雨夜里它也是地面反射里最亮的一条。',
      preset: 'front',
    },
    {
      id: 'door', at: [(SITE.door.x0 + SITE.door.x1) / 2, 1.75, SITE.store.z1 + 0.3],
      title: '自动门',
      body: '走近会自动滑开并触发店内迎客音。切换到步行模式后可以走进去。',
      preset: 'door',
    },
    {
      id: 'vend', at: [SITE.vending[1].x, 1.75, SITE.store.z1 + 0.95],
      title: '自动贩卖机',
      body: '三台机器、三套独立程序化贴图。灯管是场景里唯一的冷色点光源之一。',
      preset: 'vending',
    },
    {
      id: 'cross', at: [(SITE.crossA.x0 + SITE.crossA.x1) / 2, 0.35, (SITE.crossA.z0 + SITE.crossA.z1) / 2],
      title: '斑马线',
      body: '行灯与行人信号同步：14 秒绿、4 秒黄、12 秒红。',
      preset: 'cross',
    },
    {
      id: 'pole', at: [SITE.fixtures.poleCorner.x, 4.4, SITE.fixtures.poleCorner.z],
      title: '电线杆与架空线',
      body: '四根电杆、松弛悬链线、碍子与变压器。日本街角最常见的天际线元素。',
      preset: 'corner',
    },
    {
      id: 'bike', at: [SITE.fixtures.bikeRack.x + 1.2, 0.95, SITE.fixtures.bikeRack.z],
      title: '驻轮场',
      body: '四辆自行车停在 U 型车架上，全部为合并几何体，共 96 根轮辐。',
      preset: 'corner',
    },
    {
      id: 'bin', at: [SITE.bins.x, 1.05, SITE.bins.z0 - 0.8],
      title: '垃圾投放点',
      body: '可燃 / 不燃 / PET 三分类，标识牌为程序化生成。',
      preset: 'corner',
    },
    {
      id: 'entry', at: [RES.x1 + 0.12, 1.85, (RES.door.z0 + RES.door.z1) / 2],
      title: 'コーポ・ヨリミチ',
      body: '主角住的木造公寓：里路、門灯、邮箱与通到三楼的段差楼梯。走近门会自动推开。',
      preset: 'home',
    },
    {
      id: 'room', at: [(RES.win.x0 + RES.win.x1) / 2, RES.F[2] + 1.30, RES.z1 - 0.1],
      title: '301 号室',
      body: '全场唯一可进入的房间。窓前是书桌，窗外右前方就是便利店的灯箱。',
      preset: 'room',
    },
  ];

  const nodes = spots.map((s) => {
    const btn = document.createElement('button');
    btn.className = 'hotspot';
    btn.type = 'button';
    btn.title = s.title;
    btn.innerHTML = `<i class="hotspot__dot"></i><span class="hotspot__label">${s.title}</span>`;
    btn.addEventListener('mouseenter', () => showTip(s, btn));
    btn.addEventListener('mouseleave', hideTip);
    btn.addEventListener('focus', () => showTip(s, btn));
    btn.addEventListener('blur', hideTip);
    btn.addEventListener('click', () => onSelect(s));
    layer.append(btn);
    return { spot: s, btn, at: new Vector3(s.at[0], s.at[1], s.at[2]) };
  });

  const tip = dom.tooltip;

  function showTip(s, btn) {
    if (!tip) return;
    tip.innerHTML = `<b>${s.title}</b>${s.body}`;
    tip.dataset.wide = '1';
    const r = btn.getBoundingClientRect();
    tip.style.left = `${Math.round(r.left + r.width / 2)}px`;
    tip.style.top = `${Math.round(r.top - 10)}px`;
    tip.dataset.show = '1';
  }
  function hideTip() { if (tip) { tip.dataset.show = '0'; delete tip.dataset.wide; } }

  let on = enabled !== false;

  function update(width, height) {
    layer.style.visibility = on ? 'visible' : 'hidden';
    if (!on) { hideTip(); return; }
    for (const n of nodes) {
      V.copy(n.at).project(camera);
      const behind = V.z > 1;
      const dist = camera.position.distanceTo(n.at);
      const x = (V.x * 0.5 + 0.5) * width;
      const y = (-V.y * 0.5 + 0.5) * height;
      const near = Math.max(0, Math.min(1, (dist - 2.2) / 3.5));
      const far = Math.max(0, Math.min(1, (58 - dist) / 18));
      const a = behind ? 0 : near * far;
      n.btn.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      n.btn.style.opacity = a.toFixed(3);
      n.btn.style.pointerEvents = a > 0.35 ? 'auto' : 'none';
      // Faded/behind-camera markers must leave the tab order too, or Tab stops
      // on an invisible button and the tooltip is placed off-screen.
      n.btn.tabIndex = a > 0.35 ? 0 : -1;
      n.btn.setAttribute('aria-hidden', String(a <= 0.35));
    }
  }

  return {
    update,
    set enabled(v) { on = !!v; if (!on) hideTip(); },
    get enabled() { return on; },
    dispose() { layer.remove(); },
  };
}
