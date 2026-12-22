// Question bank + all shared screens: intro card, question pop-up, in-world prompt banner, HUD, results.
import sample from './sample-questions.js';
import { sfx, unlockAudio, music, setMuted, isMuted, GENRES, getGenre, setGenre, genreName } from './audio.js';
import { el, clamp, GFX, GFX_KEY } from './engine.js';
import { GAME, room, onMeta, lobbyBox, startRoom, report, mirrorHud, shareSet, scoreboard, podium } from './room.js';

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

// ---------- Easy / Medium / Hard ----------
// Medium is always the original game. Read it after the start screen closes (byLevel), never while the file loads.
// Order: ?level=hard in the URL, else the last pick for this game. In a class room the host's level applies to everyone.
export const LEVELS = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']];
const LEVEL_KEY = `rg-diff-${GAME}`; // not rg-level: old versions saved the graphics level there
const okLevel = v => (LEVELS.some(([id]) => id === v) ? v : null);
let level = okLevel(new URLSearchParams(location.search).get('level'));
if (!level) { try { level = okLevel(localStorage.getItem(LEVEL_KEY)); } catch {} }
level ??= 'medium';
export const getLevel = () => level;
export function setLevel(v, save = true) { level = okLevel(v) ?? 'medium'; if (save) { try { localStorage.setItem(LEVEL_KEY, level); } catch {} } return level; }
export const levelName = () => LEVELS.find(([id]) => id === level)[1];
/** byLevel(easy, medium, hard) -> the value for the picked level. */
export const byLevel = (easy, medium, hard) => ({ easy, medium, hard })[level];

/** Questions may carry level 1-3 (none = 2). Easy asks 1-2, Hard asks 2-3; under 8 matches the whole set is used. */
export function levelPool(questions) {
  const fits = questions.filter(q => { const l = q.level ?? 2; return byLevel(l <= 2, true, l >= 2); });
  return fits.length >= 8 ? fits : questions;
}

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/**
 * createQuiz(world?) -> quiz
 *   quiz.next()                 -> { q, choices[], answer } with shuffled choices (missed questions come back sooner)
 *   quiz.ask({ title, reward }) -> Promise<{ correct, question }>  pop-up, pauses world while open
 *   quiz.record(question, ok)   -> log an answer given in the 3D world (gates, lanes, rings)
 *   quiz.prompt(question|null, { choices, colors }) -> show/hide the question banner at the top for in-world answering.
 *                                  choices: true also lists question.choices as chips; colors[i] is the CSS colour of choice i's lane, ring or road
 *   quiz.stats                  -> { correct, wrong, streak, best }
 */
