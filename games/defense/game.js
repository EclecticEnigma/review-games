// Crystal Keep: 3D tower defense. Earn gold by answering questions, build towers, stop 10 waves of UFOs reaching the crystal.
import { THREE, createWorld, model, fit, createParticles, damp, clamp, rand, pick, lerp, shake, shakeUpdate, el } from '../../shared/engine.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createQuiz, showIntro, showResults, hud, toast, byLevel } from '../../shared/quiz.js';
import { sfx } from '../../shared/audio.js';

// ---------- Tunables ----------
const TILE = 2, G = 12, WAVES_N = 10;
let CRYSTAL_HP = 20;              // this, the cooldown and the start gold are set by applyLevel() after the start card
const GROUND = 0.4;               // top surface of a grass tile
const FWD = 0;                    // yaw offset if weapon models face another way than +Z
let ASK_COOLDOWN = 12;            // seconds between "answer for gold" presses
const q = new URLSearchParams(location.search);

const world = createWorld({ sky: [0x2e2a7a, 0xffb08a], fog: [0xffb08a, 70, 230], shadowSize: 30, exposure: 1.0, fov: 48, bloom: { strength: 0.5, radius: 0.6, threshold: 0.95 } });
const { scene, camera } = world;
const fx = createParticles(world, world.low ? 1200 : 3000);
const quiz = createQuiz(world);
const $ = id => document.getElementById(id);

// ---------- State ----------
const S = { gold: 0, hp: CRYSTAL_HP, wave: 0, kills: 0, speed: 1, freeUpgrades: 0 };
let waveActive = false, over = false, asking = false, askCd = 0, intro = true, started = false;
let bonusPending = false, spawnQueue = [], spawnT = 0, spawnI = 0, waveClearedHandled = true;

// ---------- Map ----------
const cellPos = (c, r, y = 0, out = new THREE.Vector3()) => out.set((c - (G - 1) / 2) * TILE, y, (r - (G - 1) / 2) * TILE);
const toCell = (x, z) => [Math.floor(x / TILE + G / 2), Math.floor(z / TILE + G / 2)];
const key = (c, r) => c + ',' + r;
const WP = [[0, 1], [10, 1], [10, 4], [1, 4], [1, 7], [10, 7], [10, 10], [3, 10]];
const pathCells = new Set();
for (let i = 0; i < WP.length - 1; i++) {
  const [a, b] = [WP[i], WP[i + 1]], dc = Math.sign(b[0] - a[0]), dr = Math.sign(b[1] - a[1]);
  for (let c = a[0], r = a[1]; ; c += dc, r += dr) { pathCells.add(key(c, r)); if (c === b[0] && r === b[1]) break; }
}
const pathPts = WP.map(([c, r]) => cellPos(c, r));
const segLen = [], cum = [0];
for (let i = 0; i < pathPts.length - 1; i++) { segLen.push(pathPts[i].distanceTo(pathPts[i + 1])); cum.push(cum[i] + segLen[i]); }
const PATH_LEN = cum[cum.length - 1];
function posAt(d, out) {
  d = clamp(d, 0, PATH_LEN);
  let i = 0; while (i < segLen.length - 1 && d > cum[i + 1]) i++;
  return out.copy(pathPts[i]).lerp(pathPts[i + 1], (d - cum[i]) / segLen[i]);
}
const DECO = { '0,0': 'tree', '3,0': 'rock', '7,0': 'tree', '11,2': 'tree', '11,5': 'rock', '0,6': 'tree', '11,8': 'tree', '0,11': 'tree', '6,11': 'rock', '11,11': 'tree', '5,3': 'rock', '7,9': 'rock', '4,6': 'tree', '8,5': 'tree', '2,9': 'rock' };
const sites = new Map();          // 'c,r' -> { c, r, tower }

// ---------- Models ----------
const P = {};
async function load(kit, names) { await Promise.all(names.map(async n => { P[n] = await model(kit, n); })); }
const tintCache = {};
function tinted(name, color, mix = 0.55) {
  const k = name + color;
  if (!tintCache[k]) {
    const o = P[name].clone(), c = new THREE.Color(color);
    o.traverse(m => { if (m.isMesh) { m.material = m.material.clone(); m.material.color.lerp(c, mix); } });
    tintCache[k] = o;
  }
  return tintCache[k].clone();
}
const place = (name, scale, x = 0, y = 0, z = 0) => { const o = P[name].clone(); o.scale.setScalar(scale); o.position.set(x, y, z); return o; };

// ---------- Tower / enemy data ----------
const TOWERS = {
  cannon: { name: 'Pulse Turret', icon: '', cost: 50, color: 0xffd34d, desc: 'Fast, steady fire', range: 5.2, dmg: 9, rate: 0.42, speed: 28, target: 'first', stack: ['tower-round-base', 'tower-round-bottom-a', 'tower-round-middle-a', 'tower-round-top-a'] },
  catapult: { name: 'Boulder Lobber', icon: '', cost: 90, color: 0xff8a3d, desc: 'Slow, big splash', range: 6.6, dmg: 34, rate: 1.9, splash: 2.5, speed: 11, target: 'first', stack: ['tower-square-bottom-a', 'tower-square-middle-a', 'tower-square-middle-b', 'tower-square-top-a'] },
  frost: { name: 'Frost Spire', icon: '', cost: 70, color: 0x66e0ff, desc: 'Slows nearby UFOs', range: 5.0, dmg: 4, rate: 0.75, slow: 0.55, slowDur: 2.6, slowR: 1.9, speed: 20, target: 'first', stack: ['tower-round-base', 'tower-round-bottom-c', 'tower-round-middle-c', 'tower-round-top-c'] },
  ballista: { name: 'Bolt Ballista', icon: '', cost: 120, color: 0xc77dff, desc: 'Long range sniper', range: 9.5, dmg: 75, rate: 2.0, speed: 46, target: 'strong', stack: ['tower-square-bottom-b', 'tower-square-middle-b', 'tower-square-middle-c', 'tower-square-top-b'] },
};
const TKEYS = Object.keys(TOWERS);
const PH = { 'tower-round-base': 0.21, 'tower-round-bottom-a': 0.6, 'tower-round-bottom-c': 0.6, 'tower-round-middle-a': 0.6, 'tower-round-middle-c': 0.6, 'tower-round-top-a': 0.5, 'tower-round-top-c': 0.53,
  'tower-square-bottom-a': 0.5, 'tower-square-bottom-b': 0.5, 'tower-square-middle-a': 0.5, 'tower-square-middle-b': 0.5, 'tower-square-middle-c': 0.5, 'tower-square-top-a': 0.5, 'tower-square-top-b': 0.5 };
const WEAPON = { cannon: ['weapon-turret', 0, 1.4], catapult: ['weapon-catapult', 0.1, 1.2], frost: ['tower-round-crystals', 0.37, 1.0], ballista: ['weapon-ballista', 0.09, 1.3] };
const tstats = t => {
  const d = TOWERS[t.type], l = t.lv - 1;
  return { dmg: d.dmg * (1 + 0.6 * l), range: d.range * (1 + 0.08 * l), rate: d.rate / (1 + 0.22 * l), splash: d.splash ? d.splash * (1 + 0.1 * l) : 0, slow: d.slow ? d.slow - 0.1 * l : 1 };
};
const upCost = t => Math.round(TOWERS[t.type].cost * (t.lv === 1 ? 0.7 : 1.1));
const sellVal = t => Math.floor(t.invest * 0.7);

