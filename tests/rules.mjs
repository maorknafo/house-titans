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
for (const f of ['tests/stub.sql', 'supabase/migrations/001_rooms.sql', 'supabase/rules.sql', 'supabase/migrations/002_match.sql', 'supabase/migrations/003_hunt.sql', 'supabase/migrations/004_stations.sql', 'supabase/migrations/005_rivals.sql', 'supabase/migrations/006_clips.sql', 'supabase/house.sql', 'supabase/migrations/007_house.sql', 'supabase/migrations/008_weapons.sql']) await db.query(await readFile(f, 'utf8'));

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
const rival = new Map();
/** Duel shots default to the other player; hunts name a target. */
const fire = async (s, target = rival.get(s)) => { await pass(1300); return call('shoot', ...seat(s), target && target.player); };
const match = async () => {
  await db.query('delete from game.rooms');
  const a = await call('create_room', 'A');
  const b = await call('join_room', a.state.code, 'B');
  rival.set(a, b).set(b, a);
  await call('set_ready', ...seat(a), true);
  return [a, b, await call('set_ready', ...seat(b), true)];
};

const SHIRTS = [[62, 40, 40], [-5, -60, 40], [5, 65, 80], [-50, 30, 50], [0, 0, 92], [35, -45, 45]];
/** A started hunt: titan, hunters and the state after the countdown. */
const hunt = async (n) => {
  await db.query('delete from game.rooms');
  const all = [await call('create_room', 'P1')];
  for (let i = 2; i <= n; i++) all.push(await call('join_room', all[0].state.code, 'P' + i));
  for (const [i, s] of all.entries()) await call('set_shirt', ...seat(all[(i + 1) % n]), s.player, SHIRTS[i]);
  let state;
  for (const s of all) state = await call('set_ready', ...seat(s), true);
  await pass(10000);
  const titan = all.find((s) => get(state, s).role === 'titan');
  return { all, titan, hunters: all.filter((s) => s !== titan), state };
};
const down = async (by, target) => { let r; for (let i = 0; i < 60 && !r?.out; i++) r = await fire(by, target); return r; };

const scan = (s, n) => call('scan_station', ...seat(s), n);
/** A running duel in a house with stations. A given plan replaces the random one; a given event starts after 30 s. */
const house = async (beacons = null, event = null, rooms = ['living', 'kitchen', 'hall']) => {
  await db.query('delete from game.rooms');
  const a = await call('create_room', 'A');
  await call('set_stations', ...seat(a), rooms);
  const b = await call('join_room', a.state.code, 'B');
  rival.set(a, b).set(b, a);
  await call('set_ready', ...seat(a), true);
  await call('set_ready', ...seat(b), true);
  if (beacons) await db.query('update game.rooms set beacons = $1, event = $2, event_at = 30000', [JSON.stringify(beacons), event]);
  await pass(4000);
  return { a, b, state: await sync(a) };
};

