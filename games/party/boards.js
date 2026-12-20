// Gem Party boards: data for 6 boards + buildBoard() that turns a board into a 3D tile graph with branches and scenery.
import { THREE, model, fit, rand, pick } from '../../shared/engine.js';

// LihFolk models live in games/party/lihfolk/models; model() resolves kit paths against assets/models/.
export const LF = '../../games/party/lihfolk/models';
const SKY = new URL('./lihfolk/skies/', import.meta.url).href;

// Tile types. weight = chance on an ordinary tile. 'gemmy' = where the gem may sit.
export const TILES = {
  start:  { label: 'GO',  color: '#ffffff', side: '#9aa4b8', name: 'Start' },
  blue:   { label: '+3',  color: '#3a86ff', side: '#1f4fa8', name: 'Blue: +3 coins', team: 'blue' },
  red:    { label: '−3',  color: '#ff4d6d', side: '#a3233d', name: 'Red: −3 coins', team: 'red' },
  quiz:   { label: '?',   color: '#2ec4b6', side: '#16736b', name: 'Quiz: answer for +5 coins', team: 'blue' },
  event:  { label: '!',   color: '#7bd34a', side: '#3f7a20', name: 'Event: board surprise' },
  item:   { label: 'ITEM', color: '#ffbe0b', side: '#a37400', name: 'Item: get a free item' },
  lucky:  { label: '♣',   color: '#5dff8a', side: '#23974a', name: 'Lucky: a random bonus' },
  chance: { label: '⇄',   color: '#c77dff', side: '#6f2ea8', name: 'Chance: coins or gems swap hands' },
  duel:   { label: 'VS',  color: '#ff8c42', side: '#a44a10', name: 'Duel: question showdown for coins' },
  boss:   { label: '☁',   color: '#3b3355', side: '#191426', name: 'Grumble: answer or pay up', team: 'red' },
  shop:   { label: '$',   color: '#ffd166', side: '#a47a14', name: 'Shop: buy items' },
};
const BASE_W = { blue: 46, red: 13, quiz: 13, event: 8, item: 6, lucky: 4, chance: 2, duel: 4, boss: 4 };

