// Lantern GP — audio.js
// Every sound is synthesized at runtime with the Web Audio API: no samples, no files. A
// two-oscillator engine hum follows the player's speed, and short oscillator/noise envelopes
// voice the countdown, pickups, item uses, drift tiers, bumps, splashes, spins, shields and the
// finish fanfare. The context is only created on the first user gesture, and everything is
// wrapped so a blocked or missing AudioContext simply means a silent game.
import { clamp } from './util.js';

const ENGINE_BASE = 48;
const ENGINE_RANGE = 118;

export function createAudio() {
  let ac = null;
  let master = null;
  let noiseBuffer = null;
  let engine = null;
  let muted = false;
  let engineTarget = 0;

  function ensure() {
    if (ac) return ac;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
      // one second of white noise, reused by every percussive/whoosh voice
      noiseBuffer = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      buildEngine();
    } catch {
      ac = null;
    }
    return ac;
  }

  function buildEngine() {
    const osc1 = ac.createOscillator();
    osc1.type = 'sawtooth';
    const osc2 = ac.createOscillator();
    osc2.type = 'triangle';
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 2.2;
    const gain = ac.createGain();
    gain.gain.value = 0;
    const lfo = ac.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 7;
    const lfoGain = ac.createGain();
    lfoGain.gain.value = 4;
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    osc1.start();
    osc2.start();
    lfo.start();
    engine = { osc1, osc2, filter, gain };
  }

  /** Create/resume the audio context (call from a click or key press). */
  function unlock() {
    const a = ensure();
    if (a && a.state === 'suspended') a.resume().catch(() => {});
  }

  function tone(freq, dur, opts = {}) {
    if (!ac || ac.state !== 'running') return;
    const { type = 'sine', vol = 0.16, slideTo = null, delay = 0, attack = 0.008 } = opts;
    const t0 = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (slideTo !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  function noise(dur, opts = {}) {
    if (!ac || ac.state !== 'running' || !noiseBuffer) return;
    const { vol = 0.14, freq = 900, q = 0.9, type = 'bandpass', slideTo = null, delay = 0, attack = 0.01 } = opts;
    const t0 = ac.currentTime + delay;
    const src = ac.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const filter = ac.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t0);
    if (slideTo !== null) filter.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t0 + dur);
    filter.Q.value = q;
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  function chord(notes, dur, opts = {}) {
    notes.forEach((f, i) => tone(f, dur, { ...opts, delay: (opts.delay ?? 0) + (opts.stagger ?? 0) * i }));
  }

  /** Play a named effect; `x, y` is where it happened (used only to keep far events softer). */
  function play(name, x = 0, y = 0) {
    if (!ac || ac.state !== 'running') return;
    const far = name.endsWith('Far');
    const base = far ? name.slice(0, -3) : name;
    const k = far ? 0.42 : 1;
    switch (base) {
      case 'beep':
        tone(440, 0.18, { type: 'square', vol: 0.12 });
        break;
      case 'goBeep':
        tone(880, 0.5, { type: 'square', vol: 0.14 });
        tone(1320, 0.5, { type: 'triangle', vol: 0.08 });
        break;
      case 'pickup':
        chord([784, 988, 1319], 0.16, { type: 'triangle', vol: 0.13 * k, stagger: 0.055 });
        noise(0.12, { vol: 0.05 * k, freq: 2600, q: 1.2 });
        break;
      case 'itemReady':
        chord([1047, 1568], 0.14, { type: 'triangle', vol: 0.11, stagger: 0.06 });
        break;
      case 'tierUp':
        tone(620, 0.09, { type: 'square', vol: 0.06, slideTo: 880 });
        break;
      case 'miniTurbo':
        tone(260, 0.34, { type: 'sawtooth', vol: 0.12 * k, slideTo: 900 });
        noise(0.34, { vol: 0.1 * k, freq: 700, slideTo: 3000, q: 0.8 });
        break;
      case 'boost':
        tone(170, 0.55, { type: 'sawtooth', vol: 0.13 * k, slideTo: 560 });
        noise(0.55, { vol: 0.15 * k, freq: 500, slideTo: 3400, q: 0.7 });
        break;
      case 'shield':
        chord([659, 988, 1319], 0.55, { type: 'triangle', vol: 0.12 * k, stagger: 0.02 });
        tone(1760, 0.6, { type: 'sine', vol: 0.07 * k });
        break;
      case 'umbrella':
        tone(430, 0.24, { type: 'triangle', vol: 0.14 * k, slideTo: 150 });
        noise(0.25, { vol: 0.1 * k, freq: 600, slideTo: 260, type: 'lowpass' });
        break;
      case 'plane':
        noise(0.48, { vol: 0.13 * k, freq: 900, slideTo: 2600, q: 1.6 });
        tone(950, 0.42, { type: 'sine', vol: 0.07 * k, slideTo: 1500 });
        break;
      case 'hit':
        tone(400, 0.5, { type: 'sawtooth', vol: 0.17 * k, slideTo: 65 });
        tone(210, 0.4, { type: 'square', vol: 0.09 * k, slideTo: 50 });
        noise(0.32, { vol: 0.17 * k, freq: 700, slideTo: 180, type: 'lowpass' });
        break;
      case 'shieldBlock':
        chord([1319, 1976], 0.28, { type: 'triangle', vol: 0.14 * k, stagger: 0.04 });
        noise(0.12, { vol: 0.08 * k, freq: 3200, q: 2 });
        break;
      case 'bump':
        tone(150, 0.14, { type: 'sine', vol: 0.2 * k, slideTo: 62 });
        noise(0.09, { vol: 0.12 * k, freq: 400, type: 'lowpass' });
        break;
      case 'splash':
        noise(0.6, { vol: 0.22 * k, freq: 1600, slideTo: 380, q: 0.6 });
        tone(520, 0.2, { type: 'sine', vol: 0.08 * k, slideTo: 240 });
        tone(680, 0.16, { type: 'sine', vol: 0.06 * k, slideTo: 320, delay: 0.12 });
        break;
      case 'respawn':
        chord([523, 784], 0.2, { type: 'triangle', vol: 0.1 * k, stagger: 0.07 });
        break;
      case 'gate':
        chord([988, 1319], 0.2, { type: 'triangle', vol: 0.12, stagger: 0.06 });
        break;
      case 'lap':
        chord([784, 1047, 1319], 0.2, { type: 'triangle', vol: 0.13, stagger: 0.07 });
        break;
      case 'finish':
        chord([523, 659, 784, 1047, 1319], 0.32, { type: 'triangle', vol: 0.16 * k, stagger: 0.09 });
        chord([523, 784, 1047], 0.9, { type: 'sine', vol: 0.1 * k, delay: 0.45 });
        noise(0.7, { vol: 0.1 * k, freq: 3200, q: 0.5, delay: 0.45 });
        break;
      default:
        break;
    }
  }

  /** Called every frame: the engine hum rises with the player's speed and fades when idle. */
  function updateEngine(speedRatio, active) {
    engineTarget = active ? 1 : 0;
    if (!ac || !engine || ac.state !== 'running') return;
    const t = ac.currentTime;
    const ratio = clamp(speedRatio, 0, 1.25);
    const base = ENGINE_BASE + ratio * ENGINE_RANGE;
    engine.osc1.frequency.setTargetAtTime(base, t, 0.06);
    engine.osc2.frequency.setTargetAtTime(base * 1.52, t, 0.06);
    engine.filter.frequency.setTargetAtTime(340 + ratio * 1500, t, 0.08);
    engine.gain.gain.setTargetAtTime(active ? 0.035 + ratio * 0.05 : 0, t, 0.1);
  }

  function setMuted(value) {
    muted = Boolean(value);
    if (ac && master) master.gain.setTargetAtTime(muted ? 0 : 0.5, ac.currentTime, 0.03);
  }

  function toggleMute() {
    setMuted(!muted);
    return muted;
  }

  return {
    unlock,
    play,
    updateEngine,
    toggleMute,
    setMuted,
    get muted() { return muted; },
  };
}
