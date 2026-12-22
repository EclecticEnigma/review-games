// Marble Rush: roll a glass marble down a twisting sky course. Forks in the track are the questions:
// roll under the arch with the right answer to hit a boost pad and a gem shower. Wrong lanes are muddy and bumpy.
import { THREE, createWorld, model, fit, createInput, createParticles, textPlane, damp, clamp, lerp, rand, pick, preload, shake, shakeUpdate } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, countdown, ride, byLevel, getLevel } from '../../shared/quiz.js';
import { sfx } from '../../shared/audio.js';
import { buildCourse, createPhysics, slideBumpers, R } from './course.js';

const FORKS = clamp(+(new URLSearchParams(location.search).get('forks') || 14), 1, 14);
const H = 1 / 120;                // fixed physics step

// ---------- themes: 0 candy pastel, 1 crystal cave, 2 sunset gold ----------
const TH = {
  skyTop: [0x6fc3ff, 0x1d0f4a, 0xff7a45], skyBot: [0xffd9f0, 0x7a47d6, 0xffd98a],
  a: [0xf0569e, 0x8a5cf0, 0xf7b83a], b: [0x3fc7a6, 0x5632b8, 0xe38a2c], rail: [0xffffff, 0x6ee7ff, 0xfff1c4],
  sun: [0xfff1d6, 0xc9b8ff, 0xffc27a], hemi: [0xcfe8ff, 0xd8c8ff, 0xffd9a8], cloud: [0xffffff, 0xd9c8ff, 0xffe2b8],
  island: [0x9be3a6, 0x9d86e8, 0xe8c36a], accent: [0xff7ab8, 0x7be4ff, 0xffd34d],
};
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
function themeCol(key, th, out = new THREE.Color()) {
  const i = Math.min(1, Math.floor(th)), f = th - i;
  return out.set(TH[key][i]).lerp(_c2.set(TH[key][i + 1]), f);
}

// ---------- world ----------
const world = createWorld({ sky: [TH.skyTop[0], TH.skyBot[0]], fog: [TH.skyBot[0], 90, 420], shadowSize: 34, bloom: { strength: 0.45, radius: 0.6, threshold: 0.92 }, exposure: 0.9, envIntensity: 0.35, far: 2500 });
const { scene, camera } = world;
const input = createInput({ buttons: [{ label: 'HOP', code: 'Space' }] });
const fx = createParticles(world, 1400);
const quiz = createQuiz(world);

// ---------- questions -> course ----------
// Built once behind the start card, and again after Start if the level or the question set (class room host) changed.
let questions, course, ph, ball, cps, mainSamples, root, glows, builtLevel, builtSet;
async function buildAll() {
  root?.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); });
  root?.removeFromParent();
  root = new THREE.Group(); scene.add(root);
  builtLevel = getLevel(); builtSet = quiz.set;
  questions = Array.from({ length: FORKS }, () => {
    const q = quiz.next();
    if (q.choices.length > 4) { const keep = [q.answer, ...q.choices.map((_, i) => i).filter(i => i !== q.answer).slice(0, 3)].sort(); q.answer = keep.indexOf(q.answer); q.choices = keep.map(i => q.choices[i]); }
    return q;
  });
  course = buildCourse({ laneCounts: questions.map(q => q.choices.length), correct: questions.map(q => q.answer), seed: 11, ramp: byLevel([0, 0.4], [0, 1], [0.4, 1.2]), rails: byLevel(true, false, false), slide: byLevel(false, false, true) });
  ph = createPhysics(course);
  ball = ph.newBall(course.start, 0);
  cps = course.checkpoints;
  mainSamples = course.order.flatMap(st => st.samples);
  seed = 12345; islands.length = spinners.length = 0;
  glows = buildTrack();
  buildBumpers(); buildArches(); buildGems(); buildClouds();
  await buildScenery();
  await buildFlags();
  spinners.push(...await buildFinish(), ...await buildStartCoins());
}
const LANE_COL = [0xff5d73, 0x4dc8ff, 0xffd34d, 0x7dff8a];

// ---------- track meshes (one draw call for the surface, one for rails) ----------
function Geo() { return { pos: [], nor: [], col: [], uv: [], idx: [] }; }
const P = (c, lat, h, o) => { o[0] = c.x + c.rx * lat + c.nx * h; o[1] = c.y + c.ry * lat + c.ny * h; o[2] = c.z + c.rz * lat + c.nz * h; return o; };
/** strip: array of {a:[x,y,z], b:[x,y,z], n:[x,y,z], ca:Color, cb:Color, v} -> quads between consecutive entries; winding fixed to face n. */
function strip(g, arr) {
  if (arr.length < 2) return;
  const base = g.pos.length / 3;
  for (const e of arr) {
    g.pos.push(...e.a, ...e.b); g.nor.push(...e.n, ...e.n);
    g.col.push(e.ca.r, e.ca.g, e.ca.b, (e.cb ?? e.ca).r, (e.cb ?? e.ca).g, (e.cb ?? e.ca).b);
    g.uv.push(0, e.v ?? 0, 1, e.v ?? 0);
  }
  const A = arr[0].a, B = arr[0].b, A1 = arr[1].a, n = arr[0].n;
  const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [A1[0] - A[0], A1[1] - A[1], A1[2] - A[2]];
  const cx = u[1] * w[2] - u[2] * w[1], cy = u[2] * w[0] - u[0] * w[2], cz = u[0] * w[1] - u[1] * w[0];
  const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
  for (let i = 0; i < arr.length - 1; i++) {
    const a = base + i * 2, b = a + 1, a1 = a + 2, b1 = a + 3;
    if (flip) g.idx.push(a, a1, b, b, a1, b1); else g.idx.push(a, b, a1, b, b1, a1);
  }
}
function geoMesh(g, mat) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nor, 3));
  if (g.col.length) geo.setAttribute('color', new THREE.Float32BufferAttribute(g.col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
  geo.setIndex(g.idx);
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; return m;
}
const col = new THREE.Color();
const MUD = new THREE.Color(0x6b4423), BOOSTC = new THREE.Color(0x2a2a40), PADC = new THREE.Color(0x40204a);
const tmp = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];

