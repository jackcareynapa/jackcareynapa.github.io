/* Listening Station: the 3D room.
   A real-time scene, built to the owner's dusk reference: a silver cassette deck on a walnut desk,
   a desk lamp, rain on the window, a mug and the cassettes in their cases.
   Units are centimetres. Every control is real geometry that moves; engraving is printed into the
   faceplate's own textures so the metal lights it. app.js drives it through window.STATION_VIEW. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from './vendor/three/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from './vendor/three/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/three/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './vendor/three/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from './vendor/three/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from './vendor/three/jsm/postprocessing/OutputPass.js';
import { Reflector } from './vendor/three/jsm/objects/Reflector.js';

const C = window.STATION;
const LOOK = new URLSearchParams(location.search).get('look') === 'lofi' ? 1 : 0;
const BASE = C ? C.site.base : '/';
const D2R = Math.PI / 180;
const CASE_LABEL = { about: 'About', projects: 'Projects', resume: 'Experience', coursework: 'Coursework', contact: 'Contact' };

/* ------------------------------------------------------------------ small utilities */
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = {
  inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
  out: (k) => 1 - Math.pow(1 - k, 3),
  in: (k) => k * k * k,
  back: (k) => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); },
};

/* no pixel is ever drawn more than five times as bright as white. It looks the same, but a hair-thin highlight can no longer
   outshine its neighbours so far that smoothing, glow and reflections break it into dashes and dots */
THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace('vec4( outgoingLight,', 'vec4( min( outgoingLight, vec3( 5. ) ),');
/* and where a shape covers only part of a pixel, the direction its surface faces is read at a point inside the shape. The
   pixel's centre can lie just past the edge, where that direction is a wild guess that shows up as a stray bright dot */
for (const part of ['normal_pars_vertex', 'normal_pars_fragment']) THREE.ShaderChunk[part] = THREE.ShaderChunk[part].replace('varying vec3 vNormal;', 'centroid varying vec3 vNormal;');

