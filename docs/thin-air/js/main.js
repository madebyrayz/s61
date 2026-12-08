// ─────────────────────────────────────────────────────────────────────────────
// main.js — the conductor. Starts the camera, then runs one loop, ~60× a second:
//
//   1. SEE      ask vision.js for hands (with gestures) and people
//   2. PEN      turn hands into pen actions, for every person at once:
//               Pinch mode (default, the accurate one):
//                 🤏 pinch (thumb touches index)  → pen down, draw
//                 open the fingers                → pen up
//                 stop drawing for ~2 s           → your drawing comes alive
//                 ✌️ two fingers (held a moment)  → erase
//               Gesture mode (G key, the older way):
//                 ✊ fist pen on/off · ☝️ point draws · ✌️ two fingers erase
//   3. LIVE     let every creature think and move (creatures.js + effects.js)
//   3D WORLD    (default, "crayon" mode, see world3d.js) lines are 3D tubes,
//               finished drawings become 3D objects; pinch with both hands for
//               a ribbon; hold one hand open for a colour palette on its
//               fingertips; pinch a finished object to grab it. Key 3 switches
//               back to the flat 2D line mode with its creatures and effects.
//   4. PAINT    clear the canvas and draw ink, creatures and the overlay
// ─────────────────────────────────────────────────────────────────────────────

import { sense, loadVision, updateVision } from './vision.js';
import { loadRecognizer, classify, setFavourites } from './recognize.js';
import { view, project, unproject, drawLine, style, tickBoil, inkColour } from './ink.js';
import { creatures, spawn, setLabel, updateCreatures, drawCreatures, removeLast, clearAll, remove, creatureAt, tickDying, eraseCreatures, FAVOURITES } from './creatures.js';
import { drawSight, updatePanel } from './sight.js';
import { initWorld, resizeWorld, syncLive, makeObject, updateWorld, objects, objectAt, removeObject, clearWorld, nudge, startle, CRAYONS } from './world3d.js';

const $ = (id) => document.getElementById(id);
const video = $('cam'), canvas = $('ink'), g = canvas.getContext('2d');

// ── canvas size ──────────────────────────────────────────────────────────────
// Retina screens have 2 pixels per CSS pixel; we cap at 1.5 to keep cool.
let W = 0, H = 0, dpr = 1;
function resize() {
  dpr = Math.min(1.5, devicePixelRatio || 1);
  W = innerWidth; H = innerHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  view.W = W; view.H = H; view.f = Math.max(W, H) * 1.1;
  resizeWorld();
}
addEventListener('resize', resize);
resize();
initWorld($('world'));
resizeWorld();

// ── app state ────────────────────────────────────────────────────────────────
const ui = { sight: false, paused: false, parallax: false, erase: false, crayon: true };
document.body.classList.add('crayon');
let lastGuess = null;    // newest top-5 guesses (for the overlay)
let selected = null;     // drawing picked with the mouse (Delete removes it)
const chips = [];        // name labels that fade in after a drawing comes alive
const ERASER = 30;       // eraser radius in px

// ── pen mode ─────────────────────────────────────────────────────────────────
// Telling a fist from a pointing finger is the shakiest thing for hand
// tracking. A PINCH is the steadiest: two fingertips touching is easy to
// measure (see vision.js). So by default you draw by pinching, like holding
// an invisible pen. Every hand of every person draws on its own.
let penMode = 'pinch';      // 'pinch' or 'gesture' (G switches)
const ALIVE_AFTER = 2.2;    // seconds without drawing before it comes alive
const brush = {};           // per hand: the smoothed pen tip ("lazy brush")

// Each PERSON has their own pen and their own unfinished drawing.
// Person 0 = "no body tracked" (e.g. only a hand in view) and the mouse.
const pens = {};
function penOf(personId) {
  return (pens[personId] ??= { on: false, strokes: [], live: {}, ci: 0, lastDraw: 0, ribbons: [], ribbon: null, col: null, chosen: null });
}
// crayon colour of a pen: the one picked from a hand palette, else one per person
const colOf = (pen) => pen.chosen || CRAYONS[pen.ci % 5];
// colour slot of a person (0 white, 1 coral, 2 sky …)
const slotOf = (personId) => sense.people.find((p) => p.id === personId)?.slot ?? 0;

