// Multiplayer rooms: one device hosts and gets a 5-letter code; other devices join with the code and play the same game together.
// Data lives at rg/<CODE>/ (see net.js):  meta {game, host, status: lobby|playing, set, max, created}
//   players/<pid> {name, joined, team?, ride?, live, liveN, done, final, finalLabel, correct, wrong}
//   x/...  free space for a game's own sync (kart positions, Gem Party team prompts).
import { connect, makeCode, makeId } from './net.js';

export const GAME = location.pathname.match(/\/games\/([^/]+)\//)?.[1] ?? null;
const QS = new URLSearchParams(location.search);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 14);
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 5);

// Which HUD pill each game mirrors to the class scoreboard while playing (number in it = rank).
const LIVE_PILL = { defense: 'kills', fishing: 'fish', marble: 'gems', pirate: 'sunk', runner: 'score', sky: 'score', space: 'score', stack: 's', summit: 'alt', kart: 'lap' };
// Max players per room: kart has 6 grid spots; the rest only share a scoreboard.
const MAX = { kart: 6 };

let pid = sessionStorage.getItem('rg-pid'); if (!pid) { pid = makeId(); sessionStorage.setItem('rg-pid', pid); } // same tab keeps its seat on reload

export const room = {
  active: false, code: null, pid, host: false, name: '', net: null, meta: null, players: {}, started: false,
  get base() { return `rg/${this.code}`; },
  x(sub) { return `${this.base}/x/${sub}`; },
  /** Players sorted by join time (stable slots), each with .pid. */
  list() { return Object.entries(this.players).map(([id, p]) => ({ ...p, pid: id })).sort((a, b) => (a.joined - b.joined) || (a.pid < b.pid ? -1 : 1)); },
  me() { return this.players[pid] ?? null; },
};
const playerCbs = new Set(), metaCbs = new Set();
export const onPlayers = cb => { playerCbs.add(cb); if (room.active) cb(room.list()); return () => playerCbs.delete(cb); };
export const onMeta = cb => { metaCbs.add(cb); if (room.meta) cb(room.meta); return () => metaCbs.delete(cb); };

async function attach(code) {
  room.code = code; room.active = true;
  room.net.onDisconnectRemove(`${room.base}/players/${pid}`);
  room.net.onValue(`${room.base}/players`, ps => { room.players = ps || {}; const l = room.list(); playerCbs.forEach(cb => cb(l)); });
  room.net.onValue(`${room.base}/meta`, m => { if (!m) return; room.meta = m; metaCbs.forEach(cb => cb(m)); });
}

/** Host a room for this game. extra goes into meta (Gem Party: { mode: 'teams', teams: 4 }). Returns the code. */
export async function hostRoom({ name = 'Host', set = null, extra = {}, play = true } = {}) {
  room.net = await connect();
  let code;
  for (let k = 0; k < 6; k++) { code = makeCode(); if (!(await room.net.get(`rg/${code}/meta`))) break; }
  room.host = true; room.name = cleanName(name) || 'Host';
  await room.net.set(`rg/${code}/meta`, { game: GAME, host: pid, status: 'lobby', created: Date.now(), max: MAX[GAME] ?? 60, ...(set ? { set } : {}), ...extra });
  await attach(code);
  if (play) await room.net.set(`${room.base}/players/${pid}`, { name: room.name, joined: Date.now() });
  return code;
}

/** Join a room. Throws Error with a kid-readable message. Sends you to the right game page if the code is for another game. */
export async function joinRoom(code, name, fields = {}) {
  code = cleanCode(code); name = cleanName(name);
  if (code.length !== 5) throw new Error('Codes have 5 letters and numbers.');
  if (!name) throw new Error('Type your name first.');
  localStorage.setItem('rg-name', name);
  room.net = await connect();
  const meta = await room.net.get(`rg/${code}/meta`);
  if (!meta) throw new Error(`No room called ${code}. Check the code.`);
  if (meta.game !== GAME) { location.href = gameUrl(meta.game, code); return new Promise(() => {}); }
  const ps = (await room.net.get(`rg/${code}/players`)) || {};
  if (!ps[pid] && Object.keys(ps).length >= (meta.max ?? 60)) throw new Error('That room is full. Ask for a new code.');
  if (meta.status !== 'lobby' && !ps[pid]) throw new Error('That game already started. Wait for the next one.');
  room.name = name;
  await attach(code);
  await room.net.set(`${room.base}/players/${pid}`, { ...(ps[pid] || {}), name, joined: ps[pid]?.joined ?? Date.now(), ...fields });
  return meta;
}

/** URL of a game page (works from the hub and from inside a game), carrying the code and demo mode. */
export function gameUrl(game, code) {
  const root = location.pathname.includes('/games/') ? '../../' : './';
  const net = QS.get('net') ? `&net=${QS.get('net')}` : '';
  return `${root}games/${game}/index.html?room=${code}${net}`;
}

/** Host only: everyone's intro closes and the game starts. */
// extra (the level) goes first: the ?net=local demo writes keys one at a time, and status is what starts the game.
export async function startRoom(extra = {}) { if (room.active && room.host) await room.net.update(`${room.base}/meta`, { ...extra, status: 'playing', start: Date.now() }); }

// Throttled writes to my player node (scores change every frame in some games).
let pend = null, timer = 0;
export function report(fields) {
  if (!room.active) return;
  pend = { ...pend, ...fields };
  if (timer) return;
  timer = setTimeout(() => { timer = 0; const f = pend; pend = null; room.net.update(`${room.base}/players/${pid}`, f).catch(() => {}); }, 400);
}

