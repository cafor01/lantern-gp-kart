// Lantern GP — scenery.js
// The night-market set dressing around the circuit: the red lantern arch over the start line,
// striped market stalls, willows and bushes along the river, stone corner lanterns, lantern
// posts and garlands across the track, bridge railings, and two little moored boats. Every prop
// is placed from the track geometry with a seeded random stream; collision circles for the
// solid ones are returned alongside. Ground glows and shadows are baked into the track canvas;
// the upright 2.5D props are drawn live in screen space by the renderer.
import { createRng, lerp, TAU } from './util.js';

const STALL_VARIANTS = [
  { a: '#e63946', b: '#fff3e0', wood: '#6b3f2a', lantern: '#ffb703', sign: 'SKEWERS', goods: ['#ffb703', '#f4a261', '#e76f51'] },
  { a: '#1fa8a0', b: '#f4fffb', wood: '#5a3b2e', lantern: '#ff8f5a', sign: 'TEA HOUSE', goods: ['#8fe033', '#fff1b8', '#2fe6a6'] },
  { a: '#ffb703', b: '#3a1c2c', wood: '#6b3f2a', lantern: '#ff4f6d', sign: 'LANTERNS', goods: ['#ff4f6d', '#ffe08a', '#ff7be5'] },
  { a: '#9b6bff', b: '#f6efff', wood: '#4e3350', lantern: '#ffcf6a', sign: 'SILK & FAN', goods: ['#ff7be5', '#b26bff', '#fff3e0'] },
  { a: '#ff7a59', b: '#fff0d6', wood: '#5b3a29', lantern: '#ffe08a', sign: 'RICE CAKES', goods: ['#fff3e0', '#ffb703', '#e63946'] },
  { a: '#2f7df6', b: '#eef6ff', wood: '#3d3040', lantern: '#ffcf6a', sign: 'NOODLES', goods: ['#ffe08a', '#ff7a59', '#29d9ff'] },
];

const STALL_ROWS = [
  // [loop fraction, side (-1 left of travel / +1 right of travel), variant offset]
  [0.015, -1], [0.030, -1], [0.045, -1], [0.060, -1], [0.075, -1],
  [0.020, 1], [0.038, 1], [0.056, 1], [0.074, 1],
  [0.225, -1], [0.245, -1], [0.265, -1],
  [0.332, -1], [0.354, -1], [0.376, -1], [0.398, -1],
  [0.575, -1], [0.595, -1], [0.615, -1], [0.635, -1], [0.655, -1], [0.675, -1], [0.695, -1],
  [0.830, -1], [0.845, -1], [0.860, -1],
];

const GARLAND_FRACTIONS = [
  [0.018, 0], [0.036, 1], [0.054, 0], [0.072, 1], [0.090, 0],
  [0.230, 0], [0.255, 1], [0.280, 0],
  [0.338, 0], [0.360, 1], [0.382, 0],
  [0.585, 0], [0.610, 1], [0.635, 0], [0.660, 1], [0.685, 0],
  [0.820, 0], [0.845, 1], [0.870, 0],
];

function makeProp(type, x, y, extra = {}) {
  return { type, x, y, phase: 0, ...extra };
}

