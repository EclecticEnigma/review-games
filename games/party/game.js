// Gem Party: a review board game for 2-4 players (people or CPUs). Roll, move, land on tiles, answer questions,
// buy gems, play a minigame after every round. Most gems at the end wins.
import { THREE, createWorld, model, fit, animate, createParticles, textTexture, damp, rand, pick, el, shake, shakeUpdate } from '../../shared/engine.js';
import { createQuiz, loadSet, toast, countdown, wait, esc, LEVELS, getLevel, setLevel, levelName, byLevel } from '../../shared/quiz.js';
import { sfx, music, setMuted, isMuted, unlockAudio, GENRES, getGenre, setGenre, genreName } from '../../shared/audio.js';
import sample from '../../shared/sample-questions.js';
import { BOARDS, TILES, LF, TILE_TOP, buildBoard, dressArena, walkTexture, stepsTo, recolor } from './boards.js';
import { MINIGAMES } from './minigames.js';
import { T, isController, controller, hostTeams, startTeams, teamVote, result as teamResult, idle as teamIdle, say as teamSay, teamsPanel } from './teams.js';

// ---------- constants ----------
const COLORS = ['#ff4d6d', '#3a86ff', '#ffbe0b', '#2ec4b6'];
const KEYS = [['KeyQ', 'Q'], ['KeyP', 'P'], ['KeyZ', 'Z'], ['KeyM', 'M']];
const CHARS = [['character-female-a', 'Mia'], ['character-male-a', 'Leo'], ['character-female-b', 'Zoe'], ['character-male-c', 'Max'], ['character-female-c', 'Nia'],
  ['character-male-d', 'Kai'], ['character-female-d', 'Ivy'], ['character-male-e', 'Sam'], ['character-female-e', 'Ana'], ['character-male-f', 'Eli'], ['character-female-f', 'Lily'],
  ['character-male-g', 'Jay'], ['character-robot', 'Robo'], ['character-alien', 'Zib'], ['character-knight', 'Sir Bolt'], ['character-raider', 'Raider'],
  ['character-soldier', 'Sarge'], ['character-worker', 'Builder'], ['character-zombie', 'Zed'], ['character-male-b', 'Theo']];
const ITEMS = {
  double: { name: 'Double Dice', chip: '×2', price: 6, desc: 'Roll 2 dice this turn.' },
  triple: { name: 'Triple Dice', chip: '×3', price: 12, desc: 'Roll 3 dice this turn.' },
  pick:   { name: 'Pick-a-Number', chip: '1-10', price: 8, desc: 'Choose exactly how far to move (1 to 10).' },
  swap:   { name: 'Swap Portal', chip: 'SWAP', price: 10, desc: 'Trade places with another player.' },
  magnet: { name: 'Coin Magnet', chip: 'STEAL', price: 12, desc: 'Pull up to 10 coins from another player.' },
  warp:   { name: 'Gem Warp', chip: 'WARP', price: 20, desc: 'Teleport to the tile just before the gem, then roll.' },
  trap:   { name: 'Coin Trap', chip: 'TRAP', price: 8, desc: 'Set a trap on your space. Anyone else who stops there pays you 10 coins.' },
};
const CPU_ACC = [0.6, 0.75, 0.9], GEM_ROUNDS = 2; // Hard: rounds an unsold gem stays put
let GEM_PRICE = 20, LOW_ROLL = 6; // set by the level in startGame. LOW_ROLL: highest roll after a wrong power question
const LEVEL_NOTES = { easy: 'Gems cost 15 coins. Bigger rolls after a miss. Easy CPUs.', medium: 'The classic party. Gems cost 20 coins.', hard: 'Gems cost 25 coins, 40 seconds to answer, and a gem nobody buys moves away!' };
const QS = new URLSearchParams(location.search);

// ---------- world ----------
const world = createWorld({ fov: 50, shadowSize: 70, far: 3000, bloom: { strength: 0.4, threshold: 1 } });
const { scene, camera } = world;
const fx = createParticles(world, 1500);
const mixers = new Set();
world.onUpdate(dt => { for (const m of mixers) m.update(dt); });
const $ = id => document.getElementById(id);

// camera rig: damped position + look target
const cam = { pos: new THREE.Vector3(0, 30, 40), look: new THREE.Vector3(), rate: 3.5, lookNow: new THREE.Vector3(), follow: null };
world.onUpdate(dt => {
  // glide with the player every frame while they walk, instead of re-aiming at each space
  if (cam.follow) { const v = cam.follow.p.g.position, d = cam.follow.dist; cam.pos.set(v.x, v.y + d, v.z + d * 1.05); cam.look.set(v.x, 0.8, v.z); }
  camera.position.x = damp(camera.position.x, cam.pos.x, cam.rate, dt); camera.position.y = damp(camera.position.y, cam.pos.y, cam.rate, dt); camera.position.z = damp(camera.position.z, cam.pos.z, cam.rate, dt);
  cam.lookNow.x = damp(cam.lookNow.x, cam.look.x, cam.rate * 1.4, dt); cam.lookNow.y = damp(cam.lookNow.y, cam.look.y, cam.rate * 1.4, dt); cam.lookNow.z = damp(cam.lookNow.z, cam.look.z, cam.rate * 1.4, dt);
  camera.lookAt(cam.lookNow); shakeUpdate(camera, dt);
});
const setCam = (pos, look, snap) => { cam.follow = null; cam.pos.copy(pos); cam.look.copy(look); if (snap) { camera.position.copy(pos); cam.lookNow.copy(look); } };

// ---------- state ----------
const SAVE_KEY = 'party.save', SETUP_KEY = 'party.setup';
const S = { cfg: null, board: null, B: null, players: [], round: 1, turn: 0, gemNode: -1, missed: new Map(), speed: 1, mapView: false, busy: false, lastGames: [], order: [], bank: 0, traps: {}, gemAge: 0 };
let quiz = null;
const W = ms => wait(ms * S.speed);
function tween(dur, fn) { return new Promise(res => { let t = 0; const off = world.onUpdate(dt => { t = Math.min(dur, t + dt); fn(t / dur); if (t >= dur) { off(); res(); } }); }); }
const ease = k => k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;

// ---------- input: one button per player ----------
const presses = [0, 0, 0, 0];
let anyKey = null; // resolver used by "press to continue"
addEventListener('keydown', e => {
  if (e.repeat || e.target.matches?.('input, textarea, select')) return;
  const i = KEYS.findIndex(k => k[0] === e.code);
  const humans = S.players.filter(p => p.cpu == null);
  if (i >= 0 && S.players[i]?.cpu == null) presses[i]++;
  else if ((e.code === 'Space' || e.code === 'Enter') && humans.length === 1) presses[humans[0].i]++;
  if (e.code === 'Tab' && S.B) { e.preventDefault(); toggleMap(); }
});
const pressed = i => { if (presses[i] > 0) { presses[i] = 0; return true; } return false; };
const clearPresses = () => presses.fill(0);

// ---------- characters ----------
async function makeFigure(char, color, size = 1.7) {
  const g = new THREE.Group();
  const fig = fit(await model('mini-characters', char), size); g.add(fig);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.8, 32), new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: 0.95 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04; g.add(ring);
  g.userData.fig = fig; play(g, 'idle');
  return g;
}
function play(g, clip) { const f = g.userData.fig ?? g; const a = animate(f, clip); if (a.mixer) mixers.add(a.mixer); g.userData.clip = clip; return a; }
function playOnce(g, clip, back = 'idle', ms = 1400) { play(g, clip); setTimeout(() => { if (g.userData.clip === clip) play(g, back); }, ms); }

// ---------- HUD ----------
function rankOrder() { return [...S.players].sort((a, b) => b.gems - a.gems || b.coins - a.coins); }
function renderHud(active) {
  const order = rankOrder(), place = p => 1 + order.findIndex(o => o.gems === p.gems && o.coins === p.coins);
  $('cards').innerHTML = S.players.map(p => `<div class="pg-card ${p === active ? 'on' : ''}" style="--pc:${p.color}">
    <div class="pg-place">${['1st', '2nd', '3rd', '4th'][place(p) - 1]}</div>
    <div class="pg-name">${esc(p.name)}${p.cpu != null ? `<small>CPU</small>` : `<small>key ${KEYS[p.i][1]}</small>`}</div>
    <div class="pg-stats"><span class="gem">${gemSvg}${p.gems}</span><span class="coin">${coinSvg}${p.coins}</span></div>
    <div class="pg-items">${p.items.map(k => `<span>${ITEMS[k].chip}</span>`).join('') || '<em>no items</em>'}<em class="pg-gd">gem ${stepsTo(S.B.nodes, p.node, S.gemNode)} away</em></div></div>`).join('');
  const left = S.cfg.rounds - S.round + 1;
  $('round').innerHTML = `<b>${esc(S.board.name)}</b> · Round ${Math.min(S.round, S.cfg.rounds)} / ${S.cfg.rounds}${frenzy() ? ' · <span class="frenzy">FINAL FRENZY</span>' : ''}${gemNote()}`;
}
const gemSvg = '<svg viewBox="0 0 24 24"><path fill="#ff4fd8" d="M6 3h12l4 6-10 12L2 9z"/><path fill="#ffb3f0" d="M6 3l3 6h6l3-6zM2 9h20L12 21z" opacity=".45"/></svg>';
const coinSvg = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#ffc93c"/><circle cx="12" cy="12" r="6.5" fill="none" stroke="#b8860b" stroke-width="2"/></svg>';

/** Hard: how long the gem stays if nobody buys it. */
function gemNote() {
  if (getLevel() !== 'hard') return '';
  const n = GEM_ROUNDS - S.gemAge; if (S.round + n > S.cfg.rounds) return '';
  return ` · <span class="gemnote">${n === 1 ? 'Gem moves after this round' : `Gem moves in ${n} rounds`}</span>`;
}
function banner(text, color = '#fff', ms = 1500) { const b = el('div', 'pg-banner', text); b.style.color = color; document.body.append(b); setTimeout(() => b.remove(), ms * S.speed + 300); }
function floatText(p, text, color) {
  const v = p.g.position.clone().setY(3.2).project(camera);
  const d = el('div', 'pg-float', text); d.style.left = (v.x + 1) / 2 * innerWidth + 'px'; d.style.top = (1 - v.y) / 2 * innerHeight + 'px'; d.style.color = color;
  document.body.append(d); setTimeout(() => d.remove(), 1400);
}
function addCoins(p, n, quiet) {
  const before = p.coins; p.coins = Math.max(0, Math.min(999, p.coins + n)); const real = p.coins - before;
  p.stats.maxCoins = Math.max(p.stats.maxCoins, p.coins);
  if (!quiet && p.g) { floatText(p, (real >= 0 ? '+' : '') + real, real >= 0 ? '#ffd34d' : '#ff8080'); if (real > 0) { sfx('coin'); fx.burst(p.g.position.clone().setY(2), { color: 0xffd34d, count: 14 }); } else if (real < 0) sfx('hit'); }
  renderHud(S.players[S.order[S.turn] ?? S.turn]); return real;
}

// ---------- action bar (buttons for the current human) ----------
function choose(options, { title = '', keys = true, who = null } = {}) {
  // options: [{ label, value, cls, hint, disabled }] -> Promise(value). Keys 1-9 pick; Space/Enter picks the first.
  return new Promise(resolve => {
    const bar = $('actions'); bar.innerHTML = title ? `<div class="pg-acttitle">${title}</div>` : '';
    const row = el('div', 'pg-actrow'); bar.append(row); bar.classList.add('show');
    let done = false;
    const finish = v => { if (done) return; done = true; sfx('click'); bar.classList.remove('show'); removeEventListener('keydown', onKey); clearInterval(poll); vote?.cancel(); if (vote) teamIdle(cur?.i); resolve(v); };
    options.forEach((o, k) => {
      const b = el('button', 'pg-act ' + (o.cls || ''), `${keys ? `<kbd>${k === 0 ? '␣' : k + 1}</kbd>` : ''}${o.label}${o.hint ? `<small>${o.hint}</small>` : ''}`);
      b.disabled = !!o.disabled; b.onclick = () => finish(o.value); row.append(b);
    });
    const onKey = e => { if (e.target.matches?.('input, textarea')) return; const n = parseInt(e.key); if (n >= 1 && n <= options.length && !options[n - 1].disabled) finish(options[n - 1].value); if ((e.code === 'Space' || e.code === 'Enter') && !options[0].disabled) { e.preventDefault(); finish(options[0].value); } };
    addEventListener('keydown', onKey);
    clearPresses(); const cur = who ?? S.players[S.order[S.turn] ?? S.turn];
    // Class teams: the team's devices get the same buttons; the first tap decides.
    const vote = T.on && cur?.cpu == null ? teamVote(cur.i, { choices: options.map(o => String(o.label).replace(/<[^>]*>/g, '') + (o.disabled ? ' (not now)' : '')) }, { kind: 'pick', first: true, ms: 36e5, title: String(title).replace(/<[^>]*>/g, '') }) : null;
    vote?.then(k => { if (k != null && k >= 0 && !options[k].disabled) finish(options[k].value); });
    const poll = setInterval(() => { if (cur && cur.cpu == null && pressed(cur.i) && !options[0].disabled) finish(options[0].value); }, 50);
  });
}

