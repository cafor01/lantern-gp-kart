// Lantern GP — shots.js
// The four deterministic poses behind ?shot=1..4. Each pose builds a fresh race with a fixed
// seed, uses the game's own kart, AI, item, particle and HUD code to reach a scene, freezes a
// fixed camera, paints two frames, then sets window.__shotReady for the headless renderer:
//   1  starting grid panorama under the lantern arch (8 karts, Lap 1/3, 6th/8)
//   2  third-tier drift through the bottom-right corner, sparks, item boxes ahead, teapot in slot
//   3  the narrow footbridge over the river, shield bubble on the player, a spun rival, minimap
//   4  the moment the player crosses the finish line on lap 3/3, results panel open
import { createRace, stepRace, updateStandings } from './race.js';
import { createAi, driveAi } from './ai.js';
import { createRng } from './util.js';
import { HAZARD } from './items.js';

const STEP = 1 / 60;
const ZERO = { throttle: 0, brake: 0, steer: 0, drift: false, useItem: false };
const SHOT_SEED = 20261222;

function makeRace(track, scenery, seed) {
  const race = createRace({ track, seed });
  race.colliders = scenery.colliders;
  return race;
}

/** Run the real race loop with an autopilot on the player for `steps` fixed steps. */
function driveFor(race, brain, steps, opts = {}) {
  const { track } = race;
  const ctx = { track, karts: race.karts, system: race.system, raceTime: 0, dt: STEP, rng: race.rng, playerScore: 0 };
  let taken = 0;
  for (let s = 0; s < steps && !race.playerFinished; s++) {
    ctx.raceTime = race.raceTime;
    ctx.playerScore = race.player.score;
    let controls;
    if (opts.idle) controls = { ...ZERO };
    else {
      controls = driveAi(race.player, brain, ctx);
      if (opts.noItems) controls.useItem = false;
    }
    stepRace(race, STEP, controls);
    race.fx.update(STEP);
    taken += 1;
    if (opts.until && opts.until(race, s)) break;
  }
  return taken;
}

function resetKart(kart) {
  kart.spinTime = 0;
  kart.spinElapsed = 0;
  kart.spinAngle = 0;
  kart.hitCooldown = 0;
  kart.falling = 0;
  kart.respawnFreeze = 0;
  kart.boostTime = 0;
  kart.boostFactor = 1;
  kart.boostKind = '';
  kart.shieldTime = 0;
  kart.driftActive = false;
  kart.driftCharge = 0;
  kart.driftTier = 0;
  kart.driftDir = 0;
  kart.driftAngle = 0;
  kart.teleported = false;
  kart.item = null;
  kart.itemRoll = 0;
  kart.pendingItem = null;
  kart.itemHold = 0;
  kart.finished = false;
  kart.finishOrder = 0;
  kart.finishTime = 0;
  kart.lapFlash = 0;
  kart.events.length = 0;
  kart.speedMul = kart.isPlayer ? 1 : 0.97;
}

function placeOnMain(track, kart, idx, lat, speed, opts = {}) {
  const n = track.n;
  const i = ((Math.round(idx) % n) + n) % n;
  const p = track.pointAt(i * track.spacing, lat);
  resetKart(kart);
  kart.x = p.x;
  kart.y = p.y;
  kart.prevX = p.x;
  kart.prevY = p.y;
  kart.heading = Math.atan2(p.ty, p.tx);
  kart.speed = speed;
  kart.hints = { main: i, short: -1, river: -1 };
  kart.loc = null;
  kart.lastSafe = { x: p.x, y: p.y, heading: kart.heading, mainI: i, shortI: 0, onShortcut: false };
  kart.lap = opts.lap ?? 1;
  kart.nextGate = opts.nextGate ?? 2;
  kart.shortcutThisLap = false;
}

function placeOnShortcut(track, kart, idx, lat, speed, opts = {}) {
  const sc = track.shortcut;
  const j = Math.max(0, Math.min(sc.n - 1, Math.round(idx)));
  resetKart(kart);
  const p = { x: sc.x[j] + sc.nx[j] * lat, y: sc.y[j] + sc.ny[j] * lat };
  const heading = Math.atan2(sc.ty[j], sc.tx[j]);
  kart.x = p.x;
  kart.y = p.y;
  kart.prevX = p.x;
  kart.prevY = p.y;
  kart.heading = heading;
  kart.speed = speed;
  kart.hints = { main: sc.split, short: j, river: -1 };
  kart.loc = null;
  kart.lastSafe = { x: sc.x[j], y: sc.y[j], heading, mainI: sc.split, shortI: j, onShortcut: true };
  kart.lap = opts.lap ?? 1;
  kart.nextGate = opts.nextGate ?? 2;
  kart.shortcutThisLap = true;
}

