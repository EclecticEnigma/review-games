// Question bank + all shared screens: intro card, question pop-up, in-world prompt banner, HUD, results.
import sample from './sample-questions.js';
import { sfx, unlockAudio, music, setMuted, isMuted } from './audio.js';
import { el } from './engine.js';

const css = document.createElement('link');
css.rel = 'stylesheet'; css.href = new URL('./ui.css', import.meta.url).href;
document.head.append(css);

/** Active set: ?set=<name> in the URL, else the one chosen in the editor, else the sample. */
export function loadSet() {
  const sets = JSON.parse(localStorage.getItem('rg.sets') || '{}');
  const want = new URLSearchParams(location.search).get('set') || localStorage.getItem('rg.active');
  const s = sets[want];
  return s?.questions?.length ? s : sample;
}

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/**
 * createQuiz(world?) -> quiz
 *   quiz.next()                 -> { q, choices[], answer } with shuffled choices (missed questions come back sooner)
 *   quiz.ask({ title, reward }) -> Promise<{ correct, question }>  pop-up, pauses world while open
 *   quiz.record(question, ok)   -> log an answer given in the 3D world (gates, lanes, rings)
 *   quiz.prompt(question|null)  -> show/hide the question banner at the top for in-world answering
 *   quiz.stats                  -> { correct, wrong, streak, best }
 */
export function createQuiz(world) {
  const set = loadSet();
  let deck = [], retry = [];
  const stats = { correct: 0, wrong: 0, streak: 0, best: 0 };
  const quiz = {
    set, stats,
    next() {
      let src;
      if (retry.length && Math.random() < 0.35) src = retry.shift();
      else { if (!deck.length) deck = shuffle([...set.questions]); src = deck.pop(); }
      const order = shuffle(src.choices.map((c, i) => i));
      return { src, q: src.q, choices: order.map(i => src.choices[i]), answer: order.indexOf(src.answer) };
    },
    record(question, ok) {
      if (ok) { stats.correct++; stats.streak++; stats.best = Math.max(stats.best, stats.streak); }
      else { stats.wrong++; stats.streak = 0; if (question?.src && !retry.includes(question.src)) retry.push(question.src); }
      updateStreak();
    },
    ask({ title = 'Answer to power up!', reward = '', question } = {}) {
      return new Promise(resolve => {
        const qq = question ?? quiz.next();
        if (world) world.paused = true;
        const ov = el('div', 'rg-overlay');
        const card = el('div', 'rg-qcard rg-pop');
        card.append(el('div', 'rg-qtitle', title), el('div', 'rg-qtext', esc(qq.q)));
        if (reward) card.append(el('div', 'rg-qreward', reward));
        const grid = el('div', 'rg-choices' + (qq.choices.length === 2 ? ' two' : ''));
        const btns = qq.choices.map((c, i) => {
          const b = el('button', `rg-choice c${i}`, `<span class="rg-key">${i + 1}</span><span>${esc(c)}</span>`);
          b.onclick = () => choose(i); grid.append(b); return b;
        });
        card.append(grid); ov.append(card); document.body.append(ov);
        const onKey = e => { const n = parseInt(e.key); if (n >= 1 && n <= btns.length) choose(n - 1); };
        addEventListener('keydown', onKey);
        let done = false;
        function choose(i) {
          if (done) return; done = true; removeEventListener('keydown', onKey);
          const ok = i === qq.answer;
          quiz.record(qq, ok); sfx(ok ? 'correct' : 'wrong');
          btns.forEach((b, j) => { b.disabled = true; if (j === qq.answer) b.classList.add('right'); else if (j === i) b.classList.add('wrong'); });
          card.append(el('div', 'rg-feedback ' + (ok ? 'ok' : 'no'), ok ? pickPraise() : `The answer: <b>${esc(qq.choices[qq.answer])}</b>`));
          setTimeout(() => { ov.classList.add('out'); setTimeout(() => { ov.remove(); if (world) world.paused = false; resolve({ correct: ok, question: qq }); }, 200); }, ok ? 700 : 1700);
        }
      });
    },
    prompt(question) {
      let b = document.querySelector('.rg-prompt');
      if (!question) { b?.classList.remove('show'); return; }
      if (!b) { b = el('div', 'rg-prompt'); document.body.append(b); }
      b.innerHTML = esc(question.q);
      b.classList.add('show');
    },
  };
  let streakEl;
  function updateStreak() {
    if (!streakEl) { streakEl = el('div', 'rg-streak'); document.body.append(streakEl); }
    streakEl.innerHTML = stats.streak >= 2 ? `${stats.streak} streak` : '';
    streakEl.classList.toggle('hot', stats.streak >= 5);
  }
  return quiz;
}

