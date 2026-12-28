// Rounds between computer players on a clock of their own, without a screen: node tests/bots.mjs [rounds]
// They must keep moving, stay out of walls, obey the referee, and give a hunt that either side can win.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const N = Number(process.argv[2] ?? 8);
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { Referee } = await vite.ssrLoadModule('/src/house/referee.ts');
const { Crew } = await vite.ssrLoadModule('/src/house/bots.ts');
const { design } = await vite.ssrLoadModule('/src/house/layout.ts');
const fs = await import('node:fs');
const rules = JSON.parse(fs.readFileSync('public/house/4/house.json'));
const dice = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const turn = () => new Promise((r) => setImmediate(r));

/** One round. `levels` are the crews, each on one phone; returns what happened. */
export async function play(seed, crews, free, game = null) {
  let clock = 1000;
  const random = dice(seed * 7919 + 1);
  const ref = new Referee(() => clock, random);
  const no = 1 + ((seed * 37) % 9999);
  const plan = design(no, rules);
  const seat = await ref.rpc('create_room', { p_name: 'host', p_house: no });
  const auth = { p_player: seat.player, p_secret: seat.secret };
  const all = crews.map(([level]) => Object.assign(new Crew(ref, () => clock, random), { level }));
  const no2 = {};
  let state;
  const hits = [];
  let done = false;
  const hear = (s) => { if (done) return; state = s; done = s.phase === 'over'; if (!done) all.forEach((c) => c.state(s)); };
  ref.listen('', { state: hear, hit: (h) => (hits.push(h), all.forEach((c) => c.hit(h.by, h.target)), hear(h.state)), link() {} });
  const rpc = ref.rpc.bind(ref);
  ref.rpc = async (fn, a) => { const r = await rpc(fn, a); if (fn === 'house_shoot' && !r.ok) no2[r.reason] = (no2[r.reason] ?? 0) + 1; if (fn === 'house_move' && r.back) no2.back = (no2.back ?? 0) + 1; return r; };
  for (const [i, c] of all.entries()) {
    c.others = (id) => all.map((o) => o.bots.get(id)?.body).find((b) => b) ?? null;
    for (let k = 0; k < crews[i][1]; k++) await c.add('', Array.from({ length: 6 }, (_, j) => `${i}${j}`));
    c.enter(plan);
  }
  await rpc('set_free', { ...auth, p_free: free });
  if (game) await rpc('set_game', { ...auth, p_game: game });
  // The host only opened the door.
  await rpc('leave_room', auth);
  let still = 0; let steps = 0; const quiet = []; let last = 0;
  const from = new Map();
  for (let t = 0; t < 5000; t++) {
    clock += 50;
    for (const c of all) c.step(0.05);
    await turn();
    if (done) break;
    if (!all[0].running) continue;
    steps++;
    for (const c of all) for (const b of c.bots.values()) {
      assert.ok(b.body.fits(b.body.x, b.body.z), 'inside a wall ' + JSON.stringify([no, t, b.body.x, b.body.z, b.jump, plan.rooms.map((r) => r.name)]));
      const p = from.get(b.id);
      const alive = state.players.find((q) => q.id === b.id)?.health;
      if (!p || !alive || Math.hypot(p[0] - b.body.x, p[1] - b.body.z) > 0.4) from.set(b.id, [b.body.x, b.body.z, steps]);
      else if (steps - p[2] === 200) still++;
    }
    if (hits.length > last) { last = hits.length; quiet.push(steps); }
    if (steps % 40 === 0) await rpc('sync_room', { p_player: [...all[0].bots.values()][0].auth.p_player, p_secret: [...all[0].bots.values()][0].auth.p_secret });
  }
  const gaps = quiet.map((q, i) => (q - (quiet[i - 1] ?? 0)) / 20);
  const seconds = steps / 20;
  const crewOf = (id) => all.findIndex((c) => c.bots.has(id));
  return { no, seconds, hits: hits.length, outs: hits.filter((h) => h.out).length, still, gap: Math.max(0, ...gaps, seconds - (quiet.at(-1) ?? 0) / 20), refused: no2, side: state.side, state, crewOf,
    shots: state.players.reduce((a, p) => a + p.shots, 0), all };
}

