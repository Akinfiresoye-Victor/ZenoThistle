/**
 * AbyssScene, "Bioluminescent Trench"
 *
 * Back canvas: depth gradient, surface shimmer, swaying light shafts, trench walls, whale,
 * manta, a reef with a glowing shipwreck and rune-lit temple columns, a hydrothermal vent,
 * anglerfish, marine snow, schooling fish, jellyfish, glowing plankton that lights up near
 * the cursor, bubbles.
 * Front canvas: seabed, kelp, anemones, hanging glow lanterns on ledges, the mascot's
 * jellyfish friend with a sparkle trail.
 * Fade-safe: only multiplies globalAlpha. Mascot protocol unchanged.
 */
import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { clamp, mulberry32, tierParticleScale } from './baseScene';

type Ctx = CanvasRenderingContext2D;
type Tier = SceneEnv['tier'];
const TAU = Math.PI * 2;
const MARGIN = 30;
const CFG = { maxBubbles: 48, maxPlankton: 60, maxFish: 20, maxSnow: 70, maxSparks: 40, maxSmoke: 22, plants: 26 };
const PLANK_RGB = ['56,189,248', '45,212,191', '192,132,252'];
const JELLY_RGB = ['103,232,249', '196,167,255', '94,234,212'];

function tierFrac(tier: Tier): number {
  return tier === 'low' ? 0.4 : tier === 'medium' ? 0.65 : 1;
}

interface Layer {
  canvas: HTMLCanvasElement;
  ctx: Ctx;
  w: number;
  h: number;
}

function makeLayer(cssW: number, cssH: number, dpr: number): Layer {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  const ctx = canvas.getContext('2d') as Ctx;
  ctx.scale(dpr, dpr);
  return { canvas, ctx, w: cssW, h: cssH };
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

function makeRidge(seed: number, width: number, base: number, amp: number, jag: number): (x: number) => number {
  const rand = mulberry32(seed);
  const freq = [1.1 + rand() * 0.7, 2.3 + rand() * 1.1, 5 + rand() * 2.5];
  const phase = [rand() * TAU, rand() * TAU, rand() * TAU];
  const weight = [0.55, 0.3, 0.15];
  const step = 3;
  const n = Math.ceil(width / step) + 2;
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) noise[i] = (rand() - 0.5) * jag;
  return (x: number) => {
    const t = x / width;
    let v = 0;
    for (let k = 0; k < 3; k++) v += weight[k] * Math.sin(t * freq[k] * TAU + phase[k]);
    return base - amp * v + noise[clamp(Math.round(x / step), 0, n - 1)];
  };
}

function fillRidge(g: Ctx, fn: (x: number) => number, width: number, height: number, top: string, bottom: string, rim: string): void {
  let minY = height;
  for (let x = 0; x <= width; x += 3) minY = Math.min(minY, fn(x));
  const grad = g.createLinearGradient(0, minY, 0, height);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  g.beginPath();
  g.moveTo(0, height);
  for (let x = 0; x <= width; x += 3) g.lineTo(x, fn(x));
  g.lineTo(width, fn(width));
  g.lineTo(width, height);
  g.closePath();
  g.fillStyle = grad;
  g.fill();
  g.beginPath();
  for (let x = 0; x <= width; x += 3) {
    if (x === 0) g.moveTo(x, fn(x));
    else g.lineTo(x, fn(x));
  }
  g.strokeStyle = rim;
  g.lineWidth = 1.2;
  g.stroke();
}

interface Bubble {
  active: boolean;
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
}
interface Plankton {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  ci: number;
  boost: number; // 0..1, rises when the cursor swims near
}
interface Spark {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}
interface Smoke {
  active: boolean;
  dx: number; // offset from the vent mouth
  dy: number;
  vx: number;
  life: number;
  maxLife: number;
  size: number;
}
interface Fish {
  x: number;
  y: number;
  vx: number;
  vy: number;
}
interface Jellyfish {
  x: number;
  y: number;
  vy: number;
  phase: number;
  scale: number;
  rgb: string;
}
interface Plant {
  xFrac: number;
  height: number;
  phase: number;
  kelp: boolean;
}
interface Glow {
  lx: number;
  ly: number;
  r: number;
  rgb: string;
  ph: number;
}

export class AbyssScene implements Scene {
  readonly id = 'abyss' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private dpr = 1;
  private intensity = 1;
  private time = 0;
  private px = 0;
  private lastEnv: SceneEnv | null = null;

  private bubbles!: ParticlePool<Bubble>;
  private plankton!: ParticlePool<Plankton>;
  private sparks!: ParticlePool<Spark>;
  private smoke!: ParticlePool<Smoke>;
  private fish: Fish[] = [];
  private jellies: Jellyfish[] = [];
  private plants: Plant[] = [];
  private whale = { active: false, x: -300, y: 220, speed: 32 };
  private nextWhaleAt = 24;
  private nextSmokeAt = 0;