/* ------------------------------------------------------------------ the view */
function createView() {
  // one graphics context, asked for here so its absence is known first. It gets no smoothing or depth of its own:
  // the room is drawn into the post chain's buffers, which have both
  const surface = document.createElement('canvas');
  const gl = surface.getContext('webgl2', { alpha: true, depth: false, stencil: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) return null;

  const host = document.getElementById('scene');
  const COARSE = matchMedia('(pointer: coarse)').matches;
  // small devices, and visitors saving data, get a plainer room from the start
  const nav = navigator, LITE = !!((nav.connection && nav.connection.saveData) || (nav.deviceMemory && nav.deviceMemory <= 2) || (nav.hardwareConcurrency && nav.hardwareConcurrency <= 2));
  const renderer = new THREE.WebGLRenderer({ canvas: surface, context: gl });
  renderer.debug.checkShaderErrors = false;                 // asking a program for its errors stops the page until it has compiled
  renderer.setClearColor(0x080504, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'deck-canvas';
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.append(renderer.domElement);

  const PERF = { scale: 1, max: 1.5, min: 0.6, acc: 0, n: 0, cool: 0, slow: 0, raisedAt: -99, frame: 0, moving: true, shadowFrames: 4, onScreen: true, live: false, covered: false, coverAt: 0, movedAt: 0, news: 0 };
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x080504);
  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 2, 700);

  /* every printed surface is painted on a canvas: once the fonts are in, one at a time so the page keeps answering, and
     the canvas is let go when the GPU has its copy. After a lost graphics connection they are simply painted again.
     Phones show everything smaller, so theirs are half the size: a quarter of the memory. */
  const paints = [];
  function painted(w, h, draw, { srgb = true, wrap = false, size = 1 } = {}) {
    const c = document.createElement('canvas'), t = new THREE.Texture(c), k = size * (COARSE ? 0.5 : 1);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = Math.min(COARSE ? 4 : 16, renderer.capabilities.getMaxAnisotropy());
    t.onUpdate = () => { c.width = c.height = 0; };
    paints.push(() => {
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      const g = c.getContext('2d'); g.scale(c.width / w, c.height / h); draw(g);
      t.needsUpdate = true; return t;
    });
    return t;
  }
  /* small parts that never move apart become one mesh: far fewer things to draw */
  const at = (x, y, z, rx = 0, rz = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)).setPosition(x, y, z);
  function fuse(parts) {
    const gs = parts.map(([geo, m]) => (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m));
    const out = new THREE.BufferGeometry();
    for (const [name, n] of [['position', 3], ['normal', 3], ['uv', 2]]) {
      const all = new Float32Array(gs.reduce((sum, g) => sum + g.attributes[name].array.length, 0)); let o = 0;
      for (const g of gs) { all.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
      out.setAttribute(name, new THREE.BufferAttribute(all, n));
    }
    return out;
  }

  /* ---------------------------------------------------------------- shared surfaces */
  function brushed(g, w, h, base, seed, streak = 0.07) {
    const r = rng(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < h * 3; i++) {
      const y = r() * h, x = r() * w * 0.9 - w * 0.2, len = w * (0.2 + r() * 0.9);
      g.fillStyle = r() < 0.5 ? `rgba(255,255,255,${r() * streak})` : `rgba(0,0,0,${r() * streak * 1.2})`;
      g.fillRect(x, y, len, 1 + (r() < 0.1 ? 1 : 0));
    }
  }
  function brushedRough(g, w, h, seed, lo = 70, hi = 120) {
    const r = rng(seed);
    g.fillStyle = `rgb(255,${(lo + hi) >> 1},255)`; g.fillRect(0, 0, w, h);
    for (let i = 0; i < h * 2; i++) {
      const y = r() * h, x = r() * w - w * 0.2, len = w * (0.2 + r() * 0.8);
      g.fillStyle = `rgba(255,${Math.round(lo + r() * (hi - lo))},255,.6)`;
      g.fillRect(x, y, len, 1);
    }
  }
  function wood(g, w, h, seed, dark = '#2a160c', light = '#6b3f22') {
    const r = rng(seed);
    const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, dark); grd.addColorStop(0.5, light); grd.addColorStop(1, dark);
    g.fillStyle = '#4a2a16'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const y0 = r() * h, amp = 4 + r() * 18, f = 0.002 + r() * 0.006, ph = r() * 10;
      g.strokeStyle = r() < 0.5 ? `rgba(20,8,2,${0.15 + r() * 0.35})` : `rgba(150,90,50,${0.08 + r() * 0.18})`;
      g.lineWidth = 0.6 + r() * 2.6;
      g.beginPath();
      for (let x = 0; x <= w; x += 8) { const y = y0 + Math.sin(x * f + ph) * amp + Math.sin(x * f * 3.1 + ph) * amp * 0.3; x ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    }
    g.globalAlpha = 0.25; g.fillStyle = grd; g.fillRect(0, 0, w, h); g.globalAlpha = 1;
  }

  const M = {};
  /* what the metals reflect: the lamp's glow, the window high and low, the unlit room, and where the glow sits (across, and up the wall) */
  const ROOM = { k: { value: 1 }, lamp: { value: new THREE.Color() }, sky: { value: new THREE.Color() }, low: { value: new THREE.Color() }, dim: { value: new THREE.Color() }, glow: { value: new THREE.Vector2() } };
  {
    const alMap = painted(512, 512, (g) => brushed(g, 512, 512, '#c9c4bb', 3, 0.09), { wrap: true });
    const alRough = painted(512, 512, (g) => brushedRough(g, 512, 512, 5, 60, 110), { srgb: false, wrap: true });
    M.alu = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: alMap, metalness: 1, roughness: 1, roughnessMap: alRough, anisotropy: 0.6 });
    M.aluDark = new THREE.MeshPhysicalMaterial({ color: 0x9a948b, map: alMap, metalness: 1, roughness: 1, roughnessMap: alRough, anisotropy: 0.4 });
    M.chrome = new THREE.MeshPhysicalMaterial({ color: 0xe8e4dc, metalness: 1, roughness: 0.12 });
    M.black = new THREE.MeshStandardMaterial({ color: 0x0b0908, roughness: 0.55 });
    M.cavity = new THREE.MeshStandardMaterial({ color: 0x070504, roughness: 0.9 });
    M.gloss = new THREE.MeshPhysicalMaterial({ color: 0x0d0a09, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
    const walnut = painted(1024, 512, (g) => wood(g, 1024, 512, 11), { wrap: true });
    M.walnut = new THREE.MeshPhysicalMaterial({ map: walnut, color: 0xd6b49a, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.18 });
    const deskWood = painted(2048, 1024, (g) => wood(g, 2048, 1024, 21, '#3a1d0e', '#8a4f28'), { wrap: true, size: COARSE ? 2 : 1 });
    deskWood.repeat.set(1.4, 1);
    M.desk = new THREE.MeshStandardMaterial({ map: deskWood, color: 0xc08a66, roughness: 0.4 });
    const wall = painted(1024, 1024, (g) => wood(g, 1024, 1024, 31, '#140904', '#2e180c'), { wrap: true });
    wall.rotation = Math.PI / 2; wall.repeat.set(3, 2);
    M.wall = new THREE.MeshStandardMaterial({ map: wall, color: 0x8a6a58, roughness: 0.7 });
    M.glassDark = new THREE.MeshPhysicalMaterial({ color: 0x0a0806, transparent: true, opacity: 0.28, roughness: 0.03, metalness: 0, clearcoat: 1, depthWrite: false });
  }
  const mesh = (geo, mat, cast = true, recv = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = recv; return m; };

  /* ---------------------------------------------------------------- faceplate artwork (printed into the metal) */
  const PU = 60, PW = 46, PH = 23;                        // panel: 46 × 23 cm, 60 px per cm
  const px = (u) => (u + PW / 2) * PU, py = (v) => (PH - v) * PU;
  /* the plate is two pictures of the same artwork: its colour, and how rough and metallic each spot is */
  let plate = null, engraving = '';
  const ink = (fn) => { plate.save(); fn(plate, engraving); plate.restore(); };
  function paintPlate(g, rough) {
    const w = PW * PU, h = PH * PU; plate = g; engraving = rough ? 'rgb(255,235,0)' : '#100c0a';
    if (rough) {
      brushedRough(g, w, h, 9, 70, 118);                    // G: roughness, B: metalness
      g.globalCompositeOperation = 'multiply'; g.fillStyle = 'rgb(255,255,214)'; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';
    } else {
      brushed(g, w, h, '#aca69d', 7, 0.08);
      // a soft falloff: the metal darkens a little toward the bottom edge, like the reference
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,255,255,0.05)'); gr.addColorStop(1, 'rgba(0,0,0,0.12)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
    engrave(rough);
  }
  function text(t, u, v, { size = 0.5, font = 'Jost', weight = 600, align = 'center', style = '', width = null, spacing = 0 } = {}) {
    ink((g, c) => {
      g.fillStyle = c;
      g.font = `${style} ${weight} ${size * PU}px "${font}"`;
      g.textAlign = align; g.textBaseline = 'alphabetic';
      if ('letterSpacing' in g) g.letterSpacing = `${spacing * PU}px`;
      if (width) {
        const m = g.measureText(t).width;
        g.save(); g.translate(px(u), py(v)); g.scale((width * PU) / m, 1); g.fillText(t, 0, 0);
        g.strokeStyle = g.fillStyle; g.lineWidth = size * PU * 0.1; g.strokeText(t, 0, 0); g.restore();
      } else { g.fillText(t, px(u), py(v)); if (size >= 0.8) { g.strokeStyle = g.fillStyle; g.lineWidth = size * PU * 0.05; g.strokeText(t, px(u), py(v)); } }
    });
  }
  function arcTicks(cu, cv, r, a0, a1, n, len, labels) {
    ink((g, c) => {
      g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 0.05 * PU;
      for (let i = 0; i <= n; i++) {
        const a = (a0 + ((a1 - a0) * i) / n) * D2R;
        const x = px(cu) + Math.cos(a) * r * PU, y = py(cv) - Math.sin(a) * r * PU;
        g.beginPath(); g.arc(x, y, 0.06 * PU, 0, Math.PI * 2); g.fill();
        if (labels && labels[i] != null) {
          g.font = `500 ${0.46 * PU}px "Jost"`; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(labels[i], px(cu) + Math.cos(a) * (r + len) * PU, py(cv) - Math.sin(a) * (r + len) * PU);
        }
      }
    });
  }

  /* layout, in panel cm: u across (−23…23), v up the slope (0…23) */
  const L = {
    door: [-18.2, 7.6, 0.6, 20.1],
    meters: [1.4, 14.2, 19.4, 20.0],
    counter: [-21.9, 14.15, -18.5, 15.15],
    reset: [-20.2, 11.5],
    phones: [-19.6, 4.1],
    slot: [-16.1, 0.9, 5.2, 6.3],
    small: { bias: [5.6, 9.6], eq: [8.3, 9.6], nr: [11.0, 9.6], limiter: [13.6, 9.6] },
    level: { L: [16.5, 8.9], R: [20.7, 8.9] },
  };
  const KEY_ACTS = ['eject', 'rec', 'prev', 'play', 'next', 'stop', 'pause'];
  const keyU = (i) => L.slot[0] + 0.15 + 1.45 + i * 3.0;

  function engrave(rough) {
    // brand on the left, the model badge on clear metal to the right: nothing sits under a bezel
    text(C ? C.site.manufacturer : 'JACK CAREY', -21.4, 21.15, { size: 1.15, font: 'Michroma', weight: 400, align: 'left', width: 11.6 });
    text('Model', 13.4, 21.05, { size: 1.0, font: 'Pinyon Script', weight: 400, align: 'left' });
    text(C ? C.site.model : 'JC-04', 16.6, 21.05, { size: 0.82, font: 'Fraunces', style: 'italic', weight: 500, align: 'left' });
    text('counter', -20.2, 13.4, { size: 0.46 });
    text('reset', -20.2, 10.25, { size: 0.46 });
    text('phones', -19.6, 5.55, { size: 0.5 });
    text('L', 5.85, 13.15, { size: 0.5 }); text('R', 14.95, 13.15, { size: 0.5 });
    text('stereo cassette deck', 10.4, 12.45, { size: 0.55 });
    // the small knobs: a name above, the two positions below, a detent mark either side
    const sm = [['BIAS', 'NORM  ·  CrO₂', 'bias'], ['EQ', '120  ·  70 μs', 'eq'], ['NR', 'OFF  ·  ON', 'nr'], ['LIMITER', 'OFF  ·  ON', 'limiter']];
    for (const [a, b, k] of sm) {
      const [u, v] = L.small[k];
      text(a, u, v + 1.2, { size: 0.44, weight: 600, spacing: 0.03 });
      text(b, u, v - 1.45, { size: 0.32, weight: 500 });
      ink((g, c) => { g.fillStyle = c; for (const ang of [-40, 40]) { const x = px(u) + Math.sin(ang * D2R) * 0.95 * PU, y = py(v) - Math.cos(ang * D2R) * 0.95 * PU; g.beginPath(); g.arc(x, y, 0.07 * PU, 0, Math.PI * 2); g.fill(); } });
    }
    for (const s of ['L', 'R']) { const [u, v] = L.level[s]; arcTicks(u, v, 1.86, 225, -45, 10, 0.42, ['0', null, null, null, null, '5', null, null, null, null, '10']); }
    text('left — record level — right', 18.6, 5.55, { size: 0.48 });
    // slot surround
    ink((g, c) => { g.strokeStyle = rough ? 'rgb(255,150,0)' : 'rgba(20,16,12,.55)'; g.lineWidth = 2; g.strokeRect(px(L.slot[0]) - 6, py(L.slot[3]) - 6, (L.slot[2] - L.slot[0]) * PU + 12, (L.slot[3] - L.slot[1]) * PU + 12); });
  }

  /* ---------------------------------------------------------------- the deck */
  const deck = new THREE.Group();
  deck.rotation.y = -11 * D2R;
  scene.add(deck);
  const TILT = 26 * D2R;                                    // panel leans back 26° from vertical
  const panel = new THREE.Group();
  panel.position.set(0, 3.4, 13);
  panel.rotation.x = -TILT;
  deck.add(panel);
  const ids = new Map();                                    // id → object (for picking, focus rings)
  const pickables = [];
  const glowable = (m) => m && m.emissive && m.emissive.getHex() === 0 && !m.transparent;
  const tag = (obj, id) => {
    obj.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.id = id; pickables.push(o);
      o.material = Array.isArray(o.material) ? o.material.map((m) => (glowable(m) ? m.clone() : m)) : (glowable(o.material) ? o.material.clone() : o.material);
    });
    ids.set(id, obj); return obj;
  };

  const panelTex = painted(PW * PU, PH * PU, (g) => paintPlate(g, false)), panelOrm = painted(PW * PU, PH * PU, (g) => paintPlate(g, true), { srgb: false });
  // fine lines spread the light across themselves, not along: the other way, daylight drew a glaring strip over the name
  const panelMat = new THREE.MeshPhysicalMaterial({ map: panelTex, roughnessMap: panelOrm, metalnessMap: panelOrm, metalness: 1, roughness: 1, anisotropy: 0.55, anisotropyRotation: Math.PI / 2 });
  {
    const s = new THREE.Shape();
    s.moveTo(-PW / 2, 0); s.lineTo(PW / 2, 0); s.lineTo(PW / 2, PH); s.lineTo(-PW / 2, PH); s.lineTo(-PW / 2, 0);
    const hole = ([u0, v0, u1, v1]) => { const p = new THREE.Path(); p.moveTo(u0, v0); p.lineTo(u0, v1); p.lineTo(u1, v1); p.lineTo(u1, v0); p.lineTo(u0, v0); s.holes.push(p); };
    hole(L.door); hole(L.meters); hole(L.counter); hole(L.slot);
    const roundHole = (u, v, r) => { const p = new THREE.Path(); p.absarc(u, v, r, 0, Math.PI * 2, true); s.holes.push(p); };
    roundHole(...L.phones, 0.42);
    const geo = new THREE.ShapeGeometry(s, 24);
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + PW / 2) / PW, pos.getY(i) / PH);
    panel.add(mesh(geo, panelMat, false, true));
    // a rolled top edge catches the lamp
    const edge = mesh(new THREE.CylinderGeometry(0.28, 0.28, PW, 24), M.aluDark);
    edge.rotation.z = Math.PI / 2; edge.position.set(0, PH - 0.05, -0.32); panel.add(edge);
  }
  function recess([u0, v0, u1, v1], depth, mat) {
    const w = u1 - u0, h = v1 - v0, cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, turn = (x, y, z, ry) => new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
    panel.add(mesh(fuse([
      [new THREE.PlaneGeometry(w, h), at(cu, cv, -depth)],
      [new THREE.PlaneGeometry(w, depth), at(cu, v1, -depth / 2, Math.PI / 2)], [new THREE.PlaneGeometry(w, depth), at(cu, v0, -depth / 2, -Math.PI / 2)],
      [new THREE.PlaneGeometry(depth, h), turn(u0, cv, -depth / 2, Math.PI / 2)], [new THREE.PlaneGeometry(depth, h), turn(u1, cv, -depth / 2, -Math.PI / 2)],
    ]), mat, false));
  }
  function bezel([u0, v0, u1, v1], t, d, mat) {
    // a raised frame around a window. Its rounded foot is sunk into the plate and laps the window's edge a little: standing on the
    // plate it left a sliver of bright metal in the corner, thinner than a pixel, that showed as a dotted line
    const r = Math.min(t, d) * 0.35, foot = r + 0.03, lap = 0.02;
    const bar = (w, h, x, y) => [new RoundedBoxGeometry(w, h, d - 0.05 + foot, 2, r), at(x, y, (d - 0.05 - foot) / 2)];
    panel.add(mesh(fuse([
      bar(u1 - u0 + 2 * t, t, (u0 + u1) / 2, v1 + t / 2 - lap), bar(u1 - u0 + 2 * t, t, (u0 + u1) / 2, v0 - t / 2 + lap),
      bar(t, v1 - v0, u0 - t / 2 + lap, (v0 + v1) / 2), bar(t, v1 - v0, u1 + t / 2 - lap, (v0 + v1) / 2),
    ]), mat));
  }

  /* body: base, lip, top, walnut cheeks */
  {
    const base = mesh(new THREE.BoxGeometry(PW, 3.4, 30), M.black); base.position.set(0, 1.7, -1.5); deck.add(base);
    const lip = mesh(new RoundedBoxGeometry(PW + 0.2, 3.6, 3.4, 4, 1.1), M.alu); lip.position.set(0, 1.8, 13.9); deck.add(lip);
    const foot = mesh(new THREE.BoxGeometry(PW + 4, 0.5, 31), M.black); foot.position.set(0, 0.25, -1); deck.add(foot);
    const topEnd = panel.localToWorld(new THREE.Vector3(0, PH, 0)); deck.worldToLocal(topEnd);
    const top = mesh(new THREE.BoxGeometry(PW, 0.6, 16.5 - (-topEnd.z) + 0.2), M.aluDark);
    const zBack = -16.5, zFront = topEnd.z;
    top.geometry.dispose(); top.geometry = new THREE.BoxGeometry(PW, 0.6, zFront - zBack);
    top.position.set(0, topEnd.y - 0.3, (zBack + zFront) / 2); deck.add(top);
    // it ends under the top plate: at the same height, the two tore the far edge up
    const back = mesh(new THREE.BoxGeometry(PW, topEnd.y - 0.6, 0.6), M.black); back.position.set(0, (topEnd.y - 0.6) / 2, zBack); deck.add(back);
    const s = new THREE.Shape();
    const nz = Math.cos(TILT) * 0.8, ny = Math.sin(TILT) * 0.8;
    const slope = (t) => [13 + nz + Math.sin(TILT) * t, 3.4 + ny - Math.cos(TILT) * t];
    const [fz, fy] = slope(3.6);
    s.moveTo(-17, 0); s.lineTo(fz, 0); s.lineTo(fz, Math.max(fy, 0.8)); s.lineTo(topEnd.z + 0.6, topEnd.y + 0.6); s.lineTo(-17, topEnd.y + 0.6); s.lineTo(-17, 0);
    const cheekGeo = new THREE.ExtrudeGeometry(s, { depth: 2.2, bevelEnabled: true, bevelThickness: 0.25, bevelSize: 0.25, bevelSegments: 3 });
    cheekGeo.rotateY(-Math.PI / 2);
    for (const side of [-1, 1]) {
      const ch = mesh(cheekGeo, M.walnut);
      ch.position.set(side < 0 ? -PW / 2 : PW / 2 + 2.2, 0, 0); deck.add(ch);
    }
  }

  /* cassette compartment: cavity, door (hinged at the bottom), holder */
  recess(L.door, 4.2, M.cavity);
  bezel(L.door, 0.35, 0.35, M.gloss);
  const [du0, dv0, du1, dv1] = L.door;
  const DW = du1 - du0 - 0.3, DH = dv1 - dv0 - 0.3;
  const door = new THREE.Group();
  door.position.set(du0 + 0.15, dv0 + 0.15, -0.25);
  panel.add(door);
  const BAND1 = 2.45, BAND2 = 2.75;                         // its printed top and bottom bands (cm)
  const doorTex = (() => {
    const DP = 60, w = Math.round(DW * DP), h = Math.round(DH * DP);
    return painted(w, h, (g) => {
      g.fillStyle = 'rgba(16,12,10,1)'; g.fillRect(0, 0, w, BAND1 * DP);
      g.fillRect(0, h - BAND2 * DP, w, BAND2 * DP);
      g.fillStyle = 'rgba(10,7,6,.55)'; g.fillRect(0, BAND1 * DP, w, h - (BAND1 + BAND2) * DP);
      g.strokeStyle = 'rgba(120,100,80,.5)'; g.lineWidth = 2; g.strokeRect(1, BAND1 * DP, w - 2, h - (BAND1 + BAND2) * DP);
      g.fillStyle = '#d9d2c6'; g.font = `600 ${0.55 * DP}px "Jost"`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('servo control  /  total shut off', w / 2, BAND1 * DP * 0.55);
      g.fillText('super hard permalloy head', w / 2, h - BAND2 * DP * 0.45);
    });
  })();
  const doorMat = new THREE.MeshPhysicalMaterial({ map: doorTex, transparent: true, roughness: 0.12, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.12, depthWrite: true });
  const doorMesh = mesh(new THREE.PlaneGeometry(DW, DH), doorMat, false, false);
  doorMesh.position.set(DW / 2, DH / 2, 0); doorMesh.renderOrder = 5;
  door.add(doorMesh);
  const holder = new THREE.Group();                        // where the cassette sits, inside the door
  holder.position.set(DW / 2 + 0.2, BAND2 + (DH - BAND1 - BAND2) / 2, -1.2);   // the tape's front sits well behind the glass
  door.add(holder);
  // spindles in the cavity, seen when the door is empty
  for (const sx of [-2.13, 2.13]) {
    const sp = mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.6, 6), new THREE.MeshStandardMaterial({ color: 0x8d867c, metalness: 0.6, roughness: 0.4 }));
    sp.rotation.x = Math.PI / 2; sp.position.set(du0 + 0.15 + holder.position.x + sx, dv0 + 0.15 + holder.position.y - 0.1, -3.4); panel.add(sp);
  }

  /* VU meters: lit faces, real needles, glass */
  recess(L.meters, 1.8, M.cavity);
  bezel(L.meters, 0.5, 0.45, M.gloss);
  const needles = {};
  const vuFace = () => painted(1024, 640, (g) => {
    const gr = g.createRadialGradient(512, 560, 40, 512, 420, 640);
    gr.addColorStop(0, '#3f9cff'); gr.addColorStop(0.3, '#1652c4'); gr.addColorStop(0.7, '#08236a'); gr.addColorStop(1, '#030b24');
    g.fillStyle = gr; g.fillRect(0, 0, 1024, 640);
    const cx = 512, cy = 760, R = 560;
    const toA = (k) => (-48 + k * 96) * D2R;          // k 0…1 across the scale
    const pt = (k, r) => [cx + Math.sin(toA(k)) * r, cy - Math.cos(toA(k)) * r];
    g.lineCap = 'round';
    g.strokeStyle = '#bfeaff'; g.lineWidth = 14; g.beginPath(); g.arc(cx, cy, R - 60, -Math.PI / 2 - 48 * D2R, -Math.PI / 2 + 24 * D2R); g.stroke();
    g.strokeStyle = '#ff4a3a'; g.lineWidth = 22; g.beginPath(); g.arc(cx, cy, R - 56, -Math.PI / 2 + 24 * D2R, -Math.PI / 2 + 48 * D2R); g.stroke();
    const marks = [[0, '20'], [0.15, '10'], [0.26, '7'], [0.36, '5'], [0.47, '3'], [0.6, '1'], [0.7, '0'], [0.79, '1'], [0.88, '3'], [0.95, '5'], [1, '+']];
    g.font = '600 52px "Jost"'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i <= 40; i++) {
      const k = i / 40, red = k > 0.75;
      const [x0, y0] = pt(k, R - 60), [x1, y1] = pt(k, R - (i % 4 === 0 ? 20 : 38));
      g.strokeStyle = red ? '#ff5a48' : '#cdeeff'; g.lineWidth = i % 4 === 0 ? 6 : 3; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
    for (const [k, t] of marks) { const [x, y] = pt(k, R + 18); g.fillStyle = k > 0.75 ? '#ff5a48' : '#d8f2ff'; g.fillText(t, x, y); }
    g.fillStyle = '#9fdcff'; g.font = '600 74px "Jost"'; g.fillText('VU', cx, 392);
    g.strokeStyle = '#7cc8ff'; g.lineWidth = 8; g.beginPath(); g.arc(cx, 640, 70, Math.PI, 0); g.stroke();
  });
  {
    const face = vuFace();
    const faceMat = new THREE.MeshStandardMaterial({ map: face, emissiveMap: face, emissive: 0xffffff, emissiveIntensity: 0.95, roughness: 0.8 });
    M.meterFace = faceMat;
    const [mu0, mv0, mu1, mv1] = L.meters;
    const mid = (mu0 + mu1) / 2;
    const div = mesh(new THREE.BoxGeometry(0.6, mv1 - mv0, 1.8), M.cavity); div.position.set(mid, (mv0 + mv1) / 2, -0.9); panel.add(div);
    for (const [ch, a, b] of [['L', mu0 + 0.2, mid - 0.3], ['R', mid + 0.3, mu1 - 0.2]]) {
      const w = b - a, h = mv1 - mv0 - 0.4;
      const f = mesh(new THREE.PlaneGeometry(w, h), faceMat, false, false); f.position.set((a + b) / 2, (mv0 + mv1) / 2, -1.6); panel.add(f);
      const pivot = new THREE.Group(); pivot.position.set((a + b) / 2, mv0 - 1.2, -1.45); panel.add(pivot);
      const nd = mesh(new THREE.BoxGeometry(0.06, 6.0, 0.02), new THREE.MeshStandardMaterial({ color: 0x0b0d12, roughness: 0.6 }), false, false);
      nd.position.y = 3.6; pivot.add(nd);
      const tip = mesh(new THREE.BoxGeometry(0.07, 1.2, 0.025), new THREE.MeshStandardMaterial({ color: 0xff3a2a, emissive: 0xff2a10, emissiveIntensity: 0.4 }), false, false);
      tip.position.y = 6.0; pivot.add(tip);
      needles[ch] = pivot;
      const cap = mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.3, 32, 1, false, Math.PI / 2, Math.PI), M.gloss); cap.rotation.x = Math.PI / 2; cap.position.set((a + b) / 2, mv0 + 0.2, -1.4); panel.add(cap);
    }
    const glass = mesh(new THREE.PlaneGeometry(mu1 - mu0, mv1 - mv0), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.4, depthWrite: false }), false, false);
    glass.position.set(mid, (mv0 + mv1) / 2, -0.15); glass.renderOrder = 4; panel.add(glass);
    const glow = M.meterGlow = new THREE.PointLight(0x4a8cff, 160, 30, 2); glow.position.copy(panel.localToWorld(new THREE.Vector3(mid, (mv0 + mv1) / 2, 4))); deck.worldToLocal(glow.position); deck.add(glow);
  }

  /* tape counter: three drums */
  recess(L.counter, 2.1, M.cavity);
  bezel(L.counter, 0.25, 0.25, M.gloss);
  const drums = [];
  {
    const digits = painted(1280, 160, (g) => {
      g.fillStyle = '#0d0b0a'; g.fillRect(0, 0, 1280, 160);
      g.fillStyle = '#f2ece2'; g.font = '600 112px "Jost"'; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (let d = 0; d < 10; d++) { g.save(); g.translate(d * 128 + 64, 80); g.rotate(Math.PI / 2); g.fillText(String(d), 0, 4); g.restore(); }
    });
    digits.wrapS = THREE.RepeatWrapping;
    const mat = new THREE.MeshStandardMaterial({ map: digits, roughness: 0.5 });
    const [cu0, cv0, cu1, cv1] = L.counter, cw = (cu1 - cu0 - 0.4) / 3;
    for (let i = 0; i < 3; i++) {
      const drum = mesh(new THREE.CylinderGeometry(0.95, 0.95, cw - 0.12, 40), [mat, M.black, M.black]);
      drum.geometry.groups.length && (drum.material = [mat, M.black, M.black]);
      drum.rotation.z = Math.PI / 2;
      const holderG = new THREE.Group(); holderG.position.set(cu0 + 0.2 + cw * (i + 0.5), (cv0 + cv1) / 2, -1.08); holderG.add(drum); panel.add(holderG);
      drums.push({ g: holderG, drum, a: 0, target: 0, v: 0 });
    }
  }

  /* transport keys: the legend is printed on each key's face, like the reference deck */
  recess(L.slot, 2.4, M.cavity);
  const keys = {};
  const KEY_WORD = { eject: 'EJECT', rec: 'REC', prev: 'REW', play: 'PLAY', next: 'F.FWD', stop: 'STOP', pause: 'PAUSE' };
  function keyFace(act, glow = false) {
    const KP = 100, W = 230, H = 420; return painted(W, H, (g) => {
    if (glow) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); }
    const ink = glow ? '#fff' : act === 'rec' ? '#b3180e' : '#16110d';
    g.fillStyle = ink; g.strokeStyle = ink;
    // a phone shows the deck about a third as large, so its keys are printed bigger
    const cx = W / 2, cy = COARSE ? 140 : 150, u = (COARSE ? 0.68 : 0.36) * KP;   // u: glyph unit
    const tri = (x, y, w, h, dir = 1) => { g.beginPath(); g.moveTo(x - (w / 2) * dir, y - h / 2); g.lineTo(x + (w / 2) * dir, y); g.lineTo(x - (w / 2) * dir, y + h / 2); g.closePath(); g.fill(); };
    if (act === 'eject') { g.beginPath(); g.moveTo(cx - u, cy + u * 0.25); g.lineTo(cx + u, cy + u * 0.25); g.lineTo(cx, cy - u * 0.85); g.closePath(); g.fill(); g.fillRect(cx - u, cy + u * 0.5, u * 2, u * 0.32); }
    if (act === 'rec') { g.beginPath(); g.arc(cx, cy, u * 0.72, 0, Math.PI * 2); g.fill(); }
    if (act === 'prev') { tri(cx - u * 0.45, cy, u * 0.9, u * 1.2, -1); tri(cx + u * 0.45, cy, u * 0.9, u * 1.2, -1); }
    if (act === 'play') tri(cx + u * 0.1, cy, u * 1.15, u * 1.4, 1);
    if (act === 'next') { tri(cx - u * 0.45, cy, u * 0.9, u * 1.2, 1); tri(cx + u * 0.45, cy, u * 0.9, u * 1.2, 1); }
    if (act === 'stop') g.fillRect(cx - u * 0.62, cy - u * 0.62, u * 1.24, u * 1.24);
    if (act === 'pause') { g.fillRect(cx - u * 0.62, cy - u * 0.7, u * 0.42, u * 1.4); g.fillRect(cx + u * 0.2, cy - u * 0.7, u * 0.42, u * 1.4); }
    g.font = `600 ${COARSE ? 64 : 40}px "Jost"`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    if ('letterSpacing' in g) g.letterSpacing = COARSE ? '0px' : '3px';
    g.fillText(KEY_WORD[act], cx + (COARSE ? 0 : 1.5), COARSE ? 320 : 300, W - 14);
    if (act === 'rec' && !glow) { g.fillStyle = '#b3180e'; g.fillRect(14, 350, W - 28, 30); }
    });
  }
  const keyFaceMats = {};
  {
    const kGeo = new RoundedBoxGeometry(2.8, 4.7, 2.6, 4, 0.22);
    const faceGeo = new THREE.PlaneGeometry(2.3, 4.2);
    KEY_ACTS.forEach((act, i) => {
      const g = new THREE.Group();
      const km = mesh(kGeo, M.alu.clone()); km.material.userData.shine = 0.35; g.add(km);   // a dull finish: the signs on the keys have to be read
      const fm = new THREE.MeshStandardMaterial({ map: keyFace(act), transparent: true, roughness: 0.5, metalness: 0, emissive: 0xffa040, emissiveMap: keyFace(act, true), emissiveIntensity: 0, depthWrite: false });
      fm.userData.glow = false;
      const face = mesh(faceGeo, fm, false, false); face.position.set(0, 0.05, 1.306); g.add(face);
      keyFaceMats[act] = fm;
      const base = new THREE.Vector3(keyU(i), (L.slot[1] + L.slot[3]) / 2 - 0.15, -0.05);
      g.position.copy(base); panel.add(g);
      keys[act] = { g, base, x: 0, v: 0, hold: 0, latched: false, mat: km.material };
      tag(g, `key:${act}`);
    });
  }

  /* knobs */
  const knurl = painted(512, 64, (g) => {
    g.fillStyle = '#bcb6ad'; g.fillRect(0, 0, 512, 64);
    for (let x = 0; x < 512; x += 8) { g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(x, 0, 3, 64); g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x + 4, 0, 2, 64); }
  }, { wrap: true });
  const spun = painted(512, 512, (g) => {
    const r = rng(77);
    g.fillStyle = '#cfc9c0'; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 400; i++) { g.strokeStyle = r() < 0.5 ? `rgba(255,255,255,${r() * 0.12})` : `rgba(0,0,0,${r() * 0.12})`; g.lineWidth = 1; g.beginPath(); g.arc(256, 256, r() * 256, 0, Math.PI * 2); g.stroke(); }
  });
  const knobSide = new THREE.MeshPhysicalMaterial({ map: knurl, metalness: 0.35, roughness: 0.3, color: 0xfff6ea, clearcoat: 0.4 });
  const knobCap = new THREE.MeshPhysicalMaterial({ map: spun, metalness: 0.25, roughness: 0.2, color: 0xffffff, clearcoat: 0.8 });
  function knob(u, v, r, h, { notch = false } = {}) {
    const g = new THREE.Group(); g.position.set(u, v, 0); panel.add(g);
    const ring = mesh(new THREE.CylinderGeometry(r * 1.18, r * 1.25, 0.25, 48), M.black); ring.rotation.x = Math.PI / 2; ring.position.z = 0.12; g.add(ring);
    const spin = new THREE.Group(); g.add(spin);
    const body = mesh(new THREE.CylinderGeometry(r, r * 1.02, h, 64, 1, false), [knobSide, knobCap, knobCap]); body.rotation.x = Math.PI / 2; body.position.z = h / 2 + 0.2; spin.add(body);
    const cap = mesh(new THREE.CylinderGeometry(r * 0.96, r * 0.96, 0.08, 64), knobCap); cap.rotation.x = Math.PI / 2; cap.position.z = h + 0.22; spin.add(cap);
    if (notch) { const n = mesh(new THREE.BoxGeometry(0.09, r * 0.62, 0.03), M.black, false); n.position.set(0, r * 0.55, h + 0.27); spin.add(n); }
    return { g, spin };
  }
  const smallKnobs = {};
  for (const k of ['bias', 'eq', 'nr', 'limiter']) { smallKnobs[k] = knob(...L.small[k], 0.5, 1.0, { notch: true }); tag(smallKnobs[k].g, `small:${k}`); }
  const levelKnobs = { L: knob(...L.level.L, 1.35, 1.6, { notch: true }), R: knob(...L.level.R, 1.35, 1.6, { notch: true }) };
  tag(levelKnobs.L.g, 'knob:L'); tag(levelKnobs.R.g, 'knob:R');
  const resetKnob = knob(...L.reset, 0.42, 0.8); tag(resetKnob.g, 'reset');

  /* phones jack + plug */
  const phones = new THREE.Group(); phones.position.set(...L.phones, 0); panel.add(phones);
  { const ring = mesh(new THREE.TorusGeometry(0.55, 0.14, 16, 48), M.chrome); ring.position.z = 0.08; phones.add(ring);
    const hole = mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.2, 32), M.cavity, false); hole.rotation.x = Math.PI / 2; hole.position.z = -0.5; phones.add(hole);
    const hit = mesh(new THREE.CircleGeometry(0.9, 24), new THREE.MeshBasicMaterial({ visible: false }), false, false); hit.position.z = 0.2; phones.add(hit); }
  tag(phones, 'phones');
  const plug = new THREE.Group(); phones.add(plug); plug.visible = false;
  { const body = mesh(new THREE.CylinderGeometry(0.5, 0.5, 2.6, 32), M.chrome); body.rotation.x = Math.PI / 2; body.position.z = 1.3; plug.add(body);
    const boot = mesh(new THREE.CylinderGeometry(0.35, 0.5, 1.6, 24), M.black); boot.rotation.x = Math.PI / 2; boot.position.z = 3.3; plug.add(boot); }
  let cable = null;

  /* ---------------------------------------------------------------- cassettes: five classic shells
     About is a smoked translucent Type I, Projects a black chrome Type II, Experience a Type IV metal tape, Coursework a
     Type III ferrichrome dressed as a school notebook, Contact a white ferric with rainbow stripes. Each label carries the
     tape's title, written by hand. */
  const SHELL = {
    about: { kind: 'smoked', shell: 0x4a2c18, opacity: 0.6, hub: 0xeee6d6, len: 'C-60', type: 'NORMAL', iec: 'IEC I  ·  TYPE I  ·  120 µs', accent: '#c8922e', ink: '#24180f', spine: 'NORMAL' },
    projects: { kind: 'chrome', shell: 0x0c0c0f, opacity: 1, hub: 0xb9bcc2, len: 'C-90', type: 'CrO₂', iec: 'HIGH BIAS  ·  IEC II  ·  70 µs', accent: '#38a6df', ink: '#0b1726', spine: 'CrO₂ HIGH' },
    resume: { kind: 'metal', shell: 0x101010, opacity: 1, hub: 0x9c9890, len: 'C-60', type: 'METAL', iec: 'IEC IV  ·  TYPE IV  ·  70 µs', accent: '#d3271c', ink: '#101010', spine: 'METAL IV' },
    coursework: { kind: 'notebook', shell: 0x1c4536, opacity: 1, hub: 0xf2ead2, len: 'C-90', type: 'FeCr', iec: 'IEC III  ·  TYPE III  ·  70 µs', accent: '#f2b632', ink: '#1b3529', pen: '#24439b', spine: 'FeCr III' },
    contact: { kind: 'ferric', shell: 0xeeeae2, opacity: 1, hub: 0xffffff, len: 'C-46', type: 'FERRIC', iec: 'NORMAL BIAS  ·  IEC I  ·  120 µs', accent: '#e05a7c', ink: '#2a2230', spine: 'FERRIC' },
  };
  const RAINBOW = ['#e05a7c', '#f08a3c', '#f2c14a', '#3fb0a0'];
  /* the marbled cover of a composition book: pale flecks, broken up by flecks of the ground colour */
  function marbled(g, w, h, ground, fleck) {
    const r = rng(83);
    g.fillStyle = ground; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) {
      const x = r() * w, y = r() * h, a = r() * Math.PI, long = 5 + r() * 17, thin = long * (0.25 + r() * 0.4);
      g.fillStyle = r() < 0.6 ? fleck : ground; g.beginPath();
      for (let k = 0; k < 9; k++) { const t = (k / 9) * Math.PI * 2, d = 0.65 + r() * 0.6, u = Math.cos(t) * long * d, v = Math.sin(t) * thin * d; g[k ? 'lineTo' : 'moveTo'](x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)); }
      g.closePath(); g.fill();
    }
  }
  /* a pencil lying across the cover, point to the right */
  function pencil(g, x, y, len, t) {
    const at = (k) => x + len * k;
    g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.roundRect(x + 8, y - t / 2 + 12, len * 0.85, t, t * 0.35); g.fill();
    g.fillStyle = '#d5756c'; g.beginPath(); g.roundRect(x, y - t / 2, len * 0.08, t, [t * 0.35, 0, 0, t * 0.35]); g.fill();
    g.fillStyle = '#cfcbbd'; g.fillRect(at(0.06), y - t / 2, len * 0.08, t); g.fillStyle = 'rgba(40,40,30,.45)'; for (const k of [0.075, 0.1, 0.125]) g.fillRect(at(k), y - t / 2, 4, t);
    [['#f8d265', 0.3], ['#f2b632', 0.4], ['#cd9120', 0.3]].reduce((v, [col, k]) => { g.fillStyle = col; g.fillRect(at(0.14), y - t / 2 + v * t, len * 0.73, k * t + 1); return v + k; }, 0);
    g.fillStyle = '#edd3a6'; g.beginPath(); g.moveTo(at(0.87), y - t / 2); g.lineTo(at(1), y); g.lineTo(at(0.87), y + t / 2); g.fill();
    g.fillStyle = '#2a2a2c'; g.beginPath(); g.moveTo(at(0.965), y - t * 0.135); g.lineTo(at(1), y); g.lineTo(at(0.965), y + t * 0.135); g.fill();
  }
  const CW = 10.2, CH = 6.4, CT = 1.0, WIN = { w: 6.6, h: 1.9, y: 0.15 }, HUBX = 2.13;
  /* the printed label, laid out at 200 px per cm and kept at half that; the window is cut out of it */
  function labelTexture(tape) {
    const st = SHELL[tape]; const S = 200, W = Math.round(CW * S), H = Math.round(CH * S);
    return painted(W, H, (g) => {
    const X = (u) => (u + CW / 2) * S, Y = (v) => (CH / 2 - v) * S;          // cassette cm → canvas px
    const LW = 8.8, top = 3.0, bot = -1.7;                                    // label: ±4.4 across, from the top edge to above the head area
    const rr = (x0, y0, x1, y1, r) => { g.beginPath(); g.roundRect(X(x0), Y(y0), (x1 - x0) * S, (y0 - y1) * S, r * S); };
    const font = (w, cm, fam) => { g.font = `${w} ${cm * S}px ${fam}`; };
    const brushedFill = (x0, y0, x1, y1, base) => { g.save(); rr(x0, y0, x1, y1, 0.12); g.clip(); g.fillStyle = base; g.fillRect(0, 0, W, H); const r = rng(5); for (let i = 0; i < 900; i++) { g.fillStyle = r() < 0.5 ? `rgba(255,255,255,${r() * 0.12})` : `rgba(0,0,0,${r() * 0.1})`; g.fillRect(r() * W, r() * H, W * (0.2 + r() * 0.6), 1.5); } g.restore(); };
    if (st.kind === 'smoked') {
      // a sticker above the window and a band below it: the smoked shell shows everywhere else
      rr(-LW / 2, top, LW / 2, 1.2, 0.14); g.fillStyle = '#efe4cc'; g.fill();
      g.fillStyle = st.accent; g.fillRect(X(-LW / 2), Y(1.52), LW * S, 0.26 * S);
      rr(-LW / 2, -1.05, LW / 2, bot, 0.1); g.fillStyle = '#efe4cc'; g.fill();
      g.fillStyle = st.accent; g.fillRect(X(-LW / 2), Y(-1.05), LW * S, 0.14 * S);
    } else if (st.kind === 'chrome') {
      const gr = g.createLinearGradient(X(-LW / 2), Y(top), X(LW / 2), Y(bot)); gr.addColorStop(0, '#d9e3ec'); gr.addColorStop(0.45, '#a9bccd'); gr.addColorStop(0.55, '#c6d4e0'); gr.addColorStop(1, '#8ea3b8');
      rr(-LW / 2, top, LW / 2, bot, 0.14); g.fillStyle = gr; g.fill();
      g.save(); rr(-LW / 2, top, LW / 2, bot, 0.14); g.clip();
      g.fillStyle = '#0e1f33'; g.beginPath(); g.moveTo(X(0.3), Y(top)); g.lineTo(X(1.5), Y(top)); g.lineTo(X(-0.4), Y(bot)); g.lineTo(X(-1.6), Y(bot)); g.fill();
      g.fillStyle = st.accent; g.beginPath(); g.moveTo(X(1.65), Y(top)); g.lineTo(X(2.05), Y(top)); g.lineTo(X(0.15), Y(bot)); g.lineTo(X(-0.25), Y(bot)); g.fill();
      g.fillStyle = '#c9d6e2'; g.fillRect(X(-LW / 2), Y(-1.2), LW * S, 0.42 * S);
      g.restore();
    } else if (st.kind === 'metal') {
      g.save(); rr(-LW / 2, top, LW / 2, bot, 0.14); g.clip();
      g.fillStyle = '#121212'; g.fillRect(0, 0, W, H);
      brushedFill(-LW / 2, -0.95, LW / 2, bot, '#b9b6b0');
      g.fillStyle = st.accent; g.fillRect(X(-LW / 2), Y(-0.95), LW * S, 0.1 * S);
      g.restore();
      // the red badge
      rr(2.15, 2.75, 4.15, 2.0, 0.08); g.fillStyle = st.accent; g.fill();
      g.fillStyle = '#fff'; font(400, 0.42, 'Michroma'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('METAL', X(3.15), Y(2.38));
    } else if (st.kind === 'notebook') {
      // a page of ruled paper with its red margin, and a pencil-yellow band
      g.save(); rr(-LW / 2, top, LW / 2, bot, 0.14); g.clip();
      g.fillStyle = '#f6f2e3'; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(64,112,170,.42)'; for (let v = 2.75; v > bot; v -= 0.375) g.fillRect(X(-LW / 2), Y(v), LW * S, 4);
      g.fillStyle = '#d2564c'; g.fillRect(X(-LW / 2 + 0.24), Y(top), 6, (top - bot) * S);
      g.fillStyle = st.accent; g.fillRect(X(-LW / 2), Y(-1.1), LW * S, 0.6 * S);
      g.restore();
    } else {
      rr(-LW / 2, top, LW / 2, bot, 0.14); g.fillStyle = '#fbf8f2'; g.fill();
      g.save(); rr(-LW / 2, top, LW / 2, bot, 0.14); g.clip();
      RAINBOW.forEach((col, i) => { g.fillStyle = col; g.fillRect(X(-LW / 2), Y(-1.0 - i * 0.17), LW * S, 0.17 * S); });
      RAINBOW.forEach((col, i) => { g.fillStyle = col; g.fillRect(X(1.15 + i * 0.3), Y(top), 0.19 * S, (top - 1.3) * S); });
      g.restore();
    }
    // writing lines and the title, by hand
    const dark = st.kind === 'metal' ? '#f1ede6' : st.ink;
    g.strokeStyle = st.kind === 'metal' ? 'rgba(255,255,255,.35)' : 'rgba(30,30,40,.28)'; g.lineWidth = 3;
    if (st.kind !== 'notebook') for (const v of [2.0, 1.25 + (st.kind === 'smoked' ? 0.42 : 0)]) { g.beginPath(); g.moveTo(X(-LW / 2 + 0.45), Y(v)); g.lineTo(X(st.kind === 'metal' ? 1.9 : 2.4), Y(v)); g.stroke(); }
    g.fillStyle = st.pen || (st.kind === 'metal' ? '#f6f2ea' : '#1c1a2a');
    font(700, 0.95, '"Caveat"'); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.save(); g.translate(X(-LW / 2 + 0.55), Y(2.08)); g.rotate(-0.025); g.fillText(CASE_LABEL[tape], 0, 0); g.restore();
    // side letter, length, type
    g.fillStyle = dark; g.textBaseline = 'middle';
    font(400, 0.55, 'Michroma'); g.textAlign = 'center'; if (st.kind === 'smoked') g.fillText('A', X(1.3), Y(2.42)); else g.fillText('A', X(-LW / 2 + (st.kind === 'notebook' ? 0.65 : 0.5)), Y(0.15));
    font(400, 0.5, 'Michroma'); g.textAlign = 'right';
    if (st.kind !== 'metal') g.fillText(st.len, X(LW / 2 - 0.35), Y(2.45));
    else { g.fillStyle = '#f1ede6'; g.fillText(st.len, X(1.9), Y(2.38)); }
    g.fillStyle = st.kind === 'metal' ? '#141414' : dark;
    font(400, 0.26, 'Michroma'); g.textAlign = 'center';
    g.fillText(`${(C && C.site.manufacturer) || 'JACK CAREY'}  ·  ${st.iec}`, X(0), Y(-1.4));
    if (st.kind === 'chrome') { font(400, 0.62, 'Michroma'); g.textAlign = 'right'; g.fillStyle = '#0e1f33'; g.fillText('II', X(LW / 2 - 0.4), Y(1.45)); }
    if (st.kind === 'ferric' || st.kind === 'notebook') { font(400, 0.3, 'Michroma'); g.textAlign = 'right'; g.fillStyle = st.ink; g.fillText(st.type, X(LW / 2 - 0.4), Y(1.6)); }
    // the window, cut through
    g.globalCompositeOperation = 'destination-out';
    g.beginPath(); g.roundRect(X(-WIN.w / 2), Y(WIN.y + WIN.h / 2), WIN.w * S, WIN.h * S, (WIN.h / 2) * S); g.fill();
    g.globalCompositeOperation = 'source-over';
    // a printed frame around the window
    g.strokeStyle = st.kind === 'metal' ? 'rgba(255,255,255,.55)' : 'rgba(20,16,12,.55)'; g.lineWidth = 5;
    g.beginPath(); g.roundRect(X(-WIN.w / 2) - 6, Y(WIN.y + WIN.h / 2) - 6, WIN.w * S + 12, WIN.h * S + 12, (WIN.h / 2) * S + 6); g.stroke();
    }, { size: 0.5 });
  }
  /* the clear window carries a printed time scale */
  const winTex = (() => {
    const w = Math.round(WIN.w * 200), h = Math.round(WIN.h * 200), y = h - 22;
    return painted(w, h, (g) => {
      g.strokeStyle = 'rgba(255,255,255,.55)'; g.fillStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 3;
      for (let i = 0; i <= 12; i++) { const x = w * (0.28 + (0.44 * i) / 12); g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - (i % 3 === 0 ? 22 : 12)); g.stroke(); }
      g.font = '500 26px "Jost"'; g.textAlign = 'center';
      ['0', '10', '20', '30'].forEach((t, i) => g.fillText(t, w * (0.28 + (0.44 * i) / 3), y - 30));
    }, { size: 0.5 });
  })();
  const shellShape = (() => {
    const s = new THREE.Shape(); const w = CW / 2, h = CH / 2, r = 0.32;
    s.moveTo(-w + r, -h); s.lineTo(w - r, -h); s.quadraticCurveTo(w, -h, w, -h + r); s.lineTo(w, h - r); s.quadraticCurveTo(w, h, w - r, h); s.lineTo(-w + r, h); s.quadraticCurveTo(-w, h, -w, h - r); s.lineTo(-w, -h + r); s.quadraticCurveTo(-w, -h, -w + r, -h);
    return s;
  })();
  const plateGeo = (() => {
    const s = shellShape.clone(); const hw = WIN.w / 2, hh = WIN.h / 2;
    const p = new THREE.Path(); p.moveTo(-hw + hh, WIN.y - hh); p.lineTo(hw - hh, WIN.y - hh); p.absarc(hw - hh, WIN.y, hh, -Math.PI / 2, Math.PI / 2, false); p.lineTo(-hw + hh, WIN.y + hh); p.absarc(-hw + hh, WIN.y, hh, Math.PI / 2, Math.PI * 1.5, false);
    s.holes = [p];
    return new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 24 });
  })();
  const rimGeo = (() => {
    const s = shellShape.clone(); const w = CW / 2 - 0.18, h = CH / 2 - 0.18;
    const p = new THREE.Path(); p.moveTo(-w, -h); p.lineTo(-w, h); p.lineTo(w, h); p.lineTo(w, -h); p.lineTo(-w, -h); s.holes = [p];
    return new THREE.ExtrudeGeometry(s, { depth: CT - 0.32, bevelEnabled: false, curveSegments: 12 });
  })();
  const headGeo = (() => {
    const s = new THREE.Shape(); s.moveTo(-3.7, -CH / 2); s.lineTo(3.7, -CH / 2); s.lineTo(2.9, -CH / 2 + 1.1); s.lineTo(-2.9, -CH / 2 + 1.1); s.lineTo(-3.7, -CH / 2);
    for (const x of [-2.1, -0.55, 0.55, 2.1]) { const p = new THREE.Path(); p.absarc(x, -CH / 2 + 0.48, x === -0.55 || x === 0.55 ? 0.18 : 0.26, 0, Math.PI * 2, true); s.holes.push(p); }
    return new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 1 });
  })();
  const hubGeo = (() => {
    const s = new THREE.Shape(); s.absarc(0, 0, 0.62, 0, Math.PI * 2, false);
    const h = new THREE.Path(); h.absarc(0, 0, 0.34, 0, Math.PI * 2, true); s.holes.push(h);
    return new THREE.ExtrudeGeometry(s, { depth: 0.5, bevelEnabled: false, curveSegments: 32 });
  })();
  const shellGeo = fuse([[plateGeo, at(0, 0, -CT / 2)], [rimGeo, at(0, 0, -CT / 2 + 0.16)], [plateGeo, at(0, 0, CT / 2 - 0.16)], [headGeo, at(0, 0, CT / 2)]]);   // back to front: the smoked shell blends in this order
  const reelGeo = fuse([[hubGeo, at(0, 0, 0)], ...[0, 1, 2, 3, 4, 5].map((k) => { const a = (k / 6) * Math.PI * 2; return [new THREE.BoxGeometry(0.12, 0.16, 0.5), at(Math.cos(a) * 0.29, Math.sin(a) * 0.29, 0.25, 0, a + Math.PI / 2)]; })]);
  const screwsGeo = fuse([[-4.72, 2.88], [4.72, 2.88], [-4.72, -2.88], [4.72, -2.88], [0, -1.92]].map(([x, y]) => [new THREE.CylinderGeometry(0.15, 0.15, 0.06, 20), at(x, y, CT / 2 + (x === 0 ? 0.13 : 0.02), Math.PI / 2)]));
  // guide rollers at the head opening, the tape running across them, and a leader from each reel to its roller (seen through the smoked shell)
  const rollersGeo = fuse([-3.15, 3.15].map((x) => [new THREE.CylinderGeometry(0.22, 0.22, CT - 0.34, 16), at(x, -CH / 2 + 0.55, 0, Math.PI / 2)]));
  const runGeo = fuse([[new THREE.BoxGeometry(6.3, 0.04, 0.5), at(0, -CH / 2 + 0.3, 0)], ...[-1, 1].map((sx) => [new THREE.BoxGeometry(0.03, 2.3, 0.5), at(sx * 3.35, -1.2, -0.05, 0, sx * 0.28)])]);
  const tapeMatBase = new THREE.MeshStandardMaterial({ color: 0x2e1c12, roughness: 0.42, metalness: 0.25 });
  const cassettes = {};
  function makeCassette(tape) {
    const st = SHELL[tape];
    const g = new THREE.Group();
    const smoked = st.kind === 'smoked';
    const tapeMat = tapeMatBase.clone();
    const shell = new THREE.MeshPhysicalMaterial({ color: st.shell, roughness: smoked ? 0.12 : 0.32, clearcoat: smoked ? 1 : 0.6, clearcoatRoughness: 0.15,
      transparent: smoked, opacity: st.opacity, depthWrite: !smoked, metalness: 0 });
    const body = mesh(shellGeo, shell); if (smoked) body.renderOrder = 2; g.add(body);
    const labelMat = new THREE.MeshPhysicalMaterial({ map: labelTexture(tape), alphaTest: 0.5, roughness: st.kind === 'chrome' || st.kind === 'metal' ? 0.32 : 0.62, metalness: st.kind === 'chrome' ? 0.2 : st.kind === 'metal' ? 0.3 : 0, clearcoat: 0.25 });
    labelMat.userData.print = 'label';
    const label = mesh(new THREE.PlaneGeometry(CW, CH), labelMat, false); label.position.z = CT / 2 + 0.035; g.add(label);
    const win = mesh(new THREE.PlaneGeometry(WIN.w, WIN.h), new THREE.MeshPhysicalMaterial({ map: winTex, color: 0xffffff, transparent: true, opacity: 0.9, roughness: 0.03, clearcoat: 1, depthWrite: false }), false, false);
    win.material.userData.glow = false;
    win.position.set(0, WIN.y, CT / 2 - 0.08); win.renderOrder = 3; g.add(win);
    // the screws are steel, not mirrors: polished ones flashed white as the tape passed the meters' light
    g.add(mesh(screwsGeo, new THREE.MeshPhysicalMaterial({ color: 0xe8e4dc, metalness: 1, roughness: 0.42 }), false));
    g.add(mesh(rollersGeo, new THREE.MeshStandardMaterial({ color: 0xe8e2d6, roughness: 0.5 }), false));
    g.add(mesh(runGeo, tapeMat, false));
    const pad = mesh(new THREE.BoxGeometry(0.7, 0.3, 0.4), new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 1 }), false); pad.position.set(0, -CH / 2 + 0.5, 0); g.add(pad);
    const packs = [], hubs = [];
    const hubMat = new THREE.MeshStandardMaterial({ color: st.hub, roughness: 0.45 });
    for (const x of [-HUBX, HUBX]) {
      const pack = mesh(new THREE.CylinderGeometry(1, 1, 0.5, 48), tapeMat, false); pack.rotation.x = Math.PI / 2; pack.position.set(x, WIN.y, -0.05); g.add(pack); packs.push(pack);
      const hub = mesh(reelGeo, hubMat, false); hub.position.set(x, WIN.y, -0.2); g.add(hub); hubs.push(hub);
    }
    g.userData = { tape, packs, hubs, label };
    tag(g, `tape:${tape}`);
    // every material this tape owns, with its own colour, so the deck's well can shade it
    const mats = new Set(); g.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) mats.add(m); });
    g.userData.shade = [...mats].filter((m) => m.color).map((m) => ({ m, color: m.color.clone() }));
    return g;
  }

  const PAPER = { smoked: '#efe3c8', chrome: '#0e1a2b', metal: '#141414', notebook: '#1f4a3a', ferric: '#f7f3ea' };   // the card in each case
  /* cases: clear Norelco boxes. The lid carries the printed insert (cover and spine) and hinges at the back */
  function insertTexture(tape) {
    const st = SHELL[tape]; return painted(1040, 680, (g) => {
    g.fillStyle = PAPER[st.kind]; g.fillRect(0, 0, 1040, 680);
    const fg = st.kind === 'metal' || st.kind === 'chrome' ? '#eef0f2' : st.ink;
    if (st.kind === 'ferric') RAINBOW.forEach((col, i) => { g.fillStyle = col; g.fillRect(0, 430 + i * 34, 1040, 34); });
    if (st.kind === 'smoked') { g.fillStyle = st.accent; g.fillRect(0, 470, 1040, 26); g.fillRect(0, 512, 1040, 8); }
    if (st.kind === 'chrome') { g.fillStyle = st.accent; g.beginPath(); g.moveTo(640, 0); g.lineTo(720, 0); g.lineTo(520, 680); g.lineTo(440, 680); g.fill(); }
    if (st.kind === 'notebook') {
      marbled(g, 1040, 680, PAPER.notebook, '#dfe6d3');
      // the name panel on its front, and a pencil below it
      g.fillStyle = '#f3ecd6'; g.beginPath(); g.roundRect(24, 34, 700, 372, 18); g.fill();
      g.strokeStyle = st.ink; g.lineWidth = 3; g.beginPath(); g.roundRect(35, 45, 678, 350, 10); g.stroke();
      g.fillStyle = 'rgba(27,53,41,.4)'; g.fillRect(58, 276, 632, 2);
      pencil(g, 60, 545, 920, 74);
    }
    if (st.kind === 'metal') { const gr = g.createLinearGradient(0, 440, 0, 680); gr.addColorStop(0, '#d0ccc4'); gr.addColorStop(1, '#8e8a84'); g.fillStyle = gr; g.fillRect(0, 440, 1040, 240); g.fillStyle = st.accent; g.fillRect(0, 432, 1040, 10); }
    g.fillStyle = fg; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    g.font = '400 30px Michroma'; g.fillText((C && C.site.manufacturer) || 'JACK CAREY', 56, 90);
    g.font = '700 118px "Caveat"'; if (st.pen) g.fillStyle = st.pen; g.fillText(CASE_LABEL[tape], 52, 250); g.fillStyle = fg;
    formula(g, `${st.type}  ·  ${st.len}`, 58, 320, 28);
    g.font = '400 24px Michroma'; g.globalAlpha = 0.75; g.fillText('SIDE A', 58, 372); g.globalAlpha = 1;
    if (st.kind === 'metal') { g.fillStyle = '#141414'; g.font = '400 26px Michroma'; g.fillText(st.iec, 58, 600); }
    });
  }
  /* Michroma has no lowered 2: write CrO₂ with a small one set by hand */
  function formula(g, str, x, y, px) {
    const parts = str.split(/(₂)/).filter(Boolean), face = (p) => `400 ${p === '₂' ? px * 0.62 : px}px Michroma`, width = (p) => { g.font = face(p); return g.measureText(p === '₂' ? '2' : p).width; };
    const right = g.textAlign === 'right'; if (right) x -= parts.reduce((sum, p) => sum + width(p), 0);
    g.textAlign = 'left'; for (const p of parts) { const w = width(p); g.fillText(p === '₂' ? '2' : p, x, y + (p === '₂' ? px * 0.26 : 0)); x += w; }
  }
  /* the inside of the insert, seen when the lid stands open: the track list, written in */
  function insideTexture(tape) {
    const st = SHELL[tape]; return painted(1040, 680, (g) => {
    g.fillStyle = '#f2ecdf'; g.fillRect(0, 0, 1040, 680);
    g.strokeStyle = 'rgba(60,80,120,.22)'; g.lineWidth = 2;
    for (let y = 200; y < 660; y += 62) { g.beginPath(); g.moveTo(50, y); g.lineTo(990, y); g.stroke(); }
    g.fillStyle = st.kind === 'ferric' ? RAINBOW[0] : st.accent; g.fillRect(0, 0, 1040, 16);
    g.fillStyle = '#2a2420'; g.font = '400 30px Michroma'; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    g.fillText('SIDE A', 56, 96);
    g.textAlign = 'right'; g.fillText(st.len, 984, 96);
    const chs = C && C.sections[tape] ? C.sections[tape].chapters : [];
    g.textAlign = 'left'; g.fillStyle = '#1c1a2a'; g.font = '700 54px "Caveat"';
    chs.slice(0, 7).forEach((ch, i) => g.fillText(`${i + 1}.  ${ch.short || ch.title}`, 64, 188 + i * 62));
    });
  }
  function spineTexture(tape) {
    const st = SHELL[tape]; return painted(1060, 150, (g) => {
    g.fillStyle = PAPER[st.kind]; g.fillRect(0, 0, 1060, 150);
    const gr = g.createLinearGradient(0, 0, 0, 150); gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(1, 'rgba(0,0,0,.1)'); g.fillStyle = gr; g.fillRect(0, 0, 1060, 150);
    if (st.kind === 'ferric') RAINBOW.forEach((col, i) => { g.fillStyle = col; g.fillRect(610 + i * 60, 0, 60, 150); });
    else { g.fillStyle = st.accent; g.beginPath(); g.moveTo(790, 150); g.lineTo(850, 0); g.lineTo(1060, 0); g.lineTo(1060, 150); g.fill(); }
    const fg = st.kind === 'metal' || st.kind === 'chrome' ? '#eef0f2' : st.kind === 'notebook' ? '#f3ecd6' : st.ink;
    g.fillStyle = fg; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = '400 58px Michroma'; g.fillText(CASE_LABEL[tape].toUpperCase(), 48, 80);
    g.textAlign = 'right'; g.fillStyle = st.kind === 'ferric' || st.kind === 'notebook' ? st.ink : '#ffffff'; formula(g, st.spine, 1030, 80, 26);
    });
  }
  const caseMat = new THREE.MeshPhysicalMaterial({ color: 0xf4f6f8, transparent: true, opacity: 0.17, roughness: 0.45, specularIntensity: 0.25, metalness: 0, clearcoat: 0.16, clearcoatRoughness: 0.4, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  caseMat.userData.glow = false;
  const cases = {};
  const CASE = { w: 11.2, h: 1.75, d: 7.2 };
  const DECK_FRONT = 15.6;                                 // how far the deck's front lip reaches
  const RESTS = CASE.h / 2 + 0.06;                          // a case stands a hair off the desk: level with it, the two surfaces fight for the same pixels
  // each half is an open box: the face where tray and lid meet is left out, so it never slices a tape inside
  const openBox = (face) => { const b = new THREE.BoxGeometry(CASE.w, CASE.h / 2, CASE.d); b.setIndex([...b.index.array].filter((_, i) => Math.floor(i / 6) !== face)); b.clearGroups(); return b; };   // faces: +x −x +y −y +z −z
  const trayGeo = openBox(2), lidGeo = openBox(3);
  function makeCase(tape) {
    const g = new THREE.Group();
    const tray = mesh(trayGeo, caseMat, false, false); tray.position.y = -CASE.h / 4; tray.renderOrder = 3; g.add(tray);
    const hinge = new THREE.Group(); hinge.position.set(0, 0, -CASE.d / 2); g.add(hinge);
    const lid = mesh(lidGeo, caseMat, false, false); lid.position.set(0, CASE.h / 4, CASE.d / 2); lid.renderOrder = 3; hinge.add(lid);
    // the insert is one folded card: its cover runs right to the fold, and the spine hangs from it
    const card = { w: CASE.w - 0.7, y: CASE.h / 2 - 0.06, back: 0.25, fold: CASE.d - 0.06, foot: -CASE.h / 2 + 0.15 }; const coverGeo = new THREE.PlaneGeometry(card.w, card.fold - card.back);
    const cover = mesh(coverGeo, new THREE.MeshStandardMaterial({ map: insertTexture(tape), roughness: 0.6 }), false); cover.rotation.x = -Math.PI / 2; cover.position.set(0, card.y, (card.back + card.fold) / 2); hinge.add(cover);
    // the back of the insert, seen from below when the lid stands open
    const inside = mesh(coverGeo, new THREE.MeshStandardMaterial({ map: insideTexture(tape), roughness: 0.75 }), false); inside.rotation.x = Math.PI / 2; inside.position.set(0, card.y - 0.005, (card.back + card.fold) / 2); hinge.add(inside);
    const spine = mesh(new THREE.PlaneGeometry(card.w, card.y - card.foot), new THREE.MeshStandardMaterial({ map: spineTexture(tape), roughness: 0.6 }), false); spine.position.set(0, (card.y + card.foot) / 2, card.fold); hinge.add(spine);
    const slot = new THREE.Group(); slot.position.set(0, -CASE.h / 2 + 0.1 + 0.53, 0); slot.rotation.x = -Math.PI / 2; g.add(slot);
    const glow = mesh(new RoundedBoxGeometry(CASE.w + 0.3, CASE.h + 0.25, CASE.d + 0.3, 2, 0.25), new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false }), false, false);
    glow.renderOrder = 6; glow.material.userData.glow = false; g.add(glow);
    g.userData = { tape, slot, glow, hinge };
    tag(g, `case:${tape}`);
    return g;
  }

  /* ---------------------------------------------------------------- room: desk, wall, window, rain */
  {
    const desk = mesh(new THREE.BoxGeometry(260, 4, 200), M.desk, false, true); desk.position.set(10, -2, 20); scene.add(desk);
    if (!LOOK) {
      const mirror = new Reflector(new THREE.PlaneGeometry(260, 200), { textureWidth: 640, textureHeight: 400, clipBias: 0.003, shader: DESK_MIRROR });
      Object.assign(mirror.getRenderTarget().texture, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });   // ready-made blurs of the reflection, for the shader
      const reflect = mirror.onBeforeRender; let mf = 0;
      mirror.onBeforeRender = function (...args) { if ((mf++ % (V.instant && PERF.news ? 1 : PERF.backdrop ? 8 : V.instant || PERF.moving ? 1 : 2)) === 0) reflect.apply(this, args); };   // a room at rest is drawn once, so all of it must be up to date
      mirror.rotation.x = -Math.PI / 2; mirror.position.set(10, 0.02, 20); mirror.material.transparent = true; mirror.material.depthWrite = false;
      mirror.renderOrder = 1; scene.add(mirror); M.mirror = mirror;
    }
    const wall = new THREE.Shape(); wall.moveTo(-200, -4); wall.lineTo(240, -4); wall.lineTo(240, 200); wall.lineTo(-200, 200); wall.lineTo(-200, -4);
    const win = new THREE.Path(); win.moveTo(-14, 20); win.lineTo(-14, 92); win.lineTo(190, 92); win.lineTo(190, 20); win.lineTo(-14, 20); wall.holes.push(win);
    const wm = mesh(new THREE.ExtrudeGeometry(wall, { depth: 6, bevelEnabled: false }), M.wall, false, true); wm.position.set(0, 0, -84); scene.add(wm);
    // the frame: wood grain runs along each piece at its real size, not squeezed to fit it
    const plank = (w, h, d, x, y, z) => {
      const b = new THREE.BoxGeometry(w, h, d), p = b.attributes.position, n = b.attributes.normal, up = h > w;
      for (let i = 0; i < p.count; i++) {
        const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i), side = Math.abs(n.getX(i)) > 0.5, face = Math.abs(n.getZ(i)) > 0.5, end = up ? !side && !face : side;
        b.attributes.uv.setXY(i, (end ? (up ? X : Z) : up ? Y : X) / 75 + x * 0.013, (face ? (up ? X : Y) : end && !up ? Y : Z) / 37 + y * 0.017);
      }
      return [b, at(x, y, z)];
    };
    const frame = mesh(fuse([plank(8, 76, 10, -14, 56, -78), plank(6, 76, 8, 46, 56, -79), plank(208, 7, 10, 88, 92, -78), plank(220, 4, 18, 88, 18, -72), plank(220, 12, 6, 88, 10, -76)]), M.walnut);
    scene.add(frame);
    // the rain glass shows the dusk view, refracted through animated drops
    let bg; M.dusk = new Promise((done) => { bg = new THREE.TextureLoader().load(BASE + 'assets/scene/backdrop.webp', done, undefined, done); });
    bg.colorSpace = THREE.SRGBColorSpace; bg.generateMipmaps = true; bg.minFilter = THREE.LinearMipmapLinearFilter; bg.anisotropy = 4;
    const rain = new THREE.ShaderMaterial({
      uniforms: { bg: { value: bg }, time: { value: 0 }, shift: { value: new THREE.Vector2() }, amount: { value: 1 }, gain: { value: 1.6 }, tint: { value: new THREE.Color(1, 1, 1) }, sat: { value: 1 }, flash: { value: 0 }, bolt: { value: new THREE.Vector2(.2, .25) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: RAIN_FRAG,
    });
    const glass = mesh(new THREE.PlaneGeometry(204, 74), rain, false, false); glass.position.set(88, 57, -80); scene.add(glass);
    M.rain = rain;
  }

  /* lamp */
  const lamp = new THREE.Group(); lamp.position.set(-22, 37, -8); lamp.scale.setScalar(0.8); scene.add(lamp);
  const lampLight = new THREE.SpotLight(0xffb36b, 150, 0, 1.25, 1, 1);
  const lampBulb = new THREE.Mesh(new THREE.SphereGeometry(2.3, 32, 16), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffe2b8, emissiveIntensity: 3.2 }));
  const lampInner = new THREE.MeshStandardMaterial({ color: 0x9a7a58, emissive: 0xffc58a, emissiveMap: painted(4, 256, (g) => { const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#fff'); gr.addColorStop(0.45, '#8a6a50'); gr.addColorStop(1, '#2a1c12'); g.fillStyle = gr; g.fillRect(0, 0, 4, 256); }), emissiveIntensity: 0.7, side: THREE.BackSide, roughness: 0.55 });
  {
    // from the rim up: the other way round, the shade would be inside out
    const shadeGeo = new THREE.LatheGeometry([new THREE.Vector2(14.3, -7), new THREE.Vector2(14, -6.5), new THREE.Vector2(8, 0), new THREE.Vector2(4, 4.5), new THREE.Vector2(3.2, 6)], 64);
    const shadeOut = new THREE.MeshPhysicalMaterial({ color: 0xa8714a, metalness: 1, roughness: 0.26, side: THREE.FrontSide });
    const head = new THREE.Group(); head.rotation.set(-0.25, 0, 0.35); lamp.add(head);
    head.add(mesh(shadeGeo, shadeOut, true, false));
    head.add(mesh(shadeGeo, lampInner, false, false));
    lampBulb.position.set(0, -1.5, 0); head.add(lampBulb);
    const arm = mesh(new THREE.CylinderGeometry(0.6, 0.6, 60, 16), M.black); arm.position.y = 35; head.add(arm);   // it starts inside the neck of the shade
    // the light is aimed at the deck on its own, so the shade can sit at its best angle
    lampLight.position.set(-19, 33, -4);
    lampLight.target.position.set(6, 2, 8);
    scene.add(lampLight); scene.add(lampLight.target);
    lampLight.castShadow = true; lampLight.shadow.mapSize.setScalar(COARSE ? 1536 : 2048); lampLight.shadow.bias = -0.0004; lampLight.shadow.normalBias = 0.04; lampLight.shadow.camera.near = 4; lampLight.shadow.camera.far = 220;
    M.lampHead = head;
  }
  tag(lamp, 'lamp');

  /* dusk light through the window, and the room's dim fill */
  const sky = new THREE.DirectionalLight(0x9a86d0, 0.18); sky.position.set(70, 90, -120); scene.add(sky);
  const sunset = new THREE.DirectionalLight(0xff9a62, 0.45); sunset.position.set(120, 25, -60); scene.add(sunset);
  const hemi = new THREE.HemisphereLight(0x5a4440, 0x1c0f07, 0.55); scene.add(hemi);
  const warmFill = new THREE.DirectionalLight(0xffc28a, 2.1); warmFill.position.set(60, 40, 90); scene.add(warmFill);

  /* mug */
  {
    const prof = [];
    for (const [r, y] of [[0, 0.2], [3.9, 0], [4.15, 0.4], [4.3, 9.2], [4.45, 9.6], [4.05, 9.6], [3.85, 9.1], [3.7, 0.8], [0, 0.8]]) prof.push(new THREE.Vector2(r, y));
    const glaze = painted(64, 512, (g) => {
      g.fillStyle = '#ddd3c4'; g.fillRect(0, 0, 64, 512);
      g.fillStyle = '#7a4a2a'; for (const [y, h] of [[372, 26], [408, 10], [250, 14]]) g.fillRect(0, y, 64, h);
    });
    const mug = mesh(new THREE.LatheGeometry(prof, 64), new THREE.MeshPhysicalMaterial({ map: glaze, roughness: 0.32, clearcoat: 0.7 }));
    const mugG = M.mug = new THREE.Group(); mugG.position.set(-21.5, 0, 28); scene.add(mugG);
    mug.position.set(0, 0, 0); mugG.add(mug);
    const handle = mesh(new THREE.TorusGeometry(2.6, 0.55, 16, 40, Math.PI * 1.15), new THREE.MeshPhysicalMaterial({ color: 0xddd3c4, roughness: 0.32, clearcoat: 0.7 }));
    handle.position.set(4.4, 5, 0); handle.rotation.z = -Math.PI * 0.575; mugG.add(handle);
  }

  /* dust drifting through the lamp beam */
  const dust = (() => {
    const N = 260, r = rng(41);
    const pos = new Float32Array(N * 3), seed = new Float32Array(N);
    const apex = new THREE.Vector3(), dir = new THREE.Vector3();
    M.lampHead.updateWorldMatrix(true, true); lampLight.getWorldPosition(apex); lampLight.target.getWorldPosition(dir); dir.sub(apex).normalize();
    const side = new THREE.Vector3(1, 0, 0).cross(dir).normalize(), up = dir.clone().cross(side).normalize();
    for (let i = 0; i < N; i++) {
      const d = 6 + r() * 36, rad = Math.sqrt(r()) * d * 0.55, a = r() * Math.PI * 2;
      const p = apex.clone().addScaledVector(dir, d).addScaledVector(side, Math.cos(a) * rad).addScaledVector(up, Math.sin(a) * rad);
      pos.set([p.x, p.y, p.z], i * 3); seed[i] = r();
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, k: { value: 1 }, color: { value: new THREE.Color(1, 0.82, 0.58) } },
      vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = M.motes = new THREE.Points(geo, mat); pts.frustumCulled = false; scene.add(pts);
    return mat;
  })();

  /* place cases and cassettes. On a wide screen the cases stand in a stack to the right of the deck, and a picked
     case slides out onto the desk in front of the stack to open; on a tall screen they lie like stairs along the deck's
     front, open where they lie, and shut again once the tape has left, or their lids would hide the cases behind. */
  const TAPES = C ? C.tapes.map((t) => t.id) : ['about', 'projects', 'resume', 'coursework', 'contact'];
  const STACK_ORDER = [...TAPES].reverse();                 // bottom → top: the first tape on top
  const stack = new THREE.Group(); stack.position.set(30.5, 0, 11); stack.rotation.y = -14 * D2R; scene.add(stack);
  const spotAnchor = new THREE.Object3D(); spotAnchor.position.set(14.5, RESTS, 25); spotAnchor.rotation.y = -4 * D2R; scene.add(spotAnchor);
  const homes = {}, CS = {};
  for (const t of TAPES) {
    cases[t] = makeCase(t); cassettes[t] = makeCassette(t);
    homes[t] = new THREE.Object3D(); CS[t] = { out: false, lid: 0 };
    scene.add(cases[t]);
    cases[t].userData.slot.add(cassettes[t]);
  }
  /* how the desk is set for each kind of screen. On a tall one the deck is turned the other way, which makes room for the cases
     along its front; the lamp hangs over its corner, whole or not in the picture at all, and the fill light comes from the side, or the glass in the deck's
     door would mirror it. focus: how much of the lamp's wide cone the shadow picture covers; less of it means finer shadows */
  const STAGE = {
    stack: { turn: -11, lamp: [-22, 37, -8], light: [-19, 33, -4], aim: [6, 2, 8], focus: 0.85, motes: [0, 0, 0], fill: [60, 40, 90], mug: [-21.5, 0, 28], glow: [-75, 70] },
    row: { turn: 16, lamp: [-16, 42, 2], light: [-22, 40, 8], aim: [4, 2, 14], focus: 0.72, motes: [-3, 6, 8], fill: [120, 30, 10], mug: [-38, 0, 8], glow: [50, 85] },
  };
  const layout = { mode: null, sights: [] };
  function placeHomes() {
    const atHome = STACK_ORDER.filter((t) => !CS[t].out);
    for (const t of STACK_ORDER) {
      const a = homes[t];
      if (layout.mode === 'stack') {
        const list = CS[t].out ? STACK_ORDER.filter((x) => !CS[x].out || x === t) : atHome;
        const i = list.indexOf(t);
        stack.add(a); a.position.set(i * 0.22, RESTS + i * (CASE.h + 0.03), -i * 0.18); a.rotation.set(0, (i % 2 ? 1.4 : -0.9) * D2R, 0);
      } else {
        // three to a row, each just clear of the slanting front of the deck, none perfectly straight
        const i = TAPES.indexOf(t), x = 1 + ((i % 3) - 1) * 12, turn = STAGE.row.turn * D2R;
        const front = DECK_FRONT / Math.cos(turn) + (CASE.w / 2 - x) * Math.tan(turn);
        scene.add(a); a.position.set(x, RESTS, front + CASE.d / 2 + 0.8 + Math.floor(i / 3) * 9.4); a.rotation.set(0, [1.2, -1, 1.5, -1.4, 0.8][i % 5] * D2R, 0);
      }
    }
  }
  const spotOf = (t) => (layout.mode === 'stack' ? spotAnchor : homes[t]);
  const setLid = (t, k) => { CS[t].lid = k; cases[t].userData.hinge.rotation.x = -k * 104 * D2R; };
  const restLid = (t) => (CS[t].out && layout.mode === 'stack' ? 1 : 0);      // an empty case waits open, if there is room
  function snapCase(t) { const p = poseOf(CS[t].out ? spotOf(t) : homes[t]); scene.attach(cases[t]); cases[t].position.copy(p.p); cases[t].quaternion.copy(p.q); }
  function setLayout(mode) {
    if (mode === layout.mode) return;
    arrive();                                                // it was on its way to a place in the old layout
    const at = STAGE[mode]; layout.mode = mode;
    deck.rotation.y = at.turn * D2R; lamp.position.set(...at.lamp); lampLight.position.set(...at.light); lampLight.target.position.set(...at.aim); lampLight.shadow.focus = at.focus;
    M.motes.position.set(...at.motes); warmFill.position.set(...at.fill); M.mug.position.set(...at.mug); ROOM.glow.value.set(...at.glow);
    placeHomes(); for (const t of TAPES) { snapCase(t); setLid(t, restLid(t)); }
    if (cable) layCable();
    // what the camera has to keep in view on a tall screen: the deck up to the end of its meters, and every case
    layout.sights = [];
    if (mode === 'row') {
      const see = (o, x, y, z) => { o.updateWorldMatrix(true, false); layout.sights.push(o.localToWorld(new THREE.Vector3(x, y, z))); };
      for (const [u, v] of [[-21.6, 1], [-21.6, 22], [19.9, 14], [19.9, 21.5]]) see(panel, u, v, 0);
      for (const t of TAPES) for (const x of [-CASE.w / 2, CASE.w / 2]) for (const y of [-CASE.h / 2, CASE.h / 2]) for (const z of [-CASE.d / 2, CASE.d / 2]) see(homes[t], x, y, z);
    }
    PERF.shadowFrames = 4; renderer.shadowMap.needsUpdate = true;
  }
  /* the cases left at home close ranks (or make room) */
  function settle(dur = 320, except = null) {
    const moves = TAPES.filter((t) => t !== except && !CS[t].out).map((t) => ({ c: cases[t], a: poseOf(cases[t]), b: poseOf(homes[t]) }));
    if (!moves.length) return Promise.resolve();
    return tween(dur, (k) => { for (const m of moves) { m.c.position.lerpVectors(m.a.p, m.b.p, k); m.c.quaternion.slerpQuaternions(m.a.q, m.b.q, k); } });
  }

  /* ---------------------------------------------------------------- per-tape light */
  const c3 = (h) => new THREE.Color(h);
  /* sign: how strongly the Play sign is lit. It pulses, and has to stand out from the key at its dimmest too; on a key in daylight a strong light would only make it as pale as the key */
  const THEMES = {
    about: { name: 'golden lamplight', lampK: 1, lampColor: c3(0xffb36b), fill: c3(0xffc28a), fillK: 2.1, sky: c3(0x9a86d0), skyK: 0.18, sunset: c3(0xff9a62), sunsetK: 0.45,
      hemiSky: c3(0x5a4440), hemiGround: c3(0x1c0f07), hemiK: 0.55, winTint: c3(0xffffff), winSat: 1, winGain: 1.6, exposure: 0.98, meterK: 0.95, meterTint: c3(0xffffff), sign: 1.5,
      lift: new THREE.Vector3(0.012, 0.004, -0.004), gain: new THREE.Vector3(1.04, 1.0, 0.94), sat: 1.04 },
    projects: { name: 'blue hour', lampK: 0.42, lampColor: c3(0xffb877), fill: c3(0x8ca8f2), fillK: 2.5, sky: c3(0x7896e4), skyK: 0.85, sunset: c3(0x6280cc), sunsetK: 0.32,
      hemiSky: c3(0x52689f), hemiGround: c3(0x141723), hemiK: 0.9, winTint: c3(0x8aa0ea), winSat: 0.55, winGain: 2.0, exposure: 1.0, meterK: 1.15, meterTint: c3(0x9ff0e8), sign: 1.5,
      lift: new THREE.Vector3(-0.004, 0.006, 0.02), gain: new THREE.Vector3(0.92, 0.98, 1.08), sat: 0.96 },
    resume: { name: 'clear daylight', lampK: 0.3, lampColor: c3(0xfff0dd), fill: c3(0xfff5ea), fillK: 3.2, sky: c3(0xe2eaf6), skyK: 1.3, sunset: c3(0xffffff), sunsetK: 0.35,
      hemiSky: c3(0xd9dfe8), hemiGround: c3(0x3a2a20), hemiK: 1.05, winTint: c3(0xf2f6ff), winSat: 0.35, winGain: 2.5, exposure: 1.0, meterK: 0.7, meterTint: c3(0xffffff), sign: 0.12,
      lift: new THREE.Vector3(0.01, 0.01, 0.012), gain: new THREE.Vector3(1.0, 1.0, 1.02), sat: 0.92 },
    coursework: { name: 'rainy afternoon', lampK: 0.7, lampColor: c3(0xffd0a0), fill: c3(0xe6ecdc), fillK: 2.6, sky: c3(0xb8c8c0), skyK: 0.8, sunset: c3(0xd8e0c0), sunsetK: 0.3,
      hemiSky: c3(0x8a968c), hemiGround: c3(0x2a2418), hemiK: 0.85, winTint: c3(0xcfe0cc), winSat: 0.4, winGain: 2.0, exposure: 1.0, meterK: 0.85, meterTint: c3(0xdff5e0), sign: 0.12,
      lift: new THREE.Vector3(0.004, 0.012, 0.004), gain: new THREE.Vector3(0.98, 1.02, 0.96), sat: 0.94 },
    contact: { name: 'rose dusk', lampK: 0.82, lampColor: c3(0xffa880), fill: c3(0xff9c8c), fillK: 2.2, sky: c3(0xc27aa2), skyK: 0.42, sunset: c3(0xff6a58), sunsetK: 1.1,
      hemiSky: c3(0x6a3a4c), hemiGround: c3(0x200a10), hemiK: 0.62, winTint: c3(0xffb0b8), winSat: 1.15, winGain: 1.75, exposure: 1.0, meterK: 0.95, meterTint: c3(0xffd8e8), sign: 1.3,
      lift: new THREE.Vector3(0.018, 0.0, 0.008), gain: new THREE.Vector3(1.06, 0.96, 0.98), sat: 1.06 },
  };
  const cloneTheme = (t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v && v.clone ? v.clone() : v]));
  const TH = cloneTheme(THEMES.about);
  let thFrom = cloneTheme(THEMES.about), thTo = THEMES.about, thK = 1;
  function applyTheme(tape, instant) {
    const to = THEMES[tape]; if (!to) return;
    thFrom = cloneTheme(TH); thTo = to; thK = instant ? 1 : 0;
    if (instant) Object.assign(TH, cloneTheme(to));
  }
  function stepTheme(dt) {
    if (thK < 1) thK = Math.min(1, thK + dt / 1.6);
    const e = ease.inOut(thK);
    for (const k of Object.keys(TH)) {
      const a = thFrom[k], b = thTo[k];
      if (typeof b === 'number') TH[k] = a + (b - a) * e;
      else if (b && b.isColor) TH[k].copy(a).lerp(b, e);
      else if (b && b.isVector3) TH[k].copy(a).lerp(b, e);
    }
    warmFill.color.copy(TH.fill); warmFill.intensity = TH.fillK;
    sky.color.copy(TH.sky); sunset.color.copy(TH.sunset); sunset.intensity = TH.sunsetK;
    hemi.color.copy(TH.hemiSky); hemi.groundColor.copy(TH.hemiGround);
  }

  /* ---------------------------------------------------------------- camera framing
     Wide screens see the deck from the front with the case stack to the right; tall screens look down a little
     more steeply, at the deck with the cases before it. */
  const cam = { w: 1, h: 1, target: new THREE.Vector3(5, 11.2, 7), dir: new THREE.Vector3(-3, 3.4, 52).normalize(), dist: 56, portrait: false };
  /* up to 1.5 device pixels for every page pixel, 2 on phones (their screens have 3), within what the GPU can hold */
  function roomFor(w, h) {
    const cap = V.lite ? 1 : COARSE ? 2 : 1.5, budget = V.lite ? 1.1e6 : COARSE ? 2.4e6 : 2.3e6;
    return Math.min(window.devicePixelRatio || 1, cap, Math.sqrt(budget / (w * h)));
  }
  const leastFor = (room) => Math.max(0.5, Math.min(room, COARSE ? 1.25 : 9) * 0.55);
  function frame(force = false) {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    if (!force && w === cam.w && h === cam.h && cam.pr === renderer.getPixelRatio()) return;
    if (PERF.room && (w !== cam.w || h !== cam.h)) {
      // a bigger window isn't given more pixels than the GPU can hold, and a smaller one gets its sharpness back
      const room = roomFor(w, h), k = room / PERF.room;
      if (Math.abs(k - 1) > 0.005) {
        PERF.room = room; PERF.max *= k; PERF.scale *= k; PERF.min = leastFor(room);
        Object.assign(GOV, { pending: 0, drop: null, raisedFrom: 0, slow: 0, acc: 0 }); GOV.win.length = 0;
        renderer.setPixelRatio(PERF.scale); if (composer) composer.setPixelRatio(PERF.scale);
      }
    }
    cam.pr = renderer.getPixelRatio();
    const aspect = w / h;
    cam.w = w; cam.h = h;
    camera.aspect = aspect;
    cam.portrait = aspect < 0.95;
    setLayout(cam.portrait ? 'row' : 'stack');
    if (cam.portrait) {
      camera.fov = 46; cam.dir.set(0, Math.sin(34 * D2R), Math.cos(34 * D2R));
      standClose(w, h);
    } else {
      camera.fov = 38;
      cam.target.set(6.5, 10.6, 8); cam.dir.set(-3, 3.6, 52).normalize();
      cam.dist = 57 * clamp((16 / 9) / aspect, 1, 1.45);
    }
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    composer && composer.setSize(w, h);
    if (lens) lens.uniforms.res.value.set(w, h);
    // setting the canvas size wipes it: draw now, before the browser paints, so no blank frame shows
    PERF.news = 6; renderNow();
  }
  /* the closest the camera can stand, looking one way, with everything in layout.sights inside the picture and clear of the
     edges, the corner buttons and the big Play button. Height to spare goes above, to the lamp and the window */
  function standClose(w, h) {
    const ty = Math.tan((camera.fov * D2R) / 2), side = ((ty * w) / h) * (1 - 16 / w), top = ty * (1 - 120 / h), foot = ty * (1 - 168 / h);
    const d = cam.dir, up = new THREE.Vector3(0, d.z, -d.y), reach = { l: -Infinity, r: -Infinity, t: -Infinity, b: -Infinity };
    for (const p of layout.sights) {
      const y = p.dot(up), z = p.dot(d);
      reach.l = Math.max(reach.l, side * z - p.x); reach.r = Math.max(reach.r, side * z + p.x); reach.t = Math.max(reach.t, top * z + y); reach.b = Math.max(reach.b, foot * z - y);
    }
    const back = Math.max((reach.l + reach.r) / (2 * side), (reach.t + reach.b) / (top + foot)), low = reach.t - top * back, high = foot * back - reach.b;
    cam.dist = 80;
    cam.target.set((reach.r - reach.l) / 2, 0, 0).addScaledVector(up, low + (high - low) * 0.8).addScaledVector(d, back - cam.dist);
  }
  function renderNow() {
    if (!PERF.live) return;
    placeCamera(); camera.updateMatrixWorld();
    draw();
  }
  function draw() { if (LOOK) lens.uniforms.tDepth.value = composer.readBuffer.depthTexture; composer.render(); }
  function placeCamera() {
    camera.position.copy(cam.target).addScaledVector(cam.dir, cam.dist); camera.lookAt(cam.target);
  }

  /* ---------------------------------------------------------------- post: bloom, then a light lens (grade, vignette, grain)
     No depth of field: everything on the desk stays sharp. Only the ?look=lofi preview reads depth, for its outlines. */
  let composer = null, lens = null, bloom = null, output = null;
  function buildPost() {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    if (LOOK) rt.depthTexture = new THREE.DepthTexture(1, 1);
    composer = new EffectComposer(renderer, rt);
    if (LOOK) composer.renderTarget2.depthTexture = new THREE.DepthTexture(1, 1);
    // the room is always drawn into the second buffer, so that one gets the depth and the smooth edges; the first only ever holds flat pictures
    const steps = renderer.extensions.has('EXT_color_buffer_float') ? gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) : null;
    composer.renderTarget2.samples = steps && steps.length ? Math.min(4, Math.max(...steps)) : 0;
    if (!LOOK) composer.renderTarget1.depthBuffer = false;
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.3, 0.55, 0.93);
    composer.addPass(bloom);
    composer.addPass(output = new OutputPass());
    lens = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null }, tDepth: { value: null }, res: { value: new THREE.Vector2(1, 1) }, time: { value: 0 },
        near: { value: camera.near }, far: { value: camera.far },
        lift: { value: new THREE.Vector3() }, gain: { value: new THREE.Vector3(1, 1, 1) }, sat: { value: 1 }, ca: { value: 0.35 }, lofi: { value: LOOK },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: LENS_FRAG,
    });
    composer.addPass(lens);
  }

  /* ---------------------------------------------------------------- animation core */
  const tweens = new Set();
  const V = { speed: 1, instant: false, still: false };
  /* everything that is on its way is there at once */
  function arrive() { for (const tw of [...tweens]) { tweens.delete(tw); tw.fn(1); tw.res(); } }
  function tween(dur, fn, e = ease.inOut) {
    return new Promise((res) => {
      if (V.instant || dur <= 1) { fn(1); res(); return; }
      tweens.add({ t: 0, dur, fn, e, res });
    });
  }
  function stepTweens(dt) {
    for (const tw of tweens) {
      tw.t += dt * 1000 * V.speed;
      const k = Math.min(1, tw.t / tw.dur);
      tw.fn(tw.e(k));
      if (k >= 1) { tweens.delete(tw); tw.res(); }
    }
  }
  /* springs integrate in fixed 1/240 s steps: stable however long a frame takes, so a key can never overshoot and stick */
  const spring = (s, target, dt, k = 900, z = 0.5) => {
    const c = 2 * Math.sqrt(k) * z;
    for (let t = dt; t > 1e-6; t -= 1 / 240) { const h = Math.min(t, 1 / 240); s.v += (-k * (s.x - target) - c * s.v) * h; s.x += s.v * h; }
    if (Math.abs(s.x - target) < 5e-4 && Math.abs(s.v) < 5e-3) { s.x = target; s.v = 0; }   // or it would creep on for ever
  };

  /* the headphone cable: out of its plug, down to the desk, and away to the left without touching anything */
  function layCable() {
    phones.updateWorldMatrix(true, false);
    const a = phones.localToWorld(new THREE.Vector3(0, 0, 4.1));
    // on a tall screen it hangs over the deck's front lip and falls between the corner of the deck and the first case
    const way = layout.mode === 'row'
      ? [[a.x - 0.1, a.y - 1, a.z + 2.1], [a.x - 1.3, 4.3, 20.6], [a.x - 2.7, 2.1, 22.4], [a.x - 4.2, 0.4, 23.5], [a.x - 10, 0.35, 25.4], [-60, 0.35, 28]]
      : [[a.x - 0.4, a.y - 1.6, a.z + 2.2], [a.x - 1.5, 0.5, 18.5], [a.x - 9, 0.35, 21], [-40, 0.35, 23]];
    const hang = new THREE.CatmullRomCurve3([a, ...way.map((p) => new THREE.Vector3(...p))]).getPoints(60);
    for (const p of hang) p.y = Math.max(p.y, 0.35);         // it lies on the desk, not in it
    cable.castShadow = layout.mode !== 'row';                // there its shadow would cross the first case's title
    cable.geometry.dispose(); cable.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hang), 90, 0.32, 10);
  }

  /* hover glow belongs to whatever is under the pointer: anything that moves away takes none with it */
  function clearGlow(obj) {
    obj.traverse((o) => { if (!o.isMesh) return; for (const m of [].concat(o.material)) if (m.userData.glowing) { m.emissive.setRGB(0, 0, 0); m.userData.glowing = false; } });
  }
  /* inside the deck the tape sits in a shaded well behind smoked glass */
  function shadeTape(tape, k) {
    for (const s of cassettes[tape].userData.shade) s.m.color.copy(s.color).multiplyScalar(k);
  }
  /* world pose helpers for flights */
  function poseOf(obj) { obj.updateWorldMatrix(true, false); const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); obj.matrixWorld.decompose(p, q, s); return { p, q }; }
  function setLocal(obj, parent, pos = [0, 0, 0], rot = [0, 0, 0]) { parent.add(obj); obj.position.set(...pos); obj.rotation.set(...rot); }
  const raisedPose = () => { const o = new THREE.Object3D(); holder.add(o); o.position.set(0, 7.6, -0.1); const pz = poseOf(o); holder.remove(o); return pz; };
  async function flight(obj, to, dur = 520, lift = 8) {
    const a = poseOf(obj);
    const b = to;
    scene.attach(obj);
    const mid = a.p.clone().lerp(b.p, 0.5); mid.y += lift + a.p.distanceTo(b.p) * 0.18; mid.z += lift * 0.5;
    const q = new THREE.Quaternion();
    await tween(dur, (k) => {
      const u = 1 - k;
      obj.position.set(u * u * a.p.x + 2 * u * k * mid.x + k * k * b.p.x, u * u * a.p.y + 2 * u * k * mid.y + k * k * b.p.y, u * u * a.p.z + 2 * u * k * mid.z + k * k * b.p.z);
      q.slerpQuaternions(a.q, b.q, ease.inOut(k)); obj.quaternion.copy(q);
    }, ease.inOut);
  }

  /* ---------------------------------------------------------------- state the app drives */
  const S = { loaded: null, doorAngle: 0, needles: { L: -50, R: -50 }, hubs: [0, 0], packs: 0.5, volume: 6, lamp: true, sound: false, hover: null, focus: null, playReady: false, pulse: 0 };
  const knobState = { L: { x: 0, v: 0 }, R: { x: 0, v: 0 } };
  const resetState = { x: 0, v: 0, hold: 0 };
  // the decorative knobs click between two detents
  const detents = { bias: { on: false, x: -40 * D2R, v: 0 }, eq: { on: true, x: 40 * D2R, v: 0 }, nr: { on: true, x: 40 * D2R, v: 0 }, limiter: { on: false, x: -40 * D2R, v: 0 } };

  function setDoor(a) { S.doorAngle = a; door.rotation.x = a * 27 * D2R; }

  const View = {
    ok: true,
    speed(k) { V.speed = k; }, instant(on) { V.instant = on || V.still; },
    /* the starting picture, with no animation: which tape is in the deck (its case out and open) */
    setInitial(tape) {
      for (const t of TAPES) { CS[t].out = t === tape; setLid(t, restLid(t)); setLocal(cassettes[t], cases[t].userData.slot); }
      placeHomes(); for (const t of TAPES) snapCase(t);
      for (const t of TAPES) { clearGlow(cases[t]); shadeTape(t, t === tape ? 0.58 : 1); }
      if (tape) setLocal(cassettes[tape], holder);
      S.loaded = tape;
    },
    async doorOpen() { if (S.doorAngle > 0.99) return; const a0 = S.doorAngle; await tween(320, (k) => setDoor(a0 + (1 - a0) * k), ease.back); },
    async doorClose() { if (S.doorAngle < 0.01) return; const a0 = S.doorAngle; await tween(260, (k) => setDoor(a0 * (1 - k)), ease.in); setDoor(0); },
    /* a case leaves the stack for the desk (or, on a tall screen, just lifts a little) */
    async caseOut(tape) {
      if (CS[tape].out) return;
      CS[tape].out = true; placeHomes(); clearGlow(cases[tape]);
      if (layout.mode === 'stack') await Promise.all([flight(cases[tape], poseOf(spotAnchor), 560, 4), settle(340, tape)]);
      else { const c = cases[tape], y0 = c.position.y; await tween(160, (k) => { c.position.y = y0 + Math.sin(k * Math.PI) * 0.8; }); }
    },
    async caseHome(tape) {
      if (!CS[tape].out) return;
      CS[tape].out = false; placeHomes(); clearGlow(cases[tape]);
      if (layout.mode === 'stack') { await settle(260, tape); await flight(cases[tape], poseOf(homes[tape]), 520, 4); }
      snapCase(tape);
    },
    async lidOpen(tape) { const l0 = CS[tape].lid; if (l0 > 0.99) return; await tween(440, (k) => setLid(tape, l0 + (1 - l0) * k), ease.back); },
    async lidClose(tape) { const l0 = CS[tape].lid; if (l0 < 0.01) return; await tween(300, (k) => setLid(tape, l0 * (1 - k)), ease.in); setLid(tape, 0); },
    /* the cassette rises out of its open case and flies up over the open door */
    async fromCase(tape) {
      const c = cassettes[tape];
      clearGlow(c);
      setLocal(c, cases[tape].userData.slot);
      await tween(220, (k) => { c.position.z = 2.2 * k; }, ease.out);
      const lid = async () => { if (!restLid(tape)) await tween(240, () => {}); if (!restLid(tape)) await View.lidClose(tape); };
      await Promise.all([flight(c, raisedPose(), 600), lid()]);
      setLid(tape, restLid(tape));                           // the phone may have been turned meanwhile
      setLocal(c, holder, [0, 7.6, -0.1]);
    },
    /* the tape drops into the holder (never toward the glass) and into the well's shade */
    async lowerIn(tape) { const c = cassettes[tape]; setLocal(c, holder, [0, 7.6, -0.1]); await tween(380, (k) => { c.position.y = 7.6 * (1 - k); c.position.z = -0.1 * (1 - k); shadeTape(tape, 1 - 0.42 * k); }, ease.inOut); setLocal(c, holder); shadeTape(tape, 0.58); S.loaded = tape; },
    async ejectUp(tape) { const c = cassettes[tape]; clearGlow(c); setLocal(c, holder); S.loaded = null; await tween(300, (k) => { c.position.y = 7.6 * k; c.position.z = -0.1 * k; shadeTape(tape, 0.58 + 0.42 * k); }, ease.out); shadeTape(tape, 1); },
    async toCase(tape) {
      const c = cassettes[tape], slot = cases[tape].userData.slot;
      clearGlow(c);
      const above = new THREE.Object3D(); slot.add(above); above.position.set(0, 0, 2.2); const pz = poseOf(above); slot.remove(above);
      await Promise.all([flight(c, pz, 600), View.lidOpen(tape)]);
      setLocal(c, slot, [0, 0, 2.2]);
      await tween(200, (k) => { c.position.z = 2.2 * (1 - k); }, ease.in);
      setLocal(c, slot);
    },
    setCounter(str) { [...str].forEach((d, i) => { if (drums[i]) drums[i].target = Number(d); }); },
    setNeedle(ch, a) { S.needles[ch] = a; },
    setHubs(aL, aR) { S.hubs = [aL, aR]; },
    setPacks(p) { S.packs = p; },
    press(act) { const k = keys[act]; if (k) k.hold = 0.11; if (act === 'reset') resetState.hold = 0.12; },
    setLatched(act, on) { const k = keys[act]; if (k) k.latched = on; },
    setPlayReady(on) { S.playReady = on; },
    setVolume(v) { S.volume = v; },
    setLamp(on) { S.lamp = on; },
    setPlug(on) {
      S.sound = on; plug.visible = on;
      if (on && !cable) { cable = mesh(new THREE.BufferGeometry(), M.black); scene.add(cable); layCable(); }
      if (cable) cable.visible = on;
    },
    setTheme(tape, instant) { applyTheme(tape, instant || V.instant); },
    _flash() { nextFlash = time; },
    setFocus(id) { if (id !== S.focus) { S.focus = id; PERF.news = 6; } },
    /* covered: the display fills the screen (phones), so once it has powered on the room isn't drawn at all */
    setBackdrop(on, covered = false) {
      PERF.backdrop = on; PERF.covered = on && covered; PERF.coverAt = performance.now() + 600;
      if (!on) { PERF.shadowFrames = 2; renderer.shadowMap.needsUpdate = true; renderNow(); }
    },
    portrait() { return cam.portrait; },
    screenRect(id) {
      const o = ids.get(id); if (!o || V.still) return null;
      const box = new THREE.Box3().setFromObject(o); if (box.isEmpty()) return null;
      const r = renderer.domElement.getBoundingClientRect();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < 8; i++) {
        const v = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
        const sx = r.left + ((v.x + 1) / 2) * r.width, sy = r.top + ((1 - v.y) / 2) * r.height;
        x0 = Math.min(x0, sx); y0 = Math.min(y0, sy); x1 = Math.max(x1, sx); y1 = Math.max(y1, sy);
      }
      return { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
    },
    setQuality(lite) {
      V.lite = lite;
      PERF.scale = PERF.max = PERF.room = roomFor(host.clientWidth || 1, host.clientHeight || 1);
      PERF.min = leastFor(PERF.room);
      renderer.setPixelRatio(PERF.scale); if (composer) composer.setPixelRatio(PERF.scale);
      renderer.shadowMap.enabled = !lite; lampLight.castShadow = !lite; if (M.mirror) M.mirror.visible = !lite && !COARSE; if (bloom) bloom.enabled = !lite;
      frame(true);
    },
    on: {},
  };
  // whatever the app asks of the room is worth a few fresh pictures, with fresh shadows (needles, reels, counter and focus tell by themselves when they change)
  const QUIET = new Set(['portrait', 'screenRect', 'setNeedle', 'setHubs', 'setPacks', 'setCounter', 'setFocus']);
  for (const [name, fn] of Object.entries(View)) if (typeof fn === 'function' && !QUIET.has(name)) View[name] = (...args) => { PERF.news = 6; PERF.shadowFrames = Math.max(PERF.shadowFrames, 2); return fn.apply(View, args); };

  /* ---------------------------------------------------------------- picking */
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(pickables, false).find((h) => h.object.visible !== false);
    return hit || null;
  }
  /* a cassette sitting in its case stands for the case; the one in the deck is not a target, and neither is its case while it stands open */
  function idOf(hit) {
    let id = hit ? hit.object.userData.id : null;
    if (id && id.startsWith('tape:')) { const t = id.slice(5); id = cassettes[t].parent === cases[t].userData.slot && !CS[t].out ? `case:${t}` : null; }
    if (id && id.startsWith('case:') && CS[id.slice(5)].lid > 0) id = null;
    return id;
  }
  let drag = null;
  const el = renderer.domElement;
  el.addEventListener('pointermove', (ev) => {
    if (drag) { const dv = Math.round(drag.v + ((drag.y - ev.clientY) + (ev.clientX - drag.x)) / 12); View.on.volume && View.on.volume(clamp(dv, 0, 10)); return; }
    if (ev.pointerType !== 'mouse') return;
    const id = idOf(pick(ev));
    S.hover = id; el.style.cursor = id ? (id.startsWith('knob') ? 'grab' : 'pointer') : '';
  });
  el.addEventListener('pointerleave', () => { S.hover = null; });
  el.addEventListener('pointerdown', (ev) => {
    const id = idOf(pick(ev)); if (!id) return;
    if (ev.pointerType !== 'mouse') { S.hover = id; setTimeout(() => { if (S.hover === id) S.hover = null; }, 260); }
    if (id.startsWith('knob')) { drag = { x: ev.clientX, y: ev.clientY, v: S.volume }; el.setPointerCapture(ev.pointerId); el.style.cursor = 'grabbing'; }
  });
  el.addEventListener('pointerup', () => { if (drag) { drag = null; el.style.cursor = 'grab'; } });
  el.addEventListener('click', (ev) => {
    const id = idOf(pick(ev)); if (!id) return;
    const on = View.on;
    if (id.startsWith('key:')) return on.act && on.act(id.slice(4));
    if (id.startsWith('case:')) { S.hover = null; glowLevel.set(id, 0); clearGlow(ids.get(id)); return on.tape && on.tape(id.slice(5)); }
    if (id.startsWith('small:')) { const d = detents[id.slice(6)]; d.on = !d.on; return on.act && on.act('knob'); }
    const map = { reset: 'reset', phones: 'sound', lamp: 'lamp' };
    if (map[id]) return on.act && on.act(map[id]);
  });
  el.addEventListener('wheel', (ev) => { const id = idOf(pick(ev)); if (id && id.startsWith('knob')) { ev.preventDefault(); View.on.volume && View.on.volume(clamp(S.volume + (ev.deltaY < 0 ? 1 : -1), 0, 10)); } }, { passive: false });

  /* ---------------------------------------------------------------- reflections
     Metal is only convincing when it shows its surroundings. The room is simple enough to be worked out inside the metal
     itself, so its reflection follows the lamp, each tape's light and the lightning, and costs nothing to prepare. */
  const inRoom = (m) => (shader) => {
    for (const [name, u] of Object.entries(ROOM)) shader.uniforms['room_' + name] = u;
    shader.uniforms.room_own = { value: m.userData.shine ?? 1 };
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + ROOM_GLSL).replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + ROOM_SEEN);
  };
  // only now: a copied material doesn't take this along
  scene.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m.metalness === 1) { m.userData.metal = true; m.onBeforeCompile = inRoom(m); } });

  /* ---------------------------------------------------------------- per-frame */
  let last = performance.now(), time = 0, raf = 0, drawnAt = 0, signal = 0, placed = 0;
  let weather = 3;                                          // the clock of the rain, the dust and the film grain (at 3 the drops have formed)
  const lampOn = { x: 1, v: 0 };
  const glowLevel = new Map(), GLOW = new THREE.Color(1, 0.6, 0.26);
  let nextFlash = 12 + Math.random() * 10, flashAt = -10;
  /* lightning strikes behind a part of the window that can be seen */
  function placeBolt() {
    if (!M.rain) return;
    const o = camera.position, d = new THREE.Vector3(-0.5 + Math.random() * 1.3, 0.72 + Math.random() * 0.25, 0.5).unproject(camera).sub(o), k = (-80 - o.z) / d.z;
    M.rain.uniforms.bolt.value.set(clamp((o.x + d.x * k + 14) / 204, 0.02, 0.98), clamp((o.y + d.y * k - 20) / 74, 0.05, 0.95));
  }
  const LR = ['L', 'R'], DETENTS = Object.keys(detents);
  function loop(now) {
    raf = requestAnimationFrame(loop);
    const rawDt = (now - last) / 1000;
    const dt = Math.min(0.1, rawDt); last = now;
    if (!PERF.onScreen) return;
    // "Reduce Motion" and the light version for weak devices: the weather stands still
    const calm = V.instant || V.lite;
    time += dt; PERF.frame++; if (!calm) weather += dt;
    PERF.moving = tweens.size > 0 || !!drag;
    let lively = thK < 1;                                    // something besides the weather is changing
    stepTweens(dt);
    // keys: springs toward pressed / latched / rest
    for (const act of KEY_ACTS) {
      // a press always shows: the hold runs down by at most two frames' worth per frame
      const k = keys[act]; k.hold = Math.max(0, k.hold - Math.min(dt, 0.034));
      const target = k.hold > 0 ? 1 : k.latched ? 0.6 : 0;
      if (V.instant) { k.x = target; k.v = 0; } else spring(k, target, dt, 1600, 0.68);
      k.x = clamp(k.x, -0.05, 1.03);
      if (Math.abs(k.v) > 0.002 || Math.abs(k.x - target) > 0.002) PERF.moving = true;
      k.g.position.set(k.base.x, k.base.y - k.x * 0.08, k.base.z - k.x * 0.5);
    }
    // Play breathes, warm, while a tape waits to be played
    { const was = S.pulse, want = !S.playReady ? 0 : V.instant ? 0.9 : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(time * 3.3)); S.pulse += (want - was) * (1 - Math.exp(-dt * 10)); if (Math.abs(want - S.pulse) < 0.002) S.pulse = want; if (S.pulse !== was && (V.instant || !S.playReady)) lively = true; keyFaceMats.play.emissiveIntensity = S.pulse * 2.2 * TH.sign; keys.play.mat.emissive.setRGB(0.5 * S.pulse * 0.18, 0.28 * S.pulse * 0.18, 0.1 * S.pulse * 0.18); }
    // knobs
    { const r = resetState; r.hold = Math.max(0, r.hold - dt); V.instant ? (r.x = r.hold > 0 ? 1 : 0) : spring(r, r.hold > 0 ? 1 : 0, dt, 1600, 0.7); resetKnob.spin.position.z = -r.x * 0.35; if (Math.abs(r.v) > 0.002) PERF.moving = true; }
    const volA = (-135 + S.volume * 27) * D2R;
    for (const s of LR) { const st = knobState[s]; V.instant ? (st.x = volA) : spring(st, volA, dt, 220, 0.8); levelKnobs[s].spin.rotation.z = -st.x; if (Math.abs(st.v) > 0.01) PERF.moving = true; }
    for (const k of DETENTS) { const d = detents[k]; const tA = (d.on ? 40 : -40) * D2R; V.instant ? (d.x = tA) : spring(d, tA, dt, 420, 0.5); smallKnobs[k].spin.rotation.z = -d.x; if (Math.abs(d.v) > 0.01) PERF.moving = true; }
    // counter drums roll
    for (const d of drums) {
      let diff = d.target - d.a; if (diff > 5) diff -= 10; if (diff < -5) diff += 10;
      if (diff) lively = true;
      d.a = V.instant || Math.abs(diff) < 0.02 ? d.target : d.a + diff * (1 - Math.exp(-dt * 9));
      d.drum.rotation.x = ((d.a + 0.5) / 10) * Math.PI * 2;
    }
    // needles + reels
    { const now = S.needles.L * 3 + S.needles.R * 5 + S.hubs[0] + S.packs * 23; if (now !== signal) { signal = now; lively = true; } }
    // keys, knobs and the door jump to their places with "Reduce Motion" instead of travelling there, and their shadows with them
    if (V.instant) {
      let now = resetState.x * 7 + knobState.L.x * 11 + S.doorAngle * 13; KEY_ACTS.forEach((act, i) => { now += keys[act].x * (17 + i * 2); }); DETENTS.forEach((k, i) => { now += detents[k].x * (37 + i * 4); });
      if (now !== placed) { placed = now; lively = true; PERF.shadowFrames = Math.max(PERF.shadowFrames, 2); }
    }
    for (const ch of LR) { const a = S.needles[ch]; const t = clamp((a + 50) / 80, -0.03, 1.05); needles[ch].rotation.z = -(-46 + t * 92) * D2R; }
    if (S.loaded) {
      const u = cassettes[S.loaded].userData;
      u.hubs[0].rotation.z = -S.hubs[0] * D2R; u.hubs[1].rotation.z = -S.hubs[1] * D2R;
      const p = clamp(S.packs, 0, 1);
      u.packs[0].scale.set(0.95 + 1.15 * (1 - p), 1, 0.95 + 1.15 * (1 - p)); u.packs[1].scale.set(0.95 + 1.15 * p, 1, 0.95 + 1.15 * p);
    }
    // hover / keyboard focus: the part glows warm (no labels)
    for (const id of ids.keys()) {
      const want = S.hover === id || S.focus === id ? 1 : 0;
      const cur = glowLevel.get(id) || 0;
      let nxt = cur + (want - cur) * (1 - Math.exp(-dt * 14)); if (Math.abs(want - nxt) < 0.01) nxt = want;
      if (nxt !== cur) { glowLevel.set(id, nxt); lively = true; }
      if (!nxt) { if (cur) clearGlow(ids.get(id)); continue; }
      ids.get(id).traverse((o) => { if (!o.isMesh) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m.userData.glow !== false && m.emissive && (m.userData.glow || m.emissive.getHex() === 0 || m.userData.glowing)) { m.userData.glowing = true; m.emissive.copy(GLOW).multiplyScalar(nxt * (m.map ? 0.14 : 0.24)); } });
    }
    for (const t of TAPES) {
      const gl = cases[t].userData.glow.material;
      gl.opacity = (glowLevel.get(`case:${t}`) || 0) * 0.08;
    }
    // per-tape light, blending toward the current theme
    stepTheme(dt);
    // lightning, now and then
    let flash = 0;
    if (!V.instant && !V.lite) {
      if (time > nextFlash) { flashAt = time; nextFlash = time + 16 + Math.random() * 26; placeBolt(); View.on.flash && View.on.flash(); }
      const ft = time - flashAt;
      if (ft >= 0 && ft < 0.6) flash = Math.exp(-ft * 18) + 0.7 * Math.exp(-Math.pow((ft - 0.22) * 22, 2));
    }
    // meters glow with the signal
    const sig = (clamp((S.needles.L + 50) / 80, 0, 1) + clamp((S.needles.R + 50) / 80, 0, 1)) / 2;
    M.meterFace.emissiveIntensity = TH.meterK * (0.8 + sig * 0.45); M.meterGlow.intensity = 160 * TH.meterK * (0.75 + sig * 0.6);
    M.meterFace.emissive.copy(TH.meterTint);
    if (lens) { lens.uniforms.lift.value.copy(TH.lift); lens.uniforms.gain.value.copy(TH.gain); lens.uniforms.sat.value = TH.sat; lens.uniforms.time.value = weather; }
    // lamp
    const lit = S.lamp ? 1 : 0, glowed = lampOn.x; spring(lampOn, lit, dt, 60, 1);
    if (flash > 0.003 || lampOn.x !== glowed) lively = true;
    const L1 = clamp(lampOn.x, 0, 1.2);
    const LK = L1 * TH.lampK;
    lampLight.intensity = 150 * LK; lampBulb.material.emissiveIntensity = 2.6 * LK + 0.05; lampInner.emissiveIntensity = 0.62 * LK + 0.01;
    lampLight.color.copy(TH.lampColor);
    dust.uniforms.time.value = weather; dust.uniforms.k.value = (V.lite ? 0 : 1) * clamp(lampOn.x, 0, 1) * TH.lampK;
    renderer.toneMappingExposure = TH.exposure - (1 - L1) * 0.15;
    sky.intensity = TH.skyK + flash * 2.6; hemi.intensity = TH.hemiK + flash * 0.9;
    if (M.rain) { M.rain.uniforms.flash.value = flash; M.rain.uniforms.tint.value.copy(TH.winTint); M.rain.uniforms.sat.value = TH.winSat; M.rain.uniforms.gain.value = TH.winGain; M.rain.uniforms.time.value = weather; }
    ROOM.lamp.value.copy(TH.lampColor).multiplyScalar(0.95 * LK);
    ROOM.sky.value.copy(TH.winTint).multiplyScalar(0.3 * TH.winGain * (1 + flash * 2.5));
    ROOM.low.value.copy(TH.sunset).multiplyScalar(0.5 * TH.sunsetK * (1 + flash));
    ROOM.dim.value.copy(TH.hemiSky).multiplyScalar(TH.hemiK);
    placeCamera();
    camera.updateMatrixWorld();
    if (PERF.moving) { PERF.shadowFrames = 2; PERF.movedAt = now; }
    // shadows follow moving parts every frame: updating them every other frame made them flicker behind the tapes
    const reshade = PERF.shadowFrames > 0 && !PERF.backdrop;
    if (reshade) { renderer.shadowMap.needsUpdate = true; if (!PERF.moving) PERF.shadowFrames--; }
    // a resting room is drawn thirty times a second: only rain, dust and the breathing lights move, and the device stays cool.
    // Behind the display that is enough for needles and reels too; when the display covers a phone's whole screen, nothing is drawn
    const covered = PERF.covered && now > PERF.coverAt;
    const full = PERF.moving || now - PERF.movedAt < 300 || (lively && !PERF.backdrop);
    // when the weather stands still too, a new picture is only made after something has changed, and once in a while to be safe
    if (PERF.news) PERF.news--;
    const resting = calm && !lively && !reshade && !PERF.news && (V.instant || !S.playReady);
    if (PERF.live && !covered && (full || now - drawnAt > (resting ? 1000 : 30))) { drawnAt = now; draw(); PERF.drawn = (PERF.drawn || 0) + 1; }
    govern(rawDt, full && !covered);
    if (GOV.pending && !PERF.moving && now - PERF.movedAt > 1500) applyGovernor();
  }
  /* keep the frame rate up, calmly: render resolution follows the median frame time against the screen's own
     refresh rate, and only ever changes while nothing is moving (a resize reallocates every render target) */
  const GOV = { calib: [], refresh: 1 / 60, win: [], acc: 0, slow: 0, liteWins: 0, okSince: 0, lastChange: -99, raises: 0, raisedFrom: 0, drop: null, pending: 0, pendingLite: false, changes: 0 };
  function govern(rawDt, busy) {
    if (rawDt > 0.25 || rawDt <= 0) return;
    // the screen's own pace is learnt from the first frames, while the room rests; after that only busy frames count
    if (GOV.calib.length < 40) {
      GOV.calib.push(rawDt);
      if (GOV.calib.length === 40) { const c = GOV.calib.slice().sort((a, b) => a - b); GOV.refresh = clamp(c[20], 1 / 144, 1 / 24); GOV.okSince = performance.now() / 1000; }
      return;
    }
    if (!busy) return;
    GOV.win.push(rawDt); GOV.acc += rawDt;
    if (GOV.acc < 1) return;
    const w = GOV.win.sort((a, b) => a - b), med = w[w.length >> 1];
    GOV.win.length = 0; GOV.acc = 0;
    // sixty a second is plenty: a faster screen never costs the picture its sharpness
    const now = performance.now() / 1000, pace = Math.max(GOV.refresh, 1 / 60), budget = pace * 1.12;
    // if drawing fewer pixels didn't make it faster, pixels weren't the problem: the picture gets its sharpness back, and
    // this pace is the new normal
    if (GOV.drop && !GOV.pending && now - GOV.lastChange > 1) {    // judged only once the smaller size is really in use
      const d = GOV.drop; GOV.drop = null;
      if (med > d.med * 0.92) { GOV.refresh = med; GOV.slow = 0; GOV.okSince = now; GOV.pending = d.from; return; }
    }
    if (med > budget) { GOV.slow++; GOV.okSince = now; } else GOV.slow = 0;
    GOV.liteWins = med > pace * 1.6 && PERF.scale <= PERF.min + 0.01 ? GOV.liteWins + 1 : 0;
    if (GOV.liteWins >= 3 && !V.lite) { GOV.pendingLite = true; GOV.pending = -1; return; }
    if (GOV.slow >= 2 && PERF.scale > PERF.min + 0.01 && now - GOV.lastChange > 6) {
      // a raise that cost frames sets the ceiling, so it never bounces between two sizes
      if (GOV.raisedFrom && now - GOV.lastChange < 12) PERF.max = Math.max(PERF.min, GOV.raisedFrom);
      GOV.pending = Math.max(PERF.min, PERF.scale * (med > budget * 1.5 ? 0.8 : 0.9)); GOV.raisedFrom = 0; GOV.drop = { from: PERF.scale, med };
    } else if (med < pace * 1.04 && now - GOV.okSince > 8 && now - GOV.lastChange > 8 && GOV.raises < 2 && PERF.scale < PERF.max - 0.01) {
      GOV.raisedFrom = PERF.scale; GOV.raises++;
      GOV.pending = Math.min(PERF.max, PERF.scale * 1.1);
    }
  }
  function applyGovernor() {
    if (GOV.pendingLite) { GOV.pendingLite = false; GOV.pending = 0; View.setQuality(true); return; }
    const k = GOV.pending; GOV.pending = 0;
    if (Math.abs(k - PERF.scale) < 0.01) return;
    if (GOV.drop && k < PERF.scale) {
      // a frame that is quick when timed on its own isn't what slows the room: a phone in Low Power Mode is simply held to
      // thirty a second. The picture stays sharp, and that pace is the new normal
      let best = Infinity; for (let i = 0; i < 3; i++) best = Math.min(best, timeFrame());
      if (best < 14) { GOV.refresh = GOV.drop.med; GOV.drop = null; GOV.slow = 0; GOV.okSince = performance.now() / 1000; return; }
    }
    GOV.lastChange = performance.now() / 1000; GOV.changes++; GOV.slow = 0; GOV.win.length = 0; GOV.acc = 0;
    setScale(k);
  }
  /* how long one frame takes on its own, with everything on the move: asking for a pixel waits for the GPU to finish */
  const dot = new Uint8Array(4);
  function timeFrame() {
    const t = performance.now(); renderer.shadowMap.needsUpdate = true; draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot);
    return performance.now() - t;
  }
  function setScale(k) {
    PERF.scale = k;
    renderer.setPixelRatio(k);
    if (composer) composer.setPixelRatio(k);
    frame(true);
  }

  /* ---------------------------------------------------------------- getting ready
     The still picture covers the room while the GPU is handed its work piece by piece, with a pause after each piece so the
     page never stops answering. All of it runs again if the graphics connection is lost and comes back. */
  const queue = [], relay = new MessageChannel(); relay.port1.onmessage = () => queue.shift()();
  const breathe = () => new Promise((r) => { queue.push(r); relay.port2.postMessage(0); });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const sheet = document.getElementById('fonts');   // the list of fonts comes from their server and doesn't hold the page up
  const listed = new Promise((go) => { if (!sheet || sheet.media === 'all') go(); else for (const ev of ['load', 'error']) sheet.addEventListener(ev, go, { once: true }); });
  const letters = listed.then(() => { document.body.offsetWidth;   // makes the browser take the list in before it is asked for the fonts
    return Promise.all(['400 40px Michroma', '400 40px "Pinyon Script"', 'italic 500 40px Fraunces', '600 40px Jost', '500 40px Jost', '700 40px Caveat'].map((f) => document.fonts.load(f).catch(() => null))); });
  const inTime = Promise.race([letters.then(() => true), pause(2500).then(() => false)]);
  inTime.then((yes) => { if (!yes) letters.then(paintAll); });   // slow fonts: everything is printed again once they arrive
  async function paintAll() { for (const paint of paints) { renderer.initTexture(paint()); await breathe(); } }
  /* each program is made for the buffer it will draw into. One made for the wrong buffer is no use, and the right one would
     then be built in the middle of the first frame, with the page standing still */
  async function buildPrograms() {
    const make = async (into, obj, eye, world) => { renderer.setRenderTarget(into); renderer.compile(obj, eye, world); renderer.setRenderTarget(null); await breathe(); };
    const seen = new Set(), owners = []; flats.length = 0;
    scene.traverse((o) => { if (!o.visible || !o.material) return; const fresh = [].concat(o.material).filter((m) => m.visible && !seen.has(m)); if (fresh.length) { fresh.forEach((m) => seen.add(m)); owners.push(o); } });
    for (const o of owners) await make(composer.renderTarget2, o, camera, scene);
    const flat = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    // shadows are drawn with a material of three's own: this is its twin (seen from the back, with a picture map)
    if (renderer.shadowMap.enabled) { flat.material = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.BackSide, map: M.aluDark.map }); await make(composer.renderTarget1, flat, camera, scene); }
    // the output pass only settles on its options when it first draws: settle them now, the same way
    output._outputColorSpace = renderer.outputColorSpace; output._toneMapping = renderer.toneMapping; output.material.defines = { SRGB_TRANSFER: '', ACES_FILMIC_TONE_MAPPING: '' };
    if (!V.lite) flats.push([bloom.renderTargetBright, bloom.materialHighPassFilter], ...bloom.separableBlurMaterials.map((m, i) => [bloom.renderTargetsHorizontal[i], m]), [bloom.renderTargetsHorizontal[0], bloom.compositeMaterial], [composer.renderTarget2, bloom.blendMaterial]);
    flats.push([composer.renderTarget1, output.material], [null, lens.material]);
    for (const [into, m] of flats) { flat.material = m; await make(into, flat, eye); }
    const all = renderer.info.programs;
    for (let i = 0; i < 1500 && !gl.isContextLost() && !all.every((p) => p.isReady()); i++) await pause(8);
    await settled();                                        // the first question asked of a program waits for everything before it
    for (const p of [...all]) { p.getUniforms(); p.getAttributes(); await breathe(); }
  }
  /* Safari only finishes building a material the first time it is drawn. So each kind is drawn once on its own, with a pause
     after it; left to the first frame, they would all be finished in it, with the page standing still */
  const flats = [];   // the flat pictures the glow and the lens are made from: [the buffer, the material]
  async function tryOut() {
    const ALONE = 31, kinds = new Map(), mirrors = [];
    scene.traverse((o) => {
      if (o.isLight) o.layers.enable(ALONE);
      if (!o.visible || !o.material || o.layers.mask === 0) return;
      if (o === M.mirror) { mirrors.push(o); return; }      // the desk's reflection draws the whole room, so it goes last
      const kind = [].concat(o.material).filter((m) => m.visible).map((m) => [renderer.properties.get(m).currentProgram?.id, m.blending, m.transparent, m.premultipliedAlpha].join()).join('/') + Object.keys(o.geometry.attributes).join();
      if (!kinds.has(kind)) kinds.set(kind, o);
    });
    try {
      camera.layers.set(ALONE); renderer.shadowMap.needsUpdate = true;
      for (const o of [...kinds.values(), ...mirrors]) {
        const shut = [], culled = o.frustumCulled; for (let p = o.parent; p; p = p.parent) if (!p.visible) { shut.push(p); p.visible = true; }
        o.layers.enable(ALONE); o.frustumCulled = false;
        renderer.setRenderTarget(composer.renderTarget2); renderer.render(scene, camera); renderer.setRenderTarget(null);
        o.layers.disable(ALONE); o.frustumCulled = culled; for (const p of shut) p.visible = false;
        await settled();
      }
    } finally { camera.layers.set(0); scene.traverse((o) => { if (o.isLight) o.layers.disable(ALONE); }); }   // the whole room again
    const flat = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    for (const [into, m] of flats) { flat.material = m; renderer.setRenderTarget(into); renderer.render(flat, eye); renderer.setRenderTarget(null); await settled(); }
  }
  /* waits, without holding up the page, until the GPU has finished what it was given */
  async function settled() {
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    for (let i = 0; mark && i < 400 && !gl.isContextLost() && gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED; i++) await (i < 4 ? breathe() : pause(8));
    if (mark) gl.deleteSync(mark);
  }
  async function prepare() {
    await buildPrograms();
    await inTime; await paintAll();
    await Promise.race([M.dusk, pause(4000)]); renderer.initTexture(M.rain.uniforms.bg.value); await breathe();
    placeCamera(); camera.updateMatrixWorld(); await tryOut();
    PERF.shadowFrames = 4; renderer.shadowMap.needsUpdate = true;
    draw(); await settled();
  }
  /* a phone starts as sharp as it can hold: a few frames with everything on the move, timed before anyone sees them. The
     quickest try counts, because a phone is always busy with something else while a page loads */
  async function chooseSharpness() {
    const full = PERF.scale, low = Math.min(1.25, full);
    const quickest = async (scale, goal, tries) => {
      if (scale !== PERF.scale) setScale(scale);
      let best = Infinity;
      for (let i = 0; i < tries && best > goal; i++) { best = Math.min(best, timeFrame()); await breathe(); }
      return best;
    };
    const t = await quickest(full, 12, 10);
    if (t <= 12 || full === low) return;
    // too slow. Only the part of a frame that grows with the number of pixels gets quicker with fewer of them
    const least = await quickest(low, 0, 6), each = Math.max(t - least, 0.01) / (full * full - low * low), rest = least - each * low * low;
    const goal = least <= 12 ? 12 : 28;                     // sixty frames a second if any size can hold it, otherwise thirty
    PERF.max = clamp(Math.sqrt(Math.max(goal - rest, 0) / each), low, full);
    setScale(PERF.max); draw(); await settled();
  }
  let started = false, losses = 0;
  const root = document.documentElement;
  /* no picture to be had: the page shows its still and plain buttons, and the tapes change places unseen. Whatever was on
     its way arrives at once, or the tapes would wait for it for ever */
  function giveUp() {
    V.still = V.instant = true; View.ok = PERF.live = false;
    cancelAnimationFrame(raf); raf = 0; el.remove(); root.classList.remove('room-out');
    arrive();
  }
  let gone = 0;
  const lostForGood = () => { clearInterval(gone); if (View.ok) { giveUp(); if (View.on.gone) View.on.gone(); } };
  el.addEventListener('webglcontextlost', () => {
    losses++; if (!started) return;
    PERF.live = false; root.classList.add('room-out');
    // ten seconds of looking at the still is long enough to wait; time in a hidden tab doesn't count
    let left = 20; clearInterval(gone); gone = setInterval(() => { if (!document.hidden && --left <= 0) lostForGood(); }, 500);
  });
  el.addEventListener('webglcontextrestored', async () => {
    if (!started || !View.ok) return;
    clearInterval(gone);
    const n = losses;
    try { await prepare(); } catch (e) { if (n === losses) { console.error(e); lostForGood(); } return; }
    if (n !== losses || !View.ok) return;
    PERF.live = true; renderNow(); root.classList.remove('room-out');
  });
  const restored = () => new Promise((res) => { el.addEventListener('webglcontextrestored', () => res(true), { once: true }); setTimeout(() => res(false), 5000); });

  const ready = (async () => {
    let built = false;
    for (let tries = 0; tries < 3 && !started; tries++) {
      const n = losses;
      try { if (!built) { buildPost(); frame(); View.setQuality(LITE); built = true; } await prepare(); if (COARSE && !LITE) await chooseSharpness(); started = n === losses && !gl.isContextLost(); } catch (e) { if (n === losses) { console.error(e); break; } }
      if (!started && gl.isContextLost() && !(await restored())) break;
    }
    if (!started) { giveUp(); return false; }
    new IntersectionObserver((entries) => { PERF.onScreen = entries.some((en) => en.isIntersecting); }).observe(el);
    PERF.live = true;
    new ResizeObserver(() => frame()).observe(host);
    document.addEventListener('visibilitychange', () => { if (!View.ok) return; if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } });
    last = performance.now(); raf = requestAnimationFrame(loop);
    return true;
  })();
  View.ready = ready;
  View._debug = { PERF, GOV, room: ROOM, scene, camera, cam, lamp, cases, cassettes, stack, keys, CS, THREE, get lens() { return lens; }, get composer() { return composer; } };
  return View;
}

