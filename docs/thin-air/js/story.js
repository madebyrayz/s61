// ─────────────────────────────────────────────────────────────────────────────
// story.js — the AI as a little set designer.
//
// In 3D mode, after every new drawing (or on S), it looks at EVERYTHING drawn together
// and asks: "what story could this be?" A butterfly, grass, a tree and a chair
// become "a sunny afternoon in the garden". Then it:
//   1. arranges the objects to tell that story (the chair under the tree, the
//      butterfly circling it, the sun up in the corner),
//   2. adds what the story is missing (a sun, grass, stars, seaweed…),
//   3. sets the mood: falling leaves, rising bubbles, twinkling stars, the
//      colour of the light,
//   4. writes a one-line caption.
//
// It's a set of story TEMPLATES with simple rules, so it runs instantly and
// offline. When the local server has Claude, Claude then writes a freer title
// and caption (and may change the mood); see tellStory() in main.js.
// ─────────────────────────────────────────────────────────────────────────────

import { objects, spawnModel, placeAt, setAtmosphere, setLight, floorY, worldSize } from './world3d.js';

// what kind of thing is each label?
const TAGS = {
  nature: 'tree palm_tree bush flower house_plant grass cactus mushroom leaf broccoli garden',
  insect: 'butterfly bee mosquito',
  furniture: 'chair table bed couch floor_lamp',
  day: 'sun cloud rainbow umbrella',
  night: 'moon star candle lantern light_bulb',
  water: 'fish whale shark dolphin octopus crab lobster sea_turtle sailboat speedboat canoe cruise_ship submarine mermaid',
  building: 'house barn church castle hospital skyscraper tent lighthouse windmill',
  vehicle: 'car truck bus van police_car ambulance firetruck pickup_truck school_bus tractor bicycle motorbike train bulldozer',
  farm: 'cow pig sheep horse duck barn fence tractor',
  pet: 'cat dog rabbit mouse teddy-bear',
  air: 'airplane helicopter hot_air_balloon bird parrot owl parachute',
  snow: 'snowman snowflake',
  food: 'cup coffee_cup mug cake birthday_cake apple pear ice_cream donut teapot wine_glass',
};
const tagsOf = {};
for (const [t, list] of Object.entries(TAGS)) for (const l of list.split(' ')) (tagsOf[l] ??= []).push(t);

const nice = (o) => o.label.replace(/_/g, ' ');
const a = (o) => (/^[aeiou]/.test(o.label) ? 'an ' : 'a ') + nice(o);
const listOf = (os) => os.length === 1 ? a(os[0]) : os.slice(0, -1).map(a).join(', ') + ' and ' + a(os[os.length - 1]);