const ENEMY = {
  grunt: { name: 'Saucers', m: 'enemy-ufo-a', icon: '', s: 1.15, hp: 60, speed: 2.0, gold: 5, dmg: 1, tint: null },
  scout: { name: 'Scouts', m: 'enemy-ufo-c', icon: '', s: 0.95, hp: 32, speed: 3.5, gold: 4, dmg: 1, tint: 0xffe08a },
  tank: { name: 'Heavies', m: 'enemy-ufo-b', icon: '', s: 1.6, hp: 240, speed: 1.25, gold: 14, dmg: 3, tint: 0x8fb0ff },
  swarm: { name: 'Swarmers', m: 'enemy-ufo-d', icon: '', s: 0.7, hp: 16, speed: 2.7, gold: 2, dmg: 1, tint: 0xff9be0 },
  boss: { name: 'Mothership', m: 'enemy-ufo-b-weapon', icon: '', s: 2.9, hp: 1800, speed: 0.95, gold: 120, dmg: 10, tint: 0xff5a5a },
  medic: { name: 'Medics', m: 'enemy-ufo-a', icon: '', s: 1.25, hp: 90, speed: 1.4, gold: 12, dmg: 1, tint: 0x22d877, mix: 0.95 }, // Hard only
};
const HEAL = { range: 3 * TILE, rate: 0.06, boss: 0.01 }; // share of full health per second; the Mothership heals slower
// [type, count, gap seconds]; groups play one after another
const WAVES = [
  [['grunt', 6, 1.4]],
  [['grunt', 8, 1.2], ['scout', 4, 1]],
  [['swarm', 14, 0.45], ['grunt', 6, 1]],
  [['scout', 10, 0.7], ['tank', 2, 3]],
  [['grunt', 10, 0.9], ['swarm', 20, 0.35], ['tank', 3, 2.5]],
  [['scout', 14, 0.5], ['tank', 5, 2]],
  [['swarm', 30, 0.3], ['tank', 4, 2], ['grunt', 10, 0.8]],
  [['tank', 8, 1.6], ['scout', 16, 0.5]],
  [['grunt', 20, 0.6], ['tank', 8, 1.4], ['swarm', 30, 0.25]],
  [['grunt', 10, 0.7], ['tank', 6, 1.5], ['boss', 1, 1], ['swarm', 25, 0.3]],
];
/** Easy / Medium / Hard: one table of values, applied once after the start card. */
function applyLevel() {
  CRYSTAL_HP = S.hp = byLevel(30, 20, 12);
  ASK_COOLDOWN = byLevel(8, 12, 15);
  S.gold = +(q.get('gold') || byLevel(220, 160, 130));
  const k = byLevel(0.85, 1, 1.12); for (const T of Object.values(ENEMY)) T.speed *= k;
  if (byLevel(false, false, true)) { // a Medic flies in the middle of the group it heals
    WAVES[5] = [['scout', 14, 0.5], ['tank', 2, 2], ['medic', 1, 1.4], ['tank', 3, 2]];
    WAVES[7] = [['tank', 3, 1.6], ['medic', 1, 1.2], ['tank', 5, 1.6], ['scout', 16, 0.5]];
    WAVES[8] = [['grunt', 20, 0.6], ['tank', 3, 1.4], ['medic', 1, 1.2], ['tank', 5, 1.4], ['swarm', 15, 0.25], ['medic', 1, 1], ['swarm', 15, 0.25]];
    WAVES[9] = [['grunt', 10, 0.7], ['tank', 3, 1.5], ['medic', 1, 1.2], ['tank', 3, 1.5], ['boss', 1, 1], ['medic', 1, 1], ['swarm', 25, 0.3]];
  }
}
const waveSummary = w => { const m = {}; for (const [t, n] of WAVES[w]) m[t] = (m[t] || 0) + n; return Object.entries(m).map(([t, n]) => `${ENEMY[t].name || t} x${n}`).join(' '); };

// ---------- Scenery ----------
const ground = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), new THREE.MeshStandardMaterial({ color: 0x3f7d3c, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.03; ground.receiveShadow = true; scene.add(ground);
{
  const mat = new THREE.MeshStandardMaterial({ color: 0x6a5aa8, flatShading: true, roughness: 1 }), snow = new THREE.MeshStandardMaterial({ color: 0xfff1f5, flatShading: true });
  for (let i = 0; i < 22; i++) {
    const a = i / 22 * Math.PI * 2 + rand(-0.1, 0.1), r = rand(190, 260), h = rand(50, 120), rad = rand(40, 80);
    const m = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 6), mat); m.position.set(Math.cos(a) * r, h / 2 - 3, Math.sin(a) * r); m.rotation.y = rand(0, 3);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.3, h * 0.3, 6), snow); cap.position.y = h * 0.35; m.add(cap); scene.add(m);
  }
}
// floating islands/crystals in the sky for atmosphere
const floaters = [];

