// ─────────────────────────────────────────────────────────────────────────────
// world3d.js — the crayon world. Everything you draw becomes real 3D here.
//
// We use three.js, the most common 3D library for the web. It needs three
// things: a SCENE (the world), a CAMERA (your eye), and a RENDERER (paints
// the camera's view onto a <canvas>, using the graphics chip).
//
//   • while you draw, each line is a thick 3D TUBE, like a crayon in the air
//   • pinch with both hands and pull: a RIBBON of rungs between your hands
//   • when a drawing is finished the AI names it, and your doodle MORPHS into
//     a 3D model of that thing (models3d.js), drawn in your crayon colour.
//     Then the AI puts it where it belongs in the scene: houses, trees and
//     animals walk down to the ground, suns and birds float up to the sky,
//     and it comes alive (birds fly and flap, cars drive with spinning
//     wheels, trees sway…). Pinch a finished 3D object to pick it up and move
//     it; your raw doodle lines can't be moved.
//
// The 3D camera is set up to match the flat ink camera in ink.js exactly, so a
// point drawn under your fingertip appears under your fingertip in 3D too.
// ─────────────────────────────────────────────────────────────────────────────

import * as THREE from '../lib/three.module.min.js';
import { actSound, soundscape } from './sounds.js';
import { view } from './ink.js';
import { solidModel, buildSpec, pebble, hasRecipe } from './solids.js';

// Crayon colours: one per person by default (yellow, red, blue, green, purple)
export const CRAYONS = ['#ffd23f', '#ff5a4e', '#4aa8ff', '#5fd17a', '#b07bff', '#ffffff'];

export const objects = [];        // finished drawings living in the world
let renderer, scene, camera, hemi, sunLight;
let W = 1, H = 1;
const RADIUS = 5;                 // tube thickness (px on the screen plane)

// ── setup ────────────────────────────────────────────────────────────────────
export function initWorld(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(1.5, devicePixelRatio || 1));   // keep cool
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 10, 30000);

  // light: soft sky light from above plus one "sun", so tubes look round
  hemi = new THREE.HemisphereLight(0xffffff, 0x50586a, 1.7);
  scene.add(hemi);
  sunLight = new THREE.DirectionalLight(0xffffff, 2.2);
  sunLight.position.set(-0.6, 1, 1.1);
  scene.add(sunLight);
  resizeWorld();
}

// The floor: a faint grid going back into the distance, so the scene has a
// ground for things to stand on.
let floor = null;
export const floorY = () => -H / 2 + H * 0.12;
function makeFloor() {
  if (floor) { scene.remove(floor); floor.geometry.dispose(); }
  floor = new THREE.GridHelper(Math.max(W, H) * 6, 36, 0xffffff, 0xffffff);
  floor.material.transparent = true; floor.material.opacity = 0.09; floor.material.depthWrite = false;
  floor.position.set(0, floorY(), -Math.max(W, H) * 2.4);
  scene.add(floor);
}

// Match the ink camera: same focal length → same perspective.
export function resizeWorld() {
  if (!renderer) return;
  W = innerWidth; H = innerHeight;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  camera.fov = (2 * Math.atan(H / 2 / view.f) * 180) / Math.PI;
  camera.position.set(0, 0, view.f);
  camera.updateProjectionMatrix();
  makeFloor();
}

// ink point {x, y (screen px), z (depth)} → 3D point (y goes UP in 3D)
const toV = (p) => new THREE.Vector3(p.x - W / 2, H / 2 - p.y, p.z);
// 3D point → screen px
const tmp = new THREE.Vector3();
function toScreen(v) {
  tmp.copy(v).project(camera);
  return { x: (tmp.x + 1) / 2 * W, y: (1 - tmp.y) / 2 * H };
}

// ── materials (one per colour, shared) ───────────────────────────────────────
const mats = {};
const matOf = (col) => (mats[col] ??= new THREE.MeshStandardMaterial({ color: col, roughness: 0.55, metalness: 0.0 }));

// ── tubes ────────────────────────────────────────────────────────────────────
// A tube follows a smooth curve through the points (Catmull-Rom = a curve that
// passes through every point). We thin out long strokes first to keep it fast.
const capGeo = new THREE.SphereGeometry(1, 10, 8);
function tubeMesh(pts3, col, r = RADIUS) {
  const group = new THREE.Group();
  let p = pts3;
  if (p.length > 90) { const k = p.length / 90; p = Array.from({ length: 90 }, (_, i) => pts3[Math.floor(i * k)]).concat([pts3[pts3.length - 1]]); }
  if (p.length >= 2) {
    const curve = new THREE.CatmullRomCurve3(p);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, Math.min(240, p.length * 3), r, 8, false), matOf(col)));
  }
  // round caps at both ends, like the tip of a crayon line
  for (const q of [p[0], p[p.length - 1]]) {
    const cap = new THREE.Mesh(capGeo, matOf(col));
    cap.position.copy(q); cap.scale.setScalar(r);
    group.add(cap);
  }
  return group;
}

