// Lantern GP — ai.js
// The seven rival drivers: pure-pursuit steering along the curvature-based racing line, corner
// speed planning, occasional drifts, the per-lap decision to risk the footbridge shortcut,
// item-use timing, unstick reversing, and the rubber-band speed factor that keeps the pack close
// to the player so every item is a real comeback chance.
import { clamp, lerp, angleDelta } from './util.js';
import { KART } from './kart.js';

const SKILL_NAMES = ['Chili Fox', 'Amber Eel', 'Lime Moth', 'Violet Kite', 'Pink Heron', 'Mint Toad', 'Blue Cat'];

/** Create an AI controller for one rival. `index` 0..6; `rng` is the race's seeded stream. */
export function createAi(index, track, rng) {
  const lanes = [-12, 10, -6, 14, -14, 6, 0];
  return {
    index,
    route: 'main',
    shortcutLap: -1,
    shortcutChance: 0.3 + rng() * 0.4,
    skill: 0.9 + rng() * 0.045,
    cornerMul: 0.93 + rng() * 0.08,
    look: 74 + rng() * 16,
    laneBias: lanes[index % lanes.length] + (rng() - 0.5) * 6,
    itemPatience: 0.35 + rng() * 0.55,
    itemTimer: 0.8 + rng() * 1.6,
    useItem: false,
    stuckTimer: 0,
    reverseTimer: 0,
    reverseSteer: 0,
    shortcutStuck: 0,
    routeT: 0,
  };
}

/** Racing-line lateral offset at fractional main sample index (wraps around the loop). */
function lineOffsetAt(track, idx) {
  const n = track.n;
  const wrap = ((idx % n) + n) % n;
  const i0 = Math.floor(wrap);
  const i1 = (i0 + 1) % n;
  return lerp(track.racingLine[i0], track.racingLine[i1], wrap - i0);
}

/** World point on the AI racing line `look` units ahead of main sample `i`. */
function racingPoint(track, i, look, laneBias, lineScale = 1) {
  const n = track.n;
  const aheadSamples = look / track.spacing;
  const f = ((i + aheadSamples) % n + n) % n;
  const i0 = Math.floor(f) % n;
  const i1 = (i0 + 1) % n;
  const k = f - Math.floor(f);
  const x = lerp(track.x[i0], track.x[i1], k);
  const y = lerp(track.y[i0], track.y[i1], k);
  const nx = lerp(track.nx[i0], track.nx[i1], k);
  const ny = lerp(track.ny[i0], track.ny[i1], k);
  const hw = lerp(track.hw[i0], track.hw[i1], k);
  const off = clamp(lineOffsetAt(track, f) * lineScale + laneBias, -(hw - 20), hw - 20);
  return { x: x + nx * off, y: y + ny * off, i0, i1 };
}

/** World point on the shortcut centerline `look` units ahead of shortcut sample `j`. */
function shortcutPoint(track, j, look, laneBias) {
  const sc = track.shortcut;
  const f = clamp(j + look / sc.spacing, 0, sc.n - 1.001);
  const j0 = Math.floor(f);
  const j1 = Math.min(sc.n - 1, j0 + 1);
  const k = f - j0;
  const x = lerp(sc.x[j0], sc.x[j1], k);
  const y = lerp(sc.y[j0], sc.y[j1], k);
  const nx = lerp(sc.nx[j0], sc.nx[j1], k);
  const ny = lerp(sc.ny[j0], sc.ny[j1], k);
  const hw = lerp(sc.hw[j0], sc.hw[j1], k);
  const off = clamp(laneBias * 0.5, -(hw - 15), hw - 15);
  return { x: x + nx * off, y: y + ny * off };
}

/** Worst (largest) |curvature| over the next `distance` units of the main loop from sample i. */
function maxCurvatureAhead(track, i, distance) {
  const count = Math.max(4, Math.round(distance / track.spacing));
  let worst = 0;
  for (let k = 0; k <= count; k++) {
    const c = Math.abs(track.curv[(i + k) % track.n]);
    if (c > worst) worst = c;
  }
  return worst;
}

function maxCurvatureShortcutAhead(track, j, distance) {
  const sc = track.shortcut;
  const count = Math.max(3, Math.round(distance / sc.spacing));
  let worst = 0;
  for (let k = 0; k <= count; k++) {
    const c = Math.abs(sc.curv[Math.min(sc.n - 1, j + k)]);
    if (c > worst) worst = c;
  }
  return worst;
}

/**
 * Rubber-band speed multiplier for a rival. `legGap` is playerScore - aiScore in gate legs
 * (positive: the AI is behind the player and gets help; negative: it is ahead and eases off).
 */
export function rubberBandFactor(ai, legGap) {
  // Rivals ahead of the player are eased more than rivals behind are helped, so a clean drive
  // from 6th can reach the front while the pack still closes up for a fight at the line.
  const help = legGap < 0 ? clamp(legGap * 0.075, -0.15, 0) : clamp(legGap * 0.03, 0, 0.06);
  return ai.skill * (1 + help);
}

