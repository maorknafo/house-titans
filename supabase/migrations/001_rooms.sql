-- House Titans step 2: rooms and 1v1 shooting.
-- Tables live in a private schema. Phones reach them only through the functions in "public".
create schema if not exists game;
revoke all on schema game from public, anon, authenticated;

create table game.rooms (
  code text primary key,
  topic uuid not null unique default gen_random_uuid(),
  starts_at timestamptz,
  max_players int not null default 2,
  created_at timestamptz not null default now()
);

create table game.players (
  id uuid primary key default gen_random_uuid(),
  secret uuid not null default gen_random_uuid(),
  room text not null references game.rooms(code) on delete cascade,
  slot int not null,
  name text not null,
  ready boolean not null default false,
  hits int not null default 0,
  last_shot_at timestamptz,
  last_seen timestamptz not null default now(),
  unique (room, slot)
);

alter table game.rooms enable row level security;
alter table game.players enable row level security;

create function game.fail(reason text) returns void language plpgsql set search_path = '' as $$
begin
  raise exception '%', reason using errcode = 'P0001';
end $$;

-- What every player in the room may see. Never includes a secret.
create function game.state(p_room text) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code,
    'phase', case when r.starts_at is null then 'lobby' else 'live' end,
    'startsIn', case when r.starts_at is null then null
      else greatest(0, round(extract(epoch from r.starts_at - clock_timestamp()) * 1000)) end,
    'at', round(extract(epoch from clock_timestamp()) * 1000),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'slot', p.slot, 'name', p.name, 'ready', p.ready, 'hits', p.hits,
        'online', p.last_seen > now() - interval '25 seconds') order by p.slot)
      from game.players p where p.room = r.code), '[]'::jsonb))
  from game.rooms r where r.code = p_room
$$;

create function game.publish(p_room text, p_event text, p_payload jsonb) returns void
language plpgsql set search_path = '' as $$
declare v_topic uuid;
begin
  select topic into v_topic from game.rooms where code = p_room;
  perform realtime.send(p_payload, p_event, 'room:' || v_topic, true);
end $$;

create function game.auth(p_player uuid, p_secret uuid) returns game.players
language plpgsql set search_path = '' as $$
declare v game.players;
begin
  select * into v from game.players where id = p_player and secret = p_secret;
  if not found then perform game.fail('gone'); end if;
  return v;
end $$;

create function game.enter(p_room text, p_name text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v game.players;
  v_room game.rooms;
  v_slot int;
begin
  -- The row lock makes two simultaneous joins queue up.
  select * into v_room from game.rooms where code = p_room for update;
  if not found then perform game.fail('not_found'); end if;
  delete from game.players where room = p_room and last_seen < now() - interval '60 seconds';
  if found then
    update game.rooms set starts_at = null where code = p_room;
    update game.players set ready = false where room = p_room;
    v_room.starts_at := null;
  end if;
  if v_room.starts_at is not null then perform game.fail('full'); end if;
  select min(s) into v_slot from generate_series(1, v_room.max_players) s
    where not exists (select 1 from game.players p where p.room = p_room and p.slot = s);
  if v_slot is null then perform game.fail('full'); end if;
  insert into game.players (room, slot, name)
    values (p_room, v_slot, coalesce(nullif(left(btrim(p_name), 14), ''), 'שחקן ' || v_slot))
    returning * into v;
  perform game.publish(p_room, 'state', game.state(p_room));
  return jsonb_build_object('player', v.id, 'secret', v.secret, 'topic', 'room:' || v_room.topic, 'state', game.state(p_room));
end $$;

create function public.create_room(p_name text) returns jsonb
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
  return game.enter(v_code, p_name);
end $$;

create function public.join_room(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return game.enter(upper(btrim(p_code)), p_name);
end $$;

-- Heartbeat and catch-up after a reconnect.
create function public.sync_room(p_player uuid, p_secret uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  update game.players set last_seen = now() where id = v.id;
  return game.state(v.room);
end $$;

-- When everyone is ready the server starts the countdown.
create function public.set_ready(p_player uuid, p_secret uuid, p_ready boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  perform 1 from game.rooms where code = v.room for update;
  update game.players set ready = p_ready, last_seen = now() where id = v.id;
  if (select count(*) >= 2 and bool_and(ready) from game.players where room = v.room) then
    update game.rooms set starts_at = clock_timestamp() + interval '4 seconds' where code = v.room and starts_at is null;
    if found then update game.players set hits = 0, last_shot_at = null where room = v.room; end if;
  end if;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

-- The phone reports whether a person was under its crosshair; the server decides whether the shot counts.
create function public.shoot(p_player uuid, p_secret uuid, p_hit boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  v_target uuid;
begin
  if not exists (select 1 from game.rooms where code = v.room and starts_at <= clock_timestamp()) then
    return jsonb_build_object('ok', false, 'reason', 'not_live', 'hits', v.hits);
  end if;
  update game.players set last_shot_at = clock_timestamp(), last_seen = now()
    where id = v.id and (last_shot_at is null or last_shot_at <= clock_timestamp() - interval '500 milliseconds');
  if not found then return jsonb_build_object('ok', false, 'reason', 'cooldown', 'hits', v.hits); end if;
  if not coalesce(p_hit, false) then return jsonb_build_object('ok', true, 'hit', false, 'hits', v.hits); end if;
  -- 1v1: whoever is seen is the opponent.
  select id into v_target from game.players where room = v.room and id <> v.id limit 1;
  if v_target is null then return jsonb_build_object('ok', false, 'reason', 'no_target', 'hits', v.hits); end if;
  update game.players set hits = hits + 1 where id = v.id returning hits into v.hits;
  perform game.publish(v.room, 'hit', jsonb_build_object('by', v.id, 'target', v_target, 'hits', v.hits));
  return jsonb_build_object('ok', true, 'hit', true, 'hits', v.hits);
end $$;

create function public.leave_room(p_player uuid, p_secret uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  perform 1 from game.rooms where code = v.room for update;
  delete from game.players where id = v.id;
  if not exists (select 1 from game.players where room = v.room) then
    delete from game.rooms where code = v.room;
    return;
  end if;
  update game.rooms set starts_at = null where code = v.room;
  update game.players set ready = false where room = v.room;
  perform game.publish(v.room, 'state', game.state(v.room));
end $$;

revoke execute on all functions in schema game from public, anon, authenticated;
revoke execute on function public.create_room(text), public.join_room(text, text), public.sync_room(uuid, uuid),
  public.set_ready(uuid, uuid, boolean), public.shoot(uuid, uuid, boolean), public.leave_room(uuid, uuid) from public, authenticated;
grant execute on function public.create_room(text), public.join_room(text, text), public.sync_room(uuid, uuid),
  public.set_ready(uuid, uuid, boolean), public.shoot(uuid, uuid, boolean), public.leave_room(uuid, uuid) to anon;

-- Phones may listen to a room whose random topic they were given. With no insert policy, only the server can send.
create policy "listen to a known room" on realtime.messages for select to anon
  using (extension = 'broadcast' and realtime.topic() like 'room:%');
