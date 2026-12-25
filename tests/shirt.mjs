// Shirt colours across home lighting: node tests/shirt.mjs
import { judge, learn, tone } from '../src/shirt.ts';
const shirts = { red: [178, 32, 38], orange: [226, 112, 28], yellow: [232, 200, 40], green: [36, 128, 62], blue: [32, 78, 170], purple: [104, 52, 140], pink: [232, 130, 168], white: [225, 225, 222], black: [28, 28, 32] };
const lights = { day: [1, 1, 1], dim: [0.55, 0.55, 0.55], bright: [1.25, 1.25, 1.25], warm: [1.08, 0.98, 0.8], cool: [0.92, 1, 1.1] };
const lin = (c) => (c / 255) ** 2.2;
const enc = (c) => Math.max(0, Math.min(255, Math.round(255 * Math.max(0, c) ** (1 / 2.2))));
/** A figure: skin head, shirt with folds and noise, dark trousers. */
function figure(shirt, light) {
  const [width, height] = [60, 150];
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const base = y < 28 ? [205, 160, 130] : y < 75 ? shirt : [48, 52, 66];
      const fold = 1 + 0.35 * Math.sin(x / 5 + y / 13);
      const i = (y * width + x) * 4;
      base.forEach((c, k) => (data[i + k] = enc(lin(c) * light[k] * fold) + rnd() * 14));
    }
  return { data, width, height };
}
const box = { x: 4, y: 2, w: 52, h: 146, score: 1 };
let bad = 0;
let unclear = 0;
let total = 0;
for (const [a, ca] of Object.entries(shirts)) {
  const ref = learn(figure(ca, lights.day), box, 30, 52);
  if (!ref) { bad++; console.log('FAIL cannot learn', a); continue; }
  for (const [b, cb] of Object.entries(shirts))
    for (const [l, light] of Object.entries(lights)) {
      const v = judge(figure(cb, light), box, ref);
      total++;
      if (a !== b && v === 'rival') { bad++; console.log(`FAIL ${b} in ${l} light counted as ${a}`); }
      if (a === b && v !== 'rival') { unclear++; console.log(`missed: ${a} in ${l} light is ${v}`); }
    }
}
// A striped shirt has no single colour, so it must be refused.
const striped = figure([178, 32, 38], lights.day);
for (let i = 0; i < striped.data.length; i += 4) if (Math.floor(i / 4 / 60) % 6 < 3) striped.data.set([230, 230, 230], i);
if (learn(striped, box, 30, 52)) { bad++; console.log('FAIL striped shirt learned'); }
console.log(`${total} looks, wrong person accepted: ${bad}, rival missed: ${unclear}`);
process.exit(bad || unclear > 3 ? 1 : 0);
