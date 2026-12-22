// Summit Scramble: 3D platformer up a floating mountain. Each zone ends at a checkpoint gate: answer to earn a power.
import { THREE, createWorld, model, fit, animate, createInput, createParticles, textPlane, damp, lerp, clamp, rand, pick, preload, shake, shakeUpdate, thumb } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, countdown, ride, byLevel } from '../../shared/quiz.js';
import { sfx } from '../../shared/audio.js';

const V3 = THREE.Vector3;
const KIT = 'platformer-kit';
const ZONES = 6, STEPS = [12, 13, 14, 14, 15, 15];
const CRYSTALS = [1, 2, 1, 2, 1, 1];
const G = 32, JUMP = 13.5, RAD = 0.45, HEIGHT = 1.7, SLAB = 1.4, TRAVEL = 5.5;
const ESTTOP = 135;
const Rline = y => lerp(36, 15, clamp(y / ESTTOP, 0, 1));

const world = createWorld({ sky: [0x3a7bd5, 0xbfe6ff], fog: [0xbfe6ff, 110, 480], shadowSize: 34, far: 1200, exposure: 1.0 });
const { scene, camera } = world;
const input = createInput({ buttons: [{ label: 'JUMP', code: 'Space' }] });
const fx = createParticles(world, 1200);
const quiz = createQuiz(world);

// seeded layout so every class sees the same mountain
let seed = 20261;
const rng = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const rr = (a, b) => a + rng() * (b - a);

// ---------- Models ----------
const protos = {}, sizes = {};
async function load(names) {
  await preload(names.map(n => [KIT, n]));
  for (const n of names) {
    const p = await model(KIT, n); p.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(p), s = b.getSize(new V3), c = b.getCenter(new V3);
    protos[n] = p; sizes[n] = { x: s.x || 1, y: s.y || 1, z: s.z || 1, cx: c.x, cz: c.z, maxY: b.max.y };
  }
}
function tinted(name, newName, color) {
  const p = protos[name].clone();
  p.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.multiply(new THREE.Color(color)); } });
  protos[newName] = p; sizes[newName] = sizes[name];
}
/** Block stretched to w x h x d with its TOP at y=0, centred on x/z. */
function slab(name, w, h, d) {
  const s = sizes[name], o = protos[name].clone();
  o.position.set(-s.cx, -s.maxY, -s.cz);
  const g = new THREE.Group(); g.add(o); g.scale.set(w / s.x, h / s.y, d / s.z); return g;
}
const prop = (name, size, axis = 'y') => fit(protos[name].clone(), size, axis);

// ---------- Level generation ----------
const solids = [];   // collision boxes {cx,cz,top,hw,hd,bottom,active,mesh,...}
const path = [];     // main route, in order
const springs = [], spikes = [], coinsList = [], crystals = [], gates = [];
const mountainRock = new THREE.MeshStandardMaterial({ color: 0x8a6b4f, flatShading: true, roughness: 1 });
const gapOf = (a, b) => Math.hypot(Math.max(0, Math.abs(a.cx - b.cx) - (a.hw + b.hw)), Math.max(0, Math.abs(a.cz - b.cz) - (a.hd + b.hd)));
let radJit = 0;

function placeNext(prev, hw, hd, gap, rise) {
  const top = prev.top + rise;
  radJit = clamp(radJit + rr(-1.4, 1.4), -3.5, 3.5);
  const r = Rline(top) + radJit, a0 = Math.atan2(prev.cz, prev.cx), cand = { hw, hd, top };
  for (let da = 0.01; da < 1.6; da += 0.004) {
    cand.cx = Math.cos(a0 + da) * r; cand.cz = Math.sin(a0 + da) * r;
    if (gapOf(prev, cand) >= gap) break;
  }
  return cand;
}
function addSolid(box, kind, w, d) {
  box.bottom = box.top - SLAB; box.active = true; box.kind = kind; box.dx = box.dz = box.dy = 0;
  box.baseX = box.cx; box.baseZ = box.cz; box.baseTop = box.top;
  const name = kind === 'crumble' ? 'crumble' : kind === 'mover' ? 'block-moving' : box.top > 82 ? 'block-snow' : 'block-grass';
  const m = new THREE.Group(); m.add(slab(name, w, SLAB, d));
  if (box.island || w >= 11) { // rocky underside so islands read as floating
    const r = Math.min(w, d) * 0.5, cone = new THREE.Mesh(new THREE.ConeGeometry(r * 0.95, r * 1.5, 7), mountainRock);
    cone.rotation.x = Math.PI; cone.position.y = -SLAB - r * 0.75; cone.castShadow = true; m.add(cone);
  }
  m.position.set(box.cx, box.top, box.cz); scene.add(m); box.mesh = m; solids.push(box);
  return box;
}
const mkBox = (c, w, d) => ({ cx: c.cx, cz: c.cz, top: c.top, hw: w / 2, hd: d / 2 });

