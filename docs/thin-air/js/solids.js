// ─────────────────────────────────────────────────────────────────────────────
// solids.js — "draw a crab and a crab appears". Once the AI knows WHAT you
// drew, we build a small, solid, low-poly 3D model of that thing, out of
// simple shapes: balls, boxes, cylinders, cones, rings. Like a toy made of
// clay pieces. (A crab is a flat red ball with eight legs, two claws and two
// eyes on stalks.)
//
// Two ways a model is made:
//   1. RECIPES in this file: one small function per thing (≈ 300 of the 345
//      things DoodleNet knows). They are instant and work offline.
//   2. SPECS from Claude (see server.py): Claude writes a list of shapes as
//      JSON, and buildSpec() turns that list into the same kind of model.
//
// Every model lives in "unit" space: about 1 tall, standing on y = 0, looking
// to the RIGHT (+x), with +z coming towards you. world3d.js scales it to the
// size of your doodle and puts it in the scene.
//
// Moving parts are separate groups so world3d.js can animate them:
//   'wingL' / 'wingR'  flap (birds, butterflies)
//   'spin'             turns around its own centre (wheels, blades)
// ─────────────────────────────────────────────────────────────────────────────

import * as THREE from '../lib/three.module.min.js';

const TAU = Math.PI * 2, PI = Math.PI;

// Natural colours. "main" means the colour of the person who drew it.
export const C = {
  green: '#6cc36e', leaf: '#4fae5f', dkgreen: '#2f8a4e', trunk: '#8f5e3b', wood: '#c58c57', white: '#f5f2ea',
  grey: '#a3abb5', dkgrey: '#6d7480', dark: '#3a3f4b', black: '#25262c', red: '#e9564b', yellow: '#ffd23f',
  orange: '#f39a3c', pink: '#f7a1bd', skin: '#f1c39e', blue: '#5aa9e6', sky: '#9fd3f2', water: '#69bfe6',
  sand: '#ead08f', stone: '#b8ad9f', gold: '#f1c24b', brown: '#8a5a3c', purple: '#a77bdc', cream: '#f6e2b3',
  glass: '#bfe6f5', terracotta: '#d9805a', navy: '#3d5a8a', snow: '#ffffff', silver: '#c9d1d9', tan: '#d8b07a',
};

// ── materials and shapes (shared, so 20 models cost little memory) ──────────
// flatShading = every little face gets one flat colour: the "low-poly" look
const mats = {};
export function mat(col) {
  return (mats[col] ??= new THREE.MeshStandardMaterial({ color: col, roughness: 0.78, metalness: 0, flatShading: true }));
}
const shared = (g) => ((g.userData.shared = true), g);
const G = {
  ball: shared(new THREE.IcosahedronGeometry(1, 1)),      // low-poly ball
  round: shared(new THREE.SphereGeometry(1, 14, 10)),     // rounder ball
  box: shared(new THREE.BoxGeometry(1, 1, 1)),
  cyl: {}, cone: {},
};
const cylGeo = (n = 12) => (G.cyl[n] ??= shared(new THREE.CylinderGeometry(1, 1, 1, n)));
const coneGeo = (n = 10) => (G.cone[n] ??= shared(new THREE.ConeGeometry(1, 1, n)));
const UP = new THREE.Vector3(0, 1, 0);

// ── the Kit: a tiny toolbox that adds clay pieces to a model ────────────────
class Kit {
  constructor(main) { this.root = new THREE.Group(); this.cur = this.root; this.parts = []; this.main = main; }
  col(c) { return !c || c === 'main' ? this.main : c; }
  add(geo, c, x, y, z, sx, sy, sz, rot) {
    const m = new THREE.Mesh(geo, mat(this.col(c)));
    const o = this.cur.position;
    m.position.set(x - o.x, y - o.y, z - o.z);
    m.scale.set(sx, sy, sz);
    if (rot) m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
    this.cur.add(m);
    return m;
  }
  // ball: centre + radii
  ball(c, x, y, z, rx, ry = rx, rz = rx, rot) { return this.add(G.ball, c, x, y, z, rx, ry, rz, rot); }
  round(c, x, y, z, rx, ry = rx, rz = rx, rot) { return this.add(G.round, c, x, y, z, rx, ry, rz, rot); }
  // box: centre + size
  box(c, x, y, z, w, h, d, rot) { return this.add(G.box, c, x, y, z, w, h, d, rot); }
  // cylinder / cone: centre, radius, height (standing up unless rotated)
  cyl(c, x, y, z, r, h, rot, n) { return this.add(cylGeo(n), c, x, y, z, r, h, r, rot); }
  cone(c, x, y, z, r, h, rot, n) { return this.add(coneGeo(n), c, x, y, z, r, h, r, rot); }
  // a stick from point a to point b
  rod(c, a, b, r, n = 8) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length() || 1e-3;
    const m = this.add(cylGeo(n), c, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, r, len, r);
    m.quaternion.setFromUnitVectors(UP, d.normalize());
    return m;
  }
  // a bendy tube through points (tentacles, snakes, necks), with round ends
  tube(c, pts, r, ends = true) {
    const o = this.cur.position;
    const v = pts.map(([x, y, z]) => new THREE.Vector3(x - o.x, y - o.y, z - o.z));
    const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v), Math.max(8, pts.length * 4), r, 7, false);
    const m = new THREE.Mesh(geo, mat(this.col(c)));
    this.cur.add(m);
    if (ends) { this.ball(c, ...pts[0], r); this.ball(c, ...pts[pts.length - 1], r); }
    return m;
  }
  // a turned shape (vase, bottle, cup…): profile = [[radius, y], …]
  lathe(c, prof, x = 0, z = 0, n = 14, rot) {
    const o = this.cur.position;
    const m = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y)), n), mat(this.col(c)));
    m.position.set(x - o.x, -o.y, z - o.z);
    if (rot) m.rotation.set(...rot);
    this.cur.add(m);
    return m;
  }
  // a flat outline made thick (stars, leaves, fins…): pts = [[x, y], …]
  slab(c, pts, depth, x = 0, y = 0, z = 0, rot, bevel = 0.02) {
    const s = new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b)));
    const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 6 });
    geo.translate(0, 0, -depth / 2);
    const o = this.cur.position;
    const m = new THREE.Mesh(geo, mat(this.col(c)));
    m.position.set(x - o.x, y - o.y, z - o.z);
    if (rot) m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
    this.cur.add(m);
    return m;
  }
  ring(c, x, y, z, R, r, rot, arc = TAU) {
    const o = this.cur.position;
    const m = new THREE.Mesh(new THREE.TorusGeometry(R, r, 6, 20, arc), mat(this.col(c)));
    m.position.set(x - o.x, y - o.y, z - o.z);
    if (rot) m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
    this.cur.add(m);
    return m;
  }
  // start a moving part; everything added until end() belongs to it
  part(kind, x, y, z, axis = 'z') {
    const g = new THREE.Group(); g.position.set(x, y, z); this.root.add(g);
    this.parts.push({ g, kind, axis }); this.cur = g; return this;
  }
  end() { this.cur = this.root; return this; }
  wheel(x, y, z, r, w = 0.08, tyre = C.black, hub = C.silver) {
    this.part('spin', x, y, z, 'z');
    this.cyl(tyre, x, y, z, r, w, [PI / 2, 0, 0], 12);
    this.cyl(hub, x, y, z + w * 0.3, r * 0.45, w * 0.6, [PI / 2, 0, 0], 6);
    this.box(C.dkgrey, x, y, z + w * 0.62, r * 1.2, r * 0.18, 0.01);   // a spoke, so you see it turn
    return this.end();
  }
  eyes(x, y, z, r, white = false) {
    for (const s of [-1, 1]) {
      if (white) this.ball(C.white, x, y, s * z, r * 1.6);
      this.ball(C.black, x + (white ? r * 0.8 : 0), y, s * (z + (white ? r * 0.6 : 0)), r);
    }
  }
}

// little helpers for 2D outlines
const star = (n, R, r, cx = 0, cy = 0) => Array.from({ length: n * 2 }, (_, i) => { const a = PI / 2 + (i / (n * 2)) * TAU, q = i % 2 ? r : R; return [cx + Math.cos(a) * q, cy + Math.sin(a) * q]; });
const ngon = (n, R, cx = 0, cy = 0, rot = PI / 2) => Array.from({ length: n }, (_, i) => { const a = rot + (i / n) * TAU; return [cx + Math.cos(a) * R, cy + Math.sin(a) * R]; });
const leafShape = (l, w) => { const p = []; for (let i = 0; i <= 10; i++) { const t = i / 10; p.push([t * l, Math.sin(t * PI) * w]); } for (let i = 9; i > 0; i--) { const t = i / 10; p.push([t * l, -Math.sin(t * PI) * w]); } return p; };
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// ── families: one function draws many similar things ────────────────────────
// a four-legged animal, side view
function quad(k, o = {}) {
  const col = o.col || 'main', len = o.len ?? 0.9, legH = o.legH ?? 0.3, bR = o.body ?? 0.22, hR = o.head ?? 0.17;
  const by = legH + bR * 0.85;
  k.ball(col, 0, by, 0, len / 2, bR, bR * 0.85);
  const lc = o.legCol || col;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    k.cyl(lc, sx * len * 0.3, legH / 2 + 0.01, sz * bR * 0.45, bR * (o.legW ?? 0.22), legH + 0.06, null, 6);
    if (o.hoof) k.cyl(o.hoof, sx * len * 0.3, 0.025, sz * bR * 0.45, bR * (o.legW ?? 0.22) * 1.08, 0.05, null, 6);
  }
  const neck = o.neck ?? 0;
  const hx = len / 2 + hR * 0.35 + neck * 0.35, hy = by + bR * 0.45 + neck;
  if (neck > 0.05) k.rod(o.neckCol || col, [len * 0.36, by + bR * 0.2, 0], [hx - hR * 0.2, hy - hR * 0.2, 0], bR * 0.4);
  const hc = o.headCol || col;
  k.ball(hc, hx, hy, 0, hR * (o.headLong ?? 1.1), hR, hR * 0.9);
  if (o.snout !== false) k.ball(o.snoutCol || hc, hx + hR * 0.9, hy - hR * 0.25, 0, hR * (o.snoutLen ?? 0.55), hR * 0.45, hR * 0.55);
  if (o.nose) k.ball(o.nose, hx + hR * (0.9 + (o.snoutLen ?? 0.55)), hy - hR * 0.15, 0, hR * 0.16);
  k.eyes(hx + hR * 0.55, hy + hR * 0.3, hR * 0.55, hR * 0.12);
  const ec = o.earCol || hc;
  for (const s of [-1, 1]) {
    if (o.ears === 'round') k.ball(ec, hx - hR * 0.25, hy + hR * 0.85, s * hR * 0.6, hR * 0.32, hR * 0.32, hR * 0.12);
    else if (o.ears === 'long') k.ball(ec, hx - hR * 0.35, hy + hR * 1.5, s * hR * 0.35, hR * 0.2, hR * 0.8, hR * 0.12, [0, 0, 0.25]);
    else if (o.ears === 'flop') k.ball(ec, hx - hR * 0.2, hy - hR * 0.1, s * hR * 0.9, hR * 0.2, hR * 0.55, hR * 0.12);
    else if (o.ears === 'big') k.ball(ec, hx - hR * 0.7, hy, s * hR * 0.85, hR * 0.15, hR * 1.0, hR * 0.85);
    else if (o.ears !== false) k.cone(ec, hx - hR * 0.15, hy + hR * 1.0, s * hR * 0.5, hR * 0.28, hR * 0.55, null, 4);
    if (o.horns) k.cone(o.horns, hx - hR * 0.1, hy + hR * 1.05, s * hR * 0.35, hR * 0.12, hR * 0.6, [0, 0, -0.3], 6);
  }
  const tx = -len / 2, ty = by + bR * 0.2, tc = o.tailCol || col;
  if (o.tail === 'bushy') k.ball(tc, tx - 0.12, ty + 0.12, 0, 0.14, 0.24, 0.12, [0, 0, 0.6]);
  else if (o.tail === 'puff') k.ball(tc, tx - 0.02, ty + 0.04, 0, 0.07);
  else if (o.tail === 'curl') k.ring(tc, tx - 0.04, ty + 0.05, 0, 0.05, 0.018, [0, 0, 0]);
  else if (o.tail === 'long') k.tube(tc, [[tx, ty, 0], [tx - 0.15, ty - 0.05, 0], [tx - 0.3, ty + 0.05, 0], [tx - 0.38, ty + 0.18, 0]], 0.03);
  else if (o.tail === 'thick') k.cone(tc, tx - 0.2, ty - 0.08, 0, bR * 0.5, 0.45, [0, 0, PI / 2 + 0.25], 8);
  else if (o.tail !== false) k.rod(tc, [tx + 0.02, ty, 0], [tx - 0.14, ty - 0.18, 0], 0.025);
  if (o.tuft) k.ball(o.tuft, tx - 0.14, ty - 0.22, 0, 0.05, 0.07, 0.05);
  if (o.trunk) k.tube(hc, [[hx + hR * 0.9, hy - hR * 0.1, 0], [hx + hR * 1.4, hy - hR * 0.7, 0], [hx + hR * 1.45, hy - hR * 1.5, 0], [hx + hR * 1.7, hy - hR * 1.9, 0]], hR * 0.2);
  if (o.tusks) for (const s of [-1, 1]) k.cone(C.white, hx + hR * 1.1, hy - hR * 0.8, s * hR * 0.35, hR * 0.08, hR * 0.6, [0, 0, -2.4], 6);
  if (o.horn) k.cone(o.horn, hx + hR * 1.2, hy + hR * 0.25, 0, hR * 0.2, hR * 0.7, [0, 0, -0.5], 6);
  if (o.mane) k.ball(o.mane, hx - hR * 0.15, hy, 0, hR * 1.55, hR * 1.55, hR * 1.3);
  if (o.hump) for (const hx2 of o.hump) k.ball(col, hx2, by + bR * 0.9, 0, 0.13, 0.15, 0.12);
  if (o.stripes) for (let i = -3; i <= 3; i++) {
    const x = (i / 3.4) * len * 0.45, f = Math.sqrt(Math.max(0, 1 - (x / (len / 2)) ** 2));
    k.ball(o.stripes, x, by, 0, 0.025, bR * f * 1.04, bR * 0.85 * f * 1.04);
  }
  if (o.spots) { const r = rng(9); for (let i = 0; i < 10; i++) {
    const x = (r() - 0.5) * len * 0.7, f = Math.sqrt(Math.max(0, 1 - (x / (len / 2)) ** 2)), s = r() < 0.5 ? 1 : -1, a = (r() - 0.5) * 1.6;
    k.ball(o.spots, x, by + Math.sin(a) * bR * f * 0.9, s * Math.cos(a) * bR * 0.85 * f * 0.92, 0.06, 0.05, 0.03, [0, s * Math.cos(a) * 0.3, 0]);
  } }
  return { hx, hy, by, bR, len, legH, hR };
}

// a bird, side view, with flapping wings
function bird(k, o = {}) {
  const col = o.col || 'main', s = o.size ?? 1, legH = o.legH ?? 0.12;
  const by = legH + 0.22 * s;
  k.ball(col, 0, by, 0, 0.3 * s, 0.22 * s, 0.2 * s, [0, 0, o.upright ? 1.1 : 0.15]);
  if (o.belly) k.ball(o.belly, 0.05 * s, by - 0.04 * s, 0, 0.24 * s, 0.17 * s, 0.17 * s, [0, 0, o.upright ? 1.1 : 0.15]);
  const hx = (o.upright ? 0.08 : 0.26) * s + (o.neck ? 0.1 : 0), hy = by + (o.upright ? 0.3 : 0.18) * s + (o.neck || 0);
  if (o.neck) k.tube(col, [[0.18 * s, by + 0.05, 0], [0.3 * s, by + o.neck * 0.4, 0], [0.18 * s, by + o.neck * 0.8, 0], [hx, hy - 0.05, 0]], 0.05 * s, false);
  k.ball(o.headCol || col, hx, hy, 0, 0.14 * s);
  k.cone(o.beak || C.orange, hx + 0.17 * s, hy - 0.02 * s, 0, 0.05 * s, (o.beakLen ?? 0.14) * s, [0, 0, -PI / 2 - (o.beakDown || 0)], 6);
  k.eyes(hx + 0.07 * s, hy + 0.04 * s, 0.1 * s, 0.025 * s, o.bigEyes);
  k.slab(o.tailCol || col, [[0, 0], [-0.22 * s, 0.1 * s], [-0.22 * s, -0.06 * s]], 0.06 * s, -0.25 * s, by + 0.02, 0, [0, 0, o.upright ? -0.6 : 0.2]);
  if (legH > 0.02) for (const z of [-0.06, 0.06]) { k.rod(o.legCol || C.orange, [0.02, by - 0.15 * s, z * s], [0.02, 0.01, z * s], 0.012 * s); k.box(o.legCol || C.orange, 0.05, 0.01, z * s, 0.08 * s, 0.015, 0.04 * s); }
  const wc = o.wingCol || col, ws = o.wing ?? 1;
  for (const [kind, sz] of [['wingL', 1], ['wingR', -1]]) {
    k.part(kind, 0, by + 0.06 * s, sz * 0.12 * s);
    if (o.membrane) k.slab(wc, [[0.15, 0], [-0.1, 0.42 * ws], [-0.2, 0.25 * ws], [-0.3, 0.38 * ws], [-0.25, 0.05]], 0.02, 0, by + 0.06 * s, sz * 0.12 * s, [sz * PI / 2, 0, 0]);
    else k.ball(wc, -0.04 * s, by + 0.08 * s, sz * 0.32 * s * ws, 0.2 * s, 0.035 * s, 0.24 * s * ws, [0, sz * 0.2, 0]);
    k.end();
  }
}

// a fish, side view
function fish(k, o = {}) {
  const col = o.col || 'main', l = o.l ?? 0.5, h = o.h ?? 0.26, w = o.w ?? 0.13, y = h + 0.05;
  k.ball(col, 0, y, 0, l, h, w);
  if (o.belly) k.ball(o.belly, 0.03, y - h * 0.3, 0, l * 0.9, h * 0.7, w * 0.95);
  const tail = o.fluke ? [[0, 0], [-0.22, 0.03], [-0.3, 0.18], [-0.18, 0], [-0.3, -0.18], [-0.22, -0.03]] : [[0, 0], [-0.25, 0.22], [-0.18, 0], [-0.25, -0.22]];
  k.slab(o.finCol || col, tail.map(([a, b]) => [a * (o.tail ?? 1), b * (o.tail ?? 1)]), 0.04, -l * 0.9, y, 0, o.fluke ? [PI / 2, 0, 0] : null);
  k.slab(o.finCol || col, o.dorsal === 'shark' ? [[0, 0], [-0.1, 0.25], [-0.2, 0]] : [[0.1, 0], [-0.05, 0.14], [-0.2, 0]], 0.03, 0.05, y + h * 0.85, 0);
  k.eyes(l * 0.65, y + h * 0.2, w * 0.75, Math.min(0.04, h * 0.14), o.eyeWhite !== false);
  if (o.stripes) for (const x of [-0.15, 0.1]) k.ball(o.stripes, x * l * 2, y, 0, 0.035, h * 0.95, w * 1.04);
  if (o.beak) k.cone(col, l * 1.05, y - h * 0.15, 0, h * 0.25, 0.14, [0, 0, -PI / 2], 6);
}

function bug(k, o = {}) {   // ant / beetle shape: 3 balls + 6 legs + antennae
  const col = o.col || C.dark, y = o.legH ?? 0.12;
  const segs = o.segs || [[-0.25, 0.14], [0, 0.09], [0.2, 0.1]];
  for (const [x, r] of segs) k.ball(col, x, y + r * 0.7, 0, r * 1.15, r, r);
  for (const x of [-0.08, 0, 0.08]) for (const s of [-1, 1]) k.tube(col, [[x, y + 0.06, 0], [x + 0.05, y + 0.12, s * 0.14], [x + 0.08, 0, s * 0.24]], 0.012, false);
  for (const s of [-1, 1]) k.tube(col, [[0.26, y + 0.14, s * 0.03], [0.34, y + 0.3, s * 0.08], [0.42, y + 0.32, s * 0.12]], 0.01, false);
  k.eyes(0.27, y + 0.12, 0.06, 0.018);
}

function car(k, o = {}) {
  const col = o.col || 'main', l = o.l ?? 1, h = o.h ?? 0.26, wr = o.wheel ?? 0.13, d = o.d ?? 0.48, y0 = wr * 0.75;
  k.box(col, 0, y0 + h / 2, 0, l, h, d);
  if (o.cab !== false) {
    const cl = o.cabL ?? l * 0.55, cx = o.cabX ?? -l * 0.05, ch = o.cabH ?? h * 0.9;
    k.box(o.cabCol || col, cx, y0 + h + ch / 2, 0, cl, ch, d * 0.92);
    k.box(C.glass, cx + cl * 0.02, y0 + h + ch * 0.5, 0, cl * 0.82, ch * 0.62, d * 0.94);
    k.box(C.glass, cx + cl / 2 + 0.002, y0 + h + ch * 0.5, 0, 0.02, ch * 0.62, d * 0.8);
  }
  for (const s of [-1, 1]) { k.box(C.yellow, l / 2 + 0.005, y0 + h * 0.6, s * d * 0.33, 0.02, 0.06, 0.08); k.box(C.red, -l / 2 - 0.005, y0 + h * 0.6, s * d * 0.33, 0.02, 0.05, 0.07); }
  const wx = o.wx ?? l * 0.32;
  for (const x of o.axles || [-wx, wx]) for (const s of [-1, 1]) k.wheel(x, wr, s * (d / 2 + 0.01), wr);
}

