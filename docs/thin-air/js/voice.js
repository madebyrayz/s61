// ─────────────────────────────────────────────────────────────────────────────
// voice.js: talk to the scene.
//
// Press 🎙 Talk (or T) and say things like:
//   (it never adds new things: only what you drew is on screen)
//   "make the crab bigger"  "move the house left"     "make the fish red"
//   "make it night"         "the dog can fly"          "tell a story"
//   "remove the car"        "clear everything"
//
// How it works:
//   1. The browser turns your speech into text (Chrome's Web Speech API, no
//      extra library).
//   2. A small set of word rules (below) turns that text into ACTIONS, such as
//      { op: 'grow', target: 'crab', value: '1.6' }. This is instant and offline.
//   3. If the rules don't understand you and the local server has Claude,
//      the sentence goes to Claude (server.py → /api/command), which answers
//      with the same kind of actions list.
//   4. run() does the actions on the 3D world.
// ─────────────────────────────────────────────────────────────────────────────

import { objects, spawnModel, placeAt, removeObject, setGuess, worldSize, floorY, CRAYONS, ai } from './world3d.js';
import { allLabels } from './recognize.js';
import { setMood } from './story.js';

// The speech engine. Chrome calls it webkitSpeechRecognition; Safari and
// Firefox mostly don't have it yet, so `Rec` can be undefined.
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = !!Rec;

// main.js hands us a few of its functions (show a message, tell a story, clear)
let app = { pill: () => {}, story: () => {}, clear: () => {} };
export function initVoice(hooks) { app = { ...app, ...hooks }; }

// ── listening ────────────────────────────────────────────────────────────────
let rec = null, listening = false;
export const isListening = () => listening;

export function toggleVoice() {
  if (!Rec) { app.pill('🎙  Voice needs Chrome (Web Speech API)'); return false; }
  if (listening) { listening = false; rec?.stop(); app.pill('🎙  Stopped listening'); return false; }
  rec = new Rec();
  rec.lang = 'en-US';
  rec.continuous = true;        // keep listening until you press Talk again
  rec.interimResults = true;    // show the words while you're still talking
  rec.onresult = (e) => {
    const r = e.results[e.results.length - 1];
    const text = r[0].transcript.trim();
    if (!r.isFinal) { app.pill('🎙  ' + text + '…'); return; }
    hear(text);
  };
  // Chrome stops by itself after a silence: start again while Talk is on
  rec.onend = () => { if (listening) try { rec.start(); } catch { /* already running */ } };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { listening = false; app.pill('🎙  Microphone blocked: allow it in the address bar'); }
  };
  listening = true;
  rec.start();
  app.pill('🎙  Listening… try "make the cat bigger" or "make it night"');
  return true;
}

// ── understanding ────────────────────────────────────────────────────────────
// hear("make the cat bigger") → actions → run them
export async function hear(text) {
  app.pill('🎙  “' + text + '”');
  let actions = parse(text);
  if (!actions.length && ai.ready) {          // the rules gave up: ask Claude
    app.pill('🎙  “' + text + '” · Claude is thinking…');
    try {
      const r = await fetch('api/command', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, scene: drawn().map((o) => o.label), vocab: allLabels() }),
      });
      const out = r.ok ? await r.json() : null;
      actions = out?.actions || [];
      if (out?.reply) app.pill('✦  ' + out.reply);
    } catch { /* offline: fall through */ }
  }
  if (!actions.length) { app.pill('🎙  Sorry, I didn’t get “' + text + '”'); return; }
  run(actions);
}

const COLOURS = {
  red: '#ff5a4e', yellow: '#ffd23f', blue: '#4aa8ff', green: '#5fd17a', purple: '#b07bff', white: '#ffffff',
  pink: '#ff8fc7', orange: '#ff9b3d', black: '#2b2b33', brown: '#9a6a45', gold: '#ffc83d', grey: '#9aa0aa', gray: '#9aa0aa',
};
const DIRS = { left: 'left', right: 'right', up: 'up', higher: 'up', down: 'down', lower: 'down', closer: 'closer', nearer: 'closer', forward: 'closer', farther: 'farther', further: 'farther', back: 'farther', away: 'farther' };
const MOTIONS = { fly: 'fly', swim: 'swim', walk: 'walk', run: 'walk', jump: 'bounce', bounce: 'bounce', dance: 'bounce', spin: 'spin', turn: 'spin', sway: 'sway', drive: 'drive' };
const MOODS = [
  [/\b(night|dark|midnight|stars)\b/, 'night'], [/\b(under ?water|underwater|ocean|sea)\b/, 'sea'],
  [/\b(snow|snowy|winter)\b/, 'snow'], [/\b(autumn|fall|garden|afternoon)\b/, 'garden'],
  [/\b(cozy|cosy|indoors|room)\b/, 'room'], [/\b(day|daytime|sunny|morning|bright)\b/, 'day'],
];

