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
import { view } from './ink.js';
import { modelLines } from './models3d.js';

// Crayon colours: one per person by default (yellow, red, blue, green, purple)
export const CRAYONS = ['#ffd23f', '#ff5a4e', '#4aa8ff', '#5fd17a', '#b07bff', '#ffffff'];

export const objects = [];        // finished drawings living in the world
let renderer, scene, camera;
let W = 1, H = 1;
const RADIUS = 5;                 // tube thickness (px on the screen plane)

// ── setup ────────────────────────────────────────────────────────────────────
export function initWorld(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(1.5, devicePixelRatio || 1));   // keep cool
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 10, 30000);

  // light: soft sky light from above plus one "sun", so tubes look round
  scene.add(new THREE.HemisphereLight(0xffffff, 0x50586a, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-0.6, 1, 1.1);
  scene.add(sun);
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
  obj.traverse((o) => { if (o.geometry && o.geometry !== capGeo && o.geometry !== rodGeo) o.geometry.dispose(); });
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
  walk: 'cat dog horse cow pig sheep lion tiger bear elephant giraffe zebra camel rhinoceros monkey panda mouse hedgehog squirrel raccoon snail ant spider scorpion snake crocodile penguin teddy-bear snowman',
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

// Build the 3D model of `label` to fit a doodle of size dw × dh (px).
// Returns { group, tubes (for the draw-on reveal), parts (wings, wheels) }.
function buildModel(label, dw, dh, col, doodle3d) {
  let lines = modelLines(label);
  let s = 1;
  if (lines) {
    // fit the unit model to the doodle: same area on screen
    const b = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 };
    for (const l of lines) for (const [x, y, z] of l) {
      b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); b.z0 = Math.min(b.z0, z); b.z1 = Math.max(b.z1, z);
    }
    const mw = Math.max(0.05, b.x1 - b.x0), mh = Math.max(0.05, b.y1 - b.y0);
    s = Math.sqrt((Math.max(30, dw) * Math.max(30, dh)) / (mw * mh));
    s = Math.min(s, 2.2 * Math.max(dw, dh) / Math.max(mw, mh));
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, cz = (b.z0 + b.z1) / 2;
    lines = lines.map((l) => { const m = l.map(([x, y, z]) => new THREE.Vector3((x - cx) * s, (y - cy) * s, (z - cz) * s)); m.closed = l.closed; m.part = l.part; m.c = l.c && new THREE.Vector3((l.c[0] - cx) * s, (l.c[1] - cy) * s, (l.c[2] - cz) * s); return m; });
  } else if (doodle3d) {
    lines = doodle3d;      // unknown thing: your own doodle, made thick in 3D
  } else return null;

  const group = new THREE.Group(), tubes = [], parts = [];
  const partGroups = {};
  for (const l of lines) {
    if (l.length < 2) continue;
    // few points = a straight-edged shape (box, roof, sail): keep the corners
    // sharp; many points = a curve: smooth it
    let curve;
    if (l.length <= 8) {
      curve = new THREE.CurvePath();
      const pts = l.closed ? [...l, l[0]] : l;
      for (let i = 0; i < pts.length - 1; i++) curve.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
    } else curve = new THREE.CatmullRomCurve3(l, !!l.closed, 'catmullrom', 0.3);
    const geo = new THREE.TubeGeometry(curve, Math.min(160, l.length * (l.length <= 8 ? 10 : 4)), RADIUS * 0.85, 7, false);
    const mesh = new THREE.Mesh(geo, matOf(col));
    geo.setDrawRange(0, 0);                  // hidden until it is drawn on
    tubes.push(mesh);
    let parent = group;
    if (l.part === 'spin' && l.c) {
      const key = 'spin' + l.c.toArray().map((v) => v.toFixed(1)).join();
      if (!partGroups[key]) {
        const g = new THREE.Group(); g.position.copy(l.c); group.add(g);
        // flat in y (like helicopter blades) → spins around y; else around z
        const ys = l.map((v) => v.y), flatY = Math.max(...ys) - Math.min(...ys) < 2;
        partGroups[key] = g; parts.push({ g, kind: 'spin', axis: flatY ? 'y' : 'z' });
      }
      parent = partGroups[key];
      mesh.position.sub(l.c);
    } else if (l.part === 'wingL' || l.part === 'wingR') {
      if (!partGroups[l.part]) {
        const yAvg = l.reduce((a, v) => a + v.y, 0) / l.length;
        const g = new THREE.Group(); g.position.set(0, yAvg, 0); group.add(g);
        partGroups[l.part] = g; parts.push({ g, kind: l.part });
      }
      parent = partGroups[l.part];
      mesh.position.y -= parent.position.y;
    }
    parent.add(mesh);
    const joints = l.length <= 8 ? l : l.closed ? [] : [l[0], l[l.length - 1]];
    for (const q of joints) {   // round crayon ends and corners
      const cap = new THREE.Mesh(capGeo, matOf(col)); cap.position.copy(q).add(mesh.position); cap.scale.setScalar(RADIUS * 0.85); cap.visible = false;
      parent.add(cap); mesh.userData.caps = (mesh.userData.caps || []).concat(cap);
    }
  }
  // height of the model, for standing it on the floor
  const bb = new THREE.Box3().setFromObject(group);
  return { group, tubes, parts, half: (bb.max.y - bb.min.y) / 2 || dh / 2, s };
}