function house(k, o = {}) {
  const w = o.w ?? 0.9, h = o.h ?? 0.55, d = o.d ?? 0.7, rh = o.roof ?? 0.4, wall = o.wall || C.cream, roof = o.roofCol || 'main';
  k.box(wall, 0, h / 2, 0, w, h, d);
  k.slab(roof, [[-w / 2 - 0.08, 0], [w / 2 + 0.08, 0], [0, rh]], d + 0.1, 0, h, 0, null, 0.015);
  k.box(o.door || C.wood, 0, 0.15, d / 2 + 0.005, 0.16, 0.3, 0.02);
  for (const s of [-1, 1]) { k.box(C.glass, s * w * 0.3, h * 0.6, d / 2 + 0.005, 0.15, 0.13, 0.02); k.box(C.white, s * w * 0.3, h * 0.6, d / 2 + 0.012, 0.16, 0.015, 0.01); }
  if (o.chimney !== false) k.box(C.terracotta, w * 0.25, h + rh * 0.7, -d * 0.15, 0.1, 0.25, 0.1);
}

function tree(k, o = {}) {
  const th = o.trunk ?? 0.4;
  k.cyl(C.trunk, 0, th / 2, 0, 0.06, th, null, 7);
  if (o.pine) for (let i = 0; i < 3; i++) k.cone(o.col || C.dkgreen, 0, th + 0.12 + i * 0.22, 0, 0.36 - i * 0.09, 0.4, null, 8);
  else {
    const c = o.col || C.green;
    k.ball(c, 0, th + 0.3, 0, 0.34);
    k.ball(c, 0.2, th + 0.18, 0.08, 0.22);
    k.ball(c, -0.2, th + 0.2, -0.05, 0.24);
    k.ball(c, 0.05, th + 0.5, -0.05, 0.22);
    if (o.fruit) for (const [x, y, z] of [[0.18, 0.35, 0.25], [-0.2, 0.25, 0.22], [0.05, 0.55, 0.26], [0.3, 0.15, 0.1]]) k.ball(o.fruit, x, th + y, z, 0.05);
  }
}

function person(k, o = {}) {
  const skin = o.skin || C.skin, shirt = o.col || 'main', pants = o.pants || C.navy;
  for (const s of [-1, 1]) { k.cyl(pants, 0, 0.2, s * 0.07, 0.05, 0.4, null, 6); k.box(C.dark, 0.03, 0.02, s * 0.07, 0.12, 0.04, 0.08); }
  k.cyl(shirt, 0, 0.55, 0, 0.12, 0.34, null, 8);
  for (const s of [-1, 1]) k.rod(shirt, [0, 0.68, s * 0.14], o.armsUp ? [0.05, 0.98, s * 0.28] : [0.03, 0.42, s * 0.2], 0.04);
  k.ball(skin, 0, 0.84, 0, 0.12);
  k.eyes(0.1, 0.87, 0.045, 0.015);
  if (o.hair !== false) k.ball(o.hair || C.brown, -0.02, 0.9, 0, 0.12, 0.08, 0.125);
}

// round things you hold in your hand: fruit, balls…
const fruit = (col, leaf = C.leaf, r = 0.3, sq = 0.9) => (k) => { k.round(col, 0, r * sq, 0, r, r * sq, r); k.cyl(C.trunk, 0, r * sq * 2 + 0.03, 0, 0.015, 0.08, null, 5); if (leaf) k.slab(leaf, leafShape(0.14, 0.04), 0.01, 0.02, r * sq * 2 + 0.05, 0, [0, 0, 0.4]); };
const screen = (col = C.dark) => (k, w = 0.8, h = 0.5) => { k.box(col, 0, 0.1 + h / 2, 0, w, h, 0.05); k.box(C.navy, 0, 0.1 + h / 2, 0.026, w * 0.9, h * 0.85, 0.01); };

// ── the recipes ──────────────────────────────────────────────────────────────
const R = {};

// animals
R.cat = (k) => quad(k, { len: 0.7, legH: 0.22, body: 0.16, head: 0.15, snoutLen: 0.35, tail: 'long', nose: C.pink });
R.dog = (k) => quad(k, { col: C.tan, len: 0.8, legH: 0.28, body: 0.18, head: 0.16, ears: 'flop', earCol: C.brown, nose: C.black, snoutLen: 0.7 });
R.horse = (k) => quad(k, { col: C.brown, len: 0.9, legH: 0.48, body: 0.2, head: 0.13, neck: 0.25, headLong: 1.6, snoutLen: 0.7, hoof: C.dark, tail: 'bushy', tailCol: C.dark, mane: false });
R.cow = (k) => quad(k, { col: C.white, len: 0.95, legH: 0.32, body: 0.26, head: 0.16, spots: C.black, snoutCol: C.pink, horns: C.cream, hoof: C.dark, tuft: C.dark });
R.pig = (k) => quad(k, { col: C.pink, len: 0.75, legH: 0.15, body: 0.24, head: 0.17, snoutLen: 0.35, nose: '#e57f9c', tail: 'curl' });
R.sheep = (k) => { quad(k, { col: C.dark, len: 0.75, legH: 0.25, body: 0.15, head: 0.13, ears: 'flop', tail: false }); const r = rng(5); for (let i = 0; i < 14; i++) k.ball(C.white, (r() - 0.5) * 0.6, 0.38 + (r() - 0.3) * 0.22, (r() - 0.5) * 0.3, 0.14); };
R.lion = (k) => quad(k, { col: C.gold, len: 0.85, legH: 0.3, body: 0.2, head: 0.16, mane: C.orange, ears: 'round', tail: 'long', tuft: C.orange, nose: C.brown });
R.tiger = (k) => quad(k, { col: C.orange, len: 0.95, legH: 0.28, body: 0.19, head: 0.16, stripes: C.black, ears: 'round', tail: 'long', snoutCol: C.white });
R.bear = (k) => quad(k, { col: C.brown, len: 0.85, legH: 0.28, body: 0.27, head: 0.2, ears: 'round', tail: 'puff', snoutLen: 0.45, nose: C.black, legW: 0.3 });
R.elephant = (k) => quad(k, { col: C.grey, len: 1.0, legH: 0.4, body: 0.32, head: 0.24, ears: 'big', trunk: true, tusks: true, snout: false, legW: 0.3 });
R.giraffe = (k) => quad(k, { col: C.gold, len: 0.7, legH: 0.6, body: 0.18, head: 0.11, neck: 0.6, headLong: 1.5, spots: C.brown, horns: C.brown, hoof: C.dark, tuft: C.brown });
R.zebra = (k) => quad(k, { col: C.white, len: 0.85, legH: 0.45, body: 0.2, head: 0.13, neck: 0.22, headLong: 1.6, stripes: C.black, hoof: C.black, tail: 'thin', tuft: C.black });
R.camel = (k) => quad(k, { col: C.tan, len: 0.85, legH: 0.5, body: 0.18, head: 0.12, neck: 0.3, headLong: 1.5, hump: [-0.12, 0.12], ears: 'round' });
R.rhinoceros = (k) => quad(k, { col: C.dkgrey, len: 1.0, legH: 0.26, body: 0.28, head: 0.2, horn: C.cream, headLong: 1.4, legW: 0.3 });
R.monkey = (k) => { quad(k, { col: C.brown, len: 0.5, legH: 0.3, body: 0.15, head: 0.15, snoutCol: C.skin, ears: 'round', earCol: C.skin, tail: false }); k.tube(C.brown, [[-0.25, 0.4, 0], [-0.45, 0.45, 0], [-0.5, 0.7, 0], [-0.38, 0.75, 0]], 0.025); };
R.panda = (k) => quad(k, { col: C.white, len: 0.8, legH: 0.25, body: 0.26, head: 0.2, legCol: C.black, ears: 'round', earCol: C.black, snoutLen: 0.4, nose: C.black, tail: 'puff', legW: 0.32 });
R.mouse = (k) => quad(k, { col: C.grey, len: 0.5, legH: 0.06, body: 0.14, head: 0.12, ears: 'round', earCol: C.pink, snoutLen: 0.6, nose: C.pink, tail: 'long', tailCol: C.pink });
R.rabbit = (k) => quad(k, { col: C.white, len: 0.5, legH: 0.1, body: 0.17, head: 0.14, ears: 'long', snoutLen: 0.3, nose: C.pink, tail: 'puff' });
R.squirrel = (k) => quad(k, { col: C.orange, len: 0.45, legH: 0.08, body: 0.14, head: 0.12, ears: 'cone', tail: 'bushy', snoutLen: 0.4 });
R.raccoon = (k) => { const q = quad(k, { col: C.grey, len: 0.6, legH: 0.15, body: 0.17, head: 0.15, legCol: C.dark, tail: 'thick', snoutLen: 0.5, nose: C.black }); k.box(C.black, q.hx + q.hR * 0.5, q.hy + q.hR * 0.3, 0, q.hR * 0.4, q.hR * 0.25, q.hR * 1.6); };
R.kangaroo = (k) => { k.ball(C.tan, 0, 0.45, 0, 0.18, 0.3, 0.16, [0, 0, -0.35]); k.ball(C.tan, 0.12, 0.85, 0, 0.12, 0.1, 0.1); k.ball(C.tan, 0.24, 0.83, 0, 0.08, 0.05, 0.06); k.eyes(0.18, 0.88, 0.06, 0.015); for (const s of [-1, 1]) { k.ball(C.tan, 0.06, 0.98, s * 0.05, 0.03, 0.1, 0.03); k.ball(C.tan, 0, 0.18, s * 0.1, 0.16, 0.08, 0.05); k.box(C.tan, 0.12, 0.03, s * 0.1, 0.24, 0.05, 0.06); k.rod(C.tan, [0.12, 0.6, s * 0.08], [0.22, 0.48, s * 0.1], 0.025); } k.cone(C.tan, -0.3, 0.2, 0, 0.07, 0.5, [0, 0, 1.9], 8); };
R.hedgehog = (k) => { k.ball(C.brown, 0, 0.16, 0, 0.28, 0.17, 0.2); const r = rng(2); for (let i = 0; i < 28; i++) { const a = r() * PI, b = (r() - 0.5) * 2.4, x = -Math.cos(a) * 0.24, y = 0.16 + Math.sin(a) * 0.15, z = Math.sin(b) * 0.16; k.cone(C.dark, x, y + 0.02, z, 0.03, 0.12, [z * 2, 0, (Math.cos(a)) * 1.2], 4); } k.ball(C.tan, 0.27, 0.12, 0, 0.1, 0.07, 0.08); k.ball(C.black, 0.37, 0.12, 0, 0.025); k.eyes(0.27, 0.17, 0.05, 0.015); };
R['teddy-bear'] = (k) => { k.ball(C.tan, 0, 0.3, 0, 0.22, 0.26, 0.2); k.ball(C.cream, 0.08, 0.28, 0, 0.12, 0.15, 0.14); k.ball(C.tan, 0, 0.68, 0, 0.17); k.ball(C.cream, 0.13, 0.64, 0, 0.07, 0.06, 0.08); k.ball(C.black, 0.2, 0.66, 0, 0.025); k.eyes(0.14, 0.72, 0.06, 0.02); for (const s of [-1, 1]) { k.ball(C.tan, -0.02, 0.83, s * 0.12, 0.06, 0.06, 0.03); k.ball(C.tan, 0.12, 0.08, s * 0.13, 0.12, 0.07, 0.08); k.ball(C.tan, 0.05, 0.38, s * 0.22, 0.07, 0.14, 0.07, [0.4 * s, 0, 0]); } };
R.frog = (k) => { k.ball(C.green, 0, 0.17, 0, 0.26, 0.15, 0.22); k.ball(C.green, 0.15, 0.25, 0, 0.17, 0.12, 0.2); for (const s of [-1, 1]) { k.ball(C.green, 0.18, 0.37, s * 0.1, 0.06); k.ball(C.black, 0.22, 0.39, s * 0.12, 0.03); k.ball(C.dkgreen, -0.12, 0.08, s * 0.18, 0.15, 0.06, 0.08); k.box(C.dkgreen, 0.05, 0.015, s * 0.26, 0.2, 0.03, 0.08); k.rod(C.dkgreen, [0.18, 0.15, s * 0.12], [0.26, 0.01, s * 0.14], 0.03); } k.ring(C.dkgreen, 0.29, 0.22, 0, 0.06, 0.01, [0, PI / 2, PI * 0.1], PI); };
R.crocodile = (k) => { k.ball(C.dkgreen, 0, 0.13, 0, 0.45, 0.1, 0.15); k.box(C.dkgreen, 0.55, 0.11, 0, 0.35, 0.08, 0.14); k.cone(C.dkgreen, -0.68, 0.12, 0, 0.1, 0.55, [0, 0, PI / 2], 6); for (let i = 0; i < 7; i++) k.cone(C.green, -0.4 + i * 0.12, 0.22, 0, 0.03, 0.06, null, 4); for (const s of [-1, 1]) { k.ball(C.dkgreen, 0.46, 0.2, s * 0.05, 0.035); k.ball(C.yellow, 0.47, 0.22, s * 0.06, 0.02); for (const x of [-0.25, 0.25]) k.rod(C.dkgreen, [x, 0.1, s * 0.12], [x + 0.05, 0.01, s * 0.2], 0.035); for (let i = 0; i < 4; i++) k.cone(C.white, 0.45 + i * 0.07, 0.07, s * 0.07, 0.012, 0.03, [PI, 0, 0], 4); } };
R.snake = (k) => { const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push([-0.6 + t * 1.1, 0.06 + (i > 9 ? (i - 9) * 0.08 : 0), Math.sin(t * TAU * 1.2) * 0.18]); } k.tube(C.green, pts, 0.055); const h = pts[pts.length - 1]; k.ball(C.green, h[0] + 0.05, h[1] + 0.02, h[2], 0.09, 0.06, 0.08); k.eyes(h[0] + 0.1, h[1] + 0.06, 0.05, 0.015); k.rod(C.red, [h[0] + 0.13, h[1], h[2]], [h[0] + 0.24, h[1] - 0.01, h[2]], 0.008); };
R.snail = (k) => { k.ball(C.tan, 0.05, 0.06, 0, 0.35, 0.06, 0.11); k.ball(C.tan, 0.33, 0.14, 0, 0.08, 0.1, 0.08); for (const s of [-1, 1]) { k.rod(C.tan, [0.35, 0.2, s * 0.03], [0.4, 0.34, s * 0.06], 0.012); k.ball(C.black, 0.4, 0.35, s * 0.06, 0.022); } for (let i = 0; i < 4; i++) k.ring(i % 2 ? C.orange : C.terracotta, -0.04 + i * 0.01, 0.27 - i * 0.012, 0, 0.18 - i * 0.045, 0.06 - i * 0.008, [0, 0, 0]); k.ball(C.orange, -0.04, 0.27, 0, 0.12, 0.17, 0.11); };
R.crab = (k) => { k.ball(C.red, 0, 0.22, 0, 0.32, 0.12, 0.24); for (const s of [-1, 1]) { for (let i = 0; i < 3; i++) { const x = s * (0.18 + i * 0.06), z = -0.08 + i * 0.08; k.tube(C.red, [[x * 0.8, 0.18, z], [x * 1.45, 0.3, z * 1.2], [x * 1.8, 0.0, z * 1.4]], 0.025, false); } k.tube(C.red, [[s * 0.25, 0.25, 0.12], [s * 0.4, 0.38, 0.25], [s * 0.42, 0.46, 0.35]], 0.04, false); k.ball(C.red, s * 0.42, 0.5, 0.38, 0.11, 0.08, 0.08, [0, 0, s * 0.4]); k.cone(C.red, s * 0.36, 0.58, 0.45, 0.04, 0.14, [0.6, 0, s * 0.4], 5); k.cone(C.red, s * 0.46, 0.58, 0.45, 0.04, 0.12, [0.6, 0, -s * 0.2], 5); k.rod(C.red, [s * 0.07, 0.3, 0.15], [s * 0.09, 0.42, 0.18], 0.015); k.ball(C.white, s * 0.09, 0.44, 0.19, 0.035); k.ball(C.black, s * 0.09, 0.45, 0.22, 0.018); } };
R.lobster = (k) => { k.ball(C.red, 0, 0.18, 0, 0.2, 0.12, 0.13); for (let i = 1; i <= 4; i++) k.ball(C.red, -0.18 - i * 0.09, 0.17 - i * 0.01, 0, 0.07, 0.09 - i * 0.012, 0.11 - i * 0.012); k.slab(C.red, [[0, 0], [-0.12, 0.08], [-0.12, -0.08]], 0.02, -0.55, 0.13, 0, [PI / 2, 0, 0]); for (const s of [-1, 1]) { k.tube(C.red, [[0.15, 0.2, s * 0.08], [0.3, 0.24, s * 0.2], [0.45, 0.24, s * 0.22]], 0.03, false); k.ball(C.red, 0.55, 0.24, s * 0.22, 0.13, 0.06, 0.07); for (let i = 0; i < 3; i++) k.tube(C.red, [[-0.05 + i * 0.06, 0.12, s * 0.08], [-0.05 + i * 0.06, 0.1, s * 0.2], [i * 0.06, 0, s * 0.26]], 0.015, false); k.tube(C.red, [[0.18, 0.25, s * 0.03], [0.45, 0.45, s * 0.12], [0.65, 0.5, s * 0.2]], 0.006, false); } k.eyes(0.19, 0.27, 0.05, 0.02); };
R.octopus = (k) => { k.ball(C.purple, 0, 0.55, 0, 0.25, 0.3, 0.25); k.eyes(0.2, 0.5, 0.1, 0.04, true); for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU, c = Math.cos(a), s = Math.sin(a); k.tube(C.purple, [[c * 0.15, 0.35, s * 0.15], [c * 0.3, 0.18, s * 0.3], [c * 0.42, 0.08, s * 0.42], [c * 0.5, 0.15, s * 0.52]], 0.045 - 0.015, true); } };
R.sea_turtle = (k) => { k.ball(C.dkgreen, 0, 0.17, 0, 0.32, 0.13, 0.26); k.ball(C.tan, 0, 0.1, 0, 0.3, 0.06, 0.24); for (let i = 0; i < 5; i++) k.ball(C.green, -0.15 + (i % 3) * 0.15, 0.27, (i < 3 ? -0.08 : 0.08), 0.07, 0.03, 0.07); k.ball(C.tan, 0.36, 0.16, 0, 0.09, 0.07, 0.07); k.eyes(0.4, 0.19, 0.05, 0.015); for (const s of [-1, 1]) { k.ball(C.tan, 0.15, 0.12, s * 0.33, 0.2, 0.025, 0.08, [0, s * 0.6, 0]); k.ball(C.tan, -0.22, 0.1, s * 0.24, 0.1, 0.02, 0.05, [0, -s * 0.5, 0]); } };
R.spider = (k) => { k.ball(C.dark, -0.12, 0.25, 0, 0.17, 0.15, 0.15); k.ball(C.dark, 0.1, 0.2, 0, 0.1); k.eyes(0.19, 0.24, 0.04, 0.02); for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { const x = 0.02 + (i - 1.5) * 0.06; k.tube(C.dark, [[x, 0.2, s * 0.05], [x + (i - 1.5) * 0.12, 0.38, s * 0.24], [x + (i - 1.5) * 0.2, 0, s * 0.4]], 0.015, false); } };
R.ant = (k) => bug(k, { col: C.dark });
R.scorpion = (k) => { bug(k, { col: C.brown, segs: [[-0.15, 0.1], [0.05, 0.1], [0.2, 0.08]] }); k.tube(C.brown, [[-0.25, 0.15, 0], [-0.45, 0.25, 0], [-0.5, 0.48, 0], [-0.35, 0.6, 0], [-0.22, 0.55, 0]], 0.035); k.cone(C.dark, -0.18, 0.5, 0, 0.025, 0.08, [0, 0, -2.2], 5); for (const s of [-1, 1]) { k.tube(C.brown, [[0.22, 0.12, s * 0.05], [0.35, 0.14, s * 0.15], [0.42, 0.14, s * 0.15]], 0.025, false); k.ball(C.brown, 0.48, 0.14, s * 0.15, 0.07, 0.04, 0.05); } };
R.bee = (k) => { k.ball(C.yellow, 0, 0.4, 0, 0.26, 0.19, 0.19); for (const x of [-0.12, 0.02]) k.ball(C.black, x, 0.4, 0, 0.035, 0.19, 0.19); k.ball(C.black, 0.25, 0.43, 0, 0.12); k.cone(C.black, -0.29, 0.4, 0, 0.04, 0.1, [0, 0, PI / 2], 5); k.eyes(0.33, 0.46, 0.07, 0.025, true); for (const s of [-1, 1]) k.rod(C.black, [0.3, 0.52, s * 0.04], [0.38, 0.65, s * 0.08], 0.008); for (const [kind, s] of [['wingL', 1], ['wingR', -1]]) { k.part(kind, 0, 0.56, s * 0.05); k.ball(C.glass, -0.04, 0.6, s * 0.2, 0.14, 0.02, 0.18); k.end(); } };
R.mosquito = (k) => { k.ball(C.dkgrey, 0, 0.4, 0, 0.22, 0.05, 0.05, [0, 0, 0.2]); k.ball(C.dkgrey, 0.24, 0.45, 0, 0.06); k.rod(C.dark, [0.28, 0.44, 0], [0.45, 0.32, 0], 0.008); for (let i = 0; i < 3; i++) for (const s of [-1, 1]) k.tube(C.dark, [[0.05 - i * 0.05, 0.38, 0], [0.05 - i * 0.08, 0.5, s * 0.15], [0.05 - i * 0.12, 0, s * 0.3]], 0.006, false); for (const [kind, s] of [['wingL', 1], ['wingR', -1]]) { k.part(kind, 0, 0.44, s * 0.03); k.ball(C.glass, -0.05, 0.46, s * 0.16, 0.14, 0.01, 0.14); k.end(); } };
R.butterfly = (k) => { k.ball(C.dark, 0, 0.5, 0, 0.04, 0.22, 0.04); k.ball(C.dark, 0, 0.75, 0, 0.05); for (const s of [-1, 1]) k.rod(C.dark, [0, 0.78, 0], [s * 0.08, 0.95, 0.03], 0.008); for (const [kind, s] of [['wingL', 1], ['wingR', -1]]) { k.part(kind, 0, 0.5, 0); k.ball('main', s * 0.24, 0.62, 0, 0.22, 0.2, 0.02, [0, 0, s * 0.4]); k.ball('main', s * 0.18, 0.34, 0, 0.15, 0.13, 0.02, [0, 0, -s * 0.4]); k.ball(C.white, s * 0.3, 0.66, 0.022, 0.06, 0.06, 0.01); k.ball(C.yellow, s * 0.2, 0.32, 0.022, 0.05, 0.05, 0.01); k.end(); } };
// butterflies flap around the body (y axis): mark them so world3d knows
R.butterfly.flapY = true;
R.bird = (k) => bird(k, { col: 'main', belly: C.cream });
R.duck = (k) => bird(k, { col: C.white, headCol: C.dkgreen, beak: C.orange, beakLen: 0.12, legH: 0.04, wingCol: C.grey });
R.parrot = (k) => bird(k, { col: C.red, belly: C.yellow, wingCol: C.blue, tailCol: C.blue, beak: C.dark, beakDown: 0.5, upright: true });
R.owl = (k) => { bird(k, { col: C.brown, belly: C.tan, upright: true, beak: C.orange, beakLen: 0.06, bigEyes: true, legH: 0.05 }); for (const s of [-1, 1]) k.cone(C.brown, 0.06, 0.82, s * 0.07, 0.04, 0.1, null, 4); };
R.swan = (k) => bird(k, { col: C.white, neck: 0.3, beak: C.orange, legH: 0.02 });
R.flamingo = (k) => bird(k, { col: C.pink, neck: 0.25, legH: 0.55, legCol: C.pink, beak: C.dark, beakDown: 0.8 });
R.penguin = (k) => { k.ball(C.black, 0, 0.42, 0, 0.22, 0.36, 0.2); k.ball(C.white, 0.08, 0.38, 0, 0.16, 0.3, 0.17); k.ball(C.black, 0.02, 0.82, 0, 0.15); k.ball(C.white, 0.1, 0.8, 0, 0.09, 0.09, 0.11); k.cone(C.orange, 0.2, 0.8, 0, 0.035, 0.1, [0, 0, -PI / 2], 6); k.eyes(0.13, 0.86, 0.06, 0.018); for (const s of [-1, 1]) k.box(C.orange, 0.06, 0.02, s * 0.08, 0.14, 0.03, 0.07); for (const [kind, s] of [['wingL', 1], ['wingR', -1]]) { k.part(kind, 0, 0.6, s * 0.18); k.ball(C.black, 0, 0.45, s * 0.21, 0.07, 0.2, 0.03, [s * 0.3, 0, 0]); k.end(); } };
R.bat = (k) => bird(k, { col: C.dark, beak: C.dark, beakLen: 0.04, legH: 0, membrane: true, wing: 1.2 });
R.dragon = (k) => { const q = quad(k, { col: C.green, len: 0.9, legH: 0.25, body: 0.22, head: 0.16, neck: 0.25, headLong: 1.5, snoutLen: 0.6, horns: C.cream, tail: 'thick', ears: false }); for (let i = 0; i < 6; i++) k.cone(C.orange, -0.35 + i * 0.13, q.by + q.bR * 0.95, 0, 0.04, 0.1, null, 4); for (const [kind, s] of [['wingL', 1], ['wingR', -1]]) { k.part(kind, 0, q.by + 0.1, s * 0.12); k.slab(C.dkgreen, [[0.2, 0], [0, 0.55], [-0.15, 0.3], [-0.3, 0.45], [-0.3, 0]], 0.02, 0, q.by + 0.1, s * 0.12, [s * PI / 2, 0, 0]); k.end(); } };
R.fish = (k) => fish(k, { col: 'main', stripes: C.white });
R.shark = (k) => fish(k, { col: C.grey, belly: C.white, l: 0.65, h: 0.2, w: 0.16, dorsal: 'shark', tail: 1.2 });
R.whale = (k) => fish(k, { col: C.navy, belly: C.sky, l: 0.7, h: 0.3, w: 0.26, fluke: true, eyeWhite: false });
R.dolphin = (k) => fish(k, { col: C.blue, belly: C.white, l: 0.6, h: 0.18, w: 0.14, fluke: true, beak: true, dorsal: 'shark' });

