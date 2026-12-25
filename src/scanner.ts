import { screenRegion, toVideo } from './geometry';
import { readStation } from './stations';

const WIDTH = 480;
/** Every other look takes only the middle, enlarged, to read codes from further away. */
const ZOOM = 0.55;

/**
 * Reads station codes from the live picture, away from the page's own thread.
 * Frames live in memory for one look; only the station number leaves this class.
 */
export class Scanner {
  onStation: (n: number) => void = () => {};
  private worker: Worker | null = null;
  private busy = false;
  private last = 0;
  private close = false;
  private readonly canvas = document.createElement('canvas');
  private readonly g = this.canvas.getContext('2d', { alpha: false, willReadFrequently: true })!;

  /** Call on every frame; looks at most once every `every` ms. */
  look(video: HTMLVideoElement, now: number, every: number) {
    if (this.busy || now - this.last < every || video.readyState < 2 || !video.videoWidth) return;
    this.last = now;
    this.busy = true;
    this.close = !this.close;
    const full = screenRegion(innerWidth, innerHeight);
    const k = this.close ? ZOOM : 1;
    const r = { x: full.x + (full.w * (1 - k)) / 2, y: full.y + (full.h * (1 - k)) / 2, w: full.w * k, h: full.h * k };
    const s = toVideo(r, innerWidth, innerHeight, video.videoWidth, video.videoHeight);
    const height = Math.round((WIDTH * r.h) / r.w);
    if (this.canvas.width !== WIDTH || this.canvas.height !== height) {
      this.canvas.width = WIDTH;
      this.canvas.height = height;
    }
    this.g.drawImage(video, s.x, s.y, s.w, s.h, 0, 0, WIDTH, height);
    const img = this.g.getImageData(0, 0, WIDTH, height);
    this.start().postMessage(img, [img.data.buffer]);
  }

  private start() {
    if (this.worker) return this.worker;
    const w = (this.worker = new Worker(new URL('./qr.worker.ts', import.meta.url)));
    w.onmessage = ({ data }: MessageEvent<string | null>) => {
      this.busy = false;
      const n = data ? readStation(data) : 0;
      if (n) this.onStation(n);
    };
    // Stays busy: a phone that cannot scan plays on without stations.
    w.onerror = (e) => console.warn('Station scanning unavailable', e.message);
    return w;
  }
}