// Your doodle pushed into 3D: a front copy and a back copy, joined by rungs
function extrudeDoodle(strokes, c, depth) {
  const out = [];
  for (const st of strokes) {
    const pts = st.map((p) => toV(p).sub(c));
    if (pts.length < 2) continue;
    const thin = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1);
    out.push(thin.map((v) => v.clone().setZ(v.z + depth / 2)), thin.map((v) => v.clone().setZ(v.z - depth / 2)));
    for (let i = 0; i < thin.length; i += 4) out.push([thin[i].clone().setZ(thin[i].z + depth / 2), thin[i].clone().setZ(thin[i].z - depth / 2)]);
  }
  return out;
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
  if (objects.length > 20) removeObject(objects[0]);   // keep the scene light
  return o;
}

// Choose which of the AI's guesses this object is (click cycles them).
// Builds the 3D model, then decides where in the scene it should live.
export function setGuess(o, gi) {
  const g = o.guesses[gi] || { label: o.strokes.length ? 'doodle' : 'ribbon', p: 0 };
  o.gi = gi; o.label = g.label; o.p = g.p;
  o.move = moveOf[o.label] || 'turn';
  if (o.model) { o.group.remove(o.model.group); dispose(o.model.group); }
  o.model = o.strokes.length ? buildModel(o.label, o.dw, o.dh, o.col, extrudeDoodle(o.strokes, o.c, Math.max(24, o.size * 0.35))) : null;
  if (o.model) o.group.add(o.model.group);
  o.known = !!modelLines(o.label);
  o.morph = 0;                               // 0 → 1: doodle becomes the model
  o.doodle.visible = true; o.doodle.scale.setScalar(1);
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
// Dropped after being carried: settle back into the scene
export function drop(o) { o.grabbedBy = null; settle(o); }

// ── every frame: move the objects, then paint ────────────────────────────────
const box3 = new THREE.Box3();
export function updateWorld(dt, paused) {
  if (!renderer) return;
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
  // the floor only shows once there is a 3D scene to stand on it
  if (floor) floor.material.opacity += ((objects.length ? 0.07 : 0) - floor.material.opacity) * Math.min(1, dt * 3);
  renderer.render(scene, camera);
}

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
    for (const m of o.model.tubes) {
      const n = m.geometry.index.count;
      m.geometry.setDrawRange(0, Math.floor((n * reveal) / 6) * 6);
      if (m.userData.caps) for (const cap of m.userData.caps) cap.visible = reveal > 0.97;
    }
  }
  // wings flap, wheels and blades spin
  if (o.model) for (const p of o.model.parts) {
    if (p.kind === 'spin') p.g.rotation[p.axis] -= dt * (o.move === 'drive' ? 6 * o.vx : 4);
    else p.g.rotation.x = (p.kind === 'wingL' ? 1 : -1) * Math.sin(t * 9) * 0.55;
  }
  // coming alive: a little pop
  const pop = age < 0.6 ? 1 + Math.sin((age / 0.6) * Math.PI) * 0.15 : 1;
  g.scale.setScalar(pop);
  // startled: jump, spin, calm down
  o.startle = Math.max(0, o.startle - dt * 0.6);
  const jolt = o.startle * o.startle;
  if (o.grabbedBy) { g.rotation.y += dt * 1.5; return; }

  const S = o.size, home = o.home;
  let x = home.x, y = home.y, z = home.z;
  switch (o.move) {
    case 'fly':     // a lazy figure-eight around where it was drawn, wings = bob
      x += Math.sin(t * 0.5) * S * 1.2; y += Math.sin(t * 1.0) * S * 0.35 + Math.sin(t * 6) * 4;
      z += Math.cos(t * 0.5) * S * 0.8;
      g.rotation.y = Math.cos(t * 0.5) > 0 ? 0.4 : Math.PI - 0.4; g.rotation.z = Math.sin(t * 6) * 0.08;
      break;
    case 'swim':    // back and forth, turning at each end, tail wag
      x += Math.sin(t * 0.4) * S * 1.6; y += Math.sin(t * 1.3) * 6;
      g.rotation.y = Math.cos(t * 0.4) > 0 ? 0 : Math.PI; g.rotation.z = Math.sin(t * 5) * 0.06;
      break;
    case 'drive': { // drive across the screen and come round again
      const span = W + S * 4;
      o.drive = (o.drive ?? 0) + dt * 120 * o.vx;
      x = ((home.x + o.drive + span / 2) % span + span) % span - span / 2;
      y += Math.abs(Math.sin(t * 9)) * 3;
      g.rotation.y = o.vx > 0 ? 0 : Math.PI;
      break;
    }
    case 'spin':
      g.rotation.z -= dt * 0.8; g.rotation.y = Math.sin(t * 0.5) * 0.5;
      break;
    case 'sway':
      g.rotation.z = Math.sin(t * 1.2) * 0.12; g.rotation.y = Math.sin(t * 0.3) * 0.8;
      break;
    case 'bounce':
      y += Math.abs(Math.sin(t * 2.6)) * S * 0.6; g.rotation.y += dt * 0.6;
      break;
    case 'walk':    // trot left and right with a little hop
      x += Math.sin(t * 0.35) * S * 1.4; y += Math.abs(Math.sin(t * 5)) * 6;
      g.rotation.y = Math.cos(t * 0.35) > 0 ? 0.3 : Math.PI - 0.3;
      break;
    default:        // anything else: float and slowly turn, to show it's 3D
      y += Math.sin(t * 0.9) * 8; g.rotation.y = Math.sin(t * 0.35) * 0.9;
  }
  y += jolt * S * 0.8;
  g.rotation.x = jolt * Math.sin(t * 20) * 0.4;
  h.position.x += (x - h.position.x) * Math.min(1, dt * 4);
  h.position.y += (y - h.position.y) * Math.min(1, dt * 4);
  h.position.z += (z - h.position.z) * Math.min(1, dt * 4);
}
