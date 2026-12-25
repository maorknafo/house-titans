-- Titan Hunt for 3 to 6 players. Two players keep the duel. Load supabase/rules.sql first.
alter table game.rooms
  alter column max_players set default 6,
  add column mode text not null default 'duel' check (mode in ('duel', 'hunt')),
  add column side text check (side in ('titan', 'hunters')),
  add column last_titan uuid;
update game.rooms set max_players = 6;
alter table game.players
  add column role text not null default 'duelist' check (role in ('duelist', 'titan', 'hunter', 'minion')),
  add column full_health int not null default 100,
  add column damage int not null default 20,
  add column cooldown_ms int not null default 500,
  -- Shirt colour: two brightness-independent colour axes and lightness. Never a picture.
  add column shirt real[] check (shirt is null or array_length(shirt, 1) = 3);

drop function game.rule(text);
create or replace function game.ms(p_mode text, p_name text) returns interval language sql stable set search_path = '' as $$
  select (game.rules() -> p_mode ->> p_name)::int * interval '1 millisecond'
$$;

-- Gives a player the health and weapon of a role.
create function game.cast_role(p_player uuid, p_role text, p_count int) returns void language plpgsql set search_path = '' as $$
declare
  k jsonb := game.rules() -> (case when p_role = 'duelist' then 'duel' else 'hunt' end) -> p_role;
  h int := case when p_role = 'titan' then (game.rules() -> 'hunt' -> 'titanHealth' ->> p_count::text)::int else (k ->> 'health')::int end;
begin
  update game.players set role = p_role, health = h, full_health = h, damage = (k ->> 'damage')::int,
    cooldown_ms = (k ->> 'cooldownMs')::int where id = p_player;
end $$;

-- Same measure the phones use to compare two shirts.
create function game.shirt_gap(a real[], b real[]) returns real language sql immutable set search_path = '' as $$
  select sqrt((a[1] - b[1]) ^ 2 + (a[2] - b[2]) ^ 2
    + ((a[3] - b[3]) * case when least(sqrt(a[1] ^ 2 + a[2] ^ 2), sqrt(b[1] ^ 2 + b[2] ^ 2)) < 14 then 0.45 else 0.18 end) ^ 2)::real
$$;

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
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'slot', p.slot, 'name', p.name, 'ready', p.ready, 'hits', p.hits, 'elims', p.elims, 'shots', p.shots,
        'role', p.role, 'full', p.full_health, 'damage', p.damage, 'cooldownMs', p.cooldown_ms, 'shirt', to_jsonb(p.shirt),
        'health', case when p.out_until > clock_timestamp() then 0 else p.health end,
        'outIn', coalesce(game.left(p.out_until), 0), 'safeIn', coalesce(game.left(p.safe_until), 0),
        'online', p.last_seen > now() - interval '25 seconds') order by p.slot)
      from game.players p where p.room = r.code), '[]'::jsonb))
  from game.rooms r where r.code = p_room
$$;

create function game.to_lobby(p_room text) returns void language sql set search_path = '' as $$
  update game.rooms set starts_at = null, ends_at = null, side = null where code = p_room;
  update game.players set ready = false where room = p_room;
$$;

-- Ends a hunt that has been decided. A phone that vanished must not hold the round hostage.
create function game.tend(p_room text) returns void language plpgsql set search_path = '' as $$
declare
  v_side text;
  v_gone timestamptz := now() - (game.rules() ->> 'goneMs')::int * interval '1 millisecond';
begin
  if not exists (select 1 from game.rooms where code = p_room and mode = 'hunt' and starts_at is not null
    and ends_at > clock_timestamp()) then return; end if;
  if not exists (select 1 from game.players where room = p_room and role = 'titan' and last_seen > v_gone) then v_side := 'hunters';
  elsif not exists (select 1 from game.players where room = p_room and role = 'hunter' and last_seen > v_gone) then v_side := 'titan';
  else return; end if;
  update game.rooms set side = v_side, ends_at = clock_timestamp() where code = p_room;
  perform game.publish(p_room, 'state', game.state(p_room));
end $$;

create or replace function game.enter(p_room text, p_name text) returns jsonb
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
    delete from game.players where room = p_room and last_seen < now() - interval '60 seconds';
    perform game.to_lobby(p_room);
  else
    perform game.fail('playing');
  end if;
  select min(s) into v_slot from generate_series(1, v_room.max_players) s
    where not exists (select 1 from game.players p where p.room = p_room and p.slot = s);
  if v_slot is null then perform game.fail('full'); end if;
  insert into game.players (room, slot, name)
    values (p_room, v_slot, coalesce(nullif(left(btrim(p_name), 14), ''), 'שחקן ' || v_slot))
    returning * into v;
  perform game.publish(p_room, 'state', game.state(p_room));
  return jsonb_build_object('player', v.id, 'secret', v.secret, 'topic', 'room:' || v_room.topic, 'state', game.state(p_room));
