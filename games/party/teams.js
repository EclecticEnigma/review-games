// Gem Party "Class teams": the projector runs the board; every student device is a controller for one team.
// Host (projector) writes the current prompt to x/now; devices answer into x/ans/<id>/<pid> and tap into x/press/<pid>.
//   now = { id, kind: 'q' | 'pick' | 'buzz' | 'result' | 'idle', team, q, choices[], title, ok, text }
import { room, hostRoom, joinRoom, startRoom, onPlayers, onMeta } from '../../shared/room.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const QS = new URLSearchParams(location.search);
export const isController = QS.has('room');

// ---------- host side ----------
export const T = {
  on: false,
  /** Members of a team (online now). */
  members: team => room.list().filter(p => p.team === team),
  counts() { const c = {}; for (const p of room.list()) if (p.team != null) c[p.team] = (c[p.team] ?? 0) + 1; return c; },
};
let seq = 0, onPress = () => {};

/** Setup screen: create the room (once). teams = [{ i, name, color }] for the human players. */
export async function hostTeams(teams) {
  if (!room.active) await hostRoom({ play: false, extra: { mode: 'teams' } });
  await room.net.update(`${room.base}/meta`, { teams });
  return room.code;
}
/** Game start: turn on the bridge. pressFn(team) is called for every tap from a team's devices. */
export async function startTeams(pressFn) {
  T.on = true; onPress = pressFn;
  // anyone on a team that no longer exists moves to the smallest team
  const teams = room.meta?.teams ?? [];
  for (const p of room.list()) if (!teams.some(t => t.i === p.team) && teams.length) {
    const c = T.counts(), t = teams.map(t => [t.i, c[t.i] ?? 0]).sort((a, b) => a[1] - b[1])[0][0];
    await room.net.update(`${room.base}/players/${p.pid}`, { team: t }); room.players[p.pid].team = t;
  }
  await room.net.set(room.x('now'), { id: 0, kind: 'idle' });
  await startRoom();
  const last = {}; let first = true;
  room.net.onValue(room.x('press'), all => {
    for (const [id, n] of Object.entries(all || {})) {
      const d = n - (last[id] ?? (first ? n : 0)); last[id] = n; // taps from before the start are a baseline, not taps
      const team = room.players[id]?.team;
      if (d > 0 && team != null) for (let k = 0; k < Math.min(d, 20); k++) onPress(team);
    }
    first = false;
  });
}
function prompt(o) { const id = ++seq; room.net.set(room.x('now'), { id, ...o }); return id; }
export function idle(team = -2) { if (T.on) prompt({ kind: 'idle', team }); }
/** Show a line of text on devices (team -1 = everyone). */
export function say(team, text) { if (T.on) prompt({ kind: 'say', team, text }); }
export function result(team, ok, text) { if (T.on) prompt({ kind: 'result', team, ok, text }); }

/**
 * Send a question to a team's devices. Resolves with the team's answer: the choice most of them picked
 * (ties: the earliest), once everyone has answered or ms passed. -1 if nobody answered.
 * onTally(n, of) updates the projector. first=true: the first answer counts (buzzer).
 */
export function teamVote(team, qq, { ms = 30000, onTally = () => {}, first = false, kind = 'q', title = '' } = {}) {
  let stop = () => {};
  const p = new Promise(resolve => {
    const id = prompt({ kind, team, title, q: qq.q ?? '', choices: qq.choices });
    let done = false;
    const finish = v => { if (done) return; done = true; clearTimeout(t); off(); resolve(v); };
    const t = setTimeout(() => finish(tally(lastAns)), ms);
    let lastAns = {};
    const tally = a => {
      const votes = Object.values(a || {}).sort((x, y) => x.t - y.t);
      if (!votes.length) return -1;
      const n = {}; for (const v of votes) n[v.i] = (n[v.i] ?? 0) + 1;
      const best = Math.max(...Object.values(n));
      return votes.find(v => n[v.i] === best).i;
    };
    const off = room.net.onValue(room.x(`ans/${id}`), a => {
      lastAns = a || {}; const got = Object.keys(lastAns).length, of = Math.max(1, T.members(team).length);
      onTally(got, of);
      if (got && (first || got >= of)) finish(tally(first ? { k: Object.values(lastAns).sort((x, y) => x.t - y.t)[0] } : lastAns));
    });
    stop = () => finish(null);
  });
  p.cancel = () => stop();
  return p;
}