// ---------- Build the world ----------
let crystalGroup, shield, portalRing, spawnPos, crystalPos;
/** Merge still models into one mesh per material: far fewer draw calls. (Same idea as bake() in party/boards.js.) */
function bake(group) {
  group.updateMatrixWorld(true);
  const buckets = new Map();
  group.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld), key = o.material.uuid + Object.keys(g.attributes).sort() + !!g.index;
    if (!buckets.has(key)) buckets.set(key, { m: o.material, gs: [] });
    buckets.get(key).gs.push(g);
  });
  for (const { m, gs } of buckets.values()) { const mesh = new THREE.Mesh(mergeGeometries(gs), m); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); }
}
async function buildWorld() {
  await load('tower-defense-kit', ['tile', 'tile-dirt', 'tile-tree', 'tile-rock', 'tile-crystal', 'spawn-round', 'selection-a', 'selection-b', 'detail-crystal-large', 'detail-crystal',
    'enemy-ufo-a', 'enemy-ufo-b', 'enemy-ufo-c', 'enemy-ufo-d', 'enemy-ufo-b-weapon', 'weapon-turret', 'weapon-catapult', 'weapon-ballista', 'tower-round-crystals',
    'weapon-ammo-bullet', 'weapon-ammo-boulder', 'weapon-ammo-arrow', ...new Set(TKEYS.flatMap(k => TOWERS[k].stack))]);
  const NAT = ['tree_default', 'tree_oak', 'tree_pineTallA_detailed', 'tree_pineRoundC', 'tree_detailed', 'tree_fat', 'rock_largeA', 'rock_largeC', 'plant_bushLarge'];
  await load('nature-kit', NAT);

  const still = new THREE.Group(); // everything that never moves, merged below
  for (let r = 0; r < G; r++) for (let c = 0; c < G; c++) {
    const k = key(c, r), p = cellPos(c, r), isPath = pathCells.has(k), last = c === WP[WP.length - 1][0] && r === WP[WP.length - 1][1];
    let name = isPath ? 'tile-dirt' : DECO[k] === 'tree' ? 'tile-tree' : DECO[k] === 'rock' ? 'tile-rock' : 'tile';
    if (last) name = 'tile-crystal';
    const t = place(name, TILE); t.position.copy(p);
    if (DECO[k]) t.rotation.y = Math.floor(rand(0, 4)) * Math.PI / 2;
    still.add(t);
    if (!isPath && !DECO[k]) sites.set(k, { c, r, tower: null });
  }
  // outer ring of scenery
  const protos = NAT.map(n => P[n]);
  let n = 0; const want = world.low ? 45 : 110;
  while (n < want) {
    const x = rand(-60, 60), z = rand(-55, 65);
    if (Math.abs(x) < 15.5 && Math.abs(z) < 15.5) continue;
    const i = Math.floor(rand(0, NAT.length)), rock = NAT[i].startsWith('rock') || NAT[i].startsWith('plant');
    const o = fit(protos[i].clone(), rock ? rand(1.5, 3.5) : rand(4, 9)); o.position.set(x, 0, z); o.rotation.y = rand(0, 6.28); still.add(o); n++;
  }
  bake(still);
  // spawn portal
  spawnPos = cellPos(WP[0][0], WP[0][1], GROUND - 0.2);
  const sp = place('spawn-round', TILE, spawnPos.x, 0.2, spawnPos.z); scene.add(sp);
  portalRing = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.13, 12, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.4, 2.2), toneMapped: false }));
  portalRing.position.set(spawnPos.x - 0.6, 1.4, spawnPos.z); portalRing.rotation.y = Math.PI / 2; scene.add(portalRing);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.92, 32), new THREE.MeshBasicMaterial({ color: 0x5a1c9c, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
  portalRing.add(disc);
  // crystal
  crystalPos = cellPos(WP[WP.length - 1][0], WP[WP.length - 1][1]);
  crystalGroup = new THREE.Group(); crystalGroup.position.copy(crystalPos);
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.55), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.7, 2.2), toneMapped: false }));
  gem.scale.y = 1.5; gem.position.y = 3.0; crystalGroup.add(gem); crystalGroup.userData.gem = gem;
  shield = new THREE.Mesh(new THREE.SphereGeometry(1.8, 24, 16), new THREE.MeshBasicMaterial({ color: 0x66ddff, transparent: true, opacity: 0.1, depthWrite: false }));
  shield.position.y = 1.4; crystalGroup.add(shield);
  scene.add(crystalGroup);
  // cosmetic crystals around the keep
  for (const [dx, dz, s] of [[-1.5, -1.3, 1.1], [1.6, 1.4, 0.9], [-1.6, 1.5, 0.8]]) {
    const o = place('detail-crystal-large', TILE * s, crystalPos.x + dx, GROUND, crystalPos.z + dz); scene.add(o);
  }
}

// ---------- Camera (orbit / pan / zoom) ----------
const cam = { tx: 0, tz: 0, yaw: 0.0, pitch: 0.95, dist: 30, X: 0, Z: 0, Yaw: 0, Pitch: 0.95, Dist: 34 };
const camTarget = new THREE.Vector3();
/** Start distance: 30, or farther on a tall phone screen so the whole board shows. */
const fitDist = () => Math.max(30, 8 + 13 / (Math.tan(camera.fov * Math.PI / 360) * camera.aspect));
function updateCamera(dt) {
  cam.pitch = clamp(cam.pitch, 0.4, 1.4); cam.dist = clamp(cam.dist, 11, Math.max(46, fitDist()));
  cam.tx = clamp(cam.tx, -13, 13); cam.tz = clamp(cam.tz, -13, 13);
  const r = 1 - Math.exp(-9 * dt);
  cam.X += (cam.tx - cam.X) * r; cam.Z += (cam.tz - cam.Z) * r; cam.Yaw += (cam.yaw - cam.Yaw) * r; cam.Pitch += (cam.pitch - cam.Pitch) * r; cam.Dist += (cam.dist - cam.Dist) * r;
  const cp = Math.cos(cam.Pitch);
  camera.position.set(cam.X + Math.sin(cam.Yaw) * cp * cam.Dist, Math.sin(cam.Pitch) * cam.Dist, cam.Z + Math.cos(cam.Yaw) * cp * cam.Dist);
  camTarget.set(cam.X, 0, cam.Z); camera.lookAt(camTarget);
}
function pan(dx, dz) { cam.tx += Math.cos(cam.yaw) * dx - Math.sin(cam.yaw) * dz; cam.tz += -Math.sin(cam.yaw) * dx - Math.cos(cam.yaw) * dz; }
const keys = new Set();
addEventListener('keydown', e => {
  keys.add(e.code);
  if (asking || over || intro) return;
  if (e.code === 'KeyQ') askForGold(false);
  else if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); startWave(); }
  else if (e.code === 'KeyX') toggleSpeed();
  else if (e.code === 'Escape') select(null);
  else if (/^Digit[1-4]$/.test(e.code) && sel && sel.kind === 'cell') build(TKEYS[+e.code[5] - 1]);
  else if (e.code === 'KeyU' && sel && sel.kind === 'tower') upgrade(sel.tower);
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

const cv = world.renderer.domElement, ptrs = new Map();
let multi = false;
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { e.preventDefault(); cam.dist *= Math.exp(e.deltaY * 0.0012); }, { passive: false });
cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, btn: e.button, drag: false }); if (ptrs.size > 1) multi = true; });
cv.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId);
  if (!p) { hover(e.clientX, e.clientY, e.pointerType); return; }
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  if (ptrs.size === 1) {
    if (!p.drag && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 7) p.drag = true;
    if (p.drag) {
      if (p.btn === 2 || p.btn === 1 || e.shiftKey) { const k = cam.dist * 0.0017; pan(-dx * k, -dy * k); }
      else { cam.yaw -= dx * 0.006; cam.pitch += dy * 0.005; }
    }
  } else if (ptrs.size === 2) {
    const o = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1];
    const d0 = Math.hypot(p.x - o.x, p.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
    if (d0 > 0) cam.dist *= d0 / d1;
    const k = cam.dist * 0.0009; pan(-dx * k, -dy * k);
    p.drag = true;
  }
  p.x = e.clientX; p.y = e.clientY;
});
const endPtr = e => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  ptrs.delete(e.pointerId);
  if (!ptrs.size) { if (!p.drag && !multi && e.type === 'pointerup' && p.btn === 0) clickAt(e.clientX, e.clientY); multi = false; }
};
cv.addEventListener('pointerup', endPtr); cv.addEventListener('pointercancel', endPtr);

// ---------- Picking / selection ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -GROUND), hit = new THREE.Vector3();
function cellAt(x, y) {
  ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera);
  if (!ray.ray.intersectPlane(plane, hit)) return null;
  const [c, r] = toCell(hit.x, hit.z);
  return c >= 0 && r >= 0 && c < G && r < G ? [c, r] : null;
}
// created after models load (see buildWorld call)
let hoverMark = new THREE.Object3D(), selMark = new THREE.Object3D();
const rangeRing = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 64), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
rangeRing.rotation.x = -Math.PI / 2; rangeRing.visible = false; scene.add(rangeRing);
const rangeFill = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }));
rangeFill.rotation.x = -Math.PI / 2; rangeFill.visible = false; scene.add(rangeFill);
function showRange(pos, r, color) {
  rangeRing.position.set(pos.x, GROUND + 0.06, pos.z); rangeRing.scale.setScalar(r); rangeRing.material.color.set(color); rangeRing.visible = true;
  rangeFill.position.set(pos.x, GROUND + 0.05, pos.z); rangeFill.scale.setScalar(r); rangeFill.material.color.set(color); rangeFill.visible = true;
}
const hideRange = () => { rangeRing.visible = rangeFill.visible = false; };

