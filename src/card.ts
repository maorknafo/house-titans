// The animated results card: made from the score alone, with nothing from the camera.
import { BONE, drawLogo, gable, H, INK, orange, W, words } from './scene';

export interface Card { how: 'win' | 'lose' | 'draw'; verdict: string; big: string; names: [string, string] | null; line: string; title: string; titleWho: string }
export const CARD_S = 5;

const out = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 4;

export function drawCard(g: CanvasRenderingContext2D, t: number, c: Card) {
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#22343b');
  sky.addColorStop(0.7, INK);
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // Hangar doors open behind the house.
  const open = out(t / 0.9);
  g.fillStyle = '#31464e';
  for (const side of [-1, 1]) for (let i = 0; i < 4; i++) g.fillRect(W / 2 + side * (open * 210 + i * 62) - (side < 0 ? 54 : 0), 0, 54, H * (0.62 - i * 0.05));
  const glow = g.createRadialGradient(W / 2, 400, 40, W / 2, 400, 430);
  glow.addColorStop(0, `rgba(240,100,45,${(c.how === 'win' ? 0.55 : 0.2) * open * (0.9 + 0.1 * Math.sin(t * 3))})`);
  glow.addColorStop(1, 'rgba(240,100,45,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  const drop = out((t - 0.25) / 0.7);
  const y = 130 - (1 - drop) * 620;
  const steel = g.createLinearGradient(80, 0, 496, 0);
  steel.addColorStop(0, '#4a646d');
  steel.addColorStop(1, '#263a42');
  const text = c.how === 'win' ? '#141d20' : BONE;
  gable(g, 66, y, 444, 430, 132, c.how === 'win' ? orange(g, 66, 444) : steel);
  const slam = out((t - 0.8) / 0.35);
  if (slam > 0) {
    g.save();
    g.globalAlpha = slam;
    g.translate(W / 2, y + 170);
    g.scale(2.2 - slam * 1.2, 2.2 - slam * 1.2);
    words(g, c.verdict, 0, 0, 92, text, 400);
    g.restore();
  }
  const count = out((t - 1.15) / 0.5);
  g.save();
  g.globalAlpha = count;
  words(g, c.big, W / 2, y + (c.names ? 288 : 300) + (1 - count) * 30, c.names ? 150 : 44, text, 400);
  if (c.names) {
    words(g, c.names[0], W / 2 + 105, y + 392, 36, text, 196, 800);
    words(g, c.names[1], W / 2 - 105, y + 392, 36, text, 196, 800);
  }
  g.restore();

  const lift = out((t - 1.7) / 0.5);
  g.save();
  g.globalAlpha = lift;
  words(g, c.line, W / 2, 616 + (1 - lift) * 24, 36, BONE, W - 80, 700);
  g.restore();
  const tag = out((t - 2.2) / 0.45);
  if (c.title && tag > 0) {
    g.save();
    g.translate((1 - tag) * -W, 0);
    g.beginPath();
    for (const [px, py] of [[72, 668], [504, 668], [536, 730], [504, 792], [72, 792], [40, 730]]) g.lineTo(px, py);
    g.closePath();
    g.fillStyle = BONE;
    g.fill();
    words(g, c.title, W / 2, 713, 56, '#141d20', 430);
    words(g, c.titleWho, W / 2, 762, 26, '#141d20', 430, 600);
    g.restore();
  }
  drawLogo(g, W / 2 - 100, H - 176, 200);
}