// ── drawing primitives ───────────────────────────────────────────────────────
function strokeStart(pen, key, x, y, z) {
  const s = [];
  s.ci = pen.ci;
  s.col = colOf(pen);
  pen.live[key] = s;
  strokeAdd(pen, key, x, y, z);
}
function strokeAdd(pen, key, x, y, z) {
  const s = pen.live[key];
  if (!s) return;
  const last = s[s.length - 1];
  const q = last && project(last);
  if (!last || Math.hypot(q.x - x, q.y - y) > 2.5) s.push(unproject(x, y, z));
  pen.lastDraw = performance.now();
}
function strokeEnd(pen, key) {
  const s = pen.live[key];
  if (!s) return;
  if (s.length >= 2) pen.strokes.push(s);
  delete pen.live[key];
}

// Finish: name the drawing and turn it into a creature (2D) or object (3D).
function finish(pen) {
  for (const k in pen.live) strokeEnd(pen, k);
  if (pen.ribbon) { if (pen.ribbon.length > 1) pen.ribbons.push(pen.ribbon); pen.ribbon = null; }
  if (!pen.strokes.length && !pen.ribbons.length) return;
  const flat = pen.strokes.map((s) => s.map(project));    // what you see
  const guesses = flat.length ? classify(flat) : [];
  lastGuess = guesses;
  const top = guesses.length ? guesses : [{ label: pen.strokes.length ? 'doodle' : 'ribbon', p: 0 }];
  if (ui.crayon) {
    const o = makeObject(pen.strokes, pen.ribbons, colOf(pen), top[0].label);
    if (o) chips.push({ o, t: performance.now() });
  } else {
    if (pen.strokes.length) chips.push({ c: spawn(pen.strokes, top, pen.ci), t: performance.now() });
  }
  pen.strokes = [];
  pen.ribbons = [];
}

// Erase: rub out unfinished lines (anyone's) and living drawings.
function eraseAt(x, y, r = ERASER) {
  for (const pen of Object.values(pens)) {
    const out = [];
    for (const s of pen.strokes) {
      let run = [];
      run.ci = s.ci;
      for (const p of s) {
        const q = project(p);
        if (Math.hypot(q.x - x, q.y - y) < r) { if (run.length > 1) out.push(run); run = []; run.ci = s.ci; }
        else run.push(p);
      }
      if (run.length > 1) out.push(run);
    }
    pen.strokes = out;
  }
  eraseCreatures(x, y, r);
  if (ui.crayon) { const o = objectAt(x, y, 0); if (o) removeObject(o); }
}

// ── mouse / trackpad: always "pen on"; ✨ button or Enter finishes ────────────
let mouse = null;
canvas.addEventListener('pointerdown', (e) => {
  mouse = { x: e.clientX, y: e.clientY, moved: 0 };
  // crayon mode: press on a 3D object to drag it around
  if (ui.crayon && !ui.erase) { const o = objectAt(e.clientX, e.clientY); if (o) { mouse.obj = o; o.grabbedBy = 'mouse'; return; } }
  if (ui.erase) eraseAt(e.clientX, e.clientY);
  else { const pen = penOf(0); pen.ci = 0; strokeStart(pen, 'mouse', e.clientX, e.clientY, 0); }
});
canvas.addEventListener('pointermove', (e) => {
  if (!mouse) return;
  mouse.moved += Math.hypot(e.clientX - mouse.x, e.clientY - mouse.y);
  if (mouse.obj) { nudge(mouse.obj, e.clientX - mouse.x, e.clientY - mouse.y); mouse.x = e.clientX; mouse.y = e.clientY; return; }
  mouse.x = e.clientX; mouse.y = e.clientY;
  if (ui.erase) eraseAt(e.clientX, e.clientY);
  else strokeAdd(penOf(0), 'mouse', e.clientX, e.clientY, 0);
});
addEventListener('pointerup', (e) => {
  if (!mouse) return;
  if (mouse.obj) { mouse.obj.grabbedBy = null; mouse = null; return; }
  const pen = penOf(0);
  if (mouse.moved < 4 && !ui.erase) {
    // a click: select a drawing; click it again → the AI's next guess
    delete pen.live.mouse;
    const c = creatureAt(e.clientX, e.clientY);
    if (c && c === selected) { setLabel(c, (c.gi + 1) % c.guesses.length); chips.push({ c, t: performance.now() }); }
    select(c);
  } else strokeEnd(pen, 'mouse');
  mouse = null;
});
function select(c) {
  if (selected) selected.selected = false;
  selected = c;
  if (c) c.selected = true;
}

