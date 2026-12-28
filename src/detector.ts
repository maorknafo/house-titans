import type { Engine } from './engine';
import { type Box, type Rect, screenRegion, toVideo } from './geometry';

const INPUT_WIDTH = 384;
const WORKER_START_MS = 45_000;
/** Width of the tiny copy used for reading shirt colours. */
const LOOK_WIDTH = 128;

/** People in screen pixels, with a tiny in-memory copy of the same frame. */
export interface Seen { people: Box[]; look: ImageData | null; region: Rect; /** When the picture was taken. */ at: number }
export const onLook = (b: Box, { region, look }: Seen): Box => {
  const k = (look?.width ?? 0) / region.w;
  return { x: (b.x - region.x) * k, y: (b.y - region.y) * k, w: b.w * k, h: b.h * k, score: b.score };
};
type Reply = { part?: number; ready?: string; id?: number; boxes?: Box[]; ms?: number; error?: string };

/** On-device person detection. Frames live in memory for one detection; nothing is stored or sent. */
export class PersonDetector {
  engineName = '';
  lastMs = 0;
  /** Download progress, from 0 to 1. */
  onPart: (part: number) => void = () => {};
  private worker: Worker | null = null;
  private engine: Engine | null = null;
  private loading: Promise<void> | null = null;
  private readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d', { alpha: false })!;
  private readonly tiny = document.createElement('canvas');
  private readonly tinyCtx = this.tiny.getContext('2d', { alpha: false, willReadFrequently: true })!;
  private readonly waiting = new Map<number, { resolve: (b: Box[]) => void; reject: (e: Error) => void }>();
  private nextId = 1;

  /** Safe to call repeatedly; a failed load can be retried. */
  load(): Promise<void> {
    return (this.loading ??= this.create().catch((e) => {
      this.loading = null;
      throw e;
    }));
  }

  private async create() {
    const base = new URL('.', document.baseURI).href;
    try {
      // A worker keeps animations smooth while the model runs.
      this.engineName = `${await this.startWorker(base)} worker`;
    } catch (e) {
      console.warn('Worker detection unavailable, using the page', e);
      this.worker?.terminate();
      this.worker = null;
      const { Engine } = await import('./engine');
      this.canvas.width = this.canvas.height = 320;
      this.engine = await Engine.create(base, () => this.canvas, (part) => this.onPart(part));
      this.engineName = `${this.engine.delegate} page`;
    }
  }

  private startWorker(base: string): Promise<string> {
    if (!('OffscreenCanvas' in window) || !('createImageBitmap' in window)) return Promise.reject(new Error('unsupported'));
    return new Promise((resolve, reject) => {
      const w = (this.worker = new Worker(new URL('./detector.worker.ts', import.meta.url)));
      const timer = setTimeout(() => reject(new Error('worker start timeout')), WORKER_START_MS);
      w.onerror = (e) => {
        reject(new Error(e.message || 'worker error'));
        this.failAll(e.message);
      };
      w.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (data.part !== undefined) return this.onPart(data.part);
        if (data.id === undefined) {
          clearTimeout(timer);
          return data.ready ? resolve(data.ready) : reject(new Error(data.error));
        }
        const job = this.waiting.get(data.id);
        this.waiting.delete(data.id);
        if (data.ms) this.lastMs = data.ms;
        if (data.boxes) job?.resolve(data.boxes);
        else job?.reject(new Error(data.error));
      };
      w.postMessage({ base });
    });
  }

  private failAll(why: string) {
    for (const job of this.waiting.values()) job.reject(new Error(why || 'worker error'));
    this.waiting.clear();
  }

  /** Captures the current video frame immediately and resolves with the people in it, in screen pixels. */
  async detect(video: HTMLVideoElement, vw: number, vh: number): Promise<Seen> {
    const region = screenRegion(vw, vh);
    const at = performance.now();
    if (video.readyState < 2 || !video.videoWidth) return { people: [], look: null, region, at };
    const src = toVideo(region, vw, vh, video.videoWidth, video.videoHeight);
    const height = Math.round((INPUT_WIDTH * region.h) / region.w);
    if (this.canvas.width !== INPUT_WIDTH || this.canvas.height !== height) {
      this.canvas.width = INPUT_WIDTH;
      this.canvas.height = height;
    }
    this.ctx.drawImage(video, src.x, src.y, src.w, src.h, 0, 0, INPUT_WIDTH, height);
    const lookH = Math.round((LOOK_WIDTH * region.h) / region.w);
    if (this.tiny.width !== LOOK_WIDTH || this.tiny.height !== lookH) {
      this.tiny.width = LOOK_WIDTH;
      this.tiny.height = lookH;
    }
    this.tinyCtx.drawImage(this.canvas, 0, 0, LOOK_WIDTH, lookH);
    const look = this.tinyCtx.getImageData(0, 0, LOOK_WIDTH, lookH);
    let boxes: Box[];
    if (this.worker) {
      const frame = await createImageBitmap(this.canvas);
      const id = this.nextId++;
      boxes = await new Promise<Box[]>((resolve, reject) => {
        this.waiting.set(id, { resolve, reject });
        this.worker!.postMessage({ id, frame }, [frame]);
      });
    } else {
      const t0 = performance.now();
      boxes = this.engine!.detect(this.canvas);
      this.lastMs = performance.now() - t0;
    }
    const k = region.w / INPUT_WIDTH;
    const people = boxes.map((b) => ({ x: region.x + b.x * k, y: region.y + b.y * k, w: b.w * k, h: b.h * k, score: b.score }));
    return { people, look, region, at };
  }
}
