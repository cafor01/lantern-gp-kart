// Lantern GP — race.js
// One race session, independent of the browser: builds the 8-kart grid (player starts 6th),
// steps physics, AI, items and effects, validates gate crossings so laps only count in order
// (with the footbridge checkpointed but optional), ranks the field live, records finishes and
// turns the final standings into the results table the HUD shows.
import { Kart, KART } from './kart.js';
import { createAi, driveAi, rubberBandFactor } from './ai.js';
import {
  createItemSystem, updateItemBoxes, updateRoulette, updateHazards, updatePlanes, useItem,
} from './items.js';
import { crossesGate, TOTAL_LAPS } from './track.js';
import { createFx } from './fx.js';
import { createRng, clamp } from './util.js';

/** Bright liveries: all eight read as distinct colours at thumbnail size. */
export const KART_LIVERIES = [
  { name: 'Koi Cyan', color: '#29d9ff', accent: '#ffffff', number: 7, isPlayer: true },
  { name: 'Chili Fox', color: '#ff4f6d', accent: '#ffe08a', number: 1 },
  { name: 'Amber Eel', color: '#ffc21a', accent: '#3a1c2c', number: 2 },
  { name: 'Lime Moth', color: '#8fe033', accent: '#ffffff', number: 3 },
  { name: 'Violet Kite', color: '#b26bff', accent: '#ffe08a', number: 4 },
  { name: 'Pink Heron', color: '#ff7be5', accent: '#ffffff', number: 5 },
  { name: 'Mint Toad', color: '#2fe6a6', accent: '#0b3b2e', number: 6 },
  { name: 'Blue Cat', color: '#3d7bff', accent: '#ffffff', number: 8 },
];

/** Grid slot for the player and each rival (index 0..6 -> karts[1..7]). Player starts 6th. */
export const PLAYER_GRID_SLOT = 5;
export const RIVAL_GRID_SLOTS = [0, 1, 2, 3, 4, 6, 7];
export const PLAYER_NUMBER = 0;

export function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  const suffix = n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}

