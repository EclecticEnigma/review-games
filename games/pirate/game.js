// Cannon Cove: 3D pirate ship battle. Sail, fire broadsides, answer questions to RELOAD (full ammo + special shot) and open treasure.
import { THREE, createWorld, model, preload, fit, createInput, createParticles, damp, clamp, rand, pick, follow, shake, shakeUpdate, thumb } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, ride, byLevel, getLevel } from '../../shared/quiz.js';
import { sfx } from '../../shared/audio.js';

const $ = id => document.getElementById(id);
let MAXHULL = 12; // the level can change it, with TYPES and WAVES below: see setDifficulty
const MAXAMMO = 12, ARENA = 265, HS = 40, G = 22;
const SUN = new THREE.Vector3(0.45, 0.3, 0.85).normalize();       // visual sun direction
const SUNLIGHT = new THREE.Vector3(0.45, 0.55, 0.8).normalize();  // shadow light direction (a bit higher)

const world = createWorld({ sky: [0x2a3f86, 0xffb27a], fog: [0xf2a77a, 90, 430], shadowSize: 55, exposure: 1.0, fov: 62, far: 1600, bloom: { strength: 0.55, radius: 0.6, threshold: 0.85 } });
const { scene, camera } = world;
const LOW = world.low, Q = LOW ? 0.5 : 1;
const input = createInput({ buttons: [] });
const fx = createParticles(world, 2000);
const quiz = createQuiz(world);
world.sun.color.set(0xffc48a); world.sun.intensity = 2.4;
world.hemi.color.set(0xffd2b0); world.hemi.groundColor.set(0x2a4a6a); world.hemi.intensity = 0.8;

const angdiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

// ---------- Mood (sunset <-> eerie boss sky) ----------
const MOOD = {
  zenith: [0x2a3f86, 0x0d1230], mid: [0xc4668a, 0x2c3f5c], horizon: [0xffb27a, 0x5f8f8c], deep: [0x0a4d78, 0x06262e], shallow: [0x1fa7b5, 0x1b6a62],
};
const mc = {}; for (const k in MOOD) mc[k] = new THREE.Color();
let mood = 0, moodTarget = 0;
function applyMood() {
  for (const k in MOOD) mc[k].set(MOOD[k][0]).lerp(new THREE.Color(MOOD[k][1]), mood);
  skyMat.uniforms.zenith.value.copy(mc.zenith); skyMat.uniforms.mid.value.copy(mc.mid); skyMat.uniforms.horizon.value.copy(mc.horizon);
  waterMat.uniforms.uDeep.value.copy(mc.deep); waterMat.uniforms.uShallow.value.copy(mc.shallow);
  waterMat.uniforms.uHorizon.value.copy(mc.horizon); waterMat.uniforms.uZenith.value.copy(mc.zenith); waterMat.uniforms.uFog.value.copy(mc.horizon);
  scene.fog.color.copy(mc.horizon);
  world.sun.color.set(0xffc48a).lerp(new THREE.Color(0x9fd8ff), mood * 0.7);
}

// ---------- Sky ----------
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { zenith: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, sun: { value: SUN } },
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform vec3 zenith; uniform vec3 mid; uniform vec3 horizon; uniform vec3 sun; varying vec3 vP;
    void main(){ float y = vP.y; vec3 c = mix(horizon, mid, smoothstep(0.0, 0.22, y)); c = mix(c, zenith, smoothstep(0.18, 0.85, y));
      if (y < 0.0) c = horizon;
      float s = max(dot(vP, sun), 0.); c += vec3(1.0,0.55,0.2) * pow(s, 6.) * 0.55 + vec3(1.0,0.8,0.5) * pow(s, 60.) * 0.8;
      gl_FragColor = vec4(c, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
world.sky.material = skyMat;
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(48, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 1.3), fog: false, depthWrite: false, toneMapped: false }));
sunDisc.position.copy(SUN).multiplyScalar(900); sunDisc.lookAt(0, 0, 0); sunDisc.renderOrder = -1; world.sky.add(sunDisc);

