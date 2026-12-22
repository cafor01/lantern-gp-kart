// Lantern GP — items.js
// Item boxes and the four original night-market items: Boost Teapot (speedy surge), Shield
// Lantern (blocks one hit), Oil-Paper Umbrella (leaves a slick behind) and Paper Plane (homes
// on the next kart ahead). Also owns the item icons used by the HUD, drawn with Canvas 2D.
import { clamp, wrapAngle, angleDelta } from './util.js';
import { KART } from './kart.js';

export const ITEMS = [
  { id: 'boost', name: 'Boost Teapot', short: 'TEAPOT', color: '#ffb703', glow: '#ffe08a', desc: 'Steam surge for 2 seconds' },
  { id: 'shield', name: 'Shield Lantern', short: 'SHIELD', color: '#ffd166', glow: '#fff1b8', desc: 'Blocks the next hit' },
  { id: 'umbrella', name: 'Oil-Paper Umbrella', short: 'UMBRELLA', color: '#f4845f', glow: '#ffd0b0', desc: 'Drops a slick behind you' },
  { id: 'plane', name: 'Paper Plane', short: 'PLANE', color: '#7dd3fc', glow: '#d8f3ff', desc: 'Homes on the kart ahead' },
];
export const ITEM_IDS = ITEMS.map((item) => item.id);

export function itemById(id) {
  return ITEMS.find((item) => item.id === id) ?? null;
}

/** Item box layout: five boxes across the track, four rows around the loop (in main-loop s fractions). */
export const ITEM_BOXES = {
  radius: 19,
  respawn: 4.2,
  rowFractions: [0.024, 0.338, 0.636],
  rowOffsets: [-72, -36, 0, 36, 72],
  pickupRadius: 34,
  rouletteTime: 0.55,
};

/** Reach for the back of the pack: rank 1 (leader) .. rank 8 (last). */
const RANK_WEIGHTS = {
  boost: [10, 13, 16, 19, 23, 27, 31, 35],
  shield: [14, 15, 16, 18, 20, 22, 24, 26],
  umbrella: [38, 35, 32, 28, 24, 20, 17, 14],
  plane: [18, 19, 20, 21, 22, 23, 24, 25],
};

export const HAZARD = {
  umbrellaRadius: 40,
  umbrellaLife: 15,
  umbrellaArm: 0.45,
};

export const PLANE = {
  speed: 575,
  turnRate: 6.2,
  life: 4.4,
  hitRadius: 30,
  launchOffset: 46,
};

/** Build the item system for a fresh race: boxes at their track positions, no hazards or planes yet. */
export function createItemSystem(track) {
  const boxes = [];
  let id = 0;
  for (let row = 0; row < ITEM_BOXES.rowFractions.length; row++) {
    const s = ITEM_BOXES.rowFractions[row] * track.length;
    for (const offset of ITEM_BOXES.rowOffsets) {
      const p = track.pointAt(s, offset);
      boxes.push({
        id: id++,
        row,
        x: p.x,
        y: p.y,
        offset,
        phase: (row * 1.7 + offset * 0.035) % 6.283,
        flash: 0,
      });
    }
  }
  return { boxes, hazards: [], planes: [] };
}

/** Roll an item for a kart at the given live rank, weighted toward comeback items for the back. */
export function rollItem(rank, rng) {
  const idx = clamp(Math.round(rank), 1, 8) - 1;
  const weights = {};
  for (const id of ITEM_IDS) weights[id] = RANK_WEIGHTS[id][idx];
  return rng.weighted(weights);
}

/** Start the short roulette for an empty slot; the result is decided at pickup time by rank. */
export function startRoulette(kart, rng) {
  kart.itemRoll = ITEM_BOXES.rouletteTime;
  kart.itemRollSeed = Math.floor(rng() * 1000);
  kart.itemCycle = 0;
  kart.pendingItem = rollItem(kart.rank, rng);
  kart.itemHold = 0;
}

