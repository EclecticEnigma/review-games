// Lane Legends: endless 3-lane temple runner. Run through the answer arch that matches the question.
import { THREE, createWorld, model, fit, animate, createInput, createParticles, textPlane, damp, clamp, rand, pick, shake, shakeUpdate, thumb } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, countdown, CHARACTERS, characterOptions, ride, byLevel } from '../../shared/quiz.js';
import { sfx } from '../../shared/audio.js';

const params = new URLSearchParams(location.search);
const TOTAL_Q = +(params.get('q') || 15);
const GATE_COOLDOWN = +(params.get('cd') || 9);   // seconds after one question before the next arch is scheduled
const LANE = 3.2, CH = 80, NCH = 5;
const ROWS = [10, 30, 50, 70];
const LANE_COLORS = ['#c92a3b', '#2468d6', '#1f9a4f'];
// What the picked level changes. Set after the start screen; the first stretch of path is built before that, the same for everyone.
let DIFF = { base: 19, gain: 14, ramp: 140, rows: 30, lives: 3, pickup: 0.12, answers: 3, roll: false };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const world = createWorld({ sky: [0x2a2f7a, 0xff9a62], fog: [0xf2a074, 45, 240], shadowSize: 30, bloom: { strength: 0.5, radius: 0.6, threshold: 0.9 }, exposure: 1.0, fov: 62 });
const { scene, camera } = world;
world.hemi.color.set(0xffd2a0); world.hemi.groundColor.set(0x4a3a5a); world.hemi.intensity = 0.85;
world.sun.color.set(0xffa868); world.sun.intensity = 2.4;
const input = createInput({ joystick: false });
const fx = createParticles(world, world.low ? 500 : 1400);
const quiz = createQuiz(world);

// ---------- textures ----------
function canvasTex(w, h, draw, rx = 1, ry = 1) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); return t;
}
const pathTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#b89a76'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '255,235,200' : '60,40,20'},${Math.random() * .1})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
  g.strokeStyle = 'rgba(70,45,25,.45)'; g.lineWidth = 3;
  for (let y = 0; y <= h; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.lineWidth = 2; g.strokeStyle = 'rgba(70,45,25,.28)';
  for (let x of [0.5 - LANE / 10.4 / 2, 0.5 + LANE / 10.4 / 2]) { g.beginPath(); g.setLineDash([18, 14]); g.moveTo(x * w, 0); g.lineTo(x * w, h); g.stroke(); }
}, 1, CH / 10.4);
const grassTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#4b8f3a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 5000; i++) { g.fillStyle = `hsla(${85 + Math.random() * 40},55%,${22 + Math.random() * 25}%,.55)`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
}, 4, CH / 14);
const sandTex = canvasTex(64, 64, g => { g.fillStyle = '#e6c88e'; g.fillRect(0, 0, 64, 64); }, 1, 1);

// ---------- backdrop: sunset sun, mountains, sea (follows the player) ----------
const backdrop = new THREE.Group(); scene.add(backdrop);
const sunMat = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false }); sunMat.color.setRGB(2.4, 1.9, 1.1);
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(60, 48), sunMat); sunDisc.position.set(-40, 95, -880);
const glowMat = new THREE.MeshBasicMaterial({ color: 0xff9d5c, transparent: true, opacity: 0.35, depthWrite: false, fog: false, toneMapped: false });
const glow = new THREE.Mesh(new THREE.CircleGeometry(170, 48), glowMat); glow.position.set(-40, 95, -885);
backdrop.add(sunDisc, glow);
for (let i = 0; i < (world.low ? 16 : 30); i++) {
  const far = i % 2, a = i / (world.low ? 16 : 30) * Math.PI * 2 + rand(-0.1, 0.1), r = far ? rand(620, 760) : rand(430, 540), h = rand(60, 170) * (far ? 1.3 : 1);
  const m = new THREE.Mesh(new THREE.ConeGeometry(rand(70, 130), h, 5), new THREE.MeshBasicMaterial({ color: far ? 0x8d5c86 : 0x5d3f78, fog: false }));
  m.position.set(Math.cos(a) * r, h / 2 - 12, Math.sin(a) * r - 150); m.rotation.y = rand(0, 3); backdrop.add(m);
}
const sea = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshStandardMaterial({ color: 0x2c86b0, roughness: 0.25, metalness: 0.15, emissive: 0x0b2a44 }));
sea.rotation.x = -Math.PI / 2; sea.position.y = -3; backdrop.add(sea);

// ---------- models ----------
const U = {};            // unit-sized, fitted prototypes
const UL = [             // key, kit, name, axis
  ['log', 'nature-kit', 'log_large', 'x'], ['rockL', 'nature-kit', 'rock_tallA', 'y'], ['barrel', 'pirate-kit', 'barrel', 'y'],
  ['crate', 'pirate-kit', 'crate', 'y'], ['spikes', 'platformer-kit', 'trap-spikes', 'x'], ['moss', 'nature-kit', 'hanging_moss', 'y'],
  ['lily', 'nature-kit', 'lily_large', 'x'], ['star', 'platformer-kit', 'star', 'y'], ['jewel', 'platformer-kit', 'jewel', 'y'],
  ...['tree_palmTall', 'tree_palm', 'tree_palmBend', 'tree_default', 'tree_oak', 'tree_detailed', 'tree_fat', 'tree_pineTallA', 'plant_bushLarge', 'plant_bushDetailed', 'plant_bush',
    'plant_bushLargeTriangle', 'rock_largeA', 'rock_largeC', 'rock_largeE', 'stone_largeB', 'flower_redA', 'flower_yellowB', 'flower_purpleA', 'mushroom_redGroup', 'grass_large',
    'statue_column', 'statue_columnDamaged', 'statue_obelisk', 'statue_head', 'cliff_block_rock', 'cliff_large_rock', 'stump_old'].map(n => [n, 'nature-kit', n, 'y']),
  ['palm_straight', 'pirate-kit', 'palm-straight', 'y'], ['palm_dbend', 'pirate-kit', 'palm-detailed-bend', 'y'],
];
const CHARS = ['character-male-a', 'character-female-b', 'character-male-d', 'character-female-e', 'character-male-f', 'character-female-c'];
let coinProto;
async function loadAll() {
  await Promise.all(UL.map(async ([k, kit, n, axis]) => { const o = fit(await model(kit, n), 1, axis); o.traverse(m => { if (m.isMesh && !['log', 'rockL', 'barrel', 'crate', 'spikes', 'statue_column', 'statue_obelisk', 'statue_columnDamaged'].includes(k)) m.castShadow = false; }); U[k] = o; }));
  coinProto = fit(await model('platformer-kit', 'coin-gold'), 0.9, 'y');
}
const spawnU = (k, size) => { const o = U[k].clone(); o.scale.setScalar(size); return o; };

