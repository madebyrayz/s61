// ─────────────────────────────────────────────────────────────────────────────
// models3d.js — "draw a chair and a chair appears". Like Harold's purple
// crayon: once the AI knows WHAT you drew, we build a real 3D version of it,
// out of crayon lines.
//
// Each model is a recipe made of simple line shapes: boxes, rings, cones,
// curves. A model is a list of POLYLINES (lists of [x, y, z] points) in "unit"
// space: about 1 tall, standing on y = 0, facing the camera from the side.
// world3d.js then scales it to the size of your doodle, puts it where you drew
// and turns every polyline into a crayon tube.
//
// Special tags on a polyline:
//   .closed = true          the line is a loop (ring, outline)
//   .part = 'wingL'/'wingR' it flaps (birds, butterflies)
//   .part = 'spin', .c = [x,y,z]   it spins around that point (wheels, blades)
// ─────────────────────────────────────────────────────────────────────────────

const TAU = Math.PI * 2;

// ── little shape helpers ─────────────────────────────────────────────────────
const L = (...pts) => pts;                                     // an open line
const closed = (pts) => ((pts.closed = true), pts);
const tag = (lines, part, c) => lines.map((l) => ((l.part = part), c && (l.c = c), l));

// a ring: centre, radius, which axis it goes around ('x' | 'y' | 'z'), points
function ring(cx, cy, cz, r, axis = 'y', n = 20, ry = r) {
  const p = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, u = Math.cos(a) * r, v = Math.sin(a) * ry;
    p.push(axis === 'y' ? [cx + u, cy, cz + v] : axis === 'z' ? [cx + u, cy + v, cz] : [cx, cy + u, cz + v]);
  }
  return closed(p);
}
// a box's 12 edges as 6 lines (2 rings + 4 posts)
function box(cx, cy, cz, w, h, d) {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  return [
    closed([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]),
    closed([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]),
    L([x0, y0, z0], [x0, y1, z0]), L([x1, y0, z0], [x1, y1, z0]),
    L([x1, y0, z1], [x1, y1, z1]), L([x0, y0, z1], [x0, y1, z1]),
  ];
}
// a turned shape (vase, cup, apple…): profile = [[radius, y], …]
function lathe(profile, cx = 0, cz = 0, meridians = 6) {
  const out = profile.filter((_, i) => i % 1 === 0).filter(([r]) => r > 0.01).map(([r, y]) => ring(cx, y, cz, r, 'y', 22));
  for (let m = 0; m < meridians; m++) {
    const a = (m / meridians) * TAU;
    out.push(profile.map(([r, y]) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]));
  }
  return out;
}
// an egg / ball: three rings plus two diagonal ones
function blob(cx, cy, cz, rx, ry = rx, rz = rx) {
  const out = [ring(cx, cy, cz, rx, 'y', 22, rz), ring(cx, cy, cz, rx, 'z', 22, ry), ring(cx, cy, cz, ry, 'x', 22, rz)];
  for (const k of [0.7, -0.7]) {
    const p = [];
    for (let i = 0; i < 22; i++) { const a = (i / 22) * TAU; p.push([cx + Math.cos(a) * rx * 0.72, cy + Math.sin(a) * ry, cz + Math.cos(a) * rz * k]); }
    out.push(closed(p));
  }
  return out;
}
// a cone: base ring + lines up to the tip
function cone(cx, cy, cz, r, h, n = 6) {
  const out = [ring(cx, cy, cz, r, 'y', 20)];
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU; out.push(L([cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r], [cx, cy + h, cz])); }
  return out;
}
// a flat outline pushed into 3D (front copy, back copy, and joins)
function extrude(pts2, depth, joinEvery = 1) {
  const f = closed(pts2.map(([x, y]) => [x, y, depth / 2]));
  const b = closed(pts2.map(([x, y]) => [x, y, -depth / 2]));
  const out = [f, b];
  pts2.forEach(([x, y], i) => { if (i % joinEvery === 0) out.push(L([x, y, depth / 2], [x, y, -depth / 2])); });
  return out;
}
function polygon(n, r, cy = 0.5, rot = -Math.PI / 2) { return Array.from({ length: n }, (_, i) => [Math.cos(rot + (i / n) * TAU) * r, cy + Math.sin(rot + (i / n) * TAU) * r]); }
function arc(cx, cy, cz, r, a0, a1, n = 14, axis = 'z') {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return axis === 'z' ? [cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz] : [cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r];
  });
}
// a seeded random, so the same tree grows the same way every time
function rng(seed) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }

// ── the recipes ──────────────────────────────────────────────────────────────
const M = {};

