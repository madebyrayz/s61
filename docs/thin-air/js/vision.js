// ─────────────────────────────────────────────────────────────────────────────
// vision.js — the computer's eyes.
//
// Two small neural networks from Google's MediaPipe watch the webcam:
//   • HandLandmarker finds 21 points on each hand (wrist, knuckles, fingertips)
//   • PoseLandmarker finds 33 points on each body (nose, eyes, shoulders, …)
// Both run locally on your laptop's GPU. Nothing is uploaded anywhere.
//
// This file turns their raw answers into things the rest of the app can use:
//   sense.people → every person in view, with "anchors" (top of head, eyes,
//                  shoulders…) and a stable id, so each person gets a colour
//   sense.hands  → every hand: which person it belongs to, its GESTURE
//                  (fist, point, thumbs up, two fingers, open), its fingertip,
//                  and whether it is PINCHING (thumb touching index = pen down)
// ─────────────────────────────────────────────────────────────────────────────

import { FilesetResolver, HandLandmarker, PoseLandmarker } from '../lib/vision_bundle.mjs';

export const MAX_PEOPLE = 3;

// Everything other files read lives in this one object.
export const sense = {
  ready: false,
  hands: [],    // [{ id, person, shape, held, cursor, z, pts, … }]
  people: [],   // [{ id, slot, pts, anchors }]
  fps: 0,
};

let handNet = null, poseNet = null;
let video = null;

