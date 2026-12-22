// Lantern GP — hud.js
// The DOM heads-up display: large lap counter (Lap x/3), live position, timer and best lap,
// item slot with Canvas-drawn icons and roulette bar, the minimap showing every kart, the
// countdown numbers, lap banners, menu / pause / results overlays, and the record of which
// mouse buttons control what. It only reads race state; the game changes on other modules.
import { clamp } from './util.js';
import { formatTime, ordinal, buildResults } from './race.js';
import { ITEMS, itemById, displayItem, drawItemIcon, ITEM_BOXES, boxAvailableToPlayer } from './items.js';
import { TRACK_STYLE } from './track.js';

const MINIMAP = {
  width: 464,
  height: 320,
  pad: 24,
  xMin: 180,
  xMax: 3120,
  yMin: 260,
  yMax: 2400,
};

export function createHud(track, handlers = {}) {
  const $ = (id) => document.getElementById(id);
  const hud = $('hud');
  const el = {
    lap: $('lap-value'),
    timer: $('timer'),
    best: $('lap-best'),
    pos: $('position-value'),
    posSub: $('position-sub'),
    itemName: $('item-name'),
    itemHint: $('item-hint'),
    itemIcon: $('item-icon'),
    rollFill: $('item-roll-fill'),
    countdown: $('countdown'),
    banner: $('banner'),
    menu: $('menu'),
    pause: $('pause'),
    results: $('results'),
    resultsTitle: $('results-title'),
    resultsTime: $('results-time'),
    resultsTable: $('results-table'),
    resultsNote: $('results-note'),
    btnSound: $('btn-sound'),
    btnPause: $('btn-pause'),
    btnRestart: $('btn-restart'),
    btnStart: $('btn-start'),
    btnResume: $('btn-resume'),
    btnPauseRestart: $('btn-pause-restart'),
    btnMenu: $('btn-menu'),
    btnAgain: $('btn-again'),
    btnResultsMenu: $('btn-results-menu'),
    status: $('status'),
    minimap: $('minimap'),
    pedals: { left: $('btn-left'), right: $('btn-right'), drift: $('btn-drift'), item: $('btn-item'), gas: $('btn-gas'), brake: $('btn-brake') },
    legend: Array.from(document.querySelectorAll('canvas[data-item]')),
  };
  const itemCtx = el.itemIcon.getContext('2d');
  const miniCtx = el.minimap.getContext('2d');
  const cache = {};
  let bannerTimer = 0;
  let lastIcon = 'unset';
  let mode = 'menu';
  let lastCountdown = '';
  let lapPulseTimer = 0;
  let lastLapText = '';

  // ---- icon helpers
  function drawSlotIcon(id) {
    if (id === lastIcon) return;
    lastIcon = id;
    itemCtx.clearRect(0, 0, 144, 144);
    drawItemIcon(itemCtx, id, 144);
  }
  for (const cv of el.legend) {
    const ctx = cv.getContext('2d');
    drawItemIcon(ctx, cv.dataset.item, 72);
  }

  function setText(node, key, text) {
    if (cache[key] === text) return false;
    cache[key] = text;
    node.textContent = text;
    return true;
  }

  // ---- minimap mapping
  const mm = (() => {
    const { width: W, height: H, pad, xMin, xMax, yMin, yMax } = MINIMAP;
    const scale = Math.min((W - pad * 2) / (xMax - xMin), (H - pad * 2) / (yMax - yMin));
    const ox = (W - (xMax - xMin) * scale) / 2 - xMin * scale;
    const oy = (H - (yMax - yMin) * scale) / 2 - yMin * scale;
    return { scale, ox, oy, x: (x) => ox + x * scale, y: (y) => oy + y * scale };
  })();

  function drawMinimap(race) {
    const ctx = miniCtx;
    ctx.clearRect(0, 0, MINIMAP.width, MINIMAP.height);
    const river = track.river;
    // river ribbon
    ctx.beginPath();
    for (let j = 0; j < river.n; j += 4) {
      const x = mm.x(river.x[j]);
      const y = mm.y(river.y[j]);
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(38,138,184,0.55)';
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    // shortcut lane
    const sc = track.shortcut;
    ctx.beginPath();
    for (let j = 0; j < sc.n; j += 4) {
      const x = mm.x(sc.x[j]);
      const y = mm.y(sc.y[j]);
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#3a2604';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = '#ffbe2a';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    // main loop: dark rim, stone fill, kerb hint
    ctx.beginPath();
    for (let i = 0; i < track.n; i += 3) {
      const x = mm.x(track.x[i]);
      const y = mm.y(track.y[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = '#06101f';
    ctx.lineWidth = 38;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.strokeStyle = '#9d363c';
    ctx.lineWidth = 31;
    ctx.stroke();
    ctx.strokeStyle = '#d9cfbd';
    ctx.lineWidth = 25;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 9]);
    ctx.stroke();
    ctx.setLineDash([]);
    // start / finish line
    const g0 = track.gates[0];
    ctx.strokeStyle = '#fff5e1';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(mm.x(g0.ax), mm.y(g0.ay));
    ctx.lineTo(mm.x(g0.bx), mm.y(g0.by));
    ctx.stroke();
    // active item boxes as tiny amber dots
    ctx.fillStyle = 'rgba(255,209,102,0.85)';
    for (const box of race.system.boxes) {
      if (!boxAvailableToPlayer(race, box)) continue;
      ctx.beginPath();
      ctx.arc(mm.x(box.x), mm.y(box.y), 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    // karts: rivals first, the player on top with a bright ring
    for (const pass of [0, 1]) {
      for (const kart of race.karts) {
        if ((pass === 0) === kart.isPlayer) continue;
        const x = mm.x(kart.x);
        const y = mm.y(kart.y);
        ctx.beginPath();
        ctx.arc(x, y, kart.isPlayer ? 10.5 : 8, 0, Math.PI * 2);
        ctx.fillStyle = '#06101f';
        ctx.fill();
        if (kart.isPlayer) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.6;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(x, y, kart.isPlayer ? 7.4 : 5.8, 0, Math.PI * 2);
        ctx.fillStyle = kart.color;
        ctx.fill();
        if (kart.finished) {
          ctx.strokeStyle = '#ffe08a';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }
    }
  }

  // ---- overlays & mode
  function setMode(next) {
    mode = next;
    hud.className = `hud--${next}`;
    el.menu.classList.toggle('hidden', next !== 'menu');
    el.pause.classList.toggle('hidden', next !== 'paused');
    el.results.classList.toggle('hidden', next !== 'results');
    if (next !== 'countdown' && lastCountdown !== '') {
      el.countdown.classList.remove('show', 'go');
      el.countdown.textContent = '';
      lastCountdown = '';
    }
  }

  function countdown(text, isGo = false) {
    if (text === lastCountdown) return;
    lastCountdown = text;
    el.countdown.textContent = text;
    el.countdown.classList.toggle('show', text !== '');
    el.countdown.classList.toggle('go', isGo);
  }

  function showBanner(text, seconds = 1.5) {
    el.banner.textContent = text;
    el.banner.classList.add('show');
    bannerTimer = seconds;
  }

  function hideBanner() {
    el.banner.classList.remove('show');
    bannerTimer = 0;
  }

  function announce(text) {
    el.status.textContent = text;
  }

  function pulsePedal(name, active) {
    const node = el.pedals[name];
    if (node) node.classList.toggle('down', active);
  }

  function setSoundLabel(muted) {
    setText(el.btnSound, 'sound', muted ? 'SOUND OFF' : 'SOUND ON');
  }

  function update(race, dt) {
    const player = race.player;
    const running = mode === 'race' || mode === 'countdown' || mode === 'paused' || mode === 'results';

    // lap counter: player.lap counts completed laps, so the live lap is lap + 1
    const lapShown = clamp(player.finished ? race.laps : player.lap + 1, 1, race.laps);
    const lapText = `${lapShown}/${race.laps}`;
    if (setText(el.lap, 'lap', lapText) && lastLapText !== '' && running) {
      el.lap.classList.remove('pulse');
      void el.lap.offsetWidth;
      el.lap.classList.add('pulse');
    }
    lastLapText = lapText;
    setText(el.timer, 'timer', formatTime(player.finished ? player.finishTime : race.raceTime));
    setText(el.best, 'best', player.bestLap ? `BEST LAP ${formatTime(player.bestLap)}` : 'BEST LAP \u2014');
    setText(el.pos, 'pos', ordinal(player.rank));
    setText(el.posSub, 'posSub', player.finished ? (player.finishOrder === 1 ? 'WINNER' : 'FINISHED') : 'POSITION');

    // item slot + roulette; an active shield shows as the slot even after the item was used
    const shieldActive = !player.item && player.itemRoll <= 0 && player.shieldTime > 0;
    const shownId = player.itemRoll > 0 ? displayItem(player) : player.item ?? (shieldActive ? 'shield' : null);
    drawSlotIcon(shownId);
    if (shieldActive) {
      setText(el.itemName, 'itemName', 'SHIELD ACTIVE');
      setText(el.itemHint, 'itemHint', `${Math.ceil(player.shieldTime)}s \u00b7 BLOCKS ONE HIT`);
      el.itemName.classList.remove('rolling');
      if (cache.rollW !== 0) {
        el.rollFill.style.width = '0%';
        cache.rollW = 0;
      }
    } else if (player.itemRoll > 0) {
      setText(el.itemName, 'itemName', 'ROLLING...');
      setText(el.itemHint, 'itemHint', 'LUCK OF THE MARKET');
      el.itemName.classList.add('rolling');
      el.rollFill.style.width = `${Math.round((1 - player.itemRoll / ITEM_BOXES.rouletteTime) * 100)}%`;
    } else if (player.item) {
      const it = itemById(player.item);
      setText(el.itemName, 'itemName', it.name.toUpperCase());
      setText(el.itemHint, 'itemHint', 'PRESS E / CLICK ITEM');
      el.itemName.classList.remove('rolling');
      el.rollFill.style.width = '0%';
    } else {
      setText(el.itemName, 'itemName', 'ITEM SLOT');
      setText(el.itemHint, 'itemHint', 'DRIVE THROUGH A ? BOX');
      el.itemName.classList.remove('rolling');
      if (cache.rollW !== 0) {
        el.rollFill.style.width = '0%';
        cache.rollW = 0;
      }
    }
    if (player.itemRoll > 0) cache.rollW = 1;

    // banner fade timer runs on real dt
    if (bannerTimer > 0) {
      bannerTimer -= dt;
      if (bannerTimer <= 0) hideBanner();
    }
    drawMinimap(race);
  }

  function showResults(race) {
    const rows = buildResults(race);
    const place = race.playerPlace || race.player.rank;
    el.resultsTitle.textContent = '';
    const placeSpan = document.createElement('span');
    placeSpan.className = 'place';
    placeSpan.textContent = ordinal(place);
    el.resultsTitle.append(placeSpan, ` PLACE${place === 1 ? '!' : ''}`);
    el.resultsTime.textContent = formatTime(race.playerFinishTime || race.player.finishTime);
    el.resultsTable.textContent = '';
    rows.forEach((row, index) => {
      const div = document.createElement('div');
      div.className = `result-row${index === 0 ? ' first' : ''}${row.isPlayer ? ' player' : ''}`;
      const pos = document.createElement('span');
      pos.className = 'pos';
      pos.textContent = String(row.position);
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.style.background = `linear-gradient(180deg, ${row.accent}, ${row.color} 45%, ${row.color} 70%, rgba(0,0,0,0.35))`;
      const name = document.createElement('span');
      name.className = 'rname';
      name.textContent = row.name;
      if (row.isPlayer) {
        const tag = document.createElement('small');
        tag.textContent = 'YOU';
        name.append(tag);
      }
      const time = document.createElement('span');
      time.className = 'rtime';
      time.textContent = row.timeText;
      div.append(pos, chip, name, time);
      el.resultsTable.append(div);
    });
    const used = race.player.shortcutLaps;
    el.resultsNote.textContent = `Press Enter or R to race again \u00b7 Footbridge shortcut used on ${used} lap${used === 1 ? '' : 's'}`;
    announce(`Race complete. You finished ${ordinal(place)} of ${rows.length}.`);
  }

  // ---- button wiring (mouse + keyboard activation)
  function bind(id, fn) {
    const node = $(id);
    if (!node || !fn) return;
    node.addEventListener('click', (event) => {
      event.preventDefault();
      node.blur();
      fn();
    });
  }
  bind('btn-start', handlers.onStart);
  bind('btn-pause', handlers.onPause);
  bind('btn-restart', handlers.onRestart);
  bind('btn-sound', handlers.onSound);
  bind('btn-resume', handlers.onResume);
  bind('btn-pause-restart', handlers.onRestart);
  bind('btn-menu', handlers.onMenu);
  bind('btn-again', handlers.onAgain);
  bind('btn-results-menu', handlers.onMenu);

  setSoundLabel(false);

  return {
    setMode,
    update,
    countdown,
    showBanner,
    hideBanner,
    showResults,
    announce,
    pulsePedal,
    setSoundLabel,
    elements: el,
    get mode() { return mode; },
  };
}

export { ITEMS, TRACK_STYLE };
