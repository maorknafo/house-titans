import houseSql from '../../supabase/house.sql?raw';
import rulesSql from '../../supabase/rules.sql?raw';
import type { Game, Boost, HitEvent, Player, PowerKind, Role, RoomState, Server } from '../net';
import type { OwnWeapon } from '../weapons/rig';
import { Body } from './body';
import { design, HOUSES, type Layout, type Rules } from './layout';
import { Sight } from './sight';

/** The numbers of the server itself, so a round against the computer is the same game. */
const numbers = (sql: string) => JSON.parse(/'(\{[\s\S]*\})'::jsonb/.exec(sql)![1]);
interface Part { health: number; damage: number; cooldownMs: number }
interface Balance {
  maxPlayers: number; huntFrom: number;
  powers: { count: number; firstMs: number; againMs: number; heal: number; boostMs: number; near: number; goldMs: number; darkMs: number; rushMs: number; crownMs: number };
  party: { roundMs: number }; race: { steps: number }; one: { cooldownMs: number; outMs: number }; huntShare: number; titanDamage: number;
  arms: Record<OwnWeapon, { damage: number; cooldownMs: number }> & { minionPace: number };
  duel: { roundMs: number; countdownMs: number; outMs: number; safeMs: number; duelist: Part };
  hunt: { roundMs: number; countdownMs: number; outMs: number; safeMs: number; titanHealth: Record<string, number>; titan: Part; hunter: Part; minion: Part };
}
export const RULES: Balance = numbers(rulesSql);
type Spots = Record<string, { spots?: [number, number][] }>;
const PLAN = ((r) => ({ ...r, times: Object.fromEntries(Array.from({ length: r.times }, (_, i) => [i, 0])) }))(numbers(houseSql)) as unknown as Rules & { rooms: Spots };

/** The same numbers for the same seed. */
export const dice = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const EYE = 1.6;
const EARLY_MS = 200;
const TRAIL_MS = 1400;

class No extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
interface Seat {
  id: string; secret: string; slot: number; tag: string | null; name: string; title: number | null; ready: boolean;
  hits: number; elims: number; shots: number; health: number; full: number; damage: number; pace: number;
  role: Role; weapon: OwnWeapon; look: number | null; lastShot: number; out: number; safe: number;
  x: number; z: number; yaw: number; pitch: number; at: number; jump: number; n: number; shot: number[] | null;
  trail: { x: number; z: number; at: number }[];
  boost: Boost | null; boostUntil: number;
  held: number; stars: number; gain: number;
}
interface Power { n: number; kind: PowerKind; x: number | null; z: number | null; at: number; until: number | null }
const RACE: OwnWeapon[] = ['pulse', 'plasma', 'rail'];
const KINDS: PowerKind[] = ['health', 'double', 'shield', 'fast'];
interface Args {
  p_player?: string; p_secret?: string; p_name?: string; p_tag?: string | null; p_house?: number; p_ready?: boolean; p_free?: boolean; p_weapon?: OwnWeapon; p_look?: number; p_game?: Game | 'party';
  p_n?: number; p_jump?: number; p_x?: number; p_z?: number; p_yaw?: number; p_pitch?: number;
  p_target?: string | null; p_dir?: number[]; p_end?: number[]; p_seen?: number[] | null;
}
type Hear = Parameters<Server['listen']>[1];

/**
 * One room on this phone, without a server: rounds against the computer. It answers the same calls as the database
 * and decides the same way (supabase/migrations/007 to 012); tests/referee.mjs compares the two.
 */
