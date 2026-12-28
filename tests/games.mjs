// Every game of the house, and a whole evening of them: the same on the phone and on the server. A throwaway local Postgres: DATABASE_URL=... node tests/games.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import { createServer } from 'vite';
if (!['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname)) throw new Error('Local databases only: this test drops schemas.');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query('set client_min_messages = warning; drop schema if exists game cascade; drop schema if exists realtime cascade; drop schema public cascade; create schema public; grant usage on schema public to public');
const M = 'supabase/migrations/';
for (const f of ['tests/stub.sql', M + '001_rooms.sql', 'supabase/rules.sql', ...['002_match', '003_hunt', '004_stations', '005_rivals', '006_clips'].map((n) => `${M}${n}.sql`), 'supabase/house.sql', M + '007_house.sql', M + '008_weapons.sql', M + '009_rooms.sql', M + '010_powers.sql', M + '011_look.sql', M + '012_games.sql', M + '013_flow.sql']) await db.query(fs.readFileSync(f, 'utf8'));
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { RACE_STEPS } = await vite.ssrLoadModule('/src/house/rules.ts');
const { Referee, RULES } = await vite.ssrLoadModule('/src/house/referee.ts');
const { design } = await vite.ssrLoadModule('/src/house/layout.ts');
const far = { rpc: async (fn, a) => { const k = Object.keys(a); const r = await db.query(`select public.${fn}(${k.map((n, i) => `${n} => $${i + 1}`)}) as r`, k.map((n) => (n === 'p_note' ? JSON.stringify(a[n]) : a[n]))); return r.rows[0].r; } };
let clock = 1e6;
const ok = (n) => console.log('PASS', n);
const ref = new Referee(() => clock);
const sides = [far, ref];
assert.equal(RACE_STEPS, RULES.race.steps);
const P = [[], []];
for (const n of ['A', 'B', 'C', 'D']) for (const i of [0, 1]) P[i].push(n === 'A' ? await sides[i].rpc('create_room', { p_name: n, p_house: 77 }) : await sides[i].rpc('join_room', { p_code: P[i][0].state.code, p_name: n }));
const au = (i, k) => ({ p_player: P[i][k].player, p_secret: P[i][k].secret });
const all = (fn, k, a = {}) => Promise.all([0, 1].map((i) => sides[i].rpc(fn, { ...au(i, k), ...a })));
const plain = (x, i) => ({ phase: x.phase, mode: x.mode, game: x.game, next: x.next, free: x.free, party: x.party, side: x.side, crown: P[i].findIndex((p) => p.player === x.crown), win: P[i].findIndex((p) => p.player === x.winner),
  players: x.players.map((p) => [p.name, p.role, p.weapon, p.damage, p.cooldownMs, p.health, p.elims, p.score, p.stars, p.gain]) });
const same = ([s, t], what) => { assert.deepEqual(plain(t, 1), plain(s, 0), what); return s; };
const pass = async (ms) => { clock += ms; await db.query(`update game.rooms set starts_at = starts_at - $1 * interval '1 millisecond', ends_at = ends_at - $1 * interval '1 millisecond', crown_at = crown_at - $1 * interval '1 millisecond'`, [ms]);
  await db.query(`update game.players set out_until = out_until - $1 * interval '1 millisecond', safe_until = safe_until - $1 * interval '1 millisecond', last_shot_at = last_shot_at - $1 * interval '1 millisecond', boost_until = boost_until - $1 * interval '1 millisecond'`, [ms]); };
const start = async () => { let s = await all('set_house', 0, { p_house: 1 + Math.floor(Math.random() * 9999) }); for (let k = 0; k < P[0].length; k++) s = await all('set_ready', k, { p_ready: true });
  if (s[0].mode === 'hunt') { const [a, b] = s.map((x) => x.players.findIndex((p) => p.role === 'titan')); if (a !== b) { const n = ref.seats.length; ref.cast(ref.seats[b], 'hunter', n); ref.cast(ref.seats[a], 'titan', n); } s = await all('sync_room', 0); }
  same(s, 'start'); assert.equal(s[0].phase, 'live'); await pass(s[0].startsIn + 100); return s; };
const end = async () => { const s = await all('sync_room', 0); await pass(Math.max(...s.map((x) => x.endsIn)) + 50); await all('sync_room', 0); return same(await all('sync_room', 0), 'end'); };
// Two places that see each other.
const pair = () => { for (;;) { const [p, q] = [0, 1].map(() => ref.spots[Math.floor(Math.random() * ref.spots.length)]); if (Math.hypot(p.x - q.x, p.z - q.z) > 1 && ref.sight.clear([p.x, 1.6, p.z], [q.x, 1.2, q.z]) && ref.sight.clear([p.x, 1.6, p.z], [q.x, 1.5, q.z])) return [p, q]; } };
const stand = async (k, { x, z }) => { await db.query('select game.put($1, $2, $3, 0)', [P[0][k].player, x, z]); ref.put(ref.seats.find((s) => s.id === P[1][k].player), { x, z, yaw: 0 }); };
const shoot = async (a, b) => { const [p, q] = pair(); await stand(a, p); await stand(b, q); const o = [q.x - p.x, -0.3, q.z - p.z]; const d = o.map((v) => v / Math.hypot(...o));
  await db.query('update game.players set last_shot_at = null, out_until = null, safe_until = null, boost_until = null'); for (const s of ref.seats) Object.assign(s, { lastShot: -1e9, out: 0, safe: 0, boostUntil: 0 });
  const r = await Promise.all([0, 1].map((i) => sides[i].rpc('house_shoot', { ...au(i, a), p_target: P[i][b].player, p_x: p.x, p_z: p.z, p_dir: d, p_end: [0, 1, 0], p_seen: null })));
  assert.ok(r[0].hit, JSON.stringify(r[0])); assert.equal(r[1].hit, true); assert.equal(r[1].out, r[0].out); same(r.map((x) => x.state), 'after a hit'); return r[0]; };
const kill = async (a, b) => { for (let i = 0; i < 30; i++) { const r = await shoot(a, b); if (r.out) return r; } assert.fail('nobody fell'); };
const kinds = (s) => s.powers.map((p) => p.kind).sort().join();

await assert.rejects(far.rpc('set_game', { ...au(0, 0), p_game: 'lava' }), /bad/);
for (const g of ['crown', 'one', 'arms', 'dark', 'free', 'hunt']) assert.equal(same(await all('set_game', 0, { p_game: g }), g).next, g);
ok('every game can be chosen');

await all('set_game', 1, { p_game: 'crown' });
{
  let s = await start();
  for (const x of s) assert.match(kinds(x), /crown,dark/), assert.ok(!kinds(x).includes('gold'));
  await pass(5200);
  const lie = [{ n: 12, kind: 'crown', x: ref.spots[0].x, z: ref.spots[0].z, at: 0, until: null }];
  await db.query('update game.rooms set powers = $1', [JSON.stringify(lie)]); ref.powers = [...lie];
  await stand(0, ref.spots[0]);
  const walk = async (k, { x, z }) => { const j = [(await db.query('select jump from game.walkers where player = $1', [P[0][k].player])).rows[0].jump, ref.seats[k].jump]; return Promise.all([0, 1].map((i) => sides[i].rpc('house_move', { ...au(i, k), p_n: 1e6 + clock, p_jump: j[i], p_x: x, p_z: z, p_yaw: 0, p_pitch: 0 }))); };
  s = await walk(0, ref.spots[0]); assert.equal(same(s.map((x) => x.state), 'crown').crown, P[0][0].player); assert.equal(s[0].state.powers.length, 0);
  await pass(7300); s = same(await all('sync_room', 0), 'seconds'); assert.equal(s.players[0].score, 7);
  const r = await kill(1, 0); assert.equal(r.state.crown, P[0][1].player); assert.equal(r.state.players[0].score, 7);
  await pass(4200); s = same(await all('sync_room', 0), 'seconds of the next'); assert.deepEqual(s.players.map((p) => p.score), [7, 4, 0, 0]);
  await all('leave_room', 1); s = await all('sync_room', 0); assert.equal(same(s, 'left').crown, null); for (const x of s) assert.equal(kinds(x), 'crown');
  s = await end(); assert.equal(s.winner, P[0][0].player);
  for (const i of [0, 1]) P[i][1] = await sides[i].rpc('join_room', { p_code: P[i][0].state.code, p_name: 'B' });
  ok('the crown counts seconds, goes to whoever takes the wearer out, and is left behind');
}
await all('set_game', 0, { p_game: 'one' });
{ let s = await start(); for (const x of s) assert.equal(kinds(x), 'dark,fast,fast,fast'); assert.deepEqual([s[0].players[0].damage, s[0].players[0].cooldownMs], [100, 900]); const r = await shoot(0, 1); assert.ok(r.out); await end(); ok('one hit is enough'); }
await all('set_weapon', 0, { p_weapon: 'rail' });
await all('set_game', 0, { p_game: 'arms' });
{ let s = await start(); const seen = [s[0].players[0].weapon]; let r;
  for (let i = 0; i < 6; i++) { r = await kill(0, 1 + (i % 3)); seen.push(r.state.players[0].weapon); }
  assert.deepEqual(seen, ['pulse', 'plasma', 'rail', 'pulse', 'plasma', 'rail', 'rail']); assert.equal(r.state.phase, 'over'); assert.equal(r.state.winner, P[0][0].player); same(await all('sync_room', 0), 'race over'); ok('another weapon after every rival, and the sixth ends the race'); }
await all('set_game', 0, { p_game: 'dark' });
{ const s = await start(); for (const x of s) { const d = x.powers.find((p) => p.kind === 'dark'); assert.ok(Math.abs(d.opensIn - x.startsIn) < 5 && Math.abs(d.closesIn - x.endsIn) < 5); } await end(); ok('dark from the first moment to the last'); }

await all('set_game', 0, { p_game: 'party' });
{
  const plan = (await db.query('select plan from game.rooms')).rows[0].plan; ref.plan = [...plan];
  assert.equal(plan[0], 'free'); assert.equal(plan[4], 'hunt'); assert.deepEqual([...plan].sort(), ['arms', 'crown', 'free', 'hunt', 'one']); assert.equal(ref.evening().length, 5);
  let s = same(await all('sync_room', 0), 'evening'); assert.deepEqual(s.party, { round: 0, of: 5 });
  const total = [0, 0, 0, 0];
  for (let n = 1; n <= 5; n++) {
    s = (await start())[0]; assert.equal(s.game, plan[n - 1]); assert.deepEqual(s.party, { round: n, of: 5 }); assert.ok(Math.abs(s.endsIn - s.startsIn - 120000) < 50);
    if (s.mode === 'duel') { await kill(0, 1); if (s.game !== 'arms') await kill(0, 2); await kill(2, 1); s = await end(); if (s.game !== 'crown') assert.deepEqual(s.players.map((p) => p.gain), [s.game === 'arms' ? 3 : 4, 0, 3, 0].map((v, i) => (s.game === 'arms' ? [3, 0, 3, 0][i] : v))); }
    else { const t = s.players.findIndex((p) => p.role === 'titan'); const h = s.players.findIndex((p) => p.role === 'hunter'); await kill(t, h); s = await end(); assert.equal(s.side, 'titan'); assert.deepEqual(s.players.map((p) => p.gain), s.players.map((p, i) => (i === t ? 4 : i === h ? 1 : 0))); }
    s.players.forEach((p, i) => { total[i] += p.gain; assert.equal(p.stars, total[i]); });
  }
  ok('an evening of five games, with a table that adds up: ' + total);
  assert.deepEqual(s.party, { round: 5, of: 5 });
  await db.query("update game.rooms set plan = plan"); s = (await (async () => { let q; for (let k = 0; k < 4; k++) q = await all('set_ready', k, { p_ready: true }); return q; })());
  for (const x of s) { assert.deepEqual(x.party, { round: 1, of: 5 }); assert.ok(x.players.every((p) => p.stars === 0)); assert.equal(x.game, 'free'); }
  ok('another evening starts from nothing');
  await assert.rejects(far.rpc('set_game', { ...au(0, 0), p_game: 'one' }), /playing/); await assert.rejects(ref.rpc('set_game', { ...au(1, 0), p_game: 'one' }), /playing/);
  ref.plan = (await db.query('select plan from game.rooms')).rows[0].plan; await end(); await all('set_game', 0, { p_game: 'party' }); await all('leave_room', 3); await all('leave_room', 2); ref.plan = (await db.query('select plan from game.rooms')).rows[0].plan;
  await db.query('update game.rooms set night = 4'); ref.night = 4; assert.equal(same(await all('sync_room', 0), 'two').next, 'dark'); ok('two players end the evening in the dark, not with a hunt');
}
await vite.close(); await db.end();
