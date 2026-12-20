// Star Blaster: on-rails 3D space shooter. Shoot the right answer asteroid in each ANSWER WAVE to earn power-ups.
// World model: the ship sits at z=0 and the universe scrolls toward the camera (+z). Everything "ahead" has z < 0.
import { THREE, pointScale, createWorld, model, fit, thumb, createInput, textPlane, damp, clamp, rand, pick, shake, shakeUpdate } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, ride } from '../../shared/quiz.js';
import { sfx, music } from '../../shared/audio.js';

const world = createWorld({ sky: [0x050719, 0x1b1556], fog: false, shadows: false, ao: false, bloom: { strength: 0.85, radius: 0.7, threshold: 0.9 }, exposure: 0.85, envIntensity: 0.35, fov: 64, far: 2800 });
const { scene, camera } = world;
const LOW = world.low;
const input = createInput({ buttons: [{ label: 'BOMB', code: 'Space' }] });
const quiz = createQuiz(world);
const $ = id => document.getElementById(id);

// ---------- Themes (one per sector) ----------
const THEMES = [
  { name: 'Nebula Gate', sky: [0x050719, 0x1b1556], hemi: [0x8aa4ff, 0x2a1a55, 1.0], sun: [0xbfd2ff, 2.2], neb: [0x6a4cff, 0xff4fa0, 0x2fb7ff],
    planets: [[0x2f7bff, 0x7be0ff, 0x9fd8ff, true], [0xff8a5c, 0xffd27a, 0xffb27a, false]], lm: ['hangar_largeA', 'satelliteDish_large', 'hangar_roundGlass', 'gate_complex', 'corridorRow'] },
  { name: 'Crystal Belt', sky: [0x0b0412, 0x45142a], hemi: [0xff9a7a, 0x3a1030, 1.1], sun: [0xffc79a, 2.4], neb: [0xff7a3d, 0xc23cff, 0xff3d6e],
    planets: [[0xb5452a, 0xffa04d, 0xff8a4d, true], [0x7a2fa8, 0xe06bff, 0xd78aff, false]], lm: ['rock_crystalsLargeA', 'rock_crystalsLargeB', 'satelliteDish_detailed', 'hangar_smallB', 'rocket_sidesA'] },
  { name: 'Drydock Zero', sky: [0x020a14, 0x0b4050], hemi: [0x8affe8, 0x0a2a3a, 1.0], sun: [0xcffcff, 2.3], neb: [0x2cf0c8, 0x3d7bff, 0x9d6bff],
    planets: [[0x2fe0c0, 0xeaffff, 0x8affee, true], [0x3a58d8, 0xa0b8ff, 0x8aa0ff, false]], lm: ['structure_detailed', 'hangar_largeB', 'gate_simple', 'machine_generatorLarge', 'corridorRow'] },
];
const WAVES = [5, 5, 4];      // answer waves per sector (+1 during the boss = 15 questions)
const LM_SIZE = { hangar_largeA: 80, hangar_largeB: 80, satelliteDish_large: 60, hangar_roundGlass: 60, gate_complex: 70, gate_simple: 60, rock_crystalsLargeA: 60, rock_crystalsLargeB: 55, satelliteDish_detailed: 50, hangar_smallB: 45, rocket_sidesA: 60, structure_detailed: 90, machine_generatorLarge: 50 };

// ---------- Helpers ----------
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const glow = (color, scale, opacity = 1, boost = 1.6) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(color).multiplyScalar(boost), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity, fog: false }));
  s.scale.setScalar(scale); return s;
};
const M = async (kit, name, size, axis = 'max') => fit(await model(kit, name), size, axis);
const sndAt = {};
const snd = (n, gap = 0.08) => { const t = performance.now(); if (t - (sndAt[n] ?? 0) > gap * 1000) { sndAt[n] = t; sfx(n); } };
const css = n => '#' + n.toString(16).padStart(6, '0');
const rv = () => { const u = Math.random() * 6.283, v = Math.acos(2 * Math.random() - 1); return [Math.sin(v) * Math.cos(u), Math.sin(v) * Math.sin(u), Math.cos(v)]; };

// ---------- Backdrop: far stars, speed streaks, nebulae, planets ----------
const farStars = (() => {
  const n = LOW ? 700 : 1600, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const [x, y, z] = rv(); pos.set([x * 900, y * 900, z * 900], i * 3);
    c.setHSL(rand(0.5, 0.75), 0.5, rand(0.6, 1)); col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false, transparent: true, opacity: 0.9 }));
  p.frustumCulled = false; scene.add(p); return p;
})();

const NS = LOW ? 90 : 220, sPos = new Float32Array(NS * 6), sCol = new Float32Array(NS * 6), sData = [];
const streaks = (() => {
  for (let i = 0; i < NS; i++) {
    const d = { x: 0, y: 0, z: 0, sp: rand(0.6, 1.5) }; sData.push(d); resetStreak(d, true);
    const b = rand(0.5, 1.4); sCol.set([b * 0.8, b, b * 1.3, 0, 0, 0], i * 6);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(sPos, 3)); g.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  l.frustumCulled = false; scene.add(l); return l;
})();
function resetStreak(d, anywhere) {
  d.x = rand(-80, 80); d.y = rand(-50, 50);
  if (Math.abs(d.x) < 7 && Math.abs(d.y) < 5) d.x += 12 * (d.x < 0 ? -1 : 1);
  d.z = anywhere ? rand(-420, 20) : rand(-430, -380);
}

const nebTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  for (let i = 0; i < 14; i++) {
    const x = rand(60, 196), y = rand(60, 196), r = rand(40, 100), gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  }
  // Round fade to zero before the texture edge: blobs ran past it and showed as hard-edged squares.
  const m = g.createRadialGradient(128, 128, 0, 128, 128, 128); m.addColorStop(0.55, '#fff'); m.addColorStop(1, 'rgba(255,255,255,0)');
  g.globalCompositeOperation = 'destination-in'; g.fillStyle = m; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const nebulae = [];
for (let i = 0; i < (LOW ? 6 : 12); i++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: nebTex, color: THEMES[0].neb[i % 3], blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: rand(0.35, 0.6), fog: false }));
  s.scale.setScalar(rand(350, 700)); s.material.rotation = rand(0, 6.28);
  s.position.set(rand(-700, 700), rand(-300, 300), rand(-1300, -600)); s.userData.i = i % 3; scene.add(s); nebulae.push(s);
}

