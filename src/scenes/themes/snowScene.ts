/**
 * SnowScene, "Winter Evening"
 *
 * Back canvas (behind UI): pale sun haze, optional aurora (ultra), distant hills, a snowy
 * pine forest with a cosy cabin (glowing windows + chimney smoke), big decorated pines,
 * twinkling string lights, three layers of falling snow (crystals up front).
 * Front canvas (above UI): two layers of accumulating snow ground, sparkles, footprints,
 * the snowman the mascot builds, ledge snow caps with icicles and drips, big ultra flakes.
 *
 * Same mascot protocol as before (build_snowman, throw_snowball, snow_angel, chat_snowman).
 * Fade-safe: never assigns an absolute ctx.globalAlpha, never calls setTransform.
 */
import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { clamp, easeOutBack, mulberry32, tierParticleScale } from './baseScene';

type Ctx = CanvasRenderingContext2D;
type Tier = SceneEnv['tier'];

const TAU = Math.PI * 2;
const MARGIN = 30;

const CFG = {
  maxFlakes: 150,
  maxFrontFlakes: 16,
  maxBursts: 48,
  maxFootprints: 24,
  accumulationSec: 120,
  maxSnowHeight: 28,
  snowmanDelaySec: 4.5,
  choreoCooldownMin: 45,
  choreoCooldownMax: 95,
};

const BULB_RGB = ['245,158,11', '239,68,68', '56,189,248', '34,197,94'];
const BULB_HEX = ['#F59E0B', '#EF4444', '#38BDF8', '#22C55E'];

/* ---------------- helpers ---------------- */

function tierFrac(tier: Tier): number {
  switch (tier) {
    case 'low':
      return 0.4;
    case 'medium':
      return 0.65;
    default:
      return 1;
  }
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

/** Six-armed ice crystal, used for the big near flakes. */
function makeCrystal(size = 40): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d') as Ctx;
  const m = size / 2;
  g.translate(m, m);
  g.strokeStyle = 'rgba(59,130,246,0.95)';
  g.lineCap = 'round';
  g.lineWidth = 1.7;
  for (let i = 0; i < 6; i++) {
    g.save();
    g.rotate((i * TAU) / 6);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -m * 0.9);
    g.moveTo(0, -m * 0.5);
    g.lineTo(-m * 0.22, -m * 0.72);
    g.moveTo(0, -m * 0.5);
    g.lineTo(m * 0.22, -m * 0.72);
    g.stroke();
    g.restore();
  }
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.beginPath();
  g.arc(0, 0, 2.2, 0, TAU);
  g.fill();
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
  g.lineWidth = 1.4;
  g.stroke();
}

interface Bulb {
  lx: number;
  ly: number;
  layer: 1 | 2;
  color: number;
  ph: number;
  rank: number;
}

/** Snowy pine: stacked scalloped tiers, each with a snow cap. Returns nothing; may push bulbs. */
function drawPine(
  g: Ctx,
  rand: () => number,
  cx: number,
  baseY: number,
  ph: number,
  body: string,
  snow: string,
  bulbs?: { list: Bulb[]; layer: 1 | 2; count: number },
): void {
  const trunkH = ph * 0.12;
  g.fillStyle = 'rgba(92,74,66,0.6)';
  g.fillRect(cx - ph * 0.03, baseY - trunkH, ph * 0.06, trunkH);
  const F = ph - trunkH;
  const tiers = Math.max(3, Math.round(ph / 34));
  for (let i = 0; i < tiers; i++) {
    const f = i / tiers;
    const yb = baseY - trunkH - f * F * 0.72 + F * 0.06;
    const th = F * 0.36;
    const apex = yb - th;
    const hw = ph * 0.26 * (1 - f * 0.7) * (0.92 + rand() * 0.16);
    g.fillStyle = body;
    g.beginPath();
    g.moveTo(cx, apex);
    g.lineTo(cx + hw, yb);
    g.quadraticCurveTo(cx, yb + hw * 0.14, cx - hw, yb);
    g.closePath();
    g.fill();
    g.fillStyle = snow;
    g.beginPath();
    g.moveTo(cx, apex);
    g.lineTo(cx + hw * 0.62, apex + th * 0.62);
    g.quadraticCurveTo(cx, apex + th * 0.46, cx - hw * 0.62, apex + th * 0.62);
    g.closePath();
    g.fill();
  }
  if (bulbs) {
    for (let i = 0; i < bulbs.count; i++) {
      const u = 0.2 + rand() * 0.75;
      bulbs.list.push({
        lx: cx + (rand() - 0.5) * 2 * ph * 0.2 * u,
        ly: baseY - ph + ph * 0.12 + u * ph * 0.72,
        layer: bulbs.layer,
        color: Math.floor(rand() * 4),
        ph: rand() * TAU,
        rank: rand(),
      });
    }
  }
}

interface Flake {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  layer: 0 | 1 | 2;
  phase: number;
  alpha: number;
}