  private far: Layer | null = null;
  private mid: Layer | null = null;
  private ray!: HTMLCanvasElement;
  private blobs: Record<string, HTMLCanvasElement> = {};
  private blobPlank: HTMLCanvasElement[] = [];
  private blobSmoke!: HTMLCanvasElement;
  private glows: Glow[] = [];
  private vent = { lx: 0, ly: 0 };
  private layerH = 360;
  private k = 1;

  private nextChoreoAt = 34;
  private pal = { on: false, x: 0, y: 0 };
  private activeReqId: string | null = null;
  private reqExpireAt = 0;

  /* ---------- lifecycle ---------- */

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;
    this.dpr = ctx.dpr;

    this.bubbles = new ParticlePool<Bubble>(CFG.maxBubbles, () => ({ active: false, x: 0, y: 0, r: 3, vy: 30, phase: 0 }));
    this.plankton = new ParticlePool<Plankton>(CFG.maxPlankton, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, phase: 0, ci: 0, boost: 0 }));
    this.sparks = new ParticlePool<Spark>(CFG.maxSparks, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1 }));
    this.smoke = new ParticlePool<Smoke>(CFG.maxSmoke, () => ({ active: false, dx: 0, dy: 0, vx: 0, life: 0, maxLife: 4, size: 10 }));

    for (const rgb of new Set([...PLANK_RGB, ...JELLY_RGB, '245,158,11', '255,120,60', '153,246,228'])) this.blobs[rgb] = makeBlob(rgb);
    this.blobPlank = PLANK_RGB.map((c) => this.blobs[c]);
    this.blobSmoke = makeBlob('120,160,180');
    this.ray = this.buildRay();

    const rng = mulberry32(2026);
    this.fish = Array.from({ length: CFG.maxFish }, () => ({
      x: this.w * (0.2 + rng() * 0.3),
      y: this.h * (0.3 + rng() * 0.25),
      vx: 40 + rng() * 25,
      vy: (rng() - 0.5) * 20,
    }));
    this.jellies = JELLY_RGB.map((rgb, i) => ({
      x: this.w * (0.78 - i * 0.3),
      y: this.h * (0.3 + i * 0.2),
      vy: -12 - i * 3,
      phase: i * 2.1,
      scale: 1.45 - i * 0.35,
      rgb,
    }));
    this.plants = Array.from({ length: CFG.plants }, (_, i) => ({
      xFrac: (i + rng()) / CFG.plants,
      height: 28 + rng() * 70,
      phase: rng() * TAU,
      kelp: rng() < 0.6,
    }));

    // seed some life so the still frame (low tier / reduced motion) is not empty
    for (let i = 0; i < 30; i++) {
      const p = this.plankton.acquire();
      if (!p) break;
      this.seedPlankton(p);
    }
    for (let i = 0; i < 18; i++) {
      const b = this.bubbles.acquire();
      if (!b) break;
      this.seedBubble(b, false);
    }
    this.rebuild();
  }

  resize(w: number, h: number, dpr?: number): void {
    const nd = dpr ?? this.dpr;
    if (w === this.w && h === this.h && nd === this.dpr) return;
    const sx = w / this.w;
    const sy = h / this.h;
    for (const c of [...this.fish, ...this.jellies]) {
      c.x *= sx;
      c.y *= sy;
    }
    this.w = w;
    this.h = h;
    this.dpr = nd;
    this.rebuild();
  }

  setIntensity(n: number): void {
    this.intensity = n;
  }

  getParticleCount(): number {
    return this.bubbles.activeCount + this.plankton.activeCount + this.sparks.activeCount + this.smoke.activeCount + this.fish.length;
  }

  destroy(): void {
    this.activeReqId = null;
    this.pal.on = false;
    this.bubbles.clear();
    this.plankton.clear();
    this.sparks.clear();
    this.smoke.clear();
    for (const l of [this.far, this.mid]) {
      if (l) {
        l.canvas.width = 0;
        l.canvas.height = 0;
      }
    }
    this.far = this.mid = null;
    this.lastEnv = null;
  }

  /* ---------- pre-rendering ---------- */

  /** One soft vertical shaft of light, drawn rotated and swaying at runtime. */
  private buildRay(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 256;
    const g = c.getContext('2d') as Ctx;
    const v = g.createLinearGradient(0, 0, 0, 256);
    v.addColorStop(0, 'rgba(125,211,252,0.55)');
    v.addColorStop(1, 'rgba(125,211,252,0)');
    g.fillStyle = v;
    g.beginPath();
    g.moveTo(24, 0);
    g.lineTo(40, 0);
    g.lineTo(62, 256);
    g.lineTo(2, 256);
    g.closePath();
    g.fill();
    g.globalCompositeOperation = 'destination-in'; // feather the left and right edges
    const hgrad = g.createLinearGradient(0, 0, 64, 0);
    hgrad.addColorStop(0, 'rgba(0,0,0,0)');
    hgrad.addColorStop(0.5, 'rgba(0,0,0,1)');
    hgrad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hgrad;
    g.fillRect(0, 0, 64, 256);
    return c;
  }

  private rebuild(): void {
    for (const l of [this.far, this.mid]) {
      if (l) {
        l.canvas.width = 0;
        l.canvas.height = 0;
      }
    }
    const w = this.w;
    const h = this.h;
    const layerH = Math.round(h * 0.55);
    const totalW = w + MARGIN * 2;
    const ld = Math.min(this.dpr, 1.25);
    const k = clamp(h / 720, 0.7, 1.35);
    this.layerH = layerH;
    this.k = k;
    this.glows = [];

    // far trench walls with rock spires
    {
      const L = makeLayer(totalW, layerH, ld);
      const g = L.ctx;
      const fn = makeRidge(15, totalW, layerH * 0.52, layerH * 0.14, 14);
      fillRidge(g, fn, totalW, layerH, 'rgba(12,74,110,0.5)', 'rgba(8,47,73,0.7)', 'rgba(56,189,248,0.14)');
      const rand = mulberry32(3);
      g.fillStyle = 'rgba(8,47,73,0.5)';
      for (let i = 0; i < 7; i++) {
        const x = rand() * totalW;
        const bw = (14 + rand() * 20) * k;
        const bh = (50 + rand() * 90) * k;
        g.beginPath();
        g.moveTo(x - bw, fn(x) + 6);
        g.lineTo(x - bw * 0.3, fn(x) - bh);
        g.lineTo(x + bw * 0.4, fn(x) - bh * 0.8);
        g.lineTo(x + bw, fn(x) + 6);
        g.closePath();
        g.fill();
      }
      this.far = L;
    }

    // mid reef: shipwreck (left), vent (centre-left), temple columns (right)
    {
      const L = makeLayer(totalW, layerH, ld);
      const g = L.ctx;
      const fn = makeRidge(33, totalW, layerH * 0.82, layerH * 0.04, 3);
      const body = 'rgba(5,30,48,0.92)';
      const rim = 'rgba(94,234,212,0.2)';

      // shipwreck
      const wx = MARGIN + w * 0.2;
      const wy = fn(wx) + 6 * k;
      const rot = -0.12;
      g.save();
      g.translate(wx, wy);
      g.rotate(rot);
      g.scale(k, k);
      g.fillStyle = g.strokeStyle = body;
      g.beginPath();
      g.moveTo(-135, -48);
      g.lineTo(118, -40);
      g.lineTo(155, -72);
      g.quadraticCurveTo(132, 0, 94, 40);
      g.lineTo(-105, 40);
      g.closePath();
      g.fill();
      g.lineWidth = 4;
      g.beginPath();
      for (const [x, tall] of [[-60, 140], [35, 170]]) {
        g.moveTo(x, -44);
        g.lineTo(x + 7, -tall);
        g.moveTo(x - 30, -tall + 30);
        g.lineTo(x + 40, -tall + 37);
      }
      g.stroke();
      g.strokeStyle = rim;
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(-135, -48);
      g.lineTo(118, -40);
      g.lineTo(155, -72);
      g.stroke();
      g.restore();
      const cs = Math.cos(rot);
      const sn = Math.sin(rot);
      for (let i = 0; i < 5; i++) {
        const lx = -80 + i * 38;
        const ly = -16;
        this.glows.push({ lx: wx + k * (lx * cs - ly * sn), ly: wy + k * (lx * sn + ly * cs), r: 11 * k, rgb: '94,234,212', ph: i * 2.4 });
      }

      // hydrothermal vent: a dark cone with a hot mouth
      const vx = MARGIN + w * 0.42;
      const vy = fn(vx) + 4;
      g.fillStyle = body;
      g.beginPath();
      g.moveTo(vx - 22 * k, vy + 4);
      g.lineTo(vx - 6 * k, vy - 34 * k);
      g.lineTo(vx + 7 * k, vy - 34 * k);
      g.lineTo(vx + 24 * k, vy + 4);
      g.closePath();
      g.fill();
      this.vent = { lx: vx, ly: vy - 34 * k };
      this.glows.push({ lx: vx, ly: vy - 33 * k, r: 14 * k, rgb: '255,120,60', ph: 0 });

      // temple columns with glowing runes
      [96, 140, 62, 118].forEach((tall, i) => {
        const x = MARGIN + w * 0.72 + i * 40 * k;
        g.fillStyle = body;
        g.fillRect(x, layerH - (tall + 50) * k, 14 * k, (tall + 50) * k);
        g.fillRect(x - 5 * k, layerH - (tall + 57) * k, 24 * k, 7 * k);
        g.strokeStyle = rim;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x + 14 * k, layerH - (tall + 50) * k);
        g.lineTo(x + 14 * k, layerH);
        g.stroke();
        this.glows.push({ lx: x + 7 * k, ly: layerH - (tall + 30) * k, r: 8 * k, rgb: '192,132,252', ph: i * 1.7 });
      });

      fillRidge(g, fn, totalW, layerH, 'rgba(8,40,60,0.95)', 'rgba(3,18,32,0.98)', 'rgba(94,234,212,0.16)');
      this.mid = L;
    }
  }

  /* ---------- mascot ---------- */

  onMascot(evt: MascotEvent): void {
    if (evt.type === 'scene_action_progress' && evt.requestId === this.activeReqId) {
      this.pal = { on: true, x: evt.x + 40, y: evt.y - 40 };
      const sp = this.sparks.acquire();
      if (sp) {
        sp.x = this.pal.x + (Math.random() - 0.5) * 14;
        sp.y = this.pal.y + 10;
        sp.vx = (Math.random() - 0.5) * 18;
        sp.vy = 10 + Math.random() * 14;
        sp.life = 0;
        sp.maxLife = 0.9 + Math.random() * 0.6;
      }
    }
    if (evt.type === 'scene_action_done' && evt.requestId === this.activeReqId) {
      this.activeReqId = null;
      this.pal.on = false;
    }
  }

  /* ---------- update ---------- */

  private seedBubble(b: Bubble, below: boolean): void {
    b.x = Math.random() * this.w;
    b.y = below ? this.h + 10 : Math.random() * this.h;
    b.r = 1.5 + Math.random() * 3.5;
    b.vy = 20 + b.r * 9;
    b.phase = Math.random() * TAU;
  }

  private seedPlankton(p: Plankton): void {
    p.x = Math.random() * this.w;
    p.y = Math.random() * this.h;
    p.vx = (Math.random() - 0.5) * 10;
    p.vy = (Math.random() - 0.5) * 10;
    p.phase = Math.random() * TAU;
    p.ci = Math.random() < 0.6 ? 0 : Math.random() < 0.5 ? 1 : 2;
    p.boost = 0;
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;

    const scale = tierParticleScale(env.tier) * this.intensity * (1 + env.activityEnergy * 0.35);
    const w = this.w;
    const h = this.h;
    this.px += ((env.cursorActive ? clamp(env.cursorX / w - 0.5, -0.5, 0.5) : 0) - this.px) * Math.min(1, dt * 2.2);

    // bubbles
    const tb = Math.min(CFG.maxBubbles, Math.round(24 * scale));
    while (this.bubbles.activeCount < tb) {
      const b = this.bubbles.acquire();
      if (!b) break;
      this.seedBubble(b, false);
    }
    this.bubbles.forEachActive((b) => {
      if (this.bubbles.activeCount > tb) {
        this.bubbles.release(b);
        return;
      }
      b.x += (Math.sin(env.time * 2 + b.phase) * 12 + env.wind.globalX * 0.2) * dt;
      b.y -= b.vy * (1 + env.activityEnergy * 0.3) * dt;
      if (b.y < -10) this.seedBubble(b, true);
    });

    // plankton: drift, and flare up when the cursor swims close
    const tp = Math.min(CFG.maxPlankton, Math.round(34 * scale));
    while (this.plankton.activeCount < tp) {
      const p = this.plankton.acquire();
      if (!p) break;
      this.seedPlankton(p);
    }
    this.plankton.forEachActive((p) => {
      if (this.plankton.activeCount > tp) {
        this.plankton.release(p);
        return;
      }
      let near = 0;
      if (env.cursorActive) {
        const dx = p.x - env.cursorX;
        const dy = p.y - env.cursorY;
        const d = Math.hypot(dx, dy);
        if (d < 150 && d > 1) {
          near = 1 - d / 150;
          p.x += (dx / d) * 30 * near * dt;
          p.y += (dy / d) * 30 * near * dt;
        }
      }
      p.boost += (near - p.boost) * Math.min(1, dt * 3);
      p.x = (p.x + (p.vx + Math.sin(env.time + p.phase) * 6) * dt + w) % w;
      p.y = (p.y + (p.vy + Math.cos(env.time * 0.8 + p.phase) * 6) * dt + h) % h;
    });

    this.sparks.forEachActive((s) => {
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.sparks.release(s);
        return;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    });

    // vent smoke
    this.smoke.forEachActive((s) => {
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.smoke.release(s);
        return;
      }
      s.dy -= (24 + s.life * 6) * dt;
      s.dx += (s.vx + env.wind.globalX * 0.15) * dt;
    });
    this.nextSmokeAt -= dt;
    if (this.nextSmokeAt <= 0 && scale > 0) {
      const s = this.smoke.acquire();
      if (s) {
        s.dx = (Math.random() - 0.5) * 6;
        s.dy = 0;
        s.vx = (Math.random() - 0.5) * 8;
        s.life = 0;
        s.maxLife = 3.2 + Math.random() * 1.6;
        s.size = 8 + Math.random() * 6;
      }
      this.nextSmokeAt = 0.28 / Math.max(0.3, scale);
    }

    // jellyfish: push, then glide
    for (const j of this.jellies) {
      const pulse = Math.max(0, Math.sin(env.time * 2.2 + j.phase));
      j.y += j.vy * (0.25 + pulse * 1.3) * dt;
      j.x += Math.sin(env.time * 0.5 + j.phase) * 10 * dt;
      if (j.y < -140) {
        j.y = h + 80;
        j.x = w * (0.12 + Math.random() * 0.76);
      }
    }

    const rich = env.tier === 'high' || env.tier === 'ultra';
    if (rich) this.updateFish(dt, env, env.tier === 'ultra' ? 20 : 12);

    if (!this.whale.active) {
      this.nextWhaleAt -= dt;
      if (this.nextWhaleAt <= 0 && rich) {
        this.whale.active = true;
        this.whale.x = -300;
        this.whale.y = h * (0.25 + Math.random() * 0.3);
        this.nextWhaleAt = 48 + Math.random() * 40;
      }
    } else {
      this.whale.x += this.whale.speed * dt;
      if (this.whale.x > w + 320) this.whale.active = false;
    }

    if (this.activeReqId && env.time > this.reqExpireAt) {
      this.activeReqId = null;
      this.pal.on = false;
    }
    if (env.mascotJoinsIn && !this.activeReqId) {
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0) {
        this.nextChoreoAt = 48 + Math.random() * 54;
        const action = Math.random() < 0.5 ? 'curious_jellyfish' : 'swim_plankton';
        const reqId = `abyss-${action}-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        this.reqExpireAt = env.time + 3.6 + 6;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'abyss',
          action,
          targetX: this.jellies[0]?.x ?? w * 0.35,
          targetY: h,
          durationMs: 3600,
          say: action === 'curious_jellyfish' ? 'Ooh, glowing jellyfish!' : undefined,
        });
      }
    }
  }

  /** Schooling: stay together, swim the same way, don't bump, flee the cursor. */
  private updateFish(dt: number, env: SceneEnv, count: number): void {
    const school = this.fish.slice(0, count);
    let cx = 0;
    let cy = 0;
    let avx = 0;
    let avy = 0;
    for (const f of school) {
      cx += f.x / count;
      cy += f.y / count;
      avx += f.vx / count;
      avy += f.vy / count;
    }
    for (const f of school) {
      f.vx += ((cx - f.x) * 0.25 + (avx - f.vx) * 0.6) * dt;
      f.vy += ((cy - f.y) * 0.25 + (avy - f.vy) * 0.6) * dt;
      for (const o of school) {
        const dx = f.x - o.x;
        const dy = f.y - o.y;
        if (o !== f && Math.abs(dx) < 22 && Math.abs(dy) < 16) {
          f.vx += dx * 4 * dt;
          f.vy += dy * 4 * dt;
        }
      }
      if (env.cursorActive) {
        const dx = f.x - env.cursorX;
        const dy = f.y - env.cursorY;
        const d = Math.hypot(dx, dy);
        if (d < 130 && d > 1) {
          f.vx += (dx / d) * 300 * dt;
          f.vy += (dy / d) * 300 * dt;
        }
      }
      if (f.y < 60) f.vy += 45 * dt;
      if (f.y > this.h - 110) f.vy -= 45 * dt;
      const speed = Math.hypot(f.vx, f.vy) || 1;
      const wanted = clamp(speed, 36, 95);
      f.vx *= wanted / speed;
      f.vy *= wanted / speed;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      if (f.x < -20) f.x = this.w + 18;
      if (f.x > this.w + 20) f.x = -18;
    }
  }

  /* ---------- drawing: back ---------- */

  drawBack(): void {
    const ctx = this.backCtx;
    if (!ctx || !this.far || !this.mid) return;
    const { w, h, time: t } = this;
    const env = this.lastEnv;
    const tier: Tier = env?.tier ?? 'high';
    const rich = tier === 'high' || tier === 'ultra';
    const tf = tierFrac(tier);
    const still = env ? env.reducedMotion || env.tier === 'low' : false;
    const mood = clamp(this.intensity, 0.5, 1.35);
    const sx = -this.px * 2;
    const layerY = h - this.layerH;

    // water gets darker with depth
    const water = ctx.createLinearGradient(0, 0, 0, h);
    water.addColorStop(0, 'rgba(14,116,144,0.16)');
    water.addColorStop(0.55, 'rgba(8,47,73,0.08)');
    water.addColorStop(1, 'rgba(2,6,23,0.45)');
    ctx.fillStyle = water;
    ctx.fillRect(0, 0, w, h);

    // surface shimmer
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = `rgba(165,243,252,${(0.1 - i * 0.025).toFixed(3)})`;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 24) {
        const y = 8 + i * 7 + Math.sin(x * 0.015 + (still ? 0 : t) * (0.8 + i * 0.3) + i) * 2.5;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // light shafts: rotated, swaying copies of one pre-rendered shaft
    const nRays = rich ? 5 : 3;
    for (let i = 0; i < nRays; i++) {
      const x = w * (0.08 + i * (rich ? 0.21 : 0.32)) + (still ? 0 : Math.sin(t * 0.2 + i * 1.7) * 50) + sx * 10;
      const len = h * 0.85;
      ctx.save();
      ctx.translate(x, 0);
      ctx.rotate(-0.16 + (still ? 0 : Math.sin(t * 0.15 + i) * 0.03));
      drawSprite(ctx, this.ray, -64, 0, 128, len, (0.18 + 0.08 * Math.sin(t * 0.5 + i * 2)) * mood);
      ctx.restore();
    }

    ctx.drawImage(this.far.canvas, -MARGIN + sx * 6, layerY, this.far.w, this.far.h);
    if (this.whale.active) this.drawWhale(ctx);
    this.drawManta(ctx);

    const midX = -MARGIN + sx * 14;
    ctx.drawImage(this.mid.canvas, midX, layerY, this.mid.w, this.mid.h);

    // glowing portholes, runes and the vent mouth
    for (const gl of this.glows) {
      const a = still ? 0.7 : 0.5 + 0.4 * Math.sin(t * 1.3 + gl.ph);
      const s = gl.r * 2.6;
      drawSprite(ctx, this.blobs[gl.rgb], midX + gl.lx - s / 2, layerY + gl.ly - s / 2, s, s, a * mood);
      drawSprite(ctx, this.blobs[gl.rgb], midX + gl.lx - gl.r * 0.3, layerY + gl.ly - gl.r * 0.3, gl.r * 0.6, gl.r * 0.6, Math.min(1, a * 1.4));
    }

    // vent smoke, positioned relative to the vent mouth each frame
    const vx = midX + this.vent.lx;
    const vy = layerY + this.vent.ly;
    this.smoke.forEachActive((s) => {
      const p = s.life / s.maxLife;
      const size = s.size * (1 + p * 4) * this.k;
      drawSprite(ctx, this.blobSmoke, vx + s.dx - size, vy + s.dy - size, size * 2, size * 2, 0.3 * (1 - p) * Math.min(1, p * 8) * mood);
    });

    this.drawAngler(ctx);

    // marine snow, a pure function of time (nothing stored)
    const flecks = Math.min(CFG.maxSnow, Math.round(45 * tierFrac(tier) * this.intensity));
    ctx.fillStyle = 'rgba(203,230,245,0.28)';
    for (let i = 0; i < flecks; i++) {
      const x = (i * 137.5 + Math.sin(t * 0.4 + i) * 14) % w;
      const y = (i * 89.3 + t * (5 + (i % 5) * 2)) % h;
      ctx.fillRect(x, y, 1 + (i % 2), 1 + (i % 2));
    }

    // fish
    if (rich) {
      const count = tier === 'ultra' ? 20 : 12;
      ctx.fillStyle = 'rgba(125,211,252,0.45)';
      for (let i = 0; i < count; i++) {
        const f = this.fish[i];
        const wag = Math.sin(t * 9 + i) * 2.5;
        ctx.save();
        ctx.translate(f.x, f.y);
        if (f.vx < 0) ctx.scale(-1, 1);
        ctx.rotate(Math.atan2(f.vy, Math.abs(f.vx)));
        ctx.beginPath();
        ctx.moveTo(8, 0);
        ctx.quadraticCurveTo(1, -4.5, -6, 0);
        ctx.lineTo(-11, -3.5 + wag);
        ctx.lineTo(-11, 3.5 + wag);
        ctx.lineTo(-6, 0);
        ctx.quadraticCurveTo(1, 4.5, 8, 0);
        ctx.fill();
        ctx.restore();
      }
    }

    const jc = rich ? (tier === 'ultra' ? 3 : 2) : 1;
    for (let i = jc - 1; i >= 0; i--) this.drawJelly(ctx, this.jellies[i]);

    // plankton and sparks add light on top of each other
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this.plankton.forEachActive((p) => {
      const glow = (0.3 + 0.7 * Math.abs(Math.sin(t * 1.8 + p.phase))) * (1 + p.boost * 1.2);
      const s = 14 + p.boost * 12;
      drawSprite(ctx, this.blobPlank[p.ci], p.x - s / 2, p.y - s / 2, s, s, glow * 0.5 * mood);
      drawSprite(ctx, this.blobPlank[p.ci], p.x - 2.5, p.y - 2.5, 5, 5, Math.min(1, glow));
    });
    this.sparks.forEachActive((s) => {
      const a = 1 - s.life / s.maxLife;
      drawSprite(ctx, this.blobs['153,246,228'], s.x - 6, s.y - 6, 12, 12, a);
    });
    ctx.restore();

    // bubbles
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(186,230,253,0.4)';
    ctx.fillStyle = 'rgba(224,242,254,0.6)';
    this.bubbles.forEachActive((b) => {
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.stroke();
      ctx.fillRect(b.x - b.r * 0.45, b.y - b.r * 0.45, 1.2, 1.2);
    });
    void tf;
  }

  private drawJelly(ctx: Ctx, j: Jellyfish): void {
    const t = this.time;
    const pulse = Math.sin(t * 2.2 + j.phase);
    ctx.save();
    ctx.translate(j.x, j.y);
    ctx.scale(j.scale, j.scale);
    drawSprite(ctx, this.blobs[j.rgb], -90, -96, 180, 180, 0.55 + pulse * 0.12);

    // thin tentacles, waves travelling down
    ctx.strokeStyle = `rgba(${j.rgb},0.35)`;
    ctx.lineWidth = 0.9;
    for (let k = -4; k <= 4; k++) {
      ctx.beginPath();
      ctx.moveTo(k * 5.5, 0);
      for (let s = 1; s <= 10; s++) {
        const bend = Math.sin(t * 2.5 - s * 0.7 + k + j.phase) * s * 0.9;
        ctx.lineTo(k * (5.5 - s * 0.2) + bend, s * 7);
      }
      ctx.stroke();
    }
    // thick frilly arms
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    for (const k of [-1, 1]) {
      const sway = Math.sin(t * 2 + k + j.phase) * 9;
      ctx.beginPath();
      ctx.moveTo(k * 5, 0);
      ctx.bezierCurveTo(k * 12 + sway, 14, k * 2 - sway, 28, k * 8 + sway * 0.5, 44);
      ctx.stroke();
    }

    // bell squeezes and relaxes
    const bw = 30 * (1 - pulse * 0.12);
    const bh = 28 * (1 + pulse * 0.1);
    const skin = ctx.createLinearGradient(0, -bh, 0, 4);
    skin.addColorStop(0, `rgba(${j.rgb},0.6)`);
    skin.addColorStop(1, `rgba(${j.rgb},0.12)`);
    ctx.fillStyle = skin;
    ctx.strokeStyle = `rgba(${j.rgb},0.75)`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-bw, 0);
    ctx.bezierCurveTo(-bw, -bh * 1.3, bw, -bh * 1.3, bw, 0);
    for (let s = 5; s >= 0; s--) {
      const x = -bw + (s * bw) / 3;
      ctx.quadraticCurveTo(x + bw / 6, 6, x, 0);
    }
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(236,254,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(0, -bh * 0.45, bw * 0.3, bh * 0.2, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  private drawWhale(ctx: Ctx): void {
    const t = this.time;
    const tail = Math.sin(t * 1.2) * 10;
    ctx.save();
    ctx.translate(this.whale.x, this.whale.y);
    ctx.fillStyle = 'rgba(21,94,117,0.24)';
    ctx.beginPath();
    ctx.moveTo(130, 6);
    ctx.bezierCurveTo(110, -42, 0, -44, -100, -6 + tail * 0.4);
    ctx.lineTo(-160, -26 + tail);
    ctx.quadraticCurveTo(-138, tail, -160, 22 + tail);
    ctx.lineTo(-100, 4 + tail * 0.4);
    ctx.bezierCurveTo(-30, 30, 70, 44, 130, 6);
    ctx.moveTo(30, 22);
    ctx.quadraticCurveTo(10, 58, -30, 62);
    ctx.quadraticCurveTo(0, 40, 0, 24);
    ctx.fill();
    // paler belly and a row of faintly glowing spots along the flank
    ctx.fillStyle = 'rgba(94,170,190,0.1)';
    ctx.beginPath();
    ctx.moveTo(125, 8);
    ctx.bezierCurveTo(70, 38, -30, 28, -90, 2);
    ctx.bezierCurveTo(-30, 14, 60, 22, 125, 8);
    ctx.fill();
    for (let i = 0; i < 6; i++) {
      const a = 0.12 + 0.12 * Math.sin(t * 1.1 + i);
      ctx.fillStyle = `rgba(125,211,252,${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(80 - i * 26, -14 + Math.sin(i) * 3, 1.8, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(186,230,253,0.35)';
    ctx.beginPath();
    ctx.arc(96, -4, 1.6, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /** A manta gliding right to left, wings beating slowly. */
  private drawManta(ctx: Ctx): void {
    const t = this.time;
    const span = this.w + 900;
    const x = this.w + 200 - ((t * 24 + this.w * 0.55) % span);
    const y = this.h * 0.22 + Math.sin(t * 0.3) * 30;
    const wing = Math.sin(t * 1.3) * 18;
    ctx.fillStyle = 'rgba(30,100,135,0.3)';
    ctx.beginPath();
    ctx.moveTo(x - 34, y);
    ctx.quadraticCurveTo(x, y - 14, x + 10, y - 46 + wing);
    ctx.quadraticCurveTo(x + 18, y - 8, x + 40, y);
    ctx.lineTo(x + 92, y + 3);
    ctx.lineTo(x + 36, y + 6);
    ctx.quadraticCurveTo(x + 14, y + 14, x + 2, y + 40 - wing);
    ctx.quadraticCurveTo(x - 6, y + 12, x - 34, y);
    ctx.fill();
  }

  /** Mostly a glowing lure; now and then the jaws appear out of the dark. */
  private drawAngler(ctx: Ctx): void {
    const t = this.time;
    const x = this.w * 0.56 + Math.sin(t * 0.13) * 60;
    const y = this.h * 0.7 + Math.sin(t * 0.5) * 8;
    const reveal = Math.max(0, Math.sin(t * 0.21) - 0.85) * 4;
    if (reveal > 0.01) {
      ctx.fillStyle = `rgba(36,66,88,${reveal.toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(x + 6, y + 22);
      for (let i = 0; i < 5; i++) ctx.lineTo(x + 10 + i * 6, y + (i % 2 ? 22 : 31));
      ctx.quadraticCurveTo(x + 75, y + 4, x + 100, y + 32);
      ctx.lineTo(x + 68, y + 50);
      ctx.quadraticCurveTo(x + 24, y + 56, x + 6, y + 22);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(94,234,212,0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 42, y + 16);
    ctx.quadraticCurveTo(x + 22, y - 22, x, y);
    ctx.stroke();
    const pulse = 0.7 + 0.3 * Math.sin(t * 3);
    const g = this.blobs['153,246,228'];
    drawSprite(ctx, g, x - 24, y - 24, 48, 48, 0.6 * pulse);
    ctx.fillStyle = `rgba(204,251,241,${(0.9 * pulse).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, 2.5, 0, TAU);
    ctx.fill();
  }

  /* ---------- drawing: front ---------- */

  drawFront(): void {
    const ctx = this.frontCtx;
    if (!ctx) return;
    const { w, h, time: t } = this;
    const env = this.lastEnv;

    // seabed
    ctx.fillStyle = 'rgba(2,20,36,0.8)';
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w + 40; x += 40) {
      ctx.lineTo(x, h - 9 - Math.sin(x * 0.013) * 5 - Math.sin(x * 0.041) * 3);
    }
    ctx.lineTo(w, h);
    ctx.fill();

    ctx.lineCap = 'round';
    for (const p of this.plants) {
      const x = p.xFrac * w;
      const sway = Math.sin(t * 0.9 + p.phase) * (p.kelp ? 14 : 5);
      if (p.kelp) {
        ctx.strokeStyle = 'rgba(20,120,110,0.5)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x, h);
        ctx.bezierCurveTo(x - sway, h - p.height * 0.33, x + sway, h - p.height * 0.66, x + sway * 0.6, h - p.height);
        ctx.stroke();
        // a second, thinner blade
        ctx.strokeStyle = 'rgba(45,170,150,0.35)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x + 4, h);
        ctx.bezierCurveTo(x + 4 + sway * 0.8, h - p.height * 0.3, x + 4 - sway, h - p.height * 0.6, x + 4 - sway * 0.5, h - p.height * 0.82);
        ctx.stroke();
      } else {
        for (let a = -2; a <= 2; a++) {
          const tx = x + a * 7 + sway;
          const ty = h - 24 + Math.abs(a) * 3;
          ctx.strokeStyle = 'rgba(192,132,252,0.45)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x, h - 4);
          ctx.quadraticCurveTo(x + a * 6, h - 15, tx, ty);
          ctx.stroke();
          const tip = 0.6 + 0.4 * Math.sin(t * 2 + p.phase + a);
          ctx.fillStyle = `rgba(240,171,252,${(0.85 * tip).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(tx, ty, 1.8, 0, TAU);
          ctx.fill();
        }
      }
    }

    // the mascot's jellyfish friend
    if (this.pal.on) {
      this.drawJelly(ctx, {
        x: this.pal.x + Math.sin(t * 2.6) * 10,
        y: this.pal.y + Math.cos(t * 3.1) * 7,
        vy: 0,
        phase: 1,
        scale: 0.55,
        rgb: '103,232,249',
      });
    }

    // ledges: glow lanterns hanging on thin strings
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      const n = Math.min(env.ledges.length, 8);
      const teal = this.blobs['94,234,212'];
      for (let i = 0; i < n; i++) {
        const ledge = env.ledges[i];
        let idx = 0;
        for (let bx = ledge.x1 + 14; bx < ledge.x2 - 14; bx += 46) {
          const pulse = 0.35 + 0.55 * Math.abs(Math.sin(t * 2.2 + bx * 0.05));
          const len = 6 + (idx % 3) * 3 + Math.sin(t * 1.1 + bx) * 1.5;
          ctx.strokeStyle = 'rgba(94,234,212,0.25)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(bx, ledge.y);
          ctx.lineTo(bx, ledge.y + len);
          ctx.stroke();
          drawSprite(ctx, teal, bx - 8, ledge.y + len - 8, 16, 16, pulse);
          ctx.fillStyle = `rgba(204,251,241,${Math.min(1, pulse + 0.2).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(bx, ledge.y + len, 1.8, 0, TAU);
          ctx.fill();
          idx++;
        }
      }
    }
  }
}