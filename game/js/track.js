// Lantern GP — track.js
// The circuit itself: a closed-loop stone-paved spline with red/white kerbs, a river that
// crosses the loop under two wide bridges, four required checkpoint gates plus the narrow
// lantern-footbridge shortcut (its own gate, legal and checkpointed), the starting grid,
// and the ground painter that bakes the whole static circuit into one off-screen canvas.
import { clamp, lerp, smoothstep, wrapAngle } from './util.js';

export const TOTAL_LAPS = 3;

/** World bounds and the baked ground canvas size (world units, 1:1 pixels). */
export const WORLD = {
  width: 3600,
  height: 2600,
  bounds: { minX: 70, maxX: 3530, minY: 70, maxY: 2530 },
};

export const TRACK_STYLE = {
  halfWidth: 104,
  bridgeHalfWidth: 94,
  kerbWidth: 14,
  sampleSpacing: 8,
  shortcutHalfWidth: 46,
  shortcutBridgeHalfWidth: 38,
  shortcutSpacing: 7,
  riverHalfWidth: 84,
  riverSampleSpacing: 8,
  gridColumns: 2,
  gridRows: 4,
};

/** Control points of the closed loop, in map view (x right, y down). Index 0 is the start/finish line. */
export const MAIN_POINTS = [
  [1150, 428], [1480, 430], [1760, 450], [2000, 520], [2220, 660], [2440, 850],
  [2620, 1090], [2760, 1340], [2850, 1600], [2840, 1880], [2690, 2070], [2430, 2170],
  [2120, 2210], [1800, 2215], [1440, 2210], [1050, 2190], [700, 2120], [470, 1920],
  [340, 1640], [320, 1300], [360, 1000], [430, 760], [550, 590], [700, 480], [860, 432], [1010, 422],
];

/** The river winds across the infield from the left edge to the right edge. */
export const RIVER_POINTS = [
  [-200, 1640], [0, 1630], [350, 1585], [800, 1520], [1300, 1520], [1750, 1570],
  [2150, 1605], [2500, 1590], [2850, 1545], [3200, 1520], [3600, 1560],
];

/** Required checkpoint gates in travel order (index 0 is the start/finish line). */
export const GATE_DEFINITIONS = [
  { id: 'start', name: 'Start / Finish Arch', near: [1150, 428], span: 26 },
  { id: 'market', name: 'Market Straight', near: [1620, 436], span: 26 },
  { id: 'crossing', name: 'Bridge Crossing', near: [1640, 2212], span: 26 },
  { id: 'lantern', name: 'Lantern Bend', near: [322, 1330], span: 26 },
];

/** Control anchors for the narrow footbridge shortcut that splits the loop between the Market and Crossing gates. */
const SHORTCUT_SPLIT_NEAR = [2220, 660];
const SHORTCUT_MERGE_NEAR = [1800, 2215];
const SHORTCUT_FOOTBRIDGE_NEAR = [2370, 1585];

// ---------------------------------------------------------------- spline sampling

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

/** Dense polyline through every control point; `closed` loops the phantom end points around. */
function denseSpline(points, closed, steps = 26) {
  const out = [];
  const n = points.length;
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const p0 = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = closed ? points[(i + 1) % n] : points[Math.min(n - 1, i + 1)];
    const p3 = closed ? points[(i + 2) % n] : points[Math.min(n - 1, i + 2)];
    for (let j = 0; j < steps; j++) out.push(catmullRom(p0, p1, p2, p3, j / steps));
  }
  if (!closed) out.push(points[n - 1].slice());
  return out;
}

/** Resample a dense polyline to equal arc-length steps. */
function resample(dense, closed, spacing) {
  const m = dense.length;
  const segments = closed ? m : m - 1;
  const cum = new Float64Array(segments + 1);
  for (let i = 0; i < segments; i++) {
    const a = dense[i];
    const b = dense[closed ? (i + 1) % m : i + 1];
    cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const length = cum[segments];
  const divisions = Math.max(8, Math.round(length / spacing));
  const step = length / divisions;
  const count = closed ? divisions : divisions + 1;
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const s = closed && k === 0 ? 0 : Math.min(length, k * step);
    while (seg < segments - 1 && cum[seg + 1] < s) seg++;
    const a = dense[seg];
    const b = dense[closed ? (seg + 1) % m : seg + 1];
    const span = cum[seg + 1] - cum[seg];
    const f = span > 1e-9 ? (s - cum[seg]) / span : 0;
    xs[k] = lerp(a[0], b[0], f);
    ys[k] = lerp(a[1], b[1], f);
  }
  return { xs, ys, count, length, step, closed };
}

/** Tangents, right-hand normals (n points to the right of travel on screen) and signed curvature. */
function decoratePath(sampled) {
  const { xs, ys, count, closed, step, length } = sampled;
  const tx = new Float64Array(count);
  const ty = new Float64Array(count);
  const nx = new Float64Array(count);
  const ny = new Float64Array(count);
  const curv = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = closed ? (i - 1 + count) % count : Math.max(0, i - 1);
    const b = closed ? (i + 1) % count : Math.min(count - 1, i + 1);
    let dx = xs[b] - xs[a];
    let dy = ys[b] - ys[a];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    tx[i] = dx;
    ty[i] = dy;
    nx[i] = -dy;
    ny[i] = dx;
  }
  for (let i = 0; i < count; i++) {
    const a = closed ? (i - 1 + count) % count : Math.max(0, i - 1);
    const b = closed ? (i + 1) % count : Math.min(count - 1, i + 1);
    const span = closed ? 2 * step : Math.max(1e-6, (b - a) * step);
    curv[i] = wrapAngle(Math.atan2(ty[b], tx[b]) - Math.atan2(ty[a], tx[a])) / span;
  }
  return { x: xs, y: ys, n: count, tx, ty, nx, ny, curv, closed, spacing: step, length };
}

