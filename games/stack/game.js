// Sky Stack: 3D tower stacking. Drop sliding blocks, slice overhangs, answer supply-drop questions for power-ups.
import { THREE, createWorld, model, fit, createInput, createParticles, damp, lerp, clamp, rand, pick, preload, el, shake, shakeUpdate } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, wait, byLevel, getLevel } from '../../shared/quiz.js';
import { sfx, unlockAudio, isMuted } from '../../shared/audio.js';

const H = 1, BASE = 6, R = 7.5, HOVER = 2.6, Q_EVERY = 5, Q_MAX = 15, TY = -190;
const SWING_FROM = 10, SWING_EVERY = 4, ROPE = 12; // Hard: which blocks swing, and the rope length

const world = createWorld({ sky: [0x2f7de1, 0xbfe6ff], fog: [0xbfe6ff, 130, 560], shadowSize: 16, fov: 50, envIntensity: 0.7, far: 1800, bloom: { strength: 0.3, radius: 0.6, threshold: 0.9 } });
const { scene, camera, sun, hemi } = world;
const input = createInput({ joystick: false });
const fx = createParticles(world, 1800);
const quiz = createQuiz(world);
const LOW = world.low;

// ---------- state ----------
const blocks = [];            // placed blocks (index 0 = base)
const debris = [];
const rings = [];
let cur = null;               // sliding block
let phase = 'loading';        // loading | intro | slide | drop | ask | over
let streak = 0, bonus = 0, wob = 0, wobTarget = 0, dropT = 0, readyAt = 0, fovKick = 0;
let slowLeft = 0, fastLeft = 0, autoLeft = 0, chances = 1, tap = false;
let camTY = 0, crate = null;
let bestKey = 'rg.stack.best', best = 0; // one best height per level, set after the start card
const height = () => blocks.length - 1;
const score = () => height() + bonus;
const tolNow = () => { const [floor, start] = byLevel([0.25, 0.45], [0.12, 0.3], [0.15, 0.26]); return Math.max(floor, start - height() * 0.002); };
const speedNow = () => { const [start, step, top] = byLevel([4, 0.05, 8], [5.5, 0.09, 12], [7, 0.11, 14]); return Math.min(start + height() * step, top) * powerSpeed(); };
const powerSpeed = () => (slowLeft > 0 ? 0.6 : 1) * (fastLeft > 0 ? 1.3 : 1);

addEventListener('pointerdown', e => { if (!e.target.closest('.rg-overlay,.rg-top,button,a')) tap = true; });

// ---------- audio: rising chime for perfect drops ----------
let actx;
function chime(n) {
  if (isMuted()) return;
  unlockAudio(); actx ??= new (window.AudioContext || window.webkitAudioContext)(); actx.resume?.();
  const steps = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24], f = 523.25 * 2 ** (steps[Math.min(n - 1, steps.length - 1)] / 12), t = actx.currentTime;
  [[f, 'sine', 0.22], [f * 2, 'triangle', 0.1], [f * 3, 'sine', 0.04]].forEach(([fr, type, vol]) => {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = fr; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.75);
  });
}

// ---------- sky cycle ----------
const C = v => new THREE.Color(v);
const STOPS = [
  { h: 0, top: C(0x2f7de1), bot: C(0xbfe6ff), sun: C(0xfff1d6), si: 2.0, hi: 0.9 },
  { h: 18, top: C(0x3d6fd0), bot: C(0xffd9a8), sun: C(0xffd9a0), si: 1.8, hi: 0.8 },
  { h: 34, top: C(0x4b3a8f), bot: C(0xff9a5c), sun: C(0xffa56a), si: 1.4, hi: 0.65 },
  { h: 56, top: C(0x0b1236), bot: C(0x2f2f6e), sun: C(0x9db4ff), si: 0.8, hi: 0.4 },
  { h: 85, top: C(0x02030c), bot: C(0x10163a), sun: C(0x8aa0ff), si: 0.6, hi: 0.35 },
];
const tmpTop = new THREE.Color(), tmpBot = new THREE.Color();
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
function skyAt(h) {
  let i = 0; while (i < STOPS.length - 2 && h > STOPS[i + 1].h) i++;
  const a = STOPS[i], b = STOPS[i + 1], k = smooth(a.h, b.h, h);
  tmpTop.copy(a.top).lerp(b.top, k); tmpBot.copy(a.bot).lerp(b.bot, k);
  world.setSky(tmpTop, tmpBot);
  sun.color.copy(a.sun).lerp(b.sun, k); sun.intensity = lerp(a.si, b.si, k); hemi.intensity = lerp(a.hi, b.hi, k);
  const night = smooth(36, 62, h); starMat.opacity = night; moon.material.opacity = night;
}
const starGeo = new THREE.BufferGeometry(), sp = [];
for (let i = 0; i < 700; i++) { const v = new THREE.Vector3(rand(-1, 1), rand(-0.3, 1), rand(-1, 1)).normalize().multiplyScalar(900); sp.push(v.x, v.y, v.z); }
starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
const stars = new THREE.Points(starGeo, starMat); stars.frustumCulled = false;
const moon = new THREE.Mesh(new THREE.SphereGeometry(34, 24, 16), new THREE.MeshBasicMaterial({ color: 0xfff6d8, transparent: true, opacity: 0, fog: false, depthWrite: false, toneMapped: false }));
moon.position.set(-380, 300, -520);
const starsG = new THREE.Group(); starsG.add(stars, moon); scene.add(starsG);