M.chair = () => [
  ...box(0, 0.47, 0, 0.8, 0.07, 0.75),
  L([-0.36, 0.44, -0.33], [-0.36, 0, -0.33]), L([0.36, 0.44, -0.33], [0.36, 0, -0.33]),
  L([-0.36, 0.44, 0.33], [-0.36, 0, 0.33]), L([0.36, 0.44, 0.33], [0.36, 0, 0.33]),
  L([-0.36, 0.5, -0.35], [-0.38, 1, -0.38]), L([0.36, 0.5, -0.35], [0.38, 1, -0.38]),
  L([-0.38, 1, -0.38], [0.38, 1, -0.38]), L([-0.37, 0.8, -0.37], [0.37, 0.8, -0.37]), L([-0.37, 0.66, -0.36], [0.37, 0.66, -0.36]),
];
M.table = () => [
  ...box(0, 0.7, 0, 1.6, 0.06, 0.9),
  L([-0.72, 0.67, -0.38], [-0.72, 0, -0.38]), L([0.72, 0.67, -0.38], [0.72, 0, -0.38]),
  L([-0.72, 0.67, 0.38], [-0.72, 0, 0.38]), L([0.72, 0.67, 0.38], [0.72, 0, 0.38]),
];
M.bed = () => [...box(0, 0.25, 0, 2, 0.2, 1.2), ...box(-0.98, 0.45, 0, 0.06, 0.9, 1.2), ...blob(-0.65, 0.42, 0, 0.22, 0.07, 0.4),
  L([-0.98, 0, -0.58], [-0.98, 0.15, -0.58]), L([0.98, 0, -0.58], [0.98, 0.15, -0.58]), L([0.98, 0, 0.58], [0.98, 0.15, 0.58])];
M.couch = () => [...box(0, 0.25, 0, 1.8, 0.3, 0.8), ...box(0, 0.6, -0.3, 1.8, 0.45, 0.2), ...box(-0.85, 0.45, 0, 0.12, 0.35, 0.8), ...box(0.85, 0.45, 0, 0.12, 0.35, 0.8)];

M.house = (o = {}) => {
  const w = o.w || 1.2, h = o.h || 0.7, d = 0.9, r = o.roof || 0.5;
  const out = [...box(0, h / 2, 0, w, h, d)];
  // roof: two triangles at the ends, the ridge, and the eaves
  out.push(closed([[-w / 2, h, d / 2], [0, h + r, d / 2], [w / 2, h, d / 2]]));
  out.push(closed([[-w / 2, h, -d / 2], [0, h + r, -d / 2], [w / 2, h, -d / 2]]));
  out.push(L([0, h + r, d / 2], [0, h + r, -d / 2]));
  // door and a window with a cross, on the front
  out.push(L([-0.12, 0, d / 2], [-0.12, 0.38, d / 2], [0.12, 0.38, d / 2], [0.12, 0, d / 2]));
  out.push(closed([[0.25, 0.32, d / 2], [0.45, 0.32, d / 2], [0.45, 0.52, d / 2], [0.25, 0.52, d / 2]]));
  out.push(L([0.35, 0.32, d / 2], [0.35, 0.52, d / 2]), L([0.25, 0.42, d / 2], [0.45, 0.42, d / 2]));
  if (o.chimney !== false) out.push(...box(-0.32, h + r * 0.55, 0.15, 0.12, r * 0.6, 0.12));
  return out;
};
M.barn = () => M.house({ w: 1.4, h: 0.8, roof: 0.45, chimney: false });
M.church = () => [...M.house({ w: 1.4, h: 0.7, roof: 0.4, chimney: false }), ...box(0.5, 1.15, 0, 0.3, 0.5, 0.3), ...cone(0.5, 1.4, 0, 0.22, 0.4, 4), L([0.5, 1.8, 0], [0.5, 2.05, 0]), L([0.42, 1.95, 0], [0.58, 1.95, 0])];
M.tent = () => [closed([[-0.7, 0, 0.6], [0, 0.9, 0.6], [0.7, 0, 0.6]]), closed([[-0.7, 0, -0.6], [0, 0.9, -0.6], [0.7, 0, -0.6]]),
  L([0, 0.9, 0.6], [0, 0.9, -0.6]), L([-0.7, 0, 0.6], [-0.7, 0, -0.6]), L([0.7, 0, 0.6], [0.7, 0, -0.6]), L([0, 0, 0.6], [-0.15, 0.5, 0.6], [0, 0.9, 0.6])];
M.lighthouse = () => [...lathe([[0.3, 0], [0.26, 0.4], [0.22, 0.8], [0.19, 1.15]], 0, 0, 5), ...box(0, 1.25, 0, 0.36, 0.2, 0.36), ...cone(0, 1.35, 0, 0.24, 0.25, 6)];
M.windmill = () => [...lathe([[0.3, 0], [0.24, 0.5], [0.18, 1]], 0, 0, 4), ...cone(0, 1, 0, 0.22, 0.2, 4),
  ...tag([L([0, 1, 0.3], [0, 1.6, 0.3]), L([0, 1, 0.3], [0, 0.4, 0.3]), L([0, 1, 0.3], [0.6, 1, 0.3]), L([0, 1, 0.3], [-0.6, 1, 0.3]),
    closed([[0.06, 1.15, 0.3], [0.16, 1.15, 0.3], [0.16, 1.55, 0.3], [0.06, 1.55, 0.3]])], 'spin', [0, 1, 0.3])];