function planetMat(c1, c2, atmo) {
  return new THREE.ShaderMaterial({
    fog: false,
    uniforms: { c1: { value: new THREE.Color(c1) }, c2: { value: new THREE.Color(c2) }, atmo: { value: new THREE.Color(atmo) }, ldir: { value: new THREE.Vector3(0.5, 0.35, 0.8).normalize() } },
    vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
    fragmentShader: `uniform vec3 c1; uniform vec3 c2; uniform vec3 atmo; uniform vec3 ldir; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){
        float b = sin(vUv.y*18. + sin(vUv.x*12.+vUv.y*7.)*1.6)*.5+.5;
        b = mix(b, sin(vUv.y*47. + vUv.x*9.)*.5+.5, .3);
        vec3 base = mix(c1, c2, b);
        vec3 L = normalize((viewMatrix*vec4(ldir,0.)).xyz);
        float d = max(dot(normalize(vN), L), 0.);
        float rim = pow(1.-max(dot(normalize(vN), vV), 0.), 3.);
        gl_FragColor = vec4(base*(.1+d*1.15) + atmo*rim*(.25+d*.9), 1.);
      }`,
  });
}
const planets = [];
function spawnPlanets(theme, z0) {
  theme.planets.forEach(([c1, c2, atmo, ring], i) => {
    const r = rand(130, 250), g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.SphereGeometry(r, 48, 32), planetMat(c1, c2, atmo)));
    g.add(Object.assign(glow(atmo, r * 3.2, 0.22, 1), { renderOrder: -1 }));
    if (ring) {
      const rg = new THREE.Mesh(new THREE.RingGeometry(r * 1.35, r * 2.2, 80), new THREE.MeshBasicMaterial({ color: new THREE.Color(c2).multiplyScalar(0.8), side: THREE.DoubleSide, transparent: true, opacity: 0.45, depthWrite: false, fog: false }));
      rg.rotation.x = Math.PI / 2 - 0.35; rg.rotation.y = 0.3; g.add(rg);
    }
    const side = (i + planets.length) % 2 ? 1 : -1;
    g.position.set(side * rand(300, 560), rand(-90, 220), z0 - i * rand(250, 450));
    scene.add(g); planets.push(g);
  });
}

// ---------- Particles (move with the scrolling world) ----------
const sparks = (() => {
  const max = LOW ? 600 : 2200, pos = new Float32Array(max * 3), col = new Float32Array(max * 3), vel = new Float32Array(max * 3), life = new Float32Array(max), size = new Float32Array(max);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true, uniforms: { uPx: pointScale },
    vertexShader: 'attribute float size; uniform float uPx; varying vec3 vC; void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = size*300.*uPx/-mv.z; gl_Position = projectionMatrix*mv; }',
    fragmentShader: 'varying vec3 vC; void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard; gl_FragColor = vec4(vC*2., 1.-d*2.); }',
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; scene.add(pts);
  let n = 0; const c = new THREE.Color();
  return {
    spawn(x, y, z, vx, vy, vz, lf, sz, color) {
      const j = n = (n + 1) % max; c.set(color);
      pos[j * 3] = x; pos[j * 3 + 1] = y; pos[j * 3 + 2] = z; vel[j * 3] = vx; vel[j * 3 + 1] = vy; vel[j * 3 + 2] = vz;
      col[j * 3] = c.r; col[j * 3 + 1] = c.g; col[j * 3 + 2] = c.b; life[j] = lf; size[j] = sz;
    },
    update(dt, drift) {
      for (let j = 0; j < max; j++) {
        if (life[j] <= 0) { size[j] = 0; continue; }
        life[j] -= dt; pos[j * 3] += vel[j * 3] * dt; pos[j * 3 + 1] += vel[j * 3 + 1] * dt; pos[j * 3 + 2] += (vel[j * 3 + 2] + drift) * dt;
        size[j] *= 1 - dt * 1.6;
      }
      g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = g.attributes.size.needsUpdate = true;
    },
  };
})();
const flashes = [];
for (let i = 0; i < 14; i++) { const s = glow(0xffffff, 1, 0, 2.2); s.visible = false; scene.add(s); flashes.push({ s, life: 0, max: 1, size: 1 }); }
function flash(x, y, z, size, color) {
  const f = flashes.find(f => f.life <= 0) ?? flashes[0];
  f.s.position.set(x, y, z); f.s.material.color.set(color).multiplyScalar(2.2); f.life = f.max = 0.45; f.size = size; f.s.visible = true;
}
function boom(x, y, z, { color = 0xff9a3d, n = 40, sp = 12, size = 0.7, fl = 7 } = {}) {
  if (LOW) n = Math.ceil(n / 2);
  for (let i = 0; i < n; i++) {
    const [dx, dy, dz] = rv(), s = sp * rand(0.25, 1), r = Math.random();
    sparks.spawn(x, y, z, dx * s, dy * s, dz * s, rand(0.4, 1.0), size * rand(0.6, 1.3), r < 0.5 ? color : r < 0.75 ? 0xffffff : 0xff5020);
  }
  flash(x, y, z, fl, color);
}

// ---------- Lighting per theme ----------
let theme = 0;
const themeTarget = { sun: new THREE.Color(), hemiS: new THREE.Color(), hemiG: new THREE.Color() };
function setTheme(i, instant) {
  theme = i; const T = THEMES[i];
  world.setSky(T.sky[0], T.sky[1]);
  themeTarget.hemiS.set(T.hemi[0]); themeTarget.hemiG.set(T.hemi[1]); themeTarget.sun.set(T.sun[0]);
  world.hemi.intensity = T.hemi[2] * 0.75; world.sun.intensity = T.sun[1] * 0.7; // toned down: the pale ship washed out
  if (instant) { world.hemi.color.copy(themeTarget.hemiS); world.hemi.groundColor.copy(themeTarget.hemiG); world.sun.color.copy(themeTarget.sun); }
}
world.sun.position.set(-25, 35, 40);
setTheme(0, true);
spawnPlanets(THEMES[0], -850);

// ---------- Player ship ----------
const P = { x: 0, y: 0, vx: 0, vy: 0, hull: 100, shield: 0, inv: 0, fireT: 0, side: 1, spread: 0, rapid: 0, bombs: 0, score: 0, combo: 0, comboT: 0, deaths: 0, kills: 0, alive: true, shots: 0 };
const ship = new THREE.Group(); scene.add(ship);
// Player picks the hull on the start screen (looks only, same stats).
const SHIPS = [['craft_speederA', 'Dart'], ['craft_speederB', 'Comet'], ['craft_speederC', 'Nova'], ['craft_speederD', 'Viper'], ['craft_racer', 'Racer'], ['craft_miner', 'Miner'], ['craft_cargoA', 'Hauler'], ['craft_cargoB', 'Freighter']];
let body = null, shipId = null;
async function setShip(id) {
  const b = await M('space-kit', id, 3.8, 'max'); // by longest side: width-fit blew narrow hulls up
  // Hull a shade darker so it reads against bright nebulae and its own engine glow.
  b.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.multiplyScalar(0.5); o.material.envMapIntensity = 0.4; } });
  if (body) ship.remove(body);
  body = b; shipId = id; ship.add(body);
}
await setShip(ride('space', 'ship', SHIPS.map(s => s[0])));
// Engine glows dim (0.55): they sit between camera and hull and washed the ship out.
const engines = [-0.9, 0.9].map(x => { const e = glow(0x66e0ff, 1, 0.55, 2); e.position.set(x, 0.35, 1.9); ship.add(e); return e; });
const bubble = new THREE.Mesh(new THREE.SphereGeometry(2.7, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5cc8ff).multiplyScalar(1.6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
bubble.position.set(0, 0.4, 0.2); ship.add(bubble);
let bubbleFlash = 0;

// ---------- Bolts ----------
const boltGeo = new THREE.CylinderGeometry(0.09, 0.09, 2.6, 6); boltGeo.rotateX(Math.PI / 2);
const boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5cf0ff).multiplyScalar(3.2), toneMapped: false, fog: false });
const pbolts = Array.from({ length: 60 }, () => { const m = new THREE.Mesh(boltGeo, boltMat); m.visible = false; scene.add(m); return { m, alive: false, vx: 0 }; });
const ebMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5a2a).multiplyScalar(3), toneMapped: false, fog: false });
const ebGeo = new THREE.SphereGeometry(0.5, 12, 8);
const ebolts = Array.from({ length: 70 }, () => {
  const g = new THREE.Group(); g.add(new THREE.Mesh(ebGeo, ebMat)); g.add(glow(0xff4a1a, 3.2, 0.9, 1.8)); g.visible = false; scene.add(g);
  return { g, v: new THREE.Vector3(), alive: false };
});
function pshoot(x, vx) {
  const b = pbolts.find(b => !b.alive); if (!b) return;
  b.alive = true; b.vx = vx; b.m.visible = true; b.m.position.set(x, P.y - 0.05, -1.8); b.m.rotation.y = -vx * 0.006;
}
function eshot(x, y, z, tx, ty, tz, speed, size = 1) {
  const b = ebolts.find(b => !b.alive); if (!b) return;
  const dx = tx - x, dy = ty - y, dz = tz - z, l = Math.hypot(dx, dy, dz) || 1;
  b.alive = true; b.g.visible = true; b.g.position.set(x, y, z); b.v.set(dx / l * speed, dy / l * speed, dz / l * speed); b.g.scale.setScalar(size);
}
const ebSpeed = () => 30 + diff * 14;

