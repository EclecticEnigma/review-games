// Sky Rings: 3D arcade flight over a sunset archipelago. Answer questions by flying through the right glowing ring.
import { THREE, createWorld, model, preload, CALM, fit, createInput, createParticles, textPlane, damp, clamp, rand, pick, shake, shakeUpdate } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, countdown, ride, byLevel } from '../../shared/quiz.js';
import { sfx, music } from '../../shared/audio.js';

// What the picked level changes. Set after the start screen.
let DIFF = { base: 52, gain: 0.6, ring: 11, shrink: 0.12, edge: 1.6, assist: 1.1, hearts: 3, drift: 0 };
const Q_TOTAL = clamp(+(new URLSearchParams(location.search).get('q') || 15), 1, 15);
const world = createWorld({ sky: [0x1f2a78, 0xff9a66], fog: [0xff9f78, 220, 1100], far: 2400, shadowSize: 45, exposure: 0.85, bloom: { strength: 0.35, radius: 0.5, threshold: 1.2 } }); // threshold above the white plane so only rings/sun glow
const { scene, camera } = world;
const LOW = world.low;
const input = createInput({ buttons: [{ label: 'BOOST', code: 'ShiftLeft' }] });
const fx = createParticles(world, 1600);
const quiz = createQuiz(world);
const $ = id => document.getElementById(id);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const SUN_DIR = V(-0.7, 0.3, 0.55).normalize();

// ---------- Lighting (sunset) ----------
world.sun.color.set(0xffb27a); world.sun.intensity = 1.8;
world.hemi.color.set(0xffd0b5); world.hemi.groundColor.set(0x2b4c74); world.hemi.intensity = 0.75;
const fill = new THREE.DirectionalLight(0xff9ec4, 0.9); fill.position.set(0.4, 0.5, -1); scene.add(fill, fill.target);
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(60, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 1.3), fog: false, toneMapped: false, depthWrite: false }));
const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'), r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, 'rgba(255,200,120,.9)'); r.addColorStop(.3, 'rgba(255,140,90,.35)'); r.addColorStop(1, 'rgba(255,120,80,0)'); g.fillStyle = r; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const sunGlow = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), new THREE.MeshBasicMaterial({ map: glowTex, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
sunDisc.renderOrder = sunGlow.renderOrder = -0.5; sunDisc.frustumCulled = sunGlow.frustumCulled = false;
scene.add(sunDisc, sunGlow);

// ---------- Ocean (shader waves) ----------
const OCEAN = 2800, OSEG = 300, OSTEP = OCEAN / OSEG;
const oceanMat = new THREE.ShaderMaterial({
  uniforms: {
    t: { value: 0 }, deep: { value: new THREE.Color(0x0b4f86) }, shallow: { value: new THREE.Color(0x22b8cc) }, sky: { value: new THREE.Color(0xffa27c) },
    fogColor: { value: scene.fog.color }, fogNear: { value: scene.fog.near }, fogFar: { value: scene.fog.far }, sunDir: { value: SUN_DIR }, sunCol: { value: new THREE.Color(3, 1.9, 1) },
  },
  vertexShader: `uniform float t; varying vec3 vW; varying float vH;
    float wave(vec2 p){ return sin(p.x*0.045+t*0.9)*0.5 + sin(p.y*0.06-t*0.7)*0.35 + sin((p.x+p.y)*0.11+t*1.4)*0.2 + sin((p.x-p.y)*0.19-t*1.9)*0.1; }
    void main(){ vec4 w = modelMatrix*vec4(position,1.); float h = wave(w.xz); w.y += h*0.4; vH = h; vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
  fragmentShader: `uniform vec3 deep; uniform vec3 shallow; uniform vec3 sky; uniform vec3 fogColor; uniform vec3 sunDir; uniform vec3 sunCol; uniform float fogNear; uniform float fogFar; varying vec3 vW; varying float vH;
    void main(){
      vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); if (n.y < 0.) n = -n;
      vec3 v = normalize(cameraPosition - vW);
      float fres = pow(1. - max(dot(n, v), 0.), 3.);
      vec3 c = mix(deep, shallow, clamp(vH*0.45+0.35+n.y*0.0, 0., 1.));
      c = mix(c, sky, clamp(fres*0.85, 0., 1.));
      vec3 r = reflect(-sunDir, n);
      c += sunCol * pow(max(dot(r, v), 0.), 55.) * 1.4;
      c += vec3(1.,.9,.8) * smoothstep(0.62, 0.9, vH) * 0.12;
      float f = smoothstep(fogNear, fogFar, length(cameraPosition - vW));
      gl_FragColor = vec4(mix(c, fogColor, f), 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const ocean = new THREE.Mesh(new THREE.PlaneGeometry(OCEAN, OCEAN, OSEG, OSEG).rotateX(-Math.PI / 2), oceanMat);
ocean.position.y = -0.3; ocean.frustumCulled = false; scene.add(ocean);

// ---------- Route ----------
const NODES = 16;
const nodes = [V(0, 80, 0)];
{ let hd = 0; for (let i = 1; i <= NODES; i++) {
  hd = clamp(hd * 0.8 + rand(-0.6, 0.6), -1, 1);
  const p = nodes[i - 1], y = i === NODES ? 50 : clamp(p.y + rand(-24, 24), 54, 105);
  nodes.push(V(p.x + Math.sin(hd) * rand(820, 950), y, p.z + Math.cos(hd) * rand(820, 950)));
} }
const curve = new THREE.CatmullRomCurve3(nodes, false, 'centripetal');
const ROUTE_LEN = curve.getLength();
const at = u => curve.getPointAt(clamp(u, 0, 1)), tanAt = u => curve.getTangentAt(clamp(u, 0, 1));
const rightOf = t => V().crossVectors(UP, t).normalize().negate();
const samples = Array.from({ length: 260 }, (_, i) => at(i / 259));
const distToRoute = (x, z) => { let b = 1e12; for (const s of samples) { const d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < b) b = d; } return Math.sqrt(b); };
const clusterU = k => (k + 1) / NODES;

// ---------- Islands ----------
const islands = [];
function Rb(I, th) { return I.R * (1 + 0.16 * Math.sin(3 * th + I.s) + 0.09 * Math.sin(5 * th + I.s * 2.3)); }
function islandH(I, wx, wz) {
  const dx = wx - I.x, dz = wz - I.z, r = Math.hypot(dx, dz);
  if (r > I.R * 1.6) return -9;
  const q = r / Rb(I, Math.atan2(dz, dx));
  if (q >= 1) return -1.5 - (q - 1) * 14;
  let h;
  if (I.vol) {
    const cr = 0.1, rim = I.peak * Math.pow(1 - cr, 1.15);
    h = q < cr ? rim - I.peak * 0.2 * (1 - (q / cr) ** 2) : I.peak * Math.pow(1 - q, 1.15);
  } else h = I.peak * Math.pow(1 - q * q, 1.25) * (1 + 0.18 * Math.sin(wx * 0.09 + I.s) * Math.cos(wz * 0.075 + I.s * 1.7));
  return h - 1.6 * q * q;
}
const cSand = new THREE.Color(0xf2e0a6), cWet = new THREE.Color(0xc9b27a), cG1 = new THREE.Color(0x4fae4a), cG2 = new THREE.Color(0x2f8a45), cRock = new THREE.Color(0x8b8478), cLava = new THREE.Color(0x2d2626), cEmber = new THREE.Color(0xd8501f);
const tc = new THREE.Color();
function colorAt(I, h, wx, wz) {
  const n = 0.5 + 0.5 * Math.sin(wx * 0.31 + wz * 0.27);
  if (I.vol) { tc.copy(h < 3 ? cSand : cLava); if (h > I.peak * 0.8) tc.lerp(cEmber, clamp((h - I.peak * 0.8) / (I.peak * 0.15), 0, 1) * 0.8); else if (h > 3) tc.lerp(cG2, clamp(1 - h / (I.peak * 0.25), 0, 1) * 0.7); return tc; }
  if (h < 0.2) return tc.copy(cWet);
  if (h < 2.7) return tc.copy(cSand).lerp(cG1, clamp((h - 1.7) / 1, 0, 1) * 0.6);
  if (h > I.peak * 0.74 && I.peak > 14) return tc.copy(cRock).lerp(cG2, 0.2 * n);
  return tc.copy(cG1).lerp(cG2, clamp(h / (I.peak * 0.8), 0, 1) * 0.8 + n * 0.2);
}
const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 });
const shallowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(110,240,225,.9)'); r.addColorStop(.62, 'rgba(110,240,225,.75)'); r.addColorStop(1, 'rgba(110,240,225,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const shallowMat = new THREE.MeshBasicMaterial({ map: shallowTex, transparent: true, depthWrite: false, opacity: 0.85 });
const shallowGeo = new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2);