// Strokes being drawn right now are re-built when they grow.
// key = the stroke array itself → { mesh, n (points when built) }
const live = new Map();

// ── ribbons (two-handed drawing) ─────────────────────────────────────────────
// A ribbon is a row of thin rods ("rungs"), one from hand to hand, added as
// you move. All rods share one cylinder shape; each just gets a position,
// direction and length.
const rodGeo = new THREE.CylinderGeometry(1, 1, 1, 6);
const UP = new THREE.Vector3(0, 1, 0);
function rodMesh(a, b, col) {
  const A = toV(a), B = toV(b);
  const m = new THREE.Mesh(rodGeo, matOf(col));
  const d = B.clone().sub(A), len = d.length() || 1;
  m.position.copy(A).add(B).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
  m.scale.set(2.2, len, 2.2);
  return m;
}

// Called every frame with everything that is still being drawn:
//   items = [{ s: strokeArray (ink points), col }]  and  ribbons = [{ r, col }]
export function syncLive(items, ribbons) {
  const keep = new Set();
  for (const { s, col } of items) {
    keep.add(s);
    let e = live.get(s);
    if (e && e.n === s.length && e.col === col) continue;
    if (e) { scene.remove(e.mesh); dispose(e.mesh); }
    if (s.length < 1) continue;
    const mesh = tubeMesh(s.map(toV), col);
    scene.add(mesh);
    live.set(s, { mesh, n: s.length, col });
  }
  for (const { r, col } of ribbons) {
    keep.add(r);
    let e = live.get(r);
    if (!e) { e = { mesh: new THREE.Group(), n: 0, col }; scene.add(e.mesh); live.set(r, e); }
    while (e.n < r.length) { const { a, b } = r[e.n++]; e.mesh.add(rodMesh(a, b, col)); }
  }
  for (const [k, e] of live) if (!keep.has(k)) { scene.remove(e.mesh); dispose(e.mesh); live.delete(k); }
}

function dispose(obj) {
  obj.traverse((o) => { if (o.geometry && o.geometry !== capGeo && o.geometry !== rodGeo && !o.geometry.userData.shared) o.geometry.dispose(); });
}

// ── finished drawings become objects ─────────────────────────────────────────
// How each kind of thing moves (by what the AI recognised):
const MOVES = {
  fly: 'bird butterfly bee mosquito owl parrot duck swan flamingo bat dragon angel airplane helicopter hot_air_balloon parachute flying_saucer cloud',
  swim: 'fish shark whale dolphin octopus crab lobster sea_turtle mermaid submarine snorkel',
  drive: 'car truck bus van pickup_truck police_car firetruck ambulance school_bus train tractor bulldozer bicycle motorbike skateboard sailboat speedboat canoe cruise_ship roller_coaster',
  spin: 'star sun snowflake wheel donut clock compass ceiling_fan fan windmill bottlecap circle hurricane tornado',
  sway: 'tree palm_tree flower house_plant grass cactus bush leaf broccoli mushroom candle lantern streetlight floor_lamp',
  bounce: 'basketball soccer_ball baseball apple pear blueberry strawberry watermelon pineapple frog rabbit kangaroo',
  walk: 'cat dog horse cow pig sheep lion tiger bear elephant giraffe zebra camel rhinoceros monkey panda mouse hedgehog squirrel raccoon snail ant spider scorpion snake crocodile penguin teddy-bear',
  // things that stand still and only breathe: buildings, furniture, snowmen, mountains…
  still: 'snowman house barn church castle hospital skyscraper tent lighthouse fence door ladder chair table bed couch mountain bench vase bucket cake birthday_cake television laptop piano',
};
const moveOf = {};
for (const [m, list] of Object.entries(MOVES)) for (const l of list.split(' ')) moveOf[l] = m;

// Where things belong in the scene
const PLACE = {
  sky: 'sun moon star cloud rainbow bird duck parrot owl swan flamingo butterfly bee mosquito airplane helicopter hot_air_balloon lightning snowflake parachute flying_saucer dragon angel bat',
  water: 'fish shark whale dolphin octopus crab sea_turtle sailboat speedboat canoe cruise_ship submarine',
  ground: 'house barn church castle hospital skyscraper tent lighthouse windmill fence door ladder tree palm_tree bush flower house_plant cactus mushroom grass chair table bed couch car truck bus van police_car ambulance firetruck pickup_truck school_bus tractor bulldozer bicycle motorbike train snowman mountain cat dog horse cow pig sheep lion tiger bear elephant giraffe zebra camel rhinoceros monkey panda mouse rabbit squirrel raccoon kangaroo hedgehog teddy-bear penguin cake birthday_cake bucket vase candle',
};
const placeOf = {};
for (const [k, list] of Object.entries(PLACE)) for (const l of list.split(' ')) placeOf[l] = k;

