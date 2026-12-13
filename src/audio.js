// Sons sintetizados na hora com Web Audio (zero arquivos para baixar).
// Se existir um arquivo em assets/sfx/<nome>.mp3 ele é usado no lugar.
let ctx = null, master = null, comp = null;
const buffers = {};
const FILES = ['reload', 'hit', 'jump', 'land', 'click']; // os outros são sintetizados

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 4;
  master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(comp).connect(ctx.destination);
  for (const n of FILES) {
    fetch(`./assets/sfx/${n}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then((b) => ctx.decodeAudioData(b)).then((buf) => { buffers[n] = buf; }).catch(() => {});
  }
}

export function setVolume(v) { if (master) master.gain.value = v; }

let noiseBuf = null;
function noise() {
  if (noiseBuf) return noiseBuf;
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.6, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

// saída com volume/pan pela posição (opcional)
function out(vol, pan = 0) {
  const g = ctx.createGain(); g.gain.value = vol;
  if (pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p).connect(master);
  } else g.connect(master);
  return g;
}

function env(g, t, a, d, peak = 1) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}

function noiseHit(dest, t, dur, type, freq, q = 0.7, peak = 1, a = 0.002) {
  const s = ctx.createBufferSource(); s.buffer = noise();
  s.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  env(g, t, a, dur, peak);
  s.connect(f).connect(g).connect(dest);
  s.start(t, Math.random() * 0.3); s.stop(t + a + dur + 0.05);
}

function tone(dest, t, f0, f1, dur, type = 'sine', peak = 1) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  const g = ctx.createGain();
  env(g, t, 0.003, dur, peak);
  o.connect(g).connect(dest);
  o.start(t); o.stop(t + dur + 0.05);
}

function file(name, vol, pan, rate = 1) {
  const b = buffers[name];
  if (!b) return false;
  const s = ctx.createBufferSource(); s.buffer = b;
  s.playbackRate.value = rate * (0.95 + Math.random() * 0.1);
  s.connect(out(vol, pan)); s.start();
  return true;
}

// dist: distância em metros (0 = eu); pan: -1 esquerda … 1 direita
export function play(name, { dist = 0, pan = 0, vol = 1 } = {}) {
  if (!ctx || ctx.state !== 'running') return;
  const att = dist > 0 ? Math.min(1, 6 / (dist + 4)) : 1;
  const v = vol * att;
  if (v < 0.02) return;
  if (file(name, v, pan)) return;
  const t = ctx.currentTime;
  const o = out(v, pan);
  switch (name) {
    case 'shot': {
      // estalo + corpo grave + cauda
      noiseHit(o, t, 0.05, 'highpass', 2500, 0.5, 0.9);
      noiseHit(o, t, 0.16, 'lowpass', 1400, 0.8, 1.0);
      tone(o, t, 150, 45, 0.12, 'sine', 1.0);
      noiseHit(o, t + 0.02, dist > 10 ? 0.5 : 0.28, 'bandpass', 600, 0.6, 0.25, 0.01);
      break;
    }
    case 'reload':
      noiseHit(o, t, 0.04, 'bandpass', 3000, 3, 0.6);
      noiseHit(o, t + 0.55, 0.05, 'bandpass', 1800, 3, 0.7);
      noiseHit(o, t + 1.35, 0.03, 'bandpass', 4000, 4, 0.7);
      noiseHit(o, t + 1.45, 0.06, 'bandpass', 2200, 4, 0.8);
      break;
    case 'step':
      noiseHit(o, t, 0.06, 'bandpass', 900 + Math.random() * 400, 1.2, 0.35);
      break;
    case 'jump':
      noiseHit(o, t, 0.08, 'bandpass', 700, 1, 0.3);
      break;
    case 'land':
      noiseHit(o, t, 0.12, 'lowpass', 500, 0.8, 0.7);
      tone(o, t, 90, 40, 0.1, 'sine', 0.5);
      break;
    case 'slide':
      noiseHit(o, t, 0.6, 'bandpass', 1300, 0.6, 0.35, 0.03);
      break;
    case 'hit':
      tone(o, t, 1800, 1500, 0.05, 'square', 0.18);
      break;
    case 'kill':
      tone(o, t, 900, 900, 0.08, 'triangle', 0.35);
      tone(o, t + 0.08, 1350, 1350, 0.14, 'triangle', 0.35);
      break;
    case 'hurt':
      tone(o, t, 220, 110, 0.15, 'sawtooth', 0.25);
      noiseHit(o, t, 0.1, 'lowpass', 800, 0.8, 0.5);
      break;
    case 'click':
      tone(o, t, 1200, 900, 0.03, 'square', 0.15);
      break;
    case 'empty':
      noiseHit(o, t, 0.02, 'bandpass', 3500, 5, 0.5);
      break;
  }
}