// ---------- Enemies ----------
const KINDS = {
  drone: { m: 'craft_speederB', size: 3.4, hp: 1, r: 1.7, score: 100, vz: 24, fire: 0, n: 12 },
  fighter: { m: 'craft_speederD', size: 3.8, hp: 2, r: 1.9, score: 200, vz: 21, fire: 2.8, n: 8 },
  racer: { m: 'craft_racer', size: 3.2, hp: 1, r: 1.5, score: 150, vz: 52, fire: 0, n: 6 },
  gunship: { m: 'craft_miner', size: 7, hp: 7, r: 3.4, score: 500, vz: 15, fire: 1.9, fan: true, n: 3 },
  cargo: { m: 'craft_cargoA', size: 5.5, hp: 4, r: 2.6, score: 300, vz: 17, fire: 0, drop: true, n: 2 },
};
const enemies = [];
for (const [name, k] of Object.entries(KINDS)) {
  for (let i = 0; i < k.n; i++) {
    const g = new THREE.Group(), mdl = await M('space-kit', k.m, k.size, 'x'); mdl.rotation.y = Math.PI; g.add(mdl);
    const eg = glow(name === 'cargo' ? 0xffd34d : 0xff4a3a, k.size * 0.55, 0.8, 1.8); eg.position.set(0, 0.3, -k.size * 0.4); g.add(eg);
    g.visible = false; scene.add(g);
    enemies.push({ name, k, g, mdl, alive: false, hp: 0, r: k.r, t: 0, bx: 0, by: 0, amp: 0, freq: 1, ph: 0, fireT: 0, pat: 'line', pulse: 0, lastX: 0 });
  }
}
// Far objects start as a speck and scale up over GROW units of travel, so nothing pops into view at full size.
const GROW = 110;
const born = (g, base = 1) => { g.userData.born = g.position.z; g.userData.base = base; g.scale.setScalar(0.001); };
function growIn(list) {
  for (const o of list) {
    const g = o.g; if (!g.visible || g.userData.born == null) continue;
    const k = clamp((g.position.z - g.userData.born) / GROW, 0, 1);
    g.scale.setScalar(g.userData.base * Math.max(k * k * (3 - 2 * k), 0.001));
  }
}
function spawnEnemy(name, x, y, z, o = {}) {
  const e = enemies.find(e => e.name === name && !e.alive); if (!e) return null;
  Object.assign(e, { alive: true, hp: e.k.hp, t: 0, bx: x, by: y, amp: 0, freq: 1, ph: 0, pat: 'line', pulse: 0, fireT: rand(1, 2.5), lastX: x }, o);
  e.g.position.set(x, y, z); e.g.visible = true; born(e.g); return e;
}
function formation(name, pat, n) {
  const mid = (n - 1) / 2, bx = rand(-9, 9), by = rand(-5, 5), z0 = -175, f = 1 + diff * 0.4;
  for (let i = 0; i < n; i++) {
    if (pat === 'line') spawnEnemy(name, bx + (i - mid) * 6.5, by, z0, { amp: rand(2, 4), freq: 1.1 * f, ph: i * 0.55, pat });
    else if (pat === 'v') spawnEnemy(name, bx + (i - mid) * 5.5, by + (i - mid) * 0.0, z0 - Math.abs(i - mid) * 7, { amp: 2, freq: 0.9 * f, ph: 0, pat });
    else if (pat === 'snake') spawnEnemy(name, 0, by, z0 - i * 9, { amp: 11, freq: 1.0 * f, ph: -i * 0.55 + bx, pat });
    else if (pat === 'dive') spawnEnemy(name, rand(-15, 15), rand(-7, 7), z0 - i * 14, { pat });
  }
}
// answer-wave rocks and asteroid hazards
const rocks = [];
{
  const names = ['meteor', 'meteor_detailed', 'meteor_half', 'rock_largeA', 'rock_crystals'];
  for (let i = 0; i < 16; i++) {
    const m = await M('space-kit', names[i % names.length], rand(4, 8)), g = new THREE.Group(); g.add(m); g.visible = false; scene.add(g);
    rocks.push({ g, alive: false, hp: 0, r: 2.6, spin: [rand(-1, 1), rand(-1, 1)] });
  }
}
function spawnRock() {
  const r = rocks.find(r => !r.alive); if (!r) return;
  const sc = rand(0.8, 1.35); r.alive = true; r.hp = 3; r.r = 2.6 * sc; r.g.visible = true;
  r.g.position.set(rand(-16, 16), rand(-8, 8), -230); born(r.g, sc);
}

// ---------- Scenery: asteroid shell + big landmarks for scale ----------
const scenery = [];
{
  const names = ['meteor', 'meteor_detailed', 'meteor_half', 'rock_largeB', 'rock_crystalsLargeA', 'rocks_smallA'];
  for (let i = 0; i < (LOW ? 14 : 34); i++) {
    const g = await M('space-kit', names[i % names.length], rand(4, 20)); scene.add(g);
    const o = { g, sp: [rand(-0.4, 0.4), rand(-0.4, 0.4)] }; resetScenery(o, true); scenery.push(o);
  }
}
function resetScenery(o, anywhere) {
  const side = Math.random() < 0.5 ? -1 : 1;
  o.g.position.set(side * rand(30, 130), rand(-70, 70), anywhere ? rand(-420, 20) : rand(-440, -400));
  o.g.rotation.set(rand(0, 6), rand(0, 6), rand(0, 6));
  if (!anywhere) born(o.g);
}
const landmarks = [];
{
  const make = async name => {
    if (name === 'corridorRow') {
      const row = new THREE.Group(), seg = ['corridor', 'corridor_window', 'corridor', 'corridor_detailed', 'corridor_window', 'corridor'];
      for (let i = 0; i < seg.length; i++) { const c = await M('space-kit', seg[i], 14); c.position.z = -i * 14 + 35; row.add(c); }
      return row;
    }
    return await M('space-kit', name, LM_SIZE[name] ?? 60);
  };
  for (let t = 0; t < THEMES.length; t++) for (const n of THEMES[t].lm) { const g = await make(n); g.visible = false; scene.add(g); landmarks.push({ g, theme: t, active: false, spin: rand(-0.04, 0.04) }); }
}
let lmT = 3;
function spawnLandmark() {
  const l = landmarks.filter(l => l.theme === theme && !l.active), o = pick(l.length ? l : landmarks.filter(l => l.theme === theme)); if (!o || o.active) return;
  o.active = true; o.g.visible = true;
  const side = Math.random() < 0.5 ? -1 : 1;
  o.g.position.set(side * rand(48, 85), rand(-35, 15), -520); o.g.rotation.set(rand(-0.3, 0.3), rand(0, 6.28), rand(-0.3, 0.3)); born(o.g);
}

