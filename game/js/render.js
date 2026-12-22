// Lantern GP — render.js
// The 2.5D Canvas compositor. The whole static world (night ground, river, stone circuit, kerbs,
// bridge decks, grid, stall slabs, baked shadows and glow pools) is painted once into one ground
// canvas. Each frame the camera draws that canvas with a rotated, slightly tilted projection,
// adds live water ripples and flickering warm light, then draws every upright thing — scenery
// props, item boxes, hazards, paper planes, karts, particles — in depth order in screen space,
// with floating popups last. Nothing ever darkens the track: light is only added.
import { WORLD, paintNightGround, paintCircuit } from './track.js';
import { createScenery, paintSceneryGround, drawProp } from './scenery.js';
import { shade, alpha, clamp, lerp, TAU } from './util.js';
import { boxAvailableToPlayer } from './items.js';

/** Vertical foreshortening of the ground plane (the "slightly tilted" camera) and height lift. */
export const YSQ = 0.88;
export const ZLIFT = 0.72;
const ANCHOR_Y = 0.56;

export function createCamera() {
  return { x: 1150, y: 700, angle: 0, zoom: 0.85, anchorY: ANCHOR_Y };
}

/** Paint the full static world into one off-screen canvas (3600 x 2600 world pixels). */
export function buildGroundCanvas(track, scenery) {
  const canvas = document.createElement('canvas');
  canvas.width = WORLD.width;
  canvas.height = WORLD.height;
  const g = canvas.getContext('2d');
  paintNightGround(g, track);
  paintCircuit(g, track);
  paintSceneryGround(g, scenery);
  return canvas;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const view = { w: 1280, h: 720, dpr: 1 };
  let track = null;
  let scenery = null;
  let ground = null;
  let builtFor = null;

  function resize(forceW, forceH) {
    const dpr = forceW ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const w = forceW || window.innerWidth;
    const h = forceH || window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    view.w = w;
    view.h = h;
    view.dpr = dpr;
  }

  function prepare(trackArg) {
    if (builtFor === trackArg) return scenery;
    track = trackArg;
    scenery = createScenery(track);
    ground = buildGroundCanvas(track, scenery);
    builtFor = trackArg;
    return scenery;
  }

  /** Screen position of a world point; z is height above the ground in world units. */
  function project(cam, x, y, z = 0, shakeX = 0, shakeY = 0) {
    const dx = x - cam.x;
    const dy = y - cam.y;
    const sa = Math.sin(cam.angle);
    const ca = Math.cos(cam.angle);
    const camX = -dx * sa + dy * ca;
    const camY = -(dx * ca + dy * sa);
    const zl = cam.zoom * ZLIFT;
    return {
      x: view.w * (cam.anchorX ?? 0.5) + camX * cam.zoom + shakeX,
      y: view.h * (cam.anchorY ?? ANCHOR_Y) + camY * cam.zoom * YSQ + shakeY - z * zl,
      depth: camY,
      camX,
      camY,
    };
  }

  /** World-to-screen affine matrix for the ground plane, including the vertical squash. */
  function groundMatrix(cam, shakeX, shakeY) {
    const sa = Math.sin(cam.angle);
    const ca = Math.cos(cam.angle);
    const z = cam.zoom;
    const a = -z * sa;
    const b = -z * YSQ * ca;
    const c = z * ca;
    const d = -z * YSQ * sa;
    const e = view.w * (cam.anchorX ?? 0.5) + shakeX - (a * cam.x + c * cam.y);
    const f = view.h * (cam.anchorY ?? ANCHOR_Y) + shakeY - (b * cam.x + d * cam.y);
    return { a, b, c, d, e, f };
  }

  function drawWaterAndLight(race, cam, time) {
    const river = track.river;
    // animated ripples glide along the river
    ctx.lineCap = 'round';
    for (let j = 8; j < river.n - 8; j += 4) {
      const off = Math.sin(time * 0.9 + j * 0.31) * river.halfWidth * 0.55;
      const slide = Math.sin(time * 1.3 + j * 0.17) * 10;
      const cx = river.x[j] + river.nx[j] * off + river.tx[j] * slide;
      const cy = river.y[j] + river.ny[j] * off + river.ty[j] * slide;
      const len = 16 + 12 * Math.sin(j * 1.3);
      const a = 0.10 + 0.18 * (0.5 + 0.5 * Math.sin(time * 1.8 + j * 0.83));
      ctx.strokeStyle = `rgba(168,236,252,${a.toFixed(3)})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx - river.tx[j] * len, cy - river.ty[j] * len);
      ctx.quadraticCurveTo(cx + river.nx[j] * 5, cy + river.ny[j] * 5, cx + river.tx[j] * len, cy + river.ty[j] * len);
      ctx.stroke();
    }
    // live flicker for the larger warm pools (additive only)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < scenery.glows.length; i++) {
      const g = scenery.glows[i];
      if (g.r < 60) continue;
      const flick = 0.62 + 0.38 * Math.sin(time * 2.6 + i * 1.97) * Math.sin(time * 1.1 + i * 0.73);
      const rr = g.r * 0.6;
      const grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, rr);
      grad.addColorStop(0, `rgba(${g.color},${(g.alpha * flick * 0.6).toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(${g.color},${(g.alpha * flick * 0.22).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${g.color},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(g.x, g.y, rr, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawGroundRings(race) {
    for (const ring of race.fx.rings) {
      const k = clamp(ring.life / ring.maxLife, 0, 1);
      const r = lerp(ring.startRadius, ring.radius, 1 - k);
      ctx.save();
      ctx.globalAlpha = k * 0.9;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = ring.width * (0.45 + 0.55 * k);
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  // ------------------------------------------------------------ local-frame sprite helpers

  function makeLocalView(cam, time) {
    const sa = Math.sin(cam.angle);
    const ca = Math.cos(cam.angle);
    return {
      time,
      zoom: cam.zoom,
      camAngle: cam.angle,
      lift: (z) => -z * ZLIFT,
      ground: (vx, vy) => ({ x: -sa * vx + ca * vy, y: YSQ * (-ca * vx - sa * vy) }),
    };
  }

  function glowIn(ctx, x, y, r, rgb, a) {
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${rgb},${a})`);
    grad.addColorStop(0.5, `rgba(${rgb},${a * 0.34})`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawItemBox(ctx, box, view) {
    const L = view.lift;
    const t = view.time;
    const bob = Math.sin(t * 2.4 + box.phase + box.id * 0.9) * 3.2;
    const z = 22 + bob;
    const y = L(z);
    // ground shadow
    ctx.fillStyle = 'rgba(4,8,16,0.36)';
    ctx.beginPath();
    ctx.ellipse(0, 3, 19 - bob * 0.5, 9.5, 0, 0, TAU);
    ctx.fill();
    glowIn(ctx, 0, y, 46, '255,196,96', box.flash > 0 ? 0.85 : 0.5 + 0.1 * Math.sin(t * 3 + box.id));
    ctx.save();
    ctx.translate(0, y);
    ctx.rotate(Math.sin(t * 1.5 + box.phase) * 0.1);
    // gift-lantern cube
    const g = ctx.createLinearGradient(0, -20, 0, 20);
    g.addColorStop(0, '#fff0a8');
    g.addColorStop(0.45, '#ffb703');
    g.addColorStop(1, '#d94d3a');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-19, -19, 38, 38, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,22,18,0.92)';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    // inner glow frame
    ctx.strokeStyle = 'rgba(255,246,214,0.85)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(-14.5, -14.5, 29, 29, 5);
    ctx.stroke();
    // cream ribbon cross
    ctx.fillStyle = '#fff6dc';
    ctx.fillRect(-5, -19, 10, 38);
    ctx.fillRect(-19, -5, 38, 10);
    ctx.strokeStyle = 'rgba(120,60,20,0.5)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-5, -19, 10, 38);
    ctx.strokeRect(-19, -5, 38, 10);
    // question emblem
    ctx.fillStyle = '#3a1428';
    ctx.beginPath();
    ctx.arc(0, 0, 9.5, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#ffe9a8';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffe9a8';
    ctx.font = '900 14px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 1);
    ctx.restore();
    // orbiting glints
    for (let k = 0; k < 3; k++) {
      const a = t * 2.2 + k * 2.094 + box.id;
      const gx = Math.cos(a) * 27;
      const gy = y + Math.sin(a) * 9 - 6;
      ctx.fillStyle = 'rgba(255,248,214,0.9)';
      ctx.beginPath();
      ctx.arc(gx, gy, 2.1, 0, TAU);
      ctx.fill();
    }
  }

  function drawHazard(ctx, h, view) {
    const L = view.lift;
    const t = view.time;
    const fade = h.life < 2.2 ? clamp(h.life / 2.2, 0, 1) : 1;
    const arm = h.arm > 0 ? 0.55 : 1;
    ctx.save();
    ctx.globalAlpha = fade;
    // oil slick on the ground (flattened a little like the ground plane)
    const slick = ctx.createRadialGradient(0, 0, 3, 0, 0, h.radius + 8);
    slick.addColorStop(0, 'rgba(52,30,14,0.88)');
    slick.addColorStop(0.5, 'rgba(96,52,18,0.72)');
    slick.addColorStop(0.82, 'rgba(180,110,40,0.42)');
    slick.addColorStop(1, 'rgba(240,170,70,0)');
    ctx.fillStyle = slick;
    ctx.beginPath();
    ctx.ellipse(0, 1, h.radius + 6, (h.radius + 6) * 0.62, 0, 0, TAU);
    ctx.fill();
    // iridescent sheen rings
    ctx.lineWidth = 2;
    for (const [col, k] of [['rgba(255,120,210,0.65)', 0.64], ['rgba(120,230,255,0.55)', 0.5], ['rgba(255,220,120,0.6)', 0.36]]) {
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.ellipse(0, 0, (h.radius + 8) * k, (h.radius + 8) * k * 0.6, 0.2, 0.4 + Math.sin(t * 2 + k * 5), Math.PI * 1.3 + Math.sin(t * 2 + k * 5));
      ctx.stroke();
    }
    // the open oil-paper umbrella tilted above the slick, slowly turning
    const lift = L(12 + 2 * Math.sin(t * 3 + h.x * 0.03));
    const spin = h.angle * 0.4 + h.age * h.spin;
    glowIn(ctx, 0, lift, 34, '255,200,110', 0.4 * arm);
    ctx.save();
    ctx.translate(0, lift);
    ctx.rotate(spin);
    ctx.scale(1, 0.72);
    // canopy cone with 8 ribs
    const canopy = ctx.createRadialGradient(0, 0, 2, 0, 0, 31);
    canopy.addColorStop(0, '#fff3c9');
    canopy.addColorStop(0.45, '#ffc857');
    canopy.addColorStop(1, '#e0643c');
    ctx.fillStyle = canopy;
    ctx.beginPath();
    ctx.moveTo(31, 0);
    for (let k = 1; k <= 8; k++) {
      const a = (k / 8) * TAU;
      ctx.lineTo(Math.cos(a - 0.4) * 31, Math.sin(a - 0.4) * 31);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(110,42,26,0.9)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      ctx.strokeStyle = k % 2 === 0 ? 'rgba(255,246,214,0.8)' : 'rgba(150,60,34,0.6)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 29, Math.sin(a) * 29);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#7b3f22';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();
    // handle poking out from under the canopy
    ctx.strokeStyle = '#6b3f2a';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, lift + L(4));
    ctx.lineTo(9, lift + 10);
    ctx.stroke();
    // warning ticks while the slick is armed
    for (let k = 0; k < 4; k++) {
      const a = t * 2.4 + k * 1.57;
      ctx.fillStyle = `rgba(255,224,138,${(0.45 + 0.4 * Math.sin(t * 5 + k)) * arm})`;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * (h.radius + 4), Math.sin(a) * (h.radius + 4) * 0.6, 2.6, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPlane(ctx, p, view, camAngle) {
    const L = view.lift;
    const y = L(26 + 3 * Math.sin(p.age * 9));
    ctx.fillStyle = 'rgba(4,8,16,0.25)';
    ctx.beginPath();
    ctx.ellipse(3, 5, 13, 7, 0, 0, TAU);
    ctx.fill();
    glowIn(ctx, 0, y, 28, '140,220,255', 0.4);
    ctx.save();
    ctx.translate(0, y);
    ctx.rotate(p.heading - camAngle);
    // folded paper plane, nose up
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.lineTo(21, 14);
    ctx.lineTo(0, 7);
    ctx.lineTo(-21, 14);
    ctx.closePath();
    const g = ctx.createLinearGradient(-16, -16, 16, 14);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.55, '#dff4ff');
    g.addColorStop(1, '#8fd8ff');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#1b6f9c';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
    // centre fold
    ctx.strokeStyle = 'rgba(40,130,180,0.85)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.lineTo(0, 7);
    ctx.stroke();
    ctx.fillStyle = '#38a9e0';
    ctx.beginPath();
    ctx.moveTo(-21, 14);
    ctx.lineTo(0, 7);
    ctx.lineTo(0, 13);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.lineTo(4, -8);
    ctx.lineTo(0, -10);
    ctx.lineTo(-4, -8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function paintKartBody(ctx, kart, time) {
    const body = kart.color;
    const accent = kart.accent;
    const dark = shade(body, -0.42);
    const deeper = shade(body, -0.62);
    const light = shade(body, 0.38);
    // wheels
    ctx.fillStyle = '#12151f';
    for (const [wx, wy, ww, wh] of [[-16, -16, 7, 13], [16, -16, 7, 13], [-17, 6, 8, 16], [17, 6, 8, 16]]) {
      ctx.beginPath();
      ctx.roundRect(wx - ww / 2, wy, ww, wh, 3);
      ctx.fill();
    }
    ctx.fillStyle = '#3a4052';
    ctx.fillRect(-16, 19, 32, 3.4);
    // rear spoiler
    ctx.fillStyle = deeper;
    ctx.beginPath();
    ctx.roundRect(-17, 15, 34, 6, 2.4);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(-11, 15, 22, 6);
    ctx.strokeStyle = 'rgba(8,12,22,0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-17, 15, 34, 6, 2.4);
    ctx.stroke();
    // side pods
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.roundRect(-21, -9, 7, 19, 3.5);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(14, -9, 7, 19, 3.5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8,12,22,0.75)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // main shell
    const grad = ctx.createLinearGradient(-14, -20, 14, 20);
    grad.addColorStop(0, light);
    grad.addColorStop(0.45, body);
    grad.addColorStop(1, dark);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -25);
    ctx.quadraticCurveTo(8, -23, 12.5, -13);
    ctx.lineTo(15, 4);
    ctx.lineTo(13, 18);
    ctx.quadraticCurveTo(0, 22, -13, 18);
    ctx.lineTo(-15, 4);
    ctx.lineTo(-12.5, -13);
    ctx.quadraticCurveTo(-8, -23, 0, -25);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(8,12,22,0.9)';
    ctx.lineWidth = 2.3;
    ctx.lineJoin = 'round';
    ctx.stroke();
    // cream racing stripe
    ctx.fillStyle = 'rgba(255,247,228,0.92)';
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(4.6, -10);
    ctx.lineTo(3.6, 13);
    ctx.lineTo(-3.6, 13);
    ctx.lineTo(-4.6, -10);
    ctx.closePath();
    ctx.fill();
    // accent chevrons on the front fenders
    ctx.fillStyle = alpha(accent, 0.92);
    ctx.beginPath();
    ctx.moveTo(-10, -11);
    ctx.lineTo(-6, -13);
    ctx.lineTo(-4.5, -8);
    ctx.lineTo(-8.5, -6);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(10, -11);
    ctx.lineTo(6, -13);
    ctx.lineTo(4.5, -8);
    ctx.lineTo(8.5, -6);
    ctx.closePath();
    ctx.fill();
    // front bumper
    ctx.fillStyle = '#f6efe2';
    ctx.beginPath();
    ctx.roundRect(-10, -27, 20, 5, 2.2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,24,36,0.82)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // cockpit and driver
    ctx.fillStyle = '#131826';
    ctx.beginPath();
    ctx.ellipse(0, -2.5, 8, 9.2, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = accent === '#ffffff' ? '#fff3d6' : accent;
    ctx.beginPath();
    ctx.arc(0, -5, 6.1, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,14,24,0.85)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.roundRect(-5, -6.6, 10, 3.4, 1.6);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(-2.3, -8.2, 1.4, 0, TAU);
    ctx.fill();
    // number disc on the nose
    ctx.fillStyle = '#fff5df';
    ctx.beginPath();
    ctx.arc(0, -15.5, 5.2, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,14,24,0.8)';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = '#20242f';
    ctx.font = '900 7.4px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(kart.number), 0, -15);
    // gloss streak along the left flank
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-9.5, -12);
    ctx.quadraticCurveTo(-12, -4, -11, 8);
    ctx.stroke();
    // tiny festival lantern tied to the rear-right corner
    ctx.strokeStyle = '#2c1c15';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(12, 16);
    ctx.lineTo(15, 9);
    ctx.stroke();
    glowIn(ctx, 15, 12, 11, '255,190,96', 0.55);
    ctx.fillStyle = '#ffcf6a';
    ctx.beginPath();
    ctx.ellipse(15, 12.5, 3.3, 4, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#c62336';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawKart(ctx, kart, view, time) {
    const L = view.lift;
    const rot = kart.heading - view.camAngle;
    // soft shadow on the stone
    ctx.save();
    ctx.translate(3, 5);
    ctx.rotate(rot);
    ctx.fillStyle = 'rgba(4,8,16,0.42)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 15.5, 25, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // shield lantern bubble: soft golden sphere around the kart
    if (kart.shieldTime > 0) {
      const pulse = 1 + 0.05 * Math.sin(time * 7 + kart.id);
      const cy = L(22);
      const r = 37 * pulse;
      const g = ctx.createRadialGradient(0, cy, r * 0.2, 0, cy, r);
      g.addColorStop(0, 'rgba(255,244,200,0.03)');
      g.addColorStop(0.72, 'rgba(255,214,110,0.10)');
      g.addColorStop(0.9, 'rgba(255,214,110,0.34)');
      g.addColorStop(1, 'rgba(255,248,214,0.78)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, cy, r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,232,160,0.95)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, cy, r, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,126,200,0.5)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, cy, r - 4.5, 0, TAU);
      ctx.stroke();
      // orbiting lantern spark on the bubble
      const a = time * 3.2 + kart.id * 1.3;
      const ox = Math.cos(a) * r;
      const oy = cy + Math.sin(a) * r * 0.9;
      glowIn(ctx, ox, oy, 16, '255,220,130', 0.8);
      ctx.fillStyle = '#fff1bf';
      ctx.beginPath();
      ctx.arc(ox, oy, 3, 0, TAU);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(0, L(1.5));
    if (kart.falling > 0) {
      // half submerged: sink lower and add a splash ring
      ctx.translate(0, 8);
    }
    ctx.rotate(rot + (kart.spinTime > 0 ? kart.spinAngle : 0));

    // boost flame / teapot steam burst behind the rear bumper
    if (kart.boostTime > 0 && kart.spinTime <= 0) {
      const teapot = kart.boostKind === 'teapot';
      const flick = 1 + 0.18 * Math.sin(time * 34 + kart.id * 2.1);
      ctx.save();
      if (teapot) {
        const fg = ctx.createLinearGradient(0, 20, 0, 48 * flick);
        fg.addColorStop(0, 'rgba(255,248,214,0.95)');
        fg.addColorStop(0.5, 'rgba(255,196,70,0.85)');
        fg.addColorStop(1, 'rgba(255,120,40,0)');
        ctx.fillStyle = fg;
      } else {
        const fg = ctx.createLinearGradient(0, 20, 0, 44 * flick);
        fg.addColorStop(0, 'rgba(255,255,255,0.95)');
        fg.addColorStop(0.45, 'rgba(110,225,255,0.9)');
        fg.addColorStop(1, 'rgba(60,120,255,0)');
        ctx.fillStyle = fg;
      }
      ctx.beginPath();
      ctx.moveTo(-9, 21);
      ctx.quadraticCurveTo(-5, 34 * flick, 0, teapot ? 42 * flick : 37 * flick);
      ctx.quadraticCurveTo(5, 34 * flick, 9, 21);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.moveTo(-4.5, 21);
      ctx.lineTo(0, 31 * flick);
      ctx.lineTo(4.5, 21);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    paintKartBody(ctx, kart, time);

    // drift charge glow on the rear wheels (sparks are particles, this is the ember bed)
    if (kart.driftActive && kart.driftCharge > 0.15) {
      const tier = kart.chargeTier;
      const col = tier === 3 ? '255,90,209' : tier === 2 ? '255,162,43' : tier === 1 ? '90,209,255' : '255,224,138';
      const a = 0.35 + 0.2 * Math.sin(time * 24);
      glowIn(ctx, -13, 14, 13, col, a);
      glowIn(ctx, 13, 14, 13, col, a);
      if (tier >= 1) {
        // little charge pips on the rear spoiler
        for (let k = 0; k < 3; k++) {
          ctx.fillStyle = k < tier ? `rgb(${col})` : 'rgba(20,26,40,0.55)';
          ctx.beginPath();
          ctx.arc(-6 + k * 6, 18.5, 2.1, 0, TAU);
          ctx.fill();
        }
      }
    }
    ctx.restore();

    // spin swirl: three little stars orbiting overhead while the kart makes its single turn
    if (kart.spinTime > 0) {
      const cy = L(46);
      const k = 1 - kart.spinTime / 1.12;
      for (let s = 0; s < 3; s++) {
        const a = time * 11 + s * 2.094;
        const x = Math.cos(a) * 24;
        const y = cy + Math.sin(a) * 8;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a * 2);
        ctx.fillStyle = s === 0 ? '#ffe08a' : s === 1 ? '#ff9f1c' : '#ffffff';
        ctx.strokeStyle = 'rgba(30,20,10,0.8)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let p = 0; p < 5; p++) {
          const ra = (p / 5) * TAU - Math.PI / 2;
          const rb = ra + TAU / 10;
          ctx.lineTo(Math.cos(ra) * 6.5, Math.sin(ra) * 6.5);
          ctx.lineTo(Math.cos(rb) * 2.8, Math.sin(rb) * 2.8);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // shield front sheen again over the body so the kart clearly sits inside the bubble
    if (kart.shieldTime > 0) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#fff3c4';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(-10, L(34), 15, 6, -0.5, Math.PI * 0.9, Math.PI * 1.7);
      ctx.stroke();
      ctx.restore();
    }

    // player's YOU marker
    if (kart.isPlayer) {
      const bob = Math.sin(time * 4.5) * 2;
      const my = L(62) + bob;
      ctx.save();
      ctx.translate(0, my);
      ctx.fillStyle = '#ffe08a';
      ctx.strokeStyle = '#0a1020';
      ctx.lineWidth = 2.6;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-7, -13);
      ctx.lineTo(7, -13);
      ctx.lineTo(0, -2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.font = '900 13px "Trebuchet MS", "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = '#0a1020';
      ctx.strokeText('YOU', 0, -20);
      ctx.fillStyle = '#ffe08a';
      ctx.fillText('YOU', 0, -20);
      ctx.restore();
    }
  }

  function drawParticle(ctx, p, view) {
    const ratio = clamp(p.life / p.maxLife, 0, 1);
    const y = view.lift(p.z);
    ctx.save();
    ctx.globalAlpha = Math.min(1, ratio * 1.35);
    if (p.shape === 'spark') {
      const g = view.ground(p.vx, p.vy);
      const len = clamp(Math.hypot(g.x, g.y) * 0.14, 2.5, 11);
      const gl = Math.hypot(g.x, g.y) || 1;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1.2, p.size * 0.8);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo((-g.x / gl) * len, y + (-g.y / gl) * len);
      ctx.stroke();
    } else if (p.shape === 'puff') {
      ctx.globalAlpha = 0.42 * ratio;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(0, y, p.size, 0, TAU);
      ctx.fill();
    } else if (p.shape === 'rect') {
      ctx.translate(0, y);
      ctx.rotate(p.spin || 0);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size * 0.6, -p.size * 0.35, p.size * 1.2, p.size * 0.7);
    } else {
      const g = ctx.createRadialGradient(0, y, 0, 0, y, p.size);
      g.addColorStop(0, p.color);
      g.addColorStop(0.6, p.color2 || p.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, y, p.size, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------ frame composition

  function draw(race, cam, time) {
    const fx = race.fx;
    const shakeX = fx.shake.x;
    const shakeY = fx.shake.y;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#081120';
    ctx.fillRect(0, 0, view.w, view.h);

    // ---- ground plane
    const m = groundMatrix(cam, shakeX, shakeY);
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(ground, 0, 0);
    drawWaterAndLight(race, cam, time);
    drawGroundRings(race);

    // ---- upright layer, depth-sorted
    const entities = [];
    const depthOf = (x, y) => {
      const dx = x - cam.x;
      const dy = y - cam.y;
      return -(dx * Math.cos(cam.angle) + dy * Math.sin(cam.angle));
    };
    for (const prop of scenery.props) entities.push({ kind: 'prop', ref: prop, depth: depthOf(prop.x, prop.y) + (prop.type === 'bush' ? 0.5 : 0) });
    for (const box of race.system.boxes) {
      if (boxAvailableToPlayer(race, box)) entities.push({ kind: 'box', ref: box, depth: depthOf(box.x, box.y) });
    }
    for (const h of race.system.hazards) entities.push({ kind: 'hazard', ref: h, depth: depthOf(h.x, h.y) - 0.4 });
    for (const p of race.system.planes) entities.push({ kind: 'plane', ref: p, depth: depthOf(p.x, p.y) + 0.3 });
    for (const kart of race.karts) entities.push({ kind: 'kart', ref: kart, depth: depthOf(kart.x, kart.y) });
    for (const p of fx.particles) entities.push({ kind: 'particle', ref: p, depth: depthOf(p.x, p.y) + 0.6 });
    entities.sort((a, b) => a.depth - b.depth);

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    const local = makeLocalView(cam, time);
    for (const ent of entities) {
      const ref = ent.ref;
      if (ent.kind === 'prop') {
        const p = project(cam, ref.x, ref.y, 0, shakeX, shakeY);
        if (p.x < -260 || p.x > view.w + 260 || p.y < -180 || p.y > view.h + 260) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(cam.zoom, cam.zoom);
        drawProp(ctx, ref, local);
        ctx.restore();
      } else if (ent.kind === 'box') {
        const p = project(cam, ref.x, ref.y, 0, shakeX, shakeY);
        if (p.x < -80 || p.x > view.w + 80 || p.y < -120 || p.y > view.h + 80) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(cam.zoom, cam.zoom);
        drawItemBox(ctx, ref, local);
        ctx.restore();
      } else if (ent.kind === 'hazard') {
        const p = project(cam, ref.x, ref.y, 0, shakeX, shakeY);
        if (p.x < -100 || p.x > view.w + 100 || p.y < -120 || p.y > view.h + 80) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(cam.zoom, cam.zoom);
        drawHazard(ctx, ref, local);
        ctx.restore();
      } else if (ent.kind === 'plane') {
        const p = project(cam, ref.x, ref.y, 0, shakeX, shakeY);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(cam.zoom, cam.zoom);
        drawPlane(ctx, ref, local, cam.angle);
        ctx.restore();
      } else if (ent.kind === 'kart') {
        const p = project(cam, ref.x, ref.y, 0, shakeX, shakeY);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(cam.zoom, cam.zoom);
        drawKart(ctx, ref, local, time);
        ctx.restore();
      } else if (ent.kind === 'particle') {
        const p = project(cam, ref.x, ref.y, 0, shakeX, shakeY);
        if (p.x < -60 || p.x > view.w + 60 || p.y < -100 || p.y > view.h + 60) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(cam.zoom, cam.zoom);
        drawParticle(ctx, ref, local);
        ctx.restore();
      }
    }

    // ---- floating text popups in crisp screen space
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    for (const pop of fx.popups) {
      const k = clamp(pop.life / pop.maxLife, 0, 1);
      const p = project(cam, pop.x, pop.y, pop.z + pop.rise * (1 - k), shakeX, shakeY);
      const size = Math.round(pop.size * clamp(cam.zoom, 0.78, 1.12));
      ctx.save();
      ctx.globalAlpha = Math.min(1, k * 1.6);
      ctx.font = `${pop.weight} ${size}px "Trebuchet MS", "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3.5, size * 0.24);
      ctx.strokeStyle = pop.shadow;
      ctx.strokeText(pop.text, p.x, p.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, p.x, p.y);
      ctx.restore();
    }
  }

  return { ctx, view, resize, prepare, project, draw, get track() { return track; }, get scenery() { return scenery; } };
}