/* ------------------------------------------------------------------ shaders */
/* what a piece of metal sees of the room: the window behind the deck, the lamp's glow on the ceiling and on the wall behind
   you, and the lit desk. p: the spot on the metal, r: the way it looks, s: how blurred it sees, sideways and up */
const ROOM_GLSL = /* glsl */`
uniform float room_k; uniform float room_own; uniform vec3 room_lamp; uniform vec3 room_sky; uniform vec3 room_low; uniform vec3 room_dim; uniform vec2 room_glow;
float roomPane(float x, float a, float b, float s){ return smoothstep(a - s, a + s, x) * (1. - smoothstep(b - s, b + s, x)); }
float roomPool(vec2 d, float size, vec2 s){ vec2 w = size * size + s * s; return size * size / sqrt(w.x * w.y) * exp(-dot(d * d, 1. / w)); }
vec3 roomSeen(vec3 p, vec3 r, vec2 s){
  vec3 away = max(abs(r), .03), c = room_dim * (.55 + .45 * r.y); vec3 h; float t;
  t = (p.z + 80.) / away.z; h = p + r * t; vec2 w = s * t + 1.;
  c = mix(c, mix(room_low, room_sky, smoothstep(20. - w.y, 70. + w.y, h.y)), smoothstep(.0, .2, -r.z) * roomPane(h.x, -14., 190., w.x) * roomPane(h.y, 20., 92., w.y));
  t = (175. - p.y) / away.y; h = p + r * t;
  c += room_lamp * smoothstep(.0, .25, r.y) * roomPool(h.xz - vec2(room_glow.x, 150.), 80., s * t);
  t = (200. - p.z) / away.z; h = p + r * t;
  c += room_lamp * .5 * smoothstep(.0, .25, r.z) * roomPool(h.xy - vec2(room_glow.x, room_glow.y), 80., s * t);
  t = p.y / away.y; h = p + r * t;
  c += room_lamp * vec3(.5, .3, .18) * smoothstep(.0, .25, -r.y) * roomPool(h.xz - vec2(-4., 30.), 26., s * t);
  return c;
}
`;
const ROOM_SEEN = /* glsl */`
{
  float smear = material.roughness * material.roughness * 1.8, grain = 0.;
  #ifdef USE_ANISOTROPY
    grain = material.anisotropy;                            // brushed metal smears what it shows across its fine lines
  #endif
  vec3 spot = cameraPosition - (vec4(vViewPosition, 0.) * viewMatrix).xyz;
  radiance += room_k * room_own * roomSeen(spot, inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix), smear * vec2(1. - .5 * grain, 1. + 1.5 * grain));
}
`;

