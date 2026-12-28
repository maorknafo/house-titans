import { BOT, type Player, type Power, type RoomState, type Server, type ShotResult, type WalkReply } from '../net';
import type { OwnWeapon } from '../weapons/rig';
import { Body } from './body';
import type { Layout } from './layout';
import type { Place } from './link';
import { figure, meets, Sight } from './sight';

export type Level = 'easy' | 'normal' | 'hard';
/**
 * How good a computer player is. `react`: milliseconds from seeing someone to shooting. `off`: how far beside its mark
 * a shot goes, in metres. `pace`: how much longer than needed it waits between shots. `turn`: radians a second.
 * `wits`: how often it hides when hurt, or comes through another door.
 */
const SKILL: Record<Level, { react: number; off: number; pace: number; turn: number; walk: number; hint: number; wits: number }> = {
  easy: { react: 1000, off: 1.15, pace: 2.5, turn: 3, walk: 0.62, hint: 16000, wits: 0.15 },
  normal: { react: 650, off: 0.78, pace: 1.8, turn: 4.5, walk: 0.8, hint: 11000, wits: 0.5 },
  hard: { react: 340, off: 0.46, pace: 1.25, turn: 7, walk: 0.95, hint: 7000, wits: 0.8 },
};
/** The cannon of the Titan is strong enough: in the hands of the computer it is slower and less steady. */
const TITAN = 1.2;
/** The distance each weapon likes. */
const LIKES: Record<OwnWeapon | 'siege', number> = { pulse: 2.4, plasma: 3, rail: 4.2, siege: 3 };
const WEAPONS: OwnWeapon[] = ['pulse', 'plasma', 'rail'];
const EYE = 1.6;
const CELL = 0.16;
const FORGET_MS = 7000;
/** In a power cut. */
const NIGHT = 3;
/** Seen from the corner of the eye. */
const VIEW = 1.05;

const turnTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
type Spot = { x: number; z: number };

/** Ways through one house. */
export class Paths {
  private readonly w: number;
  private readonly h: number;
  private readonly x0: number;
  private readonly z0: number;
  /** 0: no way. Otherwise the cost of a step: dearer beside walls and furniture. */
  private readonly cost: Uint8Array;
  readonly sight: Sight;
  private readonly rooms: Spot[][];

  constructor(readonly plan: Layout) {
    const body = new Body(plan);
    this.sight = new Sight(plan);
    const all = plan.rooms.map((r) => r.area);
    this.x0 = Math.min(...all.map((a) => a[0]));
    this.z0 = Math.min(...all.map((a) => a[2]));
    this.w = Math.ceil((Math.max(...all.map((a) => a[1])) - this.x0) / CELL);
    this.h = Math.ceil((Math.max(...all.map((a) => a[3])) - this.z0) / CELL);
    const fits = new Uint8Array(this.w * this.h);
    for (let i = 0; i < fits.length; i++) {
      const p = this.at(i);
      fits[i] = body.fits(p.x, p.z) ? 1 : 0;
    }
    this.cost = fits.map((v, i) => (!v ? 0 : [1, -1, this.w, -this.w].every((d) => fits[i + d]) ? 2 : 5));
    // Only what can be reached from the door.
    const from = this.near(plan.start);
    const reached = new Set([from]);
    for (const i of reached) for (const d of [1, -1, this.w, -this.w]) if (this.cost[i + d]) reached.add(i + d);
    for (let i = 0; i < fits.length; i++) if (!reached.has(i)) this.cost[i] = 0;
    this.rooms = plan.rooms.map(({ area: [a, b, c, d] }) => [...reached].filter((i) => this.cost[i] === 2).map((i) => this.at(i)).filter((p) => p.x > a && p.x < b && p.z > c && p.z < d));
  }