// ── loading ──────────────────────────────────────────────────────────────────
export async function loadVision(videoEl, onStep = () => {}) {
  video = videoEl;
  onStep('loading vision runtime');
  const files = await FilesetResolver.forVisionTasks('lib/wasm');

  // Try the GPU first (fast, cool laptop). If the browser refuses, use the CPU.
  const make = async (Task, path, extra) => {
    for (const delegate of ['GPU', 'CPU']) {
      try {
        return await Task.createFromOptions(files, {
          baseOptions: { modelAssetPath: path, delegate },
          runningMode: 'VIDEO',
          ...extra,
        });
      } catch (e) { console.warn(path, delegate, 'failed', e); }
    }
    throw new Error('could not start ' + path);
  };

  onStep('loading hand model');
  handNet = await make(HandLandmarker, 'models/hand_landmarker.task', {
    numHands: MAX_PEOPLE * 2,
    minHandDetectionConfidence: 0.6,   // a bit stricter = fewer phantom hands
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.6,
  });
  onStep('loading body model');
  poseNet = await make(PoseLandmarker, 'models/pose_landmarker_lite.task', {
    numPoses: MAX_PEOPLE,
    minPoseDetectionConfidence: 0.5,   // (ghosts are stopped later: a body needs 3 frames and a visible head + shoulders)
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  sense.ready = true;
}

// ── mapping camera coordinates to the screen ─────────────────────────────────
// MediaPipe answers in 0..1 camera coordinates. The video fills the window like
// CSS `object-fit: cover` and is mirrored (like a selfie), so we do the same
// maths here to put each point exactly where you see it.
function mapper() {
  const W = innerWidth, H = innerHeight;
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const k = Math.max(W / vw, H / vh);
  const dw = vw * k, dh = vh * k;
  const ox = (W - dw) / 2, oy = (H - dh) / 2;
  return (p) => ({ x: ox + (1 - p.x) * dw, y: oy + p.y * dh, v: p.visibility ?? 1 });
}

// ── a small smoothing filter ─────────────────────────────────────────────────
// The "One Euro filter" smooths a lot when you move slowly (steady lines) and
// little when you move fast (no lag). A standard trick in hand tracking.
class OneEuro {
  constructor(minCutoff = 1.0, beta = 0.015) { this.min = minCutoff; this.beta = beta; this.x = null; this.dx = 0; }
  filter(x, dt) {
    if (this.x === null) { this.x = x; return x; }
    const a = (c) => 1 / (1 + 1 / (2 * Math.PI * c * dt));
    const dx = (x - this.x) / dt;
    this.dx += a(1) * (dx - this.dx);
    const cutoff = this.min + this.beta * Math.abs(this.dx);
    this.x += a(cutoff) * (x - this.x);
    return this.x;
  }
  reset() { this.x = null; this.dx = 0; }
}

// ── reading a gesture from the hand's 3D shape ───────────────────────────────
// MediaPipe also gives "world" landmarks: the hand in real 3D (metres), centred
// on the hand. Using 3D means a finger pointing AT the camera still counts as
// straight, which the flat picture can't tell.
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (v) => Math.hypot(v.x, v.y, v.z);
const cos = (a, b) => (a.x * b.x + a.y * b.y + a.z * b.z) / (len(a) * len(b) || 1);
const d3 = (a, b) => len(sub(a, b));

// How straight is a finger? 1 = perfectly straight, below 0 = curled back.
// joints: [knuckle, middle joint, top joint, tip]
function straightness(w, [m, p, d, t]) {
  return Math.min(cos(sub(w[p], w[m]), sub(w[d], w[p])), cos(sub(w[d], w[p]), sub(w[t], w[d])));
}
const FINGERS = { index: [5, 6, 7, 8], middle: [9, 10, 11, 12], ring: [13, 14, 15, 16], pinky: [17, 18, 19, 20] };

// Returns one of: 'fist' 'point' 'peace' 'thumb' 'open'
function readShape(w, pts) {
  const out = {}, curl = {};
  for (const [name, j] of Object.entries(FINGERS)) {
    const s = straightness(w, j);
    // straight AND reaching away from the wrist
    out[name] = s > 0.8 && d3(w[j[3]], w[0]) > d3(w[j[1]], w[0]) * 1.15;
    curl[name] = s < 0.45 || d3(w[j[3]], w[0]) < d3(w[j[1]], w[0]);
  }
  const palm = d3(w[0], w[9]);
  const thumbStraight = straightness(w, [1, 2, 3, 4]) > 0.75;
  const thumbOut = thumbStraight && d3(w[4], w[5]) > palm * 0.75;
  // "up" on screen: the thumb tip clearly above its base
  const thumbUp = thumbOut && (pts[2].y - pts[4].y) > Math.abs(pts[2].x - pts[4].x) * 0.8;
  const folded = curl.index && curl.middle && curl.ring && curl.pinky;

  if (folded && thumbUp) return 'thumb';
  if (folded) return 'fist';
  if (out.index && out.middle && curl.ring && curl.pinky) return 'peace';
  if (out.index && curl.middle && curl.ring && curl.pinky) return 'point';
  return 'open';
}

// A gesture only "counts" once it has been seen for a few frames in a row.
// That stops one bad frame from switching your pen on or off.
const CONFIRM = { fist: 4, thumb: 5, peace: 3, point: 2, open: 2 };

// ── tracking: which hand is which, which person is which ─────────────────────
// MediaPipe doesn't promise the same order every frame, so we match each new
// detection to the nearest one from the previous frame.
let handTracks = [];      // [{ id, wrist, missing, … }]
let personTracks = [];    // [{ seat, seenN, missing, smooth }]
let nextHandId = 1;

// All (detection, track) pairs are sorted by distance and the closest pairs
// are joined first. (Going detection by detection, the first one could steal
// the second one's track; this way two people crossing don't swap.)
function match(tracks, items, posOf, maxDist) {
  const cand = [];
  items.forEach((it, i) => tracks.forEach((t) => {
    if (!t.pos) return;
    const p = posOf(it), d = Math.hypot(t.pos.x - p.x, t.pos.y - p.y);
    if (d < maxDist) cand.push([d, i, t]);
  }));
  cand.sort((a, b) => a[0] - b[0]);
  const byItem = new Map(), usedT = new Set();
  for (const [, i, t] of cand) if (!byItem.has(i) && !usedT.has(t)) { byItem.set(i, t); usedT.add(t); }
  return items.map((it, i) => [it, byItem.get(i) || null]);
}
// where a body is: the middle of nose and shoulders (steadier than the nose alone)
const bodyPos = (b) => {
  const ok = [0, 11, 12].filter((i) => b[i].v > 0.4);
  if (!ok.length) return b[0];
  return { x: ok.reduce((s, i) => s + b[i].x, 0) / ok.length, y: ok.reduce((s, i) => s + b[i].y, 0) / ok.length };
};

// ── who is who: SEATS ────────────────────────────────────────────────────────
// Each person sits in a numbered SEAT: 1, 2 or 3. Your number and your colour
// are your seat, and the pen keeps your drawing by seat too.
//   • a newcomer takes the LOWEST free seat, so one person alone is always #1
//   • a body must be seen for a few frames before it gets a seat (no ghosts)
//   • if two seats are free, we pick the one whose remembered LOOK matches
//     best: the average colour of the person's top and hair. That's a light
//     stand-in for face recognition: when person #2 steps out and back in
//     while #1 is still there, they get #2 back.
const SEATS = 3;
const seatLook = [];      // remembered look per seat
const lostSeat = [];      // where and when each seat's person was last seen
const lookCanvas = document.createElement('canvas');
lookCanvas.width = 96; lookCanvas.height = 54;
const lookCtx = lookCanvas.getContext('2d', { willReadFrequently: true });
let lookFrame = -1;

// average colour of a box (in 0..1 camera coordinates) → [r, g, b] 0..1
function avgColour(x0, y0, x1, y1) {
  const W = lookCanvas.width, H = lookCanvas.height;
  const ax = Math.max(0, Math.floor(Math.min(x0, x1) * W)), bx = Math.min(W, Math.ceil(Math.max(x0, x1) * W));
  const ay = Math.max(0, Math.floor(Math.min(y0, y1) * H)), by = Math.min(H, Math.ceil(Math.max(y0, y1) * H));
  if (bx - ax < 1 || by - ay < 1) return null;
  const d = lookCtx.getImageData(ax, ay, bx - ax, by - ay).data;
  let r = 0, g = 0, b = 0, n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  return [r / n / 255, g / n / 255, b / n / 255];
}
// lm = raw landmarks (0..1, not mirrored) → the person's "look", or null
function lookOf(lm) {
  if (lookFrame !== frame) { lookCtx.drawImage(video, 0, 0, lookCanvas.width, lookCanvas.height); lookFrame = frame; }
  const ok = (i) => (lm[i].visibility ?? 1) > 0.5;
  if (!ok(11) || !ok(12) || !ok(0)) return null;
  const sw = Math.abs(lm[11].x - lm[12].x);
  const top = avgColour(lm[11].x, lm[11].y + sw * 0.1, lm[12].x, lm[11].y + sw * 0.6);
  const eyeY = (lm[2].y + lm[5].y) / 2, ew = Math.abs(lm[2].x - lm[5].x);
  const hair = avgColour(lm[0].x - ew * 0.8, eyeY - ew * 1.6, lm[0].x + ew * 0.8, eyeY - ew * 0.9);
  return top && hair ? [...top, ...hair] : null;
}
const lookDist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

// ── the per-frame update ─────────────────────────────────────────────────────
let lastVideoTime = -1, lastRun = 0, frame = 0, fpsT = 0, fpsN = 0;

export function updateVision(now) {
  if (!sense.ready || video.readyState < 2) return;
  if (video.currentTime === lastVideoTime || now - lastRun < 30) return;
  const dt = Math.min(0.1, (now - lastRun) / 1000) || 1 / 30;
  lastVideoTime = video.currentTime;
  lastRun = now;
  frame++;
  fpsN++;
  if (now - fpsT > 1000) { sense.fps = fpsN; fpsN = 0; fpsT = now; }
  const map = mapper();
  const W = innerWidth;

  // BODIES: every second frame (they move slowly; this halves the cost)
  // (with two or more people, every frame: crossings need it)
  if (frame % 2 === 0 || personTracks.length > 1) {
    const p = poseNet.detectForVideo(video, now);
    const raw = p.landmarks || [];
    // a real person shows a head and at least one shoulder
    const bodies = raw.map((lm) => { const b = lm.map(map); b.raw = lm; return b; })
      .filter((b) => b[0].v > 0.5 && (b[11].v > 0.4 || b[12].v > 0.4));
    for (const [pts, t] of match(personTracks, bodies, bodyPos, W * 0.22)) {
      let track = t;
      if (!track) {
        track = { seat: -1, seenN: 0, smooth: pts.map((q) => ({ ...q })) };
        personTracks.push(track);
      }
      track.missing = 0; track.seen = frame; track.seenN++;
      // a body seen for 3 pose frames in a row gets a seat
      if (track.seat < 0 && track.seenN >= 3) {
        const used = new Set(personTracks.map((q) => q.seat));
        const free = [...Array(SEATS).keys()].filter((k) => !used.has(k));
        if (free.length) {
          const look = lookOf(pts.raw);
          let seat = free[0];
          // someone appearing where a person just vanished (< 3 s ago) is that person
          const here = bodyPos(pts);
          const back = free.filter((k) => lostSeat[k] && now - lostSeat[k].t < 3000 && Math.hypot(lostSeat[k].x - here.x, lostSeat[k].y - here.y) < W * 0.15);
          if (back.length) seat = back[0];
          else if (look && free.length > 1) {   // otherwise: the free seat whose look matches best
            let bd = 0.22;
            for (const k of free) if (seatLook[k]) { const d = lookDist(look, seatLook[k]); if (d < bd) { bd = d; seat = k; } }
          }
          track.seat = seat;
          if (look && !seatLook[seat]) seatLook[seat] = look;
        }
      }
      // keep the seat's look up to date (slowly), so lighting changes don't fool it
      if (track.seat >= 0 && frame % 30 === 0) {
        const look = lookOf(pts.raw), old = seatLook[track.seat];
        if (look) seatLook[track.seat] = old ? old.map((v, i) => v + (look[i] - v) * 0.2) : look;
      }
      pts.forEach((q, i) => { const s = track.smooth[i]; s.x += (q.x - s.x) * 0.5; s.y += (q.y - s.y) * 0.5; s.v = q.v; });
      track.pos = bodyPos(track.smooth);
    }
    // a person missing for ~1.2 s leaves their seat (and can get it back, above)
    personTracks = personTracks.filter((t) => {
      if (t.seen === frame || ++t.missing < 18) return true;
      if (t.seat >= 0) lostSeat[t.seat] = { t: now, x: t.pos.x, y: t.pos.y };
      return false;
    });
    // id = seat number (1, 2, 3): stable, and the same as the number shown
    sense.people = personTracks.filter((t) => t.seat >= 0)
      .map((t) => ({ id: t.seat + 1, slot: t.seat, num: t.seat + 1, pts: t.smooth, anchors: anchorsOf(t.smooth) }));
  }

  // HANDS: every frame (they drive the pens, so they must be responsive)
  const h = handNet.detectForVideo(video, now);
  // only confident hands: a face or a sleeve can look a bit like a hand to
  // the detector, and those "phantom hands" must never draw
  const found = (h.landmarks || []).map((lm, i) => ({ pts: lm.map(map), world: h.worldLandmarks?.[i], score: h.handedness?.[i]?.[0]?.score ?? 1 }))
    .filter((d) => d.score >= 0.75);
  for (const [det, t] of match(handTracks, found, (d) => d.pts[0], W * 0.15)) {
    let track = t;
    if (!track) {
      track = { id: nextHandId++, fx: new OneEuro(), fy: new OneEuro(), px: new OneEuro(0.8, 0.02), py: new OneEuro(0.8, 0.02),
                raw: 'open', rawN: 0, shape: 'open', held: 0, depth: 0, palmRef: 0, pinch: false, pinchN: 0 };
      handTracks.push(track);
    }
    track.missing = 0; track.seen = frame;
    track.pos = det.pts[0];
    track.last = readHand(track, det, dt);
  }
  handTracks = handTracks.filter((t) => t.seen === frame || ++t.missing < 5);
  assignOwners(handTracks.filter((t) => t.last));
  sense.hands = handTracks.filter((t) => t.last).map((t) => t.last);
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function readHand(t, { pts, world }, dt) {
  const palm = dist(pts[0], pts[9]);
  const raw = world ? readShape(world, pts) : 'open';

  // confirm a new gesture only after it's been stable for a few frames
  if (raw === t.raw) t.rawN++; else { t.raw = raw; t.rawN = 1; }
  if (t.raw !== t.shape && t.rawN >= CONFIRM[t.raw]) { t.shape = t.raw; t.held = 0; }
  t.held += dt;

  // the pen tip: the index fingertip (for ✌️ the point between the two tips)
  const tip = t.shape === 'peace'
    ? { x: (pts[8].x + pts[12].x) / 2, y: (pts[8].y + pts[12].y) / 2 }
    : pts[8];
  const cursor = { x: t.fx.filter(tip.x, dt), y: t.fy.filter(tip.y, dt) };

  // depth: a hand nearer the camera looks bigger than "usual" → z > 0
  t.palmRef = t.palmRef ? t.palmRef + (palm - t.palmRef) * 0.01 : palm;
  const zTarget = Math.max(-160, Math.min(160, (palm / t.palmRef - 1) * 500));
  t.depth += (zTarget - t.depth) * 0.1;

  // ── PINCH: thumb tip touching index tip = pen down ──
  // Measured in real 3D (world landmarks), divided by the size of the hand,
  // so it works near or far from the camera and at any hand angle.
  //   gap < 0.33 → pinched · gap > 0.48 → open · in between → keep as it was
  // (two thresholds = "hysteresis": a gap hovering near one line can't make
  // the pen flicker on and off). It must also hold for a couple of frames.
  const gap = world ? d3(world[4], world[8]) / (d3(world[0], world[9]) || 1) : 1;
  const want = t.pinch ? gap < 0.48 : gap < 0.33;
  if (want !== t.pinch) { if (++t.pinchN >= (want ? 2 : 3)) { t.pinch = want; t.pinchN = 0; } }
  else t.pinchN = 0;
  // the pen tip while pinching: the point between thumb and index tips,
  // like the tip of a pen you are holding
  const mid = { x: (pts[4].x + pts[8].x) / 2, y: (pts[4].y + pts[8].y) / 2 };
  const pinchPt = { x: t.px.filter(mid.x, dt), y: t.py.filter(mid.y, dt) };

  return {
    id: t.id, person: t.owner || 1, pts, palm, cursor, z: t.depth,
    shape: t.shape, raw, held: t.held, centre: pts[9],
    pinch: t.pinch, gap, pinchPt,
  };
}

// Which person does each hand belong to? Each person has two wrists (pose
// points 15 and 16, and the elbows 13 and 14 show where an arm points). All
// hand-to-wrist distances are sorted and joined closest first, so one person
// can never "own" three hands and two people's hands don't swap. A hand keeps
// its owner unless another person has clearly been the better match for half a
// second. Alone (or if no body is found) everything belongs to seat 1.
function assignOwners(tracks) {
  const people = sense.people;
  const cand = [];
  for (const t of tracks) {
    const wrist = t.last.pts[0];
    for (const p of people) for (const [wi, ei] of [[15, 13], [16, 14]]) {
      const w = p.pts[wi], e = p.pts[ei];
      let d;
      if (w.v > 0.3) d = dist(w, wrist);
      else if (e.v > 0.3) d = dist(e, wrist) * 1.3;            // wrist hidden: the elbow is a fair guess
      else d = dist(p.pts[0], wrist) * 1.8;                      // only the face: a weak guess
      cand.push([d, t, p.id + ':' + wi, p.id]);
    }
  }
  cand.sort((a, b) => a[0] - b[0]);
  const best = new Map(), usedWrist = new Set();
  for (const [, t, wkey, pid] of cand) if (!best.has(t) && !usedWrist.has(wkey)) { best.set(t, pid); usedWrist.add(wkey); }
  for (const t of tracks) {
    const now = best.get(t) || (people.length ? people[0].id : 1);
    const ownerHere = t.owner && people.some((p) => p.id === t.owner);
    if (!t.owner || !ownerHere) { t.owner = now; t.switchN = 0; }
    else if (now !== t.owner) { if (++t.switchN > 15) { t.owner = now; t.switchN = 0; } }
    else t.switchN = 0;
    t.last.person = t.owner;
  }
}

// ── body anchors: the spots creatures can sit on ─────────────────────────────
// Pose landmark numbers: 0 nose · 2 left eye · 5 right eye · 7 left ear ·
// 8 right ear · 9,10 mouth corners · 11 left shoulder · 12 right shoulder ·
// 15,16 wrists. ("left" = the person's own left.)
function anchorsOf(P) {
  const seen = (i) => P[i].v > 0.5;
  if (!seen(0) || !seen(2) || !seen(5)) return null;
  const [eA, eB] = P[2].x < P[5].x ? [P[2], P[5]] : [P[5], P[2]];   // screen-left first
  const tilt = Math.atan2(eB.y - eA.y, eB.x - eA.x);
  const up = { x: Math.sin(tilt), y: -Math.cos(tilt) };              // "above my head"
  const eyes = { x: (eA.x + eB.x) / 2, y: (eA.y + eB.y) / 2 };
  const eyeDist = dist(eA, eB);
  const headW = seen(7) && seen(8) ? dist(P[7], P[8]) : eyeDist * 2.3;
  const mouth = { x: (P[9].x + P[10].x) / 2, y: (P[9].y + P[10].y) / 2 };
  const along = (p, d) => ({ x: p.x + up.x * d, y: p.y + up.y * d });
  const a = {
    tilt, up, eyes, eyeDist, headW,
    head: along(eyes, headW * 0.78),
    nose: P[0],
    lip: { x: (P[0].x + mouth.x) / 2, y: (P[0].y + mouth.y) / 2 },
    neck: along(mouth, -headW * 0.55),
  };
  if (seen(11) && seen(12)) {
    const sw = dist(P[11], P[12]);
    a.shoulderW = sw;
    a.lShoulder = { x: P[11].x, y: P[11].y - sw * 0.06 };
    a.rShoulder = { x: P[12].x, y: P[12].y - sw * 0.06 };
  }
  return a;
}