/** Nearest sample on a path; returns the nearest index and the local tangent/normal offsets. */
function nearestSample(path, x, y, hint = -1, window = 30) {
  const n = path.n;
  const closed = path.closed;
  let bestI = 0;
  let bestD = Infinity;
  let atEdge = false;
  const test = (i) => {
    const dx = x - path.x[i];
    const dy = y - path.y[i];
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  };
  if (hint >= 0 && hint < n) {
    let edge = -1;
    for (let k = -window; k <= window; k++) {
      if (closed) {
        test((hint + k + n * 4) % n);
      } else {
        const i = hint + k;
        if (i >= 0 && i < n) test(i);
      }
    }
    if (closed) {
      let raw = bestI - hint;
      raw -= Math.round(raw / n) * n;
      atEdge = Math.abs(raw) >= window - 1;
    } else {
      atEdge = Math.abs(bestI - hint) >= window - 1;
    }
  }
  if (hint < 0 || hint >= n || atEdge || bestD > (window * path.spacing * 0.9) ** 2) {
    bestD = Infinity;
    for (let i = 0; i < n; i++) test(i);
  }
  const dx = x - path.x[bestI];
  const dy = y - path.y[bestI];
  const lat = dx * path.nx[bestI] + dy * path.ny[bestI];
  const along = dx * path.tx[bestI] + dy * path.ty[bestI];
  return { i: bestI, lat, along, dx, dy };
}

function pointOnPath(path, i, offset = 0) {
  const idx = path.closed ? ((Math.round(i) % path.n) + path.n) % path.n : clamp(Math.round(i), 0, path.n - 1);
  return {
    x: path.x[idx] + path.nx[idx] * offset,
    y: path.y[idx] + path.ny[idx] * offset,
    tx: path.tx[idx],
    ty: path.ty[idx],
    nx: path.nx[idx],
    ny: path.ny[idx],
    i: idx,
  };
}

// ---------------------------------------------------------------- track construction

/**
 * Build the complete circuit: main loop, river, shortcut footbridge, gates, grid and racing line.
 * Everything is plain numbers derived from the control points above; no DOM needed.
 */
