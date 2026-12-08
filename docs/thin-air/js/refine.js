// ─────────────────────────────────────────────────────────────────────────────
// refine.js — "make my frog look more like a frog".
//
// After the AI names your doodle, we look in Google's Quick, Draw! dataset
// (millions of doodles people drew in 20 seconds each; we ship 12 clean ones
// for each of the 345 things, in models/quickdraw.json). We pick the one that
// is most like YOUR drawing (same kind of shape, same lean), and your lines
// flow into it: same place, same size, same colour. No training, no internet,
// just "find the closest good example and morph towards it".
//
// Dataset: Quick, Draw! by Google Creative Lab, CC BY 4.0
//   https://github.com/googlecreativelab/quickdraw-dataset
// ─────────────────────────────────────────────────────────────────────────────

let bank = null;          // label → [drawing], drawing = [[x0,y0,x1,y1,…] per stroke], 0…255
export async function loadRefiner() {
  try { bank = await (await fetch('models/quickdraw.json')).json(); } catch { bank = null; }
  return !!bank;
}
export const refinerReady = () => !!bank;

// a drawing → strokes of {x, y}, centred on its middle, radius 1 (like creatures' "local")
function normalise(strokes) {
  let n = 0, cx = 0, cy = 0;
  for (const s of strokes) for (const p of s) { cx += p.x; cy += p.y; n++; }
  cx /= n; cy /= n;
  let R = 1e-6;
  for (const s of strokes) for (const p of s) R = Math.max(R, Math.hypot(p.x - cx, p.y - cy));
  return strokes.map((s) => s.map((p) => ({ x: (p.x - cx) / R, y: (p.y - cy) / R, z: 0 })));
}
const unpack = (d) => d.map((s) => { const out = []; for (let i = 0; i < s.length; i += 2) out.push({ x: s[i], y: s[i + 1] }); return out; });

// a small picture (24×24) of the lines, made a little thick, to compare shapes
const N = 24;
function raster(local) {
  const g = new Uint8Array(N * N);
  const put = (x, y) => {
    const i = Math.round((x + 1) / 2 * (N - 1)), j = Math.round((y + 1) / 2 * (N - 1));
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const u = i + a, v = j + b;
      if (u >= 0 && v >= 0 && u < N && v < N) g[v * N + u] = 1;
    }
  };
  for (const s of local) for (let k = 0; k < s.length; k++) {
    const p = s[k], q = s[k + 1] || p, steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) * N));
    for (let t = 0; t <= steps; t++) put(p.x + (q.x - p.x) * (t / steps), p.y + (q.y - p.y) * (t / steps));
  }
  return g;
}
// how alike two pictures are: overlap / total (1 = the same)
function alike(a, b) {
  let both = 0, any = 0;
  for (let i = 0; i < a.length; i++) { both += a[i] & b[i]; any += a[i] | b[i]; }
  return any ? both / any : 0;
}

// The clean drawing closest to yours. local = your strokes (centred, radius 1).
// Returns new local strokes, or null if we have nothing for this label.
export function refineLocal(local, label) {
  const list = bank && bank[label];
  if (!list || !list.length) return null;
  const mine = raster(local);
  let best = null, bestScore = -1;
  for (const d of list) {
    const cand = normalise(unpack(d));
    for (const flip of [1, -1]) {           // a frog facing left is still a frog
      const c = flip > 0 ? cand : cand.map((s) => s.map((p) => ({ ...p, x: -p.x })));
      const sc = alike(mine, raster(c));
      if (sc > bestScore) { bestScore = sc; best = c; }
    }
  }
  return best;
}

// ── the morph: your lines flow into the clean drawing ───────────────────────
// We walk along all your lines as one long path, and along the clean drawing.
// A point that is 30% of the way through the clean drawing starts at the spot
// 30% of the way along your path. Then every point glides to where it belongs.
function pathOf(local) {
  const pts = local.flat();
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return { pts, acc, len: acc[acc.length - 1] || 1 };
}
function along(path, f) {
  const d = f * path.len, { pts, acc } = path;
  let i = 1;
  while (i < acc.length - 1 && acc[i] < d) i++;
  const a = pts[i - 1] || pts[0], b = pts[i] || a, seg = acc[i] - acc[i - 1] || 1, t = Math.min(1, Math.max(0, (d - acc[i - 1]) / seg));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: (a.z || 0) + ((b.z || 0) - (a.z || 0)) * t };
}
// target points, each with the spot on your path where it starts
export function morphPlan(fromLocal, toLocal) {
  const from = pathOf(fromLocal), to = pathOf(toLocal);
  let k = 0;
  return toLocal.map((s) => s.map((p) => {
    const f = to.acc[k++] / to.len;
    return { a: along(from, f), b: p };
  }));
}
// where the points are at time t (0 → your lines, 1 → the clean drawing)
export function morphAt(plan, t) {
  const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;     // ease in and out
  return plan.map((s) => s.map(({ a, b }) => ({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: a.z + (b.z - a.z) * e })));
}