// plants
R.tree = (k) => tree(k);
R.bush = (k) => { for (const [x, y, z, r] of [[0, 0.25, 0, 0.27], [0.25, 0.18, 0.05, 0.2], [-0.25, 0.18, -0.03, 0.21], [0.05, 0.38, 0, 0.18]]) k.ball(C.green, x, y, z, r); };
R.palm_tree = (k) => { const r = rng(4); const pts = []; for (let i = 0; i < 6; i++) { const y = i * 0.17, x = Math.sin(i * 0.4) * 0.12; pts.push([x, y]); k.cyl(C.wood, x, y + 0.08, 0, 0.07 - i * 0.005, 0.16, [0, 0, -0.08], 7); } const top = [0.18, 1.0]; for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU; k.slab(C.leaf, leafShape(0.5, 0.08), 0.02, top[0], top[1], 0, [Math.sin(a) * 0.4, -a, -0.5 - r() * 0.3]); } for (const [x, z] of [[0.08, 0.05], [0.2, -0.05], [0.14, 0.1]]) k.ball(C.brown, x + 0.04, 0.95, z, 0.05); };
R.flower = (k) => { k.cyl(C.leaf, 0, 0.35, 0, 0.02, 0.7, null, 6); k.slab(C.leaf, leafShape(0.25, 0.07), 0.015, 0, 0.3, 0, [0, 0, 0.6]); k.slab(C.leaf, leafShape(0.22, 0.06), 0.015, 0, 0.4, 0, [0, PI, 0.5]); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; k.ball('main', Math.cos(a) * 0.12, 0.75 + Math.sin(a) * 0.12, 0, 0.09, 0.06, 0.025, [0, 0, a]); } k.ball(C.yellow, 0, 0.75, 0.02, 0.06, 0.06, 0.04); };
R.house_plant = (k) => { k.lathe(C.terracotta, [[0, 0], [0.15, 0], [0.2, 0.3], [0.22, 0.3], [0.22, 0.33], [0, 0.33]]); for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU; k.ball(C.leaf, Math.cos(a) * 0.14, 0.55 + (i % 2) * 0.12, Math.sin(a) * 0.14, 0.06, 0.2, 0.03, [Math.sin(a) * 0.5, -a, -Math.cos(a) * 0.5]); } };
R.grass = (k) => { const r = rng(3); for (let i = 0; i < 18; i++) { const x = (r() - 0.5) * 0.9, z = (r() - 0.5) * 0.5, h = 0.25 + r() * 0.35; k.cone(i % 3 ? C.green : C.dkgreen, x, h / 2, z, 0.035, h, [(r() - 0.5) * 0.4, 0, (r() - 0.5) * 0.4], 3); } };
R.cactus = (k) => { k.cyl(C.dkgreen, 0, 0.45, 0, 0.12, 0.9, null, 8); k.ball(C.dkgreen, 0, 0.9, 0, 0.12); for (const s of [-1, 1]) { const h = s > 0 ? 0.45 : 0.35; k.rod(C.dkgreen, [0, h, 0], [s * 0.25, h, 0], 0.07); k.cyl(C.dkgreen, s * 0.25, h + 0.15, 0, 0.07, 0.3, null, 8); k.ball(C.dkgreen, s * 0.25, h + 0.3, 0, 0.07); } k.ball(C.pink, 0, 1.0, 0, 0.05); k.cyl(C.sand, 0, 0.02, 0, 0.3, 0.04, null, 10); };
R.mushroom = (k) => { k.cyl(C.cream, 0, 0.18, 0, 0.09, 0.36, null, 10); k.lathe(C.red, [[0, 0.32], [0.38, 0.32], [0.36, 0.42], [0.28, 0.55], [0.14, 0.62], [0, 0.64]]); for (const [x, y, z] of [[0.15, 0.56, 0.12], [-0.12, 0.52, 0.2], [0.25, 0.44, -0.15], [0, 0.6, -0.1], [0.05, 0.47, 0.3]]) k.ball(C.white, x, y, z, 0.05, 0.03, 0.05); };
R.leaf = (k) => { k.slab(C.leaf, leafShape(0.9, 0.28), 0.04, -0.45, 0.4, 0, [0, 0, 0.3]); k.rod(C.dkgreen, [-0.5, 0.38, 0.03], [0.4, 0.67, 0.03], 0.012); };
R.broccoli = (k) => { k.cyl(C.leaf, 0, 0.25, 0, 0.1, 0.5, null, 8); for (const [x, y, z, r] of [[0, 0.6, 0, 0.2], [0.18, 0.5, 0.05, 0.15], [-0.18, 0.5, -0.05, 0.16], [0.05, 0.5, 0.18, 0.14], [0, 0.52, -0.18, 0.14]]) k.ball(C.dkgreen, x, y, z, r); };
R.garden = (k) => { k.box(C.brown, 0, 0.04, 0, 1.2, 0.08, 0.6); const cols = [C.red, C.yellow, C.pink, C.purple, 'main']; for (let i = 0; i < 5; i++) { const x = -0.45 + i * 0.22; k.cyl(C.leaf, x, 0.25, (i % 2) * 0.15 - 0.07, 0.015, 0.36, null, 5); for (let j = 0; j < 5; j++) { const a = (j / 5) * TAU; k.ball(cols[i], x + Math.cos(a) * 0.06, 0.44 + Math.sin(a) * 0.06, (i % 2) * 0.15 - 0.07, 0.05, 0.035, 0.015, [0, 0, a]); } k.ball(C.yellow, x, 0.44, (i % 2) * 0.15 - 0.05, 0.03); } };
// food
R.apple = fruit(C.red); R.pear = (k) => { k.lathe('#b5d65a', [[0, 0], [0.2, 0.05], [0.26, 0.18], [0.2, 0.36], [0.12, 0.5], [0.1, 0.58], [0, 0.62]]); k.cyl(C.trunk, 0, 0.66, 0, 0.012, 0.08, null, 5); };
R.blueberry = (k) => { for (const [x, z] of [[0, 0], [0.3, 0.1], [-0.25, 0.15], [0.05, -0.25]]) { k.round(C.navy, x, 0.16, z, 0.16); k.ball(C.dark, x, 0.31, z, 0.04); } };
R.blackberry = (k) => { const r = rng(6); for (let i = 0; i < 26; i++) { const a = r() * TAU, b = r() * PI; k.ball(C.dark, Math.sin(b) * Math.cos(a) * 0.2, 0.28 + Math.cos(b) * 0.26, Math.sin(b) * Math.sin(a) * 0.2, 0.08); } k.slab(C.leaf, star(5, 0.12, 0.04), 0.02, 0, 0.56, 0, [PI / 2, 0, 0]); };
R.grapes = (k) => { const pos = [[0, 0.7], [-0.12, 0.62], [0.12, 0.62], [0, 0.55], [-0.2, 0.52], [0.2, 0.52], [-0.1, 0.44], [0.1, 0.44], [0, 0.35], [-0.06, 0.26], [0.06, 0.26], [0, 0.17]]; pos.forEach(([x, y], i) => k.round(C.purple, x, y, (i % 3 - 1) * 0.06, 0.08)); k.cyl(C.trunk, 0, 0.82, 0, 0.015, 0.12, null, 5); k.slab(C.leaf, star(5, 0.13, 0.08), 0.015, 0.12, 0.84, 0, [0, 0, 0.3]); };
R.strawberry = (k) => { k.lathe(C.red, [[0, 0], [0.12, 0.06], [0.22, 0.25], [0.24, 0.42], [0.15, 0.5], [0, 0.5]]); for (let i = 0; i < 18; i++) { const a = i * 2.4, y = 0.1 + (i % 6) * 0.06, r = 0.1 + y * 0.28; k.ball(C.yellow, Math.cos(a) * r, y, Math.sin(a) * r, 0.012); } k.slab(C.leaf, star(6, 0.18, 0.06), 0.02, 0, 0.52, 0, [PI / 2, 0, 0]); };
R.pineapple = (k) => { k.ball(C.gold, 0, 0.35, 0, 0.24, 0.35, 0.24); for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU; k.cone(C.dkgreen, Math.cos(a) * 0.05, 0.82, Math.sin(a) * 0.05, 0.04, 0.35, [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4], 4); } for (let i = 0; i < 20; i++) { const a = i * 2.4, y = 0.1 + (i % 7) * 0.08; k.ball(C.orange, Math.cos(a) * 0.23 * Math.sin((y / 0.7) * PI + 0.2), y, Math.sin(a) * 0.23 * Math.sin((y / 0.7) * PI + 0.2), 0.02); } };
R.watermelon = (k) => { k.round(C.dkgreen, 0, 0.3, 0, 0.42, 0.3, 0.3); for (let i = 0; i < 6; i++) k.ball(C.green, 0, 0.3, 0, 0.43, 0.3 * Math.cos((i / 6) * PI) * 1.01 + 0.01, 0.03, [(i / 6) * PI, 0, 0]); };
R.banana = (k) => { const pts = []; for (let i = 0; i <= 8; i++) { const a = -0.9 + (i / 8) * 1.8; pts.push([Math.sin(a) * 0.5, 0.55 - Math.cos(a) * 0.45, 0]); } k.tube(C.yellow, pts, 0.08); k.ball(C.brown, pts[8][0], pts[8][1], 0, 0.04); };
R.carrot = (k) => { k.cone(C.orange, 0, 0.35, 0, 0.12, 0.7, [PI, 0, 0], 8); for (let i = 0; i < 4; i++) k.cone(C.leaf, (i - 1.5) * 0.04, 0.82, 0, 0.03, 0.25, [0, 0, (i - 1.5) * 0.3], 4); };
R.potato = (k) => { k.ball(C.tan, 0, 0.22, 0, 0.35, 0.2, 0.24); for (const [x, y, z] of [[0.1, 0.35, 0.15], [-0.2, 0.3, 0.12], [0.25, 0.25, -0.1]]) k.ball(C.brown, x, y, z, 0.025); };
R.onion = (k) => { k.lathe(C.purple, [[0, 0], [0.15, 0.03], [0.28, 0.2], [0.24, 0.4], [0.08, 0.6], [0.02, 0.75], [0, 0.78]]); k.cone(C.leaf, 0, 0.88, 0, 0.02, 0.2, null, 4); };
R.peas = (k) => { k.ball(C.leaf, 0, 0.12, 0, 0.5, 0.1, 0.12); for (let i = 0; i < 5; i++) k.round(C.green, -0.32 + i * 0.16, 0.17, 0.04, 0.08); };
R.string_bean = (k) => { const pts = []; for (let i = 0; i <= 8; i++) pts.push([-0.5 + i * 0.125, 0.15 + Math.sin(i * 0.8) * 0.05, 0]); k.tube(C.leaf, pts, 0.05); };
R.asparagus = (k) => { for (let i = 0; i < 5; i++) { const x = (i - 2) * 0.07; k.cyl(C.leaf, x, 0.45, (i % 2) * 0.05, 0.03, 0.9, [0, 0, (i - 2) * 0.05], 6); k.cone(C.dkgreen, x - (i - 2) * 0.02, 0.95, (i % 2) * 0.05, 0.04, 0.1, null, 6); } k.ring(C.red, 0, 0.3, 0.025, 0.14, 0.02, [PI / 2, 0, 0]); };
R.peanut = (k) => { k.ball(C.tan, -0.15, 0.17, 0, 0.18, 0.15, 0.15); k.ball(C.tan, 0.17, 0.17, 0, 0.17, 0.14, 0.14); };
R.bread = (k) => { k.ball(C.wood, 0, 0.2, 0, 0.45, 0.2, 0.24); for (const x of [-0.2, 0, 0.2]) k.box(C.cream, x, 0.38, 0, 0.03, 0.02, 0.3, [0, 0.4, 0]); };
R.cookie = (k) => { k.cyl(C.wood, 0, 0.05, 0, 0.4, 0.1, null, 16); for (const [x, z] of [[0.1, 0.1], [-0.15, 0.05], [0.05, -0.2], [-0.05, 0.25], [0.22, -0.08]]) k.ball(C.brown, x, 0.11, z, 0.04); };
R.pizza = (k) => { k.slab(C.gold, [[0, 0], [0.8, 0.25], [0.8, -0.25]], 0.05, -0.4, 0.03, 0, [PI / 2, 0, 0]); k.box(C.wood, 0.42, 0.04, 0, 0.08, 0.08, 0.52); for (const [x, z] of [[-0.05, 0], [0.2, 0.1], [0.25, -0.1]]) k.cyl(C.red, x, 0.065, z, 0.05, 0.015, null, 10); };
R.hamburger = (k) => { k.lathe(C.wood, [[0, 0], [0.38, 0], [0.38, 0.06], [0, 0.06]]); k.cyl(C.leaf, 0, 0.08, 0, 0.42, 0.03, null, 12); k.cyl(C.brown, 0, 0.13, 0, 0.39, 0.08, null, 14); k.box(C.yellow, 0, 0.18, 0, 0.6, 0.02, 0.6, [0, 0.4, 0]); k.lathe(C.wood, [[0.38, 0.19], [0.36, 0.28], [0.25, 0.37], [0, 0.4]]); for (let i = 0; i < 6; i++) { const a = i * 1.1; k.ball(C.cream, Math.cos(a) * 0.2, 0.36, Math.sin(a) * 0.2, 0.015, 0.008, 0.025); } };
R.hot_dog = (k) => { k.ball(C.wood, 0, 0.12, 0, 0.45, 0.1, 0.16); k.ball(C.red, 0, 0.2, 0, 0.5, 0.07, 0.07); const pts = []; for (let i = 0; i <= 8; i++) pts.push([-0.35 + i * 0.09, 0.28, (i % 2 ? 0.03 : -0.03)]); k.tube(C.yellow, pts, 0.012); };
R.sandwich = (k) => { const tri = [[0, 0], [0.8, 0], [0, 0.6]]; k.slab(C.cream, tri, 0.06, -0.3, 0.04, 0.3, [-PI / 2, 0, 0]); k.slab(C.leaf, tri, 0.03, -0.3, 0.09, 0.32, [-PI / 2, 0, 0]); k.slab(C.pink, tri, 0.04, -0.3, 0.13, 0.3, [-PI / 2, 0, 0]); k.slab(C.cream, tri, 0.06, -0.3, 0.19, 0.3, [-PI / 2, 0, 0]); };
R.steak = (k) => { k.ball(C.brown, 0, 0.08, 0, 0.42, 0.08, 0.3); k.ball(C.white, 0.15, 0.13, 0.05, 0.08, 0.04, 0.08); };
R.donut = (k) => { k.ring(C.wood, 0, 0.14, 0, 0.26, 0.14, [PI / 2, 0, 0]); k.ring(C.pink, 0, 0.19, 0, 0.26, 0.12, [PI / 2, 0, 0]); for (let i = 0; i < 10; i++) { const a = i * 0.63; k.box([C.yellow, C.blue, C.white][i % 3], Math.cos(a) * 0.26, 0.31, Math.sin(a) * 0.26, 0.05, 0.015, 0.015, [0, a * 2, 0]); } };
R.cake = (k) => { k.cyl(C.pink, 0, 0.17, 0, 0.42, 0.34, null, 18); k.cyl(C.white, 0, 0.35, 0, 0.43, 0.04, null, 18); k.cyl(C.cream, 0, 0.5, 0, 0.28, 0.26, null, 16); k.cyl(C.white, 0, 0.64, 0, 0.29, 0.03, null, 16); k.ball(C.red, 0, 0.69, 0, 0.05); };
R.birthday_cake = (k) => { R.cake(k); for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; k.cyl(['main', C.yellow, C.blue, C.pink, C.green][i], Math.cos(a) * 0.18, 0.74, Math.sin(a) * 0.18, 0.015, 0.14, null, 6); k.cone(C.orange, Math.cos(a) * 0.18, 0.84, Math.sin(a) * 0.18, 0.02, 0.05, null, 5); } };
R.ice_cream = (k) => { k.cone(C.wood, 0, 0.3, 0, 0.16, 0.6, [PI, 0, 0], 10); k.round(C.pink, 0, 0.66, 0, 0.18); k.round(C.cream, 0, 0.88, 0, 0.15); k.ball(C.red, 0, 1.05, 0, 0.04); };
R.lollipop = (k) => { k.cyl(C.white, 0, 0.3, 0, 0.02, 0.6, null, 6); k.cyl('main', 0, 0.75, 0, 0.22, 0.07, [PI / 2, 0, 0], 18); k.ring(C.white, 0, 0.75, 0.04, 0.12, 0.015, null); };
R.popsicle = (k) => { k.box(C.wood, 0, 0.12, 0, 0.06, 0.25, 0.02); k.box('main', 0, 0.48, 0, 0.26, 0.5, 0.1); k.ball('main', 0, 0.72, 0, 0.13, 0.06, 0.05); };
// drinks & kitchen
R.cup = (k) => { k.lathe('main', [[0, 0], [0.18, 0], [0.22, 0.4], [0.2, 0.4], [0.17, 0.03], [0, 0.03]]); k.ring('main', 0.22, 0.22, 0, 0.09, 0.025, null, PI * 1.2); };
R.mug = R.cup; R.coffee_cup = (k) => { R.cup(k); k.cyl(C.brown, 0, 0.36, 0, 0.19, 0.01, null, 14); k.cyl(C.white, 0, 0.0, 0, 0.3, 0.02, null, 16); };
R.wine_glass = (k) => { k.lathe(C.glass, [[0, 0], [0.16, 0], [0.16, 0.02], [0.02, 0.04], [0.02, 0.4], [0.15, 0.5], [0.18, 0.7], [0.16, 0.85], [0.15, 0.85]]); k.lathe(C.red, [[0, 0.48], [0.14, 0.52], [0.16, 0.65], [0, 0.65]]); };
R.wine_bottle = (k) => { k.lathe(C.dkgreen, [[0, 0], [0.18, 0], [0.18, 0.6], [0.07, 0.8], [0.06, 1.05], [0, 1.05]]); k.cyl(C.cream, 0, 0.35, 0, 0.183, 0.2, null, 14); k.cyl(C.red, 0, 1.0, 0, 0.065, 0.1, null, 8); };
R.teapot = (k) => { k.lathe('main', [[0, 0], [0.22, 0], [0.32, 0.15], [0.3, 0.32], [0.18, 0.42], [0, 0.44]]); k.ball(C.white, 0, 0.47, 0, 0.05); k.tube('main', [[0.25, 0.15, 0], [0.4, 0.25, 0], [0.5, 0.42, 0]], 0.035); k.ring('main', -0.32, 0.25, 0, 0.1, 0.025, [0, 0, PI / 2], PI); };
R.vase = (k) => { k.lathe('main', [[0, 0], [0.15, 0], [0.26, 0.2], [0.24, 0.45], [0.1, 0.7], [0.14, 0.85], [0, 0.85]]); for (const [x, c] of [[-0.06, C.red], [0.04, C.yellow], [0.1, C.pink]]) { k.cyl(C.leaf, x, 0.95, 0, 0.01, 0.3, [0, 0, -x * 2], 5); k.ball(c, x * 2, 1.1, 0, 0.06); } };
R.bucket = (k) => { k.lathe(C.silver, [[0, 0], [0.22, 0], [0.3, 0.5], [0.28, 0.5], [0.2, 0.03], [0, 0.03]]); k.ring(C.dkgrey, 0, 0.5, 0, 0.29, 0.012, null, PI); };
R.paint_can = (k) => { k.cyl(C.silver, 0, 0.25, 0, 0.25, 0.5, null, 16); k.cyl('main', 0, 0.25, 0, 0.255, 0.25, null, 16); k.ball('main', 0.1, 0.51, 0.1, 0.12, 0.02, 0.1); };
R.basket = (k) => { k.lathe(C.wood, [[0, 0], [0.3, 0], [0.38, 0.3], [0.35, 0.3], [0.27, 0.03], [0, 0.03]]); k.ring(C.wood, 0, 0.3, 0, 0.36, 0.02, null, PI); for (let i = 0; i < 3; i++) k.ring(C.brown, 0, 0.08 + i * 0.09, 0, 0.31 + i * 0.025, 0.012, [PI / 2, 0, 0]); };
R.frying_pan = (k) => { k.lathe(C.dark, [[0, 0], [0.32, 0], [0.36, 0.1], [0.34, 0.1], [0.3, 0.02], [0, 0.02]]); k.box(C.brown, 0.6, 0.08, 0, 0.45, 0.05, 0.07); };
R.spoon = (k) => { k.box(C.silver, -0.15, 0.04, 0, 0.6, 0.03, 0.06); k.ball(C.silver, 0.25, 0.05, 0, 0.14, 0.04, 0.09); };
R.fork = (k) => { k.box(C.silver, -0.15, 0.04, 0, 0.6, 0.03, 0.06); k.box(C.silver, 0.17, 0.04, 0, 0.1, 0.03, 0.14); for (let i = -1.5; i <= 1.5; i++) k.box(C.silver, 0.3, 0.04, i * 0.04, 0.18, 0.025, 0.02); };
R.knife = (k) => { k.box(C.dark, -0.3, 0.05, 0, 0.35, 0.07, 0.05); k.slab(C.silver, [[0, -0.05], [0.55, -0.05], [0.6, 0.05], [0, 0.06]], 0.02, -0.12, 0.05, 0); };
R.toaster = (k) => { k.box(C.silver, 0, 0.25, 0, 0.6, 0.5, 0.35); for (const x of [-0.12, 0.12]) k.box(C.wood, x, 0.5, 0, 0.08, 0.12, 0.25); k.box(C.dark, 0.31, 0.3, 0, 0.03, 0.05, 0.08); };
R.microwave = (k) => { k.box(C.white, 0, 0.25, 0, 0.8, 0.5, 0.45); k.box(C.dark, -0.08, 0.25, 0.226, 0.5, 0.35, 0.01); k.box(C.grey, 0.28, 0.25, 0.226, 0.15, 0.35, 0.01); };
R.oven = (k) => { k.box(C.white, 0, 0.4, 0, 0.7, 0.8, 0.6); k.box(C.dark, 0, 0.32, 0.301, 0.5, 0.35, 0.01); k.box(C.silver, 0, 0.55, 0.32, 0.45, 0.03, 0.03); for (let i = 0; i < 4; i++) k.cyl(C.dark, -0.24 + i * 0.16, 0.72, 0.31, 0.03, 0.02, [PI / 2, 0, 0], 8); };
R.stove = (k) => { R.oven(k); for (const [x, z] of [[-0.17, 0.15], [0.17, 0.15], [-0.17, -0.15], [0.17, -0.15]]) k.ring(C.dark, x, 0.81, z, 0.09, 0.015, [PI / 2, 0, 0]); };
R.dishwasher = (k) => { k.box(C.silver, 0, 0.4, 0, 0.6, 0.8, 0.6); k.box(C.grey, 0, 0.72, 0.301, 0.56, 0.1, 0.01); k.box(C.dark, 0, 0.62, 0.32, 0.3, 0.03, 0.03); };
R.washing_machine = (k) => { k.box(C.white, 0, 0.4, 0, 0.65, 0.8, 0.6); k.ring(C.grey, 0, 0.35, 0.3, 0.2, 0.04); k.cyl(C.glass, 0, 0.35, 0.3, 0.19, 0.02, [PI / 2, 0, 0], 16); k.box(C.grey, 0, 0.72, 0.301, 0.6, 0.1, 0.01); };
R.sink = (k) => { k.box(C.white, 0, 0.35, 0, 0.7, 0.1, 0.45); k.cyl(C.white, 0, 0.15, 0, 0.06, 0.3, null, 8); k.tube(C.silver, [[0, 0.4, -0.18], [0, 0.6, -0.18], [0, 0.6, -0.05], [0, 0.52, 0]], 0.02); };
R.bathtub = (k) => { k.ball(C.white, 0, 0.25, 0, 0.6, 0.22, 0.3); k.box(C.white, 0, 0.12, 0, 1.05, 0.25, 0.5); k.cyl(C.water, 0, 0.36, 0, 0.27, 0.01, null, 16); for (const s of [-1, 1]) k.cyl(C.gold, s * 0.4, 0.04, s * 0.15, 0.03, 0.08, null, 6); };
R.toilet = (k) => { k.lathe(C.white, [[0, 0], [0.12, 0], [0.14, 0.25], [0.24, 0.35], [0.24, 0.4], [0, 0.4]]); k.cyl(C.white, 0, 0.42, 0, 0.25, 0.03, null, 16); k.box(C.white, -0.25, 0.6, 0, 0.15, 0.4, 0.4); };
R.hot_tub = (k) => { k.cyl(C.wood, 0, 0.2, 0, 0.5, 0.4, null, 14); k.cyl(C.water, 0, 0.38, 0, 0.45, 0.03, null, 14); for (let i = 0; i < 6; i++) k.ball(C.white, Math.cos(i) * 0.3, 0.42, Math.sin(i) * 0.3, 0.04); };
R.cooler = (k) => { k.box(C.blue, 0, 0.2, 0, 0.7, 0.4, 0.4); k.box(C.white, 0, 0.43, 0, 0.72, 0.06, 0.42); k.box(C.white, 0, 0.5, 0, 0.3, 0.03, 0.05); };

