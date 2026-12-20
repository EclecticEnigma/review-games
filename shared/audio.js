// Synth sound effects + simple music loop (WebAudio, no files). sfx('correct'), music.start(style), music.stop().
let ctx, master, musicGain;
const muted = () => localStorage.getItem('rg.muted') === '1';

export function unlockAudio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = muted() ? 0 : 0.5; master.connect(ctx.destination);
    musicGain = ctx.createGain(); musicGain.gain.value = 0.22; musicGain.connect(master);
  }
  if (ctx.state === 'suspended') ctx.resume();
}
export function setMuted(m) { localStorage.setItem('rg.muted', m ? '1' : '0'); if (master) master.gain.value = m ? 0 : 0.5; }
export const isMuted = muted;

function tone(freq, dur, { type = 'sine', vol = 0.3, slide = 0, delay = 0, out } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out ?? master); o.start(t); o.stop(t + dur + 0.05);
}
function noise(dur, { vol = 0.3, freq = 1200, delay = 0, q = 1, type = 'lowpass' } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + delay, len = ctx.sampleRate * dur, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = buf; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol;
  s.connect(f).connect(g).connect(master); s.start(t);
}

const SFX = {
  correct: () => { tone(660, 0.12, { type: 'triangle' }); tone(880, 0.12, { type: 'triangle', delay: 0.08 }); tone(1320, 0.25, { type: 'triangle', delay: 0.16 }); },
  wrong: () => { tone(220, 0.25, { type: 'sawtooth', vol: 0.15, slide: -80 }); tone(160, 0.35, { type: 'square', vol: 0.1, delay: 0.12, slide: -60 }); },
  click: () => tone(900, 0.05, { type: 'square', vol: 0.08 }),
  coin: () => { tone(988, 0.08, { type: 'square', vol: 0.12 }); tone(1319, 0.2, { type: 'square', vol: 0.12, delay: 0.07 }); },
  jump: () => tone(300, 0.18, { type: 'square', vol: 0.1, slide: 500 }),
  land: () => noise(0.1, { vol: 0.2, freq: 400 }),
  boost: () => { tone(200, 0.6, { type: 'sawtooth', vol: 0.12, slide: 900 }); noise(0.5, { vol: 0.15, freq: 2000 }); },
  whoosh: () => noise(0.35, { vol: 0.25, freq: 1800, type: 'bandpass', q: 0.7 }),
  boom: () => { noise(0.8, { vol: 0.6, freq: 300 }); tone(80, 0.6, { type: 'sine', vol: 0.5, slide: -50 }); },
  shoot: () => { tone(880, 0.12, { type: 'square', vol: 0.08, slide: -600 }); noise(0.08, { vol: 0.1, freq: 3000 }); },
  hit: () => { noise(0.15, { vol: 0.3, freq: 900 }); tone(150, 0.15, { type: 'square', vol: 0.12, slide: -80 }); },
  power: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.15, { type: 'triangle', vol: 0.18, delay: i * 0.06 })),
  splash: () => noise(0.6, { vol: 0.35, freq: 900, type: 'bandpass', q: 0.5 }),
  win: () => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.22, { type: 'triangle', vol: 0.2, delay: i * 0.12 })),
  lose: () => [392, 330, 262, 196].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.18, delay: i * 0.18 })),
  tick: () => tone(1500, 0.03, { type: 'square', vol: 0.05 }),
  stack: () => { tone(330, 0.1, { type: 'triangle', vol: 0.25 }); noise(0.08, { vol: 0.2, freq: 600 }); },
};
export function sfx(name) { unlockAudio(); SFX[name]?.(); }

// Music: a looping arpeggio + bass per style. Cheap, cheerful, stops cleanly.
const STYLES = {
  race: { bpm: 150, prog: [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 55, 59]], wave: 'square' },
  adventure: { bpm: 112, prog: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]], wave: 'triangle' },
  space: { bpm: 128, prog: [[57, 60, 64], [57, 60, 65], [55, 58, 62], [55, 59, 62]], wave: 'sawtooth' },
  calm: { bpm: 84, prog: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65]], wave: 'sine' },
  battle: { bpm: 138, prog: [[52, 55, 59], [48, 52, 55], [50, 53, 57], [47, 50, 54]], wave: 'sawtooth' },
};
const midi = n => 440 * 2 ** ((n - 69) / 12);
let timer = null;
export const music = {
  start(style = 'adventure') {
    unlockAudio(); this.stop();
    const s = STYLES[style] ?? STYLES.adventure, step = 60 / s.bpm / 2;
    let i = 0;
    timer = setInterval(() => {
      if (document.hidden) return;
      const chord = s.prog[Math.floor(i / 8) % s.prog.length];
      tone(midi(chord[i % chord.length] + 12), step * 0.9, { type: s.wave, vol: 0.05, out: musicGain });
      if (i % 4 === 0) tone(midi(chord[0] - 12), step * 3, { type: 'triangle', vol: 0.14, out: musicGain });
      if (style !== 'calm' && i % 2 === 0) noise(0.04, { vol: i % 4 === 0 ? 0.12 : 0.05, freq: i % 4 === 0 ? 150 : 6000 });
      i++;
    }, step * 1000);
  },
  stop() { clearInterval(timer); timer = null; },
};