let sel = null;   // { kind:'cell', site } | { kind:'tower', tower }
function select(s) {
  sel = s; panelKey = '';
  if (!s) { selMark.visible = false; hideRange(); hint(); return; }
  sfx('click');
  const site = s.kind === 'cell' ? s.site : s.tower.site;
  cellPos(site.c, site.r, GROUND + 0.02, selMark.position); selMark.visible = true;
  if (s.kind === 'tower') showRange(selMark.position, tstats(s.tower).range, TOWERS[s.tower.type].color); else hideRange();
}
function clickAt(x, y) {
  if (over || intro) return;
  const c = cellAt(x, y);
  if (!c) { select(null); return; }
  const site = sites.get(key(c[0], c[1]));
  if (!site) { select(null); if (pathCells.has(key(c[0], c[1]))) hint('Towers go on the green tiles beside the path.'); return; }
  select(site.tower ? { kind: 'tower', tower: site.tower } : { kind: 'cell', site });
}
function hover(x, y, type) {
  if (type !== 'mouse' || over || intro) { hoverMark.visible = false; return; }
  const c = cellAt(x, y), site = c && sites.get(key(c[0], c[1]));
  if (site) { cellPos(site.c, site.r, GROUND + 0.02, hoverMark.position); hoverMark.visible = true; } else hoverMark.visible = false;
}

// ---------- Panel UI ----------
const panel = $('panel');
let panelKey = '';
function refreshPanel() {
  const k = sel ? (sel.kind === 'cell' ? 'c' + sel.site.c + sel.site.r : 't' + sel.tower.lv + sel.tower.type + sel.tower.site.c + sel.tower.site.r) + '|' + (sel.kind === 'cell' ? TKEYS.map(t => S.gold >= TOWERS[t].cost).join('') : S.gold >= upCost(sel.tower)) + S.freeUpgrades : '';
  if (k === panelKey) return; panelKey = k;
  if (!sel) { panel.className = ''; panel.innerHTML = ''; return; }
  if (sel.kind === 'cell') {
    panel.innerHTML = TKEYS.map((t, i) => { const d = TOWERS[t], ok = S.gold >= d.cost;
      return `<div class="card ${ok ? '' : 'off'}" data-build="${t}" style="--k:#${d.color.toString(16).padStart(6, '0')}"><div class="nm">${d.name}</div><div class="ds">${d.desc}</div><div class="co">${d.cost} gold <span style="opacity:.5;font-size:12px">[${i + 1}]</span></div></div>`; }).join('');
  } else {
    const t = sel.tower, d = TOWERS[t.type], s = tstats(t), maxed = t.lv >= 3, free = S.freeUpgrades > 0, uc = upCost(t), ok = free || S.gold >= uc;
    panel.innerHTML = `<div class="card info"><h4>${d.name} · Lv ${t.lv}${maxed ? ' (MAX)' : ''}</h4><p>Damage ${Math.round(s.dmg)}${s.splash ? ' (splash)' : ''} · ${(1 / s.rate).toFixed(1)} shots/s</p><p>Range ${(s.range / TILE).toFixed(1)} tiles${d.slow ? ` · slows to ${Math.round(s.slow * 100)}%` : ''}</p></div>
      ${maxed ? '' : `<div class="card act ${ok ? '' : 'off'}" data-act="up"><div class="nm">Upgrade</div><div class="co">${free ? 'FREE' : uc + ' gold'} <span style="opacity:.5;font-size:12px">[U]</span></div></div>`}
      <div class="card" data-act="sell"><div class="nm">Sell</div><div class="co">+${sellVal(t)}</div></div>
      <div class="card" data-act="close"><div class="nm">Close</div></div>`;
  }
  panel.className = 'show';
}
panel.addEventListener('click', e => {
  const c = e.target.closest('.card'); if (!c || c.classList.contains('off')) return;
  if (c.dataset.build) build(c.dataset.build);
  else if (c.dataset.act === 'up') upgrade(sel.tower);
  else if (c.dataset.act === 'sell') sell(sel.tower);
  else if (c.dataset.act === 'close') select(null);
});
panel.addEventListener('pointerover', e => {
  const c = e.target.closest('.card'); if (!c || !c.dataset.build || !sel || sel.kind !== 'cell') return;
  const d = TOWERS[c.dataset.build]; showRange(selMark.position, d.range, d.color);
});
panel.addEventListener('pointerleave', () => { if (sel?.kind === 'cell') hideRange(); });
let hintTimer = 0;
function hint(text) {
  const h = $('hint');
  if (text) { h.textContent = text; h.style.opacity = 1; hintTimer = 4; return; }
  h.textContent = waveActive ? 'Defend the crystal! Answer questions (Q) for more gold.' : S.wave === 0 ? 'Click a green tile to build a tower, then start the wave.' : 'Build or upgrade, then start the next wave.';
  h.style.opacity = 1; hintTimer = 0;
}

// ---------- Floating text / flashes ----------
let ftCount = 0;
function floatText(pos, text, color = '#ffd34d') {
  if (ftCount > 14) return; ftCount++;
  const v = pos.clone().project(camera); if (v.z > 1) { ftCount--; return; }
  const d = el('div', 'ft', text); d.style.left = (v.x * 0.5 + 0.5) * innerWidth + 'px'; d.style.top = (-v.y * 0.5 + 0.5) * innerHeight + 'px'; d.style.color = color;
  document.body.append(d); setTimeout(() => { d.remove(); ftCount--; }, 900);
}
const sfxT = {}; const sfxThrottle = (n, ms = 70) => { const t = performance.now(); if (t - (sfxT[n] || 0) > ms) { sfxT[n] = t; sfx(n); } };
function addGold(n, pos, silent) { S.gold += n; if (pos) floatText(pos, '+' + n, '#ffd34d'); if (!silent) sfxThrottle('coin', 120); }