// ---------------------------------------------------------------- pose 1: grid panorama

function stageGrid(track, scenery, renderer, hud) {
  const race = makeRace(track, scenery, SHOT_SEED);
  race.fx.clear();
  // grid ranks are the starting order; the player lines up 6th
  const cam = { x: 1100, y: 510, angle: -0.85, zoom: 1.2, anchorX: 0.5, anchorY: 0.6 };
  hud.setMode('race');
  hud.hideBanner();
  hud.countdown('');
  hud.update(race, 0);
  return { race, cam, time: 2.7 };
}

// ---------------------------------------------------------------- pose 2: drift + item row

function stageDrift(track, scenery, renderer, hud) {
  const seed = 20261223;
  const race = makeRace(track, scenery, seed);
  race.rubberBand = false;
  const karts = race.karts;
  for (const k of karts) k.boxCooldown.fill(999);

  // stage the pack on the approach to the bottom-right corner (idx 298 is just past the right bridge)
  const startIdx = 298;
  const layout = [
    [9, 24, 350],   // Chili Fox, close ahead on the outside
    [20, -30, 338], // Amber Eel, ahead on the inside
    [2, -40, 372],  // Lime Moth, alongside the player
    [-9, 30, 368],  // Violet Kite, right behind
    [-20, -22, 360],// Pink Heron
    [-34, 10, 378], // Mint Toad
    [-48, -34, 365],// Blue Cat
  ];
  layout.forEach(([di, lat, spd], k) => placeOnMain(track, karts[k + 1], startIdx + di, lat, spd, { lap: 1, nextGate: 2 }));
  for (const k of karts) { k.lapTimes = [20.3]; k.lapStartTime = 0; if (k.ai) k.ai.shortcutLap = k.lap; }
  race.raceTime = 32.4;
  for (const k of karts) k.lapStartTime = race.raceTime - 12.1;

  const player = karts[0];
  placeOnMain(track, player, startIdx, -20, 385, { lap: 1, nextGate: 2 });
  karts.forEach((k) => { if (k.ai) k.ai.shortcutLap = k.lap; });
  // the player is already deep into a right-hand drift: tier 2 charge, third tier reached during the slide
  player.driftActive = true;
  player.driftDir = 1;
  player.driftAngle = 0.32;
  player.driftCharge = 1.0;
  player.driftTier = 2;
  player.steer = 0.7;
  player.trackStats.drifts = 1;

  const hold = { throttle: 1, brake: 0, steer: 0.7, drift: true, useItem: false };
  for (let s = 0; s < 20; s++) {
    stepRace(race, STEP, hold);
    race.fx.update(STEP);
  }
  // extra embers right at the rear wheels so the drift reads even at thumbnail size
  const c = Math.cos(player.heading);
  const s = Math.sin(player.heading);
  const rx = -s;
  const ry = c;
  for (const side of [-1, 1]) {
    race.fx.burst(player.x - c * 18 + rx * 12 * side, player.y - s * 18 + ry * 12 * side, {
      count: 10, color: '#ff5ad1', color2: '#ffe9a8', speed: 110, vx: -c * 60, vy: -s * 60,
      life: 0.34, size: 4.2, lift: true, liftSpeed: 100,
    });
  }

  // move one full row of five item boxes to a spot just ahead of the drifting pack
  const aheadIdx = (player.loc.mainI + 15) % track.n;
  const row = race.system.boxes.slice(5, 10);
  row.forEach((box, k) => {
    const p = track.pointAt(aheadIdx * track.spacing, [-72, -36, 0, 36, 72][k]);
    box.x = p.x;
    box.y = p.y;
    box.flash = 0;
    for (const kk of karts) kk.boxCooldown[box.id] = 0;
  });
  player.item = 'boost';
  player.itemRoll = 0;
  player.itemHold = 1.4;
  updateStandings(race);

  const iCam = (player.loc.mainI + 4) % track.n;
  const camAngle = Math.atan2(track.ty[iCam], track.tx[iCam]);
  const cam = {
    x: player.x + Math.cos(camAngle) * 24,
    y: player.y + Math.sin(camAngle) * 24,
    angle: camAngle,
    zoom: 1.05,
    anchorX: 0.5,
    anchorY: 0.6,
  };
  hud.setMode('race');
  hud.hideBanner();
  hud.countdown('');
  hud.update(race, 0);
  return { race, cam, time: 4.2 };
}