// ---------- coins (one InstancedMesh) ----------
let coinMesh, coinBase;
const coins = [];
function buildCoins() {
  coinProto.updateMatrixWorld(true);
  let mesh; coinProto.traverse(o => { if (o.isMesh && !mesh) mesh = o; });
  const mat = mesh.material.clone(); mat.emissive = new THREE.Color(0x7a5200); mat.emissiveIntensity = 0.6;
  coinMesh = new THREE.InstancedMesh(mesh.geometry, mat, 700); coinMesh.frustumCulled = false; coinMesh.castShadow = false; coinMesh.count = 0;
  coinBase = mesh.matrixWorld.clone(); scene.add(coinMesh);
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();
function writeCoins(t) {
  let n = 0;
  for (const c of coins) {
    _e.set(0, t * 4 + c.x * 0.7 + c.z * 0.13, 0); _q.setFromEuler(_e); _p.set(c.x, c.y, c.z);
    _m.compose(_p, _q, _s).multiply(coinBase); coinMesh.setMatrixAt(n++, _m);
  }
  coinMesh.count = n; coinMesh.instanceMatrix.needsUpdate = true;
}

// ---------- chunks ----------
const pathGeo = new THREE.PlaneGeometry(10.4, CH), grassGeo = new THREE.PlaneGeometry(56, CH), sandGeo = new THREE.PlaneGeometry(16, CH), edgeGeo = new THREE.BoxGeometry(0.7, 0.5, CH);
const pathMat = new THREE.MeshStandardMaterial({ map: pathTex, roughness: 0.9 }), grassMat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 });
const sandMat = new THREE.MeshStandardMaterial({ map: sandTex, roughness: 1 }), edgeMat = new THREE.MeshStandardMaterial({ color: 0x8a7a68, roughness: 0.9 });
const riverMat = new THREE.MeshStandardMaterial({ color: 0x2d9bd1, roughness: 0.15, metalness: 0.2, emissive: 0x0a3a66 }), riverGeo = new THREE.PlaneGeometry(LANE - 0.15, 6.4);
const woodMat = new THREE.MeshStandardMaterial({ color: 0x7a4b24, roughness: 0.8 }), stoneMat = new THREE.MeshStandardMaterial({ color: 0x9a8b76, roughness: 0.85 });
const chunks = [];
let chunkId = 0, genCount = 0;
let obstacles = [], pickups = [];

function makeChunk() {
  const g = new THREE.Group(), dyn = new THREE.Group(), deco = new THREE.Group();
  const path = new THREE.Mesh(pathGeo, pathMat); path.rotation.x = -Math.PI / 2; path.position.set(0, 0.02, -CH / 2); path.receiveShadow = true; g.add(path);
  for (const s of [-1, 1]) {
    const gr = new THREE.Mesh(grassGeo, grassMat); gr.rotation.x = -Math.PI / 2; gr.position.set(s * (5.2 + 28), 0, -CH / 2); gr.receiveShadow = true;
    const sd = new THREE.Mesh(sandGeo, sandMat); sd.rotation.x = -Math.PI / 2; sd.position.set(s * (5.2 + 56 + 8), -0.04, -CH / 2);
    const ed = new THREE.Mesh(edgeGeo, edgeMat); ed.position.set(s * 5.55, 0.2, -CH / 2); ed.castShadow = true; ed.receiveShadow = true;
    g.add(gr, sd, ed);
  }
  g.add(deco, dyn); scene.add(g);
  return { g, dyn, deco, z0: 0, id: 0 };
}

