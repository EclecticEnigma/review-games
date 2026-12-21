// Gem Party boards: data for 6 boards + buildBoard(), which turns a board into a 3D island:
// sculpted terrain, a raised walkway with spaces set into it, clustered scenery, landmarks and ambient motion.
import { THREE, model, fit, rand } from '../../shared/engine.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// LihFolk models live in games/party/lihfolk/models; model() resolves kit paths against assets/models/.
export const LF = '../../games/party/lihfolk/models';
const SKY = new URL('./lihfolk/skies/', import.meta.url).href;

export const WALK_TOP = 0.24;   // walkway surface height
export const TILE_TOP = 0.34;   // top of a space: where figures stand
export const TILE_ROT = Math.PI / 2; // labels read upright from the camera side (+z)

// Tile types. 'team' feeds 1v3 / 2v2 minigame teams.
export const TILES = {
  start:  { label: 'GO',    color: '#ffffff', side: '#9aa4b8', name: 'Start' },
  blue:   { label: '+3',    color: '#3a86ff', side: '#1f4fa8', name: 'Blue: +3 coins', team: 'blue' },
  red:    { label: '−3',    color: '#ff4d6d', side: '#a3233d', name: 'Red: −3 coins', team: 'red' },
  quiz:   { label: '?',     color: '#2ec4b6', side: '#16736b', name: 'Quiz: answer for +5 coins', team: 'blue' },
  event:  { label: '!',     color: '#7bd34a', side: '#3f7a20', name: 'Event: board surprise' },
  item:   { label: 'ITEM',  color: '#ffbe0b', side: '#a37400', name: 'Item: get a free item' },
  lucky:  { label: '♣',     color: '#5dff8a', side: '#23974a', name: 'Lucky: a random bonus' },
  chance: { label: '⇄',     color: '#c77dff', side: '#6f2ea8', name: 'Chance: coins or gems swap hands' },
  duel:   { label: 'VS',    color: '#ff8c42', side: '#a44a10', name: 'Duel: question showdown for coins' },
  battle: { label: 'FIGHT', color: '#ff2e63', side: '#8c0f33', name: 'Battle: everyone pays in, a minigame wins the pot' },
  boss:   { label: '☁',     color: '#3b3355', side: '#191426', name: 'Grumble: answer or pay up', team: 'red' },
  shop:   { label: '$',     color: '#ffd166', side: '#a47a14', name: 'Shop: buy items (also when passing)' },
  bank:   { label: 'BANK',  color: '#4cc9f0', side: '#1b6f8c', name: 'Bank: pass it and pay 5 coins in; land on it and take it all' },
  thief:  { label: 'STEAL', color: '#6c3fb5', side: '#34175f', name: 'Thief: pass it and pay to steal coins or a gem' },
};
const FIXED = ['start', 'shop', 'bank', 'thief'];
const PLAIN = ['blue', 'red', 'quiz', ...FIXED];
const BASE_W = { blue: 44, red: 13, quiz: 13, event: 8, item: 6, lucky: 4, chance: 2, duel: 3, battle: 3, boss: 4 };

