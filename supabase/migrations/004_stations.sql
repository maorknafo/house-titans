-- Stations (printed QR codes in rooms) and one random event in each round. Load supabase/rules.sql first.
alter table game.rooms
  -- One room name for each station, in order. Empty means the house has no stations.
  add column stations text[] not null default '{}',
  -- Planned when the round starts, in milliseconds from the start: station, prize, at, until, by.
  add column beacons jsonb not null default '[]',
  add column event text check (event in ('blackout', 'lava')),
  add column event_at int,
  add column lava_done boolean not null default false;
alter table game.players
  add column charged boolean not null default false,
  add column last_station int,
  -- Reached another room while the floor was lava.
  add column grounded boolean not null default false;

create function game.elapsed(p_from timestamptz) returns int language sql volatile set search_path = '' as $$
  select round(extract(epoch from clock_timestamp() - p_from) * 1000)::int
$$;
create function game.event_ms(p_event text) returns int language sql stable set search_path = '' as $$
  select (game.rules() -> 'events' ->> (p_event || 'Ms'))::int
$$;
create function game.role_rule(p_role text, p_name text) returns int language sql stable set search_path = '' as $$
  select (game.rules() -> (case when p_role = 'duelist' then 'duel' else 'hunt' end) -> p_role ->> p_name)::int
$$;

-- Decides the whole round in advance: which station opens when, and the event.
create function game.plan(p_room text) returns void language plpgsql set search_path = '' as $$
declare
  r game.rooms;
  k jsonb := game.rules() -> 'stations';
  e jsonb := game.rules() -> 'events';
  v_event text;
  v_event_at int;
  v_event_end int;
  v_at int;
  v_until int;
  v_last int := 0;
  v_station int;
  v_beacons jsonb := '[]';
begin
  select * into r from game.rooms where code = p_room;
  -- Lava needs another room to run to, so it needs stations.
  v_event := case when cardinality(r.stations) >= 2 and random() < 0.5 then 'lava' else 'blackout' end;
  v_event_at := (e ->> 'fromMs')::int + floor(random() * ((e ->> 'toMs')::int - (e ->> 'fromMs')::int))::int;
  v_event_end := v_event_at + game.event_ms(v_event);
  if cardinality(r.stations) >= 2 then
    v_at := (k ->> 'firstMs')::int;
    loop
      v_until := v_at + (k ->> 'openMs')::int;
      exit when v_until > (game.rules() -> r.mode ->> 'roundMs')::int;
      -- Never the same station twice in a row: everyone has to move.
      select s into v_station from generate_series(1, cardinality(r.stations)) s where s <> v_last order by random() limit 1;
      -- Lava asks for its own scan, so no prize is open at that time.
      if v_event <> 'lava' or v_until < v_event_at or v_at > v_event_end then
        v_beacons := v_beacons || jsonb_build_object('station', v_station, 'prize', case when random() < 0.5 then 'health' else 'charge' end, 'at', v_at, 'until', v_until, 'by', null);
        v_last := v_station;
      end if;
      v_at := v_at + (k ->> 'everyMs')::int;
    end loop;
  end if;
  update game.rooms set event = v_event, event_at = v_event_at, lava_done = false, beacons = v_beacons where code = p_room;
end $$;

-- Lava takes its toll once, when it cools. It hurts but never eliminates.
create function game.settle_lava(p_room text) returns void language plpgsql set search_path = '' as $$
declare
  r game.rooms;
  e jsonb := game.rules() -> 'events';
begin
  select * into r from game.rooms where code = p_room;
  if r.event is distinct from 'lava' or r.lava_done or r.starts_at is null or r.ends_at <= clock_timestamp()
    or game.elapsed(r.starts_at) < r.event_at + game.event_ms('lava') then return; end if;
  update game.rooms set lava_done = true where code = p_room;
  update game.players set health = greatest(least(health, (e ->> 'lavaFloor')::int), health - round(full_health * (e ->> 'lavaShare')::real)::int)
    -- Players who were out during the lava could not run, so they are spared.
    where room = p_room and not grounded and (out_until is null or out_until <= r.starts_at + r.event_at * interval '1 millisecond');
  perform game.publish(p_room, 'state', game.state(p_room));