// ---------- Towers ----------
const towers = [];
function buildTowerMesh(type, lv) {
  const d = TOWERS[type], g = new THREE.Group(), sc = TILE * 0.82;
  let y = 0;
  const pieces = lv === 1 ? [0, 1] : lv === 2 ? [0, 1, 2] : [0, 1, 2, 3];
  for (const i of pieces) { const n = d.stack[i]; g.add(place(n, sc, 0, y, 0)); y += PH[n] * sc; }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.05, 8, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(d.color).multiplyScalar(1.6), toneMapped: false }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.12; g.add(ring);
  for (let i = 0; i < lv; i++) { const pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(d.color).multiplyScalar(2), toneMapped: false })); pip.position.set((i - (lv - 1) / 2) * 0.28, 0.32, 0.86); g.add(pip); }
  const [wn, lift, ws] = WEAPON[type];
  const head = new THREE.Group(); head.position.y = y; g.add(head);
  const w = type === 'frost' ? tinted(wn, 0x66e0ff, 0.5) : P[wn].clone();
  w.scale.setScalar(sc * ws * (type === 'frost' ? 0.9 : 1)); w.position.y = lift * sc * ws; head.add(w);
  g.userData = { head, weapon: w, top: y + 0.7 * sc * ws };
  return g;
}
function build(type) {
  if (!sel || sel.kind !== 'cell') return;
  const d = TOWERS[type], site = sel.site;
  if (S.gold < d.cost) { sfx('wrong'); hint('Not enough gold! Answer a question (Q) to earn more.'); return; }
  S.gold -= d.cost;
  const t = { type, lv: 1, site, cool: 0.3, target: null, invest: d.cost, kick: 0, pop: 0, spin: 0 };
  t.group = buildTowerMesh(type, 1); cellPos(site.c, site.r, GROUND, t.group.position); t.group.scale.setScalar(0.01);
  scene.add(t.group); site.tower = t; towers.push(t);
  fx.burst(t.group.position, { color: 0xffe9a8, count: 26, speed: 4, size: 1.1, life: 0.6 }); sfx('stack'); shake(0.12);
  select({ kind: 'tower', tower: t });
}
function upgrade(t) {
  if (t.lv >= 3) return;
  const free = S.freeUpgrades > 0, cost = upCost(t);
  if (!free && S.gold < cost) { sfx('wrong'); hint('Not enough gold to upgrade.'); return; }
  if (free) S.freeUpgrades--; else S.gold -= cost;
  t.invest += cost; t.lv++; t.pop = 0;
  const old = t.group, pos = old.position.clone(), rot = old.userData.head.rotation.y;
  scene.remove(old); t.group = buildTowerMesh(t.type, t.lv); t.group.position.copy(pos); t.group.userData.head.rotation.y = rot; t.group.scale.setScalar(0.01); scene.add(t.group);
  fx.burst(pos.clone().setY(2), { color: TOWERS[t.type].color, count: 40, speed: 6, size: 1.2, life: 0.8 }); sfx('power'); shake(0.15);
  floatText(pos.clone().setY(3), 'LEVEL ' + t.lv, '#7dff9a');
  select({ kind: 'tower', tower: t });
}
function sell(t) {
  addGold(sellVal(t), t.group.position.clone().setY(2));
  fx.burst(t.group.position.clone().setY(1), { color: 0xffffff, count: 30, speed: 5, size: 1 }); sfx('coin');
  scene.remove(t.group); t.site.tower = null; towers.splice(towers.indexOf(t), 1); select(null);
}