async function buildLevel() {
  await load(['block-grass', 'block-snow', 'block-moving', 'spring', 'trap-spikes', 'flag', 'star', 'tree', 'tree-pine', 'tree-pine-snow', 'flowers', 'mushrooms', 'sign', 'block-grass-large', 'block-snow-large', 'jewel', 'rocks']);
  tinted('block-grass', 'crumble', 0xffc890);

  // start island
  let prev = addSolid({ cx: Rline(0), cz: 0, top: 0, hw: 6, hd: 6, island: true }, 'island', 12, 12);
  prev.pi = 0; path.push(prev);
  decorate(prev, 5, 0);
  const sign = prop('sign', 2.2); sign.position.set(prev.cx - 3, 0, prev.cz + 3); sign.rotation.y = -0.6; scene.add(sign);

  let nextRise = null, prevKind = 'island', crumbleRun = 0;
  const zoneEnds = [];
  for (let z = 0; z < ZONES; z++) {
    const gapLo = 2.1 + z * 0.25, gapHi = 3.3 + z * 0.28, wBase = 2.8 - z * 0.12;
    let moverNext = false;
    for (let s = 0; s < STEPS[z]; s++) {
      const roll = rng(), first = s === 0 || s === STEPS[z] - 1;
      let kind = 'normal';
      if (nextRise == null && !moverNext && !first && (prevKind === 'normal' || (prevKind === 'crumble' && crumbleRun < 2))) {
        if (roll < 0.1 + z * 0.015 && s > 1) kind = 'bounce';
        else if (roll < 0.2 + z * 0.04) kind = 'mover';
        else if (roll < 0.34 + z * 0.06) kind = 'crumble';
        else if (roll < 0.44 + z * 0.08 && z > 0) kind = 'spikes';
      }
      crumbleRun = kind === 'crumble' ? crumbleRun + 1 : 0;
      let hw = rr(wBase - 0.5, wBase + 0.3), hd = rr(wBase - 0.5, wBase + 0.3), gap = rr(gapLo, gapHi), rise = nextRise ?? rr(0.3, 1.1);
      if (nextRise != null) { gap = rr(2, 3); nextRise = null; }
      if (kind === 'spikes') { hw = rr(2.7, 3.1); hd = rr(2.7, 3.1); }
      if (kind === 'crumble') { hw = Math.max(hw, 2.3); hd = Math.max(hd, 2.3); }
      if (kind === 'bounce') { hw = hd = 1.9; }
      if (kind === 'mover') { hw = hd = 2.1; gap = rr(2.2, 2.8); rise = 0.5; }
      if (moverNext) { gap += TRAVEL; rise = 0.6; moverNext = false; }
      const c = placeNext(prev, hw, hd, gap, rise);
      const b = addSolid(mkBox(c, hw * 2, hd * 2), kind === 'bounce' || kind === 'spikes' ? 'normal' : kind, hw * 2, hd * 2);
      b.pi = path.length;
      if (kind === 'bounce') { addSpring(b); nextRise = 7.4; }
      if (kind === 'spikes') addSpike(b, prev);
      if (kind === 'mover') { b.type2 = 'mover'; b.phase = rng() * 6; b.speed = 0.55 + z * 0.05; moverNext = true; b.ax = b.cx; b.az = b.cz; }
      // finish mover direction once the next platform exists
      if (prev.kind === 'mover' && !prev.dirX) setMoverDir(prev, b);
      path.push(b);
      if (rng() < 0.28 && hw > 2.2 && kind !== 'mover' && kind !== 'crumble') {
        const t = prop(z >= 4 ? 'tree-pine-snow' : z >= 2 ? 'tree-pine' : 'tree', rr(2.6, 3.6));
        t.position.set(b.cx + (rng() < 0.5 ? 1 : -1) * (b.hw - 0.5), b.top, b.cz + (rng() < 0.5 ? 1 : -1) * (b.hd - 0.5)); scene.add(t);
      }
      prevKind = kind; prev = b;
    }
    // zone end island with checkpoint gate
    const isl = placeNext(prev, 6.2, 6.2, 3, 0.9);
    const ib = addSolid(mkBox(isl, 12.4, 12.4), 'island', 12.4, 12.4); ib.island = true; ib.pi = path.length; path.push(ib);
    // islands need underside: add if missing
    if (!ib.mesh.children[1]) { const r = 6.2, cone = new THREE.Mesh(new THREE.ConeGeometry(r * 0.95, r * 1.5, 7), mountainRock); cone.rotation.x = Math.PI; cone.position.y = -SLAB - r * 0.75; ib.mesh.add(cone); }
    if (prev.kind === 'mover' && !prev.dirX) setMoverDir(prev, ib);
    makeGate(ib, z);
    decorate(ib, 6, z);
    zoneEnds.push(ib);
    prev = ib; prevKind = 'island';
  }
  const last = path[path.length - 1];
  // ground the movers' direction fallback
  for (const b of solids) if (b.type2 === 'mover' && !b.dirX) { b.dirX = 1; b.dirZ = 0; }
  return zoneEnds;
}
function setMoverDir(m, n) {
  const dx = n.cx - m.cx, dz = n.cz - m.cz, l = Math.hypot(dx, dz) || 1;
  m.dirX = dx / l; m.dirZ = dz / l; m.ax = m.cx; m.az = m.cz;
}
function addSpring(b) {
  const sp = prop('spring', 1.3); sp.position.set(b.cx, b.top, b.cz); scene.add(sp);
  springs.push({ x: b.cx, z: b.cz, top: b.top, mesh: sp, sq: 0 });
}
function addSpike(b, prev) {
  const dx = b.cx - prev.cx, dz = b.cz - prev.cz, l = Math.hypot(dx, dz) || 1, px = -dz / l, pz = dx / l, off = rr(-0.9, 0.9);
  const sp = prop('trap-spikes', 2.0, 'x'); sp.position.set(b.cx + px * off, b.top, b.cz + pz * off); scene.add(sp);
  spikes.push({ x: b.cx + px * off, z: b.cz + pz * off, top: b.top, r: 1.05 });
}
function decorate(b, n, z) {
  const names = z >= 4 ? ['tree-pine-snow', 'rocks'] : z >= 2 ? ['tree-pine', 'mushrooms', 'tree'] : ['tree', 'flowers', 'mushrooms'];
  for (let i = 0; i < n; i++) {
    const nm = pick(names), a = i / n * Math.PI * 2 + rr(-0.2, 0.2), tall = nm.startsWith('tree');
    const o = prop(nm, tall ? rr(3.2, 4.6) : rr(0.9, 1.4));
    o.position.set(b.cx + Math.cos(a) * (b.hw - 1), b.top, b.cz + Math.sin(a) * (b.hd - 1)); o.rotation.y = rr(0, 6.28); scene.add(o);
  }
}
function makeGate(b, z) {
  const g = new THREE.Group(); g.position.set(b.cx, b.top, b.cz);
  const colorOpen = new THREE.Color(0xffd34d);
  const mat = new THREE.MeshBasicMaterial({ color: colorOpen, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 7, 24, 1, true), mat); cyl.position.y = 3.5; g.add(cyl);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.12, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffe9a0, toneMapped: false }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.15; g.add(ring);
  for (const s of [-1, 1]) { const f = prop('flag', 4.4); f.position.set(s * 3.2, 0, 0); f.rotation.y = s * 0.5; g.add(f); }
  const label = textPlane(z === ZONES - 1 ? 'SUMMIT GATE' : `CHECKPOINT ${z + 1}`, 5.2, { w: 640, h: 160, font: 'bold 80px system-ui', bg: 'rgba(30,20,60,.8)' });
  label.position.y = 8; g.add(label);
  scene.add(g);
  gates.push({ x: b.cx, z: b.cz, top: b.top, g, mat, ring, label, done: false, zone: z, box: b });
}

