/**
 * VioletScene, "Starlit Shallows"
 *
 * Back canvas: twilight sky, milky way, stars, aurora curtains, self-drawing constellations,
 * ringed planet with a moon, a comet, shooting stars, a floating observatory isle with a
 * stardust waterfall, glowing crystal ridges, and a starlit lake that mirrors the ridges.
 * Front canvas (above the UI, kept faint): low haze, ledge stardust, the mascot's star,
 * wish burst, and ripples where the mascot walks through the shallows.
 * Same mascot protocol. Fade-safe, static art pre-rendered, glow orbs are cached sprites,
 * and almost all motion is a pure function of time (complete still frame).
 */
import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { clamp, mulberry32 } from './baseScene';

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
const wrap = (v: number, span: number) => ((v % span) + span) % span;

/** Points are in a -1..1 box; the line joins them in order. */
const CONSTELLATIONS = [
  { x: 0.14, y: 0.2, pts: [[-1, 0.3], [-0.5, -0.4], [0, 0.2], [0.5, -0.5], [1, 0.1]] },
  { x: 0.46, y: 0.12, pts: [[-1, -0.2], [-0.3, -0.1], [0.1, 0.5], [0.8, 0.4], [0.6, -0.5], [0.1, 0.5]] },
  { x: 0.67, y: 0.36, pts: [[-0.8, 0.8], [-0.2, 0.1], [0.3, -0.8], [0.4, 0.2], [1, 0.6], [-0.2, 0.1]] },
];
const CRYSTAL_X = [0.05, 0.11, 0.82, 0.9, 0.96];
const BLOB_RGB = ['192,132,252', '216,180,254', '253,224,171', '232,121,249', '103,232,249', '196,181,253'];

interface Star {
  x: number;
  y: number;
  r: number;
  phase: number;
  depth: number;
}
interface Ripple {
  active: boolean;
  x: number;
  life: number;
  maxLife: number;
}

function makeLayer(w: number, h: number, dpr: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  const ctx = canvas.getContext('2d') as Ctx;
  ctx.scale(dpr, dpr);
  return { canvas, ctx };
}

function makeBlob(rgb: string, size = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d') as Ctx;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, `rgba(${rgb},1)`);
  grad.addColorStop(0.4, `rgba(${rgb},0.35)`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function drawSprite(ctx: Ctx, img: HTMLCanvasElement, x: number, y: number, w: number, h: number, alpha: number): void {
  if (alpha <= 0.003) return;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * Math.min(1, alpha);
  ctx.drawImage(img, x, y, w, h);
  ctx.globalAlpha = prev;
}

/** Build-time glow (gradients are fine here, it only runs on resize). */
function orb(ctx: Ctx, x: number, y: number, r: number, rgb: string, alpha: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb},${clamp(alpha, 0, 1).toFixed(3)})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Four-pointed star with pinched sides. */
function sparkle(ctx: Ctx, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
}

function crystal(g: Ctx, x: number, y: number, w: number, h: number, lean: number): void {
  for (const side of [-1, 1]) {
    g.fillStyle = side < 0 ? 'rgba(46,26,86,0.95)' : 'rgba(92,58,150,0.9)';
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + side * w, y);
    g.lineTo(x + side * w * 0.8 + lean, y - h * 0.75);
    g.lineTo(x + lean, y - h);
    g.fill();
  }
  g.strokeStyle = 'rgba(233,213,255,0.4)';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + lean, y - h);
  g.stroke();
}

export class VioletScene implements Scene {
  readonly id = 'violet' as const;
  private backCtx!: Ctx;
  private frontCtx!: Ctx;
  private w = 1280;
  private h = 720;
  private dpr = 1;
  private intensity = 1;
  private time = 0;
  private env: SceneEnv | null = null;
  private px = 0;
  private stars: Star[] = [];
  private sky: HTMLCanvasElement | null = null;
  private ground: HTMLCanvasElement | null = null;
  private blobs: Record<string, HTMLCanvasElement> = {};
  private gh = 200;
  private lakeH = 70;

