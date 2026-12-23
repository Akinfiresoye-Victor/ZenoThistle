/**
 * DarkScene, "Nightfall"
 *
 * Back canvas (behind the UI): moonlit sky, stars, shooting stars, clouds, bats,
 * three parallax ridge layers with a gothic castle and a graveyard, drifting mist,
 * will-o'-the-wisps, rare sheet lightning.
 * Front canvas (above the UI): thin ground fog, ledge decorations (cobwebs, a
 * hanging bat, a spider) and the mascot's bat companion. Everything on the front
 * canvas is kept faint on purpose because it paints on top of the interface.
 *
 * Rules this file follows so it behaves with ThemeStage:
 *  - never sets ctx.globalAlpha to an absolute value (the stage uses it for the
 *    400ms crossfade), it only multiplies the current value
 *  - never calls ctx.setTransform (the stage resets it every frame)
 *  - static things are pre-rendered once into offscreen canvases
 *  - most motion is a pure function of env.time, so the still frame drawn on the
 *    'low' tier or with reduced motion looks complete without any state
 */
import { mascotBus } from '../../mascot/bus';
import type { MascotEvent } from '../../mascot/types';
import { ParticlePool } from '../systems/ParticlePool';
import type { Scene, SceneEnv, SceneInitContext } from '../types';
import { clamp, mulberry32, tierParticleScale } from './baseScene';

type Ctx = CanvasRenderingContext2D;
type Tier = SceneEnv['tier'];

const TAU = Math.PI * 2;
/** Ridge layers are drawn this many px wider than the screen on each side so parallax never shows an edge. */
const MARGIN = 40;

const CFG = {
  maxStars: 110,
  maxBats: 14,
  maxWisps: 10,
  moonX: 0.8,
  moonY: 0.17,
  firstFlockAt: 7,
  firstShootAt: 14,
  firstLightningAt: 40,
  firstChoreoAt: 30,
};

const STAR_RGB = ['226,232,240', '254,240,205', '186,206,255'];

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const range = (a: number, b: number): number => a + Math.random() * (b - a);

/** How much of the "decorative" content a tier is allowed to draw (0..1). */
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

/** A soft round glow, used for mist, window light, wisps and the companion aura. */
function makeBlob(rgb: string, size = 96): HTMLCanvasElement {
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

/** Draw an image with extra transparency WITHOUT overwriting the stage's crossfade alpha. */
function drawSprite(
  ctx: Ctx,
  img: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  alpha: number,
): void {
  if (alpha <= 0.003) return;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * Math.min(1, alpha);
  ctx.drawImage(img, x, y, w, h);
  ctx.globalAlpha = prev;
}

/** Smooth rolling hills built from three sine waves plus a little seeded roughness. */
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
    const idx = clamp(Math.round(x / step), 0, n - 1);
    return base - amp * v + noise[idx];
  };
}

function fillRidge(
  g: Ctx,
  fn: (x: number) => number,
  width: number,
  height: number,
  top: string,
  bottom: string,
  rim: string,
): void {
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

/**
 * Moonlit silhouette trick: paint the shape once in the rim colour, then paint it again in
 * the body colour nudged left and down. Only a thin sliver of rim colour stays visible on the
 * top and right edges, exactly where the moon (upper right) would light it.
 */
function silhouette(g: Ctx, body: string, rim: string, draw: () => void): void {
  g.save();
  g.fillStyle = rim;
  g.strokeStyle = rim;
  draw();
  g.translate(-1.4, 1.1);
  g.fillStyle = body;
  g.strokeStyle = body;
  draw();
  g.restore();
}

/** Castle drawn in a fixed 300 x 290 design space, scaled by the caller. */
function castleShapes(g: Ctx): void {
  const rect = (x: number, y: number, w: number, h: number) => g.fillRect(x, y, w, h);
  const tower = (x: number, top: number, w: number, roofH: number) => {
    rect(x, top, w, 290 - top);
    rect(x - 3, top - 4, w + 6, 6);
    g.beginPath();
    g.moveTo(x - 3, top - 4);
    g.lineTo(x + w / 2, top - 4 - roofH);
    g.lineTo(x + w + 3, top - 4);
    g.closePath();
    g.fill();
  };
  // curtain wall with battlements
  rect(14, 196, 272, 94);
  for (let x = 14; x < 286; x += 17) rect(x, 188, 10, 9);
  // keep with battlements
  rect(96, 134, 108, 160);
  for (let x = 96; x < 204; x += 15) rect(x, 126, 8, 9);
  // towers
  tower(130, 80, 40, 50);
  tower(50, 106, 38, 44);
  tower(212, 114, 38, 40);
  tower(12, 168, 24, 26);
  tower(264, 172, 24, 24);
  // flag on the tallest tower
  rect(149.2, 8, 1.6, 18);
  g.beginPath();
  g.moveTo(150.8, 9);
  g.lineTo(163, 13);
  g.lineTo(150.8, 17);
  g.closePath();
  g.fill();
}

const CASTLE_WINDOWS = [
  { x: 150, y: 104, ph: 0.3, red: false, big: false },
  { x: 69, y: 134, ph: 1.7, red: true, big: false },
  { x: 231, y: 142, ph: 2.9, red: false, big: false },
  { x: 118, y: 164, ph: 4.1, red: false, big: false },
  { x: 182, y: 164, ph: 5.3, red: false, big: false },
  { x: 150, y: 182, ph: 6.1, red: false, big: true },
  { x: 24, y: 192, ph: 7.4, red: false, big: false },
];

/** Recursive bare tree: each branch splits into two thinner, shorter branches. */
function branch(
  g: Ctx,
  rand: () => number,
  x: number,
  y: number,
  ang: number,
  len: number,
  wid: number,
  depth: number,
): void {
  const x2 = x + Math.cos(ang) * len;
  const y2 = y + Math.sin(ang) * len;
  g.lineWidth = Math.max(0.8, wid);
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x2, y2);
  g.stroke();
  if (depth <= 0) return;
  const kids = depth > 2 ? 2 : rand() < 0.6 ? 2 : 1;
  for (let i = 0; i < kids; i++) {
    const turn = (i === 0 ? -1 : 1) * (0.28 + rand() * 0.5) + (rand() - 0.5) * 0.2;
    branch(g, rand, x2, y2, ang + turn, len * (0.66 + rand() * 0.14), wid * 0.66, depth - 1);
  }
  if (depth <= 3 && rand() < 0.35) {
    branch(g, rand, x2, y2, ang + (rand() - 0.5) * 1.6, len * 0.5, wid * 0.5, 0);
  }
}