function buildCrystals() {
  const cm = new THREE.MeshStandardMaterial({ color: 0xb366ff, emissive: 0xa040ff, emissiveIntensity: 1.6, flatShading: true, roughness: 0.2 });
  let idx = 0;
  for (let z = 0; z < ZONES; z++) {
    let placed = 0, tries = 0;
    const lo = z ? path.indexOf(gates[z - 1].box) + 2 : 2, hi = path.indexOf(gates[z].box) - 1;
    while (placed < CRYSTALS[z] && tries++ < 40) {
      const b = path[Math.floor(rr(lo, hi))];
      if (!b || b.kind !== 'normal' || springs.some(s => s.top === b.top && s.x === b.cx)) continue;
      const a = Math.atan2(b.cz, b.cx), sign = rng() < 0.5 ? 1 : -1, d = 6.8;
      const c = { cx: b.cx + Math.cos(a) * d * sign, cz: b.cz + Math.sin(a) * d * sign, top: b.top + 0.8, hw: 1.5, hd: 1.5 };
      if (solids.some(s => Math.abs(s.top - c.top) < 5 && gapOf(s, c) < 1.6 && s !== b)) continue;
      const sb = addSolid(c, 'side', 3, 3); sb.island = false;
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.7), cm); m.scale.y = 1.5; m.castShadow = true;
      const q = textPlane('?', 1, { w: 128, h: 128, bg: null, color: '#fff', font: 'bold 100px system-ui' }); q.position.y = 0;
      const grp = new THREE.Group(); grp.add(m); grp.add(q); grp.position.set(c.cx, c.top + 1.7, c.cz); scene.add(grp);
      crystals.push({ g: grp, m, q, x: c.cx, y: c.top + 1.7, z: c.cz, on: true, ph: rng() * 6 }); placed++; idx++;
    }
  }
}

// ---------- Coins (one InstancedMesh per coin mesh part) ----------
let coinMeshes = [];
async function buildCoins() {
  const cw = fit(await model(KIT, 'coin-gold'), 0.95, 'max'); cw.updateMatrixWorld(true);
  const parts = [], bb = new THREE.Box3();
  cw.traverse(o => { if (o.isMesh) { const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); g.computeBoundingBox(); bb.union(g.boundingBox); parts.push({ g, m: o.material }); } });
  const c = bb.getCenter(new V3), s = bb.getSize(new V3), thin = s.x <= s.y && s.x <= s.z ? 'x' : s.y <= s.z ? 'y' : 'z';
  parts.forEach(p => { p.g.translate(-c.x, -c.y, -c.z); if (thin === 'y') p.g.rotateX(Math.PI / 2); else if (thin === 'x') p.g.rotateY(Math.PI / 2); });
  // coins: one on each platform, arcs across gaps, rings on islands
  const add = (x, y, z) => coinsList.push({ x, y, z, on: true, ph: rng() * 6 });
  for (let i = 0; i < path.length; i++) {
    const b = path[i], n = path[i + 1];
    if (b.kind === 'normal' || b.kind === 'crumble') add(b.cx, b.top + 1.1, b.cz);
    if (b.island) for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283; add(b.cx + Math.cos(a) * 4.2, b.top + 1.1, b.cz + Math.sin(a) * 4.2); }
    if (!n) continue;
    const bounce = springs.some(sp => sp.x === b.cx && sp.z === b.cz), N = bounce ? 5 : 3, ah = bounce ? 3.2 : 1.8;
    if (b.kind === 'mover') continue;
    for (let k = 1; k <= N; k++) { const t = k / (N + 1); add(lerp(b.cx, n.cx, t), lerp(b.top, n.top, t) + 1.3 + Math.sin(t * Math.PI) * ah, lerp(b.cz, n.cz, t)); }
  }
  for (const c of crystals) for (let k = 0; k < 5; k++) { const a = k / 5 * 6.283; add(c.x + Math.cos(a) * 1.5, c.y - 0.3, c.z + Math.sin(a) * 1.5); }
  for (const p of parts) {
    const im = new THREE.InstancedMesh(p.g, p.m, coinsList.length); im.frustumCulled = false; im.castShadow = true;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(im); coinMeshes.push(im);
  }
}
const dummy = new THREE.Object3D();
function updateCoins(t) {
  for (let i = 0; i < coinsList.length; i++) {
    const c = coinsList[i];
    dummy.position.set(c.x, c.y + Math.sin(t * 2.5 + c.ph) * 0.12, c.z); dummy.rotation.set(0, t * 3 + c.ph, 0); dummy.scale.setScalar(c.on ? 1 : 0);
    dummy.updateMatrix();
    for (const im of coinMeshes) im.setMatrixAt(i, dummy.matrix);
  }
  for (const im of coinMeshes) im.instanceMatrix.needsUpdate = true;
}

// ---------- Scenery: central mountain, clouds, distant islands ----------
const cloudGeo = new THREE.IcosahedronGeometry(1, 1), cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1, emissive: 0x333344, emissiveIntensity: 0.35 });
function cloud(s) {
  const g = new THREE.Group(), n = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) { const m = new THREE.Mesh(cloudGeo, cloudMat); const k = s * rr(0.6, 1.1); m.scale.set(k * 1.3, k * 0.7, k); m.position.set((i - n / 2) * s * 0.9, rr(-0.2, 0.4) * s, rr(-0.5, 0.5) * s); g.add(m); }
  return g;
}
const clouds = [];
function buildScenery(top) {
  // mountain core with height-based colour ramp
  const cv = document.createElement('canvas'); cv.width = 4; cv.height = 256; const cg = cv.getContext('2d'), gr = cg.createLinearGradient(0, 256, 0, 0);
  [[0, '#4f9a3c'], [0.2, '#5a8a3a'], [0.28, '#8a7a5a'], [0.45, '#7d7872'], [0.6, '#9a9aa4'], [0.68, '#f2f6ff'], [1, '#ffffff']].forEach(([p, c]) => gr.addColorStop(p, c));
  cg.fillStyle = gr; cg.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const apex = 26 / 0.16 * 1.0, base = -70, rBase = 26 - 0.16 * base, h = apex - base;
  const core = new THREE.Mesh(new THREE.ConeGeometry(rBase, h, 9, 8), new THREE.MeshStandardMaterial({ map: tex, flatShading: true, roughness: 1 }));
  core.position.y = base + h / 2; core.receiveShadow = true; scene.add(core);
  // distant peaks at the foot
  const peak = new THREE.MeshStandardMaterial({ color: 0x7c93b0, flatShading: true, roughness: 1 });
  for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283, r = rr(150, 230), hh = rr(80, 160), m = new THREE.Mesh(new THREE.ConeGeometry(rr(40, 70), hh, 6), peak); m.position.set(Math.cos(a) * r, base + hh / 2 - 8, Math.sin(a) * r); scene.add(m); }
  // sea of clouds below + drifting clouds higher up
  const n = world.low ? 26 : 55;
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.283, r = rr(25, 190), c = cloud(rr(4, 9)); c.position.set(Math.cos(a) * r, rr(-30, -12), Math.sin(a) * r); scene.add(c); clouds.push({ c, v: rr(0.3, 0.8), spin: 0 });
  }
  for (let i = 0; i < (world.low ? 12 : 26); i++) {
    const a = rng() * 6.283, r = rr(55, 130), c = cloud(rr(4, 8)); c.position.set(Math.cos(a) * r, rr(5, top + 20), Math.sin(a) * r); scene.add(c); clouds.push({ c, v: rr(0.5, 1.4), spin: 0 });
  }
  // far floating islands for depth
  for (let i = 0; i < (world.low ? 8 : 18); i++) {
    const a = rng() * 6.283, r = rr(70, 140), y = rr(-5, top), snow = y > 80, isl = new THREE.Group();
    const b = prop(snow ? 'block-snow-large' : 'block-grass-large', rr(12, 22), 'x'); isl.add(b);
    const rock = new THREE.Mesh(new THREE.ConeGeometry(b.userData.size.x * 0.4, b.userData.size.x * 0.7, 7), mountainRock); rock.rotation.x = Math.PI; rock.position.y = -b.userData.size.x * 0.37; isl.add(rock);
    for (let k = 0; k < 3; k++) { const t = prop(snow ? 'tree-pine-snow' : 'tree', rr(3, 5)); t.position.set(rr(-3, 3), b.userData.size.y, rr(-3, 3)); isl.add(t); }
    isl.position.set(Math.cos(a) * r, y, Math.sin(a) * r); scene.add(isl);
  }
  // summit beacon
  const s = path[path.length - 1];
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 2.2, 70, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  beam.position.set(s.cx, s.top + 35, s.cz); scene.add(beam); beacon = beam;
  const star = prop('star', 2.6); star.position.set(s.cx, s.top + 4.2, s.cz); scene.add(star); summitStar = star;
}
let beacon, summitStar;