function buildIsland(I) {
  const rings = 14, segs = 30, pos = [], col = [], idx = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j < segs; j++) {
    const th = j / segs * Math.PI * 2, rr = Rb(I, th) * (i / rings * 1.2), lx = Math.cos(th) * rr, lz = Math.sin(th) * rr, h = islandH(I, I.x + lx, I.z + lz);
    pos.push(lx, h, lz); const c = colorAt(I, h, I.x + lx, I.z + lz); col.push(c.r, c.g, c.b);
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const a = i * segs + j, b = i * segs + (j + 1) % segs, c = a + segs, d = b + segs;
    idx.push(a, b, c, b, d, c);
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g = g.toNonIndexed(); g.computeVertexNormals();
  const m = new THREE.Mesh(g, terrainMat); m.receiveShadow = true; m.castShadow = true;
  const grp = new THREE.Group(); grp.position.set(I.x, 0, I.z); grp.add(m);
  const sh = new THREE.Mesh(shallowGeo, shallowMat); sh.scale.setScalar(I.R * 1.55); sh.position.y = 0.25; sh.renderOrder = 1; grp.add(sh);
  I.grp = grp; scene.add(grp);
}

const placed = [];
function addIsland(x, z, R, peak, extra = {}) {
  if (placed.some(p => Math.hypot(p.x - x, p.z - z) < (p.R + R) * 1.15 + 20)) return null;
  const I = { x, z, R, peak, s: rand(0, 6.28), ...extra };
  placed.push(I); islands.push(I); buildIsland(I); return I;
}
const solids = []; // lighthouse etc: { x, z, r, top }
const specials = [{ u: 0.2, lat: -300, kind: 'light' }, { u: 0.4, lat: 430, kind: 'volcano' }, { u: 0.62, lat: -320, kind: 'tower' }, { u: 0.8, lat: 330, kind: 'light' }];
for (const sp of specials) {
  const u = sp.u, p = at(u), r = rightOf(tanAt(u)), vol = sp.kind === 'volcano';
  const I = addIsland(p.x + r.x * sp.lat, p.z + r.z * sp.lat, vol ? 190 : 80, vol ? 115 : 15, { vol, kind: sp.kind, detail: true });
  if (I) { I.sp = sp; }
}
const fin = at(1), finT = tanAt(1);
const FIN = addIsland(fin.x + finT.x * 140, fin.z + finT.z * 140, 120, 14, { kind: 'finish', detail: true, fin: true });
const clusterPts = Array.from({ length: Q_TOTAL }, (_, k) => at(clusterU(k)));
for (let n = 0, tries = 0; n < (LOW ? 55 : 90) && tries < 900; tries++) {
  const u = rand(0.02, 1.0), p = at(u), r = rightOf(tanAt(u)), lat = (Math.random() < 0.5 ? -1 : 1) * rand(60, 760);
  const R = rand(35, 100) * (Math.abs(lat) > 450 ? 1.3 : 1), peak = rand(7, 28);
  const x = p.x + r.x * lat, z = p.z + r.z * lat;
  if (Math.hypot(x, z) < R + 160) continue;
  if (clusterPts.some(c => Math.hypot(c.x - x, c.z - z) < R + 110)) continue;
  if (addIsland(x, z, R, peak, { detail: Math.abs(lat) < 600 })) n++;
}
const heightAt = (x, z) => {
  let h = 0;
  for (const I of islands) { if (Math.abs(I.x - x) > I.R * 1.6 || Math.abs(I.z - z) > I.R * 1.6) continue; h = Math.max(h, islandH(I, x, z)); }
  for (const s of solids) if (Math.hypot(s.x - x, s.z - z) < s.r) h = Math.max(h, s.top);
  return h;
};