// ---------- question cards ----------
function record(p, qq, ok) {
  quiz.record(qq, ok);
  if (ok) p.stats.correct++; else { p.stats.wrong++; const m = S.missed.get(qq.q) ?? { q: qq.q, a: qq.choices[qq.answer], n: 0 }; m.n++; S.missed.set(qq.q, m); }
}
/** Full-screen question for one player. CPUs "think" then answer (so the class still sees every question). */
function askCard(p, { title = 'Question', reward = '', question } = {}) {
  return new Promise(resolve => {
    const qq = question ?? quiz.next();
    const ov = el('div', 'rg-overlay pg-qov'), card = el('div', 'rg-qcard rg-pop');
    card.style.setProperty('--accent', p.color); card.style.borderColor = p.color;
    card.append(el('div', 'rg-qtitle', `${esc(p.name)} · ${title}`), el('div', 'rg-qtext', esc(qq.q)));
    if (reward) card.append(el('div', 'rg-qreward', reward));
    const grid = el('div', 'rg-choices' + (qq.choices.length === 2 ? ' two' : ''));
    const btns = qq.choices.map((c, i) => { const b = el('button', `rg-choice c${i}`, `<span class="rg-key">${i + 1}</span><span>${esc(c)}</span>`); b.onclick = () => p.cpu == null && pick_(i); grid.append(b); return b; });
    card.append(grid);
    let bar = null, tleft = S.cfg.timer;
    if (p.cpu == null && S.cfg.timer) { bar = el('div', 'pg-tbar', '<i></i>'); card.append(bar); }
    if (p.cpu != null) card.append(el('div', 'pg-cpu', `${esc(p.name)} is thinking…`));
    let vote = null;
    if (T.on && p.cpu == null) { // Class teams: everyone on the team answers on their device; most votes wins
      const tl = el('div', 'pg-cpu', 'Team: answer on your devices!'); card.append(tl);
      vote = teamVote(p.i, qq, { ms: (S.cfg.timer || 30) * 1000, onTally: (n, of) => { tl.textContent = `Team answers: ${n} of ${of}`; } });
      vote.then(i => i != null && pick_(i));
    }
    ov.append(card); document.body.append(ov);
    let done = false;
    const onKey = e => { const n = parseInt(e.key); if (p.cpu == null && n >= 1 && n <= btns.length) pick_(n - 1); };
    addEventListener('keydown', onKey);
    const tick = bar && setInterval(() => { tleft -= 0.1; bar.firstChild.style.width = Math.max(0, tleft / S.cfg.timer * 100) + '%'; if (tleft <= 0) pick_(-1); }, 100);
    if (p.cpu != null) setTimeout(() => pick_(Math.random() < CPU_ACC[p.cpu] ? qq.answer : pick(qq.choices.map((_, i) => i).filter(i => i !== qq.answer))), (1400 + Math.random() * 900) * S.speed);
    function pick_(i) {
      if (done) return; done = true; removeEventListener('keydown', onKey); clearInterval(tick);
      const ok = i === qq.answer; record(p, qq, ok); sfx(ok ? 'correct' : 'wrong');
      if (vote) { vote.cancel(); teamResult(p.i, ok, `The answer: ${qq.choices[qq.answer]}`); }
      btns.forEach((b, j) => { b.disabled = true; if (j === qq.answer) b.classList.add('right'); else if (j === i) b.classList.add('wrong'); });
      card.querySelector('.pg-cpu')?.remove();
      card.append(el('div', 'rg-feedback ' + (ok ? 'ok' : 'no'), ok ? 'Correct!' : i < 0 ? `Time! The answer: <b>${esc(qq.choices[qq.answer])}</b>` : `The answer: <b>${esc(qq.choices[qq.answer])}</b>`));
      setTimeout(() => { ov.classList.add('out'); setTimeout(() => { ov.remove(); resolve(ok); }, 200); }, (ok ? 900 : 2200) * (p.cpu != null ? S.speed : 1));
    }
  });
}

/** Fast mode: a CPU answers off-screen, the class only sees the result. */
function cpuQuick(p) { const qq = quiz.next(), ok = Math.random() < CPU_ACC[p.cpu]; record(p, qq, ok); floatText(p, ok ? 'Right!' : 'Missed', ok ? '#5dff8a' : '#ff9a9a'); return ok; }

// ---------- board pieces ----------
const slots = [[0, 0], [-0.75, -0.75], [0.75, 0.75], [-0.75, 0.75], [0.75, -0.75]];
function restPos(p) {
  const here = S.players.filter(o => o.node === p.node), k = here.length > 1 ? here.indexOf(p) + 1 : 0;
  return S.B.nodes[p.node].pos.clone().add(new THREE.Vector3(slots[k][0], TILE_TOP, slots[k][1]));
}
function arrange(nodeId) { for (const o of S.players) if (o.node === nodeId) o.g.position.copy(restPos(o)); }
async function hop(p, toId) {
  const from = p.g.position.clone(), oldNode = p.node; p.node = toId;
  const to = S.B.nodes[toId].pos.clone().setY(TILE_TOP);
  p.g.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
  await tween(0.32 * S.speed, k => { p.g.position.lerpVectors(from, to, k); p.g.position.y = TILE_TOP + Math.abs(Math.sin(k * Math.PI * 2)) * 0.16; });
  sfx('tick'); fx.burst(to.clone().setY(TILE_TOP + 0.1), { color: 0xffffff, count: 4, speed: 1.5, size: 0.15, life: 0.3 });
  arrange(oldNode);
}
async function teleport(p, toId, style = 'arc') {
  const from = p.g.position.clone(), oldNode = p.node; p.node = toId; const to = restPos(p);
  focusPos(to, 24);
  sfx(style === 'beam' ? 'power' : 'whoosh');
  await tween((style === 'arc' ? 1.4 : 0.9) * S.speed, k => { const e = ease(k); p.g.position.lerpVectors(from, to, e); p.g.position.y += style === 'arc' ? Math.sin(k * Math.PI) * 18 : 0; p.g.scale.setScalar(style === 'beam' ? Math.abs(Math.cos(k * Math.PI)) * 0.9 + 0.1 : 1); });
  p.g.scale.setScalar(1); sfx('land'); shake(0.3); fx.burst(to.clone().setY(1), { color: p.color, count: 30 });
  arrange(oldNode); arrange(toId); focus(p);
}
function focus(p, dist = 20) { focusPos(p.g.position, dist); cam.follow = { p, dist }; }
function focusPos(v, dist = 20) { setCam(v.clone().add(new THREE.Vector3(0, dist, dist * 1.05)), v.clone().setY(0.8)); }
function overview() { const c = S.B.centre, s = Math.max(S.B.size.x, S.B.size.z); setCam(c.clone().add(new THREE.Vector3(0, s * 0.95, s * 0.6)), c); }
function toggleMap() { S.mapView = !S.mapView; $('mapbtn').classList.toggle('on', S.mapView); if (S.mapView) overview(); else focus(S.players[S.order[S.turn] ?? S.turn]); }

// gem on the board
let gemObj = null, gemBeam = null;
async function makeGem() {
  gemObj = recolor(fit(await model(LF, 'Gem_01'), 1.6, 'max'), 0xff4fd8);
  gemBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.9, 9, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xff7be6, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.AdditiveBlending }));
  gemBeam.position.y = 4.5; gemObj.add(gemBeam);
  const light = new THREE.PointLight(0xff6fe0, 30, 14); light.position.y = 2; gemObj.add(light);
  scene.add(gemObj);
  world.onUpdate((dt, t) => { if (!gemObj.visible) return; gemObj.rotation.y += dt * 1.5; gemObj.children[0].position.y = 2.2 + Math.sin(t * 2.5) * 0.25; });
}
function placeGem(id, fly) {
  S.gemNode = id; const to = S.B.nodes[id].pos.clone();
  if (!fly) { gemObj.position.copy(to); return; }
  const from = gemObj.position.clone();
  return tween(1.6 * S.speed, k => { gemObj.position.lerpVectors(from, to, ease(k)); gemObj.position.y = Math.sin(k * Math.PI) * 14; gemObj.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.6); });
}
function newGemSpot() {
  // close enough to reach in a few turns, not so close anyone gets it free: 8-18 steps from the nearest player
  const nodes = S.B.nodes, cands = nodes.filter(n => n.type === 'blue' && n.id !== S.gemNode);
  const near = n => Math.min(...S.players.map(p => stepsTo(nodes, p.node, n.id)));
  const good = cands.filter(n => { const d = near(n); return d >= 8 && d <= 18; });
  const ok = cands.filter(n => near(n) >= 6);
  return pick(good.length ? good : ok.length ? ok : cands).id;
}

// ---------- dice ----------
function diceTexture(n, color) { return textTexture(String(n), { w: 256, h: 256, bg: color, color: '#fff', font: 'bold 170px system-ui', radius: 40, border: 'rgba(255,255,255,.9)' }); }
function blockMat(color) { return new THREE.MeshStandardMaterial({ map: diceTexture('?', color), roughness: 0.3, metalness: 0.1 }); }
/** Jump straight up so the head bumps a block floating at blockY. Resolves when back on the ground. */
async function jumpHit(p, blockY) {
  const y0 = p.g.position.y, top = blockY - 2.9;
  play(p.g, 'jump'); sfx('jump');
  await tween(0.17, k => { p.g.position.y = y0 + (top - y0) * Math.sin(k * Math.PI / 2); });
  setTimeout(() => tween(0.26, k => { p.g.position.y = top + (y0 - top) * k * k; }).then(() => { play(p.g, 'idle'); sfx('land'); }), 0);
}
/** Dice blocks float over the player's head; the player jumps and hits each one. values: optional shared pool (turn order). */
async function rollDice(p, count, max, { values = null, color = null } = {}) {
  const col = color ?? (max === 10 ? '#7b2ff7' : '#3a86ff'), dice = [], by = p.g.position.y + 4.3, home = p.g.position.clone();
  for (let k = 0; k < count; k++) {
    const mat = blockMat(col), d = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), mat); d.castShadow = true;
    d.position.copy(home).add(new THREE.Vector3((k - (count - 1) / 2) * 1.9, 0, 0)); d.position.y = by; scene.add(d);
    dice.push({ d, mat, n: 1, done: false });
  }
  const roll = () => values ? pick(values) : 1 + Math.floor(Math.random() * max);
  const spin = world.onUpdate((dt, t) => { dice.forEach((x, k) => { if (x.done) return; x.d.rotation.x += dt * 4; x.d.rotation.y += dt * 6; x.d.position.y = by + Math.sin(t * 5 + k) * 0.18; }); });
  const cycle = setInterval(() => dice.forEach(x => { if (!x.done) { x.n = roll(); x.mat.map.dispose(); x.mat.map = diceTexture(x.n, col); } }), 70);
  const total = [];
  for (const x of dice) {
    if (count > 1) { p.g.position.x = x.d.position.x; p.g.position.z = x.d.position.z; }
    if (p.cpu != null) await W(700 + Math.random() * 500);
    else await choose([{ label: 'Jump!', value: 1, cls: 'big', hint: `Hit the block: Space, click, or key ${KEYS[p.i][1]}` }], { who: p });
    await jumpHit(p, by);
    if (values) { if (!values.includes(x.n)) x.n = values[0]; values.splice(values.indexOf(x.n), 1); }
    x.done = true; total.push(x.n); x.mat.map.dispose(); x.mat.map = diceTexture(x.n, col);
    x.d.rotation.set(0, 0, 0); x.d.lookAt(camera.position.x, x.d.position.y, camera.position.z);
    sfx('hit'); shake(0.15); fx.burst(x.d.position, { color: new THREE.Color(col).getHex(), count: 30, speed: 6 });
    tween(0.25, k => { x.d.position.y = by + Math.sin(k * Math.PI) * 0.9; x.d.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.35); });
    await wait(480);
  }
  clearInterval(cycle); spin(); p.g.position.x = home.x; p.g.position.z = home.z;
  const sum = total.reduce((a, b) => a + b, 0);
  await W(500);
  const mid = home.clone().setY(by);
  await tween(0.3, k => dice.forEach(x => { x.d.position.lerp(mid, k); x.d.scale.setScalar(1 - k * 0.8); }));
  dice.forEach(x => { x.d.removeFromParent(); x.mat.map.dispose(); });
  return sum;
}
/** Who goes first: everyone hits a block; numbers 1-10, no repeats. */
async function decideOrder() {
  overview(); banner('Hit the block to decide who goes first!', '#fff', 2000); await W(1900);
  const pool = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], got = [];
  for (const p of S.players) { focus(p, 14); await W(600); got[p.i] = await rollDice(p, 1, 10, { values: pool, color: '#ff9f1c' }); banner(`${esc(p.name)} rolled ${got[p.i]}`, p.color, 900); await W(700); }
  S.order = S.players.map(p => p.i).sort((a, b) => got[b] - got[a]);
  overview(); banner(S.order.map((i, k) => `${k + 1}. <span style="color:${S.players[i].color}">${esc(S.players[i].name)}</span>`).join(' &nbsp; '), '#fff', 2800); await W(2800);
}

