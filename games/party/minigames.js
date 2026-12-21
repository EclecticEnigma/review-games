// Gem Party minigames. Every game is one button per player (mash, timing, reaction, picking) or a review question game,
// so four people can share one keyboard or a touch board. Each run(ctx) resolves to scores[] (higher is better).
import { THREE, model, fit, preload, textPlane, rand, pick, clamp, damp, shake } from '../../shared/engine.js';
import { sfx } from '../../shared/audio.js';
import { toast } from '../../shared/quiz.js';
import { LF, recolor } from './boards.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const LANES = [-6, -2, 2, 6];
const CPU_MASH = [5.2, 7, 9];             // presses per second by CPU level (easy, normal, hard)
const loop = (ctx, fn) => new Promise(res => { const off = ctx.world.onUpdate((dt, t) => { const r = fn(dt, t); if (r !== undefined) { off(); res(r); } }); });
// rounded, glossy "toy" blocks instead of hard-edged boxes
const box = (w, h, d, color, opts = {}) => { const r = Math.min(0.25, Math.min(w, h, d) * 0.22); const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.04, ...opts })); m.castShadow = m.receiveShadow = true; return m; };
const glow = (geo, color) => new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
const N = ctx => ctx.players.length;

/** CPU mashing: true on frames where a CPU of that level presses. */
const cpuMash = (lvl, dt) => Math.random() < (CPU_MASH[lvl] + rand(-1, 1)) * dt;

// ---------------- set dressing ----------------
const TOWERS = [['racing-kit', 'bannerTowerRed'], ['racing-kit', 'bannerTowerGreen']];
const FESTIVE = [0xff4d6d, 0xffd34d, 0x3a86ff, 0x2ec4b6, 0xff9f1c, 0xb15cff];
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const add = (ctx, o, x = 0, y = 0, z = 0, ry = 0) => { o.position.set(x, y, z); o.rotation.y = ry; ctx.arena.add(o); return o; };
const prop = async (ctx, kit, name, size, x, y, z, ry = 0, axis = 'y') => add(ctx, fit(await model(kit, name), size, axis), x, y, z, ry);
/** Canvas texture drawn by draw(g, w, h). */
const canvasTex = (w, h, draw, repeat) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
};
const shiny = (color, opts = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.12, ...opts });
/** A string of pennant flags hanging between points a and b (one InstancedMesh). */
function bunting(ctx, a, b, sag = 1.2, n = 14) {
  const g = new THREE.Group(), at = t => V(0, 0, 0).lerpVectors(a, b, t).setY(a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * sag);
  g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([...Array(25)].map((_, k) => at(k / 24))), new THREE.LineBasicMaterial({ color: 0xffffff })));
  const tri = new THREE.BufferGeometry().setFromPoints([V(-0.38, 0, 0), V(0.38, 0, 0), V(0, -0.85, 0)]);
  const flags = new THREE.InstancedMesh(tri, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), n);
  const q = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), b.clone().sub(a).setY(0).normalize()), m = new THREE.Matrix4(), c = new THREE.Color(), one = V(1, 1, 1);
  for (let k = 0; k < n; k++) { flags.setMatrixAt(k, m.compose(at((k + 0.5) / n), q, one)); flags.setColorAt(k, c.set(FESTIVE[k % FESTIVE.length])); }
  g.add(flags); ctx.arena.add(g); return g;
}
/** A flat coloured mat with a gold trim, for players to stand on. */
function mat(ctx, w, d, color, z = 0, opts = {}) {
  const top = box(w, 0.1, d, color, opts); top.position.set(0, -0.02, z); top.castShadow = false;
  const trim = box(w + 0.7, 0.1, d + 0.7, 0xffd34d, { metalness: 0.35, roughness: 0.35 }); trim.position.set(0, -0.035, z); trim.castShadow = false;
  ctx.arena.add(top, trim); return top;
}
/** Two banner towers with two rows of bunting between them: the back wall of a minigame stage. */
async function backdrop(ctx, z = -9, w = 24, h = 9) {
  await preload(TOWERS);
  await prop(ctx, 'racing-kit', 'bannerTowerRed', h, -w / 2, 0, z, Math.PI / 2);
  await prop(ctx, 'racing-kit', 'bannerTowerGreen', h, w / 2, 0, z, -Math.PI / 2);
  bunting(ctx, V(-w / 2, h * 0.9, z), V(w / 2, h * 0.9, z), 1.8, 18);
  bunting(ctx, V(-w / 2, h * 0.68, z + 0.4), V(w / 2, h * 0.68, z + 0.4), 1.3, 16);
}
/** Ring of glowing marquee bulbs around a w x h rectangle centred at (x, y, z). */
function bulbs(ctx, x, y, z, w, h, gap = 0.9, color = 0xffe066) {
  const pts = [], nx = Math.round(w / gap), ny = Math.round(h / gap);
  for (let k = 0; k < nx; k++) { const px = x - w / 2 + k / nx * w; pts.push([px, y + h / 2], [px + w / nx, y - h / 2]); }
  for (let k = 0; k < ny; k++) { const py = y - h / 2 + k / ny * h; pts.push([x - w / 2, py + h / ny], [x + w / 2, py]); }
  const im = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 10, 8), new THREE.MeshBasicMaterial({ color, toneMapped: false }), pts.length), m = new THREE.Matrix4();
  pts.forEach(([px, py], k) => im.setMatrixAt(k, m.makeTranslation(px, py, z)));
  ctx.arena.add(im); return im;
}