/** Called by hud(): mirror this game's main pill to the scoreboard. */
export function mirrorHud(id, html) {
  if (!room.active || !room.started || LIVE_PILL[GAME] !== id) return;
  const text = String(html).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const n = parseFloat(text.replace(/,/g, '').match(/-?\d+(\.\d+)?/)?.[0] ?? '0');
  if (text !== room._live) { room._live = text; report({ live: text.slice(0, 40), liveN: n }); }
}

// ---------- UI ----------
const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const rankKey = p => p.done ? 1e12 + (p.final ?? 0) : (p.liveN ?? 0) * 1000 + (p.correct ?? 0);
export const ranked = () => room.list().sort((a, b) => rankKey(b) - rankKey(a));

/**
 * "Play together" box for a start screen. opts.onGo() runs when the host starts (for everyone, host included).
 * Returns { el, isJoiner() } . The host presses the start screen's own Start button (call startRoom then).
 */
export function lobbyBox({ onGo, onState = () => {} }) {
  const box = document.createElement('div'); box.className = 'rg-lobby';
  const saved = localStorage.getItem('rg-name') || '';
  const want = cleanCode(QS.get('room'));
  const view = state => { onState(state); box.dataset.state = state; };
  function idle(err = '') {
    view('idle');
    box.innerHTML = `<h3>Play together</h3>
      <div class="rg-lrow"><button type="button" class="rg-btn small host">Host a room</button><span class="rg-or">or join:</span>
      <input class="code" maxlength="5" placeholder="CODE" value="${esc(want)}" autocomplete="off" spellcheck="false" aria-label="Room code">
      <input class="name" maxlength="14" placeholder="Your name" value="${esc(saved)}" autocomplete="off" aria-label="Your name">
      <button type="button" class="rg-btn small join">Join</button></div>
      <div class="rg-lerr">${esc(err)}</div>`;
    const code = box.querySelector('.code'), name = box.querySelector('.name');
    code.oninput = () => { code.value = cleanCode(code.value); };
    box.querySelector('.host').onclick = async () => {
      const n = cleanName(name.value) || 'Host';
      try { await hostRoom({ name: n, set: activeSet?.() }); localStorage.setItem('rg-name', n); lobby(); } catch (e) { idle(netErr(e)); }
    };
    const join = async () => {
      try { box.querySelector('.join').disabled = true; await joinRoom(code.value, name.value); lobby(); } catch (e) { idle(netErr(e)); }
    };
    box.querySelector('.join').onclick = join;
    [code, name].forEach(i => i.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') join(); }));
    if (want && saved && !err) join(); // came from the hub's Join box
    else if (want) setTimeout(() => name.focus(), 50);
  }
  function lobby() {
    view(room.host ? 'host' : 'joined');
    box.innerHTML = `<h3>Play together</h3>
      <div class="rg-lcode">${room.host ? 'Join code' : 'Room'} <b>${room.code}</b></div>
      <div class="rg-lhint">${room.host ? 'Others: open Review Games, type this code in <b>Join</b>. Press Start when everyone is in.' : 'You are in! Waiting for the host to press Start…'}</div>
      <div class="rg-lplayers"></div>`;
    const list = box.querySelector('.rg-lplayers');
    onPlayers(ps => { list.innerHTML = ps.map(p => `<span class="${p.pid === pid ? 'me' : ''}">${esc(p.name)}</span>`).join('') || '<em>No one yet</em>'; });
    let went = false;
    onMeta(m => { if (m.status === 'playing' && !went) { went = true; room.started = true; onGo(); } });
  }
  idle();
  return { el: box };
}
const netErr = e => /permission|denied/i.test(e?.message) ? 'The room server said no (rules not set up yet?). Try again later.' : /load/i.test(e?.message) ? 'Could not reach the room server. Is the internet blocked?' : e?.message || 'Something went wrong.';

// quiz.js registers the active question set so the host can share it and joiners can use it.
let activeSet = null;
export function shareSet(getter) { activeSet = getter; }

/** Small live class scoreboard (top right) once the game starts. */
export function scoreboard() {
  if (!room.active || document.querySelector('.rg-board')) return;
  const b = document.createElement('div'); b.className = 'rg-board'; document.body.append(b);
  const pill = document.querySelector(`.rg-pill[data-id="${LIVE_PILL[GAME]}"]`); // games set their HUD before the room starts
  room.started = true; if (pill) mirrorHud(LIVE_PILL[GAME], pill.innerHTML);
  const draw = () => {
    const ps = ranked(), mine = ps.findIndex(p => p.pid === pid), top = ps.slice(0, 5);
    if (mine >= 5) top.push(ps[mine]);
    b.innerHTML = `<div class="rg-bhead">Room ${room.code} · ${ps.length} playing</div>` + top.map(p => {
      const i = ps.indexOf(p);
      return `<div class="rg-brow${p.pid === pid ? ' me' : ''}"><i>${i + 1}</i><b>${esc(p.name)}</b><span>${p.done ? esc(p.finalLabel ?? 'Done') : esc(p.live ?? `${p.correct ?? 0} right`)}</span></div>`;
    }).join('');
  };
  onPlayers(draw);
}

/** Class results list for the results card. Fills itself in live as others finish. */
export function podium(container) {
  if (!room.active) return;
  const d = document.createElement('div'); d.className = 'rg-podium'; container.append(d);
  onPlayers(() => {
    const ps = ranked();
    d.innerHTML = `<h3>Class results · room ${room.code}</h3>` + ps.map((p, i) => `<div class="rg-prow${p.pid === pid ? ' me' : ''}${p.done ? '' : ' wait'}"><i>${p.done ? ord(i + 1) : '…'}</i><b>${esc(p.name)}</b><span>${p.done ? esc(p.finalLabel ?? '') : 'still playing'}</span></div>`).join('');
  });
}