const tests = {
  async 'no shots during the countdown'() {
    const [a, , s] = await match();
    assert.equal(s.phase, 'live');
    assert.ok(s.startsIn > 3500 && s.endsIn > 183000);
    assert.equal((await call('shoot', ...seat(a), null)).reason, 'not_live');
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
    await pass(2500);
    assert.equal(get(await sync(b), b).health, 100);
    assert.equal((await fire(a)).reason, 'target_safe');
    assert.equal((await fire(b)).ok, true);
    await pass(1500);
    assert.equal(get((await fire(a)).state, b).health, 80);
  },
  async 'cooldown and misses'() {
    const [a, b] = await match();
    await pass(4000);
    assert.equal((await fire(a, null)).hit, false);
    assert.equal((await call('shoot', ...seat(a), null)).reason, 'cooldown');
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
  async 'three to six players hunt one titan, health grows with the group'() {
    let last = 0;
    for (const n of [3, 4, 5, 6]) {
      const { titan, state } = await hunt(n);
      assert.equal(state.mode, 'hunt');
      assert.equal(state.players.filter((p) => p.role === 'titan').length, 1);
      assert.equal(state.players.filter((p) => p.role === 'hunter').length, n - 1);
      const { full } = get(state, titan);
      assert.ok(full > last, `${n} players: ${full}`);
      last = full;
    }
  },
  async 'a seventh player is refused, and nobody joins mid-round'() {
    const { all } = await hunt(6);
    await assert.rejects(call('join_room', all[0].state.code, 'late'), /playing/);
    await pass(180000);
    await assert.rejects(call('join_room', all[0].state.code, 'late'), /full/);
  },
  async 'hunters win by destroying the titan'() {
    const { titan, hunters } = await hunt(3);
    const r = await down(hunters[0], titan);
    assert.deepEqual([r.state.phase, r.state.side, get(r.state, titan).health], ['over', 'hunters', 0]);
  },
  async 'a fallen hunter changes sides, then the last one ends it'() {
    const { titan, hunters: [h1, h2] } = await hunt(3);
    assert.equal(get((await fire(titan, h1)).state, h1).health, 50);
    const r = await fire(titan, h1);
    assert.deepEqual([r.out, get(r.state, h1).role, r.state.phase], [true, 'minion', 'live']);
    assert.equal((await fire(h1, h2)).reason, 'out');
    await pass(7000);
    assert.equal(get((await fire(h1, h2)).state, h2).health, 80);
    assert.equal(get((await fire(h2, h1)).state, h1).health, 40);
    const end = await down(titan, h2);
    assert.deepEqual([end.state.phase, end.state.side], ['over', 'titan']);
  },
  async 'no friendly fire on either side'() {
    const { titan, hunters: [h1, h2, h3] } = await hunt(4);
    assert.equal((await fire(h1, h2)).reason, 'friend');
    await down(titan, h1);
    await pass(7000);
    assert.equal((await fire(h1, titan)).reason, 'friend');
    assert.equal((await fire(titan, h1)).reason, 'friend');
    assert.equal(get(await sync(h3), h3).health, 100);
  },
  async 'a downed minion returns as a minion'() {
    const { titan, hunters: [h1, h2] } = await hunt(4);
    await down(titan, h1);
    await pass(7000);
    const r = await down(h2, h1);
    assert.equal(get(r.state, h1).role, 'minion');
    await pass(5000);
    assert.equal(get(await sync(h1), h1).health, 60);
  },
  async 'the titan wins when time runs out'() {
    const { titan } = await hunt(3);
    await pass(180000);
    const s = await sync(titan);
    assert.deepEqual([s.phase, s.side], ['over', 'titan']);
  },
  async 'the titan cannon reloads slowly'() {
    const { titan, hunters: [h] } = await hunt(3);
    await fire(titan, h);
    await pass(700);
    assert.equal((await call('shoot', ...seat(titan), h.player)).reason, 'cooldown');
  },
  async 'nobody is the titan twice in a row'() {
    const { all, titan } = await hunt(3);
    let last = titan;
    for (let i = 0; i < 6; i++) {
      await pass(200000);
      let s;
      for (const p of all) s = await call('set_ready', ...seat(p), true);
      const now = all.find((p) => get(s, p).role === 'titan');
      assert.notEqual(now, last);
      last = now;
    }
  },
  async 'every hunter needs a shirt, and similar colours are refused'() {
    await db.query('delete from game.rooms');
    const a = await call('create_room', 'Dana');
    const b = await call('join_room', a.state.code, 'B');
    await call('join_room', a.state.code, 'C');
    await assert.rejects(call('set_ready', ...seat(a), true), /no_shirt/);
    await call('set_shirt', ...seat(a), a.player, SHIRTS[0]);
    await assert.rejects(call('set_shirt', ...seat(b), b.player, [55, 45, 60]), /taken:Dana/);
    await assert.rejects(call('set_shirt', ...seat(b), '00000000-0000-0000-0000-000000000000', [1, 2, 3]), /no_target/);
    await assert.rejects(call('set_shirt', ...seat(b), b.player, [1, 2]), /bad_shirt/);
    assert.equal((await call('set_shirt', ...seat(b), b.player, SHIRTS[1])).players[1].shirt.length, 3);
  },
  async 'leaving or vanishing never freezes a hunt'() {
    let { titan, hunters } = await hunt(4);
    await call('leave_room', ...seat(hunters[0]));
    assert.equal((await sync(titan)).phase, 'live');
    await call('leave_room', ...seat(titan));
    assert.equal((await sync(hunters[1])).side, 'hunters');
    ({ titan, hunters } = await hunt(3));
    await db.query("update game.players set last_seen = now() - interval '40 seconds' where id = $1", [titan.player]);
    assert.equal((await sync(hunters[0])).side, 'hunters');
  },
  async 'a new friend can join between rounds'() {
    const { all } = await hunt(3);
    await pass(200000);
    const d = await call('join_room', all[0].state.code, 'D');
    assert.deepEqual([d.state.phase, d.state.players.length], ['lobby', 4]);
  },
  async 'stations: one open at a time, never twice in a row, none during lava'() {
    let lava = 0;
    for (let i = 0; i < 40; i++) {
      const { state } = await house();
      const b = state.beacons;
      assert.ok(b.length >= 3, `${b.length} stations`);
      b.forEach((x, k) => {
        assert.ok(x.station >= 1 && x.station <= 3);
        assert.ok(x.closesIn <= state.endsIn + 50);
        if (k) assert.ok(x.opensIn > b[k - 1].closesIn && x.station !== b[k - 1].station);
        if (state.event.kind === 'lava') assert.ok(x.closesIn < state.event.startsIn || x.opensIn > state.event.endsIn);
      });
      assert.ok(state.event.startsIn > 50000 && state.event.endsIn < 145000);
      lava += Number(state.event.kind === 'lava');
    }
    assert.ok(lava > 5 && lava < 35, `lava ${lava} of 40`);
  },
  async 'the first to scan an open station gets it'() {
    const { a, b, state } = await house([{ station: 2, prize: 'charge', at: 5000, until: 20000, by: null }]);
    assert.equal(state.phase, 'live');
    assert.equal((await scan(a, 2)).reason, 'closed');
    await pass(6000);
    assert.equal((await scan(a, 1)).reason, 'closed');
    const r = await scan(a, 2);
    assert.deepEqual([r.ok, r.prize, get(r.state, a).charged, r.state.beacons[0].by], [true, 'charge', true, a.player]);
    assert.equal((await scan(b, 2)).reason, 'closed');
    assert.equal((await scan(b, 9)).reason, 'no_station');
  },
  async 'a charge strengthens one hit and survives a miss'() {
    const { a, b } = await house([{ station: 1, prize: 'charge', at: 0, until: 20000, by: null }]);
    await scan(a, 1);
    await fire(a, null);
    assert.equal(get((await fire(a)).state, b).health, 60);
    assert.equal(get((await fire(a)).state, b).health, 40);
  },
  async 'health is topped up to full, and becomes a charge when already full'() {
    const heal = (at) => ({ station: 1, prize: 'health', at, until: at + 9000, by: null });
    const { a, b } = await house([heal(0), { ...heal(10000), station: 2 }]);
    await fire(b);
    assert.equal(get((await scan(a, 1)).state, a).health, 100);
    await pass(9000);
    const r = await scan(b, 2);
    assert.deepEqual([r.prize, get(r.state, b).health], ['charge', 100]);
  },
  async 'nobody scans while out'() {
    const { a, b } = await house([{ station: 1, prize: 'health', at: 0, until: 60000, by: null }]);
    await down(a, b);
    assert.equal((await scan(b, 1)).reason, 'out');
  },
  async 'lava spares whoever reached another room, and hurts once'() {
    const { a, b } = await house([], 'lava');
    await scan(a, 1);
    await scan(b, 2);
    await pass(31000);
    assert.equal((await scan(a, 1)).reason, 'same_room');
    const r = await scan(a, 3);
    assert.deepEqual([r.prize, get(r.state, a).grounded], ['ground', true]);
    assert.equal((await scan(a, 2)).reason, 'grounded');
    await pass(20000);
    for (let i = 0; i < 2; i++) {
      const s = await sync(a);
      assert.deepEqual([get(s, a).health, get(s, b).health], [100, 80]);
    }
  },
  async 'lava never eliminates'() {
    const { a, b, state } = await house([], 'lava');
    await db.query('update game.players set health = 5 where id = $1', [b.player]);
    await db.query('update game.players set health = 15 where id = $1', [a.player]);
    await pass(51000);
    const s = await sync(a);
    assert.deepEqual([get(s, a).health, get(s, b).health, s.phase, state.code === s.code], [10, 5, 'live', true]);
  },
  async 'without stations there is only a blackout'() {
    for (let i = 0; i < 12; i++) {
      const { state } = await house(null, null, []);
      assert.deepEqual([state.event.kind, state.beacons.length], ['blackout', 0]);
    }
  },
  async 'stations are checked and locked during a round'() {
    const { a } = await house();
    await assert.rejects(call('set_stations', ...seat(a), ['hall', 'kitchen']), /playing/);
    await pass(200000);
    await assert.rejects(call('set_stations', ...seat(a), ['stairs', 'kitchen']), /bad_stations/);
    await assert.rejects(call('set_stations', ...seat(a), ['hall']), /bad_stations/);
    assert.deepEqual((await call('set_stations', ...seat(a), ['hall', 'kitchen'])).stations, ['hall', 'kitchen']);
  },
  async 'the loser wears a title until the next round'() {
    const { a, b } = await house([]);
    await down(a, b);
    await pass(200000);
    let s = await sync(b);
    assert.equal(get(s, a).title, null);
    const { title } = get(s, b);
    assert.ok(title >= 0 && title < 12);
    for (let i = 0; i < 3; i++) assert.equal(get(await sync(a), b).title, title);
    await call('set_ready', ...seat(a), true);
    s = await call('set_ready', ...seat(b), true);
    assert.deepEqual([get(s, b).title, s.round, s.phase], [null, 2, 'live']);
  },
  async 'a draw has no title'() {
    const { a, b } = await house([]);
    await pass(200000);
    const s = await sync(a);
    assert.deepEqual([get(s, a).title, get(s, b).title], [null, null]);
  },
  async 'a destroyed titan gets the title at once'() {
    const { titan, hunters } = await hunt(3);
    const { state } = await down(hunters[0], titan);
    assert.deepEqual(state.players.filter((p) => p.title !== null).map((p) => p.id), [titan.player]);
  },
  async 'when the titan wins, one of the others gets the title'() {
    const { titan } = await hunt(4);
    await pass(180000);
    const named = (await sync(titan)).players.filter((p) => p.title !== null);
    assert.equal(named.length, 1);
    assert.notEqual(named[0].id, titan.player);
  },
  async 'the room passes along anonymous tags'() {
    await db.query('delete from game.rooms');
    const tag = '11111111-2222-4333-8444-555555555555';
    const a = await call('create_room', 'A', tag);
    const b = await call('join_room', a.state.code, 'B');
    assert.deepEqual(b.state.players.map((p) => p.tag), [tag, null]);
  },
  async 'clips are off until each player agrees, and anyone can stop them mid-round'() {
    const { a, b } = await house([]);
    assert.deepEqual((await sync(a)).players.map((p) => p.clips), [false, false]);
    await assert.rejects(call('set_clips', ...seat(a), true), /playing/);
    await pass(200000);
    await call('set_clips', ...seat(a), true);
    assert.deepEqual([get(await sync(b), a).clips, get(await sync(b), b).clips], [true, false]);
    await call('set_clips', ...seat(b), true);
    await call('set_ready', ...seat(a), true);
    assert.equal((await call('set_ready', ...seat(b), true)).phase, 'live');
    await call('set_clips', ...seat(b), false);
    assert.equal(get(await sync(a), b).clips, false);
  },
  async 'phones cannot reach tables, secrets or helpers'() {
    const [a, b] = await match();
    for (const q of ['select * from game.players', 'select game.rules()', 'update game.rooms set ends_at = now()']) {
      await db.query('begin; set local role anon');
      await assert.rejects(db.query(q), /permission denied/);
      await db.query('rollback');
    }
    await assert.rejects(call('shoot', b.player, a.secret, null), /gone/);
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
