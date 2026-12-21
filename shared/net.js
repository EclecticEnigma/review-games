// Shared-state layer for multiplayer rooms (copied from Grammar Manor's js/net.js). Two backends, same API:
//   LocalNet    - demo: syncs browser tabs on ONE computer (BroadcastChannel + localStorage). Use ?net=local.
//   FirebaseNet - live: Firebase Realtime Database (project grammar-manor, path rg/<CODE>), every device.
// API: get(path) set(path,val) update(path,obj) remove(path) onValue(path,cb)->unsub onDisconnectRemove(path)

// Project "grammar-manor" (personal Gmail). These web settings are public by design; database.rules.json protects the data.
const FIREBASE = {
  apiKey: 'AIzaSyDp1riztkknHPxZ8KbhClB74wuGsALNvm0',
  authDomain: 'grammar-manor.firebaseapp.com',
  databaseURL: 'https://grammar-manor-default-rtdb.firebaseio.com',
  projectId: 'grammar-manor',
  appId: '1:709876221331:web:57c59a4242694c1df15466',
};

const split = p => p.split('/').filter(Boolean);

class LocalNet {
  constructor() {
    this.mode = 'demo';
    this.listeners = new Set();
    try { this.tree = JSON.parse(localStorage.getItem('rg_net_tree') || '{}'); } catch { this.tree = {}; }
    this.chan = new BroadcastChannel('review-games');
    this.chan.onmessage = e => this._apply(e.data.path, e.data.val, false);
    this.disconnectPaths = [];
    addEventListener('pagehide', () => this.disconnectPaths.forEach(p => this.remove(p)));
  }
  _node(path) {
    let n = this.tree;
    for (const k of split(path)) { if (n == null || typeof n !== 'object') return null; n = n[k]; }
    return n === undefined ? null : n;
  }
  _apply(path, val, local) {
    const keys = split(path);
    let n = this.tree;
    for (let i = 0; i < keys.length - 1; i++) {
      if (typeof n[keys[i]] !== 'object' || n[keys[i]] === null) n[keys[i]] = {};
      n = n[keys[i]];
    }
    const last = keys[keys.length - 1];
    if (val === null || val === undefined) delete n[last];
    else n[last] = JSON.parse(JSON.stringify(val));
    if (local) {
      try { localStorage.setItem('rg_net_tree', JSON.stringify(this.tree)); } catch {}
      this.chan.postMessage({ path, val: val ?? null });
    }
    for (const l of this.listeners) if (path.startsWith(l.path) || l.path.startsWith(path)) l.cb(this._node(l.path));
  }
  async get(path) { return this._node(path); }
  async set(path, val) { this._apply(path, val, true); }
  async update(path, obj) { for (const [k, v] of Object.entries(obj)) this._apply(path + '/' + k, v, true); }
  async remove(path) { this._apply(path, null, true); }
  onValue(path, cb) { const l = { path, cb }; this.listeners.add(l); cb(this._node(path)); return () => this.listeners.delete(l); }
  onDisconnectRemove(path) { this.disconnectPaths.push(path); }
}

class FirebaseNet {
  constructor(db) { this.mode = 'live'; this.db = db; }
  async get(path) { return (await this.db.ref(path).get()).val(); }
  async set(path, val) { return this.db.ref(path).set(val); }
  async update(path, obj) { return this.db.ref(path).update(obj); }
  async remove(path) { return this.db.ref(path).remove(); }
  onValue(path, cb) { const ref = this.db.ref(path); const h = ref.on('value', s => cb(s.val())); return () => ref.off('value', h); }
  onDisconnectRemove(path) { this.db.ref(path).onDisconnect().remove(); }
}

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}

let conn = null;
/** One connection per page. ?net=local = demo mode (tabs on this computer only). */
export function connect() {
  return conn ??= (async () => {
    if (new URLSearchParams(location.search).get('net') === 'local') return new LocalNet();
    const v = '10.12.2';
    await loadScript(`https://www.gstatic.com/firebasejs/${v}/firebase-app-compat.js`);
    await loadScript(`https://www.gstatic.com/firebasejs/${v}/firebase-database-compat.js`);
    if (!window.firebase.apps.length) window.firebase.initializeApp(FIREBASE);
    return new FirebaseNet(window.firebase.database());
  })();
}

// Kid-friendly join codes: no 0/O/1/I confusion.
export function makeCode(len = 5) {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}
export const makeId = () => Math.random().toString(36).slice(2, 10);
