// Turbo Track: 3D kart race. Drive through ? boxes, answer right to earn Turbo / Shield / Star items.
import { THREE, createWorld, model, preload, fit, animate, createInput, createParticles, textTexture, textPlane, damp, clamp, rand, pick, follow, shake, shakeUpdate, thumb } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, countdown, CHARACTERS, characterOptions, ride, byLevel } from '../../shared/quiz.js';
import { sfx } from '../../shared/audio.js';
import { room } from '../../shared/room.js';

let LAPS = +(new URLSearchParams(location.search).get('laps') || 3); // Hard sets 4 after the start screen
const W = 16;            // road width
const N = 1000;          // track samples
const MAX = 34;          // top speed (units/s)

const world = createWorld({ sky: [0x2f6fd6, 0xcfeaff], fog: [0xcfeaff, 120, 420], shadowSize: 60 });
const { scene, camera } = world;
const input = createInput({ buttons: [{ label: 'ITEM', code: 'Space' }, { label: 'DRIFT', code: 'ShiftLeft' }] });
const fx = createParticles(world, 1500);
const quiz = createQuiz(world);

// ---------- Track ----------
const ctrl = [[0, 0], [90, -10], [160, 30], [170, 110], [110, 150], [60, 110], [10, 140], [-60, 170], [-130, 120], [-140, 40], [-90, -20], [-60, -80], [-10, -60]]
  .map(([x, z]) => new THREE.Vector3(x, 0, z));
const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal');
const pts = curve.getSpacedPoints(N); pts.pop();
const tans = pts.map((p, i) => pts[(i + 1) % N].clone().sub(pts[(i - 1 + N) % N]).normalize());
const nrms = tans.map(t => new THREE.Vector3(t.z, 0, -t.x)); // left of travel
const trackLen = curve.getLength();

function ribbon(width, y, tex, repeatV) {
  const pos = [], uv = [], idx = [];
  let d = 0;
  for (let i = 0; i <= N; i++) {
    const p = pts[i % N], n = nrms[i % N];
    if (i) d += pts[i % N].distanceTo(pts[i - 1]);
    pos.push(p.x + n.x * width / 2, y, p.z + n.z * width / 2, p.x - n.x * width / 2, y, p.z - n.z * width / 2);
    uv.push(0, d / repeatV, 1, d / repeatV);
    if (i < N) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
  m.receiveShadow = true;
  return m;
}
function canvasTex(w, h, draw, rep = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
const roadTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#3c4048'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '0,0,0'},${Math.random() * .08})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  g.fillStyle = '#f4f4f4'; g.fillRect(10, 0, 8, h); g.fillRect(w - 18, 0, 8, h);
  g.fillStyle = '#ffd34d'; g.fillRect(w / 2 - 4, 0, 8, h / 2);
});
const curbTex = canvasTex(64, 64, (g) => { g.fillStyle = '#e63946'; g.fillRect(0, 0, 64, 32); g.fillStyle = '#fff'; g.fillRect(0, 32, 64, 32); });
scene.add(ribbon(W, 0.06, roadTex, 16), ribbon(W + 3, 0.03, curbTex, 4));

// start line
const startTex = canvasTex(256, 64, (g) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#fff'; g.fillRect(x * 16, y * 16, 16, 16); } }, false);
const startLine = new THREE.Mesh(new THREE.PlaneGeometry(W, 3), new THREE.MeshStandardMaterial({ map: startTex }));
startLine.rotation.x = -Math.PI / 2; startLine.rotation.z = Math.atan2(tans[0].x, tans[0].z); startLine.position.set(pts[0].x, 0.08, pts[0].z);
scene.add(startLine);

// ground
const grassTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#5fae46'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) { g.fillStyle = `hsla(${95 + Math.random() * 30},55%,${30 + Math.random() * 25}%,.5)`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
});
grassTex.repeat.set(60, 60);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

// distant low-poly mountains
const mountMat = new THREE.MeshStandardMaterial({ color: 0x8fb0cc, flatShading: true, roughness: 1, fog: false });
const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f8ff, flatShading: true, fog: false });
for (let i = 0; i < 26; i++) {
  const a = i / 26 * Math.PI * 2 + rand(-0.1, 0.1), r = rand(420, 560), h = rand(70, 170);
  const m = new THREE.Mesh(new THREE.ConeGeometry(rand(60, 110), h, 6), mountMat);
  m.position.set(Math.cos(a) * r + 15, h / 2 - 5, Math.sin(a) * r + 50); m.rotation.y = rand(0, 3);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(m.geometry.parameters.radius * 0.35, h * 0.32, 6), snowMat);
  cap.position.y = h * 0.34; cap.rotation.y = 0; m.add(cap); scene.add(m);
}