function buildTrack() {
  const top = Geo(), rails = Geo(), boost = Geo(), pads = Geo();
  const mk = (c, kind) => { // colour by theme / surface
    if (c.surf === 1) return MUD.clone().multiplyScalar(0.9 + 0.2 * ((c.s | 0) % 2));
    if (c.surf === 2) return BOOSTC.clone();
    if (c.surf === 3) return PADC.clone();
    const A = themeCol('a', c.th), B = themeCol('b', c.th);
    const k = kind === 'edge' ? themeCol('rail', c.th) : ((Math.floor(c.s / 3) & 1) ? A : B);
    return k;
  };
  for (const st of course.strands) {
    const a = st.samples, n = a.length;
    const mid = [], el = [], er = [], skl = [], skr = [], bot = [];
    for (const c of a) {
      const hw = c.hw, ed = Math.min(0.5, hw * 0.3), dark = col.clone().set(0x000000);
      const base = mk(c), edge = mk(c, 'edge'), side = base.clone().multiplyScalar(0.55);
      const cL = c.surf ? base : edge;
      const p = (lat, h) => P(c, lat, h, [0, 0, 0]);
      el.push({ a: p(-hw, 0), b: p(-hw + ed, 0), n: [c.nx, c.ny, c.nz], ca: cL, cb: base, v: c.s });
      mid.push({ a: p(-hw + ed, 0), b: p(hw - ed, 0), n: [c.nx, c.ny, c.nz], ca: base, v: c.s });
      er.push({ a: p(hw - ed, 0), b: p(hw, 0), n: [c.nx, c.ny, c.nz], ca: base, cb: cL, v: c.s });
      skl.push({ a: p(-hw * 0.78, -0.75), b: p(-hw, 0), n: [-c.rx, -c.ry, -c.rz], ca: side, cb: side });
      skr.push({ a: p(hw, 0), b: p(hw * 0.78, -0.75), n: [c.rx, c.ry, c.rz], ca: side, cb: side });
      bot.push({ a: p(hw * 0.78, -0.75), b: p(-hw * 0.78, -0.75), n: [-c.nx, -c.ny, -c.nz], ca: side.clone().multiplyScalar(0.7), cb: side.clone().multiplyScalar(0.7) });
    }
    for (const s of [el, mid, er, skl, skr, bot]) strip(top, s);
    // end caps
    for (const [i, sgn] of [[0, -1], [n - 1, 1]]) {
      const c = a[i], hw = c.hw, side = mk(c).multiplyScalar(0.6), p = (lat, h) => P(c, lat, h, [0, 0, 0]);
      strip(top, [{ a: p(-hw, 0), b: p(hw, 0), n: [c.tx * sgn, c.ty * sgn, c.tz * sgn], ca: side }, { a: p(-hw * 0.78, -0.75), b: p(hw * 0.78, -0.75), n: [c.tx * sgn, c.ty * sgn, c.tz * sgn], ca: side }]);
    }
    // rails
    for (const sg of [-1, 1]) {
      let run = [];
      const flush = () => {
        if (run.length > 1) {
          const inn = [], tp = [], out = [];
          for (const c of run) {
            const hw = c.hw, rc = themeCol('rail', c.th), rd = rc.clone().multiplyScalar(0.7), p = (lat, h) => P(c, lat, h, [0, 0, 0]);
            inn.push({ a: p(sg * (hw - 0.4), 0), b: p(sg * (hw - 0.4), 0.9), n: [-sg * c.rx, -sg * c.ry, -sg * c.rz], ca: rd });
            tp.push({ a: p(sg * (hw - 0.4), 0.9), b: p(sg * hw, 0.9), n: [c.nx, c.ny, c.nz], ca: rc });
            out.push({ a: p(sg * hw, 0.9), b: p(sg * hw, 0), n: [sg * c.rx, sg * c.ry, sg * c.rz], ca: rd });
          }
          strip(rails, inn); strip(rails, tp); strip(rails, out);
        }
        run = [];
      };
      for (const c of a) { if (c.rail) run.push(c); else flush(); }
      flush();
    }
    // glow overlays on boost pads / jump pads
    for (const [kind, g] of [[2, boost], [3, pads]]) {
      let run = [];
      const flush = () => {
        if (run.length > 1) strip(g, run.map(c => ({ a: P(c, -c.hw * 0.78, 0.04, [0, 0, 0]), b: P(c, c.hw * 0.78, 0.04, [0, 0, 0]), n: [c.nx, c.ny, c.nz], ca: col, v: c.s / (kind === 2 ? 3 : 2.5) })));
        run = [];
      };
      for (const c of a) { if (c.surf === kind) run.push(c); else flush(); }
      flush();
    }
  }
  const trackMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05, envMapIntensity: 0.6 });
  const t = geoMesh(top, trackMat); t.receiveShadow = true; t.castShadow = true; root.add(t);
  const r = geoMesh(rails, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.1, emissive: 0x222233, envMapIntensity: 0.8 })); r.castShadow = true; r.receiveShadow = true; root.add(r);
  const chev = (c1, c2) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = c1; g.lineWidth = 22; g.lineJoin = 'miter'; g.beginPath(); g.moveTo(14, 100); g.lineTo(64, 48); g.lineTo(114, 100); g.stroke();
    g.strokeStyle = c2; g.lineWidth = 8; g.beginPath(); g.moveTo(14, 60); g.lineTo(64, 8); g.lineTo(114, 60); g.stroke();
    const tx = new THREE.CanvasTexture(cv); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.colorSpace = THREE.SRGBColorSpace; return tx;
  };
  const glow = (g, tex, tint) => {
    if (!g.pos.length) return null;
    const m = geoMesh(g, new THREE.MeshBasicMaterial({ map: tex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, color: tint }));
    m.renderOrder = 2; root.add(m); return m;
  };
  return { boost: glow(boost, chev('#ffe14d', '#fff'), new THREE.Color(1.8, 1.6, 0.6)), pad: glow(pads, chev('#ff4fa3', '#ffd0ec'), new THREE.Color(1.8, 0.9, 1.4)) };
}

