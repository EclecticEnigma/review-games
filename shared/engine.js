// Shared 3D engine for all review games: renderer, lights, bloom, sky, models, input, particles.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export { THREE };

const QS = new URLSearchParams(location.search);

// Quality ladder, cheapest first. Every game starts at the player's Graphics choice (start screen), default level 2:
// the floor, chosen for the classroom 14" ThinkPads (full res, smooth edges, shadows). Higher levels are opt-in.
// ?gfx=0..5 pins a level for testing; ?low = ?gfx=0. (Not ?q: Sky Rings uses that for question count.)
const LADDER = [
// Every level keeps tone mapping + colour grade (cheap, one pass): games use over-bright toneMapped:false glow colours
// that clip to white without it. Levels only add resolution, edge smoothing (msaa), shadows, bloom and AO.
  { scale: 0.75, msaa: 0 },                                          // 0 no shadows
  { scale: 0.75, msaa: 0, shadows: 1024 },                           // 1 three-quarter resolution (lower looks blocky), no edge smoothing
  { scale: 1, msaa: 2, shadows: 1024 },                              // 2 sun shadows, smooth edges
  { scale: 1, msaa: 2, shadows: 1024, bloom: true },                 // 3 glow
  { scale: 1.5, msaa: 4, shadows: 2048, bloom: true },               // 4 sharper on hi-dpi screens, finer shadows
  { scale: 2, msaa: 4, shadows: 2048, bloom: true, ao: true },       // 5 ambient occlusion
];
const TOP = LADDER.length - 1;
/** Start-screen Graphics choices (ladder levels). Standard is the floor. */
export const GFX_KEY = 'rg-gfx', GFX = [[2, 'Standard'], [3, 'High'], [5, 'Max']];
const qArg = QS.has('low') ? '0' : QS.get('gfx');
const PINNED = /^\d$/.test(qArg ?? '') ? Math.min(+qArg, TOP) : null;
let saved = null; try { saved = +localStorage.getItem(GFX_KEY); } catch {}
const START = PINNED ?? (GFX.some(([n]) => n === saved) ? saved : GFX[0][0]);
const LOW = START < 2;
/** True when the computer asks for less motion: no shake, no zoom kicks. */
export const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Uniform for custom point shaders: gl_PointSize = size * K * uPx / -mv.z. Tracks the drawing-buffer height so points keep
 *  the same on-screen size at every quality level (they were tuned on a 2296 px tall buffer). */
export const pointScale = { value: 1 }; // games read world.low once at setup to size scenery/particles