export const MINIGAMES = [
  // ---------------- mash ----------------
  {
    id: 'dash', name: 'Mash Dash', kind: 'Mash', how: 'Mash your button to sprint. First across the finish line wins.',
    async run(ctx) {
      const L = 34, figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      await preload([['racing-kit', 'overheadLights'], ['racing-kit', 'flagCheckers'], ['racing-kit', 'grandStandCovered'], ['racing-kit', 'pylon']]); // load in parallel before placing
      const TL = L + 10, tz = -L / 2 + 10; // track runs z 15 (start end) to -29
      const curb = box(19.4, 0.4, TL + 1.4, 0xffffff); curb.receiveShadow = false; curb.position.set(0, -0.16, tz); ctx.arena.add(curb);
      const track = box(18, 0.4, TL, 0xd9744a); track.receiveShadow = false; track.position.set(0, -0.14, tz); ctx.arena.add(track);
      // painted lanes, start line and a checkered finish band (canvas top = far end)
      const pz = z => (15 - z) / TL; // 0 at the start end, 1 at the far end
      const paint = canvasTex(256, 640, (g, w, h) => {
        g.fillStyle = '#fff';
        [-8, -4, 0, 4, 8].forEach(x => g.fillRect((x + 9) / 18 * w - 2, 0, 4, h));
        g.fillRect(0, h * (1 - pz(13)) - 3, w, 6);
        const fy = h * (1 - pz(-L + 14)), sq = w / 16;
        for (let r = 0; r < 2; r++) for (let c = 0; c < 16; c++) { g.fillStyle = (r + c) % 2 ? '#111' : '#fff'; g.fillRect(c * sq, fy - sq + r * sq, sq, sq); }
        g.font = 'bold 34px system-ui'; g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,.85)';
        [-6, -2, 2, 6].forEach((x, k) => g.fillText(String(k + 1), (x + 9) / 18 * w, h * (1 - pz(11))));
      });
      const lines = new THREE.Mesh(new THREE.PlaneGeometry(18, TL), new THREE.MeshStandardMaterial({ map: paint, transparent: true, roughness: 0.7 }));
      lines.rotation.x = -Math.PI / 2; lines.position.set(0, 0.075, tz); ctx.arena.add(lines);
      // finish arch, flags, grandstands on the far side, cones on the camera side
      await prop(ctx, 'racing-kit', 'overheadLights', 20, 0, 0, -L + 14, 0, 'x').catch(() => null);
      await prop(ctx, 'racing-kit', 'flagCheckers', 3, -10.5, 0, -L + 14); await prop(ctx, 'racing-kit', 'flagCheckers', 3, 10.5, 0, -L + 14);
      bunting(ctx, V(-10.5, 5.5, -L + 13.6), V(10.5, 5.5, -L + 13.6), 1.4, 16);
      for (let z = 12; z > -28; z -= 9) await prop(ctx, 'racing-kit', 'grandStandCovered', 9, -15, 0, z, Math.PI / 2, 'max');
      for (let z = 14; z > -30; z -= 4) await prop(ctx, 'racing-kit', 'pylon', 0.9, 10.3, 0, z);      figs.forEach((f, i) => { f.position.set(LANES[i], 0, 14); f.rotation.y = Math.PI; });
      const st = ctx.players.map(() => ({ z: -14, v: 0, done: 0, anim: '' }));
      await ctx.go();
      let t = 0;
      return loop(ctx, dt => {
        t += dt;
        st.forEach((s, i) => {
          const press = ctx.cpu(i) != null ? cpuMash(ctx.cpu(i), dt) : ctx.pressed(i);
          if (press && !s.done) s.v = Math.min(15, s.v + 1.35);
          s.v = damp(s.v, 0, 1.6, dt); s.z += s.v * dt;
          if (!s.done && s.z >= L - 14) { s.done = t; sfx('coin'); ctx.fx.burst(figs[i].position.clone().setY(1), { color: ctx.players[i].color }); }
          figs[i].position.z = -s.z;
          const want = s.done ? 'emote-yes' : s.v > 2 ? 'sprint' : 'idle'; if (want !== s.anim) { s.anim = want; ctx.anim(figs[i], want); }
        });
        const lead = Math.max(...st.map(s => s.z));
        ctx.cam(new THREE.Vector3(16, 9, -lead + 8), new THREE.Vector3(0, 0, -lead - 4));
        if (st.every(s => s.done) || t > 16) return st.map(s => s.done ? 1000 - s.done * 10 : s.z + 14);
      });
    },
  },
  {
    id: 'pump', name: 'Pump It Up', kind: 'Mash', how: 'Mash to pump your balloon. Pop it first to win!',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      await preload([['racing-kit', 'tentLong'], ['racing-kit', 'tent'], ['racing-kit', 'bannerTowerRed'], ['racing-kit', 'bannerTowerGreen']]); // load in parallel before placing
      mat(ctx, 17, 6, 0x3b2f6b, -0.5); await backdrop(ctx, -8, 22, 9);
      await prop(ctx, 'racing-kit', 'tentLong', 6, -15, 0, -6, 0.5, 'max'); await prop(ctx, 'racing-kit', 'tent', 5, 15, 0, -6, -0.5, 'max');
      const handles = [];
      const balloons = ctx.players.map((p, i) => {
        const b = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), shiny(p.color, { sheen: 0.4 }));
        b.position.set(LANES[i], 3, -1.5); b.scale.setScalar(0.3); b.castShadow = true; ctx.arena.add(b);
        const knot = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.3, 10), b.material); knot.position.y = -1.05; knot.rotation.x = Math.PI; b.add(knot);
        // plunger pump: base, white barrel with a player-colour band, T handle that bobs on each press
        const base = box(1.2, 0.3, 1.2, 0x2a2f45); base.position.set(LANES[i], 0.15, -1.5);
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 1.5, 20), shiny(0xf4f4f8)); barrel.position.set(LANES[i], 1.05, -1.5); barrel.castShadow = true;
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.3, 20), shiny(p.color)); band.position.copy(barrel.position);
        const h = new THREE.Group(); h.position.set(LANES[i], 1.9, -1.5);
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.6, 8), shiny(0x9aa3b8, { metalness: 0.8 })); rod.position.y = 0;
        const bar = box(1.3, 0.2, 0.2, 0x222634); bar.position.y = 0.3; h.add(rod, bar); handles.push(h);
        ctx.arena.add(base, barrel, band, h);
        figs[i].position.set(LANES[i] + 1.2, 0, 0); figs[i].rotation.y = -0.4; return b;
      });
      const st = ctx.players.map(() => ({ s: 0, done: 0 }));
      ctx.cam(new THREE.Vector3(0, 6, 15), new THREE.Vector3(0, 2.5, 0));
      await ctx.go();
      let t = 0;
      return loop(ctx, dt => {
        t += dt;
        st.forEach((s, i) => {
          if (s.done) return;
          const press = ctx.cpu(i) != null ? cpuMash(ctx.cpu(i), dt) : ctx.pressed(i);
          if (press) { s.s += 0.034; sfx('tick'); balloons[i].scale.y = 0.3 + s.s * 2.2; ctx.anim(figs[i], 'interact-right'); handles[i].position.y = 1.55; }
          handles[i].position.y = damp(handles[i].position.y, 1.9, 9, dt);
          balloons[i].scale.x = balloons[i].scale.z = damp(balloons[i].scale.x, 0.3 + s.s * 2, 10, dt); balloons[i].scale.y = damp(balloons[i].scale.y, 0.3 + s.s * 2, 10, dt);
          balloons[i].position.y = 2.5 + balloons[i].scale.y;
          if (s.s >= 1) { s.done = t; balloons[i].visible = false; sfx('boom'); shake(0.4); ctx.fx.burst(balloons[i].position, { color: ctx.players[i].color, count: 60, speed: 10 }); ctx.anim(figs[i], 'emote-yes'); }
        });
        if (st.every(s => s.done) || t > 14) return st.map(s => s.done ? 1000 - s.done * 10 : s.s * 100);
      });
    },
  },
  // ---------------- reaction ----------------
  {
    id: 'draw', name: 'Quick Draw', kind: 'Reaction', how: 'Wait for GO! then press as fast as you can. Press early and you score nothing that round. 3 rounds.',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      figs.forEach((f, i) => { f.position.set(LANES[i], 0, 0); });
      // wild-west showdown: a signal lamp in a housing over a saloon-sand mat, barrels and crates around
      await preload([[LF, 'Sign_05'], ['pirate-kit', 'barrel'], ['pirate-kit', 'crate'], [LF, 'Fence_01']]); // load in parallel before placing
      mat(ctx, 17, 5, 0xd9b26a, 0);
      const post = box(0.5, 6, 0.5, 0x5a3a22); post.position.set(0, 3, -6);
      const house = box(3, 3, 1.2, 0x2a2233); house.position.set(0, 7.2, -6.2);
      const hood = box(3.4, 0.25, 1.8, 0x5a3a22); hood.position.set(0, 8.8, -5.9);
      const lamp = glow(new THREE.SphereGeometry(1.1, 24, 16), 0x552222); lamp.position.set(0, 7.2, -5.6);
      ctx.arena.add(post, house, hood, lamp);
      await prop(ctx, LF, 'Sign_05', 2.6, -3, 0, -5, 0.3).catch(() => null);
      for (const [x, z, r] of [[-10, -3, 0], [-11, -1, 1], [10.5, -3, 2], [-9.5, -5, 0.5]]) await prop(ctx, 'pirate-kit', 'barrel', 1.6, x, 0, z, r);
      for (const [x, z, r] of [[11, -1, 0.4], [9.5, -5.5, 0], [10.2, -5.3, 0.8]]) await prop(ctx, 'pirate-kit', 'crate', 1.5, x, 0, z, r);
      await prop(ctx, LF, 'Fence_01', 3, -6, 0, -7).catch(() => null); await prop(ctx, LF, 'Fence_01', 3, 6, 0, -7).catch(() => null);
      bunting(ctx, V(-12, 6, -7), V(-1.5, 8, -6.2), 1, 10); bunting(ctx, V(1.5, 8, -6.2), V(12, 6, -7), 1, 10);
      ctx.cam(new THREE.Vector3(0, 6, 14), new THREE.Vector3(0, 3, -2));
      const pts = ctx.players.map(() => 0), total = ctx.players.map(() => 0);
      await ctx.go(false);
      for (let round = 0; round < 3; round++) {
        toast(`Round ${round + 1}`, { size: 'small' }); lamp.material.color.set(0x552222);
        figs.forEach(f => ctx.anim(f, 'idle'));
        const goAt = rand(1.6, 4.2), cpuT = ctx.players.map((_, i) => ctx.cpu(i) == null ? null : Math.random() < [0.12, 0.06, 0.02][ctx.cpu(i)] ? rand(0.6, goAt) : goAt + [0.55, 0.38, 0.27][ctx.cpu(i)] + rand(0, 0.15));
        const res = ctx.players.map(() => null); ctx.clear();
        let t = 0, went = false;
        await loop(ctx, dt => {
          t += dt;
          if (!went && t >= goAt) { went = true; lamp.material.color.set(0x5dff8a); sfx('boost'); toast('GO!', { size: 'huge', ms: 700, color: '#5dff8a' }); }
          ctx.players.forEach((_, i) => {
            if (res[i] != null) return;
            const press = cpuT[i] != null ? t >= cpuT[i] : ctx.pressed(i);
            if (press) { res[i] = went ? t - goAt : -1; if (!went) { sfx('wrong'); ctx.anim(figs[i], 'emote-no'); ctx.say(i, 'Too early!'); } else { sfx('shoot'); ctx.anim(figs[i], 'attack-melee-right'); ctx.say(i, (t - goAt).toFixed(3) + 's'); } }
          });
          if (res.every(r => r != null) || (went && t > goAt + 2.5)) return true;
        });
        const valid = res.map((r, i) => r != null && r >= 0 ? r : 99), best = Math.min(...valid);
        if (best < 99) { const w = valid.indexOf(best); pts[w]++; toast(`${ctx.players[w].name} wins the round!`, { size: 'small', color: ctx.players[w].color }); ctx.anim(figs[w], 'emote-yes'); }
        valid.forEach((v, i) => total[i] += Math.min(v, 3));
        await ctx.wait(1600);
      }
      return pts.map((p, i) => p * 100 - total[i]);
    },
  },
  {
    id: 'potato', name: 'Hot Potato Bomb', kind: 'Reaction', how: 'When the bomb lands on you, press to toss it away. Do not be holding it when it blows! 3 bombs.',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      const R = 5, n = N(ctx), seat = i => new THREE.Vector3(Math.cos(i / n * 6.28) * R, 0, Math.sin(i / n * 6.28) * R);
      figs.forEach((f, i) => { f.position.copy(seat(i)); f.lookAt(0, 0, 0); });
      await preload([['pirate-kit', 'barrel'], [LF, 'Pillar_03'], [LF, 'Lantern_01'], ['platformer-kit', 'bomb']]); // load in parallel before placing
      // round striped picnic rug with a coloured pad under each seat, barrels and lanterns around the edge
      const rug = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.4, 0.12, 48), new THREE.MeshStandardMaterial({ roughness: 0.8, map: canvasTex(256, 256, (g, w) => {
        for (let k = 0; k < 16; k++) { g.fillStyle = k % 2 ? '#ff8f5a' : '#ffe2b0'; g.beginPath(); g.moveTo(w / 2, w / 2); g.arc(w / 2, w / 2, w, k / 16 * 6.283, (k + 1) / 16 * 6.283); g.fill(); }
        g.fillStyle = '#ff4d6d'; g.beginPath(); g.arc(w / 2, w / 2, w * 0.12, 0, 7); g.fill();
      }) }));
      rug.position.y = 0.01; rug.receiveShadow = true; ctx.arena.add(rug);
      const rugRim = glow(new THREE.TorusGeometry(7.3, 0.12, 6, 64), 0xffd34d); rugRim.rotation.x = Math.PI / 2; rugRim.position.y = 0.08; ctx.arena.add(rugRim);
      ctx.players.forEach((p, i) => { const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.06, 24), new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.5 })); pad.position.copy(seat(i)).setY(0.09); ctx.arena.add(pad); });
      for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283 + 0.4, x = Math.cos(a) * 9.5, z = Math.sin(a) * 9.5; if (k % 2) await prop(ctx, 'pirate-kit', 'barrel', 1.5, x, 0, z, a); else { await prop(ctx, LF, 'Pillar_03', 3, x, 0, z).catch(() => null); await prop(ctx, LF, 'Lantern_01', 1.2, x, 3, z).catch(() => null); } }
      const bomb = fit(await model('platformer-kit', 'bomb'), 1.4); ctx.arena.add(bomb);
      const mark = glow(new THREE.RingGeometry(1.1, 1.5, 32), 0xff7b00); mark.rotation.x = -Math.PI / 2; mark.position.y = 0.06; ctx.arena.add(mark);
      ctx.cam(new THREE.Vector3(0, 13, 12), new THREE.Vector3(0, 0, 0));
      const booms = ctx.players.map(() => 0);
      await ctx.go(false);
      for (let round = 0; round < 3; round++) {
        let holder = Math.floor(Math.random() * n), from = holder, fly = 1, canAt = 0.5, fuse = rand(6, 11), t = 0, cpuAt = 0;
        bomb.visible = true; toast(`Bomb ${round + 1}`, { size: 'small' }); ctx.clear();
        const setCpu = () => { const l = ctx.cpu(holder); cpuAt = l == null ? 1e9 : t + [0.9, 0.6, 0.35][l] + rand(0.05, 0.4); };
        setCpu();
        await loop(ctx, dt => {
          t += dt; fuse -= dt;
          if (fly < 1) {
            fly = Math.min(1, fly + dt / 0.45);
            bomb.position.lerpVectors(seat(from), seat(holder), fly).setY(1.6 + Math.sin(fly * Math.PI) * 3);
            if (fly >= 1) { canAt = t + 0.3; setCpu(); sfx('land'); ctx.say(holder, 'TOSS IT!'); }
          } else bomb.position.copy(seat(holder)).setY(1.6 + Math.sin(t * 12) * 0.08);
          mark.position.x = seat(holder).x; mark.position.z = seat(holder).z; mark.scale.setScalar(1 + Math.sin(t * 10) * 0.08);
          bomb.rotation.y += dt * 4; bomb.scale.setScalar(1 + (fuse < 2 ? Math.sin(t * 30) * 0.12 : 0));
          if (Math.floor(fuse * (fuse < 3 ? 6 : 2)) !== Math.floor((fuse + dt) * (fuse < 3 ? 6 : 2))) sfx('tick');
          ctx.players.forEach((_, i) => { if (ctx.cpu(i) == null) { const p = ctx.pressed(i); if (p && i === holder && fly >= 1 && t >= canAt) throwIt(); } });
          if (ctx.cpu(holder) != null && fly >= 1 && t >= Math.max(canAt, cpuAt)) throwIt();
          if (fuse <= 0) {
            const victim = holder; booms[victim]++;
            bomb.visible = false; sfx('boom'); shake(0.8); ctx.fx.burst(bomb.position, { color: 0xff7b00, count: 80, speed: 12 });
            ctx.anim(figs[victim], 'die'); ctx.say(victim, 'BOOM!'); return true;
          }
          function throwIt() { const others = [...Array(n).keys()].filter(j => j !== holder); from = holder; holder = pick(others); fly = 0; sfx('whoosh'); ctx.anim(figs[from], 'attack-kick-right'); }
        });
        await ctx.wait(1500); figs.forEach(f => ctx.anim(f, 'idle'));
      }
      return booms.map(b => -b);
    },
  },
  // ---------------- timing ----------------
  {
    id: 'bullseye', name: 'Bullseye Stop', kind: 'Timing', how: 'A marker slides along your bar. Press to stop it on the gold middle. 3 rounds, faster each time.',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      mat(ctx, 17, 5, 0x2d3561, 0.5); await backdrop(ctx, -6, 22, 10);
      // red ends, green middle, gold bullseye: the bar itself shows how good a stop is
      const meter = canvasTex(32, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); [[0, '#ff4d6d'], [0.3, '#ffbe0b'], [0.45, '#5dff8a'], [0.55, '#5dff8a'], [0.7, '#ffbe0b'], [1, '#ff4d6d']].forEach(([o, c]) => gr.addColorStop(o, c)); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.35)'; for (let k = 1; k < 12; k++) g.fillRect(0, k / 12 * h - 1, w, 2); });
      const bars = ctx.players.map((p, i) => {
        const g = new THREE.Group(); g.position.set(LANES[i], 4.2, -1);
        const frame = box(1.1, 6.6, 0.5, 0x1a1f33, { metalness: 0.4 }); frame.position.z = -0.12;
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 6), new THREE.MeshBasicMaterial({ map: meter, toneMapped: false })); bar.position.z = 0.14;
        const gold = glow(new THREE.BoxGeometry(0.72, 0.5, 0.06), 0xffd34d); gold.position.z = 0.16; const mk = glow(new THREE.BoxGeometry(1.3, 0.2, 0.5), p.color); mk.position.z = 0.2;
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 12), shiny(p.color)); cap.position.y = 3.5;
        g.add(frame, bar, gold, mk, cap); ctx.arena.add(g); figs[i].position.set(LANES[i], 0, 1); return mk;
      });
      ctx.cam(new THREE.Vector3(0, 5, 15), new THREE.Vector3(0, 3.5, 0));
      const score = ctx.players.map(() => 0);
      await ctx.go(false);
      for (let round = 0; round < 3; round++) {
        const spd = [2.4, 3.3, 4.4][round], ph = ctx.players.map(() => rand(0, 6)), stop = ctx.players.map(() => null);
        const err = ctx.players.map((_, i) => ctx.cpu(i) == null ? 0 : rand(-1, 1) * [1.2, 0.75, 0.32][ctx.cpu(i)]);
        toast(`Round ${round + 1}`, { size: 'small' }); ctx.clear();
        let t = 0;
        await loop(ctx, dt => {
          t += dt;
          ctx.players.forEach((_, i) => {
            if (stop[i] != null) return;
            const y = Math.sin(ph[i] + t * spd) * 2.8; bars[i].position.y = y;
            const press = ctx.cpu(i) != null ? t > 1 && Math.abs(y - err[i]) < 0.12 : ctx.pressed(i);
            if (press) { stop[i] = Math.abs(y); sfx(stop[i] < 0.3 ? 'correct' : 'hit'); ctx.say(i, stop[i] < 0.3 ? 'Bullseye!' : (100 - stop[i] * 30 | 0) + ' pts'); if (stop[i] < 0.3) ctx.fx.burst(bars[i].getWorldPosition(new THREE.Vector3()), { color: 0xffd34d }); }
          });
          if (stop.every(s => s != null) || t > 8) return true;
        });
        stop.forEach((s, i) => score[i] += Math.max(0, 100 - (s ?? 3) * 30));
        await ctx.wait(1200);
      }
      return score;
    },
  },
  {
    id: 'ten', name: 'Ten Second Timer', kind: 'Timing', how: 'A clock counts up, then hides. Press when you think exactly 10 seconds have passed.',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      figs.forEach((f, i) => f.position.set(LANES[i], 0, 0));
      mat(ctx, 17, 5, 0x1f6f78, 0.3); await backdrop(ctx, -8, 24, 10);
      // big clock: face with 10 marks, a sweeping hand that hides after 3 seconds behind a "?"
      const clock = new THREE.Group(); clock.position.set(0, 3.4, -6); ctx.arena.add(clock);
      const face = new THREE.Mesh(new THREE.CircleGeometry(2.6, 48), new THREE.MeshBasicMaterial({ toneMapped: false, map: canvasTex(256, 256, (g, w) => {
        g.fillStyle = '#fffaf0'; g.beginPath(); g.arc(128, 128, 128, 0, 7); g.fill(); g.fillStyle = '#2a2f45'; g.font = 'bold 30px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
        for (let k = 0; k < 10; k++) { const a = k / 10 * 6.283 - Math.PI / 2; g.fillText(String(k || 10), 128 + Math.cos(a) * 96, 128 + Math.sin(a) * 96); }
      }) }));
      const rim = new THREE.Mesh(new THREE.TorusGeometry(2.7, 0.25, 10, 48), shiny(0xffd34d, { metalness: 0.6 })); const back = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 0.4, 48), shiny(0xff4d6d)); back.rotation.x = Math.PI / 2; back.position.z = -0.25;
      const hand = new THREE.Group(), stick = box(0.16, 2, 0.08, 0xff4d6d); stick.position.y = 0.9; hand.add(stick); hand.position.z = 0.06;
      const qmark = textPlane('?', 3, { w: 256, h: 256, bg: null, color: '#2a2f45', font: 'bold 200px system-ui' }); qmark.position.z = 0.08; qmark.visible = false;
      clock.add(back, face, rim, hand, qmark);
      ctx.cam(new THREE.Vector3(0, 5, 14), new THREE.Vector3(0, 3.6, 0));
      const stop = ctx.players.map(() => null), cpuT = ctx.players.map((_, i) => ctx.cpu(i) == null ? null : 10 + rand(-1, 1) * [1.1, 0.55, 0.2][ctx.cpu(i)]);
      await ctx.go();
      let t = 0;
      await loop(ctx, dt => {
        t += dt;
        ctx.ui(`<div class="pg-clock">${t < 3 ? t.toFixed(2) : '?.??'}</div>`);
        hand.rotation.z = -t / 10 * 6.283; hand.visible = t < 3; qmark.visible = t >= 3;
        ctx.players.forEach((_, i) => { if (stop[i] != null) return; if (cpuT[i] != null ? t >= cpuT[i] : ctx.pressed(i)) { stop[i] = t; sfx('click'); ctx.anim(figs[i], 'emote-yes'); ctx.say(i, 'Stopped!'); } });
        if (stop.every(s => s != null) || t > 16) return true;
      });
      ctx.ui(''); stop.forEach((s, i) => ctx.say(i, s == null ? 'No press' : s.toFixed(2) + 's'));
      await ctx.wait(2200);
      return stop.map(s => s == null ? -99 : -Math.abs(s - 10));
    },
  },
  {
    id: 'stack', name: 'Stack Attack', kind: 'Timing', how: 'A block slides over your tower. Press to drop it. Overhangs get cut off. Tallest tower wins.',
    async run(ctx) {
      mat(ctx, 26, 6, 0x3b2f6b, 0); await backdrop(ctx, -7, 28, 12);
      const H = 0.6, base = ctx.players.map((p, i) => {
        const b = box(3, H, 3, 0xe8e2d4); b.position.set(LANES[i] * 1.4, H / 2, 0); const plinth = box(3.8, 0.3, 3.8, p.color); plinth.position.set(LANES[i] * 1.4, 0.15, 0); ctx.arena.add(b, plinth);
        const flag = textPlane(ctx.players[i].name, 3, { w: 384, h: 128, bg: p.color, font: 'bold 64px system-ui' }); flag.position.set(LANES[i] * 1.4, 0.6, 1.95); flag.rotation.x = -0.3; ctx.arena.add(flag);
        return { w: 3, x: LANES[i] * 1.4, n: 0, mov: null, dead: false }; });
      const spawn = (s, i) => { const m = box(s.w, H, 3, ctx.players[i].color); m.position.set(s.x, H / 2 + (s.n + 1) * H, 0); ctx.arena.add(m); s.mov = m; s.ph = rand(0, 6); s.err = ctx.cpu(i) == null ? 0 : rand(-1, 1) * [1.0, 0.6, 0.28][ctx.cpu(i)]; };
      base.forEach(spawn);
      let camY = 4; ctx.cam(new THREE.Vector3(0, 7, 22), new THREE.Vector3(0, 3, 0));
      await ctx.go();
      let t = 0;
      return loop(ctx, dt => {
        t += dt;
        base.forEach((s, i) => {
          if (s.dead) return;
          const off = Math.sin(s.ph + t * (2.2 + s.n * 0.3)) * 2.6; s.mov.position.x = s.x + off;
          const press = ctx.cpu(i) != null ? Math.abs(off - s.err) < 0.1 : ctx.pressed(i);
          if (!press) return;
          const over = Math.abs(off), keep = s.w - over;
          if (keep <= 0.1) { s.dead = true; s.mov.visible = false; sfx('wrong'); ctx.say(i, 'Missed!'); return; }
          s.mov.scale.x = keep / s.w; s.mov.position.x = s.x + off / 2; s.x += off / 2; s.w = keep; s.n++;
          sfx(over < 0.12 ? 'correct' : 'stack'); if (over < 0.12) ctx.say(i, 'Perfect!');
          if (s.n >= 30) { s.dead = true; return; }
          spawn(s, i);
        });
        camY = damp(camY, 3 + Math.max(...base.map(s => s.n)) * H, 3, dt);
        ctx.cam(new THREE.Vector3(0, camY + 4, 22), new THREE.Vector3(0, camY, 0));
        if (base.every(s => s.dead) || t > 25) return base.map(s => s.n + s.w / 10);
      });
    },
  },
  {
    id: 'target', name: 'Target Shot', kind: 'Timing', how: 'Your aim drifts across the target. Press to fire. 3 shots each, centre scores most.',
    async run(ctx) {
      const tex = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); ['#fff', '#ff4d6d', '#fff', '#ff4d6d', '#ffd34d'].forEach((col, k) => { g.fillStyle = col; g.beginPath(); g.arc(128, 128, 124 - k * 26, 0, 7); g.fill(); }); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
      const R = 1.8, aims = ctx.players.map((p, i) => {
        const tg = new THREE.Mesh(new THREE.CircleGeometry(R, 40), new THREE.MeshBasicMaterial({ map: tex })); tg.position.set(LANES[i], 4, -2); ctx.arena.add(tg);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(R + 0.08, 0.14, 8, 40), shiny(p.color)); rim.position.copy(tg.position); ctx.arena.add(rim);
        const board = box(4.1, 4.1, 0.3, 0x8b5a2b, { roughness: 0.8 }); board.position.set(LANES[i], 4, -2.2);
        const legL = box(0.3, 4.4, 0.3, 0x6b4220), legR = legL.clone(); legL.position.set(LANES[i] - 1.4, 2.2, -2.45); legR.position.set(LANES[i] + 1.4, 2.2, -2.45); legL.rotation.z = 0.08; legR.rotation.z = -0.08;
        ctx.arena.add(board, legL, legR);
        const a = glow(new THREE.RingGeometry(0.16, 0.26, 20), p.color); a.position.set(LANES[i], 4, -1.9); ctx.arena.add(a); return a;
      });
      mat(ctx, 17, 4, 0x2f6b3b, 3); await backdrop(ctx, -6, 22, 10);
      for (const [x, z] of [[-10, -1], [-10.6, 0.6], [10.2, -1], [10.8, 0.8]]) await prop(ctx, 'pirate-kit', 'barrel', 1.6, x, 0, z);
      ctx.cam(new THREE.Vector3(0, 4, 13), new THREE.Vector3(0, 4, 0));
      const shots = ctx.players.map(() => []), ph = ctx.players.map(() => [rand(0, 6), rand(0, 6)]), errs = ctx.players.map((_, i) => ctx.cpu(i) == null ? 0 : [1.3, 0.9, 0.45][ctx.cpu(i)]);
      let cpuWant = ctx.players.map((_, i) => rand(0, errs[i]));
      await ctx.go();
      let t = 0;
      return loop(ctx, dt => {
        t += dt;
        ctx.players.forEach((_, i) => {
          if (shots[i].length >= 3) return;
          const x = Math.sin(ph[i][0] + t * 1.9) * 1.7, y = Math.sin(ph[i][1] + t * 2.7) * 1.7; aims[i].position.x = LANES[i] + x; aims[i].position.y = 4 + y;
          const d = Math.hypot(x, y);
          const press = ctx.cpu(i) != null ? d < cpuWant[i] + 0.08 || (t > 6 * (shots[i].length + 1)) : ctx.pressed(i);
          if (!press) return;
          const pts = d < 0.35 ? 100 : d < 0.7 ? 60 : d < 1.05 ? 35 : d < 1.4 ? 15 : d < R ? 5 : 0;
          shots[i].push(pts); cpuWant[i] = rand(0, errs[i]); sfx(pts >= 60 ? 'correct' : 'shoot'); ctx.say(i, pts + ' pts');
          const hole = glow(new THREE.CircleGeometry(0.12, 12), 0x111111); hole.position.set(aims[i].position.x, aims[i].position.y, -1.95); ctx.arena.add(hole);
          if (pts >= 60) ctx.fx.burst(hole.position, { color: ctx.players[i].color, count: 20 });
        });
        if (shots.every(s => s.length >= 3) || t > 22) return shots.map(s => s.reduce((a, b) => a + b, 0));
      });
    },
  },
  // ---------------- skill ----------------
  {
    id: 'leap', name: 'Log Leap', kind: 'Skill', how: 'A log sweeps around the ring. Press to jump over it. It speeds up. Last one standing wins.',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      const n = N(ctx), ang = ctx.players.map((_, i) => i / n * 6.28 + 0.6), R = 5.5;
      figs.forEach((f, i) => { f.position.set(Math.cos(ang[i]) * R, 0, Math.sin(ang[i]) * R); f.lookAt(0, 0, 0); });
      const pivot = new THREE.Group(); ctx.arena.add(pivot);
      await preload([['platformer-kit', 'flowers'], ['platformer-kit', 'flowers-tall'], ['platformer-kit', 'mushrooms'], ['platformer-kit', 'plant'], ['platformer-kit', 'tree']]); // load in parallel before placing
      const bark = canvasTex(64, 256, (g, w, h) => { g.fillStyle = '#8b5a2b'; g.fillRect(0, 0, w, h); for (let k = 0; k < 40; k++) { g.fillStyle = k % 2 ? '#6b4220' : '#a06a36'; g.fillRect(rand(0, w), rand(0, h), rand(2, 5), rand(20, 70)); } }, [3, 1]);
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 9, 16), new THREE.MeshStandardMaterial({ map: bark, roughness: 0.9 })); log.rotation.z = Math.PI / 2; log.position.set(4.5, 0.45, 0); log.castShadow = true; pivot.add(log);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.25, 1.6, 16), new THREE.MeshStandardMaterial({ map: bark, roughness: 0.9 })); hub.position.y = 0.8; hub.castShadow = true; ctx.arena.add(hub);
      const rings = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, g => { for (let r = 64; r > 0; r -= 8) { g.fillStyle = r % 16 ? '#e0b77a' : '#c99a5a'; g.beginPath(); g.arc(64, 64, r, 0, 7); g.fill(); } }) })); rings.rotation.x = -Math.PI / 2; rings.position.y = 1.61; ctx.arena.add(rings);
      for (let k = 0; k < 18; k++) { const a = k / 18 * 6.283, r = rand(9.2, 11); await prop(ctx, 'platformer-kit', ['flowers', 'flowers-tall', 'mushrooms', 'plant'][k % 4], rand(0.8, 1.3), Math.cos(a) * r, 0, Math.sin(a) * r, rand(0, 6), 'max'); }
      for (let k = 0; k < 6; k++) { const a = k / 6 * 6.283 + 0.5; await prop(ctx, 'platformer-kit', 'tree', 4.5, Math.cos(a) * 14, 0, Math.sin(a) * 14 - 2, rand(0, 6)); }
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(8, 8.3, 0.3, 48), new THREE.MeshStandardMaterial({ roughness: 0.9, map: canvasTex(256, 256, (g, w) => { for (let r = 128; r > 0; r -= 16) { g.fillStyle = (r / 16) % 2 ? '#5cbf62' : '#4fae5a'; g.beginPath(); g.arc(w / 2, w / 2, r, 0, 7); g.fill(); } }) })); pad.position.y = -0.1; pad.receiveShadow = true; ctx.arena.add(pad);
      const edge = glow(new THREE.TorusGeometry(8.1, 0.15, 6, 64), 0xffd34d); edge.rotation.x = Math.PI / 2; edge.position.y = 0.06; ctx.arena.add(edge);
      ctx.cam(new THREE.Vector3(0, 14, 13), new THREE.Vector3(0, 0, 0));
      const st = ctx.players.map(() => ({ y: 0, vy: 0, out: 0 }));
      await ctx.go();
      let t = 0, a = 3.4, w = 1.5;
      return loop(ctx, dt => {
        t += dt; w += dt * 0.16; a += w * dt; pivot.rotation.y = -a;
        st.forEach((s, i) => {
          if (s.out) return;
          const onGround = s.y <= 0;
          let ahead = ((ang[i] - a) % 6.283 + 6.283) % 6.283; // radians until the log reaches this player
          if (ctx.cpu(i) != null && s.plan == null) s.plan = Math.random() < [0.16, 0.08, 0.03][ctx.cpu(i)] * (1 + t / 10) ? rand(0.02, 0.07) : rand(0.14, 0.3); // sometimes a CPU mistimes, more often as it speeds up
          const press = ctx.cpu(i) != null ? onGround && ahead / w < s.plan && ahead > 0.05 && ((s.plan = null), true) : ctx.pressed(i);
          if (press && onGround) { s.vy = 9; sfx('jump'); ctx.anim(figs[i], 'jump'); }
          s.vy -= 26 * dt; s.y = Math.max(0, s.y + s.vy * dt); if (s.y === 0 && s.vy < 0) { if (!onGround) ctx.anim(figs[i], 'idle'); s.vy = 0; }
          figs[i].position.y = s.y;
          if ((ahead < 0.12 || ahead > 6.2) && s.y < 0.7) { s.out = t; sfx('hit'); shake(0.3); ctx.anim(figs[i], 'die'); ctx.say(i, 'Out!'); }
        });
        const alive = st.filter(s => !s.out).length;
        if (alive <= (n > 1 ? 1 : 0) || t > 28) return st.map(s => s.out || 100);
      });
    },
  },
  {
    id: 'coins', name: 'Coin Shower', kind: 'Skill', how: 'You run back and forth on your lane. Press to turn around. Grab coins, dodge bombs!',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      const rows = [-3.6, -1.2, 1.2, 3.6], W = 8;
      await preload([['pirate-kit', 'palm-detailed-bend'], ['pirate-kit', 'chest'], ['pirate-kit', 'ship-pirate-large'], [LF, 'Coin_01'], ['platformer-kit', 'bomb']]); // load in parallel before placing
      const planks = canvasTex(512, 64, (g, w, h) => { g.fillStyle = '#b07a45'; g.fillRect(0, 0, w, h); g.fillStyle = '#7a4f28'; for (let x = 0; x < w; x += 48) g.fillRect(x, 0, 3, h); g.fillRect(0, h / 2 - 1, w, 2); });
      const dock = box(W * 2 + 3, 0.9, 11, 0x3a9fd8, { roughness: 0.15, transparent: true, opacity: 0.85 }); dock.position.set(0, -0.43, 0); dock.castShadow = false; ctx.arena.add(dock);
      for (const x of [-W - 2.6, W + 2.6]) { await prop(ctx, 'pirate-kit', 'palm-detailed-bend', 6, x, 0, -4.5, x < 0 ? 0.6 : 2.6); await prop(ctx, 'pirate-kit', 'chest', 1.4, x * 0.98, 0, 3.8, x < 0 ? 0.4 : -0.4); }
      await prop(ctx, 'pirate-kit', 'ship-pirate-large', 16, 4, -0.6, -16, -0.4, 'max');
      rows.slice(0, N(ctx)).forEach((z, i) => { const s = box(W * 2 + 2, 0.14, 2, 0xffffff, { map: planks, roughness: 0.8 }); s.position.set(0, 0.05, z); ctx.arena.add(s); figs[i].position.set(rand(-4, 4), 0, z); });
      const coinP = recolor(fit(await model(LF, 'Coin_01'), 1.1, 'max'), 0xffc93c), bombP = fit(await model('platformer-kit', 'bomb'), 1.1);
      const drops = [], st = ctx.players.map(() => ({ dir: Math.random() < 0.5 ? -1 : 1, n: 0, stun: 0, think: 0 }));
      ctx.cam(new THREE.Vector3(0, 7.5, 13), new THREE.Vector3(0, 1.5, 0));
      await ctx.go();
      let t = 0, spawnT = 0, dealt = 0;
      return loop(ctx, dt => {
        t += dt; spawnT -= dt;
        if (spawnT <= 0 && t < 20) { spawnT = 0.28; const bomb = Math.random() < 0.18, o = (bomb ? bombP : coinP).clone(); const row = dealt++ % N(ctx); /* round-robin: every lane gets the same share */ o.position.set(rand(-W, W), 12, rows[row]); o.userData = { row, bomb, vy: 0 }; ctx.arena.add(o); drops.push(o); }
        for (let k = drops.length - 1; k >= 0; k--) {
          const d = drops[k]; d.userData.vy -= 14 * dt; d.position.y += d.userData.vy * dt; d.rotation.y += dt * 5;
          const f = figs[d.userData.row], s = st[d.userData.row];
          if (d.position.y < 1.6 && d.position.y > 0 && Math.abs(f.position.x - d.position.x) < 1.1) {
            if (d.userData.bomb) { s.n = Math.max(0, s.n - 3); s.stun = 1; sfx('boom'); ctx.fx.burst(d.position, { color: 0xff7b00 }); ctx.say(d.userData.row, '−3'); }
            else { s.n++; sfx('coin'); ctx.fx.burst(d.position, { color: 0xffd34d, count: 10 }); ctx.say(d.userData.row, s.n + ' coins'); }
            d.removeFromParent(); drops.splice(k, 1); continue;
          }
          if (d.position.y < -1) { d.removeFromParent(); drops.splice(k, 1); }
        }
        st.forEach((s, i) => {
          const f = figs[i]; s.stun -= dt;
          let press = false;
          if (ctx.cpu(i) != null) {
            s.think -= dt;
            if (s.think <= 0) {
              s.think = [0.5, 0.3, 0.15][ctx.cpu(i)];
              const mine = drops.filter(d => d.userData.row === i && !d.userData.bomb && d.position.y < 9).sort((a, b) => a.position.y - b.position.y)[0];
              if (mine && Math.sign(mine.position.x - f.position.x) !== s.dir && Math.abs(mine.position.x - f.position.x) > 0.6) press = true;
            }
          } else press = ctx.pressed(i);
          if (press) s.dir *= -1;
          if (s.stun <= 0) f.position.x += s.dir * 6 * dt;
          if (Math.abs(f.position.x) > W) { f.position.x = Math.sign(f.position.x) * W; s.dir *= -1; }
          f.rotation.y = s.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
          const want = s.stun > 0 ? 'die' : 'sprint'; if (f.userData.clip !== want) { f.userData.clip = want; ctx.anim(f, want); }
        });
        if (t > 22 && !drops.length) return st.map(s => s.n);
      });
    },
  },
  // ---------------- luck ----------------
  {
    id: 'chests', name: 'Lucky Chests', kind: 'Luck', how: 'Take turns picking a chest. A light moves over the chests: press to claim the lit one. One holds a jackpot!',
    async run(ctx) {
      const n = N(ctx), vals = [30, 15, 5, 0].slice(0, Math.max(n, 2)).sort(() => Math.random() - 0.5);
      const proto = await model(LF, 'Chest_01'), xs = vals.map((_, k) => (k - (vals.length - 1) / 2) * 4);
      await preload([[LF, 'Pillar_03'], [LF, 'Lantern_01'], [LF, 'Gem_01'], [LF, 'Coin_01']]); // load in parallel before placing
      mat(ctx, xs.length * 4 + 4, 9, 0x4a1f5c, 0); await backdrop(ctx, -7, xs.length * 4 + 8, 10);
      const chests = vals.map((v, k) => { const ped = box(3.2, 0.5, 3.2, 0xffd34d, { metalness: 0.5, roughness: 0.3 }); ped.position.set(xs[k], 0.25, -2); ctx.arena.add(ped); const c = fit(proto.clone(), 2.6, 'x'); c.position.set(xs[k], 0.5, -2); ctx.arena.add(c); return c; });
      for (const s of [-1, 1]) { const x = s * (xs.length * 2 + 1.5); await prop(ctx, LF, 'Pillar_03', 3.2, x, 0, -2).catch(() => null); await prop(ctx, LF, 'Lantern_01', 1.3, x, 3.2, -2).catch(() => null); for (let k = 0; k < 5; k++) await prop(ctx, LF, k % 2 ? 'Gem_01' : 'Coin_01', 0.7, x + rand(-0.9, 0.9), 0, 0.5 + rand(-0.8, 0.8), rand(0, 6), 'max').catch(() => null); }
      const light = glow(new THREE.RingGeometry(1.6, 1.9, 32), 0xffd34d); light.rotation.x = -Math.PI / 2; light.position.y = 0.55; ctx.arena.add(light);
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      figs.forEach((f, i) => f.position.set(LANES[i], 0, 4));
      ctx.cam(new THREE.Vector3(0, 8, 14), new THREE.Vector3(0, 0, -1));
      await ctx.go(false);
      const owner = vals.map(() => null), order = [...Array(n).keys()].sort(() => Math.random() - 0.5);
      for (const i of order) {
        toast(`${ctx.players[i].name}: pick!`, { size: 'small', color: ctx.players[i].color }); ctx.clear();
        const free = owner.map((o, k) => o == null ? k : -1).filter(k => k >= 0);
        let t = 0, cur = 0, cpuAt = rand(1.2, 2.6);
        const k = await loop(ctx, dt => {
          t += dt; cur = Math.floor(t / 0.55) % free.length; light.position.x = xs[free[cur]]; light.position.z = -2;
          if (Math.floor(t / 0.55) !== Math.floor((t - dt) / 0.55)) sfx('tick');
          if (ctx.cpu(i) != null ? t > cpuAt : ctx.pressed(i)) return free[cur];
          if (t > 10) return free[cur];
        });
        owner[k] = i; sfx('click'); figs[i].position.set(xs[k], 0, 0.2); figs[i].rotation.y = Math.PI; ctx.say(i, 'Chest ' + (k + 1));
        await ctx.wait(500);
      }
      light.visible = false;
      const score = ctx.players.map(() => 0);
      for (let k = 0; k < vals.length; k++) {
        chests[k].children[0].rotation.x = -0.6; const top = chests[k].position.clone().setY(3.1);
        const label = textPlane(vals[k] ? `${vals[k]}` : 'Empty', 2.4, { bg: vals[k] ? 'rgba(255,190,11,.95)' : 'rgba(40,40,60,.9)', color: vals[k] ? '#2a1d00' : '#fff', w: 256, h: 128 }); label.position.copy(top).setY(3.4); ctx.arena.add(label);
        sfx(vals[k] >= 15 ? 'power' : vals[k] ? 'coin' : 'wrong'); if (vals[k] >= 15) ctx.fx.burst(top, { color: 0xffd34d, count: 50 });
        if (owner[k] != null) { score[owner[k]] = vals[k]; ctx.anim(figs[owner[k]], vals[k] >= 15 ? 'emote-yes' : vals[k] ? 'idle' : 'emote-no'); }
        await ctx.wait(700);
      }
      await ctx.wait(1200);
      return score;
    },
  },
  // ---------------- review ----------------
  {
    id: 'buzzer', name: 'Buzzer Brawl', kind: 'Review', review: true, how: 'A question appears. Press your button to buzz in, then pick the answer. Right = 1 point. Wrong = you sit out that question. First to 3!',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      await preload([['racing-kit', 'lightPostLarge']]); // load in parallel before placing
      mat(ctx, 18, 6, 0x2a1f4f, 0.5);
      figs.forEach((f, i) => {
        f.position.set(LANES[i], 0, 0); const p = ctx.players[i];
        const pod = box(2.2, 1.3, 1.3, 0x1c1a33, { metalness: 0.3 }); pod.position.set(LANES[i], 0.65, 1.3);
        const front = box(1.9, 0.9, 0.1, p.color, { emissive: p.color, emissiveIntensity: 0.25 }); front.position.set(LANES[i], 0.7, 1.97);
        const top = glow(new THREE.BoxGeometry(2.3, 0.12, 1.4), p.color); top.position.set(LANES[i], 1.36, 1.3);
        const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.18, 20), shiny(0xff3355)); btn.position.set(LANES[i], 1.5, 1.4);
        const name = textPlane(p.name, 1.7, { w: 384, h: 128, bg: null, font: 'bold 72px system-ui' }); name.position.set(LANES[i], 0.7, 2.04);
        ctx.arena.add(pod, front, top, btn, name);
      });
      const wall = box(22, 8, 0.6, 0x231a44); wall.position.set(0, 4, -6); ctx.arena.add(wall);
      bulbs(ctx, 0, 4.2, -5.6, 20.6, 6.8);
      const sign = textPlane('BUZZER BRAWL', 12, { w: 1024, h: 200, bg: 'rgba(255,77,109,.95)', font: 'bold 120px system-ui', border: '#ffd34d' }); sign.position.set(0, 5.6, -5.6); ctx.arena.add(sign);
      await prop(ctx, 'racing-kit', 'lightPostLarge', 7, -12.5, 0, -5).catch(() => null); await prop(ctx, 'racing-kit', 'lightPostLarge', 7, 12.5, 0, -5).catch(() => null);
      ctx.cam(new THREE.Vector3(0, 5, 13), new THREE.Vector3(0, 2, 0));
      const pts = ctx.players.map(() => 0);
      await ctx.go(false);
      for (let q = 0; q < 7 && Math.max(...pts) < 3; q++) {
        const qq = ctx.quiz.next(), out = new Set();
        ctx.showQ(qq);
        let t = 0; const cpuBuzz = ctx.players.map((_, i) => ctx.cpu(i) == null ? null : rand(2, 6) - ctx.cpu(i) * 0.8);
        ctx.clear();
        let done = false;
        while (!done) {
          const who = await loop(ctx, dt => {
            t += dt;
            for (let i = 0; i < N(ctx); i++) if (!out.has(i) && (cpuBuzz[i] != null ? t > cpuBuzz[i] : ctx.pressed(i))) return i;
            if (t > 14 || out.size >= N(ctx)) return -1;
          });
          if (who < 0) { ctx.revealQ(qq); sfx('wrong'); await ctx.wait(1800); break; }
          sfx('boost'); ctx.say(who, 'BUZZ!'); ctx.anim(figs[who], 'interact-right');
          const ok = await ctx.answerQ(qq, who);
          if (ok) { pts[who]++; ctx.anim(figs[who], 'emote-yes'); ctx.say(who, pts[who] + ' pts'); done = true; await ctx.wait(1300); }
          else { out.add(who); ctx.anim(figs[who], 'emote-no'); cpuBuzz.forEach((c, i) => { if (c != null) cpuBuzz[i] = Math.max(c, t + rand(0.8, 2)); }); if (out.size >= N(ctx)) { ctx.revealQ(qq); await ctx.wait(1500); done = true; } else ctx.showQ(qq, out); }
        }
        ctx.hideQ();
      }
      return pts;
    },
  },
  {
    id: 'trapdoor', name: 'Trapdoor Trivia', kind: 'Review', review: true, how: 'A light moves across the answers A to D. Press when it is on the right answer to run there. Wrong platforms drop! 4 questions.',
    async run(ctx) {
      const figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      const COLORS = [0xff4d6d, 0x3a86ff, 0xffbe0b, 0x2ec4b6], X = [-7.5, -2.5, 2.5, 7.5];
      const pads = X.map((x, k) => {
        const p = box(4.4, 0.6, 4.4, COLORS[k]); p.position.set(x, -0.3, -3); ctx.arena.add(p);
        const letter = textPlane('ABCD'[k], 2.4, { w: 256, h: 256, bg: null, color: 'rgba(255,255,255,.9)', font: 'bold 220px system-ui' }); letter.rotation.x = -Math.PI / 2; letter.position.y = 0.31; p.add(letter);
        return p;
      });
      await backdrop(ctx, -9, 26, 11);
      const start = box(22, 0.6, 3, 0xffffff, { map: canvasTex(512, 64, (g, w, h) => { g.fillStyle = '#b07a45'; g.fillRect(0, 0, w, h); g.fillStyle = '#7a4f28'; for (let x = 0; x < w; x += 40) g.fillRect(x, 0, 3, h); }), roughness: 0.8 }); start.position.set(0, -0.3, 3); ctx.arena.add(start);
      const light = glow(new THREE.RingGeometry(2, 2.3, 32), 0xffffff); light.rotation.x = -Math.PI / 2; light.position.set(0, 0.05, -3); ctx.arena.add(light);
      let labels = [];
      ctx.cam(new THREE.Vector3(0, 11, 15), new THREE.Vector3(0, 0, -2));
      const pts = ctx.players.map(() => 0);
      await ctx.go(false);
      for (let q = 0; q < 4; q++) {
        const qq = ctx.quiz.next(), nC = qq.choices.length;
        labels.forEach(l => l.removeFromParent());
        labels = qq.choices.map((c, k) => { const l = textPlane(`${'ABCD'[k]}: ${c}`, 4.8, { w: 512, h: 220, font: 'bold 52px system-ui' }); l.position.set(X[k], 3.2, -5.4); l.rotation.x = -0.35; ctx.arena.add(l); return l; });
        pads.forEach((p, k) => { p.visible = k < nC; p.position.y = -0.3; });
        figs.forEach((f, i) => { f.position.set(LANES[i], 0, 3); f.rotation.y = Math.PI; ctx.anim(f, 'idle'); });
        ctx.ui(`<div class="pg-qline">${ctx.esc(qq.q)}</div>`); ctx.clear();
        const lock = ctx.players.map(() => null), lockT = ctx.players.map(() => 99);
        const want = ctx.players.map((_, i) => ctx.cpu(i) == null ? null : Math.random() < [0.55, 0.72, 0.88][ctx.cpu(i)] ? qq.answer : pick([...Array(nC).keys()]));
        const cpuMin = ctx.players.map(() => rand(1.5, 4));
        let t = 0;
        await loop(ctx, dt => {
          t += dt; const cur = Math.floor(t / 0.8) % nC; light.position.x = X[cur];
          if (Math.floor(t / 0.8) !== Math.floor((t - dt) / 0.8)) sfx('tick');
          ctx.players.forEach((_, i) => {
            if (lock[i] != null) { const f = figs[i]; f.position.x = damp(f.position.x, X[lock[i]] + (i - 1.5) * 0.7, 4, dt); f.position.z = damp(f.position.z, -3, 4, dt); return; }
            if (ctx.cpu(i) != null ? t > cpuMin[i] && cur === want[i] : ctx.pressed(i)) { lock[i] = cur; lockT[i] = t; sfx('click'); ctx.anim(figs[i], 'sprint'); ctx.say(i, 'ABCD'[cur]); }
          });
          ctx.ui(`<div class="pg-qline">${ctx.esc(qq.q)}<div class="pg-abcd">${qq.choices.map((c, k) => `<span class="${k === cur ? 'on' : ''}">${'ABCD'[k]}: ${ctx.esc(c)}</span>`).join('')}</div></div><div class="pg-timer">${Math.max(0, 10 - t).toFixed(0)}</div>`);
          if (lock.every(l => l != null) || t > 10) return true;
        });
        await ctx.wait(500);
        // drop the wrong pads
        let k2 = 0;
        await loop(ctx, dt => { k2 += dt; pads.forEach((p, k) => { if (k !== qq.answer) p.position.y -= dt * 14 * k2; }); figs.forEach((f, i) => { if (lock[i] !== qq.answer) f.position.y -= dt * 14 * k2; }); if (k2 > 1) return true; });
        const firstRight = lock.map((l, i) => l === qq.answer ? lockT[i] : 99), best = Math.min(...firstRight);
        lock.forEach((l, i) => { const ok = l === qq.answer; ctx.record(i, qq, ok); if (ok) { pts[i] += 1 + (lockT[i] === best ? 0.5 : 0); ctx.anim(figs[i], 'emote-yes'); } });
        sfx('correct'); toast(`Answer: ${'ABCD'[qq.answer]}`, { size: 'small', color: '#5dff8a' });
        figs.forEach(f => { f.position.y = 0; });
        await ctx.wait(1700);
      }
      ctx.ui(''); labels.forEach(l => l.removeFromParent());
      return pts;
    },
  },
];