// coins burst out of the space into the player (gain) or fly off the player (loss)
let coinProto = null;
async function coinPop(p, n) {
  if (!n) return;
  if (!coinProto) coinProto = recolor(fit(await model(LF, 'Coin_01'), 0.8, 'max'), 0xffc93c);
  const k = Math.min(Math.abs(n), 10), gain = n > 0, base = p.g.position.clone();
  for (let i = 0; i < k; i++) setTimeout(() => {
    const c = coinProto.clone(); scene.add(c); const a = rand(0, 6.28), out = new THREE.Vector3(Math.cos(a) * 1.4, 0, Math.sin(a) * 1.4);
    const from = gain ? base.clone().add(out).setY(TILE_TOP + 0.2) : base.clone().setY(base.y + 1.8);
    const to = gain ? base.clone().setY(base.y + 1.6) : base.clone().add(out.multiplyScalar(1.8)).setY(TILE_TOP);
    tween(0.45, t => { c.position.lerpVectors(from, to, t); c.position.y += Math.sin(t * Math.PI) * 2.2; c.rotation.y += 0.3; }).then(() => { c.removeFromParent(); if (gain) sfx('coin'); });
  }, i * 70);
}

// counter above head while moving
let counter = null;
function setCounter(p, n) {
  if (!counter) { counter = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, toneMapped: false })); counter.scale.set(1.6, 1.6, 1); counter.renderOrder = 10; scene.add(counter); }
  counter.visible = n > 0; if (!n) return;
  counter.material.map?.dispose(); counter.material.map = textTexture(String(n), { w: 128, h: 128, bg: p.color, font: 'bold 90px system-ui', radius: 64 }); counter.material.needsUpdate = true;
  counter.userData.p = p;
}
world.onUpdate(() => { if (counter?.visible) counter.position.copy(counter.userData.p.g.position).setY(counter.userData.p.g.position.y + 3.2); });

// ---------- movement ----------
async function chooseNext(p, node) {
  const nodes = S.B.nodes;
  if (p.cpu == null) {
    const arrows = S.B.arrowsFor(node.id);
    const mid = node.pos.clone(); setCam(mid.clone().add(new THREE.Vector3(0, 18, 16)), mid);
    const v = await choose(node.next.map((nx, k) => ({ label: k ? 'Yellow path' : 'Green path', value: nx, cls: k ? 'yellow' : 'green', hint: `${stepsTo(nodes, nx, S.gemNode) + 1} steps to the gem` })), { title: 'Which way?' });
    arrows.forEach(a => a.removeFromParent()); focus(p); return v;
  }
  const by = node.next.map(nx => [nx, stepsTo(nodes, nx, S.gemNode)]).sort((a, b) => a[1] - b[1]);
  await W(500);
  return Math.random() < [0.4, 0.75, 1][p.cpu] ? by[0][0] : pick(node.next);
}
async function move(p, steps, { forced = false } = {}) {
  play(p.g, 'walk');
  for (let s = steps; s > 0; s--) {
    setCounter(p, s);
    const node = S.B.nodes[p.node];
    const nx = node.next.length > 1 ? (forced ? pick(node.next) : await chooseNext(p, node)) : node.next[0];
    if (node.next.length > 1) play(p.g, 'walk');
    await hop(p, nx); focus(p);
    if (nx === S.gemNode) { setCounter(p, 0); play(p.g, 'idle'); await gemOffer(p); play(p.g, 'walk'); }
    else if (S.B.nodes[nx].type === 'shop' && s > 1 && !forced) { setCounter(p, 0); play(p.g, 'idle'); await shop(p); play(p.g, 'walk'); }
    else if (S.B.nodes[nx].type === 'bank' && s > 1) await bankPass(p);
    else if (S.B.nodes[nx].type === 'thief' && s > 1 && !forced) await thief(p, false);
  }
  setCounter(p, 0); play(p.g, 'idle'); arrange(p.node);
}

// ---------- gem + shop ----------
async function gemOffer(p) {
  focus(p);
  if (p.coins < GEM_PRICE) { banner(`A gem costs ${GEM_PRICE} coins`, '#ffb3f0', 1100); await W(1100); return; }
  let buy = true;
  if (p.cpu == null) buy = await choose([{ label: `Buy a gem`, value: true, cls: 'pink', hint: `${GEM_PRICE} coins` }, { label: 'No thanks', value: false }], { title: `${esc(p.name)} reached the gem!` });
  else await W(600);
  if (!buy) return;
  addCoins(p, -GEM_PRICE, true); p.gems++; p.stats.gemsBought++;
  sfx('win'); shake(0.4); fx.burst(gemObj.position.clone().setY(2), { color: 0xff4fd8, count: 90, speed: 10 }); playOnce(p.g, 'emote-yes', 'idle', 1800);
  banner(`${esc(p.name)} got a GEM!`, '#ff7be6', 2000); renderHud(p);
  await W(1600);
  overview(); await W(500);
  S.gemAge = -1; // the round it was bought in does not count
  await placeGem(newGemSpot(), true); banner('The gem moved!', '#ffb3f0', 1200); await W(1100); focus(p);
}
async function shop(p) {
  const affordable = Object.entries(ITEMS).filter(([, it]) => it.price <= p.coins);
  if (p.items.length >= 3) { if (p.cpu == null) { banner('Bag full (3 items)', '#ffd166', 1000); await W(900); } return; }
  if (p.cpu != null) {
    const want = affordable.filter(([, it]) => p.coins - it.price >= (S.gemNode >= 0 ? 12 : 0)).sort((a, b) => b[1].price - a[1].price);
    if (want.length && Math.random() < 0.8) { const [k, it] = want[Math.min(want.length - 1, Math.floor(Math.random() * 2))]; addCoins(p, -it.price, true); p.items.push(k); sfx('coin'); banner(`${esc(p.name)} bought ${it.name}`, '#ffd166', 1200); renderHud(p); await W(1100); }
    return;
  }
  sfx('power');
  const v = await choose([{ label: 'Leave shop', value: null }, ...Object.entries(ITEMS).map(([k, it]) => ({ label: `${it.name}`, value: k, hint: `${it.price} coins · ${it.desc}`, disabled: it.price > p.coins }))], { title: `Shop · you have ${p.coins} coins` });
  if (v) { addCoins(p, -ITEMS[v].price, true); p.items.push(v); sfx('coin'); banner(`Got ${ITEMS[v].name}!`, '#ffd166', 1100); renderHud(p); await W(800); }
}

// ---------- picking another player ----------
async function pickTarget(p, title, scoreFn, ok = () => true) {
  const others = S.players.filter(o => o !== p && ok(o));
  if (p.cpu != null) { await W(500); return others.sort((a, b) => scoreFn(b) - scoreFn(a))[0]; }
  return choose(others.map(o => ({ label: esc(o.name), value: o, hint: `${o.gems} gems · ${o.coins} coins`, cls: 'pc' + o.i })), { title });
}

// ---------- items ----------
async function useItem(p, k) {
  p.items.splice(p.items.indexOf(k), 1); renderHud(p); sfx('power');
  banner(`${esc(p.name)} used ${ITEMS[k].name}!`, '#ffd166', 1200); await W(900);
  if (k === 'double') return { dice: 2 };
  if (k === 'triple') return { dice: 3 };
  if (k === 'pick') {
    let n;
    if (p.cpu != null) { const d = stepsTo(S.B.nodes, p.node, S.gemNode); n = d <= 10 && p.coins >= GEM_PRICE ? d : 10; await W(500); }
    else n = await choose([...Array(10)].map((_, i) => ({ label: String(i + 1), value: i + 1 })), { title: `Move how far? (gem is ${stepsTo(S.B.nodes, p.node, S.gemNode)} steps away)`, keys: false });
    return { fixed: n };
  }
  if (k === 'swap') {
    const o = await pickTarget(p, 'Swap places with…', o => -stepsTo(S.B.nodes, o.node, S.gemNode));
    const a = p.node, b = o.node; teleport(o, a, 'beam'); await teleport(p, b, 'beam'); focus(p);
  }
  if (k === 'magnet') {
    const o = await pickTarget(p, 'Pull coins from…', o => o.coins);
    const n = Math.min(10, o.coins); addCoins(o, -n); addCoins(p, n); banner(`Took ${n} coins from ${esc(o.name)}!`, '#ffd34d', 1200); await W(1100);
  }
  if (k === 'trap') { setTrap(p.node, p.i); sfx('hit'); banner('Trap set on this space!', p.color, 1100); await W(1000); }
  if (k === 'warp') {
    const before = S.B.nodes.filter(n => n.next.includes(S.gemNode)); if (before.length) await teleport(p, pick(before).id, 'beam');
  }
  return {};
}
function cpuItem(p) {
  const d = stepsTo(S.B.nodes, p.node, S.gemNode);
  if (p.items.includes('warp') && p.coins >= GEM_PRICE) return 'warp';
  if (p.items.includes('pick') && d <= 10 && p.coins >= GEM_PRICE) return 'pick';
  if (p.items.includes('magnet') && S.players.some(o => o !== p && o.coins >= 10)) return 'magnet';
  if (p.items.includes('trap') && S.traps[p.node] == null && S.B.nodes[p.node].type !== 'start') return 'trap';
  if (p.items.includes('triple') && d > 6) return 'triple';
  if (p.items.includes('double') && d > 5) return 'double';
  if (p.items.includes('swap') && S.players.some(o => o !== p && stepsTo(S.B.nodes, o.node, S.gemNode) < d - 6)) return 'swap';
  return null;
}

