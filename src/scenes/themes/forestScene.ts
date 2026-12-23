/**
 * ForestScene, "Misty Dawn Grove"
 *
 * Back canvas: dawn sky and sun, far mountains, three parallax tree layers with drifting mist,
 * a lantern-lit treehouse, a grazing deer, a hopping rabbit, framing trunks with vines and an
 * owl, birds, wind-blown leaves, fireflies that gather at the cursor.
 * Front canvas (above the UI, kept faint): cursor-bending grass, flowers, glowing mushrooms,
 * the mascot's sapling, butterflies, water droplets, ledge moss.
 * Same mascot protocol. Fade-safe (only multiplies globalAlpha), static art pre-rendered,
 * glow orbs are cached sprites instead of per-frame gradients.
 */
import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { clamp, easeOutBack, mulberry32, tierParticleScale } from './baseScene';

type Ctx = CanvasRenderingContext2D;
type Rand = () => number;
type Tier = SceneEnv['tier'];
const TAU = Math.PI * 2;
const MARGIN = 40;
const wrap = (v: number, span: number) => ((v % span) + span) % span;

const LEAF_COLORS = ['rgba(134,219,110,0.9)', 'rgba(190,230,80,0.9)', 'rgba(245,184,60,0.9)'];

function tierFrac(tier: Tier): number {
  return tier === 'low' ? 0.4 : tier === 'medium' ? 0.65 : 1;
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

/** Glow orb from a cached sprite, centred on x,y with radius r. */
function glow(ctx: Ctx, img: HTMLCanvasElement, x: number, y: number, r: number, alpha: number): void {
  drawSprite(ctx, img, x - r, y - r, r * 2, r * 2, alpha);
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

function leafShape(ctx: Ctx, x: number, y: number, size: number, angle: number, color: string): void {
  const dx = Math.cos(angle) * size;
  const dy = Math.sin(angle) * size;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - dx, y - dy);
  ctx.quadraticCurveTo(x - dy * 0.8, y + dx * 0.8, x + dx, y + dy);
  ctx.quadraticCurveTo(x + dy * 0.8, y - dx * 0.8, x - dx, y - dy);
  ctx.fill();
}

function pine(g: Ctx, x: number, base: number, h: number, color: string): void {
  g.fillStyle = color;
  g.fillRect(x - h * 0.02, base - h * 0.2, h * 0.04, h * 0.2);
  for (let i = 0; i < 6; i++) {
    const top = base - h + i * h * 0.13;
    const half = h * (0.07 + i * 0.032);
    g.beginPath();
    g.moveTo(x, top);
    g.quadraticCurveTo(x + half * 0.3, top + h * 0.14, x + half, top + h * 0.22);
    g.quadraticCurveTo(x, top + h * 0.17, x - half, top + h * 0.22);
    g.quadraticCurveTo(x - half * 0.3, top + h * 0.14, x, top);
    g.fill();
  }
}

/** Recursive oak: branches split in two, leaf clusters grow at the tips. */
function oak(g: Ctx, rand: Rand, x: number, y: number, angle: number, len: number, depth: number, wood: string, leaves: string[]): void {
  const x2 = x + Math.cos(angle) * len;
  const y2 = y + Math.sin(angle) * len;
  g.strokeStyle = wood;
  g.lineWidth = depth * depth * 0.8 + 1;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x, y);
  g.quadraticCurveTo(x + (rand() - 0.5) * len * 0.3, (y + y2) / 2, x2, y2);
  g.stroke();
  if (depth === 0) {
    for (let i = 0; i < 18; i++) {
      const a = rand() * TAU;
      const d = Math.sqrt(rand()) * len * 0.9;
      leafShape(g, x2 + Math.cos(a) * d, y2 + Math.sin(a) * d * 0.7, 3 + rand() * 4, a, leaves[i % leaves.length]);
    }
    return;
  }
  for (const side of [-1, 1]) {
    oak(g, rand, x2, y2, angle + side * (0.3 + rand() * 0.35), len * (0.7 + rand() * 0.1), depth - 1, wood, leaves);
  }
}

