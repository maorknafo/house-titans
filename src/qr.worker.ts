/// <reference lib="webworker" />
import jsQR from 'jsqr';

self.onmessage = ({ data: { data, width, height } }: MessageEvent<ImageData>) => {
  const found = jsQR(data, width, height, { inversionAttempts: 'dontInvert' });
  self.postMessage(found?.data ?? null);
};