// ---------- Player ----------
const pg = new THREE.Group(), body = new THREE.Group(); pg.add(body); scene.add(pg);
let hero;
const P = { pos: new V3(), vel: new V3(), grounded: false, ground: null, coyote: 0, buffer: 0, airJumped: false, jumping: false, invuln: 0, face: 0, anim: '', dustT: 0, pi: 0, lastGrounded: false, fallV: 0 };
const power = { id: null, t: 0 };
const POWERS = [
  { id: 'double', icon: '', name: 'Double jump', color: 0xb366ff },
  { id: 'boots', icon: '', name: 'Speed boots', color: 0xff8a3d },
  { id: 'feather', icon: '', name: 'Feather fall', color: 0x66e0ff },
];
let coins = 0, playing = false, finished = false, asking = false, elapsed = 0, ckpt = null, ckZone = 0, zoneDone = 0;
let yaw = 0, pitch = 0.42, yawS = 0, lastCamInput = 0, shown = 0;
const camTarget = new V3();

function setAnim(name) { if (P.anim === name || !hero) return; P.anim = name; animate(hero, name); }

function respawn(msg) {
  const c = ckpt;
  fx.burst(P.pos.clone().setY(P.pos.y + 1), { color: 0xffffff, count: 30 });
  P.pos.set(c.cx, c.top + 0.02, c.cz + 2); P.vel.set(0, 0, 0); P.ground = c; P.grounded = true; P.invuln = 1.5;
  fx.burst(P.pos.clone().setY(P.pos.y + 1), { color: 0x66e0ff, count: 40, speed: 7 });
  aimCamera(true);
  if (msg) toast(msg, { size: 'small' });
}
function aimCamera(snap) {
  const n = path[Math.min(path.length - 1, P.pi + 2)], dx = n.cx - P.pos.x, dz = n.cz - P.pos.z;
  if (Math.hypot(dx, dz) < 1) return;
  const y = Math.atan2(-dx, -dz);
  if (snap) { yaw = yawS = y; } else { let d = y - yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); yaw += d * 0.02; }
}

function usePower(p) { power.id = p.id; power.t = 40; sfx('power'); fx.burst(P.pos.clone().setY(P.pos.y + 1), { color: p.color, count: 60, speed: 8 }); }
const hasPower = id => power.id === id && power.t > 0;

function hurt(fromX, fromZ) {
  if (P.invuln > 0) return;
  P.invuln = 1.5; P.vel.y = 11; P.grounded = false; P.ground = null;
  const dx = P.pos.x - fromX, dz = P.pos.z - fromZ, l = Math.hypot(dx, dz) || 1;
  P.vel.x = dx / l * 8; P.vel.z = dz / l * 8;
  const lost = Math.min(coins, 6); coins -= lost;
  shake(0.7); sfx('hit'); fx.burst(P.pos.clone().setY(P.pos.y + 1), { color: 0xff4d4d, count: 40, speed: 7 });
  toast(lost ? `Ouch! -${lost} coins` : 'Ouch!', { size: 'small', color: '#ff8a8a' });
}

