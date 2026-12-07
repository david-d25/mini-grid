// Object sprites: 3/4 view, front face + roof, 2 px INK outline, side faces in shade(), light from the upper left.
// Sizes are drawn at final size (sources about 1.3x, factories about 1.4x of a "natural" size) so they dominate the map.
// `at` is the base point (bottom centre of the footprint) in the current ctx units (world units).

import { C, INK, OUTLINE_PX, PAPER, shade } from '../contracts/theme';
import type { DrawArgs, Sprite } from '../contracts/sprites';
import type { Factory, FactorySize, Source, SourceKind, Tier, Tower } from '../contracts/state';
import { lite } from './color';

export interface ObjSprite<S> extends Sprite<S> {
  /** Drawn after the night tint so lights glow. */
  glow?(a: DrawArgs, s: S): void;
}
export interface SrcDraw { src: Source; rot: number }

const TAU = Math.PI * 2;

function begin(a: DrawArgs) {
  const ctx = a.ctx;
  ctx.save();
  ctx.translate(a.at.x, a.at.y);
  ctx.lineWidth = OUTLINE_PX;
  ctx.strokeStyle = INK;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  return ctx;
}

function poly(ctx: CanvasRenderingContext2D, fill: string, ...p: number[]) {
  ctx.beginPath();
  ctx.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.stroke();
}
function rect(ctx: CanvasRenderingContext2D, fill: string, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);
}
function ellipse(ctx: CanvasRenderingContext2D, fill: string, x: number, y: number, rx: number, ry: number, stroke = true) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) ctx.stroke();
}
/** Box with front face (x..x+w, y-h..y), right side face and top face going back by d (up-right). */
function box(ctx: CanvasRenderingContext2D, col: string, x: number, y: number, w: number, h: number, d: number, top = lite(col)) {
  poly(ctx, shade(col), x + w, y, x + w + d, y - d / 2, x + w + d, y - h - d / 2, x + w, y - h);
  poly(ctx, top, x, y - h, x + w, y - h, x + w + d, y - h - d / 2, x + d, y - h - d / 2);
  rect(ctx, col, x, y - h, w, h);
}
function shadow(ctx: CanvasRenderingContext2D, rx: number, ry: number, ox = 4) {
  ctx.fillStyle = INK;
  ctx.globalAlpha *= 0.16;
  ctx.beginPath();
  ctx.ellipse(ox, -ry * 0.7, rx, ry, 0, 0, TAU);
  ctx.fill();
  ctx.globalAlpha /= 0.16;
}
function insulator(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.beginPath();
  ctx.arc(x, y, 2.6, 0, TAU);
  ctx.fillStyle = C.metal;
  ctx.fill();
  ctx.stroke();
}