// scenery for one chunk
const SC = {
  palm: [['tree_palmTall', 7, 11], ['tree_palm', 7, 10], ['tree_palmBend', 7, 10], ['palm_straight', 7, 10], ['palm_dbend', 7, 10]],
  tree: [['tree_default', 6, 10], ['tree_oak', 6, 10], ['tree_detailed', 6, 10], ['tree_fat', 6, 9], ['tree_pineTallA', 8, 12]],
  bush: [['plant_bushLarge', 1.3, 2.3], ['plant_bushDetailed', 1.3, 2.3], ['plant_bush', 1.2, 2], ['plant_bushLargeTriangle', 1.5, 2.5], ['stump_old', 1, 1.6]],
  rock: [['rock_largeA', 1.6, 3.4], ['rock_largeC', 1.6, 3.4], ['rock_largeE', 1.6, 3.4], ['stone_largeB', 1.6, 3]],
  flower: [['flower_redA', 0.7, 1.1], ['flower_yellowB', 0.7, 1.1], ['flower_purpleA', 0.7, 1.1], ['mushroom_redGroup', 0.7, 1.1], ['grass_large', 0.8, 1.4]],
};
function place(c, key, h, x, d, ry = rand(0, 6.28)) {
  const o = spawnU(key, h); o.position.set(x, 0, -d); o.rotation.y = ry; c.deco.add(o); return o;
}
function scatter(c, n) {
  const k = world.low ? 0.5 : 1;
  for (const s of [-1, 1]) {
    for (let i = 0; i < Math.round(7 * k); i++) {
      const r = Math.random(), cat = r < 0.32 ? 'palm' : r < 0.62 ? 'tree' : r < 0.8 ? 'bush' : r < 0.9 ? 'rock' : 'flower';
      const [key, a, b] = pick(SC[cat]), near = cat === 'flower' || cat === 'bush';
      place(c, key, rand(a, b), s * (near ? rand(6.2, 11) : rand(9, 24)), rand(0, CH));
    }
    for (let i = 0; i < Math.round(3 * k); i++) { const [key, a, b] = pick(SC.palm); place(c, key, rand(a + 2, b + 3), s * rand(26, 48), rand(0, CH)); }
    place(c, pick(['cliff_block_rock', 'cliff_large_rock']), rand(14, 26), s * rand(52, 60), rand(10, CH - 10));
    // temple avenue: column pairs along the path
    for (const d of [12, 40, 68]) {
      const ruin = Math.random() < 0.25 ? 'statue_head' : pick(['statue_column', 'statue_column', 'statue_columnDamaged', 'statue_obelisk']);
      const o = place(c, ruin, ruin === 'statue_head' ? 3 : rand(3.8, 5), s * 6.9, d + rand(-2, 2), s > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
      if (ruin !== 'statue_head') { o.scale.x *= 1.3; o.scale.z *= 1.3; }
    }
  }
}

// ---------- obstacles ----------
const SPEC = {
  log:    { y1: 1.05, hd: 0.9, make: () => spawnU('log', 2.7) },
  rock:   { y1: 1.25, hd: 0.8, make: () => spawnU('rockL', 1.3) },
  barrel: { y1: 1.2, hd: 0.7, make: () => spawnU('barrel', 1.2) },
  crate:  { y1: 1.0, hd: 0.7, make: () => spawnU('crate', 1.0) },
  spikes: { y1: 0.55, hd: 0.8, make: () => spawnU('spikes', 2.2) },
  tall:   { y1: 2.5, hd: 0.9, make: () => { const o = spawnU('rockL', 2.6); o.scale.x = o.scale.z = 2.6 * 0.5; return o; } },
  stack:  { y1: 3.0, hd: 0.75, make: () => { const g = new THREE.Group(); for (let i = 0; i < 3; i++) { const o = spawnU('crate', 1.0); o.position.y = i; o.rotation.y = i * 0.3; g.add(o); } return g; } },
};
const LOWS = ['log', 'rock', 'barrel', 'crate', 'spikes'], BLOCKS = ['tall', 'stack'];
function addObs(c, lane, d, kind) {
  const x = (lane - 1) * LANE;
  if (kind === 'river') {
    const m = new THREE.Mesh(riverGeo, riverMat); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.08, -d); m.receiveShadow = true; c.dyn.add(m);
    for (const sx of [-1, 1]) { const r = spawnU('lily', 0.9); r.position.set(x + sx * 0.7, 0.09, -d + rand(-2, 2)); r.rotation.y = rand(0, 6); c.dyn.add(r); }
    obstacles.push({ kind, x, z: c.z0 - d, hd: 3.2, y0: -9, y1: 0.4, obj: m, chunk: c }); return;
  }
  if (kind === 'gate') {
    const g = new THREE.Group();
    for (const sx of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 3, 10), woodMat); p.position.set(sx * 1.45, 1.5, 0); p.castShadow = true; g.add(p); }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.7, 0.6), woodMat); beam.position.y = 1.85; beam.castShadow = true; g.add(beam);
    for (const mx of [-1.0, 0, 1.1]) { const mo = spawnU('moss', 1.0); mo.position.set(mx, 1.5, 0.35); mo.scale.x *= 2; g.add(mo); }
    g.position.set(x, 0, -d); c.dyn.add(g);
    obstacles.push({ kind, x, z: c.z0 - d, hd: 0.6, y0: 1.45, y1: 3, obj: g, chunk: c }); return;
  }
  const sp = SPEC[kind], o = sp.make(); o.position.set(x, 0, -d); o.rotation.y += kind === 'log' ? rand(-0.12, 0.12) : rand(0, 6.28); c.dyn.add(o);
  if (kind === 'log') o.rotation.y = rand(-0.12, 0.12);
  obstacles.push({ kind, x, z: c.z0 - d, hd: sp.hd, y0: 0, y1: sp.y1, obj: o, chunk: c });
}
// Hard: a log that rolls back and forth between two lanes. The third lane is always open, and it can be jumped.
const rollMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
const rollShape = (() => { // double arrow painted on the path: shows where the log travels
  const s = new THREE.Shape(), P2 = [[-3, 0], [-2.1, 0.9], [-2.1, 0.35], [2.1, 0.35], [2.1, 0.9], [3, 0], [2.1, -0.9], [2.1, -0.35], [-2.1, -0.35], [-2.1, -0.9]];
  P2.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y)); return new THREE.ShapeGeometry(s);
})();
// Dark bark with pale stripes (so the rolling shows) and pale cut ends.
const barkTex = canvasTex(128, 32, (g, w, h) => { g.fillStyle = '#5b2f16'; g.fillRect(0, 0, w, h); g.fillStyle = '#e9c48c'; for (const x of [4, 68]) g.fillRect(x, 0, 14, h); });
const cutTex = canvasTex(64, 64, g => { g.fillStyle = '#f0d3a0'; g.fillRect(0, 0, 64, 64); g.strokeStyle = '#8a4b22'; g.lineWidth = 4; for (const q of [8, 18, 29]) { g.beginPath(); g.arc(32, 32, q, 0, 7); g.stroke(); } });
const rollGeo = new THREE.CylinderGeometry(0.52, 0.52, 2.7, 14).rotateX(Math.PI / 2), barkMat = new THREE.MeshStandardMaterial({ map: barkTex, roughness: 0.9 }), cutMat = new THREE.MeshStandardMaterial({ map: cutTex, roughness: 0.9 });
function addRoller(c, mid, d) {
  const x0 = (mid - 1) * LANE, o = new THREE.Group(), spin = new THREE.Mesh(rollGeo, [barkMat, cutMat, cutMat]);
  spin.position.y = 0.52; spin.castShadow = true; o.add(spin);
  o.position.set(x0, 0, -d); c.dyn.add(o);
  for (const dz of [2.6, 7]) { const arrow = new THREE.Mesh(rollShape, rollMat); arrow.rotation.x = -Math.PI / 2; arrow.position.set(x0, 0.07, -d + dz); c.dyn.add(arrow); }
  obstacles.push({ kind: 'log', x: x0, z: c.z0 - d, hd: 1.35, hw: 1.05, y0: 0, y1: 1.05, obj: o, chunk: c, roll: { x0, spin, ph: rand(0, 6.28) } });
}
// ---------- coins & pickups ----------
function addCoin(c, lane, d, y) { coins.push({ x: (lane - 1) * LANE, y, z: c.z0 - d, c }); }
function coinLine(c, lane, d0, d1, y = 0.55) { if (d1 - d0 < 5) return; for (let d = d0; d <= d1; d += 2.2) addCoin(c, lane, d, y); }
function coinArc(c, lane, dc, len = 10) { const m = 6; for (let k = 0; k < m; k++) addCoin(c, lane, dc - len / 2 + len * k / (m - 1), 0.5 + 1.8 * Math.sin(Math.PI * k / (m - 1))); }
function addPickup(c, lane, d) {
  const kind = Math.random() < 0.5 ? 'magnet' : 'double';
  const g = new THREE.Group(), o = spawnU(kind === 'magnet' ? 'jewel' : 'star', 1.2); o.position.y = -0.6;
  const halo = new THREE.Mesh(new THREE.SphereGeometry(1.0, 16, 12), new THREE.MeshBasicMaterial({ color: kind === 'magnet' ? 0x4dc3ff : 0xffe14d, transparent: true, opacity: 0.28, depthWrite: false }));
  g.add(o, halo); g.position.set((lane - 1) * LANE, 1.4, -d); c.dyn.add(g);
  pickups.push({ kind, obj: g, x: (lane - 1) * LANE, z: c.z0 - d, chunk: c });
}