// furniture & house things
R.chair = (k) => { k.box('main', 0, 0.42, 0, 0.45, 0.06, 0.45); k.box('main', -0.21, 0.72, 0, 0.05, 0.55, 0.45); for (const [x, z] of [[-0.19, -0.19], [0.19, -0.19], [-0.19, 0.19], [0.19, 0.19]]) k.cyl(C.wood, x, 0.2, z, 0.025, 0.4, null, 6); };
R.bench = (k) => { for (let i = 0; i < 3; i++) k.box(C.wood, 0, 0.38, -0.12 + i * 0.12, 1.1, 0.04, 0.1); for (let i = 0; i < 2; i++) k.box(C.wood, 0, 0.6 + i * 0.12, -0.2, 1.1, 0.08, 0.03); for (const x of [-0.45, 0.45]) { k.box(C.dark, x, 0.19, 0, 0.05, 0.38, 0.35); k.box(C.dark, x, 0.55, -0.19, 0.05, 0.35, 0.03); } };
R.table = (k) => { k.box(C.wood, 0, 0.5, 0, 0.9, 0.05, 0.6); for (const [x, z] of [[-0.4, -0.25], [0.4, -0.25], [-0.4, 0.25], [0.4, 0.25]]) k.cyl(C.wood, x, 0.25, z, 0.03, 0.5, null, 6); };
R.bed = (k) => { k.box(C.wood, 0, 0.15, 0, 1.2, 0.15, 0.7); k.box(C.white, 0, 0.27, 0, 1.15, 0.1, 0.68); k.box('main', 0.12, 0.33, 0, 0.85, 0.05, 0.7); k.ball(C.white, -0.42, 0.36, 0, 0.12, 0.06, 0.25); k.box(C.wood, -0.6, 0.35, 0, 0.05, 0.55, 0.72); };
R.couch = (k) => { k.box('main', 0, 0.2, 0, 1.2, 0.2, 0.55); k.box('main', 0, 0.45, -0.2, 1.2, 0.35, 0.15); for (const s of [-1, 1]) k.box('main', s * 0.6, 0.35, 0, 0.12, 0.3, 0.55); for (const s of [-1, 1]) k.box('main', s * 0.27, 0.34, 0.04, 0.52, 0.08, 0.42); };
R.dresser = (k) => { k.box(C.wood, 0, 0.45, 0, 0.7, 0.9, 0.4); for (let i = 0; i < 3; i++) { k.box(C.tan, 0, 0.17 + i * 0.28, 0.2, 0.64, 0.24, 0.01); k.ball(C.gold, 0, 0.17 + i * 0.28, 0.22, 0.025); } };
R.pillow = (k) => { k.ball('main', 0, 0.12, 0, 0.42, 0.12, 0.3); };
R.picture_frame = (k) => { k.box(C.gold, 0, 0.5, 0, 0.7, 0.9, 0.05); k.box(C.sky, 0, 0.5, 0.026, 0.56, 0.76, 0.01); k.cone(C.green, -0.08, 0.3, 0.035, 0.18, 0.22, null, 3); k.ball(C.yellow, 0.15, 0.7, 0.035, 0.06, 0.06, 0.01); };
R.The_Mona_Lisa = (k) => { k.box(C.gold, 0, 0.5, 0, 0.66, 0.9, 0.05); k.box('#8a8a55', 0, 0.5, 0.026, 0.54, 0.78, 0.01); k.ball(C.skin, 0, 0.66, 0.04, 0.09, 0.11, 0.02); k.ball(C.dark, 0, 0.72, 0.035, 0.12, 0.1, 0.02); k.ball(C.dark, 0, 0.35, 0.04, 0.18, 0.2, 0.02); };
R.door = (k) => { k.box(C.wood, 0, 0.5, 0, 0.5, 1.0, 0.06); for (const y of [0.3, 0.72]) k.box(C.tan, 0, y, 0.031, 0.38, 0.3, 0.01); k.ball(C.gold, 0.18, 0.5, 0.05, 0.03); };
R.stairs = (k) => { for (let i = 0; i < 5; i++) k.box('main', 0.3 - i * 0.15, 0.1 + i * 0.1, 0, 0.15 * (i + 1) > 0 ? 0.15 : 0.15, 0.2 + i * 0.2, 0.5).position.y = (0.2 + i * 0.2) / 2; };
R.fireplace = (k) => { k.box(C.terracotta, 0, 0.4, 0, 0.9, 0.8, 0.3); k.box(C.dark, 0, 0.28, 0.1, 0.5, 0.45, 0.12); k.box(C.stone, 0, 0.82, 0.03, 1.0, 0.06, 0.38); for (const [x, h, c] of [[-0.08, 0.2, C.orange], [0.05, 0.26, C.yellow], [0.12, 0.16, C.red]]) k.cone(c, x, 0.12 + h / 2, 0.12, 0.06, h, null, 5); };
R.floor_lamp = (k) => { k.cyl(C.dark, 0, 0.02, 0, 0.18, 0.04, null, 12); k.cyl(C.dark, 0, 0.6, 0, 0.02, 1.2, null, 6); k.lathe(C.cream, [[0.12, 1.15], [0.22, 1.4], [0.21, 1.4], [0.11, 1.15]]); k.ball(C.yellow, 0, 1.2, 0, 0.06); };
R.light_bulb = (k) => { k.round(C.yellow, 0, 0.6, 0, 0.3); k.lathe(C.yellow, [[0.12, 0.25], [0.18, 0.4], [0.2, 0.45]]); k.cyl(C.silver, 0, 0.2, 0, 0.12, 0.2, null, 10); for (let i = 0; i < 3; i++) k.ring(C.grey, 0, 0.13 + i * 0.06, 0, 0.12, 0.015, [PI / 2, 0, 0]); };
R.lantern = (k) => { k.cyl(C.dark, 0, 0.05, 0, 0.2, 0.1, null, 6); k.cyl(C.yellow, 0, 0.35, 0, 0.16, 0.5, null, 6); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; k.cyl(C.dark, Math.cos(a) * 0.17, 0.35, Math.sin(a) * 0.17, 0.012, 0.5, null, 4); } k.cone(C.dark, 0, 0.7, 0, 0.22, 0.2, null, 6); k.ring(C.dark, 0, 0.85, 0, 0.07, 0.015); };
R.candle = (k) => { k.cyl(C.cream, 0, 0.3, 0, 0.1, 0.6, null, 12); k.cyl(C.dark, 0, 0.63, 0, 0.008, 0.06, null, 4); k.ball(C.orange, 0, 0.72, 0, 0.04, 0.08, 0.04); k.ball(C.yellow, 0, 0.71, 0.01, 0.02, 0.05, 0.02); k.cyl(C.gold, 0, 0.02, 0, 0.18, 0.04, null, 12); };
R.chandelier = (k) => { k.cyl(C.gold, 0, 0.9, 0, 0.01, 0.3, null, 4); k.ball(C.gold, 0, 0.7, 0, 0.08); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; k.rod(C.gold, [0, 0.68, 0], [Math.cos(a) * 0.35, 0.55, Math.sin(a) * 0.35], 0.015); k.cyl(C.cream, Math.cos(a) * 0.35, 0.62, Math.sin(a) * 0.35, 0.03, 0.12, null, 6); k.ball(C.yellow, Math.cos(a) * 0.35, 0.72, Math.sin(a) * 0.35, 0.025, 0.04, 0.025); } };
R.ceiling_fan = (k) => { k.cyl(C.dark, 0, 0.9, 0, 0.015, 0.25, null, 6); k.cyl(C.white, 0, 0.75, 0, 0.1, 0.08, null, 12); k.part('spin', 0, 0.72, 0, 'y'); for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU; k.box(C.wood, Math.cos(a) * 0.35, 0.72, Math.sin(a) * 0.35, 0.5, 0.015, 0.12, [0, -a, 0]); } k.end(); };
R.fan = (k) => { k.cyl(C.white, 0, 0.02, 0, 0.18, 0.04, null, 12); k.cyl(C.white, 0, 0.3, 0, 0.025, 0.55, null, 6); k.ring(C.grey, 0, 0.72, 0, 0.25, 0.01, [0, PI / 2, 0]); k.part('spin', 0.02, 0.72, 0, 'x'); for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; k.ball('main', 0.02, 0.72 + Math.cos(a) * 0.13, Math.sin(a) * 0.13, 0.02, 0.12, 0.06, [a, 0, 0]); } k.end(); };
// fan blades turn around x (they face you from the side)