  private ripples!: ParticlePool<Ripple>;
  private lastRippleX = -999;
  private burst = { at: -10, x: 0, y: 0 };
  private reqId: string | null = null;
  private reqExpire = 0;
  private nextChoreo = 38;
  private pal = { on: false, x: 0, y: 0 };

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;
    this.dpr = ctx.dpr;
    for (const rgb of BLOB_RGB) this.blobs[rgb] = makeBlob(rgb);
    this.ripples = new ParticlePool<Ripple>(12, () => ({ active: false, x: 0, life: 0, maxLife: 1.4 }));
    const rand = mulberry32(808);
    this.stars = Array.from({ length: 150 }, () => ({
      x: rand(),
      y: rand() * 0.8,
      r: rand() < 0.08 ? 1.8 + rand() : 0.5 + rand(),
      phase: rand() * TAU,
      depth: 0.3 + rand() * 0.7,
    }));
    this.build();
  }

  resize(w: number, h: number, dpr = this.dpr): void {
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.build();
  }

  setIntensity(n: number): void {
    this.intensity = n;
  }

  getParticleCount(): number {
    return this.stars.length + this.ripples.activeCount;
  }

  destroy(): void {
    this.reqId = null;
    this.pal.on = false;
    this.ripples.clear();
    for (const c of [this.sky, this.ground]) {
      if (c) {
        c.width = 0;
        c.height = 0;
      }
    }
    this.sky = this.ground = null;
    this.env = null;
  }

  /** Paint the things that never move: nebulae, milky way, crystal ridges. */
  private build(): void {
    for (const c of [this.sky, this.ground]) {
      if (c) {
        c.width = 0;
        c.height = 0;
      }
    }
    const { w, h } = this;
    const dpr = Math.min(this.dpr, 1.25);
    const rand = mulberry32(42);

    const sky = makeLayer(w, h, dpr);
    const s = sky.ctx;
    orb(s, w * 0.18, h * 0.3, h * 0.55, '147,51,234', 0.15);
    orb(s, w * 0.75, h * 0.55, h * 0.5, '219,39,119', 0.09);
    orb(s, w * 0.55, h * 0.1, h * 0.4, '79,70,229', 0.13);
    for (let i = 0; i < 900; i++) {
      const t = rand();
      const spread = (rand() - 0.5) * (rand() * h * 0.28);
      const x = t * w;
      const y = h * 0.62 - t * h * 0.55 + spread;
      if (i % 30 === 0) orb(s, x, y, 40 + rand() * 60, '196,181,253', 0.05);
      s.fillStyle = `rgba(233,226,255,${(0.1 + rand() * 0.35).toFixed(2)})`;
      s.fillRect(x, y, 1, 1);
    }
    this.sky = sky.canvas;

    this.lakeH = clamp(h * 0.1, 50, 110);
    const gh = h * 0.28;
    this.gh = gh;
    const ground = makeLayer(w, gh, dpr);
    const g = ground.ctx;
    for (const [base, color] of [[0.55, 'rgba(76,48,130,0.35)'], [0.76, 'rgba(36,20,70,0.85)']] as const) {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(0, gh);
      for (let x = 0; x <= w + 40; x += 40) g.lineTo(x, gh * base + Math.sin(x * 0.008 + base * 9) * 18 + rand() * 12);
      g.lineTo(w, gh);
      g.fill();
    }
    for (const f of CRYSTAL_X) {
      for (let j = -1; j <= 1; j++) {
        crystal(g, f * w + j * 17, gh + 2, 8 + rand() * 6, gh * (0.22 + rand() * 0.35) * (j === 0 ? 1.3 : 0.8), j * 16);
      }
    }
    this.ground = ground.canvas;
  }

  /* ---------- mascot ---------- */

  onMascot(evt: MascotEvent): void {
    if (!('requestId' in evt) || evt.requestId !== this.reqId) return;
    if (evt.type === 'scene_action_progress') {
      this.pal = { on: true, x: evt.x + 30, y: evt.y - 40 };
      if (Math.abs(evt.x - this.lastRippleX) > 16) {
        this.lastRippleX = evt.x;
        const r = this.ripples.acquire();
        if (r) {
          r.x = evt.x + 24;
          r.life = 0;
          r.maxLife = 1.4;
        }
      }
    } else if (evt.type === 'scene_action_done') {
      if (evt.completed && evt.action === 'catch_star') {
        this.burst = { at: this.time, x: this.pal.on ? this.pal.x : this.w * 0.5, y: this.pal.on ? this.pal.y : this.h - 60 };
      }
      this.reqId = null;
      this.pal.on = false;
    }
  }

  update(dt: number, env: SceneEnv): void {
    this.env = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;
    const target = env.cursorActive ? clamp(env.cursorX / this.w - 0.5, -0.5, 0.5) : 0;
    this.px += (target - this.px) * Math.min(1, dt * 2.2);

    this.ripples.forEachActive((r) => {
      r.life += dt;
      if (r.life >= r.maxLife) this.ripples.release(r);
    });

    if (this.reqId && (!env.mascotJoinsIn || env.time > this.reqExpire)) {
      this.reqId = null;
      this.pal.on = false;
    }
    if (env.mascotJoinsIn && !this.reqId && (this.nextChoreo -= dt) <= 0) {
      this.nextChoreo = 48 + Math.random() * 52;
      const action = Math.random() < 0.5 ? 'catch_star' : 'stargaze';
      this.reqId = `violet-${action}-${Math.round(env.time * 1000)}`;
      this.reqExpire = env.time + 9;
      mascotBus.emit({
        type: 'scene_action_request',
        requestId: this.reqId,
        theme: 'violet',
        action,
        targetX: this.w * 0.5,
        targetY: this.h,
        durationMs: 3200,
        say: action === 'catch_star' ? 'Make a wish!' : undefined,
      });
    }
  }

  /* ---------- drawing: back ---------- */

  drawBack(): void {
    const ctx = this.backCtx;
    if (!ctx || !this.sky || !this.ground) return;
    const { w, h, time: t, env } = this;
    const tier = env?.tier ?? 'high';
    const still = !!env?.reducedMotion || tier === 'low';
    const frac = tier === 'low' ? 0.4 : tier === 'medium' ? 0.65 : 1;
    const mood = clamp(this.intensity, 0.5, 1.35);
    const energy = env?.activityEnergy ?? 0;
    const sx = -this.px * 2;
    const k = clamp(h / 720, 0.7, 1.35);
    const shore = h - this.lakeH;
    const B = this.blobs;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(30,16,70,0.2)');
    grad.addColorStop(0.65, 'rgba(88,28,135,0.1)');
    grad.addColorStop(1, 'rgba(157,23,77,0.18)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(this.sky, sx * 4, 0, w, h);

    // aurora curtains: one filled ribbon per band plus faint vertical rays
    for (let band = 0; band < 3; band++) {
      const rgb = ['167,139,250', '232,121,249', '103,232,249'][band];
      const g = ctx.createLinearGradient(0, h * 0.08, 0, h * 0.6);
      g.addColorStop(0, `rgba(${rgb},0)`);
      g.addColorStop(0.55, `rgba(${rgb},${(0.12 * mood).toFixed(3)})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      const tops: number[] = [];
      const bots: number[] = [];
      for (let x = 0; x <= w; x += 12) {
        const wave = Math.sin(x * 0.006 + t * 0.25 + band * 2) + 0.5 * Math.sin(x * 0.017 - t * 0.4);
        const tall = h * (0.14 + 0.07 * Math.sin(x * 0.03 + t * 0.7 + band));
        const c = h * (0.24 + band * 0.05) + wave * 34;
        tops.push(c - tall / 2);
        bots.push(c + tall / 2);
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      tops.forEach((y, i) => (i === 0 ? ctx.moveTo(0, y) : ctx.lineTo(i * 12, y)));
      for (let i = bots.length - 1; i >= 0; i--) ctx.lineTo(i * 12, bots[i]);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = `rgba(${rgb},${(0.045 * mood).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < tops.length; i += 3) {
        ctx.moveTo(i * 12, tops[i]);
        ctx.lineTo(i * 12, bots[i]);
      }
      ctx.stroke();
    }

    // stars; the ones near the cursor flare up and link to it
    const count = Math.round(this.stars.length * frac);
    const cursor = env?.cursorActive && !still ? env : null;
    for (let i = 0; i < count; i++) {
      const s = this.stars[i];
      const x = s.x * w + sx * s.depth * 10;
      const y = s.y * h;
      let a = still ? 0.65 : 0.25 + 0.7 * Math.abs(Math.sin(t * (0.6 + s.depth + energy) + s.phase));
      let near = 0;
      if (cursor) {
        const d = Math.hypot(x - cursor.cursorX, y - cursor.cursorY);
        if (d < 140) {
          near = 1 - d / 140;
          a = Math.min(1, a + near * 0.5);
          ctx.strokeStyle = `rgba(232,121,249,${(0.4 * near).toFixed(2)})`;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(cursor.cursorX, cursor.cursorY);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
      }
      const color = `rgba(${i % 7 === 0 ? '251,207,232' : '240,235,255'},${a.toFixed(2)})`;
      if (s.r > 1.7 || near > 0.5) sparkle(ctx, x, y, (s.r > 1.7 ? s.r : 1.6) * 3.2, color);
      else {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, s.r, s.r);
      }
    }

    // constellations trace themselves, linger, then fade
    CONSTELLATIONS.forEach((c, i) => {
      const cycle = still ? 8 : wrap(t + i * 8, 24);
      const drawn = clamp(cycle / 5, 0, 1) * (c.pts.length - 1);
      const fade = clamp((18 - cycle) / 4, 0, 1);
      const size = h * 0.085;
      const at = (n: number) => [c.x * w + c.pts[n][0] * size + sx * 7, c.y * h + c.pts[n][1] * size];
      ctx.strokeStyle = `rgba(216,180,254,${(0.4 * fade).toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(at(0)[0], at(0)[1]);
      for (let n = 1; n <= Math.ceil(drawn); n++) {
        const [ax, ay] = at(n - 1);
        const [bx, by] = at(n);
        const f = Math.min(1, drawn - (n - 1));
        ctx.lineTo(ax + (bx - ax) * f, ay + (by - ay) * f);
      }
      ctx.stroke();
      c.pts.forEach((_, n) => {
        const [x, y] = at(n);
        const lit = n <= drawn ? fade : 0;
        drawSprite(ctx, B['216,180,254'], x - 11, y - 11, 22, 22, 0.9 * lit);
        sparkle(ctx, x, y, 3 + 2 * lit, `rgba(250,245,255,${(0.35 + 0.55 * lit).toFixed(2)})`);
      });
    });

    this.planet(ctx, w * 0.82 + sx * 14, h * 0.2, clamp(h * 0.05, 24, 46));
    if (!still) this.comet(ctx, w, h);

    // shooting stars on two offset schedules
    for (const [period, offset] of [[11, 3], [17, 9]]) {
      const age = wrap(t + offset, period);
      if (still || age > 1) continue;
      const n = Math.floor((t + offset) / period);
      const x = w * (0.1 + wrap(n * 0.37 + offset * 0.1, 0.6)) + age * 420;
      const y = h * (0.05 + wrap(n * 0.23, 0.25)) + age * 190;
      const tail = ctx.createLinearGradient(x - 90, y - 41, x, y);
      tail.addColorStop(0, 'rgba(232,121,249,0)');
      tail.addColorStop(1, `rgba(250,245,255,${(1 - age).toFixed(2)})`);
      ctx.strokeStyle = tail;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(x - 90, y - 41);
      ctx.lineTo(x, y);
      ctx.stroke();
    }

    this.isle(ctx, w * 0.2 + sx * 18, h * 0.6 + (still ? 0 : Math.sin(t * 0.5) * 7), k, still);

    // crystal ridges on the shore
    const gh = this.gh;
    ctx.drawImage(this.ground, 0, shore - gh, w, gh);
    for (const f of CRYSTAL_X) {
      const a = (0.45 + 0.25 * Math.sin(t * 1.2 + f * 20) + energy * 0.2) * mood;
      drawSprite(ctx, B['192,132,252'], f * w - 70, shore - gh * 0.3 - 70, 140, 140, a);
    }

    // the lake: deep water, flipped ridge reflection, planet glow, shimmering glints
    const water = ctx.createLinearGradient(0, shore, 0, h);
    water.addColorStop(0, 'rgba(76,29,149,0.38)');
    water.addColorStop(1, 'rgba(20,8,50,0.72)');
    ctx.fillStyle = water;
    ctx.fillRect(0, shore, w, this.lakeH);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, shore, w, this.lakeH);
    ctx.clip();
    ctx.translate(0, shore);
    ctx.scale(1, -0.55);
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * 0.3;
    ctx.drawImage(this.ground, 0, -gh, w, gh);
    ctx.globalAlpha = prev;
    ctx.restore();
    drawSprite(ctx, B['216,180,254'], w * 0.82 + sx * 14 - 40, shore, 80, this.lakeH, 0.35 * mood);
    ctx.lineWidth = 1;
    for (let i = 0; i < 14; i++) {
      const y = shore + ((i * 47) % this.lakeH) * 0.92 + 4;
      const x = wrap(i * 173 + (still ? 0 : t * (6 + (i % 4) * 3)), w);
      const len = 30 + (i % 5) * 18;
      const a = still ? 0.2 : 0.12 + 0.18 * Math.abs(Math.sin(t * 1.3 + i * 1.7));
      ctx.strokeStyle = `rgba(233,213,255,${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y);
      ctx.stroke();
    }
    for (let i = 0; i < 10; i++) {
      const s = this.stars[i * 7];
      const a = still ? 0.4 : 0.2 + 0.6 * Math.abs(Math.sin(t * 1.1 + s.phase));
      sparkle(ctx, s.x * w, shore + 6 + ((i * 37) % (this.lakeH - 12)), 2.4, `rgba(250,245,255,${a.toFixed(2)})`);
    }
    ctx.strokeStyle = 'rgba(216,180,254,0.25)';
    ctx.beginPath();
    ctx.moveTo(0, shore);
    ctx.lineTo(w, shore);
    ctx.stroke();

    // stardust rising
    for (let i = 0; i < Math.round(45 * frac * mood); i++) {
      const x = wrap(i * 137.5 + Math.sin(t * 0.5 + i) * 24, w);
      const y = h - wrap(i * 89.7 + t * (9 + (i % 5) * 3), h * 0.75);
      const a = 0.25 + 0.35 * Math.sin(t * 1.5 + i);
      sparkle(ctx, x, y, 1.8 + (i % 3), `rgba(240,171,252,${Math.max(0, a).toFixed(2)})`);
    }
  }

  private planet(ctx: Ctx, x: number, y: number, r: number): void {
    const moonAngle = this.time * 0.25;
    const moon = () => {
      const mx = x + Math.cos(moonAngle) * r * 2.8;
      const my = y + Math.sin(moonAngle) * r * 0.7;
      ctx.fillStyle = 'rgba(221,214,254,0.85)';
      ctx.beginPath();
      ctx.arc(mx, my, r * 0.17, 0, TAU);
      ctx.fill();
    };
    const ring = (from: number, to: number) => {
      for (const [size, width, alpha] of [[1.6, 5, 0.3], [1.95, 2, 0.45]]) {
        ctx.strokeStyle = `rgba(240,171,252,${alpha})`;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.ellipse(x, y, r * size, r * size * 0.28, -0.25, from, to);
        ctx.stroke();
      }
    };
    drawSprite(ctx, this.blobs['192,132,252'], x - r * 3.2, y - r * 3.2, r * 6.4, r * 6.4, 0.5);
    if (Math.sin(moonAngle) < 0) moon();
    ring(Math.PI, TAU);
    const body = ctx.createRadialGradient(x - r * 0.4, y - r * 0.4, r * 0.1, x, y, r);
    body.addColorStop(0, 'rgba(250,232,255,0.95)');
    body.addColorStop(0.5, 'rgba(168,85,247,0.85)');
    body.addColorStop(1, 'rgba(49,19,90,0.9)');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    // soft cloud bands across the planet
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.clip();
    ctx.strokeStyle = 'rgba(250,232,255,0.14)';
    ctx.lineWidth = r * 0.12;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.ellipse(x, y + i * r * 0.32, r * 1.2, r * 0.1, -0.25, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
    ring(0, Math.PI);
    if (Math.sin(moonAngle) >= 0) moon();
  }

  /** A comet that crosses the upper sky for ~16s once a minute. */
  private comet(ctx: Ctx, w: number, h: number): void {
    const cycle = wrap(this.time + 25, 62);
    if (cycle > 16) return;
    const p = cycle / 16;
    const x = w * 1.05 - p * w * 1.2;
    const y = h * 0.1 + p * h * 0.22 + Math.sin(p * 5) * 8;
    const fade = Math.sin(p * Math.PI);
    const len = w * 0.22;
    const tail = ctx.createLinearGradient(x, y, x + len, y - len * 0.23);
    tail.addColorStop(0, `rgba(165,243,252,${(0.55 * fade).toFixed(2)})`);
    tail.addColorStop(1, 'rgba(165,243,252,0)');
    ctx.fillStyle = tail;
    ctx.beginPath();
    ctx.moveTo(x, y - 3);
    ctx.lineTo(x + len, y - len * 0.23 - 12);
    ctx.lineTo(x + len, y - len * 0.23 + 12);
    ctx.lineTo(x, y + 3);
    ctx.closePath();
    ctx.fill();
    drawSprite(ctx, this.blobs['103,232,249'], x - 18, y - 18, 36, 36, 0.9 * fade);
    ctx.fillStyle = `rgba(240,253,255,${fade.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, TAU);
    ctx.fill();
  }

  /** Floating rock with a domed observatory, hanging crystals and a stardust waterfall. */
  private isle(ctx: Ctx, x: number, y: number, k: number, still: boolean): void {
    const t = this.time;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, k);

    // waterfall of stardust off the underside
    if (!still) {
      for (let i = 0; i < 16; i++) {
        const p = wrap(t * 0.35 + i / 16, 1);
        const dx = 10 + Math.sin(i * 2.3) * 4 + p * 6;
        const dy = 38 + p * 150;
        sparkle(ctx, dx, dy, 1.6 + (i % 3) * 0.5, `rgba(240,171,252,${(0.7 * (1 - p)).toFixed(2)})`);
      }
    }

    // rock body
    ctx.fillStyle = 'rgba(40,22,76,0.95)';
    ctx.beginPath();
    ctx.moveTo(-90, 0);
    ctx.quadraticCurveTo(0, -14, 90, 0);
    ctx.lineTo(48, 26);
    ctx.lineTo(30, 62);
    ctx.lineTo(6, 34);
    ctx.lineTo(-22, 52);
    ctx.lineTo(-50, 22);
    ctx.fill();
    // hanging crystals
    for (const [cx, ch] of [[-34, 22], [40, 18], [-8, 26]]) {
      ctx.fillStyle = 'rgba(120,80,190,0.85)';
      ctx.beginPath();
      ctx.moveTo(cx - 4, 30);
      ctx.lineTo(cx + 4, 30);
      ctx.lineTo(cx, 30 + ch + 14);
      ctx.closePath();
      ctx.fill();
      drawSprite(ctx, this.blobs['232,121,249'], cx - 10, 30 + ch - 6, 20, 20, 0.5 + 0.3 * Math.sin(t * 1.5 + cx));
    }

    // observatory
    ctx.fillStyle = 'rgba(40,22,76,0.95)';
    ctx.fillRect(-22, -38, 44, 32);
    ctx.beginPath();
    ctx.arc(0, -38, 26, Math.PI, 0);
    ctx.fill();
    // dome slit slowly turns, the telescope follows it
    const slit = Math.sin(t * 0.15);
    ctx.strokeStyle = 'rgba(253,224,171,0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(slit * 14, -64);
    ctx.lineTo(slit * 14 + 3, -40);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(76,48,130,1)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(4, -48);
    ctx.lineTo(42, -76 + slit * 6);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(216,180,254,0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, -38, 26, Math.PI * 1.4, 0);
    ctx.stroke();
    drawSprite(ctx, this.blobs['253,224,171'], -22, -42, 44, 44, 0.65);
    ctx.fillStyle = 'rgba(253,230,185,0.9)';
    ctx.fillRect(-4, -28, 8, 14);
    ctx.fillRect(-16, -26, 5, 8);
    ctx.fillRect(11, -26, 5, 8);
    ctx.restore();
  }

  /* ---------- drawing: front ---------- */

  drawFront(): void {
    const ctx = this.frontCtx;
    if (!ctx) return;
    const { w, h, time: t, env } = this;

    const haze = ctx.createLinearGradient(0, h - 55, 0, h);
    haze.addColorStop(0, 'rgba(59,7,100,0)');
    haze.addColorStop(1, 'rgba(59,7,100,0.28)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, h - 55, w, 55);

    // ripples where the mascot wades
    this.ripples.forEachActive((r) => {
      const p = r.life / r.maxLife;
      ctx.strokeStyle = `rgba(233,213,255,${(0.45 * (1 - p)).toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(r.x, h - 7, 4 + p * 26, (4 + p * 26) * 0.26, 0, 0, TAU);
      ctx.stroke();
    });

    if (env?.ledgeDecorations) {
      env.ledges.slice(0, 6).forEach((ledge, i) => {
        for (let x = ledge.x1 + 18, n = 0; x < ledge.x2 - 18; x += 46, n++) {
          const a = 0.3 + 0.55 * Math.abs(Math.sin(t * 1.8 + n + i));
          sparkle(ctx, x, ledge.y - 3, n % 3 ? 3 : 5, `rgba(240,171,252,${a.toFixed(2)})`);
        }
      });
    }

    // the mascot's little star, trailing sparkles behind it
    if (this.pal.on) {
      const x = this.pal.x + Math.cos(t * 3) * 14;
      const y = this.pal.y + Math.sin(t * 4) * 9;
      drawSprite(ctx, this.blobs['253,224,171'], x - 30, y - 30, 60, 60, 0.7);
      for (let i = 1; i <= 4; i++) {
        const tx = this.pal.x + Math.cos((t - i * 0.08) * 3) * 14;
        const ty = this.pal.y + Math.sin((t - i * 0.08) * 4) * 9;
        sparkle(ctx, tx, ty, 5 - i, `rgba(253,230,200,${(0.5 - i * 0.1).toFixed(2)})`);
      }
      sparkle(ctx, x, y, 11 + Math.sin(t * 8) * 2, 'rgba(255,251,235,0.95)');
    }

    // wish burst
    const age = t - this.burst.at;
    if (age >= 0 && age < 1.3) {
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * TAU;
        const d = (60 + (i % 3) * 30) * (1 - Math.pow(1 - age / 1.3, 3));
        sparkle(ctx, this.burst.x + Math.cos(a) * d, this.burst.y + Math.sin(a) * d + age * age * 30, 5, `rgba(253,230,200,${(1 - age / 1.3).toFixed(2)})`);
      }
    }
  }
}