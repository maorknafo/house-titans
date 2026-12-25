import { RealtimeClient } from '@supabase/realtime-js';

const URL_BASE = import.meta.env.VITE_SUPABASE_URL as string;
const KEY = import.meta.env.VITE_SUPABASE_KEY as string;
const STORE = 'house-titans-seat';
const SYNC_MS = 9000;

export interface Player {
  id: string; slot: number; name: string; ready: boolean; online: boolean;
  hits: number; elims: number; shots: number; health: number;
  /** Milliseconds until this player returns, and until protection ends. */
  outIn: number; safeIn: number;
}
export interface Rules { health: number; damage: number; cooldownMs: number; outMs: number; safeMs: number; roundMs: number }
export interface RoomState {
  code: string; phase: 'lobby' | 'live' | 'over'; startsIn: number | null; endsIn: number | null; at: number;
  rules: Rules; winner: string | null; players: Player[];
}
export interface HitEvent { by: string; target: string; out: boolean; hits: number; state: RoomState }
export interface ShotResult { ok: boolean; hit?: boolean; out?: boolean; hits: number; reason?: string; state?: RoomState }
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
    this.sit(await rpc('create_room', { p_name: name }));
  }

  async join(code: string, name: string) {
    this.sit(await rpc('join_room', { p_code: code, p_name: name }));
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

  async shoot(hit: boolean) {
    const r = await rpc<ShotResult>('shoot', { ...this.auth(), p_hit: hit });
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