export function createTrack() {
  // The river first, because the loop's bridge widths and kerb rails depend on it.
  const riverDense = denseSpline(RIVER_POINTS, false, 22);
  const riverSampled = resample(riverDense, false, TRACK_STYLE.riverSampleSpacing);
  const river = decoratePath(riverSampled);
  river.halfWidth = TRACK_STYLE.riverHalfWidth;
  river.dense = riverDense;

  const mainDense = denseSpline(MAIN_POINTS, true, 28);
  const mainSampled = resample(mainDense, true, TRACK_STYLE.sampleSpacing);
  const main = decoratePath(mainSampled);
  main.dense = mainDense;
  const n = main.n;
  const spacing = main.spacing;

  // Distance from each main sample to the river centreline: drives bridge width and rails.
  main.riverDist = new Float64Array(n);
  main.onBridge = new Uint8Array(n);
  main.hw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let best = Infinity;
    for (let j = 0; j < river.n; j += 2) {
      const d = Math.hypot(main.x[i] - river.x[j], main.y[i] - river.y[j]);
      if (d < best) best = d;
    }
    main.riverDist[i] = best;
    const bridgeT = smoothstep(126, 74, best);
    main.hw[i] = lerp(TRACK_STYLE.halfWidth, TRACK_STYLE.bridgeHalfWidth, bridgeT);
    main.onBridge[i] = best < TRACK_STYLE.riverHalfWidth + 26 ? 1 : 0;
  }

  // Sources of the shortcut, on the main loop.
  const splitLoc = nearestSample(main, SHORTCUT_SPLIT_NEAR[0], SHORTCUT_SPLIT_NEAR[1], -1, 20);
  const mergeLoc = nearestSample(main, SHORTCUT_MERGE_NEAR[0], SHORTCUT_MERGE_NEAR[1], -1, 20);
  const split = splitLoc.i;
  const merge = mergeLoc.i;
  const A = pointOnPath(main, split, 0);
  const B = pointOnPath(main, merge, 0);

  // The footbridge control points: phantom ends continue the main straight, so the mouth of the
  // shortcut peels away and rejoins smoothly.
  const shortcutPoints = [
    [A.x - A.tx * 150, A.y - A.ty * 150],
    [A.x, A.y],
    [A.x + A.tx * 105 + A.nx * 24, A.y + A.ty * 105 + A.ny * 24],
    [2350, 880],
    [2400, 1100],
    [2405, 1330],
    [2370, 1585],
    [2325, 1830],
    [2250, 2030],
    [2135, 2160],
    [1995, 2220],
    [B.x, B.y],
    [B.x + B.tx * 150, B.y + B.ty * 150],
  ];
  const shortcutDense = denseSpline(shortcutPoints, false, 26);
  // Keep only the stretch from A to B (drop the phantom lead-in and lead-out by arc position).
  let startDense = 0;
  let endDense = shortcutDense.length - 1;
  let bestA = Infinity;
  let bestB = Infinity;
  for (let i = 0; i < shortcutDense.length; i++) {
    const dA = Math.hypot(shortcutDense[i][0] - A.x, shortcutDense[i][1] - A.y);
    if (dA < bestA) { bestA = dA; startDense = i; }
    if (i > startDense) {
      const dB = Math.hypot(shortcutDense[i][0] - B.x, shortcutDense[i][1] - B.y);
      if (dB < bestB) { bestB = dB; endDense = i; }
    }
  }
  const shortcutTrimmed = shortcutDense.slice(startDense, endDense + 1);
  const shortcutSampled = resample(shortcutTrimmed, false, TRACK_STYLE.shortcutSpacing);
  const shortcut = decoratePath(shortcutSampled);
  const sn = shortcut.n;
  shortcut.hw = new Float64Array(sn);
  shortcut.t = new Float64Array(sn);
  shortcut.riverDist = new Float64Array(sn);
  shortcut.onBridge = new Uint8Array(sn);
  shortcut.split = split;
  shortcut.merge = merge;
  shortcut.bridgeFrom = -1;
  shortcut.bridgeTo = -1;
  for (let j = 0; j < sn; j++) {
    shortcut.t[j] = j / (sn - 1);
    let best = Infinity;
    for (let r = 0; r < river.n; r += 2) {
      const d = Math.hypot(shortcut.x[j] - river.x[r], shortcut.y[j] - river.y[r]);
      if (d < best) best = d;
    }
    shortcut.riverDist[j] = best;
    const narrow = 1 - smoothstep(84, 150, best);
    shortcut.hw[j] = lerp(TRACK_STYLE.shortcutHalfWidth, TRACK_STYLE.shortcutBridgeHalfWidth, narrow);
    shortcut.onBridge[j] = best < river.halfWidth + 12 ? 1 : 0;
    if (shortcut.onBridge[j]) {
      if (shortcut.bridgeFrom < 0) shortcut.bridgeFrom = j;
      shortcut.bridgeTo = j;
    }
  }

  // Required gates, measured by nearest main sample to each anchor.
  const gates = GATE_DEFINITIONS.map((def, id) => {
    const loc = nearestSample(main, def.near[0], def.near[1], -1, 20);
    const i = loc.i;
    const span = main.hw[i] + def.span;
    return {
      id, id,
      index: id,
      name: def.name,
      i,
      s: i * spacing,
      cx: main.x[i],
      cy: main.y[i],
      ax: main.x[i] - main.nx[i] * span,
      ay: main.y[i] - main.ny[i] * span,
      bx: main.x[i] + main.nx[i] * span,
      by: main.y[i] + main.ny[i] * span,
      span,
      nx: main.nx[i],
      ny: main.ny[i],
    };
  });

  // The shortcut's own checkpoint on the footbridge deck.
  const footLoc = nearestSample(shortcut, SHORTCUT_FOOTBRIDGE_NEAR[0], SHORTCUT_FOOTBRIDGE_NEAR[1], -1, 20);
  const fi = footLoc.i;
  const footSpan = shortcut.hw[fi] + 14;
  const shortcutGate = {
    id: 'footbridge',
    index: -1,
    name: 'Lantern Footbridge',
    i: fi,
    t: shortcut.t[fi],
    cx: shortcut.x[fi],
    cy: shortcut.y[fi],
    ax: shortcut.x[fi] - shortcut.nx[fi] * footSpan,
    ay: shortcut.y[fi] - shortcut.ny[fi] * footSpan,
    bx: shortcut.x[fi] + shortcut.nx[fi] * footSpan,
    by: shortcut.y[fi] + shortcut.ny[fi] * footSpan,
    span: footSpan,
  };

  // Starting grid: 4 rows of 2 karts behind the arch, pole closest to the line.
  const grid = [];
  const rows = TRACK_STYLE.gridRows;
  const cols = TRACK_STYLE.gridColumns;
  for (let slot = 0; slot < rows * cols; slot++) {
    const row = Math.floor(slot / cols);
    const col = slot % cols;
    const back = 86 + row * 64 + col * 12;
    let idx = Math.round((-back / spacing + n)) % n;
    idx = ((idx % n) + n) % n;
    const side = col === 0 ? -1 : 1;
    const lat = side * 42;
    grid.push({
      slot,
      i: idx,
      s: idx * spacing,
      x: main.x[idx] + main.nx[idx] * lat,
      y: main.y[idx] + main.ny[idx] * lat,
      lat,
      heading: Math.atan2(main.ty[idx], main.tx[idx]),
    });
  }

  // Racing line: a smoothed, signed-curvature apex line for the AI (lateral offset along n).
  const smoothed = new Float64Array(n);
  const win = 20;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let k = -win; k <= win; k++) {
      const w = 1 - Math.abs(k) / (win + 1);
      sum += main.curv[(i + k + n) % n] * w;
      count += w;
    }
    smoothed[i] = sum / count;
  }
  const lineGain = 9800;
  const lineMax = 44;
  const racingLine = new Float64Array(n);
  for (let i = 0; i < n; i++) racingLine[i] = clamp(smoothed[i] * lineGain, -lineMax, lineMax);

  const track = {
    world: WORLD,
    laps: TOTAL_LAPS,
    spacing,
    length: n * spacing,
    n,
    x: main.x, y: main.y, tx: main.tx, ty: main.ty, nx: main.nx, ny: main.ny,
    curv: main.curv, hw: main.hw, riverDist: main.riverDist, onBridge: main.onBridge,
    main, river, shortcut, gates, shortcutGate, grid, racingLine,
    pointAt(s, offset = 0) {
      const wrapS = ((s % track.length) + track.length) % track.length;
      const f = wrapS / spacing;
      const i0 = Math.floor(f) % n;
      const i1 = (i0 + 1) % n;
      const k = f - Math.floor(f);
      const x = lerp(main.x[i0], main.x[i1], k);
      const y = lerp(main.y[i0], main.y[i1], k);
      const tx0 = lerp(main.tx[i0], main.tx[i1], k);
      const ty0 = lerp(main.ty[i0], main.ty[i1], k);
      const tl = Math.hypot(tx0, ty0) || 1;
      const tx = tx0 / tl;
      const ty = ty0 / tl;
      return { x: x + -ty * offset, y: y + tx * offset, tx, ty, nx: -ty, ny: tx };
    },
    /**
     * Locate a point against the main loop and the shortcut. `hints` ({main, short, river}) carry the
     * previous nearest indices so the common case is a short local search; the result names the
     * surface the point is on: 'stone', 'off' (grass/plaza) or 'water'.
     */
    locate(x, y, hints = {}) {
      const m = nearestSample(main, x, y, hints.main ?? -1, 30);
      const sLoc = nearestSample(shortcut, x, y, hints.short ?? -1, 22);
      // "on" needs the nearest sample to be truly beside the point, not merely far along its normal
      const mainOn = Math.abs(m.lat) <= main.hw[m.i] + 1.5 && Math.abs(m.along) <= spacing * 0.8;
      const shortOn = Math.abs(sLoc.lat) <= shortcut.hw[sLoc.i] + 1.5 && Math.abs(sLoc.along) <= shortcut.spacing * 0.8;
      let riverDist = Infinity;
      let riverI = -1;
      if (!mainOn && !shortOn) {
        const r = nearestSample(river, x, y, hints.river ?? -1, 34);
        riverI = r.i;
        riverDist = Math.hypot(r.dx, r.dy);
      }
      const surface = mainOn || shortOn ? 'stone' : riverDist < river.halfWidth ? 'water' : 'off';
      return {
        mainI: m.i, mainLat: m.lat, mainOn,
        shortI: sLoc.i, shortLat: sLoc.lat, shortOn,
        onBridge: mainOn && main.onBridge[m.i] === 1,
        surface, riverDist, riverI,
      };
    },
    /** Shortest distance from a point to the river centreline (full scan; setup and camera use). */
    riverDistance(x, y) {
      let best = Infinity;
      for (let j = 0; j < river.n; j += 2) {
        const d = Math.hypot(x - river.x[j], y - river.y[j]);
        if (d < best) best = d;
      }
      return best;
    },
    /** Nearest main sample to an arbitrary point (full scan). */
    nearestMain(x, y) {
      return nearestSample(main, x, y, -1, 0).i;
    },
  };
  return track;
}