// ---------- tiles ----------
const frenzyLen = () => S.cfg.rounds >= 10 ? 5 : 2;
const frenzy = () => S.cfg.rounds >= 5 && S.round > S.cfg.rounds - frenzyLen();
async function land(p) {
  const node = S.B.nodes[p.node], type = node.type;
  p.lastTeam = TILES[type].team ?? (Math.random() < 0.5 ? 'blue' : 'red');
  const trap = S.traps[p.node];
  if (trap != null && trap !== p.i) {
    const o = S.players[trap], n = Math.min(10, p.coins); clearTrap(p.node); sfx('boom'); shake(0.3);
    banner(`${esc(o.name)}'s trap! Pay ${n} coins`, o.color, 1600); coinPop(p, -n); addCoins(p, -n); addCoins(o, n); playOnce(p.g, 'emote-no'); await W(1500);
  }
  if (p.node === S.gemNode) return;
  const m = frenzy() ? 2 : 1;
  const tile = S.B.tiles[p.node]; tween(0.4, k => { tile.position.y = TILE_TOP - 0.08 + Math.sin(k * Math.PI) * 0.35; });
  if (type === 'blue' || type === 'start') { coinPop(p, 3 * m); addCoins(p, 3 * m); playOnce(p.g, 'emote-yes'); await W(1000); }
  else if (type === 'red') { coinPop(p, -Math.min(p.coins, 3 * m)); addCoins(p, -3 * m); playOnce(p.g, 'emote-no'); await W(1000); }
  else if (type === 'quiz') {
    banner('Quiz tile!', '#2ec4b6', 900); await W(700);
    const ok = await askCard(p, { title: 'Quiz tile', reward: `Right answer: +${5 * m} coins` });
    if (ok) { addCoins(p, 5 * m); playOnce(p.g, 'emote-yes'); } else playOnce(p.g, 'emote-no');
    await W(600);
  }
  else if (type === 'item') {
    if (p.items.length >= 3) { banner('Bag full! +3 coins', '#ffd166'); addCoins(p, 3); }
    else { const k = pick(['double', 'double', 'triple', 'pick', 'swap', 'magnet', 'warp', 'trap']); p.items.push(k); sfx('power'); banner(`Free item: ${ITEMS[k].name}!`, '#ffd166'); playOnce(p.g, 'pick-up'); renderHud(p); }
    await W(1300);
  }
  else if (type === 'lucky') await lucky(p);
  else if (type === 'chance') await chance(p);
  else if (type === 'duel') await duel(p);
  else if (type === 'boss') await grumble(p);
  else if (type === 'event') await boardEvent(p);
  else if (type === 'shop') await shop(p);
  else if (type === 'bank') await bankLand(p);
  else if (type === 'thief') await thief(p, true);
  else if (type === 'battle') await battle(p);
  if (['lucky', 'chance', 'duel', 'boss', 'event', 'battle'].includes(type)) p.stats.events++;
  if (['blue', 'red', 'quiz'].includes(type) && Math.random() < 0.06) await hiddenBlock(p);
}
async function bankPass(p) {
  const n = Math.min(5, p.coins); if (!n) return;
  setCounter(p, 0); play(p.g, 'idle');
  coinPop(p, -n); addCoins(p, -n); S.bank += n; banner(`Bank fee: ${n} coins. The bank holds ${S.bank}!`, '#4cc9f0', 1100); await W(1000); play(p.g, 'walk');
}
async function bankLand(p) {
  if (!S.bank) { banner('The bank is empty!', '#4cc9f0', 1000); await W(1000); return; }
  const n = S.bank; S.bank = 0; sfx('win'); banner(`JACKPOT! The bank pays out ${n} coins!`, '#4cc9f0', 1800);
  coinPop(p, n); addCoins(p, n); playOnce(p.g, 'emote-yes'); await W(1700);
}
async function thief(p, landed) {
  setCounter(p, 0); play(p.g, 'idle');
  const rich = S.players.some(o => o !== p && o.coins > 0), gemmy = S.players.some(o => o !== p && o.gems > 0);
  const opts = [];
  if (p.coins >= 40 && gemmy) opts.push({ label: 'Steal a gem', value: 'gem', cls: 'pink', hint: '40 coins' });
  if (p.coins >= 5 && rich) opts.push({ label: 'Steal coins', value: 'coins', hint: '5 coins: grab 5 to 15 from someone' });
  if (!opts.length) { if (landed) { banner('The thief shrugs: come back with coins.', '#b69cff', 1200); await W(1100); } if (!landed) play(p.g, 'walk'); return; }
  opts.push({ label: 'No thanks', value: null });
  let v;
  if (p.cpu != null) { await W(600); v = opts.some(o => o.value === 'gem') && Math.random() < 0.8 ? 'gem' : opts.some(o => o.value === 'coins') && p.coins >= 15 && Math.random() < 0.5 ? 'coins' : null; }
  else v = await choose(opts, { title: 'The Thief: "Psst. Want me to swipe something?"' });
  if (v === 'coins') { const o = await pickTarget(p, 'Steal coins from…', o => o.coins, o => o.coins > 0); addCoins(p, -5, true); const n = Math.min(o.coins, 5 + Math.floor(Math.random() * 11)); addCoins(o, -n); addCoins(p, n); sfx('whoosh'); banner(`The thief swiped ${n} coins from ${esc(o.name)}!`, '#b69cff', 1600); renderHud(p); await W(1500); }
  if (v === 'gem') { const o = await pickTarget(p, 'Steal a gem from…', o => o.gems, o => o.gems > 0); addCoins(p, -40, true); o.gems--; p.gems++; sfx('win'); shake(0.3); banner(`The thief stole a GEM from ${esc(o.name)}!`, '#ff7be6', 1800); renderHud(p); await W(1700); }
  if (!landed) play(p.g, 'walk');
}
async function battle(p) {
  const stake = pick([5, 10, 10, 15, 20]);
  banner(`BATTLE! Everyone pays up to ${stake} coins`, '#ff2e63', 1800); sfx('boom'); shake(0.4); await W(1700);
  let pot = 0; for (const o of S.players) { const n = Math.min(stake, o.coins); if (n) { coinPop(o, -n); addCoins(o, -n, true); pot += n; } } renderHud(p);
  if (!pot) { banner('Nobody has coins. Battle off!', '#ff2e63', 1200); await W(1100); return; }
  banner(`The pot: ${pot} coins! Winner takes 70%, second 30%`, '#ffd34d', 1800); await W(1700);
  await runMinigame({ pot }); focus(p);
}
async function hiddenBlock(p) {
  const by = p.g.position.y + 4.3, mat = blockMat('#ffb703'), d = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), mat);
  d.position.copy(p.g.position).setY(by); d.scale.setScalar(0.01); scene.add(d);
  sfx('power'); banner('A hidden block!', '#ffd34d', 1100); await tween(0.4, k => { d.scale.setScalar(k); d.rotation.y = k * 6.28; }); await W(400);
  if (p.cpu == null) await choose([{ label: 'Jump!', value: 1, cls: 'big' }]); else await W(500);
  await jumpHit(p, by); sfx('hit'); shake(0.2); fx.burst(d.position, { color: 0xffd34d, count: 40, speed: 7 }); d.removeFromParent(); mat.map.dispose();
  const r = Math.random();
  if (r < 0.08) { p.gems++; sfx('win'); shake(0.4); fx.burst(p.g.position.clone().setY(3), { color: 0xff4fd8, count: 80, speed: 9 }); banner('A GEM was hiding inside!', '#ff7be6', 2000); }
  else if (r < 0.3 && p.items.length < 3) { const k = pick(Object.keys(ITEMS)); p.items.push(k); banner(`Found a ${ITEMS[k].name}!`, '#ffd166', 1400); }
  else { const n = 10 + Math.floor(Math.random() * 11); coinPop(p, n); addCoins(p, n); banner(`${n} coins inside!`, '#ffd34d', 1400); }
  renderHud(p); playOnce(p.g, 'emote-yes'); await W(1600);
}
const trapMarks = {};
function setTrap(node, owner) {
  S.traps[node] = owner; trapMarks[node]?.removeFromParent();
  const g = new THREE.Group(), col = S.players[owner].color;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.1, 8, 40), new THREE.MeshBasicMaterial({ color: col, toneMapped: false })); ring.rotation.x = Math.PI / 2; g.add(ring);
  const spikeMat = new THREE.MeshStandardMaterial({ color: col, metalness: 0.5, roughness: 0.3 });
  for (let k = 0; k < 8; k++) { const sp = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.5, 6), spikeMat); const a = k / 8 * 6.28; sp.position.set(Math.cos(a) * 1.3, 0.25, Math.sin(a) * 1.3); g.add(sp); }
  g.position.copy(S.B.nodes[node].pos).setY(TILE_TOP + 0.02); S.B.group.add(g); trapMarks[node] = g;
}
function clearTrap(node) { delete S.traps[node]; trapMarks[node]?.removeFromParent(); delete trapMarks[node]; }
async function placeHelpers() {
  // the thief and the bank chest stand beside their spaces, on the far side so they never block the view
  for (const nd of S.B.nodes) {
    if (nd.type !== 'thief' && nd.type !== 'bank') continue;
    const nx = S.B.nodes[nd.next[0]].pos, d = nx.clone().sub(nd.pos).normalize(); let n = new THREE.Vector3(-d.z, 0, d.x); if (n.z > 0) n.negate();
    const at = nd.pos.clone().addScaledVector(n, 2.9);
    const o = nd.type === 'thief' ? await makeFigure('character-raider', '#6c3fb5', 2) : fit(await model(LF, 'Chest_01'), 1.7, 'max');
    o.position.set(at.x, S.B.height(at.x, at.z), at.z); o.rotation.y = Math.atan2(nd.pos.x - at.x, nd.pos.z - at.z); S.B.group.add(o);
    if (nd.type === 'thief') play(o, 'idle');
  }
}
async function lucky(p) {
  banner('Lucky tile!', '#5dff8a', 1000); await W(800);
  const roll = Math.random();
  if (roll < 0.35) { const n = 5 + Math.floor(Math.random() * 6); banner(`Found ${n} coins!`, '#ffd34d'); addCoins(p, n); }
  else if (roll < 0.55 && p.items.length < 3) { const k = pick(Object.keys(ITEMS)); p.items.push(k); banner(`Found a ${ITEMS[k].name}!`, '#ffd166'); renderHud(p); }
  else if (roll < 0.75) { banner('Everyone gives you 2 coins!', '#5dff8a'); for (const o of S.players) if (o !== p) addCoins(p, -addCoins(o, -2, true), true); sfx('coin'); renderHud(p); }
  else { banner('Tailwind! Move 3 more', '#5dff8a'); await W(800); await move(p, 3, { forced: true }); }
  playOnce(p.g, 'emote-yes'); await W(1200);
}
async function chance(p) {
  banner('Chance Wheel!', '#c77dff', 1000); await W(700);
  const ps = S.players, acts = ['5 coins', '10 coins', '20 coins', 'swap coins', '1 gem', 'swap gems'];
  const ov = el('div', 'rg-overlay'), card = el('div', 'rg-introcard rg-pop pg-chance');
  card.innerHTML = `<div class="rg-gametitle" style="--accent:#c77dff">Chance!</div><div class="pg-reels"><div></div><span>gives</span><div></div><span>to</span><div></div></div><div class="pg-tiny">Press Space / click / your key to stop each reel</div>`;
  ov.append(card); document.body.append(ov);
  const reels = [...card.querySelectorAll('.pg-reels div')], opts = [ps, acts, ps], res = [];
  for (let r = 0; r < 3; r++) {
    let k = 0; const iv = setInterval(() => { k = (k + 1) % opts[r].length; const o = opts[r][k]; reels[r].innerHTML = r === 1 ? o : `<b style="color:${o.color}">${esc(o.name)}</b>`; sfx('tick'); }, 90);
    if (p.cpu != null) await W(900); else { clearPresses(); await new Promise(res2 => { const on = () => { removeEventListener('keydown', kk); card.removeEventListener('click', on); clearInterval(pl); res2(); }; const kk = e => (e.code === 'Space' || e.code === 'Enter') && on(); addEventListener('keydown', kk); card.addEventListener('click', on); const pl = setInterval(() => pressed(p.i) && on(), 50); }); }
    clearInterval(iv); sfx('click');
    if (r === 2 && opts[2][k] === res[0]) k = (k + 1) % ps.length; // nobody gives to themself
    res.push(opts[r][k]); const o = opts[r][k]; reels[r].innerHTML = r === 1 ? o : `<b style="color:${o.color}">${esc(o.name)}</b>`;
  }
  await W(900); ov.remove();
  const [a, act, b] = res;
  if (act.endsWith('coins') && !act.startsWith('swap')) { const n = Math.min(parseInt(act), a.coins); addCoins(a, -n); addCoins(b, n); banner(`${esc(a.name)} gives ${n} coins to ${esc(b.name)}`, '#c77dff', 1800); }
  else if (act === 'swap coins') { [a.coins, b.coins] = [b.coins, a.coins]; sfx('power'); banner(`${esc(a.name)} and ${esc(b.name)} swap coins!`, '#c77dff', 1800); }
  else if (act === '1 gem') { if (a.gems) { a.gems--; b.gems++; sfx('win'); banner(`${esc(a.name)} gives a gem to ${esc(b.name)}!`, '#ff7be6', 1800); } else { banner(`${esc(a.name)} has no gems. Phew!`, '#c77dff', 1800); } }
  else { [a.gems, b.gems] = [b.gems, a.gems]; sfx('power'); banner(`${esc(a.name)} and ${esc(b.name)} swap gems!`, '#ff7be6', 1800); }
  renderHud(p); await W(1900);
}
async function duel(p) {
  banner('DUEL!', '#ff8c42', 900); await W(700);
  const o = await pickTarget(p, 'Challenge who to a question duel?', o => o.coins);
  const stake = Math.max(1, Math.min(10, p.coins, o.coins));
  banner(`${esc(p.name)} vs ${esc(o.name)} · ${stake} coins`, '#ff8c42', 1600); await W(1400);
  let winner = null;
  for (let r = 0; r < 3 && !winner; r++) {
    const a = await askCard(p, { title: `Duel round ${r + 1}`, reward: `Beat ${esc(o.name)} to win ${stake} coins` });
    const b = await askCard(o, { title: `Duel round ${r + 1}`, reward: `Beat ${esc(p.name)} to win ${stake} coins` });
    if (a !== b) winner = a ? p : o;
  }
  if (!winner) { banner('Tie! Nobody pays.', '#ff8c42'); await W(1200); return; }
  const loser = winner === p ? o : p; addCoins(loser, -stake); addCoins(winner, stake);
  banner(`${esc(winner.name)} wins the duel!`, winner.color, 1600); playOnce(winner.g, 'emote-yes'); playOnce(loser.g, 'emote-no'); await W(1600);
}
let ufo = null;
async function grumble(p) {
  if (!ufo) { ufo = fit(await model('tower-defense-kit', 'enemy-ufo-a'), 3.6, 'max'); recolor(ufo, 0x6b4bb8); scene.add(ufo); }
  ufo.visible = true; const above = p.g.position.clone().setY(5.5);
  ufo.position.copy(above).add(new THREE.Vector3(0, 14, 0)); sfx('boom'); shake(0.3);
  await tween(0.9, k => ufo.position.lerpVectors(above.clone().setY(19), above, ease(k)));
  const spin = world.onUpdate((dt, t) => { ufo.rotation.y += dt * 2; ufo.position.y = above.y + Math.sin(t * 3) * 0.3; });
  banner('Professor Grumble appears!', '#b69cff', 1600); await W(1300);
  const ok = await askCard(p, { title: 'Grumble\'s Riddle', reward: 'Right: Grumble pays you 5 coins. Wrong: Grumble takes his toll!' });
  if (ok) { banner('"Hmph! Lucky guess." +5 coins', '#5dff8a', 1600); addCoins(p, 5); }
  else {
    const r = Math.random();
    if (r < 0.45) { banner('Grumble takes 10 coins!', '#ff8080', 1600); addCoins(p, -10); }
    else if (r < 0.75) { const n = Math.ceil(p.coins / 2); banner(`Grumble takes half your coins! (−${n})`, '#ff8080', 1600); addCoins(p, -n); }
    else { banner('Grumble makes you pay everyone 3 coins!', '#ff8080', 1800); for (const o of S.players) if (o !== p) addCoins(o, -addCoins(p, -3, true), true); renderHud(p); }
    playOnce(p.g, 'emote-no'); shake(0.4);
  }
  await W(1500); spin();
  await tween(0.7, k => { ufo.position.y = above.y + k * 20; }); ufo.visible = false;
}
async function boardEvent(p) {
  const nodes = S.B.nodes, ev = S.board.event;
  if (ev === 'gust') { banner('A gust of wind!', '#7bd34a'); await W(900); await move(p, 3 + Math.floor(Math.random() * 4), { forced: true }); }
  else if (ev === 'cannon') { banner('Into the cannon! FIRE!', '#7bd34a'); sfx('boom'); shake(0.6); await W(700); await teleport(p, pick(nodes).id, 'arc'); }
  else if (ev === 'warp') { banner('Warp pad!', '#7bd34a'); await W(700); const pads = nodes.filter(n => n.type === 'event' && n.id !== p.node); await teleport(p, (pads.length ? pick(pads) : pick(nodes)).id, 'beam'); }
  else if (ev === 'current') { banner('The current sweeps you to the gem!', '#7bd34a'); await W(800); const before = nodes.filter(n => n.next.includes(S.gemNode)); await teleport(p, (before.length ? pick(before) : pick(nodes)).id, 'arc'); }
  else if (ev === 'decree') {
    banner('Royal Decree: share the coins!', '#7bd34a', 1800); await W(1200);
    const tot = S.players.reduce((a, o) => a + o.coins, 0), each = Math.floor(tot / S.players.length);
    for (const o of S.players) addCoins(o, each - o.coins); sfx('power');
  }
  else if (ev === 'turbo') { banner('Turbo kart! Zoom 8 tiles!', '#7bd34a'); sfx('boost'); await W(700); const sp = S.speed; S.speed *= 0.5; await move(p, 8, { forced: true }); S.speed = sp; }
  await W(900);
}