// ---------- Pickups ----------
const pickups = Array.from({ length: 5 }, () => {
  const g = new THREE.Group(), core = new THREE.Mesh(new THREE.OctahedronGeometry(0.9), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
  g.add(core, glow(0xffffff, 4, 0.9)); g.visible = false; scene.add(g); return { g, core, alive: false, type: 'repair' };
});
function dropPickup(x, y, z, type) {
  const p = pickups.find(p => !p.alive); if (!p) return;
  p.alive = true; p.type = type; p.g.visible = true; p.g.position.set(x, y, z);
  const c = new THREE.Color(type === 'repair' ? 0x6bff8a : 0x5cc8ff).multiplyScalar(2.4); p.core.material.color.copy(c); p.g.children[1].material.color.copy(c);
}

// ---------- Answer targets ----------
const TC = [0x4dd2ff, 0xff5cc8, 0xffd34d, 0x6bff8a];
const targets = [];
for (let i = 0; i < 4; i++) {
  const g = new THREE.Group(), rock = await M('space-kit', 'meteor_detailed', 6.5);
  const shell = new THREE.Mesh(new THREE.SphereGeometry(4.8, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(TC[i]).multiplyScalar(1.4), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.12, 8, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(TC[i]).multiplyScalar(3), toneMapped: false, fog: false }));
  ring.rotation.x = Math.PI / 2.4;
  const halo = glow(TC[i], 17, 0.55, 1.4);
  g.add(rock, shell, ring, halo); g.visible = false; scene.add(g);
  targets.push({ g, rock, ring, shell, label: null, on: false, i, r: 4.9 });
}

// ---------- Boss ----------
const boss = { g: new THREE.Group(), hp: 0, max: 150, active: false, dying: false, t: 0, fireA: 2, fireB: 4, spawnT: 6, paused: false, waveDone: false, pulse: 0 };
{
  const hull = await M('space-kit', 'craft_cargoB', 38, 'z'); hull.rotation.y = Math.PI;
  hull.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.setRGB(1.25, 0.42, 0.5); } });
  boss.g.add(hull);
  for (const s of [-1, 1]) { const t = await M('space-kit', 'turret_double', 7); t.position.set(s * 9, 2.5, 3); t.rotation.y = Math.PI; boss.g.add(t); }
  boss.core = glow(0xff2a4a, 14, 0.9, 2.4); boss.core.position.set(0, 3, 14); boss.g.add(boss.core);
  for (const s of [-1, 1]) { const e = glow(0xff7a3a, 8, 0.8, 2); e.position.set(s * 6, 3, -17); boss.g.add(e); }
  boss.g.visible = false; scene.add(boss.g);
}

// ---------- Game state ----------
let state = 'intro', sector = 0, secT = 0, nextWave = 12, wavesDone = 0, endT = 0, spawnT = 3, diff = 0, trans = 0, transSwap = false;
let scroll = 40, scrollTarget = 40, fovKick = 0, wave = null, shotsFired = 0;
const mult = () => Math.min(8, 1 + Math.floor(P.combo / 4));
const addScore = n => { P.score += Math.round(n * mult()); };
const camOrbit = { on: true };

function hurt(dmg, silent) {
  if (P.inv > 0 || !P.alive || state === 'end') return;
  P.combo = 0; P.comboT = 0;
  if (P.shield > 0) { const a = Math.min(P.shield, dmg); P.shield -= a; dmg -= a; bubbleFlash = 1; }
  if (dmg > 0) P.hull -= dmg;
  shake(0.55); snd('hit', 0.1); $('vig').style.opacity = 0.9; setTimeout(() => { $('vig').style.opacity = 0; }, 120);
  for (let i = 0; i < 8; i++) { const [dx, dy, dz] = rv(); sparks.spawn(P.x, P.y, 0, dx * 6, dy * 6, dz * 6, 0.5, 0.4, 0xffb060); }
  if (P.hull <= 0) die();
}
function die() {
  P.alive = false; P.deaths++; boom(P.x, P.y, 0, { n: 70, sp: 16, fl: 12, size: 0.9 }); snd('boom', 0.2); shake(1.2); ship.visible = false;
  P.score = Math.round(P.score * 0.9); P.spread = P.rapid = 0;
  toast('SHIP DOWN! Respawning…', { size: 'big', color: '#ff8a9a', ms: 1800 });
  setTimeout(() => { P.alive = true; P.hull = 70; P.shield = 0; P.inv = 3.5; P.x = P.y = 0; ship.visible = true; }, 1800);
}

function killEnemy(e) {
  e.alive = false; e.g.visible = false; const p = e.g.position;
  boom(p.x, p.y, p.z, { n: e.name === 'gunship' ? 70 : 38, sp: e.name === 'gunship' ? 16 : 11, fl: e.r * 3.4 });
  snd('boom', 0.09); shake(e.r > 3 ? 0.5 : 0.18);
  P.kills++; P.combo++; P.comboT = 2.6; addScore(e.k.score);
  if (e.k.drop) dropPickup(p.x, p.y, p.z, Math.random() < 0.5 ? 'repair' : 'shield');
  else if (Math.random() < 0.05) dropPickup(p.x, p.y, p.z, Math.random() < 0.5 ? 'repair' : 'shield');
}
function hitEnemy(e, d, x, y, z) {
  e.hp -= d; e.pulse = 1; snd('hit', 0.06);
  for (let i = 0; i < 5; i++) { const [dx, dy] = rv(); sparks.spawn(x, y, z, dx * 7, dy * 7, 8, 0.3, 0.35, 0xffe9a0); }
  if (e.hp <= 0) killEnemy(e);
}
function killRock(r) {
  r.alive = false; r.g.visible = false; const p = r.g.position;
  boom(p.x, p.y, p.z, { color: 0xffb070, n: 30, sp: 9, fl: 9, size: 0.8 }); snd('boom', 0.1); shake(0.25); addScore(60); P.combo++; P.comboT = 2.6;
}