/** Create every prop, glow, baked shadow and collider for a track. */
export function createScenery(track) {
  const rng = createRng(0x1a27e9);
  const props = [];
  const colliders = [];
  const glows = [];
  const shadows = [];
  const slabs = [];
  const placed = [];

  const mainHw = (i) => track.hw[i];
  const clearOf = (x, y, radius) => {
    for (const p of placed) {
      if (Math.hypot(x - p.x, y - p.y) < radius + p.r) return false;
    }
    return true;
  };
  const register = (x, y, r) => placed.push({ x, y, r });
  const trackClear = (x, y, margin, allowWater = false) => {
    const loc = track.locate(x, y, {});
    if (loc.surface !== 'off' && !(allowWater && loc.surface === 'water')) return false;
    let best = Infinity;
    for (let i = 0; i < track.n; i += 2) {
      const d = Math.hypot(x - track.x[i], y - track.y[i]) - track.hw[i];
      if (d < best) best = d;
    }
    const sc = track.shortcut;
    for (let j = 0; j < sc.n; j += 2) {
      const d = Math.hypot(x - sc.x[j], y - sc.y[j]) - sc.hw[j];
      if (d < best) best = d;
    }
    return best > margin;
  };
  const addGlow = (x, y, r, alpha = 0.26, color = '255,178,86') => glows.push({ x, y, r, alpha, color });
  const addShadow = (x, y, rx, ry, angle = 0, alpha = 0.42) => shadows.push({ x, y, rx, ry, angle, alpha });

  // ---- 1. the red lantern arch over the start / finish line
  {
    const span = mainHw(0) + 30;
    const arch = makeProp('arch', track.x[0], track.y[0], {
      nx: track.nx[0], ny: track.ny[0], span, height: 126,
    });
    props.push(arch);
    addGlow(track.x[0], track.y[0], 190, 0.24, '255,176,90');
    for (const side of [-1, 1]) {
      addGlow(track.x[0] + track.nx[0] * span * side, track.y[0] + track.ny[0] * span * side, 100, 0.3);
      addShadow(track.x[0] + track.nx[0] * span * side + 6, track.y[0] + track.ny[0] * span * side + 8, 22, 10, 0, 0.45);
      register(track.x[0] + track.nx[0] * span * side, track.y[0] + track.ny[0] * span * side, 30);
    }
  }

  // ---- 2. striped market stalls on the slabs beside the straights
  STALL_ROWS.forEach(([frac, side], k) => {
    const i = Math.round((frac * track.length) / track.spacing) % track.n;
    const lat = side * (mainHw(i) + 74);
    const x = track.x[i] + track.nx[i] * lat;
    const y = track.y[i] + track.ny[i] * lat;
    const variant = STALL_VARIANTS[(k + (side > 0 ? 2 : 0)) % STALL_VARIANTS.length];
    const angle = Math.atan2(track.ty[i], track.tx[i]);
    props.push(makeProp('stall', x, y, { variant, angle, wet: false }));
    register(x, y, 58);
    slabs.push({ x, y, angle, rx: 82, ry: 52 });
    addShadow(x + 8, y + 9, 64, 30, angle, 0.46);
    addGlow(x - track.nx[i] * 30 * side, y - track.ny[i] * 30 * side, 120, 0.27, '255,180,86');
    // two collision circles along the stall front
    for (const along of [-30, 30]) {
      colliders.push({ x: x + Math.cos(angle) * along, y: y + Math.sin(angle) * along, r: 25 });
    }
  });

  // ---- 3. lantern posts and garlands strung across the track
  for (const [frac, alt] of GARLAND_FRACTIONS) {
    const i = Math.round((frac * track.length) / track.spacing) % track.n;
    const hw = mainHw(i);
    const s = i * track.spacing;
    const pa = track.pointAt(s, -(hw + 27));
    const pb = track.pointAt(s, hw + 27);
    for (const p of [pa, pb]) {
      props.push(makeProp('pole', p.x, p.y, { phase: rng() * TAU }));
      colliders.push({ x: p.x, y: p.y, r: 8 });
      register(p.x, p.y, 24);
      addShadow(p.x + 4, p.y + 4, 10, 6, 0, 0.4);
      addGlow(p.x, p.y, 78, 0.25, alt ? '255,150,90' : '255,186,96');
    }
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    props.push(makeProp('garland', (pa.x + pb.x) / 2, (pa.y + pb.y) / 2, { dx, dy, zEnd: 92, sag: 15, count: 5, alt }));
  }

  // ---- 4. stone lanterns marking the corners, bridge mouths and shortcut
  const cornerCandidates = [];
  const n = track.n;
  for (let i = 0; i < n; i++) {
    const c = Math.abs(track.curv[i]);
    if (c < 0.0019) continue;
    let isPeak = true;
    for (let k = 1; k <= 20; k++) {
      if (Math.abs(track.curv[(i + k) % n]) > c || Math.abs(track.curv[(i - k + n) % n]) > c) { isPeak = false; break; }
    }
    if (!isPeak) continue;
    if (cornerCandidates.length > 0 && i - cornerCandidates[cornerCandidates.length - 1] < 36) continue;
    cornerCandidates.push(i);
  }
  const addStoneLantern = (x, y, scale = 1, collide = true) => {
    // never put a corner lantern (or its collider) on the drivable stone itself
    if (track.locate(x, y, {}).surface === 'stone') return;
    props.push(makeProp('stoneLantern', x, y, { scale, phase: rng() * TAU }));
    addShadow(x + 4, y + 5, 16 * scale, 8 * scale, 0, 0.44);
    addGlow(x, y, 82 * scale, 0.32, '255,190,96');
    if (collide) {
      colliders.push({ x, y, r: 10 * scale });
      register(x, y, 30 * scale);
    }
  };
  for (const i of cornerCandidates) {
    const outside = -Math.sign(track.curv[i]) || 1;
    const off = (idx, extra) => {
      const lat = outside * (mainHw(idx) + 25 + extra);
      return { x: track.x[idx] + track.nx[idx] * lat, y: track.y[idx] + track.ny[idx] * lat };
    };
    const mid = off(i, 0);
    addStoneLantern(mid.x, mid.y, 1.12);
    for (const delta of [-17, 17]) {
      const idx = (i + delta + n) % n;
      const p = off(idx, 9);
      if (clearOf(p.x, p.y, 24)) addStoneLantern(p.x, p.y, 0.78);
    }
  }
  // main-loop bridge mouths
  let bridgeStart = -1;
  for (let i = 0; i < n; i++) {
    const on = track.onBridge[i] === 1;
    if (on && bridgeStart < 0) bridgeStart = i;
    if ((!on || i === n - 1) && bridgeStart >= 0) {
      const bridgeEnd = on ? i : i - 1;
      for (const idx of [(bridgeStart - 5 + n) % n, (bridgeEnd + 5) % n]) {
        for (const side of [-1, 1]) {
          const lat = side * (mainHw(idx) + 22);
          const x = track.x[idx] + track.nx[idx] * lat;
          const y = track.y[idx] + track.ny[idx] * lat;
          if (clearOf(x, y, 26)) addStoneLantern(x, y, 0.8);
        }
      }
      bridgeStart = -1;
    }
  }
  // shortcut mouth lanterns, footbridge foot lanterns
  {
    const sc = track.shortcut;
    const spots = [
      [Math.max(4, sc.split - 10), 1, 0.8], [Math.max(4, sc.split - 10), -1, 0.8],
      [Math.min(sc.n - 5, sc.merge + 10), 1, 0.8], [Math.min(sc.n - 5, sc.merge + 10), -1, 0.8],
      [Math.max(2, sc.bridgeFrom - 4), 1, 0.72], [Math.max(2, sc.bridgeFrom - 4), -1, 0.72],
      [Math.min(sc.n - 3, sc.bridgeTo + 4), 1, 0.72], [Math.min(sc.n - 3, sc.bridgeTo + 4), -1, 0.72],
    ];
    for (const [j, side, scale] of spots) {
      const lat = side * (sc.hw[j] + 16);
      const x = sc.x[j] + sc.nx[j] * lat;
      const y = sc.y[j] + sc.ny[j] * lat;
      if (clearOf(x, y, 22)) addStoneLantern(x, y, scale);
    }
  }

  // ---- 5. footbridge lantern rails (the narrow shortcut across the river)
  {
    const sc = track.shortcut;
    for (const side of [-1, 1]) {
      const stepJ = 6;
      for (let j = sc.bridgeFrom - 4; j < sc.bridgeTo + 4; j += stepJ) {
        const k = Math.min(sc.bridgeTo + 4, j + stepJ);
        if (j < 0 || k >= sc.n) continue;
        const latA = side * (sc.hw[j] + 5);
        const latB = side * (sc.hw[k] + 5);
        const ax0 = sc.x[j] + sc.nx[j] * latA;
        const ay0 = sc.y[j] + sc.ny[j] * latA;
        const bx0 = sc.x[k] + sc.nx[k] * latB;
        const by0 = sc.y[k] + sc.ny[k] * latB;
        props.push(makeProp('bridgeRail', (ax0 + bx0) / 2, (ay0 + by0) / 2, {
          ax: ax0 - (ax0 + bx0) / 2, ay: ay0 - (ay0 + by0) / 2,
          bx: bx0 - (ax0 + bx0) / 2, by: by0 - (ay0 + by0) / 2,
          h: 25, style: 'rope', lantern: (j + side) % 2 === 0, glowAt: [ax0, ay0],
        }));
        addGlow(bx0, by0, 44, 0.26, '255,196,110');
      }
    }
  }

  // ---- 6. wooden bridge rails and lanterns on both wide river bridges
  bridgeStart = -1;
  for (let i = 0; i < n; i++) {
    const on = track.onBridge[i] === 1;
    if (on && bridgeStart < 0) bridgeStart = i;
    if ((!on || i === n - 1) && bridgeStart >= 0) {
      const bridgeEnd = on ? i : i - 1;
      for (const side of [-1, 1]) {
        const stepJ = 8;
        for (let j = bridgeStart - 4; j < bridgeEnd + 4; j += stepJ) {
          const k = Math.min(bridgeEnd + 4, j + stepJ);
          if (j < 0 || k >= n) continue;
          const latA = side * (mainHw((j % n + n) % n) + 9);
          const latB = side * (mainHw(k % n) + 9);
          const ia = (j % n + n) % n;
          const ib = k % n;
          const ax0 = track.x[ia] + track.nx[ia] * latA;
          const ay0 = track.y[ia] + track.ny[ia] * latA;
          const bx0 = track.x[ib] + track.nx[ib] * latB;
          const by0 = track.y[ib] + track.ny[ib] * latB;
          const mx = (ax0 + bx0) / 2;
          const my = (ay0 + by0) / 2;
          props.push(makeProp('bridgeRail', mx, my, {
            ax: ax0 - mx, ay: ay0 - my, bx: bx0 - mx, by: by0 - my,
            h: 33, style: 'wood', lantern: (Math.floor(j / stepJ) + side + 7) % 2 === 0, glowAt: [bx0, by0],
          }));
          addGlow(mx, my, 60, 0.22, '255,176,86');
        }
      }
      bridgeStart = -1;
    }
  }

  // ---- 7. willow trees and bushes along the river banks
  const river = track.river;
  let willows = 0;
  let bushes = 0;
  for (let j = 18; j < river.n - 18 && (willows < 16 || bushes < 22); j += 9) {
    const side = (Math.floor(j / 9) % 2 === 0) ? 1 : -1;
    if (willows < 16) {
      const jj = j + Math.floor(rng() * 6);
      const off = river.halfWidth + 34 + rng() * 26;
      const x = river.x[jj] + river.nx[jj] * off * side + (rng() - 0.5) * 30;
      const y = river.y[jj] + river.ny[jj] * off * side + (rng() - 0.5) * 30;
      if (trackClear(x, y, 32) && clearOf(x, y, 50)) {
        const scale = 0.85 + rng() * 0.32;
        const strands = [];
        for (let s = 0; s < 13; s++) {
          const spread = -1 + (s / 12) * 2;
          strands.push({
            x: spread * (20 + rng() * 22) * scale,
            len: (34 + rng() * 26) * scale,
            bow: spread * (10 + rng() * 10),
            shade: s % 3,
            width: (5.5 + rng() * 3) * scale,
          });
        }
        const prop = makeProp('willow', x, y, { scale, strands, phase: rng() * TAU });
        props.push(prop);
        register(x, y, 44 * scale);
        colliders.push({ x, y, r: 9 * scale });
        addShadow(x + 8, y + 8, 40 * scale, 22 * scale, 0.4, 0.46);
        addGlow(x, y, 70, 0.12, '255,170,90');
        willows += 1;
        continue;
      }
    }
    if (bushes < 22) {
      const jj = j + 3;
      const off = river.halfWidth + 20 + rng() * 34;
      const x = river.x[jj] + river.nx[jj] * off * side + (rng() - 0.5) * 26;
      const y = river.y[jj] + river.ny[jj] * off * side + (rng() - 0.5) * 26;
      if (trackClear(x, y, 26) && clearOf(x, y, 24)) {
        props.push(makeProp('bush', x, y, { scale: 0.7 + rng() * 0.6, hue: Math.floor(rng() * 3), phase: rng() * TAU }));
        register(x, y, 22);
        addShadow(x + 4, y + 5, 22, 11, 0, 0.38);
        bushes += 1;
      }
    }
  }

  // ---- 8. two moored lantern boats on the river
  for (const targetX of [860, 2620]) {
    let bestJ = 0;
    let bestD = Infinity;
    for (let j = 10; j < river.n - 10; j++) {
      const d = Math.abs(river.x[j] - targetX);
      if (d < bestD) { bestD = d; bestJ = j; }
    }
    const off = (rng() - 0.5) * 34;
    const x = river.x[bestJ] + river.nx[bestJ] * off;
    const y = river.y[bestJ] + river.ny[bestJ] * off;
    if (trackClear(x, y, 6, true)) {
      props.push(makeProp('boat', x, y, { angle: Math.atan2(river.ty[bestJ], river.tx[bestJ]) + 0.5, phase: rng() * TAU }));
      register(x, y, 40);
      addGlow(x, y, 56, 0.2, '255,190,96');
    }
  }

  return { props, colliders, glows, shadows, slabs };
}