export const BOARDS = [
  {
    id: 'meadow', name: 'Meadow Mayhem', tag: 'Easy · green hills', music: 'adventure',
    blurb: 'A friendly loop with a shortcut through the middle. Event tiles: a gust of wind blows you ahead.',
    event: 'gust', sky: 'clear_day_cumulus_003', fog: [0xbfd8f2, 90, 260], ground: ['#5fae46', 95], path: '#e8d6a8',
    loop: [[-30, -24], [0, -30], [30, -24], [36, 0], [30, 24], [0, 30], [-30, 24], [-36, 0]],
    branches: [{ a: [-36, 0], b: [36, 0], via: [[-12, 3], [12, -3]], bias: 'risky' }, { a: [30, 24], b: [-30, 24], via: [[16, 44], [-16, 44]], bias: 'lucky' }],
    decor: [[LF, 'PineTree_01', 9, 26], [LF, 'PineTree_03', 7, 22], [LF, 'Boulder_01', 4, 10], [LF, 'Rock_03', 2, 14], [LF, 'Fence_01', 2.4, 8],
      ['nature-kit', 'tree_oak', 9, 14], ['nature-kit', 'flower_redA', 1.2, 30], ['nature-kit', 'flower_yellowB', 1.2, 30], ['nature-kit', 'mushroom_redGroup', 1.4, 10], ['nature-kit', 'plant_bushLarge', 2.4, 16]],
    centre: [[LF, 'Banner_01', 6], [LF, 'Lantern_01', 2]],
  },
  {
    id: 'lagoon', name: 'Pirate Lagoon', tag: 'Medium · islands', music: 'adventure',
    blurb: 'Hop between sandy islands. Event tiles: the cannon fires you somewhere random on the map.',
    event: 'cannon', sky: 'golden_hour_honey_001', fog: [0xe1caa8, 100, 300], ground: ['#e9d29a', 44], water: 0x1d8fb8, path: '#c9a26b',
    loop: [[-44, -8], [-30, -28], [-6, -30], [10, -14], [30, -28], [48, -14], [46, 12], [24, 26], [0, 18], [-22, 30], [-42, 18]],
    branches: [{ a: [10, -14], b: [0, 18], via: [[7, 2]], bias: 'risky' }],
    decor: [['pirate-kit', 'palm-detailed-bend', 8, 22], ['pirate-kit', 'palm-straight', 8, 12], [LF, 'Barrel_01', 1.8, 12], [LF, 'Crate_01', 1.8, 10],
      ['pirate-kit', 'rocks-sand-a', 3, 10], ['pirate-kit', 'flag-pirate-high', 7, 4], [LF, 'Chest_01', 2, 5]],
    sea: [['pirate-kit', 'ship-pirate-large', 22, 2], ['pirate-kit', 'ship-wreck', 14, 1], ['pirate-kit', 'boat-row-small', 4, 4]],
    centre: [['pirate-kit', 'tower-complete-small', 10]],
  },
  {
    id: 'station', name: 'Starlight Station', tag: 'Medium · night sky', music: 'space',
    blurb: 'A ring station under the stars with two hyperlanes. Event tiles: warp pads beam you to another warp pad.',
    event: 'warp', sky: 'night_stars_indigo_001', fog: [0x2a2150, 120, 340], ground: ['#6a64a0', 255], path: '#a9b6d8', night: true,
    loop: Array.from({ length: 12 }, (_, i) => { const a = i / 12 * Math.PI * 2, r = 38 + (i % 2 ? 4 : 0); return [Math.cos(a) * r, Math.sin(a) * r]; }),
    branches: [{ a: [42, 0], b: [-19, 33], via: [[10, 10]], bias: 'risky' }, { a: [-42, 0], b: [19, -33], via: [[-10, -10]], bias: 'lucky' }],
    decor: [['space-kit', 'rock_crystalsLargeA', 5, 10], ['space-kit', 'craterLarge', 8, 8], ['space-kit', 'satelliteDish_large', 7, 4], ['space-kit', 'hangar_roundGlass', 10, 3],
      ['space-kit', 'rocks_smallA', 2, 14], ['space-kit', 'machine_generator', 3, 6], [LF, 'Lantern_01', 2, 12], ['space-kit', 'rover', 3.5, 3], ['space-kit', 'meteor_detailed', 4, 6]],
    centre: [['space-kit', 'rocket_baseA', 3]],
  },
  {
    id: 'coral', name: 'Coral Kingdom', tag: 'Hard · underwater', music: 'calm',
    blurb: 'A starfish-shaped reef with two shortcuts. Event tiles: the current sweeps you right up to the gem.',
    event: 'current', sky: 'underwater_tropical_000', fog: [0x23899f, 50, 190], ground: ['#d9c58f', 48], path: '#f3e3b4', under: true,
    loop: [[0, -40], [14, -14], [40, -10], [18, 6], [26, 34], [0, 18], [-26, 34], [-18, 6], [-40, -10], [-14, -14]],
    branches: [{ a: [14, -14], b: [18, 6], via: [[20, -4]], bias: 'risky' }, { a: [-18, 6], b: [-14, -14], via: [[-20, -4]], bias: 'lucky' }],
    decor: [[LF, 'Gem_04', 3, 16, 0xff6fae], [LF, 'Gem_01', 2.5, 12, 0x9b5cff], [LF, 'Boulder_06', 5, 12], [LF, 'Bottle_01', 1.6, 6], [LF, 'Chest_01', 2.4, 4],
      ['pirate-kit', 'ship-wreck', 16, 2], ['nature-kit', 'plant_flatTall', 4, 22, 0x2ec4b6], ['nature-kit', 'grass_leafsLarge', 3, 20, 0x4fd18b], ['nature-kit', 'rock_tallB', 6, 8]],
    centre: [[LF, 'Chest_01', 3.5]],
  },
  {
    id: 'castle', name: 'Castle Keep', tag: 'Hard · plus-shaped', music: 'battle',
    blurb: 'Four courtyards around the keep, with diagonal moat paths. Event tiles: the Royal Decree splits everyone\'s coins evenly.',
    event: 'decree', sky: 'clear_day_cobalt_002', fog: [0xb2caf4, 110, 300], ground: ['#6aa84f', 100], path: '#cfc6b8',
    loop: [[-12, -40], [12, -40], [12, -12], [40, -12], [40, 12], [12, 12], [12, 40], [-12, 40], [-12, 12], [-40, 12], [-40, -12], [-12, -12]],
    branches: [{ a: [40, 12], b: [12, 40], via: [[34, 34]], bias: 'lucky' }, { a: [-40, -12], b: [-12, -40], via: [[-34, -34]], bias: 'risky' }],
    decor: [[LF, 'Pillar_01', 9, 10], [LF, 'Arch_01', 9, 4], [LF, 'Banner_01', 6, 10], [LF, 'Lantern_01', 1.8, 12], [LF, 'PineTree_01', 9, 18],
      [LF, 'WallStraight_01', 8, 18], ['tower-defense-kit', 'tower-round-crystals', 8, 6], [LF, 'Table_01', 2.6, 4], ['nature-kit', 'plant_bushDetailed', 2.2, 26],
      ['nature-kit', 'tree_oak', 9, 14], ['nature-kit', 'flower_purpleA', 1.2, 24], [LF, 'Barrel_01', 1.8, 8], ['nature-kit', 'fence_simple', 2, 12]],
    centre: [['pirate-kit', 'tower-complete-large', 16]],
  },
  {
    id: 'speedway', name: 'Sunset Speedway', tag: 'Medium · race track', music: 'race',
    blurb: 'A long oval with an infield shortcut. Event tiles: hop in a turbo kart and zoom 8 tiles ahead.',
    event: 'turbo', sky: 'golden_hour_peach_002', fog: [0xe8b7ad, 120, 330], ground: ['#6f9f4a', 90], path: '#5b5f6a',
    loop: [[-50, -14], [-30, -26], [30, -26], [50, -14], [50, 14], [30, 26], [-30, 26], [-50, 14]],
    branches: [{ a: [50, -14], b: [-50, 14], via: [[20, 0], [-20, 0]], bias: 'risky' }],
    decor: [['racing-kit', 'grandStandCovered', 14, 4], ['racing-kit', 'bannerTowerRed', 6, 6], ['racing-kit', 'lightPostLarge', 7, 10], ['racing-kit', 'pylon', 1, 20],
      ['racing-kit', 'treeLarge', 9, 14], ['car-kit', 'race', 3.5, 4], ['car-kit', 'race-future', 3.5, 3], ['racing-kit', 'flagCheckers', 4, 4], [LF, 'Barrel_01', 1.8, 8]],
    centre: [['racing-kit', 'tentRoofDouble', 6], ['racing-kit', 'flagCheckers', 5]],
  },
];

