// ─────────────────────────────────────────────────────────────────────────────
// recognize.js — "what did I just draw?"
//
// We use DoodleNet: a small neural network trained on Google's "Quick, Draw!"
// dataset (millions of 20-second doodles in 345 categories). It runs 100%
// locally in the browser through TensorFlow.js. No internet, no API key.
//
// How it works, in three steps:
//   1. take the strokes you drew (lists of x,y points)
//   2. paint them, white on black, into a tiny 28×28 pixel picture
//      (that is the format the network was trained on)
//   3. hand the picture to the network; it answers with 345 probabilities,
//      one per category. The biggest one is its best guess.
// ─────────────────────────────────────────────────────────────────────────────

// `tf` is a global variable created by lib/tf.min.js (loaded in index.html).
const tf = window.tf;

let model = null;       // the neural network, once loaded
let labels = [];        // the 345 category names, in the same order as outputs

// A small off-screen canvas we paint the 28×28 picture into.
const SIZE = 28;
const pad = document.createElement('canvas');
pad.width = pad.height = SIZE;
const g = pad.getContext('2d', { willReadFrequently: true });

// Load the network (≈2 MB) and the label list. `async` means this function
// can wait for files to download without freezing the page.
let loading = null;
export function loadRecognizer() {
  // only download once, however many times this is called
  return (loading ??= load());
}
async function load() {
  const [m, txt] = await Promise.all([
    tf.loadLayersModel('models/doodlenet/model.json'),
    fetch('models/doodlenet/class_names.txt').then((r) => r.text()),
  ]);
  model = m;
  labels = txt.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  // Run it once on an empty picture so the first real guess is fast.
  tf.tidy(() => model.predict(tf.zeros([1, SIZE, SIZE, 1])));
  return labels.length;
}

export const recognizerReady = () => !!model;
export const allLabels = () => labels;   // every name it knows (voice commands use it)

// The categories that have a behaviour in creatures.js. When one of these is
// close to the top guess we prefer it, because it makes the scene more alive.
let favourites = new Set();
export function setFavourites(list) { favourites = new Set(list); }

function prepare(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const st of strokes) for (const p of st) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const k = 256 / Math.max(1, x1 - x0, y1 - y0);
  const len = (st) => st.reduce((L, p, i) => L + (i ? Math.hypot(p.x - st[i - 1].x, p.y - st[i - 1].y) : 0), 0);
  return strokes
    .map((st) => st.map((p) => ({ x: (p.x - x0) * k, y: (p.y - y0) * k })))
    .filter((st) => st.length > 1 && len(st) > 6)
    .map((st) => {
      // c. even spacing
      const out = [st[0]];
      let carry = 0;
      for (let i = 1; i < st.length; i++) {
        const a = st[i - 1], b = st[i], d = Math.hypot(b.x - a.x, b.y - a.y);
        let t = 4 - carry;
        while (t <= d) { out.push({ x: a.x + (b.x - a.x) * (t / d), y: a.y + (b.y - a.y) * (t / d) }); t += 4; }
        carry = d - (t - 4);
      }
      out.push(st[st.length - 1]);
      // d. smooth (the two ends stay where they are)
      return out.map((p, i) => {
        if (i === 0 || i === out.length - 1) return p;
        let x = 0, y = 0, n = 0;
        for (let j = Math.max(0, i - 2); j <= Math.min(out.length - 1, i + 2); j++) { x += out[j].x; y += out[j].y; n++; }
        return { x: x / n, y: y / n };
      });
    });
}

// strokes: array of strokes; each stroke is an array of {x, y} screen points.
// Returns the top guesses: [{ label, p }, …] sorted best first.
export function classify(strokes) {
  if (!model) return [];
  // Clean the lines the way Quick, Draw! drawings were cleaned:
  //   a. scale the drawing so its longest side is 256 units (any size works the same)
  //   b. drop tiny specks (a pinch that flickered on and off for a moment)
  //   c. re-space each stroke evenly: one point every 4 units. A fast mouse or a
  //      lost hand frame leaves big gaps; slow drawing leaves piles of points.
  //   d. smooth away hand tremble (average each point with its neighbours).
  strokes = prepare(strokes);
  if (!strokes.length) return [];
  // ── 1. find the bounding box of all the points ──
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (const p of s) {
    if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
  }
  const w = x1 - x0, h = y1 - y0;
  const box = Math.max(w, h, 1);
  // scale so the longest side fills the picture, leaving a 2 px margin
  const k = (SIZE - 4) / box;
  const ox = (SIZE - w * k) / 2, oy = (SIZE - h * k) / 2;

  // ── 2. paint white lines on black ──
  g.fillStyle = '#000';
  g.fillRect(0, 0, SIZE, SIZE);
  g.strokeStyle = '#fff';
  g.lineWidth = 1.5;     // tested on real Quick, Draw! doodles: 1.5 px scores best
  g.lineCap = g.lineJoin = 'round';
  for (const s of strokes) {
    g.beginPath();
    s.forEach((p, i) => {
      const X = ox + (p.x - x0) * k, Y = oy + (p.y - y0) * k;
      i ? g.lineTo(X, Y) : g.moveTo(X, Y);
    });
    g.stroke();
  }

  // ── 3. ask the network ──
  const probs = tf.tidy(() => {
    const img = tf.browser.fromPixels(pad, 1).toFloat().div(255); // 0..1
    return model.predict(img.expandDims(0)).dataSync();          // 345 numbers
  });

  // sort categories by probability, keep the top 5
  const ranked = Array.from(probs, (p, i) => ({ label: labels[i], p }))
    .sort((a, b) => b.p - a.p)
    .slice(0, 5);

  // Prefer a "favourite" if it is at least 15% as likely as the winner (and not tiny).
  const fav = ranked.find((r) => favourites.has(r.label));
  if (fav && fav !== ranked[0] && fav.p >= ranked[0].p * 0.15 && fav.p > 0.06) {
    ranked.splice(ranked.indexOf(fav), 1);
    ranked.unshift(fav);
  }
  return ranked;
}

// For the "what the AI sees" panel: the tiny picture the network looked at.
export const recognizerCanvas = pad;