// words that change a thing (so "make the cat ___" is a change, not an add)
const MODIFIER = new RegExp('\\b(' + ['bigger', 'larger', 'grow', 'huge', 'giant', 'smaller', 'shrink', 'tiny', 'little',
  ...Object.keys(COLOURS), ...Object.keys(DIRS), ...Object.keys(MOTIONS)].join('|') + ')\\b');

// the things people drew (not the sun or stars a story added by itself)
const drawn = () => objects.filter((o) => !o.added);

// Find a label the app knows inside some words: "hot air balloon" → hot_air_balloon
function findLabel(words) {
  const names = allLabels();
  const w = words.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
  for (let n = 3; n >= 1; n--) {                     // longest names first
    for (let i = 0; i + n <= w.length; i++) {
      const tryName = (s) => names.find((l) => l.toLowerCase() === s);
      const s = w.slice(i, i + n).join('_');
      const hit = tryName(s) || tryName(s.replace(/s$/, '')) || tryName(s.replace(/es$/, '')) || tryName(s.replace(/ies$/, 'y'));
      if (hit) return hit;
    }
  }
  return null;
}
// Which object does the sentence talk about? A label it names, else the newest.
function findTarget(text) {
  const t = text.toLowerCase();
  if (/\b(everything|everyone|all of them|all)\b/.test(t)) return 'all';
  const list = drawn();
  for (let i = list.length - 1; i >= 0; i--) {
    const words = list[i].label.toLowerCase().split('_').join(' ');
    if (t.includes(words) || t.includes(words + 's')) return list[i].label;
  }
  // it names something that isn't here ("remove the car" with no car): nothing
  const named = findLabel(t.replace(/\b(it|that|this|one|them)\b/g, ''));
  return named || 'last';
}

