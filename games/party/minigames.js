// Gem Party minigames. Every game is one button per player (mash, timing, reaction, picking) or a review question game,
// so four people can share one keyboard or a touch board. Each run(ctx) resolves to scores[] (higher is better).
import { THREE, model, fit, textPlane, rand, pick, clamp, damp, shake } from '../../shared/engine.js';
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

export const MINIGAMES = [
  // ---------------- mash ----------------
  {
    id: 'dash', name: 'Mash Dash', kind: 'Mash', how: 'Mash your button to sprint. First across the finish line wins.',
    async run(ctx) {
      const L = 34, figs = await Promise.all(ctx.players.map((_, i) => ctx.figure(i)));
      const track = box(18, 0.4, L + 10, 0xd98c5f); track.receiveShadow = false; track.position.set(0, -0.14, -L / 2 + 10); ctx.arena.add(track);
      LANES.forEach(x => { const s = box(0.2, 0.05, L + 10, 0xffffff); s.position.set(x + 2, 0.08, -L / 2 + 10); ctx.arena.add(s); });
      const fin = glow(new THREE.BoxGeometry(18, 0.06, 1.2), 0xffffff); fin.position.set(0, 0.05, -L + 14); ctx.arena.add(fin);
      figs.forEach((f, i) => { f.position.set(LANES[i], 0, 14); f.rotation.y = Math.PI; });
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
      const balloons = ctx.players.map((p, i) => {
        const b = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.25 }));
        b.position.set(LANES[i], 3, -1.5); b.scale.setScalar(0.3); b.castShadow = true; ctx.arena.add(b);
        const pump = box(0.8, 1.6, 0.8, 0x666c80); pump.position.set(LANES[i], 0.8, -1.5); ctx.arena.add(pump);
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
          if (press) { s.s += 0.034; sfx('tick'); balloons[i].scale.y = 0.3 + s.s * 2.2; ctx.anim(figs[i], 'interact-right'); }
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
      const lamp = glow(new THREE.SphereGeometry(1.2, 24, 16), 0x552222); lamp.position.set(0, 7, -6); ctx.arena.add(lamp);
      const post = box(0.4, 7, 0.4, 0x333344); post.position.set(0, 3.5, -6); ctx.arena.add(post);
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
      const bars = ctx.players.map((p, i) => {
        const g = new THREE.Group(); g.position.set(LANES[i], 4.2, -1);
        const bar = box(0.6, 6, 0.3, 0x283050); const gold = glow(new THREE.BoxGeometry(0.66, 0.5, 0.34), 0xffd34d); const mk = glow(new THREE.BoxGeometry(1.1, 0.18, 0.5), p.color);
        g.add(bar, gold, mk); ctx.arena.add(g); figs[i].position.set(LANES[i], 0, 1); return mk;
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
      ctx.cam(new THREE.Vector3(0, 5, 14), new THREE.Vector3(0, 3, 0));
      const stop = ctx.players.map(() => null), cpuT = ctx.players.map((_, i) => ctx.cpu(i) == null ? null : 10 + rand(-1, 1) * [1.1, 0.55, 0.2][ctx.cpu(i)]);
      await ctx.go();
      let t = 0;
      await loop(ctx, dt => {
        t += dt;
        ctx.ui(`<div class="pg-clock">${t < 3 ? t.toFixed(2) : '?.??'}</div>`);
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
      const H = 0.6, base = ctx.players.map((p, i) => { const b = box(3, H, 3, 0x555b70); b.position.set(LANES[i] * 1.4, H / 2, 0); ctx.arena.add(b); return { w: 3, x: LANES[i] * 1.4, n: 0, mov: null, dead: false }; });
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
        const a = glow(new THREE.RingGeometry(0.16, 0.26, 20), p.color); a.position.set(LANES[i], 4, -1.9); ctx.arena.add(a); return a;
      });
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
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 9, 12), new THREE.MeshStandardMaterial({ color: 0x8b5a2b })); log.rotation.z = Math.PI / 2; log.position.set(4.5, 0.45, 0); log.castShadow = true; pivot.add(log);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.2, 1.6, 16), new THREE.MeshStandardMaterial({ color: 0x8b5a2b })); hub.position.y = 0.8; ctx.arena.add(hub);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(8, 8.3, 0.3, 48), new THREE.MeshStandardMaterial({ color: 0x4fae5a })); pad.position.y = -0.1; pad.receiveShadow = true; ctx.arena.add(pad);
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
      rows.slice(0, N(ctx)).forEach((z, i) => { const s = box(W * 2 + 2, 0.3, 1.8, 0x3b4466); s.position.set(0, -0.15, z); ctx.arena.add(s); figs[i].position.set(rand(-4, 4), 0, z); });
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
      const chests = vals.map((v, k) => { const c = fit(proto.clone(), 2.6, 'x'); c.position.set(xs[k], 0, -2); ctx.arena.add(c); return c; });
      const light = glow(new THREE.RingGeometry(1.6, 1.9, 32), 0xffd34d); light.rotation.x = -Math.PI / 2; light.position.y = 0.05; ctx.arena.add(light);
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
        chests[k].children[0].rotation.x = -0.6; const top = chests[k].position.clone().setY(2.6);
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
      figs.forEach((f, i) => { f.position.set(LANES[i], 0, 0); const pod = box(1.8, 1, 1.2, ctx.players[i].color); pod.position.set(LANES[i], 0.5, 1.2); ctx.arena.add(pod); });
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
      const pads = X.map((x, k) => { const p = box(4.4, 0.6, 4.4, COLORS[k]); p.position.set(x, -0.3, -3); ctx.arena.add(p); return p; });
      const start = box(22, 0.6, 3, 0x3b4466); start.position.set(0, -0.3, 3); ctx.arena.add(start);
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