// ---------- Props: palms, rocks, lighthouse, volcano glow, ships ----------
const PALMS = ['tree_palm', 'tree_palmBend', 'tree_palmTall', 'tree_palmDetailedTall', 'tree_palmShort'], ROCKS = ['rock_largeA', 'rock_tallB', 'stone_largeB', 'rock_largeC'], BUSH = ['plant_bushLarge', 'plant_bush', 'plant_bushDetailed'];
const lava = [], ships = [], clouds = [];
async function place(I, kit, name, size, axis, lx, lz, ry = rand(0, 6.28), lift = -0.3) {
  const o = fit(await model(kit, name), size, axis), h = islandH(I, I.x + lx, I.z + lz);
  o.position.set(lx, h + lift, lz); o.rotation.y = ry; I.grp.add(o); return o;
}
function lighthouse(I) {
  const g = new THREE.Group(), h0 = islandH(I, I.x, I.z);
  const red = new THREE.MeshStandardMaterial({ color: 0xe23b3b, roughness: .6 }), white = new THREE.MeshStandardMaterial({ color: 0xfaf3e8, roughness: .6 });
  for (let i = 0; i < 6; i++) { const r0 = 5.2 - i * 0.55, m = new THREE.Mesh(new THREE.CylinderGeometry(r0 - 0.5, r0, 7, 14), i % 2 ? white : red); m.position.y = 3.5 + i * 7; m.castShadow = true; g.add(m); }
  const gal = new THREE.Mesh(new THREE.CylinderGeometry(4, 3.4, 1.2, 14), new THREE.MeshStandardMaterial({ color: 0x333a46 })); gal.position.y = 43; g.add(gal);
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 4, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4, 1.6), toneMapped: false })); lamp.position.y = 46; g.add(lamp);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.6, 3.5, 12), red); roof.position.y = 50; g.add(roof);
  const beam = new THREE.Group(), bm = new THREE.Mesh(new THREE.PlaneGeometry(90, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.3, .6), transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  bm.rotation.x = -Math.PI / 2; bm.position.x = 47; beam.add(bm); beam.position.y = 46; g.add(beam); I.beam = beam;
  g.position.set(0, h0 - 1, 0); I.grp.add(g); solids.push({ x: I.x, z: I.z, r: 6, top: h0 + 52 });
}
function volcano(I) {
  const rim = I.peak * Math.pow(0.9, 1.15), y = rim - I.peak * 0.16;
  const m = new THREE.Mesh(new THREE.CircleGeometry(I.R * 0.085, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.4, .3), toneMapped: false }));
  m.position.y = y; I.grp.add(m);
  const l = new THREE.PointLight(0xff6a1f, 3000, 260); l.position.y = y + 14; I.grp.add(l);
  lava.push({ x: I.x, y: rim + 6, z: I.z });
}
async function dress(I) {
  if (!I.detail) return;
  const n = I.kind ? 8 : Math.round(clamp(I.R / 9, 3, 9));
  for (let i = 0, tries = 0; i < n && tries < 40; tries++) {
    const th = rand(0, 6.28), q = rand(0.1, 0.78), lx = Math.cos(th) * Rb(I, th) * q, lz = Math.sin(th) * Rb(I, th) * q, h = islandH(I, I.x + lx, I.z + lz);
    if (h < 2.2 || (I.vol && h > 6)) continue;
    i++; const r = Math.random();
    if (r < 0.62) await place(I, 'nature-kit', pick(PALMS), rand(9, 17), 'y', lx, lz);
    else if (r < 0.82) await place(I, 'nature-kit', pick(ROCKS), rand(3, 8), 'y', lx, lz, rand(0, 6.28), -0.8);
    else await place(I, 'nature-kit', pick(BUSH), rand(3, 5), 'y', lx, lz);
  }
  if (I.kind === 'light') lighthouse(I);
  if (I.kind === 'volcano') volcano(I);
  if (I.kind === 'tower') {
    const t = await place(I, 'pirate-kit', 'tower-complete-large', 30, 'y', 0, 0, 0.5, -0.5);
    await place(I, 'pirate-kit', 'flag-pirate-high', 12, 'y', 3, 3, 0);
    solids.push({ x: I.x, z: I.z, r: 8, top: islandH(I, I.x, I.z) + 30 });
    for (let i = 0; i < 3; i++) { const th = i * 2.1, o = await place(I, 'pirate-kit', pick(['crate', 'barrel', 'chest']), 3, 'y', Math.cos(th) * 14, Math.sin(th) * 14); }
  }
  if (I.fin) {
    // dock + ship + flags near the finish
    for (let i = 0; i < 4; i++) await place(I, 'pirate-kit', 'flag-pirate-high', 10, 'y', Math.cos(i * 1.57 + 0.6) * 22, Math.sin(i * 1.57 + 0.6) * 22, 0);
    let th = 0.4; for (; th < 6.28; th += 0.1) { const rr = Rb(I, th); if (islandH(I, I.x + Math.cos(th) * rr * 0.9, I.z + Math.sin(th) * rr * 0.9) < 1.2) break; }
    const rr = Rb(I, th) * 1.0; await place(I, 'pirate-kit', 'structure-platform-dock', 14, 'max', Math.cos(th) * rr, Math.sin(th) * rr, -th, 0.6);
    const s = fit(await model('pirate-kit', 'ship-pirate-medium'), 26, 'max'); s.position.set(I.x + Math.cos(th) * rr * 1.4, 0, I.z + Math.sin(th) * rr * 1.4); scene.add(s);
    ships.push({ g: s, ph: rand(0, 6), baseY: 0 });
  }
}
const SHIP_NAMES = ['ship-pirate-large', 'ship-small', 'ship-medium', 'ship-pirate-small', 'boat-row-small'];
async function buildProps() {
  await preload([...[...PALMS, ...ROCKS, ...BUSH].map(n => ['nature-kit', n]), ...['tower-complete-large', 'flag-pirate-high', 'crate', 'barrel', 'chest', 'structure-platform-dock', 'ship-pirate-medium', ...SHIP_NAMES].map(n => ['pirate-kit', n])]); // all at once, not one after another
  for (const I of islands) await dress(I);
  // ships on open water
  for (let i = 0, tries = 0; i < (LOW ? 6 : 12) && tries < 80; tries++) {
    const u = rand(0.05, 0.98), p = at(u), r = rightOf(tanAt(u)), lat = (Math.random() < 0.5 ? -1 : 1) * rand(70, 420), x = p.x + r.x * lat, z = p.z + r.z * lat;
    if (heightAt(x, z) > -3.5 && placed.some(I => Math.hypot(I.x - x, I.z - z) < I.R * 1.7)) continue;
    const s = fit(await model('pirate-kit', pick(SHIP_NAMES)), rand(18, 28), 'max'); s.position.set(x, 0, z); s.rotation.y = rand(0, 6.28); scene.add(s);
    ships.push({ g: s, ph: rand(0, 6), baseY: 0, drift: rand(-1, 1) }); i++;
  }
  for (const I of islands) { I.grp.updateMatrixWorld(true); I.grp.traverse(o => { o.matrixAutoUpdate = false; }); }
}

// ---------- Clouds (one instanced mesh of puffs) ----------
{
  const NC = LOW ? 40 : 75, PUFF = 6, mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffb9a0, emissiveIntensity: 0.4, roughness: 1, flatShading: true }), NC * PUFF);
  const d = new THREE.Object3D();
  for (let c = 0; c < NC; c++) {
    const u = rand(0, 1), p = at(u), r = rightOf(tanAt(u)), lat = rand(-420, 420), s = rand(13, 26);
    const cc = V(p.x + r.x * lat, rand(70, 175), p.z + r.z * lat);
    for (let i = 0; i < PUFF; i++) {
      d.position.set(cc.x + rand(-1.5, 1.5) * s, cc.y + rand(-0.3, 0.4) * s, cc.z + rand(-1.5, 1.5) * s);
      d.scale.set(s * rand(0.7, 1.2), s * rand(0.5, 0.8), s * rand(0.7, 1.2)); d.updateMatrix(); mesh.setMatrixAt(c * PUFF + i, d.matrix);
    }
    clouds.push({ c: cc, r: s * 1.7 });
  }
  mesh.frustumCulled = false; scene.add(mesh);
}

// ---------- Birds ----------
const birds = [];
{
  const wingGeo = new THREE.BufferGeometry(); wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.5, 0, 0, -0.5, 2.2, 0.15, 0], 3)); wingGeo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({ color: 0xfff3e2, side: THREE.DoubleSide });
  const mk = () => { const g = new THREE.Group(), a = new THREE.Mesh(wingGeo, mat), b = new THREE.Mesh(wingGeo, mat); b.scale.x = -1; g.add(a, b); g.scale.setScalar(1.8); g.userData = { a, b, ph: rand(0, 6) }; scene.add(g); return g; };
  for (let f = 0; f < (LOW ? 3 : 7); f++) {
    const I = pick(islands.filter(i => i.R > 40)); if (!I) continue;
    const rad = rand(60, 120), alt = rand(35, 70), w = rand(0.14, 0.22) * (Math.random() < 0.5 ? 1 : -1);
    for (let i = 0; i < 5; i++) birds.push({ g: mk(), cx: I.x, cz: I.z, rad: rad + rand(-8, 8), alt: alt + rand(-4, 4), a: rand(0, 6.28) + i * 0.12, w });
  }
}

