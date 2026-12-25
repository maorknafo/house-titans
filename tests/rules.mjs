// Server rules, checked against a throwaway local Postgres: DATABASE_URL=... node tests/rules.mjs
// Clocks are moved in the database, so nothing here waits for real time.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const host = new URL(process.env.DATABASE_URL).hostname;
if (!['localhost', '127.0.0.1'].includes(host)) throw new Error('Local databases only: this test drops schemas.');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query('set client_min_messages = warning; drop schema if exists game cascade; drop schema if exists realtime cascade; drop schema public cascade; create schema public; grant usage on schema public to public');
for (const f of ['tests/stub.sql', 'supabase/migrations/001_rooms.sql', 'supabase/rules.sql', 'supabase/migrations/002_match.sql']) await db.query(await readFile(f, 'utf8'));

const call = async (fn, ...args) => {
  await db.query('begin; set local role anon');
  try {
    const r = await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`)}) as out`, args);
    await db.query('commit');
    return r.rows[0].out;
  } catch (e) {
    await db.query('rollback');
    throw e;
  }
};
const seat = (s) => [s.player, s.secret];
const sync = (s) => call('sync_room', ...seat(s));
const get = (state, s) => state.players.find((p) => p.id === s.player);
/** Moves every clock of the match back, as if this much time had passed. */
const pass = (ms) => db.query(`update game.rooms set starts_at = starts_at - $1::int * interval '1 ms', ends_at = ends_at - $1::int * interval '1 ms'`, [ms]).then(() =>
  db.query(`update game.players set last_shot_at = last_shot_at - $1::int * interval '1 ms', out_until = out_until - $1::int * interval '1 ms', safe_until = safe_until - $1::int * interval '1 ms'`, [ms]));
const fire = async (s, hit = true) => { await pass(600); return call('shoot', ...seat(s), hit); };
const match = async () => {
  await db.query('delete from game.rooms');
  const a = await call('create_room', 'A');
  const b = await call('join_room', a.state.code, 'B');
  await call('set_ready', ...seat(a), true);
  return [a, b, await call('set_ready', ...seat(b), true)];
};

const tests = {
  async 'no shots during the countdown'() {
    const [a, , s] = await match();
    assert.equal(s.phase, 'live');
    assert.ok(s.startsIn > 3500 && s.endsIn > 183000);
    assert.equal((await call('shoot', ...seat(a), true)).reason, 'not_live');
  },
  async 'five hits eliminate, each takes 20'() {
    const [a, b] = await match();
    await pass(4000);
    for (const left of [80, 60, 40, 20]) assert.equal(get((await fire(a)).state, b).health, left);
    const last = await fire(a);
    assert.equal(last.out, true);
    assert.equal(get(last.state, b).health, 0);
    assert.equal(get(last.state, a).elims, 1);
  },
  async 'out for 5 s, protected 2 s, then back with full health'() {
    const [a, b] = await match();
    await pass(4000);
    for (let i = 0; i < 5; i++) await fire(a);
    assert.equal((await fire(b)).reason, 'out');
    assert.equal((await fire(a)).reason, 'target_out');
    await pass(3900);
    assert.equal(get(await sync(b), b).health, 100);
    assert.equal((await fire(a)).reason, 'target_safe');
    assert.equal((await fire(b)).ok, true);
    await pass(1500);
    assert.equal(get((await fire(a)).state, b).health, 80);
  },
  async 'cooldown and misses'() {
    const [a, b] = await match();
    await pass(4000);
    assert.equal((await fire(a, false)).hit, false);
    assert.equal((await call('shoot', ...seat(a), true)).reason, 'cooldown');
    const me = get(await sync(a), a);
    assert.deepEqual([me.hits, me.shots, get(await sync(a), b).health], [0, 1, 100]);
  },
  async 'the round ends at 3 minutes and most eliminations wins'() {
    const [a, b] = await match();
    await pass(4000);
    for (let i = 0; i < 5; i++) await fire(a);
    assert.equal((await sync(a)).winner, null);
    await pass(180000);
    const s = await sync(b);
    assert.deepEqual([s.phase, s.winner], ['over', a.player]);
    assert.equal((await fire(a)).reason, 'not_live');
  },
  async 'equal scores are a draw'() {
    const [a] = await match();
    await pass(184000);
    const s = await sync(a);
    assert.deepEqual([s.phase, s.winner], ['over', null]);
  },
  async 'a rematch needs both players and starts clean'() {
    const [a, b] = await match();
    await pass(4000);
    for (let i = 0; i < 5; i++) await fire(a);
    await call('set_ready', ...seat(a), true);
    assert.equal(get(await sync(a), a).ready, false, 'ready is ignored mid-round');
    await pass(180000);
    assert.equal((await call('set_ready', ...seat(a), true)).phase, 'over');
    const s = await call('set_ready', ...seat(b), true);
    assert.equal(s.phase, 'live');
    assert.ok(s.startsIn > 3500);
    for (const p of s.players) assert.deepEqual([p.elims, p.hits, p.shots, p.health, p.outIn, p.ready], [0, 0, 0, 100, 0, false]);
  },
  async 'leaving ends the round for the other player'() {
    const [a, b] = await match();
    await pass(4000);
    await call('leave_room', ...seat(b));
    const s = await sync(a);
    assert.deepEqual([s.phase, s.players.length], ['lobby', 1]);
    assert.equal((await fire(a)).reason, 'not_live');
  },
  async 'phones cannot reach tables, secrets or helpers'() {
    const [a, b] = await match();
    for (const q of ['select * from game.players', 'select game.rules()', 'update game.rooms set ends_at = now()']) {
      await db.query('begin; set local role anon');
      await assert.rejects(db.query(q), /permission denied/);
      await db.query('rollback');
    }
    await assert.rejects(call('shoot', b.player, a.secret, true), /gone/);
    assert.ok(!JSON.stringify(await sync(a)).includes(b.secret));
  },
};
let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try {
    await run();
    console.log('PASS', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '\n  ', e.message);
  }
}
await db.end();
process.exit(failed ? 1 : 0);
