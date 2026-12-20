// Sound for every game. sfx('correct') plays a recorded CC0 effect from assets/sfx (synth fallback until it loads).
// music.start(style) plays live background music in the player's chosen genre (Lo-fi, Reggae, Jazz, Synthwave);
// 'auto' picks one from the game's style. setGenre('jazz') saves the choice for every game. music.stop().
let ctx, master, sfxGain, musicGain, verb, noiseBuf;
const muted = () => localStorage.getItem('rg.muted') === '1';

export function unlockAudio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = muted() ? 0 : 0.5; master.connect(ctx.destination);
    sfxGain = ctx.createGain(); sfxGain.gain.value = 0.9; sfxGain.connect(master);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3; comp.connect(master);
    musicGain = ctx.createGain(); musicGain.gain.value = 0.55; musicGain.connect(comp);
    verb = ctx.createConvolver(); verb.buffer = impulse(2.2); verb.connect(musicGain);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    loadSamples();
  }
  if (ctx.state === 'suspended') ctx.resume();
}
export function setMuted(m) { localStorage.setItem('rg.muted', m ? '1' : '0'); if (master) master.gain.value = m ? 0 : 0.5; }
export const isMuted = muted;

function impulse(sec) {
  const n = ctx.sampleRate * sec, b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3; }
  return b;
}

// ---------- Sound effects: recorded files, several takes for the busy ones ----------
const FILES = {
  correct: ['correct'], wrong: ['wrong'], click: ['click'], coin: ['coin2', 'coin'], jump: ['jump'], land: ['land2', 'land'],
  boost: ['boost'], whoosh: ['whoosh'], boom: ['boom'], shoot: ['shoot'], hit: ['hit', 'hit2'], power: ['power'],
  splash: ['splash'], win: ['win'], lose: ['lose'], tick: ['tick'], stack: ['stack'],
};
const LEVEL = { boost: 0.6, coin: 0.7, land: 0.8, tick: 0.7, click: 0.8, win: 0.9, lose: 0.9 };
const FIXED_PITCH = new Set(['win', 'lose', 'correct', 'wrong']);
const buffers = {}, lastPlay = {};
function loadSamples() {
  for (const n of new Set(Object.values(FILES).flat()))
    fetch(new URL(`../assets/sfx/${n}.mp3`, import.meta.url)).then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status))
      .then(b => ctx.decodeAudioData(b)).then(d => { buffers[n] = d; }).catch(() => {});
}
function playSample(name) {
  const takes = (FILES[name] ?? []).map(n => buffers[n]).filter(Boolean);
  if (!takes.length) return false;
  const s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = takes[Math.floor(Math.random() * takes.length)];
  if (!FIXED_PITCH.has(name)) s.playbackRate.value = 0.95 + Math.random() * 0.1; // small pitch wobble so repeats don't sound copied
  g.gain.value = LEVEL[name] ?? 1;
  s.connect(g).connect(sfxGain); s.start();
  return true;
}
export function sfx(name) {
  unlockAudio();
  const now = ctx.currentTime;
  if (now - (lastPlay[name] ?? -1) < 0.04) return; // 20 coins in one frame = one clink, not a roar
  lastPlay[name] = now;
  if (!playSample(name)) SFX[name]?.();
}

// Synth fallbacks, used only until the files have loaded (or if one is missing).
function tone(freq, dur, { type = 'sine', vol = 0.3, slide = 0, delay = 0, out } = {}) {
  const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out ?? sfxGain); o.start(t); o.stop(t + dur + 0.05);
}
const SFX = {
  correct: () => { tone(660, 0.12, { type: 'triangle' }); tone(880, 0.12, { type: 'triangle', delay: 0.08 }); tone(1320, 0.25, { type: 'triangle', delay: 0.16 }); },
  wrong: () => tone(220, 0.25, { type: 'triangle', vol: 0.2, slide: -80 }),
  click: () => tone(900, 0.05, { type: 'triangle', vol: 0.1 }),
  coin: () => { tone(988, 0.08, { type: 'triangle', vol: 0.15 }); tone(1319, 0.2, { type: 'triangle', vol: 0.15, delay: 0.07 }); },
  power: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.15, { type: 'triangle', vol: 0.18, delay: i * 0.06 })),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, { type: 'triangle', vol: 0.2, delay: i * 0.12 })),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.18, delay: i * 0.18 })),
};