// Per-game look: colour grade + sky detail, picked from the games/<slug>/ folder so each game has its own mood.
// sat/contrast: 1 = unchanged. lift tints shadows, gain tints highlights (rgb multipliers). vig = vignette strength. clouds = sky cloud amount.
const LOOKS = {
  kart:    { sat: 1.15, contrast: 1.08, lift: [1.0, 0.98, 1.04], gain: [1.05, 1.0, 0.94], vig: 0.35, clouds: 0.8 },
  summit:  { sat: 1.12, contrast: 1.06, lift: [0.96, 1.02, 1.04], gain: [1.03, 1.02, 0.96], vig: 0.3, clouds: 1.0 },
  defense: { sat: 1.08, contrast: 1.14, lift: [1.04, 0.96, 1.1], gain: [1.04, 1.0, 0.95], vig: 0.5, clouds: 0.4 },
  space:   { sat: 1.12, contrast: 1.16, lift: [0.92, 1.02, 1.1], gain: [1.08, 1.0, 0.9], vig: 0.6, clouds: 0 },
  runner:  { sat: 1.14, contrast: 1.08, lift: [1.02, 0.98, 1.0], gain: [1.07, 1.02, 0.9], vig: 0.4, clouds: 0.6 },
  pirate:  { sat: 1.1, contrast: 1.1, lift: [0.94, 1.0, 1.06], gain: [1.07, 1.02, 0.92], vig: 0.4, clouds: 0.9 },
  stack:   { sat: 1.1, contrast: 1.06, lift: [1.0, 1.0, 1.05], gain: [1.03, 1.0, 0.98], vig: 0.3, clouds: 1.0 },
  marble:  { sat: 1.06, contrast: 1.05, lift: [1.02, 0.99, 1.04], gain: [1.02, 1.0, 1.0], vig: 0.25, clouds: 0.7 },
  fishing: { sat: 1.1, contrast: 1.07, lift: [0.97, 1.0, 1.04], gain: [1.08, 1.02, 0.92], vig: 0.35, clouds: 0.9 },
  sky:     { sat: 1.08, contrast: 1.04, lift: [0.98, 1.0, 1.04], gain: [1.03, 1.01, 0.97], vig: 0.22, clouds: 1.0 },
};
const SLUG = (location.pathname.match(/\/games\/([a-z0-9-]+)\//) || [])[1];
const DEFAULT_LOOK = { sat: 1.08, contrast: 1.06, lift: [1, 1, 1.03], gain: [1.03, 1.0, 0.97], vig: 0.3, clouds: 0.8 };

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, sat: { value: 1 }, contrast: { value: 1 }, lift: { value: new THREE.Vector3(1, 1, 1) }, gain: { value: new THREE.Vector3(1, 1, 1) }, vig: { value: 0.3 }, aspect: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float sat, contrast, vig, aspect; uniform vec3 lift, gain; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, sat);
      c = (c - 0.5) * contrast + 0.5;
      c *= mix(lift, gain, smoothstep(0.0, 1.0, l));
      vec2 d = (vUv - 0.5) * vec2(aspect, 1.0);
      c *= 1.0 - vig * smoothstep(0.35, 1.05, length(d));
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

/**
 * createWorld({ sky:[top,bottom], fog:[color,near,far], bloom:{strength,radius,threshold}, shadows, fov })
 * Returns { renderer, scene, camera, sun, hemi, onUpdate(fn), start(), paused, setSky(top,bottom) }.
 * onUpdate callbacks get (dt, t). Set world.paused = true to freeze updates (render keeps going).
 */
export function createWorld(opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.id = 'game-canvas';
  document.body.prepend(canvas);
  // No canvas antialias: everything renders through the composer, which does its own MSAA per level.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setSize(innerWidth, innerHeight);
  renderer.debug.checkShaderErrors = false; // waiting for the check froze play each time a new material or graphics level appeared
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 0.95;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = opts.envIntensity ?? 0.35;

  const camera = new THREE.PerspectiveCamera(opts.fov ?? 60, innerWidth / innerHeight, 0.1, opts.far ?? 1500);
  camera.position.set(0, 8, 14);
  const restFov = camera.fov;

  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x5a4a3a, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.0);
  sun.position.set(30, 50, 20);
  const s = opts.shadowSize ?? 40;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 200 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const look = { ...DEFAULT_LOOK, ...(LOOKS[SLUG] || {}), ...(opts.look || {}) };
  const sky = makeSky(opts.sky ?? [0x3a7bd5, 0xbfe6ff], look.clouds);
  scene.add(sky);
  if (opts.fog !== false) {
    const [fc, near, far] = opts.fog ?? [opts.sky?.[1] ?? 0xbfe6ff, 60, 260];
    scene.fog = new THREE.Fog(fc, near, far);
  }

  function buildComposer({ msaa: samples, ao: withAO, bloom }) {
    // MSAA on the composer target: without it the post chain drops the renderer's antialiasing and edges look jagged.
    const rt = new THREE.WebGLRenderTarget(innerWidth * renderer.getPixelRatio(), innerHeight * renderer.getPixelRatio(), { type: THREE.HalfFloatType, samples });
    const composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    if (withAO && opts.ao !== false && !QS.has('noao')) {
      // Soft contact shadows where models meet the ground and each other; makes the flat Kenney models read as solid.
      const ao = new GTAOPass(scene, camera, innerWidth, innerHeight, undefined, { radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 12 });
      ao.blendIntensity = opts.aoStrength ?? 0.8;
      composer.addPass(ao);
    }
    const b = opts.bloom ?? {};
    // Threshold floor 2.0: games asked for 0.85-0.95, which made sunlit white models (ships, planes) glow and wash out.
    // Only the deliberately over-bright toneMapped:false parts (lasers, rings, sun) should bloom.
    if (bloom && opts.bloom !== false) composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), (b.strength ?? 0.35) * 0.7, b.radius ?? 0.5, Math.max(b.threshold ?? 1.0, 2.0)));
    composer.addPass(new OutputPass());
    const grade = new ShaderPass(GradeShader);
    const u = grade.uniforms;
    u.sat.value = look.sat; u.contrast.value = look.contrast; u.lift.value.set(...look.lift); u.gain.value.set(...look.gain); u.vig.value = look.vig; u.aspect.value = innerWidth / innerHeight;
    composer.addPass(grade);
    composer.grade = grade;
    return composer;
  }

  /** Switch to ladder level n live: resolution, shadows, post chain. */
  function setLevel(n) {
    const L = LADDER[n], prev = LADDER[world?.level ?? -1] ?? {};
    renderer.setPixelRatio(Math.min(L.scale, Math.max(devicePixelRatio, 1)));
    renderer.setSize(innerWidth, innerHeight);
    pointScale.value = innerHeight * renderer.getPixelRatio() / 2296;
    const shadows = !!L.shadows && opts.shadows !== false;
    if (shadows && !renderer.shadowMap.enabled) {
      renderer.shadowMap.enabled = sun.castShadow = true;
      renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap is gone in this three.js
      scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => { m.needsUpdate = true; }); });
    }
    // Dropping shadows only fades them out and stops drawing them: switching them off rebuilds every material mid-game (a 0.2-3 s freeze).
    sun.shadow.intensity = shadows ? 1 : 0; sun.shadow.autoUpdate = shadows;
    if (shadows && sun.shadow.mapSize.x !== L.shadows) { sun.shadow.mapSize.setScalar(L.shadows); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    if (!composer || L.msaa !== prev.msaa || L.bloom !== prev.bloom || L.ao !== prev.ao || L.scale !== prev.scale) { composer?.dispose(); composer = buildComposer(L); }
    if (world) { world.level = n; world.composer = composer; }
  }
  let composer = null, world = null;
  setLevel(START);

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    pointScale.value = innerHeight * renderer.getPixelRatio() / 2296;
    composer?.setSize(innerWidth, innerHeight);
    if (composer?.grade) composer.grade.uniforms.aspect.value = innerWidth / innerHeight;
  });

  // Safety net: if a machine drops frames at the chosen level (under ~52 fps for 1.5 s), step down one level for this visit. Never climbs and never saves; the Graphics choice
  // stays what the player picked. Load = GPU time when the browser exposes a GPU timer, else CPU time.
  const BUDGET = 1000 / 60, gl = renderer.getContext(), timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let gov = { t: -1, frames: 0, work: 0, gpu: 0, gpuN: 0 }, query = null;
  addEventListener('rg-gfx', e => { setLevel(e.detail); gov = { t: -1, frames: 0, work: 0, gpu: 0, gpuN: 0 }; });
  function governor(rawSec, cpuMs) {
    if (PINNED !== null || document.hidden) return;
    if (rawSec > 0.5) { gov = { t: -1, frames: 0, work: 0, gpu: 0, gpuN: 0 }; return; } // tab switch or alert, not slowness
    gov.t += rawSec; if (gov.t < 0) { gov.gpu = gov.gpuN = 0; return; }
    gov.frames++; gov.work += cpuMs;
    if (gov.t < 1.5) return;
    const frameMs = gov.t * 1000 / gov.frames;
    const workMs = Math.max(gov.work / gov.frames, gov.gpuN ? gov.gpu / gov.gpuN : 0);
    const load = (frameMs > BUDGET * 1.15 ? frameMs : workMs) / BUDGET;
    gov = { t: -1, frames: 0, work: 0, gpu: 0, gpuN: 0 };
    world.load = load;
    if (frameMs < BUDGET * 1.15 || world.level === 0) return; // only real dropped frames (under ~52 fps)
    setLevel(world.level - 1);
    console.info(`[review-games] load ${(load * 100).toFixed(0)}% -> level ${world.level} for this visit`);
  }
  function gpuBegin() {
    if (!timer || query) return false;
    query = gl.createQuery(); gl.beginQuery(timer.TIME_ELAPSED_EXT, query); return true;
  }
  function gpuPoll() {
    if (!query || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return;
    if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) { gov.gpu += gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6; gov.gpuN++; }
    gl.deleteQuery(query); query = null;
  }

  const updates = new Set();
  let last = performance.now();
  world = {
    renderer, scene, camera, sun, hemi, sky, composer, low: LOW, level: START, load: 0, paused: false, time: 0,
    onUpdate(fn) { updates.add(fn); return () => updates.delete(fn); },
    /** Keep the shadow box centred on a moving target (player). */
    followShadow(v) { sun.position.set(v.x + 30, v.y + 50, v.z + 20); sun.target.position.copy(v); },
    setSky(top, bottom) { sky.material.uniforms.top.value.set(top); sky.material.uniforms.bottom.value.set(bottom); if (scene.fog) scene.fog.color.set(bottom); },
    start() {
      renderer.setAnimationLoop(() => {
        const now = performance.now(), raw = (now - last) / 1000, dt = Math.min(raw, 0.05); last = now;
        const cpu0 = performance.now();
        if (!world.paused) { world.time += dt; for (const fn of updates) fn(dt, world.time); }
        if (CALM && camera.fov > restFov) { camera.fov = restFov; camera.updateProjectionMatrix(); } // zoom kicks only ever widen the view
        sky.position.copy(camera.position);
        const su = sky.material.uniforms; // a game may swap in its own sky material (Cannon Cove) without these
        su.sunDir?.value.copy(sun.position).sub(sun.target.position).normalize();
        su.sunCol?.value.copy(sun.color);
        if (su.time) su.time.value = world.time;
        gpuPoll();
        const timing = gpuBegin();
        composer ? composer.render() : renderer.render(scene, camera);
        if (timing) gl.endQuery(timer.TIME_ELAPSED_EXT);
        governor(raw, performance.now() - cpu0);
      });
    },
  };
  return world;
}