// ---------- Power-ups from correct answers ----------
const POWERS = ['spread', 'rapid', 'shield', 'bomb'];
let lastPower = '';
function givePower() {
  let p; do p = pick(POWERS); while (p === lastPower); lastPower = p;
  if (p === 'spread') { P.spread = 14; toast('SPREAD SHOT!', { color: '#7be0ff', ms: 1600 }); }
  if (p === 'rapid') { P.rapid = 14; toast('RAPID FIRE!', { color: '#ffd34d', ms: 1600 }); }
  if (p === 'shield') { P.shield = Math.min(100, P.shield + 60); toast('SHIELD UP!', { color: '#5cc8ff', ms: 1600 }); bubbleFlash = 1; }
  if (p === 'bomb') { P.bombs++; toast('SMART BOMB! (Space)', { color: '#ff9a4d', ms: 1800 }); }
  sfx('power');
}
function bomb() {
  P.bombs--; snd('boom', 0); sfx('boost'); shake(1.0); fovKick = 24;
  flash(P.x, P.y, -8, 60, 0xffa050);
  for (let i = 0; i < 90; i++) { const a = Math.random() * 6.283; sparks.spawn(P.x, P.y, -2, Math.cos(a) * 55, Math.sin(a) * 55, rand(-40, 0), 0.8, 1.2, i % 2 ? 0xffc070 : 0xffffff); }
  $('flash').style.transition = 'none'; $('flash').style.opacity = 0.7; requestAnimationFrame(() => { $('flash').style.transition = 'opacity .6s'; $('flash').style.opacity = 0; });
  for (const b of ebolts) if (b.alive) { b.alive = false; b.g.visible = false; sparks.spawn(b.g.position.x, b.g.position.y, b.g.position.z, 0, 0, 0, 0.4, 1.2, 0xff8a4a); }
  for (const e of enemies) if (e.alive && e.g.position.z > -170) hitEnemy(e, 12, e.g.position.x, e.g.position.y, e.g.position.z);
  for (const r of rocks) if (r.alive && !wave?.rocks?.includes(r)) killRock(r);
  if (boss.active && !boss.dying) damageBoss(18);
}

// ---------- Answer waves ----------
function startWave() {
  const q = quiz.next(), n = q.choices.length;
  wave = { q, resolved: false, t: 0 };
  const xs = { 2: [-9, 9], 3: [-14, 0, 14], 4: [-16.5, -5.5, 5.5, 16.5] }[n] ?? [-9, 9];
  targets.forEach((T, i) => {
    if (T.label) { T.g.remove(T.label); T.label.material.map.dispose(); T.label.material.dispose(); T.label = null; }
    if (i >= n) { T.on = false; T.g.visible = false; return; }
    T.on = true; T.g.visible = true; T.i = i; T.g.position.set(xs[i], rand(-3, 3), -165); born(T.g);
    T.label = textPlane(q.choices[i], 10.5, { w: 640, h: 320, font: 'bold 76px system-ui', bg: 'rgba(8,10,34,0.9)', border: css(TC[i]) });
    T.label.position.set(0, 6.4, 0); T.g.add(T.label);
  });
  quiz.prompt(q); toast('ANSWER WAVE!', { size: 'big', color: '#7be0ff', ms: 1300 }); sfx('power');
  scrollTarget = 22;
}
function endWave(delay) {
  setTimeout(() => { quiz.prompt(null); }, delay);
  setTimeout(() => { wave = null; for (const T of targets) { T.on = false; T.g.visible = false; } if (boss.active) boss.paused = false; }, delay + 400);
  scrollTarget = boss.active ? 30 : 40; nextWave = 12; wavesDone++;
}
function resolveTarget(T, how) {
  if (!wave || wave.resolved) return;
  wave.resolved = true;
  const ok = T.i === wave.q.answer, p = T.g.position;
  quiz.record(wave.q, ok);
  for (const o of targets) if (o.on) { const op = o.g.position; boom(op.x, op.y, op.z, { color: TC[o.i], n: o === T ? 70 : 28, sp: o === T ? 18 : 9, fl: o === T ? 22 : 10, size: 1.1 }); o.g.visible = false; }
  if (ok) {
    sfx('correct'); snd('boom', 0); shake(0.9); fovKick = 16; P.combo += 4; P.comboT = 3; addScore(1500);
    toast('CORRECT!', { size: 'huge', color: '#7dff9a', ms: 1300 }); givePower();
    if (boss.active) damageBoss(22);
    for (const e of enemies) if (e.alive) hitEnemy(e, 99, e.g.position.x, e.g.position.y, e.g.position.z);
  } else {
    sfx('wrong'); shake(0.7); hurt(18);
    toast(`The answer: ${wave.q.choices[wave.q.answer]}`, { size: 'big', color: '#ffd166', ms: 3200 });
  }
  endWave(ok ? 900 : 2600);
}
function missWave() {
  if (!wave || wave.resolved) return;
  wave.resolved = true; quiz.record(wave.q, false); sfx('wrong'); P.combo = 0;
  toast(`Missed it! The answer: ${wave.q.choices[wave.q.answer]}`, { size: 'big', color: '#ffd166', ms: 3200 });
  hurt(10); endWave(2600);
}

// ---------- Boss ----------
function startBoss() {
  state = 'boss'; boss.active = true; boss.hp = boss.max; boss.t = 0; boss.dying = false; boss.waveDone = false; boss.paused = false;
  boss.g.visible = true; boss.g.position.set(0, 0, -280); $('boss').classList.add('show');
  toast('WARNING', { size: 'huge', color: '#ff5a6a', ms: 1800 }); music.start('battle'); sfx('boost'); scrollTarget = 30;
  setTimeout(() => toast('WARDEN CRUISER', { size: 'big', color: '#ff9aa8', ms: 1600 }), 1900);
}
function damageBoss(d) {
  if (!boss.active || boss.dying || boss.t < 3) return;
  boss.hp -= d; boss.pulse = 1; $('bossBar').style.width = Math.max(0, boss.hp / boss.max * 100) + '%';
  if (!boss.waveDone && boss.hp <= boss.max * 0.5 && !wave) { boss.waveDone = true; boss.paused = true; boss.hp = Math.max(boss.hp, boss.max * 0.5 - 1); setTimeout(startWave, 800); }
  else if (boss.hp <= 0) bossDie();
}
function bossDie() {
  boss.dying = true; state = 'end'; wave && quiz.prompt(null); toast('WARDEN CRUISER DESTROYED!', { size: 'huge', color: '#ffd34d', ms: 2600 });
  let n = 0; const iv = setInterval(() => {
    const p = boss.g.position;
    boom(p.x + rand(-12, 12), p.y + rand(-4, 5), p.z + rand(-14, 14), { n: 50, sp: 18, fl: 20, size: 1.2, color: pick([0xff9a3d, 0xffd34d, 0xff4a3a]) });
    snd('boom', 0); shake(0.9); if (++n > 9) { clearInterval(iv); finalBlast(); }
  }, 260);
}
function finalBlast() {
  const p = boss.g.position; boom(p.x, p.y, p.z, { n: 160, sp: 34, fl: 70, size: 1.8, color: 0xffd34d }); boss.g.visible = false; $('boss').classList.remove('show');
  $('flash').style.transition = 'none'; $('flash').style.opacity = 1; requestAnimationFrame(() => { $('flash').style.transition = 'opacity 1.6s'; $('flash').style.opacity = 0; });
  addScore(5000); sfx('win');
  setTimeout(() => showResults({
    title: 'Galaxy Saved!', score: P.score, stats: quiz.stats, win: true,
    lines: [`Enemy ships destroyed: ${P.kills}`, P.deaths ? `Ships lost: ${P.deaths}` : 'Flawless hull: no ships lost!'],
  }), 3200);
}
function updateBoss(dt, t) {
  if (!boss.active) return;
  const g = boss.g, p = g.position; boss.t += dt;
  if (boss.dying) { g.rotation.z += dt * 0.4; p.y -= dt * 1.5; return; }
  const tz = boss.paused ? -150 : -88; p.z = damp(p.z, tz, boss.t < 3 ? 1.4 : 1.2, dt);
  const ph2 = boss.hp < boss.max * 0.5;
  p.x = damp(p.x, boss.paused ? 0 : Math.sin(boss.t * (ph2 ? 0.75 : 0.5)) * 13, 2, dt); p.y = damp(p.y, Math.sin(boss.t * 0.8) * 3, 2, dt);
  g.rotation.z = damp(g.rotation.z, -(Math.sin(boss.t * 0.5) * 0.1), 2, dt);
  boss.pulse = Math.max(0, boss.pulse - dt * 5); boss.core.scale.setScalar(14 + Math.sin(t * 6) * 2 + boss.pulse * 8);
  if (boss.paused || boss.t < 4 || !P.alive) return;
  const sp = 34 + (ph2 ? 8 : 0);
  if ((boss.fireA -= dt) <= 0) { // fan
    boss.fireA = ph2 ? 1.9 : 2.5; const n = ph2 ? 7 : 5;
    for (let i = 0; i < n; i++) { const a = (i - (n - 1) / 2) * 0.17; eshot(p.x, p.y + 2, p.z + 16, p.x + Math.sin(a) * 100, p.y + 2, p.z + 16 + Math.cos(a) * 100, sp * 0.85, 1.5); }
    sfx('shoot');
  }
  if ((boss.fireB -= dt) <= 0) { // aimed burst
    boss.fireB = ph2 ? 2.6 : 3.6;
    for (let k = 0; k < 3; k++) setTimeout(() => { if (boss.active && !boss.dying && !boss.paused) { eshot(p.x - 9, p.y + 2, p.z + 8, P.x, P.y, 0, sp, 1.2); eshot(p.x + 9, p.y + 2, p.z + 8, P.x, P.y, 0, sp, 1.2); sfx('shoot'); } }, k * 260);
  }
  if (ph2 && (boss.spawnT -= dt) <= 0) { boss.spawnT = 9; formation('drone', 'v', 3); toast('Reinforcements!', { size: 'small', color: '#ff9aa8' }); }
}

