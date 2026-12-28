// Who counts as the target when the picture shakes, blurs or changes its light: node tests/tracker.mjs
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { Tracker, GRACE_MS } = await vite.ssrLoadModule('/src/tracker.ts');
const ok = (n) => console.log('PASS', n);
const box = (x, score = 0.8, w = 100) => ({ x: x - w / 2, y: 100, w, h: 260, score });
const mine = () => ({ id: 'r', other: false, tone: null });
const stranger = () => ({ id: null, other: true, tone: null });
const unclear = () => ({ id: null, other: false, tone: null });
const start = (looks = 4) => { const t = new Tracker(); for (let i = 0; i < looks; i++) t.update([box(200)], mine, i * 100); return t; };
const aim = (t, now, x = 200) => t.aim(x, 230, now, GRACE_MS);
{ const t = start(); t.update([box(210, 0.3)], unclear, 400); assert.equal(aim(t, 400).id, 'r'); ok('a dark or blurred look keeps the name of someone who is followed'); }
{ const t = start(); t.update([], mine, 400); assert.equal(aim(t, 400).id, 'r'); t.update([], mine, 700); assert.equal(aim(t, 700), null); ok('lost for one look is still a hit, for longer it is not'); }
{ const t = start(); t.update([box(500, 0.8)], stranger, 400); assert.equal(aim(t, 400, 500).who, 'other'); ok('moving on to somebody else is no hit'); }
{ const t = start(); t.update([box(290)], mine, 400); assert.equal(aim(t, 400, 200), null); ok('a clear miss beside the player stays a miss'); }
{ const t = start(); for (const n of [400, 500]) t.update([box(200)], stranger, n); assert.equal(aim(t, 500).who, 'other'); ok('two looks in another colour take the name back'); }
{ const t = new Tracker(); t.update([box(200)], unclear, 0); assert.equal(aim(t, 0).who, 'unclear'); t.update([box(600, 0.35)], mine, 100); assert.equal(aim(t, 100, 600), null); ok('nobody has a name before showing the shirt, and a faint shape is nobody'); }
{ const t = start(); t.update([box(200), box(230)], (b) => (b.x < 170 ? mine() : stranger()), 400); t.update([box(200), box(225)], unclear, 500); assert.notEqual(aim(t, 500)?.who, 'player'); ok('two people who cross have to show their shirts again'); }
{ const t = new Tracker(); t.tones('r', [50, 30, 40]); for (let i = 0; i < 4; i++) t.update([box(200)], mine, i * 100); t.update([box(200)], () => ({ id: null, other: false, tone: [35, 22, 20] }), 400); assert.equal(t.tones('r', [50, 30, 40]).length, 2); t.update([box(200)], () => ({ id: null, other: false, tone: [-60, 10, 50] }), 500); assert.equal(t.tones('r', [50, 30, 40]).length, 2); assert.equal(t.tones('r', [0, 0, 80]).length, 1); ok('other light is learned, another colour is not, and a new scan starts over'); }
{ const t = start(); t.update([box(200)], () => ({ id: 'q', other: false, tone: null }), 400); assert.equal(aim(t, 400).id, 'q'); ok('another scanned shirt is that other player at once'); }
await vite.close();
