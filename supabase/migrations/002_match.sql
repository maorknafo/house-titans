-- Health, eliminations, round clock and results. Load supabase/rules.sql first.
alter table game.rooms add column ends_at timestamptz;
alter table game.players
  add column health int not null default 100,
  add column elims int not null default 0,
  add column shots int not null default 0,
  add column out_until timestamptz,
  add column safe_until timestamptz;

create function game.rule(p_name text) returns int language sql stable set search_path = '' as $$
  select (game.rules() ->> p_name)::int
$$;
create function game.ms(p_name text) returns interval language sql stable set search_path = '' as $$
  select game.rule(p_name) * interval '1 millisecond'
$$;
-- Milliseconds until a moment, never negative.
create function game.left(p_at timestamptz) returns int language sql volatile set search_path = '' as $$
  select greatest(0, round(extract(epoch from p_at - clock_timestamp()) * 1000))::int
$$;

create or replace function game.state(p_room text) returns jsonb language sql volatile set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code,
    'phase', case when r.starts_at is null then 'lobby' when clock_timestamp() >= r.ends_at then 'over' else 'live' end,
    'startsIn', game.left(r.starts_at),
    'endsIn', game.left(r.ends_at),
    'at', round(extract(epoch from clock_timestamp()) * 1000),
    'rules', game.rules(),
    -- Most eliminations wins. Equal scores are a draw.
    'winner', case when clock_timestamp() >= r.ends_at then (
      select p.id from game.players p where p.room = r.code
        and not exists (select 1 from game.players q where q.room = r.code and q.id <> p.id and q.elims >= p.elims)) end,
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'slot', p.slot, 'name', p.name, 'ready', p.ready, 'hits', p.hits, 'elims', p.elims, 'shots', p.shots,
        'health', case when p.out_until > clock_timestamp() then 0 else p.health end,
        'outIn', coalesce(game.left(p.out_until), 0), 'safeIn', coalesce(game.left(p.safe_until), 0),
        'online', p.last_seen > now() - interval '25 seconds') order by p.slot)
      from game.players p where p.room = r.code), '[]'::jsonb))
  from game.rooms r where r.code = p_room
$$;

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
  delete from game.players where room = p_room and last_seen < now() - interval '60 seconds';
  if found then
    update game.rooms set starts_at = null, ends_at = null where code = p_room;
    update game.players set ready = false where room = p_room;
    v_room.starts_at := null;
  end if;
  if v_room.starts_at is not null then perform game.fail('full'); end if;
  select min(s) into v_slot from generate_series(1, v_room.max_players) s
    where not exists (select 1 from game.players p where p.room = p_room and p.slot = s);
  if v_slot is null then perform game.fail('full'); end if;
  insert into game.players (room, slot, name, health)
    values (p_room, v_slot, coalesce(nullif(left(btrim(p_name), 14), ''), 'שחקן ' || v_slot), game.rule('health'))
    returning * into v;
  perform game.publish(p_room, 'state', game.state(p_room));
  return jsonb_build_object('player', v.id, 'secret', v.secret, 'topic', 'room:' || v_room.topic, 'state', game.state(p_room));
end $$;

-- Starts the first round, and a rematch once a round is over.
create or replace function public.set_ready(p_player uuid, p_secret uuid, p_ready boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  v_room game.rooms;
begin
  select * into v_room from game.rooms where code = v.room for update;
  if v_room.starts_at is null or clock_timestamp() >= v_room.ends_at then
    update game.players set ready = p_ready, last_seen = now() where id = v.id;
    if (select count(*) >= 2 and bool_and(ready) from game.players where room = v.room) then
      update game.rooms set starts_at = clock_timestamp() + game.ms('countdownMs'),
        ends_at = clock_timestamp() + game.ms('countdownMs') + game.ms('roundMs') where code = v.room;
      update game.players set ready = false, hits = 0, elims = 0, shots = 0, health = game.rule('health'),
        last_shot_at = null, out_until = null, safe_until = null where room = v.room;
    end if;
    perform game.publish(v.room, 'state', game.state(v.room));
  end if;
  return game.state(v.room);
end $$;

-- The phone reports whether a person was under its crosshair; every consequence is decided here.
create or replace function public.shoot(p_player uuid, p_secret uuid, p_hit boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  t game.players;
  v_now timestamptz;
  v_out boolean;
  v_state jsonb;
begin
  -- One shot at a time per room, so two hits cannot both land the last blow.
  perform 1 from game.rooms where code = v.room for update;
  select * into v from game.players where id = v.id;
  v_now := clock_timestamp();
  if not exists (select 1 from game.rooms where code = v.room and starts_at <= v_now and ends_at > v_now) then
    return jsonb_build_object('ok', false, 'reason', 'not_live', 'hits', v.hits);
  end if;
  if v.out_until > v_now then return jsonb_build_object('ok', false, 'reason', 'out', 'hits', v.hits); end if;
  if v.last_shot_at > v_now - game.ms('cooldownMs') then
    return jsonb_build_object('ok', false, 'reason', 'cooldown', 'hits', v.hits);
  end if;
  update game.players set last_shot_at = v_now, last_seen = now(), shots = shots + 1 where id = v.id;
  if not coalesce(p_hit, false) then return jsonb_build_object('ok', true, 'hit', false, 'hits', v.hits); end if;
  -- 1v1: whoever is seen is the opponent.
  select * into t from game.players where room = v.room and id <> v.id limit 1;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_target', 'hits', v.hits); end if;
  if t.out_until > v_now then return jsonb_build_object('ok', false, 'reason', 'target_out', 'hits', v.hits); end if;
  if t.safe_until > v_now then return jsonb_build_object('ok', false, 'reason', 'target_safe', 'hits', v.hits); end if;

  v_out := t.health <= game.rule('damage');
  update game.players set
    health = case when v_out then game.rule('health') else health - game.rule('damage') end,
    out_until = case when v_out then v_now + game.ms('outMs') else out_until end,
    safe_until = case when v_out then v_now + game.ms('outMs') + game.ms('safeMs') else safe_until end
    where id = t.id;
  update game.players set hits = hits + 1, elims = elims + v_out::int where id = v.id;
  v_state := game.state(v.room);
  perform game.publish(v.room, 'hit', jsonb_build_object('by', v.id, 'target', t.id, 'out', v_out, 'hits', v.hits + 1, 'state', v_state));
  return jsonb_build_object('ok', true, 'hit', true, 'out', v_out, 'hits', v.hits + 1, 'state', v_state);
end $$;

create or replace function public.leave_room(p_player uuid, p_secret uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  perform 1 from game.rooms where code = v.room for update;
  delete from game.players where id = v.id;
  if not exists (select 1 from game.players where room = v.room) then
    delete from game.rooms where code = v.room;
    return;
  end if;
  update game.rooms set starts_at = null, ends_at = null where code = v.room;
  update game.players set ready = false where room = v.room;
  perform game.publish(v.room, 'state', game.state(v.room));
end $$;

-- Rounds that began before this version have no end time.
update game.rooms set starts_at = null where ends_at is null;
revoke execute on all functions in schema game from public, anon, authenticated;