const PRAISE = ['Correct!', 'Nice!', 'You got it!', 'Brilliant!', 'Nailed it!', 'Yes!'];
const pickPraise = () => PRAISE[Math.floor(Math.random() * PRAISE.length)];
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Title card. showIntro({ title, tagline, howto: ['…'], controls: ['…'], music: 'race' }) resolves when Start is pressed. */
export function showIntro({ title, tagline = '', howto = [], controls = [], music: style, color = '#ffb020' }) {
  return new Promise(resolve => {
    const set = loadSet();
    const ov = el('div', 'rg-overlay rg-intro');
    ov.innerHTML = `<div class="rg-introcard rg-pop" style="--accent:${color}">
      <div class="rg-gametitle">${title}</div><div class="rg-tagline">${tagline}</div>
      <div class="rg-cols"><div><h3>How to play</h3><ul>${howto.map(h => `<li>${h}</li>`).join('')}</ul></div>
      <div><h3>Controls</h3><ul>${controls.map(h => `<li>${h}</li>`).join('')}</ul></div></div>
      <div class="rg-setname">Questions: <b>${esc(set.name)}</b> (${set.questions.length})</div>
      <div class="rg-row"><a class="rg-btn ghost" href="../../index.html">← All games</a><button class="rg-btn go">Start</button></div></div>`;
    document.body.append(ov);
    const go = () => { unlockAudio(); sfx('click'); if (style) music.start(style); ov.classList.add('out'); setTimeout(() => ov.remove(), 250); removeEventListener('keydown', onKey); resolve(); };
    const onKey = e => { if (e.code === 'Enter' || e.code === 'Space') go(); };
    ov.querySelector('.go').onclick = go; addEventListener('keydown', onKey);
    addTopBar();
  });
}

/** Results screen with stars. showResults({ title:'Finished!', score, stats, lines:['3rd place'] }) */
export function showResults({ title = 'Finished!', score = null, stats, lines = [], win = true }) {
  music.stop(); sfx(win ? 'win' : 'lose');
  const total = stats.correct + stats.wrong, pct = total ? Math.round(stats.correct / total * 100) : 0;
  const stars = pct >= 90 ? 3 : pct >= 70 ? 2 : pct >= 40 ? 1 : 0;
  const ov = el('div', 'rg-overlay');
  ov.innerHTML = `<div class="rg-introcard rg-pop results"><div class="rg-gametitle">${title}</div>
    <div class="rg-stars">${[0, 1, 2].map(i => `<span class="${i < stars ? 'on' : ''}" style="animation-delay:${0.3 + i * 0.25}s"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor"><path d="M12 2l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 18l-6.4 3.6L7 14.5 1.7 9.5l7.2-.9z"/></svg></span>`).join('')}</div>
    ${score != null ? `<div class="rg-bigscore">${score.toLocaleString()}</div>` : ''}
    ${lines.map(l => `<div class="rg-line">${l}</div>`).join('')}
    <div class="rg-statrow"><div><b>${stats.correct}/${total}</b>correct</div><div><b>${pct}%</b>accuracy</div><div><b>${stats.best}</b>best streak</div></div>
    <div class="rg-row"><a class="rg-btn ghost" href="../../index.html">← All games</a><button class="rg-btn go" onclick="location.reload()">Play again</button></div></div>`;
  document.body.append(ov);
}

/** HUD box: hud('score', 'Score: 0') creates/updates a pill in the top-left stack. */
export function hud(id, html) {
  let wrap = document.querySelector('.rg-hud');
  if (!wrap) { wrap = el('div', 'rg-hud'); document.body.append(wrap); }
  let p = wrap.querySelector(`[data-id="${id}"]`);
  if (!p) { p = el('div', 'rg-pill'); p.dataset.id = id; wrap.append(p); }
  if (p.innerHTML !== html) p.innerHTML = html;
  return p;
}

/** Big centre text that fades: toast('LAP 2!'), toast('3', {size:'huge'}) */
export function toast(text, { size = 'big', ms = 1200, color } = {}) {
  const t = el('div', `rg-toast ${size}`, text);
  if (color) t.style.color = color;
  document.body.append(t); setTimeout(() => t.remove(), ms);
}

const snd = () => '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9v6h4l5 4V5L7 9z" fill="currentColor"/>'+(isMuted()?'<path d="M16 9l6 6M22 9l-6 6"/>':'<path d="M16 8.5a5 5 0 010 7M19 6a9 9 0 010 12"/>')+'</svg>';
function addTopBar() {
  if (document.querySelector('.rg-top')) return;
  const bar = el('div', 'rg-top');
  const m = el('button', 'rg-icon'); m.innerHTML = snd(); m.title = 'Sound';
  m.onclick = () => { setMuted(!isMuted()); m.innerHTML = snd(); };
  const f = el('button', 'rg-icon'); f.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'; f.title = 'Full screen';
  f.onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  const h = el('a', 'rg-icon'); h.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"/></svg>'; h.href = '../../index.html'; h.title = 'All games';
  bar.append(m, f, h); document.body.append(bar);
}

/** 3-2-1-GO countdown. await countdown() */
export async function countdown() {
  for (const n of ['3', '2', '1']) { sfx('tick'); toast(n, { size: 'huge', ms: 800 }); await wait(800); }
  sfx('boost'); toast('GO!', { size: 'huge', ms: 800, color: '#5dff8a' });
}
export const wait = ms => new Promise(r => setTimeout(r, ms));
