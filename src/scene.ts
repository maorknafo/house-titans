// Draws what the player sees into the vertical picture used by clips and the results card.
import { type Rect, toVideo } from './geometry';
import { lang } from './i18n';
import { logo } from './logo';

export const W = 576;
export const H = 1024;
export const INK = '#0b1215';
export const BONE = '#e9e4d6';
const SIGNAL = '#f0642d';

const mark = new Image();
mark.src = `data:image/svg+xml,${encodeURIComponent(
  logo(['HOUSE', 'TITANS'], '').replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="357"')
    .replaceAll('currentColor', BONE).replaceAll('class="visor"', `stroke="${SIGNAL}"`))}`;

export function drawLogo(g: CanvasRenderingContext2D, x: number, y: number, w: number) {
  if (mark.complete && mark.naturalWidth) g.drawImage(mark, x, y, w, (w * mark.naturalHeight) / mark.naturalWidth);
}

/** The house shape used all over the game. */
export function gable(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, roof: number, fill: string | CanvasGradient) {
  g.beginPath();
  for (const [px, py] of [[x + w / 2, y], [x + w, y + roof], [x + w, y + h], [x, y + h], [x, y + roof]]) g.lineTo(px, py);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

export function orange(g: CanvasRenderingContext2D, x: number, w: number) {
  const l = g.createLinearGradient(x, 0, x + w, 0);
  l.addColorStop(0, '#ff9a62');
  l.addColorStop(0.55, SIGNAL);
  l.addColorStop(1, '#c4460f');
  return l;
}

/** Centred text that shrinks to fit. */
export function words(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, max = W - 60, weight = 900) {
  g.direction = lang() === 'he' ? 'rtl' : 'ltr';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${weight} ${size}px Titan, sans-serif`;
  const wide = g.measureText(text).width;
  if (wide > max) g.font = `${weight} ${Math.floor((size * max) / wide)}px Titan, sans-serif`;
  g.fillStyle = color;
  g.fillText(text, x, y);
}

const read = (selector: string) => document.querySelector(selector)?.textContent ?? '';

/** One frame: camera, night vision, weapon, effects, then the few signs a viewer needs. Nobody's name is shown. */
export function drawScene(g: CanvasRenderingContext2D, video: HTMLVideoElement, weapon: HTMLCanvasElement | undefined, effects: HTMLCanvasElement, dark: boolean) {
  const [vw, vh] = [innerWidth, innerHeight];
  // The part of the screen that has the shape of the clip.
  const w = Math.min(vw, (vh * W) / H);
  const h = (w * H) / W;
  const part: Rect = { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
  if (video.videoWidth) {
    const s = toVideo(part, vw, vh, video.videoWidth, video.videoHeight);
    g.drawImage(video, s.x, s.y, s.w, s.h, 0, 0, W, H);
  }
  if (dark) {
    g.globalCompositeOperation = 'saturation';
    g.fillStyle = '#808080';
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = '#9df5b2';
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
  }
  for (const layer of [weapon, effects]) {
    if (!layer?.width) continue;
    const [kx, ky] = [layer.width / vw, layer.height / vh];
    g.drawImage(layer, part.x * kx, part.y * ky, w * kx, h * ky, 0, 0, W, H);
  }
  g.strokeStyle = BONE;
  g.lineWidth = 3;
  g.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    g.moveTo(W / 2 + Math.cos(a) * 44, H / 2 + Math.sin(a) * 44);
    g.lineTo(W / 2 + Math.cos(a) * 26, H / 2 + Math.sin(a) * 26);
  }
  g.stroke();

  gable(g, W / 2 - 62, 26, 124, 92, 28, BONE);
  g.fillStyle = `${INK}d9`;
  g.fillRect(W / 2 - 172, 40, 108, 66);
  g.fillRect(W / 2 + 64, 40, 108, 66);
  const rtl = lang() === 'he' ? 1 : -1;
  words(g, read('#clock'), W / 2, 80, 38, INK);
  words(g, read('#mine'), W / 2 + rtl * 118, 75, 46, '#39d0ff');
  words(g, read('#theirs'), W / 2 - rtl * 118, 75, 46, '#ff8a61');

  const title = read('.banner strong');
  if (title) {
    gable(g, W / 2 - 200, 180, 400, 170, 54, orange(g, W / 2 - 200, 400));
    words(g, title, W / 2, 286, 74, '#141d20', 370);
  }
  const caption = read('#caption');
  if (caption) {
    g.font = '700 30px Titan, sans-serif';
    const wide = Math.min(W - 80, g.measureText(caption).width + 44);
    g.fillStyle = `${INK}e0`;
    g.fillRect((W - wide) / 2, 664, wide, 56);
    words(g, caption, W / 2, 693, 30, BONE, W - 110, 700);
  }
  drawLogo(g, 28, H - 128, 156);
}