  private at(i: number): Spot {
    return { x: this.x0 + ((i % this.w) + 0.5) * CELL, z: this.z0 + (Math.floor(i / this.w) + 0.5) * CELL };
  }
  /** The nearest cell one can stand on. */
  private near(p: Spot) {
    const [cx, cz] = [Math.floor((p.x - this.x0) / CELL), Math.floor((p.z - this.z0) / CELL)];
    let best = 0;
    let far = Infinity;
    for (let r = 0; r < 12 && far === Infinity; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const [x, z] = [cx + i, cz + j];
      if (Math.max(Math.abs(i), Math.abs(j)) !== r || x < 0 || z < 0 || x >= this.w || z >= this.h || !this.cost[z * this.w + x]) continue;
      const d = Math.hypot(i, j);
      if (d < far) [far, best] = [d, z * this.w + x];
    }
    return best;
  }

  nearest(p: Spot): [number, number] {
    const { x, z } = this.at(this.near(p));
    return [x, z];
  }

  roomOf(p: Spot) {
    return this.plan.rooms.findIndex(({ area: [a, b, c, d] }) => p.x >= a && p.x <= b && p.z >= c && p.z <= d);
  }
  somewhere(room: number, random: () => number): Spot {
    const list = this.rooms[room]?.length ? this.rooms[room] : this.rooms.find((r) => r.length)!;
    return list[Math.floor(random() * list.length)];
  }

  /** Can one walk straight there? */
  open(body: Body, from: Spot, to: Spot) {
    const n = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.09);
    for (let i = 1; i <= n; i++) if (!body.fits(from.x + ((to.x - from.x) * i) / n, from.z + ((to.z - from.z) * i) / n)) return false;
    return true;
  }

  /** Somewhere close that cannot be seen from there. */
  cover(from: Spot, eye: Spot, random: () => number): Spot | null {
    const all = this.rooms.flat();
    let best: Spot | null = null;
    let cost = 6.5;
    for (let i = 0; i < 60; i++) {
      const p = all[Math.floor(random() * all.length)];
      const d = Math.hypot(p.x - from.x, p.z - from.z) + Math.max(0, 2.5 - Math.hypot(p.x - eye.x, p.z - eye.z)) * 2;
      if (d < cost && !this.sight.clear([eye.x, EYE, eye.z], [p.x, 1.5, p.z])) [cost, best] = [d, p];
    }
    return best;
  }

  /** The corners to walk to, one after another. Past `avoid` only if there is no other way. */
  find(from: Spot, to: Spot, avoid?: Spot): Spot[] {
    const [a, b] = [this.near(from), this.near(to)];
    const best = new Float32Array(this.cost.length).fill(Infinity);
    const back = new Int32Array(this.cost.length).fill(-1);
    // Costs are small whole numbers, so a ring of buckets does the work of a sorted queue.
    const ring: number[][] = Array.from({ length: 16 }, () => []);
    best[a] = 0;
    ring[0].push(a);
    let waiting = 1;
    for (let at = 0; waiting; at++) {
      const bucket = ring[at % 16];
      for (let i = bucket.pop(); i !== undefined; i = bucket.pop()) {
        waiting--;
        if (best[i] !== at) continue;
        if (i === b) {
          waiting = 0;
          break;
        }
        for (const [d, k] of [[1, 2], [-1, 2], [this.w, 2], [-this.w, 2], [this.w + 1, 3], [this.w - 1, 3], [1 - this.w, 3], [-this.w - 1, 3]]) {
          const j = i + d;
          if (!this.cost[j] || (k === 3 && (!this.cost[i + (d > 0 ? this.w : -this.w)] || !this.cost[j - (d > 0 ? this.w : -this.w)]))) continue;
          const p = avoid && this.at(j);
          const c = Math.floor(at + (k * this.cost[j]) / 2 + (p && Math.hypot(p.x - avoid.x, p.z - avoid.z) < 1.2 ? 7 : 0));
          if (c >= best[j]) continue;
          best[j] = c;
          back[j] = i;
          ring[c % 16].push(j);
          waiting++;
        }
      }
    }
    const way: Spot[] = [];
    for (let i = b; i >= 0 && i !== a; i = back[i]) way.push(this.at(i));
    return way.reverse();
  }
}