// ---------- device side (controller) ----------
export function controller({ colors }) {
  document.body.classList.add('pg-ctl-mode');
  const box = document.createElement('div'); box.className = 'pg-ctl'; document.body.append(box);
  let myTeam = null, taps = 0, sent = 0, answered = 0;
  const join = (err = '') => {
    box.innerHTML = `<div class="pg-ctl-card"><div class="pg-logo">Gem <span>Party</span></div><div class="pg-sub">Join your class game</div>
      <input id="cc" maxlength="5" placeholder="CODE" value="${esc(QS.get('room') || '')}" autocomplete="off" spellcheck="false" aria-label="Room code">
      <input id="cn" maxlength="14" placeholder="Your name" value="${esc(localStorage.getItem('rg-name') || '')}" autocomplete="off" aria-label="Your name">
      <button class="rg-btn go" id="cj">Join</button><div class="pg-ctl-err">${esc(err)}</div></div>`;
    const go = async () => {
      box.querySelector('#cj').disabled = true;
      try {
        const code = box.querySelector('#cc').value.toUpperCase();
        // pick the team with the fewest people
        const { connect } = await import('../../shared/net.js'); const net = await connect();
        const meta = await net.get(`rg/${code}/meta`), ps = Object.values((await net.get(`rg/${code}/players`)) || {});
        const teams = meta?.teams ?? [];
        const mine = ps.find(p => p.name === box.querySelector('#cn').value.trim())?.team; // same name rejoining keeps the team
        const team = mine ?? teams.map(t => [t.i, ps.filter(p => p.team === t.i).length]).sort((a, b) => a[1] - b[1])[0]?.[0] ?? 0;
        await joinRoom(code, box.querySelector('#cn').value, { team });
        myTeam = room.me()?.team ?? team; play();
      } catch (e) { join(e.message); }
    };
    box.querySelector('#cj').onclick = go;
    box.querySelectorAll('input').forEach(i => i.onkeydown = e => e.key === 'Enter' && go());
  };
  function play() {
    const meta = room.meta, t = meta.teams?.find(x => x.i === myTeam) ?? { name: `Team ${myTeam + 1}`, color: colors[myTeam] };
    box.style.setProperty('--tc', t.color);
    box.innerHTML = `<div class="pg-ctl-top"><b>${esc(t.name)}</b><span>${esc(room.name)} · room ${room.code}</span></div>
      <div class="pg-ctl-msg">Waiting for the game to start…</div><div class="pg-ctl-area"></div>
      <button class="pg-ctl-tap" aria-label="Tap">TAP</button>`;
    const msg = box.querySelector('.pg-ctl-msg'), area = box.querySelector('.pg-ctl-area'), tap = box.querySelector('.pg-ctl-tap');
    tap.addEventListener('pointerdown', e => { e.preventDefault(); taps++; tap.classList.remove('hit'); void tap.offsetWidth; tap.classList.add('hit'); navigator.vibrate?.(15); });
    setInterval(() => { if (taps !== sent) { sent = taps; room.net.set(room.x(`press/${room.pid}`), taps); } }, 120);
    onMeta(m => { if (m.status === 'playing' && msg.dataset.k !== 'q') msg.textContent = 'Watch the big screen. TAP when your team rolls, jumps or plays a minigame!'; });
    room.net.onValue(room.x('now'), now => {
      if (!now) return;
      const mine = now.team === myTeam || now.team === -1;
      area.innerHTML = ''; msg.dataset.k = '';
      if (now.kind === 'result' && mine) { msg.innerHTML = now.ok ? '<b class="ok">Your team got it right!</b>' : `<b class="no">Not this time.</b> ${esc(now.text || '')}`; return; }
      if (now.kind === 'say' && mine) { msg.innerHTML = esc(now.text); return; }
      if (now.kind === 'idle' && now.team === myTeam) { msg.innerHTML = '<b class="ok">Your team’s turn!</b> TAP to jump and hit the dice block.'; return; }
      if (!mine || !['q', 'pick', 'buzz'].includes(now.kind)) { msg.textContent = room.meta?.status === 'playing' ? (now.team >= 0 ? 'Another team’s turn. Watch the big screen!' : 'Watch the big screen. TAP when your team rolls, jumps or plays a minigame!') : 'Waiting for the game to start…'; return; }
      msg.dataset.k = 'q';
      msg.innerHTML = now.kind === 'pick' ? `<b>Your team chooses:</b> ${now.title || ''}` : `<b>${now.kind === 'buzz' ? 'Buzz in! First answer counts.' : 'Your team answers. Most votes wins.'}</b><div class="pg-ctl-q">${esc(now.q)}</div>`;
      if (answered === now.id) { area.innerHTML = '<div class="pg-ctl-sent">Answer sent ✓</div>'; return; }
      (now.choices || []).forEach((c, i) => {
        const b = document.createElement('button'); b.className = `rg-choice c${i % 4}`; b.innerHTML = `<span>${esc(c)}</span>`;
        b.onclick = () => { answered = now.id; room.net.set(room.x(`ans/${now.id}/${room.pid}`), { i, t: Date.now() }); area.innerHTML = '<div class="pg-ctl-sent">Answer sent ✓</div>'; };
        area.append(b);
      });
    });
  }
  join();
  if (QS.get('room') && localStorage.getItem('rg-name')) box.querySelector('#cj').click(); // came from the hub's Join box
}

/** Projector setup panel: join code and who is on which team. */
export function teamsPanel(el, teams) {
  el.innerHTML = `<div class="pg-code">Join code <b>${room.code}</b><small>Students: open Review Games, type the code in <b>Join</b>.</small></div><div class="pg-tlist"></div>`;
  const list = el.querySelector('.pg-tlist');
  onPlayers(ps => {
    list.innerHTML = teams.map(t => `<div style="--pc:${t.color}"><b>${esc(t.name)}</b> ${ps.filter(p => p.team === t.i).map(p => `<span>${esc(p.name)}</span>`).join('') || '<em>no one yet</em>'}</div>`).join('');
  });
}
