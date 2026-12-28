import { RealtimeClient } from '@supabase/realtime-js';
import type { RoomName } from './stations';
import { myTag } from './rivals';
import type { Tone } from './shirt';
import type { OwnWeapon } from './weapons/rig';

const URL_BASE = import.meta.env.VITE_SUPABASE_URL as string;
const KEY = import.meta.env.VITE_SUPABASE_KEY as string;
const STORE = 'house-titans-seat';
const SYNC_MS = 9000;

export type Role = 'duelist' | 'titan' | 'hunter' | 'minion';
export interface Player {
  /** `tag`: anonymous id of the phone. `title`: number of the title worn after a loss, until the next round. */
  id: string; slot: number; tag: string | null; title: number | null; name: string; ready: boolean; online: boolean;
  hits: number; elims: number; shots: number; health: number;
  role: Role; weapon: OwnWeapon; full: number; damage: number; cooldownMs: number; shirt: Tone | null;
  /** The next hit is stronger; `damage` already includes it. */
  charged: boolean;
  /** Agreed to highlight clips. */
  clips: boolean;
  /** Safe from the current lava. */
  grounded: boolean;
  /** Milliseconds until this player returns, and until protection ends. */
  outIn: number; safeIn: number;
  /** A power picked up in the house of characters, and how long it still works. */
  boost: Boost | null; boostIn: number;
  /** Rank and colours, as `look` in progress.ts. Computer players have none. */
  look?: number | null;
  /** What decides the round: rivals taken out, or seconds with the crown. */
  score: number;
  /** The table of an evening, and what the last round added to it. */
  stars: number; gain: number;
}
/** The games of a random house. `party` is an evening of five of them. */
export const GAMES = ['free', 'crown', 'one', 'arms', 'dark', 'hunt'] as const;
export type Game = (typeof GAMES)[number];
export type Boost = 'double' | 'shield' | 'fast' | 'gold';
export type PowerKind = Boost | 'health' | 'dark' | 'crown';
/** Something lying in the house, or a power cut (`dark`, without a place). `closesIn` null: it waits. */
export interface Power { n: number; kind: PowerKind; x: number | null; z: number | null; opensIn: number; closesIn: number | null }
export type Prize = 'health' | 'charge';
export interface Beacon { station: number; prize: Prize; by: string | null; opensIn: number; closesIn: number }
export interface GameEvent { kind: 'blackout' | 'lava'; startsIn: number; endsIn: number }
export interface RoomState {
  /** Number of the random house, or null for a round in a real house with the camera. */
  house: number | null;
  /** In a random house, three or more may fight everyone for themselves. */
  free: boolean;
  /** Being played, or played last; and what comes next. */
  game: Game | null; next: Game | null;
  /** Who wears the crown. */
  crown: string | null;
  /** The round of this evening, from 1; 0 before the first. */
  party: { round: number; of: number } | null;
  code: string; phase: 'lobby' | 'live' | 'over'; startsIn: number | null; endsIn: number | null; at: number;
  /** Three or more players hunt a Titan; two fight a duel. */
  mode: 'duel' | 'hunt'; maxPlayers: number; outMs: number;
  /** Counts the rounds played in this room. */
  round: number;
  /** The room each station hangs in; station numbers start at 1. */
  stations: RoomName[]; beacons: Beacon[]; event: GameEvent | null;
  powers: Power[];
  winner: string | null; side: 'titan' | 'hunters' | null; players: Player[];
}
export interface ScanResult { ok: boolean; prize?: Prize | 'ground'; reason?: string; state?: RoomState }
export interface HitEvent { by: string; target: string; out: boolean; damage: number; was: Role; state: RoomState }
export interface ShotResult { ok: boolean; hit?: boolean; out?: boolean; reason?: string; state?: RoomState }
/** What the server tells a walking phone about itself and the others. Places are [x, z, yaw, pitch]. */
export interface WalkReply {
  jump: number; back: boolean; at: [number, number, number]; mail: { from: string; note: unknown }[] | null;
  /** Something was picked up on this step. */
  state?: RoomState | null;
  others: { id: string; at: [number, number, number, number]; age: number; jump: number; shots: number; shot: [number, number, number] | null }[];
}
interface Seat { player: string; secret: string; topic: string }

