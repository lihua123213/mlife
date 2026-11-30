// ---------------------------------------------------------------------------
// The control panel. It owns no state: every widget reads `params` once at build
// time and writes back through params.set / params.setQuality, so main.js's single
// params.on listener stays the only path from UI to the scene. That is also why a
// preset or a keyboard shortcut can move a slider — it calls params.set, and the
// panel subscribes to the same emit to refresh its own widgets.
// ---------------------------------------------------------------------------

import { params } from '../params.js';
import { QUALITY_NAMES } from '../params.js';
import { assetUrl } from '../core/asset-url.js';

const JP = {
  view: '视角', weather: '天气', refl: '地面反射', look: '画面调色',
  lights: '灯光', audio: '音效', quality: '渲染画质',
};

const fmt = {
  pct: (v) => `${Math.round(v * 100)}%`,
  x2: (v) => v.toFixed(2),
  one: (v) => v.toFixed(1),
};

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

// ---------------------------------------------------------------- widgets ---

function slider(host, { label, key, min, max, step, format, get, set }) {
  const row = el('div', 'row');
  const lab = el('label', null, label);
  const inp = document.createElement('input');
  inp.type = 'range';
  inp.min = min; inp.max = max; inp.step = step;
  const out = el('output');
  const read = get || (() => params[key]);
  const write = set || ((v) => params.set(key, v));
  const paint = () => { out.textContent = (format || fmt.x2)(read()); };
  inp.value = read();
  paint();
  inp.addEventListener('input', () => { write(parseFloat(inp.value)); paint(); });
  row.append(lab, inp, out);
  host.append(row);
  return { sync: () => { inp.value = read(); paint(); } };
}

function toggle(host, { label, key, onChange }) {
  const lab = el('label', 'sw');
  lab.append(el('span', null, label));
  const inp = document.createElement('input');
  inp.type = 'checkbox';
  inp.checked = !!params[key];
  const knob = el('i');
  lab.append(inp, knob);
  inp.addEventListener('change', () => {
    params.set(key, inp.checked);
    if (onChange) onChange(inp.checked);
  });
  host.append(lab);
  return { sync: () => { inp.checked = !!params[key]; } };
}

function segment(host, { label, options, get, choose }) {
  const wrap = el('div', 'row');
  wrap.append(el('label', null, label));
  const seg = el('div', 'seg');
  const btns = [];
  for (const o of options) {
    const b = el('button', null, o.text);
    b.type = 'button';
    b.addEventListener('click', () => { choose(o.value); sync(); });
    seg.append(b);
    btns.push({ b, value: o.value });
  }
  const sync = () => {
    const cur = get();
    // `value` here is the option from the closure; button.value is the DOM
    // element's own (empty) value property, which would never match.
    for (const { b, value } of btns) b.setAttribute('aria-pressed', String(value === cur));
  };
  wrap.append(seg, el('span'));
  host.append(wrap);
  sync();
  return { sync };
}

function section(host, title, { open = true } = {}) {
  const sec = el('div', 'sec');
  sec.dataset.open = open ? '1' : '0';
  // A real button, not a clickable div: the CSS already styles it as one, and
  // this makes collapse/expand reachable with Tab + Enter/Space.
  const head = el('button', 'sec__head');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(open));
  head.append(el('span', null, title), el('span', 'chev', '⌄'));
  const body = el('div', 'sec__body');
  head.addEventListener('click', () => {
    const next = sec.dataset.open !== '1';
    sec.dataset.open = next ? '1' : '0';
    head.setAttribute('aria-expanded', String(next));
  });
  sec.append(head, body);
  host.append(sec);
  return body;
}

// ------------------------------------------------------------------ panel ---