// ---------- Plane ----------
const planeG = new THREE.Group(), body = new THREE.Group(); planeG.add(body); scene.add(planeG);
const std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.1, ...o });
const mRed = std(0xe8453c), mCream = std(0xfff1d0), mBlue = std(0x2b6cb0), mDark = std(0x2b2f3a);
// Paint schemes for the start-screen picker: [id, name, body, trim, accent].
const PAINTS = [['classic', 'Classic', 0xfff1d0, 0xe8453c, 0x2b6cb0], ['sky', 'Sky', 0xf4f8ff, 0x2f7fe0, 0xffc93d], ['jungle', 'Jungle', 0x7d8f4a, 0xd9c08a, 0x3b4a2a],
  ['midnight', 'Midnight', 0x26305a, 0xffc13d, 0x9fb6ff], ['sunset', 'Sunset', 0xff9a4a, 0x7a3fb8, 0xffe07a], ['bubblegum', 'Bubblegum', 0xffb3d6, 0xffffff, 0x36c2b4]];
const hex = n => '#' + n.toString(16).padStart(6, '0');
const setPaint = id => { const p = PAINTS.find(p => p[0] === id) ?? PAINTS[0]; mCream.color.set(p[2]); mRed.color.set(p[3]); mBlue.color.set(p[4]); };
setPaint(ride('sky', 'paint', PAINTS.map(p => p[0])));
const add = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; body.add(m); return m; };
add(new THREE.CapsuleGeometry(0.62, 2.3, 6, 16).rotateX(Math.PI / 2), mCream).scale.y = 0.92;
add(new THREE.CylinderGeometry(0.66, 0.62, 0.55, 18).rotateX(Math.PI / 2), mRed, 0, 0, 1.75);
add(new THREE.BoxGeometry(6.4, 0.14, 1.3), mCream, 0, 0.05, 0.2);
for (const s of [-1, 1]) { add(new THREE.BoxGeometry(0.55, 0.16, 1.32), mRed, s * 3.0, 0.05, 0.2); add(new THREE.BoxGeometry(0.2, 0.2, 1.0), mBlue, s * 1.4, 0.15, 0.2).scale.y = 0.6; }
add(new THREE.BoxGeometry(2.5, 0.1, 0.8), mCream, 0, 0.2, -2.0);
add(new THREE.BoxGeometry(0.12, 1.05, 0.95), mRed, 0, 0.7, -2.0).rotation.x = -0.25;
add(new THREE.SphereGeometry(0.5, 16, 12), std(0x7fd0ff, { transparent: true, opacity: 0.8, roughness: 0.1 }), 0, 0.62, 0.15).scale.set(1, 0.85, 1.5);
add(new THREE.SphereGeometry(0.28, 12, 10), std(0xffc49a), 0, 0.78, 0.0);
add(new THREE.SphereGeometry(0.3, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), mRed, 0, 0.82, 0.0);
for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 10).rotateZ(Math.PI / 2), mDark, s * 0.9, -0.62, 0.7);
const prop = new THREE.Group(); prop.position.z = 2.1; body.add(prop);
{
  const hub = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.45, 10).rotateX(Math.PI / 2), mDark); hub.position.z = 0.25; prop.add(hub);
  for (let i = 0; i < 2; i++) { const bl = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.7, 0.05), mDark); bl.rotation.z = i * Math.PI / 2; prop.add(bl); }
}
const blur = new THREE.Mesh(new THREE.CircleGeometry(1.4, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })); blur.position.z = 2.15; body.add(blur);
const flame = new THREE.Mesh(new THREE.ConeGeometry(0.38, 2.4, 10).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.5, .4), toneMapped: false, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
flame.position.z = -3.4; body.add(flame);

// contrails from wingtips
function makeTrail() {
  const N = 36, pos = new Float32Array(N * 6), col = new Float32Array(N * 6), idx = [];
  for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setIndex(idx); geo.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  mesh.frustumCulled = false; scene.add(mesh);
  const hist = [];
  return { mesh, hist, clear() { hist.length = 0; geo.setDrawRange(0, 0); },
    push(p, w) { hist.unshift({ p: p.clone(), w: w.clone() }); if (hist.length > N) hist.pop(); },
    update(strength, tint) {
      for (let i = 0; i < hist.length; i++) {
        const { p, w } = hist[i], f = Math.pow(1 - i / N, 1.6) * strength;
        pos.set([p.x + w.x, p.y + w.y, p.z + w.z, p.x - w.x, p.y - w.y, p.z - w.z], i * 6);
        col.set([tint.r * f, tint.g * f, tint.b * f, tint.r * f, tint.g * f, tint.b * f], i * 6);
      }
      geo.setDrawRange(0, Math.max(0, hist.length - 1) * 6); geo.attributes.position.needsUpdate = geo.attributes.color.needsUpdate = true;
    } };
}
const trails = [makeTrail(), makeTrail()];

// speed / wind lines
const NW = LOW ? 28 : 60, windGeo = new THREE.BufferGeometry(), windPos = new Float32Array(NW * 6), wl = [];
windGeo.setAttribute('position', new THREE.BufferAttribute(windPos, 3));
const windMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const windLines = new THREE.LineSegments(windGeo, windMat); windLines.frustumCulled = false; windLines.visible = !CALM; scene.add(windLines);
const respawnWind = (w, far) => { const a = rand(0, 6.28), r = rand(8, 34); w.x = Math.cos(a) * r; w.y = Math.sin(a) * r; w.z = far ? rand(45, 80) : rand(-45, 80); };
for (let i = 0; i < NW; i++) { const w = {}; respawnWind(w, false); wl.push(w); }

// ---------- Rings ----------
const goldMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.07, 0.17), toneMapped: false }); // under the bloom floor: a near gold ring flooded the screen
const goldGeo = new THREE.TorusGeometry(7.5, 0.6, 10, 36);
const goldRings = [], chains = [], rings = []; // rings: every crossable ring {c, n, r, mesh, used, kind}
const CHAIN_N = 9;
for (let k = 0; k <= Q_TOTAL; k++) {
  const u0 = (k + (k === 0 ? 0.15 : 0.2)) / NODES, u1 = (k + 0.8) / NODES, ch = { k, hit: 0, n: CHAIN_N };
  chains.push(ch);
  for (let i = 0; i < CHAIN_N; i++) {
    const u = u0 + (u1 - u0) * i / (CHAIN_N - 1), p = at(u), t = tanAt(u), r = rightOf(t), amp = 8 + k * 1.1;
    p.addScaledVector(r, Math.sin(i * 0.95 + k * 1.7) * amp).y += Math.sin(i * 0.7 + k) * 8;
    p.y = Math.max(p.y, 34);
    const m = new THREE.Mesh(goldGeo, goldMat); m.position.copy(p); m.lookAt(p.clone().add(t)); scene.add(m);
    const R = { c: p, n: t.clone(), r: 7.5, mesh: m, used: false, kind: 'gold', ch, ph: i };
    goldRings.push(R); rings.push(R);
  }
}