// ---------- Music ----------
export const GENRES = [['auto', 'Auto'], ['lofi', 'Lo-fi'], ['reggae', 'Reggae'], ['jazz', 'Jazz'], ['synthwave', 'Synthwave'], ['off', 'Off']];
const AUTO = { race: 'synthwave', space: 'synthwave', battle: 'synthwave', adventure: 'reggae', calm: 'lofi' };
export function getGenre() { const g = localStorage.getItem('rg.genre'); return GENRES.some(([id]) => id === g) ? g : 'auto'; }
export function setGenre(g) { localStorage.setItem('rg.genre', g); if (music.style != null) music.start(music.style); }
export const genreName = () => GENRES.find(([id]) => id === getGenre())[1];

const hz = n => 440 * 2 ** ((n - 69) / 12);
const rnd = a => a[Math.floor(Math.random() * a.length)];

// Instruments. Each plays one note at time t into `out` (the song's bus).
function env(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}
function noise(t, dur, out, { vol = 0.3, type = 'highpass', freq = 7000, q = 0.7 } = {}) {
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q; env(g, t, vol, 0.002, dur);
  s.connect(f).connect(g).connect(out); s.start(t, Math.random() * 0.5, dur + 0.05);
}
const I = {
  kick(t, out, vol = 0.8) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12); env(g, t, vol, 0.003, 0.35);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.45);
  },
  snare(t, out, vol = 0.35) {
    noise(t, 0.18, out, { vol, type: 'bandpass', freq: 1900, q: 0.8 });
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = 190; env(g, t, vol * 0.6, 0.002, 0.08);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.12);
  },
  hat(t, out, vol = 0.08, open = false) { noise(t, open ? 0.22 : 0.035, out, { vol, freq: 7500 }); },
  rim(t, out, vol = 0.25) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = 1650; env(g, t, vol, 0.001, 0.035);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.06); noise(t, 0.02, out, { vol: vol * 0.6, type: 'bandpass', freq: 2600 });
  },
  ride(t, out, vol = 0.06) {
    noise(t, 0.45, out, { vol, type: 'bandpass', freq: 6500, q: 1.2 });
    for (const r of [1, 1.48, 2.13]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = 3100 * r; env(g, t, vol * 0.08, 0.001, 0.5); o.connect(g).connect(out); o.start(t); o.stop(t + 0.55); }
  },
  brush(t, out, vol = 0.05) { noise(t, 0.16, out, { vol, type: 'bandpass', freq: 3200, q: 0.5 }); },
  // Electric piano: two-operator FM with a fading bell, the classic Rhodes trick. bright 0..1.
  keys(n, t, dur, out, vol = 0.12, bright = 1) {
    const f = hz(n), c = ctx.createOscillator(), m = ctx.createOscillator(), mg = ctx.createGain(), g = ctx.createGain();
    c.frequency.value = f; m.frequency.value = f; c.detune.value = (Math.random() - 0.5) * 8;
    mg.gain.setValueAtTime(f * 1.6 * bright, t); mg.gain.exponentialRampToValueAtTime(f * 0.15, t + 0.5);
    m.connect(mg).connect(c.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(vol * 0.35, t + 0.4); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.5);
    c.connect(g).connect(out); c.start(t); m.start(t); c.stop(t + dur + 0.6); m.stop(t + dur + 0.6);
  },
  bass(n, t, dur, out, vol = 0.3, pluck = false) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'triangle'; o2.type = 'sine'; o.frequency.value = o2.frequency.value = hz(n);
    f.type = 'lowpass'; f.frequency.setValueAtTime(pluck ? 900 : 500, t); if (pluck) f.frequency.exponentialRampToValueAtTime(260, t + 0.25);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    if (pluck) g.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(dur, 0.6)); else { g.gain.setValueAtTime(vol, t + dur * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); }
    o.connect(f); o2.connect(f); f.connect(g).connect(out);
    for (const x of [o, o2]) { x.start(t); x.stop(t + dur + 0.1); }
  },
  synthBass(n, t, dur, out, vol = 0.22) {
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = hz(n); f.type = 'lowpass'; f.Q.value = 4;
    f.frequency.setValueAtTime(1400, t); f.frequency.exponentialRampToValueAtTime(220, t + dur);
    env(g, t, vol, 0.005, dur); o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
  },
  pad(notes, t, dur, out, vol = 0.05) {
    const f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'lowpass'; f.frequency.value = 1300;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35); g.gain.setValueAtTime(vol, t + dur * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.3);
    f.connect(g).connect(out);
    for (const n of notes) for (const d of [-9, 9]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(n); o.detune.value = d; o.connect(f); o.start(t); o.stop(t + dur + 0.4); }
  },
  // Reggae guitar "skank": a short, bright chord chop.
  chop(notes, t, out, vol = 0.07) {
    const f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.6;
    env(g, t, vol, 0.003, 0.11); f.connect(g).connect(out);
    for (const n of notes) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(n + 12); o.connect(f); o.start(t); o.stop(t + 0.18); }
  },
  organ(notes, t, dur, out, vol = 0.035) {
    const g = ctx.createGain(); env(g, t, vol, 0.01, dur); g.connect(out);
    for (const n of notes) for (const h of [1, 2, 3]) { const o = ctx.createOscillator(); o.frequency.value = hz(n) * h; const hg = ctx.createGain(); hg.gain.value = 1 / h; o.connect(hg).connect(g); o.start(t); o.stop(t + dur + 0.05); }
  },
  pluck(n, t, out, vol = 0.05) {
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'square'; o.frequency.value = hz(n); f.type = 'lowpass'; f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(500, t + 0.2);
    env(g, t, vol, 0.003, 0.22); o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + 0.3);
  },
};

