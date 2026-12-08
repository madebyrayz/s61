// ─────────────────────────────────────────────────────────────────────────────
// world3d.js — the crayon world. Everything you draw becomes real 3D here.
//
// We use three.js, the most common 3D library for the web. It needs three
// things: a SCENE (the world), a CAMERA (your eye), and a RENDERER (paints
// the camera's view onto a <canvas>, using the graphics chip).
//
//   • while you draw, each line is a thick 3D TUBE, like a crayon in the air
//   • pinch with both hands and pull: a RIBBON of rungs between your hands
//   • when a drawing is finished it becomes an OBJECT: it turns to show its
//     depth and moves according to what the AI thinks it is (birds fly, fish
//     swim, cars drive, trees sway…). Pinch an object to grab and move it.
//
// The 3D camera is set up to match the flat ink camera in ink.js exactly, so a
// point drawn under your fingertip appears under your fingertip in 3D too.
// ─────────────────────────────────────────────────────────────────────────────

import * as THREE from '../lib/three.module.min.js';
import { view } from './ink.js';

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

// Match the ink camera: same focal length → same perspective.
export function resizeWorld() {
  if (!renderer) return;
  W = innerWidth; H = innerHeight;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  camera.fov = (2 * Math.atan(H / 2 / view.f) * 180) / Math.PI;
  camera.position.set(0, 0, view.f);
  camera.updateProjectionMatrix();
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

// Turn everything a person just drew into one object.
//   strokes = [[ink points]], ribbons = [[{a,b}]], label = AI's name for it
export function makeObject(strokes, ribbons, col, label) {
  const all = [...strokes.flat(), ...ribbons.flat().flatMap((r) => [r.a, r.b])];
  if (!all.length) return null;
  // centre of the drawing: the object turns around this point
  const c = all.reduce((a, p) => a.add(toV(p)), new THREE.Vector3()).multiplyScalar(1 / all.length);
  const group = new THREE.Group();
  for (const s of strokes) {
    const e = live.get(s);
    const mesh = e ? e.mesh : tubeMesh(s.map(toV), col);
    if (e) live.delete(s);
    mesh.position.sub(c);              // re-centre: children relative to the middle
    group.add(mesh);
  }
  for (const r of ribbons) {
    const e = live.get(r);
    const mesh = e ? e.mesh : r.reduce((g, q) => g.add(rodMesh(q.a, q.b, col)), new THREE.Group());
    if (e) live.delete(r);
    mesh.position.sub(c);
    group.add(mesh);
  }
  const holder = new THREE.Group();    // holder = where it is; group = how it turns
  holder.add(group);
  holder.position.copy(c);
  scene.add(holder);

  const size = Math.max(40, ...all.map((p) => toV(p).distanceTo(c)));
  const o = {
    holder, group, label, col, size,
    move: moveOf[label] || 'turn',
    home: c.clone(), born: performance.now(), t: Math.random() * 10,
    vx: (Math.random() < 0.5 ? -1 : 1), startle: 0, grabbedBy: null, box: null,
  };
  objects.push(o);
  if (objects.length > 24) removeObject(objects[0]);   // keep the scene light
  return o;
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
  renderer.render(scene, camera);
}

function animate(o, dt) {
  o.t += dt;
  const t = o.t, age = (performance.now() - o.born) / 1000, g = o.group, h = o.holder;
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