// ---------- bumpers ----------
let bumperMesh, capMesh;
const dummy = new THREE.Object3D();
function buildBumpers() {
  const n = course.bumpers.length;
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64; const g = cv.getContext('2d');
  for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#ff4f8b'; g.fillRect(0, i * 16, 64, 16); }
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.CylinderGeometry(1, 1, 1, 20); geo.translate(0, 0.5, 0);
  bumperMesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ map: tx, roughness: 0.3, emissive: 0x331122 }), n);
  bumperMesh.castShadow = bumperMesh.receiveShadow = true; bumperMesh.frustumCulled = false; root.add(bumperMesh);
  capMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0x664400, roughness: 0.3 }), n);
  capMesh.frustumCulled = false; root.add(capMesh);
  slideBumpers(course.bumpers, 0);
  placeBumpers();
  if (course.bumpers[0]?.slide) buildSlots();
}
function placeBumpers() {
  dummy.rotation.set(0, 0, 0);
  course.bumpers.forEach((b, i) => {
    dummy.position.set(b.x, b.y - 0.1, b.z); dummy.scale.set(b.r, b.h, b.r); dummy.updateMatrix(); bumperMesh.setMatrixAt(i, dummy.matrix);
    dummy.position.y += b.h; dummy.scale.set(b.r, b.r * 0.8, b.r); dummy.updateMatrix(); capMesh.setMatrixAt(i, dummy.matrix);
  });
  bumperMesh.instanceMatrix.needsUpdate = capMesh.instanceMatrix.needsUpdate = true;
}
/** Hard: a dark slot with arrow ends on the track shows how far each bumper slides. */
function buildSlots() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64; const g = cv.getContext('2d');
  g.fillStyle = 'rgba(24,18,48,.85)'; g.beginPath(); g.roundRect(2, 12, 252, 40, 20); g.fill();
  g.strokeStyle = '#ffd34d'; g.lineWidth = 7; g.lineCap = g.lineJoin = 'round';
  for (const [x, d] of [[26, 1], [230, -1]]) { g.beginPath(); g.moveTo(x + 9 * d, 21); g.lineTo(x - 3 * d, 32); g.lineTo(x + 9 * d, 43); g.stroke(); }
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4;
  const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  const im = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map: tx, transparent: true, depthWrite: false }), course.bumpers.length);
  const m = new THREE.Matrix4(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  course.bumpers.forEach(({ r, slide: { p, mid, reach } }, i) => {
    X.set(p.rx, p.ry, p.rz); Y.set(p.nx, p.ny, p.nz); Z.crossVectors(X, Y);
    m.makeBasis(X.multiplyScalar(2 * (reach + r)), Y, Z.multiplyScalar(1.7)).setPosition(...P(p, mid, 0.05, [0, 0, 0]));
    im.setMatrixAt(i, m);
  });
  im.frustumCulled = false; im.renderOrder = 1; root.add(im);
}

// ---------- fork arches with answer labels ----------
const buildArches = () => course.forks.forEach((fk, f) => {
  const q = questions[f];
  fk.lanes.forEach((ln, i) => {
    const c = ln.arch, hw = ln.hw, colr = LANE_COL[i % 4], g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: colr, emissive: colr, emissiveIntensity: 0.55, roughness: 0.3 });
    for (const s of [-1, 1]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 6.4, 12), mat); post.position.set(s * (hw + 0.2), 3.1, 0); post.castShadow = true; g.add(post); }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 1.2, 0.6, 0.6), mat); bar.position.y = 6.3; g.add(bar);
    const label = textPlane(q.choices[i], 7.8, { w: 512, h: 256, bg: 'rgba(18,20,46,0.88)', border: '#' + colr.toString(16).padStart(6, '0'), font: 'bold 64px system-ui' });
    label.position.set(ln.sway, 9.0, 0); label.rotation.y = Math.PI; g.add(label);
    g.position.set(c.x, c.y, c.z); g.rotation.y = Math.atan2(c.tx, c.tz);
    root.add(g);
  });
});

// ---------- gems ----------
const GEMC = [0xff5d9e, 0x4dd7ff, 0xffd34d, 0xa78bff];
let gems, gemGot, gemMesh;
function buildGems() {
  gems = course.gems; gemGot = new Uint8Array(gems.length);
  gemMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), gems.length);
  gemMesh.material.color.setScalar(1.7); gemMesh.frustumCulled = false;
  gems.forEach((g, i) => { gemMesh.setColorAt(i, col.set(g.shower ? 0xffd34d : GEMC[i % 4])); });
  gems.forEach((g, i) => { dummy.position.set(g.x, g.y, g.z); dummy.rotation.set(0, i, 0); dummy.scale.setScalar(g.shower ? 1.15 : 1); dummy.updateMatrix(); gemMesh.setMatrixAt(i, dummy.matrix); });
  root.add(gemMesh);
}
function updateGems(t, bx, by, bz) {
  let got = 0, dirty = false;
  for (let i = 0; i < gems.length; i++) {
    if (gemGot[i]) continue;
    const g = gems[i], dx = g.x - bx, dy = g.y - by, dz = g.z - bz, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < 3.6) { gemGot[i] = 1; dummy.scale.setScalar(0); dummy.updateMatrix(); gemMesh.setMatrixAt(i, dummy.matrix); got++; dirty = true; fx.burst({ x: g.x, y: g.y, z: g.z }, { color: g.shower ? 0xffd34d : GEMC[i % 4], count: 7, speed: 4, size: 0.22, life: 0.5, gravity: 3 }); continue; }
    if (d2 < 6400) {
      dummy.position.set(g.x, g.y + Math.sin(t * 3 + i) * 0.12, g.z); dummy.rotation.set(0, t * 2.5 + i, 0); dummy.scale.setScalar(g.shower ? 1.15 : 1);
      dummy.updateMatrix(); gemMesh.setMatrixAt(i, dummy.matrix); dirty = true;
    }
  }
  if (dirty) gemMesh.instanceMatrix.needsUpdate = true;
  return got;
}