interface Leaf {
  active: boolean;
  x: number;
  y: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  ci: number;
  phase: number;
}
interface Drip {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export class ForestScene implements Scene {
  readonly id = 'forest' as const;
  private backCtx!: Ctx;
  private frontCtx!: Ctx;
  private w = 1280;
  private h = 720;
  private dpr = 1;
  private intensity = 1;
  private time = 0;
  private env: SceneEnv | null = null;
  private px = 0;
  private readonly windOut = { fx: 0, fy: 0 };

  private layers: HTMLCanvasElement[] = [];
  private frame: HTMLCanvasElement | null = null;
  private layerH = 360;
  private blobs: Record<string, HTMLCanvasElement> = {};
  private leafSprites: HTMLCanvasElement[] = [];
  private shaft!: HTMLCanvasElement;
  private mistBlob!: HTMLCanvasElement;

  private leaves!: ParticlePool<Leaf>;
  private drips!: ParticlePool<Drip>;

  private sapling = { on: false, growth: 0 };
  private water = 0;
  private chase = { x: 0, strength: 0, until: 0 };
  private reqId: string | null = null;
  private reqExpire = 0;
  private nextChoreo = 16;

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;
    this.dpr = ctx.dpr;

    for (const rgb of ['253,240,170', '217,249,120', '251,191,36', '94,234,212', '244,114,182', '190,235,210', '253,224,71', '147,197,253']) {
      this.blobs[rgb] = makeBlob(rgb);
    }
    this.mistBlob = this.blobs['190,235,210'];
    this.leafSprites = LEAF_COLORS.map((c) => {
      const l = makeLayer(20, 20, 2);
      leafShape(l.ctx, 10, 10, 7, 0, c);
      l.ctx.strokeStyle = 'rgba(20,70,30,0.35)';
      l.ctx.lineWidth = 0.7;
      l.ctx.beginPath();
      l.ctx.moveTo(3, 10);
      l.ctx.lineTo(17, 10);
      l.ctx.stroke();
      return l.canvas;
    });
    this.shaft = this.buildShaft();