/** Stateless smoke: puffs rise and fade. strength 0..1. */
function smoke(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, phase: number, strength: number, night: number) {
  const saved = ctx.globalAlpha;
  for (let i = 0; i < 4; i++) {
    const p = (t * 0.28 + i / 4 + phase) % 1;
    const r = 3 + p * 8 * (0.6 + strength * 0.5);
    ctx.globalAlpha = saved * (1 - p) * 0.55 * strength;
    ctx.fillStyle = lite(C.roof, 0.55 - night * 0.3);
    ctx.beginPath();
    ctx.arc(x + Math.sin(t + i * 2) * 3 + p * 12, y - p * 34, r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = saved;
}

// ---------- towers ----------

function towerSprite(tier: Tier): ObjSprite<Tower> {
  const fp = [{ w: 18, h: 10 }, { w: 22, h: 12 }, { w: 36, h: 16 }][tier - 1];
  const height = [44, 60, 90][tier - 1];
  return {
    footprint: fp,
    height,
    draw(a, tw) {
      const ctx = begin(a);
      shadow(ctx, fp.w * 0.5, 5);
      if (tier === 1) {
        rect(ctx, shade(C.wood), -3, -42, 6, 42); // pole
        rect(ctx, C.wood, -3, -42, 3, 42);
        rect(ctx, C.wood, -10, -44, 20, 4); // crossarm
        insulator(ctx, 0, -40);
        poly(ctx, C.concrete, -5, 0, 5, 0, 4, -5, -4, -5); // footing
      } else if (tier === 2) {
        poly(ctx, C.concrete, -4, 0, 4, 0, 3, -58, -3, -58);
        poly(ctx, shade(C.concrete), 0, 0, 4, 0, 3, -58, 0, -58);
        rect(ctx, C.concrete, -12, -58, 24, 4);
        rect(ctx, C.concrete, -8, -46, 16, 3);
        insulator(ctx, -6, -56);
        insulator(ctx, 6, -56);
        poly(ctx, shade(C.concrete), -7, 0, 7, 0, 5, -6, -5, -6);
      } else {
        // steel lattice
        poly(ctx, C.metal, -14, 0, -10, 0, -3, -86, 3, -86, 10, 0, 14, 0, 4, -88, -4, -88);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          const y0 = -i * 20, y1 = -(i + 1) * 20;
          const w0 = 11 - i * 2.3, w1 = 11 - (i + 1) * 2.3;
          ctx.moveTo(-w0, y0); ctx.lineTo(w1, y1);
          ctx.moveTo(w0, y0); ctx.lineTo(-w1, y1);
          ctx.moveTo(-w1, y1); ctx.lineTo(w1, y1);
        }
        ctx.stroke();
        ctx.lineWidth = OUTLINE_PX;
        rect(ctx, C.metal, -18, -80, 36, 4); // lower arm
        rect(ctx, C.metal, -9, -88, 18, 4); // upper arm
        insulator(ctx, -14, -80);
        insulator(ctx, 0, -86);
        insulator(ctx, 14, -80);
        poly(ctx, shade(C.metal), -17, 0, 17, 0, 14, -5, -14, -5);
      }
      if (tw.build) { /* handled by renderer */ }
      ctx.restore();
    },
    glow(a) {
      // red warning lamp on the top
      const ctx = a.ctx;
      const y = a.at.y - (tier === 1 ? 46 : tier === 2 ? 62 : 92);
      ctx.save();
      const k = 0.55 + 0.45 * Math.sin(a.t * 2.4 + a.at.x);
      ctx.globalAlpha = 0.35 * k;
      ctx.fillStyle = C.danger;
      ctx.beginPath(); ctx.arc(a.at.x, y, 7, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(a.at.x, y, 2.4, 0, TAU); ctx.fill();
      ctx.restore();
    },
  };
}
export const towerSprites: Record<Tier, ObjSprite<Tower>> = { 1: towerSprite(1), 2: towerSprite(2), 3: towerSprite(3) };

// ---------- sources ----------

const solar: ObjSprite<SrcDraw> = {
  footprint: { w: 66, h: 34 },
  height: 46,
  draw(a, s) {
    const ctx = begin(a);
    shadow(ctx, 34, 12);
    const rows = s.src.tier + 1;
    poly(ctx, C.concrete, -33, 0, 33, 0, 38, -16 - rows * 4, -28, -16 - rows * 4); // gravel pad
    for (let r = 0; r < rows; r++) {
      const y = -4 - r * 9 - (r > 0 ? 4 : 0) * 0;
      for (let i = 0; i < 3; i++) {
        const x = -30 + i * 20 + (rows - 1 - r) * 0;
        poly(ctx, C.solar, x, y, x + 18, y, x + 24, y - 13, x + 6, y - 13);
        ctx.save();
        ctx.lineWidth = 1;
        ctx.strokeStyle = lite(C.solar, 0.4);
        ctx.beginPath();
        ctx.moveTo(x + 9, y); ctx.lineTo(x + 15, y - 13);
        ctx.moveTo(x + 3, y - 6.5); ctx.lineTo(x + 21, y - 6.5);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  },
};

const BLADE_LEN = [15, 20, 26];
const wind: ObjSprite<SrcDraw> = {
  footprint: { w: 44, h: 22 },
  height: 96,
  draw(a, s) {
    const ctx = begin(a);
    const tier = s.src.tier;
    const th = [52, 66, 80][tier - 1];
    const bl = BLADE_LEN[tier - 1];
    shadow(ctx, 22, 8);
    poly(ctx, C.concrete, -9, 0, 9, 0, 7, -6, -7, -6);
    poly(ctx, C.metal, -4.5, -5, 4.5, -5, 2.2, -th, -2.2, -th);
    poly(ctx, shade(C.metal), 0, -5, 4.5, -5, 2.2, -th, 0, -th);
    // nacelle + rotor
    poly(ctx, C.metal, -4, -th - 4, 7, -th - 4, 7, -th + 4, -4, -th + 4);
    for (let i = 0; i < 3; i++) {
      const ang = s.rot + (i * TAU) / 3;
      const cx = 0, cy = -th;
      const ex = cx + Math.sin(ang) * bl, ey = cy - Math.cos(ang) * bl;
      const px = Math.cos(ang) * 2.6, py = Math.sin(ang) * 2.6;
      poly(ctx, PAPER, cx + px, cy + py, ex + px * 0.3, ey + py * 0.3, ex - px * 0.3, ey - py * 0.3, cx - px, cy - py);
    }
    ellipse(ctx, C.metal, 0, -th, 3.6, 3.6);
    ctx.restore();
  },
};

const gas: ObjSprite<SrcDraw> = {
  footprint: { w: 66, h: 34 },
  height: 62,
  draw(a, s) {
    const ctx = begin(a);
    shadow(ctx, 34, 12);
    box(ctx, C.concrete, -33, -2, 46, 22, 18);
    rect(ctx, shade(C.concrete, 0.3), -26, -12, 10, 12); // door
    for (let i = 0; i < 2; i++) rect(ctx, lite(C.solar, 0.5), -10 + i * 11, -17, 8, 6);
    const n = s.src.tier;
    const running = s.src.outputMW > 0.05;
    for (let i = 0; i < n; i++) {
      const x = 2 + i * 12 + (3 - n) * 4;
      const topY = -22 - 22 - (i % 2) * 4;
      poly(ctx, C.brick, x - 4.5, -22, x + 4.5, -22, x + 3.6, topY, x - 3.6, topY);
      poly(ctx, shade(C.brick), x, -22, x + 4.5, -22, x + 3.6, topY, x, topY);
      rect(ctx, PAPER, x - 4.1, topY + 8, 8.2, 4);
      ellipse(ctx, INK, x, topY, 3.6, 1.6, true);
      if (running) smoke(ctx, x, topY - 2, a.t, i * 0.31, 0.5 + Math.min(1, s.src.outputMW / 10) * 0.5, a.night);
    }
    ctx.restore();
  },
  glow(a, s) {
    if (s.src.outputMW <= 0.05) return;
    const ctx = a.ctx;
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = C.power;
    ctx.fillRect(a.at.x - 20, a.at.y - 16, 8, 6);
    ctx.restore();
  },
};

const battery: ObjSprite<SrcDraw> = {
  footprint: { w: 50, h: 26 },
  height: 34,
  draw(a, s) {
    const ctx = begin(a);
    shadow(ctx, 26, 9);
    box(ctx, C.metal, -24, -2, 40, 22, 14);
    for (let i = 0; i < 3; i++) rect(ctx, lite(C.metal, 0.5), -20 + i * 12.5, -18, 9, 14);
    // charge bar
    const full = Math.max(0.1, Math.min(1, (s.src.storedMWh ?? 5) / 20));
    rect(ctx, C.money, -20, -22 + 2, 32 * full, 3);
    // terminals on the roof
    rect(ctx, C.concrete, -16, -30, 6, 4);
    rect(ctx, C.concrete, -2, -32, 6, 4);
    ctx.restore();
  },
};

export const sourceSprites: Record<SourceKind, ObjSprite<SrcDraw>> = { solar, wind, gas, battery };

// ---------- factories ----------

const FACT = {
  S: { w: 50, d: 16, h: 28, teeth: 2, wins: 3, fp: { w: 66, h: 26 }, height: 60 },
  M: { w: 74, d: 18, h: 32, teeth: 3, wins: 4, fp: { w: 92, h: 30 }, height: 66 },
  L: { w: 102, d: 22, h: 36, teeth: 4, wins: 6, fp: { w: 124, h: 36 }, height: 72 },
} as const;

function factorySprite(size: FactorySize): ObjSprite<Factory> {
  const f = FACT[size];
  const x0 = -(f.w + f.d) / 2;
  const winRect = (i: number) => {
    const gap = f.w / f.wins;
    return { x: x0 + gap * i + gap / 2 - 4, y: -f.h + 7, w: 8, h: 8 };
  };
  return {
    footprint: f.fp,
    height: f.height,
    draw(a, fa) {
      const ctx = begin(a);
      const working = fa.unpoweredTicks === 0 && fa.deliveredMW > 0.05;
      const dark = fa.unpoweredTicks > 0;
      shadow(ctx, f.fp.w * 0.55, f.d * 0.55, 6);
      box(ctx, C.brick, x0, -2, f.w, f.h, f.d, C.roof);
      // chimney (behind teeth)
      const chx = x0 + f.w - 4, chy = -f.h - f.d / 4 - 2;
      rect(ctx, C.brick, chx, chy - 26, 8, 26);
      ellipse(ctx, INK, chx + 4, chy - 26, 4, 1.8);
      // saw-tooth roof: slopes first, then front profiles
      const tw = f.w / f.teeth, th = 11, top = -f.h - 2;
      for (let i = 0; i < f.teeth; i++) {
        const x = x0 + i * tw;
        poly(ctx, shade(C.roof, 0.05), x, top - th, x + tw, top, x + tw + f.d, top - f.d / 2, x + f.d, top - th - f.d / 2);
      }
      for (let i = 0; i < f.teeth; i++) {
        const x = x0 + i * tw;
        poly(ctx, lite(C.roof, 0.35), x, top, x, top - th, x + tw, top);
      }
      // windows and door
      for (let i = 0; i < f.wins; i++) {
        const r = winRect(i);
        rect(ctx, dark ? shade(C.roof, 0.55) : lite(C.power, working ? 0.35 : 0.7), r.x, r.y, r.w, r.h);
      }
      rect(ctx, shade(C.brick, 0.45), x0 + f.w / 2 - 7, -17, 14, 15);
      if (working) smoke(ctx, chx + 4, chy - 28, a.t, (a.at.x * 0.013) % 1, 0.4 + Math.min(1, fa.deliveredMW / 12) * 0.6, a.night);
      ctx.restore();
    },
    glow(a, fa) {
      if (fa.unpoweredTicks > 0 || fa.deliveredMW <= 0.05) return;
      const ctx = a.ctx;
      ctx.save();
      ctx.translate(a.at.x, a.at.y);
      for (let i = 0; i < f.wins; i++) {
        const r = winRect(i);
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = C.power;
        ctx.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
        ctx.globalAlpha = 1;
        ctx.fillRect(r.x, r.y, r.w, r.h);
      }
      ctx.restore();
    },
  };
}
export const factorySprites: Record<FactorySize, ObjSprite<Factory>> = { S: factorySprite('S'), M: factorySprite('M'), L: factorySprite('L') };
