import type { Box } from './geometry';

const CHARGE = '#c6ff3d';
const ENEMY = '#ff3d7f';
const ICE = '#7df3ff';
const BOLT_MS = 90;
const SHIELD_MS = 720;
const HURT_MS = 620;

interface Point { x: number; y: number }
interface Shard extends Point { vx: number; vy: number; born: number; life: number; size: number; color: string }
interface Shield { born: number; dx: number; dy: number; box: Box; cells: { x: number; y: number; d: number }[]; size: number }

/** 2D effects layer: target brackets, bolts, shield shatter and damage taken. */
export class Effects {
  private readonly g: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private target: Box | null = null;
  private goal: Box | null = null;
  private lockAt = 0;
  private bolts: { from: Point; born: number }[] = [];
  private shields: Shield[] = [];
  private shards: Shard[] = [];
  private markAt = -1e9;
  private hurtAt = -1e9;
  private arcs: Point[][] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d')!;
  }

  resize(w: number, h: number) {
    const r = Math.min(devicePixelRatio, 2);
    this.w = w;
    this.h = h;
    this.canvas.width = w * r;
    this.canvas.height = h * r;
    this.g.setTransform(r, 0, 0, r, 0, 0);
  }

  clear() {
    this.goal = this.target = null;
    this.bolts = [];
    this.shields = [];
    this.shards = [];
    this.hurtAt = this.markAt = -1e9;
  }

  track(box: Box | null) {
    if (box && !this.goal) {
      this.lockAt = performance.now();
      this.target = { ...box };
    }
    this.goal = box;
  }

  bolt(from: Point) {
    this.bolts.push({ from, born: performance.now() });
  }

  /** A hexagonal energy shield ripples out over the person from the point of impact. */
  impact(box: Box) {
    const now = performance.now();
    const cx = this.w / 2;
    const cy = this.h / 2;
    this.markAt = now;
    const rx = Math.min(box.w * 0.62, this.w * 0.6);
    const ry = Math.min(box.h * 0.56, this.h * 0.46);
    const bx = box.x + box.w / 2 - cx;
    const by = Math.max(-ry * 0.8, Math.min(ry * 0.8, box.y + box.h / 2 - cy));
    const size = Math.max(9, Math.min(26, Math.max(rx, ry) / 8));
    const cells: Shield['cells'] = [];
    const stepX = size * 1.5;
    const stepY = size * Math.sqrt(3);
    for (let i = -Math.ceil(rx / stepX); i <= rx / stepX; i++)
      for (let j = -Math.ceil(ry / stepY); j <= ry / stepY; j++) {
        const x = bx + i * stepX;
        const y = by + (j + (i & 1) / 2) * stepY;
        if (((x - bx) / rx) ** 2 + ((y - by) / ry) ** 2 <= 1) cells.push({ x, y, d: Math.hypot(x, y) });
      }
    this.shields.push({ born: now, dx: box.x + box.w / 2 - cx, dy: box.y + box.h / 2 - cy, box, cells, size });
    this.burst(30, 620, [CHARGE, '#ffffff', ICE], 720);
  }

  miss() {
    this.burst(7, 190, ['#9dbcc2'], 300);
  }

  hurt() {
    this.hurtAt = performance.now();
    this.arcs = Array.from({ length: 7 }, (_, i) => {
      const a = (i / 7) * Math.PI * 2 + Math.random() * 0.6;
      const path: Point[] = [];
      for (let s = 0; s < 7; s++) {
        const r = 1.05 - s * 0.075;
        const b = a + (Math.random() - 0.5) * 0.22;
        path.push({ x: this.w / 2 + Math.cos(b) * r * this.w * 0.62, y: this.h / 2 + Math.sin(b) * r * this.h * 0.56 });
      }
      return path;
    });
  }

  private burst(n: number, speed: number, colors: string[], life: number) {
    const born = performance.now();
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.25 + Math.random() * 0.75);
      this.shards.push({ x: this.w / 2, y: this.h / 2, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.2, born, life: life * (0.5 + Math.random() / 2), size: 3 + Math.random() * 7, color: colors[i % colors.length] });
    }
  }

  frame(now: number, dt: number) {
    const { g } = this;
    g.clearRect(0, 0, this.w, this.h);
    this.drawTarget(now, dt);
    g.globalCompositeOperation = 'lighter';
    this.drawShields(now);
    this.drawBolts(now);
    this.drawShards(now, dt);
    g.globalCompositeOperation = 'source-over';
    this.drawMark(now);
    this.drawHurt(now);
    g.globalAlpha = 1;
  }

  private drawTarget(now: number, dt: number) {
    if (!this.goal || !this.target) return;
    const t = this.target;
    const k = Math.min(1, dt * 16);
    for (const p of ['x', 'y', 'w', 'h'] as const) t[p] += (this.goal[p] - t[p]) * k;
    const { g } = this;
    const pop = Math.max(0, 1 - (now - this.lockAt) / 180);
    const m = pop * 40;
    const [x, y, w, h] = [t.x - m, t.y - m, t.w + m * 2, t.h + m * 2];
    const c = Math.min(30, w * 0.25);
    g.globalAlpha = 1 - pop * 0.6;
    g.strokeStyle = ENEMY;
    g.lineWidth = 3;
    g.shadowColor = ENEMY;
    g.shadowBlur = 10;
    g.beginPath();
    for (const [px, py, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
      g.moveTo(px, py + c * sy);
      g.lineTo(px, py + 8 * sy);
      g.lineTo(px + 8 * sx, py);
      g.lineTo(px + c * sx, py);
    }
    g.stroke();
    g.shadowBlur = 0;
    g.globalAlpha = 0.28;
    const scan = y + h * ((now / 1400) % 1);
    g.fillStyle = ENEMY;
    g.fillRect(x + 6, scan, w - 12, 2);
    g.globalAlpha = 1;
  }

  private drawBolts(now: number) {
    const { g } = this;
    this.bolts = this.bolts.filter((b) => now - b.born < BOLT_MS + 60);
    for (const { from, born } of this.bolts) {
      const p = Math.min(1, (now - born) / BOLT_MS);
      const tail = Math.max(0, (now - born - 45) / BOLT_MS);
      const at = (k: number) => ({ x: from.x + (this.w / 2 - from.x) * k, y: from.y + (this.h / 2 - from.y) * k });
      const a = at(Math.min(1, tail));
      const b = at(p);
      g.lineCap = 'round';
      for (const [width, color, alpha] of [[22, CHARGE, 0.22], [10, CHARGE, 0.7], [4, '#ffffff', 1]] as const) {
        g.globalAlpha = alpha;
        g.strokeStyle = color;
        // Perspective: the bolt thins as it flies away.
        g.lineWidth = width * (1 - p * 0.6);
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  private drawShields(now: number) {
    const { g } = this;
    this.shields = this.shields.filter((s) => now - s.born < SHIELD_MS);
    for (const s of this.shields) {
      const t = (now - s.born) / SHIELD_MS;
      // Follow the person while the shield fades.
      const live = this.target && this.goal ? this.target : s.box;
      const ox = this.w / 2 + (live.x + live.w / 2 - this.w / 2 - s.dx);
      const oy = this.h / 2 + (live.y + live.h / 2 - this.h / 2 - s.dy);
      const reach = Math.max(...s.cells.map((c) => c.d), 60);
      const front = reach * 1.5 * (1 - (1 - t) ** 2);
      for (const c of s.cells) {
        const behind = front - c.d;
        if (behind < 0) continue;
        const heat = Math.max(0, 1 - behind / (reach * 0.55));
        const alpha = (0.16 + heat * 0.84) * (1 - t) ** 1.2;
        g.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          const r = s.size * (0.9 + heat * 0.12);
          g.lineTo(ox + c.x + Math.cos(a) * r, oy + c.y + Math.sin(a) * r);
        }
        g.closePath();
        g.globalAlpha = alpha * 0.45;
        g.fillStyle = heat > 0.6 ? '#ffffff' : CHARGE;
        g.fill();
        g.globalAlpha = alpha;
        g.strokeStyle = heat > 0.4 ? CHARGE : ICE;
        g.lineWidth = 1.6;
        g.stroke();
      }
      const glow = Math.max(0, 1 - t * 4);
      if (glow) {
        const r = 40 + 150 * t * 4;
        const grad = g.createRadialGradient(ox, oy, 0, ox, oy, r);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.3, CHARGE);
        grad.addColorStop(1, '#c6ff3d00');
        g.globalAlpha = glow;
        g.fillStyle = grad;
        g.fillRect(ox - r, oy - r, r * 2, r * 2);
      }
      const ring = Math.min(1, t * 2);
      g.globalAlpha = (1 - ring) * 0.9;
      g.strokeStyle = '#ffffff';
      g.lineWidth = 7 * (1 - ring) + 1;
      g.beginPath();
      g.arc(ox, oy, 16 + ring * reach, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  private drawShards(now: number, dt: number) {
    const { g } = this;
    this.shards = this.shards.filter((s) => now - s.born < s.life);
    for (const s of this.shards) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 1 - 2.2 * dt;
      s.vy += 620 * dt;
      const k = 1 - (now - s.born) / s.life;
      const a = Math.atan2(s.vy, s.vx);
      const l = s.size * (1 + Math.hypot(s.vx, s.vy) / 160);
      g.globalAlpha = k;
      g.fillStyle = s.color;
      g.beginPath();
      g.moveTo(s.x + Math.cos(a) * l, s.y + Math.sin(a) * l);
      g.lineTo(s.x - Math.sin(a) * s.size * 0.35, s.y + Math.cos(a) * s.size * 0.35);
      g.lineTo(s.x - Math.cos(a) * l, s.y - Math.sin(a) * l);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  private drawMark(now: number) {
    const t = (now - this.markAt) / 300;
    if (t > 1) return;
    const { g } = this;
    const near = 13 + 9 * (1 - (1 - t) ** 3);
    g.globalAlpha = 1 - t ** 3;
    g.lineCap = 'butt';
    for (const [width, color] of [[7, '#04070c'], [4, '#ffffff']] as const) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        g.moveTo(this.w / 2 + sx * near, this.h / 2 + sy * near);
        g.lineTo(this.w / 2 + sx * (near + 15), this.h / 2 + sy * (near + 15));
      }
      g.stroke();
    }
  }

  private drawHurt(now: number) {
    const t = (now - this.hurtAt) / HURT_MS;
    if (t > 1) return;
    const { g, w, h } = this;
    const k = 1 - t;
    const r = Math.hypot(w, h) / 2;
    const v = g.createRadialGradient(w / 2, h / 2, r * (0.3 + t * 0.4), w / 2, h / 2, r);
    v.addColorStop(0, '#ff3d7f00');
    v.addColorStop(1, ENEMY);
    g.globalAlpha = k * 0.85;
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    for (const path of this.arcs) {
      for (const [width, color] of [[7, ENEMY], [2, '#ffffff']] as const) {
        g.globalAlpha = k * (width > 2 ? 0.55 : 1);
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        path.forEach((p, i) => {
          const j = i ? 9 * k : 0;
          g.lineTo(p.x + (Math.random() - 0.5) * j, p.y + (Math.random() - 0.5) * j);
        });
        g.stroke();
      }
    }
    // Signal tearing.
    if (t < 0.45)
      for (let i = 0; i < 6; i++) {
        g.globalAlpha = 0.4;
        g.fillStyle = i % 2 ? ENEMY : ICE;
        g.fillRect((Math.random() - 0.3) * w * 0.5, Math.random() * h, w * (0.3 + Math.random() * 0.7), 2 + Math.random() * 10);
      }
    g.globalCompositeOperation = 'source-over';
  }
}