// ---------- Level director ----------
function spawnDirector(dt) {
  if ((spawnT -= dt) > 0) return;
  spawnT = Math.max(1.3, rand(2.6, 3.8) - diff * 1.3);
  const r = Math.random();
  if (sector === 0) {
    if (r < 0.4) formation('drone', 'line', 3 + (Math.random() < 0.5)); else if (r < 0.7) formation('drone', 'v', 5);
    else if (r < 0.85) formation('fighter', 'line', 2); else if (r < 0.93) formation('cargo', 'line', 1); else formation('racer', 'dive', 2);
  } else if (sector === 1) {
    if (r < 0.45) { const n = 2 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) spawnRock(); }
    else if (r < 0.65) formation('fighter', 'v', 3); else if (r < 0.8) formation('racer', 'dive', 3); else if (r < 0.9) formation('cargo', 'line', 1); else formation('drone', 'snake', 5);
  } else {
    if (r < 0.2) formation('gunship', 'line', 1); else if (r < 0.45) formation('fighter', 'v', 3); else if (r < 0.65) formation('racer', 'dive', 3);
    else if (r < 0.8) formation('drone', 'snake', 6); else if (r < 0.88) { spawnRock(); spawnRock(); } else formation('cargo', 'line', 1);
  }
}
function nextSector() {
  trans = 2.6; transSwap = false; scrollTarget = 280; fovKick = 30; sfx('boost'); toast('HYPERSPACE JUMP', { size: 'big', color: '#9ad0ff', ms: 1500 });
  for (const e of enemies) e.alive = false, e.g.visible = false;
  for (const r of rocks) r.alive = false, r.g.visible = false;
  for (const b of ebolts) b.alive = false, b.g.visible = false;
}

// ---------- HUD ----------
const powersEl = $('powers');
function updateHud() {
  hud('score', `Score ${P.score.toLocaleString()}`);
  const c = hud('combo', P.combo >= 3 ? `x${mult()} combo · ${P.combo}` : ''); c.style.display = P.combo >= 3 ? '' : 'none';
  hud('sector', `Sector ${sector + 1}: ${THEMES[sector].name}`);
  $('hullBar').style.width = clamp(P.hull, 0, 100) + '%'; $('shieldBar').style.width = clamp(P.shield, 0, 100) + '%';
  const h = [P.spread > 0 ? `<b>Spread ${Math.ceil(P.spread)}s</b>` : '', P.rapid > 0 ? `<b>Rapid ${Math.ceil(P.rapid)}s</b>` : '', P.bombs > 0 ? `<b>Bombs x${P.bombs} · Space</b>` : ''].join('');
  if (powersEl.innerHTML !== h) powersEl.innerHTML = h;
}

// ---------- Main loop ----------
const nebC = new THREE.Color();
function playing() { return state === 'play' || state === 'boss' || state === 'end'; }