// Songs. Each bar uses one chord: [bass root, chord voicing]. play(step, t, chord, bar, bus) is called once per grid step.
const SONGS = {
  lofi: {
    bpm: 74, per: 4, steps: 16, swing: 0.22, lowpass: 2400, verb: 0.25,
    chords: [[41, [57, 60, 64, 67]], [40, [55, 59, 62, 64]], [38, [53, 57, 60, 64]], [36, [55, 59, 62, 64]]],
    play(s, t, [root, v], bar, b) {
      if ([0, 7, 10].includes(s)) I.kick(t, b.dry, s ? 0.5 : 0.65);
      if (s === 4 || s === 12) I.snare(t + 0.018, b.dry, 0.2); // a hair late: the lazy lo-fi feel
      if (s % 2 === 0 && Math.random() < 0.9) I.hat(t, b.dry, s % 4 ? 0.035 : 0.05);
      if (s === 0) v.forEach((n, i) => I.keys(n, t + i * 0.025, 2.6, b.wet, 0.07, 0.6));
      if (s === 10 && Math.random() < 0.5) v.slice(1).forEach((n, i) => I.keys(n, t + i * 0.02, 0.8, b.wet, 0.045, 0.5));
      if (s === 0) I.bass(root, t, 1.4, b.dry, 0.3);
      if (s === 10) I.bass(root + (Math.random() < 0.5 ? 7 : 12), t, 0.6, b.dry, 0.22);
      if ([2, 6, 8, 14].includes(s) && Math.random() < 0.28) I.keys(rnd([72, 74, 76, 79, 81, 84]), t, 0.5, b.wet, 0.05, 0.8);
    },
  },
  jazz: {
    bpm: 132, per: 2, steps: 8, swing: 0.33, verb: 0.3,
    chords: [[43, [53, 57, 58, 62]], [36, [52, 57, 58, 62]], [41, [52, 57, 60, 64]], [38, [54, 57, 60, 63]]],
    play(s, t, [root, v], bar, b, next) {
      if ([0, 2, 3, 4, 6, 7].includes(s)) I.ride(t, b.dry, s % 2 ? 0.035 : 0.055); // ding, ding-a ding
      if (s === 2 || s === 6) I.hat(t, b.dry, 0.05);
      if (s % 2 === 0) {
        I.kick(t, b.dry, 0.12);
        const q = s / 2, walk = [root, root + rnd([3, 4, 7]), root + rnd([5, 7, 9]), next + rnd([-1, 1])]; // last note leads into the next chord
        I.bass(walk[q], t, 0.4, b.dry, 0.32, true);
      }
      if (Math.random() < 0.08) I.brush(t, b.dry);
      const comp = this.comp ??= [];
      if (s === 0) this.comp = rnd([[1, 4], [3], [2, 5], [0, 3, 6], [1, 5]]);
      if (this.comp.includes(s)) v.forEach((n, i) => I.keys(n, t + i * 0.008, 0.3, b.wet, 0.05, 0.35));
    },
  },
  reggae: {
    bpm: 76, per: 4, steps: 16, swing: 0.12, verb: 0.2, echo: 0.42,
    chords: [[36, [60, 64, 67]], [41, [60, 65, 69]], [36, [60, 64, 67]], [43, [59, 62, 67]]],
    play(s, t, [root, v], bar, b) {
      if (s === 8) { I.kick(t, b.dry, 0.75); I.rim(t, b.dry, 0.22); } // the one drop: kick and rim together on beat 3
      if (s % 2 === 0) I.hat(t, b.dry, s % 4 ? 0.03 : 0.05);
      if (s === 14 && Math.random() < 0.5) I.hat(t, b.dry, 0.06, true);
      if (s === 4 || s === 12) { I.chop(v, t, b.wet, 0.07); I.chop(v, t, b.echo, 0.04); }
      if ([2, 6, 10, 14].includes(s)) I.organ(v.map(n => n - 12), t, 0.12, b.dry, 0.02);
      const line = { 0: [0, 0.5], 3: [0, 0.2], 6: [7, 0.4], 10: [12, 0.2], 11: [10, 0.2], 12: [7, 0.4], 14: [5, 0.3] }[s];
      if (line) I.bass(root + line[0], t, line[1] + 0.15, b.dry, 0.34);
    },
  },
  synthwave: {
    bpm: 100, per: 4, steps: 16, swing: 0, verb: 0.35, echo: 0.36,
    chords: [[33, [57, 60, 64]], [29, [57, 60, 65]], [36, [55, 60, 64]], [31, [55, 59, 62]]],
    play(s, t, [root, v], bar, b) {
      if (s === 0 || s === 8) I.kick(t, b.dry, 0.8);
      if (s === 4 || s === 12) { I.snare(t, b.dry, 0.25); I.snare(t, b.wet, 0.15); }
      if (s % 2 === 1) I.hat(t, b.dry, 0.03);
      if (s % 2 === 0) I.synthBass(root + (s % 4 ? 12 : 0), t, 0.17, b.dry, 0.2);
      if (s === 0) I.pad(v, t, 2.3, b.wet, 0.035);
      if (this.loop % 2 === 1 && s % 2 === 0) I.pluck(v[(s / 2) % v.length] + 12, t, b.echo, 0.035); // arpeggio every other time round
    },
  },
};