// Seeded random so a board's tile layout is the same every game.
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
function weighted(r, w) { const tot = Object.values(w).reduce((a, b) => a + b, 0); let x = r() * tot; for (const [k, v] of Object.entries(w)) if ((x -= v) < 0) return k; return 'blue'; }

const SPACING = 4.3;

/** Graph only (no 3D): nodes [{ id, pos, type, next:[ids] }]. Deterministic per board. */
export function makeGraph(board) {
  const r = rng(hash(board.id));
  const v3 = ([x, z]) => new THREE.Vector3(x, 0, z);
  const loopCurve = new THREE.CatmullRomCurve3(board.loop.map(v3), true, 'centripetal');
  const n = Math.round(loopCurve.getLength() / SPACING);
  const nodes = loopCurve.getSpacedPoints(n).slice(0, n).map((pos, i) => ({ id: i, pos, type: 'blue', next: [(i + 1) % n], loop: true }));
  const nearest = ([x, z]) => nodes.reduce((b, nd) => (nd.pos.x - x) ** 2 + (nd.pos.z - z) ** 2 < (b.pos.x - x) ** 2 + (b.pos.z - z) ** 2 ? nd : b);
  // ordinary tiles
  for (const nd of nodes) nd.type = weighted(r, BASE_W);
  nodes[0].type = 'start';
  nodes[Math.round(n * 0.45)].type = 'shop';
  // branches: from loop node A through via points to loop node B; A becomes a junction
  for (const br of board.branches) {
    const A = nearest(br.a), B = nearest(br.b);
    const c = new THREE.CatmullRomCurve3([A.pos, ...br.via.map(v3), B.pos], false, 'centripetal');
    const m = Math.max(2, Math.round(c.getLength() / SPACING) - 1);
    const pts = c.getSpacedPoints(m + 1).slice(1, -1);
    const w = br.bias === 'risky' ? { ...BASE_W, red: 22, boss: 9, blue: 34, duel: 6 } : { ...BASE_W, lucky: 12, item: 12, blue: 40, red: 6, boss: 1 };
    let prev = A;
    pts.forEach((pos, k) => {
      const nd = { id: nodes.length, pos, type: weighted(r, w), next: [], branch: true };
      nodes.push(nd);
      if (prev === A) A.next.push(nd.id); else prev.next = [nd.id];
      prev = nd;
    });
    prev.next = [B.id];
    if (A.type === 'start' || A.type === 'shop') A.type = 'blue';
  }
  // no specials touching each other, keep it readable
  for (const nd of nodes) if (!['blue', 'red', 'start', 'shop', 'quiz'].includes(nd.type)) for (const id of nd.next) if (!['blue', 'red', 'start', 'shop', 'quiz'].includes(nodes[id].type)) nodes[id].type = 'blue';
  for (const nd of nodes) nd.prev = nodes.filter(o => o.next.includes(nd.id)).map(o => o.id);
  return nodes;
}