M.fence = () => { const out = []; for (let i = 0; i < 5; i++) { const x = -1 + i * 0.5; out.push(L([x, 0, 0], [x, 0.7, 0], [x + 0.05, 0.8, 0])); } out.push(L([-1.05, 0.25, 0], [1.05, 0.25, 0]), L([-1.05, 0.55, 0], [1.05, 0.55, 0])); return out; };
M.door = () => [...box(0, 0.5, 0, 0.5, 1, 0.06), ring(0.17, 0.5, 0.05, 0.03, 'z', 10), closed([[-0.18, 0.6, 0.04], [0.18, 0.6, 0.04], [0.18, 0.9, 0.04], [-0.18, 0.9, 0.04]])];
M.ladder = () => { const out = [L([-0.25, 0, 0], [-0.2, 1.4, 0]), L([0.25, 0, 0], [0.2, 1.4, 0])]; for (let i = 1; i < 7; i++) out.push(L([-0.24, i * 0.2, 0], [0.24, i * 0.2, 0])); return out; };

M.tree = (seed = 7) => {
  const r = rng(seed), out = [];
  // trunk splits into branches, which split again; leaves are little rings
  const grow = (x, y, z, dx, dy, dz, len, depth) => {
    const ex = x + dx * len, ey = y + dy * len, ez = z + dz * len;
    out.push(L([x, y, z], [(x + ex) / 2 + (r() - 0.5) * len * 0.15, (y + ey) / 2, (z + ez) / 2], [ex, ey, ez]));
    if (depth === 0) { out.push(ring(ex, ey, ez, 0.07 + r() * 0.05, r() < 0.5 ? 'z' : 'x', 10)); return; }
    const n = depth === 3 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const a = r() * TAU, tilt = 0.45 + r() * 0.35;
      const nx = dx * 0.4 + Math.cos(a) * tilt, ny = dy * 0.9 + 0.2, nz = dz * 0.4 + Math.sin(a) * tilt;
      const l = Math.hypot(nx, ny, nz);
      grow(ex, ey, ez, nx / l, ny / l, nz / l, len * 0.68, depth - 1);
    }
  };
  grow(0, 0, 0, 0, 1, 0, 0.42, 3);
  out.push(...blob(0, 0.85, 0, 0.42, 0.32, 0.42).slice(0, 3));   // a soft crown
  return out;
};
M.palm_tree = () => {
  const out = [Array.from({ length: 12 }, (_, i) => [Math.sin(i / 11 * 1.2) * 0.25, i / 11 * 1.1, 0])];
  const top = [Math.sin(1.2) * 0.25, 1.1, 0];
  for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; out.push(Array.from({ length: 8 }, (_, k) => { const t = k / 7; return [top[0] + Math.cos(a) * t * 0.6, top[1] + Math.sin(t * 2.4) * 0.25 - t * t * 0.35, Math.sin(a) * t * 0.6]; })); }
  out.push(...blob(top[0] + 0.05, top[1] - 0.06, 0.05, 0.06), ...blob(top[0] - 0.06, top[1] - 0.07, -0.04, 0.06));
  return out;
};
M.flower = () => {
  const out = [L([0, 0, 0], [0.04, 0.35, 0], [-0.02, 0.7, 0], [0, 0.9, 0])];
  out.push(closed([[0.02, 0.3, 0], [0.22, 0.42, 0.05], [0.3, 0.35, 0.05], [0.12, 0.3, 0.02]]));
  out.push(ring(0, 0.95, 0.02, 0.07, 'z', 12));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU, cx = Math.cos(a) * 0.17, cy = 0.95 + Math.sin(a) * 0.17;
    const p = []; for (let k = 0; k < 14; k++) { const b = (k / 14) * TAU; p.push([cx + Math.cos(b) * 0.1 * Math.cos(a) - Math.sin(b) * 0.05 * Math.sin(a), cy + Math.cos(b) * 0.1 * Math.sin(a) + Math.sin(b) * 0.05 * Math.cos(a), Math.sin(b) * 0.04]); }
    out.push(closed(p));
  }
  return out;
};
M.house_plant = () => [...lathe([[0.2, 0], [0.26, 0.3], [0.28, 0.32]], 0, 0, 5), ...[0, 1, 2, 3, 4].map((i) => { const a = (i / 5) * TAU; return closed([[0, 0.32, 0], [Math.cos(a) * 0.2, 0.7, Math.sin(a) * 0.2], [Math.cos(a) * 0.35, 0.95, Math.sin(a) * 0.35], [Math.cos(a) * 0.08, 0.6, Math.sin(a) * 0.08]]); })];
M.cactus = () => [...lathe([[0.13, 0], [0.14, 0.5], [0.13, 0.9], [0.06, 1.0]], 0, 0, 6),
  L([0.13, 0.45, 0], [0.32, 0.45, 0], [0.34, 0.75, 0]), L([0.13, 0.55, 0], [0.26, 0.55, 0], [0.27, 0.78, 0]),
  L([-0.13, 0.35, 0], [-0.3, 0.35, 0], [-0.31, 0.6, 0]), L([-0.13, 0.45, 0], [-0.24, 0.45, 0], [-0.25, 0.62, 0])];
M.mushroom = () => [...lathe([[0.1, 0], [0.09, 0.35]], 0, 0, 4), ...lathe([[0.45, 0.35], [0.4, 0.5], [0.25, 0.65], [0.01, 0.7]], 0, 0, 8)];