const CCOL = ['#4dd2ff', '#ff5cf0', '#7dff6b', '#ffb020'];
const LAYOUT = { 2: [[-30, 0], [30, 0]], 3: [[-34, -8], [34, -8], [0, 22]], 4: [[-36, -16], [36, -16], [-18, 24], [18, 24]] };
const clusters = Array.from({ length: Q_TOTAL }, (_, k) => ({ k, pos: at(clusterU(k)), t: tanAt(clusterU(k)), active: false, done: false, q: null, rings: [], age: 0 }));
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function makeQRing(C, slot, text, ci, R) {
  const col = new THREE.Color(CCOL[ci]), g = new THREE.Group();
  const tor = new THREE.Mesh(new THREE.TorusGeometry(R, 0.95, 12, 44), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.1), toneMapped: false, fog: false })); // stays under bloom threshold: a near ring otherwise floods the screen
  const glow = new THREE.Mesh(new THREE.TorusGeometry(R, 2.2, 10, 44), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  const disc = new THREE.Mesh(new THREE.CircleGeometry(R, 36), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false, fog: false }));
  g.add(tor, glow, disc);
  const right = rightOf(C.t), sp = 1 + C.k * 0.012;
  const c = C.pos.clone().addScaledVector(right, slot[0] * sp).addScaledVector(UP, slot[1] * sp);
  c.y = Math.max(c.y, 34 + R); g.position.copy(c); g.lookAt(c.clone().add(C.t)); g.scale.setScalar(0.01); scene.add(g);
  const label = textPlane(text, 18, { border: CCOL[ci], font: 'bold 64px system-ui' }); label.material.fog = false; label.material.depthTest = false; label.renderOrder = 10; scene.add(label);
  let rail = null;
  if (DIFF.drift) { // Hard: a glowing rail with end stops shows how far the ring slides
    rail = new THREE.Group(); const m = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.8, depthWrite: false, fog: false, toneMapped: false }), reach = DIFF.drift + R;
    rail.add(new THREE.Mesh(new THREE.BoxGeometry(reach * 2, 0.55, 0.55), m));
    for (const s of [-1, 1]) { const stop = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1), m); stop.position.x = s * reach; rail.add(stop); }
    rail.position.copy(c).addScaledVector(C.t, 1.5); rail.lookAt(rail.position.clone().add(C.t)); scene.add(rail);
  }
  const o = { home: c.clone(), right, rail, c, n: C.t.clone(), r: R, mesh: g, tor, glow, disc, label, used: false, kind: 'q', C, text, ci, base: col, pop: 0 };
  rings.push(o); return o;
}

function activate(C) {
  C.active = true; C.q = quiz.next();
  const n = clamp(C.q.choices.length, 2, 4), slots = shuffle([...LAYOUT[n]]), R = DIFF.ring - C.k * DIFF.shrink;
  C.rings = C.q.choices.map((txt, i) => { const o = makeQRing(C, slots[i], txt, i, R); o.correct = i === C.q.answer; return o; });
  quiz.prompt(C.q, { choices: true, colors: CCOL }); sfx('power'); toast(`Question ${C.k + 1} of ${Q_TOTAL}`, { size: 'small' });
}

// ---------- State ----------
const P = { pos: V(0, 80, 0), prev: V(0, 80, 0), h: 0, pitch: 0, bank: 0, speed: 52, boost: 100, lock: false, hearts: 3, inv: 0, bounce: 0, sparkle: 0, score: 0, mult: 1, fov: 0 };
{ const t = tanAt(0); P.h = Math.atan2(t.x, t.z); P.prev.copy(P.pos); }
let mode = 'loading', kCur = 0, totalFlown = 0, winT = 0, fwT = 0, bannerTok = 0, finRing = null, chainDone = 0;
const fwd = V(), camFwd = V(0, 0, 1), tmp = V(), tmp2 = V(), qInv = new THREE.Quaternion();
const banner = (text, ms = 3600) => { const tok = ++bannerTok; quiz.prompt({ q: text }); setTimeout(() => { if (tok === bannerTok) quiz.prompt(null); }, ms); };

function crossed(R, a, b) {
  const d0 = (a.x - R.c.x) * R.n.x + (a.y - R.c.y) * R.n.y + (a.z - R.c.z) * R.n.z, d1 = (b.x - R.c.x) * R.n.x + (b.y - R.c.y) * R.n.y + (b.z - R.c.z) * R.n.z;
  if (d0 * d1 > 0 || d0 === d1) return false;
  const t = d0 / (d0 - d1), hx = a.x + (b.x - a.x) * t - R.c.x, hy = a.y + (b.y - a.y) * t - R.c.y, hz = a.z + (b.z - a.z) * t - R.c.z;
  return Math.hypot(hx, hy, hz) < R.r + DIFF.edge;
}
const addScore = n => { P.score += Math.round(n); };

function resolve(C, hitRing) {
  C.active = false; C.done = true; C.age = 0;
  const ok = !!hitRing?.correct, ans = C.q.choices[C.q.answer];
  quiz.record(C.q, ok);
  for (const r of C.rings) { r.used = true; if (r.correct) { r.tor.material.color.set(0x5dff8a).multiplyScalar(2); r.disc.material.color.set(0x5dff8a); r.glow.material.color.set(0x5dff8a); } else if (r === hitRing) { r.tor.material.color.set(0xff4d4d).multiplyScalar(1.5); r.disc.material.color.set(0xff4d4d); } }
  if (ok) {
    P.mult = Math.min(P.mult + 1, 6); const gain = 1000 * P.mult; addScore(gain); P.boost = 100; P.lock = false; P.sparkle = 3.5; P.fov = 10;
    sfx('correct'); sfx('whoosh'); fx.burst(hitRing.c, { color: 0x5dff8a, count: 90, speed: 22, size: 1.1, life: 1, gravity: 3 }); fx.burst(hitRing.c, { color: 0xffe14d, count: 50, speed: 14, size: 0.9, life: 1.2, gravity: 1 });
    toast(`+${gain.toLocaleString()}  ×${P.mult}`, { color: '#5dff8a' }); banner('Correct: ' + ans, 2200);
  } else {
    P.mult = 1; sfx('wrong'); shake(0.35);
    toast(hitRing ? 'Not quite!' : 'Missed it!', { size: 'big', color: '#ff7b7b' }); banner('The answer: ' + ans, 4200);
  }
  kCur++;
  if (kCur >= Q_TOTAL) startFinale();
}

function startFinale() {
  mode = 'finale';
  const p = at(1), t = tanAt(1), c = FIN ? V(FIN.x, 0, FIN.z) : p;
  const cc = V(c.x, 0, c.z); cc.y = Math.max(heightAt(c.x, c.z), 10) + 36;
  finRing = { c: cc, n: V(cc.x - P.pos.x, 0, cc.z - P.pos.z).normalize(), r: 24, used: false, kind: 'fin' };
  const m = new THREE.Group(), col = new THREE.Color(2, 1.8, 3);
  m.add(new THREE.Mesh(new THREE.TorusGeometry(24, 1.8, 14, 48), new THREE.MeshBasicMaterial({ color: col, toneMapped: false, fog: false })), new THREE.Mesh(new THREE.TorusGeometry(24, 4, 10, 48), new THREE.MeshBasicMaterial({ color: 0xaa88ff, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })));
  m.position.copy(cc); m.lookAt(cc.clone().add(finRing.n)); scene.add(m); finRing.mesh = m;
  const lb = textPlane('FINISH', 36, { w: 512, h: 128, border: '#ffe14d', font: 'bold 80px system-ui' }); lb.material.fog = false; lb.material.depthTest = false; lb.renderOrder = 10; scene.add(lb); finRing.label = lb;
  setTimeout(() => { toast('Fly to the finish island!', { size: 'big', color: '#ffe14d' }); sfx('power'); }, 2200);
}