// ---------- Water ----------
const WV = [[1, 0.3, 38, 0.9], [-0.4, 1, 22, 0.5], [0.7, 0.7, 11, 0.25]].map(([dx, dz, len, a]) => {
  const l = Math.hypot(dx, dz), k = Math.PI * 2 / len;
  return { kx: dx / l * k, kz: dz / l * k, a, w: Math.sqrt(9.8 * k) };
});
function waveH(x, z, t) { let h = 0; for (const w of WV) h += w.a * Math.sin(w.kx * x + w.kz * z + w.w * t); return h; }
const WAVEGLSL = `float waveH(vec2 p, float t){ float h = 0.;\n${WV.map(w => `h += ${w.a.toFixed(3)} * sin(${w.kx.toFixed(5)}*p.x + ${w.kz.toFixed(5)}*p.y + ${w.w.toFixed(5)}*t);`).join('\n')}\nreturn h; }`;
const waterMat = new THREE.ShaderMaterial({
  fog: false,
  uniforms: {
    uTime: { value: 0 }, uSun: { value: SUN }, uFog: { value: new THREE.Color() }, uFogR: { value: new THREE.Vector2(90, 430) },
    uDeep: { value: new THREE.Color() }, uShallow: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uZenith: { value: new THREE.Color() },
  },
  vertexShader: `uniform float uTime; varying vec3 vW; varying float vH; varying vec3 vN; ${WAVEGLSL}
    void main(){ vec4 wp = modelMatrix * vec4(position, 1.); float e = 0.6; float h = waveH(wp.xz, uTime);
      float hx = waveH(wp.xz + vec2(e, 0.), uTime), hz = waveH(wp.xz + vec2(0., e), uTime);
      vN = normalize(vec3(h - hx, e, h - hz)); wp.y += h; vW = wp.xyz; vH = h; gl_Position = projectionMatrix * viewMatrix * wp; }`,
  fragmentShader: `uniform float uTime; uniform vec3 uSun; uniform vec3 uFog; uniform vec2 uFogR; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uHorizon; uniform vec3 uZenith;
    varying vec3 vW; varying float vH; varying vec3 vN;
    void main(){
      vec2 p = vW.xz; float t = uTime;
      vec3 N = normalize(vN + 0.18 * vec3(sin(p.x*1.7 + t*1.3) * cos(p.y*1.3 - t), 0., cos(p.x*1.1 + t) * sin(p.y*1.9 + t*1.1)));
      vec3 V = normalize(cameraPosition - vW);
      float fres = clamp(0.03 + 0.97 * pow(1. - max(dot(N, V), 0.), 4.), 0., 1.);
      vec3 R = reflect(-V, N);
      vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0., 1.), 0.45));
      float sd = max(dot(R, uSun), 0.);
      float glint = pow(sd, 500.) * 9. + pow(sd, 30.) * 0.6;
      vec3 body = mix(uDeep, uShallow, clamp(vH * 0.35 + 0.45 + 0.25 * dot(N, uSun), 0., 1.));
      vec3 col = mix(body, sky, fres) + vec3(1., 0.78, 0.45) * glint;
      float foam = smoothstep(0.95, 1.4, vH + 0.22 * sin(p.x*0.9 + t) * sin(p.y*0.8 - t*0.7));
      col = mix(col, vec3(1., 0.95, 0.9), foam * 0.55);
      float d = length(vW - cameraPosition); col = mix(col, uFog, smoothstep(uFogR.x, uFogR.y, d));
      gl_FragColor = vec4(col, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const WSEG = LOW ? 90 : 150, WSIZE = 720, WSTEP = WSIZE / WSEG;
const water = new THREE.Mesh(new THREE.PlaneGeometry(WSIZE, WSIZE, WSEG, WSEG).rotateX(-Math.PI / 2), waterMat);
water.frustumCulled = false; scene.add(water);
applyMood();

// ---------- Textures / pooled effects ----------
const softTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const smokes = [];
for (let i = 0; i < 90; i++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, transparent: true, depthWrite: false, opacity: 0 }));
  s.visible = false; scene.add(s); smokes.push({ s, v: new THREE.Vector3(), life: 0, max: 1, grow: 1, op: 0.5, size: 1 });
}
let smokeI = 0;
function smoke(p, { color = 0x555566, size = 2.2, life = 1.8, up = 2.5, spread = 1.2, opacity = 0.55, grow = 2.4 } = {}) {
  const o = smokes[smokeI = (smokeI + 1) % smokes.length];
  o.s.position.copy(p); o.s.material.color.set(color); o.s.visible = true;
  o.v.set(rand(-spread, spread), up * rand(0.6, 1.1), rand(-spread, spread)); o.life = o.max = life * rand(0.8, 1.2); o.grow = grow; o.op = opacity; o.size = size;
  o.s.scale.setScalar(size);
}
const debrisGeo = new THREE.BoxGeometry(0.7, 0.22, 0.22), debrisMat = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.9 });
const debris = [];
for (let i = 0; i < 50; i++) { const m = new THREE.Mesh(debrisGeo, debrisMat); m.visible = false; m.castShadow = true; scene.add(m); debris.push({ m, v: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 }); }
let debI = 0;
function wood(p, n = 6, speed = 8) {
  for (let i = 0; i < n * Q + 1; i++) {
    const d = debris[debI = (debI + 1) % debris.length];
    d.m.position.copy(p); d.m.visible = true; d.life = rand(2.5, 4.5); d.m.scale.setScalar(rand(0.6, 1.6));
    d.v.set(rand(-1, 1) * speed, rand(0.5, 1) * speed * 1.2, rand(-1, 1) * speed); d.spin.set(rand(-8, 8), rand(-8, 8), rand(-8, 8));
  }
}
const rings = [];
const ringGeo = new THREE.RingGeometry(0.55, 1, 28).rotateX(-Math.PI / 2);
for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false })); m.visible = false; scene.add(m); rings.push({ m, life: 0, size: 5 }); }
let ringI = 0;
function ring(x, y, z, size = 5, color = 0xffffff) {
  const r = rings[ringI = (ringI + 1) % rings.length]; r.m.position.set(x, y + 0.1, z); r.m.material.color.set(color); r.m.visible = true; r.life = 0.9; r.size = size; r.m.scale.setScalar(0.5);
}
function splash(x, z, t, big = 1) {
  const y = waveH(x, z, t);
  fx.burst(new THREE.Vector3(x, y, z), { color: 0xe8fbff, count: Math.round(26 * big * Q), speed: 7 * big, size: 0.55, life: 0.9, gravity: 18 });
  fx.burst(new THREE.Vector3(x, y + 0.4, z), { color: 0xffffff, count: Math.round(8 * big * Q), speed: 3, size: 0.8, life: 0.7, gravity: 4 });
  ring(x, y, z, 5 * big); sfx('splash');
}
const flashLight = new THREE.PointLight(0xffaa55, 0, 70, 1.6); scene.add(flashLight);
let flashI = 0;
function flash(p, i = 90) { flashLight.position.copy(p); flashI = i; }
function explosion(p, big = 1) {
  fx.burst(p, { color: 0xff8a1f, count: Math.round(50 * big * Q), speed: 10 * big, size: 0.8, life: 0.8, gravity: 6 });
  fx.burst(p, { color: 0xfff1a0, count: Math.round(22 * big * Q), speed: 6 * big, size: 0.6, life: 0.5, gravity: 2 });
  for (let i = 0; i < Math.round(4 * big * Q) + 1; i++) smoke(p, { color: 0x2c2c33, size: 3.2 * big, life: 2.4, up: 4, spread: 2, opacity: 0.7 });
  wood(p, Math.round(7 * big), 9 * big); flash(p, 110 * big);
}

// ---------- Islands & scenery ----------
const ISLANDS = [
  { x: -95, z: 120, r: 24, tower: 1 }, { x: 115, z: 70, r: 19, dock: 1 }, { x: 55, z: -150, r: 27, tower: 1, dock: 1 }, { x: -160, z: -70, r: 21 },
  { x: 205, z: -125, r: 17 }, { x: -70, z: -205, r: 19, dock: 1 }, { x: 165, z: 195, r: 23, tower: 1 }, { x: -205, z: 130, r: 18 }, { x: -10, z: 215, r: 15 },
];
const jitterCyl = (rt, rb, h, seg, seed) => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), f = 1 + 0.1 * Math.sin(3 * a + seed) + 0.07 * Math.sin(5 * a + seed * 2); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); }
  g.computeVertexNormals(); return g;
};
const sandMat = new THREE.MeshStandardMaterial({ color: 0xf0d59a, roughness: 1 }), grassMat = new THREE.MeshStandardMaterial({ color: 0x4fae5a, roughness: 1 });
const shoalMat = new THREE.MeshStandardMaterial({ color: 0x6fd0c4, roughness: 1, transparent: true, opacity: 0.55 });

async function buildIsland(isl, idx) {
  const g = new THREE.Group(); g.position.set(isl.x, 0, isl.z);
  const shoal = new THREE.Mesh(jitterCyl(isl.r * 1.25, isl.r * 1.6, 4, 20, idx + 7), shoalMat); shoal.position.y = -1.6; g.add(shoal);
  const sand = new THREE.Mesh(jitterCyl(isl.r * 0.78, isl.r * 1.1, 6, 18, idx), sandMat); sand.position.y = -1.0; sand.receiveShadow = true; sand.castShadow = true; g.add(sand);
  const grass = new THREE.Mesh(jitterCyl(isl.r * 0.5, isl.r * 0.6, 0.7, 16, idx), grassMat); grass.position.y = 2.15; grass.receiveShadow = true; g.add(grass);
  const add = (o, x, y, z, ry = rand(0, 6.28)) => { o.position.set(x, y, z); o.rotation.y = ry; g.add(o); return o; };
  const palms = ['palm-bend', 'palm-detailed-bend', 'palm-detailed-straight', 'palm-straight'];
  const nPal = Math.round(isl.r / (LOW ? 6 : 3.6));
  for (let i = 0; i < nPal; i++) {
    const a = rand(0, 6.28), d = rand(0.15, 0.62) * isl.r;
    const o = fit(await model('pirate-kit', pick(palms)), rand(8, 12)); add(o, Math.cos(a) * d, 2.4, Math.sin(a) * d);
  }
  const rocks = ['rocks-a', 'rocks-b', 'rocks-c', 'rocks-sand-a', 'rocks-sand-b', 'rocks-sand-c'];
  for (let i = 0; i < (LOW ? 3 : 6); i++) {
    const a = i / 6 * 6.28 + rand(-0.3, 0.3), d = isl.r * rand(0.82, 1.18);
    const o = fit(await model('pirate-kit', pick(rocks)), rand(3, 7), 'max'); add(o, Math.cos(a) * d, rand(-0.2, 0.8), Math.sin(a) * d);
  }
  if (isl.tower) { const o = fit(await model('pirate-kit', 'tower-complete-small'), 17); add(o, 0, 2.4, 0); }
  else { for (const n of ['barrel', 'crate', 'chest', 'cannon']) { const o = fit(await model('pirate-kit', n), rand(1.8, 2.6)); const a = rand(0, 6.28); add(o, Math.cos(a) * isl.r * 0.3, 2.4, Math.sin(a) * isl.r * 0.3); } }
  if (isl.tower) for (const n of ['barrel', 'crate-bottles', 'cannon']) { const o = fit(await model('pirate-kit', n), 2.2); const a = rand(0, 6.28); add(o, Math.cos(a) * isl.r * 0.38, 2.4, Math.sin(a) * isl.r * 0.38); }
  if (isl.dock) {
    const a = Math.atan2(isl.x, isl.z) + rand(1.5, 4.5) % 6.28;   // face outward at some angle
    const dock = fit(await model('pirate-kit', 'structure-platform-dock'), 11, 'max'); add(dock, Math.cos(a) * isl.r * 1.0, 1.0, Math.sin(a) * isl.r * 1.0, -a + Math.PI / 2);
    const boat = fit(await model('pirate-kit', 'boat-row-small'), 5, 'max'); add(boat, Math.cos(a + 0.2) * isl.r * 1.25, 0.2, Math.sin(a + 0.2) * isl.r * 1.25);
    const fl = fit(await model('pirate-kit', 'flag-pirate-high-pennant'), 6); add(fl, Math.cos(a) * isl.r * 0.7, 2.4, Math.sin(a) * isl.r * 0.7);
  }
  scene.add(g); g.updateMatrixWorld(true); g.traverse(o => { o.matrixAutoUpdate = false; });
}

async function buildScenery() {
  // Fetch every model at once; the awaits below then find them ready.
  await preload(['palm-bend', 'palm-detailed-bend', 'palm-detailed-straight', 'palm-straight', 'rocks-a', 'rocks-b', 'rocks-c', 'rocks-sand-a', 'rocks-sand-b', 'rocks-sand-c', 'tower-complete-small', 'barrel', 'crate',
    'chest', 'cannon', 'crate-bottles', 'structure-platform-dock', 'boat-row-small', 'flag-pirate-high-pennant', 'ship-wreck'].map(n => ['pirate-kit', n]));
  for (let i = 0; i < ISLANDS.length; i++) await buildIsland(ISLANDS[i], i);
  // wrecks: decorative half-sunk ships
  for (const [x, z, ry] of [[75, 115, 1], [-130, 20, 2.2], [-40, -105, 4]]) {
    const w = fit(await model('pirate-kit', 'ship-wreck'), 11, 'max'); w.position.set(x, -1.2, z); w.rotation.set(0.2, ry, 0.25); scene.add(w);
  }
  // distant mountains + clouds (beyond arena, fogged)
  const mm = new THREE.MeshStandardMaterial({ color: 0x4b5a86, flatShading: true, roughness: 1 });
  for (let i = 0; i < 18; i++) {
    const a = i / 18 * 6.28 + rand(-0.15, 0.15), r = rand(330, 380), h = rand(50, 120);
    const m = new THREE.Mesh(new THREE.ConeGeometry(rand(45, 90), h, 6), mm); m.position.set(Math.cos(a) * r, h / 2 - 8, Math.sin(a) * r); m.rotation.y = rand(0, 3); scene.add(m);
  }
  const cloudMat = new THREE.SpriteMaterial({ map: softTex, color: 0xffb8a0, transparent: true, opacity: 0.55, fog: false, depthWrite: false });
  for (let i = 0; i < 16; i++) {
    const a = rand(0, 6.28), s = new THREE.Sprite(cloudMat); s.position.set(Math.cos(a) * 520, rand(70, 150), Math.sin(a) * 520); s.scale.set(rand(160, 300), rand(30, 55), 1); scene.add(s);
  }
}

// ---------- Seagulls ----------
const gulls = [];
{
  const wingG = new THREE.BufferGeometry();
  wingG.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.35, 0, 0, -0.35, 1.8, 0.1, -0.1], 3)); wingG.computeVertexNormals();
  const gm = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  for (let i = 0; i < (LOW ? 6 : 14); i++) {
    const g = new THREE.Group(), body = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.1, 5).rotateX(Math.PI / 2), gm);
    const wl = new THREE.Mesh(wingG, gm), wr = new THREE.Mesh(wingG, gm); wr.scale.x = -1;
    g.add(body, wl, wr); g.scale.setScalar(1.4); scene.add(g);
    gulls.push({ g, wl, wr, cx: rand(-150, 150), cz: rand(-150, 150), r: rand(30, 90), a: rand(0, 6.28), s: rand(0.15, 0.3) * pick([-1, 1]), y: rand(20, 45), ph: rand(0, 6) });
  }
}

// ---------- Ships ----------
const TYPES = {
  sloop: { kit: 'pirate-kit', model: 'ship-small', len: 9, hp: 3, speed: 9, turn: 1.0, range: 36, cd: 4.5, balls: 1, gold: 40, spread: 4.5, name: 'Sloop' },
  brig: { kit: 'pirate-kit', model: 'ship-pirate-small', len: 10, hp: 4, speed: 8.5, turn: 0.9, range: 38, cd: 4.2, balls: 2, gold: 60, spread: 4, name: 'Brig' },
  frigate: { kit: 'pirate-kit', model: 'ship-pirate-medium', len: 11.5, hp: 6, speed: 8, turn: 0.8, range: 40, cd: 4, balls: 2, gold: 90, spread: 3.5, name: 'Frigate' },
  galleon: { kit: 'pirate-kit', model: 'ship-pirate-large', len: 13.5, hp: 9, speed: 7, turn: 0.65, range: 42, cd: 4, balls: 3, gold: 140, spread: 3.2, name: 'Galleon' },
  ghostling: { kit: 'pirate-kit', model: 'ship-small', len: 9.5, hp: 3, speed: 10, turn: 1.1, range: 34, cd: 4, balls: 1, gold: 50, spread: 3.5, name: 'Phantom', ghost: true },
  boss: { kit: 'pirate-kit', model: 'ship-ghost', len: 24, hp: 32, speed: 6.5, turn: 0.55, range: 44, cd: 3.2, balls: 5, gold: 600, spread: 3, name: 'THE DREAD GHOST', ghost: true, boss: true },
};
let WAVES = [
  ['sloop', 'sloop'],
  ['sloop', 'brig', 'brig'],
  ['brig', 'frigate', 'frigate'],
  ['frigate', 'frigate', 'galleon', 'brig'],
  ['boss'],
];
/** Runs once, right after the start screen. Medium leaves everything as written above. */
function setDifficulty() {
  if (getLevel() === 'medium') return;
  const [hp, cd, spread] = byLevel([0.75, 1.4, 1.5], [1, 1, 1], [1.25, 0.8, 0.75]);
  for (const d of Object.values(TYPES)) { d.hp = Math.ceil(d.hp * hp); d.cd *= cd; d.spread *= spread; }
  TYPES.ghostling.fades = getLevel() === 'hard';
  MAXHULL = byLevel(16, 12, 10);
  WAVES = byLevel(
    [['sloop'], ['sloop', 'sloop'], ['sloop', 'brig'], ['brig', 'frigate'], ['boss']],
    WAVES,
    [['sloop', 'brig'], ['brig', 'brig', 'ghostling'], ['frigate', 'frigate', 'ghostling'], ['galleon', 'galleon', 'frigate', 'ghostling'], ['boss']]);
}
function ghostify(o) {
  o.traverse(m => { if (m.isMesh) { m.material = m.material.clone(); m.material.transparent = true; m.material.opacity = 0.82; m.material.emissive = new THREE.Color(0x2fe0c0); m.material.emissiveIntensity = 0.45; m.material.color.multiplyScalar(0.8); } });
}
function makeBar(big) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 16;
  const tex = new THREE.CanvasTexture(c), spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, fog: false }));
  spr.scale.set(big ? 12 : 6, big ? 1.5 : 0.75, 1); spr.renderOrder = 10; scene.add(spr);
  return {
    spr, draw(f) {
      const g = c.getContext('2d'); g.clearRect(0, 0, 128, 16); g.fillStyle = 'rgba(10,12,24,.85)'; g.beginPath(); g.roundRect(0, 0, 128, 16, 8); g.fill();
      g.fillStyle = f > 0.5 ? '#5dff8a' : f > 0.25 ? '#ffd34d' : '#ff4d4d'; g.beginPath(); g.roundRect(2, 2, Math.max(0, 124 * f), 12, 6); g.fill(); tex.needsUpdate = true;
    },
  };
}
async function makeShip(def, ghost) {
  const root = new THREE.Group(), tilt = new THREE.Group();
  const hull = fit(await model(def.kit, def.model), def.len, 'z'); hull.position.y = -0.9 * def.len / 13;
  if (ghost) ghostify(hull);
  tilt.add(hull); root.add(tilt); scene.add(root);
  return {
    hullMesh: hull, root, tilt, len: def.len, halfW: def.len * 0.2 + 0.5, pos: new THREE.Vector3(), vel: new THREE.Vector3(), heading: 0, speed: 0, turn: 0,
    pitch: 0, roll: 0, lean: 0, kick: 0, sinking: false, sinkT: 0, sinkSide: 1, scale: def.len / 13,
  };
}
function placeShip(s, t, dt) {
  const p = s.pos, sh = Math.sin(s.heading), ch = Math.cos(s.heading), L = s.len * 0.38, W = s.halfW;
  const hc = waveH(p.x, p.z, t);
  const hb = waveH(p.x + sh * L, p.z + ch * L, t), hs = waveH(p.x - sh * L, p.z - ch * L, t), hl = waveH(p.x + ch * W, p.z - sh * W, t), hr = waveH(p.x - ch * W, p.z + sh * W, t);
  s.pitch = damp(s.pitch, -Math.atan2(hb - hs, 2 * L), 5, dt); s.roll = damp(s.roll, Math.atan2(hl - hr, 2 * W), 5, dt);
  s.lean = damp(s.lean, s.turn * 0.3, 3, dt); s.kick = Math.max(0, s.kick - dt * 2);
  let y = hc * 0.85, pit = s.pitch, rol = s.roll + s.lean + Math.sin(t * 24) * s.kick * 0.06;
  if (s.sinking) { const k = s.sinkT; y -= k * k * 0.9 + k * 1.4; rol += Math.min(k * 0.35, 1.0) * s.sinkSide; pit -= Math.min(k * 0.2, 0.5); }
  s.root.position.set(p.x, y, p.z); s.root.rotation.y = s.heading; s.tilt.rotation.set(pit, 0, rol);
}
function capsuleHit(s, x, y, z, extra = 0) {
  if (y < -2 || y > 9) return false;
  const sh = Math.sin(s.heading), ch = Math.cos(s.heading), half = Math.max(0, s.len / 2 - s.halfW);
  const along = clamp((x - s.pos.x) * sh + (z - s.pos.z) * ch, -half, half);
  return Math.hypot(x - (s.pos.x + sh * along), z - (s.pos.z + ch * along)) < s.halfW + extra;
}
function pushIslands(s, strength = 1) {
  let bumped = 0;
  for (const i of ISLANDS) {
    const dx = s.pos.x - i.x, dz = s.pos.z - i.z, d = Math.hypot(dx, dz), min = i.r * 1.02 + s.halfW * 0.9;
    if (d < min) { const k = (min - d) / (d || 1); s.pos.x += dx * k; s.pos.z += dz * k; bumped = Math.max(bumped, Math.abs(s.speed)); s.speed *= 1 - 0.5 * strength; s.vel.multiplyScalar(0.7); }
  }
  const d = Math.hypot(s.pos.x, s.pos.z); if (d > ARENA) { s.pos.x *= ARENA / d; s.pos.z *= ARENA / d; s.edge = true; }
  return bumped;
}
const clearOfIslands = (x, z, pad) => ISLANDS.every(i => Math.hypot(x - i.x, z - i.z) > i.r + pad);

// ---------- State ----------
let state = 'intro', gold = 0, sunk = 0, shots = 0, hits = 0, ammo = MAXAMMO, special = null, asking = false, usedRevive = false, hull = MAXHULL, invuln = 0;
let waveIdx = -1, spawning = 0, waveClearT = -1, autoT = 0, bossSummoned = false, cdL = 0, cdR = 0, edgeToast = 0;
const CD = 1.5;
const enemies = [], balls = [], coins = [], pickups = [], timers = [], pending = [];
const after = (s, f) => timers.push({ s, f });
let player;

const SPECIALS = [
  { id: 'chain', icon: '', name: 'CHAIN SHOT', color: '#ff9f5d', desc: 'double damage, wide hit' },
  { id: 'fire', icon: '', name: 'FIRE SHOT', color: '#ff6b2d', desc: 'sets ships ablaze' },
  { id: 'triple', icon: '', name: 'TRIPLE VOLLEY', color: '#ffd34d', desc: '6 balls' },
];
const ballGeo = new THREE.SphereGeometry(0.5, 12, 8);
const ballMats = {
  ball: new THREE.MeshStandardMaterial({ color: 0x1b1d26, roughness: 0.4, metalness: 0.6 }),
  chain: new THREE.MeshStandardMaterial({ color: 0xff9f5d, emissive: 0xff5d1f, emissiveIntensity: 1.4 }),
  fire: new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xff4d00, emissiveIntensity: 2 }),
  triple: new THREE.MeshStandardMaterial({ color: 0x1b1d26, emissive: 0xffd34d, emissiveIntensity: 0.6, roughness: 0.4 }),
  enemy: new THREE.MeshStandardMaterial({ color: 0x2b1a2f, emissive: 0xff2d4d, emissiveIntensity: 0.8 }),
  ghost: new THREE.MeshStandardMaterial({ color: 0x9ffff0, emissive: 0x2fe0c0, emissiveIntensity: 2 }),
};

function muzzle(s, side, zo) {
  const sh = Math.sin(s.heading), ch = Math.cos(s.heading), o = 2.3 * s.scale + 0.3;
  return new THREE.Vector3(s.pos.x + ch * side * o + sh * zo, s.root.position.y + 2.7 * s.scale + 0.3, s.pos.z - sh * side * o + ch * zo);
}
function launch(from, owner, tgt, yaw, { dist = 46, type = 'ball', dmg = 1, bonus = 0, scale = 1 } = {}) {
  let dx, dz, d;
  if (tgt) { dx = tgt.x - from.x; dz = tgt.z - from.z; d = Math.hypot(dx, dz); } else { dx = Math.sin(yaw); dz = Math.cos(yaw); d = dist; }
  const n = Math.hypot(dx, dz) || 1, tt = Math.max(0.5, d / HS), vy = (1.2 - from.y + 0.5 * G * tt * tt) / tt;
  const m = new THREE.Mesh(ballGeo, ballMats[type]); m.castShadow = true; m.scale.setScalar(scale); m.position.copy(from); scene.add(m);
  balls.push({ m, owner, type, dmg, bonus, v: new THREE.Vector3(dx / n * HS, vy, dz / n * HS), life: 5 });
}
function muzzleFx(p, big = 1) {
  fx.burst(p, { color: 0xffc96b, count: Math.round(18 * big * Q), speed: 7, size: 0.7, life: 0.3, gravity: 0 });
  for (let i = 0; i < 2; i++) smoke(p, { color: 0xb8b8c4, size: 2.4 * big, life: 1.8, up: 1.2, spread: 1.6, opacity: 0.6, grow: 3 });
  flash(p, 70 * big);
}

function targetFor(side) {
  const beam = player.heading + side * Math.PI / 2; let best = null, bd = 0.62;
  for (const e of enemies) {
    if (e.sinking || e.faded) continue; // no auto-aim at a Phantom you cannot see
    const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z, dist = Math.hypot(dx, dz);
    if (dist > 72) continue;
    const df = Math.abs(angdiff(Math.atan2(dx, dz), beam));
    if (df < bd) { bd = df; best = e; }
  }
  return best;
}
function fireSide(side) {
  if (state !== 'play' || asking) return;
  const cd = side > 0 ? cdL : cdR; if (cd > 0) return;
  if (ammo <= 0 && !special) { toast('Out of cannonballs! Press R', { size: 'small', color: '#ffb3b3' }); sfx('wrong'); reload(); return; }
  if (side > 0) cdL = CD; else cdR = CD;
  const sp = special; special = null; updateSpecial();
  const n = sp ? (sp.id === 'triple' ? 6 : 3) : Math.min(3, ammo);
  if (!sp) { ammo -= n; updateAmmo(); }
  const tg = targetFor(side), beam = player.heading + side * Math.PI / 2;
  sfx('boom'); shake(0.45 + n * 0.05);
  for (let k = 0; k < n; k++) {
    const row = k % 3, zo = (row - 1) * 2.6 * player.scale + (k >= 3 ? 1.2 : 0);
    pending.push({
      t: row * 0.09 + (k >= 3 ? 0.35 : 0), f: () => {
        const from = muzzle(player, side, zo); muzzleFx(from, 1);
        let target = null;
        if (tg && !tg.sinking) { const tt = from.distanceTo(tg.pos) / HS * 0.8; target = new THREE.Vector3(tg.pos.x + tg.vel.x * tt + rand(-2.2, 2.2), 0, tg.pos.z + tg.vel.z * tt + rand(-2.2, 2.2)); }
        const yaw = beam + rand(-0.05, 0.05);
        const opts = sp ? (sp.id === 'chain' ? { type: 'chain', dmg: 2.5, bonus: 2.5, scale: 1.4 } : sp.id === 'fire' ? { type: 'fire', dmg: 1, scale: 1.2 } : { type: 'triple' }) : {};
        launch(from, 'p', target, yaw, { dist: rand(40, 52), ...opts }); shots++;
      },
    });
  }
}
function enemyFire(e, side) {
  e.seenT = 4; // firing gives a faded Phantom away
  const n = e.def.balls, aim = player.pos.clone().addScaledVector(player.vel, 0.9), dmg = e.def.boss ? 2 : 1;
  sfx('shoot');
  for (let k = 0; k < n; k++) {
    pending.push({
      t: k * 0.12, f: () => {
        if (e.sinking) return;
        const from = muzzle(e, side, (k - (n - 1) / 2) * 2.4 * e.scale); muzzleFx(from, e.def.boss ? 1.4 : 0.8);
        const tg = new THREE.Vector3(aim.x + rand(-1, 1) * e.def.spread, 0, aim.z + rand(-1, 1) * e.def.spread);
        launch(from, 'e', tg, 0, { type: e.def.ghost ? 'ghost' : 'enemy', dmg });
      },
    });
  }
}

function updateBalls(dt, t) {
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i], p = b.m.position; b.life -= dt; b.v.y -= G * dt; p.addScaledVector(b.v, dt);
    if (b.type === 'fire' || b.type === 'chain' || b.type === 'ghost') fx.burst(p, { color: b.type === 'ghost' ? 0x6fffe0 : b.type === 'chain' ? 0xff9f5d : 0xff6a00, count: 1, speed: 0.6, size: 0.7, life: 0.4, gravity: 0 });
    if (Math.random() < dt * 22) smoke(p, { color: 0x888899, size: 0.9, life: 0.7, up: 0.3, spread: 0.2, opacity: 0.3, grow: 1.5 });
    let done = false;
    if (b.owner === 'p') {
      for (const e of enemies) if (!e.sinking && capsuleHit(e, p.x, p.y, p.z, b.bonus)) { hitEnemy(e, b); done = true; break; }
    } else if (state === 'play' && !player.sinking && capsuleHit(player, p.x, p.y, p.z)) { hitPlayer(b); done = true; }
    if (!done) for (const isl of ISLANDS) if (p.y < 4 && Math.hypot(p.x - isl.x, p.z - isl.z) < isl.r * 0.95 + 1) {
      fx.burst(p, { color: 0xf0d59a, count: Math.round(25 * Q), speed: 6, size: 0.6, life: 0.7, gravity: 14 }); smoke(p, { color: 0xc9b98a, size: 3, life: 1.4 }); sfx('land'); done = true; break;
    }
    if (!done && (p.y < waveH(p.x, p.z, t) || b.life <= 0)) { if (b.life > 0) splash(p.x, p.z, t, b.type === 'chain' ? 1.4 : 1); done = true; }
    if (done) { scene.remove(b.m); balls.splice(i, 1); }
  }
}

function hitEnemy(e, b) {
  hits++; e.hp -= b.dmg; e.kick = 1; e.seenT = 4; e.bar.draw(Math.max(0, e.hp / e.def.hp));
  if (b.type === 'fire') e.burn = 5;
  const p = b.m.position.clone(); explosion(p, b.type === 'chain' ? 1.2 : 0.7); sfx('hit'); shake(0.25 + 0.1 * b.dmg);
  if (e.hp <= 0) sink(e);
}
function hitPlayer(b) {
  const p = b.m.position.clone(); explosion(p, 0.7);
  damagePlayer(b.dmg);
}
function damagePlayer(n) {
  if (invuln > 0 || state !== 'play') return;
  hull = Math.max(0, hull - n); $('hurt').classList.add('on'); setTimeout(() => $('hurt').classList.remove('on'), 60);
  sfx('hit'); shake(0.9); player.kick = 1; invuln = 0.6;
  if (hull <= 0) down();
}
function sink(e) {
  e.sinking = true; e.sinkSide = Math.random() < 0.5 ? 1 : -1; sunk++;
  sfx('boom'); shake(e.def.boss ? 1.4 : 0.8);
  const c = e.pos.clone().setY(e.root.position.y + 3); explosion(c, e.def.boss ? 3 : 1.6);
  toast(e.def.boss ? 'GHOST SHIP SUNK!' : `${e.def.name} sunk!`, { size: e.def.boss ? 'huge' : 'big', ms: 1000, color: '#ffd34d' });
  e.bar.spr.visible = false;
  const total = e.def.gold, nCoin = e.def.boss ? 24 : 7;
  for (let i = 0; i < nCoin; i++) spawnCoin(e.pos, total / nCoin);
  if (e.def.boss) after(3.5, () => finish(true));
}
function spawnCoin(p, v) {
  const m = new THREE.Mesh(coinGeo, coinMat); m.position.set(p.x, 3, p.z); scene.add(m);
  coins.push({ m, v: new THREE.Vector3(rand(-6, 6), rand(8, 14), rand(-6, 6)), val: v, life: 40, ph: rand(0, 6), landed: false });
}
const coinGeo = new THREE.CylinderGeometry(0.7, 0.7, 0.18, 14).rotateX(Math.PI / 2), coinMat = new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0xffa000, emissiveIntensity: 0.8, metalness: 0.8, roughness: 0.25 });

// ---------- Enemies ----------
async function spawnEnemy(typeId, delay = 0) {
  const def = TYPES[typeId]; spawning++;
  const s = await makeShip(def, def.ghost);
  let x, z, tries = 0;
  do { const a = rand(0, 6.28), r = rand(110, 150); x = player.pos.x + Math.sin(a) * r; z = player.pos.z + Math.cos(a) * r; const d = Math.hypot(x, z); if (d > ARENA - 10) { x *= (ARENA - 10) / d; z *= (ARENA - 10) / d; } } while (!clearOfIslands(x, z, 22) && ++tries < 25);
  s.pos.set(x, 0, z); s.heading = Math.atan2(player.pos.x - x, player.pos.z - z); s.speed = def.speed * 0.5;
  Object.assign(s, { def, hp: def.hp, cool: rand(2, 4) + delay, burn: 0, bar: makeBar(def.boss), side: 1, wanderT: 0, seenT: 0, faded: false });
  if (def.fades) s.hullMesh.traverse(m => { if (m.isMesh) m.material.opacity = 0.1; });
  s.bar.draw(1); s.root.visible = false;
  enemies.push(s); spawning--;
  after(0.01, () => { s.root.visible = true; });
  if (def.fades && !phantomTold) { phantomTold = true; after(1.2, () => toast('Phantom! Check the map', { size: 'small', color: '#9ffff0', ms: 2600 })); }
  if (def.boss) { toast('THE DREAD GHOST', { size: 'huge', ms: 1800, color: '#9ffff0' }); sfx('lose'); shake(1); }
}
let phantomTold = false;
function updateEnemy(e, dt, t) {
  const def = e.def;
  if (e.sinking) {
    e.sinkT += dt; e.speed = damp(e.speed, 0, 1, dt);
    e.pos.x += Math.sin(e.heading) * e.speed * dt; e.pos.z += Math.cos(e.heading) * e.speed * dt;
    if (Math.random() < dt * 14) fx.burst(new THREE.Vector3(e.pos.x + rand(-1, 1) * e.len * 0.3, waveH(e.pos.x, e.pos.z, t) + 0.3, e.pos.z + rand(-1, 1) * e.len * 0.3), { color: 0xcff6ff, count: 3, speed: 2, size: 0.6, life: 0.8, gravity: -3 });
    if (e.sinkT < 3 && Math.random() < dt * 8) smoke(e.root.position.clone().setY(e.root.position.y + 4), { color: 0x222228, size: 3, life: 2, opacity: 0.6, up: 3 });
    placeShip(e, t, dt);
    if (e.sinkT > 5) { scene.remove(e.root); scene.remove(e.bar.spr); e.dead = true; }
    return;
  }
  const dx = player.pos.x - e.pos.x, dz = player.pos.z - e.pos.z, dist = Math.hypot(dx, dz), ang = Math.atan2(dx, dz);
  let want;
  if (dist > def.range * 1.15) want = ang;
  else {
    const a1 = ang - Math.PI / 2, a2 = ang + Math.PI / 2;     // player on port (left) / starboard (right)
    e.side = Math.abs(angdiff(a1, e.heading)) < Math.abs(angdiff(a2, e.heading)) ? 1 : -1;
    want = e.side > 0 ? a1 : a2;
    if (dist < def.range * 0.55) want += e.side > 0 ? -0.6 : 0.6;   // open the range
  }
  let wx = Math.sin(want), wz = Math.cos(want);
  for (const i of ISLANDS) { const ix = e.pos.x - i.x, iz = e.pos.z - i.z, d = Math.hypot(ix, iz), lim = i.r + 28; if (d < lim) { const k = (1 - d / lim) * 2.5; wx += ix / d * k; wz += iz / d * k; } }
  for (const o of enemies) if (o !== e && !o.sinking) { const ix = e.pos.x - o.pos.x, iz = e.pos.z - o.pos.z, d = Math.hypot(ix, iz); if (d < 26 && d > 0.01) { wx += ix / d * 0.8; wz += iz / d * 0.8; } }
  const dh = angdiff(Math.atan2(wx, wz), e.heading), tr = clamp(dh, -def.turn * dt, def.turn * dt); e.heading += tr; e.turn = damp(e.turn, tr / dt, 4, dt);
  const target = def.speed * (dist > def.range ? 1 : 0.6) * (e.burn > 0 ? 0.8 : 1);
  e.speed = damp(e.speed, target, 0.8, dt);
  e.vel.set(Math.sin(e.heading) * e.speed, 0, Math.cos(e.heading) * e.speed); e.pos.addScaledVector(e.vel, dt);
  pushIslands(e, 1);
  // fire when player is on the beam
  e.cool -= dt;
  if (e.cool <= 0 && state === 'play' && dist < def.range + 10) {
    const beam = e.heading + e.side * Math.PI / 2;
    if (Math.abs(angdiff(ang, beam)) < 0.45) {
      enemyFire(e, e.side); e.cool = def.cd + rand(0, 1.5);
      if (def.boss) { const o = -e.side; after(0.8, () => !e.sinking && enemyFire(e, o)); }
    }
  }
  if (e.burn > 0) {
    e.burn -= dt; e.hp -= 0.6 * dt; e.bar.draw(Math.max(0, e.hp / def.hp));
    if (Math.random() < dt * 20) { const p = e.root.position.clone().add(new THREE.Vector3(rand(-2, 2), 4, rand(-2, 2))); fx.burst(p, { color: 0xff7a1a, count: 2, speed: 2, size: 0.7, life: 0.5, gravity: -3 }); smoke(p, { color: 0x333338, size: 2, life: 1.3, up: 3 }); }
    if (e.hp <= 0) sink(e);
  }
  if (def.boss && !bossSummoned && e.hp < def.hp * 0.5) { bossSummoned = true; toast('Phantoms rise!', { size: 'big', color: '#9ffff0' }); sfx('power'); spawnEnemy('ghostling'); spawnEnemy('ghostling'); }
  placeShip(e, t, dt);
  e.bar.spr.position.set(e.pos.x, e.root.position.y + e.len * 0.55 + 3, e.pos.z);
  if (def.fades) {
    e.seenT -= dt; e.faded = dist > 45 && e.seenT <= 0;
    const op = damp(e.opacity ?? 0.1, e.faded ? 0.1 : 0.82, 3, dt); e.opacity = op;
    e.hullMesh.traverse(m => { if (m.isMesh) { m.material.opacity = op; m.castShadow = !e.faded; } });
    if (e.faded && Math.random() < dt * 7) fx.burst(e.root.position.clone().setY(e.root.position.y + rand(1, 4)), { color: 0x6fffe0, count: 1, speed: 1, size: 0.6, life: 1.2, gravity: -0.5 }); // faint mist, so it is hard to see but never impossible
  }
  e.bar.spr.visible = dist < 140 && !e.faded;
}

// ---------- Player ----------
function updatePlayer(dt, t) {
  const p = player, a = input.axis();
  let thr = a.y; if (input.touch && Math.abs(thr) < 0.1) thr = 0.45;
  const top = 15, target = thr > 0 ? thr * top : thr * top * 0.35;
  if (p.sinking) { p.sinkT += dt; p.speed = damp(p.speed, 0, 1.5, dt); }
  else {
    p.speed = damp(p.speed, target, thr !== 0 ? 0.8 : 0.3, dt);
    const tf = clamp(0.2 + Math.abs(p.speed) / 9, 0, 1) * (p.speed < -0.5 ? -1 : 1), tr = -a.x * 1.0 * tf * dt;
    p.heading += tr; p.turn = damp(p.turn, tr / dt, 6, dt);
  }
  p.vel.x = damp(p.vel.x, Math.sin(p.heading) * p.speed, 2.2, dt); p.vel.z = damp(p.vel.z, Math.cos(p.heading) * p.speed, 2.2, dt);
  p.pos.addScaledVector(p.vel, dt);
  const bump = pushIslands(p, 1);
  if (bump > 5 && p.bumpCd <= 0) { shake(0.6); sfx('land'); toast('Scraped the shore!', { size: 'small', color: '#ffe0a0' }); p.bumpCd = 1.5; fx.burst(p.pos.clone().setY(1), { color: 0xf0d59a, count: 30, speed: 5, gravity: 12 }); }
  p.bumpCd -= dt;
  if (p.edge) { p.edge = false; if (edgeToast <= 0) { toast('Edge of the map', { size: 'small' }); edgeToast = 4; } }
  edgeToast -= dt;
  // wake + bow spray
  p.wakeT -= dt;
  if (p.wakeT <= 0 && Math.abs(p.speed) > 2.5) {
    p.wakeT = 0.035; const sh = Math.sin(p.heading), ch = Math.cos(p.heading), y = waveH(p.pos.x, p.pos.z, t) + 0.3;
    for (const s of [-1, 1]) fx.burst(new THREE.Vector3(p.pos.x - sh * 5.5 + ch * s * 1.8, y, p.pos.z - ch * 5.5 - sh * s * 1.8), { color: 0xdff7ff, count: 1, speed: 0.8 + p.speed * 0.08, size: 0.55, life: 1.1, gravity: 1.2 });
    if (p.speed > 6) fx.burst(new THREE.Vector3(p.pos.x + sh * 6, y, p.pos.z + ch * 6), { color: 0xffffff, count: 2, speed: 2.5, size: 0.6, life: 0.6, gravity: 8 });
  }
  if (!p.sinking && hull <= MAXHULL * 0.4 && Math.random() < dt * 8) smoke(p.root.position.clone().add(new THREE.Vector3(rand(-1, 1), 4, rand(-1, 1))), { color: 0x2a2a30, size: 2.4, life: 1.6, up: 3, opacity: 0.55 });
  placeShip(p, t, dt);
}

// ---------- Questions ----------
async function reload() {
  if (asking || state !== 'play') return; asking = true; sfx('click');
  const r = await quiz.ask({ title: 'Reload the cannons!', reward: 'Right: full ammo + a SPECIAL shot' });
  asking = false; input.clearPresses(); autoT = 0;
  if (r.correct) {
    ammo = MAXAMMO; special = pick(SPECIALS); updateAmmo(); updateSpecial(); sfx('power'); shake(0.3);
    toast(`${special.name} loaded!`, { color: special.color }); fx.burst(player.root.position.clone().setY(4), { color: 0xffd34d, count: 60, speed: 9 });
  } else { const n = byLevel(6, 3, 3); ammo = Math.min(MAXAMMO, ammo + n); updateAmmo(); toast(`Only ${n} cannonballs…`, { size: 'small', color: '#ffb3b3' }); }
}
async function openPickup(pk) {
  asking = true; sfx('coin');
  const isChest = pk.kind === 'chest';
  const r = await quiz.ask({ title: isChest ? 'Treasure chest!' : 'Repair barrel!', reward: isChest ? 'Right: +150 gold' : 'Right: repair 4 hull' });
  asking = false; input.clearPresses();
  if (r.correct) {
    sfx('power');
    if (isChest) { gold += 150; toast('+150 gold', { color: '#ffd34d' }); for (let i = 0; i < 8; i++) spawnCoin(pk.g.position, 0); }
    else { hull = Math.min(MAXHULL, hull + 4); toast('Hull repaired +4', { color: '#7dffb0' }); }
    fx.burst(pk.g.position.clone().setY(3), { color: isChest ? 0xffd34d : 0x7dffb0, count: 60, speed: 9 });
  } else toast(isChest ? 'The chest was empty…' : 'Barrel was soaked…', { size: 'small', color: '#ffb3b3' });
}
async function down() {
  if (!usedRevive) {
    usedRevive = true; asking = true; sfx('lose');
    const r = await quiz.ask({ title: 'SHIP SINKING! Last chance!', reward: 'Right: your crew saves the ship' });
    asking = false; input.clearPresses();
    if (r.correct) { hull = 6; invuln = 4; toast('SAVED!', { color: '#7dffb0' }); sfx('power'); return; }
  }
  state = 'dying'; player.sinking = true; player.sinkSide = 1; explosion(player.root.position.clone().setY(3), 2.5);
  after(3.5, () => finish(false));
}
async function spawnPickup(kind) {
  const g = new THREE.Group(); let x, z, tries = 0;
  do { const a = rand(0, 6.28), r = rand(45, 95); x = player.pos.x + Math.sin(a) * r; z = player.pos.z + Math.cos(a) * r; const d = Math.hypot(x, z); if (d > ARENA - 20) { x *= (ARENA - 20) / d; z *= (ARENA - 20) / d; } } while (!clearOfIslands(x, z, 12) && ++tries < 25);
  const obj = fit(await model('pirate-kit', kind === 'chest' ? 'chest' : 'barrel'), kind === 'chest' ? 3.2 : 3.4); obj.position.y = -0.2;
  const col = kind === 'chest' ? 0xffd34d : 0x5dffb0;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.4, 60, 12, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
  beam.position.y = 30; g.add(obj, beam); g.position.set(x, 0, z); scene.add(g);
  pickups.push({ g, kind, obj, ph: rand(0, 6), col });
}

// ---------- UI ----------
const ammoEl = $('ammo'); for (let i = 0; i < MAXAMMO; i++) ammoEl.append(document.createElement('b'));
function updateAmmo() {
  [...ammoEl.children].forEach((b, i) => b.classList.toggle('gone', i >= ammo));
  ammoEl.classList.toggle('low', ammo <= 3); $('reload').classList.toggle('pulse', ammo <= 3);
}
function updateSpecial() {
  const e = $('special'); if (!special) { e.style.display = 'none'; return; }
  e.style.display = 'block'; e.style.setProperty('--c', special.color); e.textContent = `${special.name} ready`;
  e.style.animation = 'none'; void e.offsetWidth; e.style.animation = '';
}
const bindBtn = (id, fn) => { const b = $(id); b.addEventListener('pointerdown', e => { e.preventDefault(); fn(); }); b.addEventListener('contextmenu', e => e.preventDefault()); };
bindBtn('fireL', () => fireSide(1)); bindBtn('fireR', () => fireSide(-1)); bindBtn('reload', () => reload());
addEventListener('keydown', e => { if (e.code === 'KeyR' && !e.repeat) reload(); });
const mm = $('minimap'), mg = mm.getContext('2d'), arrow = $('arrow');
function drawMinimap() {
  const S = 340, sc = S / 2 / (ARENA + 15), cx = S / 2, X = x => cx + x * sc, Y = z => cx - z * sc;
  mg.clearRect(0, 0, S, S);
  mg.fillStyle = 'rgba(80,190,200,.18)'; mg.beginPath(); mg.arc(cx, cx, cx - 4, 0, 7); mg.fill();
  mg.fillStyle = '#5bbf6a'; for (const i of ISLANDS) { mg.beginPath(); mg.arc(X(i.x), Y(i.z), i.r * sc, 0, 7); mg.fill(); }
  for (const p of pickups) { mg.fillStyle = p.kind === 'chest' ? '#ffd34d' : '#5dffb0'; mg.fillRect(X(p.g.position.x) - 5, Y(p.g.position.z) - 5, 10, 10); }
  for (const e of enemies) if (!e.sinking) { mg.fillStyle = e.def.ghost ? '#8ffff0' : '#ff5d5d'; mg.beginPath(); mg.arc(X(e.pos.x), Y(e.pos.z), e.def.boss ? 12 : 7, 0, 7); mg.fill(); }
  mg.save(); mg.translate(X(player.pos.x), Y(player.pos.z)); mg.rotate(player.heading); mg.fillStyle = '#fff'; mg.strokeStyle = '#000'; mg.lineWidth = 3;
  mg.beginPath(); mg.moveTo(0, -13); mg.lineTo(8, 9); mg.lineTo(-8, 9); mg.closePath(); mg.stroke(); mg.fill(); mg.restore();
}

// ---------- Waves ----------
function startWave(i) {
  waveIdx = i; waveClearT = -1; bossSummoned = false;
  const boss = i === WAVES.length - 1;
  moodTarget = boss ? 1 : 0;
  toast(boss ? 'FINAL WAVE' : `WAVE ${i + 1}`, { size: 'huge', ms: 1400, color: boss ? '#9ffff0' : '#ffe0a0' }); sfx('power');
  WAVES[i].forEach((id, k) => after(1.5 + k * 1.2, () => spawnEnemy(id)));
  spawning += WAVES[i].length; // guards wave-clear check until the timers fire (decremented below)
  WAVES[i].forEach((_, k) => after(1.5 + k * 1.2 + 0.001, () => { spawning--; }));
  after(2, () => { spawnPickup('chest'); spawnPickup('barrel'); });
}
function finish(win) {
  if (state === 'over') return; state = 'over';
  showResults({
    title: win ? 'The seas are yours!' : 'Ship lost!', score: gold, stats: quiz.stats, win,
    lines: [`Gold: ${gold}`, `Ships sunk: ${sunk}`, `Cannon accuracy: ${shots ? Math.round(hits / shots * 100) : 0}%`, win ? 'You sank the Dread Ghost!' : `Reached wave ${waveIdx + 1} of ${WAVES.length}`],
  });
}

// ---------- Main loop ----------
const camV = new THREE.Vector3(), lookV = new THREE.Vector3(), offV = new THREE.Vector3();
let camH = 0, intro = true, mapT = 0;
world.onUpdate((dt, t) => {
  waterMat.uniforms.uTime.value = t;
  water.position.set(Math.round(camera.position.x / WSTEP) * WSTEP, 0, Math.round(camera.position.z / WSTEP) * WSTEP);
  if (Math.abs(mood - moodTarget) > 0.001) { mood = damp(mood, moodTarget, 0.5, dt); applyMood(); }
  flashI = Math.max(0, flashI - dt * 320); flashLight.intensity = flashI;
  for (let i = timers.length - 1; i >= 0; i--) { timers[i].s -= dt; if (timers[i].s <= 0) { const f = timers[i].f; timers.splice(i, 1); f(); } }
  for (let i = pending.length - 1; i >= 0; i--) { pending[i].t -= dt; if (pending[i].t <= 0) { const f = pending[i].f; pending.splice(i, 1); f(); } }
  // effect pools
  for (const o of smokes) if (o.life > 0) { o.life -= dt; const k = 1 - o.life / o.max; o.s.position.addScaledVector(o.v, dt); o.v.multiplyScalar(1 - dt * 0.8); o.s.scale.setScalar(o.size * (1 + k * o.grow)); o.s.material.opacity = o.op * (1 - k) * Math.min(1, k * 8); if (o.life <= 0) o.s.visible = false; }
  for (const d of debris) if (d.life > 0) {
    d.life -= dt; const p = d.m.position, wh = waveH(p.x, p.z, t);
    if (p.y > wh + 0.1) { d.v.y -= 14 * dt; p.addScaledVector(d.v, dt); d.m.rotation.x += d.spin.x * dt; d.m.rotation.z += d.spin.z * dt; } else { p.y = wh + 0.05; d.m.rotation.x = damp(d.m.rotation.x, 0, 3, dt); d.m.rotation.z = damp(d.m.rotation.z, 0, 3, dt); }
    if (d.life < 0.8) d.m.scale.multiplyScalar(0.94); if (d.life <= 0) d.m.visible = false;
  }
  for (const r of rings) if (r.life > 0) { r.life -= dt; const k = 1 - r.life / 0.9; r.m.scale.setScalar(r.size * (0.3 + k)); r.m.material.opacity = 0.6 * (1 - k); if (r.life <= 0) r.m.visible = false; }
  for (const g of gulls) {
    g.a += g.s * dt; const x = g.cx + Math.cos(g.a) * g.r, z = g.cz + Math.sin(g.a) * g.r;
    g.g.position.set(x, g.y + Math.sin(t * 0.7 + g.ph) * 2, z); g.g.rotation.y = -g.a + (g.s > 0 ? Math.PI : 0); g.g.rotation.z = (g.s > 0 ? 0.25 : -0.25);
    const f = Math.sin(t * 7 + g.ph) * 0.55; g.wl.rotation.z = f; g.wr.rotation.z = -f;
  }
  if (state !== 'play' && state !== 'dying' && state !== 'over') { if (player) placeShip(player, t, dt); return; }
  // timers for ships, balls, etc.
  cdL = Math.max(0, cdL - dt); cdR = Math.max(0, cdR - dt); invuln -= dt;
  $('fireL').style.setProperty('--cd', cdL / CD); $('fireR').style.setProperty('--cd', cdR / CD);
  if (state === 'play') {
    if (input.pressed('KeyQ')) fireSide(1);
    if (input.pressed('KeyE')) fireSide(-1);
    if (input.pressed('Space')) { const L = !!targetFor(1) && cdL <= 0, R = !!targetFor(-1) && cdR <= 0; fireSide(L || !R && cdL <= 0 ? 1 : -1); } // fires the side that has a ship to hit
    if (input.pressed('KeyR')) { /* handled by keydown listener */ }
    $('fireL').classList.toggle('glow', !!targetFor(1) && cdL <= 0); $('fireR').classList.toggle('glow', !!targetFor(-1) && cdR <= 0);
    if (ammo <= 0 && !special && !asking && pending.length === 0) { autoT += dt; if (autoT > 1.2) { autoT = 0; toast('Out of cannonballs!', { size: 'small', color: '#ffb3b3' }); reload(); } } else autoT = 0;
  }
  updatePlayer(dt, t);
  for (const e of enemies) updateEnemy(e, dt, t);
  for (let i = enemies.length - 1; i >= 0; i--) if (enemies[i].dead) enemies.splice(i, 1);
  updateBalls(dt, t);
  // collisions between ships (push apart)
  const all = [player, ...enemies.filter(e => !e.sinking)];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const A = all[i], B = all[j], dx = A.pos.x - B.pos.x, dz = A.pos.z - B.pos.z, d = Math.hypot(dx, dz), min = (A.len + B.len) * 0.3;
    if (d < min && d > 0.01) { const k = (min - d) / d * 0.5; A.pos.x += dx * k; A.pos.z += dz * k; B.pos.x -= dx * k; B.pos.z -= dz * k; if (A === player && player.bumpCd <= 0 && state === 'play') { shake(0.4); sfx('land'); player.bumpCd = 0.8; } }
  }
  // coins
  for (let i = coins.length - 1; i >= 0; i--) {
    const c = coins[i], p = c.m.position; c.life -= dt; c.m.rotation.y += dt * 5;
    if (!c.landed) { c.v.y -= 22 * dt; p.addScaledVector(c.v, dt); const wh = waveH(p.x, p.z, t) + 0.7; if (p.y < wh) { p.y = wh; c.landed = true; } }
    else p.y = waveH(p.x, p.z, t) + 0.7 + Math.sin(t * 3 + c.ph) * 0.15;
    const d = p.distanceTo(player.root.position);
    if (c.landed && d < 30 && state === 'play') { const k = clamp(1 - d / 30, 0, 1) * 30 * dt + 6 * dt; p.x += (player.pos.x - p.x) / d * k * 1.5; p.z += (player.pos.z - p.z) / d * k * 1.5; }
    if (d < 5.5 && state === 'play') { gold += Math.round(c.val); sfx('coin'); fx.burst(p, { color: 0xffd34d, count: 8, speed: 4, size: 0.4, life: 0.4 }); scene.remove(c.m); coins.splice(i, 1); }
    else if (c.life <= 0) { scene.remove(c.m); coins.splice(i, 1); }
  }
  // pickups
  for (let i = pickups.length - 1; i >= 0; i--) {
    const pk = pickups[i], p = pk.g.position; p.y = waveH(p.x, p.z, t) * 0.9 + 0.6; pk.obj.rotation.y = t * 0.8 + pk.ph; pk.obj.rotation.z = Math.sin(t * 1.5 + pk.ph) * 0.15;
    if (Math.random() < dt * 4) fx.burst(p.clone().setY(p.y + 2), { color: pk.col, count: 2, speed: 2, size: 0.5, life: 0.9, gravity: -2 });
    if (state === 'play' && !asking && p.distanceTo(player.root.position) < 9) { pickups.splice(i, 1); scene.remove(pk.g); openPickup(pk); }
  }
  // wave flow
  if (state === 'play' && waveIdx >= 0 && spawning === 0 && enemies.every(e => e.sinking)) {
    if (waveClearT < 0 && waveIdx < WAVES.length - 1) { waveClearT = 4; toast('WAVE CLEAR!', { size: 'big', color: '#7dffb0' }); sfx('win'); hull = Math.min(MAXHULL, hull + 2); }
  }
  if (waveClearT > 0) { waveClearT -= dt; if (waveClearT <= 0) { waveClearT = -1; startWave(waveIdx + 1); } }
  // HUD
  hud('wave', `Wave ${Math.max(1, waveIdx + 1)} / ${WAVES.length}`);
  hud('gold', `Gold ${gold}`); hud('sunk', `Sunk ${sunk}`);
  hud('hull', `Hull <span class="bar"><i style="width:${Math.round(hull / MAXHULL * 100)}%"></i></span>`);
  // camera
  camH += angdiff(player.heading, camH) * (1 - Math.exp(-2.4 * dt));
  const sway = Math.sin(t * 0.6) * 0.6, back = 21 + Math.abs(player.speed) * 0.12;
  offV.set(-Math.sin(camH) * back + Math.cos(camH) * sway, 9.5 + Math.sin(t * 0.8) * 0.4 + (player.sinking ? 3 : 0), -Math.cos(camH) * back - Math.sin(camH) * sway);
  lookV.copy(player.pos).addScaledVector(camV.set(Math.sin(camH), 0, Math.cos(camH)), 10).setY(3 + player.root.position.y * 0.5);
  follow(camera, player.pos, offV, lookV, dt, 4.5);
  camera.position.y = Math.max(camera.position.y, waveH(camera.position.x, camera.position.z, t) + 3.5);
  camera.rotateZ(-player.roll * 0.25 - player.turn * 0.03);
  shakeUpdate(camera, dt);
  camera.fov = damp(camera.fov, 60 + player.speed * 0.5, 3, dt); camera.updateProjectionMatrix();
  world.followShadow(player.pos); world.sun.position.copy(player.pos).addScaledVector(SUNLIGHT, 90);
  // off-screen enemy arrow
  let near = null, nd = 1e9; for (const e of enemies) if (!e.sinking) { const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z); if (d < nd) { nd = d; near = e; } }
  if (near && state === 'play') {
    const rel = angdiff(Math.atan2(near.pos.x - player.pos.x, near.pos.z - player.pos.z), camH);
    if (Math.abs(rel) > 0.6 || nd > 110) { arrow.style.display = 'block'; const R = Math.min(innerWidth, innerHeight) * 0.36; arrow.style.transform = `translate(${-Math.sin(rel) * R}px, ${-Math.cos(rel) * R * 0.8}px) rotate(${-rel * 57.3}deg)`; } else arrow.style.display = 'none';
  } else arrow.style.display = 'none';
  mapT -= dt; if (mapT <= 0) { mapT = 0.06; drawMinimap(); }
});

// ---------- Boot ----------
async function boot() {
  const SHIPS = [['ship-pirate-large', 'Galleon'], ['ship-pirate-medium', 'Frigate'], ['ship-pirate-small', 'Brig'], ['ship-ghost', 'Ghost'], ['ship-large', 'Merchant'], ['ship-medium', 'Trader'], ['ship-small', 'Sloop']];
  let shipId = ride('pirate', 'ship', SHIPS.map(s => s[0]));
  player = await makeShip({ kit: 'pirate-kit', model: shipId, len: 13 }, false);
  Object.assign(player, { bumpCd: 0, wakeT: 0, edge: false });
  player.pos.set(0, 0, 0); placeShip(player, 0, 1);
  window.DBG = { TYPES, get WAVES() { return WAVES; }, get MAXHULL() { return MAXHULL; }, get ammo() { return ammo; }, enemyFire, player, enemies, balls, pickups, ISLANDS, world, waveH, fireSide, reload, startWave, spawnEnemy, get state() { return state; }, set hull(v) { hull = v; }, get hull() { return hull; }, set ammo(v) { ammo = v; updateAmmo(); }, get gold() { return gold; }, skipWave() { enemies.forEach(sink); } };
  await buildScenery();
  updateAmmo();
  document.querySelector('.rg-loading').remove();
  world.start();
  const picked = await showIntro({
    pickers: [{ game: 'pirate', slot: 'ship', label: 'Choose your ship (looks only)', options: SHIPS.map(([id, name]) => ({ id, name, img: () => thumb('pirate-kit', id, { yaw: 2.2, pitch: 0.35, dist: 1.7 }) })) }],
    title: 'Cannon Cove', tagline: 'Sink the pirate fleet. Answer to reload!', music: 'battle', color: '#ff9f5d',
    howto: ['Sail your galleon and fire <b>broadsides</b> at enemy ships', 'When you run low, <b>RELOAD</b>: answer right for full ammo + a <b>special shot</b> (chain, fire, triple)', 'Sail into <b>chests</b> and <b>barrels</b> for gold and repairs', 'Survive 5 waves, then sink the <b>Ghost Ship</b>'],
    levels: { easy: 'Stronger hull, weaker enemies and more time between shots.', medium: 'The classic battle.', hard: 'Tougher fleets. Phantoms fade when far away: find them on the map.' },
    controls: ['<b>W S / ↑ ↓</b> sail · <b>A D / ← →</b> steer', '<b>Space</b> fire at the nearest ship · <b>Q / E</b> fire left / right', '<b>R</b> reload (question) · <b>1-4</b> answer', 'Or click the on-screen buttons'],
  });
  if (picked.ship !== shipId) {
    // Same stats, new hull: swap the model inside the tilt group, sized and sunk like makeShip does.
    const h = fit(await model('pirate-kit', picked.ship), 13, 'z'); h.position.y = -0.9;
    player.tilt.remove(player.hullMesh); player.tilt.add(h); player.hullMesh = h; shipId = picked.ship;
  }
  setDifficulty();
  intro = false; state = 'play'; camH = player.heading;
  hull = MAXHULL; startWave(0);
}
// intro camera orbit
world.onUpdate((dt, t) => { if (!intro) return; camera.position.set(Math.cos(t * 0.2) * 38, 16 + Math.sin(t * 0.3) * 3, Math.sin(t * 0.2) * 38); camera.lookAt(0, 4, 0); });
boot();