interface BurstDot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  r: number;
}

interface Footprint {
  active: boolean;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  side: number;
}

interface CabinWindow {
  lx: number;
  ly: number;
  w: number;
  h: number;
  ph: number;
}

type SnowmanStep = 'waiting' | 'walking_spot' | 'roll_base' | 'roll_mid' | 'add_head' | 'decorate' | 'cheer' | 'built';

/* ---------------- scene ---------------- */

export class SnowScene implements Scene {
  readonly id = 'light' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private dpr = 1;
  private intensity = 1;
  private time = 0;
  private lastEnv: SceneEnv | null = null;
  private px = 0;
  private gust = 0;

  private readonly windOut = { fx: 0, fy: 0 };

  private flakes!: ParticlePool<Flake>;
  private frontFlakes!: ParticlePool<Flake>;
  private bursts!: ParticlePool<BurstDot>;
  private footprints!: ParticlePool<Footprint>;

  // art
  private far: Layer | null = null;
  private mid: Layer | null = null;
  private near: Layer | null = null;
  private crystal!: HTMLCanvasElement;
  private dotFar!: HTMLCanvasElement;
  private dotMid!: HTMLCanvasElement;
  private blobSmoke!: HTMLCanvasElement;
  private blobWarm!: HTMLCanvasElement;
  private blobBulbs: HTMLCanvasElement[] = [];

  private layerH = 360;
  private k = 1;
  private bulbs: Bulb[] = [];
  private cabinWindows: CabinWindow[] = [];
  private chimney = { lx: 0, ly: 0 };

  // ground + snowman
  private snowAccum = 0.12;
  private snowmanState: SnowmanStep = 'waiting';
  private snowmanX = 140;
  private snowmanTimer = 0;
  private snowmanStepTimer = 0;
  private snowmanPop = 0;
  private snowmanBlink = 0;
  private snowmanWave = 0;
  private activeReqId: string | null = null;
  private reqExpireAt = 0;
  private rollingBallX = 0;
  private rollingBallR = 4;
  private mascotTrackX = 0;
  private lastFootprintX = -999;
  private footSide = 1;
  private nextChoreoAt = 55;
  private snowballActive = false;
  private snowballX = 0;
  private snowballY = 0;
  private snowballVx = 0;
  private snowballVy = 0;

  /* ---------- lifecycle ---------- */

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;
    this.dpr = ctx.dpr;
    this.snowmanX = clamp(this.w * 0.14, 100, 220);