// ---------- Enemies ----------
const enemies = [];
const barGeoBg = new THREE.PlaneGeometry(1, 0.16), barGeoFill = new THREE.PlaneGeometry(1, 0.12).translate(0.5, 0, 0);
const barMats = { bg: new THREE.MeshBasicMaterial({ color: 0x111418, depthTest: false, transparent: true, opacity: 0.85 }), hi: new THREE.MeshBasicMaterial({ color: 0x55ee77, depthTest: false }), mid: new THREE.MeshBasicMaterial({ color: 0xffd34d, depthTest: false }), lo: new THREE.MeshBasicMaterial({ color: 0xff4d5a, depthTest: false }) };
const iceGeo = new THREE.SphereGeometry(0.62, 14, 10), iceMat = new THREE.MeshBasicMaterial({ color: 0x8be8ff, transparent: true, opacity: 0.3, depthWrite: false });
function spawnEnemy(type) {
  const T = ENEMY[type], hpMul = byLevel(0.8, 1, 1.1) + byLevel(0.1, 0.14, 0.17) * (S.wave - 1);
  const g = new THREE.Group(), body = new THREE.Group(), m = T.tint ? tinted(T.m, T.tint, T.mix ?? 0.5) : P[T.m].clone();
  m.scale.setScalar(T.s * 1.05); body.add(m); g.add(body);
  const hover = 0.55 + T.s * 0.55;
  const bar = new THREE.Group(), w = 0.9 * Math.max(T.s, 1) * (type === 'boss' ? 0.9 : 1);
  const bg = new THREE.Mesh(barGeoBg, barMats.bg); bg.scale.x = w + 0.06; bg.renderOrder = 10;
  const fill = new THREE.Mesh(barGeoFill, barMats.hi); fill.position.x = -w / 2; fill.scale.x = w; fill.renderOrder = 11;
  bar.add(bg, fill); bar.position.y = hover + T.s * 0.9 + 0.3; bar.visible = type === 'boss'; g.add(bar);
  const ice = new THREE.Mesh(iceGeo, iceMat); ice.scale.setScalar(T.s * 1.1); ice.position.y = 0.1; ice.visible = false; body.add(ice);
  const e = { type, T, g, body, bar, fill, ice, w, hp: T.hp * (type === 'boss' ? hpMul * 0.85 : hpMul), max: 0, dist: 0, pos: new THREE.Vector3(), slowF: 1, slowT: 0, hover, phase: rand(0, 6.28), dead: false, pop: 0, born: 0, bossBar: type === 'boss' };
  if (type === 'medic') addMedicSign(e);
  e.max = e.hp; posAt(0, e.pos); g.position.copy(e.pos); g.scale.setScalar(0.01);
  scene.add(g); enemies.push(e);
  fx.burst(e.pos.clone().setY(1.4), { color: 0xc77dff, count: 14, speed: 3, size: 0.9, life: 0.5, gravity: 0 });
}
const tgtPos = (e, out = new THREE.Vector3()) => out.copy(e.pos).setY(GROUND + e.hover * 0.6 + 0.3);
function damage(e, dmg, fromColor = 0xffe9a8) {
  if (e.dead) return;
  e.hp -= dmg; e.pop = 1; showHealth(e);
  fx.burst(tgtPos(e), { color: fromColor, count: 6, speed: 4, size: 0.7, life: 0.35 });
  if (e.hp <= 0) kill(e);
}
function showHealth(e) {
  const f = clamp(e.hp / e.max, 0, 1); e.fill.scale.x = Math.max(0.001, e.w * f); e.fill.material = f > 0.5 ? barMats.hi : f > 0.25 ? barMats.mid : barMats.lo; e.bar.visible = true;
}
// ---------- Medic UFO (Hard) ----------
const signMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), signBack = new THREE.MeshBasicMaterial({ color: 0x0f8f50, toneMapped: false });
const zoneMat = new THREE.MeshBasicMaterial({ color: 0x5dff9a, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }), edgeMat = new THREE.MeshBasicMaterial({ color: 0x5dff9a, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide });
const zoneGeo = new THREE.CircleGeometry(HEAL.range, 48).rotateX(-Math.PI / 2), edgeGeo = new THREE.RingGeometry(HEAL.range - 0.12, HEAL.range, 64).rotateX(-Math.PI / 2);
/** White cross over the UFO, and a green circle on the ground that shows how far it heals. */
function addMedicSign(e) {
  const sign = new THREE.Group(), disc = new THREE.Mesh(new THREE.CircleGeometry(0.52, 28), signBack);
  sign.add(disc);
  for (const [w, h] of [[0.68, 0.22], [0.22, 0.68]]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), signMat); m.position.z = 0.02; sign.add(m); }
  sign.position.y = e.bar.position.y + 0.75; e.g.add(sign); e.sign = sign;
  const zone = new THREE.Group(); zone.add(new THREE.Mesh(zoneGeo, zoneMat), new THREE.Mesh(edgeGeo, edgeMat)); zone.position.y = GROUND + 0.05; e.g.add(zone); e.zone = zone;
}
/** Heals every other hurt UFO in the circle. Two Medics near one UFO do not add up. */
function healAll(dt) {
  const medics = enemies.filter(e => e.type === 'medic'); if (!medics.length) return;
  for (const e of enemies) {
    if (e.hp >= e.max || !medics.some(m => m !== e && Math.hypot(m.pos.x - e.pos.x, m.pos.z - e.pos.z) <= HEAL.range)) continue;
    e.hp = Math.min(e.max, e.hp + e.max * (e.type === 'boss' ? HEAL.boss : HEAL.rate) * dt); showHealth(e);
    if (Math.random() < dt * 6) fx.burst(tgtPos(e), { color: 0x5dff9a, count: 2, speed: 1.2, size: 0.8, life: 0.6, gravity: -3 });
  }
}
function kill(e) {
  e.dead = true; S.kills++;
  const p = tgtPos(e), big = e.type === 'tank' || e.type === 'boss';
  fx.burst(p, { color: 0xffa23d, count: big ? 70 : 26, speed: big ? 9 : 6, size: big ? 1.8 : 1.1, life: 0.8 });
  fx.burst(p, { color: 0xffffff, count: big ? 30 : 10, speed: 4, size: 0.8, life: 0.4 });
  addGold(e.T.gold, p.clone().setY(p.y + 0.8), false);
  sfxThrottle(big ? 'boom' : 'hit', 90); shake(big ? 0.5 : 0.07);
  blast(p, big ? 2.2 : 1.0, 0xffb347);
  if (e.type === 'boss') { toast('BOSS DEFEATED!', { color: '#ffd34d' }); shake(1.0); }
  scene.remove(e.g); enemies.splice(enemies.indexOf(e), 1);
}
const blasts = [], blastGeo = new THREE.SphereGeometry(1, 14, 10);
function blast(pos, r, color) {
  const m = new THREE.Mesh(blastGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  m.position.copy(pos); m.scale.setScalar(0.2); scene.add(m); blasts.push({ m, r, t: 0 });
}

// ---------- Projectiles ----------
const projs = [];
const ammoGeo = new THREE.OctahedronGeometry(0.22);
function fire(t) {
  const st = tstats(t), d = TOWERS[t.type], tg = t.target, head = t.group.userData.head;
  const muzzle = head.localToWorld(new THREE.Vector3(0, 0.45, 0.8));
  const p = { type: t.type, target: tg, last: tgtPos(tg), pos: muzzle.clone(), speed: d.speed, dmg: st.dmg, splash: st.splash, color: d.color, slow: t.type === 'frost' ? st.slow : 0, t: 0, lob: null };
  let mesh;
  if (t.type === 'cannon') { mesh = place('weapon-ammo-bullet', TILE * 0.9); }
  else if (t.type === 'ballista') { mesh = place('weapon-ammo-arrow', TILE * 1.4); }
  else if (t.type === 'catapult') {
    mesh = place('weapon-ammo-boulder', TILE * 1.2);
    const dur = Math.max(0.5, muzzle.distanceTo(p.last) / d.speed * 1.4), end = new THREE.Vector3();
    posAt(tg.dist + tg.T.speed * tg.slowF * dur, end); end.y = GROUND + 0.3;
    p.lob = { dur, start: muzzle.clone(), end, h: 3.5 + muzzle.distanceTo(end) * 0.25 };
    sfx('whoosh');
  } else { mesh = new THREE.Mesh(ammoGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.6, 2.2), toneMapped: false })); mesh.scale.setScalar(1.6); }
  mesh.position.copy(muzzle); scene.add(mesh); p.mesh = mesh; projs.push(p);
  fx.burst(muzzle, { color: d.color, count: 7, speed: 3, size: 0.8, life: 0.25, gravity: 0 });
  if (t.type !== 'catapult') sfxThrottle('shoot', 60);
  t.kick = 1;
}
function impact(p, at) {
  if (p.splash) {
    for (const e of [...enemies]) if (Math.hypot(e.pos.x - at.x, e.pos.z - at.z) <= p.splash) damage(e, p.dmg * (1 - 0.4 * Math.hypot(e.pos.x - at.x, e.pos.z - at.z) / p.splash), p.color);
    fx.burst(at, { color: 0xff9a3d, count: 55, speed: 9, size: 1.6, life: 0.7 }); fx.burst(at, { color: 0xffffff, count: 16, speed: 5, size: 1.0, life: 0.35 });
    blast(at, p.splash, 0xff8a3d); sfx('boom'); shake(0.35);
  } else if (p.slow) {
    for (const e of enemies) if (Math.hypot(e.pos.x - at.x, e.pos.z - at.z) <= TOWERS.frost.slowR) { e.slowF = Math.min(e.slowF, p.slow); e.slowT = TOWERS.frost.slowDur; }
    if (p.target && !p.target.dead) damage(p.target, p.dmg, p.color);
    fx.burst(at, { color: 0x9fefff, count: 22, speed: 5, size: 1.1, life: 0.6 }); blast(at, TOWERS.frost.slowR * 0.6, 0x66e0ff); sfxThrottle('hit', 90);
  } else {
    if (p.target && !p.target.dead) damage(p.target, p.dmg, p.color);
    fx.burst(at, { color: p.color, count: p.type === 'ballista' ? 16 : 8, speed: 5, size: 0.8, life: 0.35 }); if (p.type === 'ballista') { shake(0.1); sfxThrottle('hit', 80); }
  }
}
function updateProjs(dt) {
  for (let i = projs.length - 1; i >= 0; i--) {
    const p = projs[i]; p.t += dt;
    if (p.lob) {
      const u = clamp(p.t / p.lob.dur, 0, 1);
      p.pos.lerpVectors(p.lob.start, p.lob.end, u); p.pos.y += Math.sin(u * Math.PI) * p.lob.h; p.mesh.rotation.x += dt * 8; p.mesh.rotation.z += dt * 5;
      p.mesh.position.copy(p.pos);
      fx.burst(p.pos, { color: 0xffb060, count: 1, speed: 0.4, size: 0.9, life: 0.35, gravity: 0 });
      if (u >= 1) { impact(p, p.lob.end); scene.remove(p.mesh); projs.splice(i, 1); }
      continue;
    }
    if (p.target && !p.target.dead) tgtPos(p.target, p.last);
    const dir = p.last.clone().sub(p.pos), dist = dir.length(), step = p.speed * dt;
    if (dist <= step + 0.3 || p.t > 3) { impact(p, p.last); scene.remove(p.mesh); projs.splice(i, 1); continue; }
    dir.divideScalar(dist); p.pos.addScaledVector(dir, step); p.mesh.position.copy(p.pos);
    if (p.type === 'frost') p.mesh.rotation.y += dt * 12; else p.mesh.lookAt(p.last);
    fx.burst(p.pos, { color: p.color, count: 1, speed: 0.3, size: p.type === 'ballista' ? 0.9 : 0.6, life: 0.28, gravity: 0 });
  }
}