export class Referee implements Server {
  readonly solo = true;
  private readonly seats: Seat[] = [];
  private readonly ears = new Set<Hear>();
  private house = 1;
  private free = true;
  /** What was picked in the lobby, and what is being played. */
  private wish: Game = 'free';
  private game: Game | null = null;
  private plan: Game[] | null = null;
  private night = 0;
  private crown: Seat | null = null;
  private crownAt = 0;
  private mode: 'duel' | 'hunt' = 'duel';
  private round = 0;
  private start: number | null = null;
  private end = 0;
  private side: 'titan' | 'hunters' | null = null;
  private settled = true;
  private lastTitan = '';
  private body!: Body;
  private sight!: Sight;
  private powers: Power[] = [];
  private spots: { room: number; x: number; z: number; yaw: number }[] = [];

  constructor(private readonly now: () => number = () => performance.now(), private random: () => number = Math.random,
    /** The daily challenge: every try opens in the same house, from the same places. */
    private readonly fixed: { seed: number; roundMs: number } | null = null) {}

  async rpc<T>(fn: string, args: object): Promise<T> {
    // Numbers and names only, as if it had come from far away.
    return structuredClone(this.answer(fn, args as Args)) as T;
  }

  listen(_topic: string, hear: Hear) {
    this.ears.add(hear);
    queueMicrotask(() => hear.link(true));
    return () => void this.ears.delete(hear);
  }

  private tell(kind: 'state', what: RoomState): void;
  private tell(kind: 'hit', what: HitEvent): void;
  private tell(kind: 'state' | 'hit', what: RoomState | HitEvent) {
    for (const e of this.ears) (e[kind] as (w: unknown) => void)(structuredClone(what));
  }

  private answer(fn: string, a: Args): unknown {
    if (fn === 'create_room') {
      this.house = a.p_house ?? 1;
      return this.enter(a);
    }
    if (fn === 'join_room') return this.enter(a);
    const v = this.seats.find((s) => s.id === a.p_player && s.secret === a.p_secret);
    if (!v) throw new No('gone');
    this.settle();
    switch (fn) {
      case 'sync_room': return this.state();
      case 'set_ready': return this.ready(v, !!a.p_ready);
      case 'set_weapon': return this.change(() => (v.weapon = a.p_weapon!));
      case 'set_look': {
        const was = v.look;
        v.look = a.p_look!;
        if (was !== v.look) this.tell('state', this.state());
        return this.state();
      }
      case 'set_free': return this.change(() => (this.free = !!a.p_free, this.wish = this.free ? 'free' : 'hunt', this.plan = null, this.unready()));
      case 'set_game': return this.change(() => {
        const game = a.p_game!;
        if (game === 'party') [this.plan, this.night] = [this.evening(), 0];
        else [this.wish, this.free, this.plan] = [game, game !== 'hunt', null];
        for (const s of this.seats) s.stars = 0;
        this.unready();
      });
      case 'set_house': return this.change(() => (this.house = a.p_house!, this.unready()));
      case 'leave_room': return this.leave(v);
      case 'house_move': return this.move(v, a);
      case 'house_shoot': return this.shoot(v, a);
      default: return null;
    }
  }

