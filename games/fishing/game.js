// Deep Cast: cozy 3D fishing at golden hour. Cast, wait for the bite, then fight the fish: keep the line tension in the green
// and answer questions to pull it in. Right answers = big reel boost, wrong = the fish runs. Rarer fish ask more questions.
import { THREE, pointScale, createWorld, model, fit, animate, createInput, createParticles, damp, lerp, clamp, rand, pick, shake, shakeUpdate } from '../../shared/engine.js';
import { createQuiz, showIntro, showResults, hud, toast, wait, CHARACTERS, ride, byLevel, getLevel } from '../../shared/quiz.js';
import { sfx } from '../../shared/audio.js';

const params = new URLSearchParams(location.search);
let ROUND = +(params.get('time') || 420);     // seconds
let GOAL = +(params.get('fish') || 12);       // fish per round
const $ = id => document.getElementById(id);
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const world = createWorld({ sky: [0x4f86c6, 0xffc98a], fog: [0xf2c79a, 80, 340], shadowSize: 32, bloom: { strength: 0.5, radius: 0.6, threshold: 0.9 }, exposure: 1.0, fov: 58 });
const { scene, camera } = world;
const LOW = world.low;
const input = createInput({ buttons: [{ label: 'CAST / REEL', code: 'Space' }] });
const fx = createParticles(world, 1200);
const quiz = createQuiz(world);

// ---------- Pointer (mouse / touch hold = Space) ----------
const ptr = { down: false, hit: false };
let aimT = 0, mouseAim = false;
addEventListener('pointerdown', e => {
  if (e.target.closest('.rg-overlay, button, a, .joy, .touch-btns, #journal, .rg-top')) return;
  ptr.down = true; ptr.hit = true;
});
addEventListener('pointerup', () => { ptr.down = false; });
addEventListener('pointercancel', () => { ptr.down = false; });
addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { mouseAim = true; aimT = clamp((e.clientX / innerWidth - 0.5) * 1.7, -0.75, 0.75); } });
const held = () => input.down('Space') || ptr.down;
const pressed = () => { const a = input.pressed('Space'), b = ptr.hit; ptr.hit = false; return a || b; };

// ---------- Terrain ----------
const lakeR = a => 40 + 3 * Math.sin(3 * a + 0.5) + 2 * Math.sin(5 * a + 2);
function terrainH(x, z) {
  const d = Math.hypot(x, z) - lakeR(Math.atan2(z, x));
  if (d < 0) return -3.2 * (1 - Math.exp(d * 0.12));
  let h = Math.min(d, 6) * 0.2;
  if (d > 6) { const n = Math.sin(x * 0.06) * Math.cos(z * 0.05) + 0.5 * Math.sin(x * 0.11 + z * 0.09); h += (d - 6) * 0.3 + n * Math.min(1, (d - 6) / 20) * 3.5; }
  return h;
}
{
  const g = new THREE.PlaneGeometry(520, 520, LOW ? 120 : 190, LOW ? 120 : 190); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  const bed = new THREE.Color(0x3c4a44), wet = new THREE.Color(0xb7a275), sand = new THREE.Color(0xe3cf95), gr1 = new THREE.Color(0x6fae45), gr2 = new THREE.Color(0x4f8f38), far = new THREE.Color(0x7f9a78);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), h = terrainH(x, z); p.setY(i, h);
    const nz = Math.sin(x * 0.31) * Math.sin(z * 0.27) * 0.5 + 0.5;
    if (h < 0.18) c.copy(bed).lerp(wet, ss(-1.2, 0.18, h));
    else { c.copy(wet).lerp(sand, ss(0.1, 0.35, h)); c.lerp(nz > 0.5 ? gr1 : gr2, ss(0.4, 0.9, h)); c.lerp(far, ss(10, 35, h)); }
    c.multiplyScalar(0.92 + nz * 0.16);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  m.receiveShadow = true; scene.add(m);
}