// ---------- marble ----------
const marble = new THREE.Group();
const glassMat = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, roughness: 0.03, metalness: 0, ior: 1.5, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 2.2,
  thickness: 0.9, attenuationDistance: 2.2,
});
const glass = new THREE.Mesh(new THREE.SphereGeometry(R, 40, 28), glassMat); glass.castShadow = true;
const MARBLES = [['ff9ad5', 'Rose'], ['6fc8ff', 'Ocean'], ['8dff7a', 'Lime'], ['ffcf4d', 'Gold'], ['b48cff', 'Violet'], ['ff7a4d', 'Ember'], ['ffffff', 'Clear']];
// Real glass draws the whole scene twice, so only High and Max graphics use it; Standard tints a see-through surface instead.
const wantGlass = () => world.level >= 3;
let marbleHex, realGlass;
function setMarble(hex) {
  marbleHex = hex; realGlass = wantGlass();
  glassMat.attenuationColor.set('#' + hex); glassMat.color.set(realGlass ? '#ffffff' : '#' + hex);
  glassMat.transmission = realGlass ? 1 : 0; glassMat.transparent = !realGlass; glassMat.opacity = realGlass ? 1 : 0.45; glassMat.needsUpdate = true;
}
setMarble(ride('marble', 'color', MARBLES.map(m => m[0])));
const swirl = (() => {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128; const g = cv.getContext('2d');
  g.fillStyle = '#ff5fa8'; g.fillRect(0, 0, 256, 128);
  const cols = ['#4dd7ff', '#ffd34d', '#ffffff', '#a78bff'];
  for (let i = 0; i < 9; i++) { g.strokeStyle = cols[i % 4]; g.lineWidth = 10 + (i % 3) * 6; g.beginPath(); for (let x = 0; x <= 256; x += 8) g.lineTo(x, 14 + i * 13 + Math.sin(x / 256 * Math.PI * 4 + i) * 12); g.stroke(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const core = new THREE.Mesh(new THREE.SphereGeometry(R * 0.62, 24, 16), new THREE.MeshStandardMaterial({ map: swirl, emissiveMap: swirl, emissive: 0xffffff, emissiveIntensity: 0.45, roughness: 0.4 }));
marble.add(core, glass); scene.add(marble);
const shadowBlob = new THREE.Mesh(new THREE.CircleGeometry(0.6, 16), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.3, depthWrite: false }));
shadowBlob.rotation.x = -Math.PI / 2; scene.add(shadowBlob);

// ---------- scenery: clouds, islands, far peaks, flags ----------
let seed; // set in buildAll, so every build gets the same scenery
const rng = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const rr = (a, b) => a + rng() * (b - a);
const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, emissive: 0xffffff, emissiveIntensity: 0.1, fog: true });
function buildClouds() {
  const N = world.low ? 120 : 260, im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), cloudMat, N), o = new THREE.Object3D();
  for (let i = 0; i < N; i++) {
    const c = mainSamples[Math.floor(rng() * mainSamples.length)], a = rng() * 6.28, d = rr(10, 150);
    o.position.set(c.x + Math.cos(a) * d, c.y - rr(38, 95), c.z + Math.sin(a) * d);
    o.scale.set(rr(10, 30), rr(3, 7), rr(8, 18)); o.rotation.y = rng() * 3; o.updateMatrix(); im.setMatrixAt(i, o.matrix);
  }
  im.frustumCulled = false; root.add(im);
  // faint distant cloud floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.0 }));
  floor.visible = false; root.add(floor);
  // far peaks poking through the clouds
  const peakMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1 });
  const pk = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 6), peakMat, 22);
  for (let i = 0; i < 22; i++) {
    const c = mainSamples[Math.floor(rng() * mainSamples.length)], side = rng() < 0.5 ? -1 : 1, h = rr(90, 220), r = rr(40, 90);
    o.position.set(c.x + side * rr(260, 520), c.y - 120 + h / 2 - 20, c.z + rr(-200, 200)); o.scale.set(r, h, r); o.rotation.y = rng() * 3; o.updateMatrix(); pk.setMatrixAt(i, o.matrix);
    pk.setColorAt(i, col.set(0x9a8fd0).lerp(_c1.set(0xffffff), rng() * 0.4));
  }
  pk.frustumCulled = false; root.add(pk);
}