end $$;

create or replace function game.state(p_room text) returns jsonb language sql volatile set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code,
    'phase', case when r.starts_at is null then 'lobby' when clock_timestamp() >= r.ends_at then 'over' else 'live' end,
    'mode', case when r.starts_at is null then
      case when (select count(*) from game.players p where p.room = r.code) >= (game.rules() ->> 'huntFrom')::int then 'hunt' else 'duel' end
      else r.mode end,
    'startsIn', game.left(r.starts_at),
    'endsIn', game.left(r.ends_at),
    'at', round(extract(epoch from clock_timestamp()) * 1000),
    'maxPlayers', r.max_players,
    'outMs', (game.rules() -> r.mode ->> 'outMs')::int,
    -- Duel: most eliminations wins, equal scores are a draw.
    'winner', case when r.mode = 'duel' and clock_timestamp() >= r.ends_at then (
      select p.id from game.players p where p.room = r.code
        and not exists (select 1 from game.players q where q.room = r.code and q.id <> p.id and q.elims >= p.elims)) end,
    -- Hunt: time running out is a Titan win.
    'side', case when r.mode = 'hunt' and clock_timestamp() >= r.ends_at then coalesce(r.side, 'titan') end,
    'stations', to_jsonb(r.stations),
    'beacons', coalesce((select jsonb_agg(jsonb_build_object('station', b -> 'station', 'prize', b -> 'prize', 'by', b -> 'by',
        'opensIn', (b ->> 'at')::int - game.elapsed(r.starts_at), 'closesIn', (b ->> 'until')::int - game.elapsed(r.starts_at)) order by (b ->> 'at')::int)
      from jsonb_array_elements(r.beacons) b where r.starts_at is not null), '[]'::jsonb),
    'event', case when r.starts_at is not null and r.event is not null then jsonb_build_object('kind', r.event,
      'startsIn', r.event_at - game.elapsed(r.starts_at),
      'endsIn', r.event_at + game.event_ms(r.event) - game.elapsed(r.starts_at)) end,
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'slot', p.slot, 'name', p.name, 'ready', p.ready, 'hits', p.hits, 'elims', p.elims, 'shots', p.shots,
        'role', p.role, 'full', p.full_health, 'damage', p.damage + case when p.charged then game.role_rule(p.role, 'charge') else 0 end, 'charged', p.charged, 'grounded', p.grounded, 'cooldownMs', p.cooldown_ms, 'shirt', to_jsonb(p.shirt),
        'health', case when p.out_until > clock_timestamp() then 0 else p.health end,
        'outIn', coalesce(game.left(p.out_until), 0), 'safeIn', coalesce(game.left(p.safe_until), 0),
        'online', p.last_seen > now() - interval '25 seconds') order by p.slot)
      from game.players p where p.room = r.code), '[]'::jsonb))
  from game.rooms r where r.code = p_room
$$;

create or replace function game.tend(p_room text) returns void language plpgsql set search_path = '' as $$
declare
  v_side text;
  v_gone timestamptz := now() - (game.rules() ->> 'goneMs')::int * interval '1 millisecond';
begin
  perform game.settle_lava(p_room);
  if not exists (select 1 from game.rooms where code = p_room and mode = 'hunt' and starts_at is not null
    and ends_at > clock_timestamp()) then return; end if;
  if not exists (select 1 from game.players where room = p_room and role = 'titan' and last_seen > v_gone) then v_side := 'hunters';
  elsif not exists (select 1 from game.players where room = p_room and role = 'hunter' and last_seen > v_gone) then v_side := 'titan';
  else return; end if;
  update game.rooms set side = v_side, ends_at = clock_timestamp() where code = p_room;
  perform game.publish(p_room, 'state', game.state(p_room));
end $$;