// ---------- tile legend ----------
function showLegend() {
  return new Promise(res => {
    const ov = el('div', 'rg-overlay'), c = el('div', 'rg-introcard rg-pop pg-legend');
    c.innerHTML = `<div class="rg-gametitle">Tiles</div><div class="rg-tagline">Get to the <b style="color:#ff7be6">gem</b> and buy it for ${GEM_PRICE} coins. Most gems wins.</div>
      <div class="pg-leg">${Object.entries(TILES).map(([k, t]) => `<div><i style="background:radial-gradient(${t.color},${t.side})${t.label.length > 3 ? ';font-size:10px' : ''}">${t.label}</i><span>${t.name}</span></div>`).join('')}</div>
      <div class="rg-row"><button class="rg-btn go">Got it (Enter)</button></div>`;
    ov.append(c); document.body.append(ov);
    const go = () => { removeEventListener('keydown', k); ov.remove(); res(); }, k = e => (e.code === 'Enter' || e.code === 'Escape') && go();
    addEventListener('keydown', k); c.querySelector('.go').onclick = go;
    if (!S.players.some(p => p.cpu == null)) setTimeout(go, 2500);
  });
}

// ---------- turn ----------
async function takeTurn(p) {
  renderHud(p); S.mapView = false; $('mapbtn').classList.remove('on');
  if (p.cpu == null) teamIdle(p.i); else teamSay(-1, `${p.name}'s turn (CPU). Watch the big screen!`);
  focus(p); banner(`${esc(p.name)}'s turn`, p.color, 1200); playOnce(p.g, 'emote-yes', 'idle', 900); await W(1100);
  let dice = 1, fixed = null;
  // use an item?
  let item = null;
  if (p.cpu != null) item = cpuItem(p);
  else if (p.items.length) item = await choose([{ label: 'Roll', value: null, cls: 'big' }, ...p.items.map(k => ({ label: `Use ${ITEMS[k].name}`, value: k, hint: ITEMS[k].desc }))], { title: `${esc(p.name)}: roll or use an item?` });
  if (item) { const r = await useItem(p, item); dice = r.dice ?? 1; fixed = r.fixed ?? null; }
  // power question
  let max = 10;
  if (fixed == null && S.cfg.powerQ) {
    const ok = p.cpu != null && S.cfg.fast ? cpuQuick(p) : await askCard(p, { title: 'Power question', reward: `Right: roll 1 to 10 and get 2 coins. Wrong: roll 1 to ${LOW_ROLL}.` });
    if (ok) addCoins(p, 2); else max = LOW_ROLL;
    if (!ok) banner(`Roll 1 to ${LOW_ROLL}`, '#7fb0ff', 900);
  }
  focus(p);
  const steps = fixed ?? await rollDice(p, dice, max);
  banner(`${steps}!`, '#fff', 800); await W(500);
  await move(p, steps);
  await land(p);
  renderHud(p);
  if (frenzy() && S.round === S.cfg.rounds && p === S.players[S.players.length - 1]) await W(300);
}