const f = new V3(), rgt = new V3();
function updatePlayer(dt, t) {
  // camera input
  if (input.down('KeyQ')) { yaw += 2.2 * dt; lastCamInput = t; }
  if (input.down('KeyE')) { yaw -= 2.2 * dt; lastCamInput = t; }
  yawS = damp(yawS, yaw, 10, dt);
  f.set(-Math.sin(yawS), 0, -Math.cos(yawS)); rgt.set(Math.cos(yawS), 0, -Math.sin(yawS));
  if (t - lastCamInput > 1.5 && P.grounded && !finished) aimCamera(false);

  // carry with moving ground
  if (P.ground && P.grounded) { P.pos.x += P.ground.dx; P.pos.z += P.ground.dz; P.pos.y += P.ground.dy; }

  const a = input.axis(), mag = Math.min(1, Math.hypot(a.x, a.y)), spd = 8.5 * (hasPower('boots') ? 1.45 : 1);
  let tx = 0, tz = 0;
  if (mag > 0.05 && !finished) { const d = f.clone().multiplyScalar(a.y).addScaledVector(rgt, a.x).normalize().multiplyScalar(mag * spd); tx = d.x; tz = d.z; }
  const rate = P.grounded ? 14 : 5.5;
  P.vel.x = damp(P.vel.x, tx, rate, dt); P.vel.z = damp(P.vel.z, tz, rate, dt);
  const hs = Math.hypot(P.vel.x, P.vel.z);
  if (hs > 0.8) P.face = Math.atan2(P.vel.x, P.vel.z);

  // jump: buffer + coyote + variable height + double jump power
  if (input.pressed('Space') && !finished) P.buffer = 0.14; else P.buffer -= dt;
  P.coyote = P.grounded ? byLevel(0.2, 0.12, 0.1) : P.coyote - dt;
  if (P.buffer > 0 && P.coyote > 0) {
    P.vel.y = JUMP; P.grounded = false; P.ground = null; P.coyote = 0; P.buffer = 0; P.airJumped = false; P.jumping = true;
    squash(0.78, 1.3); sfx('jump'); fx.burst(P.pos, { color: 0xe8dcc0, count: 8, speed: 2.5, size: 0.3, life: 0.4, gravity: 2 });
  } else if (P.buffer > 0 && !P.grounded && hasPower('double') && !P.airJumped) {
    P.vel.y = 12.5; P.airJumped = true; P.buffer = 0; P.jumping = true; squash(0.75, 1.35); sfx('jump');
    for (let i = 0; i < 24; i++) { const a2 = i / 24 * 6.283; fx.burst(P.pos.clone().add(new V3(Math.cos(a2) * 0.8, 0.2, Math.sin(a2) * 0.8)), { color: 0xb366ff, count: 1, speed: 0.6, size: 0.3, life: 0.5, gravity: 0 }); }
  }
  if (P.jumping && P.vel.y > 0 && !input.down('Space')) P.vel.y -= G * 1.6 * dt; // short hop: extra gravity, not an instant speed cut
  if (P.vel.y <= 0) P.jumping = false;

  // gravity (feather fall caps descent)
  const was = P.vel.y;
  P.vel.y -= G * dt;
  const fall = hasPower('feather') ? -4.2 : -42;
  if (P.vel.y < fall) P.vel.y = hasPower('feather') ? damp(was, fall, 8, dt) : fall;

  // Hard: a side gust pushes a climber who is in the air
  if (!P.grounded && gust.blow > 0) { P.pos.x += gust.x * GUST * gust.blow * dt; P.pos.z += gust.z * GUST * gust.blow * dt; }

  // horizontal move + side collisions
  P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
  const head = P.pos.y + HEIGHT;
  for (const b of solids) {
    if (!b.active) continue;
    if (P.pos.y >= b.top - 0.1 || head <= b.bottom) continue;
    const dx = P.pos.x - b.cx, dz = P.pos.z - b.cz, px = b.hw + RAD - Math.abs(dx), pz = b.hd + RAD - Math.abs(dz);
    if (px <= 0 || pz <= 0) continue;
    if (P.pos.y >= b.top - 0.4 && P.vel.y <= 0) { P.pos.y = b.top; continue; } // step up small ledges
    if (px < pz) { P.pos.x += Math.sign(dx || 1) * px; P.vel.x = 0; } else { P.pos.z += Math.sign(dz || 1) * pz; P.vel.z = 0; }
  }

  // vertical move + landing
  const prevY = P.pos.y; P.fallV = P.vel.y;
  P.pos.y += P.vel.y * dt;
  P.lastGrounded = P.grounded; P.grounded = false;
  if (P.vel.y <= 0) {
    let best = null;
    for (const b of solids) {
      if (!b.active) continue;
      if (Math.abs(P.pos.x - b.cx) > b.hw + 0.22 || Math.abs(P.pos.z - b.cz) > b.hd + 0.22) continue;
      if (prevY >= b.top - 0.35 && P.pos.y <= b.top + 0.001 && (!best || b.top > best.top)) best = b;
    }
    if (best) {
      P.pos.y = best.top; P.grounded = true; P.ground = best; P.vel.y = 0; P.airJumped = false;
      if (best.pi != null) P.pi = best.pi;
      if (!P.lastGrounded) land(best, Math.min(0, P.fallV));
    }
  } else {
    for (const b of solids) {
      if (!b.active || Math.abs(P.pos.x - b.cx) > b.hw + RAD || Math.abs(P.pos.z - b.cz) > b.hd + RAD) continue;
      if (head <= b.bottom + 0.01 && P.pos.y + HEIGHT > b.bottom) { P.pos.y = b.bottom - HEIGHT; P.vel.y = 0; }
    }
  }
  if (!P.grounded) P.ground = null;

  // springs
  for (const s of springs) {
    if (Math.abs(P.pos.x - s.x) < 1.0 && Math.abs(P.pos.z - s.z) < 1.0 && P.pos.y < s.top + 0.6 && P.pos.y > s.top - 0.6 && P.vel.y <= 0.5) {
      P.vel.y = 26; P.grounded = false; P.ground = null; P.jumping = false; s.sq = 1; squash(0.7, 1.4); sfx('boost'); shake(0.2);
      fx.burst(new V3(s.x, s.top + 0.2, s.z), { color: 0x66e0ff, count: 25, speed: 5 });
    }
  }
  // spikes
  for (const s of spikes) if (Math.abs(P.pos.x - s.x) < s.r && Math.abs(P.pos.z - s.z) < s.r && P.pos.y < s.top + 0.7 && P.pos.y > s.top - 1.2) hurt(s.x, s.z);

  // void
  if (P.pos.y < ckpt.top - 26) { const cost = byLevel(0, 4, 4); coins = Math.max(0, coins - cost); sfx('splash'); respawn(cost ? `Back to the checkpoint! -${cost} coins` : 'Back to the checkpoint!'); }
}

function land(b, v) {
  if (v < -7) { squash(1.25, 0.7); sfx('land'); fx.burst(P.pos, { color: 0xe8dcc0, count: 14, speed: 3.5, size: 0.35, life: 0.5, gravity: 3 }); if (v < -20) shake(0.25); }
  if (b.kind === 'crumble' && b.state == null) { b.state = 1; b.timer = byLevel(1.4, 0.7, 0.45); sfx('click'); }
}
const sq = { y: 1, xz: 1 };
function squash(xz, y) { sq.xz = xz; sq.y = y; }

// ---------- Moving + crumbling platforms ----------
function updatePlatforms(dt, t) {
  for (const b of solids) {
    if (b.type2 === 'mover') {
      const k = (Math.sin(t * b.speed + b.phase) * 0.5 + 0.5) * TRAVEL, nx = b.ax + b.dirX * k, nz = b.az + b.dirZ * k;
      b.dx = nx - b.cx; b.dz = nz - b.cz; b.cx = nx; b.cz = nz; b.mesh.position.set(nx, b.top, nz);
    } else b.dx = b.dz = 0;
    if (b.kind === 'crumble') {
      if (b.state === 1) { b.timer -= dt; b.mesh.position.x = b.cx + Math.sin(t * 60) * 0.07; if (b.timer <= 0) { b.state = 2; b.fv = 0; b.t2 = 0; sfx('hit'); fx.burst(new V3(b.cx, b.top, b.cz), { color: 0xd9b48a, count: 20, speed: 4 }); } }
      else if (b.state === 2) { b.t2 += dt; b.fv += 25 * dt; b.mesh.position.y -= b.fv * dt; b.dy = 0; if (b.t2 > 0.2) b.active = false; if (b.t2 > 3) { b.state = 3; b.mesh.visible = false; b.timer = 3; } }
      else if (b.state === 3) { b.timer -= dt; if (b.timer <= 0) { b.state = null; b.active = true; b.mesh.visible = true; b.mesh.position.set(b.cx, b.top, b.cz); } }
    }
  }
}