/** The item icon to show while a slot is spinning. */
export function displayItem(kart) {
  if (kart.itemRoll > 0) {
    const step = Math.floor(kart.itemRoll * 26 + kart.itemRollSeed) % ITEM_IDS.length;
    return ITEM_IDS[step];
  }
  return kart.item;
}

/** Advance roulette timers; reveals the pending item when the spin stops. */
export function updateRoulette(kart, dt) {
  if (kart.itemRoll > 0) {
    kart.itemRoll -= dt;
    kart.itemCycle += dt;
    if (kart.itemRoll <= 0) {
      kart.itemRoll = 0;
      if (!kart.item) {
        kart.item = kart.pendingItem || rollItem(kart.rank, () => 0.5);
        kart.pendingItem = null;
        kart.itemHold = 0;
        kart.events.push('itemReady');
      }
    }
  }
}

/**
 * Run item boxes. Boxes are personal to each kart: every kart has its own respawn timer per box
 * (kart.boxCooldown[box.id]), so a rival sweeping through a row never robs the player of a pickup;
 * the player's taken box reappears above them after ITEM_BOXES.respawn seconds. A kart with a free
 * slot that touches an available box breaks it, starts the roulette and arms its own timer.
 */
export function updateItemBoxes(system, karts, track, dt, fx, audio, rng) {
  const boxes = system.boxes;
  for (const kart of karts) {
    const cd = kart.boxCooldown;
    if (cd) for (let b = 0; b < cd.length; b++) if (cd[b] > 0) cd[b] = Math.max(0, cd[b] - dt);
    if (kart.item || kart.itemRoll > 0 || kart.outOfControl || kart.finished) continue;
    for (const box of boxes) {
      if (cd && cd[box.id] > 0) continue;
      const dx = kart.x - box.x;
      const dy = kart.y - box.y;
      if (dx * dx + dy * dy > (ITEM_BOXES.pickupRadius + KART.radius * 0.6) ** 2) continue;
      if (cd) cd[box.id] = ITEM_BOXES.respawn;
      box.flash = 0.35;
      startRoulette(kart, rng);
      fx.burst(box.x, box.y, { count: 14, color: '#ffe08a', color2: '#ff6b5e', speed: 150, life: 0.55, size: 4, lift: true, gravity: -90 });
      fx.ring(box.x, box.y, { color: '#ffe08a', radius: 46, life: 0.4 });
      audio.play(kart.isPlayer ? 'pickup' : 'pickupFar', kart.x, kart.y);
      kart.events.push('pickup');
      break;
    }
  }
  for (const box of boxes) if (box.flash > 0) box.flash = Math.max(0, box.flash - dt * 0.4);
}

/** Whether the player can see and take this box right now (their own respawn timer has run out). */
export function boxAvailableToPlayer(race, box) {
  const cd = race.player.boxCooldown;
  return !cd || cd[box.id] <= 0;
}