    const flake = (r: number, layer: 0 | 1 | 2, alpha: number): Flake => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r,
      layer,
      phase: 0,
      alpha,
    });
    this.flakes = new ParticlePool<Flake>(CFG.maxFlakes, () => flake(2, 0, 0.6));
    this.frontFlakes = new ParticlePool<Flake>(CFG.maxFrontFlakes, () => flake(4, 2, 0.75));
    this.bursts = new ParticlePool<BurstDot>(CFG.maxBursts, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      r: 2,
    }));
    this.footprints = new ParticlePool<Footprint>(CFG.maxFootprints, () => ({
      active: false,
      x: 0,
      y: 0,
      life: 0,
      maxLife: 8,
      side: 1,
    }));

    this.crystal = makeCrystal();
    this.dotFar = makeBlob('96,165,250');
    this.dotMid = makeBlob('59,130,246');
    this.blobSmoke = makeBlob('148,163,184');
    this.blobWarm = makeBlob('251,191,36');
    this.blobBulbs = BULB_RGB.map((c) => makeBlob(c, 32));

    for (let i = 0; i < 50; i++) {
      const f = this.flakes.acquire();
      if (!f) break;
      this.initFlake(f, (i % 3) as 0 | 1 | 2, false);
    }
    this.rebuild();
  }

  resize(w: number, h: number, dpr?: number): void {
    const nd = dpr ?? this.dpr;
    if (w === this.w && h === this.h && nd === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = nd;
    this.snowmanX = clamp(w * 0.14, 100, 220);
    this.rebuild();
  }

  setIntensity(n: number): void {
    this.intensity = n;
  }

  getParticleCount(): number {
    return this.flakes.activeCount + this.frontFlakes.activeCount + this.bursts.activeCount + this.footprints.activeCount;
  }

  destroy(): void {
    this.activeReqId = null;
    this.flakes.clear();
    this.frontFlakes.clear();
    this.bursts.clear();
    this.footprints.clear();
    this.freeLayers();
    this.bulbs = [];
    this.lastEnv = null;
  }

  private freeLayers(): void {
    for (const l of [this.far, this.mid, this.near]) {
      if (l) {
        l.canvas.width = 0;
        l.canvas.height = 0;
      }
    }
    this.far = this.mid = this.near = null;
  }

  /* ---------- pre-rendering ---------- */

  private rebuild(): void {
    this.freeLayers();
    const w = this.w;
    const h = this.h;
    const layerH = Math.round(h * 0.5);
    const totalW = w + MARGIN * 2;
    const ld = Math.min(this.dpr, 1.25);
    const k = clamp(h / 720, 0.7, 1.35);
    this.layerH = layerH;
    this.k = k;
    this.bulbs = [];
    this.cabinWindows = [];

    // far hills
    {
      const L = makeLayer(totalW, layerH, ld);
      const fn = makeRidge(12, totalW, layerH * 0.5, layerH * 0.12, 4);
      fillRidge(L.ctx, fn, totalW, layerH, 'rgba(165,195,232,0.55)', 'rgba(214,230,250,0.25)', 'rgba(255,255,255,0.75)');
      this.far = L;
    }

    // mid: forest on a hill, cabin on the right
    {
      const L = makeLayer(totalW, layerH, ld);
      const g = L.ctx;
      const fn = makeRidge(29, totalW, layerH * 0.7, layerH * 0.06, 3);
      const rand = mulberry32(404);
      const cw = clamp(Math.min(w * 0.13, h * 0.2), 90, 170);
      const s = cw / 160;
      const cx = MARGIN + w * 0.8;

      for (let x = 6; x < totalW; x += 18 + rand() * 12) {
        if (Math.abs(x - cx) < cw * 0.85) continue;
        const ph = (30 + rand() * 46) * k;
        drawPine(g, rand, x, fn(x) + 4, ph, 'rgba(96,128,160,0.52)', 'rgba(244,249,255,0.88)');
      }

      // cabin, drawn in a 160 x 120 design space
      const x0 = cx - cw / 2;
      const y0 = fn(cx) + 8 * s - 120 * s;
      g.save();
      g.translate(x0, y0);
      g.scale(s, s);
      g.fillStyle = 'rgba(121,85,72,0.8)';
      g.fillRect(10, 60, 120, 62);
      g.strokeStyle = 'rgba(80,55,45,0.35)';
      g.lineWidth = 1;
      for (let y = 67; y < 120; y += 9) {
        g.beginPath();
        g.moveTo(10, y);
        g.lineTo(130, y);
        g.stroke();
      }
      g.fillStyle = 'rgba(130,80,70,0.9)';
      g.fillRect(100, 24, 14, 34);
      g.fillStyle = 'rgba(244,249,255,0.95)';
      g.fillRect(98, 20, 18, 6);
      g.fillStyle = 'rgba(71,85,105,0.9)';
      g.beginPath();
      g.moveTo(-4, 64);
      g.lineTo(70, 14);
      g.lineTo(144, 64);
      g.closePath();
      g.fill();
      g.fillStyle = 'rgba(244,249,255,0.96)';
      g.beginPath();
      g.moveTo(-4, 64);
      g.lineTo(70, 12);
      g.lineTo(144, 64);
      g.lineTo(136, 66);
      g.quadraticCurveTo(70, 28, 4, 66);
      g.closePath();
      g.fill();
      g.fillStyle = 'rgba(71,48,40,0.92)';
      g.fillRect(60, 88, 20, 34);
      for (const wx of [26, 98]) {
        g.fillStyle = 'rgba(51,65,85,0.9)';
        g.fillRect(wx, 78, 24, 20);
        this.cabinWindows.push({ lx: x0 + wx * s, ly: y0 + 78 * s, w: 24 * s, h: 20 * s, ph: wx });
      }
      g.restore();
      this.chimney = { lx: x0 + 107 * s, ly: y0 + 20 * s };

      // eave lights
      for (let i = 0; i < 7; i++) {
        const u = i / 6;
        for (const side of [-1, 1]) {
          const ex = 70 + side * 74 * (1 - u) * 1;
          const ey = 14 + 50 * (1 - u) + 5;
          this.bulbs.push({ lx: x0 + ex * s, ly: y0 + ey * s, layer: 1, color: (i + (side > 0 ? 2 : 0)) % 4, ph: i * 1.3, rank: (i % 5) / 5 });
        }
      }

      fillRidge(g, fn, totalW, layerH, 'rgba(236,245,255,0.94)', 'rgba(210,227,247,0.92)', 'rgba(255,255,255,0.95)');
      this.mid = L;
    }

    // near: big decorated pines at both edges
    {
      const L = makeLayer(totalW, layerH, ld);
      const g = L.ctx;
      const rand = mulberry32(808);
      const baseY = layerH - 6;
      const pines: [number, number][] = [
        [0.04, 175],
        [0.1, 120],
        [0.955, 195],
        [0.912, 130],
      ];
      for (const [fx, ph] of pines) {
        drawPine(g, rand, MARGIN + w * fx, baseY, ph * k, 'rgba(45,72,92,0.62)', 'rgba(240,247,255,0.92)', {
          list: this.bulbs,
          layer: 2,
          count: ph > 150 ? 7 : 4,
        });
      }
      this.near = L;
    }
  }

  /* ---------- mascot ---------- */

  onMascot(evt: MascotEvent): void {
    if (evt.type === 'scene_action_progress' && evt.requestId === this.activeReqId) {
      this.mascotTrackX = evt.x;
      if (Math.abs(evt.x - this.lastFootprintX) > 14) {
        this.lastFootprintX = evt.x;
        const fp = this.footprints.acquire();
        if (fp) {
          this.footSide = -this.footSide;
          fp.x = evt.x + 24;
          fp.y = this.h - 4;
          fp.life = 0;
          fp.maxLife = 7;
          fp.side = this.footSide;
        }
      }
      if (evt.action === 'build_snowman') {
        this.rollingBallX = evt.x + 28;
        this.rollingBallR = 5 + evt.progress * 11;
      }
    } else if (evt.type === 'scene_action_done' && evt.requestId === this.activeReqId) {
      this.activeReqId = null;
      if (!evt.completed && this.snowmanState !== 'built') {
        this.snowmanState = 'waiting';
        this.snowmanTimer = 0;
        this.snowmanStepTimer = 0;
      } else if (evt.completed && evt.action === 'throw_snowball') {
        this.launchSnowball();
      }
    }
  }

  private launchSnowball(): void {
    const env = this.lastEnv;
    if (!env) return;
    this.snowballActive = true;
    this.snowballX = this.mascotTrackX + 24;
    this.snowballY = this.h - 34;
    const tx = env.cursorActive ? env.cursorX : this.w * 0.5;
    const ty = env.cursorActive ? env.cursorY : this.h * 0.45;
    const dx = tx - this.snowballX;
    const dy = ty - this.snowballY;
    const dist = Math.max(40, Math.hypot(dx, dy));
    this.snowballVx = (dx / dist) * 460;
    this.snowballVy = (dy / dist) * 460 - 90;
  }

  private spawnBurst(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const b = this.bursts.acquire();
      if (!b) break;
      const ang = Math.random() * TAU;
      const spd = 40 + Math.random() * 140;
      b.x = x;
      b.y = y;
      b.vx = Math.cos(ang) * spd;
      b.vy = Math.sin(ang) * spd - 40;
      b.life = 0;
      b.maxLife = 0.5 + Math.random() * 0.4;
      b.r = 1.6 + Math.random() * 2.2;
    }
  }

  /* ---------- update ---------- */

  private initFlake(f: Flake, layer: 0 | 1 | 2, fromTop: boolean): void {
    f.x = Math.random() * this.w;
    f.y = fromTop ? -10 - Math.random() * 40 : Math.random() * this.h;
    f.layer = layer;
    f.r = layer === 0 ? 1.4 + Math.random() * 1.1 : layer === 1 ? 2.2 + Math.random() * 1.4 : 3.2 + Math.random() * 1.8;
    f.vy = (layer === 0 ? 22 : layer === 1 ? 38 : 54) + Math.random() * 14;
    f.vx = (Math.random() - 0.5) * 12;
    f.phase = Math.random() * TAU;
    f.alpha = layer === 0 ? 0.4 : layer === 1 ? 0.6 : 0.85;
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;
    const scale = tierParticleScale(env.tier) * this.intensity * (1 + env.activityEnergy * 0.35);
    const w = this.w;
    const h = this.h;

    this.snowAccum = Math.min(1, this.snowAccum + dt / CFG.accumulationSec);
    const tx = env.cursorActive ? clamp(env.cursorX / w - 0.5, -0.5, 0.5) : 0;
    this.px += (tx - this.px) * Math.min(1, dt * 2.2);
    // occasional gentle gust that pushes every flake sideways for a few seconds
    this.gust = Math.max(0, Math.sin(env.time * 0.13)) * Math.max(0, Math.sin(env.time * 0.37 + 1)) * 38;

    // flake count
    const target = Math.min(CFG.maxFlakes, Math.round(78 * scale));
    let have = this.flakes.activeCount;
    while (have < target) {
      const f = this.flakes.acquire();
      if (!f) break;
      this.initFlake(f, (have % 3) as 0 | 1 | 2, true);
      have++;
    }
    if (have > target) {
      this.flakes.forEachActive((f) => {
        if (have > target) {
          this.flakes.release(f);
          have--;
        }
      });
    }

    this.flakes.forEachActive((f) => {
      env.wind.sample(f.x, f.y, this.windOut, 'repel', 110, 85);
      const lm = f.layer === 0 ? 0.45 : f.layer === 1 ? 0.75 : 1.05;
      const sway = Math.sin(env.time * 1.4 + f.phase) * 14 * lm;
      f.x += (f.vx + sway + this.windOut.fx * lm * 0.65 + this.gust * lm) * dt;
      f.y += (f.vy * (1 + env.activityEnergy * 0.28) + this.windOut.fy * 0.4) * dt;
      if (f.y > h + 8) {
        f.y = -8;
        f.x = Math.random() * w;
      }
      if (f.x < -12) f.x = w + 10;
      if (f.x > w + 12) f.x = -10;
    });

    // big foreground flakes (ultra)
    const targetFront = env.tier === 'ultra' ? Math.round(10 * this.intensity) : 0;
    while (this.frontFlakes.activeCount < targetFront) {
      const ff = this.frontFlakes.acquire();
      if (!ff) break;
      ff.x = Math.random() * w;
      ff.y = h * 0.86 + Math.random() * h * 0.14;
      ff.r = 4.2 + Math.random() * 2.4;
      ff.vy = 18 + Math.random() * 12;
      ff.vx = (Math.random() - 0.5) * 10;
      ff.phase = Math.random() * TAU;
      ff.alpha = 0.6;
    }
    this.frontFlakes.forEachActive((ff) => {
      if (targetFront === 0) {
        this.frontFlakes.release(ff);
        return;
      }
      ff.x += (ff.vx + Math.sin(env.time + ff.phase) * 10 + env.wind.globalX * 0.3) * dt;
      ff.y += ff.vy * dt;
      if (ff.y > h + 10) {
        ff.y = h * 0.86;
        ff.x = Math.random() * w;
      }
    });

    this.bursts.forEachActive((b) => {
      b.life += dt;
      if (b.life >= b.maxLife) {
        this.bursts.release(b);
        return;
      }
      b.vy += 260 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    });
    this.footprints.forEachActive((fp) => {
      fp.life += dt;
      if (fp.life >= fp.maxLife) this.footprints.release(fp);
    });

    if (this.snowballActive) {
      this.snowballVy += 320 * dt;
      this.snowballX += this.snowballVx * dt;
      this.snowballY += this.snowballVy * dt;
      const dc = env.cursorActive ? Math.hypot(this.snowballX - env.cursorX, this.snowballY - env.cursorY) : 999;
      if (dc < 24 || this.snowballY > h || this.snowballX < 0 || this.snowballX > w) {
        this.snowballActive = false;
        this.spawnBurst(this.snowballX, Math.min(h - 10, this.snowballY), 18);
      }
    }

    // safety net: never let a lost "done" event block future choreography
    if (this.activeReqId && env.time > this.reqExpireAt) this.activeReqId = null;
    this.updateSnowman(dt, env);
  }

  private updateSnowman(dt: number, env: SceneEnv): void {
    if (!env.mascotJoinsIn) return;

    if (this.snowmanState === 'waiting') {
      this.snowmanTimer += dt;
      if (this.snowmanTimer >= CFG.snowmanDelaySec) {
        this.snowmanState = 'walking_spot';
        this.snowmanStepTimer = 0;
        const reqId = `snow-build-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        this.reqExpireAt = env.time + 22 + 6;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'light',
          action: 'build_snowman',
          targetX: this.snowmanX + 34,
          targetY: this.h,
          durationMs: 22000,
          say: 'Let’s build a snowman!',
        });
      }
      return;
    }

    if (this.snowmanState === 'built') {
      this.snowmanBlink = Math.max(0, this.snowmanBlink - dt);
      if (Math.random() < dt * 0.25) this.snowmanBlink = 0.16;
      const near = env.cursorActive && Math.hypot(env.cursorX - this.snowmanX, env.cursorY - (this.h - 46)) < 95;
      this.snowmanWave = near ? Math.min(1, this.snowmanWave + dt * 4) : Math.max(0, this.snowmanWave - dt * 2.5);

      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0 && !this.activeReqId) {
        this.nextChoreoAt = CFG.choreoCooldownMin + Math.random() * (CFG.choreoCooldownMax - CFG.choreoCooldownMin);
        const roll = Math.random();
        const action = roll < 0.4 ? 'throw_snowball' : roll < 0.75 ? 'snow_angel' : 'chat_snowman';
        const reqId = `snow-${action}-${Math.round(env.time * 1000)}`;
        const durationMs = action === 'throw_snowball' ? 1400 : 3400;
        this.activeReqId = reqId;
        this.reqExpireAt = env.time + durationMs / 1000 + 6;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'light',
          action,
          targetX: action === 'chat_snowman' ? this.snowmanX + 44 : Math.max(80, this.w * 0.55),
          targetY: this.h,
          durationMs,
          say: action === 'chat_snowman' ? 'Looking frosty!' : undefined,
        });
      }
      return;
    }

    this.snowmanStepTimer += dt;
    this.snowmanPop = Math.min(1, this.snowmanPop + dt * 3.2);
    type Build = Exclude<SnowmanStep, 'waiting' | 'built'>;
    const dur: Record<Build, number> = { walking_spot: 3.5, roll_base: 4.5, roll_mid: 4.5, add_head: 3.5, decorate: 4, cheer: 2.5 };
    const next: Record<Build, SnowmanStep> = {
      walking_spot: 'roll_base',
      roll_base: 'roll_mid',
      roll_mid: 'add_head',
      add_head: 'decorate',
      decorate: 'cheer',
      cheer: 'built',
    };
    const cur = this.snowmanState as Build;
    if (this.snowmanStepTimer >= dur[cur]) {
      this.snowmanState = next[cur];
      this.snowmanStepTimer = 0;
      this.snowmanPop = 0;
    }
  }

  /* ---------- drawing: back ---------- */

  drawBack(): void {
    const ctx = this.backCtx;
    if (!ctx || !this.far || !this.mid || !this.near) return;
    const w = this.w;
    const h = this.h;
    const t = this.time;
    const env = this.lastEnv;
    const tier: Tier = env?.tier ?? 'high';
    const tf = tierFrac(tier);
    const still = env ? env.reducedMotion || env.tier === 'low' : false;
    const mood = clamp(this.intensity, 0.5, 1.35);
    const sx = -this.px * 2;
    const layerY = h - this.layerH;
    const k = this.k;

    // sky wash
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, 'rgba(147,197,253,0.16)');
    sky.addColorStop(0.55, 'rgba(219,234,254,0.06)');
    sky.addColorStop(1, 'rgba(147,197,253,0.18)');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // pale winter sun haze
    {
      const sxp = w * 0.84 + sx * 8;
      const syp = h * 0.14;
      const halo = ctx.createRadialGradient(sxp, syp, 6, sxp, syp, 170);
      halo.addColorStop(0, `rgba(255,236,179,${(0.5 * mood).toFixed(2)})`);
      halo.addColorStop(0.35, `rgba(255,244,214,${(0.2 * mood).toFixed(2)})`);
      halo.addColorStop(1, 'rgba(255,244,214,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(sxp, syp, 170, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,250,235,0.9)';
      ctx.beginPath();
      ctx.arc(sxp, syp, 18, 0, TAU);
      ctx.fill();
    }

    // aurora ribbons (ultra)
    if (tier === 'ultra') {
      const ribbons: [string, string, number][] = [
        ['rgba(56,189,248,0.14)', 'rgba(52,211,153,0.10)', 0],
        ['rgba(167,139,250,0.10)', 'rgba(56,189,248,0.08)', 1.7],
      ];
      for (const [c0, c1, off] of ribbons) {
        const g = ctx.createLinearGradient(0, 0, w, h * 0.38);
        g.addColorStop(0, c0);
        g.addColorStop(1, c1);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        for (let x = 0; x <= w; x += 48) {
          const y = h * (0.1 + off * 0.03) + Math.sin(x * 0.008 + t * 0.4 + off) * 18 + Math.cos(x * 0.015 - t * 0.25) * 10;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(w, 0);
        ctx.closePath();
        ctx.fill();
      }
    }

    // landscape layers
    ctx.drawImage(this.far.canvas, -MARGIN + sx * 6, layerY, this.far.w, this.far.h);
    const midX = -MARGIN + sx * 12;
    ctx.drawImage(this.mid.canvas, midX, layerY, this.mid.w, this.mid.h);

    // cabin windows glow
    for (const wn of this.cabinWindows) {
      const a = still ? 0.85 : clamp(0.75 + 0.15 * Math.sin(t * 3.1 + wn.ph) + 0.1 * Math.sin(t * 11 + wn.ph * 3), 0.4, 1);
      const x = midX + wn.lx;
      const y = layerY + wn.ly;
      drawSprite(ctx, this.blobWarm, x - wn.w, y - wn.h * 0.8, wn.w * 3, wn.h * 2.6, 0.45 * a * mood);
      ctx.fillStyle = `rgba(253,224,130,${(0.7 + 0.28 * a).toFixed(2)})`;
      ctx.fillRect(x, y, wn.w, wn.h);
      ctx.fillStyle = 'rgba(120,85,60,0.8)';
      ctx.fillRect(x + wn.w / 2 - 0.8, y, 1.6, wn.h);
      ctx.fillRect(x, y + wn.h / 2 - 0.8, wn.w, 1.6);
    }

    // chimney smoke: seven puffs, each rising through a 0..1 life
    if (tier !== 'low') {
      const windPush = env ? clamp(env.wind.globalX * 0.5, -30, 30) : 0;
      for (let i = 0; i < 7; i++) {
        const a = (t * 0.12 + i / 7) % 1;
        const size = (10 + a * 34) * k;
        const x = midX + this.chimney.lx + a * a * 26 * k + Math.sin(a * 6 + i) * 5 + windPush * a;
        const y = layerY + this.chimney.ly - a * 90 * k;
        const fade = Math.sin(Math.min(1, a * 6) * Math.PI * 0.5) * (1 - a);
        drawSprite(ctx, this.blobSmoke, x - size, y - size, size * 2, size * 2, 0.42 * fade * mood);
      }
    }

    // big pines
    ctx.drawImage(this.near.canvas, -MARGIN + sx * 22, layerY, this.near.w, this.near.h);

    // string lights
    for (const b of this.bulbs) {
      if (b.rank > tf) continue;
      const tw = still ? 0.7 : 0.4 + 0.6 * Math.abs(Math.sin(t * 2.2 + b.ph));
      const x = -MARGIN + (b.layer === 1 ? sx * 12 : sx * 22) + b.lx;
      const y = layerY + b.ly;
      drawSprite(ctx, this.blobBulbs[b.color], x - 9, y - 9, 18, 18, 0.7 * tw);
      ctx.fillStyle = BULB_HEX[b.color];
      const prev = ctx.globalAlpha;
      ctx.globalAlpha = prev * (0.55 + 0.4 * tw);
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = prev;
    }

    // falling snow: soft dots far away, ice crystals up close
    this.flakes.forEachActive((f) => {
      if (f.layer === 2) {
        const size = f.r * 5;
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.phase + t * 0.5 * (f.phase > Math.PI ? 1 : -1));
        drawSprite(ctx, this.crystal, -size / 2, -size / 2, size, size, f.alpha);
        ctx.restore();
      } else {
        const size = f.r * 3.4;
        drawSprite(ctx, f.layer === 0 ? this.dotFar : this.dotMid, f.x - size / 2, f.y - size / 2, size, size, f.alpha);
      }
    });

    // snowball + impact
    if (this.snowballActive) {
      ctx.fillStyle = '#E0F2FE';
      ctx.strokeStyle = 'rgba(59,130,246,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.snowballX, this.snowballY, 5, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    this.bursts.forEachActive((b) => {
      const a = 1 - b.life / b.maxLife;
      ctx.fillStyle = `rgba(147,197,253,${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fill();
    });
  }

  /* ---------- drawing: front ---------- */

  drawFront(): void {
    const ctx = this.frontCtx;
    if (!ctx) return;
    const w = this.w;
    const h = this.h;
    const t = this.time;
    const env = this.lastEnv;
    const tier: Tier = env?.tier ?? 'high';
    const hillH = 8 + this.snowAccum * CFG.maxSnowHeight;

    // back snow bank (lighter), then front bank with a blue rim
    const bank = (amp: number, ph: number, fill: CanvasGradient | string, stroke: string | null) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w + 24; x += 24) {
        const y = h - amp + Math.sin(x * 0.012 + ph) * 5 + Math.cos(x * 0.025 + ph * 2) * 3;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };
    bank(hillH * 1.3, 2.4, 'rgba(236,245,255,0.9)', null);
    const grad = ctx.createLinearGradient(0, h - hillH - 6, 0, h);
    grad.addColorStop(0, 'rgba(244,250,255,0.96)');
    grad.addColorStop(1, 'rgba(205,224,247,0.96)');
    bank(hillH, 0, grad, 'rgba(59,130,246,0.38)');

    // glints
    if (tier !== 'low') {
      for (let i = 0; i < 12; i++) {
        const gx = ((i * 137 + 41) % Math.max(100, w - 20)) + 10;
        const gy = h - hillH * 0.55 + Math.sin(i * 2.1) * 4;
        const gl = Math.max(0, Math.sin(t * 3.1 + i * 1.9));
        if (gl > 0.6) {
          const a = (gl * 0.9).toFixed(2);
          ctx.strokeStyle = `rgba(255,255,255,${a})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(gx - 3, gy);
          ctx.lineTo(gx + 3, gy);
          ctx.moveTo(gx, gy - 3);
          ctx.lineTo(gx, gy + 3);
          ctx.stroke();
        }
      }
    }

    // footprints, alternating left and right foot
    this.footprints.forEachActive((fp) => {
      const a = 0.4 * (1 - fp.life / fp.maxLife);
      ctx.fillStyle = `rgba(120,140,170,${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(fp.x, fp.y - 2 + fp.side * 1.5, 4, 2, 0, 0, TAU);
      ctx.fill();
    });

    this.drawSnowman(ctx, t);

    // ledges: snow cap, icicles, and the odd drip
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      const n = Math.min(env.ledges.length, 8);
      for (let li = 0; li < n; li++) {
        const ledge = env.ledges[li];
        const lw = ledge.x2 - ledge.x1;
        ctx.fillStyle = 'rgba(236,245,255,0.95)';
        ctx.strokeStyle = 'rgba(59,130,246,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(ledge.x1, ledge.y - 3, lw, 4.5, 2);
        ctx.fill();
        ctx.stroke();
        // lumpy drift on top
        ctx.fillStyle = 'rgba(248,252,255,0.95)';
        for (let lx = ledge.x1 + 18; lx < ledge.x2 - 18; lx += 64) {
          ctx.beginPath();
          ctx.ellipse(lx, ledge.y - 3, 9, 3, 0, Math.PI, 0);
          ctx.fill();
        }
        let idx = 0;
        let dripX = 0;
        let dripY = 0;
        for (let ix = ledge.x1 + 14; ix < ledge.x2 - 14; ix += 42) {
          const ih = 4 + ((ix * 7) % 5);
          ctx.fillStyle = 'rgba(147,197,253,0.78)';
          ctx.beginPath();
          ctx.moveTo(ix - 2, ledge.y + 1);
          ctx.lineTo(ix + 2, ledge.y + 1);
          ctx.lineTo(ix, ledge.y + 1 + ih);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.8)';
          ctx.fillRect(ix - 1, ledge.y + 2, 0.8, ih * 0.5);
          if (idx === 1) {
            dripX = ix;
            dripY = ledge.y + 1 + ih;
          }
          idx++;
        }
        if (dripX > 0 && tier !== 'low' && li < 4) {
          const cycle = 7 + li * 1.3;
          const p = (t % cycle) / cycle;
          if (p < 0.1) {
            const q = p / 0.1;
            ctx.fillStyle = `rgba(96,165,250,${(0.8 * (1 - q)).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(dripX, dripY + q * q * 50, 1.6, 0, TAU);
            ctx.fill();
          }
        }
      }
    }

    // ultra foreground flakes
    this.frontFlakes.forEachActive((ff) => {
      const size = ff.r * 3.6;
      drawSprite(ctx, this.dotFar, ff.x - size / 2, ff.y - size / 2, size, size, ff.alpha);
    });
  }

  private drawSnowman(ctx: Ctx, t: number): void {
    const st = this.snowmanState;
    if (st === 'waiting' || st === 'walking_spot') return;
    const sx = this.snowmanX;
    const baseY = this.h - 14;
    const pop = easeOutBack(clamp(this.snowmanPop, 0, 1));

    if ((st === 'roll_base' || st === 'roll_mid') && this.rollingBallX > 0) {
      this.ball(ctx, this.rollingBallX, this.h - this.rollingBallR - 4, this.rollingBallR, 1);
    }

    // soft shadow
    if (st !== 'roll_base') {
      ctx.fillStyle = 'rgba(100,125,160,0.22)';
      ctx.beginPath();
      ctx.ellipse(sx + 4, baseY + 2, 20, 4, 0, 0, TAU);
      ctx.fill();
    }
    if (st !== 'roll_base') this.ball(ctx, sx, baseY - 12, 16, st === 'roll_mid' ? pop : 1);
    if (st === 'add_head' || st === 'decorate' || st === 'cheer' || st === 'built') {
      this.ball(ctx, sx, baseY - 34, 12, st === 'add_head' ? pop : 1);
    }
    if (st === 'decorate' || st === 'cheer' || st === 'built') {
      this.ball(ctx, sx, baseY - 52, 9, st === 'decorate' ? pop : 1);
    }

    if (st === 'cheer' || st === 'built') {
      const s = st === 'cheer' ? pop : 1;
      ctx.save();
      ctx.translate(sx, baseY);
      ctx.scale(s, s);

      // arms (the right one waves when the cursor comes close)
      ctx.strokeStyle = '#78350F';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-11, -35);
      ctx.lineTo(-22, -42);
      ctx.moveTo(-18, -40);
      ctx.lineTo(-21, -46);
      ctx.moveTo(11, -35);
      const wy = -42 - this.snowmanWave * Math.sin(t * 10) * 6;
      ctx.lineTo(22, wy);
      ctx.moveTo(19, wy + 1.5);
      ctx.lineTo(23, wy - 4);
      ctx.stroke();

      // scarf with a tail that sways
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(-9, -44, 18, 4);
      ctx.save();
      ctx.translate(4, -41);
      ctx.rotate(Math.sin(t * 2) * 0.12);
      ctx.fillRect(-1, 0, 4, 9);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(-1, 7, 4, 1.4);
      ctx.restore();

      // buttons, eyes, smile
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(-1.5, -36, 3, 3);
      ctx.fillRect(-1.5, -29, 3, 3);
      if (this.snowmanBlink <= 0) {
        ctx.fillRect(-4, -55, 2, 2);
        ctx.fillRect(2, -55, 2, 2);
      } else {
        ctx.fillRect(-4, -54, 2, 1);
        ctx.fillRect(2, -54, 2, 1);
      }
      for (let i = -2; i <= 2; i++) ctx.fillRect(i * 2.1 - 0.4, -48.4 + i * i * 0.3, 0.9, 0.9);

      // carrot nose
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.moveTo(0, -53);
      ctx.lineTo(7, -51.5);
      ctx.lineTo(0, -50);
      ctx.closePath();
      ctx.fill();

      // top hat with band and snow on top
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(-11, -61, 22, 3);
      ctx.fillRect(-7, -71, 14, 10);
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(-7, -63, 14, 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(-6, -72, 12, 2);
      ctx.restore();
    }
  }

  /** A snowball with a pale-blue shaded underside. */
  private ball(ctx: Ctx, x: number, y: number, r: number, scale: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = 'rgb(203,220,240)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath();
    ctx.arc(-r * 0.14, -r * 0.14, r * 0.88, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148,163,184,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
}