// ---------- island + tower pedestal ----------
const floaters = [];
const island = new THREE.Group(); island.position.y = -0.6; scene.add(island);
{
  const soil = new THREE.MeshStandardMaterial({ color: 0x7a5636, roughness: 1, flatShading: true });
  const grass = new THREE.MeshStandardMaterial({ color: 0x5fb94a, roughness: 0.9 });
  const top = new THREE.Mesh(new THREE.CylinderGeometry(12, 11, 1.6, 28), [soil, grass, soil]); top.position.y = -0.8; top.receiveShadow = true; top.castShadow = true;
  const rock = new THREE.Mesh(new THREE.ConeGeometry(11, 20, 8), new THREE.MeshStandardMaterial({ color: 0x8a8f9a, roughness: 1, flatShading: true }));
  rock.rotation.x = Math.PI; rock.position.y = -1.6 - 10; rock.castShadow = true;
  island.add(top, rock);
  for (let i = 0; i < 7; i++) { // floating rock chunks
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(0.7, 1.8), 0), new THREE.MeshStandardMaterial({ color: 0x9a9fa8, flatShading: true, roughness: 1 }));
    const a = rand(0, 6.28), r = rand(14, 22); m.position.set(Math.cos(a) * r, rand(-14, 2), Math.sin(a) * r); m.userData = { a, r, y: m.position.y, s: rand(0.3, 0.8) }; island.add(m); floaters.push(m);
  }
}
const pedestal = new THREE.Mesh(new THREE.BoxGeometry(BASE + 2, 0.6, BASE + 2), new THREE.MeshStandardMaterial({ color: 0x59616e, roughness: 0.7 }));
pedestal.position.y = -0.3; pedestal.receiveShadow = pedestal.castShadow = true; scene.add(pedestal);

// ---------- clouds (one instanced mesh) ----------
const puffs = [];
const cloudMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.93, depthWrite: false }), 260);
cloudMesh.frustumCulled = false; scene.add(cloudMesh);
{
  const layers = LOW ? 5 : 9, per = LOW ? 3 : 5;
  for (let L = 0; L < layers; L++) for (let c = 0; c < per; c++) {
    const a = rand(0, 6.28), r = rand(38, 62), y = 13 + L * 14 + rand(-2, 2), spd = rand(0.4, 1.2) / r;
    for (let p = 0; p < 5 && puffs.length < 260; p++) puffs.push({ a: a + rand(-7, 7) / r, r: r + rand(-3, 3), y: y + rand(-1, 1), s: rand(4, 7.5), spd });
  }
  cloudMesh.count = puffs.length;
}
const dummy = new THREE.Object3D();
/** Clouds circle the tower, always farther out than the camera, so none can pass in front of it. */
function updateClouds(dt) {
  const out = viewDist() - 20;
  puffs.forEach((p, i) => {
    p.a += p.spd * dt;
    dummy.position.set(Math.cos(p.a) * (p.r + out), p.y, Math.sin(p.a) * (p.r + out)); dummy.rotation.y = -p.a; dummy.scale.set(p.s * 0.9, p.s * 0.55, p.s); dummy.updateMatrix(); cloudMesh.setMatrixAt(i, dummy.matrix);
  });
  cloudMesh.instanceMatrix.needsUpdate = true;
}
const viewDist = () => Math.max(20, 12 / (0.466 * camera.aspect)); // camera to tower: farther back on tall phone screens