// ── the stories ──────────────────────────────────────────────────────────────
// score(t) = how well this story fits (t = counts per tag)
const STORIES = [
  {
    id: 'garden', title: 'A sunny afternoon in the garden',
    score: (t) => t.nature * 2 + t.insect * 2 + t.furniture * 1.5 + t.day + t.pet,
    mood: { motes: 'leaf', moteCol: '#ffb347', light: [0xfff1d6, 0x5a6a45, 0xffd9a0, 1.1] },
    add: (t, has) => [!has('sun') && ['sun', 'sky-left', 70, '#ffd23f'], t.nature < 3 && ['grass', 'front', 46, '#5fd17a'], t.nature < 2 && ['flower', 'front', 60, '#ff5a4e']],
    line: (g) => [
      g.furniture[0] && g.nature[0] ? `The ${nice(g.furniture[0])} rests in the shade of the ${nice(g.focal)}` : `The ${nice(g.focal)} stands in the middle of the garden`,
      g.insect[0] ? `${a(g.insect[0])} drifts around it` : null,
      g.pet[0] ? `${a(g.pet[0])} naps nearby` : null,
      'and leaves fall in the warm light.'],
  },
  {
    id: 'night', title: 'A quiet starry night',
    score: (t) => t.night * 3 + t.building * 0.5 + t.snow,
    mood: { motes: 'spark', moteCol: '#fff6c2', light: [0x8fa6ff, 0x1c2140, 0xbfd0ff, 0.75] },
    add: (t, has) => [!has('moon') && ['moon', 'sky-right', 70, '#fff6c2'], ['star', 'sky', 28, '#fff6c2'], ['star', 'sky', 22, '#fff6c2'], ['star', 'sky', 26, '#fff6c2']],
    line: (g) => [`The moon rises over ${g.others.length ? listOf(g.others.slice(0, 2)) : 'the sleeping world'}`, 'and the stars blink awake.'],
  },
  {
    id: 'sea', title: 'Under the sea',
    score: (t) => t.water * 3,
    mood: { motes: 'bubble', moteCol: '#bfe9ff', light: [0x9fdcff, 0x1d4a66, 0xa8e6ff, 0.9] },
    add: (t) => [['grass', 'front', 60, '#5fd17a'], t.water < 3 && ['fish', 'mid', 50, '#ff9b6a']],
    line: (g) => [`${listOf(g.water.slice(0, 2)).replace(/^a/, 'A')} glide through the blue`, 'while bubbles rise to the light.'],
    allWater: true,
  },
  {
    id: 'village', title: 'A little village',
    score: (t) => t.building * 3 + t.vehicle + t.nature * 0.5,
    mood: { motes: null, light: [0xffffff, 0x50586a, 0xfff0d8, 1] },
    add: (t, has) => [!has('cloud') && ['cloud', 'sky-right', 80, '#ffffff'], t.nature < 1 && ['tree', 'back', 120, '#5fd17a']],
    line: (g) => [`${a(g.building[0]).replace(/^a/, 'A')} sits at the heart of the village`, g.vehicle[0] ? `${a(g.vehicle[0])} drives down the lane` : null, g.nature[0] ? `trees lean in close` : null, 'and the day goes by slowly.'],
  },
  {
    id: 'road', title: 'A road trip',
    score: (t) => t.vehicle * 3 + t.day * 0.5,
    mood: { motes: null, light: [0xffffff, 0x50586a, 0xffe8c0, 1.05] },
    add: (t, has) => [['mountain', 'far', 220, '#b07bff'], !has('sun') && ['sun', 'sky-left', 70, '#ffd23f'], ['tree', 'back', 100, '#5fd17a']],
    line: (g) => [`${a(g.vehicle[0]).replace(/^a/, 'A')} heads off toward the mountains`, 'windows down, sun up.'],
  },
  {
    id: 'sky', title: 'Up in the clouds',
    score: (t) => t.air * 3 + t.day,
    mood: { motes: null, light: [0xeaf4ff, 0x6a7a90, 0xffffff, 1.1] },
    add: (t, has) => [['cloud', 'sky-right', 90, '#ffffff'], ['cloud', 'sky-left', 70, '#ffffff']],
    line: (g) => [`${a(g.air[0]).replace(/^a/, 'A')} loops between the clouds`, 'high above everything.'],
  },
  {
    id: 'farm', title: 'Morning on the farm',
    score: (t) => t.farm * 3 + t.nature * 0.5,
    mood: { motes: null, light: [0xfff4e0, 0x5d6b40, 0xffe2b0, 1.05] },
    add: (t, has) => [!has('fence') && ['fence', 'back', 120, '#ffd23f'], !has('sun') && ['sun', 'sky-left', 70, '#ffd23f']],
    line: (g) => [`${listOf(g.farm.slice(0, 2)).replace(/^a/, 'A')} wander by the fence`, 'as the farm wakes up.'],
  },
  {
    id: 'room', title: 'A cozy room',
    score: (t) => t.furniture * 2.5 + t.food * 2,
    mood: { motes: 'spark', moteCol: '#ffd9a0', light: [0xffe2c0, 0x4a3a30, 0xffc890, 1] },
    add: (t, has) => [!has('candle') && !has('floor_lamp') && ['candle', 'mid', 60, '#ffd23f']],
    line: (g) => [`${a(g.furniture[0] || g.food[0]).replace(/^a/, 'A')} waits by the warm light`, 'it smells like tea.'],
  },
  {
    id: 'snow', title: 'The first snow',
    score: (t) => t.snow * 3,
    mood: { motes: 'snow', moteCol: '#ffffff', light: [0xe6f0ff, 0x8090a8, 0xffffff, 1] },
    add: () => [['tree', 'back', 120, '#ffffff']],
    line: (g) => [`${a(g.snow[0]).replace(/^a/, 'A')} stands very still`, 'while the snow comes down.'],
  },
];
const FALLBACK = {
  id: 'world', title: 'A small world',
  mood: { motes: 'spark', moteCol: '#ffffff', light: [0xffffff, 0x50586a, 0xffffff, 1] },
  add: (t, has) => [!has('sun') && ['sun', 'sky-left', 60, '#ffd23f']],
  line: (g) => [`${listOf(g.all.slice(0, 3)).replace(/^a/, 'A')} meet for the first time`, 'in a world drawn out of thin air.'],
};

