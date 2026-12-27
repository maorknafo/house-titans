// The referee on the phone and the server must judge alike. A throwaway local Postgres: DATABASE_URL=... node tests/referee.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import { createServer } from 'vite';
if (!['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname)) throw new Error('Local databases only: this test drops schemas.');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query('set client_min_messages = warning; drop schema if exists game cascade; drop schema if exists realtime cascade; drop schema public cascade; create schema public; grant usage on schema public to public');
const M = 'supabase/migrations/';
for (const f of ['tests/stub.sql', M + '001_rooms.sql', 'supabase/rules.sql', ...['002_match', '003_hunt', '004_stations', '005_rivals', '006_clips'].map((n) => `${M}${n}.sql`), 'supabase/house.sql', M + '007_house.sql', M + '008_weapons.sql', M + '009_rooms.sql']) await db.query(fs.readFileSync(f, 'utf8'));
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { Referee } = await vite.ssrLoadModule('/src/house/referee.ts');
const { design } = await vite.ssrLoadModule('/src/house/layout.ts');
const rules = JSON.parse(fs.readFileSync('public/house/3/house.json'));
const far = { rpc: async (fn, a) => { const k = Object.keys(a); const r = await db.query(`select public.${fn}(${k.map((n, i) => `${n} => $${i + 1}`)}) as r`, k.map((n) => (n === 'p_note' ? JSON.stringify(a[n]) : a[n]))); return r.rows[0].r; } };
let clock = 1e6;
let ref;
const both = async (fn, a, b) => [await far.rpc(fn, a), await ref.rpc(fn, b)];
const R = Math.random;
const ok = (n) => console.log('PASS', n);
let shots = 0, hits = 0, blocked = 0;
for (const free of [true, false]) {
  ref = new Referee(() => clock);
  const no = 1 + Math.floor(R() * 9999);
  const P = [[], []];
  const seats = await both('create_room', { p_name: 'A', p_house: no }, { p_name: 'A', p_house: no });
  seats.forEach((s, i) => P[i].push(s));
  for (const n of ['B', 'C', 'D']) (await Promise.all([far.rpc('join_room', { p_code: seats[0].state.code, p_name: n }), ref.rpc('join_room', { p_code: '', p_name: n })])).forEach((s, i) => P[i].push(s));
  const au = (side, k) => ({ p_player: P[side][k].player, p_secret: P[side][k].secret });
  const all = (fn, k, a = {}) => both(fn, { ...au(0, k), ...a }, { ...au(1, k), ...a });
  // What must be equal in the two rooms; clocks and names of phones are not.
  const same = (s, t, what) => {
    const plain = (x, side) => ({ phase: x.phase, mode: x.mode, free: x.free, round: x.round, side: x.side, max: x.maxPlayers, out: x.outMs, win: P[side].findIndex((p) => p.player === x.winner),
      players: x.players.map((p) => ({ slot: p.slot, name: p.name, ready: p.ready, hits: p.hits, elims: p.elims, shots: p.shots, health: p.health, full: p.full, damage: p.damage, cooldownMs: p.cooldownMs, role: p.role, weapon: p.weapon, out: Math.round(p.outIn / 1000), titled: p.title !== null })) });
    assert.deepEqual(plain(t, 1), plain(s, 0), what);
    assert.deepEqual(Object.keys(t).sort(), Object.keys(s).filter((k) => k in t).sort());
    assert.deepEqual(Object.keys(t.players[0]).sort(), Object.keys(s.players[0]).sort(), 'the same facts about every player');
  };
  same(...(await all('set_free', 0, { p_free: free })), 'free');
  for (const [k, w] of [[1, 'plasma'], [2, 'rail']]) same(...(await all('set_weapon', k, { p_weapon: w })), 'weapon');
  let st;
  for (let k = 0; k < 4; k++) st = await all('set_ready', k, { p_ready: true });
  assert.ok(st.every((s) => s.phase === 'live'));
  if (!free) { // The same Titan in both.
    const slot = st[0].players.findIndex((p) => p.role === 'titan');
    const mine = ref.seats.findIndex((p) => p.role === 'titan');
    if (slot !== mine) { const [a, b] = [ref.seats[slot], ref.seats[mine]]; ref.cast(a, 'titan', 4); ref.cast(b, 'hunter', 4); }
    st[1] = await ref.rpc('sync_room', au(1, 0));
  }
  same(st[0], st[1], 'start');
  await db.query(`update game.rooms set starts_at = clock_timestamp() - interval '1 second'`);
  clock = ref.start + 1;
  const l = design(no, rules);
  const point = () => { for (;;) { const r = l.rooms[Math.floor(R() * l.rooms.length)].area; const p = [r[0] + R() * (r[1] - r[0]), r[2] + R() * (r[3] - r[2])]; if (ref.body.stands(...p)) return p; } };
  for (let i = 0; i < 300; i++) {
    const x = l.start.x + (R() - 0.5) * 16, z = l.start.z + (R() - 0.5) * 16;
    assert.equal((await db.query('select game.can_stand($1, $2, $3) as r', [seats[0].state.code, x, z])).rows[0].r, ref.body.stands(x, z));
  }
  let state;
  for (let i = 0; i < 260; i++) {
    const a = Math.floor(R() * 4), b = (a + 1 + Math.floor(R() * 3)) % 4;
    const p = point(); let q = point();
    for (let k = 0; k < 60 && Math.hypot(p[0] - q[0], p[1] - q[1]) > 4.5; k++) q = point();
    await db.query(`update game.players set last_shot_at = null, out_until = null, safe_until = null`);
    for (const [k, [x, z]] of [[a, p], [b, q]]) {
      await db.query('select game.put($1, $2, $3, 0)', [P[0][k].player, x, z]);
      ref.put(ref.seats[k], { x, z, yaw: 0 });
    }
    for (const s of ref.seats) [s.lastShot, s.out, s.safe] = [-1e9, 0, 0];
    const o = [q[0] - p[0], 0.2 + R() * 1.9 - 1.6, q[1] - p[1]].map((v, k) => (k === 1 ? v : v + (R() - 0.5) * 1.1));
    const d = o.map((v) => v / Math.hypot(...o));
    const [s, t] = await both('house_shoot', { ...au(0, a), p_target: P[0][b].player, p_x: p[0], p_z: p[1], p_dir: d, p_end: [0, 1, 0], p_seen: null }, { ...au(1, a), p_target: P[1][b].player, p_x: p[0], p_z: p[1], p_dir: d, p_end: [0, 1, 0], p_seen: null });
    shots++;
    assert.deepEqual([t.ok, t.hit, t.reason, t.out], [s.ok, s.hit, s.reason, s.out], JSON.stringify([no, p, q, d]));
    if (s.reason === 'blocked') blocked++;
    if (s.hit) { hits++; same(s.state, t.state, 'after a hit'); state = [s.state, t.state]; }
    if (s.state?.phase === 'over') break;
  }
  if (free) {
    await db.query(`update game.rooms set ends_at = clock_timestamp()`); await db.query('update game.players set out_until = null'); for (const s of ref.seats) s.out = 0; clock = ref.end + 1;
    await all('sync_room', 0);
    state = await all('sync_room', 0);
    // Settling is lazy on the server: whoever looks next sees the title and the next house.
    state[0].players.forEach((p, i) => { p.title = state[1].players[i].title; });
    same(...state, 'the end');
  }
  assert.equal(state[0].phase, 'over');
  ok(`${free ? 'everyone for themselves' : 'Titan Hunt, won by ' + state[1].side} judged alike`);
  for (let k = 0; k < 4; k++) await all('leave_room', k);
}
ok(`${shots} shots, ${hits} hits, ${blocked} stopped by walls: the same answer every time`);
assert.ok(hits > 30 && blocked > 10);
await vite.close(); await db.end();
