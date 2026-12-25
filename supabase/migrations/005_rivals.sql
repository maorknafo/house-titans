-- Rivals and titles. Records of wins live on each phone; the server only passes along an anonymous tag to the room.
alter table game.rooms
  add column round int not null default 0,
  add column settled boolean not null default true;
alter table game.players
  -- Random id made by the phone, so friends' phones recognise it next time. Gone with the room.
  add column tag uuid,
  -- Number of a friendly title worn after a loss, until the next round starts.
  add column title int;

-- Once per round: hands the title to whoever lost. True if this call did it.
create function game.settle_round(p_room text) returns boolean language plpgsql set search_path = '' as $$
declare
  r game.rooms;
  v_loser uuid;
begin
  update game.rooms set settled = true where code = p_room and not settled and ends_at <= clock_timestamp() returning * into r;
  if not found then return false; end if;
  if r.mode = 'duel' then
    -- An equal score has no loser.
    select p.id into v_loser from game.players p where p.room = p_room
      and exists (select 1 from game.players q where q.room = p_room and q.elims > p.elims);
  elsif r.side = 'hunters' then
    select id into v_loser from game.players where room = p_room and role = 'titan';
  else
    select id into v_loser from game.players where room = p_room and role <> 'titan' order by hits, random() limit 1;
  end if;
  update game.players set title = floor(random() * 12)::int where id = v_loser;
  return true;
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
    'maxPlayers', r.max_players, 'round', r.round,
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
        'id', p.id, 'slot', p.slot, 'name', p.name, 'tag', p.tag, 'title', p.title, 'ready', p.ready, 'hits', p.hits, 'elims', p.elims, 'shots', p.shots,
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
  if game.settle_round(p_room) then
    perform game.publish(p_room, 'state', game.state(p_room));
    return;
  end if;
  perform game.settle_lava(p_room);
  if not exists (select 1 from game.rooms where code = p_room and mode = 'hunt' and starts_at is not null
    and ends_at > clock_timestamp()) then return; end if;
  if not exists (select 1 from game.players where room = p_room and role = 'titan' and last_seen > v_gone) then v_side := 'hunters';
  elsif not exists (select 1 from game.players where room = p_room and role = 'hunter' and last_seen > v_gone) then v_side := 'titan';
  else return; end if;
  update game.rooms set side = v_side, ends_at = clock_timestamp() where code = p_room;
  perform game.settle_round(p_room);
  perform game.publish(p_room, 'state', game.state(p_room));
end $$;

drop function public.create_room(text);
drop function public.join_room(text, text);
drop function game.enter(text, text);
create or replace function game.enter(p_room text, p_name text, p_tag uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v game.players;
  v_room game.rooms;
  v_slot int;
begin
  -- The row lock makes two simultaneous joins queue up.
  select * into v_room from game.rooms where code = p_room for update;
  if not found then perform game.fail('not_found'); end if;
  if v_room.starts_at is null or clock_timestamp() >= v_room.ends_at
    or not exists (select 1 from game.players where room = p_room and last_seen >= now() - interval '60 seconds') then
    -- Between rounds: clear abandoned seats and reopen the room for a new friend.
    perform game.settle_round(p_room);
    delete from game.players where room = p_room and last_seen < now() - interval '60 seconds';
    perform game.to_lobby(p_room);
  else
    perform game.fail('playing');
  end if;
  select min(s) into v_slot from generate_series(1, v_room.max_players) s
    where not exists (select 1 from game.players p where p.room = p_room and p.slot = s);
  if v_slot is null then perform game.fail('full'); end if;
  insert into game.players (room, slot, tag, name)
    values (p_room, v_slot, p_tag, coalesce(nullif(left(btrim(p_name), 14), ''), 'שחקן ' || v_slot))
    returning * into v;
  perform game.publish(p_room, 'state', game.state(p_room));
  return jsonb_build_object('player', v.id, 'secret', v.secret, 'topic', 'room:' || v_room.topic, 'state', game.state(p_room));
end $$;

create or replace function public.create_room(p_name text, p_tag uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  -- No 0/O, 1/I/L: codes are read aloud across the house.
  v_abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  delete from game.rooms where created_at < now() - interval '6 hours';
  if (select count(*) from game.rooms) >= 500 then perform game.fail('busy'); end if;
  loop
    select string_agg(substr(v_abc, 1 + floor(random() * length(v_abc))::int, 1), '') into v_code from generate_series(1, 4);
    insert into game.rooms (code) values (v_code) on conflict do nothing;
    exit when found;
  end loop;
  return game.enter(v_code, p_name, p_tag);
end $$;

create or replace function public.join_room(p_code text, p_name text, p_tag uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return game.enter(upper(btrim(p_code)), p_name, p_tag);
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
      charged = false, grounded = false, last_station = null, title = null where room = v.room;
    update game.rooms set mode = v_mode, side = null, settled = false, round = round + 1, last_titan = coalesce(v_titan, last_titan),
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
  perform game.settle_round(r.code);
  v_state := game.state(r.code);
  perform game.publish(r.code, 'hit', jsonb_build_object('by', v.id, 'target', t.id, 'out', v_out, 'damage', v_damage, 'was', t.role, 'state', v_state));
  return jsonb_build_object('ok', true, 'hit', true, 'out', v_out, 'state', v_state);
end $$;

create or replace function public.leave_room(p_player uuid, p_secret uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  r game.rooms;
begin
  select * into r from game.rooms where code = v.room for update;
  perform game.settle_round(v.room);
  delete from game.players where id = v.id;
  if not exists (select 1 from game.players where room = v.room) then
    delete from game.rooms where code = v.room;
    return;
  end if;
  if r.mode = 'hunt' and r.starts_at is not null and clock_timestamp() < r.ends_at then
    -- The hunt goes on without them, unless that decides it.
    perform game.tend(v.room);
  else
    perform game.to_lobby(v.room);
  end if;
  perform game.publish(v.room, 'state', game.state(v.room));
end $$;

revoke execute on all functions in schema game from public, anon, authenticated;
revoke execute on function public.create_room(text, uuid), public.join_room(text, text, uuid) from public, authenticated;
grant execute on function public.create_room(text, uuid), public.join_room(text, text, uuid) to anon;
