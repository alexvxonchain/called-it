// Printer sounds, synthesized with WebAudio (no files): a stepper motor hum, a tick per paper step, a tear, a stamp.
// Off until the person turns it on, and browsers only allow audio after a click anyway.
let ctx = null;
let on = false;

export const soundOn = () => on;
export function setSound(v) {
  on = v;
  if (v && !ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx && ctx.state === 'suspended') ctx.resume();
  try { localStorage.setItem('calledit-sound', v ? '1' : '0'); } catch {}
}

function noise(len, fade = true) {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (fade ? 1 - i / d.length : 1);
  return b;
}

// One tick per paper step, in time with the CSS steps() animation, over a low motor hum.
export function printSound(dur = 2.6, steps = 36, vol = 1) {
  if (!on || !ctx) return;
  const t0 = ctx.currentTime + 0.02, tick = noise(0.05);
  for (let i = 0; i < steps; i++) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = tick;
    f.type = 'bandpass'; f.frequency.value = 2200 + Math.random() * 1200; f.Q.value = 2.5;
    g.gain.value = 0.16 * vol;
    s.connect(f).connect(g).connect(ctx.destination);
    s.start(t0 + (i * dur) / steps);
  }
  const o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
  o.type = 'sawtooth'; o.frequency.value = 96;
  lp.type = 'lowpass'; lp.frequency.value = 280;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(0.045 * vol, t0 + 0.06);
  g.gain.setValueAtTime(0.045 * vol, t0 + dur - 0.12);
  g.gain.linearRampToValueAtTime(0, t0 + dur);
  o.connect(lp).connect(g).connect(ctx.destination);
  o.start(t0); o.stop(t0 + dur + 0.05);
}

export function tearSound(vol = 1) {
  if (!on || !ctx) return;
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t0 = ctx.currentTime;
  s.buffer = noise(0.32);
  f.type = 'highpass'; f.frequency.setValueAtTime(1800, t0); f.frequency.linearRampToValueAtTime(5200, t0 + 0.3);
  g.gain.value = 0.22 * vol;
  s.connect(f).connect(g).connect(ctx.destination);
  s.start(t0);
}

export function stampSound() {
  if (!on || !ctx) return;
  const t0 = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(150, t0); o.frequency.exponentialRampToValueAtTime(40, t0 + 0.18);
  g.gain.setValueAtTime(0.5, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.25);
  o.connect(g).connect(ctx.destination);
  o.start(t0); o.stop(t0 + 0.26);
  const s = ctx.createBufferSource(), sg = ctx.createGain();
  s.buffer = noise(0.08); sg.gain.value = 0.25;
  s.connect(sg).connect(ctx.destination);
  s.start(t0);
}