export function createQuiz(world) {
  let set = loadSet();
  let deck = [], retry = [], deckLevel = level;
  // Multiplayer: the host shares its question set; joiners swap to it.
  shareSet(() => ({ name: set.name, questions: set.questions }));
  onMeta(m => { if (!room.host && m.set?.questions?.length && quiz.set !== m.set) { set = quiz.set = m.set; deck = []; retry = []; } });
  const stats = { correct: 0, wrong: 0, streak: 0, best: 0 };
  const quiz = {
    set, stats,
    next() {
      let src;
      if (deckLevel !== level) { deck = []; deckLevel = level; }
      if (retry.length && Math.random() < byLevel(0.5, 0.35, 0.35)) src = retry.shift();
      else { if (!deck.length) deck = shuffle([...levelPool(set.questions)]); src = deck.pop(); }
      let order = shuffle(src.choices.map((c, i) => i));
      if (level === 'easy' && order.length > 2) { const drop = order.find(i => i !== src.answer); order = order.filter(i => i !== drop); } // Easy: one wrong choice fewer
      return { src, q: src.q, choices: order.map(i => src.choices[i]), answer: order.indexOf(src.answer) };
    },
    record(question, ok) {
      if (ok) { stats.correct++; stats.streak++; stats.best = Math.max(stats.best, stats.streak); }
      else { stats.wrong++; stats.streak = 0; if (question?.src && !retry.includes(question.src)) retry.push(question.src); }
      updateStreak();
      report({ correct: stats.correct, wrong: stats.wrong });
    },
    ask({ title = 'Answer to power up!', reward = '', question } = {}) {
      return new Promise(resolve => {
        const qq = question ?? quiz.next();
        if (world) world.paused = true;
        const ov = el('div', 'rg-overlay'), before = document.activeElement;
        const card = el('div', 'rg-qcard rg-pop');
        card.tabIndex = -1; card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-labelledby', 'rg-qtext');
        card.append(el('div', 'rg-qtitle', title), el('div', 'rg-qtext', esc(qq.q)));
        card.children[1].id = 'rg-qtext';
        if (reward) card.append(el('div', 'rg-qreward', reward));
        const grid = el('div', 'rg-choices' + (qq.choices.length === 2 ? ' two' : ''));
        const btns = qq.choices.map((c, i) => {
          const b = el('button', `rg-choice c${i}`, `<span class="rg-key">${i + 1}</span><span>${esc(c)}</span>`);
          b.onclick = () => choose(i); grid.append(b); return b;
        });
        card.append(grid); ov.append(card); document.body.append(ov);
        card.focus({ preventScroll: true }); // the card, not a button: Space is held in many games and would answer
        const onKey = e => { const n = parseInt(e.key); if (n >= 1 && n <= btns.length) choose(n - 1); };
        addEventListener('keydown', onKey);
        let done = false;
        function choose(i) {
          if (done) return; done = true; removeEventListener('keydown', onKey);
          const ok = i === qq.answer;
          quiz.record(qq, ok); sfx(ok ? 'correct' : 'wrong');
          btns.forEach((b, j) => { b.disabled = true; if (j === qq.answer) b.classList.add('right'); else if (j === i) b.classList.add('wrong'); });
          const ans = String(qq.choices[qq.answer]), fb = el('div', 'rg-feedback ' + (ok ? 'ok' : 'no'), ok ? pickPraise() : `The answer: <b>${esc(ans)}</b>`);
          fb.setAttribute('role', 'status'); card.append(fb); fb.scrollIntoView({ block: 'nearest' });
          setTimeout(() => { ov.classList.add('out'); setTimeout(() => { ov.remove(); before?.focus?.({ preventScroll: true }); if (world) world.paused = false; resolve({ correct: ok, question: qq }); }, 200); }, ok ? 700 : clamp(1400 + ans.length * 55, 1700, 6000)); // a longer answer stays up longer
        }
      });
    },
    prompt(question, { choices = false, colors = [] } = {}) {
      let b = document.querySelector('.rg-prompt');
      if (!question) { b?.classList.remove('show'); return; }
      if (!b) { b = el('div', 'rg-prompt'); document.body.append(b); }
      b.innerHTML = esc(question.q) + (choices ? `<div class="rg-pchips" style="--n:${question.choices.length}">${question.choices.map((c, i) => `<span style="--c:${colors[i] ?? '#fff'}">${esc(c)}</span>`).join('')}</div>` : '');
      b.classList.toggle('chips', choices);
      const pills = document.querySelector('.rg-hud'); // phones: sit under the buttons and score pills
      b.style.setProperty('--under', `${Math.max(62, pills?.getBoundingClientRect().bottom ?? 0) + 6}px`);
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

/** Mini-characters offered in every character picker (Lane Legends, Deep Cast, Turbo Track driver). [model, name] */
export const CHARACTERS = [['character-female-a', 'Ava'], ['character-male-a', 'Alex'], ['character-female-b', 'Bea'], ['character-male-b', 'Ben'],
  ['character-female-c', 'Cleo'], ['character-male-c', 'Cole'], ['character-female-d', 'Dana'], ['character-male-d', 'Dev'],
  ['character-robot', 'Robot'], ['character-knight', 'Knight'], ['character-alien', 'Alien'], ['character-zombie', 'Zombie']];
/** Picker options for CHARACTERS, with pictures from thumb (pass engine's thumb). */
export const characterOptions = thumb => CHARACTERS.map(([id, name]) => ({ id, name, img: () => thumb('mini-characters', id, { yaw: 0.35, pitch: 0.12, dist: 1.7 }) }));

/** Saved player look for one picker slot: ride('space', 'ship', ['craft_racer', ...]) -> saved id, or the first. */
export function ride(game, slot, ids) {
  let v = null; try { v = localStorage.getItem(`rg-ride-${game}-${slot}`); } catch {}
  return ids.includes(v) ? v : ids[0];
}

/**
 * Title card. showIntro({ title, tagline, howto: ['…'], controls: ['…'], music: 'race', pickers }) resolves when Start is pressed,
 * with the picker choices { slot: id }. pickers: [{ game, slot, label, options: [{ id, name, img?: () => Promise<url>, color? }] }].
 * levels: { easy, medium, hard } one short line each, shown under the level buttons. The pick is choice.level (and byLevel()).
 * A choice is saved per browser at once; the game swaps its model after Start if it differs from what it loaded.
 */
export function showIntro({ title, tagline = '', howto = [], controls = [], music: style, color = '#ffb020', pickers = [], levels = {} }) {
  return new Promise(resolve => {
    const set = loadSet();
    const ov = el('div', 'rg-overlay rg-intro');
    ov.innerHTML = `<div class="rg-introcard rg-pop" style="--accent:${color}">
      <div class="rg-ihead"><div><div class="rg-gametitle">${title}</div><div class="rg-tagline">${tagline}</div>
      <div class="rg-setname">Questions: <b>${esc(set.name)}</b> (${set.questions.length})</div></div>
      <div class="rg-opts">${[['lobby', 'Play together'], ['gfx', 'Graphics'], ['music', 'Music']].map(([id, name]) => `<button type="button" data-p="${id}" aria-expanded="false">${name}<small></small></button>`).join('')}</div></div>
      <div class="rg-ibody"><div>
      <div class="rg-lobbyslot" data-p="lobby" hidden></div>
      <div class="rg-gfx" data-p="gfx" hidden><h3>Graphics</h3>${GFX.map(([n, name]) => `<button type="button" data-n="${n}">${name}</button>`).join('')}<p>Pick Standard if the game feels slow.</p></div>
      <div class="rg-gfx rg-music" data-p="music" hidden><h3>Music</h3>${GENRES.map(([id, name]) => `<button type="button" data-g="${id}">${name}</button>`).join('')}</div>
      <div class="rg-cols"><div><h3>How to play</h3><ul>${howto.map(h => `<li>${h}</li>`).join('')}</ul></div>
      <div><h3>Controls</h3><ul>${controls.map(h => `<li>${h}</li>`).join('')}</ul></div></div></div>
      <div class="rg-picks"></div></div>
      <div class="rg-ifoot"><div class="rg-levels" role="group" aria-label="Level">${LEVELS.map(([id, name]) => `<button type="button" data-l="${id}">${name}</button>`).join('')}<p aria-live="polite"></p></div>
      <div class="rg-row"><a class="rg-btn ghost" href="../../index.html">← All games</a><button class="rg-btn go">Start</button></div></div></div>`;
    document.body.append(ov);
    const choice = {};
    // Play together, Graphics and Music open in place of How to play, so the card never grows.
    const opts = [...ov.querySelectorAll('.rg-opts button')], body = ov.querySelector('.rg-ibody');
    const openPanel = id => {
      opts.forEach(b => b.setAttribute('aria-expanded', b.dataset.p === id));
      body.querySelectorAll('[data-p]').forEach(p => { p.hidden = p.dataset.p !== id; });
      body.querySelector('.rg-cols').hidden = !!id; body.scrollTop = 0;
    };
    opts.forEach(b => b.onclick = () => { sfx('click'); b.blur(); openPanel(b.getAttribute('aria-expanded') === 'true' ? null : b.dataset.p); });
    const optNote = (id, text) => { opts.find(b => b.dataset.p === id).lastElementChild.textContent = text; };
    const lvBtns = [...ov.querySelectorAll('.rg-levels button')], lvNote = ov.querySelector('.rg-levels p');
    const markLevel = () => { lvBtns.forEach(b => { b.classList.toggle('on', b.dataset.l === level); b.setAttribute('aria-pressed', b.dataset.l === level); }); lvNote.innerHTML = levels[level] ?? ''; };
    lvBtns.forEach(b => b.onclick = () => { setLevel(b.dataset.l); sfx('click'); b.blur(); markLevel(); });
    markLevel();
    for (const p of pickers) {
      const ids = p.options.map(o => o.id);
      choice[p.slot] = ride(p.game, p.slot, ids);
      const row = el('div', 'rg-pick', `<h3>${esc(p.label)}</h3>`), chips = el('div', 'rg-chips');
      for (const o of p.options) {
        const b = el('button', 'rg-chip' + (o.id === choice[p.slot] ? ' on' : ''));
        b.type = 'button'; b.title = o.name;
        b.innerHTML = (o.color ? `<i style="background:${o.color}"></i>` : '<span class="rg-chipimg"></span>') + `<b>${esc(o.name)}</b>`;
        if (o.img) o.img().then(url => { const s = b.querySelector('.rg-chipimg'); if (s) s.outerHTML = `<img alt="" src="${url}">`; }).catch(() => {});
        b.onclick = () => {
          choice[p.slot] = o.id; sfx('click'); b.blur();
          try { localStorage.setItem(`rg-ride-${p.game}-${p.slot}`, o.id); } catch {}
          chips.querySelectorAll('.rg-chip').forEach(c => c.classList.toggle('on', c === b));
        };
        chips.append(b);
      }
      row.append(chips); ov.querySelector('.rg-picks').append(row);
    }
    // Graphics: Standard is the floor (runs on the classroom ThinkPads); High adds glow, Max adds sharpness + soft shading.
    let cur = null; try { cur = +localStorage.getItem(GFX_KEY); } catch {}
    if (!GFX.some(([n]) => n === cur)) cur = GFX[0][0];
    const gfxBtns = [...ov.querySelectorAll('.rg-gfx [data-n]')];
    const markGfx = () => { gfxBtns.forEach(b => { b.classList.toggle('on', +b.dataset.n === cur); b.setAttribute('aria-pressed', +b.dataset.n === cur); }); optNote('gfx', GFX.find(([n]) => n === cur)[1]); };
    gfxBtns.forEach(b => b.onclick = () => {
      cur = +b.dataset.n; sfx('click'); b.blur(); markGfx();
      try { localStorage.setItem(GFX_KEY, cur); } catch {}
      dispatchEvent(new CustomEvent('rg-gfx', { detail: cur }));
    });
    markGfx();
    // Music: a click saves the genre for every game and plays a preview.
    const musBtns = [...ov.querySelectorAll('.rg-music button')];
    const markMus = () => { musBtns.forEach(b => { b.classList.toggle('on', b.dataset.g === getGenre()); b.setAttribute('aria-pressed', b.dataset.g === getGenre()); }); optNote('music', genreName()); };
    musBtns.forEach(b => b.onclick = () => {
      unlockAudio(); setGenre(b.dataset.g); b.blur(); markMus();
      if (style) music.start(style);
    });
    markMus();
    let lstate = 'idle', started = false;
    const lb = lobbyBox({ onGo: () => go(true), onState: st => {
      lstate = st; const b = ov.querySelector('.go');
      if (st !== 'idle') { openPanel('lobby'); optNote('lobby', room.code); }
      b.style.display = st === 'joined' ? 'none' : '';
      b.textContent = st === 'host' ? 'Start for everyone' : 'Start';
      lvBtns.forEach(x => { x.disabled = st === 'joined'; }); if (st === 'joined') { lvBtns.forEach(x => x.classList.remove('on')); lvNote.textContent = 'The host picks the level.'; } else markLevel();
      const sn = ov.querySelector('.rg-setname b'); if (st === 'joined' && sn) sn.textContent = 'from the host';
    } });
    ov.querySelector('.rg-lobbyslot').append(lb.el);
    if (new URLSearchParams(location.search).get('room')) openPanel('lobby'); // came with a class code
    const go = fromRoom => {
      if (started || (lstate === 'joined' && fromRoom !== true)) return;
      if (lstate === 'host' && fromRoom !== true) { startRoom({ level }); return; } // the room's start event calls go(true) for everyone
      started = true; if (room.active) { if (!room.host) setLevel(room.meta?.level, false); scoreboard(); }
      choice.level = level;
      unlockAudio(); sfx('click'); if (style) music.start(style); ov.classList.add('out'); setTimeout(() => ov.remove(), 250); removeEventListener('keydown', onKey); resolve(choice); };
    // A focused button or box keeps its own keys.
    const onKey = e => { if (e.target.matches?.('input, button, a')) return; if (e.code === 'Enter' || e.code === 'Space') go(); };
    ov.querySelector('.go').onclick = go; addEventListener('keydown', onKey);
    addTopBar();
  });
}

/** Results screen with stars. showResults({ title:'Finished!', score, stats, lines:['3rd place'] }) */
export function showResults({ title = 'Finished!', score = null, stats, lines = [], win = true, final, finalLabel }) {
  music.stop(); sfx(win ? 'win' : 'lose');
  const total = stats.correct + stats.wrong, pct = total ? Math.round(stats.correct / total * 100) : 0;
  const stars = pct >= 90 ? 3 : pct >= 70 ? 2 : pct >= 40 ? 1 : 0;
  const ov = el('div', 'rg-overlay');
  ov.innerHTML = `<div class="rg-introcard rg-pop results"><div class="rg-gametitle">${title}</div>
    <div class="rg-stars">${[0, 1, 2].map(i => `<span class="${i < stars ? 'on' : ''}" style="animation-delay:${0.3 + i * 0.25}s"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor"><path d="M12 2l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 18l-6.4 3.6L7 14.5 1.7 9.5l7.2-.9z"/></svg></span>`).join('')}</div>
    ${score != null ? `<div class="rg-bigscore">${score.toLocaleString()}</div>` : ''}
    ${[`Level: ${levelName()}`, ...lines].map(l => `<div class="rg-line">${l}</div>`).join('')}
    <div class="rg-statrow"><div><b>${stats.correct}/${total}</b>correct</div><div><b>${pct}%</b>accuracy</div><div><b>${stats.best}</b>best streak</div></div>
    <div class="rg-row"><a class="rg-btn ghost" href="../../index.html">← All games</a><button class="rg-btn go" onclick="location.reload()">Play again</button></div></div>`;
  document.body.append(ov);
  if (room.active) { // class room: post my result, list everyone's (Play again leaves the room)
    report({ done: true, correct: stats.correct, wrong: stats.wrong, final: final ?? score ?? stats.correct, finalLabel: finalLabel ?? (score != null ? `${score.toLocaleString()} pts` : `${stats.correct}/${total} right`) });
    podium(ov.querySelector('.results'));
    ov.querySelector('.rg-row').before(ov.querySelector('.rg-podium'));
    ov.querySelector('.go').textContent = 'Play again (alone)';
  }
}

/** HUD box: hud('score', 'Score: 0') creates/updates a pill in the top-left stack. */
export function hud(id, html) {
  let wrap = document.querySelector('.rg-hud');
  if (!wrap) { wrap = el('div', 'rg-hud'); document.body.append(wrap); }
  let p = wrap.querySelector(`[data-id="${id}"]`);
  if (!p) { p = el('div', 'rg-pill'); p.dataset.id = id; wrap.append(p); }
  if (p.innerHTML !== html) { p.innerHTML = html; mirrorHud(id, html); }
  return p;
}

/** Big centre text that fades: toast('LAP 2!'), toast('3', {size:'huge'}) */
export function toast(text, { size = 'big', ms = 1200, color } = {}) {
  const t = el('div', `rg-toast ${size}`, text);
  if (color) t.style.color = color;
  t.style.animationDuration = `${ms}ms`; // the fade lasts as long as the message is asked to stay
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
  const mu = el('button', 'rg-icon'); mu.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3" fill="currentColor"/><circle cx="18" cy="16" r="3" fill="currentColor"/></svg>';
  const muTitle = () => { mu.title = `Music: ${genreName()} (click to change)`; mu.setAttribute('aria-label', mu.title); };
  mu.onclick = () => {
    const i = GENRES.findIndex(([id]) => id === getGenre()), g = GENRES[(i + 1) % GENRES.length][0];
    setGenre(g); muTitle(); toast(`Music: ${genreName()}`, { size: 'small', ms: 900 }); // setGenre restarts music that is playing
  };
  muTitle();
  bar.append(m, mu, f, h); document.body.append(bar);
}

/** 3-2-1-GO countdown. await countdown() */
export async function countdown() {
  for (const n of ['3', '2', '1']) { sfx('tick'); toast(n, { size: 'huge', ms: 800 }); await wait(800); }
  sfx('boost'); toast('GO!', { size: 'huge', ms: 800, color: '#5dff8a' });
}
export const wait = ms => new Promise(r => setTimeout(r, ms));