// ── the 3D model of a recognised drawing ────────────────────────────────────
// Where a model comes from, best first:
//   1. Claude's version (if the local server has Claude and has made one)
//   2. our own low-poly recipe (solids.js), instant and offline
//   3. your doodle puffed up into a soft pebble (things we have no model for)
const aiSpecs = {};               // label → spec JSON from Claude (also cached on disk by server.py)
const aiPending = {};             // label → Promise
export const ai = { ready: false, always: false, model: '', cached: new Set(), story: '' };
fetch('api/status').then((r) => (r.ok ? r.json() : null)).then((st) => {
  if (!st) return;
  ai.cached = new Set(st.cached || []);       // models Claude made earlier (work offline)
  // with Claude on, Claude builds every model fresh for its scene (recipes show first, then swap)
  if (st.ai) { ai.ready = true; ai.always = true; ai.model = st.model; document.body.classList.add('ai-ready', 'ai-always'); }
}).catch(() => {});

function askClaude(label, image) {
  if (aiSpecs[label]) return Promise.resolve(aiSpecs[label]);
  return (aiPending[label] ??= fetch('api/model', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label, image }),
  }).then((r) => (r.ok ? r.json() : null)).then((spec) => {
    delete aiPending[label];
    if (spec && spec.parts) aiSpecs[label] = spec;
    return aiSpecs[label] || null;
  }).catch(() => { delete aiPending[label]; return null; }));
}
// A fresh model just for this object, made for this scene and story
function askClaudeFresh(o, image) {
  const scene = objects.filter((q) => !q.added).map((q) => q.label);
  return fetch('api/model', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: o.label, image, fresh: true, scene, story: ai.story }),
  }).then((r) => (r.ok ? r.json() : null)).then((spec) => (spec && spec.parts ? spec : null)).catch(() => null);
}

// Fit a unit model to a doodle of size dw × dh (px): same area on screen.
function fitModel(m, dw, dh) {
  const bb = new THREE.Box3().setFromObject(m.group);
  const mw = Math.max(0.05, bb.max.x - bb.min.x), mh = Math.max(0.05, bb.max.y - bb.min.y);
  let s = Math.sqrt((Math.max(40, dw) * Math.max(40, dh)) / (mw * mh));
  s = Math.min(s, 2.2 * Math.max(dw, dh) / Math.max(mw, mh));
  const c = bb.getCenter(new THREE.Vector3());
  m.group.position.set(-c.x, -c.y, -c.z);
  const fit = new THREE.Group();
  fit.add(m.group);
  fit.scale.setScalar(s);
  // every piece pops in one after another (the "building itself" reveal)
  const meshes = [];
  m.group.traverse((q) => { if (q.isMesh) { q.userData.s0 = q.scale.clone(); q.scale.setScalar(0.0001); meshes.push(q); } });
  return { group: fit, parts: m.parts, meshes, half: ((bb.max.y - bb.min.y) / 2) * s, s };
}

function buildModel(o) {
  const label = o.label;
  let m = null, source = '';
  if (o.spec && o.spec.label === label) { m = buildSpec(o.spec, o.col); source = 'claude'; }
  if (!m && aiSpecs[label] && !hasRecipe(label)) { m = buildSpec(aiSpecs[label], o.col); source = 'claude'; }
  if (!m) { m = solidModel(label, o.col); source = 'recipe'; }
  if (!m && o.strokes.length) {
    const pts = o.strokes.flat().map((p) => { const v = toV(p).sub(o.c); return { x: v.x, y: v.y }; });
    m = pebble(pts, Math.max(24, o.size * 0.5), o.col); source = 'pebble';
    if (m) m.flat = true;
  }
  if (!m) return null;
  if (m.flat) {   // the pebble is already the size you drew it
    const meshes = []; m.group.traverse((q) => { if (q.isMesh) { q.userData.s0 = q.scale.clone(); q.scale.setScalar(0.0001); meshes.push(q); } });
    const bb = new THREE.Box3().setFromObject(m.group);
    return { group: m.group, parts: [], meshes, half: (bb.max.y - bb.min.y) / 2 || o.dh / 2, s: 1, source };
  }
  return { ...fitModel(m, o.dw, o.dh), source };
}

