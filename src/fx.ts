import { prefs } from './prefs';
import type { Armor } from './armor';
import { type Box, type Rect, toVideo } from './geometry';
import { clamp, Spring } from './spring';
import type { Point, Rig } from './weapons/rig';
import type { WeaponId } from './weapons/models';

type Rgb = [number, number, number];
const CYAN: Rgb = [40, 200, 255];
const ICE: Rgb = [170, 235, 255];
const FOE: Rgb = [255, 74, 22];
const EMBER: Rgb = [255, 150, 60];
const STEAM: Rgb = [190, 205, 215];

const rgba = ([r, g, b]: Rgb, a: number) => `rgba(${r},${g},${b},${a})`;
const rnd = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const out3 = (t: number) => 1 - (1 - t) ** 3;
const TAU = Math.PI * 2;

/** Pre-rendered light: white-hot centre falling off into colour. */
function sprite(color: Rgb, hot: number) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const l = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  if (hot) l.addColorStop(0, `rgba(255,255,255,${hot})`);
  l.addColorStop(hot ? 0.16 : 0, rgba(color, hot ? 0.8 : 0.5));
  l.addColorStop(0.45, rgba(color, 0.2));
  l.addColorStop(1, rgba(color, 0));
  g.fillStyle = l;
  g.fillRect(0, 0, 128, 128);
  return c;
}

/** Billowing puff with uneven edges. */
function puff(color: Rgb) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 16; i++) {
    const a = Math.random() * TAU;
    const d = Math.random() * 26;
    const [x, y, r] = [64 + Math.cos(a) * d, 64 + Math.sin(a) * d, rnd(16, 34)];
    const l = g.createRadialGradient(x, y, 0, x, y, r);
    l.addColorStop(0, rgba(color, 0.16));
    l.addColorStop(1, rgba(color, 0));
    g.fillStyle = l;
    g.fillRect(0, 0, 128, 128);
  }
  return c;
}

/**
 * A place on the detected person, stored relative to the box so effects follow and scale with them.
 */
interface Anchor { u: number; v: number; w: number }
interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; color: Rgb; drag: number; fall: number; on: boolean }
interface Smoke { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; grow: number; spin: number; alpha: number; img: HTMLCanvasElement }
interface Shot { kind: WeaponId; from: Point; age: number; done: boolean; seed: number }
interface Flash { kind: WeaponId; age: number; seed: number }
interface Shield { age: number; at: Anchor; size: number; reach: number; cells: { x: number; y: number; d: number }[] }
interface Shard { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; tilt: number; spin: number; flip: number }
interface Label { text: string; age: number; dx: number; at: Anchor; big: boolean }
interface Dissolve { age: number; box: Box; cols: number; rows: number; cells: { c: number; r: number; color: string; delay: number; dx: number; dy: number }[] }

const SHOT_LIFE: Record<WeaponId, number> = { pulse: 0.09, plasma: 0.17, rail: 0.4, siege: 0.21 };

/**
 * All 2D light, energy and particle effects, drawn over the camera and the weapon.
 * Purely visual: nothing here decides whether a shot hits.
 */
export class Effects {
  private readonly g: CanvasRenderingContext2D;
  private readonly glow = { cyan: sprite(CYAN, 1), foe: sprite(FOE, 1), ember: sprite(EMBER, 0.9), wash: sprite(CYAN, 0), washFoe: sprite(FOE, 0) };
  private readonly smokeImg = puff(STEAM);
  private readonly tiny = document.createElement('canvas');
  private w = 1;
  private h = 1;
  private density = 1;
  private time = 0;
  private slow = 0;

  // Smoothed target box: springs toward each detection, leading it slightly to hide detection delay.
  private goal: Box | null = null;
  private seenAt = 0;
  private lockAge = 9;
  private lost = 9;
  private vx = 0;
  private vy = 0;
  private readonly box = { x: new Spring(260, 30), y: new Spring(260, 30), w: new Spring(150, 24), h: new Spring(150, 24) };

