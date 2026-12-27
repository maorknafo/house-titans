import type { Room, WalkReply } from '../net';

export interface Place { x: number; z: number; yaw: number; pitch: number }
interface Sample extends Place { at: number }

/** Slower than this and the server is asked more often. */
const DIRECT_MS = 50;
const FRESH_MS = 900;
/** Direct packets: time, x, z, yaw, pitch, jump, shots, then where the last shot ended. */
const FIELDS = 10;

/** The way of one friend, drawn slightly in the past so that it is always smooth. */
export class Track {
  private readonly list: Sample[] = [];
  private delay = 260;
  private gap = 220;
  private last = 0;
  jump = -1;

  add(s: Place, at: number, now: number, direct: boolean) {
    const { list } = this;
    const prev = list[list.length - 1];
    if (prev && at <= prev.at) return;
    if (this.last) this.gap += (Math.min(900, now - this.last) - this.gap) * 0.12;
    this.last = now;
    const want = direct ? 95 : 90 + this.gap * 1.25;
    this.delay += (want - this.delay) * (direct ? 0.08 : 0.15);
    // The shorter way round.
    const yaw = prev ? prev.yaw + Math.atan2(Math.sin(s.yaw - prev.yaw), Math.cos(s.yaw - prev.yaw)) : s.yaw;
    list.push({ ...s, yaw, at });
    if (list.length > 30) list.shift();
  }

  clear() {
    this.list.length = 0;
  }

  get known() {
    return this.list.length > 0;
  }

  read(now: number): Place {
    const { list } = this;
    const t = now - this.delay;
    let i = list.length - 1;
    while (i > 0 && list[i].at > t) i--;
    const a = list[i];
    const b = list[i + 1];
    if (b && t > a.at) {
      const k = (t - a.at) / (b.at - a.at);
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + (b.yaw - a.yaw) * k, pitch: a.pitch + (b.pitch - a.pitch) * k };
    }
    // Nothing new yet: keep going for a moment.
    const p = list[i - 1];
    const on = b || !p ? 0 : Math.min(120, t - a.at) / Math.max(40, a.at - p.at);
    return on > 0 ? { ...a, x: a.x + (a.x - p.x) * on, z: a.z + (a.z - p.z) * on } : a;
  }
}

interface Peer { pc: RTCPeerConnection; channel: RTCDataChannel; offset: number; heard: number; tries: number }
type Note = { kind: 'offer' | 'answer'; sdp: string };

/**
 * Tells the others where this player is, two ways at once. The server hears it a few times a second and judges shots by it.
 * Phones on the same network also talk to each other directly, which is much faster. No other service is involved.
 */
export class Link {
  readonly tracks = new Map<string, Track>();
  me: () => Place & { shots: number; end: readonly number[] } = () => ({ x: 0, z: 0, yaw: 0, pitch: 0, shots: 0, end: [0, 0, 0] });
  /** The server put this player somewhere. */
  onPut: (x: number, z: number, yaw: number, back: boolean) => void = () => {};
  onShot: (id: string, end: [number, number, number]) => void = () => {};
  /** Off while nothing moves, to save battery and requests. */
  live = false;
  /** Computer players that live on this phone need no news about themselves. */
  own: (id: string) => boolean = () => false;
  /** Nobody holds a phone there. */
  bot: (id: string) => boolean = () => false;
  private readonly peers = new Map<string, Peer>();
  private readonly shots = new Map<string, { server: number; direct: number }>();
  private jump = -1;
  private n = Math.floor(Date.now() / 50) % 2 ** 31;
  private flying = 0;
  private timer = 0;
  private fast = 0;
  private sentAt = 0;
  private trip = 200;
  private closed = false;

  constructor(private readonly room: Room, private readonly here: (id: string) => boolean) {
    this.timer = window.setInterval(() => void this.report(), 40);
    this.fast = window.setInterval(() => this.shout(), DIRECT_MS);
  }

  get stats() {
    return `${Math.round(this.trip)} ms server, ${[...this.peers.keys()].filter((id) => this.direct(id)).length}/${this.tracks.size} direct`;
  }
  direct(id: string) {
    return this.own(id) || performance.now() - (this.peers.get(id)?.heard ?? -1e9) < FRESH_MS;
  }

  /** Sends at once, so the server knows where a shot came from. */
  private async report() {
    const now = performance.now();
    const all = [...this.tracks.keys()];
    const every = this.room.server.solo ? 40 : !this.live ? 450 : all.length && all.every((id) => this.direct(id)) ? 260 : 170;
    if (document.hidden || this.closed || this.flying >= 3 || now - this.sentAt < every) return;
    this.sentAt = now;
    this.flying++;
    const m = this.me();
    try {
      const r = await this.room.walk(++this.n, Math.max(0, this.jump), m.x, m.z, m.yaw, m.pitch);
      this.trip += (performance.now() - now - this.trip) * 0.2;
      if (!this.closed && r) this.hear(r);
    } catch { /* the next report comes soon; a closed room is noticed by the heartbeat */ } finally {
      this.flying--;
    }
  }