export interface Seen extends Spot { at: number; since: number; clear: boolean }
interface Told { x: number; z: number; yaw: number; pitch: number; jump: number; shots: number; end: number[] }

/** One computer player. It sees, hears and shoots only as far as a person could, and the server judges it like anyone else. */
export class Bot {
  readonly body: Body;
  jump = -1;
  shots = 0;
  end: number[] = [0, 0, 0];
  weapon: OwnWeapon = 'pulse';
  /** Counts up through every house. */
  private n = Math.floor(Date.now() / 30) % 2 ** 31;
  private readonly seen = new Map<string, Seen>();
  private foe = '';
  private way: Spot[] = [];
  private goal: Spot | null = null;
  private planned = -1e9;
  private side = 1;
  private sideUntil = 0;
  /** Closer or farther than usual, for now. */
  private taste = 0;
  private nextShot = 0;
  private looked = 0;
  private met = 0;
  private sent = -1e9;
  private flying = 0;
  private stuck = 0;
  private wander = 0;
  private wanderAt = 0;
  private spot = { x: 0, z: 0, at: 0 };
  /** Hiding, or changing places, until then; and whether this wound was already thought about. */
  private hideUntil = 0;
  private hurt = false;
  /** On the way through another door. */
  private around = false;

  constructor(readonly id: string, readonly auth: { p_player: string; p_secret: string }, private readonly paths: Paths, private readonly crew: Crew, before?: Bot) {
    this.body = new Body(paths.plan);
    const p = this.aside();
    this.body.put(p.x, p.z, crew.random() * 6.3);
    if (before) [this.jump, this.shots, this.n] = [before.jump, before.shots, before.n + 1];
  }

  get told(): Told {
    const { x, z, yaw, pitch } = this.body;
    return { x, z, yaw, pitch, jump: this.jump, shots: this.shots, end: this.end };
  }

  /** Between rounds: near the front door, but not in anybody's face. */
  private aside() {
    const { paths, crew } = this;
    let best = paths.somewhere(paths.roomOf(paths.plan.start), crew.random);
    for (let i = 0; i < 12 && crew.near(best, this.id) < 2.2; i++) {
      const p = paths.somewhere(paths.roomOf(paths.plan.start), crew.random);
      if (crew.near(p, this.id) > crew.near(best, this.id)) best = p;
    }
    return best;
  }

  private forget() {
    this.seen.clear();
    this.way = [];
    this.goal = null;
    this.foe = '';
    this.hideUntil = 0;
    this.met = this.crew.now();
  }

  /** Someone was heard, or shot this player. */
  hears(id: string, at: Spot, blur: number) {
    const now = this.crew.now();
    const s = this.seen.get(id);
    if (s?.clear) return;
    const r = this.crew.random;
    this.seen.set(id, { x: at.x + (r() - 0.5) * blur, z: at.z + (r() - 0.5) * blur, at: now, since: Infinity, clear: false });
    this.met = now;
    this.planned = -1e9;
  }

  private look(now: number, me: Player, s: RoomState) {
    const { body, paths } = this;
    for (const p of s.players) {
      if (p.id === this.id || !this.crew.foes(s, me, p)) continue;
      const at = this.crew.where(p.id);
      const known = this.seen.get(p.id);
      if (!at || this.crew.isOut(p)) {
        this.seen.delete(p.id);
        continue;
      }
      const d = Math.hypot(at.x - body.x, at.z - body.z);
      const angle = Math.abs(turnTo(body.yaw, Math.atan2(-(at.x - body.x), -(at.z - body.z))));
      const wide = known?.clear ? 2 : d < 1.4 ? 2.4 : VIEW;
      const clear = angle < wide && (d < NIGHT || !this.crew.dark) && (paths.sight.clear([body.x, EYE, body.z], [at.x, 1.55, at.z]) || paths.sight.clear([body.x, EYE, body.z], [at.x, 1, at.z]));
      if (clear) {
        this.met = now;
        this.seen.set(p.id, { x: at.x, z: at.z, at: now, since: known?.clear ? known.since : now, clear });
      } else if (known) {
        known.clear = false;
        if (now - known.at > FORGET_MS) this.seen.delete(p.id);
      }
    }
    // The nearest one in view; a little loyal to the last.
    let best = Infinity;
    const last = this.foe;
    this.foe = '';
    for (const [id, k] of this.seen) {
      const p = s.players.find((q) => q.id === id);
      if (!p || !this.crew.foes(s, me, p)) {
        this.seen.delete(id);
        continue;
      }
      const score = Math.hypot(k.x - body.x, k.z - body.z) + (k.clear ? 0 : 12) + (this.crew.isSafe(p) ? 5 : 0) - (id === s.crown ? 5 : 0) - (id === last ? 1.2 : 0);
      if (score < best) [best, this.foe] = [score, id];
    }
  }