// The word rules. Each sentence can hold several commands joined by "and" / "then".
export function parse(text) {
  const out = [];
  for (const part of text.toLowerCase().split(/\b(?:and then|and|then)\b|[,.;]/)) {
    const s = part.trim();
    if (!s) continue;
    let m;
    // "make it night", "turn it into winter", or just "night"
    const mood = MOODS.find(([re]) => re.test(s));
    if (mood && (/\b(make|turn|set|let) it\b|\bit'?s\b|\btime\b/.test(s) || s.split(' ').length <= 2)) { out.push({ op: 'mood', target: '', value: mood[1] }); continue; }
    if (/\b(tell|make up|imagine)\b.*\bstory\b|\bspatiali[sz]e\b/.test(s)) { out.push({ op: 'story', target: '', value: '' }); continue; }
    if (/\b(clear|start over|erase|wipe)\b/.test(s) && !/\b(the|that)\b/.test(s)) { out.push({ op: 'clear', target: '', value: '' }); continue; }
    if ((m = s.match(/\b(?:add|draw|make|give me|get me|find me|put|create|bring|i want)\b (?:a |an |some |the |another )?(.+?)(?:\b(?:next to|near|beside|by|under|on top of|on)\b (?:the |a )?(.+))?$/))) {
      const label = findLabel(m[1]);
      // "make the fish red" is not "add a fish": skip when it changes something
      const changes = MODIFIER.test(s) && /^(make|turn)\b/.test(s.replace(/^(please|can you|could you)\s+/, ''));
      if (label && !changes) {
        const near = m[2] ? findLabel(m[2]) : null;
        out.push({ op: 'add', target: near || '', value: label });
        continue;
      }
    }
    if (/\b(remove|delete|get rid of|throw away|kill)\b/.test(s)) { out.push({ op: 'remove', target: findTarget(s), value: '' }); continue; }
    if (/\b(bigger|larger|grow|huge|giant)\b/.test(s)) { out.push({ op: 'grow', target: findTarget(s), value: /\b(huge|giant)\b/.test(s) ? '2.2' : '1.5' }); continue; }
    if (/\b(smaller|shrink|tiny|little)\b/.test(s)) { out.push({ op: 'grow', target: findTarget(s), value: /\btiny\b/.test(s) ? '0.45' : '0.66' }); continue; }
    if ((m = s.match(/\b(red|yellow|blue|green|purple|white|pink|orange|black|brown|gold|grey|gray)\b/))) { out.push({ op: 'color', target: findTarget(s), value: COLOURS[m[1]] }); continue; }
    if (/\b(move|go|push|pull|send|slide)\b/.test(s) && (m = s.match(/\b(left|right|up|higher|down|lower|closer|nearer|forward|farther|further|back|away)\b/))) { out.push({ op: 'move', target: findTarget(s), value: DIRS[m[1]] }); continue; }
    if ((m = s.match(/\b(fly|swim|walk|run|jump|bounce|dance|spin|turn|sway|drive)\b/))) { out.push({ op: 'motion', target: findTarget(s), value: MOTIONS[m[1]] }); continue; }
  }
  return out;
}

// ── doing ────────────────────────────────────────────────────────────────────
const targets = (t) => {
  const list = drawn();
  if (!list.length) return [];
  if (!t || t === 'last') return [list[list.length - 1]];
  if (t === 'all') return list;
  return list.filter((o) => o.label === t);
};

export function run(actions) {
  const { W, H } = worldSize();
  const said = [];
  for (const a of actions.slice(0, 6)) {
    const op = a.op, v = String(a.value || '');
    if (op === 'add') {   // (switched off: only what people draw is on screen)
      app.pill('🎙  Draw it, and it joins the story'); continue;
      const label = allLabels().includes(v) ? v : findLabel(v.replace(/_/g, ' '));
      if (!label) continue;
      const near = a.target ? drawn().filter((o) => o.label === a.target).pop() : null;
      const x = near ? near.home.x + (near.size * 0.9 + 60) * (Math.random() < 0.5 ? -1 : 1) : (Math.random() - 0.5) * W * 0.6;
      const z = near ? near.home.z + 40 : -100 - Math.random() * 200;
      const o = spawnModel(label, { x, y: floorY() + H * 0.3, z }, 110, CRAYONS[Math.floor(Math.random() * 5)]);
      o.added = false; o.voice = true;      // it counts as drawn: stories keep it
      placeAt(o, x, z);
      said.push('added ' + label.replace(/_/g, ' '));
    } else if (op === 'remove') {
      const ts = targets(a.target);
      for (const o of ts) removeObject(o);
      if (ts.length) said.push('removed');
    } else if (op === 'grow') {
      const k = Math.min(3, Math.max(0.3, parseFloat(v) || 1.5));
      const ts = targets(a.target);
      for (const o of ts) { o.userGrow = (o.userGrow || 1) * k; o.grow = Math.min(4, Math.max(0.3, (o.grow || 1) * k)); }
      if (ts.length) said.push(k > 1 ? 'bigger' : 'smaller');
    } else if (op === 'move') {
      const d = { left: [-1, 0, 0], right: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0], closer: [0, 0, 1], farther: [0, 0, -1] }[v];
      if (!d) continue;
      const ts = targets(a.target);
      for (const o of ts) {
        o.home.x += d[0] * W * 0.18; o.home.y += d[1] * H * 0.15; o.home.z += d[2] * 250;
        if (d[1]) o.place = 'stay';           // lifted or lowered by hand: stay there
      }
      if (ts.length) said.push('moved ' + v);
    } else if (op === 'color') {
      if (!/^#[0-9a-f]{6}$/i.test(v)) continue;
      const ts = targets(a.target);
      for (const o of ts) { const mv = o.voiceMove; o.col = v; setGuess(o, o.gi); if (mv) o.move = mv; }
      if (ts.length) said.push('recoloured');
    } else if (op === 'motion') {
      if (!['fly', 'swim', 'walk', 'bounce', 'spin', 'sway', 'drive'].includes(v)) continue;
      const ts = targets(a.target);
      for (const o of ts) {
        o.move = o.voiceMove = v;
        if (v === 'fly') { o.place = 'stay'; o.home.y = Math.max(o.home.y, floorY() + H * 0.35); }
      }
      if (ts.length) said.push(v);
    } else if (op === 'mood') {
      if (setMood(v)) said.push(v);
    } else if (op === 'story') {
      app.story(); said.push('story');
    } else if (op === 'clear') {
      app.clear(); said.push('cleared');
    }
  }
  if (said.length && !actions.some((a) => a.op === 'story')) app.pill('✦  ' + said.join(' · '));
  else if (!said.length) app.pill('🎙  I couldn’t find that in the scene');
}