// buildings & outdoors
R.house = (k) => house(k);
R.barn = (k) => { house(k, { w: 1.0, h: 0.6, roof: 0.35, wall: C.red, roofCol: C.dkgrey, door: C.white, chimney: false }); };
R.church = (k) => { house(k, { w: 1.0, h: 0.55, roof: 0.35, wall: C.white, roofCol: 'main', chimney: false }); k.box(C.white, 0.35, 0.8, 0, 0.25, 0.6, 0.25); k.cone('main', 0.35, 1.25, 0, 0.2, 0.35, null, 4); k.box(C.gold, 0.35, 1.55, 0, 0.02, 0.2, 0.02); k.box(C.gold, 0.35, 1.58, 0, 0.1, 0.02, 0.02); };
R.castle = (k) => { k.box(C.stone, 0, 0.35, 0, 1.0, 0.7, 0.5); for (const x of [-0.55, 0.55]) { k.cyl(C.stone, x, 0.5, 0, 0.16, 1.0, null, 10); k.cone('main', x, 1.15, 0, 0.2, 0.3, null, 10); k.box('main', x, 1.4, 0, 0.01, 0.2, 0.01); } for (let i = 0; i < 6; i++) k.box(C.stone, -0.4 + i * 0.16, 0.75, 0.2, 0.08, 0.1, 0.1); k.ball(C.dark, 0, 0.2, 0.25, 0.14, 0.2, 0.02); };
R.hospital = (k) => { k.box(C.white, 0, 0.45, 0, 1.0, 0.9, 0.5); for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) if (!(r === 2 && (c === 1 || c === 2))) k.box(C.glass, -0.36 + c * 0.24, 0.2 + r * 0.26, 0.255, 0.14, 0.14, 0.01); k.box(C.red, 0, 0.75, 0.26, 0.2, 0.06, 0.02); k.box(C.red, 0, 0.75, 0.26, 0.06, 0.2, 0.02); };
R.skyscraper = (k) => { k.box(C.navy, 0, 0.75, 0, 0.4, 1.5, 0.4); for (let i = 0; i < 10; i++) k.box(C.glass, 0, 0.1 + i * 0.14, 0.201, 0.36, 0.08, 0.01); k.box(C.navy, 0, 1.6, 0, 0.25, 0.2, 0.25); k.cyl(C.grey, 0, 1.85, 0, 0.012, 0.3, null, 4); };
R.jail = (k) => { k.box(C.stone, 0, 0.4, 0, 0.9, 0.8, 0.5); k.box(C.dark, 0, 0.4, 0.251, 0.5, 0.4, 0.01); for (let i = 0; i < 6; i++) k.cyl(C.grey, -0.2 + i * 0.08, 0.4, 0.27, 0.012, 0.44, null, 5); };
R.lighthouse = (k) => { for (let i = 0; i < 4; i++) k.cyl(i % 2 ? C.white : C.red, 0, 0.12 + i * 0.25, 0, 0.18 - i * 0.02, 0.25, null, 12); k.cyl(C.yellow, 0, 1.1, 0, 0.12, 0.16, null, 10); k.cyl(C.dark, 0, 1.02, 0, 0.18, 0.03, null, 12); k.cone(C.red, 0, 1.28, 0, 0.15, 0.2, null, 10); };
R.windmill = (k) => { k.lathe(C.white, [[0, 0], [0.28, 0], [0.2, 0.9], [0, 0.9]]); k.cone(C.red, 0, 1.0, 0, 0.24, 0.25, null, 10); k.part('spin', 0, 0.9, 0.24, 'z'); for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.4; k.box(C.wood, Math.cos(a) * 0.3, 0.9 + Math.sin(a) * 0.3, 0.24, 0.6, 0.1, 0.02, [0, 0, a]); } k.ball(C.dark, 0, 0.9, 0.26, 0.05); k.end(); k.box(C.wood, 0, 0.12, 0.24, 0.12, 0.24, 0.02); };
R.tent = (k) => { k.slab('main', [[-0.5, 0], [0.5, 0], [0, 0.6]], 0.9, 0, 0, 0, [0, PI / 2, 0], 0.01); k.slab(C.dark, [[-0.16, 0], [0.16, 0], [0, 0.3]], 0.02, 0.46, 0, 0, [0, PI / 2, 0], 0); };
R.fence = (k) => { for (let i = 0; i < 6; i++) { const x = -0.6 + i * 0.24; k.box(C.white, x, 0.3, 0, 0.1, 0.6, 0.04); k.cone(C.white, x, 0.65, 0, 0.07, 0.1, null, 4); } for (const y of [0.18, 0.45]) k.box(C.white, 0, y, -0.03, 1.4, 0.06, 0.03); };
R.ladder = (k) => { for (const s of [-1, 1]) k.box(C.wood, s * 0.2, 0.6, 0, 0.05, 1.2, 0.05); for (let i = 0; i < 6; i++) k.box(C.wood, 0, 0.12 + i * 0.19, 0, 0.4, 0.04, 0.04); };
R.bridge = (k) => { k.box(C.stone, 0, 0.3, 0, 1.6, 0.1, 0.4); for (const x of [-0.4, 0.4]) { k.box(C.stone, x, 0.15, 0, 0.12, 0.3, 0.35); k.box(C.red, x, 0.7, 0, 0.06, 0.8, 0.06); } for (const z of [-0.18, 0.18]) k.tube(C.red, [[-0.8, 0.38, z], [-0.4, 1.05, z], [0, 0.5, z], [0.4, 1.05, z], [0.8, 0.38, z]], 0.012, false); k.box(C.water, 0, 0.02, 0, 1.6, 0.04, 0.8); };
R.The_Eiffel_Tower = (k) => { for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.rod(C.tan, [sx * 0.35, 0, sz * 0.35], [sx * 0.06, 1.1, sz * 0.06], 0.035, 4); for (const [y, w] of [[0.35, 0.48], [0.75, 0.25]]) k.box(C.tan, 0, y, 0, w, 0.05, w); k.cone(C.tan, 0, 1.35, 0, 0.08, 0.6, null, 4); };
R.The_Great_Wall_of_China = (k) => { for (let i = 0; i < 5; i++) { const x = -0.8 + i * 0.4, y = Math.sin(i) * 0.15 + 0.2; k.box(C.stone, x, y, Math.sin(i * 1.3) * 0.1, 0.42, 0.25, 0.16, [0, 0.2 * Math.cos(i), 0]); for (let j = 0; j < 3; j++) k.box(C.stone, x - 0.14 + j * 0.14, y + 0.16, Math.sin(i * 1.3) * 0.1, 0.06, 0.06, 0.16); } k.box(C.stone, -0.4, 0.45, 0, 0.18, 0.5, 0.2); k.box(C.stone, 0.4, 0.45, 0.05, 0.18, 0.5, 0.2); };
R.mailbox = (k) => { k.cyl(C.wood, 0, 0.3, 0, 0.03, 0.6, null, 6); k.box('main', 0, 0.68, 0, 0.35, 0.14, 0.18); k.cyl('main', 0, 0.75, 0, 0.09, 0.35, [0, 0, PI / 2], 12); k.box(C.red, -0.1, 0.85, 0.1, 0.02, 0.12, 0.02); };
R.fire_hydrant = (k) => { k.cyl(C.red, 0, 0.3, 0, 0.13, 0.55, null, 10); k.round(C.red, 0, 0.6, 0, 0.13, 0.09, 0.13); k.cyl(C.red, 0, 0.03, 0, 0.18, 0.06, null, 10); for (const s of [-1, 1]) k.cyl(C.red, s * 0.17, 0.38, 0, 0.05, 0.1, [0, 0, PI / 2], 8); };
R.traffic_light = (k) => { k.cyl(C.dark, 0, 0.45, 0, 0.03, 0.9, null, 6); k.box(C.dark, 0, 1.05, 0, 0.18, 0.45, 0.14); for (const [y, c] of [[1.2, C.red], [1.05, C.yellow], [0.9, C.green]]) k.cyl(c, 0, y, 0.07, 0.05, 0.02, [PI / 2, 0, 0], 10); };
R.stop_sign = (k) => { k.cyl(C.grey, 0, 0.4, 0, 0.025, 0.8, null, 6); k.slab(C.red, ngon(8, 0.25, 0, 0, PI / 8), 0.03, 0, 0.95, 0); k.box(C.white, 0, 0.95, 0.025, 0.28, 0.06, 0.01); };
R.streetlight = (k) => { k.cyl(C.dark, 0, 0.7, 0, 0.025, 1.4, null, 6); k.tube(C.dark, [[0, 1.4, 0], [0.05, 1.5, 0], [0.25, 1.5, 0]], 0.02, false); k.cone(C.dark, 0.28, 1.45, 0, 0.1, 0.1, null, 8); k.ball(C.yellow, 0.28, 1.39, 0, 0.05); };
R.swing_set = (k) => { for (const s of [-1, 1]) { k.rod('main', [s * 0.5, 0, -0.25], [s * 0.45, 0.9, 0], 0.025); k.rod('main', [s * 0.5, 0, 0.25], [s * 0.45, 0.9, 0], 0.025); } k.rod('main', [-0.45, 0.9, 0], [0.45, 0.9, 0], 0.03); for (const x of [-0.2, 0.2]) { for (const z of [-0.08, 0.08]) k.rod(C.dkgrey, [x, 0.9, z], [x, 0.25, z], 0.006); k.box(C.red, x, 0.25, 0, 0.12, 0.02, 0.2); } };
R.see_saw = (k) => { k.cone(C.dkgrey, 0, 0.12, 0, 0.12, 0.24, null, 3); k.box('main', 0, 0.26, 0, 1.2, 0.04, 0.16, [0, 0, 0.15]); for (const s of [-1, 1]) k.box(C.dark, s * 0.45, 0.32 + s * 0.07, 0, 0.03, 0.1, 0.16); };
R.waterslide = (k) => { k.box(C.wood, -0.4, 0.5, 0, 0.2, 1.0, 0.3); const pts = []; for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push([-0.3 + t * 0.8, 1.0 - t * 0.9 + Math.sin(t * PI) * 0.1, Math.sin(t * TAU) * 0.15]); } k.tube(C.blue, pts, 0.07); k.cyl(C.water, 0.55, 0.02, 0, 0.3, 0.04, null, 14); };
R.roller_coaster = (k) => { const pts = []; for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push([-0.8 + t * 1.6, 0.3 + Math.abs(Math.sin(t * PI * 2)) * 0.5, 0]); } k.tube(C.red, pts, 0.02, false); for (let i = 1; i < 16; i += 2) k.cyl(C.white, pts[i][0], pts[i][1] / 2, 0, 0.015, pts[i][1], null, 4); k.box('main', -0.65, 0.42, 0, 0.18, 0.1, 0.12); };
R.diving_board = (k) => { k.box(C.grey, -0.4, 0.25, 0, 0.15, 0.5, 0.3); k.box(C.white, 0.05, 0.52, 0, 0.9, 0.04, 0.22); k.box(C.water, 0.3, 0.02, 0, 1.2, 0.04, 0.8); };
R.pool = (k) => { k.box(C.white, 0, 0.05, 0, 1.2, 0.1, 0.7); k.box(C.water, 0, 0.08, 0, 1.08, 0.06, 0.58); for (const s of [-1, 1]) k.tube(C.silver, [[0.5, 0.1, s * 0.12], [0.62, 0.3, s * 0.12], [0.58, 0.35, s * 0.12]], 0.015, false); };
R.pond = (k) => { k.cyl(C.water, 0, 0.03, 0, 0.55, 0.05, null, 14).scale.z = 0.35; const r = rng(7); for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; k.ball(C.stone, Math.cos(a) * 0.58, 0.04, Math.sin(a) * 0.38, 0.08, 0.05, 0.07); } k.cyl(C.leaf, 0.15, 0.06, 0.05, 0.1, 0.01, null, 10); k.ball(C.pink, 0.15, 0.09, 0.05, 0.04); for (let i = 0; i < 3; i++) k.cyl(C.dkgreen, -0.45 + r() * 0.1, 0.25, -0.25, 0.012, 0.5, [0, 0, (r() - 0.5) * 0.3], 4); };
R.river = (k) => { const pts = []; for (let i = 0; i <= 10; i++) pts.push([-0.8 + i * 0.16, 0.02, Math.sin(i * 0.8) * 0.25]); for (let j = -2; j <= 2; j++) k.tube(C.water, pts.map(([x, y, z]) => [x, y, z + j * 0.04]), 0.04, false); };
R.ocean = (k) => { k.box(C.water, 0, 0.04, 0, 1.4, 0.08, 0.8); for (let i = 0; i < 5; i++) k.ring(C.white, -0.5 + i * 0.25, 0.08, (i % 2) * 0.2 - 0.1, 0.1, 0.02, [0, 0, 0], PI); };
R.beach = (k) => { k.box(C.sand, -0.3, 0.04, 0, 0.9, 0.08, 0.8); k.box(C.water, 0.55, 0.03, 0, 0.6, 0.06, 0.8); k.cyl(C.white, -0.3, 0.35, 0, 0.015, 0.6, null, 4); k.cone('main', -0.3, 0.68, 0, 0.35, 0.15, null, 8); k.ball(C.red, 0.1, 0.13, 0.2, 0.06); };
R.mountain = (k) => { k.cone(C.grey, -0.15, 0.45, 0, 0.5, 0.9, null, 7); k.cone(C.snow, -0.15, 0.78, 0, 0.19, 0.25, null, 7); k.cone(C.dkgrey, 0.35, 0.3, 0.1, 0.35, 0.6, null, 6); k.cone(C.snow, 0.35, 0.53, 0.1, 0.13, 0.14, null, 6); };
R.campfire = (k) => { for (let i = 0; i < 4; i++) { const a = (i / 4) * PI; k.cyl(C.trunk, 0, 0.06, 0, 0.04, 0.55, [PI / 2 - 0.15, a, 0], 6); } for (const [x, z, h, c] of [[0, 0, 0.45, C.orange], [0.07, 0.04, 0.3, C.yellow], [-0.08, -0.03, 0.32, C.red], [0.02, -0.07, 0.25, C.yellow]]) k.cone(c, x, 0.1 + h / 2, z, 0.1, h, null, 5); for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; k.ball(C.stone, Math.cos(a) * 0.32, 0.04, Math.sin(a) * 0.32, 0.06, 0.04, 0.06); } };

// sky and weather
R.sun = (k) => { k.round(C.yellow, 0, 0.5, 0, 0.3); for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; k.cone(C.orange, Math.cos(a) * 0.43, 0.5 + Math.sin(a) * 0.43, 0, 0.05, 0.14, [0, 0, a - PI / 2], 4); } };
R.moon = (k) => { const p = []; for (let i = 0; i <= 16; i++) { const a = -PI / 2 + (i / 16) * PI; p.push([Math.cos(a) * 0.5, Math.sin(a) * 0.5]); } for (let i = 15; i > 0; i--) { const a = -PI / 2 + (i / 16) * PI; p.push([Math.cos(a) * 0.32 - 0.08, Math.sin(a) * 0.44]); } k.slab(C.cream, p, 0.16, 0, 0.5, 0, null, 0.04); };
R.star = (k) => k.slab(C.gold, star(5, 0.5, 0.22), 0.14, 0, 0.5, 0, null, 0.04);
R.cloud = (k) => { for (const [x, y, z, r] of [[0, 0.45, 0, 0.3], [0.32, 0.35, 0.05, 0.22], [-0.32, 0.35, -0.05, 0.23], [0.15, 0.6, -0.05, 0.2], [-0.15, 0.55, 0.08, 0.2]]) k.round(C.white, x, y, z, r); };
R.rain = (k) => { R.cloud(k); for (let i = 0; i < 6; i++) k.cone(C.blue, -0.3 + i * 0.12, 0.05 - (i % 2) * 0.08, 0, 0.03, 0.1, [PI, 0, 0], 6); };
R.lightning = (k) => k.slab(C.yellow, [[0.1, 1], [-0.25, 0.45], [0, 0.45], [-0.15, 0], [0.3, 0.6], [0.05, 0.6], [0.25, 1]], 0.12, 0, 0, 0, null, 0.02);
R.rainbow = (k) => { [C.red, C.orange, C.yellow, C.green, C.blue, C.purple].forEach((c, i) => k.ring(c, 0, 0, 0, 0.7 - i * 0.07, 0.035, null, PI)); k.round(C.white, -0.6, 0.05, 0.05, 0.12); k.round(C.white, 0.6, 0.05, 0.05, 0.12); };
R.snowflake = (k) => { for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU, c = Math.cos(a), s = Math.sin(a); k.box(C.glass, c * 0.22, 0.5 + s * 0.22, 0, 0.44, 0.04, 0.03, [0, 0, a]); for (const b of [0.6, -0.6]) k.box(C.glass, c * 0.3 + Math.cos(a + b) * 0.05, 0.5 + s * 0.3 + Math.sin(a + b) * 0.05, 0, 0.12, 0.03, 0.03, [0, 0, a + b]); } k.ball(C.white, 0, 0.5, 0, 0.06); };
R.tornado = (k) => { for (let i = 0; i < 7; i++) k.ring(C.grey, Math.sin(i) * 0.04, 0.08 + i * 0.16, 0, 0.06 + i * 0.06, 0.04 + i * 0.008, [PI / 2, 0, 0]); };
R.hurricane = (k) => { for (let i = 0; i < 4; i++) k.ring(C.white, 0, 0.5, 0, 0.12 + i * 0.1, 0.04, [PI / 2, 0, i], PI * 1.4); k.ball(C.grey, 0, 0.5, 0, 0.08); };
R.snowman = (k) => { k.round(C.white, 0, 0.3, 0, 0.3); k.round(C.white, 0, 0.75, 0, 0.21); k.round(C.white, 0, 1.08, 0, 0.15); k.cone(C.orange, 0.2, 1.08, 0, 0.03, 0.15, [0, 0, -PI / 2], 6); k.eyes(0.12, 1.13, 0.06, 0.02); k.cyl(C.dark, 0, 1.25, 0, 0.16, 0.02, null, 12); k.cyl(C.dark, 0, 1.35, 0, 0.1, 0.2, null, 12); k.ring(C.red, 0, 0.93, 0, 0.15, 0.04, [PI / 2, 0, 0]); for (const y of [0.65, 0.78]) k.ball(C.dark, 0.2, y, 0, 0.025); for (const s of [-1, 1]) k.rod(C.trunk, [0, 0.8, s * 0.18], [0.05, 0.98, s * 0.45], 0.012); };