const decoLists = [
  [['platformer-kit', 'tree', 7], ['platformer-kit', 'mushrooms', 3], ['platformer-kit', 'plant', 2.5], ['nature-kit', 'tree_oak', 8], ['platformer-kit', 'hedge', 3]],
  [['nature-kit', 'rock_tallA', 7], ['nature-kit', 'rock_tallE', 8], ['nature-kit', 'stone_tallC', 6], ['platformer-kit', 'tree-pine-snow', 7], ['nature-kit', 'rock_largeA', 4]],
  [['nature-kit', 'tree_palmTall', 9], ['nature-kit', 'tree_fat_fall', 8], ['nature-kit', 'rock_largeC', 4], ['platformer-kit', 'tree-pine', 7], ['platformer-kit', 'rocks', 3]],
];
async function buildScenery() {
  const groundGeo = new THREE.CylinderGeometry(1, 0.96, 0.7, 9), rockGeo = new THREE.ConeGeometry(1, 1, 9);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x8a7a8e, flatShading: true, roughness: 1 });
  const grassMats = [0, 1, 2].map(i => new THREE.MeshStandardMaterial({ color: TH.island[i], roughness: 0.9 }));
  const count = world.low ? 10 : 20, step = mainSamples.length / count;
  for (let k = 0; k < count; k++) {
    const c = mainSamples[Math.min(mainSamples.length - 1, Math.floor((k + rng() * 0.6) * step))], th = Math.round(c.th), side = k % 2 ? 1 : -1;
    const rad = rr(7, 16), lat = side * (rad + rr(22, 48));
    const x = c.x + c.rx * lat, z = c.z + c.rz * lat, y = c.y - rr(10, 40);
    // keep clear of the track
    let ok = true;
    for (let i = 0; i < mainSamples.length && ok; i += 3) { const s = mainSamples[i]; if (Math.abs(s.y - y) < 40 && (s.x - x) ** 2 + (s.z - z) ** 2 < (rad + 14) ** 2) ok = false; }
    if (!ok) continue;
    const g = new THREE.Group();
    const top = new THREE.Mesh(groundGeo, grassMats[th]); top.scale.set(rad, 1, rad); top.receiveShadow = true;
    const rock = new THREE.Mesh(rockGeo, rockMat); rock.scale.set(rad * 0.96, rad * 1.1, rad * 0.96); rock.rotation.x = Math.PI; rock.position.y = -0.35 - rad * 0.55;
    g.add(top, rock);
    const list = decoLists[th], n = world.low ? 2 : 3 + Math.floor(rng() * 2);
    for (let j = 0; j < n; j++) {
      const [kit, name, size] = list[Math.floor(rng() * list.length)];
      try {
        const m = fit(await model(kit, name), size * rr(0.8, 1.3));
        const a = rng() * 6.28, d = rng() * rad * 0.65; m.position.set(Math.cos(a) * d, 0.35, Math.sin(a) * d); m.rotation.y = rng() * 6.28; g.add(m);
      } catch (e) { /* missing model: skip */ }
    }
    if (th === 1) for (let j = 0; j < 3; j++) { // glowing crystals on the crystal-cave islands
      const cr = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x9be8ff, emissive: 0x4ab8ff, emissiveIntensity: 1.2, roughness: 0.2 }));
      cr.scale.set(0.8, rr(2, 4.5), 0.8); const a = rng() * 6.28, d = rng() * rad * 0.7; cr.position.set(Math.cos(a) * d, 2, Math.sin(a) * d); cr.rotation.set(rr(-0.3, 0.3), 0, rr(-0.3, 0.3)); g.add(cr);
    }
    g.position.set(x, y, z); g.rotation.y = rng() * 6; root.add(g);
    g.userData = { y0: y, ph: rng() * 6 }; islands.push(g);
  }
}
const islands = [];
async function buildFlags() {
  const proto = await model('platformer-kit', 'flag');
  cps.forEach((c, i) => {
    if (i === 0) return;
    const f = fit(proto.clone(), 3.6); const hw = c.hw;
    f.position.set(c.x + c.rx * (hw + 0.4), c.y + c.ry * (hw + 0.4), c.z + c.rz * (hw + 0.4)); f.rotation.y = Math.atan2(c.tx, c.tz);
    root.add(f);
  });
}
async function buildFinish() {
  const c = course.finish.sample, g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0xaa7700, emissiveIntensity: 0.6, roughness: 0.3 });
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.7, 12, 14), mat); p.position.set(s * (c.hw - 1), 6, 0); p.castShadow = true; g.add(p); }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(c.hw * 2, 1.2, 1), mat); bar.position.y = 12; g.add(bar);
  const sign = textPlane('FINISH', c.hw * 1.6, { w: 1024, h: 256, bg: 'rgba(20,18,50,.9)', border: '#ffd34d', font: 'bold 150px system-ui' }); sign.position.set(0, 12, 0.55); sign.rotation.y = Math.PI; g.add(sign);
  g.position.set(c.x, c.y, c.z); g.rotation.y = Math.atan2(c.tx, c.tz); root.add(g);
  const star = await model('platformer-kit', 'star'), coin = await model('platformer-kit', 'coin-gold'), stars = [];
  for (let i = 0; i < 5; i++) {
    const s = fit(i % 2 ? coin.clone() : star.clone(), 2.8), a = (i - 2) * 0.55 + 0.0;
    s.position.set(c.x + c.rx * Math.sin(a) * 9 + c.tx * 10, c.y + 3.2 + Math.cos(a) * 1.2, c.z + c.rz * Math.sin(a) * 9 + c.tz * 10); root.add(s); stars.push(s);
  }
  return stars;
}
// start gate coins
async function buildStartCoins() {
  const coin = await model('platformer-kit', 'coin-gold'), out = [], c = course.start;
  for (let i = 0; i < 6; i++) { const m = fit(coin.clone(), 1.8); const lat = (i - 2.5) * 2.2; m.position.set(c.x + c.rx * lat + c.tx * 8, c.y + 1.6, c.z + c.rz * lat + c.tz * 8); root.add(m); out.push(m); }
  return out;
}
const spinners = [];
await preload([...decoLists.flat(), ['platformer-kit', 'flag'], ['platformer-kit', 'star'], ['platformer-kit', 'coin-gold']]).catch(() => {}); // a missing tree is skipped later
await buildAll();

