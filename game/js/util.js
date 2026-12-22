// Lantern GP — shared numeric helpers and the seeded random generator.
// Every random draw in the game (item roulette, AI choices, particles) comes from a
// createRng stream, so a fixed seed replays an identical race and identical shot poses.

export const TAU = Math.PI * 2;

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Smooth 0..1 ramp between two edges (either edge may be larger than the other). */
export function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Wrap an angle to (-PI, PI]. */
export function wrapAngle(angle) {
  let a = angle % TAU;
  if (a > Math.PI) a -= TAU;
  else if (a <= -Math.PI) a += TAU;
  return a;
}

/** Shortest signed rotation from angle `from` to angle `to`. */
export function angleDelta(from, to) {
  return wrapAngle(to - from);
}

/** Frame-rate independent exponential approach. */
export function damp(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

/** mulberry32: a tiny fast generator returning floats in [0, 1). */
export function createRng(seed) {
  let state = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * next());
  next.chance = (p) => next() < p;
  next.pick = (list) => list[Math.floor(next() * list.length)];
  /** Pick a key from { key: weight } with probability proportional to weight. */
  next.weighted = (weights) => {
    let total = 0;
    for (const key of Object.keys(weights)) total += Math.max(0, weights[key]);
    let roll = next() * total;
    for (const key of Object.keys(weights)) {
      roll -= Math.max(0, weights[key]);
      if (roll <= 0) return key;
    }
    return Object.keys(weights)[0];
  };
  return next;
}

/** Parse #rrggbb into [r, g, b] (0..255). */
export function hexRgb(hex) {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(v, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Lighten (amt > 0) or darken (amt < 0) a #rrggbb colour; returns a css rgb() string. */
export function shade(hex, amt) {
  const [r, g, b] = hexRgb(hex);
  const t = amt < 0 ? 0 : 255;
  const k = Math.abs(amt);
  const mix = (c) => Math.round(c + (t - c) * k);
  return `rgb(${mix(r)},${mix(g)},${mix(b)})`;
}

/** A #rrggbb colour with an alpha channel as rgba(). */
export function alpha(hex, a) {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