// a small picture of the doodle (for Claude to see the pose you drew)
function doodlePNG(strokes) {
  if (!strokes.length) return null;
  const pts = strokes.flat().map((p) => toScreen(toV(p)));
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const S = 160, k = (S - 20) / Math.max(1, x1 - x0, y1 - y0);
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, S, S); g.strokeStyle = '#000'; g.lineWidth = 3; g.lineCap = g.lineJoin = 'round';
  for (const st of strokes) {
    g.beginPath();
    st.forEach((p, i) => { const q = toScreen(toV(p)); const x = 10 + (q.x - x0) * k, y = 10 + (q.y - y0) * k; i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke();
  }
  return cv.toDataURL('image/png').split(',')[1];
}

// Turn everything a person just drew into one object.
//   strokes = [[ink points]], ribbons = [[{a,b}]], guesses = AI's top names
export function makeObject(strokes, ribbons, col, guesses) {
  const all = [...strokes.flat(), ...ribbons.flat().flatMap((r) => [r.a, r.b])];
  if (!all.length) return null;
  // centre of the drawing: the object turns around this point
  const c = all.reduce((a, p) => a.add(toV(p)), new THREE.Vector3()).multiplyScalar(1 / all.length);
  const doodle = new THREE.Group();
  for (const s of strokes) {
    const e = live.get(s);
    const mesh = e ? e.mesh : tubeMesh(s.map(toV), col);
    if (e) live.delete(s);
    mesh.position.sub(c);              // re-centre: children relative to the middle
    doodle.add(mesh);
  }
  for (const r of ribbons) {
    const e = live.get(r);
    const mesh = e ? e.mesh : r.reduce((g, q) => g.add(rodMesh(q.a, q.b, col)), new THREE.Group());
    if (e) live.delete(r);
    mesh.position.sub(c);
    doodle.add(mesh);
  }
  const group = new THREE.Group();     // group = how it turns / moves
  group.add(doodle);
  const holder = new THREE.Group();    // holder = where it is in the world
  holder.add(group);
  holder.position.copy(c);
  scene.add(holder);

  // size of the doodle on screen
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const p of all) { const v = toV(p); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
  const dw = x1 - x0, dh = y1 - y0;
  const size = Math.max(40, Math.hypot(dw, dh) / 2);
  const o = {
    holder, group, doodle, col, size, dw, dh, c: c.clone(), strokes, ribbons,
    guesses, gi: 0, label: '', p: 0, model: null,
    home: c.clone(), born: performance.now(), t: Math.random() * 10,
    vx: (Math.random() < 0.5 ? -1 : 1), startle: 0, grabbedBy: null, box: null,
  };
  setGuess(o, 0);
  objects.push(o);
  // (no limit: everything people draw stays until Erase, Undo or Clear)
  return o;
}

// Choose which of the AI's guesses this object is (click cycles them).
// Builds the 3D model, then decides where in the scene it should live.
export function setGuess(o, gi) {
  const g = o.guesses[gi] || { label: o.strokes.length ? 'doodle' : 'ribbon', p: 0 };
  o.gi = gi; o.label = g.label; o.p = g.p;
  o.move = moveOf[o.label] || 'turn';
  rebuild(o);
  o.morph = 0;                               // 0 → 1: doodle becomes the model
  o.doodle.visible = true; o.doodle.scale.setScalar(1);
  // Claude: with "Claude" on, every object gets its own fresh model made for
  // this scene (the built-in one shows meanwhile). Off: Claude only fills in
  // things we have no recipe for.
  const label = o.label, done = (spec) => {
    o.thinking = false;
    if (!spec || o.label !== label || !objects.includes(o)) return;
    o.spec = { ...spec, label };
    rebuild(o); o.morph = 0.1;   // swap in Claude's model: its pieces pop in again
    // (it was Math.max(morph, 0.1): when the first model had finished building,
    // morph was already 1, the new pieces never popped in and stayed invisible)
  };
  if (o.spec && o.spec.label === label) return;
  if (ai.ready && ai.always && !o.added) { o.thinking = true; askClaudeFresh(o, doodlePNG(o.strokes)).then(done); }
  else if ((ai.ready || ai.cached.has(label)) && o.strokes.length && !hasRecipe(label) && !aiSpecs[label]) { o.thinking = true; askClaude(label, doodlePNG(o.strokes)).then(done); }
}
function rebuild(o) {
  if (o.model) { o.group.remove(o.model.group); dispose(o.model.group); }
  o.model = o.strokes.length || o.added || o.voice ? buildModel(o) : null;
  if (o.model) o.group.add(o.model.group);
  o.source = o.model ? o.model.source : '';
  o.known = o.source === 'recipe' || o.source === 'claude';
  o.place = placeOf[o.label] || 'stay';
  settle(o);
}

// The AI decides where it goes: ground things stand on the floor, sky things
// float up, water things swim low. Anything else stays where you drew it.
function settle(o) {
  const half = o.model ? o.model.half : o.dh / 2;
  if (o.place === 'ground') o.home.y = floorY() + half;
  else if (o.place === 'water') o.home.y = floorY() + half + H * 0.06;
  else if (o.place === 'sky') o.home.y = Math.max(o.home.y, H / 2 - H * 0.2 - half * 0.3);
  if (o.place !== 'stay' && o.place !== 'sky') o.home.z = Math.min(o.home.z, 0);
}

export function removeObject(o) {
  const i = objects.indexOf(o);
  if (i >= 0) objects.splice(i, 1);
  scene.remove(o.holder);
  dispose(o.holder);
}
export function clearWorld() {
  while (objects.length) removeObject(objects[0]);
  setAtmosphere(null); setLight();
  for (const [k, e] of live) { scene.remove(e.mesh); dispose(e.mesh); live.delete(k); }
}

// Which object is under this screen point? (uses the box from last frame)
export function objectAt(x, y, pad = 18) {
  for (let i = objects.length - 1; i >= 0; i--) {
    const b = objects[i].box;
    if (b && x > b.x0 - pad && x < b.x1 + pad && y > b.y0 - pad && y < b.y1 + pad) return objects[i];
  }
  return null;
}
// Move an object by a screen-space amount (used while it is grabbed)
export function nudge(o, dx, dy) { o.home.x += dx; o.home.y -= dy; o.holder.position.x += dx; o.holder.position.y -= dy; }
// A fast hand flew past: jump and spin
export function startle(o) { o.startle = 1; o.vx = -o.vx; }
export const worldSize = () => ({ W, H });

// A model the AI adds by itself (a sun for the garden, stars for the night…)
//   at = THREE-style {x, y, z} world position, size = px
export function spawnModel(label, at, size, col) {
  const holder = new THREE.Group(), group = new THREE.Group(), doodle = new THREE.Group();
  group.add(doodle); holder.add(group);
  holder.position.set(at.x, at.y, at.z);
  scene.add(holder);
  const o = {
    holder, group, doodle, col, size, dw: size, dh: size, c: new THREE.Vector3(), strokes: [], ribbons: [], added: true,
    guesses: [{ label, p: 1 }], gi: 0, label: '', p: 0, model: null,
    home: new THREE.Vector3(at.x, at.y, at.z), born: performance.now(), t: Math.random() * 10,
    vx: Math.random() < 0.5 ? -1 : 1, startle: 0, grabbedBy: null, box: null,
  };
  setGuess(o, 0);
  objects.push(o);
  return o;
}
// Put an object somewhere new; it glides there (the animation follows home)
export function placeAt(o, x, z, place) {
  o.home.x = x; o.home.z = z;
  if (place) o.place = place;
  settle(o);
}

// ── atmosphere: little things floating in the air, and the colour of light ──
const motes = [];   // { mesh, kind, v, t }
const moteGeo = { leaf: new THREE.TorusGeometry(6, 1.6, 5, 10), bubble: new THREE.TorusGeometry(5, 1, 5, 12), spark: new THREE.SphereGeometry(2.4, 6, 5), snow: new THREE.SphereGeometry(2.6, 6, 5) };
export function setAtmosphere(kind, n = 26, col = '#ffffff') {
  for (const m of motes) scene.remove(m.mesh);
  motes.length = 0;
  if (!kind) return;
  for (let i = 0; i < n; i++) {
    const mesh = new THREE.Mesh(moteGeo[kind], matOf(col));
    mesh.position.set((Math.random() - 0.5) * W * 1.1, (Math.random() - 0.5) * H, -Math.random() * 800);
    scene.add(mesh);
    motes.push({ mesh, kind, t: Math.random() * 10, v: 0.5 + Math.random() });
  }
}
function updateMotes(dt) {
  for (const m of motes) {
    m.t += dt; const p = m.mesh.position;
    if (m.kind === 'leaf') { p.y -= dt * 40 * m.v; p.x += Math.sin(m.t * 1.5) * dt * 40; m.mesh.rotation.set(m.t, m.t * 0.7, 0); if (p.y < floorY()) p.y = H / 2 + 20; }
    else if (m.kind === 'bubble') { p.y += dt * 50 * m.v; p.x += Math.sin(m.t * 3) * dt * 15; if (p.y > H / 2 + 20) p.y = floorY(); }
    else if (m.kind === 'snow') { p.y -= dt * 30 * m.v; p.x += Math.sin(m.t) * dt * 12; if (p.y < floorY()) p.y = H / 2 + 20; }
    else { m.mesh.scale.setScalar(0.4 + Math.abs(Math.sin(m.t * 2 * m.v)) * 0.9); p.x += Math.sin(m.t * 0.7) * dt * 10; p.y += Math.cos(m.t * 0.9) * dt * 10; }
  }
}
// warm afternoon, cool night, blue sea…: sky colour, ground colour, strength
export function setLight(sky = 0xffffff, ground = 0x50586a, sun = 0xffffff, k = 1) {
  hemi.color.set(sky); hemi.groundColor.set(ground); hemi.intensity = 1.7 * k;
  sunLight.color.set(sun); sunLight.intensity = 2.2 * k;
}

// The story makes an object DO something for a few seconds:
//   act(saucer, 'enter', toilet), act(toilet, 'open'), act(drill, 'spin')…
export function act(o, action, target = null, dur = 3) {
  if (action === 'open' || action === 'close') {
    o.lidOpen = action === 'open';
    clearTimeout(o.lidTimer);                 // an open lid shuts by itself after a while
    if (o.lidOpen) o.lidTimer = setTimeout(() => { o.lidOpen = false; actSound('close', o.label); }, 7000); if (!o.model?.parts.some((p) => p.kind === 'hinge')) action = 'nod'; }
  o.act = { action, target, t: 0, dur };
  actSound(action, o.label, target?.label);
}

// Dropped after being carried: settle back into the scene
export function drop(o) { o.grabbedBy = null; settle(o); }

// ── every frame: move the objects, then paint ────────────────────────────────
const box3 = new THREE.Box3();
export function updateWorld(dt, paused) {
  if (!renderer) return;
  if (!paused) updateMotes(dt);
  for (const o of objects) {
    if (!paused) animate(o, dt);
    // screen box (for grabbing, erasing, labels)
    box3.setFromObject(o.holder);
    let b = null;
    for (let i = 0; i < 8; i++) {
      const v = new THREE.Vector3(i & 1 ? box3.max.x : box3.min.x, i & 2 ? box3.max.y : box3.min.y, i & 4 ? box3.max.z : box3.min.z);
      const s = toScreen(v);
      b = b ? { x0: Math.min(b.x0, s.x), y0: Math.min(b.y0, s.y), x1: Math.max(b.x1, s.x), y1: Math.max(b.y1, s.y) } : { x0: s.x, y0: s.y, x1: s.x, y1: s.y };
    }
    o.box = b;
  }
  if (!paused) separate(dt);
  // nothing may leave the stage: keep every object's home inside the view
  for (const o of objects) {
    const m = (o.size || 60) * (o.grow || 1);
    o.home.x = Math.max(-W / 2 + m, Math.min(W / 2 - m, o.home.x));
    o.home.z = Math.max(-900, Math.min(150, o.home.z));
    if (o.place === 'stay' || o.place === 'sky') o.home.y = Math.max(floorY() + m * 0.5, Math.min(H / 2 - m * 0.6, o.home.y));
  }
  soundscape(paused ? [] : objects, W, dt);   // every moving thing's voice follows its motion
  // the floor only shows once there is a 3D scene to stand on it
  if (floor) floor.material.opacity += ((objects.length ? 0.07 : 0) - floor.material.opacity) * Math.min(1, dt * 3);
  renderer.render(scene, camera);
}

// ── no overlapping: objects gently push each other apart ─────────────────────
// Each object is treated as a box in the world (its real size this frame).
// When two boxes overlap, both "homes" slide apart a little along the easier
// direction (left/right or front/back), so after a moment nothing intersects.
const wb = new THREE.Box3();
function separate(dt) {
  const list = objects.filter((o) => o.model && !o.grabbedBy && !o.orbit);
  for (const o of list) { wb.setFromObject(o.holder); o.wmin = wb.min.clone(); o.wmax = wb.max.clone(); }
  const k = Math.min(1, dt * 3);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    const ox = Math.min(a.wmax.x, b.wmax.x) - Math.max(a.wmin.x, b.wmin.x);
    const oy = Math.min(a.wmax.y, b.wmax.y) - Math.max(a.wmin.y, b.wmin.y);
    const oz = Math.min(a.wmax.z, b.wmax.z) - Math.max(a.wmin.z, b.wmin.z);
    if (ox <= 0 || oy <= 0 || oz <= 0) continue;            // not touching
    const gap = 8;                                           // a little air between
    const ax = (a.wmin.x + a.wmax.x) / 2, bx = (b.wmin.x + b.wmax.x) / 2;
    const az = (a.wmin.z + a.wmax.z) / 2, bz = (b.wmin.z + b.wmax.z) / 2;
    if (ox <= oz * 1.5) {                                    // sideways is the short way out
      const d = ((ox + gap) / 2) * k * (ax <= bx ? 1 : -1);
      a.home.x -= d; b.home.x += d;
    } else {                                                 // one steps back, one forward
      const d = ((oz + gap) / 2) * k * (az <= bz ? 1 : -1);
      a.home.z -= d; b.home.z += d;
      a.home.z = Math.min(a.home.z, 120); b.home.z = Math.min(b.home.z, 120);
    }
  }
}