// ---------- row patterns ----------
function pickPattern(n) {
  const dif = Math.min(1, n / DIFF.rows);
  const w = n < 4 ? { block1: 4, lows3: 1.5, gap1: 1.5 } : { block1: 3, block2: 2 + 2 * dif, lows3: 1.5, gate1: 1 + dif, gate3: 1, gap1: 1.2, gap2: 0.5 + dif, gap3: 0.4 + dif };
  if (DIFF.roll && n >= 4) w.roll = 2.5 + 2 * dif;
  let r = Math.random() * Object.values(w).reduce((a, b) => a + b, 0);
  for (const [k, v] of Object.entries(w)) { r -= v; if (r <= 0) return k; }
  return 'block1';
}
function applyPattern(c, d, kind) {   // returns lanes that can be passed without jumping/sliding
  const L = shuffle([0, 1, 2]);
  const blk = () => Math.random() < 0.35 ? pick(BLOCKS) : pick(LOWS);
  switch (kind) {
    case 'block1': addObs(c, L[0], d, blk()); return [L[1], L[2]];
    case 'block2': addObs(c, L[0], d, blk()); addObs(c, L[1], d, Math.random() < 0.5 ? pick(BLOCKS) : blk()); return [L[2]];
    case 'lows3': for (let l = 0; l < 3; l++) addObs(c, l, d, pick(LOWS)); coinArc(c, L[0], d, 10); return [];
    case 'roll': { const free = pick([0, 2]); addRoller(c, free ? 0.5 : 1.5, d); return [free]; }
    case 'gate1': addObs(c, L[0], d, 'gate'); return [L[1], L[2]];
    case 'gate3': for (let l = 0; l < 3; l++) addObs(c, l, d, 'gate'); return [];
    case 'gap1': addObs(c, L[0], d, 'river'); return [L[1], L[2]];
    case 'gap2': addObs(c, L[0], d, 'river'); addObs(c, L[1], d, 'river'); coinArc(c, L[0], d, 10); return [L[2]];
    case 'gap3': for (let l = 0; l < 3; l++) addObs(c, l, d, 'river'); coinArc(c, L[0], d, 11); return [];
  }
  return [0, 1, 2];
}

// ---------- quiz arches ----------
let pendingGate = false, gatesMade = 0, endZone = false, activeGate = null, finishZ = null, gateTimer = -4;
function makeGateQuestion() {
  const qq = quiz.next(), right = qq.choices[qq.answer];
  const wrong = shuffle(qq.choices.filter((_, i) => i !== qq.answer)).slice(0, DIFF.answers - 1);
  const choices = shuffle([right, ...wrong]);
  return { qq, right, choices, correct: choices.indexOf(right) };
}
function buildGate(c, d) {
  const gq = makeGateQuestion();
  // lanes that carry an answer (2-choice questions leave one lane walled off)
  const lanes = gq.choices.length === 3 ? [0, 1, 2] : shuffle([0, 1, 2]).slice(0, 2).sort();
  const g = new THREE.Group(); g.position.set(0, 0, -d);
  for (const x of [-4.8, -1.6, 1.6, 4.8]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 6.2, 12), stoneMat); p.position.set(x, 3.1, 0); p.castShadow = true; g.add(p);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.35, 1.2), stoneMat); cap.position.set(x, 6.3, 0); g.add(cap);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(10.8, 2.3, 0.9), new THREE.MeshStandardMaterial({ color: 0x6f6252, roughness: 0.85 })); beam.position.y = 5.0; beam.castShadow = true; g.add(beam);
  lanes.forEach((lane, i) => {
    const lab = textPlane(gq.choices[i], 3.0, { w: 640, h: 320, bg: LANE_COLORS[lane], font: 'bold 76px system-ui', border: '#ffffff' });
    lab.position.set((lane - 1) * LANE, 5.0, 0.48); lab.material.fog = false; g.add(lab);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(LANE - 0.3, 9), new THREE.MeshBasicMaterial({ color: LANE_COLORS[lane], transparent: true, opacity: 0.38, depthWrite: false }));
    strip.rotation.x = -Math.PI / 2; strip.position.set((lane - 1) * LANE, 0.06, 2); g.add(strip);
  });
  c.dyn.add(g);
  const blocked = [0, 1, 2].find(l => !lanes.includes(l));
  if (blocked != null) {
    addObs(c, blocked, d, 'tall');
    const lab = textPlane('X', 3.0, { w: 640, h: 320, bg: '#444', font: 'bold 120px system-ui' }); lab.position.set((blocked - 1) * LANE, 5.0, 0.48); g.add(lab);
  }
  activeGate = { z: c.z0 - d, gq, lanes, correctLane: lanes[gq.correct], done: false, shown: false, group: g };
  gatesMade++;
  if (gatesMade >= TOTAL_Q) { endZone = true; finishZ = activeGate.z - 95; buildFinish(finishZ); }
}
function buildFinish(z) {
  const g = new THREE.Group(); g.position.set(0, 0, z);
  const checker = canvasTex(256, 64, (ctx) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) { ctx.fillStyle = (x + y) % 2 ? '#111' : '#fff'; ctx.fillRect(x * 16, y * 16, 16, 16); } });
  const line = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 2.6), new THREE.MeshBasicMaterial({ map: checker })); line.rotation.x = -Math.PI / 2; line.position.y = 0.07; g.add(line);
  for (const x of [-5.3, 5.3]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 8, 12), new THREE.MeshStandardMaterial({ color: 0xe6a600, roughness: 0.4 })); p.position.set(x, 4, 0); p.castShadow = true; g.add(p); }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(11.4, 2.2, 0.6), new THREE.MeshStandardMaterial({ color: 0x20243a })); bar.position.y = 8.4; g.add(bar);
  const t = textPlane('FINISH', 10.4, { w: 1024, h: 192, bg: '#20243a', color: '#ffd34d', font: 'bold 150px system-ui', radius: 0 }); t.position.set(0, 8.4, 0.34); g.add(t);
  scene.add(g);
}