// ---------- Tower AI ----------
const angWrap = a => Math.atan2(Math.sin(a), Math.cos(a));
function updateTowers(dt, time) {
  for (const t of towers) {
    const st = tstats(t), d = TOWERS[t.type], head = t.group.userData.head, wp = t.group.position;
    t.cool -= dt; t.kick = Math.max(0, t.kick - dt * 6);
    if (t.pop < 1) { t.pop = Math.min(1, t.pop + dt * 3); const s = t.pop - 1; t.group.scale.setScalar(Math.max(0.01, 1 + 2.7 * s ** 3 + 1.7 * s ** 2)); }
    let best = null, bv = -1;
    for (const e of enemies) {
      if (Math.hypot(e.pos.x - wp.x, e.pos.z - wp.z) > st.range) continue;
      const v = d.target === 'strong' ? (e.type === 'medic' ? Infinity : e.hp) : e.dist; // a Ballista picks Medics first
      if (v > bv) { bv = v; best = e; }
    }
    t.target = best;
    if (t.type === 'frost') {
      head.rotation.y += dt * (best ? 3 : 0.8); t.group.userData.weapon.position.y = 0.37 * TILE * 0.82 + Math.sin(time * 2 + wp.x) * 0.08;
      if (best && t.cool <= 0) { t.cool = st.rate; fire(t); }
    } else if (best) {
      const dx = best.pos.x - wp.x, dz = best.pos.z - wp.z, want = Math.atan2(dx, dz) + FWD, diff = angWrap(want - head.rotation.y);
      head.rotation.y += diff * (1 - Math.exp(-14 * dt));
      if (t.cool <= 0 && Math.abs(diff) < 0.3) { t.cool = st.rate; fire(t); }
    }
    t.group.userData.weapon.position.z = -t.kick * 0.18;
  }
}

// ---------- Waves ----------
function startWave() {
  if (waveActive || over || asking || intro || bonusPending) return;
  if (S.wave >= WAVES_N) return;
  S.wave++; waveActive = true; waveClearedHandled = false;
  spawnQueue = []; let t0 = 0;
  for (const [type, n, gap] of WAVES[S.wave - 1]) { for (let i = 0; i < n; i++) spawnQueue.push({ t: t0 + i * gap, type }); t0 += n * gap + 1.2; }
  spawnT = 0; spawnI = 0;
  select(null); sfx('whoosh');
  toast(S.wave === WAVES_N ? 'FINAL WAVE!' : `WAVE ${S.wave}`, { color: S.wave === WAVES_N ? '#ff5a5a' : '#ffffff' });
  if (S.wave === WAVES_N) { setTimeout(() => toast('Boss incoming!', { size: 'big', color: '#ff9a9a' }), 1300); }
  if (WAVES[S.wave - 1].some(([type]) => type === 'medic')) setTimeout(() => { toast('Medic UFO: it heals others!', { size: 'small', ms: 2200 }); }, S.wave === WAVES_N ? 2700 : 1300);
  hint();
}
async function waveCleared() {
  waveClearedHandled = true; waveActive = false; bonusPending = true;
  const bonus = 20 + S.wave * 6; addGold(bonus, null, true); sfx('win');
  if (S.wave >= WAVES_N) { finish(true); return; }
  toast(`WAVE ${S.wave} CLEARED  +${bonus} gold`, { color: '#7dff9a' });
  await new Promise(r => setTimeout(r, 1300));
  if (over) return;
  await askForGold(true);
  bonusPending = false; hint();
}
async function askForGold(auto) {
  if (asking || over) return;
  if (!auto && askCd > 0) { sfx('wrong'); hint('Question power recharging…'); return; }
  asking = true; select(null);
  const next = quiz.stats.streak + 1, potential = goldFor(next);
  const res = await quiz.ask({ title: auto ? `Wave ${S.wave} bonus question!` : 'Answer for gold', reward: auto ? `Right: +${potential + 30} gold and a FREE tower upgrade!` : `Right: +${potential} gold (streak bonus!)` });
  asking = false;
  const pos = tgtPos({ pos: crystalPos, hover: 1 });
  if (res.correct) {
    const g = goldFor(quiz.stats.streak) + (auto ? 30 : 0);
    addGold(g, null, true); sfx('coin'); toast(`+${g} gold`, { color: '#ffd34d', size: 'big' });
    if (auto) { S.freeUpgrades++; toast('Free upgrade!', { size: 'small', color: '#7dff9a' }); }
    fx.burst(pos.clone().setY(3), { color: 0xffd34d, count: 60, speed: 8, size: 1.4, life: 1 });
  } else { addGold(8, null, true); toast('+8 gold for trying', { size: 'small', color: '#ffd0d0' }); }
  if (!auto) askCd = ASK_COOLDOWN;
  panelKey = '';
}
const goldFor = streak => byLevel(45, 35, 30) + Math.min(streak, 8) * byLevel(6, 6, 8);
function toggleSpeed() { S.speed = S.speed === 1 ? 2 : 1; sfx('click'); }

// ---------- Crystal damage / end ----------
function leak(e) {
  S.hp = Math.max(0, S.hp - e.T.dmg);
  shake(0.55); sfx('hit'); fx.burst(crystalPos.clone().setY(1.8), { color: 0xff5a7a, count: 40, speed: 7, size: 1.5, life: 0.7 });
  shield.material.opacity = 0.7; shield.material.color.set(0xff6a8a);
  const h = $('hurt'); h.classList.add('on'); setTimeout(() => h.classList.remove('on'), 120);
  floatText(crystalPos.clone().setY(3.4), '-' + e.T.dmg + ' HP', '#ff8a9a');
  scene.remove(e.g); enemies.splice(enemies.indexOf(e), 1); e.dead = true;
  if (S.hp <= 0) finish(false);
}
function finish(win) {
  if (over) return; over = true; world.paused = false;
  if (!win) {
    for (let i = 0; i < 6; i++) setTimeout(() => { fx.burst(crystalPos.clone().setY(1.5), { color: 0x66ddff, count: 60, speed: 10, size: 2, life: 1.2 }); shake(0.8); sfx('boom'); }, i * 160);
    crystalGroup.visible = false; toast('THE CRYSTAL SHATTERED', { color: '#ff7a8a' });
  } else toast('KEEP DEFENDED!', { color: '#ffd34d' });
  setTimeout(() => showResults({
    title: win ? 'Crystal Saved!' : 'Crystal Broken', score: S.kills + S.hp, stats: quiz.stats, win,
    lines: [`UFOs defeated: ${S.kills}`, `Crystal HP left: ${S.hp}/${CRYSTAL_HP}`, `Waves survived: ${win ? WAVES_N : Math.max(0, S.wave - 1)}/${WAVES_N}`],
  }), win ? 1800 : 2200);
}

// ---------- UI buttons ----------
$('askBtn').onclick = () => { if (!intro && !over) askForGold(false); };
$('startBtn').onclick = () => startWave();
$('speedBtn').onclick = () => toggleSpeed();
function updateUI() {
  hud('wave', `Wave ${S.wave}/${WAVES_N}`);
  hud('gold', `Gold ${Math.floor(S.gold)}`);
  hud('hp', `Crystal ${S.hp}/${CRYSTAL_HP}`);
  hud('kills', `Defeated ${S.kills}`);
  const sb = $('startBtn'), nextW = S.wave;
  if (waveActive) { sb.disabled = true; sb.innerHTML = `Wave ${S.wave}<small>${enemies.length + (spawnQueue.length - spawnI)} UFOs left</small>`; }
  else if (S.wave >= WAVES_N) { sb.disabled = true; sb.innerHTML = 'Done!'; }
  else { sb.disabled = asking || over || bonusPending; sb.innerHTML = `Start wave ${nextW + 1}<small>${waveSummary(nextW)} · Space</small>`; }
  $('speedBtn').innerHTML = `Speed ${S.speed}x<small>X</small>`;
  const ab = $('askBtn'); ab.classList.toggle('ready', askCd <= 0); ab.querySelector('.cd').style.width = askCd > 0 ? (askCd / ASK_COOLDOWN * 100) + '%' : '0';
  $('gift').classList.toggle('show', S.freeUpgrades > 0); $('gift').textContent = `${S.freeUpgrades} free upgrade${S.freeUpgrades > 1 ? 's' : ''} ready!`;
  refreshPanel();
}

