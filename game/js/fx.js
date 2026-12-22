// Lantern GP — fx.js
// Lightweight capped particle system: drift sparks, boost steam, wall sparks, river splashes,
// pickup rings, floating text popups, finish confetti and screen shake. Uses its own seeded
// random stream so staged screenshots replay the same particles.

import { clamp, createRng } from './util.js';

const MAX_PARTICLES = 900;
const MAX_POPUPS = 40;
const MAX_RINGS = 40;

export function createFx(seed = 1) {
  const rng = createRng(seed);
  const particles = [];
  const rings = [];
  const popups = [];
  const shake = { x: 0, y: 0, mag: 0, time: 0 };

  function addParticle(p) {
    if (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push(p);
  }

  function jitter(amount) {
    return (rng() - 0.5) * 2 * amount;
  }

  const fx = {
    particles, rings, popups, shake,
    rng,

    clear() {
      particles.length = 0;
      rings.length = 0;
      popups.length = 0;
      shake.mag = 0;
      shake.x = 0;
      shake.y = 0;
    },

    /** A single particle at world (x, y); z is a visual height above the ground in world units. */
    emit(x, y, opts = {}) {
      const color = opts.color ?? '#ffffff';
      addParticle({
        x, y,
        z: opts.z ?? opts.lift ?? 0,
        vx: opts.vx ?? 0,
        vy: opts.vy ?? 0,
        vz: opts.vz ?? 0,
        life: opts.life ?? 0.5,
        maxLife: opts.life ?? 0.5,
        size: opts.size ?? 4,
        color,
        color2: opts.color2 ?? color,
        gravity: opts.gravity ?? 0,
        drag: opts.drag ?? 2.2,
        shape: opts.shape ?? 'circle',
        grow: opts.grow ?? 0,
        floor: opts.floor ?? 0,
      });
    },

    /** Omnidirectional burst; particles get random velocities, optional upward lift. */
    burst(x, y, opts = {}) {
      const count = opts.count ?? 12;
      const speed = opts.speed ?? 140;
      const spread = opts.spread ?? Math.PI;
      const baseAngle = opts.angle ?? 0;
      for (let i = 0; i < count; i++) {
        const angle = opts.angle === undefined ? rng() * Math.PI * 2 : baseAngle + (rng() - 0.5) * 2 * spread;
        const v = speed * (0.35 + rng() * 0.85);
        addParticle({
          x: x + jitter(opts.jitter ?? 4),
          y: y + jitter(opts.jitter ?? 4),
          z: opts.lift ? 10 + rng() * 10 : 4 + rng() * 6,
          vx: Math.cos(angle) * v + (opts.vx ?? 0),
          vy: Math.sin(angle) * v + (opts.vy ?? 0),
          vz: opts.lift ? 60 + rng() * (opts.liftSpeed ?? 150) : 0,
          life: (opts.life ?? 0.5) * (0.65 + rng() * 0.7),
          maxLife: (opts.life ?? 0.5) * (0.65 + rng() * 0.7),
          size: (opts.size ?? 4) * (0.7 + rng() * 0.6),
          color: rng() < 0.5 ? (opts.color ?? '#ffffff') : (opts.color2 ?? opts.color ?? '#ffffff'),
          gravity: opts.gravity ?? 0,
          drag: opts.drag ?? 2.6,
          shape: opts.shape ?? 'circle',
          grow: opts.grow ?? 0,
          floor: 0,
        });
      }
    },

    /** Two bright exhaust sparks from a rear wheel while drifting. */
    spark(x, y, color, strength = 1) {
      addParticle({
        x: x + jitter(3),
        y: y + jitter(3),
        z: 4 + rng() * 4,
        vx: jitter(55) * strength,
        vy: jitter(55) * strength,
        vz: 35 + rng() * 85 * strength,
        life: 0.22 + rng() * 0.2,
        maxLife: 0.42,
        size: 2.6 + rng() * 2.6 * strength,
        color,
        gravity: -40,
        drag: 1.6,
        shape: 'spark',
        grow: 0,
        floor: 0,
      });
    },

    /** Soft puff of dust / smoke. */
    puff(x, y, color = 'rgba(210,200,180,0.7)', size = 7, life = 0.45) {
      addParticle({
        x: x + jitter(4), y: y + jitter(4), z: 3,
        vx: jitter(22), vy: jitter(22), vz: 18 + rng() * 22,
        life, maxLife: life, size: size * (0.7 + rng() * 0.6), color, color2: color,
        gravity: 0, drag: 1.8, shape: 'puff', grow: 9, floor: 0,
      });
    },

    /** Sparkle trail for a paper plane. */
    emitTrail(x, y, color = '#bfe9ff') {
      addParticle({
        x: x + jitter(2), y: y + jitter(2), z: 12 + rng() * 8,
        vx: jitter(18), vy: jitter(18), vz: jitter(10),
        life: 0.34, maxLife: 0.34, size: 3 + rng() * 2, color, color2: '#ffffff',
        gravity: 0, drag: 1.2, shape: 'circle', grow: 0, floor: 0,
      });
    },

    /** Expanding shock ring on the ground; drawn by the renderer in world space. */
    ring(x, y, opts = {}) {
      if (rings.length >= MAX_RINGS) rings.shift();
      rings.push({
        x, y,
        radius: opts.radius ?? 50,
        life: opts.life ?? 0.45,
        maxLife: opts.life ?? 0.45,
        color: opts.color ?? '#ffe08a',
        width: opts.width ?? 5,
        startRadius: opts.startRadius ?? 8,
      });
    },

    /** Floating world-space text such as MINI-TURBO or SPUN!. */
    popup(x, y, text, color = '#ffffff', opts = {}) {
      if (popups.length >= MAX_POPUPS) popups.shift();
      popups.push({
        x, y, text, color,
        life: opts.life ?? 1.0,
        maxLife: opts.life ?? 1.0,
        size: opts.size ?? 26,
        rise: opts.rise ?? 44,
        z: opts.z ?? 40,
        weight: opts.weight ?? 900,
        shadow: opts.shadow ?? '#0b1020',
      });
    },

    /** Finish-line confetti that flutters down over the arch. */
    confetti(x, y, count = 90, spreadX = 360, spreadY = 150) {
      const colors = ['#ff4f6d', '#ffc21a', '#8fe033', '#29d9ff', '#b26bff', '#ff7be5', '#2fe6a6', '#fff1b8'];
      for (let i = 0; i < count; i++) {
        addParticle({
          x: x + jitter(spreadX),
          y: y + jitter(spreadY),
          z: 140 + rng() * 150,
          vx: jitter(70),
          vy: jitter(50),
          vz: -70 - rng() * 90,
          life: 1.8 + rng() * 1.6,
          maxLife: 3.4,
          size: 4 + rng() * 5,
          color: colors[Math.floor(rng() * colors.length)],
          gravity: 220,
          drag: 1.4,
          shape: 'rect',
          grow: 0,
          floor: 2,
          flutter: 5 + rng() * 6,
          spin: rng() * 6.28,
        });
      }
    },

    /** Kick the camera for a heavy hit. */
    kick(mag, time = 0.28) {
      shake.mag = Math.max(shake.mag, mag);
      shake.time = Math.max(shake.time, time);
    },

    update(dt) {
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        const drag = Math.exp(-p.drag * dt);
        p.vx *= drag;
        p.vy *= drag;
        p.vz += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.z < p.floor) {
          p.z = p.floor;
          if (p.vz < 0) p.vz *= -0.35;
          p.vx *= 0.7;
          p.vy *= 0.7;
        }
        if (p.flutter) p.spin += p.flutter * dt;
        if (p.grow) p.size += p.grow * dt;
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        rings[i].life -= dt;
        if (rings[i].life <= 0) rings.splice(i, 1);
      }
      for (let i = popups.length - 1; i >= 0; i--) {
        popups[i].life -= dt;
        if (popups[i].life <= 0) popups.splice(i, 1);
      }
      if (shake.time > 0) {
        shake.time -= dt;
        const k = clamp(shake.time / 0.28, 0, 1);
        shake.x = jitter(1) * shake.mag * k * 2;
        shake.y = jitter(1) * shake.mag * k * 2;
        if (shake.time <= 0) {
          shake.mag = 0;
          shake.x = 0;
          shake.y = 0;
        }
      }
    },
  };
  return fx;
}
