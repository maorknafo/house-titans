// Keeps the last seconds of the player's own view in memory and cuts a short clip around the best moment.
// Nothing is written to storage or sent anywhere.
import { drawScene, H, W } from './scene';
import { tapSound } from './sound';

const FPS = 30;
const BEFORE_MS = 6500;
const AFTER_MS = 3500;
const KEEP_MS = 13000;
/** Recording gives way to the game: a frame may take this long to capture, and the game may not fall under 30 a second. */
const MAX_COST_MS = 12;
/** Slightly over 33 ms: an iPhone in Low Power Mode draws exactly 30 a second and records well. */
const MAX_FRAME_MS = 36;
const MIN_FPS = 15;
/** Test builds run on slow software drawing, so they may lift the limit. */
const STRIKES = import.meta.env.VITE_SLOW_OK ? Infinity : 3;

interface Block { at: number; l: Float32Array; r: Float32Array }
export interface Sound { rate: number; blocks: Block[] }
/** Times are in milliseconds on the page's clock. */
export interface Footage { video: EncodedVideoChunk[]; config: VideoDecoderConfig; sound: Sound | null; from: number; to: number }

export interface View { video: HTMLVideoElement; weapon: () => HTMLCanvasElement | undefined; effects: HTMLCanvasElement; dark: () => boolean }

export const VIDEO: VideoEncoderConfig = { codec: 'avc1.4d001f', width: W, height: H, bitrate: 4_000_000, framerate: FPS, latencyMode: 'realtime', avc: { format: 'avc' } };

export const canEncode = async () => {
  try {
    return 'VideoEncoder' in window && !!(await VideoEncoder.isConfigSupported(VIDEO)).supported;
  } catch {
    return false;
  }
};

export class Recorder {
  best: Footage | null = null;
  /** This phone cannot record without hurting the game, so it stays off until the page is reopened. */
  tooSlow = false;
  readonly stats = { cost: 0, fps: 0 };
  private encoder: VideoEncoder | null = null;
  private readonly canvas = document.createElement('canvas');
  private g: CanvasRenderingContext2D | null = null;
  private video: EncodedVideoChunk[] = [];
  private config: VideoDecoderConfig | null = null;
  private sound: Sound | null = null;
  private untap: (() => void) | null = null;
  private bestScore = 0;
  private pending = 0;
  private wanted: { from: number; to: number; score: number } | null = null;
  private last = 0;
  private lastKey = 0;
  private count = 0;
  private second = 0;
  private strikes = 0;

  constructor(private readonly view: View) {}

  get on() {
    return !!this.encoder;
  }

  start() {
    this.drop();
    if (this.tooSlow || !('VideoEncoder' in window)) return;
    this.canvas.width = W;
    this.canvas.height = H;
    this.g ??= this.canvas.getContext('2d', { alpha: false });
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (this.encoder !== encoder) return;
        if (meta?.decoderConfig) this.config = meta.decoderConfig;
        this.video.push(chunk);
        const old = (performance.now() - KEEP_MS) * 1000;
        while (this.video[0].timestamp < old) this.video.shift();
      },
      error: (e) => {
        console.warn('Recording stopped', e);
        if (this.encoder === encoder) this.stop();
      },
    });
    try {
      encoder.configure(VIDEO);
    } catch (e) {
      console.warn('Recording unavailable', e);
      return;
    }
    this.encoder = encoder;
    this.last = this.lastKey = this.count = this.strikes = 0;
    this.second = performance.now();
    const sound: Sound = { rate: 0, blocks: [] };
    void tapSound((rate, offsetMs, at, l, r) => {
      sound.rate = rate;
      sound.blocks.push({ at: at * 1000 + offsetMs, l, r });
      const old = performance.now() - KEEP_MS;
      while (sound.blocks[0].at < old) sound.blocks.shift();
    }).then((untap) => {
      if (this.encoder !== encoder) return untap();
      this.untap = untap;
      this.sound = sound;
    }, (e) => console.warn('Clips without sound', e));
  }

  /** Called once for every drawn game frame, right after the weapon was drawn. */
  frame(now: number, gameFrameMs: number) {
    const encoder = this.encoder;
    if (!encoder) return;
    if (now - this.second >= 1000) this.judge(now, gameFrameMs);
    if (now - this.last < 1000 / FPS - 5 || encoder.state !== 'configured' || encoder.encodeQueueSize > 3) return;
    this.last = now;
    const began = performance.now();
    drawScene(this.g!, this.view.video, this.view.weapon(), this.view.effects, this.view.dark());
    const frame = new VideoFrame(this.canvas, { timestamp: Math.round(began * 1000) });
    const keyFrame = now - this.lastKey >= 1000;
    if (keyFrame) this.lastKey = now;
    encoder.encode(frame, { keyFrame });
    frame.close();
    this.count++;
    this.stats.cost += (performance.now() - began - this.stats.cost) * 0.1;
  }

  /** Once a second: is this phone keeping up? */
  private judge(now: number, gameFrameMs: number) {
    this.stats.fps = (this.count * 1000) / (now - this.second);
    this.second = now;
    this.count = 0;
    const bad = this.stats.cost > MAX_COST_MS || gameFrameMs > MAX_FRAME_MS || this.stats.fps < MIN_FPS;
    this.strikes = bad ? this.strikes + 1 : 0;
    if (this.strikes < STRIKES) return;
    this.tooSlow = true;
    this.drop();
  }

  /** Something happened now. The highest score in the round becomes the clip; later wins a tie. */
  mark(score: number) {
    if (!this.encoder || score < this.bestScore || (this.wanted && score < this.wanted.score)) return;
    const now = performance.now();
    clearTimeout(this.pending);
    // A nearby moment that was about to be cut is kept if this one stretches past it anyway.
    this.wanted = { from: now - BEFORE_MS, to: now + AFTER_MS, score };
    this.pending = window.setTimeout(() => this.cut(), AFTER_MS);
  }

  private cut() {
    const w = this.wanted;
    this.wanted = null;
    clearTimeout(this.pending);
    if (!w || !this.config) return;
    const to = Math.min(w.to, performance.now());
    // Playback can only begin at a complete picture.
    let first = 0;
    this.video.forEach((c, i) => c.type === 'key' && c.timestamp <= w.from * 1000 && (first = i));
    const video = this.video.slice(first).filter((c) => c.timestamp <= to * 1000);
    if (video.length < FPS) return;
    const from = video[0].timestamp / 1000;
    this.best = { video, config: this.config, from, to, sound: this.sound && { rate: this.sound.rate, blocks: this.sound.blocks.filter((b) => b.at < to) } };
    this.bestScore = w.score;
  }

  /** Ends the round's recording and settles on the best moment. */
  async finish() {
    const encoder = this.encoder;
    if (encoder?.state === 'configured') await encoder.flush().catch(() => {});
    if (this.encoder !== encoder) return;
    this.cut();
    this.stop();
  }

  private stop() {
    clearTimeout(this.pending);
    this.wanted = null;
    const encoder = this.encoder;
    this.encoder = null;
    if (encoder && encoder.state !== 'closed') encoder.close();
    this.untap?.();
    this.untap = null;
    this.sound = null;
    this.video = [];
    this.config = null;
  }

  /** Stops and forgets everything, including a finished clip. */
  drop() {
    this.stop();
    this.best = null;
    this.bestScore = 0;
  }
}