/** Steps from node `from` to node `to` following arrows (BFS). */
export function stepsTo(nodes, from, to) {
  const seen = new Map([[from, 0]]), q = [from];
  while (q.length) { const c = q.shift(); if (c === to) return seen.get(c); for (const nx of nodes[c].next) if (!seen.has(nx)) { seen.set(nx, seen.get(c) + 1); q.push(nx); } }
  return 999;
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Swap a model's colour (LihFolk models are vertex-coloured): keeps the shading, changes the hue. */
export function recolor(obj, hex) {
  const target = new THREE.Color(hex), c = new THREE.Color();
  obj.traverse(o => {
    if (!o.isMesh) return;
    const col = o.geometry.attributes.color;
    if (!col) { o.material = o.material.clone(); o.material.color.set(target); return; }
    o.geometry = o.geometry.clone();
    const src = o.geometry.attributes.color, out = new Float32Array(src.count * 3);
    let mean = 0; for (let i = 0; i < src.count; i++) { c.fromBufferAttribute(src, i); mean += c.r * 0.3 + c.g * 0.59 + c.b * 0.11; } mean /= src.count || 1;
    for (let i = 0; i < src.count; i++) {
      c.fromBufferAttribute(src, i); const k = Math.min(1.6, (c.r * 0.3 + c.g * 0.59 + c.b * 0.11) / (mean || 1));
      out[i * 3] = Math.min(1, target.r * k); out[i * 3 + 1] = Math.min(1, target.g * k); out[i * 3 + 2] = Math.min(1, target.b * k);
    }
    o.geometry.setAttribute('color', new THREE.BufferAttribute(out, 3));
  });
  return obj;
}

const tileTex = {};
function tileMaterial(type) {
  if (!tileTex[type]) {
    const T = TILES[type];
    const map = canvasTex(256, 256, (g, w, h) => {
      const grd = g.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, w / 2);
      grd.addColorStop(0, T.color); grd.addColorStop(1, T.side);
      g.fillStyle = grd; g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 12; g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 22, 0, 7); g.stroke();
      g.fillStyle = type === 'start' ? '#1d2440' : '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `900 ${T.label.length > 2 ? 62 : 110}px system-ui, sans-serif`;
      g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowOffsetY = 5; g.fillText(T.label, w / 2, h / 2 + 6);
    });
    tileTex[type] = [new THREE.MeshStandardMaterial({ color: TILES[type].side, roughness: 0.6 }), new THREE.MeshStandardMaterial({ map, roughness: 0.45, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.18 })];
  }
  return tileTex[type];
}