/** Format seconds as M:SS.cc (or SS.cc under a minute). */
export function formatTime(seconds) {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs.toFixed(2)}`;
}

/** Create a fresh race: karts on the grid, item boxes stocked, seeded RNG streams ready. */
export function createRace({ track, seed = 1, audio = null, laps = TOTAL_LAPS }) {
  const rng = createRng(seed);
  const fx = createFx((seed ^ 0x51ed270b) >>> 0 || 7);
  const system = createItemSystem(track);
  const karts = [];

  for (let i = 0; i < KART_LIVERIES.length; i++) {
    const livery = KART_LIVERIES[i];
    const isPlayer = i === 0;
    const slot = isPlayer ? PLAYER_GRID_SLOT : RIVAL_GRID_SLOTS[i - 1];
    const grid = track.grid[slot];
    const kart = new Kart({ ...livery, id: i, grid: { ...grid, i: grid.i } });
    kart.ai = isPlayer ? null : createAi(i - 1, track, rng);
    karts.push(kart);
  }
  for (const k of karts) k.boxCooldown = new Float32Array(system.boxes.length);
  const player = karts[0];

  const race = {
    seed, track, laps, rng, fx, system, karts, player, audio,
    raceTime: 0,
    stepCount: 0,
    standings: karts.slice(),
    rubberBand: true,
    playerFinished: false,
    playerPlace: 0,
    playerFinishTime: 0,
    finishCount: 0,
    finishFlash: 0,
    done: false,
    colliders: [],
  };
  updateStandings(race);
  for (const k of karts) k.rank = k.gridSlot + 1;
  return race;
}

/** Live progress score: completed gate legs plus closeness to the next required gate. */
export function progressScore(kart, track) {
  if (kart.finished) return 1000 - kart.finishOrder;
  const gateCount = track.gates.length;
  const leg = kart.lap * gateCount + (((kart.nextGate - 1) % gateCount) + gateCount) % gateCount;
  const gate = track.gates[kart.nextGate % gateCount];
  const dist = Math.hypot(kart.x - gate.cx, kart.y - gate.cy);
  const frac = clamp(1 - dist / 2600, 0, 0.995);
  return leg + frac;
}

/** Rank every kart: finishers by finish order, then the running field by progress score. */
export function updateStandings(race) {
  const track = race.track;
  for (const k of race.karts) {
    k.score = k.finished ? 1000 - k.finishOrder : progressScore(k, track);
  }
  const sorted = race.karts.slice().sort((a, b) => {
    if (a.finished && b.finished) return a.finishOrder - b.finishOrder;
    if (a.finished) return -1;
    if (b.finished) return 1;
    if (b.score !== a.score) return b.score - a.score;
    return a.gridSlot - b.gridSlot;
  });
  for (let i = 0; i < sorted.length; i++) sorted[i].rank = i + 1;
  race.standings = sorted;
  return sorted;
}

/** A kart crosses its next required gate (or the finish line on the last lap). */
function passGate(race, kart, gate) {
  const wanted = kart.nextGate % race.track.gates.length;
  if (gate.index !== wanted) return;
  if (gate.index === 0) {
    const lapTime = race.raceTime - kart.lapStartTime;
    kart.lapTimes.push(lapTime);
    if (!kart.bestLap || lapTime < kart.bestLap) kart.bestLap = lapTime;
    kart.lapStartTime = race.raceTime;
    if (kart.shortcutThisLap) kart.shortcutLaps += 1;
    kart.shortcutThisLap = false;
    kart.lap += 1;
    kart.lapFlash = 1.25;
    if (kart.lap >= race.laps) finishKart(race, kart);
    else kart.nextGate = 1;
    kart.events.push('lap');
  } else {
    kart.nextGate = (gate.index + 1) % race.track.gates.length;
    kart.events.push('gate');
  }
}

function finishKart(race, kart) {
  if (kart.finished) return;
  kart.finished = true;
  race.finishCount += 1;
  kart.finishOrder = race.finishCount;
  kart.finishTime = race.raceTime;
  kart.finishedAt = { x: kart.x, y: kart.y };
  if (kart.isPlayer) {
    race.playerFinished = true;
    race.playerPlace = kart.finishOrder;
    race.playerFinishTime = kart.finishTime;
    race.finishFlash = 1.7;
    race.done = true;
    race.fx.confetti(kart.x, kart.y, 140, 300, 110);
    race.fx.kick(5, 0.4);
    race.audio?.play('finish', kart.x, kart.y);
  } else {
    race.audio?.play('finishFar', kart.x, kart.y);
  }
  updateStandings(race);
}

/** Emit continuous drift sparks / boost steam and react to the discrete kart events. */
function handleKartEvents(race, kart) {
  const fx = race.fx;
  const audio = race.audio;
  for (const ev of kart.events) {
    if (ev === 'tierUp') {
      if (kart.isPlayer) audio?.play('tierUp', kart.x, kart.y);
      fx.ring(kart.x, kart.y, { color: '#ffe08a', radius: 30 + kart.driftTier * 10, life: 0.25, width: 3 });
    } else if (ev === 'miniturbo') {
      fx.ring(kart.x - kart.fx * 14, kart.y - kart.fy * 14, { color: '#ffb703', radius: 58, life: 0.4, width: 5 });
      fx.popup(kart.x, kart.y, 'MINI-TURBO', '#ffe08a', { size: 20, life: 0.8, rise: 36 });
      audio?.play(kart.isPlayer ? 'miniTurbo' : 'miniTurboFar', kart.x, kart.y);
    } else if (ev === 'bump' || ev === 'wall' || ev === 'rail' || ev === 'edge') {
      fx.burst(kart.x, kart.y, { count: 7, color: '#ffe08a', color2: '#ffffff', speed: 130, life: 0.3, size: 3.4, lift: true, liftSpeed: 80 });
      audio?.play(kart.isPlayer ? 'bump' : 'bumpFar', kart.x, kart.y);
      if (kart.isPlayer) fx.kick(ev === 'edge' ? 3.5 : 2.5, 0.2);
    } else if (ev === 'splash') {
      fx.burst(kart.x, kart.y, { count: 26, color: '#8fe6ff', color2: '#ffffff', speed: 190, life: 0.7, size: 5.5, lift: true, liftSpeed: 200 });
      fx.ring(kart.x, kart.y, { color: '#8fe6ff', radius: 80, life: 0.55, width: 6 });
      fx.popup(kart.x, kart.y, 'SPLASH!', '#bff3ff', { size: 21, life: 0.9 });
      audio?.play(kart.isPlayer ? 'splash' : 'splashFar', kart.x, kart.y);
      if (kart.isPlayer) fx.kick(4, 0.3);
    } else if (ev === 'respawn') {
      fx.ring(kart.x, kart.y, { color: '#8fe6ff', radius: 52, life: 0.45, width: 4 });
      audio?.play(kart.isPlayer ? 'respawn' : 'respawnFar', kart.x, kart.y);
    } else if (ev === 'spinEnd') {
      // the spin ends with a small puff so the recovery reads on screen
      fx.puff(kart.x, kart.y, 'rgba(255,241,184,0.75)', 6, 0.4);
    } else if (ev === 'shieldEnd') {
      fx.ring(kart.x, kart.y, { color: '#ffd166', radius: 40, life: 0.35, width: 3 });
    } else if (ev === 'dust') {
      fx.puff(kart.x - kart.fx * 16, kart.y - kart.fy * 16, 'rgba(196,186,160,0.55)', 5.5, 0.45);
    } else if (ev === 'itemReady' && kart.isPlayer) {
      audio?.play('itemReady', kart.x, kart.y);
    }
  }

  // drift sparks: two rear-wheel emitters, hotter as the charge climbs a tier
  if (kart.driftActive && kart.driftCharge > 0.08 && kart.spinTime <= 0) {
    kart.sparkTimer = (kart.sparkTimer ?? 0) - 1;
    if (kart.sparkTimer <= 0) {
      const tier = kart.chargeTier;
      const color = tier === 3 ? '#ff5ad1' : tier === 2 ? '#ffa22b' : tier === 1 ? '#5ad1ff' : '#ffe08a';
      const s = Math.sin(kart.heading);
      const c = Math.cos(kart.heading);
      const bx = kart.x - c * 17;
      const by = kart.y - s * 17;
      const rx = -s;
      const ry = c;
      fx.spark(bx + rx * 11, by + ry * 11, color, 0.7 + tier * 0.22);
      if (tier >= 1) fx.spark(bx - rx * 11, by - ry * 11, color, 0.7 + tier * 0.22);
      if (tier >= 2) fx.spark(bx + rx * 4, by + ry * 4, '#ffffff', 0.8);
      kart.sparkTimer = tier >= 2 ? 1 : 2;
    }
  } else {
    kart.sparkTimer = 0;
  }

  // boost steam: warm teapot puffs / bright turbo streaks from the rear
  if (kart.boostTime > 0 && kart.spinTime <= 0) {
    kart.steamTimer = (kart.steamTimer ?? 0) - 1;
    if (kart.steamTimer <= 0) {
      kart.steamTimer = 2;
      const c = Math.cos(kart.heading);
      const s = Math.sin(kart.heading);
      const bx = kart.x - c * 20;
      const by = kart.y - s * 20;
      fx.emit(bx + (fx.rng() - 0.5) * 8, by + (fx.rng() - 0.5) * 8, {
        z: 8, vx: -c * 40 + (fx.rng() - 0.5) * 40, vy: -s * 40 + (fx.rng() - 0.5) * 40, vz: 50,
        life: 0.36, size: 8, color: kart.boostKind === 'teapot' ? '#fff1c9' : '#ffd166', color2: '#ff9f1c',
        gravity: -40, drag: 2, shape: 'puff', grow: 22,
      });
    }
  } else {
    kart.steamTimer = 0;
  }
}

/**
 * Advance the race by one fixed step. playerControls = { throttle, brake, steer, drift, useItem }.
 * Once the player has finished the simulation freezes (the results overlay takes over).
 */
export function stepRace(race, dt, playerControls) {
  if (race.playerFinished) return race.standings;
  const { track, karts, player, rng } = race;
  race.raceTime += dt;
  race.stepCount += 1;
  if (race.finishFlash > 0) race.finishFlash = Math.max(0, race.finishFlash - dt);

  const ctx = {
    track, karts, system: race.system, raceTime: race.raceTime, dt, rng,
    playerScore: player.score,
  };
  const env = { track, colliders: race.colliders };

  // 1. decide controls & rubber-band the rivals around the player's progress
  const plans = [];
  // the player also gets a light catch-up edge while trailing the leader (off in staged shots)
  if (race.rubberBand) {
    let leadScore = 0;
    for (const k of karts) if (!k.finished && k.score > leadScore) leadScore = k.score;
    player.speedMul = 1 + clamp((leadScore - player.score) * 0.05, 0, 0.1);
  } else {
    player.speedMul = 1;
  }
  for (const kart of karts) {
    if (kart.isPlayer) {
      plans.push({ kart, controls: playerControls });
      continue;
    }
    if (race.rubberBand) {
      const gap = player.score - kart.score;
      kart.speedMul = rubberBandFactor(kart.ai, gap);
    } else {
      kart.speedMul = kart.ai.skill;
    }
    // finishers keep rolling along the racing line in a cool-down (driveAi eases them off and
    // ignores items once kart.finished is set)
    const controls = driveAi(kart, kart.ai, ctx);
    plans.push({ kart, controls });
  }

  // 2. physics
  for (const { kart, controls } of plans) {
    kart.update(dt, controls, env);
  }

  // 3. items: use, roulette, boxes, hazards, planes
  for (const { kart, controls } of plans) {
    if (kart.item && kart.itemRoll <= 0 && controls.useItem && !kart.outOfControl) {
      useItem(kart, karts, race.system, track, race.fx, race.audio ?? SILENT_AUDIO);
    }
  }
  for (const kart of karts) updateRoulette(kart, dt);
  updateItemBoxes(race.system, karts, track, dt, race.fx, race.audio ?? SILENT_AUDIO, rng);
  updateHazards(race.system, karts, dt, race.fx, race.audio ?? SILENT_AUDIO);
  updatePlanes(race.system, karts, track, dt, race.fx, race.audio ?? SILENT_AUDIO);

  // 4. event reactions and continuous particles
  for (const kart of karts) handleKartEvents(race, kart);

  // 5. checkpoint gates & laps (teleports from river rescues never count as gate crossings)
  for (const kart of karts) {
    if (kart.teleported || kart.finished) continue;
    const px = kart.prevX;
    const py = kart.prevY;
    if (px === kart.x && py === kart.y) continue;
    for (const gate of track.gates) {
      if (gate.index === kart.nextGate % track.gates.length && crossesGate(px, py, kart.x, kart.y, gate)) {
        passGate(race, kart, gate);
        break;
      }
    }
    const sg = track.shortcutGate;
    if (kart.nextGate === 2 && !kart.shortcutThisLap && crossesGate(px, py, kart.x, kart.y, sg)) {
      kart.shortcutThisLap = true;
      kart.events.push('shortcutGate');
      if (kart.isPlayer) {
        race.fx.popup(kart.x, kart.y, 'FOOTBRIDGE!', '#ffe08a', { size: 19, life: 0.9, rise: 34 });
        race.audio?.play('gate', kart.x, kart.y);
      }
    }
  }

  // 6. live standings & lap flash timers
  updateStandings(race);
  for (const kart of karts) {
    if (kart.lapFlash > 0) kart.lapFlash = Math.max(0, kart.lapFlash - dt);
  }
  return race.standings;
}

const SILENT_AUDIO = { play() {} };

/** Build the results rows from the frozen standings (positions, times and projected gaps). */
export function buildResults(race) {
  const winner = race.standings[0];
  const winnerTime = winner?.finishTime || race.playerFinishTime || 1;
  const totalLegs = race.laps * race.track.gates.length;
  const secPerLeg = winnerTime / totalLegs;
  return race.standings.map((kart, index) => {
    let timeText;
    if (kart.finished) {
      if (index === 0) timeText = formatTime(kart.finishTime);
      else if (winner?.finished) timeText = `+${(kart.finishTime - winner.finishTime).toFixed(2)}s`;
      else timeText = formatTime(kart.finishTime);
    } else {
      const gapLegs = Math.max(0, totalLegs - kart.score);
      timeText = `+${Math.max(0.01, gapLegs * secPerLeg).toFixed(2)}s`;
    }
    return {
      position: index + 1,
      name: kart.name,
      color: kart.color,
      accent: kart.accent,
      number: kart.number,
      isPlayer: kart.isPlayer,
      finished: kart.finished,
      bestLap: kart.bestLap,
      timeText,
    };
  });
}
