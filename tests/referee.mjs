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
for (const f of ['tests/stub.sql', M + '001_rooms.sql', 'supabase/rules.sql', ...['002_match', '003_hunt', '004_stations', '005_rivals', '006_clips'].map((n) => `${M}${n}.sql`), 'supabase/house.sql', M + '007_house.sql', M + '008_weapons.sql', M + '009_rooms.sql', M + '010_powers.sql', M + '011_look.sql', M + '012_games.sql', M + '013_flow.sql']) await db.query(fs.readFileSync(f, 'utf8'));
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { RUSH_MS } = await vite.ssrLoadModule('/src/house/rules.ts');
const { Referee, RULES } = await vite.ssrLoadModule('/src/house/referee.ts');
const { design } = await vite.ssrLoadModule('/src/house/layout.ts');
const rules = JSON.parse(fs.readFileSync('public/house/4/house.json'));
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
      players: x.players.map((p) => ({ slot: p.slot, name: p.name, ready: p.ready, hits: p.hits, elims: p.elims, shots: p.shots, health: p.health, full: p.full, damage: p.damage, cooldownMs: p.cooldownMs, role: p.role, weapon: p.weapon, look: p.look, boost: p.boost, boostIn: Math.round(p.boostIn / 1000), out: Math.round(p.outIn / 1000), titled: p.title !== null })) });
    assert.deepEqual(plain(t, 1), plain(s, 0), what);
    assert.deepEqual(Object.keys(t).sort(), Object.keys(s).filter((k) => k in t).sort());
    assert.deepEqual(Object.keys(t.players[0]).sort(), Object.keys(s.players[0]).sort(), 'the same facts about every player');
  };
  same(...(await all('set_free', 0, { p_free: free })), 'free');
  for (const [k, w] of [[1, 'plasma'], [2, 'rail']]) same(...(await all('set_weapon', k, { p_weapon: w })), 'weapon');
  const all_ = (k) => all('sync_room', k);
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
  // Rank and colours are passed on, also in the middle of a round.
  for (const [i, s] of [far, ref].entries()) assert.equal((await s.rpc('set_look', { ...au(i, 0), p_look: 1143 })).players[0].look, 1143);
  // What lies about: the same kinds of things at the same times, each in a place of its own.
  assert.equal(RUSH_MS, RULES.powers.rushMs);
  {
    const all = await all_(0);
    for (const s of all) {
      const lying = s.powers.filter((p) => p.x !== null);
      assert.equal(new Set(lying.map((p) => `${p.x} ${p.z}`)).size, 4);
      assert.equal(new Set(lying.map((p) => p.kind)).size, 4);
      assert.ok(lying.every((p) => ref.spots.some((q) => Math.abs(q.x - p.x) + Math.abs(q.z - p.z) < 1e-6)));
      const [gold, dark] = ['gold', 'dark'].map((k) => s.powers.find((p) => p.kind === k));
      assert.ok(Math.abs(gold.closesIn - gold.opensIn - 25000) < 2 && Math.abs(dark.closesIn - dark.opensIn - 15000) < 2);
      assert.deepEqual([gold, dark].map((p) => Math.round((p.opensIn + 1000) / 54000)).sort(), [1, 2]);
    }
    assert.deepEqual(Object.keys(all[0].powers[0]).sort(), Object.keys(all[1].powers[0]).sort());
  }
  // Each power is picked up by walking there, and does the same.
  const who = st[0].players.findIndex((p) => p.role !== 'titan');
  const titan = st[0].players.findIndex((p) => p.role === 'titan');
  let n = [1e9, 1e9];
  const walk = async (k, x, z) => { const j = [(await db.query('select jump from game.walkers where player = $1', [P[0][k].player])).rows[0].jump, ref.seats[k].jump]; return Promise.all([0, 1].map((i) => (i ? ref : far).rpc('house_move', { ...au(i, k), p_n: ++n[i], p_jump: j[i], p_x: x, p_z: z, p_yaw: 0, p_pitch: 0 }))); };
  for (const [kind, k, health] of [['health', who, 30], ['health', who, 100], ['double', who, 50], ['shield', who, 50], ['fast', who, 50], ['gold', who, 50], ...(titan < 0 ? [] : [['double', titan, 50]])]) {
    const { x, z } = ref.spots[Math.floor(R() * ref.spots.length)];
    const others = ref.spots.filter((q) => Math.hypot(q.x - x, q.z - z) > 1);
    const lie = [{ n: 1, kind, x, z, at: 0, until: null }, ...['health', 'double'].map((q, i) => ({ n: 2 + i, kind: q, x: others[i].x, z: others[i].z, at: 9e5, until: null }))];
    await db.query('update game.rooms set powers = $1', [JSON.stringify(lie)]);
    ref.powers = lie;
    await db.query('update game.players set health = $1, boost_until = null where id = $2', [health, P[0][k].player]);
    [ref.seats[k].health, ref.seats[k].boostUntil] = [health, 0];
    await db.query('select game.put($1, $2, $3, 0)', [P[0][k].player, x, z]);
    ref.put(ref.seats[k], { x, z, yaw: 0 });
    const [s, t] = await walk(k, x, z);
    assert.equal(!!t.state, !!s.state, kind);
    assert.equal(!!s.state, k !== titan && !(kind === 'health' && health === 100), kind);
    const [a, b] = await all_(0);
    same(a, b, kind);
    const mine = a.players[k];
    if (s.state) {
      assert.equal(mine.health, kind === 'health' ? 80 : kind === 'gold' ? 100 : 50);
      assert.equal(mine.boost, kind === 'health' ? null : kind);
      const next = [a, b].map((q) => q.powers.find((p) => p.n === 1));
      assert.ok(kind === 'gold' ? next.every((p) => !p) : next.every((p) => Math.abs(p.opensIn - 18000) < 300 && Math.hypot(p.x - x, p.z - z) > 1 && p.kind !== kind), 'another one comes elsewhere');
    }
  }
  ok('powers do the same on the phone and on the server');
  await db.query(`update game.rooms set powers = '[]'`);
  ref.powers = [];
  await db.query('update game.players set health = full_health, boost_until = null');
  for (const s of ref.seats) [s.health, s.boostUntil] = [s.full, 0];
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
    // Now and then somebody has a power, or the end is near.
    const late = R() < 0.3;
    await db.query(`update game.rooms set ends_at = clock_timestamp() + $1 * interval '1 second'`, [late ? 20 : 60]);
    ref.end = clock + (late ? 20000 : 60000);
    for (const k of [a, b]) {
      const boost = R() < 0.5 ? ['double', 'shield', 'gold', 'fast'][Math.floor(R() * 4)] : null;
      await db.query(`update game.players set boost = $1, boost_until = case when $1::text is not null then clock_timestamp() + interval '9 seconds' end where id = $2`, [boost, P[0][k].player]);
      [ref.seats[k].boost, ref.seats[k].boostUntil] = [boost, boost ? clock + 9000 : 0];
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
    await db.query(`update game.rooms set ends_at = clock_timestamp()`); await db.query('update game.players set out_until = null, boost_until = null'); for (const s of ref.seats) s.out = s.boostUntil = 0; clock = ref.end + 1;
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