// ---------- minigames ----------
function teamsFor() {
  const ps = S.players; if (ps.length < 4) return { mode: 'Free-for-all', teams: ps.map(p => [p]) };
  const blue = ps.filter(p => p.lastTeam === 'blue'), red = ps.filter(p => p.lastTeam !== 'blue');
  if (blue.length === 2) return { mode: '2 vs 2', teams: [blue, red] };
  if (blue.length === 1) return { mode: '1 vs 3', teams: [blue, red] };
  if (red.length === 1) return { mode: '1 vs 3', teams: [red, blue] };
  return { mode: 'Free-for-all', teams: ps.map(p => [p]) };
}
function pickGame() {
  const mix = S.cfg.mix, pool = MINIGAMES.filter(g => !S.lastGames.includes(g.id));
  const review = pool.filter(g => g.review), other = pool.filter(g => !g.review);
  const wantReview = mix === 'review' || (mix === 'more' ? Math.random() < 0.5 : Math.random() < 0.2);
  const g = pick(wantReview && review.length ? review : other.length ? other : pool);
  S.lastGames = [...S.lastGames, g.id].slice(-4); return g;
}
const arena = new THREE.Group(); arena.visible = false; scene.add(arena);
async function buildArenaFloor() {
  if (arena.userData.built) return; arena.userData.built = true;
  const tex = walkTexture(S.board.walk); tex.repeat.set(16, 16);
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(42, 43, 1, 64), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
  floor.position.y = -0.5; floor.receiveShadow = true; arena.add(floor);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(42.5, 0.4, 8, 96), new THREE.MeshBasicMaterial({ color: 0xffd34d, toneMapped: false })); rim.rotation.x = Math.PI / 2; arena.add(rim);
  const pillar = await model(LF, 'Pillar_01').catch(() => null), lantern = await model(LF, 'Lantern_01').catch(() => null);
  for (let k = 0; k < 10; k++) {
    const a = k / 10 * 6.28 + 0.3;
    if (pillar) { const o = fit(pillar.clone(), 8); o.position.set(Math.cos(a) * 38, 0, Math.sin(a) * 38); arena.add(o); }
    if (lantern) { const l = fit(lantern.clone(), 1.6); l.position.set(Math.cos(a) * 38, 8, Math.sin(a) * 38); arena.add(l); }
  }
  await dressArena(arena, world, S.board, world.low);
  arena.userData.base = arena.children.length;
}
function buzzButtons(show) {
  const wrap = $('buzz'); wrap.innerHTML = ''; wrap.classList.toggle('show', show);
  if (!show) return;
  S.players.forEach(p => {
    const b = el('button', 'pg-buzz' + (p.cpu != null ? ' cpu' : ''), `<b>${esc(p.name)}</b><kbd>${p.cpu != null ? 'CPU' : KEYS[p.i][1]}</kbd><i id="say${p.i}"></i>`);
    b.style.setProperty('--pc', p.color);
    if (p.cpu == null) b.addEventListener('pointerdown', e => { e.preventDefault(); presses[p.i]++; b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 90); });
    wrap.append(b);
  });
}
/** Non-blocking question panel used by Buzzer Brawl. */
const qpanel = {
  show(qq, out = new Set()) { const b = $('qpanel'); b.innerHTML = `<div class="rg-qtext">${esc(qq.q)}</div><div class="pg-qchoices">${qq.choices.map((c, i) => `<button class="rg-choice c${i}" data-i="${i}" disabled><span class="rg-key">${i + 1}</span><span>${esc(c)}</span></button>`).join('')}</div><div class="pg-tiny">${out.size ? 'Locked out: ' + [...out].map(i => esc(S.players[i].name)).join(', ') + ' · ' : ''}Press your button to buzz in!</div>`; b.classList.add('show'); },
  reveal(qq) { $('qpanel').querySelectorAll('button').forEach((b, i) => { if (i === qq.answer) b.classList.add('right'); }); $('qpanel').querySelector('.pg-tiny').innerHTML = `Answer: <b>${esc(qq.choices[qq.answer])}</b>`; },
  hide() { $('qpanel').classList.remove('show'); },
  answer(qq, who) {
    return new Promise(resolve => {
      const p = S.players[who], bs = [...$('qpanel').querySelectorAll('button')];
      $('qpanel').querySelector('.pg-tiny').innerHTML = `<b style="color:${p.color}">${esc(p.name)}</b> buzzed! ${p.cpu != null ? 'Thinking…' : 'Pick an answer (1-4 or click).'}`;
      let done = false;
      let fin = i => { if (done) return; done = true; removeEventListener('keydown', kk); const ok = i === qq.answer; record(p, qq, ok); sfx(ok ? 'correct' : 'wrong'); bs[i]?.classList.add(ok ? 'right' : 'wrong'); if (!ok) setTimeout(() => bs[i]?.classList.remove('wrong'), 1200); setTimeout(() => resolve(ok), 900); };
      const kk = e => { const n = parseInt(e.key); if (n >= 1 && n <= bs.length) fin(n - 1); };
      if (p.cpu != null) setTimeout(() => fin(Math.random() < CPU_ACC[p.cpu] ? qq.answer : pick(bs.map((_, i) => i).filter(i => i !== qq.answer))), 1200);
      else {
        addEventListener('keydown', kk); bs.forEach((b, i) => { b.disabled = false; b.onclick = () => fin(i); });
        if (T.on) { const v = teamVote(who, qq, { kind: 'buzz', first: true, ms: 20000 }); v.then(i => i != null && fin(i)); const f0 = fin; fin = i => { v.cancel(); f0(i); }; }
      }
    });
  },
};
async function runMinigame(opts = {}) {
  const g = QS.get('mg') ? MINIGAMES.find(m => m.id === QS.get('mg')) ?? pickGame() : pickGame(), { mode, teams } = opts.pot ? { mode: `Battle · ${opts.pot} coin pot`, teams: S.players.map(p => [p]) } : teamsFor();
  // roulette
  sfx('power'); music.start('race');
  const ov = el('div', 'rg-overlay'), card = el('div', 'rg-introcard rg-pop pg-mgcard');
  card.innerHTML = `<div class="pg-tiny">MINIGAME TIME · ${mode}</div><div class="pg-roulette"></div>`;
  ov.append(card); document.body.append(ov);
  const rl = card.querySelector('.pg-roulette');
  for (let k = 0; k < 16; k++) { rl.textContent = MINIGAMES[(k * 5) % MINIGAMES.length].name; sfx('tick'); await wait(60 + k * 12); }
  rl.textContent = g.name; rl.classList.add('pop'); sfx('win');
  teamSay(-1, `MINIGAME: ${g.name}. ${String(g.how).replace(/<[^>]*>/g, '')} Use the TAP button!`);
  await wait(700);
  const teamHtml = teams.length === S.players.length ? '' : `<div class="pg-teams">${teams.map(t => `<div>${t.map(p => `<b style="color:${p.color}">${esc(p.name)}</b>`).join(' + ')}</div>`).join('<span>vs</span>')}</div>`;
  const humans = S.players.filter(p => p.cpu == null);
  card.innerHTML = `<div class="pg-tiny">${mode} · ${g.kind}</div><div class="rg-gametitle">${g.name}</div><div class="rg-tagline">${g.how}</div>${teamHtml}
    <div class="pg-keys">${humans.map(p => `<span style="--pc:${p.color}"><b>${esc(p.name)}</b> key <kbd>${KEYS[p.i][1]}</kbd></span>`).join('')}${humans.length === 1 ? '<span>or Space / tap your button</span>' : '<span>or tap your button</span>'}</div>
    <div class="rg-row"><button class="rg-btn go">Ready! (Enter)</button></div>`;
  await new Promise(r => { const go = () => { removeEventListener('keydown', k); r(); }; const k = e => (e.code === 'Enter' || (e.code === 'Space' && humans.length !== 1)) && go(); addEventListener('keydown', k); card.querySelector('.go').onclick = go; if (!humans.length) setTimeout(go, 1500 * S.speed); });
  ov.remove();
  // switch to arena
  S.B.group.visible = false; if (gemObj) gemObj.visible = false; S.players.forEach(p => p.g.visible = false); arena.visible = true; $('cards').classList.add('dim'); $('round').style.visibility = 'hidden';
  buzzButtons(true); clearPresses();
  const ctx = {
    world, fx, arena, quiz, esc, players: S.players.map(p => ({ name: p.name, color: p.color })),
    cpu: i => S.players[i].cpu, pressed, clear: clearPresses, wait: ms => wait(ms),
    figure: async i => { const f = await makeFigure(S.players[i].char, S.players[i].color); arena.add(f); return f; },
    anim: (f, clip) => play(f, clip),
    cam: (pos, look) => setCam(pos, look),
    say: (i, t) => { const s = $('say' + i); if (s) { s.textContent = t; s.classList.remove('flash'); void s.offsetWidth; s.classList.add('flash'); } },
    ui: html => { $('mgui').innerHTML = html; },
    go: async (cd = true) => { if (cd) await countdown(); else { toast('GO!', { size: 'huge', ms: 700, color: '#5dff8a' }); await wait(600); } clearPresses(); },
    showQ: (qq, out) => qpanel.show(qq, out), revealQ: qq => qpanel.reveal(qq), hideQ: () => qpanel.hide(), answerQ: (qq, who) => qpanel.answer(qq, who),
    record: (i, qq, ok) => record(S.players[i], qq, ok),
  };
  setCam(new THREE.Vector3(0, 8, 16), new THREE.Vector3(0, 1, 0), true); cam.rate = 5;
  let scores;
  try { scores = await g.run(ctx); } catch (e) { console.error(e); scores = S.players.map(() => 0); }
  music.stop(); qpanel.hide(); ctx.ui('');
  // results
  const teamScore = teams.map(t => t.reduce((a, p) => a + scores[p.i], 0) / t.length);
  const best = Math.max(...teamScore);
  const order = teams.map((t, k) => ({ t, s: teamScore[k] })).sort((a, b) => b.s - a.s);
  const prize = new Map();
  const allTie = teamScore.every(s => s === best);
  if (opts.pot) { // battle: 70% to first, 30% to second; ties split
    const pot = opts.pot, firsts = order.filter(o => o.s === best).map(o => o.t[0]);
    if (allTie) S.players.forEach(p => prize.set(p, Math.floor(pot / S.players.length)));
    else if (firsts.length > 1) firsts.forEach(p => prize.set(p, Math.floor(pot / firsts.length)));
    else { prize.set(firsts[0], Math.ceil(pot * 0.7)); const s2 = order.find(o => o.s < best).s, seconds = order.filter(o => o.s === s2).map(o => o.t[0]); seconds.forEach(p => prize.set(p, Math.floor(pot * 0.3 / seconds.length))); }
    S.players.forEach(p => prize.has(p) || prize.set(p, 0));
  }
  else if (allTie) S.players.forEach(p => prize.set(p, 3)); // full draw: small consolation, not a jackpot
  else if (teams.length === S.players.length) { // free-for-all: 10 / 5 / 2 / 0 by place, tied players share a place
    order.forEach(({ t, s }) => { const place = order.findIndex(o => o.s === s); prize.set(t[0], [10, 5, 2, 0][place]); });
  } else order.forEach(({ t, s }) => t.forEach(p => prize.set(p, s === best ? 10 : 0)));
  const winners = allTie ? [] : order.filter(o => o.s === best).flatMap(o => o.t);
  winners.forEach(p => p.stats.mgWins++);
  sfx('win');
  const res = el('div', 'rg-overlay'), rc = el('div', 'rg-introcard rg-pop pg-mgcard');
  rc.innerHTML = `<div class="pg-tiny">${g.name} · results</div><div class="rg-gametitle">${winners.length ? winners.map(p => `<span style="color:${p.color}">${esc(p.name)}</span>`).join(' & ') + (winners.length > 1 ? ' win!' : ' wins!') : 'Draw!'}</div>
    <div class="pg-results">${order.flatMap(({ t }) => t).map(p => `<div style="--pc:${p.color}"><b>${esc(p.name)}</b><span>${Math.round(scores[p.i] * 10) / 10} pts</span><em>+${prize.get(p)} coins</em></div>`).join('')}</div>
    <div class="rg-row"><button class="rg-btn go">Back to the board (Enter)</button></div>`;
  res.append(rc); document.body.append(res);
  await new Promise(r => { const go = () => { removeEventListener('keydown', k); r(); }; const k = e => (e.code === 'Enter' || e.code === 'Space') && go(); addEventListener('keydown', k); rc.querySelector('.go').onclick = go; if (!humans.length) setTimeout(go, 2500 * S.speed); });
  res.remove();
  // back to board
  while (arena.children.length > arena.userData.base) { const c = arena.children[arena.children.length - 1]; c.removeFromParent(); }
  arena.visible = false; S.B.group.visible = true; gemObj.visible = true; S.players.forEach(p => p.g.visible = true); $('cards').classList.remove('dim'); $('round').style.visibility = ''; buzzButtons(false); cam.rate = 3.5;
  overview(); music.start(S.board.music);
  for (const p of S.players) { const n = prize.get(p); if (n) { p.stats.mgCoins += n; addCoins(p, n); } }
  renderHud(null); await W(1200);
}

// ---------- end of game ----------
async function finale() {
  music.stop(); overview(); banner('The last round is over!', '#fff', 2000); await W(2200);
  const ps = S.players;
  if (S.cfg.bonus) {
    const awards = [['Brain Gem', 'most right answers', p => p.stats.correct], ['Minigame Gem', 'most minigame coins', p => p.stats.mgCoins], ['Rich Gem', 'most coins at one time', p => p.stats.maxCoins], ['Adventure Gem', 'most event tiles', p => p.stats.events]];
    for (const [name, why, f] of awards) {
      const top = Math.max(...ps.map(f)); if (top <= 0) continue;
      const got = ps.filter(p => f(p) === top);
      got.forEach(p => { p.gems++; fx.burst(p.g.position.clone().setY(2), { color: 0xff4fd8, count: 50 }); });
      sfx('win'); banner(`${name} (${why}): ${got.map(p => esc(p.name)).join(' & ')}`, '#ff7be6', 2600); renderHud(null); await W(2800);
    }
  }
  localStorage.removeItem(SAVE_KEY);
  const order = rankOrder();
  // podium
  S.B.group.visible = false; gemObj.visible = false; arena.visible = true; await buildArenaFloor();
  const heights = [3, 2, 1.2, 0.4], xs = [0, -4.2, 4.2, 8.4];
  order.forEach((p, k) => {
    const block = new THREE.Mesh(new THREE.BoxGeometry(3.6, heights[k], 3.6), new THREE.MeshStandardMaterial({ color: ['#ffd34d', '#cfd6e6', '#e09b5a', '#6c7390'][k] })); block.position.set(xs[k], heights[k] / 2, 0); block.castShadow = block.receiveShadow = true; arena.add(block);
    p.g.position.set(xs[k], heights[k], 0); p.g.rotation.y = 0; arena.add(p.g); play(p.g, k === 0 ? 'emote-yes' : k === order.length - 1 ? 'emote-no' : 'idle');
  });
  $('hud').classList.remove('show');
  const wide = innerWidth > 1000; // card sits on the right, podium on the left
  setCam(new THREE.Vector3(wide ? 9 : 1.5, 6.5, 15), new THREE.Vector3(wide ? 9 : 1.5, 3, 0), true);
  const fw = setInterval(() => fx.burst(new THREE.Vector3(rand(-8, 10), rand(6, 10), rand(-4, -1)), { color: pick([0xff4fd8, 0xffd34d, 0x5dff8a, 0x3a86ff]), count: 40, speed: 7, gravity: 4 }), 500);
  sfx('win'); music.start('adventure');
  const total = S.players.reduce((a, p) => a + p.stats.correct + p.stats.wrong, 0), right = S.players.reduce((a, p) => a + p.stats.correct, 0);
  const missed = [...S.missed.values()].sort((a, b) => b.n - a.n);
  const ov = el('div', 'pg-final');
  ov.innerHTML = `<div class="pg-finalcard rg-pop"><div class="rg-row" style="margin:0 0 8px"><button class="rg-btn go" id="again">Play again</button><a class="rg-btn ghost" href="index.html">New game</a><a class="rg-btn ghost" href="../../index.html">All games</a></div><div class="rg-gametitle" style="color:${order[0].color}">${esc(order[0].name)} wins!</div>
    <table class="pg-table"><tr><th></th><th>Player</th><th>Gems</th><th>Coins</th><th>Right</th><th>Accuracy</th><th>Minigames won</th></tr>
    ${order.map((p, k) => { const t = p.stats.correct + p.stats.wrong; return `<tr style="--pc:${p.color}"><td>${k + 1}</td><td><b>${esc(p.name)}</b></td><td>${p.gems}</td><td>${p.coins}</td><td>${p.stats.correct}/${t}</td><td>${t ? Math.round(p.stats.correct / t * 100) : 0}%</td><td>${p.stats.mgWins}</td></tr>`; }).join('')}</table>
    <div class="pg-tiny">Level: ${levelName()} · Class total: ${right}/${total} right (${total ? Math.round(right / total * 100) : 0}%)</div>
    ${missed.length ? `<h3>Review these (${missed.length} missed)</h3><ol class="pg-missed">${missed.map(m => `<li>${esc(m.q)} <b>${esc(m.a)}</b>${m.n > 1 ? ` <em>missed ${m.n}×</em>` : ''}</li>`).join('')}</ol>` : '<h3>No missed questions. Amazing!</h3>'}</div>`;
  document.body.append(ov);
  ov.querySelector('#again').onclick = () => { clearInterval(fw); location.reload(); };
}