/**
 * Build the 3D board into a Group: tiles, path, sky, ground, scenery. Returns { group, nodes, tiles[], setTile(id,type), arrowsFor(id) }.
 */
export async function buildBoard(world, board, low) {
  const { scene } = world;
  const group = new THREE.Group(); scene.add(group);
  const nodes = makeGraph(board);

  // sky: LihFolk cubemap (Roblox order Rt Lf Up Dn Bk Ft maps to three's +x -x +y -y +z -z)
  const cube = await new Promise(res => new THREE.CubeTextureLoader().setPath(SKY + board.sky + '/').load(['Rt.jpg', 'Lf.jpg', 'Up.jpg', 'Dn.jpg', 'Bk.jpg', 'Ft.jpg'], res, undefined, () => res(null)));
  if (cube) { cube.colorSpace = THREE.SRGBColorSpace; scene.background = cube; world.sky.visible = false; }
  scene.fog = new THREE.Fog(...board.fog);
  world.hemi.intensity = board.night ? 0.7 : board.under ? 0.8 : 0.95;
  world.sun.intensity = board.night ? 0.9 : board.under ? 1.3 : 2.0;
  world.sun.color.set(board.night ? 0xb8c4ff : board.under ? 0xb3f9ea : board.sky.startsWith('golden') ? 0xffd9a8 : 0xfff1d6);

  // ground
  const [gcol, hue] = board.ground;
  const gtex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = gcol; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 7000; i++) { g.fillStyle = `hsla(${hue + rand(-12, 12)},${board.night ? 20 : 45}%,${rand(30, 62)}%,.35)`; g.fillRect(rand(0, w), rand(0, h), 3, 3); }
  });
  gtex.wrapS = gtex.wrapT = THREE.RepeatWrapping; gtex.repeat.set(40, 40);
  const groundR = board.water ? 70 : 240;
  const ground = new THREE.Mesh(new THREE.CircleGeometry(groundR, 64), new THREE.MeshStandardMaterial({ map: gtex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; group.add(ground);
  let water = null;
  if (board.water) {
    water = new THREE.Mesh(new THREE.CircleGeometry(600, 64), new THREE.MeshStandardMaterial({ color: board.water, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.92 }));
    water.rotation.x = -Math.PI / 2; water.position.y = 0.05; group.add(water);
    ground.position.y = 0.12;
  }

  // path ribbons between connected tiles
  const pathMat = new THREE.MeshStandardMaterial({ color: board.path, roughness: 0.9 });
  const seg = new THREE.BoxGeometry(1, 0.12, 1.3);
  for (const nd of nodes) for (const id of nd.next) {
    const a = nd.pos, b = nodes[id].pos, m = new THREE.Mesh(seg, pathMat);
    m.position.set((a.x + b.x) / 2, 0.16, (a.z + b.z) / 2); m.scale.x = a.distanceTo(b); m.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    m.receiveShadow = true; group.add(m);
  }

  // tiles
  const tileGeo = new THREE.CylinderGeometry(1.55, 1.7, 0.45, 32);
  const tiles = nodes.map(nd => {
    const t = new THREE.Mesh(tileGeo, tileMaterial(nd.type));
    t.position.copy(nd.pos); t.position.y = 0.32; t.castShadow = !low; t.receiveShadow = true; t.userData.node = nd.id;
    group.add(t); return t;
  });
  const setTile = (id, type) => { nodes[id].type = type; tiles[id].material = tileMaterial(type); };

  // junction arrows (shown when choosing)
  const arrowGeo = new THREE.ConeGeometry(0.7, 1.6, 4); arrowGeo.rotateX(Math.PI / 2);
  function arrowsFor(id) {
    return nodes[id].next.map((nx, k) => {
      const a = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color: k ? 0xffbe0b : 0x5dff8a, toneMapped: false }));
      const d = nodes[nx].pos.clone().sub(nodes[id].pos).normalize();
      a.position.copy(nodes[id].pos).addScaledVector(d, 2.6); a.position.y = 1.6; a.lookAt(nodes[id].pos.clone().addScaledVector(d, 10).setY(1.6));
      group.add(a); return a;
    });
  }

  // scenery, away from the path
  const near = (x, z, r) => nodes.some(nd => (nd.pos.x - x) ** 2 + (nd.pos.z - z) ** 2 < r * r);
  const k = low ? 0.5 : 1;
  const place = async (list, rMin, rMax, avoid) => {
    for (const [kit, name, size, count, tint] of list) {
      let proto; try { proto = await model(kit, name); } catch { continue; }
      for (let i = 0, tries = 0; i < Math.ceil(count * k) && tries < 400; tries++) {
        const a = rand(0, Math.PI * 2), r = rand(rMin, rMax), x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (board.water && r > 62) continue;
        const o = fit(proto.clone(), size * rand(0.8, 1.2));
        const foot = Math.max(o.userData.size.x, o.userData.size.z) / 2; // real footprint, not height
        if (near(x, z, avoid + foot + (size >= 6 ? 5 : 0))) continue; // tall things stay well back so they never hide tiles
        if (tint) recolor(o, tint);
        o.position.set(x, board.water ? 0.12 : 0, z); o.rotation.y = rand(0, 6.28); group.add(o); i++;
      }
    }
  };
  await place(board.decor, 6, board.water ? 66 : 95, 3.2);
  if (board.sea) { const s = board.sea; s.isSea = true; for (const [kit, name, size, count] of s) { const p = await model(kit, name).catch(() => null); if (!p) continue; for (let i = 0; i < count; i++) { const o = fit(p.clone(), size); const a = rand(0, 6.28), r = rand(80, 130); o.position.set(Math.cos(a) * r, -0.5, Math.sin(a) * r); o.rotation.y = rand(0, 6.28); group.add(o); } } }
  // centrepiece in the middle of the board (or the emptiest spot)
  let cx = 0, cz = 0; if (near(0, 0, 8)) { cx = 0; cz = 0; }
  for (const [kit, name, size] of board.centre ?? []) {
    const p = await model(kit, name).catch(() => null); if (!p) continue;
    const o = fit(p.clone(), size), foot = Math.max(o.userData.size.x, o.userData.size.z) / 2;
    for (let tries = 0; tries < 300; tries++) { const x = cx + rand(-16, 16), z = cz + rand(-16, 16); if (!near(x, z, 3.2 + foot)) { o.position.set(x, 0, z); o.rotation.y = rand(0, 6.28); group.add(o); break; } }
  }
  // distant ring of hills / rocks so the horizon is never empty
  if (!board.water) {
    const hillMat = new THREE.MeshStandardMaterial({ color: board.night ? 0x2b2748 : board.under ? 0x1f6f7f : 0x6c8f6a, flatShading: true, roughness: 1 });
    for (let i = 0; i < 30; i++) { const a = i / 30 * 6.28 + rand(-0.05, 0.05), r = rand(135, 175), h = rand(18, 50); const m = new THREE.Mesh(new THREE.ConeGeometry(rand(24, 42), h, 7), hillMat); m.position.set(Math.cos(a) * r, h / 2 - 4, Math.sin(a) * r); m.rotation.y = rand(0, 6); group.add(m); }
  }

  // centre of the board, for overview camera
  const box = new THREE.Box3(); nodes.forEach(nd => box.expandByPoint(nd.pos));
  return { group, nodes, tiles, setTile, arrowsFor, water, centre: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()) };
}
