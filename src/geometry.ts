export interface Box { x: number; y: number; w: number; h: number; score: number }
export interface Rect { x: number; y: number; w: number; h: number }

/** Detection region height relative to its width: keeps the 320x320 model input well used on tall screens. */
const REGION_ASPECT = 1.35;
/** Boxes include empty background beside the body, so the outer edges do not count as a hit. */
const SIDE_INSET = 0.08;

/** Region around the crosshair that is analysed, in screen pixels. */
export function screenRegion(vw: number, vh: number): Rect {
  const w = Math.min(vw, vh * REGION_ASPECT);
  const h = Math.min(vh, w * REGION_ASPECT);
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}

/** Maps a screen rect to source video pixels, matching CSS object-fit: cover. */
export function toVideo(r: Rect, vw: number, vh: number, videoW: number, videoH: number): Rect {
  const s = Math.max(vw / videoW, vh / videoH);
  return { x: (r.x + (videoW * s - vw) / 2) / s, y: (r.y + (videoH * s - vh) / 2) / s, w: r.w / s, h: r.h / s };
}

/** Most confident person under the point, or null. */
export function targetAt(boxes: Box[], x: number, y: number): Box | null {
  let best: Box | null = null;
  for (const b of boxes) {
    const pad = b.w * SIDE_INSET;
    if (x >= b.x + pad && x <= b.x + b.w - pad && y >= b.y && y <= b.y + b.h && (!best || b.score > best.score)) best = b;
  }
  return best;
}