function hurt(water) {
  if (P.inv > 0) return;
  P.hearts--; P.inv = 2; P.bounce = 0.8; P.speed *= 0.75; shake(1.0);
  sfx(water ? 'splash' : 'hit'); $('flash').style.opacity = 1; setTimeout(() => $('flash').style.opacity = 0, 160);
  fx.burst(P.pos, water ? { color: 0xbfeaff, count: 80, speed: 16, size: 1.2, life: 1, gravity: 14 } : { color: 0xffd8a0, count: 60, speed: 14, size: 1.0, life: 0.9, gravity: 10 });
  if (P.mult > 1) P.mult = 1;
  if (P.hearts <= 0) { P.hearts = DIFF.hearts; addScore(-500); P.boost = 50; toast('Crash landing! Hearts refilled', { size: 'small', color: '#ff7b7b' }); } else toast(water ? 'SPLASH!' : 'BUMP!', { size: 'small', color: '#ffb36b' });
}

function fireworks(dt) {
  fwT -= dt; if (fwT > 0) return; fwT = rand(0.18, 0.4);
  const c = finRing.c, p = V(c.x + rand(-90, 90), c.y + rand(20, 90), c.z + rand(-90, 90));
  fx.burst(p, { color: pick([0xff5c8a, 0xffe14d, 0x5dff8a, 0x4dd2ff, 0xc77dff, 0xffffff]), count: 110, speed: 26, size: 3.2, life: 1.8, gravity: 7 });
  sfx(Math.random() < 0.35 ? 'boom' : 'shoot');
}

// ---------- HUD ----------
const arrowEl = $('arrow'), wpEl = $('wp'), boostEl = $('boost');
function updateHud() {
  hud('score', `Score ${P.score.toLocaleString()}`);
  hud('mult', `Multiplier x${P.mult}`);
  hud('hearts', '<i class="rg-heart"></i>'.repeat(Math.max(0, P.hearts)) + '<i class="rg-heart off"></i>'.repeat(Math.max(0, DIFF.hearts - Math.max(0, P.hearts))));
  hud('q', `Question ${Math.min(kCur + (clusters[kCur]?.active ? 1 : 0), Q_TOTAL)} / ${Q_TOTAL}`);
  hud('alt', `Altitude ${Math.max(0, Math.round(P.pos.y))} m`);
  $('boostfill').style.width = P.boost + '%'; boostEl.classList.toggle('on', P.boosting); boostEl.classList.toggle('low', P.lock);
  // waypoint
  const target = mode === 'finale' ? finRing?.c : clusters[kCur]?.pos;
  if (!target || mode === 'intro' || mode === 'win') { arrowEl.style.display = wpEl.style.display = 'none'; return; }
  tmp.copy(target).sub(camera.position); const dist = Math.round(tmp.length());
  qInv.copy(camera.quaternion).invert(); tmp2.copy(tmp).applyQuaternion(qInv);
  const ndc = tmp.clone().project(camera), onScreen = tmp2.z < 0 && Math.abs(ndc.x) < 0.85 && Math.abs(ndc.y) < 0.8;
  if (onScreen) {
    wpEl.style.display = 'block'; arrowEl.style.display = 'none';
    wpEl.style.left = (ndc.x * 0.5 + 0.5) * innerWidth + 'px'; wpEl.style.top = (-ndc.y * 0.5 + 0.5) * innerHeight - 40 + 'px'; wpEl.lastElementChild.textContent = dist + ' m';
  } else {
    wpEl.style.display = 'none'; arrowEl.style.display = 'block';
    let dx = tmp2.x, dy = tmp2.y; if (tmp2.z > 0 && Math.hypot(dx, dy) < 0.01) dy = 1; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    arrowEl.style.left = 50 + dx * 38 + '%'; arrowEl.style.top = 50 - dy * 36 + '%';
    const ang = Math.atan2(dx, dy); arrowEl.style.transform = `translate(-50%,-50%) rotate(${ang}rad)`; arrowEl.style.setProperty('--un', -ang + 'rad'); arrowEl.lastElementChild.textContent = dist + ' m';
  }
}

// ---------- Main loop ----------
const camLook = V(), camWant = V(), ringColors = new THREE.Color(), CONTRAIL = new THREE.Color(1, 0.95, 0.9), CONTRAIL_B = new THREE.Color(0.4, 0.9, 1.4);
let trailT = 0, introT = 0, wasBoost = false, ashT = 0;