  private shots: Shot[] = [];
  private flashes: Flash[] = [];
  private sparks: Spark[] = [];
  private smoke: Smoke[] = [];
  private shields: Shield[] = [];
  private shards: Shard[] = [];
  private labels: Label[] = [];
  private rings: { age: number; life: number; reach: number; color: Rgb; at: Anchor }[] = [];
  private dissolves: Dissolve[] = [];
  private cracks: Point[][] = [];
  private mark = { age: 9, strong: false };
  private wash = { age: 9, color: CYAN };
  private hurtAge = 9;
  private bolts: Point[][] = [];
  private shimmer = 0;
  private steam = 0;
  private side = 1;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly video?: HTMLVideoElement) {
    this.g = canvas.getContext('2d')!;
  }

  resize(w: number, h: number) {
    const r = Math.min(devicePixelRatio, this.density < 1 ? 1.25 : 2);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * r);
    this.canvas.height = Math.round(h * r);
    this.g.setTransform(r, 0, 0, r, 0, 0);
  }

  /** Fewer particles and pixels when the phone cannot keep up. */
  setQuality(level: number) {
    this.density = [1, 0.55, 0.4][Math.min(level, 2)];
    this.resize(this.w, this.h);
  }

  clear() {
    this.g.clearRect(0, 0, this.w, this.h);
    this.goal = null;
    this.lost = 9;
    this.shots = [];
    this.flashes = [];
    this.sparks = [];
    this.smoke = [];
    this.shields = [];
    this.shards = [];
    this.labels = [];
    this.rings = [];
    this.dissolves = [];
    this.cracks = [];
    this.mark.age = this.wash.age = this.hurtAge = 9;
    this.shimmer = this.slow = 0;
    this.armor?.clear();
    this.dark = this.lava = false;
    this.lavaUp = 0;
  }

  // ---------- Target following ----------

  track(b: Box | null) {
    const now = performance.now();
    if (b) {
      const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      const s = this.box;
      if (!this.goal && this.lost > 0.35) {
        s.x.x = c.x;
        s.y.x = c.y;
        s.w.x = b.w;
        s.h.x = b.h;
        s.x.v = s.y.v = s.w.v = s.h.v = this.vx = this.vy = 0;
        this.lockAge = 0;
      } else if (this.goal) {
        const dt = Math.max(0.03, (now - this.seenAt) / 1000);
        this.vx += ((c.x - this.goal.x - this.goal.w / 2) / dt - this.vx) * 0.4;
        this.vy += ((c.y - this.goal.y - this.goal.h / 2) / dt - this.vy) * 0.4;
      }
      this.seenAt = now;
    }
    this.goal = b;
  }

  private follow(dt: number) {
    if (!this.goal) {
      this.lost += dt;
      return;
    }
    this.lost = 0;
    this.lockAge += dt;
    const lead = Math.min(0.1, (performance.now() - this.seenAt) / 1000);
    this.box.x.step(dt, this.goal.x + this.goal.w / 2 + clamp(this.vx * lead, -40, 40));
    this.box.y.step(dt, this.goal.y + this.goal.h / 2 + clamp(this.vy * lead, -40, 40));
    this.box.w.step(dt, this.goal.w);
    this.box.h.step(dt, this.goal.h);
  }

  /** Pins the crosshair position to the person. */
  private pin(): Anchor {
    const { x, y, w, h } = this.box;
    return { u: (this.w / 2 - x.x) / w.x, v: (this.h / 2 - y.x) / h.x, w: w.x };
  }
  private place(a: Anchor) {
    const { x, y, w, h } = this.box;
    return { x: x.x + a.u * w.x, y: y.x + a.v * h.x, k: clamp(w.x / a.w, 0.5, 2) };
  }

  // ---------- Events ----------

  fire(kind: WeaponId, from: Point) {
    const seed = Math.random();
    this.flashes.push({ kind, age: 0, seed });
    this.shots.push({ kind, from, age: 0, done: false, seed });
    this.shimmer = 1;
    const heavy = kind === 'plasma' || kind === 'siege';
    this.spray(from, heavy ? 16 : 10, 420, kind === 'rail' ? ICE : kind === 'siege' ? FOE : CYAN, 0.32, false, -Math.PI / 2 - 0.5, 1.5);
    this.spray(from, heavy ? 8 : 5, 300, EMBER, 0.5, false, -Math.PI / 2, 2.4);
    for (let i = 0; i < (heavy ? 6 : 3); i++) this.puffAt(from, heavy ? 34 : 20, heavy ? 0.55 : 0.36);
  }

  impact(b: Box, damage: number, kind: WeaponId) {
    if (!this.goal) this.track(b);
    const at = this.pin();
    this.shots.forEach((s) => (s.done = true));
    this.mark = { age: 0, strong: false };
    this.wash = { age: 0, color: CYAN };
    const w = this.box.w.x;
    const h = this.box.h.x;
    const rx = Math.min(w * 0.6, this.w * 0.55);
    const ry = Math.min(h * 0.54, this.h * 0.42);
    const size = clamp(Math.max(rx, ry) / 9, 7, 22);
    const cx = -at.u * w;
    const cy = clamp(-at.v * h, -ry * 0.85, ry * 0.85);
    const cells: Shield['cells'] = [];
    const [sx, sy] = [size * 1.5, size * Math.sqrt(3)];
    for (let i = -Math.ceil(rx / sx); i <= rx / sx; i++)
      for (let j = -Math.ceil(ry / sy); j <= ry / sy; j++) {
        const x = cx + i * sx;
        const y = cy + (j + (i & 1) / 2) * sy;
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) cells.push({ x, y, d: Math.hypot(x, y) });
      }
    this.shields = this.shields.slice(-1);
    this.shields.push({ age: 0, at, size, reach: Math.max(60, ...cells.map((c) => c.d)), cells });
    const c = { x: this.w / 2, y: this.h / 2 };
    const n = kind === 'siege' ? 2 : kind === 'plasma' ? 1.5 : 1;
    if (kind === 'siege') this.rings.push({ age: 0, life: 0.45, reach: Math.max(w, h) * 0.7, color: FOE, at });
    this.spray(c, 20 * n, 640, FOE, 0.55, true);
    this.spray(c, 12 * n, 780, ICE, 0.4, true);
    this.spray(c, 8, 320, EMBER, 0.8, true);
    this.side = -this.side;
    this.labels.push({ text: String(damage), age: 0, dx: this.side * rnd(26, 46), at, big: false });
  }

  miss() {
    this.shots.forEach((s) => (s.done = true));
    const c = { x: this.w / 2, y: this.h / 2 };
    this.spray(c, 7, 230, EMBER, 0.35, false);
    this.puffAt(c, 14, 0.3);
  }

  /** The enemy's shield gives way. */
  shieldBreak() {
    const at = this.pin();
    const w = this.box.w.x;
    const h = this.box.h.x;
    this.mark = { age: 0, strong: true };
    this.wash = { age: 0, color: FOE };
    this.rings.push({ age: 0, life: 0.5, reach: Math.max(w, h) * 0.75, color: FOE, at });
    const n = Math.round(46 * this.density);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd(-0.2, 0.2);
      const r = Math.sqrt(Math.random());
      const v = rnd(180, 620);
      this.shards.push({ x: Math.cos(a) * r * w * 0.45, y: Math.sin(a) * r * h * 0.42, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, age: 0, life: rnd(0.6, 1.15), size: rnd(8, 24), tilt: Math.random() * TAU, spin: rnd(-9, 9), flip: rnd(4, 13) });
    }
    this.cracks = Array.from({ length: 11 }, (_, i) => {
      let a = (i / 11) * TAU + rnd(-0.2, 0.2);
      let p = { x: 0, y: 0 };
      return Array.from({ length: 6 }, () => {
        const q = p;
        a += rnd(-0.45, 0.45);
        p = { x: p.x + (Math.cos(a) * w) / 9, y: p.y + (Math.sin(a) * h) / 10 };
        return q;
      });
    });
    this.crackAge = 0;
    this.crackAt = at;
  }
  private crackAge = 9;
  private crackAt: Anchor = { u: 0, v: 0, w: 1 };

  /** The person's image breaks into rising light. Slow motion applies to these effects only. */
  eliminate() {
    const { x, y, w, h } = this.box;
    const b = { x: x.x - w.x / 2, y: y.x - h.x / 2, w: w.x, h: h.x, score: 1 };
    const at: Anchor = { u: 0, v: 0, w: w.x };
    this.shieldBreak();
    this.slow = 0.75;
    this.rings.push({ age: 0, life: 0.95, reach: Math.max(this.w, this.h) * 0.75, color: CYAN, at }, { age: -0.1, life: 0.8, reach: this.w * 0.7, color: ICE, at });
    const cols = 18;
    const rows = Math.max(8, Math.min(44, Math.round((cols * b.h) / b.w)));
    // Colours come from the live frame; the tiny copy exists only in memory for this effect.
    let px: Uint8ClampedArray | null = null;
    const v = this.video;
    if (v?.videoWidth) {
      this.tiny.width = cols;
      this.tiny.height = rows;
      const t = this.tiny.getContext('2d', { willReadFrequently: true })!;
      const s: Rect = toVideo(b, this.w, this.h, v.videoWidth, v.videoHeight);
      t.drawImage(v, s.x, s.y, s.w, s.h, 0, 0, cols, rows);
      px = t.getImageData(0, 0, cols, rows).data;
    }
    const cells: Dissolve['cells'] = [];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const [nx, ny] = [(c + 0.5) / cols - 0.5, (r + 0.5) / rows - 0.5];
        if ((nx / 0.42) ** 2 + (ny / 0.52) ** 2 > 1 || Math.random() > this.density + 0.2) continue;
        const i = (r * cols + c) * 4;
        cells.push({ c, r, color: px ? `rgb(${px[i]},${px[i + 1]},${px[i + 2]})` : '#7d8a92', delay: (1 - r / rows) * 0.35 + Math.random() * 0.3, dx: rnd(-50, 50), dy: rnd(90, 260) });
      }
    this.dissolves.push({ age: 0, box: b, cols, rows, cells });
    this.labels.push({ text: '+1', age: 0, dx: 0, at, big: true });
  }

  hurt() {
    this.hurtAge = 0;
    this.bolts = Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * TAU + Math.random() * 0.6;
      return Array.from({ length: 8 }, (_, s) => {
        const r = 1.06 - s * 0.07;
        const b = a + (Math.random() - 0.5) * 0.2;
        return { x: this.w / 2 + Math.cos(b) * r * this.w * 0.62, y: this.h / 2 + Math.sin(b) * r * this.h * 0.56 };
      });
    });
  }

  private spray(p: Point, n: number, speed: number, color: Rgb, life: number, on: boolean, dir = 0, spread = TAU) {
    for (let i = 0; i < n * this.density; i++) {
      const a = dir + (Math.random() - 0.5) * spread;
      const v = speed * rnd(0.2, 1) ** 1.4;
      this.sparks.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: life * rnd(0.45, 1), size: rnd(0.8, 2.6), color, drag: rnd(2.2, 4.4), fall: 760, on });
    }
  }
  private puffAt(p: Point, size: number, alpha: number) {
    this.smoke.push({ x: p.x + rnd(-4, 4), y: p.y + rnd(-4, 4), vx: rnd(-16, 16), vy: rnd(-70, -26), age: 0, life: rnd(0.6, 1.2), size: size * rnd(0.7, 1.2), grow: size * 2.4, spin: rnd(-1, 1), alpha: alpha * 0.8, img: this.smokeImg });
  }

  // ---------- Drawing ----------

  frame(realDt: number, rig: Rig | null) {
    const { g } = this;
    this.slow = Math.max(0, this.slow - realDt);
    // Ease back to full speed instead of snapping.
    const dt = realDt * (this.slow ? 0.22 + 0.78 * (1 - clamp(this.slow / 0.45)) : 1);
    this.time += dt;
    this.follow(realDt);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, this.w, this.h);
    const muzzle = rig?.muzzle();
    if (muzzle) this.drawShimmer(muzzle, dt, rig!.overheated);
    this.drawLava(dt);
    this.drawArmor(dt);
    this.drawDissolves(dt);
    if (muzzle && rig!.overheated && (this.steam -= dt) < 0) {
      this.steam = 0.07;
      this.puffAt({ x: muzzle.x + 40, y: muzzle.y + 70 }, 20, 0.42);
    }
    this.drawSmoke(dt);
    g.globalCompositeOperation = 'lighter';
    this.drawWash(dt);
    this.drawShields(dt);
    this.drawCracks(dt);
    this.drawRings(dt);
    if (muzzle) this.drawArcs(rig!);
    this.drawShots(dt, muzzle);
    if (muzzle) this.drawFlashes(dt, muzzle);
    this.drawSparks(dt);
    this.drawShards(dt);
    g.globalCompositeOperation = 'source-over';
    this.drawTarget();
    this.drawLabels(dt);
    this.drawMark(realDt);
    this.drawHurt(realDt);
  }

  private light(img: HTMLCanvasElement, x: number, y: number, r: number, a: number, squash = 1) {
    if (a <= 0.004 || r <= 0) return;
    this.g.globalAlpha = Math.min(1, a);
    this.g.drawImage(img, x - r, y - r * squash, r * 2, r * 2 * squash);
  }

  /** Bends the live camera image above the hot barrel. */
  private drawShimmer(m: Point, dt: number, hot: boolean) {
    this.shimmer = Math.max(hot ? 0.75 : 0, this.shimmer - dt * 1.5);
    const v = this.video;
    if (this.shimmer < 0.05 || !v?.videoWidth || v.readyState < 2) return;
    const { g } = this;
    const [width, rows, step] = [86, 20, 6];
    for (let i = 0; i < rows; i++) {
      const y = m.y - 6 - i * step;
      const fade = Math.sin(((i + 0.5) / rows) * Math.PI);
      const wave = Math.sin(this.time * 26 + i * 0.95) * 3.4 + Math.sin(this.time * 41 + i * 0.5) * 1.6;
      const half = (width / 2) * (0.35 + 0.65 * fade);
      const src = toVideo({ x: m.x - half + wave * this.shimmer, y: y - step + 1.5, w: half * 2, h: step }, this.w, this.h, v.videoWidth, v.videoHeight);
      if (src.x < 0 || src.y < 0) continue;
      g.globalAlpha = this.shimmer * fade * 0.8;
      g.drawImage(v, src.x, src.y, src.w, src.h, m.x - half, y - step, half * 2, step + 0.5);
    }
  }

  private drawSmoke(dt: number) {
    const { g } = this;
    this.smoke = this.smoke.filter((s) => (s.age += dt) < s.life).slice(-40);
    for (const s of this.smoke) {
      const t = s.age / s.life;
      s.x += s.vx * dt + Math.sin(this.time * 3 + s.spin * 9) * 9 * dt;
      s.y += s.vy * dt;
      s.vy *= 1 - 0.8 * dt;
      const r = s.size + s.grow * out3(t);
      g.save();
      g.translate(s.x, s.y);
      g.rotate(s.spin * (1 + t * 1.6));
      g.globalAlpha = s.alpha * Math.min(1, t * 8) * (1 - t) ** 1.5;
      g.drawImage(s.img, -r, -r, r * 2, r * 2);
      g.restore();
    }
  }

  private drawFlashes(dt: number, m: Point) {
    const { g } = this;
    this.flashes = this.flashes.filter((f) => (f.age += dt) < 0.17);
    for (const f of this.flashes) {
      const t = f.age / 0.17;
      const k = (1 - t) ** 2;
      const siege = f.kind === 'siege';
      const [hue, core, wash] = siege ? [FOE, this.glow.foe, this.glow.washFoe] : [CYAN, this.glow.cyan, this.glow.wash];
      const big = siege ? 2.1 : f.kind === 'plasma' ? 1.5 : f.kind === 'rail' ? 1.15 : 1;
      // Layers: wide bloom, coloured body, white core, star streaks, pressure ring.
      if (!prefs.lessFlash) this.light(wash, m.x, m.y, 170 * big, k * 0.9);
      this.light(core, m.x, m.y, (44 + 34 * t) * big, k * 1.2);
      this.light(core, m.x, m.y, 20 * big, k * 2);
      const spikes = f.kind === 'pulse' ? 5 : f.kind === 'rail' ? 2 : 8;
      g.save();
      g.translate(m.x, m.y);
      g.rotate(f.kind === 'rail' ? 0 : f.seed * TAU);
      for (let i = 0; i < spikes; i++) {
        g.rotate(TAU / spikes);
        const l = (f.kind === 'rail' ? 150 : 62) * big * (0.55 + 0.45 * Math.abs(Math.sin(f.seed * 40 + i * 2.1))) * (0.7 + 0.5 * t);
        const s = g.createLinearGradient(0, 0, l, 0);
        s.addColorStop(0, '#ffffff');
        s.addColorStop(0.35, rgba(hue, 0.8));
        s.addColorStop(1, rgba(hue, 0));
        g.fillStyle = s;
        g.globalAlpha = k;
        g.beginPath();
        g.moveTo(0, -5 * k * big);
        g.quadraticCurveTo(l * 0.3, -1.5, l, 0);
        g.quadraticCurveTo(l * 0.3, 1.5, 0, 5 * k * big);
        g.fill();
      }
      g.restore();
      g.globalAlpha = k * 0.8;
      g.strokeStyle = rgba(ICE, 1);
      g.lineWidth = 3 * k + 0.4;
      g.beginPath();
      g.arc(m.x, m.y, (10 + 58 * out3(t)) * big, 0, TAU);
      g.stroke();
    }
  }

  private drawShots(dt: number, muzzle?: Point) {
    const { g } = this;
    const end = { x: this.w / 2, y: this.h / 2 };
    this.shots = this.shots.filter((s) => {
      s.age += dt;
      // The hit result is never held back: a projectile still in flight finishes at once.
      if (s.done && s.kind !== 'rail') s.age += SHOT_LIFE[s.kind] * 0.5;
      return s.age < SHOT_LIFE[s.kind] * 1.7;
    });
    g.lineCap = 'round';
    const line = (a: Point, b: Point, width: number, color: string, alpha: number) => {
      g.globalAlpha = clamp(alpha);
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    };
    for (const s of this.shots) {
      const t = s.age / SHOT_LIFE[s.kind];
      const at = (k: number) => ({ x: s.from.x + (end.x - s.from.x) * k, y: s.from.y + (end.y - s.from.y) * k });
      if (s.kind === 'pulse') {
        const a = at(clamp(t - 0.55));
        const b = at(clamp(t * 1.1));
        const thin = 1 - clamp(t) * 0.65;
        const fade = 1 - clamp(t - 1) * 1.6;
        line(a, b, 20 * thin, rgba(CYAN, 1), 0.2 * fade);
        line(a, b, 9 * thin, rgba(CYAN, 1), 0.75 * fade);
        line(a, b, 3.4 * thin, '#ffffff', fade);
        this.light(this.glow.cyan, b.x, b.y, 24 * thin, fade);
      } else if (s.kind !== 'rail') {
        const p = clamp(t) ** 0.85;
        const [size, core, wash] = s.kind === 'siege' ? [1.7, this.glow.foe, this.glow.washFoe] : [1, this.glow.cyan, this.glow.wash];
        const fade = 1 - clamp((t - 1) * 1.6);
        for (let i = 7; i >= 0; i--) {
          const q = at(Math.max(0, p - i * 0.055));
          const r = size * (30 - i * 2.6) * (1 - p * 0.55);
          const a = this.time * 44 + i * 0.9 + s.seed * 6;
          this.light(core, q.x + Math.cos(a) * i * 1.7, q.y + Math.sin(a) * i * 1.7, r, (1 - i / 8) * 0.75 * fade);
        }
        const h = at(p);
        this.light(wash, h.x, h.y, size * 90 * (1 - p * 0.5), 0.8 * fade);
        this.light(core, h.x, h.y, size * 17 * (1 - p * 0.5), 1.4 * fade);
      } else {
        const from = muzzle ?? s.from;
        const k = (1 - clamp(t / 1.7)) ** 2;
        line(from, end, 30 * k, rgba(CYAN, 1), 0.2 * k);
        line(from, end, 11 * k, rgba(CYAN, 1), 0.7 * k);
        line(from, end, 4.5 * k + 0.5, '#ffffff', k * 1.3);
        // Ionised helix that unwinds and drifts apart.
        const [dx, dy] = [end.x - from.x, end.y - from.y];
        const len = Math.hypot(dx, dy) || 1;
        for (const phase of [0, Math.PI]) {
          g.beginPath();
          for (let i = 0; i <= 46; i++) {
            const q = i / 46;
            const r = Math.sin(q * 30 + phase - s.age * 16) * (5 + 34 * out3(clamp(t / 1.7))) * (1 - q * 0.75);
            g.lineTo(from.x + dx * q - (dy / len) * r, from.y + dy * q + (dx / len) * r);
          }
          g.globalAlpha = k * 0.85;
          g.strokeStyle = rgba(ICE, 1);
          g.lineWidth = 1.5;
          g.stroke();
        }
      }
    }
    g.lineCap = 'butt';
  }

  private jag(a: Point, b: Point, amount: number, n: number) {
    const { g } = this;
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const len = Math.hypot(dx, dy) || 1;
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const o = i && i < n ? (Math.random() - 0.5) * amount : 0;
      g.lineTo(a.x + dx * t - (dy / len) * o, a.y + dy * t + (dx / len) * o);
    }
  }

  /** Electricity between the rail rifle's open rails. */
  private drawArcs(rig: Rig) {
    const { g } = this;
    const { power, pairs } = rig.arcs();
    pairs.forEach(([a, b], i) => {
      const next = pairs[(i + 1) % pairs.length];
      if (Math.random() > power * 0.6) return;
      const end = Math.random() < 0.5 && i < pairs.length - 1 ? next[1] : b;
      this.jag(a, end, 13, 6);
      g.globalAlpha = 0.5 * power;
      g.strokeStyle = rgba(CYAN, 1);
      g.lineWidth = 4;
      g.stroke();
      g.globalAlpha = power;
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.2;
      g.stroke();
      this.light(this.glow.cyan, a.x, a.y, 13, 0.7 * power);
    });
  }

  /** The hit briefly lights the whole person. */
  private drawWash(dt: number) {
    this.wash.age += dt;
    const t = this.wash.age / 0.3;
    if (t >= 1 || this.lost > 0.5 || prefs.lessFlash) return;
    const b = this.box;
    const k = (1 - t) ** 2;
    this.light(this.wash.color === FOE ? this.glow.washFoe : this.glow.wash, b.x.x, b.y.x, b.w.x * 0.72, k, clamp(b.h.x / b.w.x, 0.6, 2.4));
  }

  private hex(x: number, y: number, r: number, turn = 0, squash = 1) {
    const { g } = this;
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const [px, py] = [Math.cos(a) * r, Math.sin(a) * r * squash];
      g.lineTo(x + px * Math.cos(turn) - py * Math.sin(turn), y + px * Math.sin(turn) + py * Math.cos(turn));
    }
    g.closePath();
  }

  private drawShields(dt: number) {
    const { g } = this;
    this.shields = this.shields.filter((s) => (s.age += dt) < 0.8);
    for (const s of this.shields) {
      const t = s.age / 0.8;
      const p = this.place(s.at);
      const front = s.reach * 1.55 * out3(t);
      for (const c of s.cells) {
        const behind = front - c.d;
        if (behind < 0) continue;
        const heat = Math.max(0, 1 - behind / (s.reach * 0.42));
        // A curved shell: cells near the rim look thinner and brighter.
        const rim = c.d / s.reach;
        const a = (heat * 0.95 + 0.1 + rim * 0.12) * (1 - t) ** 1.4;
        if (a < 0.02) continue;
        this.hex(p.x + c.x * p.k, p.y + c.y * p.k, s.size * p.k * (0.9 + heat * 0.1));
        g.globalAlpha = a * 0.4;
        g.fillStyle = heat > 0.72 ? '#fff1e8' : rgba(FOE, 1);
        g.fill();
        g.globalAlpha = Math.min(1, a);
        g.strokeStyle = heat > 0.55 ? '#ffe2d2' : rgba(FOE, 1);
        g.lineWidth = 1 + heat * 1.4;
        g.stroke();
      }
      const burst = 1 - clamp(t * 4.5);
      this.light(this.glow.wash, p.x, p.y, 190 * p.k, burst);
      this.light(this.glow.foe, p.x, p.y, (34 + 110 * t) * p.k, burst * 0.85);
      this.light(this.glow.cyan, p.x, p.y, 26 * p.k, burst * 1.4);
      this.light(this.glow.cyan, p.x, p.y, 210 * burst, burst * 0.9, 0.06);
      const ring = clamp(t * 2.1);
      g.globalAlpha = (1 - ring) ** 1.3;
      g.strokeStyle = '#ffffff';
      g.lineWidth = 6 * (1 - ring) + 0.6;
      g.beginPath();
      g.arc(p.x, p.y, 12 + out3(ring) * s.reach * 0.95 * p.k, 0, TAU);
      g.stroke();
    }
  }

  private drawCracks(dt: number) {
    this.crackAge += dt;
    const t = this.crackAge / 0.34;
    if (t >= 1) return;
    const { g } = this;
    const p = this.place(this.crackAt);
    for (const [width, color, a] of [[9, rgba(FOE, 1), 0.4], [2.4, '#ffffff', 1]] as const) {
      g.globalAlpha = a * (1 - t);
      g.strokeStyle = color;
      g.lineWidth = width * (1 - t * 0.6);
      for (const path of this.cracks) {
        g.beginPath();
        path.slice(0, 2 + Math.ceil(t * 14)).forEach((q) => g.lineTo(p.x + q.x * p.k, p.y + q.y * p.k));
        g.stroke();
      }
    }
  }

  private drawRings(dt: number) {
    const { g } = this;
    this.rings = this.rings.filter((r) => (r.age += dt) < r.life);
    for (const r of this.rings) {
      if (r.age < 0) continue;
      const t = r.age / r.life;
      const p = this.place(r.at);
      const rad = 10 + r.reach * out3(t);
      const k = (1 - t) ** 1.6;
      const band = g.createRadialGradient(p.x, p.y, Math.max(0, rad - 60 * (1 - t) - 8), p.x, p.y, rad);
      band.addColorStop(0, rgba(r.color, 0));
      band.addColorStop(0.85, rgba(r.color, 0.65));
      band.addColorStop(1, '#ffffff');
      g.globalAlpha = k;
      g.fillStyle = band;
      g.beginPath();
      g.arc(p.x, p.y, rad, 0, TAU);
      g.fill();
    }
  }

  private drawSparks(dt: number) {
    const { g } = this;
    this.sparks = this.sparks.filter((s) => (s.age += dt) < s.life).slice(-190);
    g.lineCap = 'round';
    for (const s of this.sparks) {
      const drag = Math.exp(-s.drag * dt);
      s.vx *= drag;
      s.vy = s.vy * drag + s.fall * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const k = 1 - s.age / s.life;
      const stretch = 0.028;
      const [x, y] = [s.x - s.vx * stretch, s.y - s.vy * stretch];
      g.globalAlpha = k * 0.55;
      g.strokeStyle = rgba(s.color, 1);
      g.lineWidth = s.size * 2.6 * k + 0.4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(s.x, s.y);
      g.stroke();
      // Hot sparks cool from white to their colour.
      g.globalAlpha = Math.min(1, k * 1.5);
      g.strokeStyle = k > 0.45 ? '#ffffff' : rgba(s.color, 1);
      g.lineWidth = s.size * k + 0.3;
      g.stroke();
    }
    g.lineCap = 'butt';
  }

  private drawShards(dt: number) {
    const { g } = this;
    this.shards = this.shards.filter((s) => (s.age += dt) < s.life);
    const p = this.place({ u: 0, v: 0, w: this.box.w.x || 1 });
    for (const s of this.shards) {
      const drag = Math.exp(-1.9 * dt);
      s.vx *= drag;
      s.vy = s.vy * drag + 520 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.tilt += s.spin * dt;
      const k = 1 - s.age / s.life;
      // Tumbling: the fragment narrows and flashes as it turns edge-on.
      const face = Math.cos(s.age * s.flip + s.tilt);
      this.hex(p.x + s.x, p.y + s.y, s.size * (0.6 + 0.4 * k), s.tilt, Math.max(0.08, Math.abs(face)));
      const glint = Math.abs(face) > 0.93;
      g.globalAlpha = k * (glint ? 0.95 : 0.4);
      g.fillStyle = glint ? '#fff3ea' : rgba(FOE, 1);
      g.fill();
      g.globalAlpha = Math.min(1, k * 1.4);
      g.strokeStyle = '#ffd9c4';
      g.lineWidth = 1.3;
      g.stroke();
    }
  }

  private drawDissolves(dt: number) {
    const { g } = this;
    this.dissolves = this.dissolves.filter((d) => (d.age += dt) < 1.5);
    for (const d of this.dissolves) {
      const [cw, ch] = [d.box.w / d.cols, d.box.h / d.rows];
      for (const c of d.cells) {
        const t = clamp((d.age - c.delay) / 0.75);
        if (t >= 1) continue;
        const e = t * t;
        const s = 1 - e;
        const x = d.box.x + c.c * cw + c.dx * e + Math.sin(d.age * 7 + c.r) * 10 * t;
        const y = d.box.y + c.r * ch - c.dy * e;
        const lit = t > 0 ? Math.min(1, t * 5) : clamp(1 - (c.delay - d.age) * 9);
        g.globalAlpha = s;
        g.fillStyle = c.color;
        g.fillRect(x, y, cw * s + 0.6, ch * s + 0.6);
        if (!lit) continue;
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = lit * s;
        g.fillStyle = t < 0.18 ? '#ffffff' : rgba(FOE, 0.85);
        g.fillRect(x, y, cw * s, ch * s);
        g.globalCompositeOperation = 'source-over';
      }
    }
  }

  /** Set while a Titan is in play. Health runs from 1 to 0. */
  armor: Armor | null = null;
  titanHealth = 1;
  private smolder = 0;
  /** Blackout: no tracking marks. */
  dark = false;
  /** Lava floor on or off; the surface rises and sinks smoothly. */
  lava = false;
  private lavaUp = 0;

  private drawLava(dt: number) {
    this.lavaUp = clamp(this.lavaUp + (this.lava ? dt : -dt) * 1.1);
    if (!this.lavaUp) return;
    const { g, w, h, time } = this;
    // Kept low and see-through: the real floor must stay visible while people walk.
    const up = out3(this.lavaUp);
    const top = h * (1 - 0.1 * up);
    const edge = (x: number, lift: number) => top - lift + Math.sin(x / 44 + time * 0.8) * 6 + Math.sin(x / 17 - time * 1.5) * 2.5;
    const heat = g.createLinearGradient(0, top - h * 0.12, 0, h);
    heat.addColorStop(0, 'rgba(255,96,20,0)');
    heat.addColorStop(0.5, `rgba(255,96,20,${0.3 * up})`);
    heat.addColorStop(1, `rgba(255,120,30,${0.62 * up})`);
    g.fillStyle = heat;
    g.fillRect(0, top - h * 0.12, w, h);
    // Cooling crust drifts on the melt, with light in the cracks between the plates.
    for (let row = 0; row < 3; row++) {
      const size = 30 + row * 14;
      const y = top + 14 + row * h * 0.036;
      for (let n = -1; n < w / size + 1; n++) {
        const x = n * size * 1.16 + ((time * (7 + row * 5)) % (size * 1.16)) + (row % 2) * size * 0.5;
        const wob = Math.sin(n * 7.3 + row * 3) * 5;
        g.beginPath();
        for (const [px, py] of [[-0.5, -0.1], [-0.22, -0.42], [0.2, -0.36], [0.5, 0.02], [0.28, 0.4], [-0.3, 0.38]]) g.lineTo(x + px * size + wob, y + py * size * 0.62 + Math.sin(time + n) * 1.5);
        g.closePath();
        g.fillStyle = `rgba(38,12,8,${0.62 * up})`;
        g.fill();
        g.strokeStyle = `rgba(255,170,70,${(0.45 + 0.25 * Math.sin(time * 2 + n * 2)) * up})`;
        g.lineWidth = 1.6;
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'lighter';
    for (const [width, alpha] of [[14, 0.16], [6, 0.35], [2, 0.95]]) {
      g.beginPath();
      for (let x = 0; x <= w + 10; x += 10) g.lineTo(x, edge(x, 0));
      g.strokeStyle = `rgba(255,${width > 5 ? 90 : 205},${width > 5 ? 20 : 120},${alpha * up})`;
      g.lineWidth = width;
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    if (this.lava && Math.random() < dt * 14 * this.density) this.spray({ x: Math.random() * w, y: top + 10 }, 2, 260, EMBER, 1.1, false, -Math.PI / 2, 0.8);
  }

  private drawArmor(dt: number) {
    const at = this.armor?.draw(this.g, dt, this.glow.foe, this.dark);
    this.g.globalAlpha = 1;
    // The more it has suffered, the more it smokes and sparks.
    if (!at || this.titanHealth > 0.6 || (this.smolder -= dt) > 0) return;
    this.smolder = 0.1 + this.titanHealth * 0.4;
    const p = { x: at.x + rnd(-1, 1) * at.u, y: at.y - rnd(0, 0.8) * at.u };
    this.puffAt(p, clamp(at.u * 0.4, 8, 34), 0.5);
    if (this.titanHealth < 0.35) this.spray(p, 6, 240, EMBER, 0.6, false);
  }

  private drawTarget() {
    if (!this.goal || this.dark) return;
    const b = this.box;
    const { g } = this;
    const pop = 1 - out3(clamp(this.lockAge / 0.22));
    const m = 6 + pop * 46;
    const [w, h] = [b.w.x + m * 2, b.h.x + m * 2];
    const [x, y] = [b.x.x - w / 2, b.y.x - h / 2];
    const c = Math.min(26, w * 0.2);
    const path = () => {
      g.beginPath();
      for (const [px, py, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
        g.moveTo(px, py + c * sy);
        g.lineTo(px, py + 7 * sy);
        g.lineTo(px + 7 * sx, py);
        g.lineTo(px + c * sx, py);
      }
      g.stroke();
    };
    g.globalAlpha = (1 - pop) * 0.3;
    g.strokeStyle = rgba(FOE, 1);
    g.lineWidth = 9;
    path();
    g.globalAlpha = 1 - pop * 0.8;
    g.lineWidth = 2.2;
    path();
  }

  private drawLabels(dt: number) {
    const { g } = this;
    this.labels = this.labels.filter((l) => (l.age += dt) < (l.big ? 1.3 : 0.95));
    g.textAlign = 'center';
    g.direction = 'ltr';
    for (const l of this.labels) {
      const t = l.age / (l.big ? 1.3 : 0.95);
      const p = this.place(l.at);
      // Quick overshoot, then a slow float.
      const pop = t < 0.12 ? 0.5 + (t / 0.12) * 0.85 : 1 + 0.35 * Math.exp(-(t - 0.12) * 16);
      const y = p.y - (l.big ? 96 : 34) - out3(t) * 78;
      const x = p.x + l.dx * (0.6 + out3(t) * 0.7);
      g.font = `700 ${(l.big ? 58 : 38) * pop}px Titan, sans-serif`;
      g.globalAlpha = Math.min(1, (1 - t) * 2.6);
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(5,9,13,.85)';
      g.lineWidth = 6;
      g.strokeText(l.text, x, y);
      g.fillStyle = l.big ? '#bdf0ff' : t < 0.14 ? '#ffffff' : '#ffb08c';
      g.fillText(l.text, x, y);
    }
  }

  private drawMark(dt: number) {
    this.mark.age += dt;
    const t = this.mark.age / (this.mark.strong ? 0.42 : 0.3);
    if (t >= 1) return;
    const { g } = this;
    const near = 11 + 8 * Math.exp(-t * 7) + (this.mark.strong ? 4 : 0);
    const len = this.mark.strong ? 20 : 14;
    g.lineCap = 'butt';
    g.globalAlpha = 1 - t ** 4;
    for (const [width, color] of [[6.4, 'rgba(4,8,12,.9)'], [3.2, this.mark.strong ? '#ff6a2e' : '#ffffff']] as const) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        g.moveTo(this.w / 2 + sx * near, this.h / 2 + sy * near);
        g.lineTo(this.w / 2 + sx * (near + len), this.h / 2 + sy * (near + len));
      }
      g.stroke();
    }
  }

  private drawHurt(dt: number) {
    this.hurtAge += dt;
    const t = this.hurtAge / 0.65;
    if (t >= 1) return;
    const { g, w, h } = this;
    const k = (1 - t) ** 1.3 * (prefs.lessFlash ? 0.45 : 1);
    const r = Math.hypot(w, h) / 2;
    const v = g.createRadialGradient(w / 2, h / 2, r * (0.34 + t * 0.4), w / 2, h / 2, r);
    v.addColorStop(0, rgba(FOE, 0));
    v.addColorStop(0.7, rgba(FOE, 0.55));
    v.addColorStop(1, rgba(EMBER, 1));
    g.globalAlpha = k;
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    if (prefs.lessFlash) return void (g.globalCompositeOperation = 'source-over');
    // Own shield flaring at the screen edges.
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * TAU;
      const q = 1.02 - 0.17 * ((i * 7) % 3) * 0.5;
      this.hex(w / 2 + Math.cos(a) * w * 0.56 * q, h / 2 + Math.sin(a) * h * 0.53 * q, 24);
      g.globalAlpha = k * (0.25 + 0.5 * ((i * 13) % 5) / 5);
      g.strokeStyle = '#ffb48f';
      g.lineWidth = 1.4;
      g.stroke();
    }
    for (const path of this.bolts)
      for (const [width, color, a] of [[7, rgba(FOE, 1), 0.5], [1.8, '#ffffff', 1]] as const) {
        g.globalAlpha = k * a;
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        path.forEach((p, i) => g.lineTo(p.x + (Math.random() - 0.5) * (i ? 10 * k : 0), p.y + (Math.random() - 0.5) * (i ? 10 * k : 0)));
        g.stroke();
      }
    if (t < 0.35)
      for (let i = 0; i < 5; i++) {
        g.globalAlpha = 0.34;
        g.fillStyle = rgba(i % 2 ? FOE : CYAN, 1);
        g.fillRect((Math.random() - 0.3) * w * 0.5, Math.random() * h, w * rnd(0.3, 1), rnd(1.5, 9));
      }
    g.globalCompositeOperation = 'source-over';
  }
}