const RAIN_FRAG = /* glsl */`
precision highp float;
uniform sampler2D bg; uniform float time; uniform vec2 shift; uniform float gain; uniform vec3 tint; uniform float sat; uniform float flash; uniform vec2 bolt;
varying vec2 vUv;
#define S(a,b,t) smoothstep(a,b,t)
vec3 N13(float p){ vec3 p3 = fract(vec3(p) * vec3(.1031,.11369,.13787)); p3 += dot(p3, p3.yzx + 19.19); return fract(vec3((p3.x + p3.y)*p3.z, (p3.x+p3.z)*p3.y, (p3.y+p3.z)*p3.x)); }
float N(float t){ return fract(sin(t*12345.564)*7658.76); }
float Saw(float b, float t){ return S(0., b, t)*S(1., b, t); }
vec2 DropLayer(vec2 uv, float t){
  vec2 UV = uv;
  uv.y += t*0.75;
  vec2 a = vec2(6., 1.);
  vec2 grid = a*2.;
  vec2 id = floor(uv*grid);
  float colShift = N(id.x);
  uv.y += colShift;
  id = floor(uv*grid);
  vec3 n = N13(id.x*35.2+id.y*2376.1);
  vec2 st = fract(uv*grid)-vec2(.5, 0.);
  float x = n.x-.5;
  float y = UV.y*20.;
  float wiggle = sin(y+sin(y));
  x += wiggle*(.5-abs(x))*(n.z-.5);
  x *= .5;                                                  // keep each drop inside its cell, or its side is sliced off straight
  float ti = fract(t+n.z);
  y = (Saw(.85, ti)-.5)*.9+.5;
  vec2 p = vec2(x, y);
  float d = length((st-p)*a.yx);
  float mainDrop = S(.4, .0, d);
  float r = sqrt(S(1., y, st.y));
  float cd = abs(st.x-x);
  float trail = S(.23*r, .15*r*r, cd);
  float trailFront = S(-.02, .02, st.y-y);
  trail *= trailFront*r*r;
  y = UV.y;
  y = fract(y*10.)+(st.y-.5);
  float dd = length(st-vec2(x, y));
  float droplets = S(.3, 0., dd);
  float m = mainDrop+droplets*r*trailFront;
  return vec2(m, trail);
}
float StaticDrops(vec2 uv, float t){
  uv *= 22.; uv.x += N(floor(uv.y)) * 9.;
  vec2 id = floor(uv);
  uv = fract(uv)-.5;
  vec3 n = N13(id.x*107.45+id.y*3543.654);
  vec2 p = (n.xy-.5)*.58;
  float d = length(uv-p);
  float fade = Saw(.025, fract(t+n.z));
  return S(.3, 0., d)*fract(n.z*10.)*fade;
}
vec2 Drops(vec2 uv, float t){
  float s = StaticDrops(uv, t);
  vec2 m1 = DropLayer(uv, t);
  vec2 m2 = DropLayer(uv*1.85, t);
  float c = s+m1.x+m2.x;
  c = S(.3, 1., c);
  return vec2(c, max(m1.y, m2.y));
}
void main(){
  vec2 uv = (vUv - .5) * vec2(2.75, 1.) * 1.05;
  float T = time * .18;
  vec2 c = Drops(uv, T);
  // smooth normals from two more samples (screen-space derivatives would outline every drop in 2x2 blocks)
  vec2 e = vec2(.0016, 0.);
  vec2 n = vec2(Drops(uv + e, T).x - c.x, Drops(uv + e.yx, T).x - c.x) * .55;
  vec2 buv = vec2(.18 + vUv.x * .64, min(.99, vUv.y / .56)) + shift;
  float focus = mix(3.3 - c.y * 1.8, 1.2, S(.1, .2, c.x));
  vec3 col = textureLod(bg, buv + n, focus).rgb;
  // rain falling outside, out of focus: soft slanted threads, each with its own place, length, speed and strength
  float sx = vUv.x * 46. + vUv.y * 5.; vec3 h = N13(floor(sx) * 7.31 + 3.);
  float along = fract(vUv.y * (1.3 + h.y) + time * (1.5 + h.z) + h.x * 9.);
  float streak = S(.1, .0, abs(fract(sx) - .2 - .6 * h.x)) * S(.55, .8, along) * S(1., .86, along) * h.y;
  col += streak * .016;
  float lum = dot(col, vec3(.2126, .7152, .0722));
  col = mix(vec3(lum), col, sat) * tint * gain;
  // lightning lights the clouds from inside, most of all around one place, so their shapes stay
  vec2 away = (vUv - bolt) * vec2(2.75, 1.);
  float glow = exp(-dot(away, away) * 14.);
  col = col * (1. + flash * (1.1 + 4.5 * glow)) + vec3(.55, .68, 1.) * flash * lum * (.25 + 2.4 * glow);
  gl_FragColor = vec4(col, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const LENS_FRAG = /* glsl */`