/**
 * True when the segment p0→p1 crosses the gate segment a→b. Gate spans are short and karts move a
 * few units per physics step, so an orientation test is exact and cheap.
 */
export function crossesGate(px, py, x, y, gate) {
  const r1 = (x - px) * (gate.ay - py) - (y - py) * (gate.ax - px);
  const r2 = (x - px) * (gate.by - py) - (y - py) * (gate.bx - px);
  if ((r1 > 0 && r2 > 0) || (r1 < 0 && r2 < 0)) return false;
  const r3 = (gate.bx - gate.ax) * (py - gate.ay) - (gate.by - gate.ay) * (px - gate.ax);
  const r4 = (gate.bx - gate.ax) * (y - gate.ay) - (gate.by - gate.ay) * (x - gate.ax);
  if ((r3 > 0 && r4 > 0) || (r3 < 0 && r4 < 0)) return false;
  // Collinear or touching is not a crossing; require the two ends to straddle.
  return r1 !== r2 && r3 !== r4;
}

// ---------------------------------------------------------------- static ground painting

/** Small deterministic hash in [0, 1) for texture scatter inside the baked canvas. */
function hash01(a, b = 0) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function traceMainLoop(ctx, track) {
  ctx.beginPath();
  for (let i = 0; i < track.n; i++) {
    if (i === 0) ctx.moveTo(track.x[i], track.y[i]);
    else ctx.lineTo(track.x[i], track.y[i]);
  }
  ctx.closePath();
}

