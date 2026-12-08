// ─────────────────────────────────────────────────────────────────────────────
// sounds.js — every drawing gets a voice.
//
// No sound files and no big AI sound model: each sound is SYNTHESISED live
// with the Web Audio API that's built into every browser. A few oscillators
// (pure tones, buzzy tones) and some noise (like radio static), shaped by
// filters and volume envelopes, are enough to make a chirp, a buzz, a roar,
// an engine or a splash. It costs almost nothing and works offline.
//
//   birth(label)    the sound when a drawing comes alive
//   ambient(label)  an occasional sound while it lives (a chirp now and then)
// ─────────────────────────────────────────────────────────────────────────────

let ac = null, master = null, noiseBuf = null;
export const sound = { on: true };

// Browsers only allow sound after a click, so this is called from a click.
export function unlockSound() {
  if (ac) { ac.resume(); return; }
  ac = new (window.AudioContext || window.webkitAudioContext)();
  master = ac.createGain();
  master.gain.value = 0.5;
  master.connect(ac.destination);
  // one second of white noise, reused by every noisy sound
  noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

// ── building blocks ──────────────────────────────────────────────────────────
const now = () => ac.currentTime;
// a volume envelope: quick rise, hold, fade out
function env(t0, attack, hold, release, peak = 0.3) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  g.gain.setValueAtTime(peak, t0 + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + release);
  g.connect(master);
  return g;
}
// a tone that slides from f0 to f1
function tone(t0, dur, f0, f1, type = 'sine', peak = 0.25, out = null) {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t0);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
  o.connect(out || env(t0, 0.01, dur * 0.3, dur * 0.7, peak));
  o.start(t0); o.stop(t0 + dur + 0.05);
  return o;
}
// filtered noise (wind, splash, roar, engine rumble)
function noise(t0, dur, freq, q = 1, type = 'bandpass', peak = 0.3, sweepTo = null) {
  const s = ac.createBufferSource();
  s.buffer = noiseBuf; s.loop = true;
  const f = ac.createBiquadFilter();
  f.type = type; f.frequency.setValueAtTime(freq, t0); f.Q.value = q;
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
  s.connect(f); f.connect(env(t0, Math.min(0.08, dur * 0.3), dur * 0.3, dur * 0.6, peak));
  s.start(t0); s.stop(t0 + dur + 0.1);
}
// a tone wobbling quickly (buzz, purr, rotor)
function wobble(t0, dur, f, rate, depth, type = 'sawtooth', peak = 0.12) {
  const o = ac.createOscillator(), lfo = ac.createOscillator(), lg = ac.createGain();
  o.type = type; o.frequency.value = f; lfo.frequency.value = rate; lg.gain.value = depth;
  lfo.connect(lg); lg.connect(o.frequency);
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = f * 6;
  o.connect(lp); lp.connect(env(t0, 0.05, dur * 0.6, dur * 0.4, peak));
  o.start(t0); lfo.start(t0); o.stop(t0 + dur + 0.1); lfo.stop(t0 + dur + 0.1);
}
const r = (a, b) => a + Math.random() * (b - a);