M.car = (o = {}) => {
  const l = o.l || 1.8, h = o.h || 0.35, cab = o.cab ?? 0.32;
  const out = [...box(0, 0.25 + h / 2, 0, l, h, 0.8)];
  if (cab) { // the cabin: a smaller box with sloping front and back
    const y0 = 0.25 + h, y1 = y0 + cab, f = l * 0.28, b = -l * 0.28;
    for (const z of [0.38, -0.38]) out.push(closed([[b - 0.12, y0, z], [b, y1, z], [f - 0.05, y1, z], [f + 0.15, y0, z]]));
    for (const [x, y] of [[b - 0.12, y0], [b, y1], [f - 0.05, y1], [f + 0.15, y0]]) out.push(L([x, y, 0.38], [x, y, -0.38]));
  }
  for (const x of [-l * 0.32, l * 0.32]) for (const z of [0.42, -0.42]) {
    out.push(...tag([ring(x, 0.22, z, 0.2, 'z', 16), L([x - 0.2, 0.22, z], [x + 0.2, 0.22, z]), L([x, 0.02, z], [x, 0.42, z])], 'spin', [x, 0.22, z]));
  }
  return out;
};
M.truck = () => [...M.car({ l: 2, h: 0.5, cab: 0 }), ...box(0.75, 0.95, 0, 0.45, 0.4, 0.78)];
M.bus = () => { const out = M.car({ l: 2.4, h: 0.85, cab: 0 }); for (let i = 0; i < 5; i++) { const x = -0.95 + i * 0.42; out.push(closed([[x, 0.75, 0.41], [x + 0.3, 0.75, 0.41], [x + 0.3, 0.98, 0.41], [x, 0.98, 0.41]])); } return out; };
M.bicycle = () => [...tag([ring(-0.5, 0.35, 0, 0.35, 'z', 22), L([-0.5, 0, 0], [-0.5, 0.7, 0]), L([-0.85, 0.35, 0], [-0.15, 0.35, 0])], 'spin', [-0.5, 0.35, 0]),
  ...tag([ring(0.5, 0.35, 0, 0.35, 'z', 22), L([0.5, 0, 0], [0.5, 0.7, 0]), L([0.15, 0.35, 0], [0.85, 0.35, 0])], 'spin', [0.5, 0.35, 0]),
  L([-0.5, 0.35, 0], [-0.05, 0.35, 0], [0.35, 0.72, 0], [-0.15, 0.72, 0], [-0.5, 0.35, 0]), L([-0.05, 0.35, 0], [-0.2, 0.85, 0]),
  L([0.5, 0.35, 0], [0.32, 0.9, 0]), L([0.25, 0.92, -0.18], [0.38, 0.92, 0.18]), L([-0.3, 0.87, 0], [-0.08, 0.87, 0])];
M.train = () => [...M.car({ l: 1.4, h: 0.55, cab: 0 }), ...box(-0.4, 1.0, 0, 0.5, 0.4, 0.7), ...lathe([[0.1, 0.8], [0.13, 1.1]], 0.45, 0, 4)];
M.sailboat = () => {
  const hull = [];
  for (const z of [0.3, -0.3]) hull.push([[-0.9, 0.3, z], [-0.6, 0.05, z * 0.6], [0.6, 0.05, z * 0.6], [0.95, 0.3, z]]);
  return [...hull, closed([[-0.9, 0.3, 0.3], [0.95, 0.3, 0.3], [0.95, 0.3, -0.3], [-0.9, 0.3, -0.3]]), L([-0.6, 0.05, 0], [0.6, 0.05, 0]),
    L([0, 0.3, 0], [0, 1.5, 0]), closed([[0.04, 0.4, 0], [0.04, 1.45, 0], [0.7, 0.42, 0]]), closed([[-0.04, 0.45, 0], [-0.04, 1.25, 0], [-0.55, 0.45, 0]])];
};
M.airplane = () => [...blob(0, 0.3, 0, 1, 0.14, 0.14), closed([[-0.15, 0.3, 0], [0.25, 0.3, 0], [0.05, 0.3, 1.0], [-0.15, 0.3, 1.0]]),
  closed([[-0.15, 0.3, 0], [0.25, 0.3, 0], [0.05, 0.3, -1.0], [-0.15, 0.3, -1.0]]), closed([[-0.95, 0.35, 0], [-0.7, 0.35, 0], [-0.9, 0.75, 0]]),
  closed([[-0.95, 0.32, 0], [-0.75, 0.32, 0], [-0.9, 0.32, 0.35], [-0.95, 0.32, 0.35]]), closed([[-0.95, 0.32, 0], [-0.75, 0.32, 0], [-0.9, 0.32, -0.35], [-0.95, 0.32, -0.35]])];
