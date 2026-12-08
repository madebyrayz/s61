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