// ---------- town far below ----------
const cars = [];
async function buildTown() {
  const names = { 'nature-kit': ['tree_default', 'tree_pineTallA', 'tree_oak', 'tree_fat', 'tree_detailed', 'tent_smallClosed', 'tent_detailedClosed', 'rock_largeA', 'plant_bushLarge', 'flower_redA', 'flower_yellowB', 'flower_purpleA', 'mushroom_redGroup'], 'car-kit': ['sedan', 'taxi', 'van', 'suv', 'truck', 'ambulance', 'police', 'delivery', 'hatchback-sports', 'firetruck', 'box'] };
  await preload(Object.entries(names).flatMap(([kit, list]) => list.map(n => [kit, n])));
  const ground = new THREE.Mesh(new THREE.CircleGeometry(430, 48), new THREE.MeshStandardMaterial({ color: 0x6fbf55, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = TY; scene.add(ground);
  const mt = new THREE.MeshStandardMaterial({ color: 0x6c8fa8, flatShading: true, roughness: 1 });
  for (let i = 0; i < 14; i++) { const a = i / 14 * 6.28 + rand(-.1, .1), h = rand(60, 140), m = new THREE.Mesh(new THREE.ConeGeometry(rand(50, 90), h, 6), mt); m.position.set(Math.cos(a) * 380, TY + h / 2 - 3, Math.sin(a) * 380); scene.add(m); }
  // roads
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x353a45, roughness: 0.95 });
  const roads = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.2, 1), roadMat, 18), M = new THREE.Matrix4();
  let n = 0;
  for (let k = -4; k <= 4; k++) {
    M.compose(new THREE.Vector3(0, TY + 0.1, k * 28), new THREE.Quaternion(), new THREE.Vector3(250, 1, 8)); roads.setMatrixAt(n++, M);
    M.compose(new THREE.Vector3(k * 28, TY + 0.1, 0), new THREE.Quaternion(), new THREE.Vector3(8, 1, 250)); roads.setMatrixAt(n++, M);
  }
  scene.add(roads);
  // houses (instanced walls + roofs)
  const lots = [];
  for (let i = -4; i < 4; i++) for (let j = -4; j < 4; j++) { const cx = i * 28 + 14, cz = j * 28 + 14; if (Math.hypot(cx, cz) < 125 && (!LOW || (i + j) % 2 === 0)) lots.push([cx, cz]); }
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.8 }), lots.length);
  const roofGeo = new THREE.ConeGeometry(1, 1, 4); roofGeo.rotateY(Math.PI / 4);
  const roofs = new THREE.InstancedMesh(roofGeo, new THREE.MeshStandardMaterial({ roughness: 0.7 }), lots.length);
  const wallCols = [0xf4e3c1, 0xf2b5a0, 0xb8d8f0, 0xf7e08a, 0xcfe8b8, 0xe6c3e8], roofCols = [0xb5412f, 0x7a4a2a, 0x3d5a80, 0x8a3b3b];
  const col = new THREE.Color();
  lots.forEach(([cx, cz], i) => {
    const w = rand(9, 12), d = rand(9, 12), h = rand(6, 9), rh = rand(4, 6), q = new THREE.Quaternion();
    M.compose(new THREE.Vector3(cx + rand(-2, 2), TY + h / 2, cz + rand(-2, 2)), q, new THREE.Vector3(w, h, d));
    walls.setMatrixAt(i, M); walls.setColorAt(i, col.set(pick(wallCols)));
    const p = new THREE.Vector3().setFromMatrixPosition(M);
    M.compose(p.setY(TY + h + rh / 2), q, new THREE.Vector3(w * 0.78, rh, d * 0.78)); roofs.setMatrixAt(i, M); roofs.setColorAt(i, col.set(pick(roofCols)));
  });
  scene.add(walls, roofs);
  // trees, tents, cars from the Kenney kits
  const trees = await Promise.all(['tree_default', 'tree_pineTallA', 'tree_oak', 'tree_fat'].map(nm => model('nature-kit', nm, { shadows: false })));
  const tents = await Promise.all(['tent_smallClosed', 'tent_detailedClosed'].map(nm => model('nature-kit', nm, { shadows: false })));
  const nTrees = LOW ? 14 : 30;
  for (let i = 0; i < nTrees; i++) {
    const [cx, cz] = pick(lots), o = fit(pick(trees).clone(), rand(10, 15)); o.position.set(cx + pick([-1, 1]) * rand(8, 11), TY, cz + pick([-1, 1]) * rand(8, 11)); scene.add(o);
  }
  for (let i = 0; i < 5; i++) { const [cx, cz] = pick(lots), o = fit(pick(tents).clone(), 8); o.position.set(cx + 10, TY, cz - 10); o.rotation.y = rand(0, 6); scene.add(o); }
  const carNames = ['sedan', 'taxi', 'van', 'suv', 'truck', 'ambulance', 'police', 'delivery', 'hatchback-sports', 'firetruck'];
  for (let i = 0; i < (LOW ? 5 : 11); i++) {
    const o = fit((await model('car-kit', carNames[i % carNames.length], { shadows: false })), 7, 'z'), alongX = i % 2 === 0, line = (i % 7 - 3) * 28, dir = i % 3 === 0 ? -1 : 1;
    const c = { o, alongX, line: line + dir * 2.2, dir, pos: rand(-110, 110), spd: rand(10, 18) }; scene.add(o); cars.push(c);
  }
  // tiny trees on the island
  const ip = ['tree_default', 'tree_pineTallA', 'tree_oak', 'tree_fat', 'tree_detailed'], extras = ['rock_largeA', 'plant_bushLarge', 'flower_redA', 'flower_yellowB', 'flower_purpleA', 'mushroom_redGroup'];
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * 6.28 + rand(-.2, .2), r = rand(7.5, 10.5), o = fit(await model('nature-kit', ip[i % ip.length]), rand(3.5, 6));
    o.position.set(Math.cos(a) * r, -0.6, Math.sin(a) * r); o.rotation.y = rand(0, 6); scene.add(o);
  }
  for (let i = 0; i < 14; i++) {
    const a = rand(0, 6.28), r = rand(5.5, 11), nm = pick(extras), o = fit(await model('nature-kit', nm), nm.startsWith('rock') ? rand(1, 1.8) : rand(0.6, 1.2));
    o.position.set(Math.cos(a) * r, -0.6, Math.sin(a) * r); o.rotation.y = rand(0, 6); scene.add(o);
  }
}
function updateCars(dt) {
  for (const c of cars) {
    c.pos += c.dir * c.spd * dt; if (Math.abs(c.pos) > 125) c.pos = -Math.sign(c.pos) * 125;
    if (c.alongX) { c.o.position.set(c.pos, TY + 0.2, c.line); c.o.rotation.y = c.dir > 0 ? Math.PI / 2 : -Math.PI / 2; }
    else { c.o.position.set(c.line, TY + 0.2, c.pos); c.o.rotation.y = c.dir > 0 ? 0 : Math.PI; }
  }
}