/** `code` is a server rule such as "full", or "network" when the server was not reached. */
export class NetError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** The anonymous tag says that nobody holds this phone. Any server passes it along. */
export const BOT = 'b0700000-0000-4000-8000-';
export const isBot = (p: { tag: string | null }) => !!p.tag?.startsWith(BOT);

/** Whoever runs the room: the database, or this phone itself for a round against the computer. */
export interface Server {
  readonly solo?: boolean;
  rpc<T>(fn: string, args: object, keepalive?: boolean): Promise<T>;
  /** Returns a way to stop listening. */
  listen(topic: string, hear: { state: (s: RoomState) => void; hit: (h: HitEvent) => void; link: (on: boolean) => void }): () => void;
}

async function rpc<T>(fn: string, args: object, keepalive = false): Promise<T> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 7000);
  try {
    const res = await fetch(`${URL_BASE}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: KEY, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: abort.signal,
      keepalive,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw new NetError(data?.code === 'P0001' ? data.message : 'network');
    return data as T;
  } catch (e) {
    throw e instanceof NetError ? e : new NetError('network');
  } finally {
    clearTimeout(timer);
  }
}

export const online: Server = {
  rpc,
  listen(topic, hear) {
    const client = new RealtimeClient(`${URL_BASE.replace(/^http/, 'ws')}/realtime/v1`, { params: { apikey: KEY }, accessToken: async () => KEY });
    client
      .channel(topic, { config: { private: true } })
      .on('broadcast', { event: 'state' }, ({ payload }) => hear.state(payload as RoomState))
      .on('broadcast', { event: 'hit' }, ({ payload }) => hear.hit(payload as HitEvent))
      .subscribe((status, err) => {
        hear.link(status === 'SUBSCRIBED');
        if (status !== 'SUBSCRIBED' && status !== 'CLOSED') console.warn('realtime', status, err?.message ?? '');
      });
    return () => {
      void client.removeAllChannels().then(() => undefined);
      void client.disconnect();
    };
  },
};

export class Room {
  onState: (s: RoomState) => void = () => {};
  onHit: (h: HitEvent) => void = () => {};
  onLink: (connected: boolean) => void = () => {};
  onGone: () => void = () => {};
  private seat: Seat | null = null;
  /** Changed only between rooms. */
  server: Server = online;
  private deaf: (() => void) | null = null;
  private timer = 0;
  private lastAt = 0;

  get me() {
    return this.seat?.player ?? '';
  }

  async create(name: string, house: number | null = null, server: Server = online) {
    this.server = server;
    this.sit(await server.rpc('create_room', { p_name: name, p_tag: myTag(), p_house: house }));
  }

  async join(code: string, name: string) {
    this.server = online;
    this.sit(await online.rpc('join_room', { p_code: code, p_name: name, p_tag: myTag() }));
  }

  /** Returns to the same seat after an accidental page reload. */
  async resume(): Promise<boolean> {
    let seat: Seat | null = null;
    try {
      seat = JSON.parse(sessionStorage.getItem(STORE) ?? 'null');
    } catch { /* storage unavailable */ }
    if (!seat) return false;
    try {
      const state = await this.server.rpc<RoomState>('sync_room', { p_player: seat.player, p_secret: seat.secret });
      this.sit({ ...seat, state });
      return true;
    } catch {
      this.forget();
      return false;
    }
  }

  private sit({ state, ...seat }: Seat & { state: RoomState }) {
    this.close();
    this.seat = seat;
    this.lastAt = 0;
    if (!this.server.solo) try {
      sessionStorage.setItem(STORE, JSON.stringify(seat));
    } catch { /* storage unavailable */ }
    this.accept(state);
    this.deaf = this.server.listen(seat.topic, {
      state: (s) => this.accept(s),
      hit: (h) => {
        this.accept(h.state);
        this.onHit(h);
      },
      link: (on) => {
        this.onLink(on);
        // Catch up on anything missed while joining or reconnecting.
        if (on) void this.sync();
      },
    });
    this.timer = window.setInterval(() => void this.sync(), SYNC_MS);
  }

  /** Messages can arrive out of order; only newer server states count. */
  /** News from any source; older ones are ignored. */
  accept(s: RoomState) {
    if (s.at < this.lastAt) return;
    this.lastAt = s.at;
    this.onState(s);
  }

  private auth() {
    if (!this.seat) throw new NetError('gone');
    return { p_player: this.seat.player, p_secret: this.seat.secret };
  }

  async sync() {
    if (!this.seat || document.hidden) return;
    const { player } = this.seat;
    try {
      const s = await this.server.rpc<RoomState>('sync_room', this.auth());
      if (this.me === player) this.accept(s);
    } catch (e) {
      if (this.me !== player || (e as NetError).code !== 'gone') return;
      this.close();
      this.forget();
      this.onGone();
    }
  }

  async ready(on: boolean) {
    this.accept(await this.server.rpc<RoomState>('set_ready', { ...this.auth(), p_ready: on }));
  }

  /** Shares the shirt colour of a player this phone has just scanned. */
  async shirt(target: string, shirt: Tone | null) {
    this.accept(await this.server.rpc<RoomState>('set_shirt', { ...this.auth(), p_target: target, p_shirt: shirt }));
  }

  async stations(rooms: RoomName[]) {
    this.accept(await this.server.rpc<RoomState>('set_stations', { ...this.auth(), p_stations: rooms }));
  }

  /** Agrees to highlight clips, or stops them for the whole room. */
  async clips(on: boolean) {
    this.accept(await this.server.rpc<RoomState>('set_clips', { ...this.auth(), p_on: on }));
  }

  async scan(station: number) {
    const r = await this.server.rpc<ScanResult>('scan_station', { ...this.auth(), p_station: station });
    if (r.state) this.accept(r.state);
    return r;
  }

  /** `target` is the player this phone recognised, or null for a miss. */
  async shoot(target: string | null) {
    const r = await this.server.rpc<ShotResult>('shoot', { ...this.auth(), p_target: target });
    if (r.state) this.accept(r.state);
    return r;
  }

  // ---------- The house of characters ----------

  async house(no: number) {
    this.accept(await this.server.rpc<RoomState>('set_house', { ...this.auth(), p_house: no }));
  }

  /** Tells the others, and the server, which weapon this player holds. */
  async arm(weapon: OwnWeapon) {
    this.accept(await this.server.rpc<RoomState>('set_weapon', { ...this.auth(), p_weapon: weapon }));
  }

  /** Shows the room this player's rank and colours. */
  async look(look: number) {
    this.accept(await this.server.rpc<RoomState>('set_look', { ...this.auth(), p_look: look }));
  }

  async game(game: Game | 'party') {
    this.accept(await this.server.rpc<RoomState>('set_game', { ...this.auth(), p_game: game }));
  }

  /** Says where this player is, and hears where the others are. */
  walk(n: number, jump: number, x: number, z: number, yaw: number, pitch: number) {
    return this.server.rpc<WalkReply>('house_move', { ...this.auth(), p_n: n, p_jump: jump, p_x: x, p_z: z, p_yaw: yaw, p_pitch: pitch });
  }

  pass(to: string, note: unknown) {
    return this.server.rpc<null>('house_note', { ...this.auth(), p_to: to, p_note: note });
  }

  async fire(target: string | null, x: number, z: number, dir: number[], end: number[], seen: number[] | null) {
    const r = await this.server.rpc<ShotResult>('house_shoot', { ...this.auth(), p_target: target, p_x: x, p_z: z, p_dir: dir, p_end: end, p_seen: seen });
    if (r.state) this.accept(r.state);
    return r;
  }

  leave() {
    if (this.seat) void this.server.rpc('leave_room', this.auth(), true).catch(() => {});
    this.close();
    this.forget();
  }

  private forget() {
    this.seat = null;
    try {
      sessionStorage.removeItem(STORE);
    } catch { /* storage unavailable */ }
  }

  private close() {
    clearInterval(this.timer);
    this.deaf?.();
    this.deaf = null;
  }
}