// ---------- save / resume ----------
function save() {
  const data = { cfg: S.cfg, board: S.board.id, round: S.round, turn: S.turn, gemNode: S.gemNode, missed: [...S.missed.values()], lastGames: S.lastGames, order: S.order, bank: S.bank, traps: S.traps, gemAge: S.gemAge,
    players: S.players.map(p => ({ name: p.name, char: p.char, color: p.color, cpu: p.cpu, coins: p.coins, gems: p.gems, items: p.items, node: p.node, stats: p.stats, lastTeam: p.lastTeam })) };
  localStorage.setItem(SAVE_KEY, JSON.stringify(data));
}

// ---------- main loop ----------
async function startGame(cfg, saved) {
  S.cfg = cfg; S.speed = cfg.fast ? 0.55 : 1;
  setLevel(cfg.level, false); // games saved before levels existed continue on Medium
  GEM_PRICE = byLevel(15, 20, 25); LOW_ROLL = byLevel(8, 6, 4);
  S.board = BOARDS.find(b => b.id === (saved?.board ?? cfg.board)) ?? BOARDS[0];
  $('loading').classList.add('show'); $('loading').textContent = `Building ${S.board.name}…`;
  stage.visible = false;
  quiz = createQuiz(null);
  S.B = await buildBoard(world, S.board, world.low);
  await makeGem();
  const src = saved?.players ?? cfg.players.map(p => ({ ...p, coins: byLevel(15, 10, 10), gems: 0, items: [], node: 0, stats: { correct: 0, wrong: 0, mgWins: 0, mgCoins: 0, maxCoins: byLevel(15, 10, 10), events: 0, gemsBought: 0 }, lastTeam: 'blue' }));
  S.players = await Promise.all(src.map(async (p, i) => { const g = await makeFigure(p.char, p.color, 2.1); scene.add(g); return { ...p, i, g }; }));
  S.players.forEach(p => arrange(p.node));
  S.order = saved?.order ?? S.players.map(p => p.i); S.bank = saved?.bank ?? 0; S.gemAge = saved?.gemAge ?? 0;
  await placeHelpers();
  if (saved) { S.round = saved.round; S.turn = saved.turn; S.lastGames = saved.lastGames ?? []; saved.missed?.forEach(m => S.missed.set(m.q, m)); placeGem(saved.gemNode); for (const [n, o] of Object.entries(saved.traps ?? {})) setTrap(+n, o); }
  else placeGem(newGemSpot());
  await buildArenaFloor();
  window.DBG = { S, world, camera, MINIGAMES, runMinigame, takeTurn, quiz, placeGem, newGemSpot, gemOffer, askCard, renderHud, parseMaterial, get GEM_PRICE() { return GEM_PRICE; }, get LOW_ROLL() { return LOW_ROLL; }, battle, thief, bankPass, bankLand, hiddenBlock, setTrap, land, decideOrder, rollDice, coinPop, move };
  $('loading').classList.remove('show'); $('hud').classList.add('show');
  renderHud(null); music.start(S.board.music);
  // opening fly-over
  overview(); setCam(cam.pos.clone().multiplyScalar(1.4), S.B.centre, true); overview();
  if (!saved) {
    banner(S.board.name, '#fff', 2200); await W(2400);
    focusPos(S.B.nodes[S.gemNode].pos, 18); banner(`Reach the gem. A gem costs ${GEM_PRICE} coins.`, '#ff7be6', 2400); await W(2600);
    await showLegend();
    if (!QS.get('mg')) await decideOrder();
  } else { banner(`Welcome back! Round ${S.round}`, '#fff', 1800); await W(1800); }
  while (S.round <= S.cfg.rounds) {
    if (S.turn === 0) {
      if (S.cfg.rounds >= 5 && S.round === S.cfg.rounds - frenzyLen() + 1) {
        overview(); sfx('boom'); shake(0.5); banner(`FINAL FRENZY! Last ${frenzyLen()} rounds: blue and red tiles count double!`, '#ff8c42', 3200); await W(3000);
        const last = rankOrder().at(-1); banner(`${esc(last.name)} is in last place: +10 coins!`, last.color, 2400); addCoins(last, 10, true); await W(2400);
      }
      banner(`Round ${S.round}`, '#fff', 1300); await W(1200);
    }
    if (QS.get('mg')) { await runMinigame(); continue; } // test mode: minigames only
    while (S.turn < S.players.length) { await takeTurn(S.players[S.order[S.turn]]); S.turn++; save(); }
    await runMinigame();
    S.gemAge++;
    if (getLevel() === 'hard' && S.gemAge >= GEM_ROUNDS && S.round < S.cfg.rounds) {
      overview(); banner('Nobody bought the gem, so it moves!', '#ffb3f0', 2200); await W(1500);
      await placeGem(newGemSpot(), true); sfx('power'); S.gemAge = 0; focusPos(S.B.nodes[S.gemNode].pos, 18); await W(1500);
    }
    S.turn = 0; S.round++; save();
  }
  await finale();
}

