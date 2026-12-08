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
//   2D / 3D     the 2D / 3D button (key 3) switches the mode:
//               • 2D: doodles come alive as flat line creatures.
//               • 3D (default): lines are 3D crayon tubes as you draw; each
//                 drawing becomes a solid 3D model, and the whole scene keeps
//                 re-telling its story (story.js) as you add things.
//               In 3D: pinch with both hands for a ribbon; hold one hand open
//               for a colour palette on its fingertips; with Move on, pinch a
//               3D object to carry it (drop it on the bin to delete it).
//   SOUND       every recognised thing gets a synthesised voice (sounds.js)
//   4. PAINT    clear the canvas and draw ink, creatures and the overlay
// ─────────────────────────────────────────────────────────────────────────────

import { sense, loadVision, updateVision } from './vision.js';
import { loadRecognizer, classify, setFavourites, allLabels } from './recognize.js';
import { loadRefiner } from './refine.js';
import { view, project, unproject, drawLine, style, tickBoil, inkColour } from './ink.js';
import { creatures, spawn, setLabel, refineCreature, updateCreatures, drawCreatures, removeLast, clearAll, remove, creatureAt, tickDying, eraseCreatures, FAVOURITES } from './creatures.js';
import { drawSight, updatePanel } from './sight.js';
import { sound, unlockSound, birth, ambient } from './sounds.js';
import { composeStory, setMood } from './story.js';
import { initVoice, toggleVoice, voiceSupported } from './voice.js';
import { initWorld, resizeWorld, syncLive, makeObject, updateWorld, objects, objectAt, removeObject, clearWorld, nudge, startle, drop, setGuess, CRAYONS, ai, spawnModel, placeAt, worldSize } from './world3d.js';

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
// crayon = 3D mode (draw 3D tubes; each drawing becomes a 3D model when finished)
const ui = { sight: false, paused: false, parallax: false, erase: false, crayon: true, refine: true, body: false, filter: true, move: false };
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