// ---------------------------------------------------------------- pose 3: footbridge shortcut

function stageBridge(track, scenery, renderer, hud) {
  const seed = 20261224;
  const race = makeRace(track, scenery, seed);
  const brain = createAi(0, track, createRng(seed + 77));
  // let the field spread out naturally for 27 seconds, then stage the footbridge moment
  driveFor(race, brain, 1620);
  race.rubberBand = false;

  const sc = track.shortcut;
  const karts = race.karts;
  const player = karts[0];
  const gate = track.shortcutGate;
  const pIdx = gate.i - 1;
  for (const k of karts) {
    k.item = null;
    k.itemRoll = 0;
    k.pendingItem = null;
    k.finished = false;
    k.finishOrder = 0;
    k.boostTime = 0;
    k.hitCooldown = 0;
  }
  race.raceTime = Math.max(race.raceTime, 29.6);

  // player: mid-footbridge, shield lantern active from a just-used pickup
  placeOnShortcut(track, player, pIdx, -2, 338, { lap: 1, nextGate: 2 });
  player.shieldTime = 8.2;
  player.shortcutLaps = 1;
  player.lapTimes = [19.8];
  player.lapStartTime = race.raceTime - 10.4;
  player.trackStats.itemsUsed = 2;

  // spun rival right behind on the deck (Blue Cat, karts[7])
  const spinner = karts[7];
  placeOnShortcut(track, spinner, pIdx - 7, -6, 60, { lap: 1, nextGate: 2 });
  spinner.spinTime = 0.72;
  spinner.spinElapsed = 0.4;
  spinner.spinAngle = Math.PI * 2 * 0.57;
  spinner.hitCooldown = 0;
  spinner.lapTimes = [20.1];
  spinner.lapStartTime = race.raceTime - 10.1;

  // a rival pulling away just ahead on the bridge (Pink Heron, karts[5])
  const ahead = karts[5];
  placeOnShortcut(track, ahead, pIdx + 11, 6, 320, { lap: 1, nextGate: 2 });
  ahead.lapTimes = [19.9];
  ahead.lapStartTime = race.raceTime - 10.2;
  if (ahead.ai) {
    ahead.ai.route = 'shortcut';
    ahead.ai.shortcutLap = ahead.lap;
  }
  // the other rivals keep racing on the main loop
  for (const k of karts) {
    if (k === player || k === spinner || k === ahead) continue;
    if (k.ai) k.ai.route = 'main';
  }

  // an oil-paper umbrella slick just dropped on the bridge behind the player
  race.system.hazards.length = 0;
  race.system.planes.length = 0;
  const hIdx = pIdx - 10;
  race.system.hazards.push({
    x: sc.x[hIdx], y: sc.y[hIdx], angle: Math.atan2(sc.ty[hIdx], sc.tx[hIdx]),
    spin: 1.9, radius: HAZARD.umbrellaRadius, life: 12.6, arm: 0, ownerId: -1, age: 2.6,
  });
  race.fx.ring(sc.x[hIdx], sc.y[hIdx], { color: '#ffd166', radius: 56, life: 0.5, width: 5 });
  race.fx.burst(spinner.x, spinner.y, { count: 14, color: '#ffe9a8', color2: '#ff7be5', speed: 150, life: 0.55, size: 4.5, lift: true, liftSpeed: 130 });

  // eight real physics steps: shield pulses, the rival keeps spinning, the slick waits, the leader pulls away
  const cruise = { throttle: 1, brake: 0, steer: 0, drift: false, useItem: false };
  for (let s = 0; s < 8; s++) {
    stepRace(race, STEP, cruise);
    race.fx.update(STEP);
  }
  player.item = null;
  player.itemRoll = 0;
  player.shieldTime = Math.max(player.shieldTime, 7.4);
  race.fx.popup(spinner.x, spinner.y, 'SLICK!', '#ffe9a8', { size: 22, life: 1.1, rise: 34, z: 36 });
  updateStandings(race);

  const camIdx = Math.min(sc.n - 3, player.loc.shortI + 1);
  const camAngle = Math.atan2(sc.ty[camIdx], sc.tx[camIdx]);
  const cam = {
    x: player.x + Math.cos(camAngle) * 28,
    y: player.y + Math.sin(camAngle) * 28,
    angle: camAngle,
    zoom: 1.0,
    anchorX: 0.5,
    anchorY: 0.57,
  };
  hud.setMode('race');
  hud.hideBanner();
  hud.countdown('');
  hud.update(race, 0);
  return { race, cam, time: 5.4 };
}