/** One bat silhouette. flap is -1..1 (wings down..up). */
function drawBat(
  ctx: Ctx,
  x: number,
  y: number,
  s: number,
  flap: number,
  fill: string,
  stroke: string | null,
): void {
  const span = 10 * s;
  const up = flap * 5 * s;
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.8;
  }
  ctx.fillStyle = fill;
  const paint = () => {
    ctx.fill();
    if (stroke) ctx.stroke();
  };
  for (const d of [1, -1]) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + d * span * 0.5, y - 5 * s - up, x + d * span, y - 2 * s - up * 1.5);
    ctx.quadraticCurveTo(x + d * span * 0.78, y + 1 * s - up * 0.5, x + d * span * 0.6, y + 1.4 * s - up * 0.2);
    ctx.quadraticCurveTo(x + d * span * 0.42, y + 0.2 * s, x + d * span * 0.26, y + 2.8 * s);
    ctx.quadraticCurveTo(x + d * span * 0.1, y + 1.2 * s, x, y + 3.6 * s);
    ctx.closePath();
    paint();
  }
  ctx.beginPath();
  ctx.moveTo(x - 1.4 * s, y - 1.2 * s);
  ctx.lineTo(x - 1.0 * s, y - 3.4 * s);
  ctx.lineTo(x - 0.1 * s, y - 1.6 * s);
  ctx.closePath();
  ctx.moveTo(x + 1.4 * s, y - 1.2 * s);
  ctx.lineTo(x + 1.0 * s, y - 3.4 * s);
  ctx.lineTo(x + 0.1 * s, y - 1.6 * s);
  ctx.closePath();
  ctx.moveTo(x + 1.7 * s, y + 1.2 * s);
  ctx.ellipse(x, y + 1.2 * s, 1.7 * s, 3 * s, 0, 0, TAU);
  paint();
}

/* ------------------------------------------------------------------ */
/* Data shapes                                                         */
/* ------------------------------------------------------------------ */

interface Star {
  active: boolean;
  nx: number; // 0..1 across the screen, so stars keep their place when the window is resized
  ny: number; // 0..1 down the sky area
  r: number;
  phase: number;
  speed: number;
  depth: number; // 0.3 far .. 1 near, controls parallax and brightness
  tint: number;
  rank: number; // 0..1, a tier draws only stars whose rank is under its allowance
}

interface Bat {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  size: number;
  rate: number;
}

interface Wisp {
  active: boolean;
  nx: number;
  ny: number;
  phase: number;
  speed: number;
  size: number;
  life: number;
  ox: number; // push-away offset caused by the cursor
  oy: number;
}

interface Cloud {
  x0: number;
  yf: number;
  sc: number;
  speed: number;
  alpha: number;
}

interface Mist {
  x0: number;
  y: number;
  sw: number;
  sh: number;
  speed: number;
  alpha: number;
  phase: number;
  rank: number;
}

interface CastleWindow {
  lx: number;
  ly: number;
  size: number;
  ph: number;
  red: boolean;
}

/* ------------------------------------------------------------------ */
/* The scene                                                           */
/* ------------------------------------------------------------------ */

export class DarkScene implements Scene {
  readonly id = 'dark' as const;
  private backCtx!: CanvasRenderingContext2D;
  private frontCtx!: CanvasRenderingContext2D;
  private w = 1280;
  private h = 720;
  private dpr = 1;
  private intensity = 1;
  private time = 0;
  private lastEnv: SceneEnv | null = null;

  // smoothed inputs
  private px = 0; // cursor parallax, -0.5..0.5
  private energy = 0; // smoothed env.activityEnergy, 0..1

  // pools
  private stars!: ParticlePool<Star>;
  private bats!: ParticlePool<Bat>;
  private wisps!: ParticlePool<Wisp>;

  // pre-rendered art
  private far: Layer | null = null;
  private mid: Layer | null = null;
  private near: Layer | null = null;
  private moon: Layer | null = null;
  private cloudSprite: HTMLCanvasElement | null = null;
  private blobCool!: HTMLCanvasElement;
  private blobWarm!: HTMLCanvasElement;
  private blobRed!: HTMLCanvasElement;
  private blobTeal!: HTMLCanvasElement;
  private blobIndigo!: HTMLCanvasElement;

  // layout (rebuilt on resize)
  private layerH = 360;
  private k = 1; // size factor from screen height
  private moonR = 36;
  private clouds: Cloud[] = [];
  private mist: Mist[][] = [[], [], []];
  private windows: CastleWindow[] = [];
  private eyes = { lx: 0, ly: 0 };

  // timers and one-off effects
  private nextFlockAt = CFG.firstFlockAt;
  private nextShootAt = CFG.firstShootAt;
  private nextLightningAt = CFG.firstLightningAt;
  private flashT = -1;
  private eyeBlink = 0;
  private shoot = { active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 0.9 };

  // mascot choreography
  private activeReqId: string | null = null;
  private reqExpireAt = 0;
  private nextChoreoAt = CFG.firstChoreoAt;
  private comp = { active: false, alpha: 0, x: 0, y: 0, tx: 0, ty: 0 };

