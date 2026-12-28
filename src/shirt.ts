// Tells the rival from everyone else by shirt colour. Works on a tiny copy of the current frame,
// in memory only; the one thing kept is a colour.
import type { Box, Rect } from './geometry';

/** Two brightness-independent colour axes, then lightness. */
export type Tone = [u: number, v: number, light: number];
export type Verdict = 'rival' | 'other' | 'unclear';

/** Largest difference that still counts as the same shirt under other light. */
const SAME = 17;
/** Share of the shirt area that must agree. Between the two limits the answer is "unclear", which is never a hit. */
const SURE = 0.5;
const NOT = 0.2;
/** A shirt must be mostly one colour to be learned. */
const SOLID = 0.62;
const NEUTRAL = 14;

const linear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const cube = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

/** Lab colour divided by its lightness: dimming a lamp moves a pixel along lightness only. */
export function tone(r: number, g: number, b: number): Tone {
  const [R, G, B] = [linear[r], linear[g], linear[b]];
  const x = cube((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505);
  const y = cube(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const z = cube((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089);
  const light = 116 * y - 16;
  const k = 70 / (light + 16);
  return [500 * (x - y) * k, 200 * (y - z) * k, light];
}

export function apart(p: Tone, ref: Tone) {
  // White, grey and black differ only by lightness, so there it weighs more.
  const weight = Math.hypot(ref[0], ref[1]) < NEUTRAL ? 0.45 : 0.18;
  return Math.hypot(p[0] - ref[0], p[1] - ref[1], (p[2] - ref[2]) * weight);
}
const nearest = (p: Tone, refs: Tone[]) => Math.min(...refs.map((r) => apart(p, r)));
const share = (px: Tone[], ...refs: Tone[]) => (px.length ? px.filter((p) => nearest(p, refs) < SAME).length / px.length : 0);
const middle = (px: Tone[]): Tone => [0, 1, 2].map((i) => px.map((p) => p[i]).sort((a, b) => a - b)[px.length >> 1]) as Tone;

/** Body width without spread arms. */
const girth = (b: Box) => Math.min(b.w, b.h * 0.42);

function pixels(img: ImageData, r: Rect): Tone[] {
  const out: Tone[] = [];
  const [x0, y0] = [Math.max(0, Math.round(r.x)), Math.max(0, Math.round(r.y))];
  const [x1, y1] = [Math.min(img.width, Math.round(r.x + r.w) + 1), Math.min(img.height, Math.round(r.y + r.h) + 1)];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      out.push(tone(img.data[i], img.data[i + 1], img.data[i + 2]));
    }
  return out;
}

/** Samples of the chest area at a few heights. */
function chest(img: ImageData, b: Box): Tone[][] {
  // Full figure: the shirt is high in the box. Close up: it fills the lower part.
  const rows = b.h / b.w > 1.7 ? [0.26, 0.36, 0.46] : [0.3, 0.42, 0.55, 0.7];
  const w = girth(b) * 0.3;
  const h = b.h * 0.1;
  return rows.map((at) => pixels(img, { x: b.x + b.w / 2 - w / 2, y: b.y + b.h * at - h / 2, w, h }));
}

/** The colour of the chest, when it is one solid colour. */
export function solid(img: ImageData, b: Box): Tone | null {
  for (const px of chest(img, b)) {
    const ref = middle(px);
    if (px.length && share(px, ref) >= SOLID) return ref;
  }
  return null;
}

/** Colour under the crosshair, or of the chest when a print or a fold is there. Null when neither is one solid colour. Box and point are in image pixels. */
export function learn(img: ImageData, b: Box, x: number, y: number): Tone | null {
  const s = Math.max(4, girth(b) * 0.24);
  const px = pixels(img, { x: x - s / 2, y: y - s / 2, w: s, h: s });
  const ref = middle(px);
  return px.length && share(px, ref) >= SOLID ? ref : solid(img, b);
}

/** Joins several looks. Most of them must agree with each other. */
export function settle(looks: Tone[], need = looks.length): Tone | null {
  const ref = middle(looks);
  const good = looks.filter((l) => apart(l, ref) < SAME);
  return good.length >= need ? middle(good) : null;
}

/** Compares the chest area of a detected person with the rival's shirt, as it looks in one light or in several. */
export function judge(img: ImageData, b: Box, ...refs: Tone[]): Verdict {
  const best = Math.max(...chest(img, b).map((patch) => share(patch, ...refs)));
  return best >= SURE ? 'rival' : best <= NOT ? 'other' : 'unclear';
}

/** Screen colour for the "locked" chip. */
export function css([u, v, light]: Tone) {
  const k = (light + 16) / 70;
  return `lab(${light.toFixed(0)} ${(u * k).toFixed(0)} ${(v * k).toFixed(0)})`;
}

/** A player's known shirt. */
export interface Badge { id: string; shirt: Tone; /** The same shirt in other light. */ also?: Tone[] }
/** Votes reach a little further than SAME, because each phone sees colour slightly differently. */
const REACH = 21;
const RUNNER_UP = 0.15;

/** Whose shirt is this? Every chest pixel votes for the nearest known shirt; anything but a clear win has no id. */
export function identify(img: ImageData, b: Box, badges: Badge[]): { id: string | null; other: boolean } {
  let best = { id: null as string | null, top: 0, second: 0 };
  for (const patch of chest(img, b)) {
    const votes = badges.map(() => 0);
    for (const p of patch) {
      let near = REACH;
      let who = -1;
      badges.forEach((g, i) => {
        const d = nearest(p, [g.shirt, ...(g.also ?? [])]);
        if (d < near) [near, who] = [d, i];
      });
      if (who >= 0) votes[who]++;
    }
    const n = Math.max(1, patch.length);
    const order = badges.map((g, i) => ({ id: g.id, v: votes[i] / n })).sort((a, z) => z.v - a.v);
    if (order[0] && order[0].v > best.top) best = { id: order[0].id, top: order[0].v, second: order[1]?.v ?? 0 };
  }
  return { id: best.top >= SURE && best.second <= RUNNER_UP ? best.id : null, other: best.top <= NOT };
}