// ---------- state ----------
const st = { active: false, started: false, finished: false, raceT: 0, penalty: 0, gems: 0, falls: 0, hold: 0, cp: 0, lastY: ball.y, prog: 0, fork: 0, promptOn: false, hideT: 0, boostT: 0, kick: 0, squash: 0, hopBuf: 0, mudT: 0, th: 0, rollQ: new THREE.Quaternion() };
const forkState = course.forks.map(() => ({ done: false }));
let camYaw = Math.atan2(course.start.tx, course.start.tz), acc = 0, lastSpeed = 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const camPos = new THREE.Vector3(), look = new THREE.Vector3(), fwd = new THREE.Vector3(), ax = new THREE.Vector3(), q1 = new THREE.Quaternion();
const speedEl = document.getElementById('speed'), linesEl = document.getElementById('lines'), flashEl = document.getElementById('flash'), forkEl = document.getElementById('fork');
const fmt = t => { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };
const evs = [];

function hudUpdate() {
  hud('time', `Time ${fmt(st.raceT + st.penalty)}`);
  hud('gems', `Gems ${st.gems}`);
  forkEl.textContent = `Fork ${Math.min(st.fork + 1, FORKS)} / ${FORKS}`;
}

function respawn(why) {
  const c = cps[st.cp];
  const cost = byLevel(1, 3, 5);
  st.falls++; st.penalty += cost; st.hold = 0.8;
  Object.assign(ball, ph.newBall(c, 0)); ball.y += 0.5;
  st.lastY = ball.y; camYaw = Math.atan2(c.tx, c.tz); st.kick = 0; st.boostT = 0;
  flashEl.classList.add('on'); requestAnimationFrame(() => requestAnimationFrame(() => flashEl.classList.remove('on')));
  sfx('splash'); toast(why === 'fall' ? `Whoops! +${cost}s` : 'Back to checkpoint', { size: 'small', color: '#ffb3c1' });
  shake(0.4);
}

function resolveFork(f, lane) {
  const fk = course.forks[f], q = questions[f], ok = lane === fk.correct;
  forkState[f].done = true; st.fork = f + 1; st.hideT = 2.4;
  quiz.record(q, ok);
  if (ok) {
    sfx('correct'); toast('Correct!', { size: 'big', color: '#5dff8a' }); shake(0.15);
    fx.burst(ballPos(), { color: 0x5dff8a, count: 40, speed: 9, size: 0.35, life: 0.9, gravity: 6 });
  } else {
    sfx('wrong'); toast(`Answer: ${q.choices[q.answer]}`, { size: 'small', color: '#ffd0d0', ms: 2800 });
  }
}
const ballPos = () => ({ x: ball.x, y: ball.y, z: ball.z });

