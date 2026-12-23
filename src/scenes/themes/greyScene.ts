/**
 * GreyScene, "Quiet Rain"
 *
 * Back canvas: layered rain clouds, misty slate hills with a tree line, a street lamp whose
 * light cone makes the rain glow warm, three depths of slanted rain, wet-ground reflection.
 * Front canvas: thin wet ground, ripples, splashes, ledge puddles and drips (all faint).
 * Mascot protocol unchanged (puddle_hop, shake_water). Fade-safe: only multiplies globalAlpha.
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
const CFG = { maxDrops: 130, maxRipples: 20, maxSplashes: 40 };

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

interface Drop {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  layer: 0 | 1 | 2;
}
interface Ripple {
  active: boolean;
  x: number;
  y: number;
  r: number;
  life: number;
  maxLife: number;
}
interface Splash {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}
interface Cloud {
  x0: number;
  yf: number;
  sc: number;
  speed: number;
  alpha: number;
}

export class GreyScene implements Scene {
  readonly id = 'grey' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private dpr = 1;
  private intensity = 1;
  private time = 0;
  private px = 0;
  private lastEnv: SceneEnv | null = null;
  private readonly windOut = { fx: 0, fy: 0 };

  private drops!: ParticlePool<Drop>;
  private ripples!: ParticlePool<Ripple>;
  private splashes!: ParticlePool<Splash>;

  private far: Layer | null = null;
  private mid: Layer | null = null;
  private lamp: Layer | null = null;
  private cloudSprite!: HTMLCanvasElement;
  private blobMist!: HTMLCanvasElement;
  private blobWarm!: HTMLCanvasElement;
  private clouds: Cloud[] = [];
  private lampPos = { x: 0, y: 0 }; // lamp head, in screen coordinates
  private layerH = 360;
  private k = 1;

  private flashT = -1;
  private nextThunderAt = 38;
  private nextChoreoAt = 32;
  private activeReqId: string | null = null;
  private reqExpireAt = 0;

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;
    this.dpr = ctx.dpr;

    this.drops = new ParticlePool<Drop>(CFG.maxDrops, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 280, len: 10, layer: 0 }));
    this.ripples = new ParticlePool<Ripple>(CFG.maxRipples, () => ({ active: false, x: 0, y: 0, r: 2, life: 0, maxLife: 0.9 }));
    this.splashes = new ParticlePool<Splash>(CFG.maxSplashes, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 0.5 }));

    this.blobMist = makeBlob('148,163,184');
    this.blobWarm = makeBlob('251,191,36');
    this.cloudSprite = this.buildCloudSprite();

    // seed some rain so the still frame (low tier / reduced motion) is not empty
    for (let i = 0; i < 40; i++) {
      const d = this.drops.acquire();
      if (!d) break;
      this.initDrop(d, false);
    }
    this.rebuild();
  }

  resize(w: number, h: number, dpr?: number): void {
    const nd = dpr ?? this.dpr;
    if (w === this.w && h === this.h && nd === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = nd;
    this.rebuild();
  }

  setIntensity(n: number): void {
    this.intensity = n;
  }

  getParticleCount(): number {
    return this.drops.activeCount + this.ripples.activeCount + this.splashes.activeCount;
  }

  destroy(): void {
    this.activeReqId = null;
    this.drops.clear();
    this.ripples.clear();
    this.splashes.clear();
    for (const l of [this.far, this.mid, this.lamp]) {
      if (l) {
        l.canvas.width = 0;
        l.canvas.height = 0;
      }
    }
    this.far = this.mid = this.lamp = null;
    this.lastEnv = null;
  }

  /* ---------- pre-rendering ---------- */

  private buildCloudSprite(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 130;
    const g = c.getContext('2d') as Ctx;
    const rand = mulberry32(9);
    for (let i = 0; i < 26; i++) {
      const cx = 50 + rand() * 380;
      const cy = 65 + (rand() - 0.5) * 34;
      const rx = 44 + rand() * 66;
      const ry = 14 + rand() * 20;
      g.save();
      g.translate(cx, cy);
      g.scale(1, ry / rx);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, rx);
      grad.addColorStop(0, 'rgba(100,116,139,0.30)');
      grad.addColorStop(1, 'rgba(100,116,139,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, rx, 0, TAU);
      g.fill();
      g.restore();
    }
    return c;
  }

  private rebuild(): void {
    for (const l of [this.far, this.mid, this.lamp]) {
      if (l) {
        l.canvas.width = 0;
        l.canvas.height = 0;
      }
    }
    const w = this.w;
    const h = this.h;
    const layerH = Math.round(h * 0.5);
    const totalW = w + MARGIN * 2;
    const ld = Math.min(this.dpr, 1.25);
    const k = clamp(h / 720, 0.7, 1.35);
    this.layerH = layerH;
    this.k = k;

    // far hills
    {
      const L = makeLayer(totalW, layerH, ld);
      const fn = makeRidge(14, totalW, layerH * 0.48, layerH * 0.11, 4);
      fillRidge(L.ctx, fn, totalW, layerH, 'rgba(120,136,160,0.45)', 'rgba(71,85,105,0.22)', 'rgba(203,213,225,0.22)');
      this.far = L;
    }

    // mid hills with a rounded tree line
    {
      const L = makeLayer(totalW, layerH, ld);
      const g = L.ctx;
      const fn = makeRidge(31, totalW, layerH * 0.7, layerH * 0.06, 3);
      const rand = mulberry32(606);
      g.fillStyle = 'rgba(71,85,105,0.55)';
      for (let x = 4; x < totalW; x += 10 + rand() * 14) {
        const r = (8 + rand() * 14) * k;
        const y = fn(x) + 2;
        g.beginPath();
        g.ellipse(x, y - r * 0.8, r * 0.8, r, 0, 0, TAU);
        g.fill();
      }
      fillRidge(g, fn, totalW, layerH, 'rgba(58,70,92,0.9)', 'rgba(36,45,62,0.95)', 'rgba(148,163,184,0.25)');
      this.mid = L;
    }

    // street lamp (near layer, dark silhouette)
    {
      const L = makeLayer(totalW, layerH, ld);
      const g = L.ctx;
      const lx = MARGIN + w * 0.86;
      const base = layerH - 2;
      const ph = Math.min(h * 0.34, 260);
      const top = base - ph;
      g.fillStyle = 'rgba(30,38,54,0.96)';
      g.fillRect(lx - 2.5, top + 8, 5, ph - 8);
      g.fillRect(lx - 7, base - 8, 14, 8);
      g.fillRect(lx - 4, base - 16, 8, 8);
      g.beginPath(); // curved arm and lamp head
      g.moveTo(lx - 2.5, top + 14);
      g.quadraticCurveTo(lx - 2.5, top, lx - 16, top);
      g.lineTo(lx - 16, top + 3);
      g.quadraticCurveTo(lx - 0.5, top + 3, lx + 0.5, top + 16);
      g.closePath();
      g.fill();
      g.beginPath();
      g.moveTo(lx - 24, top + 2);
      g.lineTo(lx - 8, top + 2);
      g.lineTo(lx - 10, top - 3);
      g.lineTo(lx - 22, top - 3);
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(203,213,225,0.35)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(lx - 24, top + 2);
      g.lineTo(lx - 22, top - 3);
      g.lineTo(lx - 10, top - 3);
      g.lineTo(lx - 8, top + 2);
      g.stroke();
      this.lamp = L;
      this.lampPos = { x: lx - 16 - MARGIN, y: h - layerH + top + 4 };
    }

    const rand = mulberry32(77);
    this.clouds = Array.from({ length: 6 }, (_, i) => ({
      x0: rand(),
      yf: 0.03 + (i / 6) * 0.28 + rand() * 0.04,
      sc: (0.8 + rand() * 1.0) * k,
      speed: 4 + rand() * 8,
      alpha: 0.6 + rand() * 0.4,
    }));
  }

  /* ---------- mascot ---------- */

  onMascot(evt: MascotEvent): void {
    if (evt.type === 'scene_action_progress' && evt.requestId === this.activeReqId) {
      if (evt.action === 'puddle_hop') {
        for (let i = 0; i < 6; i++) {
          const sp = this.splashes.acquire();
          if (!sp) break;
          sp.x = evt.x + 24;
          sp.y = this.h - 4;
          sp.vx = (Math.random() - 0.5) * 90;
          sp.vy = -50 - Math.random() * 65;
          sp.life = 0;
          sp.maxLife = 0.45;
        }
      } else if (evt.action === 'shake_water') {
        for (let i = 0; i < 5; i++) {
          const sp = this.splashes.acquire();
          if (!sp) break;
          const side = i % 2 === 0 ? 1 : -1;
          sp.x = evt.x + 24;
          sp.y = evt.y;
          sp.vx = side * (50 + Math.random() * 90);
          sp.vy = -30 - Math.random() * 50;
          sp.life = 0;
          sp.maxLife = 0.55;
        }
      }
    } else if (evt.type === 'scene_action_done' && evt.requestId === this.activeReqId) {
      this.activeReqId = null;
    }
  }

  /* ---------- update ---------- */

  private initDrop(d: Drop, fromTop: boolean): void {
    const r = Math.random();
    d.layer = r < 0.4 ? 0 : r < 0.8 ? 1 : 2;
    d.x = Math.random() * (this.w + 80) - 40;
    d.y = fromTop ? -20 - Math.random() * 60 : Math.random() * this.h;
    d.vy = d.layer === 0 ? 240 : d.layer === 1 ? 330 : 440;
    d.vx = d.layer === 0 ? -14 : d.layer === 1 ? -22 : -34;
    d.len = d.layer === 0 ? 7 : d.layer === 1 ? 12 : 19;
  }

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    if (env.reducedMotion || env.tier === 'low') return;

    const scale = tierParticleScale(env.tier) * this.intensity * (1 + env.activityEnergy * 0.25);
    const w = this.w;
    const h = this.h;
    this.px += ((env.cursorActive ? clamp(env.cursorX / w - 0.5, -0.5, 0.5) : 0) - this.px) * Math.min(1, dt * 2.2);

    const target = Math.min(CFG.maxDrops, Math.round(46 * scale));
    let have = this.drops.activeCount;
    while (have < target) {
      const d = this.drops.acquire();
      if (!d) break;
      this.initDrop(d, true);
      have++;
    }
    if (have > target) {
      this.drops.forEachActive((d) => {
        if (have > target) {
          this.drops.release(d);
          have--;
        }
      });
    }

    const gust = env.wind.globalX * 0.35;
    this.drops.forEachActive((d) => {
      env.wind.sample(d.x, d.y, this.windOut, 'repel', 110, 85);
      const lm = d.layer === 0 ? 0.5 : d.layer === 1 ? 0.8 : 1;
      d.x += (d.vx + gust * lm + this.windOut.fx * 0.5 * lm) * dt;
      d.y += d.vy * dt;
      if (d.y > h - 4) {
        const r = Math.random();
        if (r < 0.28) {
          const rp = this.ripples.acquire();
          if (rp) {
            rp.x = d.x;
            rp.y = h - 3;
            rp.r = 2;
            rp.life = 0;
            rp.maxLife = 0.85;
          }
        }
        if (d.layer === 2 && r < 0.12) {
          for (let i = 0; i < 2; i++) {
            const sp = this.splashes.acquire();
            if (!sp) break;
            sp.x = d.x;
            sp.y = h - 4;
            sp.vx = (Math.random() - 0.5) * 50;
            sp.vy = -30 - Math.random() * 30;
            sp.life = 0;
            sp.maxLife = 0.3;
          }
        }
        this.initDrop(d, true);
      }
    });

    this.ripples.forEachActive((rp) => {
      rp.life += dt;
      rp.r += dt * 22;
      if (rp.life >= rp.maxLife) this.ripples.release(rp);
    });
    this.splashes.forEachActive((sp) => {
      sp.life += dt;
      sp.vy += 240 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      if (sp.life >= sp.maxLife) this.splashes.release(sp);
    });

    // distant lightning, only at Lively intensity
    if (this.flashT >= 0) {
      this.flashT += dt;
      if (this.flashT > 0.9) this.flashT = -1;
    }
    if (this.intensity >= 1.25) {
      this.nextThunderAt -= dt;
      if (this.nextThunderAt <= 0) {
        this.flashT = 0;
        this.nextThunderAt = 28 + Math.random() * 32;
      }
    }

    if (this.activeReqId && env.time > this.reqExpireAt) this.activeReqId = null;
    if (env.mascotJoinsIn && !this.activeReqId) {
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0) {
        this.nextChoreoAt = 48 + Math.random() * 52;
        const action = Math.random() < 0.65 ? 'puddle_hop' : 'shake_water';
        const reqId = `grey-${action}-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        this.reqExpireAt = env.time + 2.6 + 6;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'grey',
          action,
          targetX: Math.max(100, w * 0.42),
          targetY: h,
          durationMs: 2600,
        });
      }
    }
  }

  /* ---------- drawing ---------- */

  private flashAlpha(): number {
    const t = this.flashT;
    if (t < 0) return 0;
    let a = 0.1 * Math.exp(-t * 12);
    if (t > 0.2) a += 0.06 * Math.exp(-(t - 0.2) * 8);
    return a;
  }

  drawBack(): void {
    const ctx = this.backCtx;
    if (!ctx || !this.far || !this.mid || !this.lamp) return;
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
    const fl = this.flashAlpha();

    // overcast sky: darker at the top, lighter near the horizon
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, 'rgba(51,65,85,0.18)');
    sky.addColorStop(0.6, 'rgba(100,116,139,0.06)');
    sky.addColorStop(1, 'rgba(71,85,105,0.14)');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    if (fl > 0.004) {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, `rgba(226,232,240,${fl.toFixed(3)})`);
      g.addColorStop(1, `rgba(226,232,240,${(fl * 0.12).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    // clouds
    const nClouds = Math.ceil(this.clouds.length * tf);
    for (let i = 0; i < nClouds; i++) {
      const c = this.clouds[i];
      const cw = 480 * c.sc;
      const ch = 130 * c.sc;
      const span = w + cw * 2;
      const x = ((c.x0 * span + c.speed * t) % span) - cw + sx * 8;
      drawSprite(ctx, this.cloudSprite, x, h * c.yf - ch / 2, cw, ch, c.alpha * mood * (1 + fl * 6));
    }

    ctx.drawImage(this.far.canvas, -MARGIN + sx * 6, layerY, this.far.w, this.far.h);

    // mist between the hill layers
    for (let i = 0; i < 4; i++) {
      if (i / 4 > tf) break;
      const mw = (420 + i * 90) * this.k;
      const span = w + mw;
      let x = (i * 0.27 * span + (i % 2 ? -1 : 1) * 6 * t) % span;
      if (x < 0) x += span;
      const a = (0.1 + 0.03 * Math.sin(t * 0.3 + i)) * mood;
      drawSprite(ctx, this.blobMist, x - mw, layerY + this.layerH * (0.5 + i * 0.05) - mw * 0.1, mw, mw * 0.24, a);
    }

    ctx.drawImage(this.mid.canvas, -MARGIN + sx * 12, layerY, this.mid.w, this.mid.h);
    const lampX = this.lampPos.x + sx * 22;
    const lampY = this.lampPos.y;
    ctx.drawImage(this.lamp.canvas, -MARGIN + sx * 22, layerY, this.lamp.w, this.lamp.h);

    // lamp glow, light cone and a warm reflection on the wet ground
    const flick = still ? 1 : 0.92 + 0.05 * Math.sin(t * 2.1) + 0.03 * Math.sin(t * 9.3);
    const coneH = h - lampY;
    const coneW = coneH * 0.55;
    const cone = ctx.createLinearGradient(0, lampY, 0, h);
    cone.addColorStop(0, `rgba(253,224,130,${(0.2 * flick * mood).toFixed(3)})`);
    cone.addColorStop(1, 'rgba(253,224,130,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(lampX - 3, lampY);
    ctx.lineTo(lampX + 3, lampY);
    ctx.lineTo(lampX + coneW, h);
    ctx.lineTo(lampX - coneW, h);
    ctx.closePath();
    ctx.fill();
    drawSprite(ctx, this.blobWarm, lampX - 60, lampY - 60, 120, 120, 0.8 * flick * mood);
    ctx.fillStyle = `rgba(255,243,200,${(0.9 * flick).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(lampX, lampY, 7, 3, 0, 0, TAU);
    ctx.fill();
    drawSprite(ctx, this.blobWarm, lampX - 90, h - 14, 180, 22, 0.55 * flick * mood);

    // rain, bucketed so each pass is a single stroke call; drops inside the lamp cone glow warm
    const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    this.drops.forEachActive((d) => {
      const dx = (d.vx / d.vy) * d.len;
      let bucket: number = d.layer;
      if (d.y > lampY && Math.abs(d.x - lampX) < ((d.y - lampY) / coneH) * coneW) bucket = 3;
      paths[bucket].moveTo(d.x, d.y);
      paths[bucket].lineTo(d.x + dx, d.y - d.len);
    });
    const styles: [string, number][] = [
      [`rgba(148,163,184,${(0.2 * mood).toFixed(2)})`, 0.8],
      [`rgba(186,198,214,${(0.3 * mood).toFixed(2)})`, 1],
      [`rgba(226,232,240,${(0.42 * mood).toFixed(2)})`, 1.3],
      [`rgba(253,230,150,${(0.5 * mood).toFixed(2)})`, 1.2],
    ];
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = styles[i][0];
      ctx.lineWidth = styles[i][1];
      ctx.stroke(paths[i]);
    }
    ctx.lineCap = 'butt';
  }

  drawFront(): void {
    const ctx = this.frontCtx;
    if (!ctx) return;
    const w = this.w;
    const h = this.h;
    const t = this.time;
    const env = this.lastEnv;

    // wet ground sheen
    const wet = ctx.createLinearGradient(0, h - 10, 0, h);
    wet.addColorStop(0, 'rgba(148,163,184,0)');
    wet.addColorStop(1, 'rgba(148,163,184,0.2)');
    ctx.fillStyle = wet;
    ctx.fillRect(0, h - 10, w, 10);
    ctx.fillStyle = 'rgba(203,213,225,0.14)';
    ctx.fillRect(0, h - 3, w, 1);

    this.ripples.forEachActive((rp) => {
      const a = 0.4 * (1 - rp.life / rp.maxLife);
      ctx.strokeStyle = `rgba(203,213,225,${a.toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.3, 0, 0, TAU);
      ctx.stroke();
    });
    this.splashes.forEachActive((sp) => {
      const a = 1 - sp.life / sp.maxLife;
      ctx.fillStyle = `rgba(203,213,225,${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 1.8, 0, TAU);
      ctx.fill();
    });

    // ledge puddles and slow drips
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      const n = Math.min(env.ledges.length, 8);
      for (let i = 0; i < n; i++) {
        const ledge = env.ledges[i];
        const lw = ledge.x2 - ledge.x1;
        ctx.fillStyle = 'rgba(148,163,184,0.35)';
        ctx.beginPath();
        ctx.ellipse(ledge.x1 + 10 + Math.min(24, lw * 0.17), ledge.y - 1, Math.min(24, lw * 0.17), 1.6, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(203,213,225,0.45)';
        ctx.fillRect(ledge.x1 + 12, ledge.y - 2, Math.min(20, lw * 0.15), 0.8);
        if (i < 5) {
          const dx = ledge.x1 + lw * 0.6;
          const cycle = 3.5 + i * 0.9;
          const p = ((t + i * 1.7) % cycle) / cycle;
          if (p < 0.45) {
            // a drop swells under the edge, then falls
            const swell = Math.min(1, p / 0.3);
            const fall = p > 0.3 ? ((p - 0.3) / 0.15) ** 2 * 40 : 0;
            const a = p > 0.3 ? 1 - (p - 0.3) / 0.15 : 1;
            ctx.fillStyle = `rgba(186,198,214,${(0.7 * a).toFixed(2)})`;
            ctx.beginPath();
            ctx.ellipse(dx, ledge.y + 2 + swell * 2 + fall, 1.2 * swell + 0.3, 1.8 * swell + 0.3, 0, 0, TAU);
            ctx.fill();
          }
        }
      }
    }
  }
}