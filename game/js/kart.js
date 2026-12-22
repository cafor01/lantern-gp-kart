// Lantern GP — kart.js
// Kart physics and state: throttle/brake/steer, hold-to-drift with a charged mini-turbo on release,
// teapot boost, spin (one full turn per hit), shield that swallows one hit, off-track slowdown,
// solid walls (bridge rails, lantern posts, stalls, world edge), river falls with a safe respawn,
// and the per-kart lap/gate bookkeeping the race director reads.
import { clamp, lerp, damp, wrapAngle, angleDelta } from './util.js';

export const KART = {
  radius: 15,
  length: 46,
  width: 28,
  maxSpeed: 430,
  reverseSpeed: 150,
  accel: 560,
  brake: 820,
  coastDrag: 150,
  turnRate: 2.15,
  driftBaseTurn: 2.35,
  driftTightTurn: 3.35,
  driftLooseTurn: 1.45,
  driftMinSpeed: 155,
  driftAngleBase: 0.3,
  driftAngleSteer: 0.2,
  driftChargeRate: 1.0,
  driftMaxCharge: 1.5,
  driftTier1: 0.4,
  driftTier2: 0.85,
  driftTier3: 1.3,
  turboDur: [0.44, 0.7, 0.98],
  turboFactor: [1.28, 1.34, 1.42],
  boostFactor: 1.42,
  boostMaxTime: 2.4,
  spinDuration: 1.0,
  hitCooldown: 0.65,
  spawnGuard: 0.85,
  shieldDuration: 11,
  offSpeedFactor: 0.5,
  offAccelFactor: 0.45,
  wallBounce: 0.35,
  railInset: 5,
};

let nextKartId = 0;

export class Kart {
  constructor(config) {
    this.id = config.id ?? nextKartId++;
    this.name = config.name ?? 'Kart';
    this.color = config.color ?? '#29d9ff';
    this.accent = config.accent ?? '#ffffff';
    this.number = config.number ?? (this.id + 1);
    this.isPlayer = Boolean(config.isPlayer);
    this.speedMul = 1;
    this.ai = null;
    this.reset(config.grid ?? { x: 0, y: 0, heading: 0, slot: 0 });
  }

  /** Return to the starting grid with an empty item slot and a clean race record. */
  reset(grid) {
    this.x = grid.x;
    this.y = grid.y;
    this.heading = grid.heading;
    this.speed = 0;
    this.steer = 0;
    this.throttle = 0;
    this.prevX = this.x;
    this.prevY = this.y;
    this.gridSlot = grid.slot ?? 0;
    this.speedMul = this.isPlayer ? 1 : 0.97;
    this.driftActive = false;
    this.driftDir = 0;
    this.driftAngle = 0;
    this.driftCharge = 0;
    this.driftTier = 0;
    this.boostTime = 0;
    this.boostFactor = 1;
    this.boostKind = '';
    this.shieldTime = 0;
    this.spinTime = 0;
    this.spinElapsed = 0;
    this.spinAngle = 0;
    this.hitCooldown = 0;
    this.falling = 0;
    this.respawnFreeze = 0;
    this.item = null;
    this.itemRoll = 0;
    this.itemCycle = 0;
    this.itemHold = 0;
    this.itemRollSeed = 0;
    this.lap = 0;
    this.nextGate = 1;
    this.finished = false;
    this.finishOrder = 0;
    this.finishTime = 0;
    this.lapStartTime = 0;
    this.lapTimes = [];
    this.bestLap = 0;
    this.rank = this.gridSlot + 1;
    this.score = 0;
    this.shortcutThisLap = false;
    this.shortcutLaps = 0;
    this.teleported = false;
    this.dustTimer = 0;
    this.wrongWayTime = 0;
    this.surface = 'stone';
    this.loc = null;
    this.hints = { main: grid.i ?? -1, short: -1, river: -1 };
    this.lastSafe = { x: grid.x, y: grid.y, heading: grid.heading, mainI: grid.i ?? 0, shortI: 0, onShortcut: false };
    this.events = [];
    this.trackStats = { topSpeed: 0, drifts: 0, hits: 0, falls: 0 };
  }

  /** Unit heading vector. */
  get fx() { return Math.cos(this.heading); }
  get fy() { return Math.sin(this.heading); }

  /** Current drift charge as an integer tier: 0 none, 1 blue, 2 orange, 3 pink. */
  get chargeTier() {
    if (!this.driftActive) return 0;
    return this.driftCharge >= KART.driftTier3 ? 3 : this.driftCharge >= KART.driftTier2 ? 2 : this.driftCharge >= KART.driftTier1 ? 1 : 0;
  }

  /** Is the kart temporarily out of control (spinning, fished out of the river, or frozen on respawn)? */
  get outOfControl() {
    return this.spinTime > 0 || this.falling > 0 || this.respawnFreeze > 0;
  }