uniform sampler2D tDiffuse; uniform sampler2D tDepth; uniform vec2 res; uniform float time;
uniform float near; uniform float far; uniform float sat; uniform float ca; uniform float lofi;
uniform vec3 lift; uniform vec3 gain;
varying vec2 vUv;
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
float viewDist(vec2 uv){ float d = texture2D(tDepth, uv).x; return (near * far) / (far - d * (far - near)); }
vec3 sampleCA(vec2 uv, float amt){
  vec2 o = (uv - .5) * amt / vec2(textureSize(tDiffuse, 0));
  return vec3(texture2D(tDiffuse, uv + o).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - o).b);
}
float bayer4(vec2 p){
  p = mod(p, 4.);
  int i = int(p.x) + int(p.y) * 4;
  float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
  return m[i] / 16. - .5;
}
void main(){
  vec2 grid = vec2(floor(res.x / res.y * 300.), 300.);
  vec2 uv = lofi > .5 ? (floor(vUv * grid) + .5) / grid : vUv;
  float edge = length(vUv - .5) * 2.;
  // a whisper of lateral colour toward the corners only
  vec3 col = sampleCA(uv, ca * edge * edge * 2.2 * (1. - lofi));
  // grade (display space): lift the shadows, tint the highlights, set saturation
  col = col * gain + lift * (1. - col);
  float l = dot(col, vec3(.2126, .7152, .0722));
  col = mix(vec3(l), col, sat);
  if (lofi > .5) {
    // a low-resolution, outlined, banded look: depth edges, distance haze, few tones with ordered dither
    vec2 px = 1. / grid;
    float dc = viewDist(uv);
    float dx = abs(viewDist(uv + vec2(px.x, 0.)) - dc) + abs(viewDist(uv - vec2(px.x, 0.)) - dc);
    float dy = abs(viewDist(uv + vec2(0., px.y)) - dc) + abs(viewDist(uv - vec2(0., px.y)) - dc);
    float ed = smoothstep(.04, .16, (dx + dy) / max(dc, 1.));
    col *= 1. - ed * .8;
    col = mix(col, vec3(.045, .05, .055), smoothstep(70., 170., dc) * .55);
    col = pow(max(col, 0.), vec3(1.15)) * 1.12;
    float levels = 6.;
    col = floor(col * levels + .5 + bayer4(floor(uv * grid)) * .9) / levels;
  }
  float v = smoothstep(1.25, .3, length((vUv - .5) * vec2(1.1, 1.)));
  col *= mix(lofi > .5 ? .3 : .62, 1., v);
  col += (hash(vUv * res + fract(time) * 100.) - .5) * (lofi > .5 ? .05 : .014);
  gl_FragColor = vec4(col, 1.);
}`;

const DESK_MIRROR = {
  name: 'DeskMirror',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
  vertexShader: /* glsl */`