  private get live() {
    return this.start !== null && this.now() < this.end;
  }
  private get nextMode() {
    return this.nextGame === 'hunt' ? 'hunt' : 'duel';
  }
  /** What comes next. A hunt needs three. */
  private get nextGame(): Game {
    const { plan, night } = this;
    const game = plan ? plan[night % plan.length] : this.wish;
    return game !== 'hunt' || this.seats.length >= RULES.huntFrom ? game : plan ? 'dark' : 'free';
  }
  /** It opens with the game everybody knows and closes with the hunt. */
  private evening(): Game[] {
    return ['free', ...this.mix<Game>(['crown', 'one', 'arms']), 'hunt'];
  }
  /** What decides a round: seconds with the crown, or rivals taken out. */
  private score(s: Seat) {
    if (this.game !== 'crown') return s.elims;
    return Math.trunc((s.held + (this.crown === s ? Math.max(0, Math.min(this.now(), this.end) - this.crownAt) : 0)) / 1000);
  }
  private keepCrown() {
    if (this.crown) this.crown.held += Math.max(0, Math.min(this.now(), this.end) - this.crownAt);
  }
  /** In a race of weapons every rival taken out brings the next one. */
  private weaponNow(s: Seat): OwnWeapon {
    return this.game === 'arms' && this.live ? RACE[s.elims % 3] : s.weapon;
  }
  private arm(s: Seat) {
    if (s.role === 'titan') return void (s.damage = RULES.titanDamage);
    const arm = RULES.arms[this.game === 'arms' ? RACE[s.elims % 3] : s.weapon];
    s.damage = this.game === 'one' ? s.full : s.role === 'duelist' ? arm.damage : Math.trunc((arm.damage * RULES.huntShare) / 100);
    s.pace = this.game === 'one' ? RULES.one.cooldownMs : Math.trunc((arm.cooldownMs * (s.role === 'minion' ? RULES.arms.minionPace : 100)) / 100);
  }
  private unready() {
    for (const s of this.seats) s.ready = false;
  }
  private change(how: () => void) {
    if (this.live) throw new No('playing');
    how();
    const s = this.state();
    this.tell('state', s);
    return s;
  }

  private enter({ p_name = '', p_tag = null }: Args) {
    if (this.live) throw new No('playing');
    if (this.seats.length >= RULES.maxPlayers) throw new No('full');
    if (this.start !== null) this.lobby();
    let slot = 1;
    while (this.seats.some((s) => s.slot === slot)) slot++;
    const { health, damage, cooldownMs } = RULES.duel.duelist;
    const seat: Seat = {
      id: crypto.randomUUID(), secret: crypto.randomUUID(), slot, tag: p_tag, name: p_name, title: null, ready: false, hits: 0, elims: 0, shots: 0,
      health, full: health, damage, pace: cooldownMs, role: 'duelist', weapon: 'pulse', look: null, lastShot: -1e9, out: 0, safe: 0,
      x: 0, z: 0, yaw: 0, pitch: 0, at: -1, jump: 0, n: 0, shot: null, trail: [], boost: null, boostUntil: 0, held: 0, stars: 0, gain: 0,
    };
    this.seats.push(seat);
    this.seats.sort((p, q) => p.slot - q.slot);
    const state = this.state();
    this.tell('state', state);
    return { player: seat.id, secret: seat.secret, topic: '', state };
  }

  private lobby() {
    this.start = null;
    this.side = null;
    this.unready();
  }

  private leave(v: Seat) {
    this.seats.splice(this.seats.indexOf(v), 1);
    if (!this.seats.length) return null;
    // Whoever wore it has left: it lies somewhere else.
    if (this.crown === v && this.live) {
      this.crown = null;
      this.powers.push({ n: 12, kind: 'crown', ...this.place(this.powers), at: this.now() - this.start!, until: null });
    }
    if (this.live && this.mode === 'hunt') {
      const side = !this.seats.some((s) => s.role === 'titan') ? 'hunters' : !this.seats.some((s) => s.role === 'hunter') ? 'titan' : null;
      if (side) [this.side, this.end] = [side, this.now()];
      this.settle();
    } else if (!this.live || this.seats.length < 2) this.lobby();
    this.tell('state', this.state());
    return null;
  }

  private cast(s: Seat, role: Role, count: number) {
    const part = role === 'duelist' ? RULES.duel.duelist : RULES.hunt[role];
    s.role = role;
    s.health = s.full = role === 'titan' ? RULES.hunt.titanHealth[count] : part.health;
    s.damage = part.damage;
    s.pace = part.cooldownMs;
    this.arm(s);
  }