// ── buttons & keys ───────────────────────────────────────────────────────────
const toggle = (key, id, cls) => { ui[key] = !ui[key]; $(id).classList.toggle('active', ui[key]); if (cls) document.body.classList.toggle(cls, ui[key]); };
function toggleSight() { toggle('sight', 'b-sight', 'sight-on'); }
function togglePaper() { style.dark = !style.dark; document.body.classList.toggle('paper', style.dark); $('b-paper').classList.toggle('active', style.dark); }
function togglePause() {
  ui.paused = !ui.paused;
  $('b-play').classList.toggle('paused', ui.paused);
  document.body.classList.toggle('is-paused', ui.paused);
}
function toggleErase() { toggle('erase', 'b-erase', 'erasing'); }
function finishAll() { for (const pen of Object.values(pens)) finish(pen); }
function undo() {
  const pen = Object.values(pens).filter((p) => p.strokes.length).sort((a, b) => b.lastDraw - a.lastDraw)[0];
  if (pen) pen.strokes.pop();
  else if (ui.crayon && objects.length) removeObject(objects[objects.length - 1]);
  else removeLast();
}
function clear() { for (const k in pens) delete pens[k]; clearAll(); clearWorld(); selected = null; }
function toggleCrayon() {
  finishAll();
  ui.crayon = !ui.crayon;
  document.body.classList.toggle('crayon', ui.crayon);
  showPill(ui.crayon ? '🖍  3D crayon mode' : '✎  2D line mode', 0);
}
$('b-sight').onclick = toggleSight;
$('b-paper').onclick = togglePaper;
$('b-play').onclick = togglePause;
$('b-erase').onclick = toggleErase;
$('b-finish').onclick = finishAll;
$('b-undo').onclick = undo;
$('b-clear').onclick = clear;
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); togglePause(); }
  if (k === 'g') setMode(penMode === 'pinch' ? 'gesture' : 'pinch');
  if (k === '3') toggleCrayon();
  if (k === 'enter') finishAll();
  if (k === 'v') toggleSight();
  if (k === 'p') togglePaper();
  if (k === 'e') toggleErase();
  if (k === 'd') ui.parallax = !ui.parallax;
  if (k === 'z') undo();
  if (k === 'c') clear();
  if (k === 'delete' || k === 'backspace') { if (selected) { remove(selected); selected = null; } }
  if (k === 'escape') select(null);
  if (k === 'h') document.body.classList.toggle('clean');
});

function setMode(m) {
  penMode = m;
  for (const pen of Object.values(pens)) pen.on = false;
  document.body.classList.toggle('gesture-mode', m === 'gesture');
  showPill(m === 'pinch' ? '🤏  Pinch mode · pinch to draw' : '✊  Gesture mode · fist = pen on/off', 0);
}

// ── start ────────────────────────────────────────────────────────────────────
$('go').onclick = async () => {
  const goBtn = $('go'), status = $('status');
  goBtn.disabled = true;
  try {
    status.textContent = 'asking for the camera…';
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 960 }, height: { ideal: 540 }, facingMode: 'user' }, audio: false,
    });
    await video.play();
    await Promise.all([loadVision(video, (s) => (status.textContent = s + '…')), loadRecognizer()]);
  } catch (err) {
    console.error(err);
    status.textContent = 'Camera or models unavailable (' + (err.message || err.name) + '). You can still draw with the mouse.';
    setTimeout(() => $('start').classList.add('gone'), 2600);
    showUI();
    return;
  }
  $('start').classList.add('gone');
  showUI();
};
function showUI() { document.body.classList.add('running'); }
setFavourites(FAVOURITES);
loadRecognizer().catch((e) => console.warn('recognizer', e));

// ── the loop ─────────────────────────────────────────────────────────────────
let last = performance.now();
const handState = {};    // per hand: has its current gesture already fired?
const ripples = [];      // expanding rings: feedback when a gesture fires