/** Easy: wider normal and crumbling platforms. Hard: narrower ones. Their centres stay put, so every class climbs the same mountain. */
function fitPlatforms() {
  const k = byLevel(1.25, 1, 0.85), drift = byLevel(0.7, 1, 1.25), hard = byLevel(false, false, true);
  for (const b of solids) {
    if (b.type2 === 'mover') b.speed *= drift;
    if (k === 1 || (b.kind !== 'normal' && b.kind !== 'crumble') || (hard && spikes.some(s => s.top === b.top && Math.hypot(s.x - b.cx, s.z - b.cz) < 1))) continue;
    b.hw *= k; b.hd *= k; b.mesh.scale.x = b.mesh.scale.z = k;
  }
}

// ---------- Side gusts (Hard, zones 4 to 6) ----------
// Calm, then a warning, then the gust. It only moves a climber who is in the air, so waiting on a platform is always safe.
const GUST = 2, CALM = 3.2, WARN = 1.3, BLOW = 2.4, NST = 46;
const gust = { t: 0, x: 0, z: 0, side: 1, warn: 0, blow: 0 };
const gustEl = document.getElementById('gust'), gustArrow = gustEl.querySelector('svg'), gustText = gustEl.querySelector('span');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const streaks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.035, 0.035), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }), NST);
streaks.frustumCulled = false; streaks.visible = false; scene.add(streaks);
const streakPos = Array.from({ length: NST }, () => new V3(rand(-11, 11), rand(-2.5, 6), rand(-11, 11)));
function updateGusts(dt) {
  const on = playing && !asking && byLevel(false, false, true) && zoneDone >= 3;
  if (!on) { gust.t = gust.warn = gust.blow = 0; }
  else {
    const before = gust.t; gust.t += dt;
    if (before < CALM && gust.t >= CALM) { // pick a side: straight across the way to the next platform
      const a = path[P.pi], b = path[Math.min(path.length - 1, P.pi + 1)], l = Math.hypot(b.cx - a.cx, b.cz - a.cz) || 1;
      gust.side *= -1; gust.x = -(b.cz - a.cz) / l * gust.side; gust.z = (b.cx - a.cx) / l * gust.side; sfx('tick');
    }
    if (before < CALM + WARN && gust.t >= CALM + WARN) sfx('whoosh');
    if (gust.t >= CALM + WARN + BLOW) gust.t = 0;
    const u = gust.t - CALM - WARN;
    gust.warn = u < 0 && gust.t >= CALM ? 1 : 0; gust.blow = u < 0 ? 0 : Math.min(1, u / 0.3, (BLOW - u) / 0.3);
  }
  const show = gust.warn > 0 || gust.blow > 0;
  gustEl.classList.toggle('show', show); gustEl.classList.toggle('blow', gust.blow > 0);
  if (show) {
    gustText.textContent = gust.blow > 0 ? 'Gust!' : 'Gust coming';
    gustArrow.style.transform = `rotate(${Math.atan2(-(gust.x * f.x + gust.z * f.z), gust.x * rgt.x + gust.z * rgt.z)}rad)`; // the way it pushes, as seen on screen
  }
  const m = streaks.material; m.opacity = damp(m.opacity, calm ? 0 : gust.warn * 0.25 + gust.blow * 0.75, 6, dt); streaks.visible = m.opacity > 0.02;
  if (!streaks.visible) return;
  const v = (4 + 18 * gust.blow) * dt, len = 0.8 + 1.8 * gust.blow, wrap = n => n > 11 ? n - 22 : n < -11 ? n + 22 : n;
  dummy.rotation.set(0, Math.atan2(-gust.z, gust.x), 0); dummy.scale.set(len, 1, 1);
  streakPos.forEach((p, i) => { p.x = wrap(p.x + gust.x * v); p.z = wrap(p.z + gust.z * v); dummy.position.copy(p).add(P.pos); dummy.updateMatrix(); streaks.setMatrixAt(i, dummy.matrix); });
  streaks.instanceMatrix.needsUpdate = true;
}

// ---------- Pickups, gates ----------
let sparkleT = 0;
async function pickups(dt, t) {
  const cx = P.pos.x, cy = P.pos.y + 0.9, cz = P.pos.z;
  for (const c of coinsList) {
    if (!c.on) continue;
    const dx = c.x - cx, dy = c.y - cy, dz = c.z - cz;
    if (dx * dx + dy * dy + dz * dz < 1.5) {
      c.on = false; coins++; sfx('coin');
      fx.burst(new V3(c.x, c.y, c.z), { color: 0xffd34d, count: 10, speed: 4, size: 0.25, life: 0.5, gravity: 2 });
    }
  }
  sparkleT -= dt;
  if (sparkleT < 0) { sparkleT = 0.15; const c = coinsList[Math.floor(Math.random() * coinsList.length)]; if (c.on && Math.abs(c.y - cy) < 25) fx.burst(new V3(c.x, c.y, c.z), { color: 0xfff2a0, count: 1, speed: 0.6, size: 0.18, life: 0.6, gravity: -1 }); }

  if (asking || finished) return;
  for (const c of crystals) {
    c.g.rotation.y = t * 1.5 + c.ph; c.g.position.y = c.y + Math.sin(t * 2 + c.ph) * 0.25; c.q.rotation.y = -c.g.rotation.y + Math.atan2(camera.position.x - c.x, camera.position.z - c.z);
    if (!c.on) continue;
    if (Math.hypot(P.pos.x - c.x, P.pos.z - c.z) < 1.8 && Math.abs(cy - c.y) < 2.5) {
      c.on = false; c.g.visible = false; asking = true; sfx('power'); fx.burst(new V3(c.x, c.y, c.z), { color: 0xb366ff, count: 50, speed: 7 });
      const r = await quiz.ask({ title: 'Bonus crystal!', reward: 'Right answer = +20 coins bonus' });
      input.clearPresses();
      if (r.correct) { coins += 20; sfx('coin'); toast('+20 coins Bonus!', { color: '#ffd34d' }); } else toast('Crystal fizzled', { size: 'small' });
      asking = false; return;
    }
  }
  for (const g of gates) {
    g.mat.opacity = g.done ? 0.1 : 0.2 + Math.sin(t * 3) * 0.06; g.ring.rotation.z = t; g.label.rotation.y = Math.atan2(camera.position.x - g.x, camera.position.z - g.z);
    if (g.done) continue;
    if (Math.hypot(P.pos.x - g.x, P.pos.z - g.z) < 2.6 && Math.abs(P.pos.y - g.top) < 2.5) { await gateQuestion(g); return; }
  }
}

