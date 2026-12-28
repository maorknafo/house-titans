// The server's houses, walls and house rounds, on a throwaway local Postgres: DATABASE_URL=... node tests/walls.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import { design } from '../src/house/layout.ts';
import { Sight } from '../src/house/sight.ts';
// The numbers the phones show, read without loading the 3D code around them.
const ARMS = new Function(`return ${fs.readFileSync('src/weapons/rig.ts', 'utf8').match(/ ARMS[^=]*= (\{[^;]*\});/)[1]}`)();

if (!['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname)) throw new Error('Local databases only: this test drops schemas.');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query('set client_min_messages = warning; drop schema if exists game cascade; drop schema if exists realtime cascade; drop schema public cascade; create schema public; grant usage on schema public to public');
const M = 'supabase/migrations/';
for (const f of ['tests/stub.sql', M + '001_rooms.sql', 'supabase/rules.sql', ...['002_match', '003_hunt', '004_stations', '005_rivals', '006_clips'].map((n) => `${M}${n}.sql`), 'supabase/house.sql', M + '007_house.sql', M + '008_weapons.sql', M + '009_rooms.sql', M + '010_powers.sql', M + '011_look.sql', M + '012_games.sql', M + '013_flow.sql']) await db.query(fs.readFileSync(f, 'utf8'));
const rules = JSON.parse(fs.readFileSync('public/house/4/house.json'));
const one = async (q, ...a) => Object.values((await db.query(q, a)).rows[0] ?? {})[0];
const ok = (name, more = '') => console.log('PASS', name, more);
const near = (a, b) => Math.abs(a - b) < 1e-6;

const all = (await db.query('select n, game.design(n) as d from generate_series(1, 9999) n order by n')).rows;
for (const { n, d } of all) {
  const l = design(n, rules);
  d.rooms.forEach((r, i) => {
    const p = l.rooms[i];
    assert.ok(r.name === p.name && near(r.x, p.x) && near(r.z, p.z) && r.fx === p.flipX && r.fz === p.flipZ && r.area.every((v, k) => near(v, p.area[k])), `house ${n}`);
  });
}
ok('the server builds the same 9999 houses as the phones');

await db.query(`insert into game.rooms (code, house) values ('TEST', 1)`);
let rays = 0, clear = 0, spots = 0;
for (let n = 1; n < 9999; n += 211) {
  await db.query(`select game.build_house('TEST', $1)`, [n]);
  const l = design(n, rules);
  const s = new Sight(l);
  const R = () => { const r = l.rooms[Math.floor(Math.random() * 5)].area; return [r[0] + Math.random() * (r[1] - r[0]), 0.1 + Math.random() * 1.9, r[2] + Math.random() * (r[3] - r[2])]; };
  const pairs = Array.from({ length: 60 }, () => [R(), R()]);
  const got = (await db.query(`select game.clear_line('TEST', array(select v::float8 from jsonb_array_elements_text(p -> 0) v), array(select v::float8 from jsonb_array_elements_text(p -> 1) v)) as c from jsonb_array_elements($1::jsonb) with ordinality q(p, i) order by i`, [JSON.stringify(pairs)])).rows;
  pairs.forEach(([o, e], i) => { rays++; clear += got[i].c; assert.equal(s.clear(o, e), got[i].c, `house ${n} ${o} ${e}`); });
  for (const p of (await db.query(`select x, z from game.spots where room = 'TEST'`)).rows) { spots++; assert.ok(await one(`select game.can_stand('TEST', $1, $2)`, p.x, p.z)); }
}
ok('phones and server agree on every line of sight', JSON.stringify({ rays, clear, spots }));

const call = async (fn, ...args) => {
  await db.query('begin; set local role anon');
  try { const r = await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`)})`, ...args); await db.query('commit'); return r; }
  catch (e) { await db.query('rollback'); throw e; }
};
const seat = (s) => [s.player, s.secret];
const get = (state, s) => state.players.find((p) => p.id === s.player);
const pass = async (ms) => {
  await db.query(`update game.rooms set starts_at = starts_at - $1::int * interval '1 ms', ends_at = ends_at - $1::int * interval '1 ms'`, [ms]);
  await db.query(`update game.players set last_shot_at = last_shot_at - $1::int * interval '1 ms', out_until = out_until - $1::int * interval '1 ms', safe_until = safe_until - $1::int * interval '1 ms'`, [ms]);
  await db.query(`update game.walkers set at = at - $1::int * interval '1 ms', tt = array(select v - $1::int / 1000.0 from unnest(tt) v)`, [ms]);
};
await db.query('delete from game.rooms');
const a = await call('create_room', 'A', null, 55);
const b = await call('join_room', a.state.code, 'B');
const c = await call('join_room', a.state.code, 'C');
assert.equal(c.state.house, 55); assert.equal(c.state.mode, 'hunt');
assert.equal((await call('set_free', ...seat(a), true)).mode, 'duel');
ok('three friends in a random house: a hunt, or everyone for themselves');
let n = 0;
const step = (s, x, z, jump, yaw = 0) => call('house_move', ...seat(s), ++n, jump, x, z, yaw, 0);
let m = await step(a, 1, -1, 0);
m = await step(b, 2, -1, 0);
assert.equal(m.others.length, 1); assert.deepEqual(m.others[0].at.slice(0, 2), [1, -1]);
ok('friends see each other walk before the round');
await call('house_note', ...seat(a), b.player, { hello: 1 });
m = await step(b, 2, -1, 0); assert.deepEqual(m.mail, [{ from: a.player, note: { hello: 1 } }]);
m = await step(b, 2, -1, 0); assert.equal(m.mail, null);
await assert.rejects(call('house_note', ...seat(a), a.player, { x: 1 }), /bad/);
ok('a note reaches one friend, once');
let st = await call('set_house', ...seat(b), 77); assert.equal(st.house, 77);
await assert.rejects(call('set_house', ...seat(b), 0), /playing/);
st = await call('set_house', ...seat(b), 55);
await call('set_ready', ...seat(a), true); await call('set_ready', ...seat(b), true);
st = await call('set_ready', ...seat(c), true);
assert.equal(st.phase, 'live'); assert.equal(st.event, null);
await db.query(`update game.rooms set powers = '[]'`);
await assert.rejects(call('set_house', ...seat(a), 5), /playing/);
const at = {};
for (const s of [a, b, c]) at[s.player] = await call('house_move', ...seat(s), ++n, -1, 0, 0, 0, 0);
const rooms = design(55, rules).rooms;
const where = [a, b, c].map((s) => rooms.findIndex((r) => { const [x, z] = at[s.player].at; return x > r.area[0] && x < r.area[1] && z > r.area[2] && z < r.area[3]; }));
assert.equal(new Set(where).size, 3); assert.ok(!where.includes(4));
ok('everyone starts in a different room');
const { arms } = await one('select game.rules()');
for (const id of Object.keys(ARMS)) assert.deepEqual(arms[id], ARMS[id]);
const J = Object.fromEntries([a, b, c].map((s) => [s.player, at[s.player].jump]));
const shot = (s, target, x, z, dir) => call('house_shoot', ...seat(s), target?.player ?? null, x, z, dir, [0, 1, 0]);
assert.equal((await shot(a, b, 1, -1, [0, 0, -1])).reason, 'not_live');
await pass(4500);
await assert.rejects(call('shoot', ...seat(a), b.player), /house/);
ok('the camera way of shooting does not count here');
// Puts players where the test needs them, as the server itself would.
const stand = async (s, x, z) => { await db.query('select game.put($1, $2, $3, 0)', [s.player, x, z]); J[s.player]++; await db.query(`update game.walkers set n = 0 where player = $1`, [s.player]); };
const l = design(55, rules);
const s55 = new Sight(l);
const aim = (o, e) => { const d = [e[0] - o[0], e[1] - 1.6, e[1 + 1] - o[1]]; const k = Math.hypot(...d); return d.map((v) => v / k); };
const inside = (r) => [(r.area[0] + r.area[1]) / 2, (r.area[2] + r.area[3]) / 2];
const free = (i, dx = 0) => { for (let t = 0; t < 4000; t++) { const r = l.rooms[i].area; const p = [r[0] + 0.4 + Math.random() * (r[1] - r[0] - 0.8), r[2] + 0.4 + Math.random() * (r[3] - r[2] - 0.8)]; if (!l.blocks.some(([q, w, e, g]) => p[0] > q - 0.3 && p[0] < w + 0.3 && p[1] > e - 0.3 && p[1] < g + 0.3)) return p; } };
const pair = (i, j, want) => { for (let t = 0; t < 5000; t++) { const p = free(i), q = free(j); if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1.2 && s55.clear([p[0], 1.6, p[1]], [q[0], 1.2, q[1]]) === want) return [p, q]; } throw new Error('no such pair'); };
let [p, q] = pair(0, 0, true);
await stand(a, ...p); await stand(b, ...q);
let r = await shot(a, b, ...p, aim(p, [q[0], 1.2, q[1]]));
assert.ok(r.hit); assert.equal(get(r.state, b).health, 80);
assert.equal((await shot(a, b, ...p, aim(p, [q[0], 1.2, q[1]]))).reason, 'cooldown');
ok('a clear shot takes 20 health, and the weapon must cool down');
await pass(600);
assert.equal((await shot(a, b, ...p, aim(p, [q[0], 1.2, q[1]]).map((v, i) => (i === 1 ? v : -v)))).reason, 'elsewhere');
ok('aiming the other way does not count');
// Far enough apart that nobody could have walked it meanwhile.
do [p, q] = pair(0, 3, false); while (Math.hypot(p[0] - q[0], p[1] - q[1]) < 7);
await stand(a, ...p); await stand(b, ...q); await pass(600);
r = await shot(a, b, ...p, aim(p, [q[0], 1.2, q[1]]));
assert.equal(r.reason, 'blocked');
ok('walls stop shots, whatever the phone says');
await pass(600);
assert.equal((await shot(a, b, q[0], q[1] + 0.0, [0, 0, -1])).reason, 'moved');
ok('shooting from somewhere else does not count');
m = await call('house_move', ...seat(a), ++n, J[a.player], ...q, 0, 0);
assert.equal(m.back, true); assert.ok(Math.abs(m.at[0] - p[0]) < 0.01); J[a.player] = m.jump;
ok('jumping through the house is undone');
[p, q] = pair(0, 0, true);
await stand(a, ...p); await stand(b, ...q);
const late = q;
// B slips away; A still sees B where they were a moment ago.
let there = q;
for (let i = 0; i < 6; i++) { const next = [there[0] + (Math.random() - 0.5) * 0.3, there[1] + (Math.random() - 0.5) * 0.3]; const g = await call('house_move', ...seat(b), ++n, J[b.player], ...next, 0, 0); if (g.back) J[b.player] = g.jump; else there = next; }
await pass(600);
r = await shot(a, b, ...p, aim(p, [late[0], 1.2, late[1]]));
assert.ok(r.hit, r.reason);
ok('a shooter who sees the target slightly late still hits');
{
  // Straight ahead of the server's knowledge, sideways to the shot.
  let a2, b1, b2;
  for (;;) { [a2, b1] = pair(0, 0, true); const d = [b1[0] - a2[0], b1[1] - a2[1]]; const k = Math.hypot(...d); b2 = [b1[0] - (d[1] / k) * 0.9, b1[1] + (d[0] / k) * 0.9]; if (s55.clear([a2[0], 1.6, a2[1]], [b2[0], 1.2, b2[1]]) && await one(`select game.can_stand($1, $2, $3)`, a.state.code, ...b2)) break; }
  await stand(a, ...a2); await stand(b, ...b1); await pass(600);
  await db.query(`update game.walkers set at = clock_timestamp() - interval '300 ms' where player = $1`, [b.player]);
  const go = (seen) => call('house_shoot', ...seat(a), b.player, ...a2, aim(a2, [b2[0], 1.2, b2[1]]), [0, 1, 0], seen);
  assert.equal((await go(null)).reason, 'elsewhere');
  await db.query('update game.players set last_shot_at = null'); 
  await db.query(`update game.walkers set at = clock_timestamp() - interval '300 ms' where player = $1`, [b.player]);
  assert.ok((await go(b2)).hit);
  await db.query('update game.players set last_shot_at = null');
  await db.query(`update game.walkers set at = clock_timestamp() where player = $1`, [b.player]);
  assert.equal((await go(b2)).reason, 'elsewhere');
}
ok('a fresher sight of the target counts only if they could have walked there');
await db.query('update game.players set health = 20 where id = $1', [b.player]);
await stand(b, ...q); await pass(600);
r = await shot(a, b, ...p, aim(p, [q[0], 1.2, q[1]]));
assert.ok(r.out); assert.equal(get(r.state, a).elims, 1);
const w = (await db.query('select x, z, jump from game.walkers where player = $1', [b.player])).rows[0];
assert.ok(Math.hypot(w.x - q[0], w.z - q[1]) > 0.5); J[b.player] = w.jump;
await pass(600);
assert.equal((await shot(a, b, ...p, aim(p, [q[0], 1.2, q[1]]))).reason, 'target_out');
await pass(4600);
await stand(b, ...q);
assert.equal((await shot(a, b, ...p, aim(p, [q[0], 1.2, q[1]]))).reason, 'target_safe');
await pass(600); r = await shot(b, null, ...q, [0, 0, -1]); assert.ok(r.ok);
await pass(100); await db.query('update game.players set last_shot_at = null where id = $1', [a.player]);
r = await shot(a, b, ...p, aim(p, [q[0], 1.2, q[1]])); assert.ok(r.hit);
ok('out, back elsewhere, protected until the first shot');
await call('leave_room', ...seat(c));
st = await call('sync_room', ...seat(a)); assert.equal(st.phase, 'live'); assert.equal(st.players.length, 2);
ok('the round goes on when one of three leaves');
await pass(200000);
st = await call('sync_room', ...seat(a));
if (st.phase === 'over' && st.house === 55) st = await call('sync_room', ...seat(a));
assert.equal(st.phase, 'over'); assert.equal(st.winner, a.player); assert.notEqual(get(st, b).title, null); assert.notEqual(st.house, 55);
ok('the winner is known, and the next round has another house', st.house);
await call('set_ready', ...seat(a), true); st = await call('set_ready', ...seat(b), true);
assert.equal(st.phase, 'live'); assert.equal(st.round, 2);
await db.query(`update game.rooms set powers = '[]'`);
await pass(200000); await call('sync_room', ...seat(a));
await hunt();
const old = await call('create_room', 'Z'); assert.equal(old.state.house, null);
await assert.rejects(call('house_move', ...seat(old), 1, 0, 0, 0, 0, 0), /house/);
await assert.rejects(call('set_free', ...seat(old), true), /playing/);
for (const q of ['select * from game.walkers', 'select game.house_rules()', "select game.put(null, 0, 0, 0)"]) { await db.query('begin; set local role anon'); await assert.rejects(db.query(q), /permission/); await db.query('rollback'); }
ok('nothing else is open to phones');
async function hunt() {
  const d = await call('join_room', a.state.code, 'D');
  const all = [a, b, d];
  await call('set_free', ...seat(a), false);
  await call('set_weapon', ...seat(a), 'rail'); await call('set_weapon', ...seat(b), 'plasma');
  await assert.rejects(call('set_weapon', ...seat(b), 'siege'), /bad/);
  await db.query('update game.rooms set last_titan = null, house = 55');
  for (const s of all) st = await call('set_ready', ...seat(s), true);
  assert.equal(st.mode, 'hunt'); assert.equal(st.phase, 'live'); assert.equal(st.event, null);
await db.query(`update game.rooms set powers = '[]'`);
await db.query(`update game.rooms set powers = '[]'`);
  assert.deepEqual([a, b, d].map((s) => get(st, s).weapon), ['rail', 'plasma', 'pulse']);
  await assert.rejects(call('set_weapon', ...seat(d), 'rail'), /playing/);
  ok('a hunt in the house begins without shirts, and weapons are fixed until it ends');
  // The dice choose the Titan; the test needs it to be D.
  await db.query(`select game.cast_role(id, case when id = $1 then 'titan' else 'hunter' end, 3), game.arm(id) from game.players where room = $2`, [d.player, a.state.code]);
  await db.query(`select game.arm(id) from game.players where room = $1`, [a.state.code]);
  await db.query('update game.rooms set last_titan = $1 where code = $2', [d.player, a.state.code]); // As if the dice had chosen D
  st = await call('sync_room', ...seat(a));
  assert.deepEqual(all.map((s) => [get(st, s).damage, get(st, s).cooldownMs]), [[30, 1500], [20, 900], [34, 1200]]);
  await pass(10500);
  ok('every weapon has its own damage and pace, and the Titan has its cannon');
  const duelists = async (x, y) => { const [p, q] = pair(0, 0, true); await stand(x, ...p); await stand(y, ...q); await pass(1600); return () => shot(x, y, ...p, aim(p, [q[0], 1.2, q[1]])); };
  assert.equal((await (await duelists(a, b))()).reason, 'friend');
  r = await (await duelists(a, d))(); assert.equal(get(r.state, d).health, 370);
  ok('hunters cannot hurt each other, and the Titan loses health');
  let go = await duelists(d, b); r = await go(); assert.equal(get(r.state, b).health, 66); for (let i = 0; i < 2; i++) { await pass(1300); r = await go(); }
  assert.ok(r.out); assert.equal(get(r.state, b).role, 'minion'); assert.equal(r.state.phase, 'live'); assert.deepEqual([get(r.state, b).damage, get(r.state, b).cooldownMs, get(r.state, b).full], [20, 1440, 60]);
  ok('a fallen hunter returns on the side of the Titan, a little slower');
  await pass(8000);
  assert.equal((await (await duelists(b, d))()).reason, 'friend');
  await db.query('update game.players set health = 30 where id = $1', [d.player]);
  r = await (await duelists(a, d))();
  assert.ok(r.out); assert.equal(r.state.phase, 'over'); assert.equal(r.state.side, 'hunters'); assert.notEqual(get(r.state, d).title, null); assert.notEqual(r.state.house, 55);
  ok('the last blow on the Titan ends the round, with a title and another house');
  await db.query('update game.rooms set house = 55');
  for (const s of all) st = await call('set_ready', ...seat(s), true);
  assert.notEqual(get(st, d).role, 'titan');
  await db.query(`select game.cast_role(id, case when id = $1 then 'titan' else 'hunter' end, 3) from game.players where room = $2`, [d.player, a.state.code]);
  await pass(10500);
  for (const s of [a, b]) { await db.query('update game.players set health = 20 where id = $1', [s.player]); r = await (await duelists(d, s))(); assert.ok(r.out); }
  assert.equal(r.state.phase, 'over'); assert.equal(r.state.side, 'titan');
  ok('the Titan wins when the last hunter falls');
}
{
  st = await call('set_look', ...seat(a), 523); assert.equal(get(st, a).look, 523);
  for (const bad of [99, 1300, null]) await assert.rejects(call('set_look', ...seat(a), bad), /bad/);
  ok('a rank and colours are shown to the room, and nothing else is accepted');
}
const t0 = performance.now(); for (let i = 0; i < 300; i++) await call('house_move', ...seat(a), ++n, 99, 1, -1, 0, 0);
console.log('one report takes', ((performance.now() - t0) / 300).toFixed(2), 'ms');
await db.end();