// ---------- chunk generation ----------
function genChunk(c, z0, n) {
  c.z0 = z0; c.id = ++chunkId; c.g.position.z = z0; c.dyn.clear(); c.deco.clear();
  obstacles = obstacles.filter(o => o.chunk !== c); pickups = pickups.filter(p => p.chunk !== c);
  for (let i = coins.length - 1; i >= 0; i--) if (coins[i].c === c) coins.splice(i, 1);
  scatter(c, n);
  let rows = ROWS.slice(), gateD = null;
  if (n < 2) rows = [];
  if (pendingGate && !endZone && n >= 2) { pendingGate = false; gateD = 48; rows = [10]; buildGate(c, gateD); }
  else if (endZone) rows = [];
  if (!rows.length && !gateD) { if (!endZone) coinLine(c, 1 + (n % 3 - 1), 14, 64); return; }
  const limit = gateD ? gateD - 8 : CH - 1;
  rows.forEach((d, i) => {
    const free = applyPattern(c, d, pickPattern(n));
    const lane = free.length ? pick(free) : pick([0, 1, 2]);
    if (free.length) coinLine(c, lane, d + 5, Math.min(d + 15, limit));
    if (Math.random() < DIFF.pickup && i < rows.length - 1) addPickup(c, free.length ? pick(free) : 1, d + 10);
  });
  if (gateD) coinLine(c, 1, 22, gateD - 8);
}