uniform mat4 textureMatrix;
varying vec4 vUv;
varying vec3 vWorld;
void main(){
  vUv = textureMatrix * vec4(position, 1.);
  vec4 w = modelMatrix * vec4(position, 1.);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
  fragmentShader: /* glsl */`
uniform vec3 color; uniform sampler2D tDiffuse;
varying vec4 vUv;
varying vec3 vWorld;
void main(){
  vec2 uv = vUv.xy / vUv.w;
  vec3 acc = vec3(0.); float tot = 0.;
  for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) {
    vec2 o = vec2(float(i), float(j)) * vec2(.0024, .0034);
    float w = 1. - length(vec2(float(i), float(j))) / 3.2;
    acc += min(textureLod(tDiffuse, uv + o, 1.6).rgb, vec3(2.5)) * w; tot += w;   // blurred and capped: one white-hot pixel would show as a grid of dots
  }
  vec3 c = acc / tot;
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = .06 + .34 * pow(1. - clamp(V.y, 0., 1.), 4.);
  gl_FragColor = vec4(c * vec3(1., .8, .64), fres);
}`,
};

const DUST_VERT = /* glsl */`
uniform float time; attribute float seed; varying float vA;
void main(){
  vec3 p = position; float t = time * .14 + seed * 40.;
  p += vec3(sin(t * 1.3 + seed * 6.) * 1.3, sin(t * .7 + seed * 9.) * 1.8, cos(t * 1.1 + seed * 5.) * 1.3);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (.8 + seed * 1.5) * (240. / -mv.z);
  vA = (.3 + .7 * fract(seed * 7.31)) * (.6 + .4 * sin(time * (.6 + seed) + seed * 20.));
}`;
const DUST_FRAG = /* glsl */`
uniform float k; uniform vec3 color; varying float vA;
void main(){
  float d = length(gl_PointCoord - .5);
  float a = smoothstep(.5, .0, d) * vA * k;
  gl_FragColor = vec4(color * a * .6, a);
}`;

let view = null;
try { view = createView(); } catch (e) { console.error(e); view = null; document.querySelectorAll('.deck-canvas').forEach((c) => c.remove()); }
window.STATION_VIEW = view;
window.dispatchEvent(new Event('station-view'));