function traceOffsetLoop(ctx, track, offsetFn) {
  ctx.beginPath();
  for (let i = 0; i < track.n; i++) {
    const off = offsetFn(i);
    const x = track.x[i] + track.nx[i] * off;
    const y = track.y[i] + track.ny[i] * off;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function ribbonLoopPath(ctx, track, inner, outer) {
  const n = track.n;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const off = typeof inner === 'function' ? inner(i) : inner;
    const x = track.x[i] + track.nx[i] * off;
    const y = track.y[i] + track.ny[i] * off;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  for (let i = n - 1; i >= 0; i--) {
    const off = typeof outer === 'function' ? outer(i) : outer;
    ctx.lineTo(track.x[i] + track.nx[i] * off, track.y[i] + track.ny[i] * off);
  }
  ctx.closePath();
}

function traceOpenPath(ctx, path) {
  ctx.beginPath();
  for (let i = 0; i < path.n; i++) {
    if (i === 0) ctx.moveTo(path.x[i], path.y[i]);
    else ctx.lineTo(path.x[i], path.y[i]);
  }
}

function traceOpenOffset(ctx, path, offsetFn) {
  ctx.beginPath();
  for (let i = 0; i < path.n; i++) {
    const off = offsetFn(i);
    const x = path.x[i] + path.nx[i] * off;
    const y = path.y[i] + path.ny[i] * off;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function ribbonOpenPath(ctx, path, inner, outer) {
  const n = path.n;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const off = typeof inner === 'function' ? inner(i) : inner;
    const x = path.x[i] + path.nx[i] * off;
    const y = path.y[i] + path.ny[i] * off;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  for (let i = n - 1; i >= 0; i--) {
    const off = typeof outer === 'function' ? outer(i) : outer;
    ctx.lineTo(path.x[i] + path.nx[i] * off, path.y[i] + path.ny[i] * off);
  }
  ctx.closePath();
}

/**
 * Paint the dark night-market ground and the river: deep navy earth with a soft teal radius,
 * mossy river banks with reeds and stones, the layered teal river with static ripples and
 * lily pads, and the slate aprons that sit around the circuit.
 */
export function paintNightGround(ctx, track) {
  const W = track.world.width;
  const H = track.world.height;
  const river = track.river;

  // earth: deep indigo with a faint teal glow over the middle of the market
  const base = ctx.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, '#10203a');
  base.addColorStop(0.45, '#172c47');
  base.addColorStop(1, '#12243c');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);
  let halo = ctx.createRadialGradient(1500, 260, 80, 1500, 260, 1500);
  halo.addColorStop(0, 'rgba(52,96,130,0.26)');
  halo.addColorStop(0.55, 'rgba(28,62,92,0.14)');
  halo.addColorStop(1, 'rgba(10,20,36,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);
  halo = ctx.createRadialGradient(900, 2350, 60, 900, 2350, 1200);
  halo.addColorStop(0, 'rgba(44,82,112,0.20)');
  halo.addColorStop(1, 'rgba(10,20,36,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  // scattered ground speckles and tiny firefly dashes
  for (let k = 0; k < 520; k++) {
    const x = hash01(k, 1) * W;
    const y = hash01(k, 2) * H;
    const r = 1.2 + hash01(k, 3) * 2.6;
    ctx.fillStyle = `rgba(${110 + Math.floor(hash01(k, 4) * 60)},${160 + Math.floor(hash01(k, 5) * 60)},${170 + Math.floor(hash01(k, 6) * 60)},0.10)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // grassy banks along both sides of the river (broad soft strokes underneath the water)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  traceOpenPath(ctx, river);
  ctx.strokeStyle = '#173f47';
  ctx.lineWidth = 2 * (river.halfWidth + 108);
  ctx.stroke();
  ctx.strokeStyle = '#1d514b';
  ctx.lineWidth = 2 * (river.halfWidth + 62);
  ctx.stroke();
  ctx.strokeStyle = '#245e53';
  ctx.lineWidth = 2 * (river.halfWidth + 24);
  ctx.stroke();
  // reeds and grass tufts on the banks (skipping the stone circuit and its kerbs)
  for (let j = 6; j < river.n - 6; j += 4) {
    for (const side of [-1, 1]) {
      const h = hash01(j, side + 3);
      if (h > 0.72) continue;
      const off = side * (river.halfWidth + 26 + hash01(j, side + 9) * 78);
      const x = river.x[j] + river.nx[j] * off + (hash01(j, 5) - 0.5) * 22;
      const y = river.y[j] + river.ny[j] * off + (hash01(j, 7) - 0.5) * 22;
      if (track.locate(x, y, {}).surface === 'stone') continue;
      ctx.strokeStyle = h < 0.36 ? 'rgba(47,122,106,0.75)' : 'rgba(70,152,120,0.6)';
      ctx.lineWidth = 2.2;
      for (let b = -1; b <= 1; b++) {
        ctx.beginPath();
        ctx.moveTo(x + b * 3, y + 5);
        ctx.lineTo(x + b * 5 + (h - 0.5) * 6, y - 7 - hash01(j * 3 + b, side) * 7);
        ctx.stroke();
      }
    }
  }

  // slate aprons around the circuit (left out where the loop crosses the river)
  for (let i = 0; i < track.n; i++) {
    if (track.riverDist[i] < river.halfWidth + 34) continue;
    const i2 = (i + 1) % track.n;
    if (track.riverDist[i2] < river.halfWidth + 34) continue;
    for (const side of [-1, 1]) {
      const a0 = track.hw[i] + 18;
      const a1 = track.hw[i] + 122;
      const b0 = track.hw[i2] + 18;
      const b1 = track.hw[i2] + 122;
      const p = [
        [track.x[i] + track.nx[i] * a0 * side, track.y[i] + track.ny[i] * a0 * side],
        [track.x[i2] + track.nx[i2] * b0 * side, track.y[i2] + track.ny[i2] * b0 * side],
        [track.x[i2] + track.nx[i2] * b1 * side, track.y[i2] + track.ny[i2] * b1 * side],
        [track.x[i] + track.nx[i] * a1 * side, track.y[i] + track.ny[i] * a1 * side],
      ];
      ctx.fillStyle = hash01(i, side + 11) < 0.5 ? 'rgba(38,60,92,0.86)' : 'rgba(43,67,102,0.86)';
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      for (let v = 1; v < 4; v++) ctx.lineTo(p[v][0], p[v][1]);
      ctx.closePath();
      ctx.fill();
      // sparse paving joints across the apron
      if (i % 4 === 0) {
        ctx.strokeStyle = 'rgba(130,170,210,0.13)';
        ctx.lineWidth = 1.6;
        for (const rr of [0.3, 0.62, 0.93]) {
          const ax = track.x[i] + track.nx[i] * side * (a0 + (a1 - a0) * rr);
          const ay = track.y[i] + track.ny[i] * side * (a0 + (a1 - a0) * rr);
          const bx = track.x[i2] + track.nx[i2] * side * (b0 + (b1 - b0) * rr);
          const by = track.y[i2] + track.ny[i2] * side * (b0 + (b1 - b0) * rr);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
    }
  }

  // river banks: dark cut, stone embankment, bright rim
  traceOpenPath(ctx, river);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#071120';
  ctx.lineWidth = 2 * (river.halfWidth + 20);
  ctx.stroke();
  ctx.strokeStyle = '#3d6975';
  ctx.lineWidth = 2 * (river.halfWidth + 11);
  ctx.stroke();
  ctx.strokeStyle = '#6b9aa2';
  ctx.lineWidth = 2 * (river.halfWidth + 4);
  ctx.stroke();
  // water body: layered teal bands from deep to bright
  ctx.strokeStyle = '#0c4f72';
  ctx.lineWidth = 2 * river.halfWidth;
  ctx.stroke();
  ctx.strokeStyle = '#12658c';
  ctx.lineWidth = 2 * river.halfWidth * 0.8;
  ctx.stroke();
  ctx.strokeStyle = '#187aa4';
  ctx.lineWidth = 2 * river.halfWidth * 0.48;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(46,158,200,0.55)';
  ctx.lineWidth = 2 * river.halfWidth * 0.16;
  ctx.stroke();

  // static ripples and highlights
  for (let j = 5; j < river.n - 5; j += 3) {
    for (let k = 0; k < 2; k++) {
      if (hash01(j, k + 20) > 0.55) continue;
      const off = (hash01(j, k + 30) - 0.5) * 2 * river.halfWidth * 0.78;
      const len = 12 + hash01(j, k + 40) * 24;
      const cx = river.x[j] + river.nx[j] * off;
      const cy = river.y[j] + river.ny[j] * off;
      const tx = river.tx[j];
      const ty = river.ty[j];
      ctx.strokeStyle = `rgba(170,236,250,${0.10 + hash01(j, k + 50) * 0.20})`;
      ctx.lineWidth = 1.6 + hash01(j, k + 60) * 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - tx * len, cy - ty * len);
      ctx.quadraticCurveTo(cx + river.nx[j] * 5, cy + river.ny[j] * 5, cx + tx * len, cy + ty * len);
      ctx.stroke();
    }
  }
  // stones and lily pads along the banks / shallows
  for (let j = 8; j < river.n - 8; j += 5) {
    const side = hash01(j, 70) < 0.5 ? -1 : 1;
    // bank stone
    {
      const off = side * (river.halfWidth + 7 + hash01(j, 71) * 10);
      const x = river.x[j] + river.nx[j] * off;
      const y = river.y[j] + river.ny[j] * off;
      if (track.locate(x, y, {}).surface === 'off') {
        ctx.fillStyle = '#5b6f80';
        ctx.beginPath();
        ctx.ellipse(x, y, 7 + hash01(j, 72) * 7, 4.5 + hash01(j, 73) * 4, hash01(j, 74) * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(160,190,210,0.35)';
        ctx.beginPath();
        ctx.ellipse(x - 2, y - 1.5, 3.4, 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // lily pad cluster in the shallows
    if (hash01(j, 80) < 0.5) {
      const off = side * (river.halfWidth - 14 - hash01(j, 81) * 26);
      const x = river.x[j] + river.nx[j] * off;
      const y = river.y[j] + river.ny[j] * off;
      if (track.locate(x, y, {}).surface === 'water') {
        for (let p = 0; p < 3; p++) {
          const px = x + (p - 1) * 15 + (hash01(j, 82 + p) - 0.5) * 8;
          const py = y + (hash01(j, 85 + p) - 0.5) * 14;
          ctx.fillStyle = p % 2 === 0 ? '#2f8f6a' : '#49a87d';
          ctx.beginPath();
          ctx.ellipse(px, py, 10, 6.5, hash01(j, 88 + p) * 2, 0.25, Math.PI * 2 - 0.2);
          ctx.lineTo(px, py);
          ctx.closePath();
          ctx.fill();
          if (p === 1) {
            ctx.fillStyle = '#ffc6e0';
            ctx.beginPath();
            ctx.arc(px + 2, py - 2, 2.6, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }
}

/**
 * Paint the stone circuit itself into the baked ground canvas: dark contour, stone paving with
 * brick joints, wooden bridge decks, the ochre-and-amber shortcut lane, red/ivory kerbs, the
 * checkered start line under the arch and the eight starting grid boxes.
 */
export function paintCircuit(ctx, track) {
  const n = track.n;
  const sc = track.shortcut;
  const kerbW = TRACK_STYLE.kerbWidth;
  const meanHw = TRACK_STYLE.halfWidth;

  // 1. crisp dark contour around the kerbs
  traceMainLoop(ctx, track);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(6,10,19,0.74)';
  ctx.lineWidth = 2 * (meanHw + kerbW + 19);
  ctx.stroke();

  // 2. kerb backing then red/ivory kerb quads (per sample so they follow every width change)
  ribbonLoopPath(ctx, track, (i) => -(track.hw[i] + kerbW), (i) => track.hw[i] + kerbW);
  ctx.fillStyle = '#f7efe0';
  ctx.fill();
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const red = Math.floor(i / 3) % 2 === 0;
    ctx.fillStyle = red ? '#f03e4d' : '#fff5e3';
    for (const side of [-1, 1]) {
      const a0 = track.hw[i] * side;
      const a1 = (track.hw[i] + kerbW) * side;
      const b0 = track.hw[j] * side;
      const b1 = (track.hw[j] + kerbW) * side;
      ctx.beginPath();
      ctx.moveTo(track.x[i] + track.nx[i] * a0, track.y[i] + track.ny[i] * a0);
      ctx.lineTo(track.x[j] + track.nx[j] * b0, track.y[j] + track.ny[j] * b0);
      ctx.lineTo(track.x[j] + track.nx[j] * b1, track.y[j] + track.ny[j] * b1);
      ctx.lineTo(track.x[i] + track.nx[i] * a1, track.y[i] + track.ny[i] * a1);
      ctx.closePath();
      ctx.fill();
      if (red) {
        // a slightly darker wedge gives every red kerb block a beveled top
        ctx.fillStyle = 'rgba(120,14,28,0.22)';
        ctx.beginPath();
        ctx.moveTo(track.x[i] + track.nx[i] * (a0 + (a1 - a0) * 0.55), track.y[i] + track.ny[i] * (a0 + (a1 - a0) * 0.55));
        ctx.lineTo(track.x[j] + track.nx[j] * (b0 + (b1 - b0) * 0.55), track.y[j] + track.ny[j] * (b0 + (b1 - b0) * 0.55));
        ctx.lineTo(track.x[j] + track.nx[j] * b1, track.y[j] + track.ny[j] * b1);
        ctx.lineTo(track.x[i] + track.nx[i] * a1, track.y[i] + track.ny[i] * a1);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  // kerb edge lines: dark outside, deep shadow inside
  for (const side of [-1, 1]) {
    traceOffsetLoop(ctx, track, (i) => side * (track.hw[i] + kerbW + 1.5));
    ctx.strokeStyle = '#080d18';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    traceOffsetLoop(ctx, track, (i) => side * track.hw[i]);
    ctx.strokeStyle = 'rgba(28,24,22,0.85)';
    ctx.lineWidth = 3.2;
    ctx.stroke();
  }

  // 3. stone-paved surface ribbon
  ribbonLoopPath(ctx, track, (i) => -track.hw[i], (i) => track.hw[i]);
  const stone = ctx.createLinearGradient(600, 350, 2600, 2350);
  stone.addColorStop(0, '#c2b7a6');
  stone.addColorStop(0.4, '#b6ab9a');
  stone.addColorStop(0.75, '#ada291');
  stone.addColorStop(1, '#bcb09d');
  ctx.fillStyle = stone;
  ctx.fill();

  // 4. brick joints and warm/cool light washes, clipped to the stone ribbon
  ctx.save();
  ribbonLoopPath(ctx, track, (i) => -track.hw[i], (i) => track.hw[i]);
  ctx.clip();
  let wash = ctx.createRadialGradient(1250, 350, 40, 1250, 350, 1200);
  wash.addColorStop(0, 'rgba(255,228,188,0.22)');
  wash.addColorStop(0.5, 'rgba(255,214,160,0.08)');
  wash.addColorStop(1, 'rgba(255,214,160,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, track.world.width, track.world.height);
  wash = ctx.createRadialGradient(700, 2050, 40, 700, 2050, 950);
  wash.addColorStop(0, 'rgba(255,206,150,0.15)');
  wash.addColorStop(1, 'rgba(255,206,150,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, track.world.width, track.world.height);
  wash = ctx.createRadialGradient(2700, 1700, 40, 2700, 1700, 900);
  wash.addColorStop(0, 'rgba(190,235,255,0.10)');
  wash.addColorStop(1, 'rgba(190,235,255,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, track.world.width, track.world.height);

  // staggered stone bricks: horizontal seams every 27 units, vertical joints every 54
  ctx.strokeStyle = 'rgba(74,62,50,0.22)';
  ctx.lineWidth = 1.5;
  for (let row = 0; row < 100; row++) {
    const y0 = row * 27;
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.lineTo(track.world.width, y0);
    ctx.stroke();
    const shift = row % 2 === 0 ? 0 : 27;
    for (let x = shift; x < track.world.width; x += 54) {
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + 27);
      ctx.stroke();
    }
  }
  // tone variation on a few bricks gives the paving a hand-laid feel
  for (let k = 0; k < 260; k++) {
    const row = Math.floor(hash01(k, 101) * 100);
    const col = Math.floor(hash01(k, 102) * 70);
    const shift = row % 2 === 0 ? 0 : 27;
    const x = col * 54 + shift;
    const y = row * 27;
    ctx.fillStyle = hash01(k, 103) < 0.5 ? 'rgba(255,244,222,0.085)' : 'rgba(48,42,36,0.07)';
    ctx.fillRect(x + 1, y + 1, 52, 25);
  }
  // longitudinal paving bands
  for (const off of [-56, 56]) {
    traceOffsetLoop(ctx, track, () => off);
    ctx.strokeStyle = 'rgba(70,60,48,0.20)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }
  // dashed centre line, kept clear of the grid and the start line
  ctx.strokeStyle = 'rgba(255,246,222,0.36)';
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  for (let s = 46; s < track.length - 330; s += 68) {
    const a = track.pointAt(s);
    const b = track.pointAt(s + 28);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();

  // 5. wooden decks on the two wide river bridges
  let inBridge = false;
  for (let i = 0; i < n; i++) {
    if (track.onBridge[i] === 1) {
      if (!inBridge) {
        const prev = (i - 1 + n) % n;
        ctx.fillStyle = 'rgba(8,12,20,0.35)';
        ctx.beginPath();
        ctx.moveTo(track.x[prev] - track.nx[prev] * track.hw[prev], track.y[prev] - track.ny[prev] * track.hw[prev]);
        ctx.lineTo(track.x[prev] + track.nx[prev] * track.hw[prev], track.y[prev] + track.ny[prev] * track.hw[prev]);
        ctx.lineTo(track.x[i] + track.nx[i] * track.hw[i], track.y[i] + track.ny[i] * track.hw[i]);
        ctx.lineTo(track.x[i] - track.nx[i] * track.hw[i], track.y[i] - track.ny[i] * track.hw[i]);
        ctx.closePath();
        ctx.fill();
        inBridge = true;
      }
      const j = (i + 1) % n;
      if (track.onBridge[j] !== 1) continue;
      const inner = 4;
      const a0 = track.hw[i] - inner;
      const b0 = track.hw[j] - inner;
      ctx.fillStyle = Math.floor(i / 2) % 2 === 0 ? '#8d6b52' : '#99755a';
      ctx.beginPath();
      ctx.moveTo(track.x[i] - track.nx[i] * a0, track.y[i] - track.ny[i] * a0);
      ctx.lineTo(track.x[j] - track.nx[j] * b0, track.y[j] - track.ny[j] * b0);
      ctx.lineTo(track.x[j] + track.nx[j] * b0, track.y[j] + track.ny[j] * b0);
      ctx.lineTo(track.x[i] + track.nx[i] * a0, track.y[i] + track.ny[i] * a0);
      ctx.closePath();
      ctx.fill();
      // plank seams
      ctx.strokeStyle = 'rgba(44,28,18,0.42)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(track.x[i] - track.nx[i] * a0, track.y[i] - track.ny[i] * a0);
      ctx.lineTo(track.x[i] + track.nx[i] * a0, track.y[i] + track.ny[i] * a0);
      ctx.stroke();
      if (i % 3 === 0) {
        for (const f of [-0.55, 0, 0.55]) {
          ctx.strokeStyle = 'rgba(44,28,18,0.4)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(track.x[i] + track.nx[i] * a0 * f, track.y[i] + track.ny[i] * a0 * f);
          ctx.lineTo(track.x[j] + track.nx[j] * b0 * f, track.y[j] + track.ny[j] * b0 * f);
          ctx.stroke();
        }
      }
      // top and bottom edge beams
      for (const side of [-1, 1]) {
        ctx.strokeStyle = 'rgba(58,34,20,0.75)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(track.x[i] + track.nx[i] * side * (track.hw[i] - 3), track.y[i] + track.ny[i] * side * (track.hw[i] - 3));
        ctx.lineTo(track.x[j] + track.nx[j] * side * (track.hw[j] - 3), track.y[j] + track.ny[j] * side * (track.hw[j] - 3));
        ctx.stroke();
        ctx.strokeStyle = '#c8935c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(track.x[i] + track.nx[i] * side * (track.hw[i] - 3), track.y[i] + track.ny[i] * side * (track.hw[i] - 3));
        ctx.lineTo(track.x[j] + track.nx[j] * side * (track.hw[j] - 3), track.y[j] + track.ny[j] * side * (track.hw[j] - 3));
        ctx.stroke();
      }
    } else if (inBridge) {
      inBridge = false;
      ctx.fillStyle = 'rgba(8,12,20,0.35)';
      ctx.beginPath();
      const prev = (i - 1 + n) % n;
      ctx.moveTo(track.x[prev] - track.nx[prev] * track.hw[prev], track.y[prev] - track.ny[prev] * track.hw[prev]);
      ctx.lineTo(track.x[prev] + track.nx[prev] * track.hw[prev], track.y[prev] + track.ny[prev] * track.hw[prev]);
      ctx.lineTo(track.x[i] + track.nx[i] * track.hw[i], track.y[i] + track.ny[i] * track.hw[i]);
      ctx.lineTo(track.x[i] - track.nx[i] * track.hw[i], track.y[i] - track.ny[i] * track.hw[i]);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 6. the footbridge shortcut: ochre lane, amber edges, wooden deck over the river, chevrons
  traceOpenPath(ctx, sc);
  ctx.strokeStyle = 'rgba(6,10,19,0.72)';
  ctx.lineWidth = 2 * (TRACK_STYLE.shortcutHalfWidth + 11);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ribbonOpenPath(ctx, sc, (i) => -(sc.hw[i] + 4), (i) => sc.hw[i] + 4);
  ctx.fillStyle = '#ffb703';
  ctx.fill();
  ribbonOpenPath(ctx, sc, (i) => -sc.hw[i], (i) => sc.hw[i]);
  ctx.fillStyle = '#8f8877';
  ctx.fill();
  ctx.save();
  ribbonOpenPath(ctx, sc, (i) => -sc.hw[i], (i) => sc.hw[i]);
  ctx.clip();
  // transverse stone joints down the lane
  ctx.strokeStyle = 'rgba(60,50,40,0.35)';
  ctx.lineWidth = 1.8;
  for (let i = 0; i < sc.n; i += 2) {
    ctx.beginPath();
    ctx.moveTo(sc.x[i] - sc.nx[i] * sc.hw[i], sc.y[i] - sc.ny[i] * sc.hw[i]);
    ctx.lineTo(sc.x[i] + sc.nx[i] * sc.hw[i], sc.y[i] + sc.ny[i] * sc.hw[i]);
    ctx.stroke();
  }
  // wooden footbridge deck over the water and its immediate banks (clipped to the lane ribbon)
  ctx.save();
  ribbonOpenPath(ctx, sc, (i) => -sc.hw[i], (i) => sc.hw[i]);
  ctx.clip();
  ctx.lineCap = 'butt';
  for (let i = Math.max(0, sc.bridgeFrom - 5); i < Math.min(sc.n - 1, sc.bridgeTo + 5); i++) {
    if (sc.riverDist[i] > TRACK_STYLE.riverHalfWidth + 24) continue;
    ctx.strokeStyle = Math.floor(i / 2) % 2 === 0 ? '#a5764c' : '#b18054';
    ctx.lineWidth = sc.hw[i] * 2 + 10;
    ctx.beginPath();
    ctx.moveTo(sc.x[i], sc.y[i]);
    ctx.lineTo(sc.x[i + 1], sc.y[i + 1]);
    ctx.stroke();
  }
  // plank cross seams over the footbridge deck
  ctx.strokeStyle = 'rgba(48,30,18,0.55)';
  ctx.lineWidth = 2.2;
  for (let i = Math.max(0, sc.bridgeFrom - 4); i <= Math.min(sc.n - 1, sc.bridgeTo + 4); i++) {
    if (sc.riverDist[i] > TRACK_STYLE.riverHalfWidth + 22) continue;
    ctx.beginPath();
    ctx.moveTo(sc.x[i] - sc.nx[i] * sc.hw[i], sc.y[i] - sc.ny[i] * sc.hw[i]);
    ctx.lineTo(sc.x[i] + sc.nx[i] * sc.hw[i], sc.y[i] + sc.ny[i] * sc.hw[i]);
    ctx.stroke();
  }
  ctx.restore();

  // amber edge stripes
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    traceOpenOffset(ctx, sc, (i) => side * (sc.hw[i] + 2.5));
    ctx.strokeStyle = '#5c3b08';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = '#ffbe2a';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  // bold direction chevrons along the lane
  for (const idx of [26, 46, 66, 88, 108, 170, 194, 220, 246]) {
    if (idx < 3 || idx >= sc.n - 6) continue;
    const p = { x: sc.x[idx], y: sc.y[idx], tx: sc.tx[idx], ty: sc.ty[idx], nx: sc.nx[idx], ny: sc.ny[idx] };
    ctx.strokeStyle = 'rgba(255,214,110,0.95)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - p.nx * 13 - p.tx * 7, p.y - p.ny * 13 - p.ty * 7);
    ctx.lineTo(p.x + p.tx * 9, p.y + p.ty * 9);
    ctx.lineTo(p.x + p.nx * 13 - p.tx * 7, p.y + p.ny * 13 - p.ty * 7);
    ctx.stroke();
  }

  // 7. checkered start / finish band across the loop at s = 0
  {
    const c = { x: track.x[0], y: track.y[0], tx: track.tx[0], ty: track.ty[0], nx: track.nx[0], ny: track.ny[0] };
    const half = TRACK_STYLE.halfWidth - 2;
    const cols = 12;
    const colW = (half * 2) / cols;
    const rows = 3;
    const rowH = 8;
    ctx.save();
    for (const d of [-14, 14]) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(c.x + c.tx * d - c.nx * half, c.y + c.ty * d - c.ny * half);
      ctx.lineTo(c.x + c.tx * d + c.nx * half, c.y + c.ty * d + c.ny * half);
      ctx.stroke();
    }
    for (let r = 0; r < rows; r++) {
      for (let k = 0; k < cols; k++) {
        const a0 = -half + k * colW;
        const a1 = a0 + colW;
        const d0 = -rows * rowH / 2 + r * rowH;
        const d1 = d0 + rowH;
        ctx.fillStyle = (r + k) % 2 === 0 ? '#fff5e1' : '#1b2233';
        ctx.beginPath();
        ctx.moveTo(c.x + c.tx * d0 + c.nx * a0, c.y + c.ty * d0 + c.ny * a0);
        ctx.lineTo(c.x + c.tx * d0 + c.nx * a1, c.y + c.ty * d0 + c.ny * a1);
        ctx.lineTo(c.x + c.tx * d1 + c.nx * a1, c.y + c.ty * d1 + c.ny * a1);
        ctx.lineTo(c.x + c.tx * d1 + c.nx * a0, c.y + c.ty * d1 + c.ny * a0);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // 8. starting grid boxes behind the arch
  for (const g of track.grid) {
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(g.heading);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.strokeStyle = 'rgba(255,246,222,0.58)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(-17, -27, 34, 54, 6);
    ctx.fill();
    ctx.stroke();
    // forward chevron
    ctx.strokeStyle = 'rgba(255,209,102,0.9)';
    ctx.lineWidth = 3.2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-11, -17);
    ctx.lineTo(0, -25);
    ctx.lineTo(11, -17);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,246,222,0.62)';
    ctx.font = '800 13px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(g.slot + 1), 0, 12);
    ctx.restore();
  }
}
