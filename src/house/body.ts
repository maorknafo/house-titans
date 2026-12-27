import { clamp } from '../spring';
import type { Area, Layout } from './layout';

const RADIUS = 0.27;
/** Metres a second: a brisk indoor walk. */
const SPEED = 2.7;

/** Where a player stands and looks. Knows walls and furniture, nothing about drawing. */
export class Body {
  x: number;
  z: number;
  yaw: number;
  pitch = -0.08;
  /** Distance walked, for steps and head movement. */
  walked = 0;
  speed = 0;
  /** How much faster than usual. */
  pace = 1;
  private vx = 0;
  private vz = 0;
  private readonly free: Area[];
  private readonly solid: Area[];
  private readonly plan: Pick<Layout, 'rooms' | 'doors' | 'blocks'>;

  constructor(plan: Pick<Layout, 'rooms' | 'doors' | 'blocks' | 'start'>) {
    const r = RADIUS;
    this.plan = plan;
    ({ x: this.x, z: this.z, yaw: this.yaw } = plan.start);
    this.free = [
      ...plan.rooms.map(({ area: [a, b, c, d] }): Area => [a + r, b - r, c + r, d - r]),
      // A doorway is thin one way and wide the other; it reaches into both rooms.
      ...plan.doors.map(({ area: [a, b, c, d] }): Area => (b - a < d - c ? [a - r - 0.01, b + r + 0.01, c + r, d - r] : [a + r, b - r, c - r - 0.01, d + r + 0.01])),
    ];
    this.solid = plan.blocks.map(([a, b, c, d]) => [a - r, b + r, c - r, d + r]);
  }

  fits(x: number, z: number) {
    const inside = ([a, b, c, d]: Area) => x > a && x < b && z > c && z < d;
    return this.free.some(inside) && !this.solid.some(inside);
  }

  /** What the server allows: not inside a wall or furniture, but as close to them as one likes (game.can_stand). */
  stands(x: number, z: number) {
    const inside = ([a, b, c, d]: readonly number[]) => x >= a && x <= b && z >= c && z <= d;
    const { rooms, doors, blocks } = this.plan;
    return (rooms.some((r) => inside(r.area)) || doors.some((r) => inside(r.area))) && !blocks.some(inside);
  }

  put(x: number, z: number, yaw = this.yaw) {
    [this.x, this.z, this.yaw] = [x, z, yaw];
    this.vx = this.vz = this.speed = 0;
  }

  look(dx: number, dy: number) {
    this.yaw -= dx;
    this.pitch = clamp(this.pitch - dy, -1.35, 1.35);
  }

  /** side and ahead are from -1 to 1. */
  move(dt: number, side: number, ahead: number) {
    const len = Math.max(1, Math.hypot(side, ahead));
    const [s, c] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    const tx = ((side * c - ahead * s) / len) * SPEED * this.pace;
    const tz = ((-side * s - ahead * c) / len) * SPEED * this.pace;
    const k = 1 - Math.exp(-dt * 11);
    this.vx += (tx - this.vx) * k;
    this.vz += (tz - this.vz) * k;
    const [ox, oz] = [this.x, this.z];
    // Short steps, one direction at a time: players slide along walls and never pass through thin ones.
    const n = Math.max(1, Math.ceil((Math.hypot(this.vx, this.vz) * dt) / 0.05));
    for (let i = 0; i < n; i++) {
      const x = this.x + (this.vx * dt) / n;
      if (this.fits(x, this.z)) this.x = x;
      else this.vx = 0;
      const z = this.z + (this.vz * dt) / n;
      if (this.fits(this.x, z)) this.z = z;
      else this.vz = 0;
    }
    const went = Math.hypot(this.x - ox, this.z - oz);
    this.walked += went;
    this.speed = dt > 0 ? went / dt / SPEED : 0;
  }
}