/** Decide whether an AI wants to fire its held item now. */
function wantsToUseItem(ai, kart, ctx) {
  const item = kart.item;
  if (!item || kart.itemRoll > 0) return false;
  const karts = ctx.karts;
  const system = ctx.system;
  const sc = ctx.track.shortcut;
  const heading = kart.heading;
  const aheadMaxK = (() => {
    const m = kart.loc?.mainOn ? maxCurvatureAhead(ctx.track, kart.loc.mainI, 230) : 0.01;
    const s = kart.loc?.shortOn ? maxCurvatureShortcutAhead(ctx.track, kart.loc.shortI, 150) : 0.01;
    return Math.max(m, s);
  })();
  const straightAhead = aheadMaxK < 0.0013 && kart.surface === 'stone';
  // nearest kart behind within a rear cone
  let behind = null;
  let behindDist = Infinity;
  for (const other of karts) {
    if (other.id === kart.id || other.finished) continue;
    const dx = other.x - kart.x;
    const dy = other.y - kart.y;
    const d = Math.hypot(dx, dy);
    if (d > 340) continue;
    const front = dx * Math.cos(heading) + dy * Math.sin(heading);
    if (front < 20 && d < behindDist) {
      behind = other;
      behindDist = d;
    }
  }
  // worst hazard ahead on our line
  let hazardNear = false;
  for (const h of system?.hazards ?? []) {
    const dx = h.x - kart.x;
    const dy = h.y - kart.y;
    const d = Math.hypot(dx, dy);
    if (d > 280) continue;
    const front = dx * Math.cos(heading) + dy * Math.sin(heading);
    const side = Math.abs(dx * Math.sin(heading) - dy * Math.cos(heading));
    if (front > 0 && side < 60 + d * 0.35) hazardNear = true;
  }
  // next kart ahead by rank
  let target = null;
  for (const other of karts) {
    if (other.id === kart.id || other.finished) continue;
    if (other.rank === kart.rank - 1) target = other;
  }
  const targetDist = target ? Math.hypot(target.x - kart.x, target.y - kart.y) : Infinity;
  const targetAhead = target ? (target.x - kart.x) * Math.cos(heading) + (target.y - kart.y) * Math.sin(heading) > 40 : false;

  if (item === 'boost') {
    if (straightAhead && kart.speed > 190 && !kart.driftActive) return true;
    if (kart.itemHold > 7 + ai.itemPatience * 3) return true;
    if (behind && behindDist < 150 && straightAhead) return true;
    return false;
  }
  if (item === 'shield') {
    if (hazardNear) return true;
    if (behind && behindDist < 190) return true;
    if (kart.rank <= 2 && kart.itemHold > 5 + ai.itemPatience * 2) return true;
    return kart.itemHold > 10 + ai.itemPatience * 4;
  }
  if (item === 'umbrella') {
    if (kart.driftActive || kart.surface !== 'stone') return false;
    if (behind && behindDist < 170) return true;
    if (behind && behindDist < 300 && aheadMaxK > 0.0018) return true;
    return kart.itemHold > 6.5 + ai.itemPatience * 4 && straightAhead;
  }
  if (item === 'plane') {
    if (targetAhead && targetDist < 1000 && targetDist > 90) return true;
    if (kart.itemHold > 8 + ai.itemPatience * 3) return true;
    return false;
  }
  return false;
}

/**
 * Produce one step of AI controls for `kart`. The caller has already set kart.speedMul.
 * ctx = { track, karts, system, raceTime, dt }.
 */
