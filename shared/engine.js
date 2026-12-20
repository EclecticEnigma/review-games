// Shared 3D engine for all review games: renderer, lights, bloom, sky, models, input, particles.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export { THREE };

const LOW = new URLSearchParams(location.search).has('low') || /Mobi|Android|CrOS/i.test(navigator.userAgent);

/**
 * createWorld({ sky:[top,bottom], fog:[color,near,far], bloom:{strength,radius,threshold}, shadows, fov })
 * Returns { renderer, scene, camera, sun, hemi, onUpdate(fn), start(), paused, setSky(top,bottom) }.
 * onUpdate callbacks get (dt, t). Set world.paused = true to freeze updates (render keeps going).
 */
export function createWorld(opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.id = 'game-canvas';
  document.body.prepend(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !LOW, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, LOW ? 1 : 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 0.95;
  renderer.shadowMap.enabled = opts.shadows !== false;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = opts.envIntensity ?? 0.35;

  const camera = new THREE.PerspectiveCamera(opts.fov ?? 60, innerWidth / innerHeight, 0.1, opts.far ?? 1500);
  camera.position.set(0, 8, 14);

  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x5a4a3a, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.0);
  sun.position.set(30, 50, 20);
  sun.castShadow = renderer.shadowMap.enabled;
  const s = opts.shadowSize ?? 40;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 200 });
  sun.shadow.mapSize.set(LOW ? 1024 : 2048, LOW ? 1024 : 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const sky = makeSky(opts.sky ?? [0x3a7bd5, 0xbfe6ff]);
  scene.add(sky);
  if (opts.fog !== false) {
    const [fc, near, far] = opts.fog ?? [opts.sky?.[1] ?? 0xbfe6ff, 60, 260];
    scene.fog = new THREE.Fog(fc, near, far);
  }

  let composer = null;
  if (opts.bloom !== false && !LOW) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const b = opts.bloom ?? {};
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), b.strength ?? 0.35, b.radius ?? 0.5, b.threshold ?? 1.0));
    composer.addPass(new OutputPass());
  }

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    composer?.setSize(innerWidth, innerHeight);
  });

  const updates = new Set();
  let last = performance.now();
  const world = {
    renderer, scene, camera, sun, hemi, sky, composer, low: LOW, paused: false, time: 0,
    onUpdate(fn) { updates.add(fn); return () => updates.delete(fn); },
    /** Keep the shadow box centred on a moving target (player). */
    followShadow(v) { sun.position.set(v.x + 30, v.y + 50, v.z + 20); sun.target.position.copy(v); },
    setSky(top, bottom) { sky.material.uniforms.top.value.set(top); sky.material.uniforms.bottom.value.set(bottom); if (scene.fog) scene.fog.color.set(bottom); },
    start() {
      renderer.setAnimationLoop(() => {
        const now = performance.now(), dt = Math.min((now - last) / 1000, 0.05); last = now;
        if (!world.paused) { world.time += dt; for (const fn of updates) fn(dt, world.time); }
        sky.position.copy(camera.position);
        composer ? composer.render() : renderer.render(scene, camera);
      });
    },
  };
  return world;
}

function makeSky([top, bottom]) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(top) }, bottom: { value: new THREE.Color(bottom) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(vP.y*1.4+0.25,0.,1.); gl_FragColor = vec4(mix(bottom, top, pow(h,0.8)),1.); }',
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

/** Preload many models in parallel: preload([['car-kit','kart-oobi'], ...]). */
export const preload = list => Promise.all(list.map(([k, n]) => model(k, n)));

/** Play a named animation clip on a model loaded with model(). Returns { mixer, action }. */
export function animate(obj, clipName) {
  const mixer = obj.userData.mixer ?? (obj.userData.mixer = new THREE.AnimationMixer(obj));
  const list = obj.userData.animations ?? [], want = clipName.toLowerCase();
  const clip = list.find(c => c.name.toLowerCase() === want) ?? list.find(c => c.name.toLowerCase().includes(want));
  if (!clip) return { mixer, action: null };
  const action = mixer.clipAction(clip);
  mixer.stopAllAction();
  action.reset().fadeIn(0.15).play();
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
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    vertexShader: 'attribute float size; varying vec3 vC; void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = size*300./-mv.z; gl_Position = projectionMatrix*mv; }',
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
export const shake = a => { shakeAmt = Math.max(shakeAmt, a); };
export function shakeUpdate(cam, dt) {
  if (shakeAmt <= 0) return;
  cam.position.x += (Math.random() - 0.5) * shakeAmt; cam.position.y += (Math.random() - 0.5) * shakeAmt;
  shakeAmt = Math.max(0, shakeAmt - dt * 2);
}
