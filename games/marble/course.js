// Marble Rush: course generator + ball physics. Pure math, no three.js (so it can be tested in node).
export const R = 0.55;      // marble radius
export const GRAV = 32;
const sm = t => t * t * (3 - 2 * t);
const sstep = (a, b, x) => sm(Math.min(1, Math.max(0, (x - a) / (b - a))));
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Two challenges per fork cycle; names are keys of CH below.
const SCHEDULE = [
  ['esses', 'downhill'], ['bumpers', 'hairpin'], ['jump', 'esses'], ['spiral', 'bumpers'], ['hairpin', 'jump'],
  ['beam', 'downhill'], ['zig', 'spiral'], ['jump', 'bumpers'], ['beam', 'hairpin'], ['spiral', 'zig'],
  ['jump', 'beam'], ['bumpers', 'jump'], ['zig', 'spiral'], ['beam', 'jump'],
];

/**
 * buildCourse({ laneCounts:[2..4 per fork], correct:[lane index per fork], seed, ramp, rails, slide })
 * ramp: difficulty of the first and last fork (0-1 is the normal course). rails: side rails on the narrow parts too. slide: bumpers move (see slideBumpers).
 * -> { strands, forks, bumpers, checkpoints, gems, gaps, finish, start, length, themeAt, order }
 * A sample: { x,y,z, tx,ty,tz, rx,ry,rz, nx,ny,nz, hw, rail, surf(0 none,1 mud,2 boost,3 jump pad), s, lane, fork, th }
 */