// The pill at the top: a short message whenever the pen changes state.
let pillTimer = 0;
function showPill(text, ci, col) {
  const el = $('pill');
  el.textContent = text;
  el.style.setProperty('--ink', col || inkColour(ci));
  el.classList.add('on');
  clearTimeout(pillTimer);
  pillTimer = setTimeout(() => el.classList.remove('on'), 1800);
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  // 1. SEE
  updateVision(now);
  const hands = sense.hands;

  // depth parallax (D key): the virtual eye follows the first face
  const A = ui.parallax && sense.people[0]?.anchors;
  const tx = A ? (A.eyes.x - W / 2) * 0.6 : 0, ty = A ? (A.eyes.y - H * 0.4) * 0.4 : 0;
  view.camX += (tx - view.camX) * Math.min(1, dt * 3);
  view.camY += (ty - view.camY) * Math.min(1, dt * 3);

  // 2. PEN
  if (penMode === 'pinch') pinchPen(hands, now);
  else gesturePen(hands, now);
  // a hand that left the picture ends its line
  for (const pen of Object.values(pens)) for (const k in pen.live) if (k !== 'mouse' && !hands.some((h) => String(h.id) === k)) strokeEnd(pen, k);

  // 3. LIVE
  tickDying(dt);
  if (!ui.paused) {
    updateCreatures(dt, { W, H, people: sense.people, hands });
    tickBoil(now);
  }

  // 4. PAINT
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.lineCap = g.lineJoin = 'round';

  drawCreatures(g);

  // 3D crayon world: hand the unfinished lines to three.js, then paint it
  if (ui.crayon) {
    const items = [], ribs = [];
    for (const pen of Object.values(pens)) {
      for (const st of [...pen.strokes, ...Object.values(pen.live)]) items.push({ s: st, col: st.col || colOf(pen) });
      for (const r of pen.ribbons) ribs.push({ r, col: r.col });
      if (pen.ribbon) ribs.push({ r: pen.ribbon, col: pen.ribbon.col });
    }
    syncLive(items, ribs);
  }
  updateWorld(dt, ui.paused);

  // unfinished drawings: breathing gently until the pen goes off
  const pendingBoxes = [];
  for (const pen of Object.values(pens)) {
    const liveStrokes = Object.values(pen.live);
    const all = [...pen.strokes, ...liveStrokes];
    if (!all.length) continue;
    let box = null;
    for (const s of all) {
      const pts = s.map(project);
      if (!ui.crayon) drawLine(g, pts, liveStrokes.includes(s) ? 1 : 0.8 + 0.15 * Math.sin(now / 300), 1, s.ci ?? pen.ci);
      for (const p of pts) {
        box = box || { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
        box.x0 = Math.min(box.x0, p.x); box.x1 = Math.max(box.x1, p.x);
        box.y0 = Math.min(box.y0, p.y); box.y1 = Math.max(box.y1, p.y);
      }
    }
    pendingBoxes.push({ box, pen });
  }

  // gesture ripples
  for (let i = ripples.length - 1; i >= 0; i--) {
    const r = ripples[i], k = (now - r.t) / 600;
    if (k > 1) { ripples.splice(i, 1); continue; }
    g.strokeStyle = r.col || inkColour(r.ci); g.lineWidth = 2 * (1 - k);
    g.globalAlpha = 1 - k;
    g.beginPath(); g.arc(r.x, r.y, 18 + k * (r.big ? 90 : 50), 0, 7); g.stroke();
    if (!r.on) { g.beginPath(); g.moveTo(r.x - 10, r.y - 10); g.lineTo(r.x + 10, r.y + 10); g.stroke(); }
    g.globalAlpha = 1;
  }

  // hand palettes: a crayon dot on each fingertip of an open hand
  for (const pal of palettes) FINGERTIPS.forEach((f, i) => {
    const q = pal.pts[f];
    g.fillStyle = CRAYONS[i]; g.globalAlpha = 0.95;
    g.beginPath(); g.arc(q.x, q.y, 10, 0, 7); g.fill();
    g.globalAlpha = 0.5; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke(); g.globalAlpha = 1;
  });

  // hand cursors in each person's colour
  for (const h of hands) if (h.pen) drawCursor(h);

  // the selected drawing gets a dashed frame
  if (selected && selected.box && creatures.includes(selected)) {
    const b = selected.box;
    g.setLineDash([4, 5]); g.strokeStyle = inkColour(selected.ci); g.lineWidth = 1;
    g.strokeRect(b.x0 - 12, b.y0 - 12, b.x1 - b.x0 + 24, b.y1 - b.y0 + 24);
    g.setLineDash([]);
  }

  drawChips(now);
  if (ui.sight) drawSight(g, { sense, creatures, pendingBoxes });
  updatePanel(now, { sense, lastGuess, show: ui.sight });
}

// ── pinch pen ────────────────────────────────────────────────────────────────
// Every hand draws on its own, into its person's drawing, in their colour.
// Extra moves in 3D crayon mode:
//   • pinch ON a finished object → grab it and move it
//   • both hands of one person pinching → a ribbon between the hands
//   • one hand held open → a colour palette on its fingertips; touch a colour
//     with the other hand's index fingertip to pick it
const hs = {};             // per hand: { was (pinching last frame), grab, ribbon }
let palettes = [];         // open hands showing a palette this frame
const FINGERTIPS = [4, 8, 12, 16, 20];   // thumb, index, middle, ring, pinky

function pinchPen(hands, now) {
  comeAlive(now);

  // 1. palettes: an open hand (not pinching) held still for a moment
  palettes = ui.crayon && hands.length > 1
    ? hands.filter((h) => !h.pinch && h.shape === 'open' && h.gap > 0.7 && h.held > 0.5 && h.pts?.length) : [];
  for (const pal of palettes) {
    for (const h of hands) {
      if (h === pal || !h.pts?.length) continue;
      const tip = h.pts[8];
      FINGERTIPS.forEach((f, i) => {
        if (Math.hypot(pal.pts[f].x - tip.x, pal.pts[f].y - tip.y) < 26) {
          const pen = penOf(h.person);
          if (pen.chosen !== CRAYONS[i]) {
            pen.chosen = CRAYONS[i];
            ripples.push({ x: pal.pts[f].x, y: pal.pts[f].y, t: now, ci: 0, col: CRAYONS[i], on: true, big: false });
            showPill('🖍  new colour', 0, CRAYONS[i]);
          }
        }
      });
    }
  }

  // 2. two hands of the same person pinching → ribbon
  const byPerson = {};
  for (const h of hands) if (h.pinch && !hs[h.id]?.grab) (byPerson[h.person] ??= []).push(h);

  for (const h of hands) {
    const pen = (h.pen = penOf(h.person));
    pen.ci = slotOf(h.person);
    pen.on = h.pinch;
    const st = (hs[h.id] ??= { was: false, grab: null, ribbon: false });

    // "Lazy brush": the pen tip hangs on a short invisible string behind the
    // pinch point. Trembles shorter than the string don't move it at all.
    const R = 6, p = h.pinchPt;
    let b = brush[h.id];
    if (!b || !pen.live[h.id] && !h.pinch) b = brush[h.id] = { x: p.x, y: p.y };
    const dx = p.x - b.x, dy = p.y - b.y, d = Math.hypot(dx, dy);
    const ox = b.x, oy = b.y;
    if (d > R) { b.x += dx * (1 - R / d); b.y += dy * (1 - R / d); }
    h.tip = b;

    const starting = h.pinch && !st.was;
    st.was = h.pinch;
    if (!h.pinch) {
      strokeEnd(pen, h.id);
      if (st.grab) { st.grab.grabbedBy = null; st.grab = null; }
      st.ribbon = false;
      // ✌️ held a moment rubs out (not while pinching)
      if (h.shape === 'peace' && h.held > 0.25) eraseAt(h.cursor.x, h.cursor.y);
      continue;
    }
    // grab: the pinch started on a finished object
    if (starting && ui.crayon) {
      const o = objectAt(b.x, b.y);
      if (o && !o.grabbedBy) { st.grab = o; o.grabbedBy = h.id; }
    }
    if (st.grab) { nudge(st.grab, b.x - ox, b.y - oy); continue; }

    const pair = byPerson[h.person];
    if (ui.crayon && pair && pair.length >= 2) { st.ribbon = true; strokeEnd(pen, h.id); continue; }
    if (st.ribbon) continue;     // after a ribbon: open the hand before drawing again

    if (!pen.live[h.id]) {
      strokeStart(pen, h.id, b.x, b.y, h.z);
      ripples.push({ x: b.x, y: b.y, t: now, ci: pen.ci, col: colOf(pen), on: true, big: false });
    } else strokeAdd(pen, h.id, b.x, b.y, h.z);
  }

  // ribbons: add a rung between the two pinching hands as they move
  for (const pid in pens) {
    const pen = pens[pid], pair = byPerson[pid];
    if (ui.crayon && pair && pair.length >= 2) {
      const [a, c] = [pair[0].tip || pair[0].pinchPt, pair[1].tip || pair[1].pinchPt];
      if (!pen.ribbon) { pen.ribbon = []; pen.ribbon.col = colOf(pen); }
      const last = pen.ribbon[pen.ribbon.length - 1];
      const moved = !last || Math.hypot(last.sa.x - a.x, last.sa.y - a.y) + Math.hypot(last.sb.x - c.x, last.sb.y - c.y) > 22;
      if (moved && Math.hypot(a.x - c.x, a.y - c.y) > 20) {
        pen.ribbon.push({ a: unproject(a.x, a.y, pair[0].z), b: unproject(c.x, c.y, pair[1].z), sa: { ...a }, sb: { ...c } });
        pen.lastDraw = now;
      }
    } else if (pen.ribbon) {
      if (pen.ribbon.length > 1) pen.ribbons.push(pen.ribbon);
      pen.ribbon = null;
    }
  }

  // a fast hand flying past a 3D object startles it (it never pushes it)
  if (ui.crayon) for (const h of hands) {
    const st = hs[h.id], c = h.cursor;
    if (st.last) {
      const v = Math.hypot(c.x - st.last.x, c.y - st.last.y) / Math.max(0.001, (now - st.last.t) / 1000);
      if (v > 1400 && !h.pinch) { const o = objectAt(c.x, c.y, 30); if (o && o.startle < 0.3) startle(o); }
    }
    st.last = { x: c.x, y: c.y, t: now };
  }
  for (const id in brush) if (!hands.some((h) => String(h.id) === id)) delete brush[id];
  for (const id in hs) if (!hands.some((h) => String(h.id) === id)) { if (hs[id].grab) hs[id].grab.grabbedBy = null; delete hs[id]; }
}

// nothing drawn for a moment after letting go → it comes alive
function comeAlive(now) {
  for (const p of Object.values(pens)) {
    // (pen.lastDraw = the last moment this person's pen moved on the paper)
    if ((p.strokes.length || p.ribbons.length) && !p.ribbon && !Object.keys(p.live).length && (now - p.lastDraw) / 1000 > ALIVE_AFTER) {
      const pc = [...p.strokes.flat(), ...p.ribbons.flat().map((r) => r.a)].map(project);
      finish(p);
      if (pc.length) {
        const cx = pc.reduce((a, q) => a + q.x, 0) / pc.length, cy = pc.reduce((a, q) => a + q.y, 0) / pc.length;
        ripples.push({ x: cx, y: cy, t: now, ci: p.ci, on: false, big: true });
      }
      showPill('✨  bringing it to life', p.ci, ui.crayon ? colOf(p) : null);
    }
  }
}

// ── gesture pen (G) — the older, hands-only way ──────────────────────────────
function gesturePen(hands, now) {
  for (const h of hands) {
    const pen = penOf(h.person);
    pen.ci = slotOf(h.person);
    const st = (handState[h.id] ??= { shape: null, fired: false });
    if (st.shape !== h.shape) { st.shape = h.shape; st.fired = false; }

    // ✊ held a moment: pen on — or pen off, which brings the drawing to life
    if (h.shape === 'fist' && !st.fired && h.held > 0.3) {
      st.fired = true;
      strokeEnd(pen, h.id);
      pen.on = !pen.on;
      let text = '✎  Pen on · point ☝️ to draw';
      if (!pen.on) {
        const had = pen.strokes.length > 0;
        finish(pen);
        text = had ? '✨  Pen off · bringing it to life' : 'Pen off';
      }
      ripples.push({ x: h.centre.x, y: h.centre.y, t: now, ci: pen.ci, on: pen.on, big: !pen.on });
      showPill(text, pen.ci);
    }
    // ☝️ with the pen on: draw. Any other shape lifts the pen.
    if (h.shape === 'point' && pen.on) {
      if (!pen.live[h.id]) strokeStart(pen, h.id, h.cursor.x, h.cursor.y, h.z);
      else strokeAdd(pen, h.id, h.cursor.x, h.cursor.y, h.z);
    } else strokeEnd(pen, h.id);
    // ✌️ erase
    if (h.shape === 'peace') eraseAt(h.cursor.x, h.cursor.y);
    h.pen = pen;
  }
}

// Cursor: hollow ring = pen off · dot = pen on · dashed circle = eraser ·
// a ring filling up = a fist being held
function drawCursor(h) {
  const col = ui.crayon ? colOf(h.pen) : inkColour(h.pen.ci);
  g.strokeStyle = g.fillStyle = col;
  g.lineWidth = 1.5;
  let { x, y } = h.cursor;
  if (penMode === 'pinch' && !(h.shape === 'peace' && !h.pinch)) {
    // pinch pen: a ring between thumb and index that shrinks as they come
    // together, and snaps into a solid dot when the pen goes down
    ({ x, y } = h.tip || h.pinchPt);
    if (h.pinch) {
      g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill();
      g.globalAlpha = 0.22; g.beginPath(); g.arc(x, y, 10, 0, 7); g.fill(); g.globalAlpha = 1;
    } else {
      const r = 6 + Math.max(0, Math.min(1, (h.gap - 0.33) / 0.67)) * 16;
      g.globalAlpha = 0.75; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
      g.globalAlpha = 0.5; g.beginPath(); g.arc(x, y, 1.5, 0, 7); g.fill(); g.globalAlpha = 1;
    }
    return;
  }
  if (h.shape === 'peace') {
    ({ x, y } = h.cursor);
    g.setLineDash([3, 4]); g.beginPath(); g.arc(x, y, ERASER, 0, 7); g.stroke(); g.setLineDash([]);
    drawTag('erasing', x, y + ERASER + 16, col);
    return;
  }
  if (h.shape === 'fist') {
    const k = Math.min(1, h.held / 0.3), c = h.centre;
    g.globalAlpha = 0.3; g.beginPath(); g.arc(c.x, c.y, 18, 0, 7); g.stroke(); g.globalAlpha = 1;
    g.beginPath(); g.arc(c.x, c.y, 18, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); g.stroke();
    const label = k < 1 ? (h.pen.on ? 'pen off…' : 'pen on…') : (h.pen.on ? 'pen on' : 'pen off');
    drawTag(label, c.x, c.y + 38, col);
    return;
  }
  if (h.pen.on) {
    // pen on: a solid dot on the fingertip; while pointing (= drawing) it has
    // a soft halo; otherwise a ring says "pen is up, point to draw"
    g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
    if (h.shape === 'point') { g.globalAlpha = 0.25; g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); g.globalAlpha = 1; }
    else { g.globalAlpha = 0.6; g.setLineDash([2, 3]); g.beginPath(); g.arc(x, y, 11, 0, 7); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; drawTag('pen up', x, y + 28, col); }
  } else {
    g.globalAlpha = 0.7; g.beginPath(); g.arc(x, y, 8, 0, 7); g.stroke(); g.globalAlpha = 1;
  }
}