/** Use the kart's held item. Does nothing while the slot is rolling, empty, or the kart is spinning. */
export function useItem(kart, karts, system, track, fx, audio) {
  if (!kart.item || kart.itemRoll > 0 || kart.outOfControl || kart.finished) return false;
  const item = kart.item;
  kart.item = null;
  kart.itemHold = 0;
  if (item === 'boost') {
    kart.applyBoost(1.95, KART.boostFactor, 'teapot');
    kart.events.push('itemBoost');
    fx.burst(kart.x - kart.fx * 20, kart.y - kart.fy * 20, { count: 16, color: '#fff4d6', color2: '#ffb703', speed: 170, life: 0.6, size: 7, lift: true, gravity: -120 });
    audio.play(kart.isPlayer ? 'boost' : 'boostFar', kart.x, kart.y);
  } else if (item === 'shield') {
    kart.shieldTime = KART.shieldDuration;
    kart.events.push('itemShield');
    fx.ring(kart.x, kart.y, { color: '#ffd166', radius: 64, life: 0.55 });
    audio.play(kart.isPlayer ? 'shield' : 'shieldFar', kart.x, kart.y);
  } else if (item === 'umbrella') {
    const bx = kart.x - kart.fx * 34;
    const by = kart.y - kart.fy * 34;
    const loc = track.locate(bx, by, {});
    const dropX = loc.surface === 'water' ? kart.x - kart.fx * 12 : bx;
    const dropY = loc.surface === 'water' ? kart.y - kart.fy * 12 : by;
    system.hazards.push({
      x: dropX,
      y: dropY,
      angle: kart.heading,
      spin: 1.8 + 0.6 * Math.sin(kart.id * 2.1),
      radius: HAZARD.umbrellaRadius,
      life: HAZARD.umbrellaLife,
      arm: HAZARD.umbrellaArm,
      ownerId: kart.id,
      age: 0,
    });
    kart.events.push('itemUmbrella');
    fx.burst(dropX, dropY, { count: 9, color: '#ffd166', color2: '#f4845f', speed: 110, life: 0.5, size: 5, lift: false, gravity: 0 });
    audio.play(kart.isPlayer ? 'umbrella' : 'umbrellaFar', kart.x, kart.y);
  } else if (item === 'plane') {
    let targetId = -1;
    let bestRank = -1;
    for (const other of karts) {
      if (other.id === kart.id || other.finished) continue;
      if (other.rank < kart.rank && other.rank > bestRank) {
        bestRank = other.rank;
        targetId = other.id;
      }
    }
    system.planes.push({
      x: kart.x + kart.fx * PLANE.launchOffset,
      y: kart.y + kart.fy * PLANE.launchOffset,
      heading: kart.heading,
      speed: PLANE.speed,
      turnRate: PLANE.turnRate,
      life: PLANE.life,
      age: 0,
      ownerId: kart.id,
      targetId,
      trail: 0,
    });
    kart.events.push('itemPlane');
    audio.play(kart.isPlayer ? 'plane' : 'planeFar', kart.x, kart.y);
  }
  kart.trackStats.itemsUsed = (kart.trackStats.itemsUsed ?? 0) + 1;
  return true;
}

function resolveHit(kart, fx, audio, kind) {
  const result = kart.applyHit(kind);
  if (result === 'spin') {
    fx.burst(kart.x, kart.y, { count: 18, color: '#fff1b8', color2: '#ff5d8f', speed: 190, life: 0.65, size: 5, lift: true, gravity: -60 });
    fx.popup(kart.x, kart.y, kind === 'plane' ? 'PAPER CUT!' : 'SLICK!', '#fff1b8');
    audio.play(kart.isPlayer ? 'hit' : 'hitFar', kart.x, kart.y);
  } else if (result === 'blocked') {
    fx.ring(kart.x, kart.y, { color: '#ffd166', radius: 70, life: 0.5 });
    fx.burst(kart.x, kart.y, { count: 12, color: '#ffd166', color2: '#ffffff', speed: 170, life: 0.5, size: 4, lift: true, gravity: 0 });
    fx.popup(kart.x, kart.y, 'BLOCKED!', '#ffe08a');
    audio.play(kart.isPlayer ? 'shieldBlock' : 'shieldBlockFar', kart.x, kart.y);
  }
  return result;
}

/** Advance dropped oil-paper umbrella slicks and test them against every kart. */
export function updateHazards(system, karts, dt, fx, audio) {
  const hazards = system.hazards;
  for (let i = hazards.length - 1; i >= 0; i--) {
    const h = hazards[i];
    h.life -= dt;
    h.age += dt;
    if (h.arm > 0) h.arm -= dt;
    if (h.life <= 0) {
      hazards.splice(i, 1);
      continue;
    }
    for (const kart of karts) {
      if (h.arm > 0 && kart.id === h.ownerId) continue;
      const dx = kart.x - h.x;
      const dy = kart.y - h.y;
      const reach = h.radius + KART.radius * 0.7;
      if (dx * dx + dy * dy > reach * reach) continue;
      if (kart.outOfControl) continue;
      resolveHit(kart, fx, audio, 'umbrella');
    }
  }
}