M.helicopter = () => [...blob(0, 0.45, 0, 0.45, 0.28, 0.28), L([-0.4, 0.5, 0], [-1.2, 0.6, 0]), closed([[-1.2, 0.6, 0], [-1.3, 0.85, 0], [-1.15, 0.85, 0]]),
  L([0, 0.73, 0], [0, 0.85, 0]), ...tag([L([-0.9, 0.85, 0], [0.9, 0.85, 0]), L([0, 0.85, -0.9], [0, 0.85, 0.9])], 'spin', [0, 0.85, 0]),
  L([-0.4, 0, 0.25], [0.4, 0, 0.25]), L([-0.4, 0, -0.25], [0.4, 0, -0.25]), L([-0.15, 0, 0.25], [-0.1, 0.2, 0.15]), L([-0.15, 0, -0.25], [-0.1, 0.2, -0.15])];
M.hot_air_balloon = () => [...lathe([[0.1, 0.55], [0.35, 0.7], [0.5, 1.0], [0.45, 1.25], [0.25, 1.42], [0.02, 1.47]], 0, 0, 8), ...box(0, 0.1, 0, 0.25, 0.2, 0.25),
  L([0.12, 0.2, 0.12], [0.1, 0.55, 0]), L([-0.12, 0.2, 0.12], [-0.1, 0.55, 0]), L([0.12, 0.2, -0.12], [0, 0.55, -0.1]), L([-0.12, 0.2, -0.12], [0, 0.55, -0.1])];

M.fish = (o = {}) => {
  const l = o.l || 0.75, h = o.h || 0.32;
  return [...blob(0, 0.5, 0, l, h, h * 0.55), closed([[-l * 0.92, 0.5, 0], [-l - 0.4, 0.5 + h * 0.9, 0], [-l - 0.32, 0.5, 0], [-l - 0.4, 0.5 - h * 0.9, 0]]),
    closed([[-0.1, 0.5 + h * 0.95, 0], [0.15, 0.5 + h * 1.5, 0], [0.3, 0.5 + h * 0.9, 0]]),
    ring(l * 0.6, 0.55, h * 0.4, 0.05, 'z', 10), ring(l * 0.6, 0.55, -h * 0.4, 0.05, 'z', 10)];
};
M.whale = () => M.fish({ l: 1.2, h: 0.45 });
M.bird = (o = {}) => {
  const out = [...blob(0, 0.5, 0, 0.42, 0.22, 0.2), ...blob(0.42, 0.72, 0, 0.16), ...cone(0.56, 0.72, 0, 0.05, 0.2, 4).map((l) => l.map(([x, y, z]) => [0.56 + (y - 0.72), 0.72 - (x - 0.56) * 0.3, z])),
    closed([[-0.4, 0.5, 0], [-0.75, 0.62, 0.06], [-0.72, 0.42, -0.06]]), L([0, 0.3, 0.06], [0, 0.05, 0.08]), L([0.08, 0.3, -0.06], [0.06, 0.05, -0.08])];
  out.push(...tag([closed([[-0.2, 0.6, 0.15], [0.2, 0.62, 0.15], [0.05, 0.66, 0.75], [-0.3, 0.62, 0.6]])], 'wingL'));
  out.push(...tag([closed([[-0.2, 0.6, -0.15], [0.2, 0.62, -0.15], [0.05, 0.66, -0.75], [-0.3, 0.62, -0.6]])], 'wingR'));
  return out;
};
M.butterfly = () => {
  const out = [L([0, 0.2, 0], [0, 0.8, 0]), L([0, 0.8, 0], [0.12, 1.05, 0.05]), L([0, 0.8, 0], [-0.12, 1.05, 0.05])];
  const wing = (s) => {
    const up = [], lo = [];
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; up.push([Math.cos(a) * 0.28 + 0.05 * Math.sign(Math.cos(a)), 0.68 + Math.sin(a) * 0.22, s * (0.32 + Math.cos(a) * 0.3)]); lo.push([Math.cos(a) * 0.2, 0.38 + Math.sin(a) * 0.16, s * (0.22 + Math.cos(a) * 0.2)]); }
    return [closed(up.map(([x, y, z]) => [x * 0.4, y, Math.abs(z) * s])), closed(lo.map(([x, y, z]) => [x * 0.4, y, Math.abs(z) * s]))];
  };
  out.push(...tag(wing(1), 'wingL'), ...tag(wing(-1), 'wingR'));
  return out;
};
M.bee = () => [...blob(0, 0.5, 0, 0.35, 0.22, 0.22), ring(-0.08, 0.5, 0, 0.22, 'x', 16), ring(0.08, 0.5, 0, 0.21, 'x', 16), ...blob(0.4, 0.55, 0, 0.12),
  ...tag([closed([[0, 0.7, 0.05], [-0.15, 1.0, 0.3], [0.12, 0.95, 0.35]])], 'wingL'), ...tag([closed([[0, 0.7, -0.05], [-0.15, 1.0, -0.3], [0.12, 0.95, -0.35]])], 'wingR'),
  L([-0.35, 0.5, 0], [-0.5, 0.45, 0])];