async function gateQuestion(g) {
  asking = true; g.done = true; zoneDone = g.zone + 1; ckpt = g.box; ckZone = g.zone;
  g.mat.color.set(0x5dff8a); g.ring.material.color.set(0x5dff8a);
  sfx('power'); fx.burst(new V3(g.x, g.top + 2, g.z), { color: 0x5dff8a, count: 60, speed: 8 });
  markMeter();
  const last = g.zone === ZONES - 1;
  const r = await quiz.ask({ title: last ? 'Summit gate!' : `Checkpoint ${g.zone + 1}!`, reward: 'Right = +25 coins and a power-up!' });
  input.clearPresses();
  if (r.correct) {
    coins += 25; sfx('coin');
    const p = pick(POWERS.filter(x => x.id !== power.id)); usePower(p);
    toast(`${p.name}! +25 coins`, { color: '#ffd34d' });
  } else {
    const lost = Math.min(coins, 10); coins -= lost;
    toast(lost ? `Checkpoint saved · -${lost} coins` : 'Checkpoint saved', { size: 'small' });
  }
  asking = false;
  if (last) summit(g);
}

// ---------- Summit finale ----------
function summit(g) {
  finished = true; playing = false;
  setAnim('emote-yes');
  const cols = [0xff4d6d, 0xffd34d, 0x5dff8a, 0x4dc3ff, 0xc77dff, 0xffffff];
  let n = 0;
  const iv = setInterval(() => {
    fx.burst(new V3(g.x + rand(-12, 12), g.top + rand(10, 22), g.z + rand(-12, 12)), { color: pick(cols), count: 70, speed: 11, size: 0.5, life: 1.4, gravity: 5 });
    if (n++ % 2 === 0) sfx('boom');
    if (n > 18) { clearInterval(iv); finish(); }
  }, 260);
  toast('SUMMIT!', { size: 'huge', ms: 3000, color: '#ffe08a' });
}
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function finish() {
  showResults({ title: 'You reached the summit!', score: coins * 10 + quiz.stats.correct * 100, stats: quiz.stats, lines: [`Time ${fmt(elapsed)}`, `${coins} coins`, `${Math.round(path[path.length - 1].top)} m climbed`] });
}

// ---------- Sky, camera, HUD ----------
const skyDay = { top: new THREE.Color(0x3a7bd5), bot: new THREE.Color(0xbfe6ff) }, skyMid = { top: new THREE.Color(0x6a4fb5), bot: new THREE.Color(0xffb98a) }, skyEnd = { top: new THREE.Color(0x24124f), bot: new THREE.Color(0xff7a5c) };
const ct = new THREE.Color(), cb = new THREE.Color(), white = new THREE.Color(0xffffff), warm = new THREE.Color(0xfff1d6), dusk = new THREE.Color(0xffa060);
function updateSky(y, top) {
  const u = clamp(y / top, 0, 1);
  if (u < 0.55) { ct.copy(skyDay.top).lerp(skyMid.top, u / 0.55); cb.copy(skyDay.bot).lerp(skyMid.bot, u / 0.55); }
  else { ct.copy(skyMid.top).lerp(skyEnd.top, (u - 0.55) / 0.45); cb.copy(skyMid.bot).lerp(skyEnd.bot, (u - 0.55) / 0.45); }
  world.setSky(ct, cb);
  world.sun.color.copy(warm).lerp(dusk, u); world.hemi.color.copy(white).lerp(dusk, u * 0.6);
  cloudMat.color.copy(white).lerp(cb, 0.45 * u + 0.1);
}
const meterEl = document.getElementById('meter'), fillEl = meterEl.querySelector('.fill'), youEl = meterEl.querySelector('.you');
let TOP = 100, markers = [];
function initMeter() {
  for (const g of gates) { const m = document.createElement('div'); m.className = 'mk'; m.style.bottom = (g.top / TOP * 100) + '%'; meterEl.append(m); markers.push(m); }
}
function markMeter() { markers.forEach((m, i) => m.classList.toggle('done', gates[i].done)); }
const camV = new V3();
let windT = 0, lookUp = 0;
function updateCamera(dt, t) {
  camTarget.x = damp(camTarget.x, P.pos.x, 14, dt); camTarget.z = damp(camTarget.z, P.pos.z, 14, dt);
  camTarget.y = damp(camTarget.y, P.pos.y + 1.5, P.grounded ? 6 : 3.5, dt);
  const dist = 9.5, hpos = Math.cos(pitch) * dist;
  camV.set(camTarget.x + Math.sin(yawS) * hpos, camTarget.y + Math.sin(pitch) * dist, camTarget.z + Math.cos(yawS) * hpos);
  camera.position.copy(camV);
  lookUp = damp(lookUp, P.vel.y > 8 ? 0.8 : 0, 4, dt); // eased: a hard 0.8 step popped the view on every jump
  camera.lookAt(camTarget.x, camTarget.y + 0.3 + lookUp, camTarget.z);
  shakeUpdate(camera, dt);
  const sp = Math.hypot(P.vel.x, P.vel.z);
  camera.fov = calm ? 60 : damp(camera.fov, 60 + sp * 0.7 + (hasPower('boots') ? 6 : 0) + Math.max(0, -P.vel.y) * 0.15, 3, dt); camera.updateProjectionMatrix();
}