  /**
   * Apply an item or hazard hit. Returns 'blocked' when a shield lantern eats it, 'spin' when the
   * kart starts its single spin, or 'ignored' while it is already spinning, falling or shielded by
   * the short post-hit grace window.
   */
  applyHit(source = 'hit') {
    if (this.finished || this.falling > 0 || this.respawnFreeze > 0) return 'ignored';
    if (this.spinTime > 0 || this.hitCooldown > 0) return 'ignored';
    if (this.shieldTime > 0) {
      this.shieldTime = 0;
      this.hitCooldown = 0.7;
      this.events.push('shieldBlock');
      return 'blocked';
    }
    this.spinTime = KART.spinDuration;
    this.spinElapsed = 0;
    this.spinAngle = 0;
    this.hitCooldown = 0;
    this.cancelDrift();
    this.boostTime = 0;
    this.trackStats.hits += 1;
    this.events.push('spin');
    return 'spin';
  }

  /** End an active drift without granting a mini-turbo. */
  cancelDrift() {
    this.driftActive = false;
    this.driftCharge = 0;
    this.driftTier = 0;
  }

  /** Grant a speed boost for a duration; stronger or longer boosts win, never stack into infinity. */
  applyBoost(duration, factor, kind = 'turbo') {
    const remaining = this.boostTime;
    if (remaining <= 0 || factor > this.boostFactor) this.boostFactor = factor;
    this.boostTime = Math.min(KART.boostMaxTime, Math.max(remaining, duration));
    this.boostKind = kind;
    this.events.push('boost');
  }

  /** One physics step of 1/60 s. Returns the list of events produced this step. */
  update(dt, controls, env) {
    const track = env.track;
    const colliders = env.colliders ?? [];
    this.events.length = 0;
    this.prevX = this.x;
    this.prevY = this.y;
    this.teleported = false;

    if (this.hitCooldown > 0) this.hitCooldown = Math.max(0, this.hitCooldown - dt);
    if (this.shieldTime > 0) {
      this.shieldTime -= dt;
      if (this.shieldTime <= 0) {
        this.shieldTime = 0;
        this.events.push('shieldEnd');
      }
    }
    if (this.boostTime > 0) {
      this.boostTime -= dt;
      if (this.boostTime <= 0) {
        this.boostTime = 0;
        this.boostFactor = 1;
        this.events.push('boostEnd');
      }
    }
    this.itemHold += dt;

    // Fished out of the river: wait for the rescue rope, then respawn at the last safe stone.
    if (this.falling > 0) {
      this.falling -= dt;
      this.speed = Math.max(0, this.speed - 600 * dt);
      this.spinAngle += 4.5 * dt;
      if (this.falling <= 0) this._respawn(track);
      return this.events;
    }
    if (this.respawnFreeze > 0) {
      this.respawnFreeze -= dt;
      this.speed = 0;
      this.steer = 0;
      this.surface = 'stone';
      return this.events;
    }

    // Spinning out: exactly one full turn, no steering, speed bleeds away.
    if (this.spinTime > 0) {
      this.spinElapsed += dt;
      const k = clamp(this.spinElapsed / KART.spinDuration, 0, 1);
      // ease-in then settle: one clean 360-degree revolution
      this.spinAngle = Math.PI * 2 * (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k));
      this.speed = Math.max(0, this.speed - 680 * dt);
      this._move(dt, track, colliders, true);
      if (this.spinElapsed >= KART.spinDuration) {
        this.spinTime = 0;
        this.spinAngle = 0;
        this.hitCooldown = Math.max(this.hitCooldown, KART.hitCooldown);
        this.events.push('spinEnd');
      }
      return this.events;
    }

    const off = this.surface === 'off';
    const throttle = controls.throttle || 0;
    const brake = controls.brake || 0;
    const steer = controls.steer || 0;
    const wantDrift = Boolean(controls.drift);
    this.steer = steer;

    // ---- drift state machine
    if (!this.driftActive) {
      if (wantDrift && Math.abs(steer) > 0.25 && this.speed > KART.driftMinSpeed && throttle > 0) {
        this.driftActive = true;
        this.driftDir = Math.sign(steer);
        this.driftAngle = 0;
        this.driftCharge = 0;
        this.driftTier = 0;
        this.trackStats.drifts += 1;
        this.events.push('driftStart');
      }
    } else if (!wantDrift) {
      // Player let go of the drift button: release the charged mini-turbo.
      const tier = this.chargeTier;
      if (tier > 0 && this.speed > 80) {
        this.applyBoost(KART.turboDur[tier - 1], KART.turboFactor[tier - 1], 'turbo' + tier);
        this.events.push('miniturbo', 'tier' + tier);
      }
      this.cancelDrift();
    } else if (this.speed < KART.driftMinSpeed * 0.55) {
      this.cancelDrift();
    }