// ---------- Main loop ----------
const tmp = new THREE.Vector3(), SHIELD_COL = new THREE.Color(0x66ddff);
world.onUpdate((rdt, time) => {
  const dt = rdt * S.speed;
  // camera keys
  const k = rdt * cam.dist * 0.9;
  if (!intro) {
    const ax = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0), az = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
    if (ax || az) pan(ax * k, az * k);
    if (keys.has('KeyE')) cam.yaw += rdt * 1.4; if (keys.has('KeyR')) cam.yaw -= rdt * 1.4;
  } else cam.yaw += rdt * 0.18;
  updateCamera(rdt);
  if (!over) {
    askCd = Math.max(0, askCd - dt);
    // spawning
    if (waveActive) {
      spawnT += dt;
      while (spawnI < spawnQueue.length && spawnQueue[spawnI].t <= spawnT) spawnEnemy(spawnQueue[spawnI++].type);
      if (spawnI >= spawnQueue.length && !enemies.length && !waveClearedHandled) waveCleared();
    }
  }
  // enemies
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.slowT > 0) { e.slowT -= dt; if (e.slowT <= 0) e.slowF = 1; }
    e.ice.visible = e.slowT > 0;
    e.dist += e.T.speed * e.slowF * dt; e.born += dt;
    if (e.dist >= PATH_LEN) { leak(e); continue; }
    posAt(e.dist, e.pos); e.g.position.copy(e.pos);
    const grow = Math.min(1, e.born * 2.5); e.pop = Math.max(0, e.pop - dt * 6);
    e.g.scale.setScalar((1 - Math.pow(1 - grow, 3)) * (1 + e.pop * 0.18));
    e.body.position.y = GROUND + e.hover + Math.sin(time * 3 + e.phase) * 0.13;
    e.body.rotation.y += dt * (e.type === 'boss' ? 0.8 : 1.6);
    e.body.rotation.z = Math.sin(time * 2 + e.phase) * 0.07;
    e.bar.quaternion.copy(camera.quaternion);
    if (e.sign) { e.sign.quaternion.copy(camera.quaternion); e.zone.scale.setScalar((1 + Math.sin(time * 3) * 0.02) / e.g.scale.x); } // the circle keeps its true size when the UFO pops
    if (e.slowT > 0 && Math.random() < dt * 8) fx.burst(tgtPos(e), { color: 0x9fefff, count: 1, speed: 1, size: 0.6, life: 0.5, gravity: -1 });
    if (e.type === 'boss' && Math.random() < dt * 10) fx.burst(tgtPos(e).setY(GROUND + 0.8), { color: 0xff7a5a, count: 1, speed: 1.5, size: 1, life: 0.5, gravity: -2 });
  }
  healAll(dt); updateTowers(dt, time); updateProjs(dt);
  for (let i = blasts.length - 1; i >= 0; i--) {
    const b = blasts[i]; b.t += dt * 3.2; b.m.scale.setScalar(Math.max(0.2, b.r * Math.min(1, b.t * 1.4))); b.m.material.opacity = 0.55 * (1 - b.t);
    if (b.t >= 1) { scene.remove(b.m); b.m.material.dispose(); blasts.splice(i, 1); }
  }
  // ambience
  if (portalRing) {
    portalRing.rotation.z += rdt * 1.5;
    if (Math.random() < rdt * 14) fx.burst(portalRing.position.clone().add(tmp.set(rand(-0.8, 0.8), rand(-0.8, 0.8), rand(-0.8, 0.8))), { color: 0xc77dff, count: 1, speed: 0.8, size: 0.7, life: 0.8, gravity: -1 });
  }
  if (crystalGroup) {
    const gem = crystalGroup.userData.gem; gem.rotation.y += rdt * 1.6; gem.position.y = 3.0 + Math.sin(time * 2) * 0.2;
    shield.material.opacity = damp(shield.material.opacity, 0.1 + 0.04 * Math.sin(time * 2), 4, rdt); shield.material.color.lerp(SHIELD_COL, Math.min(1, rdt * 4));
    if (Math.random() < rdt * 5) fx.burst(crystalPos.clone().setY(1.2).add(tmp.set(rand(-0.8, 0.8), 0, rand(-0.8, 0.8))), { color: 0x7ee8ff, count: 1, speed: 1, size: 0.8, life: 1.2, gravity: -1.5 });
  }
  if (hintTimer > 0) { hintTimer -= rdt; if (hintTimer <= 0) hint(); }
  world.followShadow(tmp.set(cam.X, 0, cam.Z));
  shakeUpdate(camera, rdt);
  if (started) updateUI();
});

window.DBG = {
  S, world, towers, enemies, cam, sites, WAVES, TOWERS, ENEMY, quiz,
  addGold: n => { S.gold += n; }, startWave, select, build, upgrade, sell, finish,
  skipTo: w => { S.wave = w - 1; }, kill: () => [...enemies].forEach(kill),
};
await buildWorld();
hoverMark = place('selection-a', TILE); hoverMark.visible = false; scene.add(hoverMark);
selMark = place('selection-b', TILE); selMark.visible = false; scene.add(selMark);
document.querySelector('.rg-loading').remove();
world.start();
await showIntro({
  title: 'Crystal Keep', tagline: 'Alien UFOs are coming for the crystal. Answer questions to fund your towers!', music: 'battle', color: '#46e0ff',
  howto: ['Press <b>Answer for gold</b> (or Q): right answers pay out, streaks pay more', 'Click a green tile to build: Pulse Turret, Boulder Lobber, Frost Spire, Bolt Ballista', 'Click a tower to upgrade or sell it', 'Between waves a bonus question gives gold <b>and a free upgrade</b>', 'Survive all ' + WAVES_N + ' waves. Beat the boss!'],
  levels: {
    easy: 'More gold, a stronger crystal, and slower, weaker UFOs.',
    medium: 'The classic battle for the crystal.',
    hard: 'Less gold and tougher UFOs. Green Medic UFOs heal others near them. A Bolt Ballista aims at Medics first.',
  },
  controls: ['<b>Drag</b> orbit · <b>right-drag / WASD</b> pan', '<b>Wheel / pinch</b> zoom', '<b>Space</b> start wave · <b>X</b> speed', '<b>Q</b> answer for gold · <b>1-4</b> build · <b>U</b> upgrade'],
});
applyLevel();
intro = false; started = true; cam.Yaw = Math.atan2(Math.sin(cam.Yaw), Math.cos(cam.Yaw)); cam.yaw = 0; cam.tx = 0; cam.tz = 0; cam.dist = fitDist();
hint();