export function createPanel({ presets, onPreset, onMode, onAudio }) {
  const root = document.getElementById('panel');
  root.innerHTML = '';
  const baseline = params.captureBaseline();

  const title = el('div', 'panel__title');
  title.append(el('h1', null, '场景设置'), el('span', null, 'H 键收起'));
  root.append(title);

  const syncers = [];
  const add = (s) => { syncers.push(s); return s; };

  // ---- 视角 ---------------------------------------------------------------
  {
    const b = section(root, JP.view);
    add(segment(b, {
      label: '模式',
      options: [{ text: '轨道', value: 'orbit' }, { text: '步行', value: 'walk' }],
      get: () => params.mode,
      choose: (v) => onMode(v),
    }));
    const grid = el('div', 'grid2');
    for (const p of presets) {
      const btn = el('button', 'btn', p.label);
      btn.type = 'button';
      btn.title = p.note || '';
      btn.addEventListener('click', () => onPreset(p));
      grid.append(btn);
    }
    b.append(grid);
    add(toggle(b, { label: '显示兴趣点 (O)', key: 'hotspots' }));
  }

  // ---- 天气 ---------------------------------------------------------------
  {
    const b = section(root, JP.weather);
    add(slider(b, { label: '雨量', key: 'rain', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(slider(b, { label: '风', key: 'wind', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(slider(b, { label: '地面湿度', key: 'wetness', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(slider(b, { label: '水洼', key: 'puddle', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(slider(b, { label: '涟漪', key: 'ripple', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(slider(b, { label: '雾气', key: 'fog', min: 0, max: 1, step: 0.01, format: fmt.pct }));
  }

  // ---- 反射 ---------------------------------------------------------------
  {
    const b = section(root, JP.refl);
    add(toggle(b, { label: '开启平面反射', key: 'reflect' }));
    add(slider(b, { label: '反射强度', key: 'reflStrength', min: 0, max: 1.6, step: 0.01 }));
    add(slider(b, { label: '反射模糊', key: 'reflBlur', min: 0, max: 1, step: 0.01 }));
  }

  // ---- 画面 ---------------------------------------------------------------
  {
    const b = section(root, JP.look, { open: false });
    add(slider(b, { label: '曝光', key: 'exposure', min: 0.4, max: 1.8, step: 0.01 }));
    add(slider(b, { label: '泛光', key: 'bloom', min: 0, max: 1.2, step: 0.01 }));
    add(slider(b, { label: '泛光阈值', key: 'bloomThreshold', min: 0.4, max: 2.4, step: 0.01 }));
    add(slider(b, { label: '日系调色', key: 'japan', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(slider(b, { label: '颗粒', key: 'grain', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(slider(b, { label: '暗角', key: 'vignette', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(slider(b, { label: '色散', key: 'aberration', min: 0, max: 1, step: 0.01, format: fmt.pct }));
    add(toggle(b, { label: '镜片水珠', key: 'lensRain' }));
  }

  // ---- 灯光 ---------------------------------------------------------------
  {
    const b = section(root, JP.lights, { open: false });
    const mk = (label, sub) => add(slider(b, {
      label,
      key: `lit.${sub}`,
      min: 0, max: 2, step: 0.01,
      get: () => params.lit[sub],
      set: (v) => { params.lit[sub] = v; params.emit('lit', sub); },
    }));
    mk('招牌', 'signage'); mk('室内', 'interior'); mk('路灯', 'street');
    mk('自动贩卖机', 'vending'); mk('信号灯', 'signal');
    // The flat has its own rig: killing 招牌 must not be the only way to get a dark
    // building, and the corridor lights are not the shop's.
    mk('住宅灯', 'home');
    mk('猫咖灯', 'cafe');
  }

  // ---- 音效 ---------------------------------------------------------------
  {
    const b = section(root, JP.audio, { open: false });
    add(toggle(b, { label: '雨声', key: 'audio', onChange: (v) => onAudio(!!v) }));
    add(slider(b, { label: '音量', key: 'volume', min: 0, max: 1, step: 0.01, format: fmt.pct,
      set: (v) => { params.volume = v; params.emit('volume', v); } }));
  }

  // ---- 画质 ---------------------------------------------------------------
  {
    const b = section(root, JP.quality, { open: false });
    const names = { high: '高', medium: '中', low: '低' };
    add(segment(b, {
      label: '档位',
      options: QUALITY_NAMES.map((n) => ({ text: names[n] || n, value: n })),
      get: () => params.quality,
      choose: (v) => params.setQuality(v),
    }));
    add(toggle(b, { label: '按帧率自动降档', key: 'autoQuality' }));
  }

  const restore = el('button', 'btn restore');
  restore.type = 'button';
  restore.textContent = '恢复基础设置';
  restore.title = '恢复本次启动时的场景参数，不重置相机与人物位置';
  restore.addEventListener('click', () => {
    params.restoreBaseline(baseline);
    onAudio?.(params.audio);
  });
  root.append(restore);

  const credit = el('details', 'credit');
  credit.append(el('summary', null, '素材与授权'));
  const creditBody = el('div', 'credit__body');
  creditBody.append(el('p', null,
    'Mlife\nThree.js r187 · 平面反射 + 湿地面 BRDF · 程序化雨与音效\n招牌为虚构，包装参考素材由用户提供'));
  creditBody.append(el('p', null,
    '猫基础模型：“An Animated Cat” by Evil_Katz；原作 “Cat [Murdered: Soul Suspect]” by is.，CC BY 4.0。已调整缩放、贴地、动画名称、毛色与实时材质。'));
  const catSource = el('a', null, '猫模型来源');
  catSource.href = 'https://sketchfab.com/3d-models/an-animated-cat-aec25699660043a29595f9572149d1e8';
  catSource.target = '_blank';
  catSource.rel = 'noopener noreferrer';
  const catLicense = el('a', null, 'CC BY 4.0');
  catLicense.href = 'https://creativecommons.org/licenses/by/4.0/';
  catLicense.target = '_blank';
  catLicense.rel = 'noopener noreferrer';
  const catLinks = el('p', 'credit__links');
  catLinks.append(catSource, ' · ', catLicense);
  creditBody.append(catLinks);
  creditBody.append(el('p', null,
    'Poly Haven 纹理、HDRI 与桌子：CC0。VRM：pixiv Inc.，VRM Public License 1.0。Ferrari 458 Italia model by vicent091036（授权待核验）。'));
  const report = el('a', null, '完整资产授权清单');
  report.href = assetUrl('models/ASSET_PROVENANCE.json');
  report.target = '_blank';
  report.rel = 'noopener noreferrer';
  const reportLine = el('p', 'credit__links');
  reportLine.append(report);
  creditBody.append(reportLine);
  credit.append(creditBody);
  root.append(credit);

  const tab = el('button', 'panel__toggle');
  tab.type = 'button';
  tab.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Zm0-5.9 1.1 2.2 2.5-.2.9 2.3 2.1 1.4-.7 2.4.7 2.4-2.1 1.4-.9 2.3-2.5-.2L12 21.5l-1.1-2.2-2.5.2-.9-2.3-2.1-1.4.7-2.4-.7-2.4 2.1-1.4.9-2.3 2.5.2L12 2.5Z"/></svg>';
  tab.setAttribute('aria-label', '打开场景设置');
  tab.setAttribute('aria-controls', 'panel');
  document.body.append(tab);

  const setHidden = (v) => {
    root.dataset.hidden = v ? '1' : '0';
    root.setAttribute('aria-hidden', String(v));
    // The hidden state is only opacity/pointer-events. Without inert, Tab walks
    // into invisible sliders and the ARIA tree still contains them.
    root.inert = v;
    tab.setAttribute('aria-expanded', String(!v));
    tab.setAttribute('aria-label', v ? '打开场景设置' : '收起场景设置');
    params.showPanel = !v;
  };
  setHidden(!params.showPanel);
  tab.addEventListener('click', () => setHidden(root.dataset.hidden !== '1'));
  window.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.key === 'h' || e.key === 'H' || (e.key === 'Escape' && root.dataset.hidden !== '1')) {
      setHidden(root.dataset.hidden !== '1');
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (root.dataset.hidden === '1' || root.contains(e.target) || tab.contains(e.target)) return;
    setHidden(true);
  });

  // Anything that moves params without touching a widget (presets, hotkeys,
  // auto-quality) still has to move the UI back.
  params.on(() => { for (const s of syncers) s.sync(); });

  return { root, tab, setHidden };
}