// four-legged animals, with a few knobs to tell them apart
M.animal = (o = {}) => {
  const bl = o.body || 0.5, leg = o.leg || 0.35, neck = o.neck || 0.15, hs = o.head || 0.16;
  const by = leg + 0.18, out = [...blob(0, by, 0, bl, 0.18 * (o.fat || 1), 0.2 * (o.fat || 1))];
  for (const x of [bl * 0.65, -bl * 0.65]) for (const z of [0.1, -0.1]) out.push(L([x, by - 0.1, z], [x + 0.02, leg * 0.5, z * 1.1], [x, 0, z]));
  const hx = bl + 0.08, hy = by + neck + 0.1;
  out.push(L([bl * 0.8, by + 0.05, 0], [hx, hy - hs * 0.5, 0]));
  out.push(...blob(hx + 0.06, hy, 0, hs * 1.15, hs, hs * 0.9));
  if (o.ears !== false) { out.push(closed([[hx, hy + hs * 0.7, 0.07], [hx + 0.03, hy + hs * 1.5, 0.09], [hx + 0.09, hy + hs * 0.8, 0.07]])); out.push(closed([[hx, hy + hs * 0.7, -0.07], [hx + 0.03, hy + hs * 1.5, -0.09], [hx + 0.09, hy + hs * 0.8, -0.07]])); }
  if (o.trunk) out.push([[hx + hs, hy, 0], [hx + hs + 0.12, hy - 0.15, 0], [hx + hs + 0.1, hy - 0.4, 0], [hx + hs + 0.18, hy - 0.5, 0]]);
  out.push([[-bl, by + 0.05, 0], [-bl - 0.15, by + 0.2 * (o.tail || 1), 0], [-bl - 0.22, by + 0.1 * (o.tail || 1), 0]]);
  return out;
};
M.snowman = () => [...blob(0, 0.3, 0, 0.3), ...blob(0, 0.78, 0, 0.21), ...blob(0, 1.12, 0, 0.15), ring(0, 1.25, 0, 0.17, 'y', 16), ...lathe([[0.1, 1.25], [0.1, 1.45]], 0, 0, 4),
  L([0.18, 0.82, 0], [0.45, 1.0, 0], [0.52, 1.08, 0]), L([-0.18, 0.82, 0], [-0.45, 1.0, 0], [-0.5, 1.1, 0]), L([0, 1.12, 0.14], [0.02, 1.1, 0.3])];

M.star = () => extrude(Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.22 : 0.5, a = -Math.PI / 2 + (i / 10) * TAU; return [Math.cos(a) * r, 0.5 - Math.sin(a) * r]; }), 0.18);
M.sun = () => { const out = blob(0, 0.5, 0, 0.3); for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; out.push(L([Math.cos(a) * 0.4, 0.5 + Math.sin(a) * 0.4, 0], [Math.cos(a) * 0.6, 0.5 + Math.sin(a) * 0.6, 0])); } return out; };
M.moon = () => extrude([...arc(0, 0.5, 0, 0.5, -Math.PI / 2, Math.PI / 2, 16).map(([x, y]) => [x, y]), ...arc(0.18, 0.5, 0, 0.4, Math.PI / 2, -Math.PI / 2, 16).map(([x, y]) => [x - 0.05, y])], 0.18, 4);
M.cloud = () => [...blob(0, 0.45, 0, 0.35, 0.28, 0.3), ...blob(0.38, 0.38, 0.05, 0.25, 0.2, 0.22), ...blob(-0.4, 0.38, -0.05, 0.26, 0.21, 0.24)].filter((_, i) => i % 5 < 3);
M.mountain = () => [...cone(-0.3, 0, 0, 0.6, 1.0, 5), ...cone(0.5, 0, 0.1, 0.45, 0.7, 5), closed(Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * TAU, r = 0.13 + (i % 2) * 0.04; return [-0.3 + Math.cos(a) * r, 0.78, Math.sin(a) * r]; }))];
M.rainbow = () => [0.5, 0.62, 0.74].map((r) => arc(0, 0, 0, r, 0, Math.PI, 20));
M.snowflake = () => { const out = []; for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU, c = Math.cos(a), s = Math.sin(a); out.push(L([0, 0.5, 0], [c * 0.5, 0.5 + s * 0.5, 0])); for (const k of [0.25, 0.38]) for (const b of [0.5, -0.5]) out.push(L([c * k, 0.5 + s * k, 0], [c * k + Math.cos(a + b) * 0.12, 0.5 + s * k + Math.sin(a + b) * 0.12, 0])); } return out; };
M.lightning = () => extrude([[0.1, 1], [-0.25, 0.45], [0, 0.45], [-0.15, 0], [0.3, 0.6], [0.05, 0.6], [0.25, 1]], 0.12);
M.tornado = () => [Array.from({ length: 60 }, (_, i) => { const t = i / 59, a = t * 7 * TAU; return [Math.cos(a) * (0.05 + t * 0.4), t * 1.2, Math.sin(a) * (0.05 + t * 0.4)]; })];

