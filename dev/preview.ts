import { banner } from '../src/banner';
import { Effects } from '../src/fx';
import { attach, setShift, sfx } from '../src/sound';
import type { WeaponId } from '../src/weapons/models';
import { Rig } from '../src/weapons/rig';

const q = new URLSearchParams(location.search);
let T = 0;
performance.now = () => T;
type Cue = [number, () => void];
const stage = document.getElementById('hands')!;
const cam = document.getElementById('cam') as HTMLCanvasElement;
// Canvas stands in for the camera.
Object.assign(cam, { videoWidth: 390, videoHeight: 844, readyState: 4 });
const img = new Image();
img.src = q.get('bg')!;
await img.decode();
await document.fonts.load('700 40px Chakra');
await document.fonts.load('900 40px Rubik', 'א');
const rig = new Rig(560);
const fx = new Effects(document.getElementById('overlay') as HTMLCanvasElement, cam as unknown as HTMLVideoElement);
rig.mount(stage, 'hand');
fx.resize(390, 844);
let audio = false;
const shot = (id: WeaponId, n: number) => {
  sfx.fire(id);
  if (!audio) {
    rig.fire(T);
    fx.fire(id, rig.muzzle());
  }
  hits.push([T + 55, () => {
    sfx.impact(n, id);
    if (!audio) fx.impact(box(), 20, id);
  }]);
};
const swap = (id: WeaponId) => {
  sfx.equip(id);
  if (!audio) rig.select(id, T);
};
const hits: Cue[] = [];
const box = () => ({ x: 95 + Math.sin(T / 900) * 26, y: 215, w: 200, h: 440, score: 1 });
const cues: Cue[] = [
  [100, () => sfx.equip('pulse')],
  [1000, () => shot('pulse', 1)], [1600, () => shot('pulse', 2)], [2200, () => shot('pulse', 3)],
  [3000, () => swap('plasma')], [4000, () => shot('plasma', 1)], [4900, () => shot('plasma', 2)],
  [5800, () => swap('rail')], [6900, () => shot('rail', 1)], [7900, () => shot('rail', 2)],
  [8100, () => { sfx.shieldBreak(); if (!audio) fx.shieldBreak(); }],
  [9100, () => shot('rail', 3)],
  [9170, () => { sfx.eliminate(); if (!audio) { fx.eliminate(); banner(document.getElementById('game')!, 'חוסל!', 'יואב מחוץ לקרב'); } }],
  [11200, () => { sfx.hurt(); if (!audio) fx.hurt(); }],
];
const DT = 1000 / 30;
let done = 0;
const advance = () => {
  for (let i = 0; i < 2; i++) {
    T += DT / 2;
    while (done < cues.length && cues[done][0] <= T) cues[done++][1]();
    while (hits.length && hits[0][0] <= T) hits.shift()![1]();
    if (i === 0 && Math.round(T / 100) !== Math.round((T - DT / 2) / 100)) fx.track(box());
    const g = cam.getContext('2d')!;
    g.drawImage(img, Math.sin(T / 900) * 26 - 40, -40, 470, 1017);
    rig.frame(T, DT / 2000, true);
    fx.frame(DT / 2000, rig);
  }
  document.getAnimations().forEach((a) => {
    a.pause();
    const e = a as Animation & { born?: number };
    e.born ??= T;
    a.currentTime = T - e.born;
  });
};
Object.assign(window, {
  skip: (n: number) => { for (let i = 0; i < n; i++) advance(); },
  /** Renders the soundtrack offline; returns base64 PCM and level statistics. */
  async sound() {
    audio = true;
    const c = new OfflineAudioContext(2, 44100 * 13, 44100);
    attach(c);
    T = 0;
    const all: Cue[] = cues.slice();
    for (const [t, f] of all) {
      T = t;
      setShift(t / 1000);
      f();
      for (const [h, g] of hits.splice(0)) { setShift(h / 1000); g(); }
    }
    const r = await c.startRendering();
    const [l, rr] = [r.getChannelData(0), r.getChannelData(1)];
    const pcm = new Int16Array(l.length * 2);
    let peak = 0;
    for (let i = 0; i < l.length; i++) {
      peak = Math.max(peak, Math.abs(l[i]), Math.abs(rr[i]));
      pcm[i * 2] = Math.max(-1, Math.min(1, l[i])) * 32767;
      pcm[i * 2 + 1] = Math.max(-1, Math.min(1, rr[i])) * 32767;
    }
    let s = '';
    const b = new Uint8Array(pcm.buffer);
    for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
    const loud = (t: number, d: number) => Math.sqrt(l.slice(t * 44.1, (t + d) * 44.1).reduce((a, x) => a + x * x, 0) / (d * 44.1)).toFixed(3);
    return { pcm: btoa(s), peak, rms: { pulse: loud(1000, 50), plasma: loud(4000, 50), rail: loud(6900, 50), hit: loud(1055, 200), breaks: loud(8100, 300), elim: loud(9170, 400), hurt: loud(11200, 300) } };
  },
});
document.title = 'ready';