// ---------- blocks ----------
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const blockMat = i => new THREE.MeshPhysicalMaterial({ color: new THREE.Color().setHSL(((i * 7 + 200) % 360) / 360, 0.75, 0.58), roughness: 0.28, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12 });
function mkMesh(mat) { const m = new THREE.Mesh(unitBox, mat); m.castShadow = m.receiveShadow = true; scene.add(m); return m; }
function addBlock(i, x, z, w, d) {
  const b = { i, x, z, w, d, vw: w, vd: d, sq: 0, sv: 0, mesh: mkMesh(blockMat(i)) };
  blocks.push(b); return b;
}
const guide = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false, toneMapped: false }));
guide.rotation.x = -Math.PI / 2; scene.add(guide);

function refreshBlocks(dt, t) {
  const n = blocks.length;
  for (const b of blocks) {
    b.vw = damp(b.vw, b.w, 9, dt); b.vd = damp(b.vd, b.d, 9, dt);
    b.sv += (-320 * b.sq - 15 * b.sv) * dt; b.sq += b.sv * dt;
    const sy = H * (1 - b.sq), off = wob * 0.5 * (b.i / n) ** 1.5;
    b.mesh.scale.set(b.vw * (1 + b.sq * 0.3), sy, b.vd * (1 + b.sq * 0.3));
    b.mesh.position.set(b.x + off * Math.sin(t * 8 + b.i * 0.35), b.i * H + sy / 2, b.z + off * 0.6 * Math.cos(t * 7 + b.i * 0.3));
  }
}

function spawn() {
  const top = blocks[blocks.length - 1], n = blocks.length, axis = n % 2 ? 'x' : 'z';
  cur = { i: n, axis, w: top.w, d: top.d, c: top[axis], o: top[axis === 'x' ? 'z' : 'x'], p: rand(0, 1) < 0.5 ? -R : R, dir: 0, mesh: mkMesh(blockMat(n)) };
  cur.dir = cur.p < 0 ? 1 : -1;
  cur.swing = byLevel(false, false, n >= SWING_FROM && (n - SWING_FROM) % SWING_EVERY === 0); cur.t = cur.dir * -Math.PI / 2;
  cur.mesh.scale.set(cur.w, H, cur.d); cur.pop = 0;
  placeCur(HOVER);
  if (cur.swing) toast('Swinging block!', { size: 'small', color: '#ffe14d' });
  input.clearPresses(); tap = false; readyAt = performance.now() + 250;
}
/** Where the block hangs above the tower. A swinging block follows the arc of its ropes. */
const hangY = bob => HOVER + bob + (cur.swing ? ROPE - Math.sqrt(ROPE * ROPE - cur.p * cur.p) : 0);
const ropeGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 8), ropeMat = new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0x6a5320, roughness: 0.6 });
const ropes = [-1, 1].map(() => { const m = new THREE.Mesh(ropeGeo, ropeMat); m.visible = false; scene.add(m); return m; });
const beam = new THREE.Mesh(unitBox, new THREE.MeshStandardMaterial({ color: 0x59616e, roughness: 0.7 })); beam.visible = false; scene.add(beam);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
/** Two ropes, one at each side of the swinging block, hang from a fixed beam high above the tower. */
function updateRopes() {
  const on = beam.visible = !!cur?.swing && phase === 'slide';
  if (on) { const x = cur.axis === 'x'; beam.position.set(x ? cur.c : cur.o, cur.i * H + H + HOVER + ROPE, x ? cur.o : cur.c); beam.scale.set(x ? cur.w + 0.6 : 0.5, 0.4, x ? 0.5 : cur.d + 0.6); }
  ropes.forEach((m, i) => {
    m.visible = on; if (!on) return;
    const e = (i ? 1 : -1) * cur[cur.axis === 'x' ? 'w' : 'd'] * 0.42, x = cur.axis === 'x';
    _a.copy(cur.mesh.position); _a.y += H / 2; _a[cur.axis] += e;
    _b.set(x ? cur.c + e : cur.o, cur.i * H + H + HOVER + ROPE, x ? cur.o : cur.c + e);
    m.position.copy(_a).lerp(_b, 0.5); m.scale.y = _a.distanceTo(_b); m.quaternion.setFromUnitVectors(UP, _b.sub(_a).normalize());
  });
}
function placeCur(yOff) {
  const w = cur.axis === 'x';
  cur.mesh.position.set(w ? cur.c + cur.p : cur.o, cur.i * H + H / 2 + yOff, w ? cur.o : cur.c + cur.p);
}