  private tmp = { x: 0, y: 0 };

  /* ---------------- lifecycle ---------------- */

  init(ctx: SceneInitContext): void {
    this.backCtx = ctx.backCtx;
    this.frontCtx = ctx.frontCtx;
    this.w = ctx.width;
    this.h = ctx.height;
    this.dpr = ctx.dpr;

    this.stars = new ParticlePool<Star>(CFG.maxStars, () => ({
      active: false,
      nx: 0,
      ny: 0,
      r: 1,
      phase: 0,
      speed: 1,
      depth: 1,
      tint: 0,
      rank: 0,
    }));
    this.bats = new ParticlePool<Bat>(CFG.maxBats, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      phase: 0,
      size: 1,
      rate: 14,
    }));
    this.wisps = new ParticlePool<Wisp>(CFG.maxWisps, () => ({
      active: false,
      nx: 0,
      ny: 0,
      phase: 0,
      speed: 1,
      size: 1,
      life: 0,
      ox: 0,
      oy: 0,
    }));

    this.blobCool = makeBlob('148,163,184');
    this.blobWarm = makeBlob('251,191,36');
    this.blobRed = makeBlob('248,113,113');
    this.blobTeal = makeBlob('94,234,212');
    this.blobIndigo = makeBlob('129,140,248');
    this.cloudSprite = this.buildCloudSprite();

    // Stars are seeded once; positions are fractions so they survive resizing.
    const rand = mulberry32(1337);
    for (let i = 0; i < CFG.maxStars; i++) {
      const s = this.stars.acquire();
      if (!s) break;
      s.nx = rand();
      s.ny = rand();
      s.r = rand() < 0.1 ? 1.5 + rand() * 0.5 : 0.6 + rand() * 0.9;
      s.phase = rand() * TAU;
      s.speed = 0.8 + rand() * 1.8;
      s.depth = 0.3 + rand() * 0.7;
      const roll = rand();
      s.tint = roll < 0.12 ? 1 : roll < 0.3 ? 2 : 0;
      s.rank = rand();
    }

    this.rebuild();
  }

  resize(w: number, h: number, dpr?: number): void {
    const nextDpr = dpr ?? this.dpr;
    if (w === this.w && h === this.h && nextDpr === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = nextDpr;
    this.rebuild();
  }

  setIntensity(n: number): void {
    this.intensity = n;
  }

  onMascot(evt: MascotEvent): void {
    if (evt.type === 'scene_action_progress' && evt.requestId === this.activeReqId) {
      const tx = evt.x + 24;
      const ty = evt.y + 10;
      if (!this.comp.active) {
        this.comp.x = tx;
        this.comp.y = ty;
      }
      this.comp.tx = tx;
      this.comp.ty = ty;
      this.comp.active = true;
    } else if (evt.type === 'scene_action_done' && evt.requestId === this.activeReqId) {
      this.finishChoreo();
    }
  }

  getParticleCount(): number {
    return this.stars.activeCount + this.bats.activeCount + this.wisps.activeCount;
  }

  destroy(): void {
    this.activeReqId = null;
    this.comp.active = false;
    this.stars.clear();
    this.bats.clear();
    this.wisps.clear();
    this.freeLayers();
    this.cloudSprite = null;
    this.clouds = [];
    this.mist = [[], [], []];
    this.windows = [];
    this.lastEnv = null;
  }

  /* ---------------- pre-rendering ---------------- */

  private freeLayers(): void {
    for (const l of [this.far, this.mid, this.near, this.moon]) {
      if (l) {
        l.canvas.width = 0;
        l.canvas.height = 0;
      }
    }
    this.far = this.mid = this.near = this.moon = null;
  }

  private rebuild(): void {
    this.freeLayers();
    const w = this.w;
    const h = this.h;
    const layerH = Math.round(h * 0.5);
    const totalW = w + MARGIN * 2;
    // Big static layers do not need full retina sharpness, capping saves memory.
    const ld = Math.min(this.dpr, 1.25);
    this.layerH = layerH;
    this.k = clamp(h / 720, 0.7, 1.35);
    this.moonR = clamp(h * 0.05, 26, 46);

    this.buildMoon();

    // --- far ridge: pale, hazy mountains ---
    {
      const L = makeLayer(totalW, layerH, ld);
      const fn = makeRidge(11, totalW, layerH * 0.44, layerH * 0.1, 5);
      fillRidge(L.ctx, fn, totalW, layerH, 'rgba(44,58,104,0.50)', 'rgba(20,28,52,0.80)', 'rgba(165,180,252,0.18)');
      this.far = L;
    }

    // --- mid ridge: the castle hill ---
    {
      const L = makeLayer(totalW, layerH, ld);
      const g = L.ctx;
      const fn = makeRidge(23, totalW, layerH * 0.66, layerH * 0.055, 3);
      const cw = clamp(Math.min(w * 0.18, h * 0.34), 140, 290);
      const s = cw / 300;
      const cx = MARGIN + w * 0.15;
      const x0 = cx - cw / 2;
      const y0 = fn(cx) + 34 * s - 290 * s; // foundations sit 34 units below the hilltop
      g.save();
      g.translate(x0, y0);
      g.scale(s, s);
      silhouette(g, 'rgba(19,27,50,0.98)', 'rgba(186,200,240,0.55)', () => castleShapes(g));
      g.restore();
      // the hill is painted over the castle foot so it looks planted in the ground
      fillRidge(g, fn, totalW, layerH, 'rgba(26,36,68,0.96)', 'rgba(12,17,34,0.98)', 'rgba(186,200,240,0.30)');
      this.windows = CASTLE_WINDOWS.map((d) => ({
        lx: x0 + d.x * s,
        ly: y0 + d.y * s,
        size: (d.big ? 7.5 : 5) * s,
        ph: d.ph,
        red: d.red,
      }));
      this.mid = L;
    }

    // --- near ridge: graveyard, dead trees, bush ---
    {
      const L = makeLayer(totalW, layerH, ld);
      const g = L.ctx;
      const k = this.k;
      const fn = makeRidge(37, totalW, layerH * 0.9, layerH * 0.022, 2.5);
      fillRidge(g, fn, totalW, layerH, 'rgba(18,25,46,0.98)', 'rgba(8,12,24,0.99)', 'rgba(186,200,240,0.34)');

      const body = 'rgba(9,13,26,0.99)';
      const rim = 'rgba(186,200,240,0.36)';

      // gravestones
      silhouette(g, body, rim, () => {
        const rand = mulberry32(555);
        for (const f of [0.5, 0.54, 0.58, 0.66, 0.7]) {
          const x = MARGIN + w * f + (rand() - 0.5) * 10;
          const y = fn(x) + 3;
          const sh = (12 + rand() * 12) * k;
          const sw = (8 + rand() * 4) * k;
          const tilt = (rand() - 0.5) * 0.18;
          const kind = Math.floor(rand() * 3);
          g.save();
          g.translate(x, y);
          g.rotate(tilt);
          if (kind === 0) {
            g.beginPath();
            g.moveTo(-sw / 2, 0);
            g.lineTo(-sw / 2, -sh + sw / 2);
            g.arc(0, -sh + sw / 2, sw / 2, Math.PI, 0);
            g.lineTo(sw / 2, 0);
            g.closePath();
            g.fill();
          } else if (kind === 1) {
            g.fillRect(-1.3 * k, -sh * 1.1, 2.6 * k, sh * 1.1);
            g.fillRect(-sw * 0.45, -sh * 0.8, sw * 0.9, 2.4 * k);
          } else {
            g.fillRect(-sw / 2, -sh * 0.8, sw, sh * 0.8);
          }
          g.restore();
        }
      });

      // dead trees
      const trees = [
        { x: 0.74, s: 1.0, seed: 101 },
        { x: 0.88, s: 1.25, seed: 202 },
        { x: 0.97, s: 0.8, seed: 303 },
        { x: 0.4, s: 0.55, seed: 404 },
      ];
      for (const t of trees) {
        silhouette(g, body, rim, () => {
          const rand = mulberry32(t.seed);
          const tx = MARGIN + w * t.x;
          const sc = k * t.s;
          g.lineCap = 'round';
          branch(g, rand, tx, fn(tx) + 4, -Math.PI / 2 + (rand() - 0.5) * 0.25, 34 * sc, 6.5 * sc, 6);
        });
      }

      // a bush with watching eyes
      const bx = MARGIN + w * 0.62;
      const by = fn(bx) + 4;
      const br = 11 * k;
      silhouette(g, body, rim, () => {
        for (const [dx, dy, rr] of [
          [-1.4, 0.3, 0.9],
          [0, -0.2, 1.1],
          [1.4, 0.3, 0.9],
          [-0.5, -0.9, 0.8],
          [0.7, -0.8, 0.75],
        ]) {
          g.beginPath();
          g.ellipse(bx + dx * br, by - br * 0.4 + dy * br * 0.6, br * rr * 1.15, br * rr, 0, 0, TAU);
          g.fill();
        }
      });
      this.eyes = { lx: bx - 1.5 * k, ly: by - br * 0.9 };
      this.near = L;
    }

    // --- clouds ---
    {
      const rand = mulberry32(77);
      this.clouds = Array.from({ length: 6 }, (_, i) => ({
        x0: rand(),
        yf: 0.05 + (i / 6) * 0.34 + rand() * 0.04,
        sc: (0.7 + rand() * 0.9) * this.k,
        speed: 3 + rand() * 6,
        alpha: 0.55 + rand() * 0.45,
      }));
    }

    // --- mist banks (0 behind the castle hill, 1 in front of it, 2 on the front canvas) ---
    {
      const rand = mulberry32(91);
      const layerY = h - layerH;
      this.mist = [[], [], []];
      const spec: [number, number][] = [
        [0, 4],
        [1, 4],
        [2, 6],
      ];
      for (const [band, n] of spec) {
        for (let i = 0; i < n; i++) {
          const yf = rand();
          const sw = (360 + rand() * 420) * this.k;
          this.mist[band].push({
            x0: rand(),
            y:
              band === 0
                ? layerY + layerH * (0.46 + 0.16 * yf)
                : band === 1
                ? layerY + layerH * (0.7 + 0.14 * yf)
                : h - 6 - yf * 110 * this.k,
            sw,
            sh: sw * (0.22 + rand() * 0.1),
            speed: (4 + rand() * 9) * (rand() < 0.5 ? -1 : 1),
            alpha: band === 2 ? 0.05 + rand() * 0.04 : 0.1 + rand() * 0.06,
            phase: rand() * TAU,
            rank: rand(),
          });
        }
      }
    }
  }

  private buildMoon(): void {
    const r = this.moonR;
    const size = r * 2 + 4;
    const L = makeLayer(size, size, this.dpr);
    const g = L.ctx;
    const c = size / 2;
    const rand = mulberry32(5);
    g.save();
    g.beginPath();
    g.arc(c, c, r, 0, TAU);
    g.clip();
    const base = g.createRadialGradient(c - r * 0.3, c - r * 0.3, r * 0.1, c, c, r);
    base.addColorStop(0, 'rgb(248,250,252)');
    base.addColorStop(1, 'rgb(203,213,225)');
    g.fillStyle = base;
    g.fillRect(0, 0, size, size);
    // dark seas
    g.fillStyle = 'rgba(100,116,139,0.18)';
    for (let i = 0; i < 4; i++) {
      g.beginPath();
      g.ellipse(c + (rand() - 0.5) * r, c + (rand() - 0.5) * r, r * (0.2 + rand() * 0.25), r * (0.15 + rand() * 0.2), rand() * 3, 0, TAU);
      g.fill();
    }
    // craters
    for (let i = 0; i < 9; i++) {
      const a = rand() * TAU;
      const d = rand() * r * 0.8;
      const cr = r * (0.05 + rand() * 0.1);
      const x = c + Math.cos(a) * d;
      const y = c + Math.sin(a) * d;
      g.fillStyle = 'rgba(100,116,139,0.22)';
      g.beginPath();
      g.arc(x, y, cr, 0, TAU);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.arc(x + cr * 0.15, y + cr * 0.15, cr, Math.PI * 1.1, Math.PI * 1.9);
      g.stroke();
    }
    // darker edge so the disc looks round
    const limb = g.createRadialGradient(c, c, r * 0.65, c, c, r);
    limb.addColorStop(0, 'rgba(71,85,105,0)');
    limb.addColorStop(1, 'rgba(71,85,105,0.3)');
    g.fillStyle = limb;
    g.fillRect(0, 0, size, size);
    g.restore();
    this.moon = L;
  }

  private buildCloudSprite(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 440;
    c.height = 120;
    const g = c.getContext('2d') as Ctx;
    const rand = mulberry32(9);
    for (let i = 0; i < 24; i++) {
      const cx = 50 + rand() * 340;
      const cy = 60 + (rand() - 0.5) * 30;
      const rx = 40 + rand() * 60;
      const ry = 14 + rand() * 18;
      g.save();
      g.translate(cx, cy);
      g.scale(1, ry / rx);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, rx);
      grad.addColorStop(0, 'rgba(100,116,139,0.28)');
      grad.addColorStop(1, 'rgba(100,116,139,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, rx, 0, TAU);
      g.fill();
      g.restore();
    }
    return c;
  }

  /* ---------------- update ---------------- */

  update(dt: number, env: SceneEnv): void {
    this.lastEnv = env;
    this.time = env.time;
    this.energy += (clamp(env.activityEnergy ?? 0, 0, 1) - this.energy) * Math.min(1, dt * 2.5);
    if (env.reducedMotion || env.tier === 'low') return;

    const scale = tierParticleScale(env.tier) * this.intensity;
    const w = this.w;
    const h = this.h;

    // smooth cursor parallax
    const target = env.cursorActive ? clamp(env.cursorX / w - 0.5, -0.5, 0.5) : 0;
    this.px += (target - this.px) * Math.min(1, dt * 2.2);

    // eyes in the bush
    this.eyeBlink = Math.max(0, this.eyeBlink - dt);
    if (Math.random() < dt * 0.2) this.eyeBlink = 0.2;

    // ---- bats ----
    this.nextFlockAt -= dt;
    if (this.nextFlockAt <= 0 && scale > 0) {
      this.spawnFlock(scale);
      this.nextFlockAt = range(28, 75);
    }
    this.bats.forEachActive((b) => {
      b.x += b.vx * dt;
      b.y += (b.vy + Math.sin(env.time * 3.2 + b.phase) * 20) * dt;
      if (b.x < -70 || b.x > w + 70) this.bats.release(b);
    });

    // ---- wisps: grow or shrink toward the wanted count, and shy away from the cursor ----
    const want = Math.min(CFG.maxWisps, Math.round(CFG.maxWisps * clamp(scale, 0, 1.25) * 0.8));
    let have = this.wisps.activeCount;
    while (have < want) {
      const wp = this.wisps.acquire();
      if (!wp) break;
      wp.nx = Math.random();
      wp.ny = Math.random();
      wp.phase = Math.random() * TAU;
      wp.speed = 0.7 + Math.random() * 0.6;
      wp.size = 0.8 + Math.random() * 0.4;
      wp.life = 0;
      wp.ox = 0;
      wp.oy = 0;
      have++;
    }
    if (have > want) {
      this.wisps.forEachActive((wp) => {
        if (have > want) {
          this.wisps.release(wp);
          have--;
        }
      });
    }
    const follow = Math.min(1, dt * 3);
    this.wisps.forEachActive((wp) => {
      wp.life = Math.min(1, wp.life + dt * 0.6);
      this.wispPos(wp, env.time);
      let pushX = 0;
      let pushY = 0;
      if (env.cursorActive) {
        const dx = this.tmp.x - env.cursorX;
        const dy = this.tmp.y - env.cursorY;
        const d = Math.hypot(dx, dy);
        if (d < 120 && d > 0.01) {
          const f = (1 - d / 120) * 60;
          pushX = (dx / d) * f;
          pushY = (dy / d) * f;
        }
      }
      wp.ox += (pushX - wp.ox) * follow;
      wp.oy += (pushY - wp.oy) * follow;
    });

    // ---- shooting star ----
    const sh = this.shoot;
    this.nextShootAt -= dt;
    if (this.nextShootAt <= 0 && !sh.active && scale > 0) {
      const ang = 0.35 + Math.random() * 0.25;
      const speed = 520 + Math.random() * 120;
      sh.active = true;
      sh.x = w * (0.08 + Math.random() * 0.5);
      sh.y = h * (0.04 + Math.random() * 0.16);
      sh.vx = Math.cos(ang) * speed;
      sh.vy = Math.sin(ang) * speed;
      sh.life = 0;
      this.nextShootAt = range(18, 45);
    }
    if (sh.active) {
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.life += dt;
      if (sh.life > sh.max) sh.active = false;
    }

    // ---- distant sheet lightning ----
    this.nextLightningAt -= dt;
    if (this.nextLightningAt <= 0) {
      this.flashT = 0;
      this.nextLightningAt = range(45, 100);
    }
    if (this.flashT >= 0) {
      this.flashT += dt;
      if (this.flashT > 1) this.flashT = -1;
    }

    // ---- mascot bat companion ----
    if (this.activeReqId && (!env.mascotJoinsIn || env.time > this.reqExpireAt)) {
      this.finishChoreo(); // safety net, so a lost "done" event can never block future visits
    }
    if (env.mascotJoinsIn && !this.activeReqId) {
      this.nextChoreoAt -= dt;
      if (this.nextChoreoAt <= 0) {
        this.nextChoreoAt = range(60, 120);
        const reqId = `dark-bat-${Math.round(env.time * 1000)}`;
        this.activeReqId = reqId;
        this.reqExpireAt = env.time + 4.2 + 5;
        mascotBus.emit({
          type: 'scene_action_request',
          requestId: reqId,
          theme: 'dark',
          action: 'bat_companion',
          targetX: Math.max(120, w * 0.65),
          targetY: h,
          durationMs: 4200,
        });
      }
    }
    const c = this.comp;
    const ease = Math.min(1, dt * 5);
    c.alpha += ((c.active ? 1 : 0) - c.alpha) * ease;
    c.x += (c.tx - c.x) * ease;
    c.y += (c.ty - c.y) * ease;
  }

  private finishChoreo(): void {
    this.activeReqId = null;
    this.comp.active = false;
  }

  private spawnFlock(scale: number): void {
    const fromLeft = Math.random() < 0.5;
    const crossMoon = Math.random() < 0.4;
    const baseY = crossMoon ? this.h * CFG.moonY + range(-14, 14) : this.h * range(0.14, 0.42);
    const count = Math.max(2, Math.round((4 + Math.floor(Math.random() * 4)) * Math.min(1, scale + 0.25)));
    const dir = fromLeft ? 1 : -1;
    for (let i = 0; i < count; i++) {
      const b = this.bats.acquire();
      if (!b) break;
      b.x = fromLeft ? -20 - i * range(16, 26) : this.w + 20 + i * range(16, 26);
      b.y = baseY + (Math.random() - 0.5) * 46;
      b.vx = dir * range(110, 160);
      b.vy = (Math.random() - 0.5) * 16;
      b.phase = Math.random() * TAU;
      b.size = range(0.85, 1.35);
      b.rate = range(13, 18);
    }
  }

  private wispPos(wp: Wisp, t: number): void {
    const top = this.h - this.layerH * 0.2;
    const band = this.layerH * 0.13;
    this.tmp.x = wp.nx * this.w + Math.sin(t * 0.45 * wp.speed + wp.phase) * 28 + wp.ox;
    this.tmp.y = top + wp.ny * band + Math.cos(t * 0.6 * wp.speed + wp.phase * 1.3) * 12 + wp.oy;
  }

  private flashAlpha(): number {
    const t = this.flashT;
    if (t < 0) return 0;
    let a = 0.13 * Math.exp(-t * 14);
    if (t > 0.22) a += 0.09 * Math.exp(-(t - 0.22) * 9);
    return a;
  }

  /* ---------------- drawing ---------------- */

  private drawMist(ctx: Ctx, band: number, t: number, tf: number, mood: number, shift: number, boost: number): void {
    for (const m of this.mist[band]) {
      if (m.rank > tf) continue;
      const span = this.w + m.sw;
      let x = (m.x0 * span + m.speed * t) % span;
      if (x < 0) x += span;
      const cx = x - m.sw / 2 + shift;
      const a = m.alpha * (0.75 + 0.25 * Math.sin(t * 0.35 + m.phase)) * mood * boost;
      drawSprite(ctx, this.blobCool, cx - m.sw / 2, m.y - m.sh / 2, m.sw, m.sh, a);
    }
  }

  drawBack(): void {
    const ctx = this.backCtx;
    const env = this.lastEnv;
    if (!ctx || !this.far || !this.mid || !this.near || !this.moon || !this.cloudSprite) return;
    const w = this.w;
    const h = this.h;
    const t = this.time;
    const tier: Tier = env?.tier ?? 'high';
    const tf = tierFrac(tier);
    const still = env ? env.reducedMotion || env.tier === 'low' : false;
    const mood = clamp(this.intensity, 0.5, 1.35);
    const sx = -this.px * 2; // -1..1, direction opposite the cursor
    const layerY = h - this.layerH;
    const fl = this.flashAlpha();

    // sky tint, indigo hint to match the UI accent
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, 'rgba(15,23,60,0)');
    sky.addColorStop(0.5, 'rgba(49,46,129,0.06)');
    sky.addColorStop(1, 'rgba(15,23,42,0.2)');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // lightning wash, brightest at the top
    if (fl > 0.004) {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, `rgba(203,213,225,${fl.toFixed(3)})`);
      g.addColorStop(1, `rgba(203,213,225,${(fl * 0.12).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    // stars, with a little 4-point glint on the biggest ones
    this.stars.forEachActive((s) => {
      if (s.rank > tf) return;
      const x = s.nx * w + sx * s.depth * 5;
      const y = s.ny * h * 0.62;
      const tw = still ? 0.6 : 0.3 + 0.7 * Math.abs(Math.sin(t * s.speed + s.phase));
      const a = tw * (0.35 + 0.65 * s.depth);
      const rgb = STAR_RGB[s.tint];
      ctx.fillStyle = `rgba(${rgb},${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(x, y, s.r, 0, TAU);
      ctx.fill();
      if (s.r > 1.5) {
        const len = s.r * 3.2;
        ctx.strokeStyle = `rgba(${rgb},${(a * 0.5).toFixed(2)})`;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(x - len, y);
        ctx.lineTo(x + len, y);
        ctx.moveTo(x, y - len);
        ctx.lineTo(x, y + len);
        ctx.stroke();
      }
    });

    // shooting star
    const sh = this.shoot;
    if (sh.active) {
      const f = 1 - sh.life / sh.max;
      const tl = 0.14;
      const g = ctx.createLinearGradient(sh.x - sh.vx * tl, sh.y - sh.vy * tl, sh.x, sh.y);
      g.addColorStop(0, 'rgba(226,232,240,0)');
      g.addColorStop(1, `rgba(241,245,249,${(0.85 * f).toFixed(2)})`);
      ctx.save();
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sh.x - sh.vx * tl, sh.y - sh.vy * tl);
      ctx.lineTo(sh.x, sh.y);
      ctx.stroke();
      ctx.restore();
    }

    // moon and halo
    {
      const r = this.moonR;
      const mx = w * CFG.moonX + sx * 10;
      const my = h * CFG.moonY + (still ? 0 : Math.sin(t * 0.12) * 2);
      const pulse = 1 + (still ? 0 : Math.sin(t * 0.8) * 0.05);
      const boost = (1 + this.energy * 0.35) * mood;
      const halo = ctx.createRadialGradient(mx, my, r * 0.9, mx, my, r * 5.5 * pulse);
      halo.addColorStop(0, `rgba(226,232,240,${Math.min(0.4, 0.26 * boost).toFixed(3)})`);
      halo.addColorStop(0.25, `rgba(199,210,254,${Math.min(0.25, 0.12 * boost).toFixed(3)})`);
      halo.addColorStop(1, 'rgba(199,210,254,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(mx, my, r * 5.5 * pulse, 0, TAU);
      ctx.fill();
      ctx.drawImage(this.moon.canvas, mx - r - 2, my - r - 2, r * 2 + 4, r * 2 + 4);
    }

    // clouds drift across the moon
    {
      const limit = Math.ceil(this.clouds.length * tf);
      for (let i = 0; i < limit; i++) {
        const c = this.clouds[i];
        const cw = 440 * c.sc;
        const ch = 120 * c.sc;
        const span = w + cw * 2;
        const x = ((c.x0 * span + c.speed * t) % span) - cw + sx * 8;
        drawSprite(ctx, this.cloudSprite, x, h * c.yf - ch / 2, cw, ch, c.alpha * mood * (1 + fl * 5));
      }
    }

    // bats
    this.bats.forEachActive((b) => {
      const flap = Math.sin(t * b.rate + b.phase);
      drawBat(ctx, b.x, b.y, b.size * 1.15, flap, 'rgba(15,23,42,0.95)', 'rgba(203,213,225,0.55)');
    });

    // far ridge, then mist, then castle hill
    ctx.drawImage(this.far.canvas, -MARGIN + sx * 8, layerY, this.far.w, this.far.h);
    this.drawMist(ctx, 0, t, tf, mood, 0, 1 + fl * 3);
    const midX = -MARGIN + sx * 16;
    ctx.drawImage(this.mid.canvas, midX, layerY, this.mid.w, this.mid.h);

    // castle windows: flicker, glow, and the odd lamp going out
    for (const wn of this.windows) {
      let a =
        0.6 + 0.22 * Math.sin(t * (2.3 + wn.ph * 0.2) + wn.ph) + 0.12 * Math.sin(t * 7.7 + wn.ph * 9) + 0.06 * Math.sin(t * 21 + wn.ph * 3);
      if (Math.sin(t * 0.11 + wn.ph * 37) > 0.985) a *= 0.12;
      a = clamp(a, 0.08, 1);
      const x = midX + wn.lx;
      const y = layerY + wn.ly;
      const glow = wn.size * 5.5;
      drawSprite(ctx, wn.red ? this.blobRed : this.blobWarm, x - glow, y - glow, glow * 2, glow * 2, 0.28 * a * mood);
      ctx.fillStyle = wn.red
        ? `rgba(248,113,113,${(0.5 + 0.45 * a).toFixed(2)})`
        : `rgba(253,224,130,${(0.5 + 0.45 * a).toFixed(2)})`;
      ctx.fillRect(x - wn.size * 0.5, y - wn.size * 0.9, wn.size, wn.size * 1.8);
      ctx.beginPath();
      ctx.arc(x, y - wn.size * 0.9, wn.size * 0.5, Math.PI, 0);
      ctx.fill();
    }

    this.drawMist(ctx, 1, t, tf, mood, 0, 1 + fl * 3);

    // graveyard layer
    const nearX = -MARGIN + sx * 28;
    ctx.drawImage(this.near.canvas, nearX, layerY, this.near.w, this.near.h);

    // eyes in the bush
    if (this.eyeBlink <= 0 || still) {
      const ex = nearX + this.eyes.lx;
      const ey = layerY + this.eyes.ly;
      drawSprite(ctx, this.blobRed, ex - 8, ey - 8, 16, 16, 0.3);
      ctx.fillStyle = 'rgba(248,113,113,0.7)';
      ctx.fillRect(ex - 3, ey, 2, 2);
      ctx.fillRect(ex + 2, ey, 2, 2);
    }

    // will-o'-the-wisps (additive blending makes light add up instead of cover)
    if (this.wisps.activeCount > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      this.wisps.forEachActive((wp) => {
        this.wispPos(wp, t);
        const pulse = 0.55 + 0.45 * Math.sin(t * wp.speed * 2.2 + wp.phase * 3);
        const a = wp.life * pulse * (0.35 + this.energy * 0.3) * mood;
        const size = (14 + 10 * pulse) * wp.size;
        drawSprite(ctx, this.blobTeal, this.tmp.x - size, this.tmp.y - size, size * 2, size * 2, a);
        drawSprite(ctx, this.blobTeal, this.tmp.x - 3, this.tmp.y - 3, 6, 6, Math.min(1, a * 2));
      });
      ctx.restore();
    }
  }

  drawFront(): void {
    const ctx = this.frontCtx;
    if (!ctx) return;
    const env = this.lastEnv;
    const w = this.w;
    const h = this.h;
    const t = this.time;
    const tf = tierFrac(env?.tier ?? 'high');
    const mood = clamp(this.intensity, 0.5, 1.35);

    // ground fog, kept thin because this canvas sits above the interface
    const fogH = Math.min(70, h * 0.1);
    const fog = ctx.createLinearGradient(0, h - fogH, 0, h);
    fog.addColorStop(0, 'rgba(30,41,59,0)');
    fog.addColorStop(1, `rgba(30,41,59,${(0.3 * mood).toFixed(3)})`);
    ctx.fillStyle = fog;
    ctx.fillRect(0, h - fogH, w, fogH);
    this.drawMist(ctx, 2, t, tf, mood, 0, 1);

    // ledge decorations (high and ultra tiers only, the stage decides via env.ledgeDecorations)
    if (env?.ledgeDecorations && env.ledges.length > 0) {
      const n = Math.min(env.ledges.length, 6);
      ctx.strokeStyle = 'rgba(203,213,225,0.26)';
      ctx.lineWidth = 1;
      for (let i = 0; i < n; i++) {
        const ledge = env.ledges[i];
        this.drawCobweb(ctx, ledge.x1, ledge.y, 1, 20);
        if (i % 2 === 0) this.drawCobweb(ctx, ledge.x2, ledge.y, -1, 16);
        if (i === 0) this.drawHangingBat(ctx, ledge.x2 - 26, ledge.y, t);
        if (i === 1) this.drawSpider(ctx, ledge.x1 + (ledge.x2 - ledge.x1) * 0.35, ledge.y, t);
      }
    }

    // mascot bat companion, with a faint indigo aura and a short afterimage trail
    const c = this.comp;
    if (c.alpha > 0.03) {
      const pos = (tt: number) => ({
        x: c.x + Math.cos(tt * 3.8) * 34,
        y: c.y - 26 + Math.sin(tt * 5.2) * 10,
      });
      const p = pos(t);
      drawSprite(ctx, this.blobIndigo, p.x - 28, p.y - 28, 56, 56, 0.5 * c.alpha);
      for (let i = 3; i >= 1; i--) {
        const g = pos(t - i * 0.05);
        drawBat(ctx, g.x, g.y, 1.3, Math.sin((t - i * 0.05) * 20), `rgba(165,180,252,${(0.13 * c.alpha * (4 - i)).toFixed(3)})`, null);
      }
      drawBat(ctx, p.x, p.y, 1.3, Math.sin(t * 20), `rgba(226,232,240,${(0.92 * c.alpha).toFixed(3)})`, `rgba(129,140,248,${(0.8 * c.alpha).toFixed(3)})`);
    }
  }

  private drawCobweb(ctx: Ctx, x: number, y: number, dir: number, size: number): void {
    const angles = [0, 0.4, 0.8, 1.2, Math.PI / 2];
    ctx.beginPath();
    for (const a of angles) {
      ctx.moveTo(x, y);
      ctx.lineTo(x + dir * Math.cos(a) * size, y + Math.sin(a) * size);
    }
    for (const r of [0.38, 0.68, 1]) {
      for (let i = 0; i < angles.length - 1; i++) {
        const x1 = x + dir * Math.cos(angles[i]) * size * r;
        const y1 = y + Math.sin(angles[i]) * size * r;
        const x2 = x + dir * Math.cos(angles[i + 1]) * size * r;
        const y2 = y + Math.sin(angles[i + 1]) * size * r;
        if (i === 0) ctx.moveTo(x1, y1);
        // each strand sags a little toward the corner, like real silk
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        ctx.quadraticCurveTo(mx + (x - mx) * 0.22, my + (y - my) * 0.22, x2, y2);
      }
    }
    ctx.stroke();
  }

  private drawHangingBat(ctx: Ctx, x: number, y: number, t: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(t * 0.9) * 0.06);
    ctx.fillStyle = 'rgba(15,23,42,0.92)';
    ctx.strokeStyle = 'rgba(148,163,184,0.35)';
    ctx.lineWidth = 0.8;
    // folded wings wrapped around the body
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.quadraticCurveTo(-7, 8, 0, 17);
    ctx.quadraticCurveTo(7, 8, 0, 1);
    ctx.fill();
    ctx.stroke();
    // head and ears (it hangs upside down, so the head is at the bottom)
    ctx.beginPath();
    ctx.arc(0, 18, 2.4, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-2.2, 19);
    ctx.lineTo(-3, 23);
    ctx.lineTo(-0.6, 20.4);
    ctx.moveTo(2.2, 19);
    ctx.lineTo(3, 23);
    ctx.lineTo(0.6, 20.4);
    ctx.fill();
    // eyes open now and then
    if (Math.sin(t * 0.35) > 0.55) {
      ctx.fillStyle = 'rgba(248,113,113,0.85)';
      ctx.fillRect(-1.6, 17.6, 1, 1);
      ctx.fillRect(0.6, 17.6, 1, 1);
    }
    ctx.restore();
  }

  private drawSpider(ctx: Ctx, x: number, y: number, t: number): void {
    const len = 16 + Math.sin(t * 0.7) * 5;
    ctx.strokeStyle = 'rgba(203,213,225,0.25)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + len);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(148,163,184,0.45)';
    ctx.beginPath();
    for (const d of [-1, 1]) {
      ctx.moveTo(x, y + len);
      ctx.lineTo(x + d * 3.2, y + len - 1.6);
      ctx.lineTo(x + d * 4.4, y + len + 1.8);
      ctx.moveTo(x, y + len);
      ctx.lineTo(x + d * 3, y + len + 1.4);
      ctx.lineTo(x + d * 3.6, y + len + 3.6);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(15,23,42,0.95)';
    ctx.beginPath();
    ctx.arc(x, y + len, 1.8, 0, TAU);
    ctx.fill();
  }
}