// ---------- main loop ----------
world.onUpdate((dt, t) => {
  if (!st.active) return;
  const ax2 = input.axis();
  // camera-relative controls
  const sy = Math.sin(camYaw), cy = Math.cos(camYaw);
  let dx = sy * ax2.y - cy * ax2.x, dz = cy * ax2.y + sy * ax2.x; // forward (sin,cos); right (-cos, sin)
  const dl = Math.hypot(dx, dz); if (dl > 1) { dx /= dl; dz /= dl; }
  if (input.pressed('Space')) st.hopBuf = 0.18;
  if (st.finished || !st.started) { dx = dz = 0; st.hopBuf = 0; }

  if (course.bumpers[0].slide) { slideBumpers(course.bumpers, t); placeBumpers(); }
  if (realGlass !== wantGlass()) setMarble(marbleHex); // the graphics level changed
  evs.length = 0;
  if (st.hold > 0) { st.hold -= dt; }
  else {
    acc += dt; let n = 0;
    while (acc >= H && n < 8) {
      const ctl = { dx, dz, hop: st.hopBuf > 0 };
      const before = evs.length;
      ph.step(ball, ctl, H, evs);
      if (ctl.hop && evs.slice(before).some(e => e.t === 'hop')) st.hopBuf = 0;
      st.hopBuf -= H; acc -= H; n++;
      if (st.finished) { const f = 1 - 2.6 * H; ball.vx *= f; ball.vz *= f; }
    }
    if (n === 8) acc = 0;
    if (!st.finished && st.started) st.raceT += dt;
  }

  const sp = Math.hypot(ball.vx, ball.vy, ball.vz), hs = Math.hypot(ball.vx, ball.vz);
  if (ball.g) { st.prog = ball.g.s; st.lastY = ball.g.y; }

  // events
  for (const e of evs) {
    if (e.t === 'land') {
      sfx('land'); st.squash = Math.min(0.4, e.v * 0.022); if (e.v > 11) shake(Math.min(0.35, e.v * 0.012));
      fx.burst(ballPos(), { color: 0xfff0c0, count: Math.min(30, 8 + Math.floor(e.v)), speed: 4 + e.v * 0.25, size: 0.22, life: 0.5, gravity: 14 });
    } else if (e.t === 'hop') { sfx('jump'); fx.burst(ballPos(), { color: 0xffffff, count: 8, speed: 3, size: 0.2, life: 0.4, gravity: 6 }); }
    else if (e.t === 'boost') { sfx('boost'); st.boostT = 1.6; st.kick = 1; shake(0.2); toast('BOOST!', { size: 'big', color: '#ffe14d', ms: 900 }); fx.burst(ballPos(), { color: 0xffe14d, count: 50, speed: 10, size: 0.3, life: 0.8, gravity: 3 }); }
    else if (e.t === 'pad') { sfx('whoosh'); st.kick = 0.7; shake(0.12); fx.burst(ballPos(), { color: 0xff4fa3, count: 24, speed: 7, size: 0.28, life: 0.6, gravity: 4 }); }
    else if (e.t === 'bump') { sfx('hit'); shake(0.22); fx.burst(ballPos(), { color: 0xff6fa5, count: 14, speed: 7, size: 0.28, life: 0.5, gravity: 8 }); }
    else if (e.t === 'wall') { fx.burst(ballPos(), { color: 0xaee6ff, count: 6, speed: 4, size: 0.18, life: 0.35, gravity: 6 }); if (e.v > 8) sfx('click'); }
    else if (e.t === 'mud') { st.mudT -= dt; if (st.mudT <= 0) { st.mudT = 0.08; fx.burst(ballPos(), { color: 0x7a4a2a, count: 3, speed: 2.5, size: 0.25, life: 0.5, gravity: 10 }); } }
  }

  // checkpoints
  for (let k = st.cp + 1; k < Math.min(cps.length, st.cp + 7); k++) {
    const c = cps[k];
    if ((c.x - ball.x) ** 2 + (c.y - ball.y) ** 2 + (c.z - ball.z) ** 2 < 16) {
      st.cp = k; sfx('power'); toast('Checkpoint', { size: 'small', color: '#9be8ff', ms: 700 });
      fx.burst({ x: c.x, y: c.y + 2, z: c.z }, { color: 0x9be8ff, count: 24, speed: 6, size: 0.3, life: 0.8, gravity: 2 });
      break;
    }
  }

  // forks: show the question on approach; resolve when the ball commits to a lane
  const fi = st.fork;
  if (fi < FORKS) {
    const fk = course.forks[fi];
    if (!forkState[fi].done) {
      const near = st.prog > fk.s0 - 130 && st.prog < fk.s1 + 20;
      if (near !== st.promptOn) { st.promptOn = near; quiz.prompt(near ? questions[fi] : null, { choices: true, colors: LANE_COL.map(c => '#' + c.toString(16)) }); if (near) sfx('tick'); }
      const g = ball.g;
      if (g && g.fork === fi && g.s - fk.s0 > 52 && g.lane >= 0) resolveFork(fi, g.lane);
    }
  }
  if (st.hideT > 0) { st.hideT -= dt; if (st.hideT <= 0) { quiz.prompt(null); st.promptOn = false; } }

  // gems
  const got = updateGems(t, ball.x, ball.y, ball.z);
  if (got) { st.gems += got; sfx('coin'); }

  // fall / respawn
  if (!st.finished && st.hold <= 0 && (ball.y < st.lastY - 16)) respawn('fall');

  // finish
  if (!st.finished && ball.g && ball.g.s >= course.finish.s + 1) finish();

  // ---- visuals ----
  st.boostT = Math.max(0, st.boostT - dt); st.kick = damp(st.kick, 0, 2.2, dt); st.squash = damp(st.squash, 0, 9, dt);
  marble.position.set(ball.x, ball.y, ball.z);
  const sq = st.squash; marble.scale.set(1 + sq * 0.6, 1 - sq, 1 + sq * 0.6);
  // rolling: omega = n x v / R
  const nx = ball.g ? ball.g.nx : 0, ny = ball.g ? ball.g.ny : 1, nz = ball.g ? ball.g.nz : 0;
  ax.set(ny * ball.vz - nz * ball.vy, nz * ball.vx - nx * ball.vz, nx * ball.vy - ny * ball.vx);
  const al = ax.length(); if (al > 1e-4) { q1.setFromAxisAngle(ax.multiplyScalar(1 / al), al * dt / R * (ball.g ? 1 : 0.4)); core.quaternion.premultiply(q1); }
  // fake shadow blob on the track under the marble
  if (ball.g) { shadowBlob.visible = true; shadowBlob.position.set(ball.g.x + ball.g.nx * 0.05, ball.g.y + ball.g.ny * 0.05, ball.g.z + ball.g.nz * 0.05); shadowBlob.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(ball.g.nx, ball.g.ny, ball.g.nz)); }
  else shadowBlob.visible = false;

  // trail at speed
  if (sp > 17 || st.boostT > 0) fx.burst({ x: ball.x - ball.vx * 0.02, y: ball.y, z: ball.z - ball.vz * 0.02 }, { color: st.boostT > 0 ? 0xffe14d : themeCol('accent', st.th).getHex(), count: st.boostT > 0 ? 3 : 1, speed: 0.6, size: 0.3, life: 0.45, gravity: 0 });

  // theme
  const thT = course.themeAt(st.prog);
  st.th = damp(st.th, thT, 1.8, dt);
  const th = st.th;
  world.setSky(themeCol('skyTop', th).getHex(), themeCol('skyBot', th).getHex());
  world.sun.color.copy(themeCol('sun', th)); world.hemi.color.copy(themeCol('hemi', th)); cloudMat.color.copy(themeCol('cloud', th)); cloudMat.emissive.copy(cloudMat.color);
  world.followShadow(marble.position);

  // camera: chase behind the travel direction
  if (hs > 2.5) { let d = Math.atan2(ball.vx, ball.vz) - camYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); camYaw += d * (1 - Math.exp(-3.2 * Math.min(1, hs / 9) * dt)); }
  fwd.set(Math.sin(camYaw), 0, Math.cos(camYaw));
  const dist = 8.5 + Math.min(4, sp * 0.1), hgt = 3.9 + Math.min(2, sp * 0.05) + (ball.g ? 0 : 0.3);
  const tx = ball.x - fwd.x * dist, ty = ball.y + hgt, tz = ball.z - fwd.z * dist;
  if (st.hold > 0.6 || camPos.distanceToSquared(marble.position) > 90000) camPos.set(tx, ty, tz);
  camPos.x = damp(camPos.x, tx, 7, dt); camPos.y = damp(camPos.y, ty, 5, dt); camPos.z = damp(camPos.z, tz, 7, dt);
  camera.position.copy(camPos);
  look.set(ball.x + fwd.x * 5, ball.y + 0.4 - (ball.g ? 0 : 0), ball.z + fwd.z * 5);
  camera.lookAt(look);
  shakeUpdate(camera, dt);
  const fov = calm ? 62 : 62 + clamp((sp - 12) / 22, 0, 1) * 14 + st.kick * 12 + (st.boostT > 0 ? 4 : 0);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = damp(camera.fov, fov, 6, dt); camera.updateProjectionMatrix(); }

  // speed lines + readout
  linesEl.style.opacity = calm ? 0 : clamp((sp - 22) / 14, 0, 0.75) + (st.boostT > 0 ? 0.25 : 0);
  speedEl.firstChild.nodeValue = Math.round(sp * 3.6) + ' ';
  hudUpdate();
  lastSpeed = sp;

  // animate decorations
  for (const s of spinners) s.rotation.y += dt * 1.6;
  for (const g of islands) g.position.y = g.userData.y0 + Math.sin(t * 0.5 + g.userData.ph) * 0.8;
  if (glows.boost) glows.boost.material.map.offset.y -= dt * 1.4;
  if (glows.pad) glows.pad.material.map.offset.y -= dt * 1.0;
  const pulse = 0.75 + 0.35 * Math.sin(t * 6);
  if (glows.boost) glows.boost.material.color.setRGB(1.9 * pulse, 1.6 * pulse, 0.6 * pulse);
  if (glows.pad) glows.pad.material.color.setRGB(1.9 * pulse, 0.9 * pulse, 1.4 * pulse);
});

