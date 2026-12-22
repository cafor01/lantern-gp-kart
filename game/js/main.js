// Lantern GP — main.js
// Boot, input and the game's state machine: menu → countdown → race → results, with pause and
// restart on top. Keyboard (WASD/arrows, Space to drift, E/Shift for items, P/Esc, R, M, Enter)
// and mouse (on-screen gas/brake/steer/drift/item pedals plus HUD buttons) feed the same fixed
// 1/60 s simulation loop; a smoothed chase camera follows the player, and ?shot=1..4 hands the
// page to shots.js to render a deterministic screenshot pose instead.
import { createTrack, TOTAL_LAPS } from './track.js';
import { createRenderer, createCamera } from './render.js';
import { createRace, stepRace, ordinal } from './race.js';
import { createHud } from './hud.js';
import { createAudio } from './audio.js';
import { runShot } from './shots.js';
import { clamp, lerp, damp, wrapAngle, angleDelta } from './util.js';

const STEP = 1 / 60;
const MAX_FRAME = 0.25;
const COUNTDOWN_SECONDS = 3.6;
const GO_AT = 0.6;
const ZERO_CONTROLS = { throttle: 0, brake: 0, steer: 0, drift: false, useItem: false };
const DRIVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'KeyE', 'ShiftLeft', 'ShiftRight',
]);

const params = new URLSearchParams(window.location.search);
const shotParam = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const fixedSeed = Number.isInteger(seedParam) ? seedParam : null;

const canvas = document.getElementById('game');
const track = createTrack();
const renderer = createRenderer(canvas);
const scenery = renderer.prepare(track);
const audio = createAudio();

if (shotParam) {
  const hud = createHud(track, {});
  const pose = runShot(shotParam, { track, scenery, renderer, hud });
  window.__shotView = { renderer, track, scenery, pose };
} else {
  runGame();
}