// ── the voices ───────────────────────────────────────────────────────────────
const V = {
  chirp(t) { for (let i = 0; i < 3; i++) tone(t + i * 0.09, 0.07, r(2600, 3400), r(4200, 5200), 'sine', 0.12); },
  tweet(t) { tone(t, 0.18, 1800, 3600, 'sine', 0.12); tone(t + 0.2, 0.12, 3200, 2200, 'sine', 0.1); },
  shimmer(t) { [0, 0.07, 0.14, 0.21].forEach((d, i) => tone(t + d, 0.5, 1568 * (1 + i * 0.25), 1568 * (1 + i * 0.25), 'sine', 0.05)); },
  buzz(t) { wobble(t, 0.9, r(190, 230), 28, 12, 'sawtooth', 0.07); },
  roar(t) { noise(t, 1.1, 300, 0.8, 'lowpass', 0.5, 120); tone(t, 1.0, 110, 55, 'sawtooth', 0.14); },
  bark(t) { for (const d of [0, 0.22]) { tone(t + d, 0.12, 520, 260, 'square', 0.1); noise(t + d, 0.1, 900, 2, 'bandpass', 0.15); } },
  meow(t) { const o = tone(t, 0.6, 500, 750, 'sawtooth', 0.0001); o.disconnect(); const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 4; f.frequency.setValueAtTime(700, t); f.frequency.linearRampToValueAtTime(1400, t + 0.25); f.frequency.linearRampToValueAtTime(800, t + 0.6); o.connect(f); f.connect(env(t, 0.05, 0.3, 0.3, 0.2)); },
  moo(t) { const o = tone(t, 1.0, 140, 115, 'sawtooth', 0.0001); o.disconnect(); const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(300, t); f.frequency.linearRampToValueAtTime(900, t + 0.4); f.frequency.linearRampToValueAtTime(400, t + 1); o.connect(f); f.connect(env(t, 0.1, 0.5, 0.4, 0.25)); },
  neigh(t) { wobble(t, 0.8, 600, 14, 120, 'sawtooth', 0.06); },
  squeak(t) { tone(t, 0.08, 3000, 4000, 'sine', 0.1); tone(t + 0.12, 0.08, 3200, 4200, 'sine', 0.08); },
  engine(t) { wobble(t, 1.2, 55, 18, 6, 'sawtooth', 0.12); noise(t, 1.2, 120, 1, 'lowpass', 0.2); },
  horn(t) { tone(t, 0.25, 392, 392, 'square', 0.07); tone(t, 0.25, 494, 494, 'square', 0.05); },
  chug(t) { for (let i = 0; i < 4; i++) noise(t + i * 0.18, 0.12, 500, 1.5, 'bandpass', 0.25); tone(t + 0.8, 0.4, 880, 860, 'triangle', 0.08); },
  whoosh(t) { noise(t, 1.2, 400, 0.7, 'bandpass', 0.25, 1600); },
  rotor(t) { wobble(t, 1.2, 70, 11, 20, 'square', 0.05); noise(t, 1.2, 200, 1, 'lowpass', 0.15); },
  bubbles(t) { for (let i = 0; i < 5; i++) tone(t + i * r(0.06, 0.14), 0.08, r(300, 500), r(900, 1400), 'sine', 0.08); },
  splash(t) { noise(t, 0.6, 2500, 0.6, 'highpass', 0.25, 800); },
  wind(t) { noise(t, 1.8, 500, 0.6, 'bandpass', 0.15, 900); },
  rustle(t) { for (let i = 0; i < 6; i++) noise(t + i * 0.05, 0.05, 4000, 1, 'highpass', 0.06); },
  sparkle(t) { for (let i = 0; i < 5; i++) tone(t + i * 0.07, 0.25, [1319, 1568, 1976, 2349, 2637][i], [1319, 1568, 1976, 2349, 2637][i], 'triangle', 0.05); },
  thunder(t) { noise(t, 1.6, 180, 0.7, 'lowpass', 0.6, 60); },
  crackle(t) { for (let i = 0; i < 8; i++) noise(t + r(0, 0.6), 0.02, r(1500, 4000), 3, 'bandpass', 0.2); },
  knock(t) { for (const d of [0, 0.15]) { tone(t + d, 0.08, 180, 90, 'sine', 0.3); noise(t + d, 0.04, 1200, 2, 'bandpass', 0.15); } },
  boing(t) { tone(t, 0.35, 180, 520, 'sine', 0.2); },
  strum(t) { [196, 247, 294, 392].forEach((f, i) => tone(t + i * 0.03, 1.2, f, f, 'triangle', 0.06)); },
  pop(t) { tone(t, 0.12, 400, 900, 'sine', 0.15); tone(t + 0.1, 0.5, 880, 880, 'triangle', 0.05); },
};

// which voice for which thing: [birth sound, ambient sound]
const VOICE = {};
const set = (labels, birth, amb = birth) => labels.split(' ').forEach((l) => (VOICE[l] = [birth, amb]));
set('bird duck parrot owl swan flamingo penguin', 'tweet', 'chirp');
set('butterfly angel', 'shimmer');
set('bee mosquito', 'buzz');
set('dragon lion tiger bear crocodile shark dinosaur', 'roar');
set('dog wolf', 'bark');
set('cat', 'meow');
set('cow', 'moo');
set('horse zebra camel', 'neigh');
set('mouse rabbit squirrel hedgehog', 'squeak');
set('car truck van pickup_truck police_car ambulance firetruck school_bus bus tractor bulldozer motorbike', 'horn', 'engine');
set('train', 'chug');
set('airplane flying_saucer rocket', 'whoosh');
set('helicopter', 'rotor');
set('fish whale dolphin octopus crab sea_turtle submarine', 'splash', 'bubbles');
set('sailboat speedboat canoe cruise_ship', 'splash', 'wind');
set('tree palm_tree bush flower house_plant grass leaf cactus', 'rustle', 'wind');
set('cloud rain tornado hurricane', 'wind');
set('lightning', 'thunder');
set('sun star snowflake rainbow moon diamond crown', 'sparkle');
set('candle campfire fireplace', 'crackle');
set('house barn church castle door', 'knock', 'knock');
set('basketball soccer_ball baseball apple frog kangaroo', 'boing');
set('guitar violin cello harp', 'strum');