    // ---- steering
    const speedFactor = clamp(Math.abs(this.speed) / 130, 0, 1) * (1 - 0.12 * clamp(this.speed / KART.maxSpeed, 0, 1));
    if (this.driftActive) {
      const along = clamp(steer * this.driftDir, -1, 1);
      const rate = along >= 0
        ? lerp(KART.driftBaseTurn, KART.driftTightTurn, along)
        : lerp(KART.driftBaseTurn, KART.driftLooseTurn, -along);
      this.heading = wrapAngle(this.heading + this.driftDir * rate * speedFactor * dt);
      const targetAngle = this.driftDir * (KART.driftAngleBase + KART.driftAngleSteer * Math.max(0, along) + 0.14 * clamp(this.driftCharge / KART.driftTier3, 0, 1));
      this.driftAngle = damp(this.driftAngle, targetAngle, 8, dt);
      this.driftCharge = Math.min(KART.driftMaxCharge, this.driftCharge + KART.driftChargeRate * (0.72 + 0.5 * Math.max(0, along)) * dt);
      const tier = this.chargeTier;
      if (tier > this.driftTier) {
        this.driftTier = tier;
        this.events.push('tierUp');
      }
    } else {
      this.heading = wrapAngle(this.heading + steer * KART.turnRate * speedFactor * dt * (this.speed < 0 ? -1 : 1));
      this.driftAngle = damp(this.driftAngle, 0, 10, dt);
      this.driftCharge = 0;
    }

    // ---- longitudinal speed
    const boosting = this.boostTime > 0;
    const baseLimit = KART.maxSpeed * this.speedMul * (off ? KART.offSpeedFactor : 1) * (boosting ? this.boostFactor : 1) * (this.driftActive ? 0.985 : 1);
    const limit = baseLimit;
    if (throttle > 0) {
      if (this.speed < 0) {
        this.speed = Math.min(0, this.speed + KART.brake * throttle * dt);
      } else if (this.speed < limit) {
        const accelScale = (1 - 0.7 * clamp(this.speed / limit, 0, 1)) * (off ? KART.offAccelFactor : 1) * (boosting ? 1.9 : 1);
        this.speed = Math.min(limit, this.speed + KART.accel * throttle * accelScale * dt);
      }
    }
    if (brake > 0) {
      if (this.speed > 0) this.speed = Math.max(0, this.speed - KART.brake * brake * dt);
      else {
        const revLimit = KART.reverseSpeed * (off ? 0.6 : 1);
        this.speed = Math.max(-revLimit, this.speed - KART.accel * 0.6 * brake * dt);
      }
    }
    if (throttle <= 0 && brake <= 0) {
      const drag = KART.coastDrag + Math.abs(this.speed) * 0.28 + (off ? 260 : 0);
      if (this.speed > 0) this.speed = Math.max(0, this.speed - drag * dt);
      else if (this.speed < 0) this.speed = Math.min(0, this.speed + drag * dt);
    }
    if (this.speed > limit) {
      // over the limit (boost ended, or just ran onto the grass): scrub speed quickly
      const scrub = (off ? 3.2 : 1.6) * (this.speed - limit);
      this.speed = Math.max(limit, this.speed - scrub * dt);
    }