// ---------- Water (animated shader: waves, sky reflection, sun glitter, ripples) ----------
const rip = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -99, 0));
let ripI = 0;
const addRipple = (x, z, s = 1) => { rip[ripI].set(x, z, world.time, s); ripI = (ripI + 1) % 8; };
const water = new THREE.Mesh(new THREE.CircleGeometry(62, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: {
    uTime: { value: 0 }, uCam: { value: camera.position }, uSun: { value: new THREE.Vector3(0, 0.2, -1) }, uSunCol: { value: new THREE.Color(0xffc27a) },
    uShallow: { value: new THREE.Color(0x3fa89a) }, uDeep: { value: new THREE.Color(0x14506b) }, uSkyTop: { value: new THREE.Color() }, uSkyHor: { value: new THREE.Color() },
    uFog: { value: new THREE.Color() }, uFogN: { value: 80 }, uFogF: { value: 340 }, uRip: { value: rip },
  },
  vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
  fragmentShader: `
    uniform float uTime, uFogN, uFogF; uniform vec3 uCam, uSun, uSunCol, uShallow, uDeep, uSkyTop, uSkyHor, uFog; uniform vec4 uRip[8]; varying vec3 vW;
    void main(){
      vec2 p = vW.xz; vec2 g = vec2(0.); float foam = 0.;
      vec2 d1 = vec2(.8,.6), d2 = vec2(-.5,.85), d3 = vec2(.2,-.97), d4 = vec2(-.9,-.3);
      g += d1*.10*.5*cos(dot(d1,p)*.5+uTime*.9) + d2*.07*.9*cos(dot(d2,p)*.9+uTime*1.3) + d3*.04*1.7*cos(dot(d3,p)*1.7+uTime*1.9) + d4*.025*3.1*cos(dot(d4,p)*3.1+uTime*2.6);
      for (int i = 0; i < 8; i++) {
        vec4 r = uRip[i]; float age = uTime - r.z;
        if (age > 0. && age < 5.) {
          float d = distance(p, r.xy), ring = age*2.4;
          float env = exp(-pow((d-ring)*1.0,2.)) * exp(-age*.75) * r.w;
          g += normalize(p - r.xy + 1e-4) * cos((d-ring)*7.) * env * 1.5; foam += env*.25*max(0., cos((d-ring)*7.));
        }
      }
      vec3 N = normalize(vec3(-g.x, 1., -g.y)); vec3 V = normalize(uCam - vW);
      float F = .03 + .97*pow(1. - max(dot(N,V),0.), 4.);
      vec3 R = reflect(-V, N); R.y = abs(R.y);
      float hh = clamp(R.y*1.4 + .25, 0., 1.);
      vec3 sky = mix(uSkyHor, uSkyTop, pow(hh,.8));
      float a = atan(vW.z, vW.x), LR = 40. + 3.*sin(3.*a+.5) + 2.*sin(5.*a+2.), dd = length(p) - LR;
      float shallow = smoothstep(-10., 0., dd);
      vec3 base = mix(uDeep, uShallow, shallow*.9 + .1*smoothstep(-30.,-8.,dd));
      float sd = max(dot(R, normalize(uSun)), 0.);
      vec3 col = mix(base, sky, F) + uSunCol*(pow(sd,700.)*7. + pow(sd,40.)*.45 + pow(sd,6.)*.12);
      col += foam;
      float dist = length(uCam - vW); col = mix(col, uFog, smoothstep(uFogN, uFogF, dist));
      float alpha = mix(.93, .55, shallow); alpha = mix(alpha, 1., F);
      gl_FragColor = vec4(col, alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
water.renderOrder = 1; scene.add(water);
const waterU = water.material.uniforms;

// distant mountains, clouds
const mountMat = new THREE.MeshStandardMaterial({ color: 0x7783a8, flatShading: true, roughness: 1 });
const snowMat = new THREE.MeshStandardMaterial({ color: 0xf6efe6, flatShading: true });
for (let i = 0; i < 24; i++) {
  const a = i / 24 * Math.PI * 2 + rand(-0.1, 0.1), r = rand(300, 400), h = rand(70, 170), rad = rand(60, 110);
  const m = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 6), mountMat);
  m.position.set(Math.cos(a) * r, h / 2 - 8, Math.sin(a) * r); m.rotation.y = rand(0, 3);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.32, h * 0.32, 6), snowMat); cap.position.y = h * 0.34; m.add(cap); scene.add(m);
}
const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffe0c0, transparent: true, opacity: 0.9, fog: false, depthWrite: false });
const clouds = [];
for (let i = 0; i < (LOW ? 5 : 10); i++) {
  const g = new THREE.Group();
  for (let k = 0; k < 5; k++) { const s = new THREE.Mesh(new THREE.SphereGeometry(rand(10, 18), 8, 6), cloudMat); s.position.set(k * 14 - 28, rand(-2, 3), rand(-6, 6)); s.scale.y = 0.45; g.add(s); }
  g.position.set(rand(-400, 400), rand(90, 150), -rand(150, 420) * (Math.random() < 0.75 ? 1 : -0.4)); g.scale.setScalar(rand(0.9, 1.7)); scene.add(g); clouds.push(g);
}
const sunTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,240,200,.95)'); gr.addColorStop(0.45, 'rgba(255,190,120,.28)'); gr.addColorStop(1, 'rgba(255,160,90,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
sunSprite.scale.setScalar(260); scene.add(sunSprite);

// ---------- Dock ----------
const P0 = new THREE.Vector3(0, 0.8, 22.4);          // where the angler stands
const DOCK_Y = 0.8;
const wood = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), darkWood = new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 1 });
{
  const planks = [];
  for (let z = 20.2; z < 39; z += 0.55) planks.push([0, z, 3.3]);
  for (let z = 19.6; z < 24.5; z += 0.55) planks.push([0, z - 0.1, 5.8]);
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.14, 0.5), wood, planks.length);
  const m = new THREE.Matrix4(), c = new THREE.Color();
  planks.forEach(([x, z, w], i) => { m.compose(new THREE.Vector3(x, DOCK_Y - 0.07, z), new THREE.Quaternion(), new THREE.Vector3(w, 1, 1)); inst.setMatrixAt(i, m); c.setHSL(0.08 + rand(-0.01, 0.015), 0.4, 0.34 + rand(-0.05, 0.08)); inst.setColorAt(i, c); });
  inst.castShadow = inst.receiveShadow = true; scene.add(inst);
  const post = new THREE.CylinderGeometry(0.17, 0.2, 3.6, 8);
  const addPost = (x, z) => { const p = new THREE.Mesh(post, darkWood); p.position.set(x, DOCK_Y - 1.1, z); p.castShadow = true; scene.add(p); };
  for (let z = 22; z < 39; z += 4.2) { addPost(-1.6, z); addPost(1.6, z); }
  for (const x of [-2.8, 2.8]) for (const z of [20.4, 24]) addPost(x, z);
  // side rails on the walkway
  for (const x of [-1.62, 1.62]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 14), darkWood); r.position.set(x, DOCK_Y + 0.75, 32); r.castShadow = true; scene.add(r); }
}
const lamps = [];
function addLamp(x, y, z) {
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffe2a0, emissive: 0xffb85a, emissiveIntensity: 0.4 }));
  bulb.position.set(x, y, z); const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, y - DOCK_Y, 6), darkWood); pole.position.set(x, (y + DOCK_Y) / 2, z);
  scene.add(bulb, pole); lamps.push(bulb);
}
addLamp(-2.7, DOCK_Y + 1.7, 20.5); addLamp(2.7, DOCK_Y + 1.7, 20.5); addLamp(-1.6, DOCK_Y + 1.7, 33); addLamp(1.6, DOCK_Y + 1.7, 33);
const lampLight = new THREE.PointLight(0xffb060, 0, 14, 1.6); lampLight.position.set(0, DOCK_Y + 2.2, 23); scene.add(lampLight);

// ---------- Fish species (procedural low-poly) ----------
const RARITY = [
  { name: 'Common', stars: 1, color: '#cfd8dc', w: 0 }, { name: 'Uncommon', stars: 2, color: '#7dffb0', w: 1 },
  { name: 'Rare', stars: 3, color: '#6cb8ff', w: 2 }, { name: 'Legendary', stars: 4, color: '#ffd24d', w: 3 },
  { name: 'Lake Legend', stars: 5, color: '#7be0ff', w: 4 }, // Hard only, never rolled
];
const SPECIES = [
  { id: 'minnow', name: 'Pebble Minnow', r: 0, cm: [8, 15], h: 0.17, c1: 0x8fa3b3, c2: 0xf0f4f7, c3: 0x5b6f80, fin: 0xb9c8d4, pat: 'line', fat: 0.9 },
  { id: 'perch', name: 'Sunny Perch', r: 0, cm: [14, 26], h: 0.24, c1: 0xa8c040, c2: 0xffe27a, c3: 0x4d6a1c, fin: 0xff9a3c, pat: 'stripes', fat: 1.1 },
  { id: 'carp', name: 'Mud Carp', r: 0, cm: [25, 48], h: 0.26, c1: 0x8a7a45, c2: 0xd7c27a, c3: 0x5e5230, fin: 0x9a8650, pat: 'plain', fat: 1.3 },
  { id: 'trout', name: 'Copper Trout', r: 1, cm: [30, 52], h: 0.2, c1: 0xc9742e, c2: 0xf7d9a3, c3: 0x5a2a12, fin: 0xe08a42, pat: 'spots', fat: 1.0 },
  { id: 'bass', name: 'Ribbon Bass', r: 1, cm: [32, 58], h: 0.23, c1: 0x4c9a5a, c2: 0xe6f2c8, c3: 0x1f4a2a, fin: 0x6bb87a, pat: 'line', fat: 1.15 },
  { id: 'chub', name: 'Bluefin Chub', r: 1, cm: [28, 50], h: 0.22, c1: 0x3d7be0, c2: 0xcfe6ff, c3: 0x1c3f8a, fin: 0x2f66c9, pat: 'stripes', fat: 1.0 },
  { id: 'pike', name: 'Coral Pike', r: 2, cm: [55, 90], h: 0.12, c1: 0xf2765a, c2: 0xffe2d2, c3: 0xa33a2a, fin: 0xff9577, pat: 'spots', fat: 0.8 },
  { id: 'cat', name: 'Moon Catfish', r: 2, cm: [50, 95], h: 0.2, c1: 0x7b6bb5, c2: 0xd9d0f5, c3: 0x3b2f73, fin: 0x8f80cc, pat: 'plain', fat: 1.2, whisk: true },
  { id: 'koi', name: 'Ember Koi', r: 2, cm: [45, 80], h: 0.24, c1: 0xfff1e6, c2: 0xffffff, c3: 0xff6a1a, fin: 0xffb27a, pat: 'patches', fat: 1.1 },
  { id: 'dragon', name: 'Golden Dragonfin', r: 3, cm: [70, 120], h: 0.22, c1: 0xffc93a, c2: 0xfff0a8, c3: 0xc7701a, fin: 0xffe27a, pat: 'line', fat: 1.2, glow: 0xffb400 },
  { id: 'sturgeon', name: 'Aurora Sturgeon', r: 3, cm: [100, 160], h: 0.16, c1: 0x38e0c0, c2: 0xc8fff2, c3: 0x2a6fe0, fin: 0x7affd9, pat: 'stripes', fat: 1.1, glow: 0x2affc8 },
  { id: 'starkoi', name: 'Starlight Koi', r: 3, cm: [80, 130], h: 0.24, c1: 0xb48cff, c2: 0xffffff, c3: 0xff7be8, fin: 0xe0c8ff, pat: 'patches', fat: 1.2, glow: 0xb06cff },
];
// Hard only: the thirteenth species. It is not in SPECIES, so it is never rolled and never swims in the school.
const LEGEND = { id: 'legend', name: 'Old Moonwhisker', r: 4, cm: [165, 190], h: 0.24, c1: 0x1f3f8f, c2: 0xbfeaff, c3: 0x8fe8ff, fin: 0x5cc8ff, pat: 'spots', fat: 1.3, whisk: true, glow: 0x3fa8ff, halo: 1.5 };
let legendTold = false;
const legendIsNext = () => getLevel() === 'hard' && !S.legend && (ROUND - roundT <= 120 || S.caught >= GOAL - 1);
const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const worldScale = cm => 0.6 + cm * 0.035;                    // length of the fish in world units
const weightKg = (sp, cm) => +((cm / 100) ** 3 * 11 * sp.fat).toFixed(2);

const stars = n => '★'.repeat(n) + '☆'.repeat(Math.max(0, 4 - n));
function finShape(pts) { const s = new THREE.Shape(); pts.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y)); s.closePath(); return new THREE.ShapeGeometry(s); }
function makeFish(sp) {
  const g = new THREE.Group(), H = sp.h, Wd = H * 0.6;
  const geo = new THREE.SphereGeometry(0.5, 22, 14), p = geo.attributes.position, n = p.count, ca = new Float32Array(n * 3);
  const c = new THREE.Color(), c1 = new THREE.Color(sp.c1), c2 = new THREE.Color(sp.c2), c3 = new THREE.Color(sp.c3);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), u = x + 0.5, f = 0.3 + 0.7 * ss(0, 0.5, u), yy = y * 2;
    p.setY(i, y * 2 * H * f); p.setZ(i, z * 2 * Wd * f);
    c.copy(c1).lerp(c2, clamp((-yy - 0.1) / 0.5, 0, 1));
    if (sp.pat === 'stripes' && yy > -0.25 && Math.sin(u * 26) > 0.5) c.lerp(c3, 0.85);
    else if (sp.pat === 'line' && Math.abs(yy - 0.05) < 0.12) c.lerp(c3, 0.8);
    else if (sp.pat === 'spots' && ((Math.sin(x * 91 + y * 57 + z * 43) * 43758.5) % 1 + 1) % 1 > 0.84) c.lerp(c3, 0.9);
    else if (sp.pat === 'patches') { const v = Math.sin(u * 10 + z * 14) + Math.sin(u * 6 - yy * 5 + 1); if (v > 0.7) c.lerp(c3, 1); else if (v < -1.2) c.copy(c3).lerp(c2, 0.5); }
    ca[i * 3] = c.r; ca[i * 3 + 1] = c.g; ca[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(ca, 3)); geo.computeVertexNormals();
  const glow = sp.glow ? new THREE.Color(sp.glow) : null;
  const body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.15, emissive: glow ?? 0x000000, emissiveIntensity: glow ? 0.6 : 0 }));
  body.castShadow = true;
  const finMat = new THREE.MeshStandardMaterial({ color: sp.fin, side: THREE.DoubleSide, roughness: 0.6, emissive: glow ?? 0x000000, emissiveIntensity: glow ? 0.5 : 0 });
  const tail = new THREE.Group(); tail.position.x = -0.46; tail.add(new THREE.Mesh(finShape([[0, 0], [-0.26, H * 1.5], [-0.17, 0], [-0.26, -H * 1.5]]), finMat));
  const dorsal = new THREE.Mesh(finShape([[0.12, 0], [-0.06, H * 0.95], [-0.26, 0]]), finMat); dorsal.position.y = H * 0.85;
  g.add(body, tail, dorsal);
  for (const s of [-1, 1]) {
    const pf = new THREE.Mesh(finShape([[0.05, 0], [-0.12, -H * 0.6], [-0.02, -H * 0.05]]), finMat); pf.position.set(0.18, -H * 0.35, s * Wd * 0.85); pf.rotation.y = s * 0.7; g.add(pf);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.028, H * 0.17), 8, 6), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    eye.position.set(0.36, H * 0.3, s * Wd * 0.6); const pu = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.016, H * 0.09), 6, 5), new THREE.MeshBasicMaterial({ color: 0x111111 }));
    pu.position.set(0.012, 0, s * 0.012); eye.add(pu); g.add(eye);
    if (sp.whisk) for (let k = 0; k < 2; k++) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.01, 0.2, 4), glow ? finMat : darkWood); w.rotation.z = Math.PI / 2 + 0.3; w.rotation.y = s * (0.5 + k * 0.5); w.position.set(0.5, -H * 0.1 - k * H * 0.12, s * Wd * 0.3); g.add(w); }
  }
  if (glow) { const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.8, fog: false })); spr.scale.setScalar(sp.halo ?? 2.4); g.add(spr); }
  g.userData = { tail, ph: Math.random() * 6 };
  return g;
}
const shadowGeo = {};
function makeShadow(sp, color = 0x00121a, op = 0.3) {
  const g = new THREE.Group(), H = sp.h;
  const geos = shadowGeo[sp.id] ??= [
    new THREE.ShapeGeometry(new THREE.Shape().absellipse(0, 0, 0.5, H * 0.95, 0, Math.PI * 2, false, 0), 16).rotateX(-Math.PI / 2),
    finShape([[-0.4, 0], [-0.68, H * 1.4], [-0.58, 0], [-0.68, -H * 1.4]]).rotateX(-Math.PI / 2)];
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false });
  for (const gg of geos) { const m = new THREE.Mesh(gg, mat); m.renderOrder = 2; g.add(m); }
  g.userData.mat = mat; g.userData.tail = g.children[1];
  return g;
}

// ---------- Ambient fish shadows ----------
const school = [];
const dockPt = new THREE.Vector2(0, 22);
function wander(f, dt, goal = null) {
  let want = f.ang;
  const r = Math.hypot(f.pos.x, f.pos.z), a = Math.atan2(f.pos.z, f.pos.x), lim = lakeR(a) - 9;
  const dd = Math.hypot(f.pos.x - dockPt.x, f.pos.z - dockPt.y);
  if (goal) want = Math.atan2(-(goal.z - f.pos.z), goal.x - f.pos.x);
  else if (r > lim || dd < 5) want = Math.atan2(r > lim ? f.pos.z : (f.pos.z - dockPt.y) * -1, r > lim ? -f.pos.x : f.pos.x - dockPt.x);
  else { f.wob += dt; want = f.ang + Math.sin(f.wob * f.wf) * 1.2; }
  let d = want - f.ang; d = Math.atan2(Math.sin(d), Math.cos(d));
  f.ang += clamp(d, -f.turn * dt, f.turn * dt);
  f.pos.x += Math.cos(f.ang) * f.speed * dt; f.pos.z -= Math.sin(f.ang) * f.speed * dt;
}
for (let i = 0; i < (LOW ? 6 : 11); i++) {
  const sp = pick(SPECIES.filter(s => s.r < 3 || Math.random() < 0.3)), g = makeShadow(sp, 0x00121a, 0.26);
  const a = rand(0, 6.28), r = rand(4, 28); g.scale.setScalar(worldScale(rand(sp.cm[0], sp.cm[1])) * 0.9); g.position.y = 0.04; scene.add(g);
  school.push({ g, sp, pos: new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r - 6), ang: rand(0, 6.28), speed: rand(0.6, 1.6), turn: rand(0.7, 1.4), wob: rand(0, 9), wf: rand(0.4, 0.9) });
}

// ---------- Player, rod, line, bobber ----------
const CHARS = ['character-male-a', 'character-female-a', 'character-male-c', 'character-female-b', 'character-male-e', 'character-female-d'];
const pl = new THREE.Group(); pl.position.copy(P0); scene.add(pl);
let hero = null, fisherId = null;
async function setFisher(id) {
  const h = fit(await model('mini-characters', id), 1.85, 'y'); h.rotation.y = 0;
  h.traverse(o => { if (o.isMesh) o.castShadow = true; });
  if (hero) pl.remove(hero);
  hero = h; fisherId = id; pl.add(hero); animate(hero, 'idle');
}
const rod = new THREE.Group(); rod.position.set(0.3, 1.0, 0.25); pl.add(rod);
const SEG = 6, SL = 3.1 / SEG, segs = [];
{
  let parent = rod;
  for (let i = 0; i < SEG; i++) {
    const s = new THREE.Group(); s.position.z = i ? SL : 0;
    const geo = new THREE.CylinderGeometry(0.02 + 0.03 * (1 - i / SEG), 0.025 + 0.035 * (1 - i / SEG), SL, 6); geo.rotateX(Math.PI / 2); geo.translate(0, 0, SL / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: i < 2 ? 0x3b2a1e : 0xd9a85a, roughness: 0.6 })); mesh.castShadow = true;
    s.add(mesh); parent.add(s); segs.push(s); parent = s;
  }
  const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 10), new THREE.MeshStandardMaterial({ color: 0xc9ccd4, metalness: 0.7, roughness: 0.3 })); reel.rotation.z = Math.PI / 2; reel.position.set(0.07, -0.04, 0.45); rod.add(reel);
}
const tip = new THREE.Object3D(); tip.position.z = SL; segs[SEG - 1].add(tip);
const LINE_N = 26, linePos = new Float32Array(LINE_N * 3), lineGeo = new THREE.BufferGeometry();
lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xfff6e0, transparent: true, opacity: 0.9 })); line.frustumCulled = false; scene.add(line);
const bobber = new THREE.Group();
{
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xff3b30, roughness: 0.4 }));
  const bot = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 5), new THREE.MeshStandardMaterial({ color: 0xffd24d })); stem.position.y = 0.3;
  bobber.add(top, bot, stem); bobber.scale.setScalar(1.8); bobber.visible = false; line.visible = false; scene.add(bobber);
}
const reticle = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.05, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xfff1a0, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
reticle.renderOrder = 3; reticle.visible = false; scene.add(reticle);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), tipW = new THREE.Vector3();
function drawLine(a, b, sag) {
  for (let i = 0; i < LINE_N; i++) { const t = i / (LINE_N - 1); _a.lerpVectors(a, b, t); _a.y -= sag * 4 * t * (1 - t); linePos[i * 3] = _a.x; linePos[i * 3 + 1] = _a.y; linePos[i * 3 + 2] = _a.z; }
  lineGeo.attributes.position.needsUpdate = true;
}
const fwdOf = (a, out = new THREE.Vector3()) => out.set(Math.sin(a), 0, -Math.cos(a));

// ---------- Scenery ----------
const land = (x, z, minH = 0.5) => terrainH(x, z) > minH && !(Math.abs(x) < 8 && z > 17 && z < 48) && !(x > 4 && x < 22 && z > 34 && z < 50);
const placed = [];
const sceneryPromise = (async () => {
  const M = async (k, n) => { try { return await model(k, n); } catch (e) { console.warn('missing', n); return null; } };
  const names = ['tree_default', 'tree_oak', 'tree_detailed', 'tree_fat', 'tree_tall', 'tree_oak_fall', 'tree_default_fall', 'tree_detailed_fall', 'tree_cone', 'tree_pineTallA_detailed', 'tree_pineRoundC', 'tree_cone_fall'];
  const trees = (await Promise.all(names.map(n => M('nature-kit', n)))).filter(Boolean);
  const rocksN = ['rock_largeA', 'rock_largeC', 'rock_largeE', 'stone_largeB', 'rock_smallA', 'stone_smallC', 'rock_tallB'];
  const rocks = (await Promise.all(rocksN.map(n => M('nature-kit', n)))).filter(Boolean);
  const flowersN = ['flower_redA', 'flower_yellowB', 'flower_purpleA', 'plant_bushLarge', 'plant_bushDetailed', 'grass_large', 'mushroom_redGroup'];
  const flowers = (await Promise.all(flowersN.map(n => M('nature-kit', n)))).filter(Boolean);
  const cliffs = (await Promise.all(['cliff_large_rock', 'cliff_halfCorner_rock', 'cliff_rock', 'cliff_block_rock'].map(n => M('nature-kit', n)))).filter(Boolean);
  const put = (o, x, z, dy = 0, ry = rand(0, 6.28)) => { o.position.set(x, terrainH(x, z) + dy, z); o.rotation.y = ry; scene.add(o); placed.push(o); return o; };
  // trees all around the lake, thicker with distance
  let n = 0; const want = LOW ? 55 : 120;
  while (n < want && trees.length) {
    const a = rand(0, 6.28), d = rand(3, 70), r = lakeR(a) + d, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!land(x, z, 0.6)) continue;
    put(fit(pick(trees).clone(), rand(6, 13) * (1 + d / 120)), x, z); n++;
  }
  // shoreline rocks half sunk
  for (let i = 0; i < (LOW ? 18 : 40) && rocks.length; i++) {
    const a = rand(0, 6.28), r = lakeR(a) + rand(-3, 3), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 5 && z > 17) continue;
    put(fit(pick(rocks).clone(), rand(1.2, 3.8), 'max'), x, z, -0.25);
  }
  // flowers and bushes on the beach
  for (let i = 0; i < (LOW ? 30 : 90) && flowers.length; i++) {
    const a = rand(0, 6.28), r = lakeR(a) + rand(1, 14), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!land(x, z, 0.25)) continue; put(fit(pick(flowers).clone(), rand(0.7, 1.8)), x, z);
  }
  // cliffs across the lake: two small groups, so the mountains and the sunset show between them
  for (const deg of [212, 222, 308, 318]) {
    if (!cliffs.length) break;
    const a = deg * Math.PI / 180 + rand(-0.04, 0.04), r = lakeR(a) + rand(4, 9), x = Math.cos(a) * r, z = Math.sin(a) * r;
    put(fit(pick(cliffs).clone(), rand(6, 10), 'max'), x, z, -1.5, Math.atan2(-x, -z) + rand(-0.3, 0.3));
  }
  // camp near the dock root
  const camp = [['campfire_logs', 2.0, 'max', 9, 41.5], ['tent_detailedOpen', 5, 'max', 15, 43.5], ['tent_smallOpen', 3.6, 'max', 7, 46], ['log_stackLarge', 2.2, 'max', 4.5, 45], ['stump_roundDetailed', 1.0, 'y', 11, 40], ['stump_round', 0.9, 'y', 7, 39.5]];
  for (const [nm, sz, ax, x, z] of camp) { const o = await M('nature-kit', nm); if (o) put(fit(o, sz, ax), x, z, 0, nm.startsWith('tent') ? Math.PI + 0.4 * (x > 10 ? 1 : -1) : rand(0, 6)); }
  // dock props
  const barrel = await M('pirate-kit', 'barrel'), crate = await M('pirate-kit', 'crate');
  if (barrel) { const o = fit(barrel, 1.1); o.position.set(2.0, DOCK_Y, 29); scene.add(o); }
  if (crate) { const o = fit(crate, 0.9, 'y'); o.position.set(-1.9, DOCK_Y, 31); o.rotation.y = 0.4; scene.add(o); }
  // canoe moored beside the dock
  const canoe = await M('nature-kit', 'canoe'), paddle = await M('nature-kit', 'canoe_paddle');
  if (canoe) { const c = fit(canoe, 4.6, 'max'); c.position.set(-3.6, 0.02, 28); c.rotation.y = Math.PI / 2 + 0.08; scene.add(c); canoeObj = c;
    if (paddle) { const p = fit(paddle, 2.2, 'max'); p.position.set(0, 0.3, 0); p.rotation.set(0.1, 0.5, 1.3); c.add(p); } }
  // lily pads
  const lilies = (await Promise.all(['lily_large', 'lily_small'].map(n => M('nature-kit', n)))).filter(Boolean);
  for (let i = 0; i < (LOW ? 10 : 24) && lilies.length; i++) {
    const a = rand(0, 6.28), r = lakeR(a) - rand(2.5, 8), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 6 && z > 14) continue;
    const o = fit(pick(lilies).clone(), rand(1.3, 2.4), 'max'); o.position.set(x, 0.03, z); o.rotation.y = rand(0, 6); scene.add(o);
  }
})();
let canoeObj = null;
// campfire flame + light
const flame = new THREE.Mesh(new THREE.ConeGeometry(0.4, 1.3, 7), new THREE.MeshBasicMaterial({ color: 0xff9a2a, transparent: true, opacity: 0.9, toneMapped: false }));
flame.position.set(9, terrainH(9, 41.5) + 0.7, 41.5); scene.add(flame);
const fireLight = new THREE.PointLight(0xff8a30, 1.5, 22, 1.6); fireLight.position.set(9, terrainH(9, 41.5) + 1.4, 41.5); scene.add(fireLight);

// ---------- Birds, dragonflies, fireflies ----------
const birds = [];
const wingGeo = new THREE.ShapeGeometry(new THREE.Shape([[0.15, 0], [-0.15, 0], [-0.4, 1.3], [-0.05, 1.1]].map(([x, y]) => new THREE.Vector2(x, y)))).rotateX(-Math.PI / 2);
const birdMat = new THREE.MeshBasicMaterial({ color: 0x2a2830, side: THREE.DoubleSide, fog: false });
for (let i = 0; i < (LOW ? 3 : 7); i++) {
  const g = new THREE.Group(), body = new THREE.Mesh(new THREE.SphereGeometry(0.25, 6, 5), birdMat); body.scale.set(1.5, 0.5, 0.5);
  const wl = new THREE.Mesh(wingGeo, birdMat), wr = new THREE.Mesh(wingGeo, birdMat); wr.scale.z = -1; g.add(body, wl, wr); g.scale.setScalar(2.6); scene.add(g);
  birds.push({ g, wl, wr, a: rand(0, 6.28), R: rand(70, 120), h: rand(35, 65), sp: rand(0.05, 0.09), ph: rand(0, 6) });
}
const dflies = [];
for (let i = 0; i < (LOW ? 2 : 5); i++) {
  const g = new THREE.Group(), body = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.02, 0.6, 5).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: i % 2 ? 0x2fe0c8 : 0xff5a4a, emissive: i % 2 ? 0x108070 : 0x802010, emissiveIntensity: 0.8 }));
  const wm = new THREE.MeshBasicMaterial({ color: 0xcff6ff, transparent: true, opacity: 0.45, side: THREE.DoubleSide }), ws = [];
  for (const [x, z] of [[0.12, 0.18], [0.12, -0.18], [-0.02, 0.18], [-0.02, -0.18]]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.38).rotateX(-Math.PI / 2), wm); w.position.set(x, 0.03, z * 0.9); w.geometry.translate(0, 0, z > 0 ? 0.19 : -0.19); g.add(w); ws.push(w); }
  g.add(body); g.scale.setScalar(1.3); scene.add(g);
  dflies.push({ g, ws, goal: new THREE.Vector3(rand(-14, 14), rand(1.2, 3), rand(14, 36)), wait: 0, vel: new THREE.Vector3() });
  g.position.copy(dflies[i].goal);
}
const FF = LOW ? 35 : 80, ffBase = [], ffPos = new Float32Array(FF * 3), ffSize = new Float32Array(FF), ffGeo = new THREE.BufferGeometry();
for (let i = 0; i < FF; i++) ffBase.push([rand(-30, 30), rand(0.6, 4.5), rand(8, 50), rand(0, 6)]);
ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3)); ffGeo.setAttribute('size', new THREE.BufferAttribute(ffSize, 1));
const ffMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uAmt: { value: 0 }, uPx: pointScale },
  vertexShader: 'attribute float size; uniform float uAmt, uPx; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = size*uAmt*260.*uPx/-mv.z; gl_Position = projectionMatrix*mv; }',
  fragmentShader: 'void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard; gl_FragColor = vec4(vec3(1.,.85,.3)*(1.-d*2.)*2.5, 1.-d*2.); }' });
const fireflies = new THREE.Points(ffGeo, ffMat); fireflies.frustumCulled = false; scene.add(fireflies);

// ---------- Day cycle: golden hour -> dusk ----------
const K = { sunC: [0xffc27a, 0xff7a4a], skyTop: [0x4f86c6, 0x1b2358], skyBot: [0xffc98a, 0xe0687e], hemiS: [0xffd9a8, 0x7078b8], hemiG: [0x4a5a3a, 0x2a2a3a],
  shallow: [0x3fa89a, 0x2b5d82], deep: [0x14506b, 0x0b1c3d], cloud: [0xffe0c0, 0x9a6a88] };
const cA = new THREE.Color(), cB = new THREE.Color(), cTop = new THREE.Color(), cBot = new THREE.Color();
const mixC = (out, key, t) => out.set(K[key][0]).lerp(cB.set(K[key][1]), t);
const sunDirV = new THREE.Vector3();
let dayT = +(params.get('t') || 0);
function applyDay(t) {
  mixC(cTop, 'skyTop', t); mixC(cBot, 'skyBot', t); world.setSky(cTop, cBot);
  const el = lerp(0.26, 0.03, t);
  sunDirV.set(-0.7 * Math.cos(el), Math.sin(el), -0.7 * Math.cos(el)).normalize();
  const le = Math.max(el, 0.13), ld = new THREE.Vector3(-0.7 * Math.cos(le), Math.sin(le), -0.7 * Math.cos(le)).normalize();
  world.sun.position.set(0, 0, 28).addScaledVector(ld, 90); world.sun.target.position.set(0, 0, 28); world.sun.target.updateMatrixWorld();
  mixC(world.sun.color, 'sunC', t); world.sun.intensity = lerp(2.7, 1.1, t);
  mixC(world.hemi.color, 'hemiS', t); mixC(world.hemi.groundColor, 'hemiG', t); world.hemi.intensity = lerp(0.9, 0.6, t);
  waterU.uSun.value.copy(sunDirV); mixC(waterU.uSunCol.value, 'sunC', t).multiplyScalar(1.3);
  mixC(waterU.uShallow.value, 'shallow', t); mixC(waterU.uDeep.value, 'deep', t); waterU.uSkyTop.value.copy(cTop); waterU.uSkyHor.value.copy(cBot); waterU.uFog.value.copy(cBot);
  mixC(cloudMat.color, 'cloud', t);
  sunSprite.position.copy(camera.position).addScaledVector(sunDirV, 900); sunSprite.material.color.copy(world.sun.color).multiplyScalar(1.8);
  const dusk = ss(0.35, 0.9, t);
  lampLight.intensity = dusk * 9; fireLight.intensity = 1.5 + dusk * 9 + Math.sin(performance.now() * 0.02) * 0.4; ffMat.uniforms.uAmt.value = ss(0.4, 0.85, t);
  for (const l of lamps) l.material.emissiveIntensity = 0.4 + dusk * 4;
}
// ---------- UI helpers ----------
const hintEl = $('hint'), powerEl = $('power'), fightEl = $('fight'), cardEl = $('card');
const setHint = (txt, hot = false) => { if (hintEl.textContent !== txt) hintEl.textContent = txt; hintEl.classList.toggle('hot', hot); };
const holdWord = input.touch ? 'tap & hold' : 'hold SPACE';
const JKEY = 'rg.fishing.journal';
const journal = (() => { try { return JSON.parse(localStorage.getItem(JKEY) || '{}'); } catch { return {}; } })();
const saveJ = () => { try { localStorage.setItem(JKEY, JSON.stringify(journal)); } catch { } };
function renderJournal() {
  const all = getLevel() === 'hard' || journal[LEGEND.id] ? [...SPECIES, LEGEND] : SPECIES;
  const got = all.filter(s => journal[s.id]).length;
  $('jsub').textContent = `${got} / ${all.length} species discovered`;
  $('jgrid').innerHTML = all.map(s => {
    const j = journal[s.id], R = RARITY[s.r], hex = n => '#' + n.toString(16).padStart(6, '0');
    return `<div class="jc ${j ? '' : 'unk'}"><div class="sw" style="background:linear-gradient(135deg,${hex(s.c1)},${hex(s.c3)})">${j ? '' : '?'}</div>
      <b>${j ? s.name : '???'}</b><div class="rr" style="color:${R.color}">${R.name}</div>
      <div class="ss">${j ? `Caught ×${j.n} · best ${j.cm} cm` : `${s.cm[0]}–${s.cm[1]} cm`}</div></div>`;
  }).join('');
}
function toggleJournal(force) {
  if (document.querySelector('.rg-overlay') || state === 'intro' || state === 'over') return;
  const open = force ?? !$('journal').classList.contains('show');
  if (open) renderJournal();
  $('journal').classList.toggle('show', open); world.paused = open;
}
$('jbtn').onclick = () => toggleJournal(); $('jclose').onclick = () => toggleJournal(false);
addEventListener('keydown', e => { if (e.code === 'KeyJ') toggleJournal(); else if (e.code === 'Escape') toggleJournal(false); });

// ---------- Game state ----------
let state = 'intro', aim = 0, aimVis = 0, power = 0, powDir = 1, castDist = 12, castT = 0, castDur = 1, armed = false, tState = 0;
let roundT = 0, endQueued = false, rodPitch = -0.75, rodBend = 0.1, weatherShown = false;
const S = { legend: false, caught: 0, kg: 0, score: 0, rarest: null, biggest: null };
const bobPos = new THREE.Vector3(), castStart = new THREE.Vector3(), castEnd = new THREE.Vector3(), fishPos = new THREE.Vector3();
let target = null, bt = null, f = null, show = null, hookFish = null;

const setState = s => { state = s; tState = 0; input.clearPresses(); ptr.hit = false; };
const playAnim = (name, back = 0) => { if (!hero) return; animate(hero, name); if (back) setTimeout(() => state !== 'catching' && state !== 'showcase' && animate(hero, 'idle'), back * 1000); };
const tipWorld = () => { pl.updateMatrixWorld(true); return tip.getWorldPosition(tipW); };

function rollFish(dist) {
  if (legendIsNext()) { const cm = Math.round(rand(LEGEND.cm[0], LEGEND.cm[1])); return { sp: LEGEND, cm, kg: weightKg(LEGEND, cm), r: LEGEND.r, scale: worldScale(cm) }; }
  const lk = 1 + quiz.stats.streak * 0.22, far = clamp((dist - 6) / 24, 0, 1);
  const base = byLevel([58, 28, 11, 2.2], [58, 28, 11, 2.2], [45, 30, 18, 5]);
  const w = [base[0], base[1] * (1 + far * 0.4), base[2] * lk * (1 + far * 0.8), base[3] * lk * lk * (1 + far * 1.5)];
  let x = Math.random() * w.reduce((a, b) => a + b), r = 0; while (r < 3 && x > w[r]) { x -= w[r]; r++; }
  const sp = pick(SPECIES.filter(s => s.r === r)), cm = Math.round(lerp(sp.cm[0], sp.cm[1], Math.pow(Math.random(), 1.4)));
  return { sp, cm, kg: weightKg(sp, cm), r, scale: worldScale(cm) };
}
const FIGHT = [
  { str: 0.5, every: 4.2, dur: 1.1, gw: 0.4, rate: 0.22, q: [0.55] }, { str: 0.6, every: 3.6, dur: 1.3, gw: 0.34, rate: 0.18, q: [0.6] },
  { str: 0.75, every: 3.0, dur: 1.5, gw: 0.28, rate: 0.15, q: [0.7, 0.35] }, { str: 0.9, every: 2.5, dur: 1.7, gw: 0.24, rate: 0.12, q: [0.78, 0.55, 0.3] },
  { str: 0.9, every: 2.5, dur: 1.7, gw: 0.24, rate: 0.12, q: [0.85, 0.65, 0.45, 0.2] }, // Lake Legend
];

// ----- casting -----
function startCast() {
  if (power < 0.1) { toast('Hold longer to cast!', { size: 'small' }); setState('idle'); armed = false; return; }
  castDist = 6 + power * 24; castStart.copy(tipWorld()); fwdOf(aim, castEnd).multiplyScalar(castDist).add(P0).setY(0); castEnd.y = 0.08;
  castT = 0; castDur = 0.5 + castDist * 0.02; bobPos.copy(castStart); bobber.visible = line.visible = true; reticle.visible = false; powerEl.style.display = 'none';
  setState('cast'); sfx('whoosh'); playAnim('interact-right', 0.7); rodPitch = -0.1; shake(0.12);
}
function landBobber() {
  bobPos.copy(castEnd); fx.burst(bobPos.clone().setY(0.1), { color: 0xcfeeff, count: 40, speed: 5, size: 0.28, life: 0.7, gravity: 12 });
  addRipple(bobPos.x, bobPos.z, 1.2); sfx('splash');
  const fi = rollFish(castDist); target = { ...fi, shadow: null };
  const gold = fi.r === 4 ? 0x7be0ff : fi.r === 3 ? 0xffd24d : 0x00121a, sh = makeShadow(fi.sp, gold, fi.r >= 3 ? 0.55 : 0.34); sh.scale.setScalar(fi.scale * 0.9); sh.position.y = 0.045; scene.add(sh);
  const a = rand(0, 6.28); target.shadow = sh; target.pos = new THREE.Vector3(bobPos.x + Math.cos(a) * 11, 0, bobPos.z + Math.sin(a) * 11); target.ang = a + Math.PI;
  const r2 = Math.hypot(target.pos.x, target.pos.z), lim = lakeR(Math.atan2(target.pos.z, target.pos.x)) - 4; if (r2 > lim) target.pos.multiplyScalar(lim / r2);
  Object.assign(target, { speed: 3.2, turn: 2.6, wob: 0, wf: 1 });
  bt = { phase: 'approach', t: 0, n: 2 + (Math.random() < 0.5 ? 1 : 0), nt: 0, dip: 0, phi: rand(0, 6) };
  setState('wait');
  if (fi.r === 4) toast('The Lake Legend is here!', { size: 'small', color: '#7be0ff', ms: 1800 });
  else if (fi.r === 3) toast('Something HUGE is circling…', { size: 'small', color: '#ffd24d' });
  else if (fi.r === 2) toast('A big shadow approaches…', { size: 'small', color: '#9ccfff' });
}
function cancelLine(msg) {
  if (target) { scene.remove(target.shadow); target = null; }
  if (msg) toast(msg, { size: 'small' });
  bobber.visible = line.visible = false; sfx('whoosh'); rodPitch = -0.75; setState('idle'); armed = false;
}
function updateWait(dt, t) {
  bt.t += dt;
  const tp = target.pos, bx = bobPos.x, bz = bobPos.z, dist = Math.hypot(tp.x - bx, tp.z - bz);
  let bobDip = 0;
  if (bt.phase === 'approach') {
    wander(target, dt, bobPos); target.speed = lerp(3.2, 1.2, ss(8, 2, dist));
    if (dist < 2.2) { bt.phase = 'circle'; bt.t = 0; setHint('Something is sniffing the bobber… stay still!'); }
  } else if (bt.phase === 'circle') {
    bt.phi += dt * 1.7; const r = lerp(2.0, 0.7, ss(0, 1.8, bt.t));
    const nx = bx + Math.cos(bt.phi) * r, nz = bz + Math.sin(bt.phi) * r; target.ang = Math.atan2(-(nz - tp.z), nx - tp.x); tp.x = nx; tp.z = nz;
    if (bt.t > 1.8) { bt.phase = 'nibble'; bt.t = 0; bt.nt = 0.4; }
  } else if (bt.phase === 'nibble') {
    bt.phi += dt * 1.2; tp.x = bx + Math.cos(bt.phi) * 0.5; tp.z = bz + Math.sin(bt.phi) * 0.5; target.ang = bt.phi + Math.PI * 1.5;
    bt.nt -= dt;
    if (bt.nt <= 0 && bt.n > 0) { bt.n--; bt.dip = 0.4; bt.nt = rand(0.9, 1.5); sfx('tick'); addRipple(bx, bz, 0.5); fx.burst(bobPos.clone().setY(0.1), { color: 0xcfeeff, count: 8, speed: 2, size: 0.15, life: 0.4 }); shake(0.04); }
    if (bt.n === 0 && bt.nt <= -0.2 + 0.5) { startBite(); return; }
    setHint('Steady… wait for the real bite!');
  }
  if (bt.dip > 0) { bt.dip -= dt; bobDip = Math.sin(ss(0, 0.4, 0.4 - bt.dip) * Math.PI) * 0.16; }
  target.shadow.position.set(tp.x, 0.045, tp.z); target.shadow.rotation.y = target.ang;
  target.shadow.userData.tail.rotation.y = Math.sin(t * 9) * 0.5;
  bobPos.y = 0.07 + Math.sin(t * 2.2) * 0.02 - bobDip;
  if (bt.phase !== 'nibble') setHint(bt.phase === 'circle' ? 'Something is sniffing the bobber… stay still!' : 'Waiting for a bite…  (press to reel in)');
  if (pressed()) cancelLine(bt.phase === 'nibble' ? 'Too early! You spooked it.' : 'Reeled in.');
}
function startBite() {
  bt.phase = 'bite'; bt.t = 0; setState('bite'); addRipple(bobPos.x, bobPos.z, 1.6); sfx('hit'); sfx('coin'); shake(0.3);
  fx.burst(bobPos.clone().setY(0.2), { color: 0xffffff, count: 36, speed: 6, size: 0.3, life: 0.7, gravity: 12 });
  toast('!', { size: 'huge', color: '#ffec5c', ms: 700 }); setHint('BITE!  Press NOW!', true);
}
function updateBite(dt, t) {
  bt.t += dt; bobPos.y = -0.25 + Math.sin(t * 40) * 0.04; if (Math.random() < dt * 8) addRipple(bobPos.x, bobPos.z, 0.5);
  target.shadow.position.set(bobPos.x, 0.045, bobPos.z); target.shadow.userData.tail.rotation.y = Math.sin(t * 25) * 0.6;
  if (pressed()) { hookIt(); return; }
  if (bt.t > byLevel(2, 1.3, 0.9)) { toast('It got away…', { size: 'small' }); sfx('wrong'); if (hero) playAnim('emote-no', 1.2); cancelLine(); }
}

// ----- the fight -----
function hookIt() {
  const tg = target; scene.remove(tg.shadow); target = null; const R = FIGHT[tg.r];
  const mesh = makeFish(tg.sp); mesh.scale.setScalar(tg.scale); scene.add(mesh);
  f = { ...tg, ...R, gw: R.gw * byLevel(1.3, 1, 0.85), str: R.str * byLevel(0.75, 1, 1.2), mesh, D: 1, T: 0.5, strain: 0, pend: 0, qi: 0, wrong: 0, asking: false, qcool: 1.5, surgeT: 0, nextSurge: 2.2, leapT: 9, ph: Math.random() * 6, lastTick: 0, gC: 0.52, base: 0, hold: 0 };
  f.base = Math.atan2(bobPos.x - P0.x, -(bobPos.z - P0.z)); f.angOff = 0; fishPos.set(bobPos.x, -0.3, bobPos.z); mesh.position.copy(fishPos);
  setState('fight'); sfx('power'); shake(0.35); toast(f.r === 4 ? 'LAKE LEGEND!' : f.r >= 2 ? 'BIG ONE!' : 'Hooked!', { size: 'big' });
  fx.burst(bobPos.clone().setY(0.2), { color: 0xffffff, count: 50, speed: 7, size: 0.35, life: 0.8, gravity: 12 }); addRipple(bobPos.x, bobPos.z, 1.8);
  rodPitch = -1.2; playAnim('interact-right'); fightEl.style.display = 'block'; document.body.classList.add('fighting'); $('rarlbl').textContent = RARITY[f.r].name; $('rarlbl').style.color = RARITY[f.r].color;
  document.querySelectorAll('#dbar .q').forEach(e => e.remove());
  f.q.forEach(th => { const q = document.createElement('span'); q.className = 'q'; q.textContent = '?'; q.style.left = (1 - th) * 100 + '%'; $('dbar').append(q); });
  const gw = f.gw; f.gw = gw;
}
function gZone() { const c = f.gC + (f.r >= 2 ? Math.sin(roundT * 0.9 + f.ph) * 0.09 : 0); return [clamp(c - f.gw / 2, 0.05, 0.9), clamp(c + f.gw / 2, 0.1, 0.95)]; }
async function askQuestion() {
  f.asking = true; f.qi++;
  const res = await quiz.ask({ title: `${RARITY[f.r].name} fish on the line!`, reward: 'Right answer = a BIG reel boost. Wrong = it runs!' });
  f.asking = false; f.qcool = 1.2; if (state !== 'fight') return;
  const p = fishPos.clone().setY(0.1);
  if (res.correct) {
    f.pend += 0.26; f.T = 0.52; sfx('power'); shake(0.4); toast('REEL BOOST!', { size: 'small', color: '#7dffb0' }); rodPitch = -0.95;
    fx.burst(p, { color: 0x7dffb0, count: 50, speed: 8, size: 0.35, life: 0.9, gravity: 6 }); fx.burst(p, { color: 0xffffff, count: 30, speed: 6, size: 0.3, life: 0.7, gravity: 12 });
  } else {
    f.pend -= 0.2; f.wrong++; sfx('hit'); shake(0.3); f.surgeT = 1.2; fx.burst(p, { color: 0xffffff, count: 30, speed: 6, size: 0.3, life: 0.7, gravity: 12 });
    const left = byLevel(3, 2, 2) - f.wrong; // misses before a big fish escapes
    if (f.r >= 2 && left <= 0) { loseFish('The fish broke free!'); return; }
    toast('It ran!' + (f.r >= 2 && left === 1 ? '  (one more miss = gone)' : ''), { size: 'small', color: '#ff8a7a' });
  }
}
function updateFight(dt, t) {
  f.qcool -= dt; roundT += 0; f.hold = held() ? Math.min(1, f.hold + dt * 4) : Math.max(0, f.hold - dt * 4);
  const hd = held();
  // fish behaviour: surges pull hard
  if (f.surgeT > 0) f.surgeT -= dt;
  else { f.nextSurge -= dt; if (f.nextSurge <= 0) { f.surgeT = f.dur; f.nextSurge = f.every * rand(0.8, 1.2); sfx('whoosh'); shake(0.12); if (f.r >= 1 && Math.random() < 0.6) f.leapT = 0; fx.burst(fishPos.clone().setY(0.1), { color: 0xcfeeff, count: 20, speed: 4, size: 0.25, life: 0.5, gravity: 12 }); } }
  const surge = f.surgeT > 0;
  f.T = clamp(f.T + (hd ? 0.75 : -0.6) * dt + (surge ? f.str * 0.6 * dt : 0) + Math.sin(t * 3 + f.ph) * 0.05 * dt, 0, 1);
  const [lo, hi] = gZone(), inG = f.T >= lo && f.T <= hi;
  if (inG) f.D -= f.rate * (hd ? 1 : 0.35) * dt;
  else if (f.T < lo) f.D += 0.035 * dt; else { f.strain += dt / byLevel(4, 2.6, 2); f.D += 0.02 * dt; }
  if (!hd && surge) f.D += 0.05 * dt;
  if (f.T <= hi) f.strain = Math.max(0, f.strain - dt * (inG ? 0.5 : 0.25));
  if (hd && inG && t - f.lastTick > 0.16) { f.lastTick = t; sfx('tick'); }
  const step = Math.sign(f.pend) * Math.min(Math.abs(f.pend), dt * 0.5); f.pend -= step; f.D -= step;
  f.D = clamp(f.D, 0, 1);
  if (f.qi < f.q.length && f.qcool <= 0 && (f.D <= f.q[f.qi] || f.D <= 0.05)) { f.D = Math.max(f.D, 0.05); askQuestion(); return; }
  if (f.strain >= 1) { loseFish('Line snapped!'); return; }
  if (f.D <= 0 && f.qi >= f.q.length) { landFish(); return; }
  // fish position
  const surgeSwing = surge ? Math.sin(t * 6) * 0.25 : 0, swing = Math.sin(t * 0.9 + f.ph) * 0.35 * (0.4 + 0.6 * f.D) + surgeSwing;
  const rad = lerp(4.4, castDist, f.D), ang = f.base + swing;
  let leap = 0; if (f.leapT < 0.8) { f.leapT += dt; leap = Math.sin(Math.PI * f.leapT / 0.8) * (0.8 + f.scale * 0.25); if (f.leapT >= 0.8) { fx.burst(fishPos.clone().setY(0.1), { color: 0xcfeeff, count: 30, speed: 5, size: 0.3, life: 0.6, gravity: 12 }); sfx('splash'); addRipple(fishPos.x, fishPos.z, 1); } }
  _b.set(P0.x + Math.sin(ang) * rad, -0.35 + leap, P0.z - Math.cos(ang) * rad);
  _a.copy(_b).sub(fishPos); fishPos.lerp(_b, clamp(dt * 8, 0, 1));
  const m = f.mesh; m.position.copy(fishPos);
  const hd2 = Math.atan2(-(fishPos.z - P0.z), fishPos.x - P0.x); m.rotation.set(0, hd2 + Math.sin(t * 5 + f.ph) * (surge ? 0.7 : 0.25), (leap > 0.1 ? 0.5 : 0) + Math.sin(t * 3) * 0.08);
  m.userData.tail.rotation.y = Math.sin(t * (surge ? 24 : 12) + f.ph) * (surge ? 0.8 : 0.4);
  if (surge && Math.random() < dt * 14) { fx.burst(fishPos.clone().setY(0.05), { color: 0xcfeeff, count: 5, speed: 3, size: 0.2, life: 0.4, gravity: 10 }); addRipple(fishPos.x + rand(-0.5, 0.5), fishPos.z + rand(-0.5, 0.5), 0.4); }
  bobPos.set(fishPos.x, 0.05, fishPos.z).lerp(P0, 0.06).setY(0.05 + Math.sin(t * 8) * 0.03);
  // UI
  $('tbar').style.setProperty('--lo', lo * 100 + '%'); $('tbar').style.setProperty('--hi', hi * 100 + '%'); $('tneedle').style.left = f.T * 100 + '%';
  $('tbar').classList.toggle('danger', f.T > hi && f.strain > 0.3); $('dfill').style.width = (1 - f.D) * 100 + '%';
  $('strain').style.opacity = f.strain > 0.03 ? 1 : 0; $('sfill').style.width = clamp(f.strain, 0, 1) * 100 + '%';
  $('surge').textContent = surge ? 'FISH IS PULLING — ease off!' : '';
  document.querySelectorAll('#dbar .q').forEach((e, i) => e.classList.toggle('done', i < f.qi));
  setHint(hd ? 'Reeling…  release to ease off' : 'HOLD to reel  ·  keep the needle in the GREEN');
  rodBend = f.T;
}
function endFightUI() { fightEl.style.display = 'none'; document.body.classList.remove('fighting'); }
function loseFish(msg) {
  const lost = f; f = null; endFightUI(); setState('lost'); sfx('lose'); shake(0.4);
  toast(msg, { size: 'big', color: '#ff8a7a' }); playAnim('emote-no', 1.4); rodPitch = -0.4; lostFish = lost;
}
let lostFish = null;
function updateLost(dt, t) {
  const m = lostFish.mesh; m.position.x += Math.sign(m.position.x - P0.x || 1) * dt * 0.5; m.position.z -= dt * 6; m.position.y = lerp(m.position.y, -0.8, dt * 3); m.scale.multiplyScalar(1 - dt * 0.4);
  m.userData.tail.rotation.y = Math.sin(t * 20) * 0.7; drawLine(tipWorld(), bobPos, 1.0);
  if (tState > 1.5) { scene.remove(m); lostFish = null; cancelLine(); }
}

// ----- landing + showcase -----
function landFish() {
  show = { f, from: fishPos.clone(), to: P0.clone().addScaledVector(fwdOf(aimVis, _a), 1.7).setY(P0.y + 2.4), t: 0, card: false };
  hookFish = f; f = null; endFightUI(); setState('catching'); sfx('splash'); shake(0.35);
  fx.burst(fishPos.clone().setY(0.1), { color: 0xffffff, count: 70, speed: 8, size: 0.4, life: 1.0, gravity: 12 }); addRipple(fishPos.x, fishPos.z, 2);
  playAnim('pick-up', 1.0); rodPitch = -1.3; bobber.visible = false;
}
function updateCatching(dt, t) {
  const s = show; s.t += dt; const k = clamp(s.t / 0.95, 0, 1), m = s.f.mesh;
  m.position.lerpVectors(s.from, s.to, k); m.position.y = lerp(s.from.y, s.to.y, k) + Math.sin(Math.PI * k) * 3.2;
  m.rotation.set(0, m.rotation.y + dt * 8 * (1 - k), Math.sin(k * Math.PI) * 0.9); m.userData.tail.rotation.y = Math.sin(t * 30) * 0.7;
  const sc = lerp(s.f.scale, clamp(s.f.scale, 1.3, 2.2), k); m.scale.setScalar(sc);
  drawLine(tipWorld(), m.position, 0.2);
  if (k >= 1) {
    const F = s.f, R = RARITY[F.r];
    S.caught++; S.kg += F.kg; S.score += Math.round(F.kg * 20) + [10, 40, 120, 400, 1000][F.r]; if (F.r === 4) S.legend = true;
    if (!S.rarest || F.r > S.rarest.r || (F.r === S.rarest.r && F.cm > S.rarest.cm)) S.rarest = F;
    if (!S.biggest || F.kg > S.biggest.kg) S.biggest = F;
    const fresh = !journal[F.sp.id]; const j = journal[F.sp.id] ??= { n: 0, cm: 0, kg: 0 }; j.n++; j.cm = Math.max(j.cm, F.cm); j.kg = Math.max(j.kg, F.kg); saveJ();
    cardEl.style.setProperty('--rc', R.color);
    cardEl.innerHTML = `<div class="rar">${R.name}</div><div class="nm">${F.sp.name}</div><div class="st">${stars(R.stars)}</div>
      <div class="meta"><div>${F.cm} cm<small>length</small></div><div>${F.kg} kg<small>weight</small></div></div>${fresh ? '<div class="new">NEW SPECIES!</div>' : ''}<div class="go">${input.touch ? 'Tap' : 'Press SPACE'} to continue</div>`;
    cardEl.classList.add('show'); cardEl.style.display = 'block';
    sfx(F.r >= 2 ? 'win' : 'correct'); playAnim('emote-yes', 2.5);
    fx.burst(m.position, { color: parseInt(R.color.slice(1), 16), count: 40 + F.r * 30, speed: 6 + F.r, size: 0.35, life: 1.2, gravity: 3 });
    if (F.r >= 3) { shake(0.4); toast(F.r === 4 ? 'LAKE LEGEND!' : 'LEGENDARY!', { size: 'big', color: R.color }); }
    setState('showcase');
  }
}
function updateShowcase(dt, t) {
  const m = show.f.mesh; m.rotation.y += dt * 1.6; m.rotation.z = damp(m.rotation.z, 0, 6, dt); m.position.y = show.to.y + Math.sin(t * 3) * 0.08; m.userData.tail.rotation.y = Math.sin(t * 10) * 0.4;
  if (Math.random() < dt * 8) fx.burst(m.position, { color: parseInt(RARITY[show.f.r].color.slice(1), 16), count: 2, speed: 2, size: 0.2, life: 0.8, gravity: 1 });
  drawLine(tipWorld(), m.position, 0.2); setHint('Nice catch!');
  if ((tState > 0.9 && pressed()) || tState > 5) {
    cardEl.classList.remove('show'); cardEl.style.display = 'none';
    fx.burst(m.position, { color: 0xfff1a0, count: 40, speed: 5, size: 0.3, life: 0.8, gravity: 0 }); sfx('coin'); scene.remove(m); show = null; hookFish = null;
    bobber.visible = line.visible = false; rodPitch = -0.75; playAnim('idle'); setState('idle'); armed = false;
  }
}

// ---------- Main update ----------
const smoothLook = new THREE.Vector3(0, 1, 10), camT = new THREE.Vector3(), lookT = new THREE.Vector3(), _r = new THREE.Vector3(), _f2 = new THREE.Vector3();
let introCam = true;
world.onUpdate((dt, t) => {
  if (state !== 'intro' && state !== 'over') roundT += dt;
  const dayNow = clamp(roundT / ROUND, 0, 1); dayT = params.has('t') ? +params.get('t') : dayNow; applyDay(dayT);
  waterU.uTime.value = t;
  if (dayT > 0.35 && !weatherShown && state !== 'intro') { weatherShown = true; toast('The sun is setting…', { size: 'small', color: '#ffb27a' }); }
  // ambient
  for (const s of school) { wander(s, dt); s.g.position.set(s.pos.x, 0.04, s.pos.z); s.g.rotation.y = s.ang; s.g.userData.tail.rotation.y = Math.sin(t * 6 + s.wob) * 0.4; }
  for (const b of birds) { b.a += b.sp * dt; b.g.position.set(Math.cos(b.a) * b.R, b.h + Math.sin(b.a * 3 + b.ph) * 3, Math.sin(b.a) * b.R - 20); b.g.rotation.y = Math.atan2(-Math.cos(b.a), -Math.sin(b.a)); b.g.rotation.x = 0.25;
    const fl = Math.sin(t * 7 + b.ph) * 0.7; b.wl.rotation.x = fl; b.wr.rotation.x = -fl; }
  for (const d of dflies) {
    d.wait -= dt; if (d.wait <= 0 && d.g.position.distanceTo(d.goal) < 0.5) { d.goal.set(rand(-14, 14), rand(1.2, 3.2), rand(12, 38)); d.wait = rand(0.5, 2.5); }
    if (d.wait <= 0) { _a.copy(d.goal).sub(d.g.position); d.vel.lerp(_a.normalize().multiplyScalar(4), dt * 4); d.g.position.addScaledVector(d.vel, dt); if (d.vel.lengthSq() > 0.1) d.g.rotation.y = Math.atan2(-d.vel.z, d.vel.x); }
    d.g.position.y += Math.sin(t * 9 + d.g.id) * 0.004; d.ws.forEach((w, i) => w.rotation.x = Math.sin(t * 60 + i) * 0.5);
  }
  for (let i = 0; i < FF; i++) { const b = ffBase[i]; ffPos[i * 3] = b[0] + Math.sin(t * 0.6 + b[3]) * 1.6; ffPos[i * 3 + 1] = b[1] + Math.sin(t * 0.9 + b[3] * 2) * 0.6; ffPos[i * 3 + 2] = b[2] + Math.cos(t * 0.5 + b[3]) * 1.6; ffSize[i] = 0.5 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.2 + b[3] * 5), 2); }
  ffGeo.attributes.position.needsUpdate = ffGeo.attributes.size.needsUpdate = true;
  for (const c of clouds) { c.position.x += dt * 1.5; if (c.position.x > 460) c.position.x = -460; }
  flame.scale.set(1 + Math.sin(t * 18) * 0.12, 1 + Math.sin(t * 13 + 1) * 0.2, 1 + Math.sin(t * 15) * 0.12); flame.rotation.y = t * 2;
  if (canoeObj) { canoeObj.position.y = 0.02 + Math.sin(t * 1.3) * 0.03; canoeObj.rotation.z = Math.sin(t * 1.1) * 0.025; }
  hero?.userData.mixer?.update(dt);

  if (state !== 'intro' && state !== 'over') {
    tState += dt;
    // aiming
    const ax = input.axis().x; if (Math.abs(ax) > 0.1 && ['idle', 'charging', 'wait'].includes(state)) { mouseAim = false; aimT = clamp(aimT + ax * dt * 0.9, -0.75, 0.75); }
    if (state === 'idle' || state === 'charging') aim = damp(aim, aimT, 10, dt);
    const timeUp = roundT >= ROUND;
    switch (state) {
      case 'idle': {
        if (!held()) armed = true;
        if (S.caught >= GOAL || timeUp) { finishRound(); break; }
        if (!legendTold && legendIsNext()) { legendTold = true; sfx('power'); toast('The Lake Legend is awake!', { size: 'small', color: '#7be0ff', ms: 2600 }); }
        setHint(`${holdWord} to charge your cast  ·  ${input.touch ? 'stick' : 'A / D or mouse'} to aim`);
        if (armed && held()) { power = 0; powDir = 1; setState('charging'); sfx('click'); powerEl.style.display = 'block'; if (timeUp) toast('Last cast!'); }
        break;
      }
      case 'charging': {
        power += powDir * dt * 0.8; if (power >= 1) { power = 1; powDir = -1; } if (power <= 0) { power = 0; powDir = 1; }
        $('pfill').style.width = power * 100 + '%'; setHint('Release to cast!');
        if (Math.random() < dt * 14 && power > 0.8) fx.burst(tipWorld(), { color: 0xffd24d, count: 2, speed: 2, size: 0.2, life: 0.4, gravity: 0 });
        rodPitch = -0.75 - 0.55 * power; if (!held()) startCast();
        break;
      }
      case 'cast': {
        castT += dt; const k = clamp(castT / castDur, 0, 1); bobPos.lerpVectors(castStart, castEnd, k); bobPos.y = lerp(castStart.y, 0.08, k) + Math.sin(Math.PI * k) * (3 + castDist * 0.14);
        rodPitch = damp(rodPitch, -0.25 + (k < 0.2 ? 0.3 : 0), 10, dt); setHint('');
        if (Math.random() < 0.5) fx.burst(bobPos, { color: 0xffffff, count: 1, speed: 0.5, size: 0.12, life: 0.3, gravity: 0 });
        if (k >= 1) landBobber();
        break;
      }
      case 'wait': updateWait(dt, t); break;
      case 'bite': updateBite(dt, t); break;
      case 'fight': if (f && !f.asking) updateFight(dt, t); break;
      case 'lost': updateLost(dt, t); break;
      case 'catching': updateCatching(dt, t); break;
      case 'showcase': updateShowcase(dt, t); break;
    }
    reticle.visible = state === 'idle' || state === 'charging';
    if (reticle.visible) { const d = state === 'charging' ? 6 + power * 24 : 14; fwdOf(aim, _a).multiplyScalar(d).add(P0); reticle.position.set(_a.x, 0.07, _a.z); reticle.scale.setScalar((state === 'charging' ? 1.3 : 0.9) * (1 + Math.sin(t * 6) * 0.08)); reticle.material.opacity = state === 'charging' ? 0.9 : 0.45; }
    if (state !== 'bite') hintEl.classList.toggle('hot', false);
  }

  // facing: aim, or toward the fish while fighting
  let faceA = aim;
  if (f || show) { const p = f ? fishPos : show.f.mesh.position; faceA = clamp(Math.atan2(p.x - P0.x, -(p.z - P0.z)), -1.3, 1.3); }
  if (['wait', 'bite', 'cast', 'lost'].includes(state)) faceA = aim;
  aimVis = damp(aimVis, faceA, 8, dt); pl.rotation.y = Math.PI - aimVis;
  // rod bend + line
  rodPitch = damp(rodPitch, state === 'fight' ? -0.9 - f?.T * 0.3 || -0.9 : state === 'charging' ? rodPitch : state === 'cast' ? rodPitch : -0.75, state === 'fight' ? 5 : 6, dt);
  rod.rotation.x = rodPitch; const bend = (state === 'fight' && f ? 0.05 + f.T * 0.16 : state === 'showcase' || state === 'catching' ? 0.08 : state === 'bite' ? 0.12 + Math.sin(t * 30) * 0.03 : 0.035);
  segs.forEach((s, i) => { if (i) s.rotation.x = damp(s.rotation.x, bend + (state === 'cast' ? -0.04 : 0), 10, dt); });
  if (bobber.visible) {
    bobber.position.copy(bobPos); bobber.rotation.z = Math.sin(t * 2) * 0.08;
    const a = tipWorld(); const sag = state === 'cast' ? 0.4 : state === 'fight' && f ? 0.15 + (1 - f.T) * 1.4 : state === 'wait' || state === 'bite' ? 1.4 : 0.6;
    if (state !== 'catching' && state !== 'showcase' && state !== 'lost') drawLine(a, bobPos, state === 'wait' || state === 'bite' ? Math.min(sag, Math.max(0.2, a.y - bobPos.y) * 0.6 + 0.3) : sag);
  } else if (line.visible && state !== 'catching' && state !== 'showcase') line.visible = false;
  line.visible = bobber.visible || state === 'catching' || state === 'showcase' || state === 'lost';

  // camera
  const fwd = fwdOf(aimVis, _f2);
  _r.set(fwd.z * -1, 0, fwd.x).multiplyScalar(-1); _r.set(Math.cos(aimVis), 0, Math.sin(aimVis));
  let fov = 58, rate = 3;
  if (introCam) { camera.position.set(Math.sin(t * 0.12) * 24, 5 + Math.sin(t * 0.1) * 1.2, 40 + Math.cos(t * 0.12) * 6); smoothLook.set(0, 1.2, 14); camera.lookAt(smoothLook); fov = 55; camera.fov = fov; camera.updateProjectionMatrix(); return; }
  if (state === 'fight' && f) {
    camT.copy(P0).addScaledVector(fwd, -5).addScaledVector(_r, 2.1).setY(P0.y + 2.5); lookT.copy(P0).addScaledVector(fwd, 2.5).lerp(fishPos, 0.55).setY(0.8); fov = 46 - (1 - f.D) * 4; rate = 3;
  } else if (state === 'catching' || state === 'showcase') {
    camT.copy(P0).addScaledVector(fwd, 5.4).addScaledVector(_r, -1.9).setY(P0.y + 2.2); lookT.copy(P0).addScaledVector(fwd, 0.8).setY(P0.y + 1.9); fov = 50; rate = 2.4;
  } else if (state === 'bite') { camT.copy(P0).addScaledVector(fwd, -5.6).addScaledVector(_r, 2.2).setY(P0.y + 2.7); lookT.copy(bobPos).lerp(P0, 0.35).setY(0.5); fov = 50; rate = 5; }
  else {
    camT.copy(P0).addScaledVector(fwd, -6.2).addScaledVector(_r, 2.4).setY(P0.y + 3.0); lookT.copy(P0).addScaledVector(fwd, 9).setY(0.3);
    if (state === 'wait') lookT.lerp(bobPos, 0.45); fov = state === 'charging' ? 56 : 58; rate = 3;
  }
  camera.position.x = damp(camera.position.x, camT.x, rate, dt); camera.position.y = damp(camera.position.y, camT.y, rate, dt); camera.position.z = damp(camera.position.z, camT.z, rate, dt);
  smoothLook.x = damp(smoothLook.x, lookT.x, rate * 1.5, dt); smoothLook.y = damp(smoothLook.y, lookT.y, rate * 1.5, dt); smoothLook.z = damp(smoothLook.z, lookT.z, rate * 1.5, dt);
  camera.lookAt(smoothLook); shakeUpdate(camera, dt);
  camera.fov = damp(camera.fov, fov, 4, dt); camera.updateProjectionMatrix();

  // HUD
  const left = Math.max(0, ROUND - roundT);
  hud('fish', `Fish ${S.caught} / ${GOAL}`); hud('time', `Time ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`);
  const st = quiz.stats.streak; hud('luck', st >= 2 ? `Lucky x${(1 + st * 0.22).toFixed(1)}` : 'Streak = rarer fish');
});

let over = false;
async function finishRound() {
  if (over) return; over = true; state = 'over'; fightEl.style.display = powerEl.style.display = 'none'; hintEl.style.display = 'none'; bobber.visible = line.visible = false;
  const R = S.rarest;
  toast(S.caught >= GOAL ? 'Limit reached!' : 'Time’s up!', { size: 'big' });
  await wait(1800);
  showResults({
    title: S.caught >= GOAL ? 'Master Angler!' : 'Day’s Catch', score: S.score, stats: quiz.stats, win: S.caught >= 4,
    lines: [`${S.caught} fish caught`, S.legend ? 'You landed the Lake Legend!' : '', R ? `Rarest: ${R.sp.name} (${R.cm} cm)` : 'Rarest: none yet', `Total weight ${S.kg.toFixed(1)} kg`, S.biggest ? `Biggest: ${S.biggest.sp.name}, ${S.biggest.kg} kg` : ''].filter(Boolean),
  });
}

// ---------- Boot ----------
window.DBG = {
  LEGEND, FIGHT, get cfg() { return { ROUND, GOAL }; }, set roundT(v) { roundT = v; }, legendIsNext, landBobber, toggleJournal,
  world, S, P0, journal, SPECIES, quiz,
  get state() { return state; }, get fight() { return f; }, get target() { return target; },
  setDay: t => { params.set('t', t); }, castNow: (p = 0.6, a = 0) => { aim = aimT = a; power = p; startCast(); },
  hook: () => { if (state === 'bite') hookIt(); }, bite: () => { if (state === 'wait') startBite(); }, win: () => { if (f) { f.D = 0; f.qi = f.q.length; } }, rollFish,
};
hintEl.style.display = 'none'; $('jbtn').style.display = 'none';
try {
  await setFisher(ride('fishing', 'fisher', CHARACTERS.map(c => c[0])));
} catch (e) { console.warn('character failed', e); }
pl.traverse(o => { if (o.isMesh) o.castShadow = true; });
await sceneryPromise;
applyDay(dayT);
document.querySelector('.rg-loading').remove();
world.start();
const picked = await showIntro({
  pickers: [{ game: 'fishing', slot: 'fisher', label: 'Choose your angler', options: CHARACTERS.map(([id, name]) => ({ id, name, img: async () => `anglers/${id}.png` })) }], // pictures made ahead with thumb(): drawing them here loaded 12 full characters
  title: 'Deep Cast', tagline: 'Cast, hook, reel. Answer questions to land the big ones.', music: 'calm', color: '#4dd2c0',
  howto: ['Charge a cast: <b>farther water = rarer fish</b>', 'Wait for the bobber to dip, then press the instant it <b>BITES</b>', 'Keep the tension <b>needle in the green</b> to reel', 'Questions pop up mid-fight: right = <b>big reel boost</b>, wrong = it runs', 'Streaks raise the chance of rare &amp; legendary fish'],
  levels: { easy: 'More time, slower fish and a wider green zone.', medium: 'The classic fishing trip.', hard: 'Quick bites and strong fish. Near the end, the Lake Legend shows up!' },
  controls: ['<b>Hold Space / mouse / tap</b> charge · release to cast', '<b>A D / mouse</b> aim', 'Hold = reel, release = ease off', '<b>1-4</b> answer · <b>J</b> journal'],
});
if (picked.fisher !== fisherId) await setFisher(picked.fisher);
if (!params.has('time')) ROUND = byLevel(480, 420, 420);
if (!params.has('fish')) GOAL = byLevel(10, 12, 12);
introCam = false; hintEl.style.display = ''; $('jbtn').style.display = '';
camera.position.set(2.4, P0.y + 3, P0.z + 6.2); smoothLook.set(0, 0.3, 12);
roundT = 0; setState('idle');