// ── moods: the light and the little things in the air ───────────────────────
// (voice commands like "make it night" and Claude's stories use these too)
const MOODS = Object.fromEntries([...STORIES, FALLBACK].map((st) => [st.id, st.mood]));
MOODS.day = { motes: null, light: [0xffffff, 0x50586a, 0xfff0d8, 1.05] };
export const moodNames = Object.keys(MOODS);
export function setMood(id) {
  const m = MOODS[id];
  if (!m) return false;
  setAtmosphere(null);   // no extra particles: only what was drawn is on screen
  setLight(...m.light);
  return true;
}

// ── compose ──────────────────────────────────────────────────────────────────
// Returns { title, caption, mood, labels } after arranging the scene.
let lastStory = '';
export function composeStory({ props = false } = {}) {   // props: add a sun, stars… (off: only what was drawn)
  const { W, H } = worldSize();
  const drawn = objects.filter((o) => !o.added);
  if (!drawn.length) return null;

  const t = Object.fromEntries(Object.keys(TAGS).map((k) => [k, 0]));
  const g = Object.fromEntries(Object.keys(TAGS).map((k) => [k, []]));
  for (const o of drawn) for (const tag of tagsOf[o.label] || []) { t[tag]++; g[tag].push(o); }
  let story = FALLBACK, best = 0.5;
  for (const s of STORIES) { const sc = s.score(t); if (sc > best) { best = sc; story = s; } }

  // the FOCAL object: the biggest thing that stands on the ground (or just the biggest)
  // (big, grounded things first: a castle or a tree before a chair or grass)
  const RANK = ['castle', 'church', 'house', 'barn', 'lighthouse', 'windmill', 'skyscraper', 'tree', 'palm_tree', 'tent', 'mountain', 'snowman', 'table', 'bed', 'couch', 'car', 'bus', 'train'];
  const rank = (o) => { const i = RANK.indexOf(o.label); return i < 0 ? 99 : i; };
  const byBig = [...drawn].sort((p, q) => rank(p) - rank(q) || q.size - p.size);
  g.focal = byBig.find((o) => o.place === 'ground') || byBig[0];
  g.all = drawn;
  g.others = drawn.filter((o) => !(tagsOf[o.label] || []).includes('night'));

  // The scene keeps evolving with every new drawing. If the story changed, what
  // the old story added (its sun, its stars…) goes away; if it's the same
  // story, those stay where they are instead of popping in again.
  const same = !props || (story.id === lastStory && objects.some((o) => o.added));
  if (!same && props) for (const o of [...objects]) if (o.added) { const i = objects.indexOf(o); if (i >= 0) { objects.splice(i, 1); o.holder.parent?.remove(o.holder); } }
  lastStory = story.id;

  // 1. arrange: focal in the middle and a bit back, others around it
  // one scale for the whole scene: however big or small each doodle was drawn,
  // things end up a similar, comfortable size (the hero a bit bigger), times
  // whatever you asked for by voice ("make the cat bigger")
  const tall = (o) => Math.max(40, o.model ? o.model.half * 2 : 0, o.size * 1.2);   // its size on screen now (px)
  const fit = (o, px) => Math.min(1.6, Math.max(0.3, px / tall(o))) * (o.userGrow || 1);
  // (the more things there are, the smaller each one, so they all fit on stage)
  const crowd = Math.min(1, Math.sqrt(6 / Math.max(1, drawn.length)));
  for (const o of drawn) o.grow = fit(o, Math.min(W, H) * 0.24 * crowd);
  g.focal.grow = fit(g.focal, Math.min(W, H) * 0.4 * crowd);   // the hero of the story
  placeAt(g.focal, 0, -260);
  const rest = drawn.filter((o) => o !== g.focal);
  let left = -1, slot = 0;
  for (const o of rest) {
    const tags = tagsOf[o.label] || [];
    if (story.allWater) { placeAt(o, (Math.random() - 0.5) * W * 0.6, -Math.random() * 300, 'water'); o.home.y = floorY() + H * (0.15 + Math.random() * 0.45); continue; }
    if (o.place === 'sky' || tags.includes('day') || tags.includes('night') || tags.includes('air')) {
      // things in the sky: spread across the top
      const x = left * W * (0.18 + 0.12 * (slot % 3)); left = -left; slot++;
      placeAt(o, x, -200 - Math.random() * 200, 'sky');
      o.home.y = H / 2 - H * (0.14 + Math.random() * 0.12);
      if (tags.includes('insect') || tags.includes('air')) o.orbit = tags.includes('insect') ? g.focal : null;
      continue;
    }
    if (tags.includes('insect')) { o.orbit = (g.nature.find((n) => n !== g.focal) || g.focal); o.place = 'sky'; continue; }
    if (tags.includes('furniture') || tags.includes('pet') || tags.includes('food')) {
      // close to the focal object, in front of it: "under the tree"
      const side = slot++ % 2 ? 1 : -1;
      placeAt(o, g.focal.home.x + side * (g.focal.size * 0.9 + o.size * 0.6), g.focal.home.z + 160, 'ground');
      continue;
    }
    if (tags.includes('vehicle')) { placeAt(o, (Math.random() - 0.5) * W * 0.5, 80, 'ground'); continue; }
    // everything else on the ground, spread left and right, some further back
    const x = left * W * (0.22 + 0.08 * (slot % 3)); left = -left; slot++;
    placeAt(o, x, -60 - (slot % 3) * 140, o.place === 'stay' ? 'ground' : o.place);
  }

  // 2. add what the story is missing
  const has = (l) => drawn.some((o) => o.label === l);
  const spots = {
    'sky-left': () => ({ x: -W * 0.33, y: H / 2 - H * 0.16, z: -300 }),
    'sky-right': () => ({ x: W * 0.32, y: H / 2 - H * 0.2, z: -350 }),
    sky: () => ({ x: (Math.random() - 0.5) * W * 0.9, y: H / 2 - H * (0.08 + Math.random() * 0.22), z: -400 - Math.random() * 300 }),
    front: () => ({ x: (Math.random() - 0.5) * W * 0.7, y: 0, z: 120 }),
    mid: () => ({ x: (Math.random() - 0.5) * W * 0.6, y: 0, z: -100 }),
    back: () => ({ x: (Math.random() < 0.5 ? -1 : 1) * W * (0.3 + Math.random() * 0.1), y: 0, z: -600 }),
    far: () => ({ x: (Math.random() - 0.5) * W * 0.4, y: 0, z: -1400 }),
  };
  for (const item of same ? [] : story.add(t, has)) {
    if (!item) continue;
    const [label, where, size, col] = item;
    const at = spots[where]();
    const o = spawnModel(label, at, size, col);
    if (where.startsWith('sky')) { o.place = 'sky'; o.home.y = at.y; }
    else placeAt(o, at.x, at.z, story.allWater ? 'water' : 'ground');
    if (label === 'grass' || label === 'flower') { const o2 = spawnModel(label, spots.front(), size * 0.8, col); placeAt(o2, o2.home.x, 140, 'ground'); }
  }

  // 3. the mood
  setMood(story.id);

  // 4. the caption
  const caption = story.line(g).filter(Boolean).join(', ');
  return { title: story.title, caption: caption.charAt(0).toUpperCase() + caption.slice(1), mood: story.id, labels: drawn.map((o) => o.label) };
}