const speed = new V3();
world.onUpdate((dt, t) => {
  if (!hero) return;
  if (playing) { elapsed += dt; power.t = Math.max(0, power.t - dt); if (power.t <= 0) power.id = null; }
  if (playing || finished) updatePlatforms(dt, t);
  updateGusts(dt);
  if (playing) { updatePlayer(dt, t); pickups(dt, t); }
  else if (finished) { P.vel.set(0, 0, 0); }
  P.invuln -= dt;

  // character visuals
  pg.position.copy(P.pos);
  pg.rotation.y = lerpAngle(pg.rotation.y, P.face, 1 - Math.exp(-14 * dt));
  sq.xz = damp(sq.xz, 1, 9, dt); sq.y = damp(sq.y, 1, 9, dt);
  body.scale.set(sq.xz, sq.y, sq.xz);
  pg.visible = P.invuln <= 0 || Math.floor(t * 20) % 2 === 0;
  const hs = Math.hypot(P.vel.x, P.vel.z);
  if (!finished) setAnim(P.grounded ? (hs > 9 ? 'sprint' : hs > 0.8 ? 'walk' : 'idle') : (P.vel.y > 0 ? 'jump' : 'fall'));
  hero.userData.mixer?.update(dt);
  if (P.grounded && hs > 4) { P.dustT -= dt; if (P.dustT < 0) { P.dustT = 0.13; fx.burst(P.pos, { color: 0xe8dcc0, count: 2, speed: 1.2, size: 0.25, life: 0.35, gravity: 1 }); } }
  if (hasPower('boots') && hs > 3) fx.burst(P.pos.clone().setY(P.pos.y + 0.3), { color: 0xff8a3d, count: 1, speed: 0.8, size: 0.3, life: 0.4, gravity: 0 });
  if (hasPower('feather') && !P.grounded && P.vel.y < 0) fx.burst(P.pos.clone().setY(P.pos.y + 1.6), { color: 0x66e0ff, count: 1, speed: 0.8, size: 0.2, life: 0.5, gravity: -1 });

  // world dressing
  for (const s of springs) { s.sq = damp(s.sq, 0, 8, dt); s.mesh.scale.y = 1 - s.sq * 0.45; }
  for (const c of clouds) { c.c.position.x += c.v * dt; if (c.c.position.x > 200) c.c.position.x = -200; }
  if (beacon) { beacon.material.opacity = 0.3 + Math.sin(t * 2) * 0.08; summitStar.rotation.y = t; summitStar.position.y = path[path.length - 1].top + 4.2 + Math.sin(t * 2) * 0.3; }
  updateCoins(t);
  updateSky(P.pos.y, TOP);
  world.followShadow(P.pos);
  updateCamera(dt, t);
  // wind streaks once high up
  if (P.pos.y > 35 && Math.random() < Math.min(1, (P.pos.y - 35) / 40) * 0.8) {
    const a = Math.random() * 6.283, r = rand(3, 14);
    fx.burst(new V3(P.pos.x + Math.cos(a) * r, P.pos.y + rand(-2, 8), P.pos.z + Math.sin(a) * r), { color: 0xffffff, count: 1, speed: 1.5, size: 0.12, life: 0.7, gravity: 0 });
  }

  // HUD
  const alt = Math.max(0, Math.round(P.pos.y));
  hud('alt', `Altitude ${alt} m`);
  hud('coins', `Coins ${coins}`);
  hud('time', `Time ${fmt(elapsed)}`);
  hud('zone', `Zone ${Math.min(ZONES, zoneDone + 1)} / ${ZONES}`);
  hud('power', power.id ? `${POWERS.find(p => p.id === power.id).name} ${Math.ceil(power.t)}s` : '— no power · answer a gate —');
  const u = clamp(P.pos.y / TOP, 0, 1);
  fillEl.style.height = u * 100 + '%'; youEl.style.bottom = u * 100 + '%';
});
function lerpAngle(a, b, k) { let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + d * k; }

// ---------- Camera drag ----------
let drag = null;
addEventListener('pointerdown', e => { if (e.target.tagName === 'CANVAS') drag = { x: e.clientX, y: e.clientY }; });
addEventListener('pointermove', e => { if (!drag) return; yaw -= (e.clientX - drag.x) * 0.006; pitch = clamp(pitch + (e.clientY - drag.y) * 0.004, 0.15, 0.95); drag = { x: e.clientX, y: e.clientY }; lastCamInput = world.time; });
addEventListener('pointerup', () => { drag = null; });

// ---------- Boot ----------
window.DBG = { P, power, gust, streaks, get zoneDone() { return zoneDone; }, set zoneDone(v) { zoneDone = v; }, solids, path, gates, crystals, coinsList, world, quiz, get coins() { return coins; }, set coins(v) { coins = v; }, teleport: i => { const b = path[i]; P.pos.set(b.cx, b.top, b.cz); P.vel.set(0, 0, 0); } };
const zoneEnds = await buildLevel();
buildCrystals();
TOP = path[path.length - 1].top;
await buildCoins();
buildScenery(TOP);
initMeter();
const HEROES = [['character-oobi', 'Oobi'], ['character-oodi', 'Oodi'], ['character-ooli', 'Ooli'], ['character-oopi', 'Oopi'], ['character-oozi', 'Oozi']];
let heroId = null;
async function setHero(id) {
  const h = fit(await model(KIT, id), HEIGHT, 'y');
  if (hero) body.remove(hero);
  hero = h; heroId = id; body.add(hero); P.anim = null;
}
await setHero(ride('summit', 'hero', HEROES.map(h => h[0])));
ckpt = path[0]; P.pos.set(ckpt.cx, 0, ckpt.cz); P.ground = ckpt; P.grounded = true; P.pi = 0;
camTarget.set(P.pos.x, 1.5, P.pos.z); aimCamera(true); setAnim('idle');
document.querySelector('.rg-loading').remove();
world.start();
let intro = true;
world.onUpdate((dt, t) => {
  if (!intro) return;
  const s = path[0], a = t * 0.12 + 0.6;
  camera.position.set(Math.cos(a) * 62, 22 + Math.sin(t * 0.3) * 4, Math.sin(a) * 62); camera.lookAt(0, TOP * 0.35, 0);
});
const picked = await showIntro({
  pickers: [{ game: 'summit', slot: 'hero', label: 'Choose your climber', options: HEROES.map(([id, name]) => ({ id, name, img: () => thumb(KIT, id, { yaw: 0.35, pitch: 0.15, dist: 1.7 }) })) }],
  title: 'Summit Scramble', tagline: 'Climb the floating mountain. Answer at every checkpoint to power up.', music: 'adventure', color: '#5dff8a',
  howto: ['Hop up the islands to the glowing summit', 'Each zone ends at a <b>checkpoint gate</b>: answer to win coins + a power', 'Speed boots, Double jump, Feather fall', 'Float off an island? You return to your last checkpoint', 'Purple <b>?</b> crystals off the path = bonus coins'],
  levels: {
    easy: 'Wider platforms that crumble slowly. Falling costs no coins.',
    medium: 'The classic climb. Each fall costs up to 4 coins.',
    hard: 'Smaller platforms that crumble fast. In zones 4 to 6, side gusts push you while you jump. Watch the arrow!',
  },
  controls: ['<b>WASD / arrows</b> move', '<b>Space</b> jump (hold = higher)', '<b>Q / E</b> or drag: camera', '<b>1-4</b> answer questions'],
});
if (picked.hero !== heroId) { await setHero(picked.hero); setAnim('idle'); }
fitPlatforms();
intro = false;
camera.fov = 60;
await countdown();
playing = true;
