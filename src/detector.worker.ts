/// <reference lib="webworker" />
import { Engine } from './engine';

// The page's CSP does not cover worker scripts, so block every request to another server here,
// including MediaPipe's own usage metrics.
const own = (url: unknown) => {
  const u = new URL(url instanceof Request ? url.url : String(url), self.location.href);
  if (u.origin !== self.location.origin && u.protocol !== 'blob:' && u.protocol !== 'data:') throw new TypeError(`Blocked: ${u.origin}`);
};
const realFetch = self.fetch.bind(self);
self.fetch = async (input, init) => {
  own(input);
  return realFetch(input, init);
};
const realOpen = XMLHttpRequest.prototype.open as (...a: unknown[]) => void;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
  own(args[1]);
  realOpen.apply(this, args);
} as typeof XMLHttpRequest.prototype.open;
self.WebSocket = class {
  constructor() {
    throw new TypeError('Blocked');
  }
} as unknown as typeof WebSocket;

let engine: Engine | null = null;
const blank = () => {
  const c = new OffscreenCanvas(320, 320);
  c.getContext('2d');
  return c.transferToImageBitmap();
};
self.onmessage = async ({ data }: MessageEvent<{ base?: string; id?: number; frame?: ImageBitmap }>) => {
  try {
    if (data.base) {
      engine = await Engine.create(data.base, blank, (part) => self.postMessage({ part }));
      self.postMessage({ ready: engine.delegate });
    } else if (data.frame) {
      const t0 = performance.now();
      const boxes = engine!.detect(data.frame);
      data.frame.close();
      self.postMessage({ id: data.id, boxes, ms: performance.now() - t0 });
    }
  } catch (e) {
    self.postMessage({ id: data.id, error: String(e) });
  }
};