world.onUpdate((dt, t) => {
  scroll = damp(scroll, scrollTarget, 2.2, dt);
  // theme light blending
  world.hemi.color.lerp(themeTarget.hemiS, dt * 2); world.hemi.groundColor.lerp(themeTarget.hemiG, dt * 2); world.sun.color.lerp(themeTarget.sun, dt * 2);

  // backdrop
  farStars.position.copy(camera.position); farStars.rotation.z += dt * 0.004;
  const SPOS = streaks.geometry.attributes.position;
  for (let i = 0; i < NS; i++) {
    const d = sData[i]; d.z += scroll * d.sp * dt; if (d.z > 24) resetStreak(d, false);
    const len = 1.5 + scroll * 0.09 * d.sp;
    sPos[i * 6] = d.x; sPos[i * 6 + 1] = d.y; sPos[i * 6 + 2] = d.z; sPos[i * 6 + 3] = d.x; sPos[i * 6 + 4] = d.y; sPos[i * 6 + 5] = d.z - len;
  }
  SPOS.needsUpdate = true;
  for (const n of nebulae) {
    n.position.z += scroll * 0.045 * dt; if (n.position.z > -250) { n.position.z = rand(-1400, -1100); n.position.x = rand(-700, 700); n.position.y = rand(-300, 300); }
    n.material.color.lerp(nebC.set(THEMES[theme].neb[n.userData.i]), dt * 1.2);
  }
  for (let i = planets.length - 1; i >= 0; i--) { const p = planets[i]; p.position.z += scroll * 0.03 * dt; p.rotation.y += dt * 0.02; if (p.position.z > 380) { scene.remove(p); planets.splice(i, 1); } }
  for (const o of scenery) {
    o.g.position.z += scroll * dt; o.g.rotation.x += o.sp[0] * dt; o.g.rotation.y += o.sp[1] * dt;
    if (o.g.position.z > 40) resetScenery(o, false);
  }
  for (const l of landmarks) if (l.active) { l.g.position.z += scroll * 0.92 * dt; l.g.rotation.y += l.spin * dt; if (l.g.position.z > 160) { l.active = false; l.g.visible = false; } }
  if (playing() || state === 'intro') { lmT -= dt; if (lmT <= 0) { spawnLandmark(); lmT = trans > 0 ? 3 : rand(8, 12); } }

  // particles
  sparks.update(dt, scroll);
  for (const f of flashes) if (f.life > 0) {
    f.life -= dt; const k = Math.max(0, f.life / f.max); f.s.scale.setScalar(f.size * (1 + (1 - k) * 1.8)); f.s.material.opacity = k; if (f.life <= 0) f.s.visible = false;
  }

  // ship visuals (always)
  const a = state === 'intro' ? { x: 0, y: 0 } : input.axis();
  if (P.alive) {
    P.vx = damp(P.vx, a.x * 25, 7, dt); P.vy = damp(P.vy, a.y * 17, 7, dt);
    P.x = clamp(P.x + P.vx * dt, -17.5, 17.5); P.y = clamp(P.y + P.vy * dt, -9, 9);
  }
  ship.position.set(P.x, P.y + (state === 'intro' ? Math.sin(t * 1.5) * 0.25 : 0), 0);
  ship.rotation.z = damp(ship.rotation.z, -P.vx * 0.04, 8, dt); ship.rotation.x = damp(ship.rotation.x, P.vy * 0.02, 8, dt); ship.rotation.y = damp(ship.rotation.y, -P.vx * 0.012, 8, dt);
  body.visible = P.alive && (P.inv <= 0 || Math.floor(t * 18) % 2 === 0);
  const pulse = (1.6 + Math.sin(t * 40) * 0.25 + scroll * 0.012) * 0.6; engines.forEach(e => { e.scale.setScalar(pulse); }); // 0.6: full-size halos hid the hull
  if (ship.visible) for (const s of [-0.9, 0.9]) sparks.spawn(P.x + s, P.y + 0.3, 1.9, rand(-0.4, 0.4), rand(-0.4, 0.4), rand(5, 9), 0.3 + scroll * 0.001, 0.13, trans > 0 ? 0xffffff : 0x66e0ff); // small: spawned next to the camera, bigger ones covered the hull
  bubbleFlash = Math.max(0, bubbleFlash - dt * 2.5);
  bubble.material.opacity = P.shield > 0 ? 0.07 + bubbleFlash * 0.35 + Math.sin(t * 5) * 0.015 : bubbleFlash * 0.3;
  bubble.visible = bubble.material.opacity > 0.01;

  // camera
  if (state === 'intro') {
    const ang = t * 0.3; camera.position.set(Math.sin(ang) * 9, 2 + Math.sin(t * 0.5) * 1.2, Math.cos(ang) * 9 - 1); camera.lookAt(0, 0, 0);
  } else {
    camera.position.x = damp(camera.position.x, P.x * 0.55, 5, dt); camera.position.y = damp(camera.position.y, P.y * 0.55 + 3.4, 5, dt); camera.position.z = damp(camera.position.z, 11, 3, dt);
    camera.lookAt(P.x * 0.3, P.y * 0.3 + 0.6, -40); camera.rotateZ(-P.vx * 0.012);
    shakeUpdate(camera, dt);
  }
  fovKick = damp(fovKick, 0, 3, dt);
  camera.fov = damp(camera.fov, 62 + (scroll - 40) * 0.1 + fovKick, 5, dt); camera.updateProjectionMatrix();

  if (state === 'intro') return;
  updateHud();

  // ---- hyperspace transition ----
  if (trans > 0) {
    trans -= dt;
    if (!transSwap && trans < 1.5) { transSwap = true; sector++; secT = 0; wavesDone = 0; nextWave = 10; endT = 0; setTheme(sector); spawnPlanets(THEMES[sector], -1350); toast(`SECTOR ${sector + 1}: ${THEMES[sector].name.toUpperCase()}`, { size: 'huge', color: '#fff', ms: 2200 }); $('flash').style.transition = 'none'; $('flash').style.opacity = 0.9; requestAnimationFrame(() => { $('flash').style.transition = 'opacity 1s'; $('flash').style.opacity = 0; }); }
    if (trans <= 0) { scrollTarget = 40; spawnT = 2; }
  }

  // ---- player fire / bomb ----
  P.inv = Math.max(0, P.inv - dt); P.spread = Math.max(0, P.spread - dt); P.rapid = Math.max(0, P.rapid - dt);
  P.comboT -= dt; if (P.comboT <= 0 && P.combo > 0) P.combo = 0;
  if (input.pressed('Space') || input.pressed('KeyB')) { if (P.bombs > 0 && P.alive && trans <= 0) bomb(); }
  if (P.alive && trans <= 0) {
    P.fireT -= dt;
    if (P.fireT <= 0) {
      P.fireT = P.rapid > 0 ? 0.075 : 0.15; P.shots++;
      if (P.spread > 0) { pshoot(P.x - 0.9, -11); pshoot(P.x, 0); pshoot(P.x + 0.9, 11); } else { P.side = -P.side; pshoot(P.x + P.side * 0.9, 0); }
      if (P.shots % 3 === 0) snd('shoot', 0.12);
    }
  }

  // ---- scheduler ----
  diff = clamp((sector + secT / 130) / 3, 0, 1);
  if (state === 'play' && trans <= 0) {
    secT += dt;
    if (!wave) {
      if (wavesDone < WAVES[sector]) { nextWave -= dt; if (nextWave <= 0) startWave(); else if (nextWave > 5) spawnDirector(dt); }
      else { endT += dt; if (endT > 6) { if (sector < 2) nextSector(); else startBoss(); } else if (endT < 2) spawnDirector(dt); }
    }
  } else if (state === 'boss' && !wave && !boss.paused && boss.t > 5 && !boss.dying) {
    // light asteroid pressure while fighting the boss
    if ((spawnT -= dt) <= 0) { spawnT = 5; spawnRock(); }
  }
  if (wave) {
    wave.t += dt;
    for (const T of targets) {
      if (!T.on || !T.g.visible) continue;
      T.g.position.z += 18 * dt; T.rock.rotation.y += dt * 0.6; T.rock.rotation.x += dt * 0.3; T.ring.rotation.z += dt * 1.5;
      T.shell.scale.setScalar(1 + Math.sin(t * 4 + T.i) * 0.04);
      if (P.alive && Math.abs(T.g.position.z) < 4 && Math.hypot(T.g.position.x - P.x, T.g.position.y - P.y) < T.r + 1) { resolveTarget(T, 'ram'); break; }
      if (T.g.position.z > 14 && T.i === wave.q.answer) { missWave(); break; }
    }
    if (!wave.resolved && wave.t > 30) missWave();
  }

  // ---- player bolts ----
  const step = 160 * dt;
  for (const b of pbolts) {
    if (!b.alive) continue;
    const m = b.m.position; m.z -= step; m.x += b.vx * dt;
    if (m.z < -320) { b.alive = false; b.m.visible = false; continue; }
    let hit = false;
    for (const e of enemies) {
      if (!e.alive) continue; const ep = e.g.position;
      if (Math.abs(m.z - ep.z) < e.r + step * 0.6 + 1 && Math.hypot(m.x - ep.x, m.y - ep.y) < e.r + 0.5) { hitEnemy(e, 1, m.x, m.y, m.z); hit = true; break; }
    }
    if (!hit) for (const r of rocks) {
      if (!r.alive) continue; const rp = r.g.position;
      if (Math.abs(m.z - rp.z) < r.r + step * 0.6 + 1 && Math.hypot(m.x - rp.x, m.y - rp.y) < r.r + 0.5) {
        r.hp--; r.g.userData.base *= 1.08; hit = true; snd('hit', 0.06); for (let i = 0; i < 4; i++) { const [dx, dy] = rv(); sparks.spawn(m.x, m.y, m.z, dx * 6, dy * 6, 6, 0.3, 0.4, 0xffd0a0); }
        if (r.hp <= 0) killRock(r); break;
      }
    }
    if (!hit && wave && !wave.resolved) for (const T of targets) {
      if (!T.on || !T.g.visible) continue; const tp = T.g.position;
      if (Math.abs(m.z - tp.z) < T.r + step * 0.6 + 1 && Math.hypot(m.x - tp.x, m.y - tp.y) < T.r) { hit = true; resolveTarget(T, 'shot'); break; }
    }
    if (!hit && boss.active && !boss.dying) {
      const bp = boss.g.position;
      if (Math.abs(m.z - (bp.z + 4)) < 16 && Math.abs(m.x - bp.x) < 12 && Math.abs(m.y - bp.y) < 6) {
        hit = true; damageBoss(1); snd('hit', 0.07);
        for (let i = 0; i < 4; i++) { const [dx, dy] = rv(); sparks.spawn(m.x, m.y, m.z, dx * 8, dy * 8, 8, 0.35, 0.5, 0xffe0a0); }
      }
    }
    if (hit) { b.alive = false; b.m.visible = false; }
  }

  // ---- enemies ----
  for (const e of enemies) {
    if (!e.alive) continue;
    const p = e.g.position; e.t += dt; p.z += e.k.vz * (1 + diff * 0.25) * dt;
    if (e.pat === 'dive') { if (p.z < -45 && p.z > -160) p.x += clamp(P.x - p.x, -1, 1) * 15 * dt; p.y += clamp(P.y - p.y, -1, 1) * 6 * dt; }
    else { p.x = clamp(e.bx + Math.sin(e.t * e.freq + e.ph) * e.amp, -19, 19); p.y = clamp(e.by + Math.cos(e.t * e.freq * 0.7 + e.ph) * e.amp * 0.35, -10, 10); }
    const dx = p.x - e.lastX; e.lastX = p.x;
    e.g.rotation.z = damp(e.g.rotation.z, -dx / Math.max(dt, 0.001) * 0.035, 8, dt); e.g.rotation.y = dx / Math.max(dt, 0.001) * 0.015;
    e.pulse = Math.max(0, e.pulse - dt * 6); e.g.userData.base = 1 + e.pulse * 0.18;
    if (e.k.fire && !wave && p.z > -120 && p.z < -18 && P.alive && state !== 'end') {
      if ((e.fireT -= dt) <= 0) {
        e.fireT = e.k.fire * rand(0.85, 1.25) * (1.25 - diff * 0.4);
        if (e.k.fan) for (let i = -1; i <= 1; i++) eshot(p.x, p.y, p.z + 3, P.x + i * 7, P.y, 0, ebSpeed(), 1.2); else eshot(p.x, p.y, p.z + 2, P.x, P.y, 0, ebSpeed());
      }
    }
    if (P.alive && P.inv <= 0 && Math.abs(p.z) < e.r + 1.5 && Math.hypot(p.x - P.x, p.y - P.y) < e.r + 1.2) { killEnemy(e); hurt(15); continue; }
    if (p.z > 16) { e.alive = false; e.g.visible = false; }
  }
  for (const r of rocks) {
    if (!r.alive) continue; const p = r.g.position;
    p.z += scroll * dt; r.g.rotation.x += r.spin[0] * dt; r.g.rotation.y += r.spin[1] * dt;
    if (P.alive && P.inv <= 0 && Math.abs(p.z) < r.r + 1 && Math.hypot(p.x - P.x, p.y - P.y) < r.r + 1) { killRock(r); hurt(20); continue; }
    if (p.z > 16) { r.alive = false; r.g.visible = false; }
  }
  updateBoss(dt, t);

  // ---- enemy bolts ----
  for (const b of ebolts) {
    if (!b.alive) continue;
    const p = b.g.position; p.addScaledVector(b.v, dt);
    if (P.alive && P.inv <= 0 && Math.abs(p.z) < 2.4 && Math.hypot(p.x - P.x, p.y - P.y) < 1.5) { b.alive = false; b.g.visible = false; boom(p.x, p.y, p.z, { n: 10, sp: 6, fl: 3, color: 0xff6a3a }); hurt(12); continue; }
    if (p.z > 16 || Math.abs(p.x) > 70 || Math.abs(p.y) > 50) { b.alive = false; b.g.visible = false; }
  }

  // ---- pickups ----
  for (const k of pickups) {
    if (!k.alive) continue; const p = k.g.position; p.z += 28 * dt; k.core.rotation.y += dt * 3; k.core.rotation.x += dt * 2;
    if (P.alive && Math.abs(p.z) < 3 && Math.hypot(p.x - P.x, p.y - P.y) < 3.2) {
      k.alive = false; k.g.visible = false; sfx('coin'); flash(p.x, p.y, p.z, 8, k.type === 'repair' ? 0x6bff8a : 0x5cc8ff);
      if (k.type === 'repair') { P.hull = Math.min(100, P.hull + 30); toast('+30 HULL', { size: 'small', color: '#7dff9a' }); } else { P.shield = Math.min(100, P.shield + 30); bubbleFlash = 1; toast('+30 SHIELD', { size: 'small', color: '#7be0ff' }); }
    } else if (p.z > 14) { k.alive = false; k.g.visible = false; }
  }
  growIn(scenery); growIn(landmarks); growIn(rocks); growIn(enemies); growIn(targets);
});

