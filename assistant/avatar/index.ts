// The mascot: a floating handheld console drawn on Canvas 2D with fake 3D (front face + side face).
// Logical size 120 x 140, fitted into whatever size the canvas has (set canvas.width/height to css size x devicePixelRatio).
// frame() allocates nothing but the DOMRect from getBoundingClientRect.

import type { AvatarModule } from '../../contracts/modules';
import type { MascotState } from '../../contracts/assistant';
import { C, INK, OUTLINE_PX, PAPER, shade } from '../../contracts/theme';

const LW = 120, LH = 140;
const BX = 60, BY0 = 78; // body centre
const W = 46, H = 80, D = 15; // body width, height, depth
const ARM = 30; // full arm length (two links of 15)
const TAU = Math.PI * 2;
const SIDE = shade(PAPER, 0.16);
const SCREEN = C.grassLight;
const SCREEN_EDGE = shade(C.grassLight, 0.22);
const KEYS = shade(PAPER, 0.1);

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const damp = (cur: number, target: number, lambda: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));

// scratch outputs (no allocation per frame)
let elbowX = 0, elbowY = 0;
function solveElbow(sx: number, sy: number, hx: number, hy: number, side: number) {
  const dx = hx - sx, dy = hy - sy;
  const d = Math.max(1e-3, Math.min(ARM - 0.05, Math.hypot(dx, dy)));
  const h = Math.sqrt(Math.max(0, (ARM / 2) * (ARM / 2) - (d / 2) * (d / 2)));
  let px = -dy / d, py = dx / d;
  // bend outwards (away from the body) and downwards
  if (px * side < 0 || (Math.abs(px) < 0.2 && py < 0)) { px = -px; py = -py; }
  elbowX = (sx + hx) / 2 + px * h;
  elbowY = (sy + hy) / 2 + py * h;
}

function drawArm(ctx: CanvasRenderingContext2D, sx: number, sy: number, hx: number, hy: number, side: number) {
  solveElbow(sx, sy, hx, hy, side);
  // clamp the hand to the arm length
  let dx = hx - sx, dy = hy - sy;
  const d = Math.hypot(dx, dy);
  if (d > ARM) { dx *= ARM / d; dy *= ARM / d; }
  const ex = sx + dx, ey = sy + dy;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.quadraticCurveTo(elbowX, elbowY, ex, ey);
  ctx.lineWidth = 5; ctx.strokeStyle = INK; ctx.stroke();
  ctx.lineWidth = 2; ctx.strokeStyle = PAPER; ctx.stroke();
  ctx.beginPath();
  ctx.arc(ex, ey, 4.6, 0, TAU);
  ctx.fillStyle = PAPER; ctx.fill();
  ctx.lineWidth = OUTLINE_PX; ctx.strokeStyle = INK; ctx.stroke();
}