  private ready(v: Seat, on: boolean) {
    if (this.live) return this.state();
    v.ready = on;
    if (this.seats.length >= 2 && this.seats.every((s) => s.ready)) {
      this.mode = this.nextMode;
      this.game = this.nextGame;
      if (this.plan) {
        // A new evening begins where the last one ended.
        if (this.night >= this.plan.length) {
          [this.plan, this.night] = [this.evening(), 0];
          for (const s of this.seats) s.stars = 0;
        }
        this.night++;
      }
      this.crown = null;
      for (const s of this.seats) s.elims = s.held = s.gain = 0;
      const able = this.seats.filter((s) => s.id !== this.lastTitan);
      const titan = this.mode === 'hunt' ? this.pick(able) : null;
      if (titan) this.lastTitan = titan.id;
      for (const s of this.seats) {
        this.cast(s, !titan ? 'duelist' : s === titan ? 'titan' : 'hunter', this.seats.length);
        Object.assign(s, { ready: false, hits: 0, elims: 0, shots: 0, lastShot: -1e9, out: 0, safe: 0, title: null, boostUntil: 0 });
      }
      this.side = null;
      this.settled = false;
      this.round++;
      this.start = this.now() + RULES[this.mode].countdownMs;
      this.end = this.start + (this.fixed?.roundMs ?? (this.plan ? RULES.party : RULES[this.mode]).roundMs);
      if (this.fixed) this.random = dice(this.fixed.seed);
      this.build(design(this.house, PLAN));
      this.scatter();
      this.layPowers();
    }
    const s = this.state();
    this.tell('state', s);
    return s;
  }