// Scenery lists: [kit, name, size, count, tint?]. border = small things that line the walkway (count = weight).
// landmarks: [kit, name, size, [x, z], stackHeight?]
const N = 'nature-kit';
export const BOARDS = [
  {
    id: 'meadow', name: 'Meadow Mayhem', tag: 'Easy · sky island', music: 'adventure',
    blurb: 'A floating meadow with a shortcut through the middle. Event tiles: a gust of wind blows you ahead.',
    event: 'gust', sky: 'clear_day_cumulus_003', fog: [0xcfe3f7, 110, 330], base: 'sky',
    grass: ['#7ed957', '#58bd3c'], soil: '#c99a5e', rock: '#a8957f',
    walk: { style: 'cobble', color: '#fbf1da', edge: '#a08766' },
    loop: [[-30, -24], [0, -30], [30, -24], [36, 0], [30, 24], [0, 30], [-30, 24], [-36, 0]],
    branches: [{ a: [-36, 0], b: [36, 0], via: [[-12, 3], [12, -3]], bias: 'risky' }, { a: [30, 24], b: [-30, 24], via: [[16, 44], [-16, 44]], bias: 'lucky' }],
    groves: [[N, 'tree_oak', 8, 12], [N, 'tree_default', 7, 10], [LF, 'PineTree_01', 8, 10], [LF, 'PineTree_03', 6, 8], [N, 'tree_fat', 6, 6],
      [N, 'plant_bushLarge', 2.4, 18], [N, 'mushroom_redGroup', 1.4, 10], [LF, 'Boulder_01', 3, 6], [N, 'stump_roundDetailed', 1.4, 6], [N, 'log_stack', 2, 3]],
    border: [[N, 'flower_redA', 1, 3], [N, 'flower_yellowB', 1, 3], [N, 'flower_purpleA', 1, 2], [N, 'grass_large', 1, 4], [N, 'plant_bushSmall', 1.2, 2], [LF, 'Fence_01', 1.8, 1], [LF, 'Lantern_01', 1.6, 1], [N, 'mushroom_red', 0.8, 1]],
    cover: [[N, 'grass_large', 1, 5], [N, 'grass', 0.8, 4], [N, 'flower_yellowA', 0.9, 2], [N, 'flower_redC', 0.9, 2], [N, 'plant_bushSmall', 1.1, 2], [N, 'mushroom_tanGroup', 0.9, 1], [N, 'rock_smallA', 0.9, 1]],
    giants: [[N, 'mushroom_redTall', 7, 4], [N, 'mushroom_tanTall', 6, 3], [N, 'flower_yellowA', 5, 3], [N, 'flower_redA', 4.5, 3], [N, 'flower_purpleA', 4.5, 2], [N, 'crop_melon', 4, 2], [N, 'crop_pumpkin', 3.6, 2]], ponds: 3,
    landmarks: [[N, 'tent_detailedOpen', 5, [0, -12]], [N, 'campfire_stones', 1.6, [5, -9]], [N, 'statue_obelisk', 7, [-16, -14]], [LF, 'Banner_01', 6, [16, 12]], [N, 'crops_cornStageD', 2.2, [-50, -6]], [N, 'crops_wheatStageB', 1.6, [-48, -2]], [N, 'crops_cornStageD', 2.2, [-50, 2]]],
  },
  {
    id: 'lagoon', name: 'Pirate Lagoon', tag: 'Medium · islands', music: 'adventure',
    blurb: 'Hop between sandy islands. Event tiles: the cannon fires you somewhere random on the map.',
    event: 'cannon', sky: 'golden_hour_honey_001', fog: [0xe8d2b0, 110, 340], base: 'sea', water: 0x1aa3c8,
    grass: ['#ecd59c', '#d9bd7d'], soil: '#c9a26b', rock: '#a78b63',
    walk: { style: 'planks', color: '#b98552', edge: '#6e4a2a' },
    loop: [[-44, -8], [-30, -28], [-6, -30], [10, -14], [30, -28], [48, -14], [46, 12], [24, 26], [0, 18], [-22, 30], [-42, 18]],
    branches: [{ a: [10, -14], b: [0, 18], via: [[7, 2]], bias: 'risky' }],
    groves: [['pirate-kit', 'palm-detailed-bend', 8, 16], ['pirate-kit', 'palm-straight', 8, 10], [N, 'tree_palmTall', 8, 8], [LF, 'Barrel_01', 1.8, 10], [LF, 'Crate_01', 1.8, 10],
      ['pirate-kit', 'rocks-sand-a', 3, 8], ['pirate-kit', 'patch-sand-foliage', 2.4, 10], [LF, 'Chest_01', 2, 4], ['pirate-kit', 'cannon', 2.2, 4]],
    border: [['pirate-kit', 'grass-plant', 1.2, 3], ['pirate-kit', 'rocks-sand-b', 1, 2], [LF, 'Barrel_01', 1.3, 1], ['pirate-kit', 'bottle-large', 0.8, 1], [N, 'plant_flatShort', 1.2, 2], ['pirate-kit', 'flag-pennant', 2.4, 1]],
    cover: [['pirate-kit', 'grass-patch', 1.4, 4], ['pirate-kit', 'rocks-sand-c', 1, 2], [N, 'plant_flatShort', 1, 3], ['pirate-kit', 'grass-plant', 1, 2]],
    giants: [['pirate-kit', 'bottle-large', 5, 2], [LF, 'Chest_01', 4.5, 2], [LF, 'Barrel_01', 4, 3], ['pirate-kit', 'cannon-ball', 2.4, 4], [N, 'lily_large', 3, 0]],
    landmarks: [['pirate-kit', 'tower-complete-small', 11, [-10, -6]], ['pirate-kit', 'flag-pirate-high', 8, [26, 4]]],
    sea: [['pirate-kit', 'ship-pirate-large', 22, 2], ['pirate-kit', 'ship-wreck', 14, 1], ['pirate-kit', 'boat-row-small', 4, 4], ['pirate-kit', 'rocks-a', 6, 6]],
  },
  {
    id: 'station', name: 'Starlight Station', tag: 'Medium · space station', music: 'space',
    blurb: 'A ring station floating among the stars, with two hyperlanes. Event tiles: warp pads beam you to another warp pad.',
    event: 'warp', sky: 'night_stars_indigo_001', fog: [0x2a2150, 140, 420], base: 'space', night: true,
    grass: ['#7069a8', '#57528c'], soil: '#3d3a66', rock: '#4a4570',
    walk: { style: 'metal', color: '#b7c3e0', edge: '#5d6a96', glow: '#7cf3ff' },
    loop: Array.from({ length: 12 }, (_, i) => { const a = i / 12 * Math.PI * 2, r = 38 + (i % 2 ? 4 : 0); return [Math.cos(a) * r, Math.sin(a) * r]; }),
    branches: [{ a: [42, 0], b: [-19, 33], via: [[10, 10]], bias: 'risky' }, { a: [-42, 0], b: [19, -33], via: [[-10, -10]], bias: 'lucky' }],
    groves: [['space-kit', 'rock_crystalsLargeA', 4, 6, 0x9b7bff], ['space-kit', 'rock_crystalsLargeB', 4, 4, 0x5ee0ff], ['space-kit', 'satelliteDish_large', 6, 4], ['space-kit', 'hangar_roundGlass', 9, 3],
      ['space-kit', 'machine_generator', 3, 6], ['space-kit', 'rover', 3.5, 3], ['space-kit', 'craft_speederA', 4, 3], ['space-kit', 'barrels', 2.4, 6], ['space-kit', 'machine_wireless', 3, 4]],
    border: [['space-kit', 'rocks_smallA', 1, 3, 0x8a83c4], ['space-kit', 'rock_crystals', 1.2, 2, 0x9b7bff], [LF, 'Lantern_01', 1.6, 1], ['space-kit', 'machine_barrel', 1.2, 1], ['space-kit', 'pipe_supportLow', 1.4, 1]],
    cover: [['space-kit', 'rocks_smallB', 1, 3, 0x8a83c4], ['space-kit', 'crater', 2.6, 0.4, 0x5a548f], ['space-kit', 'rock_crystals', 1, 1, 0x5ee0ff]],
    giants: [['space-kit', 'rock_crystalsLargeA', 9, 3, 0x9b7bff], ['space-kit', 'rock_crystalsLargeB', 8, 3, 0x5ee0ff], ['space-kit', 'astronautA', 7, 1], ['space-kit', 'alien', 5, 2], ['space-kit', 'satelliteDish', 7, 2]], ponds: 2, pondColor: 0x5ee0ff,
    landmarks: [['space-kit', 'rocket_baseA', 3, [-14, -16]], ['space-kit', 'hangar_largeA', 12, [-58, -4]], ['space-kit', 'satelliteDish_detailed', 8, [56, -18]], ['space-kit', 'astronautA', 2, [10, -14]]],
    floaters: [['space-kit', 'meteor_detailed', 6, 10], ['space-kit', 'craft_cargoA', 8, 2]],
  },
  {
    id: 'coral', name: 'Coral Kingdom', tag: 'Hard · underwater', music: 'calm',
    blurb: 'A starfish-shaped reef with two shortcuts. Event tiles: the current sweeps you right up to the gem.',
    event: 'current', sky: 'underwater_tropical_000', fog: [0x23899f, 55, 200], base: 'seabed', under: true,
    grass: ['#e2cf98', '#cdb77c'], soil: '#b59c66', rock: '#6a8f8a',
    walk: { style: 'sand', color: '#f6e7bd', edge: '#c8a868' },
    loop: [[0, -40], [14, -14], [40, -10], [18, 6], [26, 34], [0, 18], [-26, 34], [-18, 6], [-40, -10], [-14, -14]],
    branches: [{ a: [14, -14], b: [18, 6], via: [[20, -4]], bias: 'risky' }, { a: [-18, 6], b: [-14, -14], via: [[-20, -4]], bias: 'lucky' }],
    groves: [[LF, 'Gem_04', 2.6, 12, 0xff6fae], [LF, 'Gem_01', 2.2, 10, 0x9b5cff], [LF, 'Boulder_06', 4, 10, 0x6fa8a0], [N, 'plant_flatTall', 4, 20, 0x2ec4b6], [N, 'grass_leafsLarge', 3, 18, 0x4fd18b],
      [N, 'rock_tallB', 6, 6, 0x7aa6a0], [N, 'rock_tallE', 5, 6, 0xff8fa3], [N, 'plant_bushTriangle', 2.6, 12, 0xff7f50], [LF, 'Chest_01', 2.2, 3]],
    border: [[N, 'plant_flatShort', 1.2, 3, 0x37d0b5], [N, 'stone_smallFlatA', 1, 2, 0xe8d3b0], [LF, 'Gem_04', 0.9, 1, 0xff9ccf], [N, 'grass_leafs', 1, 3, 0x6fe3a1], [LF, 'Bottle_01', 0.8, 1]],
    cover: [[N, 'plant_flatShort', 1.1, 4, 0x37d0b5], [N, 'grass_leafs', 1, 4, 0x6fe3a1], [N, 'stone_smallA', 0.9, 2, 0xd9c49a], [LF, 'Gem_04', 0.7, 1, 0xff9ccf], [N, 'plant_bushSmall', 1, 2, 0xff7f50], [N, 'grass_leafsLarge', 1.4, 2, 0x2ec4b6]],
    giants: [[LF, 'Gem_04', 6, 3, 0xff6fae], [LF, 'Gem_01', 5, 3, 0x9b5cff], [N, 'plant_flatTall', 9, 5, 0x2ec4b6], [LF, 'Bottle_01', 5, 2], [N, 'mushroom_tanTall', 6, 3, 0xff9a76]],
    landmarks: [['pirate-kit', 'ship-wreck', 16, [0, -4]], [LF, 'Chest_01', 3.5, [8, -10]], [N, 'statue_head', 8, [-52, -10]], [N, 'statue_column', 9, [54, -14]], [N, 'statue_columnDamaged', 7, [0, -56]]],
  },
  {
    id: 'castle', name: 'Castle Keep', tag: 'Hard · sky fortress', music: 'battle',
    blurb: 'Four courtyards around the keep, with diagonal moat paths. Event tiles: the Royal Decree splits everyone\'s coins evenly.',
    event: 'decree', sky: 'clear_day_cobalt_002', fog: [0xbcd2f6, 120, 340], base: 'sky',
    grass: ['#80d055', '#5fb443'], soil: '#a08868', rock: '#9a99a3',
    walk: { style: 'stone', color: '#eee8dc', edge: '#8a8276' },
    loop: [[-12, -40], [12, -40], [12, -12], [40, -12], [40, 12], [12, 12], [12, 40], [-12, 40], [-12, 12], [-40, 12], [-40, -12], [-12, -12]],
    branches: [{ a: [40, 12], b: [12, 40], via: [[34, 34]], bias: 'lucky' }, { a: [-40, -12], b: [-12, -40], via: [[-34, -34]], bias: 'risky' }],
    groves: [[N, 'tree_oak', 8, 10], [LF, 'PineTree_01', 8, 10], [N, 'tree_detailed', 7, 8], [N, 'plant_bushDetailed', 2.2, 18], [LF, 'Barrel_01', 1.8, 6], [LF, 'Crate_01', 1.8, 4],
      ['tower-defense-kit', 'tower-round-crystals', 7, 4], [N, 'flower_purpleA', 1.2, 14], [LF, 'Table_01', 2.4, 3], ['tower-defense-kit', 'weapon-catapult', 3, 3]],
    border: [[N, 'flower_purpleB', 1, 2], [N, 'flower_redB', 1, 2], [N, 'plant_bushSmall', 1.2, 3], [LF, 'Lantern_01', 1.6, 1], [LF, 'Banner_01', 3.2, 1], [LF, 'Pillar_03', 2.6, 1]],
    cover: [[N, 'grass_large', 1, 5], [N, 'flower_purpleC', 0.9, 2], [N, 'flower_yellowC', 0.9, 2], [N, 'plant_bushSmall', 1.1, 2], [N, 'rock_smallFlatA', 0.9, 1]],
    giants: [[N, 'mushroom_redTall', 6, 3], [N, 'flower_purpleB', 4.5, 3], [N, 'flower_yellowC', 4.5, 2], [N, 'crop_pumpkin', 3.6, 3], [LF, 'RoundShield_01', 4, 2], [LF, 'Longsword_01', 6, 2]], ponds: 2,
    landmarks: [['pirate-kit', 'tower-complete-large', 18, [0, -2]], ['pirate-kit', 'tower-complete-small', 10, [26, -26]], ['pirate-kit', 'tower-complete-small', 10, [-26, -50]],
      [LF, 'Pillar_01', 7, [-26, -26]], [N, 'statue_ring', 5, [54, -4]], [N, 'statue_obelisk', 7, [-54, -4]]],
  },
  {
    id: 'speedway', name: 'Sunset Speedway', tag: 'Medium · race track', music: 'race',
    blurb: 'A long oval with an infield shortcut. Event tiles: hop in a turbo kart and zoom 8 tiles ahead.',
    event: 'turbo', sky: 'golden_hour_peach_002', fog: [0xe8b7ad, 140, 400], base: 'land',
    grass: ['#88c955', '#68ad40'], soil: '#a88a5c', rock: '#8a7f70',
    walk: { style: 'asphalt', color: '#4d5260', edge: '#e8e8e8', kerb: true },
    loop: [[-50, -14], [-30, -26], [30, -26], [50, -14], [50, 14], [30, 26], [-30, 26], [-50, 14]],
    branches: [{ a: [50, -14], b: [-50, 14], via: [[20, 0], [-20, 0]], bias: 'risky' }],
    groves: [['racing-kit', 'treeLarge', 8, 26], ['racing-kit', 'treeSmall', 5, 20], [N, 'tree_default', 7, 12], [N, 'plant_bushLarge', 2.4, 14], ['car-kit', 'race', 3.5, 4], ['car-kit', 'race-future', 3.5, 3], ['racing-kit', 'tent', 4, 4], ['car-kit', 'cone', 0.9, 14], [LF, 'Barrel_01', 1.6, 8]],
    border: [['racing-kit', 'pylon', 0.9, 3], ['car-kit', 'cone', 0.8, 2], ['racing-kit', 'flagCheckersSmall', 2, 1], ['racing-kit', 'lightRed', 1.6, 1]],
    cover: [[N, 'grass_large', 1, 5], [N, 'flower_yellowA', 0.9, 2], [N, 'plant_bushSmall', 1.1, 2], ['car-kit', 'cone', 0.7, 1], [N, 'rock_smallA', 0.8, 1]],
    giants: [['car-kit', 'race', 8, 1], ['car-kit', 'cone', 4, 3], ['racing-kit', 'flagCheckers', 8, 2], [LF, 'Medal_01', 6, 2], ['car-kit', 'wheel-racing', 4, 3]], ponds: 2,
    landmarks: [['racing-kit', 'grandStandCovered', 14, [0, -50]], ['racing-kit', 'grandStandCovered', 14, [-24, -50]], ['racing-kit', 'grandStandCovered', 14, [24, -50]], ['racing-kit', 'pitsGarage', 9, [-20, -4]], ['racing-kit', 'pitsGarage', 9, [-11, -4]], ['racing-kit', 'tentLong', 6, [22, -10]], ['racing-kit', 'billboard', 8, [0, -36]],
      ['racing-kit', 'tentRoofDouble', 6, [-8, -10]], ['racing-kit', 'flagCheckers', 5, [8, -10]], ['racing-kit', 'bannerTowerRed', 7, [-64, -4]], ['racing-kit', 'bannerTowerGreen', 7, [64, -4]]],
  },
];