// ---------- effects ----------
const ringGeo = new THREE.RingGeometry(0.88, 1, 64); ringGeo.rotateX(-Math.PI / 2);
function ring(pos, size, color) {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  m.position.copy(pos); scene.add(m); rings.push({ m, t: 0, size });
}
const _v = new THREE.Vector3();
function floatText(text, pos, color = '#fff') {
  _v.copy(pos).project(camera);
  const e = el('div', 'fx-float', text); e.style.color = color;
  e.style.left = (_v.x * 0.5 + 0.5) * innerWidth + 'px'; e.style.top = (-_v.y * 0.5 + 0.5) * innerHeight + 'px';
  document.body.append(e); setTimeout(() => e.remove(), 1000);
}
const comboEl = document.getElementById('combo');
function showCombo() {
  if (streak < 2) { comboEl.classList.remove('show'); return; }
  comboEl.innerHTML = `×${streak}<small>PERFECT COMBO</small>`;
  comboEl.classList.remove('show'); void comboEl.offsetWidth; comboEl.classList.add('show');
}
function addDebris(mat, x, y, z, sx, sz, vx, vz, spin = 3) {
  const m = new THREE.Mesh(unitBox, mat); m.castShadow = true; m.scale.set(sx, H, sz); m.position.set(x, y, z); scene.add(m);
  debris.push({ m, vx, vy: rand(1, 4), vz, wx: rand(-spin, spin), wy: rand(-spin, spin), wz: rand(-spin, spin), life: 6 });
}
function updateDebris(dt) {
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i]; d.vy -= 30 * dt; d.life -= dt;
    d.m.position.x += d.vx * dt; d.m.position.y += d.vy * dt; d.m.position.z += d.vz * dt;
    d.m.rotation.x += d.wx * dt; d.m.rotation.y += d.wy * dt; d.m.rotation.z += d.wz * dt;
    if (d.life <= 0 || d.m.position.y < camTY - 60) { scene.remove(d.m); debris.splice(i, 1); }
  }
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i]; r.t += dt; const k = r.t / 0.7;
    r.m.scale.setScalar(r.size * (1 + (1 - (1 - k) ** 3) * 3)); r.m.material.opacity = Math.max(0, 1 - k);
    if (k >= 1) { scene.remove(r.m); r.m.material.dispose(); rings.splice(i, 1); }
  }
}