  /** Where to go when nobody is in sight. */
  private roam(now: number, me: Player, s: RoomState) {
    const { paths, body } = this;
    const { random } = this.crew;
    const foe = this.seen.get(this.foe);
    if (foe && Math.hypot(foe.x - body.x, foe.z - body.z) > 0.7) return { x: foe.x, z: foe.z };
    if (foe) this.seen.delete(this.foe);
    // Something useful lies about: the closer and the more needed, the likelier.
    let near = Infinity;
    let prize: Spot | null = null;
    for (const p of this.crew.lying(me, s)) {
      const d = Math.hypot(p.x - body.x, p.z - body.z) * (p.kind === 'health' ? (me.health > me.full * 0.6 ? 9 : 0.5) : p.kind === 'crown' ? 0.2 : p.kind === 'gold' ? 0.5 : 1);
      if (d < near && random() < SKILL[this.crew.level].wits + 0.25) [near, prize] = [d, p];
    }
    if (prize && near < 14) return { x: prize.x, z: prize.z };
    // Everyone sees who wears the crown.
    const king = s.crown && s.crown !== this.id ? this.crew.where(s.crown) : null;
    if (king && random() < 0.7) return paths.somewhere(paths.roomOf(king), random);
    // Nobody for a long time: a feeling of where the noise might be, so that a round never falls asleep.
    if (now - this.met > SKILL[this.crew.level].hint) {
      this.met = now;
      const others = s.players.filter((p) => this.crew.foes(s, me, p) && this.crew.where(p.id));
      const at = others.length ? this.crew.where(others[Math.floor(random() * others.length)].id)! : null;
      if (at) return paths.somewhere(paths.roomOf(at), random);
    }
    const here = paths.roomOf(body);
    const rooms = paths.plan.rooms.map((_, i) => i).filter((i) => i !== here && !/hall/.test(paths.plan.rooms[i].name));
    return paths.somewhere(rooms[Math.floor(random() * rooms.length)], random);
  }