end $$;

create or replace function public.sync_room(p_player uuid, p_secret uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  perform 1 from game.rooms where code = v.room for update;
  update game.players set last_seen = now() where id = v.id;
  perform game.tend(v.room);
  return game.state(v.room);
end $$;

-- Players scan each other, at playing distance. Colours that cameras could confuse are refused.
create function public.set_shirt(p_player uuid, p_secret uuid, p_target uuid, p_shirt real[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  v_other text;
begin
  perform 1 from game.rooms where code = v.room for update;
  if not exists (select 1 from game.players where room = v.room and id = p_target) then perform game.fail('no_target'); end if;
  if exists (select 1 from game.rooms where code = v.room and starts_at is not null and ends_at > clock_timestamp()) then
    perform game.fail('playing');
  end if;
  if p_shirt is not null then
    if array_length(p_shirt, 1) is distinct from 3
      or exists (select 1 from unnest(p_shirt) x where x is null or not x between -500 and 500) then perform game.fail('bad_shirt'); end if;
    select name into v_other from game.players where room = v.room and id <> p_target and shirt is not null
      and game.shirt_gap(shirt, p_shirt) < (game.rules() ->> 'shirtGap')::real order by game.shirt_gap(shirt, p_shirt) limit 1;
    if v_other is not null then perform game.fail('taken:' || v_other); end if;
  end if;
  update game.players set shirt = p_shirt, ready = false where id = p_target;
  update game.players set last_seen = now() where id = v.id;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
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
    update game.players set ready = false, hits = 0, elims = 0, shots = 0, last_shot_at = null, out_until = null, safe_until = null where room = v.room;
    update game.rooms set mode = v_mode, side = null, last_titan = coalesce(v_titan, last_titan),
      starts_at = clock_timestamp() + game.ms(v_mode, 'countdownMs'),
      ends_at = clock_timestamp() + game.ms(v_mode, 'countdownMs') + game.ms(v_mode, 'roundMs') where code = v.room;
  end if;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

-- The phone names the player it recognised, or null for a miss. Every consequence is decided here.
drop function public.shoot(uuid, uuid, boolean);
create function public.shoot(p_player uuid, p_secret uuid, p_target uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  r game.rooms;
  t game.players;
  v_now timestamptz;
  v_out boolean;
  v_no text;
  v_state jsonb;
begin
  -- One shot at a time per room, so two hits cannot both land the last blow.
  select * into r from game.rooms where code = v.room for update;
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

  v_out := t.health <= v.damage;
  update game.players set hits = hits + 1, elims = elims + v_out::int where id = v.id;
  if not v_out then
    update game.players set health = health - v.damage where id = t.id;
  elsif t.role = 'titan' then
    update game.players set health = 0 where id = t.id;
    update game.rooms set side = 'hunters', ends_at = v_now where code = r.code;
  else
    -- A fallen hunter comes back on the Titan's side.
    if t.role = 'hunter' then perform game.cast_role(t.id, 'minion', 0);
    else update game.players set health = full_health where id = t.id; end if;
    update game.players set out_until = v_now + game.ms(r.mode, 'outMs'),
      safe_until = v_now + game.ms(r.mode, 'outMs') + game.ms(r.mode, 'safeMs') where id = t.id;
    if t.role = 'hunter' and not exists (select 1 from game.players where room = r.code and role = 'hunter') then
      update game.rooms set side = 'titan', ends_at = v_now where code = r.code;
    end if;
  end if;
  v_state := game.state(r.code);
  perform game.publish(r.code, 'hit', jsonb_build_object('by', v.id, 'target', t.id, 'out', v_out, 'damage', v.damage, 'was', t.role, 'state', v_state));
  return jsonb_build_object('ok', true, 'hit', true, 'out', v_out, 'state', v_state);
end $$;

create or replace function public.leave_room(p_player uuid, p_secret uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  r game.rooms;
begin
  select * into r from game.rooms where code = v.room for update;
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

drop function game.ms(text);
revoke execute on all functions in schema game from public, anon, authenticated;
revoke execute on function public.set_shirt(uuid, uuid, uuid, real[]), public.shoot(uuid, uuid, uuid) from public, authenticated;
grant execute on function public.set_shirt(uuid, uuid, uuid, real[]), public.shoot(uuid, uuid, uuid) to anon;