  private hear(r: WalkReply) {
    const now = performance.now();
    if (r.state) this.room.accept(r.state);
    if (r.jump > this.jump) {
      const first = this.jump < 0;
      this.jump = r.jump;
      if (r.jump > 0) this.onPut(...r.at, r.back && !first);
    }
    for (const id of this.tracks.keys()) if (!r.others.some((o) => o.id === id)) this.drop(id);
    for (const o of r.others) {
      if (this.own(o.id)) continue;
      const t = this.track(o.id);
      this.place(t, o.jump, { x: o.at[0], z: o.at[1], yaw: o.at[2], pitch: o.at[3] }, now - o.age, now, false, this.direct(o.id));
      const s = this.shots.get(o.id);
      if (!s) this.shots.set(o.id, { server: o.shots, direct: -1 });
      else if (o.shots !== s.server) {
        if (o.shots > s.server && o.shot && !this.direct(o.id)) this.onShot(o.id, o.shot);
        s.server = o.shots;
      }
      if (!this.bot(o.id) && !this.peers.has(o.id) && this.room.me < o.id) void this.call(o.id);
    }
    for (const { from, note } of r.mail ?? []) void this.answer(from, note as Note);
  }

  /** A computer player of this phone took a step, or fired. */
  local(id: string, now: number, p: Place & { jump: number; shots: number; end: number[] }) {
    if (this.closed) return;
    this.place(this.track(id), p.jump, { x: p.x, z: p.z, yaw: p.yaw, pitch: p.pitch }, now, now, true);
    const s = this.shots.get(id);
    if (s && p.shots > s.direct) this.onShot(id, p.end as [number, number, number]);
    this.shots.set(id, { server: -1, direct: p.shots });
  }

  private track(id: string) {
    let t = this.tracks.get(id);
    if (!t) this.tracks.set(id, (t = new Track()));
    return t;
  }

  private place(t: Track, jump: number, p: Place, at: number, now: number, direct: boolean, skip = false) {
    if (jump < t.jump) return;
    if (jump > t.jump) {
      t.jump = jump;
      t.clear();
    } else if (skip) return;
    t.add(p, at, now, direct);
  }

  // ---------- Phone to phone ----------

  private make(id: string, tries: number): Peer | null {
    if (typeof RTCPeerConnection === 'undefined') return null;
    this.peers.get(id)?.pc.close();
    // No outside servers: this finds phones on the same network, and everyone else goes through the game's own server.
    const pc = new RTCPeerConnection({ iceServers: [] });
    const channel = pc.createDataChannel('walk', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
    channel.binaryType = 'arraybuffer';
    const peer: Peer = { pc, channel, offset: Infinity, heard: -1e9, tries };
    this.peers.set(id, peer);
    channel.onmessage = ({ data }) => this.listen(id, peer, data as ArrayBuffer);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== 'failed' || this.peers.get(id) !== peer || this.closed) return;
      // The phone may have changed networks. Two more tries, then the server has to do.
      if (tries < 2 && this.room.me < id) setTimeout(() => !this.closed && this.tracks.has(id) && void this.call(id, tries + 1), 4000 * (tries + 1));
    };
    return peer;
  }

  private async send(id: string, { pc }: Peer) {
    await new Promise<void>((done) => {
      if (pc.iceGatheringState === 'complete') return done();
      pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done());
      setTimeout(done, 1200);
    });
    const d = pc.localDescription;
    if (d && !this.closed) await this.room.pass(id, { kind: d.type, sdp: d.sdp });
  }

  private async call(id: string, tries = 0) {
    const peer = this.make(id, tries);
    if (!peer) return;
    try {
      await peer.pc.setLocalDescription(await peer.pc.createOffer());
      await this.send(id, peer);
    } catch (e) {
      console.warn('No direct connection', e);
    }
  }

  private async answer(id: string, note: Note) {
    if (!this.here(id)) return;
    try {
      if (note.kind === 'answer') {
        const pc = this.peers.get(id)?.pc;
        if (pc?.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp: note.sdp });
        return;
      }
      const peer = this.make(id, 0);
      if (!peer) return;
      await peer.pc.setRemoteDescription({ type: 'offer', sdp: note.sdp });
      await peer.pc.setLocalDescription(await peer.pc.createAnswer());
      await this.send(id, peer);
    } catch (e) {
      console.warn('No direct connection', e);
    }
  }

  private shout() {
    if (document.hidden || this.jump < 0) return;
    const m = this.me();
    const data = new Float64Array([performance.now(), m.x, m.z, m.yaw, m.pitch, this.jump, m.shots, ...m.end]);
    for (const { channel } of this.peers.values()) if (channel.readyState === 'open' && channel.bufferedAmount < 2000) channel.send(data);
  }

  private listen(id: string, peer: Peer, data: ArrayBuffer) {
    if (data.byteLength !== FIELDS * 8 || !this.here(id)) return;
    const d = new Float64Array(data);
    if (!d.every(Number.isFinite)) return;
    const now = performance.now();
    // The fastest packet shows how far apart the two clocks are; creeping up follows their drift.
    peer.offset = Math.min(peer.offset + 0.02, now - d[0]);
    peer.heard = now;
    this.place(this.track(id), d[5], { x: d[1], z: d[2], yaw: d[3], pitch: d[4] }, d[0] + peer.offset, now, true);
    const s = this.shots.get(id) ?? { server: -1, direct: -1 };
    if (s.direct >= 0 && d[6] > s.direct) this.onShot(id, [d[7], d[8], d[9]]);
    s.direct = d[6];
    if (s.server >= 0) this.shots.set(id, s);
  }

  private drop(id: string) {
    this.tracks.delete(id);
    this.shots.delete(id);
    this.peers.get(id)?.pc.close();
    this.peers.delete(id);
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    clearInterval(this.fast);
    for (const id of [...this.tracks.keys(), ...this.peers.keys()]) this.drop(id);
  }
}