M.cup = (o = {}) => { const out = lathe(o.p || [[0.22, 0], [0.24, 0.1], [0.27, 0.45], [0.28, 0.5]], 0, 0, 6); if (o.handle !== false) out.push([[0.26, 0.4, 0], [0.42, 0.4, 0], [0.44, 0.25, 0], [0.4, 0.12, 0], [0.24, 0.12, 0]]); return out; };
M.wine_glass = () => [...lathe([[0.18, 0], [0.03, 0.03], [0.03, 0.45], [0.2, 0.6], [0.24, 0.8], [0.22, 0.95]], 0, 0, 5)];
M.vase = () => lathe([[0.18, 0], [0.3, 0.25], [0.28, 0.5], [0.13, 0.75], [0.16, 0.95]], 0, 0, 6);
M.wine_bottle = () => lathe([[0.2, 0], [0.2, 0.6], [0.08, 0.8], [0.07, 1.1]], 0, 0, 5);
M.teapot = () => [...lathe([[0.2, 0], [0.38, 0.2], [0.36, 0.4], [0.2, 0.55], [0.04, 0.62]], 0, 0, 6), [[0.33, 0.25, 0], [0.55, 0.38, 0], [0.62, 0.55, 0]], [[-0.34, 0.45, 0], [-0.5, 0.42, 0], [-0.5, 0.2, 0], [-0.34, 0.15, 0]]];
M.bucket = () => [...lathe([[0.24, 0], [0.32, 0.5]], 0, 0, 6), arc(0, 0.5, 0, 0.32, 0, Math.PI, 12)];
M.donut = () => { const out = []; for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; out.push(closed(Array.from({ length: 12 }, (_, k) => { const b = (k / 12) * TAU, R = 0.36 + Math.cos(b) * 0.14; return [Math.cos(a) * R, 0.5 + Math.sin(a) * R, Math.sin(b) * 0.14]; }))); } out.push(ring(0, 0.5, 0, 0.5, 'z', 30), ring(0, 0.5, 0, 0.22, 'z', 20)); return out; };
M.umbrella = () => { const out = [ring(0, 0.85, 0, 0.6, 'y', 24), L([0, 1.15, 0], [0, 0.1, 0]), arc(0.07, 0.1, 0, 0.07, 0, -Math.PI, 8)]; for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; out.push(Array.from({ length: 7 }, (_, k) => { const t = k / 6; return [Math.cos(a) * 0.6 * t, 1.15 - t * t * 0.3, Math.sin(a) * 0.6 * t]; })); } return out; };
M.apple = () => [...lathe([[0.04, 0.05], [0.3, 0.15], [0.38, 0.4], [0.3, 0.65], [0.05, 0.62]], 0, 0, 7), L([0, 0.6, 0], [0.04, 0.8, 0]), closed([[0.04, 0.72, 0], [0.2, 0.82, 0.05], [0.15, 0.7, 0]])];
M.pear = () => [...lathe([[0.04, 0.02], [0.3, 0.15], [0.3, 0.35], [0.16, 0.6], [0.1, 0.8], [0.03, 0.85]], 0, 0, 7), L([0, 0.84, 0], [0.04, 1, 0])];
M.ice_cream = () => [...cone(0, 0.7, 0, 0.22, -0.7, 8), ...blob(0, 0.85, 0, 0.26, 0.22, 0.26)];
M.hat = () => [ring(0, 0.05, 0, 0.6, 'y', 26), ring(0, 0.05, 0, 0.3, 'y', 18), ...lathe([[0.3, 0.05], [0.29, 0.55], [0.28, 0.6]], 0, 0, 6), ring(0, 0.6, 0, 0.27, 'y', 18)];
M.crown = () => [ring(0, 0, 0, 0.4, 'y', 24), closed(Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * TAU; return [Math.cos(a) * 0.4, i % 2 ? 0.3 : 0.6, Math.sin(a) * 0.4]; }))];
M.light_bulb = () => lathe([[0.1, 0], [0.12, 0.2], [0.14, 0.32], [0.3, 0.55], [0.33, 0.75], [0.25, 0.95], [0.02, 1.02]], 0, 0, 6);
M.candle = () => [...lathe([[0.14, 0], [0.14, 0.7]], 0, 0, 5), L([0, 0.7, 0], [0, 0.78, 0]), closed([[0, 0.78, 0], [0.07, 0.9, 0], [0, 1.08, 0], [-0.07, 0.9, 0]])];
M.cake = () => [...lathe([[0.5, 0], [0.5, 0.35]], 0, 0, 8), ...lathe([[0.3, 0.35], [0.3, 0.6]], 0, 0, 6), L([0, 0.6, 0], [0, 0.85, 0]), L([0.15, 0.6, 0], [0.15, 0.8, 0]), L([-0.15, 0.6, 0], [-0.15, 0.8, 0])];
M.guitar = () => [...extrude([...arc(0, 0.3, 0, 0.3, Math.PI * 0.4, Math.PI * 2.6, 18).map(([x, y]) => [x, y]), ...arc(0, 0.75, 0, 0.22, -Math.PI * 0.6, Math.PI * 1.6, 14).map(([x, y]) => [x, y])], 0.16, 3), ring(0, 0.48, 0.08, 0.08, 'z', 12), L([0, 0.95, 0.08], [0, 1.7, 0.08]), ...box(0, 1.78, 0.08, 0.14, 0.18, 0.06)];
M.smiley_face = () => [...blob(0, 0.5, 0, 0.5), ring(-0.16, 0.62, 0.45, 0.05, 'z', 10), ring(0.16, 0.62, 0.45, 0.05, 'z', 10), arc(0, 0.5, 0.46, 0.25, -Math.PI * 0.85, -Math.PI * 0.15, 12)];