const distToTrack = (x, z) => { let b = 1e9; for (let i = 0; i < N; i += 4) { const d = (pts[i].x - x) ** 2 + (pts[i].z - z) ** 2; if (d < b) b = d; } return Math.sqrt(b); };

// ---------- Racers ----------
const KARTS = ['kart-oobi', 'kart-oodi', 'kart-ooli', 'kart-oopi', 'kart-oozi', 'kart-oobi'];
const KART_PICK = [['kart-oobi', 'Grape'], ['kart-oodi', 'Bubblegum'], ['kart-ooli', 'Banana'], ['kart-oopi', 'Mint'], ['kart-oozi', 'Vanilla']];
const NAMES = ['You', 'Rosa', 'Bolt', 'Kai', 'Zix', 'Sir Lance'];
const racers = [];
const DRIVERS = ['character-female-a', 'character-male-c', 'character-female-d', 'character-male-e', 'character-robot', 'character-knight'];
// Racer 0 is the player: kart and driver come from the start-screen picker (looks only).
KARTS[0] = ride('kart', 'kart', KART_PICK.map(k => k[0])); DRIVERS[0] = ride('kart', 'driver', CHARACTERS.map(c => c[0]));
const driverMixers = [];
world.onUpdate(dt => { for (const m of driverMixers) m.update(dt); });

async function makeKart(i) {
  const g = new THREE.Group();
  const kart = fit(await model('car-kit', KARTS[i]), 3.2, 'z'); g.add(kart);
  if (i === 5) kart.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.multiplyScalar(0.6); } });
  // Swap Kenney's built-in blob driver for an animated mini-character (drive clip) so each racer looks like a person.
  const seat = kart.getObjectByName('character');
  if (seat) {
    kart.updateMatrixWorld(true);
    const p = new THREE.Box3().setFromObject(seat);
    seat.visible = false;
    try {
      const d = fit(await model('mini-characters', DRIVERS[i]), 1.35, 'y');
      d.position.set((p.min.x + p.max.x) / 2, p.min.y - 0.2, (p.min.z + p.max.z) / 2);
      g.add(d);
      const a = animate(d, 'drive'); if (a) driverMixers.push(a.mixer);
    } catch (e) { seat.visible = true; }
  }
  const shield = new THREE.Mesh(new THREE.SphereGeometry(2.4, 24, 16), new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.25, depthWrite: false }));
  shield.position.y = 1; shield.visible = false; g.add(shield);
  scene.add(g);
  return { g, kart, shield };
}

function gridPose(slot) {
  const row = Math.floor(slot / 2), side = slot % 2 ? -1 : 1, idx = (N - 6 - row * 7) % N;
  return { idx, offset: side * 3.5, pos: pts[idx].clone().addScaledVector(nrms[idx], side * 3.5), heading: Math.atan2(tans[idx].x, tans[idx].z) };
}