export function buildCourse({ laneCounts, correct, seed = 11, ramp = [0, 1], rails = false, slide = false }) {
  const rnd = rng(seed);
  const strands = [], bumpers = [], checkpoints = [], forks = [], gaps = [], order = [];
  const T = { x: 0, y: 0, z: 0, yaw: 0, s: 0, hw: 7, strand: null };
  const themeStarts = [];

  function newStrand(kind = 'main') {
    const st = { id: strands.length, kind, samples: [], lane: -1, fork: -1 };
    strands.push(st); if (kind === 'main') order.push(st); return st;
  }
  const push = (st, x, y, z, hw, rail, surf, s, extra) => st.samples.push({ x, y, z, hw, rail, surf, s, lane: -1, fork: -1, ...extra });
  T.strand = newStrand(); push(T.strand, 0, 0, 0, T.hw, true, 0, 0);

  function run(len, o = {}) {
    const n = Math.max(1, Math.round(len)), yaw0 = T.yaw, turn = o.turn || 0, dy = (o.dy || 0) / n, step = len / n;
    const hw0 = T.hw, hw1 = o.hw ?? hw0, blend = Math.min(n, o.blend ?? 8), rail = o.rail ?? hw1 >= 3.8;
    for (let i = 1; i <= n; i++) {
      const yaw = yaw0 + turn * sm(i / n);
      T.x += Math.sin(yaw) * step; T.z += Math.cos(yaw) * step; T.y += dy; T.s += step;
      push(T.strand, T.x, T.y, T.z, lerp(hw0, hw1, sm(Math.min(1, i / blend))), rail, o.surf ?? 0, T.s);
    }
    T.yaw = yaw0 + turn; T.hw = hw1;
  }
  function gap(len, dy) {
    const a = T.strand.samples[T.strand.samples.length - 1];
    T.x += Math.sin(T.yaw) * len; T.z += Math.cos(T.yaw) * len; T.y += dy; T.s += len;
    T.strand = newStrand(); push(T.strand, T.x, T.y, T.z, T.hw, true, 0, T.s);
    gaps.push({ a, b: T.strand.samples[0] });
  }
  const cp = () => checkpoints.push(T.strand.samples[T.strand.samples.length - 1]);
  function bump(back, lat, r = 1.15) {
    const a = T.strand.samples, p = a[a.length - 1 - back], q = a[a.length - 2 - back];
    let tx = p.x - q.x, tz = p.z - q.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    addBumper(p, tx, tz, lat, r, 2.4);
  }
  /** lat: distance right of the track centre. Sliding bumpers swing `reach` either side of half that, so they never touch the rails. */
  function addBumper(p, tx, tz, lat, r, reach) {
    bumpers.push({ x: p.x - tz * lat, y: p.y, z: p.z + tx * lat, r, h: 2.2, ...(slide && { slide: { p, mid: lat / 2, reach, phase: bumpers.length * 1.9 } }) });
  }

  const CH = {
    esses(d, sg) { const w = 5.6 - d * 0.8, a = 0.75 + d * 0.3; run(18, { turn: sg * a * 0.5, dy: -2, hw: w }); run(36, { turn: -sg * a, dy: -4 }); run(36, { turn: sg * a, dy: -4 }); run(18, { turn: -sg * a * 0.5, dy: -2 }); },
    hairpin(d, sg) { run(14, { hw: 5.8, dy: -1 }); run(66, { turn: sg * 2.7, dy: -7, hw: 5.8 - d * 0.6 }); run(14, { dy: -1 }); },
    downhill(d) { run(14, { hw: 5.2, dy: -1 }); run(56, { dy: -15 }); run(16, { dy: -1 }); },
    spiral(d, sg) { run(12, { hw: 6.2 }); run(104, { turn: sg * (3.7 + d * 0.8), dy: -14, hw: 6.2 }); run(14, { dy: -1 }); },
    bumpers(d) {
      run(14, { hw: 6, dy: -1 }); run(74, { dy: -4 });
      const cnt = 4 + Math.round(d * 4);
      for (let k = 0; k < cnt; k++) { const back = 74 - 10 - k * Math.floor(56 / cnt); bump(back, (k % 3 - 1) * (2.6 + d)); }
      run(12, { dy: -1 });
    },
    jump(d) {
      run(18, { hw: 5.2, dy: -1.5 }); run(8, { surf: 3, dy: -0.2 }); run(7, { dy: 1.8, rail: false, surf: 3 });
      gap(9 + d * 3, -3.4);
      run(8, { hw: 7, blend: 2, dy: -0.4, rail: false }); run(20, { hw: 7, dy: -0.4, rail: true }); run(6, { hw: 5.2, dy: -0.4 });
    },
    beam(d, sg) {
      run(10, { hw: 5, dy: -1 }); run(36, { hw: 1.95 - d * 0.7, blend: 10, rail: rails, turn: sg * d * 0.7, dy: -3 }); run(12, { hw: 5.5, blend: 8, rail: true });
    },
    zig(d, sg) {
      run(12, { hw: 5, dy: -1 });
      for (let k = 0; k < 3; k++) { run(8, { hw: 2.9 - d * 0.5, blend: 6, rail: rails, turn: sg * 0.7 * (k % 2 ? -1 : 1) * 0.7, dy: -1 }); run(12, { rail: rails, turn: sg * 0.7 * (k % 2 ? 1 : -1) * 0.7 * 2, dy: -1.5 }); }
      run(8, { turn: 0, hw: 5.5, blend: 6, rail: true });
    },
  };

  const forkCount = laneCounts.length;
  const themeOf = f => f < 5 ? 0 : f < 10 ? 1 : 2;
  let sg = 1;

  // start platform
  run(26, { hw: 7, dy: -0.5 }); cp();

  for (let f = 0; f < forkCount; f++) {
    if (f === 0 || themeOf(f) !== themeOf(f - 1)) themeStarts.push(T.s);
    const d = ramp[0] + (ramp[1] - ramp[0]) * f / Math.max(1, forkCount - 1), [c1, c2] = SCHEDULE[f % SCHEDULE.length];
    cp(); CH[c1](d, sg *= -1);
    run(10, { hw: 5.4, blend: 6, dy: -0.5, rail: true }); cp();
    run(24, { hw: 5.4, dy: -1 });
    // ---- fork ----
    forks.push(buildFork(f, laneCounts[f], correct[f]));
    cp(); CH[c2](d, sg *= -1);
  }
  run(18, { hw: 6.5, dy: -1 });

  function buildFork(f, nl, ok) {
    const yaw = T.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
    const hwMain = T.hw, A = { x: T.x, y: T.y, z: T.z, s: T.s }, L = 120, dyF = -7;
    const SEP = nl === 2 ? 12 : nl === 3 ? 10.5 : 9.6, plaza = 7.2;
    run(16, { hw: plaza, blend: 8, dy: dyF * 16 / L, rail: false });
    const info = { f, nl, correct: ok, s0: A.s, s1: A.s + L, lanes: [], yaw, A };
    for (let i = 0; i < nl; i++) {
      const good = i === ok, off0 = (i - (nl - 1) / 2) * SEP, st = newStrand('lane');
      st.lane = i; st.fork = f;
      const hw = good ? 3.6 : 3.4, dir = i % 2 ? 1 : -1;
      for (let u = 16; u <= 104; u++) {
        const t = u / L, S = sstep(0.14, 0.38, t) * (1 - sstep(0.62, 0.86, t));
        const off = off0 * S + (good ? 0 : Math.sin((t - 0.14) / 0.72 * Math.PI * 2.4) * 2.0 * S * dir);
        const surf = !good && t > 0.45 && t < 0.58 ? 1 : good && t > 0.5 && t < 0.57 ? 2 : 0;
        const edge = sstep(0.14, 0.2, t) * (1 - sstep(0.8, 0.86, t));
        push(st, A.x + fx * u + rx * off, A.y + dyF * t + (i + 1) * 0.035, A.z + fz * u + rz * off, lerp(plaza, hw, edge), good ? t > 0.38 && t < 0.64 : t > 0.36 && t < 0.67, surf, A.s + u, { lane: i, fork: f });
      }
      info.lanes.push({ strand: st, good, hw });
      const arch = st.samples[Math.round(0.32 * L) - 16];
      info.lanes[i].arch = arch;
      info.lanes[i].sway = (arch.x - A.x) * rx + (arch.z - A.z) * rz - off0 * sstep(0.14, 0.38, 0.32); // how far the arch sits right of its even spacing
      if (!good) {
        const a = st.samples;
        for (const [u, sd] of [[52, 1], [64, -1], [76, 1]]) { const p = a[u - 16], q = a[u - 17]; let tx = p.x - q.x, tz = p.z - q.z; const l = Math.hypot(tx, tz); tx /= l; tz /= l; addBumper(p, tx, tz, sd * 0.8, 0.8, 1.4); }
      }
    }
    // exit plaza (main continues)
    T.x = A.x + fx * 104; T.y = A.y + dyF * 104 / L; T.z = A.z + fz * 104; T.s = A.s + 104; T.hw = plaza;
    T.strand = newStrand(); push(T.strand, T.x, T.y, T.z, plaza, false, 0, T.s);
    run(16, { hw: hwMain, blend: 10, dy: dyF * 16 / L, rail: true });
    return info;
  }

  // finish platform
  run(10, { hw: 14, blend: 8, dy: -0.3, rail: true });
  const finishSample = T.strand.samples[T.strand.samples.length - 1];
  run(40, { hw: 14, rail: true });
  const finish = { sample: finishSample, s: finishSample.s, yaw: T.yaw };
  const length = T.s;

  // ---- frames ----
  const themeAt = s => (themeStarts.length > 1 ? sm(Math.min(1, Math.max(0, (s - (themeStarts[1] - 40)) / 80))) : 0) + (themeStarts.length > 2 ? sm(Math.min(1, Math.max(0, (s - (themeStarts[2] - 40)) / 80))) : 0);
  for (const st of strands) finalize(st, themeAt);

  // ---- gems ----
  const gems = [];
  const up = (p, lat, h) => ({ x: p.x + p.rx * lat + p.nx * h, y: p.y + p.ry * lat + p.ny * h, z: p.z + p.rz * lat + p.nz * h });
  for (const st of strands) {
    const a = st.samples;
    if (st.kind === 'main') {
      for (let i = 6; i < a.length - 3; i += 9) { const p = a[i]; if (p.surf >= 2) continue; gems.push({ ...up(p, Math.sin(p.s * 0.07) * Math.min(p.hw - 1.3, 2.6), 1.15), fork: -1 }); }
    } else if (!forks[st.fork].lanes[st.lane].good) {
      for (let i = 10; i < a.length - 8; i += 14) gems.push({ ...up(a[i], 0, 1.15), fork: -1 });
    }
  }
  for (const g of gaps) for (let k = 1; k <= 5; k++) {
    const t = k / 6; gems.push({ x: lerp(g.a.x, g.b.x, t), y: lerp(g.a.y, g.b.y, t) + 1.6 + Math.sin(t * Math.PI) * 3, z: lerp(g.a.z, g.b.z, t), fork: -1 });
  }
  for (const fk of forks) {
    const a = fk.lanes[fk.correct].strand.samples;
    for (let u = 44; u <= 100; u += 2) gems.push({ ...up(a[u - 16], Math.sin(u * 0.5) * 1.5, 1.15), fork: fk.f, shower: true });
  }
  return { strands, forks, bumpers, checkpoints, gems, gaps, finish, start: strands[0].samples[8], length, themeAt, themeStarts, order };
}