// turn slowly to face a new direction (instead of flipping round at once)
const turnTo = (g, a, dt) => { g.rotation.y += (a - g.rotation.y) * Math.min(1, dt * 2.5); };

function animate(o, dt) {
  o.t += dt;
  const t = o.t, age = (performance.now() - o.born) / 1000, g = o.group, h = o.holder;

  // ── the morph: doodle shrinks away while the 3D model draws itself on ──
  if (o.model && o.morph < 1) {
    o.morph = Math.min(1, o.morph + dt / 1.6);
    const k = o.morph;
    o.doodle.scale.setScalar(Math.max(0.001, 1 - Math.max(0, (k - 0.15) / 0.6)));
    if (k > 0.75) o.doodle.visible = false;
    const reveal = Math.min(1, Math.max(0, (k - 0.1) / 0.8));
    const ms = o.model.meshes, n = ms.length;
    ms.forEach((m, i) => {      // each piece pops in, one after another, with a little bounce
      const t = Math.min(1, Math.max(0, (reveal - (i / n) * 0.6) / 0.4));
      const e = t <= 0 ? 0.0001 : 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
      m.scale.copy(m.userData.s0).multiplyScalar(Math.max(0.0001, e));
    });
  }
  // wings flap, wheels and blades spin
  if (o.model) for (const p of o.model.parts) {
    if (p.kind === 'spin') p.g.rotation[p.axis] -= dt * (o.move === 'drive' ? 2.5 * Math.cos(t * 0.25) : 2) * (o.spinBoost || 1);
    else if (p.kind === 'hinge') p.g.rotation.z += ((o.lidOpen ? 1.15 : 0) - p.g.rotation.z) * Math.min(1, dt * 4);   // lids swing open / shut
    else if (p.flapY) p.g.rotation.y = (p.kind === 'wingL' ? 1 : -1) * Math.sin(t * 6) * 0.6;
    else p.g.rotation.x = (p.kind === 'wingL' ? 1 : -1) * Math.sin(t * 6) * 0.35;
  }
  // coming alive: a little pop
  const pop = age < 0.6 ? 1 + Math.sin((age / 0.6) * Math.PI) * 0.15 : 1;
  o.growNow = (o.growNow ?? 1) + ((o.grow || 1) - (o.growNow ?? 1)) * Math.min(1, dt * 2);
  o.actNow = (o.actNow ?? 1) + ((o.actScale ?? 1) - (o.actNow ?? 1)) * Math.min(1, dt * 5);
  g.scale.setScalar(pop * o.growNow * o.actNow);
  // startled: jump, spin, calm down
  o.startle = Math.max(0, o.startle - dt * 0.6);
  const jolt = o.startle * o.startle;
  if (o.grabbedBy) return;          // held: it simply follows your hand

  const S = o.size, home = o.orbit && objects.includes(o.orbit)
    ? { x: o.orbit.holder.position.x, y: o.orbit.holder.position.y + (o.orbit.model?.half || o.orbit.size) * 0.9, z: o.orbit.holder.position.z } : o.home;
  let x = home.x, y = home.y, z = home.z;
  // All motion is small and slow on purpose: things live where they stand.
  switch (o.move) {
    case 'fly':     // a slow, small loop around its spot, with a gentle bob
      x += Math.sin(t * 0.35) * S * 0.45; y += Math.sin(t * 0.7) * S * 0.12 + Math.sin(t * 5) * 2;
      z += Math.cos(t * 0.35) * S * 0.3;
      turnTo(g, Math.cos(t * 0.35) >= 0 ? 0 : Math.PI, dt); g.rotation.z = Math.sin(t * 5) * 0.04;
      break;
    case 'swim':    // drifts a little back and forth, tail wag
      x += Math.sin(t * 0.3) * S * 0.5; y += Math.sin(t * 1.1) * 3;
      turnTo(g, Math.cos(t * 0.3) >= 0 ? 0 : Math.PI, dt); g.rotation.z = Math.sin(t * 4) * 0.03;
      break;
    case 'drive': { // rolls slowly to and fro, wheels turning
      o.drive = Math.sin(t * 0.25) * S * 0.6;
      x += o.drive;
      y += Math.abs(Math.sin(t * 7)) * 1;
      turnTo(g, Math.cos(t * 0.25) >= 0 ? 0 : Math.PI, dt);
      break;
    }
    case 'spin':    // suns, stars, wheels: a slow turn
      g.rotation.z -= dt * 0.25;
      break;
    case 'sway':    // plants: the top leans a tiny bit in the breeze
      g.rotation.z = Math.sin(t * 0.9) * 0.035;
      break;
    case 'bounce':  // a soft little hop now and then
      y += Math.max(0, Math.sin(t * 1.6)) ** 4 * S * 0.12;
      break;
    case 'walk':    // shifts its weight and looks around, a few steps at most
      x += Math.sin(t * 0.25) * S * 0.25; y += Math.abs(Math.sin(t * 2.5)) * 1.5;
      turnTo(g, Math.cos(t * 0.25) >= 0 ? 0 : Math.PI, dt);   // faces where it walks
      break;
    case 'still':   // stands still and only breathes (a snowman in the snow)
      g.rotation.z = Math.sin(t * 0.6) * 0.012;
      break;
    default:        // anything else: barely floats and turns a little, to show it's 3D
      y += Math.sin(t * 0.7) * 3;    // (no turning around: it just floats a little)
  }
  // ── the story's current beat for this object (see act() below) ──
  const A = o.act;
  if (A && objects.includes(o)) {
    A.t += dt;
    const k = Math.min(1, A.t / 0.8) * Math.min(1, Math.max(0, (A.dur - A.t) / 0.6));   // ease in, ease out
    const T = A.target && objects.includes(A.target) ? A.target : null;
    const tp = T ? T.holder.position : null, tS = T ? (T.model?.half || T.size * 0.5) : 0;
    const side = tp ? (o.home.x <= tp.x ? -1 : 1) : 1;
    const mix = (ax, ay, az) => { x += (ax - x) * k; y += (ay - y) * k; z += (az - z) * k; };
    switch (A.action) {
      case 'approach': case 'chase': if (tp) mix(tp.x + side * (tS + S * 0.7), tp.y, tp.z + 20); if (A.action === 'chase') y += Math.abs(Math.sin(t * 9)) * 6 * k; break;
      case 'flee': if (tp) { x += side * S * 1.6 * k; y += Math.abs(Math.sin(t * 10)) * 6 * k; } break;
      case 'hover_over': if (tp) mix(tp.x, tp.y + tS + S * 0.9, tp.z); y += Math.sin(t * 3) * 5 * k; break;
      case 'enter': if (tp) { const q = Math.min(1, A.t / 1.2), down = Math.sin(Math.min(1, A.t / A.dur) * Math.PI); mix(tp.x, tp.y + tS * (1.6 - down * 1.4), tp.z); o.actScale = 1 - 0.75 * down * q; } break;
      case 'circle': if (tp) { const a = A.t * 2.2; mix(tp.x + Math.cos(a) * (tS + S), tp.y + tS * 0.6 + Math.sin(a * 2) * 8, tp.z + Math.sin(a) * (tS + S)); } break;
      case 'bump': if (tp) { const hit = Math.sin(Math.min(1, A.t / 1.4) * Math.PI); x += (tp.x + side * (tS + S * 0.45) - x) * hit * k; if (A.t > 0.65 && !A.hit) { A.hit = true; T.startle = 0.8; } } break;
      case 'spin': x += Math.sin(t * 40) * 1.5 * k; o.spinBoost = 6; break;
      case 'shake': g.rotation.z += Math.sin(t * 30) * 0.12 * k; break;
      case 'hop': y += Math.abs(Math.sin(A.t * 4)) * S * 0.45 * k; break;
      case 'nod': g.rotation.z += Math.sin(A.t * 6) * 0.15 * k; break;
      case 'celebrate': y += Math.abs(Math.sin(A.t * 5)) * S * 0.35 * k; g.rotation.y += dt * 4 * k; break;
      case 'grow': o.actScale = 1 + 0.35 * k; break;
      case 'shrink': o.actScale = 1 - 0.4 * k; break;
      case 'sleep': g.rotation.z += 0.25 * k; y -= S * 0.1 * k; break;
    }
    if (A.t >= A.dur) { o.act = null; o.actScale = 1; o.spinBoost = 1; }
  }
  y += jolt * S * 0.8;
  g.rotation.x = jolt * Math.sin(t * 20) * 0.4;
  h.position.x += (x - h.position.x) * Math.min(1, dt * 4);
  h.position.y += (y - h.position.y) * Math.min(1, dt * 4);
  h.position.z += (z - h.position.z) * Math.min(1, dt * 4);
}
