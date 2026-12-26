import { RealtimeClient } from '@supabase/realtime-js';
import type { RoomName } from './stations';
import { myTag } from './rivals';
import type { Tone } from './shirt';

const URL_BASE = import.meta.env.VITE_SUPABASE_URL as string;
const KEY = import.meta.env.VITE_SUPABASE_KEY as string;
const STORE = 'house-titans-seat';
const SYNC_MS = 9000;

export type Role = 'duelist' | 'titan' | 'hunter' | 'minion';
export interface Player {
  /** `tag`: anonymous id of the phone. `title`: number of the title worn after a loss, until the next round. */
  id: string; slot: number; tag: string | null; title: number | null; name: string; ready: boolean; online: boolean;
  hits: number; elims: number; shots: number; health: number;
  role: Role; full: number; damage: number; cooldownMs: number; shirt: Tone | null;
  /** The next hit is stronger; `damage` already includes it. */
  charged: boolean;
  /** Agreed to highlight clips. */
  clips: boolean;
  /** Safe from the current lava. */
  grounded: boolean;
  /** Milliseconds until this player returns, and until protection ends. */
  outIn: number; safeIn: number;
}
export type Prize = 'health' | 'charge';
export interface Beacon { station: number; prize: Prize; by: string | null; opensIn: number; closesIn: number }
export interface GameEvent { kind: 'blackout' | 'lava'; startsIn: number; endsIn: number }
export interface RoomState {
  code: string; phase: 'lobby' | 'live' | 'over'; startsIn: number | null; endsIn: number | null; at: number;
  /** Three or more players hunt a Titan; two fight a duel. */
  mode: 'duel' | 'hunt'; maxPlayers: number; outMs: number;
  /** Counts the rounds played in this room. */
  round: number;
  /** The room each station hangs in; station numbers start at 1. */
  stations: RoomName[]; beacons: Beacon[]; event: GameEvent | null;
  winner: string | null; side: 'titan' | 'hunters' | null; players: Player[];
}
export interface ScanResult { ok: boolean; prize?: Prize | 'ground'; reason?: string; state?: RoomState }
export interface HitEvent { by: string; target: string; out: boolean; damage: number; was: Role; state: RoomState }
export interface ShotResult { ok: boolean; hit?: boolean; out?: boolean; reason?: string; state?: RoomState }
interface Seat { player: string; secret: string; topic: string }

/** `code` is a server rule such as "full", or "network" when the server was not reached. */
export class NetError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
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

export class Room {
  onState: (s: RoomState) => void = () => {};
  onHit: (h: HitEvent) => void = () => {};
  onLink: (connected: boolean) => void = () => {};
  onGone: () => void = () => {};
  private seat: Seat | null = null;
  private client: RealtimeClient | null = null;
  private timer = 0;
  private lastAt = 0;

  get me() {
    return this.seat?.player ?? '';
  }

  async create(name: string) {
    this.sit(await rpc('create_room', { p_name: name, p_tag: myTag() }));
  }

  async join(code: string, name: string) {
    this.sit(await rpc('join_room', { p_code: code, p_name: name, p_tag: myTag() }));
  }

  /** Returns to the same seat after an accidental page reload. */
  async resume(): Promise<boolean> {
    let seat: Seat | null = null;
    try {
      seat = JSON.parse(sessionStorage.getItem(STORE) ?? 'null');
    } catch { /* storage unavailable */ }
    if (!seat) return false;
    try {
      const state = await rpc<RoomState>('sync_room', { p_player: seat.player, p_secret: seat.secret });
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
    try {
      sessionStorage.setItem(STORE, JSON.stringify(seat));
    } catch { /* storage unavailable */ }
    this.accept(state);
    this.client = new RealtimeClient(`${URL_BASE.replace(/^http/, 'ws')}/realtime/v1`, { params: { apikey: KEY }, accessToken: async () => KEY });
    this.client
      .channel(seat.topic, { config: { private: true } })
      .on('broadcast', { event: 'state' }, ({ payload }) => this.accept(payload as RoomState))
      .on('broadcast', { event: 'hit' }, ({ payload }) => {
        this.accept((payload as HitEvent).state);
        this.onHit(payload as HitEvent);
      })
      .subscribe((status, err) => {
        this.onLink(status === 'SUBSCRIBED');
        // Catch up on anything missed while joining or reconnecting.
        if (status === 'SUBSCRIBED') void this.sync();
        else if (status !== 'CLOSED') console.warn('realtime', status, err?.message ?? '');
      });
    this.timer = window.setInterval(() => void this.sync(), SYNC_MS);
  }

  /** Messages can arrive out of order; only newer server states count. */
  private accept(s: RoomState) {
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
      const s = await rpc<RoomState>('sync_room', this.auth());
      if (this.me === player) this.accept(s);
    } catch (e) {
      if (this.me !== player || (e as NetError).code !== 'gone') return;
      this.close();
      this.forget();
      this.onGone();
    }
  }

  async ready(on: boolean) {
    this.accept(await rpc<RoomState>('set_ready', { ...this.auth(), p_ready: on }));
  }

  /** Shares the shirt colour of a player this phone has just scanned. */
  async shirt(target: string, shirt: Tone | null) {
    this.accept(await rpc<RoomState>('set_shirt', { ...this.auth(), p_target: target, p_shirt: shirt }));
  }

  async stations(rooms: RoomName[]) {
    this.accept(await rpc<RoomState>('set_stations', { ...this.auth(), p_stations: rooms }));
  }

  /** Agrees to highlight clips, or stops them for the whole room. */
  async clips(on: boolean) {
    this.accept(await rpc<RoomState>('set_clips', { ...this.auth(), p_on: on }));
  }

  async scan(station: number) {
    const r = await rpc<ScanResult>('scan_station', { ...this.auth(), p_station: station });
    if (r.state) this.accept(r.state);
    return r;
  }

  /** `target` is the player this phone recognised, or null for a miss. */
  async shoot(target: string | null) {
    const r = await rpc<ShotResult>('shoot', { ...this.auth(), p_target: target });
    if (r.state) this.accept(r.state);
    return r;
  }

  leave() {
    if (this.seat) void rpc('leave_room', this.auth(), true).catch(() => {});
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
    if (this.client) void this.client.removeAllChannels().then(() => undefined);
    void this.client?.disconnect();
    this.client = null;
  }
}