/** Steer paper planes toward the next kart ahead and resolve their hits. */
export function updatePlanes(system, karts, track, dt, fx, audio) {
  const planes = system.planes;
  for (let i = planes.length - 1; i >= 0; i--) {
    const p = planes[i];
    p.age += dt;
    p.life -= dt;
    let target = null;
    if (p.targetId >= 0) target = karts.find((k) => k.id === p.targetId && !k.finished) ?? null;
    if (target) {
      // lead a moving target so the plane cuts the corner instead of orbiting it
      const dist = Math.hypot(target.x - p.x, target.y - p.y);
      const lead = (dist / p.speed) * 0.9;
      const aimX = target.x + Math.cos(target.heading) * target.speed * lead;
      const aimY = target.y + Math.sin(target.heading) * target.speed * lead;
      const want = Math.atan2(aimY - p.y, aimX - p.x);
      const delta = angleDelta(p.heading, want);
      const maxTurn = p.turnRate * dt;
      p.heading = wrapAngle(p.heading + clamp(delta, -maxTurn, maxTurn));
    }
    p.x += Math.cos(p.heading) * p.speed * dt;
    p.y += Math.sin(p.heading) * p.speed * dt;

    // sparkle trail
    p.trail -= dt;
    if (p.trail <= 0) {
      p.trail = 0.035;
      fx.emitTrail(p.x - Math.cos(p.heading) * 10, p.y - Math.sin(p.heading) * 10, '#bfe9ff');
    }

    let dead = p.life <= 0 || p.age > 0.2 && (p.x < track.world.bounds.minX || p.x > track.world.bounds.maxX || p.y < track.world.bounds.minY || p.y > track.world.bounds.maxY);
    if (!dead) {
      for (const kart of karts) {
        if (kart.id === p.ownerId) continue;
        const dx = kart.x - p.x;
        const dy = kart.y - p.y;
        if (dx * dx + dy * dy > (PLANE.hitRadius + KART.radius * 0.7) ** 2) continue;
        const result = resolveHit(kart, fx, audio, 'plane');
        if (result === 'spin') {
          dead = true;
          break;
        }
      }
    }
    if (dead) planes.splice(i, 1);
  }
}

// ---------------------------------------------------------------- item icons (Canvas 2D)