function makeSky([top, bottom], clouds = 0.8) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(top) }, bottom: { value: new THREE.Color(bottom) }, sunDir: { value: new THREE.Vector3(0.5, 0.7, 0.4) }, sunCol: { value: new THREE.Color(0xfff1d6) }, clouds: { value: clouds }, time: { value: 0 } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    // Gradient + sun glow + soft drifting clouds (cheap value-noise fbm on the upper dome).
    fragmentShader: `uniform vec3 top, bottom, sunDir, sunCol; uniform float clouds, time; varying vec3 vP;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float v = 0., a = .5; for (int k = 0; k < 4; k++) { v += a*noise(p); p *= 2.03; a *= .5; } return v; }
      void main(){
        vec3 d = normalize(vP);
        float h = clamp(d.y*1.4+0.25, 0., 1.);
        vec3 c = mix(bottom, top, pow(h, 0.8));
        float s = max(dot(d, normalize(sunDir)), 0.);
        c += sunCol * (pow(s, 6.) * 0.18 + pow(s, 64.) * 0.5);
        if (clouds > 0. && d.y > 0.02) {
          vec2 uv = d.xz / (d.y + 0.15) * 1.6 + vec2(time * 0.006, 0.);
          float n = smoothstep(0.52, 0.8, fbm(uv));
          float fade = smoothstep(0.02, 0.25, d.y);
          vec3 cc = mix(bottom, vec3(1.), 0.75) + sunCol * pow(s, 4.) * 0.15;
          c = mix(c, cc, n * fade * clouds * 0.7);
        }
        gl_FragColor = vec4(c, 1.);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), mat);
  m.renderOrder = -1;
  m.frustumCulled = false;
  return m;
}

// ---------- Models ----------
const loader = new GLTFLoader();
const cache = new Map();
const BASE = new URL('../assets/models/', import.meta.url).href;

/** Load a Kenney model once, return a fresh clone each call. kit e.g. 'car-kit', name e.g. 'kart-oobi'. */
export async function model(kit, name, { scale = 1, shadows = true } = {}) {
  const key = kit + '/' + name;
  if (!cache.has(key)) cache.set(key, loader.loadAsync(`${BASE}${kit}/${name}.glb`));
  const gltf = await cache.get(key);
  const obj = SkeletonUtils.clone(gltf.scene);
  obj.scale.setScalar(scale);
  obj.traverse(o => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
  obj.userData.animations = gltf.animations;
  return obj;
}

/**
 * Scale obj so its bounding box is `size` long on `axis` ('x','y','z' or 'max'), centred on x/z with its base at y=0.
 * Returns a wrapper Group (move/rotate the wrapper; the model inside keeps its offset). wrapper.userData.size = final box size.
 */
export function fit(obj, size, axis = 'y') {
  obj.position.set(0, 0, 0); obj.scale.setScalar(1); obj.updateMatrixWorld(true);
  const s = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  const cur = axis === 'max' ? Math.max(s.x, s.y, s.z) : s[axis];
  obj.scale.setScalar(size / (cur || 1)); obj.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(obj), c = b.getCenter(new THREE.Vector3());
  obj.position.set(-c.x, -b.min.y, -c.z);
  const g = new THREE.Group(); g.add(obj);
  g.userData.size = b.getSize(new THREE.Vector3());
  g.userData.animations = obj.userData.animations; g.userData.inner = obj;
  return g;
}

// ---------- Menu pictures ----------
let thumbR = null, thumbEnv = null;
const thumbCache = new Map();
/**
 * Picture of a model for menus (ride picker): thumb('space-kit', 'craft_racer', { yaw }) -> PNG data URL.
 * One small offscreen renderer, reused; each picture is made once per page.
 */
export function thumb(kit, name, { size = 112, yaw = 0.7, pitch = 0.32, height = null, dist = 1.9, hide = [] } = {}) {
  const key = kit + '/' + name + '/' + yaw;
  if (!thumbCache.has(key)) thumbCache.set(key, (async () => {
    const raw = await model(kit, name, { shadows: false });
    for (const n of hide) { const o = raw.getObjectByName(n); if (o) o.visible = false; } // e.g. the kart kit's blob driver
    const obj = fit(raw, 1, 'max');
    if (!thumbR) {
      thumbR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      thumbR.setPixelRatio(1); thumbR.setSize(size, size); thumbR.toneMapping = THREE.ACESFilmicToneMapping;
      thumbEnv = new THREE.PMREMGenerator(thumbR).fromScene(new RoomEnvironment(), 0.04).texture;
    }
    const scene = new THREE.Scene(); scene.environment = thumbEnv; scene.environmentIntensity = 0.5;
    const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(2, 3, 2);
    scene.add(new THREE.HemisphereLight(0xdfefff, 0x4a4a5a, 1.1), sun, obj);
    obj.rotation.y = yaw;
    const s = obj.userData.size, cy = height ?? s.y / 2, d = dist;
    const cam = new THREE.PerspectiveCamera(32, 1, 0.01, 20);
    cam.position.set(0, cy + Math.sin(pitch) * d, Math.cos(pitch) * d); cam.lookAt(0, cy, 0);
    thumbR.render(scene, cam);
    return thumbR.domElement.toDataURL('image/png');
  })());
  return thumbCache.get(key);
}

/** Preload many models in parallel: preload([['car-kit','kart-oobi'], ...]). */
export const preload = list => Promise.all(list.map(([k, n]) => model(k, n)));

/** Play a named animation clip on a model loaded with model(). Returns { mixer, action }. */
export function animate(obj, clipName) {
  const mixer = obj.userData.mixer ?? (obj.userData.mixer = new THREE.AnimationMixer(obj));
  const list = obj.userData.animations ?? [], want = clipName.toLowerCase();
  const clip = list.find(c => c.name.toLowerCase() === want) ?? list.find(c => c.name.toLowerCase().includes(want));
  if (!clip) return { mixer, action: null };
  const action = mixer.clipAction(clip), prev = obj.userData.action;
  // One-shot clips (jump, die) hold their last pose; looping restarted the jump mid-air.
  if (/^(jump|die)/.test(clip.name.toLowerCase())) { action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; }
  // Cross-fade from the clip that is playing: stopping it first snaps the model to its rest pose for a frame.
  if (prev && prev !== action) { action.reset().play(); prev.crossFadeTo(action, 0.15, false); }
  else if (prev) action.reset().play(); // same clip again: restart it, as before
  else action.reset().fadeIn(0.15).play();
  obj.userData.action = action;
  return { mixer, action };
}

// ---------- Input ----------
/** Keyboard + touch joystick. input.axis() -> {x, y} in [-1,1]; input.down('Space'); input.pressed('Space') once per press. */
export function createInput({ joystick = true, buttons = [] } = {}) {
  const keys = new Set(), hits = new Set();
  addEventListener('keydown', e => { if (!e.repeat) hits.add(e.code); keys.add(e.code); if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault(); });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  const stick = { x: 0, y: 0 };
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && joystick) {
    const base = el('div', 'joy'), knob = el('div', 'joy-knob');
    base.append(knob); document.body.append(base);
    let id = null, cx = 0, cy = 0;
    base.addEventListener('pointerdown', e => { id = e.pointerId; const r = base.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; base.setPointerCapture(id); move(e); });
    base.addEventListener('pointermove', e => e.pointerId === id && move(e));
    base.addEventListener('pointerup', () => { id = null; stick.x = stick.y = 0; knob.style.transform = ''; });
    function move(e) {
      let dx = (e.clientX - cx) / 50, dy = (e.clientY - cy) / 50; const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
      stick.x = dx; stick.y = -dy; knob.style.transform = `translate(${dx * 40}px,${dy * 40}px)`;
    }
  }
  if (touch && buttons.length) {
    const wrap = el('div', 'touch-btns'); document.body.append(wrap);
    for (const { label, code } of buttons) {
      const b = el('button', 'touch-btn'); b.textContent = label; wrap.append(b);
      b.addEventListener('pointerdown', e => { e.preventDefault(); keys.add(code); hits.add(code); });
      b.addEventListener('pointerup', () => keys.delete(code)); b.addEventListener('pointerleave', () => keys.delete(code));
    }
  }
  return {
    touch,
    down: c => keys.has(c),
    pressed: c => { const h = hits.has(c); hits.delete(c); return h; },
    clearPresses: () => hits.clear(),
    axis() {
      const x = (keys.has('ArrowRight') || keys.has('KeyD') ? 1 : 0) - (keys.has('ArrowLeft') || keys.has('KeyA') ? 1 : 0) + stick.x;
      const y = (keys.has('ArrowUp') || keys.has('KeyW') ? 1 : 0) - (keys.has('ArrowDown') || keys.has('KeyS') ? 1 : 0) + stick.y;
      return { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)) };
    },
  };
}

// ---------- Particles ----------
/** Pooled GPU-friendly sparks. fx.burst(pos, {color, count, speed, size, life, gravity}); call fx.update(dt) each frame (done automatically if world given). */
export function createParticles(world, max = 800) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(max * 3), col = new Float32Array(max * 3), vel = new Float32Array(max * 3), life = new Float32Array(max), size = new Float32Array(max);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true, uniforms: { uPx: pointScale },
    vertexShader: 'attribute float size; uniform float uPx; varying vec3 vC; void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = size*300.*uPx/-mv.z; gl_Position = projectionMatrix*mv; }',
    fragmentShader: 'varying vec3 vC; void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard; gl_FragColor = vec4(vC*2., 1.-d*2.); }',
  });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; world.scene.add(pts);
  let next = 0, grav = new Float32Array(max);
  const c = new THREE.Color();
  const fx = {
    burst(p, { color = 0xffd34d, count = 30, speed = 6, size: sz = 0.35, life: lf = 0.9, gravity = 9 } = {}) {
      c.set(color);
      for (let i = 0; i < count; i++) {
        const j = next = (next + 1) % max;
        pos[j * 3] = p.x; pos[j * 3 + 1] = p.y; pos[j * 3 + 2] = p.z;
        const u = Math.random() * Math.PI * 2, v = Math.acos(2 * Math.random() - 1), sp = speed * (0.4 + Math.random() * 0.6);
        vel[j * 3] = Math.sin(v) * Math.cos(u) * sp; vel[j * 3 + 1] = Math.abs(Math.cos(v)) * sp; vel[j * 3 + 2] = Math.sin(v) * Math.sin(u) * sp;
        col[j * 3] = c.r; col[j * 3 + 1] = c.g; col[j * 3 + 2] = c.b; life[j] = lf * (0.6 + Math.random() * 0.4); size[j] = sz; grav[j] = gravity;
      }
    },
    update(dt) {
      for (let j = 0; j < max; j++) {
        if (life[j] <= 0) { size[j] = 0; continue; }
        life[j] -= dt; vel[j * 3 + 1] -= grav[j] * dt;
        pos[j * 3] += vel[j * 3] * dt; pos[j * 3 + 1] += vel[j * 3 + 1] * dt; pos[j * 3 + 2] += vel[j * 3 + 2] * dt;
        size[j] *= 0.985;
      }
      geo.attributes.position.needsUpdate = geo.attributes.color.needsUpdate = geo.attributes.size.needsUpdate = true;
    },
  };
  world.onUpdate(dt => fx.update(dt));
  return fx;
}

// ---------- Small helpers ----------
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = arr => arr[Math.floor(Math.random() * arr.length)];
export function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

/** Canvas text -> texture, for answer labels on 3D gates/rings/signs. */
export function textTexture(text, { w = 512, h = 256, bg = 'rgba(20,24,40,0.85)', color = '#fff', font = 'bold 56px system-ui', radius = 36, border = null } = {}) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  if (bg) { g.fillStyle = bg; g.beginPath(); g.roundRect(6, 6, w - 12, h - 12, radius); g.fill(); }
  if (border) { g.strokeStyle = border; g.lineWidth = 10; g.stroke(); }
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  // shrink and wrap to fit
  let size = parseInt(font.match(/(\d+)px/)[1]);
  const lines = () => { const words = String(text).split(' '), out = []; let line = ''; for (const wd of words) { const t = line ? line + ' ' + wd : wd; if (g.measureText(t).width > w - 60 && line) { out.push(line); line = wd; } else line = t; } out.push(line); return out; };
  let ls;
  do { g.font = font.replace(/\d+px/, size + 'px'); ls = lines(); size -= 4; } while ((ls.length * size * 1.2 > h - 40 || ls.some(l => g.measureText(l).width > w - 40)) && size > 14);
  const lh = (size + 4) * 1.15;
  ls.forEach((l, i) => g.fillText(l, w / 2, h / 2 + (i - (ls.length - 1) / 2) * lh));
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}

/** Flat label sprite/plane with text, facing +Z. */
export function textPlane(text, width = 4, opts = {}) {
  const tex = textTexture(text, opts);
  const aspect = (opts.h ?? 256) / (opts.w ?? 512);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(width, width * aspect), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, toneMapped: false }));
  return m;
}

/** Smoothly chase a target with the camera: follow(world.camera, targetPos, offset, lookAt, dt, rate). */
const _v = new THREE.Vector3();
export function follow(cam, pos, offset, look, dt, rate = 5) {
  _v.copy(pos).add(offset);
  cam.position.x = damp(cam.position.x, _v.x, rate, dt);
  cam.position.y = damp(cam.position.y, _v.y, rate, dt);
  cam.position.z = damp(cam.position.z, _v.z, rate, dt);
  cam.lookAt(look);
}

/** Simple screen shake: call shake(0.5) then shakeUpdate(camera, dt) after camera moves. */
let shakeAmt = 0;
export const shake = a => { if (!CALM) shakeAmt = Math.max(shakeAmt, a); };
export function shakeUpdate(cam, dt) {
  if (shakeAmt <= 0) return;
  cam.position.x += (Math.random() - 0.5) * shakeAmt; cam.position.y += (Math.random() - 0.5) * shakeAmt;
  shakeAmt = Math.max(0, shakeAmt - dt * 2);
}