    this.leaves = new ParticlePool<Leaf>(48, () => ({ active: false, x: 0, y: 0, vy: 20, rot: 0, vr: 1, size: 5, ci: 0, phase: 0 }));
    this.drips = new ParticlePool<Drip>(40, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0 }));
    for (let i = 0; i < 24; i++) {
      const l = this.leaves.acquire();
      if (!l) break;
      this.seedLeaf(l, false);
    }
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
    return this.leaves.activeCount + this.drips.activeCount + Math.round(32 * tierFrac(this.env?.tier ?? 'high'));
  }

  destroy(): void {
    this.reqId = null;
    this.leaves.clear();
    this.drips.clear();
    for (const c of [...this.layers, this.frame]) {
      if (c) {
        c.width = 0;
        c.height = 0;
      }
    }
    this.layers = [];
    this.frame = null;
    this.env = null;
  }

  /* ---------- pre-rendering ---------- */

  private buildShaft(): HTMLCanvasElement {
    const l = makeLayer(64, 256, 1);
    const g = l.ctx;
    const v = g.createLinearGradient(0, 0, 0, 256);
    v.addColorStop(0, 'rgba(240,250,190,0.6)');
    v.addColorStop(1, 'rgba(240,250,190,0)');
    g.fillStyle = v;
    g.beginPath();
    g.moveTo(24, 0);
    g.lineTo(40, 0);
    g.lineTo(62, 256);
    g.lineTo(2, 256);
    g.closePath();
    g.fill();
    g.globalCompositeOperation = 'destination-in';
    const hg = g.createLinearGradient(0, 0, 64, 0);
    hg.addColorStop(0, 'rgba(0,0,0,0)');
    hg.addColorStop(0.5, 'rgba(0,0,0,1)');
    hg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hg;
    g.fillRect(0, 0, 64, 256);
    return l.canvas;
  }

  /** Paint all trees once. Far layers are pale and hazy, near layers dark and solid. */
  private build(): void {
    for (const c of [...this.layers, this.frame]) {
      if (c) {
        c.width = 0;
        c.height = 0;
      }
    }
    const { w, h } = this;
    const dpr = Math.min(this.dpr, 1.25);
    const tw = w + MARGIN * 2;
    const lh = h * 0.6;
    this.layerH = lh;
    const rand = mulberry32(7);
    const layers: HTMLCanvasElement[] = [];

    // layer 0: far misty mountains
    {
      const { canvas, ctx: g } = makeLayer(tw, lh, dpr);
      const fn = makeRidge(21, tw, lh * 0.62, lh * 0.16, 6);
      const grad = g.createLinearGradient(0, lh * 0.3, 0, lh);
      grad.addColorStop(0, 'rgba(110,160,165,0.3)');
      grad.addColorStop(1, 'rgba(80,130,120,0.1)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(0, lh);
      for (let x = 0; x <= tw; x += 4) g.lineTo(x, fn(x));
      g.lineTo(tw, lh);
      g.fill();
      g.strokeStyle = 'rgba(220,250,230,0.18)';
      g.lineWidth = 1.2;
      g.beginPath();
      for (let x = 0; x <= tw; x += 4) {
        if (x === 0) g.moveTo(x, fn(x));
        else g.lineTo(x, fn(x));
      }
      g.stroke();
      layers.push(canvas);
    }

    // layers 1..3: pines, pines, oaks
    for (let depth = 0; depth < 3; depth++) {
      const { canvas, ctx: g } = makeLayer(tw, lh, dpr);
      const color = ['rgba(70,125,115,0.26)', 'rgba(30,88,62,0.46)', 'rgba(10,42,28,0.8)'][depth];
      const ground = lh * (0.82 + depth * 0.06);
      const y = (x: number) => ground + Math.sin(x * 0.006 + depth * 2) * 16;
      if (depth < 2) {
        const gap = depth === 0 ? 34 : 62;
        for (let x = 0; x < tw; x += gap * (0.6 + rand() * 0.8)) {
          pine(g, x, y(x) + 8, lh * (depth === 0 ? 0.22 : 0.3) * (0.7 + rand() * 0.8), color);
        }
      } else {
        for (const f of [0.13, 0.3, 0.71, 0.87]) {
          oak(g, rand, tw * f, y(tw * f) + 6, -Math.PI / 2, lh * (0.14 + rand() * 0.05), 4, color, [
            'rgba(34,120,70,0.5)',
            'rgba(74,170,90,0.38)',
            'rgba(132,204,90,0.26)',
          ]);
        }
      }
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(0, lh);
      for (let x = 0; x <= tw + 20; x += 20) g.lineTo(x, y(x));
      g.lineTo(tw, lh);
      g.fill();
      layers.push(canvas);
    }
    this.layers = layers;

    // giant trunks and overhanging canopy that frame the screen
    const frame = makeLayer(w, h, dpr);
    const g = frame.ctx;
    for (const side of [0, 1]) {
      const edge = side * w;
      const dir = side ? -1 : 1;
      g.fillStyle = 'rgba(14,30,22,0.82)';
      g.beginPath();
      g.moveTo(edge, 0);
      g.lineTo(edge + dir * 46, 0);
      g.bezierCurveTo(edge + dir * 30, h * 0.4, edge + dir * 44, h * 0.75, edge + dir * 120, h);
      g.lineTo(edge, h);
      g.fill();
      g.strokeStyle = 'rgba(90,140,100,0.22)';
      g.lineWidth = 1.5;
      for (let i = 0; i < 4; i++) {
        g.beginPath();
        g.moveTo(edge + dir * (6 + i * 9), 0);
        g.bezierCurveTo(edge + dir * (i * 10), h * 0.3, edge + dir * (14 + i * 9), h * 0.6, edge + dir * (8 + i * 22), h);
        g.stroke();
      }
      for (let i = 0; i < 260; i++) {
        const x = edge + dir * Math.pow(rand(), 1.5) * w * 0.28;
        const reach = 1 - Math.abs(x - edge) / (w * 0.3);
        leafShape(g, x, rand() * h * 0.17 * reach, 5 + rand() * 7, rand() * TAU, ['rgba(13,60,38,0.75)', 'rgba(30,100,58,0.55)', 'rgba(80,160,80,0.35)'][i % 3]);
      }
    }
    this.frame = frame.canvas;
  }

  /* ---------- mascot ---------- */

  onMascot(evt: MascotEvent): void {
    if (evt.type !== 'scene_action_progress' && evt.type !== 'scene_action_done') return;
    if (evt.requestId !== this.reqId) return;
    if (evt.type === 'scene_action_progress') {
      if (evt.action === 'water_plants') {
        for (let i = 0; i < 2; i++) {
          const d = this.drips.acquire();
          if (!d) break;
          d.x = evt.x + 24;
          d.y = evt.y - 10;
          d.vx = 30 + Math.random() * 40;
          d.vy = -30 - Math.random() * 30;
        }
      } else if (evt.action === 'chase_butterfly') {
        this.chase.x = evt.x + 24;
        this.chase.until = this.time + 1;
      }
      return;
    }
    this.reqId = null;
    if (!evt.completed) return;
    if (evt.action === 'water_plants') this.water = 8;
    if (evt.action === 'plant_sapling') this.sapling = { on: true, growth: 0.05 };
  }

  /* ---------- update ---------- */

  private seedLeaf(l: Leaf, fromTop: boolean): void {
    l.x = Math.random() * this.w;
    l.y = fromTop ? -20 : Math.random() * this.h;
    l.vy = 22 + Math.random() * 28;
    l.rot = Math.random() * TAU;
    l.vr = (Math.random() - 0.5) * 3;
    l.size = 4 + Math.random() * 3;
    l.ci = Math.floor(Math.random() * 3);
    l.phase = Math.random() * TAU;
  }

  update(dt: number, env: SceneEnv): void {
    this.env = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;
    const scale = tierParticleScale(env.tier) * this.intensity;
    const { w, h } = this;
    this.px += ((env.cursorActive ? clamp(env.cursorX / w - 0.5, -0.5, 0.5) : 0) - this.px) * Math.min(1, dt * 2.2);
    this.water = Math.max(0, this.water - dt);
    if (this.sapling.on) this.sapling.growth = Math.min(1, this.sapling.growth + dt / (this.water > 0 ? 8 : 25));
    this.chase.strength += ((env.time < this.chase.until ? 1 : 0) - this.chase.strength) * Math.min(1, dt * 3);

    // leaves
    const target = Math.min(48, Math.round(30 * scale));
    let have = this.leaves.activeCount;
    while (have < target) {
      const l = this.leaves.acquire();
      if (!l) break;
      this.seedLeaf(l, true);
      have++;
    }
    if (have > target) {
      this.leaves.forEachActive((l) => {
        if (have > target) {
          this.leaves.release(l);
          have--;
        }
      });
    }
    this.leaves.forEachActive((l) => {
      env.wind.sample(l.x, l.y, this.windOut, 'repel', 110, 85);
      l.x += (Math.sin(env.time * 1.4 + l.phase) * 28 + env.wind.globalX * 0.3 + this.windOut.fx * 0.7) * dt;
      l.y += (l.vy + this.windOut.fy * 0.4) * dt;
      l.rot += l.vr * dt;
      if (l.y > h + 20) this.seedLeaf(l, true);
      if (l.x < -30) l.x = w + 20;
      if (l.x > w + 30) l.x = -20;
    });

    this.drips.forEachActive((d) => {
      d.vy += 380 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.y > h - 4) this.drips.release(d);
    });

    if (this.reqId && (!env.mascotJoinsIn || env.time > this.reqExpire)) this.reqId = null;
    if (env.mascotJoinsIn && !this.reqId && (this.nextChoreo -= dt) <= 0) {
      this.nextChoreo = 45 + Math.random() * 55;
      const roll = Math.random();
      const action = !this.sapling.on && roll < 0.45 ? 'plant_sapling' : roll < 0.72 ? 'water_plants' : roll < 0.88 ? 'chase_butterfly' : 'rest_tree';
      this.reqId = `forest-${action}-${Math.round(env.time * 1000)}`;
      this.reqExpire = env.time + 9;
      mascotBus.emit({
        type: 'scene_action_request',
        requestId: this.reqId,
        theme: 'forest',
        action,
        targetX: action === 'plant_sapling' ? w * 0.28 : w * 0.45,
        targetY: h,
        durationMs: 3600,
        say: action === 'plant_sapling' ? 'Growing a new sapling!' : action === 'water_plants' ? 'Watering the sprouts!' : undefined,
      });
    }
  }

  /* ---------- drawing: back ---------- */

  drawBack(): void {
    const ctx = this.backCtx;
    if (!ctx || !this.frame) return;
    const { w, h, time: t } = this;
    const env = this.env;
    const tier: Tier = env?.tier ?? 'high';
    const frac = tierFrac(tier);
    const still = env ? env.reducedMotion || env.tier === 'low' : false;
    const mood = clamp(this.intensity, 0.5, 1.35);
    const lh = this.layerH;
    const wind = env?.wind.globalX ?? 0;
    const k = clamp(h / 720, 0.7, 1.3);

    // dawn sky and sun
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, 'rgba(20,83,60,0.16)');
    sky.addColorStop(0.5, 'rgba(250,220,150,0.07)');
    sky.addColorStop(1, 'rgba(3,20,12,0.3)');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    const sunX = w * 0.62 - this.px * 14;
    glow(ctx, this.blobs['253,240,170'], sunX, h * 0.18, h * 0.5, 0.35 * mood);
    glow(ctx, this.blobs['253,224,71'], sunX, h * 0.18, h * 0.07, 0.8 * mood);

    // sun shafts through the canopy
    for (let i = 0; i < 5; i++) {
      const x = w * (0.34 + i * 0.13) + (still ? 0 : Math.sin(t * 0.15 + i * 2) * 30);
      const a = (0.2 + 0.1 * Math.sin(t * 0.4 + i * 3)) * mood;
      ctx.save();
      ctx.translate(x, 0);
      ctx.rotate(0.2);
      drawSprite(ctx, this.shaft, -80, 0, 160, h * 0.9, a);
      ctx.restore();
    }

    // tree layers with mist banks in between
    const shifts = [6, 12, 22, 36];
    this.layers.forEach((layer, i) => {
      ctx.drawImage(layer, -MARGIN - this.px * shifts[i], h - lh, w + MARGIN * 2, lh);
      if (i === 3) return;
      for (let n = 0; n < 4; n++) {
        if (n / 4 > frac) break;
        const bw = 600 * k;
        const x = wrap(n * w * 0.31 + t * (6 + i * 4), w + bw) - bw / 2;
        const y = h - lh * (0.28 - i * 0.07);
        drawSprite(ctx, this.mistBlob, x - bw / 2, y - bw * 0.09, bw, bw * 0.18, (0.16 + 0.04 * Math.sin(t * 0.3 + n)) * mood);
      }
    });

    this.treehouse(ctx, w * 0.8 - this.px * 46, h * 0.64, k);
    this.deer(ctx, w * 0.56 - this.px * 50, h - 34, k);
    this.rabbit(ctx, k);
    ctx.drawImage(this.frame, 0, 0, w, h);

    // hanging vines
    for (let i = 0; i < 8; i++) {
      const x = i < 4 ? 70 + i * 38 : w - 70 - (i - 4) * 38;
      const len = h * (0.14 + ((i * 29) % 17) / 100);
      const bend = Math.sin(t * 0.7 + i) * 9 + wind * 0.04;
      ctx.strokeStyle = 'rgba(40,110,60,0.45)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.quadraticCurveTo(x, len * 0.6, x + bend, len);
      ctx.stroke();
      for (let n = 2; n <= 8; n++) {
        const f = n / 8;
        leafShape(ctx, x + bend * f * f + (n % 2 ? 5 : -5), len * f, 5, n % 2 ? 0.6 : 2.5, 'rgba(74,160,80,0.5)');
      }
    }

    // owl on the left trunk, head tilts and eyes blink
    const oy = h * 0.34;
    const tilt = Math.sin(t * 0.4) * 0.08;
    ctx.save();
    ctx.translate(48, oy);
    ctx.rotate(tilt);
    ctx.fillStyle = 'rgba(92,72,48,0.9)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 13, 18, 0, 0, TAU);
    ctx.moveTo(-11, -13);
    ctx.lineTo(-10, -25);
    ctx.lineTo(0, -17);
    ctx.lineTo(10, -25);
    ctx.lineTo(11, -13);
    ctx.fill();
    ctx.fillStyle = 'rgba(140,110,70,0.7)';
    ctx.beginPath();
    ctx.ellipse(0, 6, 7, 9, 0, 0, TAU);
    ctx.fill();
    if (wrap(t, 5) > 0.18 || still) {
      for (const ex of [-5, 5]) {
        glow(ctx, this.blobs['253,224,71'], ex, -8, 8, 0.6);
        ctx.fillStyle = 'rgba(20,14,6,0.9)';
        ctx.beginPath();
        ctx.arc(ex, -8, 1.8, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();

    // a small flock crossing every half minute
    const flight = wrap(t + 20, 32);
    if (flight < 14 && !still) {
      ctx.strokeStyle = 'rgba(190,230,200,0.55)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 5; i++) {
        const x = flight * w * 0.085 - 40 - i * 26;
        const y = h * 0.2 + Math.abs(i - 2) * 12 + Math.sin(t + i) * 6;
        const flap = Math.sin(t * 9 + i) * 5;
        ctx.beginPath();
        ctx.moveTo(x - 7, y + flap);
        ctx.quadraticCurveTo(x - 3, y - 4, x, y);
        ctx.quadraticCurveTo(x + 3, y - 4, x + 7, y + flap);
        ctx.stroke();
      }
    }

    // falling leaves
    this.leaves.forEachActive((l) => {
      const s = l.size * 2.6;
      ctx.save();
      ctx.translate(l.x, l.y);
      ctx.rotate(l.rot);
      drawSprite(ctx, this.leafSprites[l.ci], -s / 2, -s / 2, s, s, 0.75);
      ctx.restore();
    });

    // fireflies drift, and gather toward the cursor (additive light)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const n = Math.round(28 * frac * mood);
    for (let i = 0; i < n; i++) {
      let x = wrap(i * 211.3 + Math.sin(t * 0.3 + i) * 50, w);
      let y = h * (0.45 + ((i * 37) % 50) / 100) + Math.cos(t * 0.5 + i * 2) * 26;
      if (env?.cursorActive) {
        const pull = Math.max(0, 1 - Math.hypot(x - env.cursorX, y - env.cursorY) / 200) * 0.6;
        x += (env.cursorX - x) * pull;
        y += (env.cursorY - y) * pull;
      }
      const a = 0.35 + 0.5 * Math.abs(Math.sin(t * 1.7 + i)) + (env?.activityEnergy ?? 0) * 0.2;
      glow(ctx, this.blobs['217,249,120'], x, y, 11, a * 0.6);
      glow(ctx, this.blobs['217,249,120'], x, y, 2.5, Math.min(1, a));
    }
    ctx.restore();
  }

  private treehouse(ctx: Ctx, x: number, y: number, k: number): void {
    const t = this.time;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, k);
    ctx.fillStyle = 'rgba(28,22,14,0.92)';
    ctx.fillRect(-7, 0, 14, (this.h - y) / k + 10); // trunk down to the ground
    ctx.fillRect(-52, -4, 104, 8); // deck
    ctx.fillRect(-32, -46, 64, 42); // cabin
    ctx.beginPath();
    ctx.moveTo(-46, -42);
    ctx.lineTo(0, -82);
    ctx.lineTo(46, -42);
    ctx.fill();
    // rope ladder
    ctx.strokeStyle = 'rgba(140,110,70,0.6)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(40, 4);
    ctx.lineTo(44 + Math.sin(t * 0.8) * 2, 90);
    ctx.moveTo(48, 4);
    ctx.lineTo(52 + Math.sin(t * 0.8) * 2, 90);
    for (let r = 0; r < 7; r++) {
      const yy = 12 + r * 12;
      ctx.moveTo(40 + (4 * yy) / 86, yy);
      ctx.lineTo(48 + (4 * yy) / 86, yy);
    }
    ctx.stroke();
    // lit windows
    const flicker = 0.75 + 0.12 * Math.sin(t * 3.1) + 0.08 * Math.sin(t * 8.7);
    for (const wx of [-20, 9]) {
      glow(ctx, this.blobs['251,191,36'], wx + 6, -26, 28, 0.55 * flicker);
      ctx.fillStyle = `rgba(253,224,140,${flicker.toFixed(2)})`;
      ctx.fillRect(wx, -34, 12, 14);
    }
    // swinging lantern and fairy lights along the deck
    const sw = Math.sin(t * 1.3) * 3;
    ctx.strokeStyle = 'rgba(60,45,30,0.8)';
    ctx.beginPath();
    ctx.moveTo(-44, -4);
    ctx.lineTo(-44 + sw, 8);
    ctx.stroke();
    glow(ctx, this.blobs['251,191,36'], -44 + sw, 12, 14, 0.7 * flicker);
    ctx.fillStyle = 'rgba(255,226,150,0.95)';
    ctx.fillRect(-46 + sw, 8, 4, 6);
    const cols = ['253,224,71', '244,114,182', '94,234,212'];
    for (let i = 0; i < 8; i++) {
      const bx = -48 + i * 13.7;
      const by = 6 + Math.sin(i * 1.7) * 2;
      glow(ctx, this.blobs[cols[i % 3]], bx, by, 6, 0.35 + 0.5 * Math.abs(Math.sin(t * 2 + i)));
    }
    ctx.restore();
  }

  /** A deer that lowers its head to graze, then looks up; ears twitch and the tail flicks. */
  private deer(ctx: Ctx, x: number, y: number, k: number): void {
    const t = this.time;
    const graze = clamp(Math.sin(t * 0.25) * 3, 0, 1);
    const hx = 26 + graze * 10;
    const hy = -58 + graze * 46;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, k);
    ctx.fillStyle = ctx.strokeStyle = 'rgba(12,30,22,0.9)';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(0, -28, 24, 12, 0, 0, TAU);
    ctx.fill();
    // tail flick
    const flick = Math.max(0, Math.sin(t * 0.9)) > 0.97 ? 5 : 0;
    ctx.beginPath();
    ctx.moveTo(-22, -32);
    ctx.lineTo(-30, -38 - flick);
    ctx.lineTo(-23, -28);
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    for (const lx of [-17, -9, 9, 17]) {
      ctx.moveTo(lx, -24);
      ctx.lineTo(lx + 2, 0);
    }
    ctx.stroke();
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(17, -32);
    ctx.lineTo(hx, hy);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(hx + 5, hy, 9, 5, 0.3, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (const s of [-1, 1]) {
      ctx.moveTo(hx + 1, hy - 3);
      ctx.lineTo(hx + s * 9, hy - 19);
      ctx.moveTo(hx + s * 5, hy - 12);
      ctx.lineTo(hx + s * 12, hy - 13);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** A rabbit hops across the clearing for a few seconds every ~40s. */
  private rabbit(ctx: Ctx, k: number): void {
    const t = this.time;
    const cycle = wrap(t + 11, 40);
    if (cycle > 9) return;
    const p = cycle / 9;
    const x = -30 + p * this.w * 0.5;
    const hop = Math.abs(Math.sin(cycle * 5));
    const y = this.h - 22 - hop * 14 * k;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, k);
    ctx.fillStyle = 'rgba(14,30,24,0.9)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 9, 6, -0.2 * hop, 0, TAU);
    ctx.ellipse(9, -5, 4.5, 4, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(8, -13, 1.6, 5, 0.2, 0, TAU);
    ctx.ellipse(11, -12, 1.6, 5, 0.5, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-9, -1, 2.4, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /* ---------- drawing: front ---------- */

  drawFront(): void {
    const ctx = this.frontCtx;
    if (!ctx) return;
    const { w, h, time: t } = this;
    const env = this.env;
    const wind = env?.wind.globalX ?? 0;
    const lush = this.water > 0 ? 1.35 : 1;
    const frac = tierFrac(env?.tier ?? 'high');

    // grass tufts that bow away from the cursor
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.5;
    for (let x = 4; x < w; x += 13) {
      const tall = (9 + ((x * 7) % 15)) * lush;
      let sway = Math.sin(t * 1.4 + x * 0.04) * 3 + wind * 0.02;
      if (env?.cursorActive) {
        const dx = x - env.cursorX;
        const dy = h - env.cursorY;
        const d = Math.hypot(dx, dy);
        if (d < 120) sway += (dx / (Math.abs(dx) + 1)) * (1 - d / 120) * 9;
      }
      ctx.strokeStyle = x % 26 < 13 ? 'rgba(52,150,80,0.65)' : 'rgba(100,200,110,0.55)';
      ctx.beginPath();
      for (const s of [-1, 0, 1]) {
        ctx.moveTo(x, h);
        ctx.quadraticCurveTo(x + s * 3, h - tall * 0.6, x + s * 6 + sway, h - tall + Math.abs(s) * 4);
      }
      ctx.stroke();
    }

    // flowers and glowing mushrooms
    for (let i = 0; i < 14; i++) {
      const x = ((i + 0.5) / 14) * w + ((i * 41) % 30) - 15;
      if (i % 3 === 0) {
        glow(ctx, this.blobs['94,234,212'], x, h - 11, 18, 0.45 + 0.25 * Math.sin(t * 1.6 + i));
        ctx.fillStyle = 'rgba(226,232,240,0.8)';
        ctx.fillRect(x - 1.5, h - 10, 3, 10);
        ctx.fillStyle = 'rgba(94,234,212,0.8)';
        ctx.beginPath();
        ctx.arc(x, h - 10, 7, Math.PI, 0);
        ctx.fill();
      } else {
        const top = h - 18 * lush;
        const sway = Math.sin(t * 1.2 + i) * 2.5;
        ctx.strokeStyle = 'rgba(52,150,80,0.6)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x, h);
        ctx.lineTo(x + sway, top);
        ctx.stroke();
        for (let p = 0; p < 5; p++) {
          const a = (p / 5) * TAU;
          leafShape(ctx, x + sway + Math.cos(a) * 3.5, top + Math.sin(a) * 3.5, 3.5, a, i % 2 ? 'rgba(244,114,182,0.75)' : 'rgba(251,191,36,0.75)');
        }
      }
    }

    // sapling the mascot planted
    if (this.sapling.on) {
      const g = easeOutBack(this.sapling.growth);
      ctx.save();
      ctx.translate(w * 0.28, h - 3);
      ctx.scale(g, g);
      oak(ctx, mulberry32(3), 0, 0, -Math.PI / 2, 22, 2, 'rgba(120,80,40,0.9)', ['rgba(110,220,120,0.75)', 'rgba(170,230,100,0.65)']);
      ctx.restore();
    }

    // watering-can droplets
    this.drips.forEachActive((d) => {
      ctx.fillStyle = 'rgba(147,197,253,0.85)';
      ctx.beginPath();
      ctx.arc(d.x, d.y, 1.6, 0, TAU);
      ctx.fill();
    });

    // butterflies, drawn toward the mascot while it chases one
    for (let i = 0; i < Math.round(4 * frac); i++) {
      let x = wrap(i * w * 0.27 + t * (18 + i * 5), w + 60) - 30;
      const y = h - 46 - i * 9 + Math.sin(t * 2.3 + i * 2) * 18;
      x += (this.chase.x - x) * 0.7 * this.chase.strength;
      const wing = 2 + Math.abs(Math.sin(t * 13 + i)) * 4;
      const color = ['#FDE047', '#F472B6', '#38BDF8', '#FB923C'][i % 4];
      for (const s of [-1, 1]) leafShape(ctx, x + s * wing * 0.8, y, wing, s * -0.5, color);
    }

    // moss and tiny blossoms on ledges
    if (env?.ledgeDecorations) {
      env.ledges.slice(0, 6).forEach((ledge, i) => {
        ctx.fillStyle = 'rgba(52,168,83,0.55)';
        ctx.fillRect(ledge.x1, ledge.y - 2, ledge.x2 - ledge.x1, 3);
        for (let x = ledge.x1 + 16, n = 0; x < ledge.x2 - 16; x += 38, n++) {
          leafShape(ctx, x, ledge.y - 4, 4, -0.7 - (n % 2) * 1.6, 'rgba(120,210,100,0.7)');
          if ((n + i) % 3 === 0) glow(ctx, this.blobs['244,114,182'], x + 10, ledge.y - 3, 5, 0.9);
        }
      });
    }
  }
}