// ---------- player ----------
const root = new THREE.Group(); scene.add(root);
let body, curAnim = '', curAction = null;
const P = { x: 0, y: 0, z: 0, vy: 0, lane: 0, slideT: 0, boostT: 0, stumbleT: 0, inv: 0, magnetT: 0, dblT: 0, lives: 3, speed: 0, roll: 0, squash: 0, coins: 0, score: 0, dist: 0, buffer: 0, fastfall: false, afterSlide: false };
function setAnim(name, { once = false, speed = 1 } = {}) {
  if (curAnim !== name) {
    const { action } = animate(body, name); curAnim = name; curAction = action;
    if (action && once) { action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; }
  }
  if (curAction) curAction.timeScale = speed;
}
let runnerId = null;
async function setRunner(id) {
  const b = fit(await model('mini-characters', id), 1.8, 'y'); b.rotation.y = Math.PI;
  if (body) root.remove(body);
  body = b; runnerId = id; root.add(body); curAnim = '';
}
async function buildPlayer() {
  await setRunner(ride('runner', 'runner', CHARACTERS.map(c => c[0])));
  const shadowBlob = new THREE.Mesh(new THREE.CircleGeometry(0.55, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
  shadowBlob.rotation.x = -Math.PI / 2; shadowBlob.position.y = 0.05; root.add(shadowBlob); root.userData.blob = shadowBlob;
  setAnim('idle');
}

// ---------- state ----------
let state = 'load', elapsed = 0, asked = 0, endT = 0, dustT = 0, camAng = 0;
const flashEl = document.getElementById('flash'), pwEl = document.getElementById('pw'), qpEl = document.getElementById('qprog');
function flash(color) { flashEl.style.background = `radial-gradient(circle, transparent 40%, ${color} 130%)`; flashEl.style.opacity = 0.85; setTimeout(() => flashEl.style.opacity = 0, 160); }

function jump() {
  if (P.y > 0.05) { P.buffer = 0.15; return; }
  P.vy = 13.5; P.slideT = 0; sfx('jump'); P.squash = -0.2;
  fx.burst(_p.set(P.x, 0.2, P.z), { color: 0xe8c9a0, count: 10, speed: 3, size: 0.5, life: 0.5, gravity: -1 });
}
function slide() {
  if (P.y > 0.05) { P.vy = Math.min(P.vy, -26); P.afterSlide = true; return; }
  P.slideT = 0.75; sfx('whoosh');
}
function changeLane(d) {
  const nl = clamp(P.lane + d, -1, 1);
  if (nl === P.lane) { shake(0.1); return; }
  P.lane = nl; sfx('whoosh');
}
// swipe controls
const sw = { id: null, x: 0, y: 0 };
addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' || e.target.closest('.rg-overlay,button,a')) return; sw.id = e.pointerId; sw.x = e.clientX; sw.y = e.clientY; });
addEventListener('pointermove', e => {
  if (e.pointerId !== sw.id) return; const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (Math.hypot(dx, dy) < 28) return; sw.id = null;
  if (state !== 'run') return;
  if (Math.abs(dx) > Math.abs(dy)) changeLane(Math.sign(dx)); else if (dy < 0) jump(); else slide();
});
addEventListener('pointerup', e => { if (e.pointerId === sw.id) { sw.id = null; if (state === 'run') jump(); } });

function hurt(kind) {
  if (P.inv > 0) return;
  P.lives--; P.inv = 1.8; P.stumbleT = 0.8; shake(0.9); flash('rgba(255,40,40,.9)');
  if (kind === 'river') { sfx('splash'); P.vy = 11; fx.burst(_p.set(P.x, 0.5, P.z), { color: 0x7fd0ff, count: 50, speed: 7 }); toast('Splash!', { size: 'small' }); }
  else { sfx('hit'); fx.burst(_p.set(P.x, 1, P.z), { color: 0xff6a3d, count: 40, speed: 7 }); toast('Ouch!', { size: 'small' }); }
  if (P.lives <= 0) die();
}
function die() {
  state = 'dead'; endT = 0; quiz.prompt(null); setAnim('die', { once: true });
}
function smash(o) {
  o.dead = true; o.obj.visible = false; P.score += 25; sfx('boom'); shake(0.35);
  fx.burst(_p.set(o.x, 1, o.z), { color: 0xffb020, count: 40, speed: 9 });
}

function answerGate(g) {
  g.done = true; quiz.prompt(null);
  const lane = clamp(Math.round(P.x / LANE), -1, 1) + 1, ok = lane === g.correctLane;
  quiz.record(g.gq.qq, ok); asked++;
  const gx = (lane - 1) * LANE;
  if (ok) {
    sfx('correct'); sfx('boost'); P.boostT = 3.5; P.stumbleT = 0; flash('rgba(255,210,80,.8)');
    const bonus = 20 + Math.min(quiz.stats.streak, 10) * 2 * (P.dblT > 0 ? 2 : 1);
    P.coins += bonus; P.score += bonus * 10;
    fx.burst(_p.set(gx, 3, g.z), { color: 0xffd34d, count: 120, speed: 12, size: 0.5, gravity: 7 });
    fx.burst(_p.set(P.x, 1.5, P.z - 2), { color: 0x7dffb0, count: 60, speed: 8 });
    for (let i = 0; i < 6; i++) setTimeout(() => { sfx('coin'); fx.burst(_p.set(P.x + rand(-2, 2), 5, P.z - rand(2, 14)), { color: 0xffd34d, count: 30, speed: 3, size: 0.6, gravity: 12, life: 1.1 }); }, i * 90);
    toast(quiz.stats.streak >= 2 ? `${quiz.stats.streak} in a row! +${bonus} coins` : `Correct! +${bonus} coins`, { size: 'big', color: '#7dffb0' });
  } else {
    sfx('wrong'); P.stumbleT = 1.1; P.boostT = 0; shake(0.7); flash('rgba(255,120,40,.7)');
    P.squash = 0.3; fx.burst(_p.set(P.x, 1, P.z), { color: 0xff8a4d, count: 40, speed: 6 });
    toast(`Answer: ${g.gq.right}`, { size: 'small', ms: 3000, color: '#ffd34d' });
  }
  activeGate = null; gateTimer = 0;
  if (asked >= TOTAL_Q) toast('Run to the finish line!', { size: 'small', ms: 2200 });
}

function finishRun() {
  state = 'finish'; endT = 0; camAng = 0; sfx('win'); toast('FINISH!', { size: 'huge', ms: 2200, color: '#ffd34d' });
  setAnim('emote-yes');
}
function showEnd(win) {
  const dist = Math.round(P.dist);
  showResults({
    title: win ? 'Temple Cleared!' : 'Run Over', score: Math.round(P.score + dist), stats: quiz.stats, win,
    lines: [`${dist} m run`, `${P.coins} coins`, `${P.lives} ${P.lives === 1 ? 'life' : 'lives'} left`],
  });
}

// ---------- main update ----------
const sunOff = new THREE.Vector3(-18, 34, 24);
function updateWorld(dt, t) {
  // recycle chunks that are well behind
  for (const c of chunks) if (c.z0 - CH > P.z + 40) {
    const minZ = Math.min(...chunks.map(k => k.z0));
    genChunk(c, minZ - CH, ++genCount);
  }
  // quiz arch scheduling
  if (state === 'run' && !activeGate && !pendingGate && gatesMade < TOTAL_Q) { gateTimer += dt; if (gateTimer > GATE_COOLDOWN) pendingGate = true; }
  if (activeGate && !activeGate.done) {
    const dist = P.z - activeGate.z;
    if (!activeGate.shown && dist < 200) { activeGate.shown = true; quiz.prompt({ q: activeGate.gq.qq.q, choices: activeGate.gq.choices }, { choices: true, colors: activeGate.lanes.map(l => LANE_COLORS[l]) }); sfx('power'); }
    if (dist <= 0 && state === 'run') answerGate(activeGate);
  }
  for (const o of obstacles) if (o.roll) {
    const x = o.roll.x0 + Math.sin(t * 1.9 + o.roll.ph) * LANE / 2;
    o.roll.spin.rotation.z -= (x - o.x) / 0.52; o.x = o.obj.position.x = x;
  }
  // coins
  const magnet = P.magnetT > 0;
  for (let i = coins.length - 1; i >= 0; i--) {
    const c = coins[i];
    if (c.z > P.z + 25) continue;
    const dx = P.x - c.x, dy = P.y + 0.9 - (c.y + 0.45), dz = P.z - c.z, d2 = dx * dx + dy * dy + dz * dz;
    if (magnet && d2 < 110 && d2 > 0.3) { const d = Math.sqrt(d2), k = Math.min(1, 34 * dt / d); c.x += dx * k; c.y += dy * k; c.z += dz * k; }
    if (state !== 'dead' && Math.abs(dz) < 1.2 && Math.abs(dx) < 1.1 && Math.abs(dy) < 1.5 || (magnet && d2 < 1.5)) {
      coins.splice(i, 1);
      const v = P.dblT > 0 ? 2 : 1; P.coins += v; P.score += 10 * v * Math.min(1 + quiz.stats.streak, 8);
      sfx('coin'); fx.burst(_p.set(c.x, c.y + 0.5, c.z), { color: 0xffd34d, count: 6, speed: 3, size: 0.3, life: 0.4 });
    }
  }
  writeCoins(t);
  // pickups
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i]; p.obj.rotation.y = t * 2.5; p.obj.position.y = 1.4 + Math.sin(t * 3 + p.z) * 0.2;
    if (Math.abs(p.z - P.z) < 1.4 && Math.abs(p.x - P.x) < 1.5 && P.y < 2.5) {
      pickups.splice(i, 1); p.obj.visible = false; sfx('power'); flash('rgba(120,200,255,.6)');
      fx.burst(_p.set(p.x, 1.5, p.z), { color: p.kind === 'magnet' ? 0x4dc3ff : 0xffe14d, count: 50, speed: 7 });
      if (p.kind === 'magnet') { P.magnetT = 10; toast('Coin Magnet!', { size: 'small' }); } else { P.dblT = 10; toast('2x Double Coins!', { size: 'small' }); }
    }
  }
}