world.onUpdate((dt, t) => {
  // environment follows camera
  oceanMat.uniforms.t.value = t;
  ocean.position.x = Math.round(camera.position.x / OSTEP) * OSTEP; ocean.position.z = Math.round(camera.position.z / OSTEP) * OSTEP;
  sunDisc.position.copy(camera.position).addScaledVector(SUN_DIR, 1000); sunDisc.lookAt(camera.position);
  sunGlow.position.copy(camera.position).addScaledVector(SUN_DIR, 990); sunGlow.lookAt(camera.position);
  world.sun.position.copy(P.pos).addScaledVector(SUN_DIR, 100); world.sun.target.position.copy(P.pos);
  fill.position.copy(P.pos).add(tmp.set(0.4, 0.5, -1).multiplyScalar(60)); fill.target.position.copy(P.pos);

  // ambient life
  for (const I of islands) { const d = Math.hypot(I.x - P.pos.x, I.z - P.pos.z); I.grp.visible = d < I.R + 1300; if (I.beam) I.beam.rotation.y += dt * 1.4; }
  for (const s of ships) { s.g.position.y = Math.sin(t * 1.2 + s.ph) * 0.35 - 0.1; s.g.rotation.z = Math.sin(t * 0.9 + s.ph) * 0.04; s.g.rotation.x = Math.sin(t * 0.7 + s.ph * 2) * 0.03; if (s.drift) { s.g.position.x += s.drift * dt * 0.8; } }
  for (const b of birds) {
    b.a += b.w * dt; const x = b.cx + Math.cos(b.a) * b.rad, z = b.cz + Math.sin(b.a) * b.rad;
    b.g.visible = Math.hypot(x - P.pos.x, z - P.pos.z) < 900; if (!b.g.visible) continue;
    b.g.position.set(x, b.alt + Math.sin(t + b.a * 3) * 3, z); b.g.rotation.y = -b.a + (b.w > 0 ? 0 : Math.PI);
    const f = Math.sin(t * 9 + b.g.userData.ph) * 0.6; b.g.userData.a.rotation.z = f; b.g.userData.b.rotation.z = -f;
  }
  for (const l of lava) { if (Math.hypot(l.x - P.pos.x, l.z - P.pos.z) < 900 && (ashT -= dt) < 0) { ashT = 0.12; fx.burst(V(l.x + rand(-6, 6), l.y, l.z + rand(-6, 6)), { color: 0xff7a2a, count: 5, speed: 22, size: 3.4, life: 2.2, gravity: -1 }); } }
  let cloudIn = 0; for (const c of clouds) { const d = c.c.distanceTo(P.pos); if (d < c.r) cloudIn = Math.max(cloudIn, 1 - d / c.r); }
  $('cloudfx').style.opacity = damp(+$('cloudfx').style.opacity || 0, Math.min(0.85, cloudIn * 1.6), 6, dt);
  for (const r of goldRings) { r.mesh.visible = !r.used && Math.abs(r.c.x - P.pos.x) < 900 && Math.abs(r.c.z - P.pos.z) < 900; if (r.mesh.visible) r.mesh.scale.setScalar(1 + Math.sin(t * 4 + r.ph) * 0.05); }

  if (mode === 'loading') return;
  prop.rotation.z += dt * (45 + P.speed * 0.4);

  if (mode === 'intro') {
    introT += dt; const a = introT * 0.35;
    planeG.position.copy(P.pos).add(tmp.set(0, Math.sin(t * 1.5) * 0.4, 0)); planeG.rotation.set(-0.05, P.h + Math.sin(t * 0.8) * 0.1, Math.sin(t * 1.1) * 0.08, 'YXZ');
    camera.position.set(P.pos.x + Math.cos(a) * 24, P.pos.y + 6 + Math.sin(a * 1.3) * 3, P.pos.z + Math.sin(a) * 24); camera.up.set(0, 1, 0); camera.lookAt(P.pos);
    flame.scale.setScalar(0.2); return;
  }

  // ----- flight -----
  const a = input.axis();
  let ax = a.x, ay = a.y;
  P.prev.copy(P.pos);
  if (mode === 'win') { ax = -0.4; ay = clamp((60 - P.pos.y) * 0.03, -0.4, 0.4); }
  if (P.bounce > 0) { ay = 0; P.bounce -= dt; }
  const target = mode === 'finale' ? finRing?.c : clusters[kCur]?.pos;
  if (target && mode !== 'win' && Math.abs(ax) < 0.1) { // gentle assist when flying away from the goal
    let d = Math.atan2(target.x - P.pos.x, target.z - P.pos.z) - P.h; d = Math.atan2(Math.sin(d), Math.cos(d));
    if (Math.abs(d) > DIFF.assist) P.h += clamp(d, -1, 1) * 0.55 * dt;
  }
  P.bank = damp(P.bank, ax, 4.5, dt);
  P.h -= P.bank * 1.25 * dt;
  let tp = clamp(ay, -1, 1) * 0.62; if (P.bounce > 0) tp = 0.7; if (P.pos.y > 250 && tp > 0) tp = 0;
  P.pitch = damp(P.pitch, tp, P.bounce > 0 ? 8 : 3.2, dt);
  const wantBoost = (input.down('ShiftLeft') || input.down('ShiftRight') || input.down('Space')) && mode !== 'win';
  if (P.boost <= 0) P.lock = true; if (P.boost >= 20) P.lock = false;
  P.boosting = wantBoost && !P.lock && P.boost > 0;
  if (P.boosting) { P.boost = Math.max(0, P.boost - 32 * dt); if (!wasBoost) { sfx('boost'); P.fov = Math.max(P.fov, 7); } } else P.boost = Math.min(100, P.boost + (mode === 'play' ? 3.5 : 12) * dt);
  wasBoost = P.boosting;
  const base = DIFF.base + Math.min(kCur, 14) * DIFF.gain;
  P.speed = damp(P.speed, base + (P.boosting ? 40 : 0) - P.pitch * 16, 2.2, dt);
  fwd.set(Math.sin(P.h) * Math.cos(P.pitch), Math.sin(P.pitch), Math.cos(P.h) * Math.cos(P.pitch));
  P.pos.addScaledVector(fwd, P.speed * dt); totalFlown += P.speed * dt;
  P.inv -= dt;

  // ground / water / solids
  const gh = Math.max(0, heightAt(P.pos.x, P.pos.z));
  if (P.pos.y < gh + 1.6 && mode !== 'win') { P.pos.y = gh + 3.2; hurt(gh < 0.5); }
  if (P.pos.y < 1.8) P.pos.y = 1.8;

  // visuals
  planeG.position.copy(P.pos);
  planeG.rotation.set(-P.pitch, P.h, P.bank * 0.85 + Math.sin(t * 7) * 0.012, 'YXZ');
  planeG.visible = P.inv <= 0 || Math.floor(P.inv * 14) % 2 === 0;
  flame.scale.set(1, 1, P.boosting ? 1 + Math.sin(t * 60) * 0.2 : 0.15); flame.material.opacity = P.boosting ? 0.9 : 0.35;
  blur.material.opacity = 0.14 + P.speed / 600;

  // rings
  for (const R of goldRings) {
    if (R.used || !R.mesh.visible) continue;
    if (crossed(R, P.prev, P.pos)) {
      R.used = true; R.mesh.visible = false; addScore(100 * P.mult); P.boost = Math.min(100, P.boost + 14); sfx('coin');
      fx.burst(R.c, { color: 0xffd34d, count: 36, speed: 12, size: 0.8, life: 0.7, gravity: 2 });
      if (++R.ch.hit === R.ch.n) { addScore(500 * P.mult); toast('CHAIN! +' + 500 * P.mult, { size: 'small', color: '#ffe14d' }); sfx('power'); }
    }
  }
  const C = clusters[kCur];
  if (mode === 'play' && C) {
    if (!C.active && P.pos.distanceTo(C.pos) < 560) activate(C);
    if (C.active) {
      if (DIFF.drift) for (const R of C.rings) R.mesh.position.copy(R.c.copy(R.home).addScaledVector(R.right, Math.sin(t * 0.9) * DIFF.drift));
      let hit = null; for (const R of C.rings) if (!R.used && crossed(R, P.prev, P.pos)) { hit = R; break; }
      if (hit) resolve(C, hit);
      else if (tmp.copy(P.pos).sub(C.pos).dot(C.t) > 35) resolve(C, null);
    }
  }
  if (mode === 'finale' && finRing && !finRing.used) {
    finRing.mesh.scale.setScalar(1 + Math.sin(t * 5) * 0.04);
    if (crossed(finRing, P.prev, P.pos) || P.pos.distanceTo(finRing.c) < 30) {
      finRing.used = true; mode = 'win'; winT = 0; sfx('win'); toast('FINISH!', { size: 'huge', color: '#ffe14d' }); P.boosting = false; addScore(2000 + P.hearts * 500);
    }
  }
  if (mode === 'win') { winT += dt; fireworks(dt); if (winT > 8 && !P.done) { P.done = true; finishRound(); } }
  if (finRing?.label) { finRing.label.quaternion.copy(camera.quaternion); const s = clamp(camera.position.distanceTo(finRing.c) / 200, 1, 3); finRing.label.scale.setScalar(s); finRing.label.position.copy(finRing.c).y += 24 + 4 * s; }

  // question rings: pop-in, billboard labels, fade after answer
  for (const Cc of clusters) {
    if (!Cc.rings.length) continue;
    if (Cc.done) Cc.age += dt;
    for (const R of Cc.rings) {
      R.pop = Math.min(1, R.pop + dt * 1.6); const e = 1 - Math.pow(1 - R.pop, 3) * Math.cos(R.pop * 6) * 0.6;
      const fade = Cc.done && !R.correct ? clamp(1 - (Cc.age - 1) / 1.5, 0, 1) : Cc.done ? clamp(1 - (Cc.age - 3) / 1.5, 0, 1) : 1;
      R.mesh.scale.setScalar(Math.max(0.001, e * fade * (R.correct && Cc.done ? 1 + Math.sin(t * 10) * 0.05 : 1)));
      R.mesh.visible = R.label.visible = fade > 0.01; if (R.rail) R.rail.visible = !Cc.done;
      const dist = camera.position.distanceTo(R.c), s = clamp(dist / 130, 1, 3.4);
      R.label.quaternion.copy(camera.quaternion); R.label.scale.setScalar(s * e * fade + 0.001);
      R.label.position.copy(R.c).y += R.r + 2.5 + 4.6 * s;
    }
  }

  // sparkle trail after right answer
  if (P.sparkle > 0) { P.sparkle -= dt; for (let i = 0; i < 3; i++) fx.burst(tmp.copy(P.pos).addScaledVector(fwd, -3).add(V(rand(-1.5, 1.5), rand(-1, 1.5), rand(-1.5, 1.5))), { color: pick([0xffe14d, 0xffffff, 0xff9ee8, 0x7dffb0]), count: 1, speed: 3, size: 0.6, life: 0.9, gravity: -1 }); }
  if (P.boosting && Math.random() < 0.8) fx.burst(tmp.copy(P.pos).addScaledVector(fwd, -3.6), { color: 0xffa030, count: 2, speed: 3, size: 0.55, life: 0.35, gravity: 0 });

  // contrails
  trailT -= dt;
  if (trailT <= 0) { trailT = 0.035; planeG.updateMatrixWorld(); for (const [i, s] of [[0, 1], [1, -1]]) { tmp.set(s * 3.1, 0.05, -0.1); planeG.localToWorld(tmp); trails[i].push(tmp, tmp2.set(0.2, 0, 0).applyQuaternion(planeG.quaternion)); } }
  const ts = clamp(0.28 + (P.speed - 50) / 60 + Math.abs(P.bank) * 0.25, 0.15, 1.1);
  trails[0].update(ts, P.boosting ? CONTRAIL_B : CONTRAIL); trails[1].update(ts, P.boosting ? CONTRAIL_B : CONTRAIL);

  // wind lines (plane-local space)
  windMat.opacity = 0.14 + (P.boosting ? 0.35 : 0) + clamp((P.speed - 50) / 250, 0, 0.15);
  const len = P.speed * (P.boosting ? 0.07 : 0.035);
  for (let i = 0; i < NW; i++) {
    const w = wl[i]; w.z -= P.speed * 1.3 * dt; if (w.z < -45) respawnWind(w, true);
    tmp.set(w.x, w.y, w.z).applyQuaternion(planeG.quaternion).add(P.pos); tmp2.set(w.x, w.y, w.z + len).applyQuaternion(planeG.quaternion).add(P.pos);
    windPos[i * 6] = tmp.x; windPos[i * 6 + 1] = tmp.y; windPos[i * 6 + 2] = tmp.z; windPos[i * 6 + 3] = tmp2.x; windPos[i * 6 + 4] = tmp2.y; windPos[i * 6 + 5] = tmp2.z;
  }
  windGeo.attributes.position.needsUpdate = true;

  // chase camera: lag + roll follow + FOV kick
  camFwd.lerp(fwd, 1 - Math.exp(-3.2 * dt)).normalize();
  const back = 13 + (P.boosting ? 3 : 0);
  camWant.copy(P.pos).addScaledVector(camFwd, -back).y += 4.2 - P.pitch * 3;
  camera.position.x = damp(camera.position.x, camWant.x, 7, dt); camera.position.y = damp(camera.position.y, camWant.y, 6, dt); camera.position.z = damp(camera.position.z, camWant.z, 7, dt);
  camera.position.y = Math.max(camera.position.y, Math.max(2.5, heightAt(camera.position.x, camera.position.z) + 2.5));
  camLook.copy(P.pos).addScaledVector(camFwd, 22);
  camera.up.set(0, 1, 0); camera.lookAt(camLook); camera.rotateZ(-P.bank * 0.3);
  shakeUpdate(camera, dt);
  P.fov = damp(P.fov, 0, 2.5, dt);
  camera.fov = damp(camera.fov, 62 + (P.speed - 52) * 0.32 + P.fov, 5, dt); camera.updateProjectionMatrix();
  updateHud();
});