// Seeded random so a board's tile layout is the same every game.
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
function weighted(r, w) { const tot = Object.values(w).reduce((a, b) => a + b, 0); let x = r() * tot; for (const [k, v] of Object.entries(w)) if ((x -= v) < 0) return k; return 'blue'; }

const SPACING = 4.3;

/** Graph only (no 3D): nodes [{ id, pos, type, next:[ids] }], plus nodes.curves (the walkway centre lines). */
export function makeGraph(board) {
  const r = rng(hash(board.id));
  const v3 = ([x, z]) => new THREE.Vector3(x, 0, z);
  const loopCurve = new THREE.CatmullRomCurve3(board.loop.map(v3), true, 'centripetal');
  const n = Math.round(loopCurve.getLength() / SPACING);
  const nodes = loopCurve.getSpacedPoints(n).slice(0, n).map((pos, i) => ({ id: i, pos, type: 'blue', next: [(i + 1) % n], loop: true }));
  nodes.curves = [loopCurve];
  const nearest = ([x, z]) => nodes.reduce((b, nd) => (nd.pos.x - x) ** 2 + (nd.pos.z - z) ** 2 < (b.pos.x - x) ** 2 + (b.pos.z - z) ** 2 ? nd : b);
  for (const nd of nodes) nd.type = weighted(r, BASE_W);
  nodes[0].type = 'start';
  nodes[Math.round(n * 0.45)].type = 'shop';
  nodes[Math.round(n * 0.2)].type = 'thief';
  nodes[Math.round(n * 0.72)].type = 'bank';
  // branches: from loop node A through via points to loop node B; A becomes a junction
  for (const br of board.branches) {
    const A = nearest(br.a), B = nearest(br.b);
    const c = new THREE.CatmullRomCurve3([A.pos, ...br.via.map(v3), B.pos], false, 'centripetal');
    nodes.curves.push(c);
    const m = Math.max(2, Math.round(c.getLength() / SPACING) - 1);
    const pts = c.getSpacedPoints(m + 1).slice(1, -1);
    const w = br.bias === 'risky' ? { ...BASE_W, red: 22, boss: 9, blue: 34, duel: 5, battle: 5 } : { ...BASE_W, lucky: 12, item: 12, blue: 40, red: 6, boss: 1 };
    let prev = A;
    pts.forEach(pos => {
      const nd = { id: nodes.length, pos, type: weighted(r, w), next: [], branch: true };
      nodes.push(nd);
      if (prev === A) A.next.push(nd.id); else prev.next = [nd.id];
      prev = nd;
    });
    prev.next = [B.id];
    if (FIXED.includes(A.type)) A.type = 'blue';
  }
  // no specials touching each other, keep it readable
  for (const nd of nodes) if (!PLAIN.includes(nd.type)) for (const id of nd.next) if (!PLAIN.includes(nodes[id].type)) nodes[id].type = 'blue';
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

// ---------- tiles ----------
const tileMats = {};
function tileMaterial(type) {
  if (!tileMats[type]) {
    const T = TILES[type];
    const map = canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = T.side; g.fillRect(0, 0, w, h);
      const grd = g.createRadialGradient(w * 0.42, h * 0.38, 10, w / 2, h / 2, w / 2);
      grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.12, T.color); grd.addColorStop(0.85, T.color); grd.addColorStop(1, T.side);
      g.fillStyle = grd; g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 4, 0, 7); g.fill();
      g.strokeStyle = '#ffffff'; g.lineWidth = 16; g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 12, 0, 7); g.stroke();
      g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 4; g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 28, 0, 7); g.stroke();
      g.fillStyle = type === 'start' ? '#1d2440' : '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const L = T.label.length; g.font = `900 ${L > 4 ? 50 : L > 2 ? 62 : 112}px system-ui, sans-serif`;
      g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowOffsetY = 6; g.shadowBlur = 4; g.fillText(T.label, w / 2, h / 2 + 6);
    });
    tileMats[type] = [
      new THREE.MeshStandardMaterial({ color: new THREE.Color(T.side).multiplyScalar(0.8), roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ map, roughness: 0.28, metalness: 0.05, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.14 }),
      new THREE.MeshStandardMaterial({ color: T.side, roughness: 0.6 }),
    ];
  }
  return tileMats[type];
}