// vehicles
R.car = (k) => car(k);
R.police_car = (k) => { car(k, { col: C.white, cabCol: C.dark }); k.box(C.red, -0.08, 0.68, 0.06, 0.08, 0.05, 0.08); k.box(C.blue, -0.08, 0.68, -0.06, 0.08, 0.05, 0.08); k.box(C.dark, 0, 0.27, 0.245, 0.9, 0.06, 0.01); };
R.ambulance = (k) => { car(k, { col: C.white, l: 1.1, h: 0.45, cabL: 0.3, cabX: 0.3, cabH: 0.2 }); k.box(C.red, -0.15, 0.4, 0.245, 0.18, 0.05, 0.01); k.box(C.red, -0.15, 0.4, 0.245, 0.05, 0.18, 0.01); k.box(C.red, 0.3, 0.83, 0, 0.08, 0.05, 0.12); };
R.firetruck = (k) => { car(k, { col: C.red, l: 1.3, h: 0.4, cabL: 0.35, cabX: 0.42, cabH: 0.25 }); k.box(C.silver, -0.15, 0.62, 0, 0.9, 0.04, 0.1, [0, 0, 0.12]); for (let i = 0; i < 6; i++) k.box(C.silver, -0.5 + i * 0.13, 0.62 + (i - 2.5) * 0.017, 0, 0.02, 0.04, 0.2); };
R.truck = (k) => { car(k, { l: 1.2, h: 0.2, cabL: 0.3, cabX: 0.42, cabH: 0.3 }); k.box(C.white, -0.15, 0.55, 0, 0.85, 0.48, 0.5); };
R.pickup_truck = (k) => { car(k, { l: 1.1, h: 0.22, cabL: 0.4, cabX: 0.12, cabH: 0.24 }); k.box('main', -0.35, 0.38, 0, 0.4, 0.06, 0.48); };
R.van = (k) => car(k, { l: 1.0, h: 0.4, cabL: 0.85, cabX: -0.05, cabH: 0.18 });
R.bus = (k) => { car(k, { l: 1.5, h: 0.55, cab: false, axles: [-0.5, 0.5] }); for (let i = 0; i < 5; i++) k.box(C.glass, -0.55 + i * 0.26, 0.55, 0.241, 0.2, 0.18, 0.01); k.box(C.glass, 0.751, 0.55, 0, 0.01, 0.2, 0.4); };
R.school_bus = (k) => { car(k, { col: C.yellow, l: 1.5, h: 0.55, cab: false, axles: [-0.5, 0.5] }); for (let i = 0; i < 5; i++) k.box(C.glass, -0.55 + i * 0.26, 0.55, 0.241, 0.2, 0.18, 0.01); k.box(C.dark, 0, 0.32, 0.242, 1.5, 0.03, 0.01); k.box(C.yellow, 0.85, 0.25, 0, 0.25, 0.22, 0.44); };
R.tractor = (k) => { k.box(C.green, 0.15, 0.4, 0, 0.6, 0.25, 0.35); k.box(C.green, -0.15, 0.65, 0, 0.3, 0.35, 0.35); k.box(C.glass, -0.15, 0.68, 0, 0.26, 0.26, 0.36); k.cyl(C.dark, 0.3, 0.6, 0.1, 0.03, 0.2, null, 6); k.wheel(-0.2, 0.28, 0.22, 0.28, 0.12, C.black, C.yellow); k.wheel(-0.2, 0.28, -0.22, 0.28, 0.12, C.black, C.yellow); k.wheel(0.35, 0.15, 0.2, 0.15, 0.1, C.black, C.yellow); k.wheel(0.35, 0.15, -0.2, 0.15, 0.1, C.black, C.yellow); };
R.bulldozer = (k) => { k.box(C.yellow, 0, 0.35, 0, 0.6, 0.25, 0.4); k.box(C.yellow, -0.1, 0.6, 0, 0.3, 0.3, 0.36); k.box(C.glass, -0.1, 0.62, 0, 0.26, 0.2, 0.37); for (const s of [-1, 1]) { k.box(C.dark, 0, 0.12, s * 0.22, 0.75, 0.22, 0.1); for (const x of [-0.25, 0, 0.25]) k.wheel(x, 0.11, s * 0.28, 0.08, 0.02); } k.box(C.dkgrey, 0.48, 0.2, 0, 0.06, 0.3, 0.55); };
R.train = (k) => { k.cyl('main', 0.15, 0.4, 0, 0.18, 0.6, [0, 0, PI / 2], 12); k.box('main', -0.3, 0.48, 0, 0.32, 0.45, 0.38); k.box(C.dark, -0.3, 0.73, 0, 0.38, 0.05, 0.42); k.cyl(C.dark, 0.32, 0.65, 0, 0.06, 0.18, null, 8); k.box(C.dark, 0, 0.18, 0, 0.9, 0.08, 0.34); k.cone(C.red, 0.5, 0.15, 0, 0.12, 0.15, [0, 0, -PI / 2], 4); for (const x of [-0.3, 0, 0.3]) for (const s of [-1, 1]) k.wheel(x, 0.12, s * 0.19, 0.12, 0.05); };
R.bicycle = (k) => { const c = 'main'; for (const x of [-0.35, 0.35]) k.wheel(x, 0.25, 0, 0.25, 0.04); k.rod(c, [-0.35, 0.25, 0], [0, 0.25, 0], 0.02); k.rod(c, [0, 0.25, 0], [-0.08, 0.55, 0], 0.02); k.rod(c, [-0.35, 0.25, 0], [-0.08, 0.55, 0], 0.02); k.rod(c, [-0.08, 0.55, 0], [0.28, 0.58, 0], 0.02); k.rod(c, [0, 0.25, 0], [0.28, 0.58, 0], 0.02); k.rod(c, [0.35, 0.25, 0], [0.3, 0.7, 0], 0.02); k.rod(C.dark, [0.3, 0.7, -0.12], [0.3, 0.7, 0.12], 0.015); k.box(C.dark, -0.1, 0.6, 0, 0.14, 0.03, 0.06); };
R.motorbike = (k) => { k.wheel(-0.38, 0.2, 0, 0.2, 0.08); k.wheel(0.38, 0.2, 0, 0.2, 0.08); k.ball('main', 0, 0.42, 0, 0.3, 0.12, 0.12); k.box(C.dark, -0.15, 0.53, 0, 0.3, 0.05, 0.14); k.rod(C.silver, [0.38, 0.2, 0], [0.25, 0.65, 0], 0.025); k.rod(C.dark, [0.25, 0.65, -0.15], [0.25, 0.65, 0.15], 0.015); k.ball(C.yellow, 0.32, 0.55, 0, 0.05); };
R.skateboard = (k) => { k.ball('main', 0, 0.12, 0, 0.5, 0.025, 0.14); for (const x of [-0.3, 0.3]) for (const s of [-1, 1]) k.wheel(x, 0.05, s * 0.1, 0.05, 0.04, C.white, C.white); };
R.rollerskates = (k) => { k.box('main', 0, 0.25, 0, 0.45, 0.2, 0.2); k.box('main', -0.1, 0.45, 0, 0.25, 0.3, 0.2); k.box(C.dark, 0, 0.12, 0, 0.5, 0.05, 0.2); for (const x of [-0.17, 0.17]) for (const s of [-1, 1]) k.wheel(x, 0.06, s * 0.08, 0.06, 0.04, C.yellow, C.white); };
R.airplane = (k) => { k.cyl(C.white, 0, 0.3, 0, 0.12, 1.2, [0, 0, PI / 2], 10); k.round(C.white, 0.6, 0.3, 0, 0.12); k.cone(C.white, -0.7, 0.33, 0, 0.12, 0.25, [0, 0, PI / 2], 10); k.box('main', 0.05, 0.28, 0, 0.3, 0.03, 1.3); k.slab('main', [[0, 0], [-0.15, 0.3], [-0.25, 0.3], [-0.2, 0]], 0.03, -0.55, 0.38, 0); k.box('main', -0.7, 0.36, 0, 0.15, 0.025, 0.45); for (let i = 0; i < 6; i++) k.box(C.glass, 0.35 - i * 0.14, 0.34, 0.115, 0.06, 0.05, 0.01); for (const s of [-1, 1]) k.cyl(C.grey, 0.12, 0.2, s * 0.32, 0.05, 0.18, [0, 0, PI / 2], 8); };
R.helicopter = (k) => { k.ball('main', 0, 0.35, 0, 0.32, 0.22, 0.2); k.ball(C.glass, 0.15, 0.4, 0, 0.18, 0.15, 0.18); k.rod('main', [-0.25, 0.4, 0], [-0.8, 0.48, 0], 0.04); k.slab('main', [[0, 0], [-0.1, 0.18], [-0.15, 0.18], [-0.12, 0]], 0.02, -0.78, 0.48, 0); for (const s of [-1, 1]) { k.box(C.dark, 0, 0.06, s * 0.17, 0.6, 0.025, 0.025); k.rod(C.dark, [0.1, 0.06, s * 0.17], [0.1, 0.18, s * 0.12], 0.012); } k.cyl(C.dark, 0, 0.6, 0, 0.02, 0.08, null, 6); k.part('spin', 0, 0.65, 0, 'y'); k.box(C.dark, 0, 0.65, 0, 1.3, 0.015, 0.07); k.box(C.dark, 0, 0.65, 0, 0.07, 0.015, 1.3); k.end(); };
R.hot_air_balloon = (k) => { k.lathe('main', [[0.06, 0.6], [0.25, 0.68], [0.42, 0.9], [0.46, 1.15], [0.38, 1.38], [0.2, 1.5], [0, 1.53]], 0, 0, 10); for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; k.ball(C.white, Math.cos(a) * 0.44, 1.12, Math.sin(a) * 0.44, 0.03, 0.2, 0.03, [Math.sin(a) * 0.1, 0, -Math.cos(a) * 0.1]); } k.box(C.wood, 0, 0.1, 0, 0.22, 0.2, 0.22); for (const [x, z] of [[-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1]]) k.rod(C.dark, [x, 0.2, z], [x * 0.6, 0.6, z * 0.6], 0.006); };
R.parachute = (k) => { k.lathe('main', [[0.5, 0.8], [0.45, 0.95], [0.3, 1.08], [0, 1.12]], 0, 0, 10); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; k.rod(C.dark, [Math.cos(a) * 0.48, 0.8, Math.sin(a) * 0.48], [0, 0.32, 0], 0.005); } k.ball(C.skin, 0, 0.38, 0, 0.07); k.cyl(C.navy, 0, 0.2, 0, 0.07, 0.25, null, 8); };
R.flying_saucer = (k) => { k.ball(C.silver, 0, 0.3, 0, 0.6, 0.1, 0.6); k.round(C.glass, 0, 0.4, 0, 0.25, 0.2, 0.25); for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; k.ball(i % 2 ? C.yellow : 'main', Math.cos(a) * 0.45, 0.28, Math.sin(a) * 0.45, 0.04); } k.ball(C.green, 0, 0.45, 0, 0.08); };
R.sailboat = (k) => { k.slab(C.wood, [[-0.5, 0.15], [0.55, 0.15], [0.35, 0], [-0.4, 0]], 0.3, 0, 0, 0, null, 0.03); k.cyl(C.wood, 0, 0.6, 0, 0.02, 0.9, null, 6); k.slab(C.white, [[0.03, 0.2], [0.03, 1.0], [0.45, 0.2]], 0.015, 0, 0, 0); k.slab('main', [[-0.03, 0.25], [-0.03, 0.85], [-0.4, 0.25]], 0.015, 0, 0, 0); k.box(C.red, 0, 1.08, 0, 0.12, 0.06, 0.01); };
R.speedboat = (k) => { k.slab(C.white, [[-0.55, 0.2], [0.4, 0.2], [0.6, 0.12], [0.3, 0], [-0.5, 0]], 0.36, 0, 0, 0, null, 0.03); k.box('main', -0.05, 0.22, 0, 0.9, 0.05, 0.37); k.slab(C.glass, [[0, 0], [0.18, 0], [0, 0.15]], 0.3, 0.05, 0.22, 0); k.box(C.dark, -0.6, 0.12, 0, 0.1, 0.2, 0.1); };
R.canoe = (k) => { k.ball(C.red, 0, 0.1, 0, 0.6, 0.1, 0.15); k.ball(C.wood, 0, 0.16, 0, 0.55, 0.04, 0.12); k.rod(C.wood, [0.2, 0.05, 0.25], [-0.1, 0.5, -0.05], 0.015); };
R.cruise_ship = (k) => { k.slab(C.navy, [[-0.75, 0.25], [0.8, 0.25], [0.6, 0], [-0.7, 0]], 0.4, 0, 0, 0, null, 0.02); for (let i = 0; i < 3; i++) k.box(C.white, -0.1 + i * 0.03, 0.33 + i * 0.12, 0, 1.1 - i * 0.25, 0.12, 0.34 - i * 0.04); for (let i = 0; i < 8; i++) k.box(C.glass, -0.55 + i * 0.14, 0.33, 0.171, 0.08, 0.05, 0.01); for (const x of [-0.15, 0.1]) k.cyl(C.red, x, 0.75, 0, 0.06, 0.2, null, 10); };
R.aircraft_carrier = (k) => { k.slab(C.dkgrey, [[-0.8, 0.2], [0.85, 0.2], [0.7, 0], [-0.75, 0]], 0.4, 0, 0, 0, null, 0.02); k.box(C.grey, 0, 0.22, 0, 1.65, 0.04, 0.5); k.box(C.dkgrey, 0.2, 0.37, -0.18, 0.2, 0.26, 0.12); k.box(C.white, 0, 0.245, 0, 1.4, 0.005, 0.02); k.box(C.white, -0.3, 0.26, 0.05, 0.15, 0.02, 0.2); };
R.submarine = (k) => { k.ball(C.yellow, 0, 0.3, 0, 0.6, 0.2, 0.2); k.box(C.yellow, 0.05, 0.55, 0, 0.25, 0.18, 0.12); k.cyl(C.dkgrey, 0.12, 0.75, 0, 0.015, 0.2, null, 5); for (let i = 0; i < 3; i++) k.cyl(C.glass, 0.25 - i * 0.2, 0.32, 0.18, 0.05, 0.03, [PI / 2, 0, 0], 10); k.part('spin', -0.62, 0.3, 0, 'x'); for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; k.box(C.dkgrey, -0.62, 0.3 + Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0.02, 0.15, 0.04, [a, 0, 0]); } k.end(); };

// people & body
R.face = (k) => { k.round(C.skin, 0, 0.5, 0, 0.35, 0.42, 0.32); k.eyes(0.0, 0.58, 0.12, 0.04); for (const s of [-1, 1]) { k.ball(C.white, s * 0.12, 0.58, 0.28, 0.06, 0.04, 0.03); k.ball(C.black, s * 0.12, 0.58, 0.31, 0.025); k.ball(C.skin, s * 0.35, 0.5, 0, 0.05, 0.09, 0.04); } k.cone(C.skin, 0, 0.47, 0.33, 0.04, 0.1, [PI / 2, 0, 0], 6); k.ring(C.red, 0, 0.36, 0.27, 0.1, 0.018, [0, 0, PI], PI); k.ball(C.brown, 0, 0.82, -0.05, 0.36, 0.16, 0.33); };
R.smiley_face = (k) => { k.round(C.yellow, 0, 0.5, 0, 0.45, 0.45, 0.35); for (const s of [-1, 1]) k.ball(C.dark, s * 0.15, 0.62, 0.33, 0.05, 0.08, 0.03); k.ring(C.dark, 0, 0.5, 0.32, 0.22, 0.03, [0, 0, PI * 1.1], PI * 0.8); };
R.skull = (k) => { k.round(C.white, 0, 0.55, 0, 0.32, 0.3, 0.3); k.box(C.white, 0, 0.27, 0.05, 0.3, 0.16, 0.25); for (const s of [-1, 1]) k.ball(C.black, s * 0.12, 0.52, 0.26, 0.08, 0.09, 0.05); k.cone(C.black, 0, 0.4, 0.29, 0.04, 0.07, [0, 0, PI], 3); for (let i = -2; i <= 2; i++) k.box(C.black, i * 0.05, 0.25, 0.18, 0.01, 0.06, 0.01); };
R.brain = (k) => { const r = rng(11); for (let i = 0; i < 18; i++) { const a = r() * PI, b = r() * TAU; k.ball(C.pink, Math.cos(b) * Math.sin(a) * 0.3, 0.35 + Math.cos(a) * 0.2, Math.sin(b) * Math.sin(a) * 0.22, 0.12, 0.08, 0.1); } k.box('#e57f9c', 0, 0.42, 0, 0.6, 0.35, 0.01); };
R.eye = (k) => { k.round(C.white, 0, 0.4, 0, 0.4, 0.4, 0.4); k.round(C.blue, 0, 0.4, 0.32, 0.18, 0.18, 0.1); k.round(C.black, 0, 0.4, 0.4, 0.08, 0.08, 0.04); k.ball(C.white, 0.05, 0.45, 0.44, 0.025); };
R.mouth = (k) => { k.ring(C.red, 0, 0.3, 0, 0.3, 0.08, [0, 0, 0]).scale.y = 0.45; k.ball(C.white, 0, 0.3, 0, 0.25, 0.05, 0.05); };
R.nose = (k) => { k.cone(C.skin, 0, 0.3, 0, 0.2, 0.6, null, 8); for (const s of [-1, 1]) k.ball(C.skin, s * 0.13, 0.05, 0.05, 0.1); };
R.ear = (k) => { k.ball(C.skin, 0, 0.45, 0, 0.25, 0.42, 0.08); k.ring('#e0a885', 0, 0.48, 0.05, 0.15, 0.04, null, PI * 1.4); };
R.hand = (k) => { k.box(C.skin, 0, 0.3, 0, 0.36, 0.4, 0.12); for (let i = 0; i < 4; i++) k.cyl(C.skin, -0.13 + i * 0.087, 0.62 - Math.abs(i - 1.5) * 0.04, 0, 0.04, 0.28, null, 6); k.cyl(C.skin, 0.25, 0.4, 0, 0.045, 0.22, [0, 0, -0.8], 6); };
R.finger = (k) => { k.cyl(C.skin, 0, 0.4, 0, 0.12, 0.8, null, 8); k.ball(C.skin, 0, 0.8, 0, 0.12); k.box(C.pink, 0, 0.75, 0.1, 0.12, 0.12, 0.03); };
R.arm = (k) => { k.rod(C.skin, [-0.5, 0.3, 0], [0, 0.25, 0], 0.09); k.rod(C.skin, [0, 0.25, 0], [0.3, 0.6, 0], 0.08); k.ball(C.skin, 0, 0.25, 0, 0.09); k.ball(C.skin, 0.33, 0.65, 0, 0.1); };
R.leg = (k) => { k.rod(C.navy, [0, 1, 0], [0, 0.5, 0], 0.1); k.rod(C.skin, [0, 0.5, 0], [0, 0.08, 0], 0.08); k.box(C.dark, 0.08, 0.04, 0, 0.28, 0.08, 0.14); };
R.knee = (k) => { k.rod(C.skin, [-0.1, 1, 0], [0.1, 0.5, 0], 0.1); k.rod(C.skin, [0.1, 0.5, 0], [-0.05, 0, 0], 0.09); k.ball(C.skin, 0.12, 0.5, 0, 0.12); };
R.elbow = R.arm;
R.foot = (k) => { k.ball(C.skin, 0, 0.12, 0, 0.35, 0.12, 0.15); k.cyl(C.skin, -0.2, 0.35, 0, 0.1, 0.4, null, 8); for (let i = 0; i < 5; i++) k.ball(C.skin, 0.33, 0.1, -0.1 + i * 0.05, 0.035); };
R.toe = (k) => { k.ball(C.skin, 0, 0.2, 0, 0.35, 0.2, 0.22); k.box(C.pink, 0.2, 0.32, 0, 0.15, 0.05, 0.15); };
R.tooth = (k) => { k.round(C.white, 0, 0.6, 0, 0.3, 0.25, 0.25); for (const s of [-1, 1]) k.cone(C.white, s * 0.12, 0.25, 0, 0.1, 0.4, [PI, 0, 0], 8); };
R.beard = (k) => { k.ball(C.brown, 0, 0.35, 0, 0.35, 0.35, 0.2); k.cone(C.brown, 0, 0.05, 0, 0.2, 0.3, [PI, 0, 0], 8); };
R.goatee = (k) => { k.cone(C.brown, 0, 0.3, 0, 0.15, 0.5, [PI, 0, 0], 8); k.ring(C.brown, 0, 0.6, 0, 0.18, 0.04, [0, 0, PI], PI); };
R.moustache = (k) => { for (const s of [-1, 1]) k.tube(C.brown, [[0, 0.3, 0], [s * 0.2, 0.25, 0], [s * 0.4, 0.32, 0], [s * 0.45, 0.42, 0]], 0.06, false); };
R.yoga = (k) => person(k, { armsUp: true });
R.angel = (k) => { person(k, { col: C.white, hair: C.gold, armsUp: true }); k.ring(C.gold, 0, 1.05, 0, 0.1, 0.02, [PI / 2, 0, 0]); for (const [kind, s] of [['wingL', 1], ['wingR', -1]]) { k.part(kind, -0.1, 0.65, s * 0.08); k.ball(C.white, -0.14, 0.7, s * 0.3, 0.06, 0.25, 0.25, [s * 0.5, 0, 0]); k.end(); } };
R.mermaid = (k) => { k.cyl(C.skin, 0, 0.75, 0, 0.1, 0.3, null, 8); k.ball(C.skin, 0, 1.0, 0, 0.11); k.ball(C.red, -0.03, 1.04, 0, 0.12, 0.16, 0.12); k.eyes(0.09, 1.02, 0.04, 0.014); k.tube(C.green, [[0, 0.6, 0], [0, 0.35, 0], [-0.1, 0.15, 0], [-0.3, 0.05, 0]], 0.08); k.slab(C.green, [[0, 0], [-0.15, 0.15], [-0.08, 0], [-0.15, -0.15]], 0.03, -0.32, 0.05, 0); for (const s of [-1, 1]) k.rod(C.skin, [0, 0.85, s * 0.11], [0.08, 0.62, s * 0.16], 0.03); };

// clothes & accessories
R.hat = (k) => { k.cyl(C.dark, 0, 0.02, 0, 0.5, 0.04, null, 18); k.cyl(C.dark, 0, 0.3, 0, 0.27, 0.55, null, 16); k.cyl('main', 0, 0.1, 0, 0.275, 0.08, null, 16); };
R.crown = (k) => { k.cyl(C.gold, 0, 0.12, 0, 0.35, 0.24, null, 16); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; k.cone(C.gold, Math.cos(a) * 0.32, 0.36, Math.sin(a) * 0.32, 0.09, 0.25, null, 4); k.ball(i % 2 ? C.red : C.blue, Math.cos(a) * 0.35, 0.13, Math.sin(a) * 0.35, 0.04); k.ball(C.gold, Math.cos(a) * 0.32, 0.5, Math.sin(a) * 0.32, 0.03); } };
R.helmet = (k) => { k.lathe('main', [[0.35, 0.05], [0.37, 0.2], [0.3, 0.4], [0.15, 0.5], [0, 0.52]]); k.box(C.dark, 0.25, 0.2, 0, 0.2, 0.1, 0.5); };
R.eyeglasses = (k) => { for (const s of [-1, 1]) { k.ring(C.dark, s * 0.22, 0.4, 0, 0.17, 0.025); k.cyl(C.glass, s * 0.22, 0.4, 0, 0.16, 0.01, [PI / 2, 0, 0], 16); k.rod(C.dark, [s * 0.39, 0.42, 0], [s * 0.42, 0.42, -0.5], 0.015); } k.ring(C.dark, 0, 0.42, 0, 0.06, 0.02, null, PI); };
R.sunglasses = R.eyeglasses;
R['t-shirt'] = (k) => k.slab('main', [[-0.3, 0], [0.3, 0], [0.3, 0.55], [0.5, 0.45], [0.6, 0.62], [0.28, 0.8], [0.12, 0.8], [0, 0.72], [-0.12, 0.8], [-0.28, 0.8], [-0.6, 0.62], [-0.5, 0.45], [-0.3, 0.55]], 0.14, 0, 0, 0, null, 0.04);
R.sweater = (k) => { k.slab('main', [[-0.3, 0], [0.3, 0], [0.3, 0.55], [0.55, 0.05], [0.68, 0.12], [0.28, 0.8], [0.12, 0.8], [0, 0.74], [-0.12, 0.8], [-0.28, 0.8], [-0.68, 0.12], [-0.55, 0.05], [-0.3, 0.55]], 0.16, 0, 0, 0, null, 0.04); for (const y of [0.25, 0.45]) k.box(C.white, 0, y, 0.11, 0.6, 0.04, 0.01); };
R.jacket = (k) => { R.sweater(k); k.box(C.dark, 0, 0.4, 0.105, 0.02, 0.75, 0.01); };
R.pants = (k) => k.slab(C.navy, [[-0.3, 1], [0.3, 1], [0.32, 0], [0.08, 0], [0, 0.65], [-0.08, 0], [-0.32, 0]], 0.18, 0, 0, 0, null, 0.04);
R.shorts = (k) => k.slab('main', [[-0.32, 0.5], [0.32, 0.5], [0.36, 0], [0.06, 0], [0, 0.3], [-0.06, 0], [-0.36, 0]], 0.18, 0, 0, 0, null, 0.04);
R.underwear = (k) => k.slab(C.white, [[-0.4, 0.4], [0.4, 0.4], [0.35, 0.25], [0.1, 0], [-0.1, 0], [-0.35, 0.25]], 0.12, 0, 0, 0, null, 0.04);
R.sock = (k) => { k.cyl('main', 0, 0.55, 0, 0.12, 0.6, null, 10); k.ball('main', 0.1, 0.18, 0, 0.25, 0.12, 0.12); k.cyl(C.white, 0, 0.84, 0, 0.125, 0.06, null, 10); };
R.shoe = (k) => { k.ball('main', 0, 0.15, 0, 0.45, 0.15, 0.18); k.ball('main', -0.18, 0.28, 0, 0.18, 0.18, 0.17); k.box(C.white, 0, 0.03, 0, 0.92, 0.06, 0.34); for (let i = 0; i < 3; i++) k.box(C.white, -0.02 + i * 0.08, 0.3 - i * 0.04, 0, 0.02, 0.02, 0.2); };
R.flip_flops = (k) => { for (const s of [-1, 1]) { k.ball('main', 0, 0.03, s * 0.2, 0.4, 0.03, 0.13); k.tube(C.white, [[-0.05, 0.04, s * 0.32], [0.18, 0.15, s * 0.2], [-0.05, 0.04, s * 0.08]], 0.015, false); } };
R.bowtie = (k) => { for (const s of [-1, 1]) k.cone('main', s * 0.2, 0.3, 0, 0.18, 0.4, [0, 0, s * PI / 2], 4); k.ball('main', 0, 0.3, 0, 0.07); };
R.necklace = (k) => { k.ring(C.gold, 0, 0.55, 0, 0.4, 0.02, [PI / 2 - 0.3, 0, 0]); k.ball(C.blue, 0, 0.2, 0.15, 0.08); };
R.bracelet = (k) => { k.ring(C.gold, 0, 0.3, 0, 0.3, 0.06, [PI / 2 - 0.3, 0, 0]); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; k.ball('main', Math.cos(a) * 0.3, 0.3 + Math.sin(a) * 0.09, Math.sin(a) * 0.29, 0.06); } };
R.backpack = (k) => { k.box('main', 0, 0.4, 0, 0.5, 0.65, 0.3); k.ball('main', 0, 0.72, 0, 0.25, 0.1, 0.15); k.box('main', 0, 0.25, 0.17, 0.36, 0.25, 0.08); k.ring(C.dark, 0, 0.76, 0, 0.1, 0.02, null, PI); };
R.purse = (k) => { k.lathe('main', [[0, 0], [0.32, 0], [0.3, 0.35], [0, 0.4]], 0, 0, 4, [0, PI / 4, 0]); k.ring(C.dark, 0, 0.4, 0, 0.2, 0.02, null, PI); k.ball(C.gold, 0, 0.3, 0.2, 0.03); };
R.suitcase = (k) => { k.box('main', 0, 0.4, 0, 0.7, 0.6, 0.25); k.ring(C.dark, 0, 0.7, 0, 0.1, 0.02, null, PI); for (const x of [-0.2, 0.2]) k.box(C.dark, x, 0.4, 0.126, 0.04, 0.6, 0.01); };
R.umbrella = (k) => { k.lathe('main', [[0.6, 0.85], [0.5, 1.0], [0.3, 1.12], [0, 1.16]], 0, 0, 8); k.cyl(C.dark, 0, 0.6, 0, 0.015, 0.95, null, 6); k.ring(C.dark, 0.06, 0.13, 0, 0.06, 0.015, [0, 0, PI], PI); };
R.lipstick = (k) => { k.cyl(C.gold, 0, 0.2, 0, 0.1, 0.4, null, 10); k.cyl(C.red, 0, 0.5, 0, 0.08, 0.25, null, 10); k.cone(C.red, 0, 0.68, 0, 0.08, 0.12, [0, 0, 0.4], 10); };
R.sleeping_bag = (k) => { k.ball('main', 0, 0.12, 0, 0.6, 0.12, 0.28); k.ball(C.navy, -0.5, 0.15, 0, 0.12, 0.1, 0.25); };
R.belt = (k) => { k.ring(C.brown, 0, 0.4, 0, 0.4, 0.04, [PI / 2 - 0.3, 0, 0]).scale.z = 0.5; k.box(C.gold, 0, 0.32, 0.38, 0.14, 0.1, 0.02); };
R.wristwatch = (k) => { k.ring(C.dark, 0, 0.3, 0, 0.28, 0.04, [PI / 2 - 0.3, 0, 0]); k.cyl(C.silver, 0, 0.4, 0.27, 0.12, 0.05, [PI / 2 - 0.3, 0, 0], 16); k.cyl(C.white, 0, 0.41, 0.3, 0.1, 0.01, [PI / 2 - 0.3, 0, 0], 16); };
R.feather = (k) => { k.ball('main', 0, 0.5, 0, 0.12, 0.45, 0.02, [0, 0, -0.3]); k.rod(C.white, [0.18, 0.02, 0.02], [-0.15, 0.95, 0.02], 0.012); };