function finishRound() {
  music.stop();
  showResults({ title: 'Island reached!', score: P.score, stats: quiz.stats, win: true, lines: [`${Q_TOTAL} questions · ${Math.round(totalFlown)} m flown`, `Hearts left: ${Math.max(P.hearts, 0)}`] });
}

// ---------- Boot ----------
window.DBG = {
  get DIFF() { return DIFF; }, P, clusters, rings, goldRings, islands, curve, world, quiz, planeG,
  get mode() { return mode; }, set mode(v) { mode = v; },
  tp(u) { const p = at(u), t = tanAt(u); P.pos.copy(p); P.prev.copy(p); P.h = Math.atan2(t.x, t.z); camera.position.copy(p).addScaledVector(t, -14); camFwd.copy(t); },
  skipTo(k) { kCur = k; DBG.tp(clusterU(k) - 0.05); },
};
await buildProps();
document.querySelector('.rg-loading').remove();
planeG.position.copy(P.pos); planeG.rotation.set(0, P.h, 0);
mode = 'intro';
world.start();
const picked = await showIntro({
  pickers: [{ game: 'sky', slot: 'paint', label: 'Choose your plane', options: PAINTS.map(([id, name, a, b]) => ({ id, name, color: `linear-gradient(135deg, ${hex(a)} 50%, ${hex(b)} 50%)` })) }],
  title: 'Sky Rings', tagline: 'Fly the archipelago. Thread the right ring to answer.', music: 'adventure', color: '#ff9a4d',
  howto: ['Each question appears with <b>glowing rings</b>, one answer on each', 'Fly through the <b>correct ring</b> for a boost refill and a bigger multiplier', 'Grab <b>gold rings</b> for points and boost, and avoid water and rocks', 'After ' + Q_TOTAL + ' questions, land at the finish island'],
  controls: ['<b>W/S or ↑/↓</b> climb / dive', '<b>A D or ← →</b> bank and turn', '<b>Shift / Space</b> boost', 'Touch: joystick + BOOST button'],
  levels: {
    easy: 'Slower plane, bigger rings, 5 hearts, and more help steering.',
    medium: 'The rings shrink and the plane speeds up as you go. 3 hearts.',
    hard: 'Faster plane, smaller rings, no steering help, and answer rings that <b>slide side to side</b>.',
  },
});
DIFF = byLevel(
  { base: 44, gain: 0.3, ring: 14, shrink: 0.08, edge: 3, assist: 0.5, hearts: 5, drift: 0 },
  DIFF,
  { base: 58, gain: 0.9, ring: 9.5, shrink: 0.12, edge: 1.2, assist: Infinity, hearts: 3, drift: 8 });
P.hearts = DIFF.hearts;
setPaint(picked.paint);
P.prev.copy(P.pos);
mode = 'countdown';
await countdown();
mode = 'play';