// the geometry words: their 3D cousins
M.circle = () => blob(0, 0.5, 0, 0.5);
M.square = () => box(0, 0.5, 0, 1, 1, 1);
M.triangle = () => [...cone(0, 0, 0, 0.55, 1, 3)];
M.hexagon = () => extrude(polygon(6, 0.5), 0.4);
M.octagon = () => extrude(polygon(8, 0.5), 0.4);
M.diamond = () => [...cone(0, 0.35, 0, 0.45, 0.35, 6), ...cone(0, 0.35, 0, 0.45, -0.35, 6)];
M.line = () => [L([-1, 0.5, 0], [1, 0.5, 0])];

// many labels share a recipe
const ALIAS = {
  police_car: 'car', ambulance: 'car', van: () => M.car({ l: 1.8, h: 0.55, cab: 0 }), pickup_truck: 'truck', firetruck: 'truck', school_bus: 'bus', tractor: 'truck', bulldozer: 'truck',
  motorbike: 'bicycle', speedboat: 'sailboat', canoe: 'sailboat', cruise_ship: 'sailboat',
  shark: 'fish', dolphin: () => M.fish({ l: 0.9, h: 0.3 }), duck: 'bird', parrot: 'bird', owl: 'bird', swan: 'bird', flamingo: 'bird', penguin: 'bird', mosquito: 'bee',
  cat: () => M.animal({ body: 0.38, leg: 0.22, head: 0.15, tail: 2 }), dog: () => M.animal({ body: 0.45, leg: 0.3 }), horse: () => M.animal({ body: 0.55, leg: 0.5, neck: 0.3, ears: true }),
  cow: () => M.animal({ body: 0.6, leg: 0.4, fat: 1.3 }), pig: () => M.animal({ body: 0.45, leg: 0.18, fat: 1.4 }), sheep: () => M.animal({ body: 0.45, leg: 0.25, fat: 1.5 }),
  lion: () => M.animal({ body: 0.5, leg: 0.35, head: 0.22 }), tiger: () => M.animal({ body: 0.55, leg: 0.32 }), bear: () => M.animal({ body: 0.55, leg: 0.3, fat: 1.4, head: 0.2 }),
  elephant: () => M.animal({ body: 0.6, leg: 0.45, fat: 1.6, head: 0.22, trunk: true }), giraffe: () => M.animal({ body: 0.45, leg: 0.6, neck: 0.8 }), zebra: () => M.animal({ body: 0.5, leg: 0.45, neck: 0.25 }),
  camel: () => M.animal({ body: 0.55, leg: 0.5, neck: 0.35, fat: 1.2 }), rhinoceros: () => M.animal({ body: 0.6, leg: 0.3, fat: 1.5 }), monkey: () => M.animal({ body: 0.3, leg: 0.3, tail: 3 }),
  panda: () => M.animal({ body: 0.5, leg: 0.25, fat: 1.5, head: 0.22 }), mouse: () => M.animal({ body: 0.3, leg: 0.1, tail: 3 }), rabbit: () => M.animal({ body: 0.3, leg: 0.15, head: 0.14 }),
  squirrel: () => M.animal({ body: 0.3, leg: 0.15, tail: 4 }), raccoon: () => M.animal({ body: 0.4, leg: 0.2, tail: 2 }), kangaroo: () => M.animal({ body: 0.4, leg: 0.35, tail: 2.5 }), hedgehog: () => M.animal({ body: 0.35, leg: 0.08, fat: 1.4, ears: false }),
  teddy_bear: 'bear', 'teddy-bear': () => M.animal({ body: 0.45, leg: 0.25, fat: 1.4, head: 0.22 }),
  coffee_cup: 'cup', mug: 'cup', bowl: () => M.cup({ handle: false, p: [[0.2, 0], [0.35, 0.12], [0.45, 0.3]] }), birthday_cake: 'cake',
  blueberry: 'apple', strawberry: 'pear', watermelon: 'circle', basketball: 'circle', soccer_ball: 'circle', baseball: 'circle',
  lantern: 'light_bulb', floor_lamp: 'lighthouse', streetlight: 'lighthouse', bush: 'tree', grass: 'house_plant', broccoli: 'tree', garden: 'flower',
  castle: 'church', hospital: 'house', skyscraper: () => M.house({ w: 0.6, h: 2, roof: 0.1, chimney: false }), jail: 'house',
  hurricane: 'tornado', ocean: 'rainbow', river: 'rainbow', pool: 'donut', wheel: 'donut', clock: 'circle', compass: 'circle',
  sword: 'line', stitches: 'line', zigzag: 'lightning', squiggle: null,
};

// Look up the recipe for a label. Returns polylines, or null if we don't know it.
export function modelLines(label) {
  let fn = M[label];
  if (!fn && label in ALIAS) { const a = ALIAS[label]; fn = typeof a === 'function' ? a : a && M[a]; }
  return fn ? fn() : null;
}
export const knownModels = () => [...Object.keys(M), ...Object.keys(ALIAS).filter((k) => ALIAS[k])];