// tools
R.hammer = (k) => { k.box(C.wood, 0, 0.4, 0, 0.07, 0.8, 0.07); k.box(C.dkgrey, 0.03, 0.85, 0, 0.4, 0.12, 0.12); };
R.saw = (k) => { k.slab(C.silver, [[0, 0.05], [0.9, 0.02], [0.9, 0.12], [0, 0.25]], 0.02, -0.3, 0, 0); for (let i = 0; i < 12; i++) k.cone(C.silver, -0.28 + i * 0.075, 0.03, 0, 0.02, 0.05, [PI, 0, 0], 3); k.box(C.wood, -0.42, 0.16, 0, 0.25, 0.24, 0.05); };
R.screwdriver = (k) => { k.cyl('main', 0, 0.2, 0, 0.07, 0.4, null, 8); k.cyl(C.silver, 0, 0.6, 0, 0.02, 0.4, null, 6); k.box(C.silver, 0, 0.82, 0, 0.04, 0.05, 0.01); };
R.drill = (k) => { k.box('main', 0, 0.55, 0, 0.5, 0.18, 0.15); k.box(C.dark, -0.1, 0.3, 0, 0.12, 0.4, 0.12, [0, 0, 0.15]); k.box(C.dark, -0.1, 0.08, 0, 0.2, 0.1, 0.16); k.part('spin', 0.35, 0.55, 0, 'x'); k.cyl(C.silver, 0.35, 0.55, 0, 0.015, 0.25, [0, 0, PI / 2], 5); k.end(); };
R.pliers = (k) => { for (const s of [-1, 1]) { k.rod('main', [0, 0.5, 0], [s * 0.12, 0, 0], 0.03); k.rod(C.silver, [0, 0.5, 0], [-s * 0.03, 0.85, 0], 0.025); } k.cyl(C.silver, 0, 0.5, 0, 0.04, 0.04, [PI / 2, 0, 0], 8); };
R.axe = (k) => { k.box(C.wood, 0, 0.45, 0, 0.06, 0.9, 0.06); k.slab(C.silver, [[0, 0], [0.25, -0.1], [0.28, 0.2], [0, 0.12]], 0.03, 0.02, 0.75, 0); };
R.shovel = (k) => { k.cyl(C.wood, 0, 0.7, 0, 0.025, 0.8, null, 6); k.ring(C.dark, 0, 1.15, 0, 0.06, 0.015, null); k.slab(C.silver, [[-0.13, 0.3], [0.13, 0.3], [0.13, 0.1], [0, 0], [-0.13, 0.1]], 0.02, 0, 0, 0); };
R.rake = (k) => { k.cyl(C.wood, 0, 0.6, 0, 0.02, 1.0, null, 6); k.box(C.dkgrey, 0, 0.1, 0, 0.4, 0.04, 0.04); for (let i = 0; i < 7; i++) k.cyl(C.dkgrey, -0.18 + i * 0.06, 0.04, 0, 0.008, 0.1, null, 4); };
R.broom = (k) => { k.cyl(C.wood, 0, 0.65, 0, 0.022, 1.0, null, 6); k.cone(C.gold, 0, 0.12, 0, 0.18, 0.3, null, 8); k.ring(C.red, 0, 0.25, 0, 0.06, 0.015, [PI / 2, 0, 0]); };
R.anvil = (k) => { k.box(C.dkgrey, 0, 0.1, 0, 0.4, 0.2, 0.3); k.box(C.dkgrey, 0, 0.25, 0, 0.2, 0.15, 0.2); k.box(C.dkgrey, 0, 0.38, 0, 0.6, 0.14, 0.25); k.cone(C.dkgrey, 0.42, 0.38, 0, 0.07, 0.25, [0, 0, -PI / 2], 6); };
R.nail = (k) => { k.cyl(C.silver, 0, 0.45, 0, 0.03, 0.8, null, 6); k.cone(C.silver, 0, 0.03, 0, 0.03, 0.08, [PI, 0, 0], 6); k.cyl(C.silver, 0, 0.87, 0, 0.09, 0.03, null, 10); };
R.paintbrush = (k) => { k.cyl(C.wood, 0, 0.3, 0, 0.035, 0.6, null, 6); k.cyl(C.silver, 0, 0.65, 0, 0.045, 0.12, null, 8); k.cone('main', 0, 0.8, 0, 0.05, 0.2, null, 8); };
R.scissors = (k) => { for (const s of [-1, 1]) { k.ring('main', -0.25, 0.3 + s * 0.12, 0, 0.09, 0.025); k.slab(C.silver, [[0, 0], [0.5, s * -0.03], [0.5, 0], [0, s * 0.05]], 0.015, -0.12, 0.3 + s * 0.04, s * 0.01, [0, 0, -s * 0.15]); } k.ball(C.dkgrey, -0.08, 0.3, 0.02, 0.025); };
R.key = (k) => { k.ring(C.gold, -0.3, 0.3, 0, 0.12, 0.04); k.box(C.gold, 0.1, 0.3, 0, 0.55, 0.06, 0.04); for (const x of [0.25, 0.33]) k.box(C.gold, x, 0.23, 0, 0.05, 0.1, 0.04); };
R.paper_clip = (k) => k.tube(C.silver, [[-0.35, 0.2, 0], [0.35, 0.2, 0], [0.4, 0.3, 0], [0.35, 0.4, 0], [-0.3, 0.4, 0], [-0.33, 0.32, 0], [-0.3, 0.26, 0], [0.25, 0.26, 0], [0.28, 0.32, 0], [0.25, 0.36, 0], [-0.15, 0.36, 0]], 0.015);
R.matches = (k) => { k.box(C.red, 0, 0.12, 0, 0.5, 0.24, 0.14); for (let i = 0; i < 3; i++) { k.cyl(C.cream, -0.1 + i * 0.1, 0.38, 0, 0.012, 0.3, [0, 0, (i - 1) * 0.15], 5); k.ball(C.red, -0.1 + i * 0.1 - (i - 1) * 0.02, 0.54, 0, 0.025); } };
R.lighter = (k) => { k.box('main', 0, 0.25, 0, 0.25, 0.5, 0.1); k.box(C.silver, 0, 0.55, 0, 0.2, 0.1, 0.09); k.ball(C.orange, 0, 0.68, 0, 0.04, 0.08, 0.04); };
R.flashlight = (k) => { k.cyl('main', -0.1, 0.15, 0, 0.08, 0.6, [0, 0, PI / 2], 10); k.lathe(C.silver, [[0.08, 0], [0.13, 0.15], [0.13, 0.17]], 0, 0, 12, [0, 0, -PI / 2]).position.set(0.2, 0.15, 0); k.cone(C.yellow, 0.6, 0.15, 0, 0.25, 0.5, [0, 0, PI / 2], 10).material = mat('#fff3a8'); };
R.megaphone = (k) => { k.cone(C.white, 0.1, 0.35, 0, 0.25, 0.6, [0, 0, -PI / 2], 12); k.cyl('main', -0.25, 0.35, 0, 0.06, 0.15, [0, 0, PI / 2], 10); k.box(C.dark, -0.15, 0.2, 0, 0.05, 0.2, 0.06); };
R.binoculars = (k) => { for (const s of [-1, 1]) { k.cyl(C.dark, 0, 0.3, s * 0.12, 0.1, 0.4, [0, 0, PI / 2], 10); k.cyl(C.glass, 0.21, 0.3, s * 0.12, 0.08, 0.01, [0, 0, PI / 2], 10); } k.box(C.dkgrey, 0, 0.3, 0, 0.12, 0.06, 0.14); };
R.stethoscope = (k) => { k.tube(C.dark, [[-0.2, 0.9, 0], [-0.25, 0.5, 0], [0, 0.3, 0], [0.25, 0.5, 0], [0.2, 0.9, 0]], 0.02); k.tube(C.dark, [[0, 0.3, 0], [0.05, 0.1, 0.1], [0.2, 0.05, 0.15]], 0.02); k.cyl(C.silver, 0.25, 0.05, 0.15, 0.08, 0.04, null, 12); };
R.syringe = (k) => { k.cyl(C.glass, 0, 0.3, 0, 0.07, 0.6, [0, 0, PI / 2], 10); k.cyl(C.red, 0.05, 0.3, 0, 0.06, 0.4, [0, 0, PI / 2], 10); k.cyl(C.silver, 0.45, 0.3, 0, 0.008, 0.3, [0, 0, PI / 2], 4); k.cyl(C.white, -0.4, 0.3, 0, 0.02, 0.2, [0, 0, PI / 2], 6); k.box(C.white, -0.32, 0.3, 0, 0.02, 0.2, 0.12); };
R.bandage = (k) => { k.box(C.tan, 0, 0.05, 0, 0.8, 0.04, 0.22); k.box(C.white, 0, 0.075, 0, 0.25, 0.02, 0.18); };
R.toothbrush = (k) => { k.box('main', 0, 0.06, 0, 0.8, 0.05, 0.06); k.box(C.white, 0.33, 0.12, 0, 0.16, 0.08, 0.06); };
R.toothpaste = (k) => { k.lathe('main', [[0, 0], [0.12, 0], [0.13, 0.5], [0.05, 0.7], [0, 0.7]], 0, 0, 10, [0, 0, -PI / 2]).position.set(-0.35, 0.13, 0); k.cyl(C.white, 0.4, 0.13, 0, 0.05, 0.1, [0, 0, PI / 2], 8); };
R.crayon = (k) => { k.cyl('main', 0, 0.12, 0, 0.1, 0.7, [0, 0, PI / 2], 8); k.cone('main', 0.45, 0.12, 0, 0.1, 0.2, [0, 0, -PI / 2], 8); k.cyl(C.dark, 0, 0.12, 0, 0.102, 0.35, [0, 0, PI / 2], 8); };
R.marker = (k) => { k.cyl(C.white, 0, 0.1, 0, 0.08, 0.7, [0, 0, PI / 2], 10); k.cyl('main', 0.4, 0.1, 0, 0.085, 0.2, [0, 0, PI / 2], 10); };
R.pencil = (k) => { k.cyl(C.yellow, 0, 0.1, 0, 0.07, 0.8, [0, 0, PI / 2], 6); k.cone(C.tan, 0.5, 0.1, 0, 0.07, 0.2, [0, 0, -PI / 2], 6); k.cone(C.dark, 0.57, 0.1, 0, 0.025, 0.06, [0, 0, -PI / 2], 6); k.cyl(C.pink, -0.45, 0.1, 0, 0.07, 0.1, [0, 0, PI / 2], 8); };
R.eraser = (k) => { k.box(C.pink, 0, 0.1, 0, 0.5, 0.2, 0.25); k.box(C.blue, -0.12, 0.1, 0, 0.26, 0.205, 0.255); };
R.book = (k) => { k.box('main', 0, 0.06, 0, 0.6, 0.12, 0.45); k.box(C.white, 0.01, 0.06, 0, 0.58, 0.1, 0.43); k.box('main', -0.3, 0.06, 0, 0.03, 0.12, 0.45); };
R.envelope = (k) => { k.box(C.white, 0, 0.3, 0, 0.8, 0.5, 0.03); k.slab(C.cream, [[-0.4, 0], [0.4, 0], [0, -0.25]], 0.01, 0, 0.55, 0.02); k.ball(C.red, 0, 0.32, 0.03, 0.05, 0.05, 0.01); };
R.postcard = (k) => { k.box(C.white, 0, 0.3, 0, 0.8, 0.5, 0.02); k.box(C.sky, -0.15, 0.3, 0.011, 0.4, 0.4, 0.005); k.box(C.red, 0.28, 0.45, 0.011, 0.12, 0.12, 0.005); };
R.passport = (k) => { k.box(C.navy, 0, 0.4, 0, 0.5, 0.7, 0.06); k.ring(C.gold, 0, 0.45, 0.035, 0.1, 0.012); };
R.calendar = (k) => { k.box(C.white, 0, 0.4, 0, 0.7, 0.7, 0.03); k.box(C.red, 0, 0.7, 0.01, 0.7, 0.12, 0.03); for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) k.box(C.grey, -0.24 + c * 0.12, 0.52 - r * 0.12, 0.02, 0.08, 0.08, 0.005); };
R.spreadsheet = (k) => { k.box(C.white, 0, 0.4, 0, 0.8, 0.6, 0.02); for (let i = 0; i < 5; i++) k.box(C.green, 0, 0.15 + i * 0.12, 0.012, 0.8, 0.008, 0.005); for (let i = 0; i < 4; i++) k.box(C.green, -0.3 + i * 0.2, 0.4, 0.012, 0.008, 0.6, 0.005); };
R.map = (k) => { for (let i = 0; i < 4; i++) k.box(i % 2 ? C.cream : C.sand, -0.3 + i * 0.2, 0.4, (i % 2) * 0.03, 0.2, 0.6, 0.01, [0, (i % 2 ? 0.2 : -0.2), 0]); k.ball(C.red, 0.05, 0.45, 0.04, 0.03); };
R.hourglass = (k) => { k.cyl(C.wood, 0, 0.03, 0, 0.25, 0.06, null, 10); k.cyl(C.wood, 0, 0.82, 0, 0.25, 0.06, null, 10); k.lathe(C.glass, [[0.2, 0.06], [0.2, 0.2], [0.03, 0.44], [0.2, 0.68], [0.2, 0.79]]); k.cone(C.sand, 0, 0.14, 0, 0.17, 0.16, null, 10); k.cone(C.sand, 0, 0.6, 0, 0.12, 0.12, [PI, 0, 0], 10); for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; k.cyl(C.wood, Math.cos(a) * 0.24, 0.42, Math.sin(a) * 0.24, 0.015, 0.76, null, 5); } };
R.compass = (k) => { k.cyl(C.gold, 0, 0.05, 0, 0.4, 0.1, null, 18); k.cyl(C.white, 0, 0.1, 0, 0.35, 0.01, null, 18); k.cone(C.red, 0.12, 0.12, 0, 0.04, 0.25, [0, 0, -PI / 2], 4); k.cone(C.dark, -0.12, 0.12, 0, 0.04, 0.25, [0, 0, PI / 2], 4); };
R.clock = (k) => { k.cyl('main', 0, 0.5, 0, 0.45, 0.1, [PI / 2, 0, 0], 20); k.cyl(C.white, 0, 0.5, 0.05, 0.38, 0.02, [PI / 2, 0, 0], 20); for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; k.box(C.dark, Math.cos(a) * 0.32, 0.5 + Math.sin(a) * 0.32, 0.065, 0.03, 0.03, 0.01); } k.part('spin', 0, 0.5, 0.07, 'z'); k.box(C.dark, 0, 0.62, 0.07, 0.02, 0.26, 0.01); k.end(); k.box(C.dark, 0.08, 0.5, 0.07, 0.18, 0.025, 0.01); };
R.alarm_clock = (k) => { R.clock(k); for (const s of [-1, 1]) { k.round(C.silver, s * 0.3, 0.95, 0, 0.12, 0.08, 0.12, [0, 0, -s * 0.5]); k.rod(C.dark, [s * 0.3, 0.12, 0], [s * 0.38, 0, 0], 0.025); } };
R.calculator = (k) => { k.box(C.dark, 0, 0.45, 0, 0.5, 0.8, 0.08); k.box('#a9c7a0', 0, 0.72, 0.041, 0.4, 0.15, 0.01); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) k.box(c === 3 ? C.orange : C.grey, -0.15 + c * 0.1, 0.18 + r * 0.11, 0.045, 0.07, 0.07, 0.02); };
R.remote_control = (k) => { k.box(C.dark, 0, 0.06, 0, 0.8, 0.08, 0.2); k.cyl(C.red, 0.3, 0.11, 0, 0.03, 0.02, null, 8); for (let i = 0; i < 6; i++) k.box(C.grey, -0.2 + (i % 3) * 0.1 - 0.05, 0.11, (i < 3 ? -0.04 : 0.04), 0.05, 0.02, 0.05); };
R.cell_phone = (k) => { k.box(C.dark, 0, 0.45, 0, 0.42, 0.85, 0.05); k.box(C.navy, 0, 0.45, 0.026, 0.38, 0.75, 0.005); k.cyl(C.grey, 0, 0.12, 0.03, 0.03, 0.005, [PI / 2, 0, 0], 8); };
R.telephone = (k) => { k.box('main', 0, 0.12, 0, 0.6, 0.24, 0.45); k.cyl(C.white, 0, 0.25, 0.08, 0.13, 0.03, null, 12); k.box('main', 0, 0.36, -0.08, 0.7, 0.08, 0.12); for (const s of [-1, 1]) k.round('main', s * 0.33, 0.34, -0.08, 0.08, 0.06, 0.1); };
R.computer = (k) => { k.box(C.grey, 0, 0.6, 0, 0.8, 0.55, 0.06); k.box(C.navy, 0, 0.62, 0.031, 0.72, 0.45, 0.005); k.box(C.grey, 0, 0.22, 0, 0.08, 0.2, 0.06); k.box(C.grey, 0, 0.12, 0, 0.3, 0.02, 0.2); k.box(C.white, 0, 0.02, 0.35, 0.7, 0.03, 0.2); };
R.laptop = (k) => { k.box(C.silver, 0, 0.02, 0.15, 0.8, 0.04, 0.5); k.box(C.dkgrey, 0, 0.045, 0.2, 0.7, 0.01, 0.3); k.box(C.silver, 0, 0.27, -0.12, 0.8, 0.5, 0.03, [-0.25, 0, 0]); k.box(C.navy, 0, 0.27, -0.1, 0.72, 0.42, 0.005, [-0.25, 0, 0]); };
R.keyboard = (k) => { k.box(C.dkgrey, 0, 0.04, 0, 1.0, 0.06, 0.35); for (let r = 0; r < 4; r++) for (let c = 0; c < 12; c++) k.box(C.white, -0.44 + c * 0.08, 0.08, -0.12 + r * 0.08, 0.06, 0.02, 0.06); };
R.television = (k) => { screen()(k, 1.0, 0.6); k.box(C.dark, 0, 0.05, 0, 0.4, 0.04, 0.2); k.box(C.dark, 0, 0.08, 0, 0.06, 0.08, 0.04); };
R.radio = (k) => { k.box('main', 0, 0.25, 0, 0.7, 0.4, 0.2); k.cyl(C.dark, -0.15, 0.25, 0.1, 0.12, 0.02, [PI / 2, 0, 0], 16); k.box(C.cream, 0.18, 0.32, 0.1, 0.22, 0.1, 0.01); k.cyl(C.dark, 0.18, 0.15, 0.11, 0.04, 0.03, [PI / 2, 0, 0], 10); k.rod(C.silver, [0.25, 0.45, -0.05], [0.45, 0.85, -0.05], 0.008); };
R.stereo = (k) => { for (const x of [-0.4, 0.4]) { k.box(C.dark, x, 0.3, 0, 0.25, 0.6, 0.25); for (const y of [0.2, 0.45]) k.cyl(C.grey, x, y, 0.13, 0.08, 0.02, [PI / 2, 0, 0], 12); } k.box(C.dkgrey, 0, 0.15, 0, 0.45, 0.3, 0.25); k.box(C.navy, 0, 0.2, 0.126, 0.3, 0.06, 0.005); };
R.camera = (k) => { k.box(C.dark, 0, 0.3, 0, 0.7, 0.42, 0.25); k.cyl(C.dkgrey, 0, 0.3, 0.17, 0.15, 0.12, [PI / 2, 0, 0], 14); k.cyl(C.glass, 0, 0.3, 0.23, 0.11, 0.01, [PI / 2, 0, 0], 14); k.box(C.dark, -0.15, 0.55, 0, 0.2, 0.08, 0.15); k.box(C.red, 0.22, 0.53, 0, 0.08, 0.04, 0.08); };
R.headphones = (k) => { k.ring(C.dark, 0, 0.45, 0, 0.3, 0.04, null, PI); for (const s of [-1, 1]) k.cyl('main', s * 0.3, 0.38, 0, 0.12, 0.08, [0, 0, PI / 2], 14); };
R.microphone = (k) => { k.round(C.silver, 0, 0.85, 0, 0.12); k.cone(C.dark, 0, 0.5, 0, 0.07, 0.6, [PI, 0, 0], 10); };
R.power_outlet = (k) => { k.box(C.white, 0, 0.4, 0, 0.45, 0.65, 0.05); for (const y of [0.55, 0.25]) for (const s of [-1, 1]) k.box(C.dark, s * 0.06, y, 0.03, 0.02, 0.07, 0.01); };
R.washing_machine = R.washing_machine;