// ---------------------------------------------------------------- ground baking

/** Paint the scenery's flat parts into the world ground canvas: stall slabs, baked shadows, additive glows. */
export function paintSceneryGround(ctx, scenery) {
  for (const slab of scenery.slabs) {
    ctx.save();
    ctx.translate(slab.x, slab.y);
    ctx.rotate(slab.angle);
    ctx.fillStyle = 'rgba(34,52,78,0.92)';
    ctx.beginPath();
    ctx.roundRect(-slab.rx, -slab.ry, slab.rx * 2, slab.ry * 2, 18);
    ctx.fill();
    ctx.strokeStyle = 'rgba(110,150,190,0.22)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // paving joints
    ctx.strokeStyle = 'rgba(120,160,200,0.10)';
    ctx.lineWidth = 1.5;
    for (let x = -slab.rx + 28; x < slab.rx; x += 28) {
      ctx.beginPath(); ctx.moveTo(x, -slab.ry + 6); ctx.lineTo(x, slab.ry - 6); ctx.stroke();
    }
    for (let y = -slab.ry + 24; y < slab.ry; y += 24) {
      ctx.beginPath(); ctx.moveTo(-slab.rx + 8, y); ctx.lineTo(slab.rx - 8, y); ctx.stroke();
    }
    ctx.restore();
  }
  // soft oval shadows cast toward the lower right
  for (const sh of scenery.shadows) {
    ctx.save();
    ctx.translate(sh.x, sh.y);
    ctx.rotate(sh.angle);
    ctx.fillStyle = `rgba(4,8,16,${sh.alpha})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, sh.rx, sh.ry, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  // warm additive glow pools: these only ever brighten the stone, kerbs and water
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const g of scenery.glows) {
    const grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.r);
    grad.addColorStop(0, `rgba(${g.color},${g.alpha})`);
    grad.addColorStop(0.45, `rgba(${g.color},${g.alpha * 0.45})`);
    grad.addColorStop(1, `rgba(${g.color},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(g.x, g.y, g.r, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- live prop drawing

const GREENS = ['#1f6f58', '#2f8f6a', '#59b57c', '#8fd694', '#174f48'];

function glow(ctx, x, y, r, rgb, a) {
  const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, `rgba(${rgb},${a})`);
  grad.addColorStop(0.5, `rgba(${rgb},${a * 0.35})`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawLanternBall(ctx, x, y, r, body, glowRgb = '255,176,86', pulsing = 0) {
  glow(ctx, x, y, r * (4.2 + pulsing), glowRgb, 0.5);
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
  g.addColorStop(0, '#fff6cf');
  g.addColorStop(0.45, body);
  g.addColorStop(1, '#9c1f2c');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(x, y, r * 0.92, r, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(60,16,24,0.75)';
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.stroke();
  // gold caps and tassel
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(x - r * 0.42, y - r * 1.08, r * 0.84, r * 0.24);
  ctx.fillRect(x - r * 0.42, y + r * 0.86, r * 0.84, r * 0.22);
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.beginPath();
  ctx.moveTo(x, y + r * 1.08);
  ctx.lineTo(x, y + r * 1.55);
  ctx.stroke();
  // ribs
  ctx.strokeStyle = 'rgba(150,30,40,0.4)';
  ctx.lineWidth = Math.max(0.8, r * 0.1);
  for (const dx of [-0.45, 0.45]) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.abs(dx) * r, r * 0.96, 0, 0, TAU);
    ctx.stroke();
  }
}

function drawArch(ctx, prop, view) {
  const L = view.lift;
  const span = prop.span;
  const a = view.ground(-prop.nx * span, -prop.ny * span);
  const b = view.ground(prop.nx * span, prop.ny * span);
  const H = prop.height;
  const beam = 21;
  for (const base of [a, b]) {
    // stone plinth
    ctx.fillStyle = '#5c6678';
    ctx.beginPath();
    ctx.roundRect(base.x - 17, base.y - 7, 34, 14, 4);
    ctx.fill();
    ctx.fillStyle = '#8e98ab';
    ctx.beginPath();
    ctx.roundRect(base.x - 13, base.y - 13, 26, 8, 3);
    ctx.fill();
    // pillar
    const topY = base.y + L(H);
    const g = ctx.createLinearGradient(base.x - 12, 0, base.x + 12, 0);
    g.addColorStop(0, '#ff5a5f');
    g.addColorStop(0.45, '#d62839');
    g.addColorStop(1, '#8f1d2c');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(base.x - 11, topY, 22, -L(H) - 7, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(45,12,20,0.9)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    // gold bands and a hanging side banner
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(base.x - 12, topY + 8, 24, 5);
    ctx.fillRect(base.x - 12, topY + L(H) * 0.24, 24, 4);
    ctx.fillStyle = 'rgba(255,209,102,0.9)';
    ctx.fillRect(base.x - 2.5, topY + 13, 5, -L(H) - 34);
    ctx.fillStyle = '#16233a';
    ctx.beginPath();
    ctx.roundRect(base.x - 9, base.y + L(H * 0.52), 18, 30, 3);
    ctx.fill();
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // little lantern emblem on the banner
    ctx.fillStyle = '#ffb703';
    ctx.beginPath();
    ctx.arc(base.x, base.y + L(H * 0.52) + 15, 5, 0, TAU);
    ctx.fill();
    // gold finial
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(base.x, topY - 3, 7, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,20,20,0.8)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // cross beam follows the ground tilt between the pillar tops
  const atop = a.y + L(H);
  const btop = b.y + L(H);
  ctx.beginPath();
  ctx.moveTo(a.x, atop - 8);
  ctx.lineTo(b.x, btop - 8);
  ctx.lineTo(b.x, btop + beam);
  ctx.lineTo(a.x, atop + beam);
  ctx.closePath();
  const beamGrad = ctx.createLinearGradient(0, Math.min(atop, btop), 0, Math.max(atop, btop) + beam);
  beamGrad.addColorStop(0, '#ef4b52');
  beamGrad.addColorStop(0.55, '#c62336');
  beamGrad.addColorStop(1, '#851525');
  ctx.fillStyle = beamGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(45,12,20,0.92)';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  // gold trim
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(a.x, atop - 4);
  ctx.lineTo(b.x, btop - 4);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(a.x, atop + beam - 4);
  ctx.lineTo(b.x, btop + beam - 4);
  ctx.stroke();

  // banner plaque
  const mx = (a.x + b.x) / 2;
  const my = (atop + btop) / 2;
  const width = Math.min(168, Math.abs(b.x - a.x) - 44);
  ctx.save();
  ctx.translate(mx, my + 8);
  ctx.rotate(Math.atan2(btop - atop, b.x - a.x) * 0.6);
  ctx.fillStyle = '#131e35';
  ctx.beginPath();
  ctx.roundRect(-width / 2, -15, width, 30, 7);
  ctx.fill();
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  const tg = ctx.createLinearGradient(0, -12, 0, 12);
  tg.addColorStop(0, '#fff4c9');
  tg.addColorStop(0.5, '#ffd166');
  tg.addColorStop(1, '#ff9f1c');
  ctx.fillStyle = tg;
  ctx.font = 'italic 900 19px "Trebuchet MS", "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('LANTERN GP', 0, 1);
  // tiny flanking stars
  ctx.fillStyle = '#ffe9a8';
  for (const sx of [-width / 2 + 11, width / 2 - 11]) {
    ctx.beginPath();
    ctx.arc(sx, 0, 2.8, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // hanging lanterns under the beam
  const count = 7;
  for (let k = 0; k < count; k++) {
    const t = 0.1 + (k / (count - 1)) * 0.8;
    const x = lerp(a.x, b.x, t);
    const beamBottom = lerp(atop, btop, t) + beam;
    const sway = Math.sin(view.time * 1.6 + k * 1.3 + prop.phase) * 2.2;
    const drop = k % 2 === 0 ? 15 : 10;
    ctx.strokeStyle = '#3a241d';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x, beamBottom - 2);
    ctx.lineTo(x + sway, beamBottom + drop);
    ctx.stroke();
    const r = k % 2 === 0 ? 8.6 : 6.8;
    drawLanternBall(ctx, x + sway, beamBottom + drop + r + 2, r, k % 2 === 0 ? '#ff5a4a' : '#ffb703', '255,180,90', Math.sin(view.time * 3 + k) * 0.25);
  }
}

function drawStall(ctx, prop, view) {
  const L = view.lift;
  const v = prop.variant;
  // back posts
  ctx.fillStyle = '#3d2a20';
  ctx.fillRect(-48, L(58), 5, -L(58));
  ctx.fillRect(43, L(58), 5, -L(58));
  // counter
  ctx.fillStyle = v.wood;
  ctx.beginPath();
  ctx.roundRect(-47, L(22), 94, -L(22) + 3, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,10,8,0.7)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // cloth stripes on the counter front
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-44, L(20), 88, -L(8), 3);
  ctx.clip();
  for (let k = 0; k < 8; k++) {
    ctx.fillStyle = k % 2 === 0 ? v.a : v.b;
    ctx.fillRect(-44 + k * 11, L(20), 11.5, -L(8));
  }
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(-44, L(20), 88, -L(15));
  ctx.restore();
  // counter top
  ctx.fillStyle = '#c79a6a';
  ctx.beginPath();
  ctx.roundRect(-51, L(25), 102, 6, 3);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,18,10,0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // goods: little crates, bowls and a lantern on the counter
  for (let k = 0; k < 3; k++) {
    const gx = -31 + k * 28 + (k === 1 ? -2 : 0);
    ctx.fillStyle = v.goods[k % v.goods.length];
    ctx.beginPath();
    ctx.roundRect(gx, L(33) - 1, 16, 11, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(25,12,8,0.65)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(gx + 3, L(33) + 1, 10, 2.5);
  }
  // front posts
  ctx.fillStyle = '#7a5136';
  ctx.fillRect(-51, L(36), 6, -L(36));
  ctx.fillRect(45, L(36), 6, -L(36));
  // awning
  const yb = L(60);
  const yf = L(36);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-52, yb);
  ctx.lineTo(52, yb);
  ctx.lineTo(59, yf + 4);
  for (let k = 0; k < 6; k++) {
    const xr = 59 - k * 19.67;
    const xl = 59 - (k + 1) * 19.67;
    ctx.quadraticCurveTo((xr + xl) / 2, yf + 13, xl, yf + 4);
  }
  ctx.closePath();
  ctx.clip();
  for (let k = 0; k < 9; k++) {
    ctx.fillStyle = k % 2 === 0 ? v.a : v.b;
    ctx.fillRect(-60 + k * 13.4, yb - 2, 13.6, yf - yb + 20);
  }
  const shadeGrad = ctx.createLinearGradient(0, yb, 0, yf + 12);
  shadeGrad.addColorStop(0, 'rgba(10,8,24,0.34)');
  shadeGrad.addColorStop(0.45, 'rgba(10,8,24,0.05)');
  shadeGrad.addColorStop(1, 'rgba(255,255,255,0.10)');
  ctx.fillStyle = shadeGrad;
  ctx.fillRect(-62, yb - 3, 124, yf - yb + 22);
  ctx.restore();
  ctx.strokeStyle = 'rgba(22,12,20,0.82)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-52, yb);
  ctx.lineTo(52, yb);
  ctx.lineTo(59, yf + 4);
  for (let k = 0; k < 6; k++) {
    const xr = 59 - k * 19.67;
    const xl = 59 - (k + 1) * 19.67;
    ctx.quadraticCurveTo((xr + xl) / 2, yf + 13, xl, yf + 4);
  }
  ctx.closePath();
  ctx.stroke();
  // signboard
  const ySign = L(50);
  ctx.fillStyle = '#fff3d6';
  ctx.beginPath();
  ctx.roundRect(-27, ySign, 54, 13, 3);
  ctx.fill();
  ctx.strokeStyle = v.wood;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#3a1c2c';
  ctx.font = '800 8.2px "Trebuchet MS", "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(v.sign, 0, ySign + 7);
  // hanging lanterns on both corners
  const sway = Math.sin(view.time * 2 + prop.x * 0.01) * 1.5;
  for (const s of [-1, 1]) {
    const lx = s * 51 + sway * s;
    const ly = yf + 16;
    ctx.strokeStyle = '#3a241d';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(s * 51, yf + 5);
    ctx.lineTo(lx, ly - 5);
    ctx.stroke();
    drawLanternBall(ctx, lx, ly + 2, 5.8, v.lantern, '255,176,86', Math.sin(view.time * 3 + s) * 0.2);
  }
}

function drawWillow(ctx, prop, view) {
  const L = view.lift;
  const s = prop.scale;
  const sway = Math.sin(view.time * 1.1 + prop.phase) * 0.02;
  ctx.save();
  ctx.rotate(sway);
  // trunk
  ctx.strokeStyle = '#3a2a22';
  ctx.lineWidth = 9 * s;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-3 * s, L(24 * s), -7 * s, L(52 * s));
  ctx.stroke();
  ctx.strokeStyle = '#6b4a35';
  ctx.lineWidth = 3.5 * s;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-3 * s, L(24 * s), -7 * s, L(52 * s));
  ctx.stroke();
  // crown mass
  const crownY = L(80 * s);
  ctx.fillStyle = '#1d5e4e';
  ctx.beginPath();
  ctx.ellipse(-2 * s, crownY, 30 * s, 17 * s, 0, 0, TAU);
  ctx.fill();
  // drooping fronds, back to front
  const order = prop.strands.slice().sort((p, q) => p.shade - q.shade);
  for (const st of order) {
    const color = GREENS[st.shade];
    const sx = -6 * s + st.x * 0.28;
    const sy = crownY + 4;
    ctx.strokeStyle = color;
    ctx.lineWidth = st.width;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(sx + st.x * 0.85, crownY - 16 * s + st.bow, sx + st.x, sy + st.len);
    ctx.stroke();
    if (st.shade >= 2) {
      ctx.strokeStyle = GREENS[3];
      ctx.lineWidth = st.width * 0.38;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(sx + st.x * 0.85, crownY - 16 * s + st.bow, sx + st.x, sy + st.len);
      ctx.stroke();
    }
  }
  // crown highlight + fairy dots
  ctx.fillStyle = 'rgba(70,150,112,0.9)';
  ctx.beginPath();
  ctx.ellipse(-8 * s, crownY - 5, 17 * s, 8 * s, 0, 0, TAU);
  ctx.fill();
  for (let k = 0; k < 3; k++) {
    const fx = (-12 + k * 13 + Math.sin(view.time * 2 + k) * 1.5) * s;
    const fy = crownY + (2 + (k % 2) * 7);
    glow(ctx, fx, fy, 16, '255,214,120', 0.5);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath();
    ctx.arc(fx, fy, 2.2, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawStoneLantern(ctx, prop, view) {
  const L = view.lift;
  const s = prop.scale;
  const flick = 0.88 + 0.12 * Math.sin(view.time * 4 + prop.phase * 5);
  // halo first, behind the stone
  glow(ctx, 0, L(30 * s), 42 * s, '255,190,96', 0.42 * flick);
  // base plinth
  ctx.fillStyle = '#5c6678';
  ctx.beginPath();
  ctx.roundRect(-16 * s, L(7 * s), 32 * s, -L(7 * s) + 2, 4 * s);
  ctx.fill();
  ctx.fillStyle = '#8e98ab';
  ctx.beginPath();
  ctx.roundRect(-13 * s, L(13 * s), 26 * s, 5 * s, 2 * s);
  ctx.fill();
  // pedestal
  const pg = ctx.createLinearGradient(-7 * s, 0, 7 * s, 0);
  pg.addColorStop(0, '#8d97aa');
  pg.addColorStop(0.5, '#6d788c');
  pg.addColorStop(1, '#485264');
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.roundRect(-7 * s, L(24 * s), 14 * s, -L(17 * s), 2 * s);
  ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(-8 * s, L(15 * s), 16 * s, 2.2 * s);
  // lamp house
  ctx.fillStyle = '#59657a';
  ctx.beginPath();
  ctx.roundRect(-13 * s, L(38 * s), 26 * s, -L(24 * s), 3 * s);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,26,40,0.8)';
  ctx.lineWidth = 1.8 * s;
  ctx.stroke();
  const windowGrad = ctx.createRadialGradient(0, L(31 * s), 1, 0, L(31 * s), 11 * s);
  windowGrad.addColorStop(0, '#fffbe6');
  windowGrad.addColorStop(0.5, '#ffd166');
  windowGrad.addColorStop(1, '#ff9f1c');
  ctx.fillStyle = windowGrad;
  ctx.beginPath();
  ctx.roundRect(-8 * s, L(35 * s), 16 * s, -L(26 * s), 2 * s);
  ctx.fill();
  ctx.strokeStyle = '#4e5869';
  ctx.lineWidth = 1.8 * s;
  ctx.beginPath();
  ctx.moveTo(0, L(35 * s));
  ctx.lineTo(0, L(26 * s));
  ctx.stroke();
  // curved roof cap
  ctx.fillStyle = '#4a5466';
  ctx.beginPath();
  ctx.moveTo(-22 * s, L(37 * s));
  ctx.quadraticCurveTo(-19 * s, L(40 * s), 0, L(44 * s));
  ctx.quadraticCurveTo(19 * s, L(40 * s), 22 * s, L(37 * s));
  ctx.lineTo(12 * s, L(47 * s));
  ctx.lineTo(-12 * s, L(47 * s));
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(16,22,36,0.85)';
  ctx.lineWidth = 2 * s;
  ctx.stroke();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.arc(0, L(49.5 * s), 3.6 * s, 0, TAU);
  ctx.fill();
  // moss at the foot
  ctx.fillStyle = 'rgba(70,130,96,0.7)';
  ctx.beginPath();
  ctx.ellipse(-11 * s, -1, 6 * s, 3 * s, 0, 0, TAU);
  ctx.fill();
}

function drawPole(ctx, prop, view) {
  const L = view.lift;
  ctx.fillStyle = '#3a241d';
  ctx.fillRect(-3.4, L(94), 6.8, -L(94));
  ctx.fillStyle = '#5e3b2b';
  ctx.fillRect(-1.2, L(94), 2.4, -L(94));
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(-4.4, L(92), 8.8, 4);
  ctx.fillRect(-4, L(58), 8, 3.5);
  // arm
  ctx.strokeStyle = '#3a241d';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, L(88));
  ctx.lineTo(14, L(85));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-1, L(91));
  ctx.lineTo(-1, L(10));
  ctx.stroke();
  // hanging lantern
  const sway = Math.sin(view.time * 1.9 + prop.phase) * 2.1;
  ctx.strokeStyle = '#2c1a14';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(14, L(84));
  ctx.lineTo(14 + sway, L(77));
  ctx.stroke();
  drawLanternBall(ctx, 14 + sway, L(67), 8.4, '#ff5a4a', '255,170,84', Math.sin(view.time * 3 + prop.phase) * 0.25);
}

function drawGarland(ctx, prop, view) {
  const L = view.lift;
  const A = view.ground(-prop.dx / 2, -prop.dy / 2);
  const B = view.ground(prop.dx / 2, prop.dy / 2);
  const topA = { x: A.x, y: A.y + L(prop.zEnd) };
  const topB = { x: B.x, y: B.y + L(prop.zEnd) };
  const ctrl = { x: (topA.x + topB.x) / 2, y: (topA.y + topB.y) / 2 + prop.sag * 0.72 };
  ctx.strokeStyle = '#2e1d16';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(topA.x, topA.y);
  ctx.quadraticCurveTo(ctrl.x, ctrl.y, topB.x, topB.y);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,214,150,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  for (let k = 0; k < prop.count; k++) {
    const t = 0.16 + (k / (prop.count - 1)) * 0.68;
    const mt = 1 - t;
    const qx = mt * mt * topA.x + 2 * mt * t * ctrl.x + t * t * topB.x;
    const qy = mt * mt * topA.y + 2 * mt * t * ctrl.y + t * t * topB.y;
    const sway = Math.sin(view.time * 1.8 + k * 1.7 + prop.phase) * 1.8;
    const isRed = (k + prop.alt) % 2 === 0;
    const drop = isRed ? 13 : 9;
    ctx.strokeStyle = '#2e1d16';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(qx, qy);
    ctx.lineTo(qx + sway, qy + drop);
    ctx.stroke();
    const r = isRed ? 6.2 : 4.9;
    drawLanternBall(ctx, qx + sway, qy + drop + r, r, isRed ? '#ff5a4a' : '#ffc21a', isRed ? '255,150,80' : '255,196,96', Math.sin(view.time * 2.6 + k) * 0.2);
  }
}

function drawBridgeRail(ctx, prop, view) {
  const L = view.lift;
  const A = view.ground(prop.ax, prop.ay);
  const B = view.ground(prop.bx, prop.by);
  const wood = prop.style === 'wood';
  const h = prop.h;
  const postW = wood ? 9 : 6;
  for (const p of [A, B]) {
    const topY = p.y + L(h);
    const g = ctx.createLinearGradient(p.x - postW / 2, 0, p.x + postW / 2, 0);
    if (wood) { g.addColorStop(0, '#a66a3d'); g.addColorStop(0.5, '#7a4a2d'); g.addColorStop(1, '#4b2a18'); }
    else { g.addColorStop(0, '#f4d49a'); g.addColorStop(0.5, '#d2a163'); g.addColorStop(1, '#8a5c3a'); }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(p.x - postW / 2, topY, postW, -L(h) + 2, 2.5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(30,16,10,0.8)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // post cap
    ctx.fillStyle = wood ? '#ffd166' : '#ffe6a8';
    ctx.beginPath();
    ctx.roundRect(p.x - postW / 2 - 1.5, topY - 4, postW + 3, 6, 2.5);
    ctx.fill();
  }
  const topA = { x: A.x, y: A.y + L(h - 5) };
  const topB = { x: B.x, y: B.y + L(h - 5) };
  ctx.strokeStyle = wood ? '#e6b873' : '#f6ddb0';
  ctx.lineWidth = wood ? 4.2 : 2.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(topA.x, topA.y);
  ctx.quadraticCurveTo((topA.x + topB.x) / 2, (topA.y + topB.y) / 2 + 4.5, topB.x, topB.y);
  ctx.stroke();
  if (prop.lantern) {
    const mx = (topA.x + topB.x) / 2;
    const my = (topA.y + topB.y) / 2 + 4.5;
    const sway = Math.sin(view.time * 2 + prop.x * 0.02) * 1.6;
    ctx.strokeStyle = '#2e1d16';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx + sway, my + 9);
    ctx.stroke();
    if (wood) drawLanternBall(ctx, mx + sway, my + 17, 7.4, '#ff5a4a', '255,170,84', 0.2);
    else drawLanternBall(ctx, mx + sway, my + 14, 5.2, '#ffd166', '255,196,110', 0.2);
  }
}


function drawBoat(ctx, prop, view) {
  const L = view.lift;
  const bob = Math.sin(view.time * 1.4 + prop.phase) * 1.6;
  // water rings around the moored hull
  ctx.strokeStyle = 'rgba(150,230,248,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, 3, 30, 10, 0, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(150,230,248,0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 3, 40 + Math.sin(view.time * 1.2 + prop.phase) * 2, 14, 0, 0, TAU);
  ctx.stroke();
  const dir = view.ground(Math.cos(prop.angle), Math.sin(prop.angle));
  ctx.save();
  ctx.translate(0, bob);
  ctx.rotate(Math.atan2(dir.y, dir.x));
  // hull
  ctx.fillStyle = '#5b3a29';
  ctx.beginPath();
  ctx.moveTo(-26, 0);
  ctx.quadraticCurveTo(-18, -10, 2, -10);
  ctx.lineTo(25, -5);
  ctx.quadraticCurveTo(30, 0, 25, 5);
  ctx.lineTo(2, 10);
  ctx.quadraticCurveTo(-18, 10, -26, 0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,10,8,0.85)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#8a5a3c';
  ctx.beginPath();
  ctx.ellipse(0, 0, 18, 5.5, 0, 0, TAU);
  ctx.fill();
  // tiny bow lantern on a stick
  ctx.strokeStyle = '#3a241d';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(18, -2);
  ctx.lineTo(18, L(16));
  ctx.stroke();
  drawLanternBall(ctx, 18, L(16) - 2, 4.6, '#ffc21a', '255,190,96', 0.2);
  ctx.restore();
}

function drawBush(ctx, prop, view) {
  const L = view.lift;
  const s = prop.scale;
  const sets = [
    ['#155046', '#1f6f58', '#2f8f6a'],
    ['#1b4f58', '#26757c', '#3a9c9a'],
    ['#234a3a', '#336b4a', '#4c9160'],
  ][prop.hue];
  const sway = Math.sin(view.time * 1.5 + prop.phase) * 1.2;
  ctx.fillStyle = sets[0];
  ctx.beginPath(); ctx.ellipse(-12 * s, L(6 * s), 15 * s, 11 * s, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(11 * s, L(6 * s), 14 * s, 10 * s, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = sets[1];
  ctx.beginPath(); ctx.ellipse(sway, L(12 * s), 17 * s, 13 * s, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = sets[2];
  ctx.beginPath(); ctx.ellipse(sway - 4 * s, L(15 * s), 10 * s, 7 * s, 0, 0, TAU); ctx.fill();
}

/** Draw one scenery prop in the local frame the renderer sets up (base at 0,0, zoom-scaled). */
export function drawProp(ctx, prop, view) {
  switch (prop.type) {
    case 'arch': drawArch(ctx, prop, view); break;
    case 'stall': drawStall(ctx, prop, view); break;
    case 'willow': drawWillow(ctx, prop, view); break;
    case 'stoneLantern': drawStoneLantern(ctx, prop, view); break;
    case 'pole': drawPole(ctx, prop, view); break;
    case 'garland': drawGarland(ctx, prop, view); break;
    case 'bridgeRail': drawBridgeRail(ctx, prop, view); break;
    case 'boat': drawBoat(ctx, prop, view); break;
    case 'bush': drawBush(ctx, prop, view); break;
    default: break;
  }
}

export { STALL_VARIANTS };