let lastAmbient = 0;
function play(name) {
  if (!sound.on || !ac || ac.state !== 'running') return;
  (V[name] || V.pop)(now() + 0.02);
}
export function birth(label) { play((VOICE[label] || ['pop'])[0]); }
// returns true if it played (the caller then waits a while before the next)
export function ambient(label) {
  const v = VOICE[label];
  if (!v || !sound.on || !ac) return false;
  const t = performance.now();
  if (t - lastAmbient < 1800) return false;   // never more than one at a time
  lastAmbient = t;
  play(v[1]);
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// The living soundscape (3D mode)
//
// 1. Every object that MOVES has a continuous voice that follows its motion:
//    a flying saucer's whoosh rises and gets louder as it speeds up, a car's
//    engine pitch follows its speed, a crab's feet tick faster when it
//    scuttles, a tree's leaves hiss in the breeze. Each voice is panned left /
//    right to where the object is, and quieter when it is far away.
// 2. Story beats make one-off sounds: a bump thuds, a lid creaks open and
//    clunks shut, a toilet flushes when something dives in, a drill whirrs,
//    a hop boings, a celebration sparkles.
// Everything is still synthesised: no sound files.
// ─────────────────────────────────────────────────────────────────────────────

// what kind of motion voice each thing has
const LOOP = {};
const loopSet = (labels, kind) => labels.split(' ').forEach((l) => (LOOP[l] = kind));
loopSet('airplane flying_saucer rocket helicopter hot_air_balloon parachute dragon angel bird duck parrot owl swan flamingo bat butterfly', 'air');
loopSet('bee mosquito', 'buzz');
loopSet('car truck van pickup_truck police_car ambulance firetruck school_bus bus tractor bulldozer motorbike train bicycle skateboard', 'engine');
loopSet('crab lobster spider ant scorpion cat dog horse cow pig sheep lion tiger bear elephant giraffe zebra camel monkey panda mouse rabbit squirrel hedgehog raccoon penguin kangaroo frog snail snake', 'steps');
loopSet('fish whale shark dolphin octopus sea_turtle mermaid submarine sailboat speedboat canoe cruise_ship', 'water');
loopSet('tree palm_tree bush flower house_plant grass leaf cactus broccoli mushroom', 'leaves');
loopSet('ceiling_fan fan windmill drill saw', 'motor');

const voices = new Map();     // object → { kind, nodes…, last: {x,y}, step }

function makeLoop(kind) {
  const out = ac.createGain(); out.gain.value = 0;
  const pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
  if (pan) { out.connect(pan); pan.connect(master); } else out.connect(master);
  const v = { kind, out, pan, step: 0 };
  if (kind === 'air' || kind === 'leaves' || kind === 'water') {
    const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ac.createBiquadFilter();
    f.type = kind === 'leaves' ? 'highpass' : 'bandpass';
    f.frequency.value = kind === 'air' ? 500 : kind === 'leaves' ? 3500 : 350; f.Q.value = kind === 'air' ? 1.2 : 0.7;
    s.connect(f); f.connect(out); s.start(); v.src = s; v.f = f;
  } else if (kind === 'engine' || kind === 'buzz' || kind === 'motor') {
    const o = ac.createOscillator(); o.type = 'sawtooth';
    o.frequency.value = kind === 'engine' ? 48 : kind === 'buzz' ? 210 : 140;
    const lfo = ac.createOscillator(), lg = ac.createGain();
    lfo.frequency.value = kind === 'buzz' ? 28 : 14; lg.gain.value = kind === 'buzz' ? 12 : 5;
    lfo.connect(lg); lg.connect(o.frequency);
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = kind === 'engine' ? 300 : 1200;
    o.connect(f); f.connect(out); o.start(); lfo.start(); v.src = o; v.lfo = lfo; v.f = f; v.osc = o;
  }
  return v;
}
function stopLoop(v) {
  try { v.out.gain.setTargetAtTime(0, now(), 0.1); setTimeout(() => { v.src?.stop(); v.lfo?.stop(); v.out.disconnect(); }, 600); } catch { /* already gone */ }
}

// called every frame with the 3D objects; W = screen width (for panning)
export function soundscape(objs, W, dt) {
  if (!ac || ac.state !== 'running' || !sound.on || dt <= 0) {
    for (const v of voices.values()) v.out.gain.setTargetAtTime(0, ac ? now() : 0, 0.2);
    return;
  }
  // only the 6 nearest moving things get a voice (keeps it light and clear)
  const live = objs.filter((o) => LOOP[o.label] && o.holder).sort((a, b) => b.holder.position.z - a.holder.position.z).slice(0, 6);
  for (const [o, v] of voices) if (!live.includes(o)) { stopLoop(v); voices.delete(o); }
  const t = now();
  for (const o of live) {
    let v = voices.get(o);
    if (!v) { v = makeLoop(LOOP[o.label]); voices.set(o, v); }
    const p = o.holder.position;
    const sp = v.last ? Math.hypot(p.x - v.last.x, p.y - v.last.y, p.z - v.last.z) / dt : 0;   // px per second
    v.last = { x: p.x, y: p.y, z: p.z };
    v.speed = (v.speed || 0) + (sp - (v.speed || 0)) * Math.min(1, dt * 4);
    const near = Math.max(0.15, Math.min(1, 1 + p.z / 1200));        // quieter far back
    const fast = Math.min(1, v.speed / 260);
    if (v.pan) v.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, p.x / (W / 2))), t, 0.1);
    let g = 0;
    switch (v.kind) {
      case 'air': g = 0.02 + fast * 0.16; v.f.frequency.setTargetAtTime(350 + v.speed * 4, t, 0.1); break;
      case 'engine': g = 0.03 + fast * 0.06; v.osc.frequency.setTargetAtTime(42 + v.speed * 0.25, t, 0.1); break;
      case 'buzz': g = 0.03 + fast * 0.04; break;
      case 'motor': g = (o.spinBoost || 1) > 1 ? 0.08 : 0.0; v.osc.frequency.setTargetAtTime((o.spinBoost || 1) > 1 ? 420 : 140, t, 0.05); break;
      case 'leaves': g = 0.012; break;
      case 'water': g = 0.02 + fast * 0.05; if (Math.random() < dt * (0.3 + fast * 2)) V.bubbles(t + 0.01); break;
      case 'steps': {   // little feet: a tick per step, faster when it hurries
        v.step += dt * (1 + v.speed / 40);
        if (v.speed > 6 && v.step > 1) { v.step = 0; const b = ac.createBufferSource(); b.buffer = noiseBuf; const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = o.label === 'crab' || o.label === 'spider' || o.label === 'ant' ? 4200 : 900; f.Q.value = 3; const e = ac.createGain(); e.gain.setValueAtTime(0.25 * near, t); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.05); b.connect(f); f.connect(e); e.connect(v.out); b.start(t); b.stop(t + 0.06); }
        g = 1; break;   // (the ticks carry their own volume)
      }
    }
    v.out.gain.setTargetAtTime(g * near, t, 0.15);
  }
}