function finalize(st, themeAt) {
  const a = st.samples, n = a.length;
  const psi = new Float64Array(n), bank = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = a[Math.max(0, i - 1)], q = a[Math.min(n - 1, i + 1)];
    let tx = q.x - p.x, ty = q.y - p.y, tz = q.z - p.z; const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
    const c = a[i]; c.tx = tx; c.ty = ty; c.tz = tz;
    psi[i] = Math.atan2(tx, tz);
    if (i) { let d = psi[i] - psi[i - 1]; d = Math.atan2(Math.sin(d), Math.cos(d)); psi[i] = psi[i - 1] + d; }
  }
  for (let i = 0; i < n; i++) { const i0 = Math.max(0, i - 4), i1 = Math.min(n - 1, i + 4); bank[i] = clamp(9 * (psi[i1] - psi[i0]) / Math.max(1, i1 - i0), -0.55, 0.55); }
  for (let pass = 0; pass < 3; pass++) { const b2 = bank.slice(); for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let k = -3; k <= 3; k++) { const j = i + k; if (j >= 0 && j < n) { s += b2[j]; c++; } } bank[i] = s / c; } }
  for (let i = 0; i < n; i++) {
    const c = a[i];
    // right = tangent x up (horizontal), n0 = right x tangent
    let rx = -c.tz, rz = c.tx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const n0x = -rz * c.ty, n0y = rz * c.tx - rx * c.tz, n0z = rx * c.ty;
    const nl = Math.hypot(n0x, n0y, n0z), nx0 = n0x / nl, ny0 = n0y / nl, nz0 = n0z / nl, b = bank[i], cb = Math.cos(b), sb = Math.sin(b);
    c.rx = rx * cb + nx0 * sb; c.ry = ny0 * sb; c.rz = rz * cb + nz0 * sb;
    c.nx = nx0 * cb - rx * sb; c.ny = ny0 * cb; c.nz = nz0 * cb - rz * sb;
    c.bank = b; c.th = themeAt(c.s);
  }
}