-- Which rooms have a station. Chosen in the lobby, before the round.
create function public.set_stations(p_player uuid, p_secret uuid, p_stations text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  perform 1 from game.rooms where code = v.room for update;
  if exists (select 1 from game.rooms where code = v.room and starts_at is not null and ends_at > clock_timestamp()) then perform game.fail('playing'); end if;
  if p_stations is null or cardinality(p_stations) not in (0, 2, 3, 4, 5, 6)
    or exists (select 1 from unnest(p_stations) s where s is null or s not in ('living', 'kitchen', 'bedroom', 'kids', 'hall', 'study')) then
    perform game.fail('bad_stations');
  end if;
  update game.rooms set stations = p_stations where code = v.room;
  update game.players set last_seen = now() where id = v.id;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

-- A phone read a station code. The first one at an open station gets its prize; during lava, reaching another room is safety.
create function public.scan_station(p_player uuid, p_secret uuid, p_station int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  r game.rooms;
  v_ms int;
  v_index int;
  v_prize text;
  v_no text;
begin
  perform 1 from game.rooms where code = v.room for update;
  perform game.tend(v.room);
  select * into r from game.rooms where code = v.room;
  select * into v from game.players where id = v.id;
  v_ms := game.elapsed(r.starts_at);
  v_no := case
    when r.starts_at is null or v_ms < 0 or r.ends_at <= clock_timestamp() then 'not_live'
    when p_station is null or p_station not between 1 and cardinality(r.stations) then 'no_station'
    when v.out_until > clock_timestamp() then 'out' end;
  if v_no is not null then return jsonb_build_object('ok', false, 'reason', v_no); end if;

  if r.event = 'lava' and v_ms between r.event_at and r.event_at + game.event_ms('lava') then
    if v.grounded then return jsonb_build_object('ok', false, 'reason', 'grounded'); end if;
    if v.last_station = p_station then return jsonb_build_object('ok', false, 'reason', 'same_room'); end if;
    update game.players set grounded = true, last_station = p_station, last_seen = now() where id = v.id;
    perform game.publish(v.room, 'state', game.state(v.room));
    return jsonb_build_object('ok', true, 'prize', 'ground', 'state', game.state(v.room));
  end if;

  update game.players set last_station = p_station, last_seen = now() where id = v.id;
  select i - 1, b ->> 'prize' into v_index, v_prize from jsonb_array_elements(r.beacons) with ordinality x(b, i)
    where (b ->> 'station')::int = p_station and v_ms between (b ->> 'at')::int and (b ->> 'until')::int and b ->> 'by' is null;
  if v_index is null then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  -- Health is no use to someone who has all of it.
  if v_prize = 'health' and v.health >= v.full_health then v_prize := 'charge'; end if;
  update game.rooms set beacons = jsonb_set(beacons, array[v_index::text, 'by'], to_jsonb(v.id)) where code = r.code;
  if v_prize = 'health' then
    update game.players set health = least(full_health, health + game.role_rule(role, 'heal')) where id = v.id;
  else
    update game.players set charged = true where id = v.id;
  end if;
  perform game.publish(v.room, 'state', game.state(v.room));
  return jsonb_build_object('ok', true, 'prize', v_prize, 'state', game.state(v.room));
end $$;

create or replace function public.set_ready(p_player uuid, p_secret uuid, p_ready boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  v_room game.rooms;
  v_count int;
  v_mode text;
  v_titan uuid;
begin
  select * into v_room from game.rooms where code = v.room for update;
  if v_room.starts_at is not null and clock_timestamp() < v_room.ends_at then return game.state(v.room); end if;
  select count(*) into v_count from game.players where room = v.room;
  v_mode := case when v_count >= (game.rules() ->> 'huntFrom')::int then 'hunt' else 'duel' end;
  if p_ready and v_mode = 'hunt' and exists (select 1 from game.players where id = v.id and shirt is null) then perform game.fail('no_shirt'); end if;
  update game.players set ready = p_ready, last_seen = now() where id = v.id;
  if v_count >= 2 and (select bool_and(ready and (shirt is not null or v_mode = 'duel')) from game.players where room = v.room) then
    if v_mode = 'hunt' then
      -- Random, but nobody is the Titan twice in a row.
      select id into v_titan from game.players where room = v.room and id is distinct from v_room.last_titan order by random() limit 1;
    end if;
    perform game.cast_role(id, case when v_mode = 'duel' then 'duelist' when id = v_titan then 'titan' else 'hunter' end, v_count)
      from game.players where room = v.room;
    update game.players set ready = false, hits = 0, elims = 0, shots = 0, last_shot_at = null, out_until = null, safe_until = null,
      charged = false, grounded = false, last_station = null where room = v.room;
    update game.rooms set mode = v_mode, side = null, last_titan = coalesce(v_titan, last_titan),
      starts_at = clock_timestamp() + game.ms(v_mode, 'countdownMs'),
      ends_at = clock_timestamp() + game.ms(v_mode, 'countdownMs') + game.ms(v_mode, 'roundMs') where code = v.room;
    perform game.plan(v.room);
  end if;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

create or replace function public.shoot(p_player uuid, p_secret uuid, p_target uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  r game.rooms;
  t game.players;
  v_now timestamptz;
  v_out boolean;
  v_damage int;
  v_no text;
  v_state jsonb;
begin
  -- One shot at a time per room, so two hits cannot both land the last blow.
  select * into r from game.rooms where code = v.room for update;
  perform game.tend(v.room);
  select * into r from game.rooms where code = v.room;
  select * into v from game.players where id = v.id;
  v_now := clock_timestamp();
  v_no := case
    when r.starts_at is null or r.starts_at > v_now or r.ends_at <= v_now then 'not_live'
    when v.out_until > v_now then 'out'
    when v.last_shot_at > v_now - v.cooldown_ms * interval '1 millisecond' then 'cooldown' end;
  if v_no is not null then return jsonb_build_object('ok', false, 'reason', v_no); end if;
  update game.players set last_shot_at = v_now, last_seen = now(), shots = shots + 1 where id = v.id;
  if p_target is null then return jsonb_build_object('ok', true, 'hit', false); end if;

  select * into t from game.players where room = v.room and id = p_target and id <> v.id;
  v_no := case
    when t.id is null then 'no_target'
    when r.mode = 'hunt' and (v.role = 'hunter') = (t.role = 'hunter') then 'friend'
    when t.out_until > v_now then 'target_out'
    when t.safe_until > v_now then 'target_safe' end;
  if v_no is not null then return jsonb_build_object('ok', false, 'reason', v_no); end if;

  -- A charge lasts until a shot lands.
  v_damage := v.damage + case when v.charged then game.role_rule(v.role, 'charge') else 0 end;
  v_out := t.health <= v_damage;
  update game.players set charged = false, hits = hits + 1, elims = elims + v_out::int where id = v.id;
  if not v_out then
    update game.players set health = health - v_damage where id = t.id;
  elsif t.role = 'titan' then
    update game.players set health = 0 where id = t.id;
    update game.rooms set side = 'hunters', ends_at = v_now where code = r.code;
  else
    -- A fallen hunter comes back on the Titan's side.
    if t.role = 'hunter' then perform game.cast_role(t.id, 'minion', 0);
    else update game.players set health = full_health where id = t.id; end if;
    update game.players set charged = false, out_until = v_now + game.ms(r.mode, 'outMs'),
      safe_until = v_now + game.ms(r.mode, 'outMs') + game.ms(r.mode, 'safeMs') where id = t.id;
    if t.role = 'hunter' and not exists (select 1 from game.players where room = r.code and role = 'hunter') then
      update game.rooms set side = 'titan', ends_at = v_now where code = r.code;
    end if;
  end if;
  v_state := game.state(r.code);
  perform game.publish(r.code, 'hit', jsonb_build_object('by', v.id, 'target', t.id, 'out', v_out, 'damage', v_damage, 'was', t.role, 'state', v_state));
  return jsonb_build_object('ok', true, 'hit', true, 'out', v_out, 'state', v_state);
end $$;

revoke execute on all functions in schema game from public, anon, authenticated;
revoke execute on function public.set_stations(uuid, uuid, text[]), public.scan_station(uuid, uuid, int) from public, authenticated;
grant execute on function public.set_stations(uuid, uuid, text[]), public.scan_station(uuid, uuid, int) to anon;