  private pick<T>(list: T[]) {
    return list[Math.floor(this.random() * list.length)];
  }
  private mix<T>(list: T[]) {
    return list.map((v) => [this.random(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  }

  private build(plan: Layout) {
    this.body = new Body(plan);
    this.sight = new Sight(plan);
    this.spots = plan.rooms.flatMap((r, room) => (PLAN.rooms[r.name] as Spots[string]).spots?.map(([sx, sz]) => {
      const [x, z] = [r.x + r.flipX * sx, r.z + r.flipZ * sz];
      const [a, b, c, d] = r.area;
      return { room, x, z, yaw: Math.atan2(x - (a + b) / 2, z - (c + d) / 2) };
    }) ?? []);
  }

  private put(s: Seat, { x, z, yaw }: { x: number; z: number; yaw: number }) {
    Object.assign(s, { x, z, yaw, pitch: 0, at: this.now(), jump: s.jump + 1, trail: [], shot: null });
  }

  /** Everyone in a room of their own, as far as there are rooms. */
  private scatter() {
    const rooms = this.mix([...new Set(this.spots.map((s) => s.room))]);
    const order = [0, 1].flatMap((nth) => rooms.map((r) => this.spots.filter((s) => s.room === r)[nth])).filter((s) => !!s);
    // Which of the two spots of a room comes first does not matter: they are equally far from the doors.
    this.mix(this.seats).forEach((s, i) => this.put(s, order[i]));
  }

  /** Somewhere to lie: away from people and from other powers, as far as there is room. */
  private place(powers: Power[]) {
    const bad = (s: { x: number; z: number }) => (powers.some((w) => w.x !== null && Math.abs(w.x - s.x) + Math.abs(w.z! - s.z) < 0.5) ? 2 : 0)
      + (this.seats.some((p) => p.at >= 0 && Math.hypot(p.x - s.x, p.z - s.z) < 1.5) ? 1 : 0);
    const { x, z } = this.mix(this.spots).sort((a, b) => bad(a) - bad(b))[0];
    return { x, z };
  }
  private kind(powers: Power[]) {
    const free = KINDS.filter((k) => !powers.some((w) => w.kind === k));
    return this.pick(free.length ? free : KINDS);
  }

  private layPowers() {
    const { count, firstMs, goldMs, darkMs, crownMs } = RULES.powers;
    const long = this.end - this.start!;
    this.powers = [];
    const { game } = this;
    for (let n = 1; n <= count; n++) this.powers.push({ n, kind: game === 'one' ? 'fast' : this.kind(this.powers), ...this.place(this.powers), at: firstMs, until: null });
    // Two events, in either order.
    const gold = this.random() < 0.5 ? 3 : 6;
    const [at, dark] = [gold, 9 - gold].map((v) => Math.trunc((long * v) / 10));
    if (game === 'crown') this.powers.push({ n: 12, kind: 'crown', ...this.place(this.powers), at: crownMs, until: null });
    else if (game !== 'one') this.powers.push({ n: 10, kind: 'gold', ...this.place(this.powers), at, until: at + goldMs });
    this.powers.push({ n: 11, kind: 'dark', x: null, z: null, ...(game === 'dark' ? { at: 0, until: long } : { at: dark, until: dark + darkMs }) });
  }

  /** The power within reach goes to whoever walks there. */
  private take(v: Seat) {
    const { near, heal, boostMs, againMs } = RULES.powers;
    const t = this.now() - this.start!;
    if (this.mode === 'hunt' && v.role === 'titan') return null;
    const w = this.powers.find((p) => p.x !== null && Math.hypot(p.x - v.x, p.z! - v.z) < near && p.at <= t && (p.until === null || p.until > t));
    // Medicine is left for someone who needs it.
    if (!w || (w.kind === 'health' && v.health >= v.full)) return null;
    if (w.kind === 'crown') [this.crown, this.crownAt] = [v, this.now()];
    else if (w.kind === 'health') v.health = Math.min(v.full, v.health + heal);
    else {
      if (w.kind === 'gold') v.health = v.full;
      [v.boost, v.boostUntil] = [w.kind as Boost, this.now() + boostMs];
    }
    const before = this.powers;
    this.powers = before.filter((p) => p !== w);
    if (w.kind !== 'gold' && w.kind !== 'crown') this.powers.push({ n: w.n, kind: this.game === 'one' ? 'fast' : this.kind(before), ...this.place(before), at: t + againMs, until: null });
    const s = this.state();
    this.tell('state', s);
    return s;
  }

  private has(s: Seat, ...kinds: Boost[]) {
    return s.boostUntil > this.now() && kinds.includes(s.boost!);
  }

  private reach(s: Seat) {
    return 0.9 + ((s.boost === 'fast' && s.boostUntil > this.now() - 1000 ? 4.9 : 3.4) * Math.max(0, this.now() - s.at)) / 1000;
  }

  private move(v: Seat, a: Args) {
    const now = this.now();
    const [x, z] = [a.p_x!, a.p_z!];
    if (![x, z, a.p_yaw, a.p_pitch].every(Number.isFinite)) throw new No('bad');
    let back = false;
    let state: RoomState | null = null;
    if (v.at < 0) Object.assign(v, { x, z, yaw: a.p_yaw, at: now });
    const running = this.live && this.start! <= now;
    if (a.p_jump === v.jump && a.p_n! > v.n && (running || !this.live) && v.out <= now) {
      v.n = a.p_n!;
      if (running && (Math.hypot(x - v.x, z - v.z) > this.reach(v) || !this.body.stands(x, z))) {
        back = true;
        v.jump++;
      } else {
        v.trail = [{ x, z, at: now }, ...v.trail].slice(0, 9);
        Object.assign(v, { x, z, yaw: a.p_yaw, pitch: a.p_pitch, at: now });
        if (running) state = this.take(v);
      }
    }
    return {
      jump: v.jump, back, at: [v.x, v.z, v.yaw], mail: null, state,
      others: this.seats.filter((s) => s !== v && s.at >= 0).map((s) => ({ id: s.id, at: [s.x, s.z, s.yaw, s.pitch], age: now - s.at, jump: s.jump, shots: s.shots, shot: s.shot })),
    };
  }

  private shoot(v: Seat, a: Args) {
    const now = this.now();
    const [x, z, dir] = [a.p_x!, a.p_z!, a.p_dir!];
    const no = (reason: string) => ({ ok: false, reason });
    if (!this.live || this.start! > now) return no('not_live');
    if (v.out > now) return no('out');
    if (v.lastShot + v.pace > now + EARLY_MS) return no('cooldown');
    if (Math.hypot(x - v.x, z - v.z) > this.reach(v) || !this.body.stands(x, z)) return no('moved');
    v.lastShot = Math.max(now, v.lastShot + v.pace);
    v.shots++;
    v.safe = 0;
    v.shot = a.p_end!;
    if (!a.p_target) return { ok: true, hit: false };
    const t = this.seats.find((s) => s.id === a.p_target && s !== v);
    if (!t || t.at < 0) return no('no_target');
    if (this.mode === 'hunt' && (v.role === 'hunter') === (t.role === 'hunter')) return no('friend');
    if (t.out > now) return no('target_out');
    if (t.safe > now) return no('target_safe');

    // Was the target on this line at some moment the shooter could still have been seeing?
    const flat = dir[0] ** 2 + dir[2] ** 2;
    const seen = a.p_seen;
    const places = [{ x: t.x, z: t.z }];
    const way = t.trail.filter((p, i) => !i || p.at > now - TRAIL_MS);
    way.forEach((p, i) => {
      const q = way[i + 1];
      for (let k = 0; k <= 4; k++) places.push(q ? { x: p.x + ((q.x - p.x) * k) / 4, z: p.z + ((q.z - p.z) * k) / 4 } : p);
    });
    if (seen && Math.hypot(seen[0] - t.x, seen[1] - t.z) < 0.35 + (t.boost === 'fast' && t.boostUntil > now - 1000 ? 4.3 : 3) * Math.min(0.8, (now - t.at) / 1000) && this.body.stands(seen[0], seen[1])) places.push({ x: seen[0], z: seen[1] });
    let met = false;
    const hit = flat > 0.02 && places.some((c) => {
      const far = ((c.x - x) * dir[0] + (c.z - z) * dir[2]) / flat;
      const y = EYE + dir[1] * far;
      const [dx, dz] = [x + dir[0] * far - c.x, z + dir[2] * far - c.z];
      if (far <= 0 || y < -0.1 || y > 1.98 || dx * dx + dz * dz > 0.46 ** 2) return false;
      met = true;
      return this.sight.clear([x, EYE, z], [c.x + dx * 0.5, Math.max(0.05, Math.min(1.8, y)), c.z + dz * 0.5]);
    });
    if (!hit) return no(met ? 'blocked' : 'elsewhere');

    let { damage } = v;
    if (this.has(v, 'double', 'gold') || (this.end - now < RULES.powers.rushMs && (this.mode === 'duel' || v.role === 'hunter'))) damage *= 2;
    if (this.has(t, 'shield', 'gold')) damage = Math.ceil(damage / 2);
    const out = t.health <= damage;
    const was = t.role;
    v.hits++;
    if (!out) t.health -= damage;
    else {
      v.elims++;
      if (this.game === 'arms') this.arm(v);
      if (this.crown === t) {
        this.keepCrown();
        [this.crown, this.crownAt] = [v, now];
      }
      if (was === 'titan') [t.health, this.side, this.end] = [0, 'hunters', now];
      else {
        if (was === 'hunter') this.cast(t, 'minion', 0);
        const { safeMs } = RULES[this.mode];
        const { outMs } = this.game === 'one' ? RULES.one : RULES[this.mode];
        t.health = t.full;
        t.boostUntil = 0;
        t.out = now + outMs;
        t.safe = t.out + safeMs;
        // Back at the spot farthest from everyone who is still standing.
        const near = (s: { x: number; z: number }) => Math.min(...this.seats.filter((p) => p !== t).map((p) => Math.hypot(p.x - s.x, p.z - s.z)));
        this.put(t, this.spots.reduce((best, s) => (near(s) > near(best) ? s : best)));
        if (was === 'hunter' && !this.seats.some((s) => s.role === 'hunter')) [this.side, this.end] = ['titan', now];
      }
      if (this.game === 'arms' && v.elims >= RULES.race.steps) this.end = now;
    }
    this.settle();
    const state = this.state();
    this.tell('hit', { by: v.id, target: t.id, out, damage, was, state });
    return { ok: true, hit: true, out, state };
  }

  /** The end of a round: a title for the loser, and another house for the next one. */
  private settle() {
    if (this.settled || this.live) return;
    this.settled = true;
    this.keepCrown();
    this.crown = null;
    if (this.plan) this.count();
    const order = (key: (s: Seat) => number, list: Seat[]) => [...list].sort((a, b) => key(a) - key(b))[0];
    const most = Math.max(...this.seats.map((s) => this.score(s)));
    const loser = this.mode === 'duel' ? order((s) => this.score(s) * 1000 + s.hits, this.seats.filter((s) => this.score(s) < most))
      : this.side === 'hunters' ? this.seats.find((s) => s.role === 'titan') : order((s) => s.hits, this.seats.filter((s) => s.role !== 'titan'));
    if (loser) loser.title = Math.floor(this.random() * 12);
    if (!this.fixed) this.house = 1 + Math.floor(this.random() * HOUSES);
  }

  /** Stars for the table of the evening: as many as were beaten, and one for having scored at all. */
  private count() {
    const all = this.seats.length;
    const won = this.side === 'hunters';
    for (const s of this.seats) {
      s.gain = this.mode === 'duel' ? this.seats.filter((o) => this.score(o) < this.score(s)).length + Number(this.score(s) > 0)
        : s.role === 'hunter' ? (won ? all - 1 : 0) : s.role === 'titan' ? (won ? this.seats.filter((o) => o.role === 'minion').length : all) : 1;
      s.stars += s.gain;
    }
  }

  private state(): RoomState {
    const now = this.now();
    const { start, seats } = this;
    const over = start !== null && now >= this.end;
    const mode = start === null ? this.nextMode : this.mode;
    const best = over && mode === 'duel' ? seats.filter((p) => seats.every((q) => q === p || this.score(q) < this.score(p)))[0] : undefined;
    return {
      code: '', house: this.house, free: this.free, game: start === null ? this.nextGame : this.game, next: this.nextGame, crown: this.crown?.id ?? null,
      party: this.plan && { round: this.night, of: this.plan.length }, phase: start === null ? 'lobby' : over ? 'over' : 'live', mode,
      startsIn: start === null ? null : Math.max(0, start - now), endsIn: start === null ? null : Math.max(0, this.end - now), at: now,
      maxPlayers: RULES.maxPlayers, outMs: RULES[mode].outMs, round: this.round, stations: [], beacons: [], event: null,
      powers: start === null ? [] : [...this.powers].sort((a, b) => a.n - b.n).map(({ n, kind, x, z, at, until }) => ({ n, kind, x, z, opensIn: Math.round(at - (now - start)), closesIn: until === null ? null : Math.round(until - (now - start)) })),
      winner: best?.id ?? null, side: over && mode === 'hunt' ? this.side ?? 'titan' : null,
      players: seats.map((s): Player => ({
        id: s.id, slot: s.slot, tag: s.tag, title: s.title, name: s.name, ready: s.ready, online: true, hits: s.hits, elims: s.elims, shots: s.shots,
        health: s.out > now ? 0 : s.health, role: s.role, weapon: this.weaponNow(s), look: s.look, score: this.score(s), stars: s.stars, gain: s.gain, full: s.full, damage: s.damage, cooldownMs: s.pace, shirt: null,
        charged: false, clips: false, grounded: false, outIn: Math.max(0, s.out - now), safeIn: Math.max(0, s.safe - now), boost: s.boostUntil > now ? s.boost : null, boostIn: Math.max(0, s.boostUntil - now),
      })),
    };
  }
}