// ---------- landing / slicing ----------
function land() {
  const top = blocks[blocks.length - 1], ax = cur.axis, od = ax === 'x' ? 'z' : 'x', sz = k => k === 'x' ? 'w' : 'd';
  const tc = top[ax], ts = top[sz(ax)], cc = cur.c + cur.p, cs = cur[sz(ax)];
  const t0 = tc - ts / 2, t1 = tc + ts / 2, c0 = cc - cs / 2, c1 = cc + cs / 2, lo = Math.max(t0, c0), hi = Math.min(t1, c1);
  if (hi - lo < 0.06) return fail();
  let perfect = Math.abs(cc - tc) <= tolNow(), auto = false;
  if (!perfect && autoLeft > 0) { perfect = true; auto = true; autoLeft--; }
  const nb = addBlock(cur.i, top.x, top.z, cur.w, cur.d);
  nb.mesh.material.dispose(); nb.mesh.material = cur.mesh.material; scene.remove(nb.mesh); nb.mesh = cur.mesh;
  const mat = cur.mesh.material, y = cur.i * H + H / 2;
  if (perfect) {
    nb[ax] = tc; streak++;
    if (streak >= 3) { nb.w = Math.min(BASE, nb.w + 0.3); nb.d = Math.min(BASE, nb.d + 0.3); }
  } else {
    streak = 0;
    nb[ax] = (lo + hi) / 2; nb[sz(ax)] = hi - lo;
    const over = c1 > t1, a0 = over ? t1 : c0, a1 = over ? c1 : t0, L = a1 - a0, mid = (a0 + a1) / 2, dir = over ? 1 : -1, other = cur[sz(od)];
    addDebris(mat, ax === 'x' ? mid : top.x, y, ax === 'x' ? top.z : mid, ax === 'x' ? L : other, ax === 'x' ? other : L, ax === 'x' ? dir * rand(1.5, 3.5) : rand(-0.8, 0.8), ax === 'x' ? rand(-0.8, 0.8) : dir * rand(1.5, 3.5));
    fx.burst(_v.set(ax === 'x' ? mid : top.x, y, ax === 'x' ? top.z : mid), { color: mat.color, count: 16, speed: 4, size: 0.3, life: 0.6, gravity: 6 });
    shake(clamp(L * 0.1, 0, 0.45)); sfx('stack');
    if (L > 0.5) floatText(`-${L.toFixed(1)}`, _v.set(nb.x, y + 1.2, nb.z), '#ff9ab0');
  }
  nb.sq = 0.28; nb.sv = 0; nb.vw = cur.w; nb.vd = cur.d;
  const pos = new THREE.Vector3(nb.x, cur.i * H + H, nb.z), big = Math.max(nb.w, nb.d);
  if (perfect) {
    ring(pos, big * 0.75, mat.color); chime(streak); sfx('land');
    fx.burst(pos, { color: 0xffe14d, count: 34, speed: 6, size: 0.35, life: 0.8, gravity: 5 });
    floatText(auto ? '+AUTO PERFECT' : streak > 1 ? `+PERFECT ×${streak}` : '+PERFECT', pos.clone().setY(pos.y + 1), '#ffe14d');
    fovKick = Math.min(2 + streak * 0.6, 6); shake(0.06);
  } else fx.burst(pos, { color: 0xffffff, count: 12, speed: 2.5, size: 0.4, life: 0.7, gravity: -0.5 });
  showCombo();
  cur = null;
  if (slowLeft > 0) slowLeft--; if (fastLeft > 0) fastLeft--;
  if (height() > best) { best = height(); localStorage.setItem(bestKey, best); }
  if (height() % Q_EVERY === 0) supply(); else { spawn(); phase = 'slide'; }
}

async function fail() {
  phase = 'over'; streak = 0; showCombo();
  const m = cur.mesh; cur = null;
  debris.push({ m, vx: rand(-1, 1), vy: 0, vz: rand(-1, 1), wx: rand(-2, 2), wy: rand(-1, 1), wz: rand(-2, 2), life: 6 });
  wobTarget = 1; shake(0.7); sfx('hit'); sfx('boom'); toast('MISSED!', { color: '#ff7a8a' });
  await wait(1200);
  if (chances > 0) {
    chances--; phase = 'ask';
    const r = await quiz.ask({ title: 'Second chance', reward: 'Answer right to save your tower!' });
    if (r.correct) {
      wobTarget = 0; toast('Phew! Keep stacking!', { color: '#5dff8a' }); sfx('power');
      if (quiz.stats.correct + quiz.stats.wrong >= Q_MAX) return celebrate();
      await wait(500); spawn(); phase = 'slide'; return;
    }
  }
  collapse();
}

async function collapse() {
  phase = 'over'; wobTarget = 0; wob = 0; sfx('boom'); shake(0.9);
  const built = height(); // before the blocks fall: the student keeps the height they built
  for (const b of blocks.splice(Math.max(1, blocks.length - 18))) {
    addDebris(b.mesh.material, b.x, b.i * H + H / 2, b.z, b.w, b.d, rand(-6, 6), rand(-6, 6), 4); scene.remove(b.mesh);
  }
  toast('The tower fell!', { color: '#ff7a8a' });
  await wait(2300); finish(false, built);
}

async function celebrate() {
  phase = 'over'; cur && scene.remove(cur.mesh); cur = null; sfx('win'); toast('TOWER MASTER!', { size: 'huge', color: '#ffe14d' });
  const ty = blocks.length * H;
  for (let i = 0; i < 14; i++) {
    fx.burst(new THREE.Vector3(rand(-9, 9), ty + rand(2, 12), rand(-9, 9)), { color: new THREE.Color().setHSL(Math.random(), 1, 0.6), count: 80, speed: 13, size: 0.45, life: 1.3, gravity: 5 });
    shake(0.1); sfx('power'); await wait(260);
  }
  await wait(600); finish(true);
}

function finish(win, h = height()) {
  if (h > best) best = h; localStorage.setItem(bestKey, best);
  showResults({
    title: win ? 'Tower Master!' : 'Tower toppled!', score: h + bonus, stats: quiz.stats, win: win || quiz.stats.correct >= quiz.stats.wrong,
    lines: [`Tower height: <b>${h}</b> blocks`, bonus ? `Supply bonus: +${bonus}` : 'No supply bonus', `Best height: <b>${best}</b>`],
  });
}