const TREES = ['tree_default', 'tree_oak', 'tree_pineTallA_detailed', 'tree_pineRoundC', 'tree_detailed', 'tree_fat', 'tree_tall'];
const PROPS = ['rock_largeA', 'rock_largeC', 'plant_bushLarge', 'flower_redA', 'flower_yellowB', 'flower_purpleA', 'plant_bushDetailed'];
async function build() {
  await preload([...KARTS.map(k => ['car-kit', k]), ...DRIVERS.map(d => ['mini-characters', d]), ...TREES.concat(PROPS).map(n => ['nature-kit', n]), ...['grandStandCovered', 'bannerTowerRed', 'flagCheckers'].map(n => ['racing-kit', n])]).catch(() => {}); // all at once, not one after another
  const scenery = [];
  for (let i = 0; i < 6; i++) {
    const k = await makeKart(i);
    racers.push({
      ...k, name: NAMES[i], ai: i > 0, ...gridPose(i), lap: -1, done: false, finishTime: 0,
      speed: 0, skill: 0.86 + i * 0.022, stun: 0, boost: 0, shieldT: 0, drift: 0, driftCharge: 0, item: null,
    });
  }
  // scenery: trees, rocks, flowers off-track; grandstands and banners near start
  const protos = {};
  for (const n of [...TREES, ...PROPS]) protos[n] = await model('nature-kit', n);
  let placed = 0;
  while (placed < 260) {
    const x = rand(-300, 330), z = rand(-240, 380), d = distToTrack(x, z);
    if (d < W / 2 + 6) continue;
    const isTree = Math.random() < 0.6, name = pick(isTree ? TREES : PROPS);
    const o = fit(protos[name].clone(), isTree ? rand(8, 16) : name.startsWith('rock') ? rand(2, 5) : rand(1, 2.5));
    o.position.set(x, 0, z); o.rotation.y = rand(0, 6.28); scene.add(o); placed++;
  }
  const stand = await model('racing-kit', 'grandStandCovered');
  for (const [off, sd] of [[-20, 1], [10, 1], [-20, -1]]) {
    const i = (N + off) % N, o = fit(stand.clone(), 30, 'x'), p = pts[i].clone().addScaledVector(nrms[i], sd * (W / 2 + 26));
    o.position.copy(p); o.rotation.y = Math.atan2(tans[i].x, tans[i].z) + (sd > 0 ? -Math.PI / 2 : Math.PI / 2); scene.add(o);
  }
  // start/finish arch: two posts and a checkered banner
  const arch = new THREE.Group(), postMat = new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.4 });
  for (const s of [-1, 1]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 9, 12), postMat); post.position.set(s * (W / 2 + 2), 4.5, 0); post.castShadow = true; arch.add(post); }
  const bannerTex = textTexture('FINISH', { w: 1024, h: 128, bg: '#111', color: '#fff', font: 'bold 96px system-ui', radius: 0 });
  const top = new THREE.Mesh(new THREE.BoxGeometry(W + 5, 2, 0.6), [postMat, postMat, postMat, postMat, new THREE.MeshBasicMaterial({ map: bannerTex }), new THREE.MeshBasicMaterial({ map: bannerTex })]);
  top.position.y = 9; top.castShadow = true; arch.add(top);
  arch.position.copy(pts[0]); arch.rotation.y = Math.atan2(tans[0].x, tans[0].z); scene.add(arch);
  const banner = await model('racing-kit', 'bannerTowerRed'), flag = await model('racing-kit', 'flagCheckers');
  for (let i = 40; i < N; i += 90) {
    const sd = (i / 90) % 2 ? 1 : -1, o = fit((i % 180 ? banner : flag).clone(), 7), p = pts[i].clone().addScaledVector(nrms[i], sd * (W / 2 + 4));
    o.position.copy(p); o.rotation.y = Math.atan2(tans[i].x, tans[i].z); scene.add(o);
  }
  buildBoxes();
}

// ---------- Question boxes ----------
const boxes = [];
const qTex = textTexture('?', { w: 256, h: 256, bg: null, color: '#fff', font: 'bold 200px system-ui' });
function buildBoxes() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xff8800, emissiveIntensity: 0.9, transparent: true, opacity: 0.85, roughness: 0.2, metalness: 0.3 });
  const faceMat = new THREE.MeshBasicMaterial({ map: qTex, transparent: true, toneMapped: false });
  for (const u of [0.13, 0.36, 0.6, 0.83]) {
    const i = Math.floor(u * N);
    for (const off of [-4.5, 0, 4.5]) {
      const g = new THREE.Group();
      const cube = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
      const face = new THREE.Mesh(new THREE.BoxGeometry(2.05, 2.05, 2.05), faceMat);
      g.add(cube, face);
      g.position.copy(pts[i]).addScaledVector(nrms[i], off).setY(1.6);
      scene.add(g); boxes.push({ g, idx: i, off, cool: 0, phase: Math.random() * 6 });
    }
  }
}
// Hard: each row slides across the road, and one box per row is a red "!" sign that spins whoever hits it.
let slideT = 0;
function addTrickBoxes() {
  const red = new THREE.MeshStandardMaterial({ color: 0xff2b3d, emissive: 0xc00018, emissiveIntensity: 0.9, roughness: 0.4 });
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  for (let row = 0; row < boxes.length; row += 3) {
    const b = boxes[row + Math.floor(Math.random() * 3)], tan = tans[b.idx];
    b.trick = true; b.g.clear(); b.g.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.3, 0.4), white), sign = new THREE.Mesh(new THREE.BoxGeometry(1.95, 1.95, 0.5), red);
    rim.rotation.z = sign.rotation.z = Math.PI / 4; b.g.add(rim, sign);
    for (const s of [-1, 1]) { const mark = textPlane('!', 2.2, { w: 256, h: 256, bg: null, font: 'bold 220px system-ui' }); mark.position.z = s * 0.3; if (s < 0) mark.rotation.y = Math.PI; b.g.add(mark); }
  }
}
function slideBoxes(dt) {
  slideT += dt;
  for (const b of boxes) { const o = b.off + Math.sin(slideT * 0.9 + b.idx) * 2.6; b.g.position.x = pts[b.idx].x + nrms[b.idx].x * o; b.g.position.z = pts[b.idx].z + nrms[b.idx].z * o; }
}