function runGame() {
  const camera = createCamera();
  const keys = new Set();
  const mouse = { gas: false, brake: false, left: false, right: false, drift: false, itemQueued: false };
  let mode = 'menu';
  let race = null;
  let attract = null;
  let countdownT = 0;
  let countdownStage = '';
  let finishTimer = 0;
  let accumulator = 0;
  let sceneTime = 0;
  let lastFrame = performance.now();
  let itemQueued = false;
  let raceCounter = 0;
  let hud = null;

  // ------------------------------------------------------------ helpers

  function nextSeed() {
    if (fixedSeed !== null) return (fixedSeed + raceCounter++) >>> 0;
    return Math.floor(Math.random() * 0xffffffff) >>> 0;
  }

  function makeAttractRace() {
    const r = createRace({ track, seed: 20261222, audio: null });
    r.colliders = scenery.colliders;
    return r;
  }

  function announce(text) {
    if (hud) hud.announce(text);
  }

  function setMode(next) {
    mode = next;
    if (hud) hud.setMode(next);
  }

  // ------------------------------------------------------------ race lifecycle

  function startRace() {
    audio.unlock();
    race = createRace({ track, seed: nextSeed(), audio });
    race.colliders = scenery.colliders;
    countdownT = COUNTDOWN_SECONDS;
    countdownStage = '';
    finishTimer = 0;
    accumulator = 0;
    itemQueued = false;
    mouse.itemQueued = false;
    keys.delete('Space');
    // the countdown camera sits on the player's grid slot looking up the start straight
    const p = race.player;
    const i = p.loc?.mainI ?? track.nearestMain(p.x, p.y);
    const a = Math.atan2(track.ty[i], track.tx[i]);
    camera.x = p.x + Math.cos(a) * 45;
    camera.y = p.y + Math.sin(a) * 45;
    camera.angle = a;
    camera.zoom = 0.86;
    camera.anchorX = 0.5;
    camera.anchorY = 0.57;
    setMode('countdown');
    hud.hideBanner();
    hud.countdown('');
    hud.update(race, 0);
    announce(`Race starting. ${TOTAL_LAPS} laps, 8 karts. You start 6th.`);
  }

  function enterResults() {
    setMode('results');
    finishTimer = 0;
    audio.updateEngine(0, false);
    hud.update(race, 0);
    hud.showResults(race);
    announce(`Race complete. You finished ${ordinal(race.playerPlace)}.`);
  }

  function backToMenu() {
    finishTimer = 0;
    audio.updateEngine(0, false);
    if (!attract) attract = makeAttractRace();
    race = attract;
    setMode('menu');
    hud.countdown('');
    hud.hideBanner();
    announce('Lantern GP. Press Enter or click Start Race.');
  }

  function pauseGame() {
    if (mode !== 'race' && mode !== 'countdown') return;
    setMode('paused');
    keys.clear();
    clearMouse();
    audio.updateEngine(0, false);
    hud.countdown('');
    announce('Paused.');
  }

  function resumeGame() {
    if (mode !== 'paused') return;
    accumulator = 0;
    setMode('race');
    if (race.raceTime <= 0) {
      // paused during the countdown: go back to the countdown display
      setMode('countdown');
      countdownStage = '';
    }
    announce('Racing.');
  }

  function togglePause() {
    if (mode === 'paused') resumeGame();
    else if (mode === 'race' || mode === 'countdown') pauseGame();
  }

  function restartFromAnywhere() {
    if (mode === 'menu') startRace();
    else startRace();
  }

  function primaryAction() {
    if (mode === 'menu' || mode === 'results') startRace();
    else if (mode === 'paused') resumeGame();
  }

  function toggleSound() {
    audio.unlock();
    const muted = audio.toggleMute();
    hud.setSoundLabel(muted);
  }

  // ------------------------------------------------------------ input

  function clearMouse() {
    mouse.gas = false;
    mouse.brake = false;
    mouse.left = false;
    mouse.right = false;
    mouse.drift = false;
    mouse.itemQueued = false;
  }

  function readPlayerControls() {
    const gas = keys.has('KeyW') || keys.has('ArrowUp') || mouse.gas;
    const brake = keys.has('KeyS') || keys.has('ArrowDown') || mouse.brake;
    const left = keys.has('KeyA') || keys.has('ArrowLeft') || mouse.left;
    const right = keys.has('KeyD') || keys.has('ArrowRight') || mouse.right;
    const drift = keys.has('Space') || mouse.drift;
    const wantItem = itemQueued || mouse.itemQueued;
    itemQueued = false;
    mouse.itemQueued = false;
    return {
      throttle: gas ? 1 : 0,
      brake: brake ? 1 : 0,
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      drift,
      useItem: wantItem,
    };
  }

  window.addEventListener('keydown', (event) => {
    const code = event.code;
    if (DRIVE_KEYS.has(code) || code === 'Enter') event.preventDefault();
    audio.unlock();
    if (event.repeat) return;
    keys.add(code);
    if (code === 'KeyM') toggleSound();
    else if (code === 'Enter') primaryAction();
    else if (code === 'Space' && (mode === 'menu' || mode === 'results' || mode === 'paused')) primaryAction();
    else if (code === 'KeyP' || code === 'Escape') togglePause();
    else if (code === 'KeyR' && (mode === 'race' || mode === 'countdown' || mode === 'paused' || mode === 'results')) restartFromAnywhere();
    else if (code === 'KeyE' || code === 'ShiftLeft' || code === 'ShiftRight') itemQueued = true;
  });
  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
  });

  function bindPedal(id, name, tap = false) {
    const node = document.getElementById(id);
    if (!node) return;
    const press = (event) => {
      event.preventDefault();
      audio.unlock();
      try { node.setPointerCapture(event.pointerId); } catch { /* pointer capture is optional */ }
      if (tap) mouse.itemQueued = true;
      else mouse[name] = true;
    };
    const release = () => {
      if (!tap) mouse[name] = false;
    };
    node.addEventListener('pointerdown', press);
    node.addEventListener('pointerup', release);
    node.addEventListener('pointercancel', release);
    node.addEventListener('lostpointercapture', release);
    node.addEventListener('contextmenu', (event) => event.preventDefault());
  }
  bindPedal('btn-gas', 'gas');
  bindPedal('btn-brake', 'brake');
  bindPedal('btn-left', 'left');
  bindPedal('btn-right', 'right');
  bindPedal('btn-drift', 'drift');
  bindPedal('btn-item', 'item', true);

  window.addEventListener('blur', () => {
    keys.clear();
    clearMouse();
    if (mode === 'race' || mode === 'countdown') pauseGame();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (mode === 'race' || mode === 'countdown')) pauseGame();
  });
  window.addEventListener('resize', () => {
    if (!shotParam) renderer.resize();
  });

  hud = createHud(track, {
    onStart: startRace,
    onPause: togglePause,
    onRestart: restartFromAnywhere,
    onSound: toggleSound,
    onResume: resumeGame,
    onMenu: backToMenu,
    onAgain: startRace,
  });
  renderer.resize();

  // ------------------------------------------------------------ simulation step

  function updateFollowCamera(dt) {
    const p = race.player;
    const loc = p.loc ?? track.locate(p.x, p.y, p.hints);
    let tx;
    let ty;
    if (loc.shortOn && !loc.mainOn) {
      tx = track.shortcut.tx[loc.shortI];
      ty = track.shortcut.ty[loc.shortI];
    } else {
      tx = track.tx[loc.mainI];
      ty = track.ty[loc.mainI];
    }
    const targetAngle = Math.atan2(ty, tx);
    const lead = 62 + clamp(Math.abs(p.speed), 0, 470) * 0.17;
    camera.x = damp(camera.x, p.x + tx * lead, 6.5, dt);
    camera.y = damp(camera.y, p.y + ty * lead, 6.5, dt);
    camera.angle = wrapAngle(camera.angle + angleDelta(camera.angle, targetAngle) * (1 - Math.exp(-5 * dt)));
    const ratio = clamp(Math.abs(p.speed) / 430, 0, 1.1);
    const targetZoom = lerp(0.93, 0.8, clamp(ratio, 0, 1)) - (p.boostTime > 0 ? 0.035 : 0);
    camera.zoom = damp(camera.zoom, targetZoom, 2.6, dt);
    camera.anchorX = 0.5;
    camera.anchorY = 0.57;
  }

  function tickCountdown(dt) {
    countdownT -= dt;
    const label = countdownT > 2.6 ? '3' : countdownT > 1.6 ? '2' : countdownT > GO_AT ? '1' : 'GO!';
    if (label !== countdownStage) {
      countdownStage = label;
      hud.countdown(label, label === 'GO!');
      audio.play(label === 'GO!' ? 'goBeep' : 'beep');
      if (label === 'GO!') announce('Go!');
    }
    if (countdownT <= 0) {
      countdownT = 0;
      setMode('race');
      hud.hideBanner();
      announce('Racing. Three laps.');
    }
  }

  function tickRacePhysics() {
    const p = race.player;
    const flashBefore = p.lapFlash || 0;
    const controls = finishTimer > 0 ? ZERO_CONTROLS : readPlayerControls();
    stepRace(race, STEP, controls);
    if (p.lapFlash > 1.2 && flashBefore <= 1.2 && !p.finished) {
      audio.play('lap');
      const nextLap = Math.min(race.laps, p.lap + 1);
      hud.showBanner(nextLap >= race.laps ? 'FINAL LAP!' : `LAP ${nextLap}/${race.laps}`, 1.35);
    }
    if (p.finished && finishTimer <= 0 && mode !== 'results') {
      finishTimer = 1.2;
      hud.showBanner('FINISH!', 1.2);
    }
    if (finishTimer > 0) {
      finishTimer -= STEP;
      if (finishTimer <= 0) enterResults();
    }
    updateFollowCamera(STEP);
  }

  function stepSimulation(dt) {
    accumulator += dt;
    let steps = 0;
    while (accumulator >= STEP && steps < 8) {
      if (mode === 'countdown') {
        tickCountdown(STEP);
        if (countdownT <= GO_AT) tickRacePhysics();
        race.fx.update(STEP);
      } else if (mode === 'race') {
        tickRacePhysics();
        race.fx.update(STEP);
      } else if (mode === 'results') {
        race.fx.update(STEP);
      } else if (mode === 'menu') {
        race.fx.update(STEP);
      }
      accumulator -= STEP;
      steps += 1;
      if (mode !== 'countdown' && mode !== 'race' && mode !== 'results' && mode !== 'menu') break;
    }
    if (steps === 8) accumulator = 0;
  }

  // ------------------------------------------------------------ frame

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - lastFrame) / 1000, MAX_FRAME);
    lastFrame = now;
    sceneTime += dt;

    if (mode === 'paused') {
      // simulation frozen; only repaint the held frame
      renderer.draw(race, camera, sceneTime);
      return;
    }

    stepSimulation(dt);

    if (mode === 'menu') {
      // slow drifting attraction camera over the grid, shifted right of the title card
      const cam = {
        x: 1135 + Math.sin(sceneTime * 0.13) * 42,
        y: 520,
        angle: -0.34 + Math.sin(sceneTime * 0.1) * 0.05,
        zoom: 0.74 + Math.sin(sceneTime * 0.07) * 0.012,
        anchorX: 0.67,
        anchorY: 0.55,
      };
      renderer.draw(race, cam, sceneTime);
    } else {
      renderer.draw(race, camera, sceneTime);
      hud.update(race, dt);
      const p = race.player;
      const racing = mode === 'race' && finishTimer <= 0 && !p.finished;
      audio.updateEngine(clamp(Math.abs(p.speed) / 430, 0, 1.15), racing);
      // highlight whichever pedals are being held, keyboard or mouse
      hud.pulsePedal('gas', keys.has('KeyW') || keys.has('ArrowUp') || mouse.gas);
      hud.pulsePedal('brake', keys.has('KeyS') || keys.has('ArrowDown') || mouse.brake);
      hud.pulsePedal('left', keys.has('KeyA') || keys.has('ArrowLeft') || mouse.left);
      hud.pulsePedal('right', keys.has('KeyD') || keys.has('ArrowRight') || mouse.right);
      hud.pulsePedal('drift', keys.has('Space') || mouse.drift);
    }
  }

  // ------------------------------------------------------------ boot

  attract = makeAttractRace();
  race = attract;
  setMode('menu');
  hud.setSoundLabel(false);
  announce('Lantern GP. Press Enter or click Start Race.');
  requestAnimationFrame(frame);

  // small debug handle for automated checks (not used by the game itself)
  window.__lantern = {
    get mode() { return mode; },
    get race() { return race; },
    get camera() { return camera; },
    get track() { return track; },
    startRace,
    togglePause,
  };
}