function drawTeapot(ctx, s) {
  // body
  const body = ctx.createLinearGradient(s * 0.2, s * 0.3, s * 0.8, s * 0.9);
  body.addColorStop(0, '#ffd166');
  body.addColorStop(0.5, '#f59e0b');
  body.addColorStop(1, '#b45309');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(s * 0.5, s * 0.62, s * 0.27, s * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
  // spout
  ctx.strokeStyle = '#f8b84e';
  ctx.lineWidth = s * 0.09;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(s * 0.72, s * 0.58);
  ctx.quadraticCurveTo(s * 0.9, s * 0.52, s * 0.88, s * 0.3);
  ctx.stroke();
  // handle
  ctx.strokeStyle = '#e08a1e';
  ctx.lineWidth = s * 0.075;
  ctx.beginPath();
  ctx.arc(s * 0.23, s * 0.6, s * 0.14, Math.PI * 0.55, Math.PI * 1.45);
  ctx.stroke();
  // lid and knob
  ctx.fillStyle = '#ffe6a8';
  ctx.beginPath();
  ctx.ellipse(s * 0.5, s * 0.39, s * 0.16, s * 0.06, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e63946';
  ctx.beginPath();
  ctx.arc(s * 0.5, s * 0.32, s * 0.055, 0, Math.PI * 2);
  ctx.fill();
  // red band
  ctx.strokeStyle = '#e63946';
  ctx.lineWidth = s * 0.06;
  ctx.beginPath();
  ctx.ellipse(s * 0.5, s * 0.66, s * 0.265, s * 0.2, 0, 0.12, Math.PI - 0.12);
  ctx.stroke();
  // steam
  ctx.strokeStyle = '#f0fdff';
  ctx.lineWidth = s * 0.055;
  ctx.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    const bx = s * (0.86 + i * 0.065);
    ctx.moveTo(bx, s * 0.27);
    ctx.bezierCurveTo(bx - s * 0.07, s * 0.19, bx + s * 0.08, s * 0.14, bx + s * 0.01, s * 0.05);
    ctx.stroke();
  }
}

function drawShieldLantern(ctx, s) {
  // warm halo
  const halo = ctx.createRadialGradient(s * 0.5, s * 0.5, s * 0.05, s * 0.5, s * 0.5, s * 0.5);
  halo.addColorStop(0, 'rgba(255,224,138,0.85)');
  halo.addColorStop(0.6, 'rgba(255,180,70,0.28)');
  halo.addColorStop(1, 'rgba(255,180,70,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, s, s);
  // shield outline
  ctx.beginPath();
  ctx.moveTo(s * 0.5, s * 0.08);
  ctx.lineTo(s * 0.86, s * 0.22);
  ctx.lineTo(s * 0.86, s * 0.52);
  ctx.quadraticCurveTo(s * 0.84, s * 0.8, s * 0.5, s * 0.95);
  ctx.quadraticCurveTo(s * 0.16, s * 0.8, s * 0.14, s * 0.52);
  ctx.lineTo(s * 0.14, s * 0.22);
  ctx.closePath();
  const shield = ctx.createLinearGradient(0, s * 0.1, 0, s * 0.95);
  shield.addColorStop(0, 'rgba(255,241,184,0.42)');
  shield.addColorStop(1, 'rgba(255,183,3,0.32)');
  ctx.fillStyle = shield;
  ctx.fill();
  ctx.strokeStyle = '#ffe08a';
  ctx.lineWidth = s * 0.06;
  ctx.lineJoin = 'round';
  ctx.stroke();
  // lantern body
  const lantern = ctx.createRadialGradient(s * 0.5, s * 0.48, s * 0.02, s * 0.5, s * 0.5, s * 0.26);
  lantern.addColorStop(0, '#fff7d6');
  lantern.addColorStop(0.45, '#ffc94a');
  lantern.addColorStop(1, '#e63946');
  ctx.fillStyle = lantern;
  ctx.beginPath();
  ctx.ellipse(s * 0.5, s * 0.5, s * 0.21, s * 0.25, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3a1c2c';
  ctx.fillRect(s * 0.31, s * 0.24, s * 0.38, s * 0.06);
  ctx.fillRect(s * 0.35, s * 0.73, s * 0.3, s * 0.055);
  // ribs
  ctx.strokeStyle = 'rgba(230,57,70,0.75)';
  ctx.lineWidth = s * 0.03;
  for (const dx of [-0.1, 0, 0.1]) {
    ctx.beginPath();
    ctx.ellipse(s * 0.5, s * 0.5, Math.abs(dx) * s + s * 0.012, s * 0.24, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // tassel
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = s * 0.035;
  ctx.beginPath();
  ctx.moveTo(s * 0.5, s * 0.79);
  ctx.lineTo(s * 0.5, s * 0.9);
  ctx.stroke();
}

function drawOilUmbrella(ctx, s) {
  // oil drop / shine
  ctx.fillStyle = 'rgba(244,132,95,0.35)';
  ctx.beginPath();
  ctx.ellipse(s * 0.5, s * 0.74, s * 0.38, s * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  // handle
  ctx.strokeStyle = '#6b3f2a';
  ctx.lineWidth = s * 0.07;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(s * 0.5, s * 0.42);
  ctx.lineTo(s * 0.62, s * 0.9);
  ctx.stroke();
  // open canopy
  const canopy = ctx.createRadialGradient(s * 0.5, s * 0.42, s * 0.03, s * 0.5, s * 0.42, s * 0.44);
  canopy.addColorStop(0, '#fff1c9');
  canopy.addColorStop(0.5, '#ffc857');
  canopy.addColorStop(1, '#e76f51');
  ctx.fillStyle = canopy;
  ctx.beginPath();
  ctx.ellipse(s * 0.5, s * 0.42, s * 0.42, s * 0.3, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(s * 0.92, s * 0.48);
  ctx.quadraticCurveTo(s * 0.5, s * 0.68, s * 0.08, s * 0.48);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#a8432c';
  ctx.lineWidth = s * 0.03;
  ctx.stroke();
  // ribs
  ctx.strokeStyle = 'rgba(120,50,30,0.55)';
  ctx.lineWidth = s * 0.025;
  for (const x of [0.22, 0.36, 0.64, 0.78]) {
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.14);
    ctx.quadraticCurveTo(s * x, s * 0.4, s * (0.08 + (x - 0.08) * 0.96), s * (0.48 + (1 - Math.abs(x - 0.5)) * 0.09));
    ctx.stroke();
  }
  // oil drop
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath();
  ctx.moveTo(s * 0.8, s * 0.72);
  ctx.quadraticCurveTo(s * 0.88, s * 0.84, s * 0.8, s * 0.87);
  ctx.quadraticCurveTo(s * 0.72, s * 0.84, s * 0.8, s * 0.72);
  ctx.fill();
}

function drawPaperPlane(ctx, s) {
  // loop trail
  ctx.strokeStyle = 'rgba(125,211,252,0.8)';
  ctx.lineWidth = s * 0.045;
  ctx.setLineDash([s * 0.09, s * 0.07]);
  ctx.beginPath();
  ctx.arc(s * 0.48, s * 0.52, s * 0.34, Math.PI * 0.2, Math.PI * 1.45);
  ctx.stroke();
  ctx.setLineDash([]);
  // plane pointing up-right
  ctx.save();
  ctx.translate(s * 0.5, s * 0.5);
  ctx.rotate(0.5);
  const wing = ctx.createLinearGradient(-s * 0.3, 0, s * 0.38, 0);
  wing.addColorStop(0, '#e0f2fe');
  wing.addColorStop(1, '#ffffff');
  ctx.fillStyle = wing;
  ctx.beginPath();
  ctx.moveTo(s * 0.42, 0);
  ctx.lineTo(-s * 0.36, -s * 0.3);
  ctx.lineTo(-s * 0.18, 0);
  ctx.lineTo(-s * 0.36, s * 0.3);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = s * 0.045;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-s * 0.18, 0);
  ctx.lineTo(s * 0.42, 0);
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = s * 0.035;
  ctx.stroke();
  ctx.restore();
}

function drawEmptySlot(ctx, s) {
  ctx.fillStyle = 'rgba(16,22,40,0.55)';
  ctx.beginPath();
  ctx.roundRect(s * 0.14, s * 0.14, s * 0.72, s * 0.72, s * 0.14);
  ctx.fill();
  ctx.setLineDash([s * 0.07, s * 0.06]);
  ctx.strokeStyle = 'rgba(255,224,138,0.6)';
  ctx.lineWidth = s * 0.04;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,224,138,0.85)';
  ctx.font = `900 ${Math.round(s * 0.5)}px "Trebuchet MS", "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', s * 0.5, s * 0.54);
}

/** Paint an item icon into the square (0,0)-(s,s) of the given 2D context. `id` null draws the empty slot. */
export function drawItemIcon(ctx, id, s) {
  ctx.save();
  if (id === 'boost') drawTeapot(ctx, s);
  else if (id === 'shield') drawShieldLantern(ctx, s);
  else if (id === 'umbrella') drawOilUmbrella(ctx, s);
  else if (id === 'plane') drawPaperPlane(ctx, s);
  else drawEmptySlot(ctx, s);
  ctx.restore();
}