/** Move the sliding bumpers to where they are at time t (seconds). Does nothing on a course without them. */
export function slideBumpers(bumpers, t) {
  for (const b of bumpers) if (b.slide) { const { p, mid, reach, phase } = b.slide, lat = mid + reach * Math.sin(t * 1.2 + phase); b.x = p.x + p.rx * lat; b.y = p.y + p.ry * lat; b.z = p.z + p.rz * lat; }
}

// ---------------------------------------------------------------- physics
export function createPhysics(course) {
  const CELL = 8, grid = new Map();
  const key = (a, b, c) => ((a + 1024) * 4096 + (b + 1024)) * 4096 + (c + 1024);
  for (const st of course.strands) for (const c of st.samples) {
    const k = key(Math.floor(c.x / CELL), Math.floor(c.y / CELL), Math.floor(c.z / CELL));
    let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(c);
  }
  const near = (x, y, z, fn) => {
    const ix = Math.floor(x / CELL), iy = Math.floor(y / CELL), iz = Math.floor(z / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const l = grid.get(key(ix + a, iy + b, iz + c)); if (l) for (const s of l) fn(s); }
  };
  const bumpGrid = course.bumpers;

  /** ball: {x,y,z,vx,vy,vz,g,airT,hopCd,padCd,noGround}. ctl: {dx,dz (world dir, |.|<=1), hop}. ev: array of {t,...}. */
  function step(b, ctl, dt, ev) {
    const g0 = b.g, mud = g0 && g0.surf === 1;
    // control + gravity
    if (g0) {
      const dot = ctl.dx * g0.nx + ctl.dz * g0.nz;
      const ax = ctl.dx - g0.nx * dot, ay = -g0.ny * dot, az = ctl.dz - g0.nz * dot, k = (mud ? 8 : 17) * dt;
      b.vx += ax * k; b.vy += ay * k; b.vz += az * k;
    } else { b.vx += ctl.dx * 5 * dt; b.vz += ctl.dz * 5 * dt; }
    b.vy -= GRAV * dt;
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    const drag = g0 ? 0.08 + 0.02 * sp + (mud ? 2.2 : 0) : 0.01 + 0.002 * sp;
    const f = Math.max(0, 1 - drag * dt); b.vx *= f; b.vy *= f; b.vz *= f;
    if (g0) { const lat = b.vx * g0.rx + b.vy * g0.ry + b.vz * g0.rz, k = lat * (1 - Math.exp(-0.7 * dt)); b.vx -= g0.rx * k; b.vy -= g0.ry * k; b.vz -= g0.rz * k; }
    if (ctl.hop && g0 && b.hopCd <= 0) { b.vx += g0.nx * 10.5; b.vy += g0.ny * 10.5; b.vz += g0.nz * 10.5; b.hopCd = 0.3; b.noGround = 0.1; ev.push({ t: 'hop' }); }
    b.hopCd -= dt; b.noGround -= dt; b.padCd -= dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;

    // contacts
    let best = null, bd = 9, bh = 0;
    near(b.x, b.y, b.z, c => {
      const rx = b.x - c.x, ry = b.y - c.y, rz = b.z - c.z;
      const al = rx * c.tx + ry * c.ty + rz * c.tz; if (al > 0.75 || al < -0.75) return;
      const lat = rx * c.rx + ry * c.ry + rz * c.rz, h = rx * c.nx + ry * c.ny + rz * c.nz, alat = Math.abs(lat);
      if (c.rail) {
        const lim = c.hw - 0.4 - R;
        if (alat > lim && alat < c.hw + 0.6 && h > -0.3 && h < 1.6) {
          const sg = lat > 0 ? 1 : -1, over = alat - lim;
          b.x -= c.rx * sg * over; b.y -= c.ry * sg * over; b.z -= c.rz * sg * over;
          const vl = (b.vx * c.rx + b.vy * c.ry + b.vz * c.rz) * sg;
          if (vl > 0) { const k = vl * 1.35 * sg; b.vx -= c.rx * k; b.vy -= c.ry * k; b.vz -= c.rz * k; if (vl > 4) ev.push({ t: 'wall', v: vl }); }
        }
      }
      if (b.noGround > 0) return;
      const stick = b.g && b.vx * c.nx + b.vy * c.ny + b.vz * c.nz < 7 ? 0.5 : 0; // stay glued over crests
      if (alat <= c.hw + 0.35 && h < R + stick && h > -0.8) { const sc = Math.abs(al); if (sc < bd) { bd = sc; best = c; bh = h; } }
    });
    if (best) {
      const c = best, push = R - bh;
      b.x += c.nx * push; b.y += c.ny * push; b.z += c.nz * push;
      const vn = b.vx * c.nx + b.vy * c.ny + b.vz * c.nz;
      if (vn > 0 && bh > R) { b.vx -= c.nx * vn; b.vy -= c.ny * vn; b.vz -= c.nz * vn; }
      if (vn < 0) {
        const e = -vn > 5 ? 1.2 : 1;
        b.vx -= c.nx * vn * e; b.vy -= c.ny * vn * e; b.vz -= c.nz * vn * e;
        if (-vn > 5 && b.airT > 0.12) ev.push({ t: 'land', v: -vn, c });
      }
      b.g = c; b.airT = 0;
      if (c.surf === 2) {
        const vt = b.vx * c.tx + b.vy * c.ty + b.vz * c.tz;
        if (vt < 38) { const k = 70 * dt; b.vx += c.tx * k; b.vy += c.ty * k; b.vz += c.tz * k; }
        if (b.padCd <= 0) { b.padCd = 0.9; ev.push({ t: 'boost', c }); }
      } else if (c.surf === 3) {
        const vt = b.vx * c.tx + b.vy * c.ty + b.vz * c.tz;
        const d = vt < 26 ? (26 - vt) * Math.min(1, dt * 14) : vt > 30 ? -(vt - 30) * Math.min(1, dt * 6) : 0;
        b.vx += c.tx * d; b.vy += c.ty * d; b.vz += c.tz * d;
        if (b.padCd <= 0) { b.padCd = 0.9; ev.push({ t: 'pad', c }); }
      } else if (c.surf === 1) ev.push({ t: 'mud' });
    } else { b.g = null; b.airT += dt; }

    // bumpers
    for (const bp of bumpGrid) {
      const dx = b.x - bp.x, dz = b.z - bp.z, rr = bp.r + R;
      if (dx * dx + dz * dz > rr * rr || b.y < bp.y - 1.2 || b.y > bp.y + bp.h) continue;
      const d = Math.hypot(dx, dz) || 0.001, nx = dx / d, nz = dz / d;
      b.x = bp.x + nx * rr; b.z = bp.z + nz * rr;
      const vn = b.vx * nx + b.vz * nz;
      if (vn < 0) { b.vx -= nx * vn * 2.3; b.vz -= nz * vn * 2.3; }
      const out = b.vx * nx + b.vz * nz; if (out < 8) { b.vx += nx * (8 - out); b.vz += nz * (8 - out); }
      ev.push({ t: 'bump', b: bp });
    }
  }
  const newBall = (c, speed = 0) => ({ x: c.x + c.nx * R, y: c.y + c.ny * R, z: c.z + c.nz * R, vx: c.tx * speed, vy: c.ty * speed, vz: c.tz * speed, g: null, airT: 0, hopCd: 0, padCd: 0, noGround: 0 });
  return { step, newBall, near };
}