// ---------- supply drop ----------
async function supply() {
  phase = 'ask';
  await wait(450);
  const ty = blocks.length * H;
  const g = new THREE.Group(), box = fit(await model('car-kit', 'box'), 2.4, 'y');
  const chute = new THREE.Mesh(new THREE.SphereGeometry(2.2, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xff4d5e, roughness: 0.6, side: THREE.DoubleSide }));
  chute.position.y = 5; g.add(box, chute); g.position.set(0, ty + 26, 0); scene.add(g);
  crate = { g, chute, t: 0, y0: ty + 26, y1: ty + 3.2 };
  toast('SUPPLY DROP!', { color: '#ffd34d' }); sfx('whoosh');
  await wait(1250);
  sfx('land'); fx.burst(g.position, { color: 0xffd34d, count: 40, speed: 6 });
  const res = await quiz.ask({ title: 'Supply drop', reward: 'Right: pick a power-up + 5 bonus · Wrong: ' + byLevel('no power-up', 'faster blocks', 'faster blocks') });
  fx.burst(g.position.clone().setY(g.position.y + 1), { color: res.correct ? 0x5dff8a : 0xff6b6b, count: 50, speed: 8 });
  scene.remove(g); crate = null;
  if (res.correct) { bonus += 5; floatText('+5 BONUS', g.position.clone().setY(g.position.y + 2), '#5dff8a'); await pickPower(); }
  else if ((fastLeft = byLevel(0, 5, 5))) toast('Blocks slide faster!', { color: '#ff9a5c' });
  else toast('No power-up this time', { size: 'small' });
  if (quiz.stats.correct + quiz.stats.wrong >= Q_MAX) return celebrate();
  await wait(400); spawn(); phase = 'slide';
}

const POWERS = [
  { name: 'Wide block', desc: 'Tower top grows back to full width', apply() { const t = blocks[blocks.length - 1]; t.w = t.d = BASE; sfx('boost'); ring(new THREE.Vector3(t.x, blocks.length * H, t.z), 3, 0x66ccff); } },
  { name: 'Slow-mo', desc: 'Slower slider for the next 5 blocks', apply() { slowLeft = 5; sfx('power'); } },
  { name: 'Auto-perfect ×2', desc: 'Your next 2 drops snap perfectly', apply() { autoLeft += 2; sfx('power'); } },
];
function pickPower() {
  return new Promise(resolve => {
    world.paused = true;
    const ov = el('div', 'rg-overlay'), card = el('div', 'rg-qcard rg-pop'), grid = el('div', 'rg-choices');
    card.append(el('div', 'rg-qtitle', 'Choose your power-up!'));
    const pick1 = i => {
      removeEventListener('keydown', onKey); POWERS[i].apply(); ov.classList.add('out');
      setTimeout(() => { ov.remove(); world.paused = false; resolve(); }, 200);
    };
    POWERS.forEach((p, i) => { const b = el('button', `rg-choice c${i}`, `<span class="rg-key">${i + 1}</span><span><b>${p.name}</b><br><small>${p.desc}</small></span>`); b.onclick = () => pick1(i); grid.append(b); });
    const onKey = e => { const n = parseInt(e.key); if (n >= 1 && n <= 3) pick1(n - 1); };
    addEventListener('keydown', onKey);
    card.append(grid); ov.append(card); document.body.append(ov);
  });
}

// ---------- main loop ----------
function camera_(dt, t) {
  const ty = blocks.length * H; camTY = damp(camTY, ty, 2.6, dt);
  let tx, tyy, tz, lx = 0, ly, lz = 0;
  if (phase === 'intro' || phase === 'loading') {
    const a = t * 0.22; tx = Math.cos(a) * 32; tz = Math.sin(a) * 32; tyy = camTY + 12; ly = camTY + 3;
  } else {
    const ang = Math.PI / 4 + Math.sin(t * 0.13) * 0.42, D = viewDist();
    tx = Math.cos(ang) * D; tz = Math.sin(ang) * D; tyy = camTY + 8 + Math.min(height(), 60) * 0.22; ly = camTY + 1.6;
  }
  const r = phase === 'intro' ? 1.5 : 3.2;
  camera.position.x = damp(camera.position.x, tx, r, dt); camera.position.y = damp(camera.position.y, tyy, r, dt); camera.position.z = damp(camera.position.z, tz, r, dt);
  look.y = damp(look.y, ly, r, dt); camera.lookAt(look);
  shakeUpdate(camera, dt);
  fovKick = damp(fovKick, 0, 5, dt); camera.fov = 50 + fovKick; camera.updateProjectionMatrix();
  world.followShadow(_v.set(0, camTY, 0));
  starsG.position.copy(camera.position);
}
const look = new THREE.Vector3(0, 3, 0);