// ---------- Boot ----------
window.DBG = {
  world, P, enemies, targets, boss, quiz, camera,
  get state() { return state; }, get sector() { return sector; }, get wave() { return wave; },
  startWave, startBoss, nextSector, formation, spawnRock, bomb, givePower,
  skipTo(n) { sector = n; secT = 0; wavesDone = 0; setTheme(n); },
  killBoss() { damageBoss(9999); },
};
document.querySelector('.rg-loading').remove();
world.start();
const picked = await showIntro({
  pickers: [{ game: 'space', slot: 'ship', label: 'Choose your ship', options: SHIPS.map(([id, name]) => ({ id, name, img: () => thumb('space-kit', id, { yaw: 2.6, pitch: 0.8, dist: 1.5 }) })) }],
  title: 'Star Blaster', tagline: 'Fly through 3 sectors. Blast the right answer to power up.', music: 'space', color: '#7be0ff',
  howto: ['Your ship <b>auto-fires</b>: just aim and dodge', 'Every ~20 seconds an <b>ANSWER WAVE</b> arrives with glowing answer rocks', 'Shoot the <b>correct</b> one for a power-up (spread, rapid, shield, bomb)', 'Wrong or missed answers cost shield and combo', 'Beat the Warden Cruiser at the end of sector 3'],
  controls: ['<b>WASD / Arrows</b> move', '<b>Space</b> smart bomb (when you have one)', '<b>Touch:</b> joystick + BOMB button', 'Chain kills for a score combo (up to ×8)'],
});
if (picked.ship !== shipId) await setShip(picked.ship);
state = 'play';
setTheme(0); P.inv = 2;
toast('SECTOR 1: ' + THEMES[0].name.toUpperCase(), { size: 'huge', color: '#fff', ms: 2000 });