export function driveAi(kart, ai, ctx) {
  const track = ctx.track;
  const dt = ctx.dt;
  const controls = { throttle: 0, brake: 0, steer: 0, drift: false, useItem: false };

  if (kart.outOfControl) {
    ai.useItem = false;
    return controls;
  }
  const finished = kart.finished;
  const loc = kart.loc ?? track.locate(kart.x, kart.y, kart.hints);
  const sc = track.shortcut;
  const n = track.n;

  // ---- shortcut routing
  if (ai.route === 'main') {
    const beforeSplit = (sc.split - loc.mainI + n) % n;
    if (!finished && beforeSplit > 0 && beforeSplit <= 20 && ai.shortcutLap !== kart.lap && loc.mainOn && loc.surface === 'stone') {
      ai.shortcutLap = kart.lap;
      // rivals behind the player are a little more willing to gamble on the footbridge
      const gap = ctx.playerScore - kart.score;
      const chance = clamp(ai.shortcutChance + gap * 0.22 - (kart.rank === 1 ? 0.15 : 0), 0.08, 0.86);
      if (ctx.rng() < chance) {
        ai.route = 'shortcut';
        ai.shortcutStuck = 0;
      }
    }
  } else if (ai.route === 'shortcut') {
    const atEnd = loc.shortI >= sc.n - 8;
    const rejoined = loc.mainOn && Math.hypot(kart.x - track.x[sc.merge], kart.y - track.y[sc.merge]) < 46 && loc.shortI > sc.n * 0.6;
    const pastMouth = loc.mainOn && !loc.shortOn && loc.shortI < 24 && Math.hypot(kart.x - track.x[sc.split], kart.y - track.y[sc.split]) > 120;
    if (atEnd || rejoined || pastMouth) {
      ai.route = 'main';
    }
  }
  const onShortcut = ai.route === 'shortcut';

  // ---- target point and steering
  let target;
  let look;
  let curvature;
  if (onShortcut) {
    look = 60 + Math.abs(kart.speed) * 0.2;
    target = shortcutPoint(track, loc.shortI, look, ai.laneBias * 0.4);
    curvature = maxCurvatureShortcutAhead(track, loc.shortI, 90 + Math.abs(kart.speed) * 0.45);
  } else {
    look = ai.look + Math.abs(kart.speed) * 0.24;
    target = racingPoint(track, loc.mainI, look, ai.laneBias, onShortcut ? 0.5 : 1);
    curvature = maxCurvatureAhead(track, loc.mainI, 95 + Math.abs(kart.speed) * 0.5);
  }
  const want = Math.atan2(target.y - kart.y, target.x - kart.x);
  const delta = angleDelta(kart.heading, want);
  let gain = onShortcut ? 3.0 : 2.55;
  if (kart.driftActive) gain *= 0.6;
  controls.steer = clamp(delta * gain, -1, 1);

  // ---- target speed from upcoming curvature
  const limit = KART.maxSpeed * kart.speedMul;
  const grip = onShortcut ? 310 : 470 * ai.cornerMul;
  let cornerSpeed = Math.sqrt(grip / Math.max(curvature, 0.0004));
  if (onShortcut) cornerSpeed = Math.min(cornerSpeed, 330);
  let targetSpeed = Math.min(limit, cornerSpeed);
  if (kart.boostTime > 0) targetSpeed = limit;
  if (finished) targetSpeed = Math.min(targetSpeed, limit * 0.72);
  if (Math.abs(delta) > 1.15) targetSpeed = Math.min(targetSpeed, 150);
  if (kart.surface === 'off') targetSpeed = Math.min(targetSpeed, 230);
  // ease off when a rival is right in front on the same line
  if (Math.abs(delta) < 0.2) {
    for (const other of ctx.karts) {
      if (other.id === kart.id) continue;
      const dx = other.x - kart.x;
      const dy = other.y - kart.y;
      const front = dx * kart.fx + dy * kart.fy;
      const side = Math.abs(dx * -kart.fy + dy * kart.fx);
      if (front > 20 && front < 82 && side < 30 && kart.speed > other.speed - 10) {
        targetSpeed = Math.min(targetSpeed, Math.max(160, other.speed - 15));
        break;
      }
    }
  }

  // ---- pedals
  if (kart.speed > targetSpeed * 1.07) {
    controls.brake = kart.speed > targetSpeed * 1.28 ? 1 : 0.45;
    controls.throttle = 0;
  } else if (kart.speed < targetSpeed * 0.99) {
    controls.throttle = 1;
  } else {
    controls.throttle = 0.35;
  }
  if (Math.abs(delta) > 1.3 && kart.speed > 120) {
    controls.throttle = 0;
    controls.brake = 0.35;
  }

  // ---- unstick: if wedged against a wall or post, reverse briefly
  if (ai.reverseTimer > 0) {
    ai.reverseTimer -= dt;
    controls.throttle = 0;
    controls.brake = 1;
    controls.steer = ai.reverseSteer;
    controls.drift = false;
    return controls;
  }
  if (kart.speed < 26 && controls.throttle > 0.5) {
    ai.stuckTimer += dt;
    if (ai.stuckTimer > 1.1) {
      ai.stuckTimer = 0;
      ai.reverseTimer = 0.75;
      ai.reverseSteer = -Math.sign(controls.steer) || 1;
      controls.throttle = 0;
      controls.brake = 1;
      controls.steer = ai.reverseSteer;
    }
  } else {
    ai.stuckTimer = Math.max(0, ai.stuckTimer - dt * 2);
  }

  // ---- item timing: wait a beat after the roulette stops, then check a few times a second
  ai.itemTimer -= dt;
  if (!finished && kart.item && kart.itemRoll <= 0) {
    if (ai.itemTimer <= 0) {
      ai.useItem = wantsToUseItem(ai, kart, ctx);
      ai.itemTimer = ai.useItem ? 1.2 + ctx.rng() * 1.4 : 0.22 + ctx.rng() * 0.2;
    }
  } else {
    ai.useItem = false;
    if (!kart.item && kart.itemRoll <= 0) ai.itemTimer = Math.max(ai.itemTimer, 0.25 + ctx.rng() * 0.35);
  }
  controls.useItem = ai.useItem;
  return controls;
}

export { SKILL_NAMES };