world.onUpdate((dt, t) => {
  const want = tap || input.pressed('Space'); tap = false;
  if (cur && (phase === 'intro' || phase === 'slide')) {
    const v = phase === 'intro' ? 4 : speedNow();
    if (cur.swing) { cur.t += Math.min(v * 1.25, 14 * powerSpeed()) / R * dt; cur.p = R * Math.sin(cur.t); } // fastest in the middle, never faster than the top slide speed
    else { cur.p += cur.dir * v * dt; if (Math.abs(cur.p) > R) { cur.p = Math.sign(cur.p) * R; cur.dir *= -1; } }
    cur.y = hangY(Math.sin(t * 3) * 0.08); placeCur(cur.y);
    if (phase === 'slide' && want && performance.now() > readyAt) { phase = 'drop'; dropT = 0; sfx('whoosh'); }
  }
  if (cur && phase === 'drop') {
    dropT += dt; const k = clamp(dropT / 0.12, 0, 1); placeCur((cur.swing ? cur.y : HOVER) * (1 - k * k));
    if (k >= 1) land();
  }
  // tower guide plate
  const top = blocks[blocks.length - 1];
  guide.visible = !!cur && phase !== 'drop' && phase !== 'over';
  if (top) { guide.position.set(top.x, blocks.length * H + 0.03, top.z); guide.scale.set(top.vw, top.vd, 1); }
  wob = damp(wob, wobTarget, 4, dt);
  refreshBlocks(dt, t); updateDebris(dt); updateClouds(dt); updateCars(dt);
  for (const f of floaters) { const u = f.userData; f.position.y = u.y + Math.sin(t * u.s + u.a) * 0.8; f.rotation.y += dt * 0.3; }
  if (crate) { crate.t += dt; const k = clamp(crate.t / 1.1, 0, 1); crate.g.position.y = lerp(crate.y0, crate.y1, 1 - (1 - k) ** 2); crate.g.rotation.y = Math.sin(t * 2) * 0.3; crate.chute.visible = k < 0.97; crate.chute.scale.setScalar(1 + Math.sin(t * 6) * 0.03); }
  updateRopes();
  camera_(dt, t);
  skyAt(camTY);

  hud('h', `Height <b>${height()}</b>`);
  hud('s', `Score <b>${score()}</b> · Best ${best}`);
  hud('q', `Supply drop in <b>${Q_EVERY - (height() % Q_EVERY)}</b>`);
  const pw = [slowLeft > 0 && `Slow-mo ${slowLeft}`, autoLeft > 0 && `Auto x${autoLeft}`, fastLeft > 0 && `Fast ${fastLeft}`].filter(Boolean).join(' · ');
  hud('pw', pw || 'No power-ups yet').style.opacity = pw ? 1 : 0.55;
});

// ---------- go ----------
window.DBG = { blocks, debris, world, camera, quiz, get cur() { return cur; }, get phase() { return phase; }, get streak() { return streak; },
  drop() { tap = true; readyAt = 0; }, perfect() { if (cur) cur.p = 0; }, state: () => ({ phase, height: height(), bonus, slowLeft, fastLeft, autoLeft, chances, best, speed: speedNow(), tol: tolNow() }) };
world.start();
await buildTown();
const first = addBlock(0, 0, 0, BASE, BASE);
first.mesh.position.set(0, H / 2, 0);
spawn(); phase = 'intro';
document.querySelector('.rg-loading').remove();
await showIntro({
  title: 'Sky Stack', tagline: 'Build the tallest tower in the sky. Answer supply drops to power up.', music: 'calm', color: '#4dc3ff',
  howto: ['Time your tap so each block lands on the tower', 'Overhang gets sliced off: <b>perfect drops</b> keep full size and grow back', 'Every 5 blocks a <b>supply drop</b> asks a question', 'Right: Wide block, Slow-mo or Auto-perfect. Wrong: no power-up', 'Miss completely? A <b>second-chance</b> question can save your tower'],
  levels: {
    easy: 'Slow blocks, easier perfect drops, and 2 second chances.',
    medium: 'The classic tower. A wrong supply answer speeds up 5 blocks. 1 second chance.',
    hard: 'Faster blocks. From block 10, every 4th block swings on ropes and moves fastest in the middle.',
  },
  controls: ['<b>Tap / click / Space</b> drop the block', '<b>1-4</b> answer questions'],
});
if (getLevel() !== 'medium') bestKey += '.' + getLevel(); // Medium keeps the best height saved before levels existed
best = +(localStorage.getItem(bestKey) || 0); chances = byLevel(2, 1, 1);
phase = 'slide'; input.clearPresses(); tap = false; readyAt = performance.now() + 600;
toast('Tap or Space to drop!', { size: 'small' });