function updatePlayer(dt, t) {
  const running = state === 'run';
  // speed
  const base = DIFF.base + DIFF.gain * (1 - Math.exp(-elapsed / DIFF.ramp));
  let target = running ? (base + (P.boostT > 0 ? 11 : 0)) * (P.stumbleT > 0 ? 0.55 : 1) : state === 'countdown' ? 0 : 0;
  P.speed = damp(P.speed, target, running ? 3 : 1.6, dt);
  P.z -= P.speed * dt; P.dist += P.speed * dt;
  if (running) elapsed += dt;
  P.boostT -= dt; P.stumbleT -= dt; P.inv -= dt; P.magnetT -= dt; P.dblT -= dt; P.buffer -= dt;
  // input
  if (running) {
    if (input.pressed('ArrowLeft') || input.pressed('KeyA')) changeLane(-1);
    if (input.pressed('ArrowRight') || input.pressed('KeyD')) changeLane(1);
    if (input.pressed('ArrowUp') || input.pressed('KeyW') || input.pressed('Space')) jump();
    if (input.pressed('ArrowDown') || input.pressed('KeyS')) slide();
    if (P.buffer > 0 && P.y <= 0.05) { P.buffer = 0; jump(); }
  }
  // lateral + vertical
  const tx = P.lane * LANE, px = P.x; P.x = damp(P.x, tx, 14, dt); const vx = (P.x - px) / Math.max(dt, 1e-4);
  P.roll = damp(P.roll, clamp(-vx * 0.035, -0.5, 0.5), 10, dt);
  const was = P.y > 0.05;
  P.vy -= 40 * dt; P.y += P.vy * dt;
  if (P.y <= 0) {
    P.y = 0; P.vy = 0;
    if (was) { sfx('land'); P.squash = 0.25; fx.burst(_p.set(P.x, 0.2, P.z), { color: 0xe8c9a0, count: 14, speed: 4, size: 0.55, life: 0.5, gravity: -1 }); if (P.afterSlide) { P.afterSlide = false; P.slideT = 0.7; } }
  }
  P.slideT -= dt; P.squash = damp(P.squash, 0, 9, dt);
  const sliding = P.slideT > 0 && P.y < 0.05;
  // collisions
  if (running) {
    const h = sliding ? 0.85 : 1.75, y0 = P.y + 0.12, y1 = P.y + h;
    for (const o of obstacles) {
      if (o.dead || Math.abs(o.z - P.z) > o.hd + 0.4 || Math.abs(o.x - P.x) > (o.hw ?? 1.25 + 0.3)) continue;
      if (y0 < o.y1 && y1 > o.y0) {
        if (o.kind === 'river' && P.boostT > 0) continue;
        if (P.boostT > 0 && o.kind !== 'river') smash(o); else if (P.inv <= 0) hurt(o.kind);
      }
    }
  }
  // visuals
  root.position.set(P.x, P.y, P.z);
  root.userData.blob.position.y = 0.05 - P.y; root.userData.blob.scale.setScalar(1 / (1 + P.y * 0.3));
  body.rotation.z = P.roll;
  body.rotation.x = sliding ? 0.95 : damp(body.rotation.x, 0, 12, dt);
  body.scale.set(1 + P.squash * 0.5, 1 - P.squash, 1 + P.squash * 0.5);
  body.visible = P.inv <= 0 || Math.floor(t * 18) % 2 === 0 || state === 'dead';
  if (state === 'finish' || state === 'dead') { /* anim set elsewhere */ }
  else if (P.y > 0.05) setAnim('jump', { once: true });
  else if (sliding) setAnim('crouch');
  else if (state === 'run') setAnim('sprint', { speed: clamp(P.speed / 20, 0.8, 1.7) });
  else setAnim('idle');
  body.userData.mixer?.update(dt);
  // trail
  dustT -= dt;
  if (running && P.y < 0.05 && dustT <= 0) { dustT = 0.05; fx.burst(_p.set(P.x + rand(-0.2, 0.2), 0.15, P.z + 0.3), { color: 0xd9b38c, count: 2, speed: 1.5, size: 0.5, life: 0.55, gravity: -1.2 }); }
  if (P.boostT > 0) fx.burst(_p.set(P.x + rand(-0.8, 0.8), rand(0.3, 2), P.z + rand(0.5, 2)), { color: 0xff9a3d, count: 2, speed: 2, size: 0.45, life: 0.35, gravity: 0 });
}