  think(now: number, dt: number, s: RoomState) {
    const me = s.players.find((p) => p.id === this.id);
    if (!me) return;
    const { body, paths, crew } = this;
    const { random } = crew;
    const skill = SKILL[crew.level];
    const fighting = crew.running && !this.crew.isOut(me);
    body.pace = me.boost === 'fast' && crew.lasts(me.boostIn) ? 1.4 : 1;
    if (s.phase === 'live' && !fighting) {
      body.move(dt, 0, 0);
      if (this.crew.isOut(me)) this.forget();
      return;
    }
    if (fighting && now - this.looked > 90) {
      this.looked = now;
      this.look(now, me, s);
    }
    const foe = fighting ? this.seen.get(this.foe) : undefined;
    const kind = me.role === 'titan' && s.mode === 'hunt' ? 'siege' : me.weapon;
    // Badly hurt: some run for cover, once.
    if (me.health > me.full * 0.4) this.hurt = false;
    else if (fighting && foe?.clear && !this.hurt) {
      this.hurt = true;
      const p = random() < skill.wits && kind !== 'siege' ? paths.cover(body, foe, random) : null;
      if (p) {
        [this.goal, this.way] = [p, paths.find(body, p)];
        this.hideUntil = now + 2600 + random() * 1800;
        this.planned = this.hideUntil;
      }
    }
    // A fight from behind a table goes on for ever: after a while they change places, still shooting.
    if (!foe?.clear || Math.hypot(body.x - this.spot.x, body.z - this.spot.z) > 0.6) this.spot = { x: body.x, z: body.z, at: now };
    else if (now - this.spot.at > 2600 && now > this.hideUntil) {
      this.spot.at = now;
      const p = paths.somewhere(paths.roomOf(random() < 0.5 ? foe : body), random);
      if (Math.hypot(p.x - foe.x, p.z - foe.z) > 1.2) {
        [this.goal, this.way] = [p, paths.find(body, p)];
        this.around = false;
        this.planned = this.hideUntil = now + 1500 + random() * 1000;
      }
    }
    const hiding = now < this.hideUntil;
    let [wx, wz] = [0, 0];
    let want = body.yaw;
    let up = -0.06;

    if (foe?.clear && !(hiding && this.way.length)) {
      const [dx, dz] = [foe.x - body.x, foe.z - body.z];
      const d = Math.hypot(dx, dz) || 0.01;
      want = Math.atan2(-dx, -dz);
      up = Math.atan2(1.12 - EYE, d);
      // Sideways, now and then the other way, while keeping the distance the weapon likes.
      if (now > this.sideUntil) {
        this.side = random() < 0.5 ? -1 : 1;
        this.sideUntil = now + 450 + random() * 1100;
        // Nobody dances on one spot for long.
        if (random() < 0.5) this.taste = random() * 3.4 - 1.5;
      }
      const like = Math.max(1.3, LIKES[kind] + this.taste);
      const ahead = d > like + 0.7 ? 1 : d < like - 0.7 ? -0.8 : 0;
      // The first of these steps that furniture allows.
      for (const [a, b] of [[ahead, this.side], [ahead, -this.side], [0, this.side], [0, -this.side], [-0.8, 0], [1, 0]]) {
        [wx, wz] = [(dx / d) * a - (dz / d) * b * 0.85, (dz / d) * a + (dx / d) * b * 0.85];
        if (!paths.open(body, body, { x: body.x + wx * 0.4, z: body.z + wz * 0.4 })) continue;
        if (b) this.side = Math.sign(b);
        break;
      }
      this.goal = null;
      this.way = [];
    } else {
      if (!hiding && (!this.goal || !this.way.length || (foe && now - this.planned > 900 && !this.around))) {
        // Between rounds they stroll, with a stop now and then.
        if (fighting || now > this.planned) {
          this.goal = fighting ? this.roam(now, me, s) : this.aside();
          const direct = paths.find(body, this.goal);
          this.around = fighting && !!foe && direct.length > 14 && random() < skill.wits * 0.5;
          this.way = this.around ? paths.find(body, this.goal, direct[Math.floor(direct.length / 2)]) : direct;
          this.planned = fighting ? now : now + 2500 + random() * 6000;
          if (!this.way.length) this.goal = null;
        }
      }
      // Straight to the farthest corner that can be reached.
      while (this.way.length > 1 && (Math.hypot(this.way[0].x - body.x, this.way[0].z - body.z) < 0.16 || paths.open(body, body, this.way[Math.min(6, this.way.length - 1)]))) {
        this.way.splice(0, this.way.length > 6 ? 6 : 1);
      }
      const next = this.way[0];
      if (next) {
        const [dx, dz] = [next.x - body.x, next.z - body.z];
        const d = Math.hypot(dx, dz);
        if (d < 0.2) this.way.shift();
        else {
          [wx, wz] = [dx / d, dz / d];
          if (now > this.wanderAt) {
            this.wanderAt = now + 700 + random() * 1300;
            this.wander = fighting ? (random() - 0.5) * 1.5 : (random() - 0.5) * 0.6;
          }
          // Eyes go where the feet go, with a glance around; and to where someone was last seen.
          want = foe && !this.around ? Math.atan2(-(foe.x - body.x), -(foe.z - body.z)) : Math.atan2(-dx, -dz) + this.wander;
        }
      }
    }

    const off = turnTo(body.yaw, want);
    body.yaw += Math.sign(off) * Math.min(Math.abs(off), Math.min(skill.turn, Math.abs(off) * 9 + 0.3) * dt);
    body.pitch += (up - body.pitch) * Math.min(1, dt * 8);
    const pace = (fighting ? skill.walk : 0.42) * Math.min(1, Math.hypot(wx, wz));
    const l = Math.hypot(wx, wz) || 1;
    const [sin, cos] = [Math.sin(body.yaw), Math.cos(body.yaw)];
    body.move(dt, ((wx * cos - wz * sin) / l) * pace, (-(wx * sin + wz * cos) / l) * pace);
    // Something is in the way: another idea.
    this.stuck = pace > 0.2 && body.speed < 0.08 ? this.stuck + dt : 0;
    if (this.stuck > 0.7) {
      this.stuck = 0;
      this.goal = null;
      this.way = [];
      this.planned = -1e9;
      this.side = -this.side;
      if (foe && !foe.clear) this.seen.delete(this.foe);
    }

    const them = s.players.find((p) => p.id === this.foe);
    if (foe?.clear && them && !crew.isSafe(them) && now - foe.since > skill.react && now > this.nextShot && Math.abs(turnTo(body.yaw, want)) < 0.14) {
      this.nextShot = now + me.cooldownMs * (skill.pace * (kind === 'siege' ? TITAN : 1) + (random() - 0.3) * 0.5) + 70;
      this.fire(now, me, s, foe);
    }
  }

