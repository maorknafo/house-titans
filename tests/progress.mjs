// Ranks and missions: node tests/progress.mjs
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const P = await vite.ssrLoadModule('/src/progress.ts');
const { t, setLang } = await vite.ssrLoadModule('/src/i18n.ts').catch(() => ({}));
const ok = (s) => console.log('PASS', s);
const { STEPS, RANKS, GIFTS, METALS, BEAMS, GLOWS, PAINTS, MISSIONS, FEATS } = P;

assert.equal(METALS.length, RANKS); assert.equal(GIFTS.length, RANKS - 1); assert.equal(BEAMS.length, GLOWS.length);
assert.equal(new Set(GIFTS.map((g) => g.part + g.at)).size, GIFTS.length);
assert.equal(GIFTS.length, BEAMS.length - 1 + PAINTS.length - 1);
for (const part of ['beam', 'paint']) for (let i = 0; i < (part === 'beam' ? BEAMS : PAINTS).length; i++) assert.ok(P.opens(part, i) >= 1 && P.opens(part, i) <= RANKS);
ok('every rank opens one colour, and every colour has its rank');

let at = 0; for (let i = 0; i < STEPS.length; i++) { assert.equal(P.rankOf(at).rank, i + 1); assert.equal(P.rankOf(at + STEPS[i] - 1).rank, i + 1); at += STEPS[i]; }
assert.deepEqual(P.rankOf(at), { rank: RANKS, have: 0, need: 0, part: 1 }); assert.equal(P.rankOf(1e7).rank, RANKS);
ok('ranks begin where they should');

for (const junk of [null, 5, 'x', {}, { xp: -4, open: 7 }, { xp: NaN, open: [null, { id: 'nope' }, { id: 'hits', have: 1e9 }, { id: 'hits' }], beam: 5, paint: 99, last: {} }]) {
  const p = P.mend(junk);
  assert.equal(p.open.length, 3); assert.equal(new Set(p.open.map((o) => o.id)).size, 3); assert.equal(p.xp, 0); assert.equal(p.beam + p.paint, 0); assert.equal(p.last, '');
  for (const o of p.open) assert.ok(o.have < MISSIONS[o.id].goal);
}
ok('a broken or edited store never breaks the game, nor opens colours');

// A long life: always three different missions, points only go up, everything can be reached.
const seen = new Set(); let p; let rounds;
// Ten lives: missions come at random, so one life may miss one.
for (let life = 0; life < 10; life++) {
p = P.mend(null); rounds = 0;
while (P.rankOf(p.xp).rank < RANKS) {
  const r = Math.random;
  const f = { ...FEATS, won: r() < 0.5, elims: Math.floor(r() * 8), hits: 5 + Math.floor(r() * 20), points: 400 + r() * 700, hunt: r() < 0.2, friends: r() < 0.2, stars: Math.floor(r() * 2), weapon: ['pulse', 'plasma', 'rail', null][Math.floor(r() * 4)], gold: Math.floor(r() * 2), powers: Math.floor(r() * 4), dark: Math.floor(r() * 2), rush: Math.floor(r() * 2), row: Math.floor(r() * 5), crown: Math.floor(r() * 25), party: Number(r() < 0.1) };
  const { next, gain } = P.after(p, f);
  assert.ok(gain.round >= 50 && gain.round <= 250 && gain.to === gain.from + gain.total && next.xp === gain.to);
  assert.equal(new Set(next.open.map((o) => o.id)).size, 3); assert.ok(next.open.filter((o) => ['pulse', 'plasma', 'rail'].includes(o.id)).length <= 1);
  for (const o of next.open) { assert.ok(o.have < MISSIONS[o.id].goal); assert.ok(!gain.done.includes(o.id)); seen.add(o.id); }
  p = next; if (++rounds > 1000) break;
}
assert.ok(rounds > 35 && rounds < 110, String(rounds));
}
assert.equal(seen.size, Object.keys(MISSIONS).length);
ok(`the top is ${rounds} rounds away`);
assert.ok(P.after(P.mend(null), { ...FEATS, points: 300 }).gain.to >= STEPS[0]); ok('one lost round is enough for the first rank');

for (const l of ['he', 'en']) { globalThis.document ??= { documentElement: {}, querySelectorAll: () => [] }; setLang(l);
  assert.equal(t('rankNames').split(',').length, RANKS); assert.equal(t('beamNames').split(',').length, BEAMS.length); assert.equal(t('paintNames').split(',').length, PAINTS.length);
  for (const id in MISSIONS) assert.ok(t(`m_${id}`, MISSIONS[id].goal).length > 4 && !/[{}]/.test(t(`m_${id}`, 1))); }
ok('everything has a name in both languages');
await vite.close();