function updateCamera(dt, t) {
  const fin = state === 'finish', dead = state === 'dead';
  let cx, cy, cz, lx, ly, lz;
  if (fin) {
    camAng = Math.min(Math.PI * 0.9, camAng + dt * 0.8);
    cx = P.x + Math.sin(camAng) * 8; cy = 3.2; cz = P.z + Math.cos(camAng) * 8; lx = P.x; ly = 1.4; lz = P.z;
    camera.position.set(damp(camera.position.x, cx, 4, dt), damp(camera.position.y, cy, 4, dt), damp(camera.position.z, cz, 4, dt)); camera.lookAt(lx, ly, lz);
  } else {
    cx = P.x * 0.6; cy = 4.4 + P.y * 0.35; cz = P.z + 8.8 - (P.boostT > 0 ? 1.2 : 0);
    camera.position.set(damp(camera.position.x, cx, 8, dt), damp(camera.position.y, cy, 6, dt), damp(camera.position.z, cz, dead ? 3 : 10, dt));
    camera.lookAt(P.x * 0.4, 1.6 + P.y * 0.3, P.z - 12); camera.rotateZ(P.roll * 0.35);
  }
  const wantFov = 62 + (P.speed - 19) * 0.45 + (P.boostT > 0 ? 12 : 0);
  camera.fov = damp(camera.fov, wantFov, 4, dt); camera.updateProjectionMatrix();
  shakeUpdate(camera, dt);
}

function updateHud() {
  hud('lives', '<i class="rg-heart"></i>'.repeat(Math.max(0, P.lives)) + '<i class="rg-heart off"></i>'.repeat(Math.max(0, DIFF.lives - P.lives)));
  hud('coins', `Coins ${P.coins}`);
  hud('dist', `Distance ${Math.round(P.dist)} m`);
  const mult = Math.min(1 + quiz.stats.streak, 8);
  hud('combo', `Combo x${mult}`).style.opacity = mult > 1 ? 1 : 0.5;
  hud('score', `Score ${Math.round(P.score + P.dist).toLocaleString()}`);
  const pw = (P.magnetT > 0 ? `<span>${Math.ceil(P.magnetT)}s</span>` : '') + (P.dblT > 0 ? `<span>2x ${Math.ceil(P.dblT)}s</span>` : '') + (P.boostT > 0 ? `<span>BOOST</span>` : '');
  if (pwEl.innerHTML !== pw) pwEl.innerHTML = pw;
  const qp = `Question ${Math.min(asked + (activeGate ? 1 : 0), TOTAL_Q)} / ${TOTAL_Q}<div><i style="width:${asked / TOTAL_Q * 100}%"></i></div>`;
  if (qpEl.innerHTML !== qp) qpEl.innerHTML = qp;
}

world.onUpdate((dt, t) => {
  if (state === 'load') return;
  if (state === 'intro') {
    const a = t * 0.35;
    camera.position.set(Math.sin(a) * 9, 3.4 + Math.sin(t * 0.5) * 0.6, Math.cos(a) * 9 + P.z); camera.lookAt(0, 1.3, P.z);
    body.userData.mixer?.update(dt); world.followShadow(root.position); world.sun.position.copy(root.position).add(sunOff);
    writeCoins(t); backdrop.position.z = P.z; return;
  }
  if (state === 'dead') { endT += dt; if (endT > 1.9 && !P.ended) { P.ended = true; showEnd(false); } }
  if (state === 'finish') {
    endT += dt;
    if (Math.random() < dt * 6) fx.burst(_p.set(P.x + rand(-8, 8), rand(5, 12), P.z - rand(0, 10)), { color: pick([0xffd34d, 0xff5c8a, 0x5cd6ff, 0x7dff6b, 0xc77dff]), count: 70, speed: 9, size: 0.5, gravity: 6, life: 1.3 });
    if (endT > 3.8 && !P.ended) { P.ended = true; showEnd(true); }
  }
  updatePlayer(dt, t);
  if (state === 'run' && finishZ != null && P.z <= finishZ) finishRun();
  updateWorld(dt, t);
  updateCamera(dt, t);
  world.followShadow(root.position); world.sun.position.copy(root.position).add(sunOff);
  backdrop.position.z = P.z; backdrop.position.x = P.x * 0.9;
  updateHud();
});

// ---------- boot ----------
window.DBG = {
  P, world, chunks, get DIFF() { return DIFF; }, obstacles: () => obstacles, coins, quiz,
  get state() { return state; }, get gate() { return activeGate; },
  askNow() { pendingGate = true; }, setLives(n) { P.lives = n; }, godmode() { P.inv = 1e9; },
  fastForward(sec) { elapsed += sec; }, finishNow() { finishZ = P.z - 5; },
};
await loadAll();
buildCoins();
await buildPlayer();
for (let i = 0; i < NCH; i++) { const c = makeChunk(); chunks.push(c); genChunk(c, 30 - i * CH, genCount++); }
document.querySelector('.rg-loading').remove();
state = 'intro';
world.start();
const picked = await showIntro({
  pickers: [{ game: 'runner', slot: 'runner', label: 'Choose your runner', options: characterOptions(thumb) }],
  title: 'Lane Legends', tagline: 'Sprint through the jungle temple. Run through the right answer arch!', music: 'adventure', color: '#ffb020',
  howto: ['Dodge logs, rocks and crates: <b>jump</b> over low ones, <b>slide</b> under gates, swerve around tall blocks', 'Every ~15 seconds a question appears: run through the <b>arch with the right answer</b>', 'Right answer = boost, smash-through speed and a coin shower. Wrong = stumble', 'Reach the finish line after ' + TOTAL_Q + ' questions before your hearts run out'],
  controls: ['<b>← → / A D</b> change lane', '<b>↑ / W / Space</b> jump', '<b>↓ / S</b> slide (or drop fast in the air)', '<b>Touch:</b> swipe any direction'],
  levels: {
    easy: 'Slower run, 5 hearts, and 2 answers to choose from.',
    medium: 'The run speeds up as you go. 3 hearts.',
    hard: 'Fast from the start, 3 hearts, and logs that <b>roll between two lanes</b>: jump them or take the open lane.',
  },
});
DIFF = byLevel(
  { base: 16, gain: 8, ramp: 180, rows: 60, lives: 5, pickup: 0.2, answers: 2, roll: false },
  DIFF,
  { base: 23, gain: 11, ramp: 70, rows: 15, lives: 3, pickup: 0.1, answers: 3, roll: true });
P.lives = DIFF.lives;
if (picked.runner !== runnerId) { await setRunner(picked.runner); setAnim('idle'); }
state = 'countdown';
camera.position.set(0, 4.4, P.z + 8.8);
input.clearPresses();
await countdown();
input.clearPresses();
state = 'run';