// Each PERSON has their own pen and their own unfinished drawing, kept by
// their seat number (1, 2, 3; see vision.js). A hand with no body found yet
// (person 0) and the mouse draw as person 1, so someone alone is always #1
// and their drawing never splits into pieces.
const pens = {};
const who = (personId) => personId || 1;
function penOf(personId) {
  const id = who(personId);
  return (pens[id] ??= { id, on: false, strokes: [], live: {}, ci: id - 1, lastDraw: 0, ribbons: [], ribbon: null, chosen: null });
}
// crayon colour of a pen: the one picked from a hand palette, else the seat's
const colOf = (pen) => pen.chosen || CRAYONS[pen.ci % 5];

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
const NOT_A_THING = new Set(['line', 'squiggle', 'zigzag']);
function finish(pen) {
  for (const k in pen.live) strokeEnd(pen, k);
  if (pen.ribbon) { if (pen.ribbon.length > 1) pen.ribbons.push(pen.ribbon); pen.ribbon = null; }
  if (!pen.strokes.length && !pen.ribbons.length) return;
  const flat = pen.strokes.map((s) => s.map(project));    // what you see
  const guesses = flat.length ? classify(flat) : [];
  lastGuess = guesses;
  const top = guesses.length ? guesses : [{ label: pen.strokes.length ? 'doodle' : 'ribbon', p: 0 }];
  // Filter (on by default): a drawing the AI only sees as a plain line, squiggle
  // or zigzag (or barely recognises at all) is a stray mark, so it just fades away.
  if (ui.filter && !pen.ribbons.length && guesses.length && (NOT_A_THING.has(guesses[0].label) || guesses[0].p < 0.08)) {
    showPill(`〰  Just a ${NOT_A_THING.has(guesses[0].label) ? guesses[0].label : 'scribble'}: removed (F turns this filter off)`, pen.ci);
    pen.strokes = []; pen.ribbons = [];
    return;
  }
  if (ui.crayon) {
    const o = makeObject(pen.strokes, pen.ribbons, colOf(pen), top);
    if (o) { chips.push({ o, t: performance.now() }); birth(o.label); storySoon(); }
  } else {
    if (pen.strokes.length) {
      const c = spawn(pen.strokes, top, pen.ci);
      if (ui.refine) refineCreature(c);   // your lines flow into a cleaner drawing of it
      chips.push({ c, t: performance.now() }); birth(c.label);
    }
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
  const o = objectAt(x, y, 0);       // 3D objects can always be rubbed out
  if (o) removeObject(o);
}

// ── mouse / trackpad: always "pen on"; ✨ button or Enter finishes ────────────
let mouse = null;
canvas.addEventListener('pointerdown', (e) => {
  mouse = { x: e.clientX, y: e.clientY, moved: 0 };
  // Move switch on: press on a 3D object to drag it around (off: you just draw)
  if (!ui.erase && ui.move) { const o = objectAt(e.clientX, e.clientY); if (o) { mouse.obj = o; o.grabbedBy = 'mouse'; return; } }
  if (ui.erase) eraseAt(e.clientX, e.clientY);
  else strokeStart(penOf(0), 'mouse', e.clientX, e.clientY, 0);
});
canvas.addEventListener('pointermove', (e) => {
  if (!mouse) return;
  mouse.moved += Math.hypot(e.clientX - mouse.x, e.clientY - mouse.y);
  if (mouse.obj) { nudge(mouse.obj, e.clientX - mouse.x, e.clientY - mouse.y); mouse.x = e.clientX; mouse.y = e.clientY; return; }
  mouse.x = e.clientX; mouse.y = e.clientY;
  if (ui.erase) eraseAt(e.clientX, e.clientY);
  else strokeAdd(penOf(0), 'mouse', e.clientX, e.clientY, 0);
});
// Move on: scroll (or two-finger swipe on a trackpad) over a 3D object resizes it
canvas.addEventListener('wheel', (e) => {
  if (!ui.move) return;
  const o = objectAt(e.clientX, e.clientY);
  if (!o) return;
  e.preventDefault();
  const g = Math.min(4, Math.max(0.25, (o.grow || 1) * Math.exp(-e.deltaY * 0.002)));
  o.userGrow = (o.userGrow || 1) * g / (o.grow || 1);
  o.grow = g;
}, { passive: false });
addEventListener('pointerup', (e) => {
  if (!mouse) return;
  if (mouse.obj) {
    const o = mouse.obj;
    if (inBin(e.clientX, e.clientY)) removeObject(o);
    else if (mouse.moved < 4 && o.guesses.length > 1) {   // a click: try the AI's next guess
      drop(o); setGuess(o, (o.gi + 1) % o.guesses.length); chips.push({ o, t: performance.now() });
    } else drop(o);
    mouse = null; return;
  }
  const pen = penOf(0);
  if (mouse.moved < 4 && !ui.erase) {
    // a click: select a drawing; click it again → the AI's next guess
    delete pen.live.mouse;
    const o = objectAt(e.clientX, e.clientY);          // (3D object, Move off)
    if (o && o.guesses.length > 1) { setGuess(o, (o.gi + 1) % o.guesses.length); chips.push({ o, t: performance.now() }); mouse = null; return; }
    const c = creatureAt(e.clientX, e.clientY);
    if (c && c === selected) {
      setLabel(c, (c.gi + 1) % c.guesses.length);
      if (ui.refine) refineCreature(c);
      chips.push({ c, t: performance.now() });
    }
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
function togglePause() {
  ui.paused = !ui.paused;
  $('b-play').classList.toggle('paused', ui.paused);
  $('b-play').querySelector('span').textContent = ui.paused ? 'Play' : 'Pause';
  document.body.classList.toggle('is-paused', ui.paused);
}
function toggleErase() { toggle('erase', 'b-erase', 'erasing'); }
function finishAll() { for (const pen of Object.values(pens)) finish(pen); }
function undo() {
  const pen = Object.values(pens).filter((p) => p.strokes.length).sort((a, b) => b.lastDraw - a.lastDraw)[0];
  if (pen) { pen.strokes.pop(); return; }
  // otherwise remove the newest living drawing, 2D or 3D
  const last3d = [...objects].reverse().find((o) => !o.added);
  const last2d = creatures[creatures.length - 1];
  if (last3d && (!last2d || last3d.born > performance.now() - last2d.age * 1000)) removeObject(last3d);
  else if (last2d) removeLast();
}
function clear() { for (const k in pens) delete pens[k]; clearAll(); clearWorld(); selected = null; ai.story = ''; }
// 2D / 3D mode.
//   2D: the earlier build: drawings come alive as line creatures (Refine works here).
//   3D: drawings become solid low-poly models in one scene, and the scene keeps
//       re-telling its story as you add things. Switching 2D → 3D turns the 2D
//       creatures into 3D models; the 3D scene waits, hidden, while you're in 2D.
function toggleCrayon() {
  finishAll();
  ui.crayon = !ui.crayon;
  document.body.classList.toggle('crayon', ui.crayon);
  $('b-mode').classList.toggle('is3d', ui.crayon);
  if (ui.crayon && creatures.length) { spatialize(); return; }
  showPill(ui.crayon ? '🧊  3D: each drawing becomes a 3D model, and the scene keeps telling a story' : '✎  2D: drawings come alive as line creatures', 0);
}

// Spatialize (switching to 3D, or S): every 2D doodle-creature morphs into a 3D model
function spatialize() {
  finishAll();
  const list = [...creatures];
  if (!list.length) {
    if (objects.some((o) => !o.added)) { tellStory(); return; }   // re-imagine the scene
    showPill('Draw something first', 0); return;
  }
  for (const c of list) {
    // rebuild the doodle's points where the creature is right now
    const strokes = c.local.map((st) => { const out = st.map((l) => ({ x: c.pos.x + l.x * c.size, y: c.pos.y + l.y * c.size, z: c.pos.z + l.z * c.size })); out.ci = c.ci; return out; });
    const o = makeObject(strokes, [], CRAYONS[c.ci % 5], c.guesses);
    remove(c);
    if (o) { o.gi = c.gi; setGuess(o, c.gi); chips.push({ o, t: performance.now() }); }
  }
  birth('star');
  showPill(`✦  Spatializing ${list.length} drawing${list.length > 1 ? 's' : ''}…`, 0);
  // once the morphs are done, the AI arranges them into a little story
  setTimeout(tellStory, 1700);
}
// 3D mode: the scene keeps evolving by itself. A moment after each new drawing
// turns 3D, the story is re-imagined with everything in it: objects glide to
// new places, the light and weather change, the caption is rewritten.
let storySoonTimer = 0;
function storySoon() {
  clearTimeout(storySoonTimer);
  storySoonTimer = setTimeout(tellStory, 2200);   // wait for the model to build itself
}
let storyTimer = 0, storyAsk = 0;
function showStory(title, caption) {
  $('story-title').textContent = title;
  $('story-text').textContent = caption;
  document.body.classList.add('story-on');
  clearTimeout(storyTimer);
  storyTimer = setTimeout(() => document.body.classList.remove('story-on'), 10000);
}
function tellStory() {
  // rule-based first: arranges the scene right away (with Claude on, Claude picks the props)
  const st = composeStory({ props: !ai.ready });
  if (!st) return;
  if (!ai.ready) { showStory(st.title, st.caption); return; }
  // with Claude: the next beat of a picture-book story, its mood, props and layout
  const ask = ++storyAsk;
  $('story').classList.add('thinking');
  if (!document.body.classList.contains('story-on')) showStory('…', 'Claude is imagining the story');
  fetch('api/story', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ labels: st.labels, previous: ai.story, vocab: allLabels() }) })
    .then((r) => (r.ok ? r.json() : null))
    .then((out) => {
      if (ask !== storyAsk) return;                     // a newer story started meanwhile
      if (!out?.title) { showStory(st.title, st.caption); return; }
      applyClaudeStory(out);
    })
    .catch(() => showStory(st.title, st.caption))
    .finally(() => $('story').classList.remove('thinking'));
}
// Claude's story → the scene: light and weather, the props it asked for, and
// where everyone stands. Everything glides there (nothing jumps).
function applyClaudeStory(out) {
  const { W, H } = worldSize();
  setMood(out.mood);
  ai.story = `${out.title}: ${out.caption}`;
  showStory(out.title, out.caption);
  // props: keep the ones still wanted, remove the rest, add the new ones
  const want = [...(out.add || [])];
  for (const o of [...objects]) if (o.added) { const i = want.indexOf(o.label); if (i >= 0) want.splice(i, 1); else removeObject(o); }
  for (const label of want) spawnModel(label, { x: (Math.random() - 0.5) * W * 0.6, y: 0, z: -300 }, 110, CRAYONS[Math.floor(Math.random() * 5)]);
  // layout
  const SPOT = {
    center: [0, -250], left: [-0.3, -200], right: [0.3, -200], front_left: [-0.2, 60], front_right: [0.2, 60],
    back_left: [-0.32, -650], back_right: [0.32, -650], sky_left: [-0.3, -350], sky_right: [0.3, -350], sky: [0, -450],
  };
  const used = new Set();
  for (const { label, spot } of out.layout || []) {
    const o = objects.find((q) => q.label === label && !used.has(q));
    const s = SPOT[spot];
    if (!o || !s) continue;
    used.add(o);
    const x = s[0] * W + (Math.random() - 0.5) * 30;
    if (spot.startsWith('sky')) { placeAt(o, x, s[1], 'sky'); o.home.y = H / 2 - H * (0.16 + Math.random() * 0.1); }
    else placeAt(o, x, s[1], o.place === 'sky' || o.place === 'water' ? 'ground' : o.place);
  }
}
// Refine on: new drawings snap to a clean doodle. Turning it off brings every
// living drawing back to exactly your own lines (and on again refines them).
function toggleRefine() {
  ui.refine = !ui.refine;
  $('b-refine').classList.toggle('active', ui.refine);
  for (const c of creatures) refineCreature(c, ui.refine);
  showPill(ui.refine ? '✨  Refine on: your lines flow into a clean doodle' : '✎  Refine off: your own lines, exactly as drawn', 0);
}
// Claude 3D (only shown when server.py has Claude): every drawing gets a model
// that Claude builds, instead of our built-in one.
function toggleClaude() {
  if (!ai.ready) { showPill('Claude is off: run python3 server.py with your sign-in (see README)', 0); return; }
  ai.always = !ai.always;
  document.body.classList.toggle('ai-always', ai.always);
  for (const o of objects) if (!o.added) { if (!ai.always) delete o.spec; setGuess(o, o.gi); }
  showPill(ai.always ? '✦  Claude builds every 3D model, fresh for this scene' : '✦  Built-in 3D models (Claude only fills gaps)', 0);
}
// 🎙 Talk: say what should change ("add a moon", "make the cat bigger")
initVoice({ pill: (t) => showPill(t, 0), story: spatialize, clear: () => clear() });
function toggleTalk() {
  const on = toggleVoice();
  $('b-talk').classList.toggle('active', on);
}
// Filter: stray lines and squiggles disappear instead of coming alive
function toggleFilter() {
  ui.filter = !ui.filter;
  $('b-filter').classList.toggle('active', ui.filter);
  showPill(ui.filter ? '〰  Filter on: plain lines and squiggles disappear' : '〰  Filter off: every mark comes alive, even a line', 0);
}
// Move: may people pick up and carry the 3D objects? (off by default, so a
// pinch near an object always draws and the scene stays as the story set it)
function toggleMove() {
  ui.move = !ui.move;
  $('b-move').classList.toggle('active', ui.move);
  document.body.classList.toggle('moving', ui.move);
  showPill(ui.move ? '✋  Move on: pinch to carry, pinch with your other hand and pull to resize' : '✋  Move off: objects stay put, pinching always draws', 0);
}
function toggleSound() {
  sound.on = !sound.on;
  unlockSound();
  $('b-sound').classList.toggle('off', !sound.on);
  showPill(sound.on ? '🔊  Sound on' : '🔇  Sound off', 0);
}
$('b-sight').onclick = toggleSight;
// the gesture hints fold away: click the little tab to open / close them
$('lg-tab').onclick = () => document.body.classList.toggle('legend-open');
$('b-play').onclick = togglePause;
$('b-erase').onclick = toggleErase;
$('b-undo').onclick = undo;
$('b-clear').onclick = clear;
$('b-mode').onclick = toggleCrayon;
$('b-sound').onclick = toggleSound;
$('b-refine').onclick = toggleRefine;
$('b-claude').onclick = toggleClaude;
$('b-talk').onclick = toggleTalk;
$('b-filter').onclick = toggleFilter;
$('b-move').onclick = toggleMove;
if (!voiceSupported) document.body.classList.add('no-voice');
addEventListener('pointerdown', () => unlockSound(), { once: true });
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); togglePause(); }
  if (k === 'g') setMode(penMode === 'pinch' ? 'gesture' : 'pinch');
  if (k === '3') toggleCrayon();
  if (k === 's') { if (!ui.crayon) toggleCrayon(); else spatialize(); }   // S: (re)tell the 3D story
  if (k === 'm') toggleSound();
  if (k === 'r') toggleRefine();
  if (k === 'a') toggleClaude();
  if (k === 't') toggleTalk();
  if (k === 'f') toggleFilter();
  if (k === 'o') toggleMove();
  if (k === 'b') { ui.body = !ui.body; showPill(ui.body ? '🧍  Drawings can land on people' : '✎  Drawings stay where you drew them', 0); }
  if (k === 'enter') finishAll();
  if (k === 'v') toggleSight();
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
  unlockSound();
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
// the gesture hints show for a few seconds, then fold away (click ✋ to open)
function showUI() {
  document.body.classList.add('running', 'legend-open');
  setTimeout(() => document.body.classList.remove('legend-open'), 8000);
}
setFavourites(FAVOURITES);
loadRecognizer().catch((e) => console.warn('recognizer', e));
loadRefiner();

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
    // drawings only land on people (hats on heads, birds on shoulders) when
    // "on bodies" is on (B): otherwise they stay exactly where you drew them
    updateCreatures(dt, { W, H, people: ui.body ? sense.people : [], hands });
    tickBoil(now);
  }

  // sounds now and then from living things (each has its own timer)
  if (!ui.paused) for (const it of [...creatures, ...objects]) {
    it.nextSound ??= now + 4000 + Math.random() * 8000;
    if (now > it.nextSound) it.nextSound = now + (ambient(it.label) ? 7000 + Math.random() * 9000 : 1500);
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
  if (ui.crayon) updateWorld(dt, ui.paused);   // the 3D world sleeps in 2D mode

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

  // the bin: appears while a 3D object is being carried; drop it there to delete
  const carrying = objects.some((o) => o.grabbedBy);
  binK += ((carrying ? 1 : 0) - binK) * Math.min(1, dt * 8);
  if (binK > 0.02) drawBin();

  // each person's number, small, above their head, in their colour
  // (the badge glides after the head instead of jumping with every frame)
  for (const p of ui.sight ? sense.people : []) {   // (Overlay only)
    const a = p.anchors;
    if (!a) continue;
    const b = (badges[p.id] ??= { x: a.head.x, y: a.head.y });
    b.x += (a.head.x - b.x) * Math.min(1, dt * 6); b.y += (a.head.y - b.y) * Math.min(1, dt * 6); b.seen = now;
    g.globalAlpha = 0.9; g.fillStyle = colOf(penOf(p.id));
    g.beginPath(); g.arc(b.x, b.y - 20, 10, 0, 7); g.fill();
    g.globalAlpha = 1; g.fillStyle = '#111'; g.font = '600 11px Inter, system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText(String(p.num), b.x, b.y - 16);
  }

  tagRects.length = 0;
  drawChips(now);
  if (ui.sight) {
    drawSight(g, { sense, creatures, pendingBoxes });
    for (const o of objects) if (o.box) {
      const b = o.box;
      g.globalAlpha = 0.5; g.strokeStyle = o.col; g.setLineDash([3, 4]); g.lineWidth = 1;
      g.strokeRect(b.x0 - 8, b.y0 - 8, b.x1 - b.x0 + 16, b.y1 - b.y0 + 16); g.setLineDash([]); g.globalAlpha = 1;
      const how = o.thinking ? 'Claude is building it…' : o.source === 'claude' ? 'Claude model' : o.source === 'recipe' ? '3D model' : 'your shape in 3D';
      drawTag(`${o.label.replace(/_/g, ' ')} ${pct(o.p)} · ${how}`, (b.x0 + b.x1) / 2, b.y0 - 20, o.col);
    }
  }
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
  // (only when one person is drawing: with several people, colours stay fixed)
  palettes = ui.crayon && hands.length > 1 && sense.people.length <= 1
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
  for (const h of hands) if (h.pinch && !hs[h.id]?.grab) (byPerson[who(h.person)] ??= []).push(h);

  for (const h of hands) {
    const pen = (h.pen = penOf(h.person));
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
      if (st.grab) { if (inBin(b.x, b.y)) removeObject(st.grab); else drop(st.grab); st.grab = null; }
      st.ribbon = false; st.scale = null;
      // ✌️ held a moment rubs out (not while pinching)
      if (h.shape === 'peace' && h.held > 0.25) eraseAt(h.cursor.x, h.cursor.y);
      continue;
    }
    // grab: the pinch started on a finished object
    if (starting && ui.move) {   // (only with Move on; only finished 3D objects, never doodle lines)
      const o = objectAt(b.x, b.y);
      if (o && !o.grabbedBy) { st.grab = o; o.grabbedBy = h.id; }
    }
    if (st.grab) { nudge(st.grab, b.x - ox, b.y - oy); continue; }
    // resize: while one hand holds an object, pinch with the other hand and pull
    // apart (bigger) or bring together (smaller), like stretching it between them
    if (ui.move && !st.scale && (starting || !pen.live[h.id])) {
      const holder = hands.find((q) => q !== h && hs[q.id]?.grab);
      if (holder) {
        const ht = holder.tip || holder.pinchPt;
        st.scale = { o: hs[holder.id].grab, by: holder.id, d0: Math.max(30, Math.hypot(b.x - ht.x, b.y - ht.y)), g0: hs[holder.id].grab.grow || 1 };
        strokeEnd(pen, h.id);
      }
    }
    if (st.scale) {
      const holder = hands.find((q) => q.id === st.scale.by);
      if (holder && hs[holder.id]?.grab === st.scale.o) {
        const ht = holder.tip || holder.pinchPt, o = st.scale.o;
        const g = Math.min(4, Math.max(0.25, st.scale.g0 * Math.hypot(b.x - ht.x, b.y - ht.y) / st.scale.d0));
        o.userGrow = (o.userGrow || 1) * g / (o.grow || 1);   // remembered when the story re-arranges
        o.grow = g;
      }
      continue;
    }

    const pair = byPerson[pen.id];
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
  for (const h of hands) {
    const st = hs[h.id], c = h.cursor;
    if (st.last) {
      const v = Math.hypot(c.x - st.last.x, c.y - st.last.y) / Math.max(0.001, (now - st.last.t) / 1000);
      if (v > 1400 && !h.pinch) { const o = objectAt(c.x, c.y, 30); if (o && o.startle < 0.3) startle(o); }
    }
    st.last = { x: c.x, y: c.y, t: now };
  }
  for (const id in brush) if (!hands.some((h) => String(h.id) === id)) delete brush[id];
  for (const id in hs) if (!hands.some((h) => String(h.id) === id)) { if (hs[id].grab) drop(hs[id].grab); delete hs[id]; }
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

// Name tags never sit on top of each other: if a spot is taken, the tag moves
// up a row (tagRects = the tags already drawn this frame).
const tagRects = [];
function drawTag(text, x, y, col) {
  g.font = '500 11px Inter, ui-sans-serif, system-ui, sans-serif';
  g.textAlign = 'center';
  const w = g.measureText(text).width + 14;
  x = Math.min(W - w / 2 - 6, Math.max(w / 2 + 6, x));
  y = Math.max(18, y);
  const hit = (yy) => tagRects.some((r) => Math.abs(r.x - x) < (r.w + w) / 2 + 4 && Math.abs(r.y - yy) < 21);
  for (let i = 0; i < 8 && hit(y); i++) y = y - 21 < 18 ? y + 21 * (i + 1) : y - 21;
  tagRects.push({ x, y, w });
  g.fillStyle = style.dark ? 'rgba(255,255,255,0.75)' : 'rgba(16,18,22,0.55)';
  g.beginPath(); g.roundRect(x - w / 2, y - 12, w, 18, 9); g.fill();
  g.fillStyle = style.dark ? '#111' : col;
  g.fillText(text, x, y + 1);
}

// name chips that fade after a drawing comes alive (when Sight is off)
// ── the bin ──────────────────────────────────────────────────────────────────
let binK = 0;
const badges = {};   // per person: the smoothed spot for their number
const bin = () => ({ x: W - 70, y: 90, r: 36 });
function inBin(x, y) { const b = bin(); return binK > 0.5 && Math.hypot(x - b.x, y - b.y) < b.r + 14; }
function drawBin() {
  const b = bin(), hot = hands().some((h) => h.tip && Math.hypot(h.tip.x - b.x, h.tip.y - b.y) < b.r + 14) || (mouse && Math.hypot(mouse.x - b.x, mouse.y - b.y) < b.r + 14);
  g.globalAlpha = binK * (hot ? 0.95 : 0.6);
  g.strokeStyle = hot ? '#ff6b5e' : '#fff'; g.lineWidth = 1.5;
  g.beginPath(); g.arc(b.x, b.y, b.r * (hot ? 1.12 : 1), 0, 7); g.stroke();
  // a little bin icon
  g.beginPath(); g.moveTo(b.x - 11, b.y - 8); g.lineTo(b.x + 11, b.y - 8);
  g.moveTo(b.x - 4, b.y - 11); g.lineTo(b.x + 4, b.y - 11);
  g.moveTo(b.x - 8, b.y - 8); g.lineTo(b.x - 6, b.y + 11); g.lineTo(b.x + 6, b.y + 11); g.lineTo(b.x + 8, b.y - 8);
  g.stroke();
  g.globalAlpha = 1;
}
const hands = () => sense.hands;

// a percentage, like 0.623 → "62%"
const pct = (p) => Math.round((p || 0) * 100) + '%';

function drawChips(now) {
  for (let i = chips.length - 1; i >= 0; i--) {
    const { c, o, t } = chips[i];
    const age = (now - t) / 1000;
    if (o) {   // a 3D object's name and how sure the AI is, floating above it
      if (age > 4 || !objects.includes(o)) { chips.splice(i, 1); continue; }
      if (ui.sight || !o.box) continue;
      g.globalAlpha = Math.min(1, age * 4) * Math.min(1, (4 - age) * 2);
      const x = (o.box.x0 + o.box.x1) / 2, y = Math.max(24, o.box.y0 - 30);
      drawTag(`${o.label.replace(/_/g, ' ')}  ${pct(o.p)}`, x, y, o.col);
      const rest = o.guesses.filter((_, k) => k !== o.gi).slice(0, 2).map((q) => `${q.label.replace(/_/g, ' ')} ${pct(q.p)}`).join(' · ');
      if (rest) { g.globalAlpha *= 0.75; drawTag('or ' + rest, x, y + 21, o.col); }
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
window.thinAir = { sense, creatures, view, spawn, classify, pens, finishAll, setMode, objects, toggleCrayon, setGuess };