// one-off sounds for the story's beats
const EXTRA = {
  flush(t) { noise(t, 1.6, 900, 0.6, 'lowpass', 0.4, 180); for (let i = 0; i < 6; i++) tone(t + 0.3 + i * 0.12, 0.1, r(200, 320), r(500, 800), 'sine', 0.06); },
  creak(t) { wobble(t, 0.5, 260, 9, 40, 'sawtooth', 0.04); },
  clunk(t) { tone(t, 0.12, 140, 70, 'sine', 0.3); noise(t, 0.06, 700, 2, 'bandpass', 0.15); },
  thud(t) { tone(t, 0.18, 120, 50, 'sine', 0.35); noise(t, 0.08, 400, 1, 'lowpass', 0.25); },
  whirr(t) { wobble(t, 2.2, 520, 40, 25, 'sawtooth', 0.05); },
  rattle(t) { for (let i = 0; i < 10; i++) noise(t + i * 0.06, 0.03, r(1500, 3000), 4, 'bandpass', 0.12); },
  dive(t) { noise(t, 0.9, 1800, 1, 'bandpass', 0.2, 300); },
  snore(t) { noise(t, 1.2, 300, 2, 'bandpass', 0.12, 180); },
  grow(t) { tone(t, 0.5, 220, 660, 'triangle', 0.08); },
  shrink(t) { tone(t, 0.5, 660, 220, 'triangle', 0.08); },
};
export function actSound(action, label, targetLabel) {
  if (!sound.on || !ac || ac.state !== 'running') return;
  const t = now() + 0.02, has = (l) => label === l || targetLabel === l;
  const play1 = (n) => (EXTRA[n] || V[n])?.(t);
  switch (action) {
    case 'enter': play1('dive'); if (has('toilet') || has('bathtub')) setTimeout(() => EXTRA.flush(now()), 900); else setTimeout(() => V.splash(now()), 900); break;
    case 'open': play1('creak'); break;
    case 'close': play1('clunk'); break;
    case 'bump': setTimeout(() => EXTRA.thud(now()), 650); break;
    case 'spin': play1(LOOP[label] === 'engine' ? 'engine' : 'whirr'); break;
    case 'shake': play1(label === 'toilet' ? 'flush' : 'rattle'); break;
    case 'hop': play1('boing'); break;
    case 'celebrate': play1('sparkle'); break;
    case 'sleep': play1('snore'); break;
    case 'grow': case 'shrink': play1(action); break;
    case 'approach': case 'chase': case 'flee': case 'circle': case 'hover_over': {
      const own = VOICE[label]; if (own && Math.random() < 0.6) play1(own[1]); break;   // it calls out as it goes
    }
    case 'nod': default: break;
  }
}
