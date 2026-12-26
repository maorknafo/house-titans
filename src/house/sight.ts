import type { Layout } from './layout';

type Vec = readonly [x: number, y: number, z: number];
type Box = [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];
const HEIGHT = 2.7;

/** What a shot can pass and what stops it. The server measures the same way (game.clear_line). */
export class Sight {
  private readonly air: Box[];
  private readonly solid: Box[];

  constructor({ rooms, doors, blocks }: Pick<Layout, 'rooms' | 'doors' | 'blocks'>) {
    this.air = [...rooms.map(({ area: [a, b, c, d] }): Box => [a, b, 0, HEIGHT, c, d]), ...doors.map(({ area: [a, b, c, d], height }): Box => [a, b, 0, height, c, d])];
    this.solid = blocks.map(([a, b, c, d, h]) => [a, b, 0, h, c, d]);
  }

  /** How far a line gets before a wall, the floor or furniture stops it. dir has length 1. */
  far(o: Vec, dir: Vec, most = 30): number {
    const spans = this.air.map((b) => within(b, o, dir, 0.02, most)).filter((s) => !!s).sort((a, b) => a[0] - b[0]);
    let at = 0;
    for (const [from, to] of spans) if (from <= at + 1e-6) at = Math.max(at, to);
    for (const b of this.solid) {
      const s = within(b, o, dir, -0.03, most);
      if (s && s[0] < at) at = s[0];
    }
    return at;
  }

  clear(o: Vec, e: Vec): boolean {
    const d: Vec = [e[0] - o[0], e[1] - o[1], e[2] - o[2]];
    const l = Math.hypot(...d);
    return l < 1e-6 || this.far(o, [d[0] / l, d[1] / l, d[2] / l], l) >= l - 1e-6;
  }
}

/** The part of a line inside a box, or null. */
function within(b: Box, o: Vec, d: Vec, pad: number, most: number): [number, number] | null {
  let t0 = 0;
  let t1 = most;
  for (let i = 0; i < 3; i++) {
    const low = b[i * 2] - pad;
    const high = b[i * 2 + 1] + pad;
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < low || o[i] > high) return null;
      continue;
    }
    const p = (low - o[i]) / d[i];
    const q = (high - o[i]) / d[i];
    t0 = Math.max(t0, Math.min(p, q));
    t1 = Math.min(t1, Math.max(p, q));
    if (t0 >= t1) return null;
  }
  return [t0, t1];
}