let intro = true;
function finish() {
  st.finished = true; st.active = true;
  quiz.prompt(null);
  sfx('win'); toast('FINISH!', { size: 'huge', color: '#ffd34d', ms: 1400 });
  const c = course.finish.sample;
  const cols = [0xff5d9e, 0x4dd7ff, 0xffd34d, 0xa78bff, 0x7dff8a];
  for (let i = 0; i < 16; i++) setTimeout(() => {
    const lat = rand(-c.hw, c.hw) * 0.8;
    fx.burst({ x: c.x + c.rx * lat + c.tx * rand(2, 14), y: c.y + rand(3, 9), z: c.z + c.rz * lat + c.tz * rand(2, 14) }, { color: pick(cols), count: 60, speed: 11, size: 0.4, life: 1.8, gravity: 6 });
    if (i % 4 === 0) sfx('coin');
  }, i * 170);
  setTimeout(() => {
    const total = st.raceT + st.penalty, tm = fmt(total);
    const score = st.gems * 10 + quiz.stats.correct * 150 + Math.max(0, Math.round((600 - total) * 2));
    quiz.prompt(null);
    showResults({
      title: 'Course complete!', score, stats: quiz.stats, win: true,
      lines: [`Time: <b>${tm}</b>${st.penalty ? ` (includes ${st.penalty}s of fall penalties)` : ''}`, `Gems: <b>${st.gems}</b> of ${gems.length}`, `Falls: <b>${st.falls}</b>`],
    });
  }, 3200);
}

// ---------- boot ----------
window.DBG = {
  get ball() { return ball; }, get course() { return course; }, get ph() { return ph; }, get questions() { return questions; }, world, quiz, st, input, fx, camera,
  tp(s) { const c = mainSamples.find(x => x.s >= s) ?? mainSamples[0]; Object.assign(ball, ph.newBall(c, 8)); st.lastY = ball.y; st.prog = c.s; return c; },
  skipToFork(f = 0) { return this.tp(course.forks[f].s0 - 20); },
};
document.querySelector('.rg-loading').remove();
hudUpdate();
marble.position.set(ball.x, ball.y, ball.z);
world.start();
world.onUpdate((dt, t) => { // intro fly-around while the title card is up
  if (!intro) return;
  const c = course.start, a = t * 0.2;
  camera.position.set(c.x + Math.cos(a) * 16, c.y + 8 + Math.sin(t * 0.4) * 1.5, c.z + 12 + Math.sin(a) * 16 + 10);
  camera.lookAt(c.x + c.tx * 10, c.y, c.z + c.tz * 10);
});
const picked = await showIntro({
  pickers: [{ game: 'marble', slot: 'color', label: 'Choose your marble', options: MARBLES.map(([id, name]) => ({ id, name, color: `radial-gradient(circle at 35% 30%, #fff, #${id} 45%, #${id}99)` })) }],
  title: 'Marble Rush', color: '#ee9ca7', music: 'adventure',
  tagline: 'Roll your glass marble down the sky course. Pick the lane with the right answer!',
  howto: ['Roll through glittering gems and past checkpoint flags', 'The track splits at <b>forks</b>: read the question, then roll under the arch with the right answer', 'Right lane = <b>boost pad</b> and a gem shower. Wrong lane = mud and bumpers', 'Fall off? You restart at the last checkpoint with a small time penalty'],
  levels: {
    easy: 'A gentler track with rails on the narrow parts. A fall costs only 1 second.',
    medium: 'The classic course. A fall costs 3 seconds.',
    hard: 'Tighter track, and the bumpers slide side to side in their slots. A fall costs 5 seconds.',
  },
  controls: ['<b>WASD</b> / arrows: push the marble (relative to the camera)', '<b>Space</b>: small hop', 'Touch: joystick + HOP button'],
});
if (getLevel() !== builtLevel || quiz.set !== builtSet) { await buildAll(); st.lastY = ball.y; }
setMarble(picked.color);
intro = false;
camYaw = Math.atan2(course.start.tx, course.start.tz);
camPos.set(ball.x - Math.sin(camYaw) * 9, ball.y + 4, ball.z - Math.cos(camYaw) * 9);
st.active = true; // physics runs so the marble rests on the start platform during the countdown; input and clock wait for GO
await countdown();
st.started = true;