// ---------- setup screen ----------
const stage = new THREE.Group(); scene.add(stage);
const stageFigs = [];
async function setStageChar(i, char, color, on) {
  if (stageFigs[i]) stageFigs[i].removeFromParent();
  if (!on) { stageFigs[i] = null; return; }
  const g = await makeFigure(char, color, 2.2); g.position.set(-5 + i * 3.2, 0, 0); g.rotation.y = 0.2; stage.add(g); stageFigs[i] = g; playOnce(g, 'emote-yes', 'idle', 1200);
}
async function setupScreen() {
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(11, 12, 1, 48), new THREE.MeshStandardMaterial({ color: 0x3a4470, roughness: 0.7 })); floor.position.y = -0.5; floor.receiveShadow = true; stage.add(floor);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(11.5, 0.3, 8, 64), new THREE.MeshBasicMaterial({ color: 0xffd34d, toneMapped: false })); rim.rotation.x = Math.PI / 2; stage.add(rim);
  try { for (let k = 0; k < 5; k++) { const gm = recolor(fit(await model(LF, 'Gem_01'), 1.2, 'max'), [0xff4fd8, 0x5dff8a, 0x3a86ff, 0xffd34d, 0xc77dff][k]); gm.position.set(-8 + k * 4, 5.5 + (k % 2), -5); stage.add(gm); world.onUpdate((dt, t) => { gm.rotation.y += dt; gm.position.y = 5.5 + Math.sin(t * 2 + k) * 0.4; }); } } catch {}
  const isNarrow = () => innerWidth < 900;
  // narrow: look below the stage, so the figures stand in the strip above the setup panel
  const placeCam = () => isNarrow() ? setCam(new THREE.Vector3(-0.2, 5, 28), new THREE.Vector3(-0.2, -9.5, 0), true) : setCam(new THREE.Vector3(6, 5, 17), new THREE.Vector3(5.5, 2, 0), true);
  placeCam(); addEventListener('resize', placeCam);
  music.stop();

  const prev = JSON.parse(localStorage.getItem(SETUP_KEY) || 'null');
  const cfg = prev ?? { board: 'meadow', rounds: 10, powerQ: true, timer: 0, bonus: true, mix: 'mixed', fast: false,
    players: [0, 1, 2, 3].map(i => ({ name: i ? CHARS[i * 3][1] : 'Player 1', char: CHARS[i * 3][0], color: COLORS[i], type: i ? 'cpu1' : 'human' })) };
  // A level is a preset for the CPUs and the timer; both can still be changed by hand afterwards.
  const applyLevel = l => { cfg.level = l; cfg.timer = l === 'hard' ? 40 : 0; cfg.players.forEach(p => { if (p.type.startsWith('cpu')) p.type = { easy: 'cpu0', medium: 'cpu1', hard: 'cpu2' }[l]; }); };
  cfg.level ??= 'medium';
  if (cfg.level !== getLevel()) applyLevel(getLevel());
  const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
  const box = $('setup'); box.classList.add('show');
  let classTeams = false, tab = 'players';
  const TABS = [['players', 'Players'], ['board', 'Board'], ['rules', 'Rules'], ['questions', 'Questions'], ['teams', 'Class teams']];
  const sets = () => JSON.parse(localStorage.getItem('rg.sets') || '{}');
  const render = () => {
    const st = sets(), active = localStorage.getItem('rg.active'), cur = loadSet();
    box.innerHTML = `<div class="pg-setup">
      <div class="pg-head"><div><div class="pg-logo">Gem <span>Party</span></div><div class="pg-sub">The review board game. Roll, answer, play minigames, grab the most gems.</div></div>
        <a class="rg-btn ghost sm" href="../../index.html">← All games</a></div>
      ${saved ? `<div class="pg-resume">Saved game: <b>${esc(BOARDS.find(b => b.id === saved.board)?.name ?? '')}</b>, round ${saved.round} of ${saved.cfg.rounds}. <button class="rg-btn sm" id="resume">Continue</button> <button class="rg-btn ghost sm" id="discard">Discard</button></div>` : ''}
      <div class="rg-levels" role="group" aria-label="Level">${LEVELS.map(([id, name]) => `<button type="button" data-l="${id}" class="${id === cfg.level ? 'on' : ''}" aria-pressed="${id === cfg.level}">${name}</button>`).join('')}<p aria-live="polite">${LEVEL_NOTES[cfg.level]}</p></div>
      <div class="pg-tabs" role="tablist">${TABS.map(([id, name]) => `<button type="button" role="tab" data-t="${id}" aria-controls="pane-${id}">${name}</button>`).join('')}</div>
      <div class="pg-panes">
      <section role="tabpanel" id="pane-players"><p class="pg-tiny">2 to 4 players. Each person or team gets one key for minigames.</p>
      <div class="pg-players">${cfg.players.map((p, i) => `<div class="pg-prow ${p.type === 'off' ? 'off' : ''}" style="--pc:${COLORS[i]}">
        <span class="pg-dot"></span>
        <input value="${esc(p.name)}" data-i="${i}" class="pname" maxlength="16" aria-label="Player ${i + 1} name">
        <select data-i="${i}" class="ptype" aria-label="Player ${i + 1} type"><option value="human">Person</option><option value="cpu0">CPU Easy</option><option value="cpu1">CPU Normal</option><option value="cpu2">CPU Hard</option>${i >= 2 ? '<option value="off">Off</option>' : ''}</select>
        <button class="pg-arrow" data-i="${i}" data-d="-1" aria-label="Previous character">‹</button><span class="pg-char">${CHARS.find(c => c[0] === p.char)?.[1] ?? ''}</span><button class="pg-arrow" data-i="${i}" data-d="1" aria-label="Next character">›</button>
        <kbd title="Minigame key">${KEYS[i][1]}</kbd></div>`).join('')}</div></section>
      <section role="tabpanel" id="pane-board">
      <div class="pg-boards">${BOARDS.map(b => `<button class="pg-board ${b.id === cfg.board ? 'on' : ''}" data-b="${b.id}" style="background-image:linear-gradient(180deg,rgba(10,14,30,.35),rgba(10,14,30,.88)),url(lihfolk/skies/${b.sky}/Ft.jpg)"><b>${b.name}</b><small>${b.tag}</small><span>${b.blurb}</span></button>`).join('')}</div></section>
      <section role="tabpanel" id="pane-rules">
      <div class="pg-rules">
        <label>Rounds <select id="rounds">${[5, 10, 15, 20, 25].map(n => `<option ${n === cfg.rounds ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Power question each turn <select id="powerQ"><option value="1">On</option><option value="0" ${cfg.powerQ ? '' : 'selected'}>Off</option></select></label>
        <label>Answer timer <select id="timer">${[[0, 'Off'], [20, '20 s'], [40, '40 s']].map(([v, t]) => `<option value="${v}" ${v === cfg.timer ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Minigames <select id="mix">${[['mixed', 'Mixed'], ['more', 'More review'], ['review', 'Review only']].map(([v, t]) => `<option value="${v}" ${v === cfg.mix ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Bonus gems at the end <select id="bonus"><option value="1">On</option><option value="0" ${cfg.bonus ? '' : 'selected'}>Off</option></select></label>
        <label>CPU speed <select id="fast"><option value="0">Normal</option><option value="1" ${cfg.fast ? 'selected' : ''}>Fast</option></select></label>
      </div></section>
      <section role="tabpanel" id="pane-questions"><p class="pg-tiny">Using: <b>${esc(cur.name)}</b> (${cur.questions.length})</p>
      <div class="pg-q">
        <select id="qset"><option value="">${esc(sample.name)} (${sample.questions.length})</option>${Object.entries(st).map(([k, s]) => `<option value="${k}" ${k === active ? 'selected' : ''}>${esc(s.name)} (${s.questions.length})</option>`).join('')}</select>
        <label class="rg-btn sm">Upload material<input type="file" id="upload" accept=".txt,.csv,.tsv,.json,.md,text/plain" hidden></label>
        <button class="rg-btn ghost sm" id="pastebtn">Paste questions</button>
        <a class="rg-btn ghost sm" href="../../editor.html">Full editor</a>
        <div class="pg-tiny">Upload a .txt, .csv, .tsv (Quizlet export or Google Sheets download) or a question-set .json. One per line: <code>question | right answer | wrong | wrong</code>, or <code>term | meaning</code> for vocab.</div>
        <div id="pastebox" hidden><textarea id="pastetext" placeholder="What is 7 × 8? | 56 | 54 | 48 | 64&#10;photosynthesis | how plants make food from sunlight&#10;…"></textarea><input id="pastename" placeholder="Set name" value="My review set"><button class="rg-btn sm" id="pastesave">Save and use</button></div>
        <div id="qmsg" class="pg-tiny"></div>
      </div></section>
      <section role="tabpanel" id="pane-teams"><p class="pg-tiny">Every student plays on their own device, as part of a Person team.</p>
      <div class="pg-q"><label>Class teams <select id="classteams"><option value="0">Off (one screen)</option><option value="1" ${classTeams ? 'selected' : ''}>On (join with a code)</option></select></label><div id="teambox"></div></div></section></div>
      <div class="pg-go"><button class="rg-btn go" id="start">Start the party!</button></div></div>`;
    // wire up
    const showTab = id => { tab = id; for (const [t] of TABS) { $('pane-' + t).hidden = t !== id; const b = box.querySelector(`[data-t="${t}"]`); b.classList.toggle('on', t === id); b.setAttribute('aria-selected', t === id); } };
    box.querySelectorAll('.pg-tabs button').forEach(b => b.onclick = () => { sfx('click'); showTab(b.dataset.t); });
    showTab(tab);
    box.querySelectorAll('.rg-levels button').forEach(b => b.onclick = () => { applyLevel(setLevel(b.dataset.l)); sfx('click'); render(); box.querySelector('.rg-levels .on').focus(); });
    box.querySelectorAll('.pname').forEach(inp => inp.oninput = () => { cfg.players[inp.dataset.i].name = inp.value; });
    box.querySelectorAll('.ptype').forEach(s => { s.value = cfg.players[s.dataset.i].type; s.onchange = () => { const i = +s.dataset.i; cfg.players[i].type = s.value; setStageChar(i, cfg.players[i].char, COLORS[i], s.value !== 'off'); render(); }; });
    box.querySelectorAll('.pg-arrow').forEach(b => b.onclick = () => {
      const i = +b.dataset.i, p = cfg.players[i], k = CHARS.findIndex(c => c[0] === p.char), nk = (k + +b.dataset.d + CHARS.length) % CHARS.length;
      const oldDefault = CHARS[k]?.[1]; p.char = CHARS[nk][0]; if (p.type !== 'human' && p.name === oldDefault) p.name = CHARS[nk][1];
      setStageChar(i, p.char, COLORS[i], p.type !== 'off'); render(); sfx('click');
    });
    box.querySelectorAll('.pg-board').forEach(b => b.onclick = () => { cfg.board = b.dataset.b; sfx('click'); render(); });
    for (const id of ['rounds', 'timer']) $(id).onchange = e => cfg[id] = +e.target.value;
    for (const id of ['powerQ', 'bonus', 'fast']) $(id).onchange = e => cfg[id] = e.target.value === '1';
    $('mix').onchange = e => cfg.mix = e.target.value;
    $('qset').onchange = e => { e.target.value ? localStorage.setItem('rg.active', e.target.value) : localStorage.removeItem('rg.active'); render(); };
    $('upload').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const s = parseMaterial(await f.text(), f.name); storeSet(s); render(); $('qmsg').textContent = `Loaded ${s.questions.length} questions from ${f.name}.`; } catch (err) { $('qmsg').textContent = err.message; $('qmsg').classList.add('err'); } };
    $('pastebtn').onclick = () => { $('pastebox').hidden = !$('pastebox').hidden; };
    $('pastesave').onclick = () => { try { const s = parseMaterial($('pastetext').value, $('pastename').value || 'My review set'); storeSet(s); render(); $('qmsg').textContent = `Saved ${s.questions.length} questions.`; } catch (err) { $('qmsg').textContent = err.message; $('qmsg').classList.add('err'); } };
    $('classteams').onchange = e => { classTeams = e.target.value === '1'; render(); };
    if (classTeams) {
      const on = cfg.players.filter(p => p.type !== 'off'), teams = on.map((p, i) => ({ i, name: (p.name || 'Team').trim(), color: COLORS[cfg.players.indexOf(p)], human: p.type === 'human' })).filter(t => t.human).map(({ human, ...t }) => t);
      if (!teams.length) $('teambox').innerHTML = '<div class="pg-tiny err">Set at least one player to Person: each Person is a team.</div>';
      else hostTeams(teams).then(() => teamsPanel($('teambox'), teams)).catch(e => { $('teambox').innerHTML = `<div class="pg-tiny err">Could not open a room: ${esc(e.message)}</div>`; });
    }
    $('resume')?.addEventListener('click', () => go(saved.cfg, saved));
    $('discard')?.addEventListener('click', () => { if (confirm('Throw away the saved game? This cannot be undone.')) { localStorage.removeItem(SAVE_KEY); location.reload(); } });
    $('start').onclick = () => {
      const on = cfg.players.filter(p => p.type !== 'off');
      if (on.length < 2) { alert('Turn on at least 2 players.'); return; }
      localStorage.setItem(SETUP_KEY, JSON.stringify(cfg));
      go({ ...cfg, players: on.map(p => ({ name: (p.name || 'Player').trim(), char: p.char, color: p.color ?? COLORS[cfg.players.indexOf(p)], cpu: p.type === 'human' ? null : +p.type.slice(3) })) });
    };
  };
  cfg.players.forEach((p, i) => { p.color = COLORS[i]; setStageChar(i, p.char, COLORS[i], p.type !== 'off'); });
  render();
  async function go(c, s) {
    unlockAudio(); sfx('click'); box.classList.remove('show'); removeEventListener('resize', placeCam);
    if (classTeams) await startTeams(team => { presses[team]++; }).catch(() => {});
    startGame(c, s);
  }
}

// ---------- upload: turn notes into a question set ----------
function splitCsv(line, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === sep && !q) { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); return out.map(s => s.trim()).filter(Boolean);
}
export function parseMaterial(text, name) {
  name = String(name).replace(/\.(txt|csv|tsv|json|md)$/i, '');
  if (/^\s*[[{]/.test(text)) {
    const j = JSON.parse(text), qs = Array.isArray(j) ? j : j.questions;
    if (!Array.isArray(qs)) throw new Error('That JSON file has no questions list.');
    const good = qs.filter(q => q && q.q && Array.isArray(q.choices) && q.choices.length >= 2 && Number.isInteger(q.answer) && q.answer < q.choices.length);
    if (!good.length) throw new Error('No usable questions in that file.');
    return { name: j.name || name, questions: good.map(q => ({ q: String(q.q), choices: q.choices.slice(0, 4).map(String), answer: Math.min(q.answer, 3), ...([1, 2, 3].includes(q.level) && { level: q.level }) })) };
  }
  const lines = text.split(/\r?\n/).map(l => l.replace(/^\s*[-*•\d.)]+\s+/, '').trim()).filter(Boolean);
  // notes like "noun - a person, place, or thing" are term + meaning even when the meaning has commas
  const termDef = /^[^,|\t]{1,50}?(\s[-–—]|\s?:)\s/, isNotes = lines.filter(l => termDef.test(l)).length >= lines.length * 0.6;
  const sep = lines.some(l => l.includes('|')) ? '|' : lines.some(l => l.includes('\t')) ? '\t' : isNotes ? null : lines.some(l => l.includes(',')) ? ',' : null;
  let rows = lines.map(l => sep ? splitCsv(l, sep) : (m => m ? [l.slice(0, m.index + m[0].length).replace(/\s*[-–—:]\s$/, '').trim(), l.slice(m.index + m[0].length).trim()] : [])(l.match(termDef))).filter(r => r.length >= 2 && r[1]);
  if (rows.length && /^(question|term|word|q)$/i.test(rows[0][0])) rows = rows.slice(1);
  const meanings = rows.filter(r => r.length === 2).map(r => r[1]);
  const questions = rows.map(r => {
    if (r.length > 2) return { q: r[0], choices: r.slice(1, 5), answer: 0 };
    const others = meanings.filter(m => m !== r[1]).sort(() => Math.random() - 0.5).slice(0, 3);
    if (!others.length) return null;
    return { q: `What does "${r[0]}" mean?`, choices: [r[1], ...others], answer: 0 };
  }).filter(Boolean);
  if (!questions.length) throw new Error('Could not find questions. Use one per line: question | right answer | wrong answer, or term | meaning.');
  return { name, questions };
}
function storeSet(s) {
  const sets = JSON.parse(localStorage.getItem('rg.sets') || '{}'), k = 'set' + Date.now();
  sets[k] = s; localStorage.setItem('rg.sets', JSON.stringify(sets)); localStorage.setItem('rg.active', k);
}

// ---------- top buttons ----------
function topBar() {
  const snd = () => isMuted() ? 'Sound off' : 'Sound on';
  $('sndbtn').textContent = snd(); $('sndbtn').onclick = () => { setMuted(!isMuted()); $('sndbtn').textContent = snd(); };
  const mus = () => { $('musbtn').textContent = `Music: ${genreName()}`; };
  mus(); $('musbtn').onclick = () => { unlockAudio(); const i = GENRES.findIndex(([id]) => id === getGenre()); setGenre(GENRES[(i + 1) % GENRES.length][0]); mus(); };
  $('fsbtn').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  $('mapbtn').onclick = () => S.B && toggleMap();
  $('tilesbtn').onclick = () => showLegend();
  $('menubtn').onclick = () => {
    if (!S.B) return;
    const ov = el('div', 'rg-overlay'), c = el('div', 'rg-introcard rg-pop');
    c.innerHTML = `<div class="rg-gametitle">Paused</div><div class="rg-tagline">The game saves after every turn. You can close the tab and continue later.</div>
      <div class="rg-row"><button class="rg-btn go" id="mres">Resume</button><button class="rg-btn ghost" id="mend">End game now</button><a class="rg-btn ghost" href="index.html">Save and quit</a></div>`;
    ov.append(c); document.body.append(ov);
    c.querySelector('#mres').onclick = () => ov.remove();
    c.querySelector('#mend').onclick = () => { if (confirm('End the game now and show the results?')) { ov.remove(); S.cfg.rounds = Math.min(S.cfg.rounds, S.round); S.round = S.cfg.rounds; } };
  };
}

document.querySelector('.rg-loading')?.remove();
if (isController) controller({ colors: COLORS }); // a student device in Class teams: no board, just the team buttons
else {
world.start();
topBar();
if (QS.has('auto') && localStorage.getItem(SETUP_KEY)) { const c = JSON.parse(localStorage.getItem(SETUP_KEY)); startGame({ ...c, level: getLevel(), players: c.players.filter(p => p.type !== 'off').map((p, i) => ({ name: p.name, char: p.char, color: COLORS[i], cpu: p.type === 'human' ? null : +p.type.slice(3) })) }); }
else setupScreen();
}