// music
R.guitar = (k) => { k.ball(C.wood, 0, 0.3, 0, 0.27, 0.27, 0.08); k.ball(C.wood, 0, 0.62, 0, 0.2, 0.2, 0.08); k.cyl(C.dark, 0, 0.38, 0.06, 0.07, 0.02, [PI / 2, 0, 0], 12); k.box(C.brown, 0, 1.0, 0.03, 0.07, 0.6, 0.04); k.box(C.brown, 0, 1.36, 0.03, 0.11, 0.15, 0.04); for (let i = -1.5; i <= 1.5; i++) k.box(C.silver, i * 0.012, 0.8, 0.07, 0.003, 0.95, 0.003); };
R.violin = (k) => { k.ball(C.brown, 0, 0.3, 0, 0.2, 0.18, 0.06); k.ball(C.brown, 0, 0.58, 0, 0.16, 0.16, 0.06); k.box(C.dark, 0, 0.85, 0.03, 0.05, 0.45, 0.03); k.ring(C.dark, 0, 1.1, 0.03, 0.04, 0.015); k.rod(C.wood, [-0.4, 0.2, 0.1], [0.4, 0.8, 0.1], 0.008); };
R.cello = (k) => { k.ball(C.brown, 0, 0.45, 0, 0.3, 0.28, 0.1); k.ball(C.brown, 0, 0.85, 0, 0.24, 0.22, 0.1); k.box(C.dark, 0, 1.3, 0.05, 0.07, 0.6, 0.05); k.cyl(C.silver, 0, 0.1, 0, 0.01, 0.2, null, 4); };
R.harp = (k) => { k.tube(C.gold, [[0, 0, 0], [0.05, 0.6, 0], [0.1, 1.1, 0], [0.35, 1.15, 0], [0.55, 0.85, 0]], 0.04); k.rod(C.gold, [0, 0, 0], [0.55, 0.85, 0], 0.04); for (let i = 1; i < 8; i++) { const t = i / 8; k.rod(C.white, [t * 0.55 * 0.95, t * 0.85 * 0.95, 0], [0.05 + t * 0.4, 0.6 + t * 0.55, 0], 0.004); } };
R.piano = (k) => { k.box(C.black, 0, 0.55, 0, 1.0, 0.6, 0.4); k.box(C.black, 0, 0.35, 0.3, 1.0, 0.08, 0.25); for (let i = 0; i < 14; i++) k.box(C.white, -0.46 + i * 0.071, 0.4, 0.33, 0.065, 0.02, 0.18); for (let i = 0; i < 13; i++) if (i % 7 !== 2 && i % 7 !== 6) k.box(C.black, -0.425 + i * 0.071, 0.42, 0.29, 0.04, 0.03, 0.1); for (const x of [-0.45, 0.45]) k.box(C.black, x, 0.15, 0.3, 0.05, 0.3, 0.05); };
R.drums = (k) => { k.cyl(C.red, 0, 0.3, 0, 0.3, 0.5, [PI / 2, 0, 0], 16); k.cyl(C.white, 0, 0.3, 0.26, 0.27, 0.01, [PI / 2, 0, 0], 16); for (const x of [-0.45, 0.45]) { k.cyl(C.red, x, 0.5, 0, 0.16, 0.18, null, 14); k.cyl(C.white, x, 0.6, 0, 0.16, 0.01, null, 14); k.cyl(C.silver, x, 0.2, 0, 0.012, 0.4, null, 4); } k.cyl(C.gold, 0.2, 0.85, -0.15, 0.22, 0.01, null, 16); k.cyl(C.silver, 0.2, 0.5, -0.15, 0.01, 0.7, null, 4); };
R.trumpet = (k) => { k.cyl(C.gold, 0, 0.3, 0, 0.03, 0.7, [0, 0, PI / 2], 8); k.cone(C.gold, 0.45, 0.3, 0, 0.14, 0.25, [0, 0, PI / 2], 12); k.ring(C.gold, -0.05, 0.22, 0, 0.1, 0.025, [0, 0, 0]); for (let i = 0; i < 3; i++) k.cyl(C.gold, -0.08 + i * 0.07, 0.38, 0, 0.02, 0.14, null, 6); };
R.trombone = (k) => { k.cyl(C.gold, 0, 0.35, 0, 0.02, 1.0, [0, 0, PI / 2], 6); k.cyl(C.gold, 0, 0.2, 0, 0.02, 1.0, [0, 0, PI / 2], 6); k.ring(C.gold, -0.5, 0.275, 0, 0.075, 0.02, [0, 0, PI / 2], PI); k.cone(C.gold, 0.6, 0.35, 0, 0.14, 0.25, [0, 0, PI / 2], 12); };
R.saxophone = (k) => { k.tube(C.gold, [[0, 1.0, 0], [0.02, 0.6, 0], [0.05, 0.25, 0], [0.18, 0.12, 0], [0.3, 0.25, 0], [0.32, 0.45, 0]], 0.05); k.cone(C.gold, 0.32, 0.52, 0, 0.1, 0.15, null, 12); k.rod(C.dark, [0, 1.0, 0], [-0.1, 1.1, 0], 0.02); for (let i = 0; i < 5; i++) k.ball(C.silver, 0.05, 0.4 + i * 0.1, 0.04, 0.02); };
R.clarinet = (k) => { k.cyl(C.black, 0, 0.5, 0, 0.04, 0.9, null, 8); k.cone(C.black, 0, 0.02, 0, 0.09, 0.15, [PI, 0, 0], 10); for (let i = 0; i < 6; i++) k.ball(C.silver, 0, 0.3 + i * 0.1, 0.04, 0.015); };

// sports
R.basketball = (k) => { k.round(C.orange, 0, 0.4, 0, 0.4); for (const r of [[0, 0, 0], [0, PI / 2, 0], [PI / 2, 0, 0]]) k.ring(C.dark, 0, 0.4, 0, 0.405, 0.01, r); };
R.soccer_ball = (k) => { k.add(new THREE.IcosahedronGeometry(1, 1), C.white, 0, 0.4, 0, 0.4, 0.4, 0.4); const ico = new THREE.IcosahedronGeometry(0.4, 0).attributes.position; const seen = new Set(); for (let i = 0; i < ico.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(ico, i), key = v.toArray().map((q) => q.toFixed(2)).join(); if (seen.has(key)) continue; seen.add(key); const m = k.cyl(C.black, v.x, 0.4 + v.y, v.z, 0.11, 0.03, null, 5); m.quaternion.setFromUnitVectors(UP, v.clone().normalize()); m.position.set(v.x * 1.0, 0.4 + v.y * 1.0, v.z * 1.0); } };
R.baseball = (k) => { k.round(C.white, 0, 0.35, 0, 0.35); for (const s of [-1, 1]) k.ring(C.red, s * 0.18, 0.35, 0, 0.3, 0.012, [0, PI / 2, 0], PI); };
R.baseball_bat = (k) => k.lathe(C.wood, [[0, 0], [0.05, 0], [0.04, 0.03], [0.03, 0.06], [0.03, 0.4], [0.07, 0.8], [0.08, 1.0], [0, 1.02]], 0, 0, 10, [0, 0, -1.1]);
R.hockey_stick = (k) => { k.box(C.wood, 0, 0.55, 0, 0.05, 1.0, 0.04, [0, 0, -0.15]); k.box(C.dark, 0.18, 0.04, 0, 0.35, 0.08, 0.05, [0, 0, 0.1]); };
R.hockey_puck = (k) => k.cyl(C.black, 0, 0.08, 0, 0.35, 0.16, null, 18);
R.golf_club = (k) => { k.cyl(C.silver, 0, 0.55, 0, 0.015, 1.0, [0, 0, -0.15], 6); k.box(C.dkgrey, 0.12, 0.04, 0, 0.15, 0.07, 0.06); k.cyl(C.dark, -0.07, 0.98, 0, 0.025, 0.2, [0, 0, -0.15], 6); k.round(C.white, 0.35, 0.04, 0.1, 0.04); };
R.tennis_racquet = (k) => { k.ring('main', 0, 0.75, 0, 0.25, 0.025, null).scale.set(0.8, 1.1, 1); for (let i = -3; i <= 3; i++) { k.box(C.white, i * 0.055, 0.75, 0, 0.004, 0.5, 0.004); k.box(C.white, 0, 0.75 + i * 0.07, 0, 0.38, 0.004, 0.004); } k.cyl(C.dark, 0, 0.25, 0, 0.03, 0.45, null, 6); k.round('#d4f05a', 0.35, 0.1, 0.1, 0.07); };
R.dumbbell = (k) => { k.cyl(C.silver, 0, 0.15, 0, 0.03, 0.6, [0, 0, PI / 2], 8); for (const s of [-1, 1]) k.cyl(C.dark, s * 0.25, 0.15, 0, 0.15, 0.12, [0, 0, PI / 2], 6); };
R.boomerang = (k) => k.slab(C.wood, [[0, 0], [0.5, 0.1], [0.55, 0.2], [0.05, 0.12], [-0.45, 0.45], [-0.5, 0.38]], 0.05, -0.05, 0.2, 0, null, 0.02);
R.diamond = (k) => { k.cone(C.glass, 0, 0.3, 0, 0.42, 0.6, [PI, 0, 0], 8); k.cyl(C.glass, 0, 0.66, 0, 0.42, 0.12, null, 8).scale.set(0.42, 0.12, 0.42); k.cone(C.sky, 0, 0.78, 0, 0.42, 0.12, null, 8).scale.set(0.3, 0.12, 0.3); };
R.sword = (k) => { k.slab(C.silver, [[-0.04, 0], [0.04, 0], [0.04, 0.8], [0, 0.9], [-0.04, 0.8]], 0.02, 0, 0.25, 0); k.box(C.gold, 0, 0.25, 0, 0.3, 0.04, 0.06); k.cyl(C.brown, 0, 0.13, 0, 0.03, 0.22, null, 6); k.ball(C.gold, 0, 0.02, 0, 0.04); };
R.rifle = (k) => { k.cyl(C.dkgrey, 0.2, 0.3, 0, 0.025, 0.8, [0, 0, PI / 2], 6); k.box(C.wood, -0.25, 0.27, 0, 0.5, 0.08, 0.06); k.box(C.wood, -0.48, 0.2, 0, 0.16, 0.18, 0.06, [0, 0, -0.2]); };
R.cannon = (k) => { k.lathe(C.dark, [[0.14, 0], [0.12, 0.7], [0.15, 0.75], [0, 0.75]], 0, 0, 12, [0, 0, -1.2]).position.set(-0.25, 0.3, 0); for (const s of [-1, 1]) k.wheel(-0.1, 0.22, s * 0.18, 0.22, 0.05, C.wood, C.wood); for (let i = 0; i < 3; i++) k.round(C.dark, -0.5 + i * 0.1, 0.06, 0.3, 0.06); };
R.bottlecap = (k) => { k.cyl('main', 0, 0.06, 0, 0.35, 0.12, null, 21); for (let i = 0; i < 21; i++) { const a = (i / 21) * TAU; k.box('main', Math.cos(a) * 0.36, 0.05, Math.sin(a) * 0.36, 0.03, 0.1, 0.05, [0, -a, 0]); } };
R.snorkel = (k) => { k.ring(C.dark, 0, 0.4, 0, 0.2, 0.04, null).scale.y = 0.6; k.cyl(C.glass, 0, 0.4, 0, 0.19, 0.03, [PI / 2, 0, 0], 16).scale.set(0.19, 0.03, 0.11); k.tube(C.yellow, [[0.25, 0.3, -0.1], [0.28, 0.6, -0.1], [0.25, 1.0, -0.1]], 0.03); };
R.wheel = (k) => k.wheel(0, 0.4, 0, 0.4, 0.16);
R.garden_hose = (k) => { for (let i = 0; i < 4; i++) k.ring(C.green, 0, 0.3, (i - 1.5) * 0.05, 0.25, 0.035); k.tube(C.green, [[0.25, 0.3, 0.1], [0.4, 0.15, 0.2], [0.6, 0.05, 0.15]], 0.035); k.cyl(C.yellow, 0.65, 0.05, 0.15, 0.04, 0.1, [0, 0, PI / 2], 8); };
R.animal_migration = (k) => { for (let i = 0; i < 7; i++) { const x = (i - 3) * 0.22, y = 0.3 + Math.abs(i - 3) * 0.12; k.ball(C.dark, x, y, 0, 0.06, 0.03, 0.03); for (const s of [-1, 1]) k.box(C.dark, x, y + 0.02, s * 0.08, 0.04, 0.01, 0.15, [s * 0.4, 0, 0]); } };
R.camouflage = (k) => { const cols = ['#5d6b3a', '#8a7f4d', '#3e4a2c', '#a39b6a']; const r = rng(13); for (let i = 0; i < 14; i++) k.ball(cols[i % 4], (r() - 0.5) * 0.9, 0.3 + (r() - 0.5) * 0.4, (r() - 0.5) * 0.1, 0.15 + r() * 0.1, 0.1, 0.03); };
// shapes and lines
R.circle = (k) => k.round('main', 0, 0.5, 0, 0.5);
R.square = (k) => k.box('main', 0, 0.5, 0, 0.9, 0.9, 0.9);
R.triangle = (k) => k.cone('main', 0, 0.45, 0, 0.55, 0.9, null, 4);
R.hexagon = (k) => k.cyl('main', 0, 0.5, 0, 0.5, 0.35, [PI / 2, 0, 0], 6);
R.octagon = (k) => k.cyl('main', 0, 0.5, 0, 0.5, 0.35, [PI / 2, 0, PI / 8], 8);
R.line = (k) => k.cyl('main', 0, 0.1, 0, 0.05, 1.6, [0, 0, PI / 2], 8);
R.zigzag = (k) => k.tube('main', [[-0.6, 0.1, 0], [-0.3, 0.5, 0], [0, 0.1, 0], [0.3, 0.5, 0], [0.6, 0.1, 0]].flatMap((p, i, a) => (i < a.length - 1 ? [p, [(p[0] + a[i + 1][0]) / 2, (p[1] + a[i + 1][1]) / 2, 0]] : [p])), 0.05);
R.squiggle = (k) => k.tube('main', Array.from({ length: 14 }, (_, i) => [-0.6 + i * 0.09, 0.3 + Math.sin(i * 0.9) * 0.18, Math.cos(i * 0.6) * 0.1]), 0.05);
R.stitches = (k) => { k.cyl('main', 0, 0.2, 0, 0.02, 1.2, [0, 0, PI / 2], 6); for (let i = 0; i < 6; i++) k.cyl('main', -0.5 + i * 0.2, 0.2, 0, 0.02, 0.25, [0, 0, 0.3], 6); };

// labels that other labels stand in for
const ALIAS = { teddy_bear: 'teddy-bear', sunglasses: 'eyeglasses' };

const recipeOf = (label) => R[label] || R[ALIAS[label]] || null;
export const hasRecipe = (label) => !!recipeOf(label);
export const recipeCount = () => Object.keys(R).length;

// Build the model for a label. Returns { group, parts } or null.
export function solidModel(label, col) {
  const fn = recipeOf(label);
  if (!fn) return null;
  const k = new Kit(col);
  fn(k);
  if (fn.flapY) for (const p of k.parts) p.flapY = true;
  return { group: k.root, parts: k.parts };
}

// ── a spec from Claude → a model ─────────────────────────────────────────────
// spec.parts = [{ shape, color, position:[x,y,z], scale:[w,h,d], rotation:[x,y,z], group }]
// sizes are full widths (a sphere with scale [1,1,1] is 1 across)
export function buildSpec(spec, col) {
  if (!spec || !Array.isArray(spec.parts) || !spec.parts.length) return null;
  const k = new Kit(col);
  const groups = {};
  for (const p of spec.parts.slice(0, 80)) {
    const [x, y, z] = (p.position || [0, 0, 0]).map(Number);
    const [w, h, d] = (p.scale || [0.2, 0.2, 0.2]).map((v) => Math.max(0.005, Math.min(3, Math.abs(Number(v) || 0.2))));
    const rot = (p.rotation || [0, 0, 0]).map(Number);
    const c = /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : 'main';
    const g = ['wingL', 'wingR', 'spin', 'hinge'].includes(p.group) ? p.group : null;
    if (g) {
      if (g === 'hinge' && !groups.hinge) {
        // a lid / door / hatch / mouth: it swings open around its back top edge
        k.part('hinge', x - w / 2, y + h / 2, z, 'z');
        groups.hinge = k.cur;
      } else if (!groups[g] || g === 'spin') {   // every spinning piece turns around its own centre
        k.part(g, g === 'spin' ? x : 0, y, g === 'spin' ? z : 0, g === 'spin' ? (Math.abs(rot[0]) > 1 ? 'z' : 'y') : 'z');
        groups[g] = k.cur;
      } else k.cur = groups[g];
    }
    const shape = p.shape;
    if (shape === 'sphere') k.ball(c, x, y, z, w / 2, h / 2, d / 2, rot);
    else if (shape === 'box') k.box(c, x, y, z, w, h, d, rot);
    else if (shape === 'cylinder') k.add(cylGeo(10), c, x, y, z, w / 2, h, d / 2, rot);
    else if (shape === 'cone') k.add(coneGeo(8), c, x, y, z, w / 2, h, d / 2, rot);
    else if (shape === 'torus') { const m = k.ring(c, x, y, z, 0.5, 0.15, rot); m.scale.set(w, h, d); }
    else if (shape === 'capsule') { k.add(cylGeo(10), c, x, y, z, w / 2, Math.max(0.001, h - w), d / 2, rot); for (const s of [-1, 1]) { const e = new THREE.Vector3(0, s * Math.max(0, h - w) / 2, 0).applyEuler(new THREE.Euler(...rot)); k.ball(c, x + e.x, y + e.y, z + e.z, w / 2, w / 2, d / 2); } }
    k.end();
  }
  return { group: k.root, parts: k.parts };
}

// ── anything we have no model for: your doodle, puffed up like a pebble ─────
// pts = [{x, y}] (model-space px). We take the outline around all of them
// (the "convex hull" = a rubber band around the points), round its corners
// and push it into 3D with soft edges.
export function pebble(pts, depth, col) {
  if (pts.length < 3) return null;
  const P = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo = [], hi = [];
  for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of P.reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  let hull = lo.slice(0, -1).concat(hi.slice(0, -1));
  for (let r = 0; r < 2; r++) hull = hull.flatMap((p, i) => { const q = hull[(i + 1) % hull.length]; return [{ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 }, { x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 }]; });
  const shape = new THREE.Shape(hull.map((p) => new THREE.Vector2(p.x, p.y)));
  const b = depth * 0.35;
  const geo = new THREE.ExtrudeGeometry(shape, { depth: depth - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 4 });
  geo.translate(0, 0, -(depth - 2 * b) / 2);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, mat(col)));
  return { group: g, parts: [] };
}