    this._move(dt, track, colliders, false);
    return this.events;
  }

  /** Integrate movement, resolve walls, then classify the surface and update safe-respawn memory. */
  _move(dt, track, colliders, spinning) {
    this.x += Math.cos(this.heading) * this.speed * dt;
    this.y += Math.sin(this.heading) * this.speed * dt;

    // World edge (solid sea wall around the night market).
    const b = track.world.bounds;
    if (this.x < b.minX + KART.radius) { this.x = b.minX + KART.radius; this._bounceNormal(1, 0, 0.6, 'edge'); }
    else if (this.x > b.maxX - KART.radius) { this.x = b.maxX - KART.radius; this._bounceNormal(-1, 0, 0.6, 'edge'); }
    if (this.y < b.minY + KART.radius) { this.y = b.minY + KART.radius; this._bounceNormal(0, 1, 0.6, 'edge'); }
    else if (this.y > b.maxY - KART.radius) { this.y = b.maxY - KART.radius; this._bounceNormal(0, -1, 0.6, 'edge'); }

    // Solid posts, tree trunks and stall corners.
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = this.x - c.x;
      const dy = this.y - c.y;
      const minD = c.r + KART.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minD * minD || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      this.x = c.x + nx * minD;
      this.y = c.y + ny * minD;
      this._bounceNormal(nx, ny, 0.35, 'wall');
    }

    // Locate against the circuit and shortcut.
    const loc = track.locate(this.x, this.y, this.hints);
    this.hints.main = loc.mainI;
    this.hints.short = loc.shortI;
    if (loc.riverI >= 0) this.hints.river = loc.riverI;

    // Main-loop bridge railings are solid: push back inside the deck and bounce.
    if (loc.mainOn && loc.onBridge) {
      const lim = track.hw[loc.mainI] - KART.railInset;
      if (Math.abs(loc.mainLat) > lim) {
        const side = Math.sign(loc.mainLat);
        const nx = track.nx[loc.mainI] * side;
        const ny = track.ny[loc.mainI] * side;
        const push = Math.abs(loc.mainLat) - lim;
        this.x -= nx * push;
        this.y -= ny * push;
        this._bounceNormal(-nx, -ny, 0.3, 'rail');
        const reloc = track.locate(this.x, this.y, this.hints);
        this.hints.main = reloc.mainI;
      }
    }

    this.loc = loc;
    this.surface = loc.surface;
    const stats = this.trackStats;
    if (this.speed > stats.topSpeed) stats.topSpeed = this.speed;

    if (loc.surface === 'water' && !spinning) {
      this._fallInRiver();
      return;
    }
    if (loc.surface === 'stone') {
      this._rememberSafe(track, loc);
    } else if (loc.surface === 'off') {
      this.dustTimer -= dt;
      if (this.dustTimer <= 0) {
        this.dustTimer = 0.11;
        this.events.push('dust');
      }
    }
  }

  _bounceNormal(nx, ny, restitution, kind) {
    const vx = Math.cos(this.heading) * this.speed;
    const vy = Math.sin(this.heading) * this.speed;
    const vn = vx * nx + vy * ny;
    if (vn < 0) {
      const tx = vx - (1 + restitution) * vn * nx;
      const ty = vy - (1 + restitution) * vn * ny;
      let newSpeed = Math.hypot(tx, ty) * 0.84;
      if (newSpeed < 12) newSpeed = 0;
      this.speed = newSpeed;
      if (newSpeed > 0) this.heading = Math.atan2(ty, tx);
      this.events.push(kind);
    }
  }

  _rememberSafe(track, loc) {
    const safe = this.lastSafe;
    if (loc.shortOn && !loc.mainOn) {
      const i = loc.shortI;
      const lat = clamp(loc.shortLat, -track.shortcut.hw[i] * 0.25, track.shortcut.hw[i] * 0.25);
      safe.x = track.shortcut.x[i] + track.shortcut.nx[i] * lat;
      safe.y = track.shortcut.y[i] + track.shortcut.ny[i] * lat;
      const dir = Math.cos(this.heading) * track.shortcut.tx[i] + Math.sin(this.heading) * track.shortcut.ty[i] >= 0 ? 1 : -1;
      safe.heading = Math.atan2(track.shortcut.ty[i] * dir, track.shortcut.tx[i] * dir);
      safe.mainI = track.shortcut.split;
      safe.shortI = i;
      safe.onShortcut = true;
    } else if (loc.mainOn) {
      const i = loc.mainI;
      const lat = clamp(loc.mainLat, -track.hw[i] * 0.25, track.hw[i] * 0.25);
      safe.x = track.x[i] + track.nx[i] * lat;
      safe.y = track.y[i] + track.ny[i] * lat;
      const dir = Math.cos(this.heading) * track.tx[i] + Math.sin(this.heading) * track.ty[i] >= 0 ? 1 : -1;
      safe.heading = Math.atan2(track.ty[i] * dir, track.tx[i] * dir);
      safe.mainI = i;
      safe.onShortcut = false;
    }
  }

  _fallInRiver() {
    this.falling = 0.95;
    this.speed = 0;
    this.cancelDrift();
    this.boostTime = 0;
    this.boostFactor = 1;
    this.spinAngle = 0;
    this.trackStats.falls += 1;
    this.events.push('splash');
  }

  _respawn(track) {
    const safe = this.lastSafe;
    this.x = safe.x;
    this.y = safe.y;
    this.heading = safe.heading;
    this.speed = 0;
    this.falling = 0;
    this.spinAngle = 0;
    this.spinTime = 0;
    this.respawnFreeze = 0.55;
    this.hitCooldown = Math.max(this.hitCooldown, 1.1);
    this.teleported = true;
    this.driftAngle = 0;
    this.cancelDrift();
    this.hints = { main: safe.mainI, short: safe.onShortcut ? safe.shortI : -1, river: -1 };
    this.surface = 'stone';
    this.events.push('respawn');
  }
}

/** Angle from the kart's nose to a world point (positive = target is to the kart's right). */
export function bearingTo(kart, x, y) {
  return angleDelta(kart.heading, Math.atan2(y - kart.y, x - kart.x));
}