let timer = null, bus = null;
export const music = {
  style: null,
  start(style = 'adventure') {
    unlockAudio(); this.stop(); this.style = style;
    const pref = getGenre(), id = pref === 'auto' ? (AUTO[style] ?? 'lofi') : pref;
    if (id === 'off') return;
    const song = SONGS[id], unit = 60 / song.bpm / song.per, t0 = ctx.currentTime + 0.1;
    song.loop = 0;
    bus = makeBus(song);
    let step = 0, next = t0;
    timer = setInterval(() => {
      // A hidden tab runs timers about once a second: skip ahead instead of firing a backlog of notes.
      if (document.hidden || next < ctx.currentTime - 0.05) { next = ctx.currentTime + 0.1; step = Math.ceil(step / song.steps) * song.steps; return; }
      while (next < ctx.currentTime + 0.15) {
        const s = step % song.steps, barN = Math.floor(step / song.steps), bar = barN % song.chords.length;
        song.loop = Math.floor(barN / song.chords.length);
        const t = next + (s % 2 ? unit * song.swing : 0);
        song.play(s, t, song.chords[bar], bar, bus, song.chords[(bar + 1) % song.chords.length][0]);
        next += unit; step++;
      }
    }, 25);
  },
  stop() {
    clearInterval(timer); timer = null; this.style = null;
    if (bus) { const b = bus; bus = null; b.out.gain.setTargetAtTime(0, ctx.currentTime, 0.08); setTimeout(() => { b.stop(); b.out.disconnect(); }, 600); }
  },
};

// Per-song mix: dry, reverb send (wet), tempo echo (echo), optional low-pass + vinyl crackle for lo-fi.
function makeBus(song) {
  const out = ctx.createGain(); out.connect(musicGain);
  let tail = out;
  if (song.lowpass) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = song.lowpass; f.connect(out); tail = f; }
  const dry = ctx.createGain(); dry.connect(tail);
  const send = ctx.createGain(); send.gain.value = song.verb; send.connect(verb);
  const wet = ctx.createGain(); wet.connect(tail); wet.connect(send);
  const echo = ctx.createGain(); echo.connect(wet);
  const dl = ctx.createDelay(1), fb = ctx.createGain(), ef = ctx.createBiquadFilter();
  dl.delayTime.value = 60 / song.bpm * 0.75; fb.gain.value = song.echo ?? 0.3; ef.type = 'lowpass'; ef.frequency.value = 2200;
  echo.connect(dl); dl.connect(ef).connect(fb).connect(dl); ef.connect(wet);
  const extras = [];
  if (song === SONGS.lofi) { // vinyl crackle
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() < 0.0009 ? (Math.random() * 2 - 1) * 0.6 : (Math.random() * 2 - 1) * 0.004;
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = buf; s.loop = true; g.gain.value = 0.5; s.connect(g).connect(out); s.start(); extras.push(s);
  }
  return { out, dry, wet, echo, stop: () => extras.forEach(s => s.stop()) };
}