  private fire(now: number, me: Player, s: RoomState, foe: Seen) {
    const { body, crew, paths } = this;
    const at = crew.where(this.foe) ?? foe;
    const o = [body.x, EYE, body.z] as const;
    const [dx, dz] = [at.x - body.x, at.z - body.z];
    const d = Math.hypot(dx, dz) || 0.01;
    // The longer someone stands in view, the steadier the hand; far away and on the move it is harder.
    const { off } = SKILL[crew.level];
    const spread = off * (me.role === 'titan' && s.mode === 'hunt' ? TITAN : 1) * (0.55 + 0.1 * d) * (1 + 0.7 * Math.exp(-(now - foe.since) / 1500)) * (1 + 0.35 * crew.speed(this.foe));
    const wobble = () => Math.sqrt(-2 * Math.log(1 - crew.random())) * Math.cos(crew.random() * 2 * Math.PI);
    const yaw = Math.atan2(-dx, -dz) + Math.atan2(wobble() * spread, d);
    // Over the edge of a table there is still a head to aim at.
    const low = paths.sight.clear(o, [at.x, 1.1, at.z]);
    const pitch = Math.atan2((low ? 1.12 : 1.5) - EYE + wobble() * spread * 0.35, d);
    const c = Math.cos(pitch);
    const dir: [number, number, number] = [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
    let far = paths.sight.far(o, dir);
    let target: string | null = null;
    let seen: number[] | null = null;
    for (const p of s.players) {
      const w = p.id !== this.id && crew.foes(s, me, p) && !crew.isOut(p) ? crew.where(p.id) : null;
      const t = w && meets(o, dir, far, w, ...figure(p.role === 'titan' && s.mode === 'hunt'));
      if (t) [far, target, seen] = [Math.max(0.1, t - 0.12), p.id, [w.x, w.z]];
    }
    body.yaw = yaw;
    body.pitch = pitch;
    this.shots++;
    this.end = o.map((v, i) => v + dir[i] * far);
    crew.noise(this.id, body);
    void crew.server.rpc<ShotResult>('house_shoot', { ...this.auth, p_target: target, p_x: body.x, p_z: body.z, p_dir: dir, p_end: this.end, p_seen: seen }).then((r) => r.state && crew.onState(r.state), () => {});
  }

  /** The server hears where this player is, and may put it somewhere else. */
  report(now: number, every: number) {
    if (this.flying >= 2 || now - this.sent < every) return;
    this.sent = now;
    this.flying++;
    const { x, z, yaw, pitch } = this.body;
    void this.crew.server.rpc<WalkReply>('house_move', { ...this.auth, p_n: ++this.n, p_jump: Math.max(0, this.jump), p_x: x, p_z: z, p_yaw: yaw, p_pitch: pitch }).then((r) => {
      if (r && r.jump > this.jump) {
        this.jump = r.jump;
        if (r.jump > 0) {
          this.body.put(...r.at);
          // The server knows only the last house until the next round begins.
          if (!this.body.fits(this.body.x, this.body.z)) this.body.put(...this.paths.nearest(this.body), this.body.yaw);
          this.forget();
        }
      }
    }, () => {}).finally(() => this.flying--);
  }

}

/** The computer players this phone brought along. */
export class Crew {
  level: Level = 'normal';
  readonly bots = new Map<string, Bot>();
  /** Where everybody else is, as far as this phone knows. */
  others: (id: string) => Place | null = () => null;
  onState: (s: RoomState) => void = () => {};
  running = false;
  /** The lights are out. */
  dark = false;
  private paths: Paths | null = null;
  private old = new Map<string, Bot>();
  private s: RoomState | null = null;
  private heardAt = 0;
  private askedAt = 0;
  private readonly was = new Map<string, Spot & { v: number }>();
  private readonly asked = new Set<string>();
  private seats: { p_player: string; p_secret: string; weapon: OwnWeapon }[] = [];