const sum = (l, f) => l.reduce((a, x) => a + f(x), 0);
const mean = (l, f) => +(sum(l, f) / l.length).toFixed(2);
async function many(name, crews, free, n = N, game = null) {
  const t = Date.now(); const r = [];
  for (let i = 0; i < n; i++) r.push(await play(i + 1 + name.length * 100, crews, free, game));
  const refused = {}; for (const x of r) for (const k in x.refused) refused[k] = (refused[k] ?? 0) + x.refused[k];
  console.log(name.padEnd(22), JSON.stringify({ seconds: mean(r, (x) => x.seconds), shots: mean(r, (x) => x.shots), hits: mean(r, (x) => x.hits), outs: mean(r, (x) => x.outs), longestQuiet: mean(r, (x) => x.gap), still: sum(r, (x) => x.still), titanWins: free ? undefined : r.filter((x) => x.side === 'titan').length + '/' + n, refused, ms: Math.round((Date.now() - t) / n) }));
  return r;
}
const out = {};
const hunts = [];
for (const level of ['easy', 'normal', 'hard']) {
  out[level] = await many(`everyone x4 ${level}`, [[level, 4]], true);
  for (const n of [3, 5]) hunts.push(...await many(`hunt x${n} ${level}`, [[level, n]], false, N * 2));
}
const games = {};
for (const game of ['crown', 'one', 'arms', 'dark']) games[game] = await many(`${game} x4`, [['normal', 4]], true, N, game);
const mixed = await many('easy against hard', [['easy', 1], ['hard', 1]], true);
const score = (x, c) => sum(x.state.players.filter((p) => x.crewOf(p.id) === c), (p) => p.elims);
const [weak, strong] = [0, 1].map((c) => sum(mixed, (x) => score(x, c)));
const arms = {};
for (const l of ['easy', 'normal', 'hard']) for (const x of out[l]) for (const p of x.state.players) (arms[p.weapon] ??= []).push(p);
for (const w in arms) console.log(w, 'outs', mean(arms[w], (p) => p.elims), 'accuracy', +(sum(arms[w], (p) => p.hits) / sum(arms[w], (p) => p.shots)).toFixed(2));
const ok = (v, n) => { console.log(v ? 'PASS' : 'FAIL', n); if (!v) process.exitCode = 1; };
ok(games.crown.every((x) => x.state.players.reduce((a, p) => a + p.score, 0) > 90), 'somebody wears the crown most of the time: ' + games.crown.map((x) => x.state.players.map((p) => p.score).join('/')).join(' '));
ok(games.arms.filter((x) => x.seconds < 179).length >= games.arms.length / 2, 'most races are finished: ' + games.arms.map((x) => Math.round(x.seconds)).join(' '));
ok(games.dark.every((x) => x.outs > 2), 'they find each other in the dark');
const every = [...Object.values(games).flat(), ...Object.values(out).flat(), ...hunts, ...mixed];
ok(sum(every, (x) => x.still) <= every.length * 0.05, `nobody gets stuck: ${sum(every, (x) => x.still)} in ${every.length} rounds`);
ok(Math.max(...Object.values(out).flat().map((x) => x.gap)) < 45, 'no round falls asleep');
ok(mean(out.easy, (x) => x.outs) < mean(out.normal, (x) => x.outs) && mean(out.normal, (x) => x.outs) < mean(out.hard, (x) => x.outs), 'each level is stronger than the one before');
ok(strong > weak * 3, `hard beats easy ${strong} to ${weak}`);
const titans = hunts.filter((x) => x.side === 'titan').length / hunts.length;
ok(titans > 0.3 && titans < 0.7, `either side can win a hunt: the Titan ${Math.round(titans * 100)}%`);
ok(!every.some((x) => x.refused.back || x.refused.moved || x.refused.cooldown || x.refused.friend), 'every step and shot is within the rules');
await vite.close();