// ---------- walkway textures ----------
export function walkTexture(w) {
  const t = canvasTex(256, 256, (g, W, H) => {
    const base = new THREE.Color(w.color);
    const shade = (k, a = 1) => { const c = base.clone().multiplyScalar(k); return `rgba(${Math.min(255, c.r * 255) | 0},${Math.min(255, c.g * 255) | 0},${Math.min(255, c.b * 255) | 0},${a})`; };
    g.fillStyle = shade(0.72); g.fillRect(0, 0, W, H);
    if (w.style === 'cobble' || w.style === 'stone') {
      const big = w.style === 'stone', rows = big ? 4 : 7, cols = big ? 3 : 5;
      for (let r = 0; r < rows; r++) for (let c = -1; c <= cols; c++) {
        const cw = W / cols, ch = H / rows, x = c * cw + (r % 2 ? cw / 2 : 0), y = r * ch;
        g.fillStyle = shade(0.88 + Math.random() * 0.22); g.beginPath();
        g.roundRect(x + 3, y + 3, cw - 6 - Math.random() * 4, ch - 6 - Math.random() * 3, big ? 6 : 14); g.fill();
        g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(x + 7, y + 6, cw * 0.4, 3);
      }
    } else if (w.style === 'planks') {
      const n = 8, ph = H / n;
      for (let i = 0; i < n; i++) {
        g.fillStyle = shade(0.85 + Math.random() * 0.25); g.fillRect(0, i * ph + 2, W, ph - 4);
        g.strokeStyle = shade(0.6, 0.5); g.lineWidth = 1.5; for (let k = 0; k < 3; k++) { g.beginPath(); const y = i * ph + 6 + Math.random() * (ph - 12); g.moveTo(0, y); g.bezierCurveTo(W / 3, y + 3, W * 2 / 3, y - 3, W, y); g.stroke(); }
        g.fillStyle = shade(0.4); for (const x of [14, W - 14]) { g.beginPath(); g.arc(x, i * ph + ph / 2, 3, 0, 7); g.fill(); }
      }
    } else if (w.style === 'sand') {
      g.fillStyle = shade(1); g.fillRect(0, 0, W, H);
      for (let i = 0; i < 3500; i++) { g.fillStyle = shade(0.8 + Math.random() * 0.35, 0.5); g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
      g.strokeStyle = shade(0.86, 0.6); g.lineWidth = 3; for (let y = 10; y < H; y += 26) { g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= W; x += 16) g.lineTo(x, y + Math.sin(x / 20) * 4); g.stroke(); }
    } else if (w.style === 'metal') {
      g.fillStyle = shade(0.95); g.fillRect(0, 0, W, H);
      g.strokeStyle = shade(0.6); g.lineWidth = 4; for (let y = 0; y <= H; y += H / 2) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H); g.stroke();
      g.fillStyle = shade(0.55); for (let y = 12; y < H; y += H / 2) for (const x of [12, W / 2 - 12, W / 2 + 12, W - 12]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); g.beginPath(); g.arc(x, y + H / 2 - 24, 4, 0, 7); g.fill(); }
      g.fillStyle = w.glow ?? '#7cf3ff'; g.globalAlpha = 0.85; g.fillRect(W / 2 - 3, 0, 6, H); g.globalAlpha = 1;
    } else if (w.style === 'asphalt') {
      g.fillStyle = shade(1); g.fillRect(0, 0, W, H);
      for (let i = 0; i < 5000; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.15)'; g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
      g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(W / 2 - 4, 20, 8, H / 2 - 40); g.fillRect(W / 2 - 4, H / 2 + 20, 8, H / 2 - 40);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function kerbTexture(w) {
  const t = canvasTex(64, 128, (g, W, H) => {
    if (w.kerb) { for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#e8e8e8' : '#e0303a'; g.fillRect(0, i * H / 4, W, H / 4); } }
    else { g.fillStyle = w.edge; g.fillRect(0, 0, W, H); for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.18})`; g.fillRect(Math.random() * W, Math.random() * H, 3, 3); } g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, H - 3, W, 3); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

/** A raised walkway strip (surface, kerbs, sides) following a curve. */
function walkway(curve, closed, mats, width, lift) {
  const len = curve.getLength(), N = Math.max(8, Math.round(len / 0.5));
  const pts = curve.getSpacedPoints(N), half = width / 2, kerbW = 0.34;
  const P = [], UV = [], IDX = [], groups = [];
  const frames = pts.map((p, i) => { const tg = curve.getTangentAt(Math.min(1, i / N)); const l = Math.hypot(tg.x, tg.z) || 1; return [p, -tg.z / l, tg.x / l]; });
  const strip = (inner, outer, yIn, yOut, uA, uB, mat) => {
    const start = IDX.length, base = P.length / 3;
    for (let i = 0; i <= N; i++) {
      const [p, nx, nz] = frames[closed && i === N ? 0 : i], v = i * len / N / width;
      P.push(p.x + nx * inner, yIn, p.z + nz * inner, p.x + nx * outer, yOut, p.z + nz * outer);
      UV.push(uA, v, uB, v);
    }
    for (let i = 0; i < N; i++) { const a = base + i * 2; IDX.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    groups.push([start, IDX.length - start, mat]);
  };
  const top = WALK_TOP + lift, kerb = top + 0.1, ki = half - kerbW;
  strip(ki, -ki, top, top, 1, 0, 0);                                   // surface
  strip(half, ki, kerb, kerb, 0, 1, 1); strip(-ki, -half, kerb, kerb, 0, 1, 1); // kerb tops
  strip(ki, ki, kerb, top, 0, 1, 1); strip(-ki, -ki, top, kerb, 0, 1, 1);       // kerb inner lips
  strip(half, half, -0.6, kerb, 0, 1, 2); strip(-half, -half, kerb, -0.6, 0, 1, 2); // outer sides
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); geo.setIndex(IDX);
  groups.forEach(([s, c, m]) => geo.addGroup(s, c, m)); geo.computeVertexNormals();
  mats.forEach(m => { m.side = THREE.DoubleSide; });
  const mesh = new THREE.Mesh(geo, mats); mesh.receiveShadow = true; return mesh;
}

// ---------- terrain ----------
function vnoise(seed) {
  const h = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453; return s - Math.floor(s); };
  const sm = t => t * t * (3 - 2 * t);
  const n = (x, z) => { const xi = Math.floor(x), zi = Math.floor(z), xf = sm(x - xi), zf = sm(z - zi);
    const a = h(xi, zi), b = h(xi + 1, zi), c = h(xi, zi + 1), d = h(xi + 1, zi + 1); return a + (b - a) * xf + (c - a) * zf + (a - b - c + d) * xf * zf; };
  return (x, z) => n(x, z) * 0.6 + n(x * 2.1, z * 2.1) * 0.28 + n(x * 4.3, z * 4.3) * 0.12;
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Distance-to-walkway lookup from dense curve samples, bucketed in a grid; plus the island outline. */
function pathField(curves) {
  const pts = []; for (const c of curves) { const n = Math.round(c.getLength() / 0.8); c.getSpacedPoints(n).forEach(p => pts.push(p)); }
  const C = 6, grid = new Map(), key = (i, j) => i * 10007 + j;
  for (const p of pts) { const k = key(Math.floor(p.x / C), Math.floor(p.z / C)); (grid.get(k) ?? grid.set(k, []).get(k)).push(p); }
  const dist = (x, z, cap = 18) => {
    const i0 = Math.floor(x / C), j0 = Math.floor(z / C), R = Math.ceil(cap / C); let best = cap * cap;
    for (let i = i0 - R; i <= i0 + R; i++) for (let j = j0 - R; j <= j0 + R; j++) { const b = grid.get(key(i, j)); if (b) for (const p of b) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) best = d; } }
    return Math.sqrt(best);
  };
  const bins = 96, far = new Float32Array(bins);
  for (const p of pts) { const b = Math.floor(((Math.atan2(p.z, p.x) / (Math.PI * 2)) + 1) % 1 * bins); far[b] = Math.max(far[b], Math.hypot(p.x, p.z)); }
  const edgeAt = new Float32Array(bins);
  for (let b = 0; b < bins; b++) { let m = 0; for (let k = -6; k <= 6; k++) m = Math.max(m, far[(b + k + bins) % bins]); edgeAt[b] = m; }
  const edge = (x, z) => { const t = ((Math.atan2(z, x) / (Math.PI * 2)) + 1) % 1 * bins, b = Math.floor(t), f = t - b; return edgeAt[b % bins] * (1 - f) + edgeAt[(b + 1) % bins] * f; };
  return { pts, dist, edge, curves };
}

function makeTerrain(board, field, low) {
  const noise = vnoise(hash(board.id) % 997);
  const base = board.base, island = base === 'sky' || base === 'space' || base === 'sea';
  const margin = base === 'sea' ? 7 : 16;
  const height = (x, z) => {
    const d = field.dist(x, z), r = Math.hypot(x, z);
    const away = smooth(3.4, 12, d);
    let h = away * (noise(x * 0.045, z * 0.045) * 4.2 - 0.6) + away * 0.4;
    if (base === 'sea') h = Math.min(h, 1.6) * 0.6 + 0.1;
    if (!island) { const far = smooth(70, 150, r); h += far * (noise(x * 0.02 + 9, z * 0.02) * 40 + 6); }
    if (island) {
      const e = field.edge(x, z) + margin + (noise(x * 0.08, z * 0.08) - 0.5) * 8;
      const out = smooth(e - 2, e + (base === 'sea' ? 10 : 4), r);
      h = h * (1 - out) + (base === 'sea' ? -3 : -46) * out;
    }
    return h;
  };
  const span = island ? Math.max(...field.pts.map(p => Math.hypot(p.x, p.z))) * 2 + margin * 2 + 50 : 520;
  const seg = Math.round((island ? 150 : 200) * (low ? 0.6 : 1));
  const geo = new THREE.PlaneGeometry(span, span, seg, seg); geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  const g0 = new THREE.Color(board.grass[0]), g1 = new THREE.Color(board.grass[1]), soil = new THREE.Color(board.soil), rock = new THREE.Color(board.rock), sand = new THREE.Color('#e6d29a'), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = height(x, z); pos.setY(i, h);
    const d = field.dist(x, z, 6);
    c.copy(g0).lerp(g1, smooth(0.35, 0.75, noise(x * 0.12 + 3, z * 0.12)));
    c.lerp(soil, (1 - smooth(1.9, 3.4, d)) * 0.8);
    if (base === 'sea') c.lerp(sand, smooth(0.5, -1.2, h));
    if (island && base !== 'sea') { const k = smooth(-0.4, -3, h); const strata = 0.82 + 0.18 * Math.sin(h * 1.6); c.lerp(rock.clone().multiplyScalar(strata * (1 - Math.min(0.5, -h / 90))), k); }
    if (!island && h > 10) c.lerp(rock, smooth(10, 30, h) * 0.5);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }));
  mesh.receiveShadow = true;
  return { mesh, height };
}

// ---------- ambient extras ----------
function cloudSprite() {
  return canvasTex(128, 128, g => { for (let i = 0; i < 9; i++) { const x = rand(30, 98), y = rand(42, 86), r = rand(16, 30); const gr = g.createRadialGradient(x, y, 2, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); } });
}
function waterTexture(hex) {
  const base = new THREE.Color(hex);
  const t = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = `#${base.getHexString()}`; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 3;
    for (let i = 0; i < 40; i++) { const x = rand(0, w), y = rand(0, h), l = rand(10, 30); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + l / 2, y - 4, x + l, y); g.stroke(); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(30, 30); return t;
}
function particles(group, world, { count, area, y0, y1, color, size, rise = 0, twinkle = false }) {
  const geo = new THREE.BufferGeometry(), p = new Float32Array(count * 3), sp = [];
  for (let i = 0; i < count; i++) { p[i * 3] = rand(-area, area); p[i * 3 + 1] = rand(y0, y1); p[i * 3 + 2] = rand(-area, area); sp.push(rand(0.5, 1.5)); }
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const mat = new THREE.PointsMaterial({ color, size, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(geo, mat); group.add(pts);
  world.onUpdate((dt, t) => {
    if (!group.visible) return;
    for (let i = 0; i < count; i++) { let y = p[i * 3 + 1] + rise * sp[i] * dt; if (y > y1) y = y0; p[i * 3 + 1] = y; p[i * 3] += Math.sin(t * sp[i] + i) * dt * 0.4; }
    geo.attributes.position.needsUpdate = true; if (twinkle) mat.opacity = 0.6 + Math.sin(t * 3) * 0.25;
  });
}

/** Merge static scenery into one mesh per material: ~950 draw calls become a few dozen. */
function bake(src, into) {
  src.updateMatrixWorld(true);
  const buckets = new Map(), rest = [];
  src.traverse(o => {
    if (!o.isMesh) return;
    if (Array.isArray(o.material) || o.isSkinnedMesh || o.isInstancedMesh) { rest.push(o); return; }
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    const key = o.material.uuid + '|' + Object.keys(g.attributes).sort().join() + '|' + !!g.index + '|' + Object.keys(g.morphAttributes).length;
    (buckets.get(key) ?? buckets.set(key, { m: o.material, gs: [] }).get(key)).gs.push(g);
  });
  for (const { m, gs } of buckets.values()) {
    const merged = gs.length > 1 ? mergeGeometries(gs) : gs[0];
    for (const g of merged ? [merged] : gs) { const mesh = new THREE.Mesh(g, m); mesh.castShadow = mesh.receiveShadow = true; into.add(mesh); }
  }
  for (const o of rest) { o.matrixWorld.decompose(o.position, o.quaternion, o.scale); into.add(o); }
}

// ---------- scenery placement ----------
async function scatter(group, board, field, height, low) {
  const avoid = [];
  const k = low ? 0.55 : 1, base = board.base, island = base !== 'land' && base !== 'seabed';
  const reach = island ? Math.max(...field.pts.map(p => Math.hypot(p.x, p.z))) + 12 : 95;
  const onLand = (x, z, m = 3) => !island || Math.hypot(x, z) < field.edge(x, z) + (base === 'sea' ? 5 : 13) - m;
  const clearOf = (x, z, r) => field.dist(x, z, r + 1) > r && !avoid.some(([ax, az, ar]) => (ax - x) ** 2 + (az - z) ** 2 < (ar + r * 0.5) ** 2);
  // tall things never stand between the camera (which looks from +z) and the walkway
  const blocks = (x, z, h, foot = 1) => h > 3 && field.pts.some(p => z > p.z && z - p.z < h * 1.7 + foot + 3 && Math.abs(p.x - x) < foot + 3.5 + h * 0.3);
  const put = (o, x, z, rot = rand(0, 6.28)) => { o.position.set(x, height(x, z), z); o.rotation.y = rot; group.add(o); avoid.push([x, z, Math.max(o.userData.size.x, o.userData.size.z) / 2]); };
  const protos = new Map();
  const get = async (kit, name) => { const key = kit + '/' + name; if (!protos.has(key)) protos.set(key, await model(kit, name).catch(() => null)); return protos.get(key); };
  const make = async ([kit, name, size, , tint], s = 1) => { const p = await get(kit, name); if (!p) return null; const o = fit(p.clone(), size * s, 'max'); if (tint) recolor(o, tint); return o; };

  // landmarks first, at their spots (nudged in a spiral until clear)
  for (const [kit, name, size, [lx, lz]] of board.landmarks ?? []) {
    const o = await make([kit, name, size]); if (!o) continue;
    const foot = Math.max(o.userData.size.x, o.userData.size.z) / 2;
    for (let t = 0; t < 160; t++) { const a = t * 2.4, r = t * 0.5, x = lx + Math.cos(a) * r, z = lz + Math.sin(a) * r;
      if (clearOf(x, z, foot + 2.4) && onLand(x, z, foot) && !blocks(x, z, o.userData.size.y, foot)) { put(o, x, z, rand(-0.4, 0.4)); break; } }
  }
  // ponds: flat-ish open spots get a little pond with a sandy rim, stones and lily pads
  const waterMat = new THREE.MeshStandardMaterial({ color: board.pondColor ?? 0x3fb6e0, roughness: 0.08, metalness: 0.2, emissive: board.pondColor ? board.pondColor : 0x000000, emissiveIntensity: board.pondColor ? 0.5 : 0 });
  const rimMat = new THREE.MeshStandardMaterial({ color: board.soil, roughness: 0.9 });
  for (let i = 0, tries = 0; i < (board.ponds ?? 0) && tries < 300; tries++) {
    const r = rand(4, 6.5), a = rand(0, 6.28), d = rand(8, reach), x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (!onLand(x, z, r + 2) || field.dist(x, z, r + 5) < r + 3.5 || avoid.some(([ax, az, ar]) => (ax - x) ** 2 + (az - z) ** 2 < (ar + r + 1) ** 2)) continue;
    const hs = Array.from({ length: 8 }, (_, k) => height(x + Math.cos(k * 0.785) * r, z + Math.sin(k * 0.785) * r)), top = Math.max(...hs), deep = top - Math.min(...hs) + 1.2;
    if (deep > 2.4) continue;
    const pond = new THREE.Mesh(new THREE.CylinderGeometry(r, r, deep, 40), waterMat); pond.position.set(x, top + 0.08 - deep / 2, z); group.add(pond);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.45, 8, 48), rimMat); rim.rotation.x = Math.PI / 2; rim.position.set(x, top + 0.1, z); group.add(rim);
    for (let k = 0; k < 10; k++) { const o = await make([N, 'stone_smallA', 1]); if (!o) break; const b = k / 10 * 6.28 + rand(-0.2, 0.2); o.position.set(x + Math.cos(b) * (r + 0.4), top, z + Math.sin(b) * (r + 0.4)); o.rotation.y = rand(0, 6.28); group.add(o); }
    if (!board.pondColor) for (let k = 0; k < 3; k++) { const o = await make([N, 'lily_large', 1.6]); if (!o) break; const b = rand(0, 6.28), q = rand(0, r - 1.5); o.position.set(x + Math.cos(b) * q, top + 0.1, z + Math.sin(b) * q); o.rotation.y = rand(0, 6.28); group.add(o); }
    avoid.push([x, z, r + 1]); i++;
  }
  // giant props: oversized mushrooms, flowers, fruit, gems... the storybook touch
  for (const entry of board.giants ?? []) for (let i = 0, tries = 0; i < Math.ceil(entry[3] * (low ? 0.7 : 1)) && tries < 60; tries++) {
    const a = rand(0, 6.28), d = rand(8, reach), x = Math.cos(a) * d, z = Math.sin(a) * d;
    const o = await make(entry, rand(0.85, 1.2)); if (!o) break;
    const foot = Math.max(o.userData.size.x, o.userData.size.z) / 2;
    if (!onLand(x, z, foot) || !clearOf(x, z, foot + 2.2) || blocks(x, z, o.userData.size.y, foot)) continue;
    put(o, x, z); i++;
  }
  // groves: small clusters away from the walkway
  for (const entry of board.groves) {
    const total = Math.ceil(entry[3] * k); let placed = 0;
    for (let c = 0; c < 80 && placed < total; c++) {
      const a = rand(0, 6.28), r = rand(6, reach), cx = Math.cos(a) * r, cz = Math.sin(a) * r;
      if (!onLand(cx, cz) || field.dist(cx, cz, 6) < 5) continue;
      const n = Math.min(total - placed, 2 + Math.floor(Math.random() * 4));
      for (let i = 0, tries = 0; i < n && tries < 16; tries++) {
        const x = cx + rand(-5, 5), z = cz + rand(-5, 5); const o = await make(entry, rand(0.8, 1.2)); if (!o) break;
        const foot = Math.max(o.userData.size.x, o.userData.size.z) / 2;
        if (!onLand(x, z, foot) || !clearOf(x, z, foot + 2.2) || blocks(x, z, o.userData.size.y, foot)) continue;
        put(o, x, z); i++; placed++;
      }
    }
  }
  // walkway borders: flowers, lamps, fences hugging the path
  const tot = board.border.reduce((a, b) => a + b[3], 0);
  for (const c of field.curves) {
    const L = c.getLength(), steps = Math.floor(L / (low ? 3.4 : 2.1));
    for (let i = 0; i < steps; i++) for (const side of [-1, 1]) {
      if (Math.random() > 0.62) continue;
      const u = (i + Math.random() * 0.5) / steps, p = c.getPointAt(u), tg = c.getTangentAt(u), off = rand(2.5, 3.3) * side;
      const x = p.x - tg.z * off, z = p.z + tg.x * off;
      if (field.dist(x, z, 3) < 2.3 || !onLand(x, z, 1)) continue;
      let w = Math.random() * tot, entry = board.border[0]; for (const b of board.border) if ((w -= b[3]) < 0) { entry = b; break; }
      const o = await make(entry, rand(0.85, 1.15)); if (!o) continue;
      if (blocks(x, z, o.userData.size.y)) continue;
      o.position.set(x, height(x, z), z); o.rotation.y = entry[1].includes('Fence') ? Math.atan2(tg.x, tg.z) + Math.PI / 2 : rand(0, 6.28); group.add(o);
    }
  }
  // ground cover: tufts, pebbles and flowers sprinkled everywhere so no patch of ground is bare
  const cover = board.cover ?? board.border, ctot = cover.reduce((a, b) => a + b[3], 0);
  for (let i = 0, tries = 0; i < (low ? 90 : 200) && tries < 900; tries++) {
    const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * reach, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!onLand(x, z, 1) || field.dist(x, z, 3) < 2.6) continue;
    let w = Math.random() * ctot, entry = cover[0]; for (const b of cover) if ((w -= b[3]) < 0) { entry = b; break; }
    const o = await make(entry, rand(0.8, 1.25)); if (!o) continue;
    o.position.set(x, height(x, z), z); o.rotation.y = rand(0, 6.28); group.add(o); i++;
  }
}

/**
 * Build the 3D board: sky, terrain island, walkway, tiles, scenery. Returns { group, nodes, tiles[], setTile(id,type), arrowsFor(id), centre, size, height }.
 */
export async function buildBoard(world, board, low) {
  const { scene } = world;
  const group = new THREE.Group(); scene.add(group);
  const nodes = makeGraph(board);

  // sky: LihFolk cubemap (Roblox order Rt Lf Up Dn Bk Ft maps to three's +x -x +y -y +z -z)
  const cube = await new Promise(res => new THREE.CubeTextureLoader().setPath(SKY + board.sky + '/').load(['Rt.jpg', 'Lf.jpg', 'Up.jpg', 'Dn.jpg', 'Bk.jpg', 'Ft.jpg'], res, undefined, () => res(null)));
  if (cube) { cube.colorSpace = THREE.SRGBColorSpace; scene.background = cube; world.sky.visible = false; }
  scene.fog = new THREE.Fog(...board.fog);
  world.hemi.intensity = board.night ? 0.75 : board.under ? 0.85 : 1.0;
  world.sun.intensity = board.night ? 1.0 : board.under ? 1.3 : 2.1;
  world.sun.color.set(board.night ? 0xb8c4ff : board.under ? 0xb3f9ea : board.sky.startsWith('golden') ? 0xffd9a8 : 0xfff1d6);

  const field = pathField(nodes.curves);
  const { mesh: terrain, height } = makeTerrain(board, field, low); group.add(terrain);
  await ambient(group, world, board, field, low);

  // walkways
  const w = board.walk, wtex = walkTexture(w), ktex = kerbTexture(w);
  const wmats = [new THREE.MeshStandardMaterial({ map: wtex, roughness: w.style === 'metal' ? 0.45 : 0.85, metalness: w.style === 'metal' ? 0.4 : 0 }),
    new THREE.MeshStandardMaterial({ map: ktex, roughness: 0.8 }), new THREE.MeshStandardMaterial({ color: new THREE.Color(w.edge).multiplyScalar(0.7), roughness: 0.9 })];
  if (w.style === 'metal') { wmats[0].emissive = new THREE.Color(0xffffff); wmats[0].emissiveMap = wtex; wmats[0].emissiveIntensity = 0.12; }
  nodes.curves.forEach((c, i) => group.add(walkway(c, i === 0, wmats, 3.1, i * 0.004)));

  // tiles: a space set into the walkway, a little raised, label facing the camera
  const tileGeo = new THREE.CylinderGeometry(1.32, 1.4, 0.16, 40);
  const tiles = nodes.map(nd => {
    const t = new THREE.Mesh(tileGeo, tileMaterial(nd.type));
    t.position.copy(nd.pos); t.position.y = TILE_TOP - 0.08; t.rotation.y = TILE_ROT;
    t.receiveShadow = true; t.userData.node = nd.id; group.add(t); return t;
  });
  const setTile = (id, type) => { nodes[id].type = type; tiles[id].material = tileMaterial(type); };

  // painted chevrons on the walkway between spaces, pointing the way round
  const chev = new THREE.Shape([new THREE.Vector2(-0.55, -0.25), new THREE.Vector2(0, 0.3), new THREE.Vector2(0.55, -0.25), new THREE.Vector2(0.55, 0.05), new THREE.Vector2(0, 0.6), new THREE.Vector2(-0.55, 0.05)]);
  const chevGeo = new THREE.ShapeGeometry(chev); chevGeo.rotateX(-Math.PI / 2);
  const links = nodes.flatMap(nd => nd.next.map(nx => [nd.pos, nodes[nx].pos]));
  const arrows = new THREE.InstancedMesh(chevGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false }), links.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  links.forEach(([a, b], i) => { const d = b.clone().sub(a); q.setFromAxisAngle(up, Math.atan2(-d.x, -d.z)); m4.compose(a.clone().lerp(b, 0.5).setY(WALK_TOP + 0.03), q, one); arrows.setMatrixAt(i, m4); });
  group.add(arrows);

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

  const deco = new THREE.Group(); await scatter(deco, board, field, height, low); bake(deco, group);

  const box = new THREE.Box3(); nodes.forEach(nd => box.expandByPoint(nd.pos));
  return { group, nodes, tiles, setTile, arrowsFor, centre: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()), height };
}

/** Water, clouds below the island, space dust, bubbles, fireflies. */
async function ambient(group, world, board, field, low) {
  if (board.base === 'sea') {
    const water = new THREE.Mesh(new THREE.CircleGeometry(700, 64), new THREE.MeshStandardMaterial({ color: 0xffffff, map: waterTexture(board.water), roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.9 }));
    water.rotation.x = -Math.PI / 2; water.position.y = -0.35; group.add(water);
    world.onUpdate((dt, t) => { if (group.visible) { water.material.map.offset.set(t * 0.004, t * 0.003); water.position.y = -0.35 + Math.sin(t * 0.8) * 0.05; } });
    for (const [kit, name, size, count] of board.sea ?? []) { const p = await model(kit, name).catch(() => null); if (!p) continue; for (let i = 0; i < count; i++) { const o = fit(p.clone(), size); const a = rand(0, 6.28), r = rand(80, 140); o.position.set(Math.cos(a) * r, -0.6, Math.sin(a) * r); o.rotation.y = rand(0, 6.28); group.add(o); } }
  }
  if (board.base === 'sky') {
    const mat = new THREE.SpriteMaterial({ map: cloudSprite(), transparent: true, depthWrite: false, fog: false, opacity: 0.95 });
    const clouds = new THREE.Group(); group.add(clouds);
    for (let i = 0; i < (low ? 26 : 50); i++) { const s = new THREE.Sprite(mat); const a = rand(0, 6.28), r = rand(40, 190); s.position.set(Math.cos(a) * r, rand(-34, -14), Math.sin(a) * r); const sc = rand(30, 70); s.scale.set(sc, sc * 0.55, 1); clouds.add(s); }
    const floor = new THREE.Mesh(new THREE.CircleGeometry(900, 48), new THREE.MeshBasicMaterial({ color: 0xf4f8ff, fog: false })); floor.rotation.x = -Math.PI / 2; floor.position.y = -40; group.add(floor);
    world.onUpdate(dt => { if (group.visible) clouds.rotation.y += dt * 0.006; });
  }
  if (board.base === 'space') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(field.edge(1, 0) + 26, 0.5, 8, 120), new THREE.MeshBasicMaterial({ color: 0x7cf3ff, toneMapped: false, transparent: true, opacity: 0.6 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = -2; group.add(ring);
    const planet = new THREE.Mesh(new THREE.SphereGeometry(60, 48, 24), new THREE.MeshStandardMaterial({ color: 0xff8a5c, roughness: 0.9, emissive: 0x3a1206, fog: false })); planet.position.set(-220, -40, -260); group.add(planet);
    particles(group, world, { count: 260, area: 120, y0: -30, y1: 30, color: 0xbfd7ff, size: 0.35, twinkle: true });
    for (const [kit, name, size, count] of board.floaters ?? []) { const p = await model(kit, name).catch(() => null); if (!p) continue; for (let i = 0; i < count; i++) { const o = fit(p.clone(), size * rand(0.6, 1.3)); const a = rand(0, 6.28), r = rand(80, 140); o.position.set(Math.cos(a) * r, rand(-10, 18), Math.sin(a) * r); group.add(o); const sp = rand(0.1, 0.4); world.onUpdate((dt, t) => { o.rotation.x += dt * sp; o.rotation.y += dt * sp * 0.7; o.position.y += Math.sin(t + i) * dt * 0.3; }); } }
  }
  if (board.under) particles(group, world, { count: 220, area: 70, y0: 0, y1: 26, color: 0xdaf7ff, size: 0.3, rise: 1.6 });
  if (board.night) particles(group, world, { count: 80, area: 50, y0: 1, y1: 6, color: 0xfff0a0, size: 0.4, twinkle: true });
}

/** Minigame arena dressing: the board's ground and scenery around a flat round plaza (radius 44). */
export async function dressArena(group, world, board, low) {
  const ring = new THREE.CatmullRomCurve3(Array.from({ length: 24 }, (_, i) => { const a = i / 24 * Math.PI * 2; return new THREE.Vector3(Math.cos(a) * 44, 0, Math.sin(a) * 44); }), true);
  const field = { ...pathField([ring]), dist: (x, z) => Math.max(0, Math.hypot(x, z) - 44) };
  const base = board.base === 'sea' ? 'sea' : board.base === 'seabed' ? 'seabed' : 'land';
  const { mesh, height } = makeTerrain({ ...board, id: board.id + '-arena', base }, field, low);
  mesh.position.y = -0.55; group.add(mesh);
  if (board.base !== 'sky') await ambient(group, world, board, field, low);
  const k = low ? 0.5 : 1;
  for (const [kit, name, size, count, tint] of board.groves.slice(0, 6)) {
    const p = await model(kit, name).catch(() => null); if (!p) continue;
    for (let i = 0; i < Math.ceil(count * k); i++) { const a = rand(0, 6.28), r = rand(50, 85), x = Math.cos(a) * r, z = Math.sin(a) * r; const o = fit(p.clone(), size * rand(0.9, 1.3), 'max'); if (tint) recolor(o, tint); o.position.set(x, height(x, z) - 0.55, z); o.rotation.y = rand(0, 6.28); group.add(o); }
  }
}