  constructor(readonly server: Server, readonly now: () => number = () => performance.now(), readonly random: () => number = Math.random) {}

  /** After the page was loaded again the same phone takes them back. */
  get saved() {
    return this.seats;
  }
  restore(seats: { p_player: string; p_secret: string; weapon: OwnWeapon }[]) {
    if (!this.seats.length) this.seats = seats;
    this.fill();
  }

  has(id: string) {
    return this.seats.some((s) => s.p_player === id);
  }
  get size() {
    return this.seats.length;
  }

  async add(code: string, names: readonly string[]) {
    const taken = this.s?.players.map((p) => p.name) ?? [];
    const free = names.filter((n) => !taken.includes(n));
    const name = free[Math.floor(this.random() * free.length)] ?? names[0];
    const used = this.seats.map((s) => s.weapon);
    const weapon = [...WEAPONS].sort((a, b) => used.filter((w) => w === a).length - used.filter((w) => w === b).length || this.random() - 0.5)[0];
    const tail = Array.from({ length: 12 }, () => Math.floor(this.random() * 16).toString(16)).join('');
    const { player, secret, state } = await this.server.rpc<{ player: string; secret: string; state: RoomState }>('join_room', { p_code: code, p_name: name, p_tag: BOT + tail });
    const auth = { p_player: player, p_secret: secret };
    this.seats.push({ ...auth, weapon });
    this.onState(state);
    this.onState(await this.server.rpc<RoomState>('set_weapon', { ...auth, p_weapon: weapon }));
    this.fill();
  }

  async remove() {
    const seat = this.seats.pop();
    if (!seat) return;
    this.bots.delete(seat.p_player);
    await this.server.rpc('leave_room', { p_player: seat.p_player, p_secret: seat.p_secret }, true);
  }

  leave() {
    while (this.seats.length) void this.remove().catch(() => {});
    this.old.clear();
    this.paths = this.s = null;
  }

  /** The house to play in, or null while the next one is being prepared. */
  enter(plan: Layout | null) {
    this.paths = plan && new Paths(plan);
    for (const [id, b] of this.bots) this.old.set(id, b);
    this.bots.clear();
    this.fill();
  }

