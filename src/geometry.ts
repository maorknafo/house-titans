export interface Box { x: number; y: number; w: number; h: number; score: number }
export interface Rect { x: number; y: number; w: number; h: number }

/** Detection region height relative to its width: keeps the 320x320 model input well used on tall screens. */
const REGION_ASPECT = 1.35;
/** Boxes include empty background beside the body, so the outer edges do not count as a hit. */
const SIDE_INSET = 0.2;
const TOP_INSET = 0.03;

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

/** Everyone under the point. */
export const under = (boxes: Box[], x: number, y: number) =>
  boxes.filter((b) => {
    const [dx, dy] = [b.w * SIDE_INSET, b.h * TOP_INSET];
    return x >= b.x + dx && x <= b.x + b.w - dx && y >= b.y + dy && y <= b.y + b.h - dy;
  });