function drawTag(text, x, y, col) {
  g.font = '500 11px Inter, ui-sans-serif, system-ui, sans-serif';
  g.textAlign = 'center';
  const w = g.measureText(text).width + 14;
  g.fillStyle = style.dark ? 'rgba(255,255,255,0.75)' : 'rgba(16,18,22,0.55)';
  g.beginPath(); g.roundRect(x - w / 2, y - 12, w, 18, 9); g.fill();
  g.fillStyle = style.dark ? '#111' : col;
  g.fillText(text, x, y + 1);
}

// name chips that fade after a drawing comes alive (when Sight is off)
function drawChips(now) {
  for (let i = chips.length - 1; i >= 0; i--) {
    const { c, o, t } = chips[i];
    const age = (now - t) / 1000;
    if (o) {   // a 3D object's name, floating above it
      if (age > 2.6 || !objects.includes(o)) { chips.splice(i, 1); continue; }
      if (ui.sight || !o.box) continue;
      g.globalAlpha = Math.min(1, age * 4) * Math.min(1, (2.6 - age) * 2);
      drawTag(o.label.replace(/_/g, ' '), (o.box.x0 + o.box.x1) / 2, o.box.y0 - 16 - age * 6, o.col);
      g.globalAlpha = 1;
      continue;
    }
    if (age > 2.6 || !creatures.includes(c)) { chips.splice(i, 1); continue; }
    if (ui.sight || !c.box || !isFinite(c.box.x0)) continue;
    g.globalAlpha = Math.min(1, age * 4) * Math.min(1, (2.6 - age) * 2);
    drawTag(c.label.replace(/_/g, ' '), (c.box.x0 + c.box.x1) / 2, c.box.y0 - 16 - age * 6, inkColour(c.ci));
    g.globalAlpha = 1;
  }
}

requestAnimationFrame(loop);

// handy for experimenting in the browser console: window.thinAir
window.thinAir = { sense, creatures, view, spawn, classify, pens, finishAll, setMode, objects, toggleCrayon };