  private fill() {
    if (!this.paths) return;
    for (const { weapon, ...auth } of this.seats) if (!this.bots.has(auth.p_player)) {
      const b = new Bot(auth.p_player, auth, this.paths, this, this.old.get(auth.p_player));
      b.weapon = weapon;
      this.bots.set(b.id, b);
    }
  }

  state(s: RoomState) {
    this.s = s;
    this.heardAt = this.now();
    this.ready();
  }

  /** They are always ready; the round waits for people. */
  private ready() {
    const { s } = this;
    if (!s || s.phase === 'live') return;
    for (const { p_player, p_secret } of this.seats) {
      const p = s.players.find((q) => q.id === p_player);
      if (!p || p.ready || this.asked.has(p_player)) continue;
      this.asked.add(p_player);
      void this.server.rpc<RoomState>('set_ready', { p_player, p_secret, p_ready: true }).then((r) => this.onState(r), () => {}).finally(() => this.asked.delete(p_player));
    }
  }

  /** Someone was hit: they know where it came from. */
  hit(by: string, target: string) {
    const at = this.where(by);
    if (at) this.bots.get(target)?.hears(by, at, 0.6);
  }
  /** A shot is heard in the next room. */
  noise(by: string, at: Spot) {
    for (const b of this.bots.values()) {
      const d = Math.hypot(b.body.x - at.x, b.body.z - at.z);
      if (b.id !== by && d < 6.5 && this.random() < 0.6) b.hears(by, at, 0.8 + d * 0.3);
    }
  }

  foes(s: RoomState, a: Player, b: Player) {
    return s.mode !== 'hunt' || (a.role === 'hunter') !== (b.role === 'hunter');
  }
  /** The powers someone could pick up now. */
  lying(me: Player, s: RoomState) {
    const since = this.now() - this.heardAt;
    if (s.mode === 'hunt' && me.role === 'titan') return [];
    return (s.powers ?? []).filter((p): p is Power & Spot => p.x !== null && (p.kind !== 'health' || me.health < me.full) && p.opensIn <= since && (p.closesIn === null || p.closesIn > since));
  }
  isOut(p: Player) {
    return p.outIn > 0 ? this.now() - this.heardAt < p.outIn : !p.health;
  }
  lasts(ms: number) {
    return this.now() - this.heardAt < ms;
  }
  isSafe(p: Player) {
    return this.now() - this.heardAt < p.safeIn;
  }
  where(id: string): Spot | null {
    return this.bots.get(id)?.body ?? this.others(id);
  }
  /** How close the nearest other player is. */
  near(p: Spot, but: string) {
    const all = (this.s?.players ?? []).filter((q) => q.id !== but).map((q) => this.where(q.id));
    return Math.min(99, ...all.map((q) => (q ? Math.hypot(q.x - p.x, q.z - p.z) : 99)));
  }
  /** Walking pace of a player, 0 to 1. */
  speed(id: string) {
    return this.was.get(id)?.v ?? 0;
  }

  step(dt: number) {
    const { s } = this;
    const now = this.now();
    if (!s || !this.paths || !this.bots.size) return;
    // An answer may have been lost, or overtaken by another change.
    if (now - this.askedAt > 1200) {
      this.askedAt = now;
      this.ready();
    }
    const since = now - this.heardAt;
    this.running = s.phase === 'live' && since >= (s.startsIn ?? 0) && since < (s.endsIn ?? 0);
    this.dark = (s.powers ?? []).some((p) => p.kind === 'dark' && p.opensIn <= since && p.closesIn! > since);
    for (const p of s.players) {
      const at = this.where(p.id);
      if (!at) continue;
      const w = this.was.get(p.id);
      const v = w ? Math.min(1, Math.hypot(at.x - w.x, at.z - w.z) / Math.max(0.01, dt) / 2.7) : 0;
      this.was.set(p.id, { x: at.x, z: at.z, v: (w?.v ?? 0) * 0.8 + v * 0.2 });
    }
    const every = this.server.solo ? 45 : this.running ? 220 : 700;
    for (const b of this.bots.values()) {
      b.think(now, dt, s);
      b.report(now, every);
    }
  }
}