export const createMascot: AvatarModule['createMascot'] = (canvas) => {
  const c2d = canvas.getContext('2d')!;
  let state: MascotState = 'idle';
  let mood: 'neutral' | 'smug' | 'worried' = 'neutral';
  let hasLook = false, lookX = 0, lookY = 0;
  let hasPoint = false, pointX = 0, pointY = 0;
  let last = -1;
  let yaw = 0, lean = 0, thinkAmt = 0, attAmt = 0, pointAmt = 0;
  let eX = 0, eY = 0;
  let nextBlink = 2, blinkT = -1;
  let nextGlance = 3, glanceUntil = 0, gX = 0, gY = 0;
  let antX = 0, antY = 0, antVX = 0, antVY = 0, pax = BX, pay = BY0 - H / 2, pvx = 0, pvy = 0;
  let side = 1;
  let thinkDir = 1;
  const handX = [0, 0], handY = [0, 0];
  let moodAmtSmug = 0, moodAmtWorried = 0;
  let initArms = true;

  function kick() {
    antVX += (Math.random() - 0.5) * 260;
    antVY += (Math.random() - 0.3) * 120;
  }

  function frame(now: number) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || canvas.width < 2) return;
    let dt = last < 0 ? 1 / 60 : now - last;
    last = now;
    dt = clamp(dt, 0.001, 0.05);
    const sCss = Math.min(rect.width / LW, rect.height / LH);
    const pageX0 = rect.left + (rect.width - LW * sCss) / 2;
    const pageY0 = rect.top + (rect.height - LH * sCss) / 2;
    const sPx = Math.min(canvas.width / LW, canvas.height / LH);
    const offPx = (canvas.width - LW * sPx) / 2, offPy = (canvas.height - LH * sPx) / 2;

    // ---- animation state ----
    const think = state === 'thinking', att = state === 'attention';
    thinkAmt = damp(thinkAmt, think ? 1 : 0, 6, dt);
    attAmt = damp(attAmt, att ? 1 : 0, 6, dt);
    pointAmt = damp(pointAmt, hasPoint ? 1 : 0, 7, dt);
    moodAmtSmug = damp(moodAmtSmug, mood === 'smug' ? 1 : 0, 9, dt);
    moodAmtWorried = damp(moodAmtWorried, mood === 'worried' ? 1 : 0, 9, dt);

    const bob = Math.sin(now * 1.8) * 3 + (att ? Math.sin(now * 6) * 1.2 : 0);
    const bx = BX, by = BY0 + bob;
    const bodyPageX = pageX0 + bx * sCss, bodyPageY = pageY0 + by * sCss;

    // ---- yaw / lean ----
    let yawT: number, leanT = 0;
    const tx = hasPoint ? pointX : lookX, ty = hasPoint ? pointY : lookY;
    const hasT = hasPoint || hasLook;
    const ddx = tx - bodyPageX;
    if (hasPoint) yawT = clamp(ddx / 220, -1, 1) * 0.95;
    else if (think) {
      if (hasLook) thinkDir = ddx >= 0 ? 1 : -1;
      else thinkDir = bodyPageX < window.innerWidth / 2 ? 1 : -1;
      yawT = thinkDir * (20 * Math.PI) / 180;
    } else if (hasLook) yawT = clamp(ddx / 500, -1, 1) * 0.6;
    else yawT = Math.sin(now * 0.37) * 0.07;
    if (att && hasT && !hasPoint) leanT = clamp(ddx / 400, -1, 1) * 0.12;
    if (att) leanT += Math.sin(now * 3.2) * 0.04;
    yaw = damp(yaw, yawT, hasPoint ? 7 : 5, dt);
    lean = damp(lean, leanT * (1 - pointAmt), 6, dt);

    const cosY = Math.max(0.36, Math.abs(Math.cos(yaw)));
    const fw = W * cosY, sw = D * Math.abs(Math.sin(yaw));
    const total = fw + sw;
    const left = bx - total / 2;
    const sideLeft = yaw > 0; // turned to its right: we see its left side
    const fx0 = sideLeft ? left + sw : left;
    const fcx = fx0 + fw / 2;
    const top = by - H / 2, bot = by + H / 2;

    // ---- eyes ----
    if (now > nextBlink) { blinkT = 0; nextBlink = now + 2.2 + Math.random() * 3.2; }
    let blink = 0;
    if (blinkT >= 0) { blinkT += dt; const u = blinkT / 0.16; blink = u < 1 ? Math.sin(u * Math.PI) : 0; if (u >= 1) blinkT = -1; }
    if (now > nextGlance) { gX = (Math.random() - 0.5) * 2; gY = (Math.random() - 0.5) * 1.2; glanceUntil = now + 0.7 + Math.random() * 0.8; nextGlance = now + 2.2 + Math.random() * 3.5; }
    let eXT = 0, eYT = -0.4;
    if (hasT) {
      const eyePX = pageX0 + fcx * sCss, eyePY = pageY0 + (by - 19) * sCss;
      const dx = tx - eyePX, dy = ty - eyePY;
      const len = Math.max(1, Math.hypot(dx, dy));
      const k = Math.min(1, len / (120 * sCss));
      eXT = (dx / len) * 5 * k; eYT = (dy / len) * 3.4 * k;
    } else if (think) { eXT = thinkDir * 3.5; eYT = -2.6; }
    else if (now < glanceUntil) { eXT = gX * 4.5; eYT = gY * 2.5; }
    eX = damp(eX, eXT, 14, dt); eY = damp(eY, eYT, 14, dt);

    // ---- antenna spring (relative displacement of the ball lags body motion) ----
    const ax = bx + Math.sin(yaw) * 3, ay = top;
    const vx = (ax - pax) / dt, vy = (ay - pay) / dt;
    const accX = clamp((vx - pvx) / dt, -2500, 2500), accY = clamp((vy - pvy) / dt, -2500, 2500);
    pax = ax; pay = ay; pvx = vx; pvy = vy;
    antVX += (-180 * antX - 5.5 * antVX - accX) * dt;
    antVY += (-180 * antY - 5.5 * antVY - accY) * dt;
    antX = clamp(antX + antVX * dt, -13, 13);
    antY = clamp(antY + antVY * dt, -10, 10);

    // ---- arms ----
    if (hasPoint) { const dx = pointX - bodyPageX; if (Math.abs(dx) > 14 * sCss) side = dx > 0 ? 1 : -1; }
    else if (att && hasLook) side = lookX - bodyPageX >= 0 ? 1 : -1;
    const shY = by - 6;
    const lx = left - 1, rx = left + total + 1;
    const cl = Math.cos(lean), sl = Math.sin(lean);
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const shX = i === 0 ? lx : rx;
      // rest pose, with a gentle sway
      let hx = s * 8 + Math.sin(now * 1.3 + i) * 1.5, hy = 22 + Math.sin(now * 1.7 + i * 2) * 1.2;
      if (att && !hasPoint && s === side) { hx = s * 15 + Math.sin(now * 11) * 7; hy = -20 + Math.sin(now * 11) * 2; }
      if (think && s === 1) { hx = fcx + 7 - shX; hy = (by + 1) - shY; }
      if (hasPoint && s === side) {
        const dx = pointX - (pageX0 + shX * sCss), dy = pointY - (pageY0 + shY * sCss);
        const len = Math.max(1, Math.hypot(dx, dy));
        const ux = (dx * cl + dy * sl) / len, uy = (-dx * sl + dy * cl) / len;
        hx = ux * ARM; hy = uy * ARM;
      }
      if (initArms) { handX[i] = hx; handY[i] = hy; }
      const lam = hasPoint && s === side ? 11 : 9;
      handX[i] = damp(handX[i], hx, lam, dt);
      handY[i] = damp(handY[i], hy, lam, dt);
    }
    initArms = false;

    // ---- draw ----
    const g = c2d;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(sPx, 0, 0, sPx, offPx, offPy);
    g.lineJoin = 'round'; g.lineCap = 'round';
    // ground shadow
    g.fillStyle = INK; g.globalAlpha = 0.14;
    g.beginPath(); g.ellipse(bx, 131, 22 - bob * 0.8, 4 - bob * 0.15, 0, 0, TAU); g.fill();
    g.globalAlpha = 1;

    g.save();
    g.translate(bx, by + 30); g.rotate(lean); g.translate(-bx, -(by + 30));

    // antenna
    const ballX = ax + antX, ballY = ay - 27 + antY;
    g.beginPath(); g.moveTo(ax, ay + 1); g.quadraticCurveTo(ax + antX * 0.15, ay - 14, ballX, ballY);
    g.lineWidth = 3.6; g.strokeStyle = INK; g.stroke();
    g.lineWidth = 1.3; g.strokeStyle = PAPER; g.stroke();
    g.beginPath(); g.arc(ballX, ballY, 4.6, 0, TAU); g.fillStyle = C.power; g.fill(); g.lineWidth = OUTLINE_PX; g.strokeStyle = INK; g.stroke();

    // body: side face then front face
    g.lineWidth = OUTLINE_PX; g.strokeStyle = INK;
    if (sw > 0.5) {
      const nx = sideLeft ? fx0 : fx0 + fw, fxs = sideLeft ? left : left + total;
      const sk = 5 * Math.abs(Math.sin(yaw));
      g.beginPath();
      g.moveTo(nx, top + 8); g.lineTo(fxs, top + 8 - sk * 1.2); g.lineTo(fxs, bot - 8 - sk * 1.2); g.lineTo(nx, bot - 8);
      g.closePath();
      g.fillStyle = SIDE; g.fill(); g.stroke();
    }
    g.beginPath(); g.roundRect(fx0, top, fw, H, Math.min(11, fw / 2)); g.fillStyle = PAPER; g.fill(); g.stroke();

    // front features (squeezed horizontally by cos yaw)
    g.save();
    g.translate(fcx, by); g.scale(fw / W, 1);
    g.lineWidth = OUTLINE_PX;
    // screen
    g.beginPath(); g.roundRect(-19, -34, 38, 30, 5); g.fillStyle = SCREEN; g.fill(); g.stroke();
    g.beginPath(); g.moveTo(-16, -31.5); g.lineTo(16, -31.5); g.lineWidth = 1.2; g.strokeStyle = SCREEN_EDGE; g.stroke();
    g.strokeStyle = INK; g.lineWidth = OUTLINE_PX;
    // eyes
    const lid = moodAmtSmug * 0.5;
    for (let i = 0; i < 2; i++) {
      const ex = (i === 0 ? -8 : 8) + eX + yaw * 2, ey = -20 + eY;
      let ry = 4.6 * (1 - blink * 0.92);
      if (thinkAmt > 0 && i === 1) ry = Math.max(0.9, ry * (1 - 0.7 * thinkAmt));
      g.beginPath(); g.ellipse(ex, ey, 3.1, ry, 0, 0, TAU); g.fillStyle = INK; g.fill();
      if (lid > 0.02) {
        const yCut = ey - ry + 2 * ry * lid;
        g.fillStyle = SCREEN;
        g.fillRect(ex - 4.5, ey - ry - 2, 9, yCut - (ey - ry - 2));
        g.beginPath(); g.moveTo(ex - 4.2, yCut); g.lineTo(ex + 4.2, yCut); g.lineWidth = 1.8; g.stroke();
      }
    }
    g.lineWidth = 1.8;
    if (moodAmtWorried > 0.1) {
      g.globalAlpha = moodAmtWorried;
      g.beginPath(); g.moveTo(-13, -28 + eY * 0.3); g.lineTo(-4.5, -31.5 + eY * 0.3); g.moveTo(4.5, -31.5 + eY * 0.3); g.lineTo(13, -28 + eY * 0.3); g.stroke();
      g.beginPath(); g.moveTo(-4, -8); g.quadraticCurveTo(0, -11.5, 4, -8); g.stroke();
      g.globalAlpha = 1;
    }
    if (moodAmtSmug > 0.1) {
      g.globalAlpha = moodAmtSmug;
      g.beginPath(); g.moveTo(-5, -9); g.quadraticCurveTo(1, -6.5, 7, -11.5); g.stroke();
      g.globalAlpha = 1;
    }
    // buttons: four small on the left, one big red on the right
    g.lineWidth = 1.8;
    const bxs = -12, bys = 20;
    for (let i = 0; i < 4; i++) {
      const bx2 = bxs + (i === 0 ? -6 : i === 1 ? 6 : 0), by2 = bys + (i === 2 ? -6 : i === 3 ? 6 : 0);
      g.beginPath(); g.arc(bx2, by2, 3.1, 0, TAU); g.fillStyle = C.solar; g.fill(); g.stroke();
    }
    g.beginPath(); g.arc(12, 17, 7.5, 0, TAU); g.fillStyle = C.danger; g.fill(); g.lineWidth = OUTLINE_PX; g.stroke();
    g.beginPath(); g.arc(10, 14.5, 2.6, Math.PI, Math.PI * 1.6); g.lineWidth = 1.6; g.strokeStyle = PAPER; g.stroke();
    g.strokeStyle = INK;
    g.fillStyle = KEYS; g.lineWidth = 1.4;
    g.beginPath(); g.roundRect(-10, 33, 8, 3, 1.5); g.roundRect(2, 33, 8, 3, 1.5); g.fill(); g.stroke();
    g.restore();

    // arms (after the body)
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      drawArm(g, i === 0 ? lx : rx, shY, (i === 0 ? lx : rx) + handX[i], shY + handY[i], s);
    }
    g.restore();

    // bubbles (no text: shapes only)
    let showBang = false;
    if (att) { const p = (now % 3.6); showBang = p < 1.5; }
    if (showBang || thinkAmt > 0.5) {
      const p = att ? (now % 3.6) / 1.5 : 1;
      const pop = att ? Math.min(1, p * 5) : thinkAmt;
      g.save();
      g.translate(bx + 30, 24); g.scale(pop, pop);
      g.lineWidth = OUTLINE_PX; g.strokeStyle = INK; g.fillStyle = PAPER;
      g.beginPath(); g.moveTo(-6, 9); g.lineTo(-11, 16); g.lineTo(-1, 11); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.ellipse(0, 0, 14, 11, 0, 0, TAU); g.fill(); g.stroke();
      g.fillStyle = INK;
      if (att) {
        g.fillRect(-1.6, -6.5, 3.2, 8); g.beginPath(); g.arc(0, 5, 2, 0, TAU); g.fill();
      } else {
        for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(-7 + i * 7, Math.sin(now * 6 - i * 1.1) * 1.8, 2, 0, TAU); g.fill(); }
      }
      g.restore();
    }
  }

  return {
    setState(s) { if (s !== state) { state = s; kick(); } },
    lookAt(p) {
      if (p) { if (!hasLook) kick(); hasLook = true; lookX = p.x; lookY = p.y; } else hasLook = false;
    },
    pointAt(p) {
      if (p) { if (!hasPoint) kick(); hasPoint = true; pointX = p.x; pointY = p.y; } else { if (hasPoint) kick(); hasPoint = false; }
    },
    frame,
    setMood(m) { if (m !== mood) { mood = m; kick(); } },
    destroy() { hasLook = hasPoint = false; },
  };
};