// ---------------------------------------------------------------- pose 4: finish + results

function stageFinish(track, scenery, renderer, hud) {
  const seed = 20261225;
  const race = makeRace(track, scenery, seed);
  const brain = createAi(0, track, createRng(seed + 77));
  driveFor(race, brain, 3000);
  race.rubberBand = false;
  race.raceTime = 57.6;
  race.system.hazards.length = 0;
  race.system.planes.length = 0;

  const karts = race.karts;
  const backs = [46, 230, 330, 430, 540, 660, 790, 930];
  const lats = [-16, 28, -32, 22, -24, 34, -32, 8];
  const speeds = [420, 400, 398, 395, 392, 390, 388, 385];
  for (let k = 0; k < karts.length; k++) {
    const kart = karts[k];
    placeOnMain(track, kart, -backs[k] / track.spacing, lats[k], speeds[k], { lap: 2, nextGate: 0 });
    kart.lapTimes = [20.1 + k * 0.23, 19.42 + k * 0.31];
    kart.bestLap = kart.lapTimes[1];
    kart.lapStartTime = race.raceTime - 18.3 - k * 0.2;
    kart.shortcutLaps = k % 3 === 0 ? 1 : 0;
    if (kart.ai) kart.ai.shortcutLap = kart.lap;
    kart.hitCooldown = 3;
  }
  race.finishCount = 0;
  race.playerFinished = false;
  race.done = false;
  race.finishFlash = 0;
  race.system.hazards.length = 0;
  race.system.planes.length = 0;
  for (const k of karts) k.boxCooldown.fill(0);
  updateStandings(race);

  // real physics until the player crosses the checkered line on lap 3
  const launch = { throttle: 1, brake: 0, steer: 0, drift: false, useItem: false };
  for (let s = 0; s < 200 && !race.playerFinished; s++) {
    stepRace(race, STEP, launch);
    race.fx.update(STEP);
  }
  // let the confetti and sparks fall for a beat, then freeze for the results panel
  for (let s = 0; s < 16; s++) race.fx.update(STEP);

  const player = race.player;
  const i0 = 0;
  const camAngle = Math.atan2(track.ty[i0], track.tx[i0]);
  const behind = track.pointAt(track.length - 84, 0);
  const cam = {
    x: behind.x,
    y: behind.y,
    angle: camAngle,
    zoom: 0.98,
    anchorX: 0.36,
    anchorY: 0.6,
  };
  hud.setMode('results');
  hud.countdown('');
  hud.hideBanner();
  hud.update(race, 0);
  hud.showResults(race);
  return { race, cam, time: 8.1, player };
}

// ---------------------------------------------------------------- runner

const STAGERS = { 1: stageGrid, 2: stageDrift, 3: stageBridge, 4: stageFinish };

/**
 * Render the requested screenshot pose. `ctx` = { track, scenery, renderer, hud }. Paints the
 * game's own frame at 1280x720 twice, then flags window.__shotReady for the headless capture.
 */
export function runShot(shot, ctx) {
  const id = String(shot);
  const stager = STAGERS[id] || STAGERS['1'];
  ctx.renderer.resize(1280, 720);
  ctx.renderer.prepare(ctx.track);
  const pose = stager(ctx.track, ctx.scenery, ctx.renderer, ctx.hud);
  const { race, cam, time } = pose;
  let painted = 0;
  const paint = () => {
    ctx.renderer.draw(race, cam, time);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  };
  requestAnimationFrame(paint);
  return pose;
}