// ---------- Items ----------
const svg = (body, fill) => `<svg viewBox="0 0 24 24" width="50" height="50" fill="${fill}" stroke="#fff" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ITEMS = [
  { id: 'turbo', icon: svg('<path d="M14 2L4 14h6l-1 8 11-13h-7z"/>', '#ffb020'), name: 'Turbo', w: 4 },
  { id: 'mega', icon: svg('<path d="M9 2L1 13h5l-1 8 8-12H8z"/><path d="M19 2l-8 11h5l-1 8 8-12h-5z"/>', '#ff5a36'), name: 'Mega Turbo', w: 2 },
  { id: 'shield', icon: svg('<path d="M12 2l8 3v6c0 5.5-3.5 9-8 11-4.5-2-8-5.5-8-11V5z"/>', '#4dc3ff'), name: 'Shield', w: 2 },
  { id: 'star', icon: svg('<path d="M12 2l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 18l-6.4 3.6L7 14.5 1.7 9.5l7.2-.9z"/>', '#ffe14d'), name: 'Star (stuns the kart ahead)', w: 3 },
];
const itemEl = document.getElementById('item');
function giveItem(r) {
  const bag = ITEMS.flatMap(it => Array(it.w).fill(it));
  // racers in the back get better items
  const place = ranking().indexOf(r);
  r.item = place >= 3 && Math.random() < 0.5 ? ITEMS[1] : pick(bag);
  if (!r.ai) { itemEl.innerHTML = `${r.item.icon}<span>${r.item.name} · Space</span>`; itemEl.classList.add('show'); }
}
function useItem(r) {
  const it = r.item; if (!it) return; r.item = null;
  if (!r.ai) { itemEl.classList.remove('show'); sfx(it.id === 'star' ? 'shoot' : 'boost'); }
  if (it.id === 'turbo') r.boost = 2.2;
  if (it.id === 'mega') r.boost = 4;
  if (it.id === 'shield') r.shieldT = 10;
  if (it.id === 'star') {
    const order = ranking(), ahead = order[order.indexOf(r) - 1];
    if (ahead) launchStar(r, ahead); else r.boost = 1.5;
  }
}
const stars = [];
const starGeo = new THREE.OctahedronGeometry(0.8), starMat = new THREE.MeshBasicMaterial({ color: 0xffe14d, toneMapped: false });
function launchStar(from, target) {
  const m = new THREE.Mesh(starGeo, starMat); m.position.copy(from.pos).setY(1.5); scene.add(m);
  stars.push({ m, target, t: 0 });
}
function hitRacer(r, trick = false) {
  if (r.shieldT > 0) { r.shieldT = 0; fx.burst(r.pos.clone().setY(1.5), { color: 0x66ccff, count: 40 }); if (!r.ai) toast('Shield saved you!', { size: 'small' }); return; }
  r.stun = trick ? 0.7 : 1.4; r.speed *= trick ? 0.5 : 0.3;
  fx.burst(r.pos.clone().setY(1.5), { color: 0xffe14d, count: 50, speed: 8 });
  if (!r.ai) { shake(0.6); sfx('hit'); toast(trick ? 'Trick box! Go for the gold ? boxes' : 'Hit!', { size: 'small' }); }
}

// ---------- Race logic ----------
const progress = r => r.lap * N + ((r.idx - (N - 30) + N) % N); // start counted from just behind the line
const ranking = () => [...racers].sort((a, b) => (b.done - a.done) || (a.done && b.done ? a.finishTime - b.finishTime : progress(b) - progress(a)));
function nearestIdx(r) {
  let best = r.idx, bd = 1e9;
  for (let k = -25; k <= 40; k++) { const i = (r.idx + k + N) % N, d = pts[i].distanceToSquared(r.pos); if (d < bd) { bd = d; best = i; } }
  if (r.idx > N - 60 && best < 60) r.lap++;          // crossed the line forward
  if (r.idx < 60 && best > N - 60) r.lap--;          // reversed over it
  r.idx = best;
  return best;
}

let trickBoxes = false, racing = false, raceTime = 0, finished = false;
const up = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3();

function updatePlayer(r, dt) {
  const a = input.axis();
  const i = r.idx, lateral = tmp.copy(r.pos).sub(pts[i]).dot(nrms[i]), off = Math.abs(lateral) > W / 2 + 1.2;
  let top = MAX * (off ? 0.45 : 1) * (r.boost > 0 ? 1.45 : 1);
  if (r.stun > 0) { top = 0; r.heading += dt * 12; }
  const throttle = r.stun > 0 ? 0 : Math.max(a.y, input.touch && a.y > -0.3 ? 1 : 0); // touch: auto-gas
  if (throttle > 0) r.speed += (r.boost > 0 ? 60 : 22) * throttle * dt;
  else if (a.y < 0) r.speed -= 40 * dt;
  else r.speed -= 8 * dt;
  r.speed = clamp(r.speed, -10, top + (r.speed > top ? (r.speed - top) * 0.9 : 0));
  if (r.speed > top) r.speed = damp(r.speed, top, 2, dt);
  // drift: hold Shift while turning for a tighter turn; release for a spark boost
  const drifting = (input.down('ShiftLeft') || input.down('ShiftRight')) && Math.abs(a.x) > 0.2 && r.speed > 14;
  if (drifting) { r.drift = r.drift || Math.sign(a.x); r.driftCharge += dt; }
  else if (r.drift) { if (r.driftCharge > 0.8) { r.boost = Math.max(r.boost, r.driftCharge > 1.8 ? 1.3 : 0.7); sfx('boost'); } r.drift = 0; r.driftCharge = 0; }
  const steer = (r.drift ? r.drift * 0.6 + a.x * 0.6 : a.x) * clamp(r.speed / 12, -1, 1);
  r.heading -= steer * (r.drift ? 2.4 : 1.9) * dt;
  const fwd = tmp.set(Math.sin(r.heading), 0, Math.cos(r.heading));
  r.pos.addScaledVector(fwd, r.speed * dt);
  if (r.drift) r.pos.addScaledVector(fwd.set(Math.cos(r.heading), 0, -Math.sin(r.heading)), r.drift * r.speed * 0.12 * dt);
  // soft wall far off track
  const ni = nearestIdx(r), lat = tmp.copy(r.pos).sub(pts[ni]).dot(nrms[ni]);
  if (Math.abs(lat) > W / 2 + 14) { r.pos.addScaledVector(nrms[ni], -Math.sign(lat) * (Math.abs(lat) - (W / 2 + 14))); r.speed *= 0.95; }
  if (input.pressed('Space') || input.pressed('KeyE') || input.pressed('Enter')) useItem(r); // Space is the action key in every game; E still works
  if (r.drift && r.driftCharge > 0.8) fx.burst(r.pos.clone().addScaledVector(fwd.set(Math.sin(r.heading), 0, Math.cos(r.heading)), -1.6).setY(0.3), { color: r.driftCharge > 1.8 ? 0xff5cf0 : 0x4dc3ff, count: 2, speed: 3, size: 0.25, life: 0.3 });
  r.kart.rotation.z = damp(r.kart.rotation.z, -steer * 0.12, 8, dt);
  r.kart.rotation.y = damp(r.kart.rotation.y, r.drift ? r.drift * -0.35 : 0, 6, dt);
}

function updateAI(r, dt) {
  const player = racers[0];
  const gap = progress(r) - progress(player);
  const band = clamp(1 - gap / 600, byLevel(0.75, 0.82, 0.9), byLevel(1, 1.12, 1.15));          // rubber band so races stay close
  let top = MAX * r.skill * band * (r.boost > 0 ? 1.4 : 1);
  if (r.stun > 0) { top = 0; r.heading += dt * 12; }
  r.speed = damp(r.speed, top, r.stun > 0 ? 6 : 1.2, dt);
  const look = (r.idx + 14) % N, target = pts[look].clone().addScaledVector(nrms[look], r.offset);
  const want = Math.atan2(target.x - r.pos.x, target.z - r.pos.z);
  let d = want - r.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
  if (r.stun <= 0) r.heading += clamp(d, -2.5 * dt, 2.5 * dt);
  r.pos.addScaledVector(tmp.set(Math.sin(r.heading), 0, Math.cos(r.heading)), r.speed * dt);
  nearestIdx(r);
  if (Math.random() < dt * 0.15) r.offset = rand(-5, 5);
  if (r.item && Math.random() < dt * 0.25) useItem(r);
  r.kart.rotation.z = damp(r.kart.rotation.z, -clamp(d, -1, 1) * 0.12, 8, dt);
}

function collide() {
  for (let a = 0; a < racers.length; a++) for (let b = a + 1; b < racers.length; b++) {
    const A = racers[a], B = racers[b], d = A.pos.distanceTo(B.pos);
    if (d < 2.6 && d > 0.001) {
      const push = tmp.copy(A.pos).sub(B.pos).setY(0).normalize().multiplyScalar((2.6 - d) / 2);
      A.pos.add(push); B.pos.sub(push);
      if (!A.ai || !B.ai) { const other = A.ai ? A : B; other.speed *= 0.97; }
    }
  }
}

async function checkBoxes(dt, t) {
  if (trickBoxes) slideBoxes(dt);
  for (const b of boxes) {
    b.cool -= dt;
    b.g.visible = b.cool <= 0;
    if (!b.trick) { b.g.rotation.y = t * 1.5 + b.phase; b.g.rotation.x = Math.sin(t + b.phase) * 0.3; }
    b.g.position.y = 1.6 + Math.sin(t * 2 + b.phase) * 0.3;
    if (b.cool > 0) continue;
    for (const r of racers) {
      if (r.net || r.done || Math.hypot(r.pos.x - b.g.position.x, r.pos.z - b.g.position.z) > 2.6) continue;
      b.cool = 3; fx.burst(b.g.position, { color: b.trick ? 0xff2b3d : 0xffb020, count: 40 });
      if (b.trick) { hitRacer(r, true); continue; }
      if (r.ai) { if (!r.item && Math.random() < byLevel(0.3, 0.55, 0.75)) giveItem(r); continue; }
      if (r.item) { sfx('coin'); continue; } // already holding one
      sfx('coin');
      const res = await quiz.ask({ title: '? Box', reward: 'Answer right to win an item' });
      if (res.correct) { giveItem(r); sfx('power'); } else toast('No item this time', { size: 'small' });
    }
  }
}

function updateStars(dt) {
  for (let s = stars.length - 1; s >= 0; s--) {
    const st = stars[s]; st.t += dt;
    const goal = st.target.pos.clone().setY(1.5);
    st.m.position.lerp(goal, clamp(dt * 3 + st.t * dt * 6, 0, 1));
    st.m.rotation.y += dt * 10;
    if (Math.random() < 0.6) fx.burst(st.m.position, { color: 0xffe14d, count: 1, speed: 1, size: 0.3, life: 0.4, gravity: 0 });
    if (st.m.position.distanceTo(goal) < 1.5 || st.t > 4) { scene.remove(st.m); stars.splice(s, 1); hitRacer(st.target); if (st.target.net) room.net.set(room.x(`hit/${st.target.net}`), Date.now()); }
  }
}

// ---------- Minimap ----------
const mm = document.getElementById('minimap'), mg = mm.getContext('2d');
let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
pts.forEach(p => { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); });
const sc = 340 / Math.max(maxX - minX, maxZ - minZ), mx = x => 30 + (x - minX) * sc, mz = z => 30 + (z - minZ) * sc;
const COLORS = ['#ffffff', '#ff4d6d', '#4dc3ff', '#ffd34d', '#7dff6b', '#c77dff'];
function drawMinimap() {
  mg.clearRect(0, 0, 400, 400);
  mg.lineWidth = 18; mg.strokeStyle = 'rgba(255,255,255,.25)'; mg.lineJoin = 'round';
  mg.beginPath(); pts.forEach((p, i) => i ? mg.lineTo(mx(p.x), mz(p.z)) : mg.moveTo(mx(p.x), mz(p.z))); mg.closePath(); mg.stroke();
  for (const b of boxes) if (b.cool <= 0) { mg.fillStyle = b.trick ? '#ff2b3d' : '#ffb020'; mg.fillRect(mx(b.g.position.x) - 4, mz(b.g.position.z) - 4, 8, 8); }
  racers.slice().reverse().forEach(r => {
    const i = racers.indexOf(r); mg.fillStyle = COLORS[i]; mg.beginPath(); mg.arc(mx(r.pos.x), mz(r.pos.z), i ? 9 : 13, 0, 7); mg.fill();
    if (!i) { mg.lineWidth = 4; mg.strokeStyle = '#000'; mg.stroke(); }
  });
}

// ---------- Main loop ----------
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const speedEl = document.getElementById('speed');
const camOff = new THREE.Vector3(), lookAt = new THREE.Vector3();

world.onUpdate((dt, t) => {
  if (racing) raceTime += dt;
  for (const r of racers) {
    r.stun -= dt; r.boost -= dt; r.shieldT -= dt;
    r.shield.visible = r.shieldT > 0;
    if (r.net) updateNet(r, dt);
    else if (racing && !r.done) (r.ai ? updateAI : updatePlayer)(r, dt);
    else if (r.done) { r.speed = damp(r.speed, r.ai ? r.speed : 8, 1, dt); if (r.ai) updateAI(r, dt); else { r.heading = damp(r.heading, Math.atan2(tans[r.idx].x, tans[r.idx].z), 1, dt); r.pos.addScaledVector(tmp.set(Math.sin(r.heading), 0, Math.cos(r.heading)), r.speed * dt); nearestIdx(r); } }
    if (!r.net && !r.done && r.lap >= LAPS) { r.done = true; r.finishTime = raceTime; if (!r.ai) finish(); }
    r.g.position.copy(r.pos); r.g.rotation.y = r.heading;
    r.g.position.y = Math.sin(t * 30 + r.idx) * 0.03 * Math.min(1, r.speed / 10);
    if (r.boost > 0) fx.burst(r.pos.clone().addScaledVector(tmp.set(Math.sin(r.heading), 0, Math.cos(r.heading)), -1.8).setY(0.6), { color: 0xff7b00, count: 2, speed: 2, size: 0.45, life: 0.35, gravity: -2 });
  }
  if (racing) { collide(); checkBoxes(dt, t); updateStars(dt); }
  else boxes.forEach(b => { if (!b.trick) b.g.rotation.y = t * 1.5 + b.phase; });

  const p = racers[0];
  if (!p) return;
  camOff.set(-Math.sin(p.heading) * 8.5, 3.6, -Math.cos(p.heading) * 8.5);
  lookAt.copy(p.pos).addScaledVector(tmp.set(Math.sin(p.heading), 0, Math.cos(p.heading)), 4).setY(1.4);
  follow(camera, p.pos, camOff, lookAt, dt, 6);
  shakeUpdate(camera, dt);
  camera.fov = damp(camera.fov, p.boost > 0 ? 78 : 62 + p.speed * 0.15, 4, dt); camera.updateProjectionMatrix();
  world.followShadow(p.pos);

  const rank = ranking().indexOf(p) + 1;
  hud('lap', `Lap ${clamp(p.lap + 1, 1, LAPS)} / ${LAPS}`);
  hud('pos', `Place ${ordinal(rank)} of ${racers.length}`);
  hud('time', `Time ${raceTime.toFixed(1)}s`);
  speedEl.innerHTML = `${Math.round(Math.abs(p.speed) * 3.6)} <small>km/h</small>`;
  if (p._lastLap !== p.lap && racing) { if (p.lap > 0 && p.lap < LAPS) { toast(p.lap === LAPS - 1 ? 'FINAL LAP!' : `LAP ${p.lap + 1}`); sfx('power'); } p._lastLap = p.lap; }
  drawMinimap();
});

function finish() {
  racing = false; // player stops controlling; AIs keep going in finish()
  const place = ranking().filter(r => r.done).length;
  toast(place === 1 ? 'YOU WIN!' : `Finished ${ordinal(place)}!`);
  setTimeout(() => {
    showResults({
      title: place === 1 ? 'Champion!' : `${ordinal(place)} Place`, stats: quiz.stats, win: place <= 3,
      final: -raceTime, finalLabel: `${raceTime.toFixed(1)}s`,
      lines: [`Race time ${raceTime.toFixed(1)}s`, `${LAPS} laps`],
    });
  }, 2500);
  // let AIs finish in the background
  world.onUpdate(dt => { for (const r of racers) if (r.ai && !r.net && !r.done) { updateAI(r, dt); if (r.lap >= LAPS) { r.done = true; r.finishTime = raceTime; } } });
}

window.DBG = { get laps() { return LAPS; }, quiz, ranking, racers, pts, tans, nrms, camera, world, boxes };
await build();
document.querySelector('.rg-loading').remove();
world.start();
// opening fly-in while the intro card is up
let intro = true;
world.onUpdate((dt, t) => { if (!intro) return; camera.position.set(Math.cos(t * 0.15) * 60 + pts[0].x, 28, Math.sin(t * 0.15) * 60 + pts[0].z); camera.lookAt(pts[0]); });
const picked = await showIntro({
  pickers: [
    { game: 'kart', slot: 'kart', label: 'Choose your kart', options: KART_PICK.map(([id, name]) => ({ id, name, img: () => thumb('car-kit', id, { yaw: 2.4, pitch: 0.45, dist: 1.6, hide: ['character'] }) })) },
    { game: 'kart', slot: 'driver', label: 'Choose your driver', options: characterOptions(thumb) },
  ],
  title: 'Turbo Track', tagline: 'Race for first place. Smash ? boxes. Answer right to power up.', music: 'race', color: '#ffb020',
  howto: ['Drive through glowing <b>?</b> boxes', 'Answer the question right to win an item', 'Turbo, Mega Turbo, Shield, Star', 'Cross the line first on the last lap'],
  controls: ['<b>W/↑</b> gas · <b>S/↓</b> brake', '<b>A D / ← →</b> steer', '<b>Space</b> use item (turbo!) · <b>1-4</b> answer', '<b>Shift</b> drift, release to boost'],
  levels: {
    easy: '3 laps. Slower rivals who wait for you.',
    medium: '3 laps. Five close rivals.',
    hard: '4 laps. Fast rivals, sliding boxes, and red <b>!</b> trick boxes that spin you.',
  },
});
if (!new URLSearchParams(location.search).get('laps')) LAPS = byLevel(3, 3, 4);
racers.forEach((r, i) => { r.skill = byLevel(0.74 + i * 0.02, 0.86 + i * 0.022, 0.93 + i * 0.022); });
trickBoxes = byLevel(false, false, true); if (trickBoxes) addTrickBoxes();
if (picked.kart !== KARTS[0] || picked.driver !== DRIVERS[0]) {
  KARTS[0] = picked.kart; DRIVERS[0] = picked.driver;
  const me = racers[0], k = await makeKart(0);
  k.g.position.copy(me.g.position); k.g.quaternion.copy(me.g.quaternion);
  scene.remove(me.g); Object.assign(me, k);
}
intro = false;
if (room.active && room.list().length > 1) goOnline();
await countdown();
racing = true;


// ---------- Online race (room code) ----------
// Each device drives its own kart and sends where it is 10 times a second; other players' karts copy that.
// No CPU racers online (each device would invent different ones). Stars aimed at a player stun them on their own device.
function goOnline() {
  for (const r of racers.splice(1)) scene.remove(r.g);
  const me = racers[0], slot = Math.max(0, room.list().findIndex(p => p.pid === room.pid));
  Object.assign(me, gridPose(slot), { name: room.name });
  me.g.position.copy(me.pos); me.g.rotation.y = me.heading;
  const myPos = room.x(`pos/${room.pid}`);
  room.net.onDisconnectRemove(myPos);
  setInterval(() => room.net.set(myPos, {
    x: +me.pos.x.toFixed(2), z: +me.pos.z.toFixed(2), h: +me.heading.toFixed(3), s: +me.speed.toFixed(1), l: me.lap, i: me.idx,
    d: me.done ? 1 : 0, f: +me.finishTime.toFixed(2), b: me.boost > 0 ? 1 : 0, sh: me.shieldT > 0 ? 1 : 0, k: KARTS[0], dr: DRIVERS[0],
  }), 100);
  const t0 = Date.now();
  room.net.onValue(room.x(`hit/${room.pid}`), t => { if (t > t0) hitRacer(me); });
  const byPid = new Map(), making = new Set();
  room.net.onValue(room.x('pos'), all => {
    all = all || {};
    for (const [id, r] of byPid) if (!all[id]) { scene.remove(r.g); racers.splice(racers.indexOf(r), 1); byPid.delete(id); }
    for (const [id, m] of Object.entries(all)) {
      if (id === room.pid) continue;
      const r = byPid.get(id);
      if (r) { r.msg = m; continue; }
      if (making.has(id)) continue;
      making.add(id);
      addRemote(id, m).then(r => { making.delete(id); if (r) byPid.set(id, r); });
    }
  });
  async function addRemote(id, m) {
    const p = room.players[id]; if (!p) return null;
    const slotN = room.list().findIndex(q => q.pid === id), i = clamp(slotN, 1, 5);
    KARTS[i] = m.k || KARTS[i]; DRIVERS[i] = m.dr || DRIVERS[i];
    const k = await makeKart(i).catch(() => null); if (!k) return null;
    const tag = textPlane(p.name, 3.4, { w: 512, h: 128, font: 'bold 72px system-ui', color: '#fff', bg: 'rgba(0,0,0,.45)', radius: 40 });
    tag.position.y = 3.4; k.g.add(tag);
    const r = { ...k, tag, name: p.name, net: id, ai: true, msg: m, idx: m.i ?? 0, lap: m.l ?? -1, done: false, finishTime: 0,
      pos: new THREE.Vector3(m.x, 0, m.z), heading: m.h, speed: 0, stun: 0, boost: 0, shieldT: 0, item: null };
    racers.push(r);
    return r;
  }
}
function updateNet(r, dt) {
  const m = r.msg; if (!m) return;
  // aim a little ahead along their heading so 10 updates a second still look smooth
  const ax = m.x + Math.sin(m.h) * m.s * 0.1, az = m.z + Math.cos(m.h) * m.s * 0.1;
  r.pos.x = damp(r.pos.x, ax, 10, dt); r.pos.z = damp(r.pos.z, az, 10, dt);
  let d = m.h - r.heading; d = Math.atan2(Math.sin(d), Math.cos(d)); r.heading += d * Math.min(1, dt * 10);
  r.speed = m.s; r.lap = m.l; r.idx = m.i; r.boost = m.b ? 0.2 : 0; r.shieldT = m.sh ? 0.2 : 0;
  if (m.d && !r.done) { r.done = true; r.finishTime = m.f; }
  r.tag.lookAt(camera.position);
}
