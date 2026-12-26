-- The house of characters gets weapons that differ, and the Titan Hunt. Load supabase/rules.sql first.
alter table game.rooms
  -- Three or more friends in a random house may choose to fight everyone for themselves instead of hunting.
  add column free boolean not null default false;
alter table game.players add column weapon text not null default 'pulse' check (weapon in ('pulse', 'plasma', 'rail'));

-- What the players in a room would play now. A house of characters needs no shirts.
create function game.next_mode(r game.rooms) returns text language sql stable set search_path = '' as $$
  select case when (select count(*) from game.players p where p.room = r.code) >= (game.rules() ->> 'huntFrom')::int
    and not (r.house is not null and r.free) then 'hunt' else 'duel' end
$$;

-- In a house of characters the weapon decides damage and pace, except for the Titan, who has its own.
create function game.arm(p_player uuid) returns void language sql set search_path = '' as $$
  update game.players p set damage = (game.rules() #>> array['arms', p.weapon, 'damage'])::int,
    cooldown_ms = (game.rules() #>> array['arms', p.weapon, 'cooldownMs'])::int
      * case when p.role = 'minion' then (game.rules() #>> '{arms,minionPace}')::int else 100 end / 100
  from game.rooms r where p.id = p_player and r.code = p.room and r.house is not null and p.role <> 'titan'
$$;

create or replace function game.state(p_room text) returns jsonb language sql volatile set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code,
    'phase', case when r.starts_at is null then 'lobby' when clock_timestamp() >= r.ends_at then 'over' else 'live' end,
    'house', r.house,
    'mode', case when r.starts_at is null then game.next_mode(r) else r.mode end, 'free', r.free,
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
        'id', p.id, 'slot', p.slot, 'name', p.name, 'tag', p.tag, 'title', p.title, 'weapon', p.weapon, 'ready', p.ready, 'hits', p.hits, 'elims', p.elims, 'shots', p.shots,
        'role', p.role, 'full', p.full_health, 'damage', p.damage + case when p.charged then game.role_rule(p.role, 'charge') else 0 end, 'charged', p.charged, 'clips', p.clips, 'grounded', p.grounded, 'cooldownMs', p.cooldown_ms, 'shirt', to_jsonb(p.shirt),
        'health', case when p.out_until > clock_timestamp() then 0 else p.health end,
        'outIn', coalesce(game.left(p.out_until), 0), 'safeIn', coalesce(game.left(p.safe_until), 0),
        'online', p.last_seen > now() - interval '25 seconds') order by p.slot)
      from game.players p where p.room = r.code), '[]'::jsonb))
  from game.rooms r where r.code = p_room
$$;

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
  v_mode := game.next_mode(v_room);
  if p_ready and v_mode = 'hunt' and v_room.house is null and exists (select 1 from game.players where id = v.id and shirt is null) then perform game.fail('no_shirt'); end if;
  update game.players set ready = p_ready, last_seen = now() where id = v.id;
  if v_count >= 2 and (select bool_and(ready and (shirt is not null or v_mode = 'duel' or v_room.house is not null)) from game.players where room = v.room) then
    if v_mode = 'hunt' then
      -- Random, but nobody is the Titan twice in a row.
      select id into v_titan from game.players where room = v.room and id is distinct from v_room.last_titan order by random() limit 1;
    end if;
    perform game.cast_role(id, case when v_mode = 'duel' then 'duelist' when id = v_titan then 'titan' else 'hunter' end, v_count)
      from game.players where room = v.room;
    perform game.arm(id) from game.players where room = v.room;
    update game.players set ready = false, hits = 0, elims = 0, shots = 0, last_shot_at = null, out_until = null, safe_until = null,
      charged = false, grounded = false, last_station = null, title = null where room = v.room;
    update game.rooms set mode = v_mode, side = null, settled = false, round = round + 1, last_titan = coalesce(v_titan, last_titan),
      starts_at = clock_timestamp() + game.ms(v_mode, 'countdownMs'),
      ends_at = clock_timestamp() + game.ms(v_mode, 'countdownMs') + game.ms(v_mode, 'roundMs') where code = v.room;
    if v_room.house is null then perform game.plan(v.room);
    else
      update game.rooms set beacons = '[]', event = null, played = house where code = v.room;
      perform game.build_house(v.room, v_room.house);
      perform game.scatter(v.room);
    end if;
  end if;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

create or replace function public.house_shoot(p_player uuid, p_secret uuid, p_target uuid, p_x float8, p_z float8, p_dir float8[], p_end float8[], p_seen float8[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  r game.rooms;
  g game.walkers;
  t game.players;
  h game.walkers;
  v_now timestamptz;
  v_no text;
  v_eye constant float8 := 1.6;
  o float8[];
  c record;
  v_flat float8;
  v_far float8;
  v_y float8;
  v_met boolean := false;
  v_hit boolean := false;
  v_out boolean;
  v_state jsonb;
begin
  if not coalesce(array_length(p_dir, 1) = 3 and array_length(p_end, 1) = 3 and abs(p_x) < 100 and abs(p_z) < 100
    and p_dir[1] ^ 2 + p_dir[2] ^ 2 + p_dir[3] ^ 2 between 0.9 and 1.1 and p_end[1] ^ 2 + p_end[2] ^ 2 + p_end[3] ^ 2 < 10000, false) then perform game.fail('bad'); end if;
  -- One shot at a time per room, so two hits cannot both land the last blow.
  perform 1 from game.rooms where code = v.room for update;
  perform game.tend(v.room);
  select * into r from game.rooms where code = v.room;
  select * into v from game.players where id = v.id;
  select * into g from game.walkers where player = v.id;
  v_now := clock_timestamp();
  v_no := case
    when r.house is null or r.starts_at is null or r.starts_at > v_now or r.ends_at <= v_now then 'not_live'
    when v.out_until > v_now then 'out'
    -- A shot may arrive up to 200 ms early after a slow one; the pace over time stays the same.
    when v.last_shot_at + v.cooldown_ms * interval '1 millisecond' > v_now + interval '200 milliseconds' then 'cooldown'
    when g.player is null or sqrt((p_x - g.x) ^ 2 + (p_z - g.z) ^ 2) > game.reach(g.at) or not game.can_stand(v.room, p_x, p_z) then 'moved' end;
  if v_no is not null then return jsonb_build_object('ok', false, 'reason', v_no); end if;
  -- Shooting ends the protection after a return.
  update game.players set last_shot_at = greatest(v_now, last_shot_at + cooldown_ms * interval '1 millisecond'), last_seen = now(), shots = shots + 1, safe_until = null where id = v.id;
  update game.walkers set shot = p_end where player = v.id;
  if p_target is null then return jsonb_build_object('ok', true, 'hit', false); end if;

  select * into t from game.players where room = v.room and id = p_target and id <> v.id;
  select * into h from game.walkers where player = t.id;
  v_no := case
    when t.id is null or h.player is null then 'no_target'
    when r.mode = 'hunt' and (v.role = 'hunter') = (t.role = 'hunter') then 'friend'
    when t.out_until > v_now then 'target_out'
    when t.safe_until > v_now then 'target_safe' end;
  if v_no is not null then return jsonb_build_object('ok', false, 'reason', v_no); end if;

  -- Was the target on this line at some moment the shooter could still have been seeing?
  o := array[p_x, v_eye, p_z];
  v_flat := p_dir[1] ^ 2 + p_dir[3] ^ 2;
  if v_flat > 0.02 then
    for c in
      select a.x + (b.x - a.x) * s / 4.0 as x, a.z + (b.z - a.z) * s / 4.0 as z
      from (select i, h.tx[i] as x, h.tz[i] as z, h.tt[i] as at from generate_subscripts(h.tx, 1) i union all select 0, h.x, h.z, extract(epoch from h.at)::float8) a
      join (select i, h.tx[i] as x, h.tz[i] as z from generate_subscripts(h.tx, 1) i union all select 0, h.x, h.z) b on b.i = a.i + 1 or (b.i = a.i and h.tx = '{}'),
      generate_series(0, 4) s
      where a.i = 0 or a.at > extract(epoch from v_now)::float8 - 1.4
      union all
      -- Phones that talk directly know more than the server. Believed if the target could have walked there since its last report.
      select p_seen[1], p_seen[2] where sqrt((p_seen[1] - h.x) ^ 2 + (p_seen[2] - h.z) ^ 2) < 0.35 + 3 * least(0.8, extract(epoch from v_now - h.at)::float8)
        and game.can_stand(v.room, p_seen[1], p_seen[2])
    loop
      v_far := ((c.x - p_x) * p_dir[1] + (c.z - p_z) * p_dir[3]) / v_flat;
      continue when v_far <= 0;
      v_y := v_eye + p_dir[2] * v_far;
      continue when v_y < -0.1 or v_y > 1.98 or (p_x + p_dir[1] * v_far - c.x) ^ 2 + (p_z + p_dir[3] * v_far - c.z) ^ 2 > 0.46 ^ 2;
      v_met := true;
      -- To the person's middle rather than past them: they may be standing against a wall.
      v_hit := game.clear_line(v.room, o, array[c.x + (p_x + p_dir[1] * v_far - c.x) * 0.5, greatest(0.05, least(1.8, v_y)), c.z + (p_z + p_dir[3] * v_far - c.z) * 0.5]);
      exit when v_hit;
    end loop;
  end if;
  if not v_hit then return jsonb_build_object('ok', false, 'reason', case when v_met then 'blocked' else 'elsewhere' end); end if;

  v_out := t.health <= v.damage;
  update game.players set hits = hits + 1, elims = elims + v_out::int where id = v.id;
  if not v_out then update game.players set health = health - v.damage where id = t.id;
  elsif t.role = 'titan' then
    update game.players set health = 0 where id = t.id;
    update game.rooms set side = 'hunters', ends_at = v_now where code = r.code;
  else
    -- A fallen hunter comes back on the Titan's side.
    if t.role = 'hunter' then
      perform game.cast_role(t.id, 'minion', 0);
      perform game.arm(t.id);
    end if;
    update game.players set health = full_health, out_until = v_now + game.ms(r.mode, 'outMs'),
      safe_until = v_now + game.ms(r.mode, 'outMs') + game.ms(r.mode, 'safeMs') where id = t.id;
    -- Back at the spot farthest from everyone who is still standing.
    perform game.put(t.id, q.x, q.z, q.yaw) from (
      select s.x, s.z, s.yaw from game.spots s where s.room = v.room order by (
        select coalesce(min((s.x - w.x) ^ 2 + (s.z - w.z) ^ 2), 0) from game.walkers w join game.players p on p.id = w.player where p.room = v.room and p.id <> t.id) desc limit 1) q;
    if t.role = 'hunter' and not exists (select 1 from game.players where room = r.code and role = 'hunter') then
      update game.rooms set side = 'titan', ends_at = v_now where code = r.code;
    end if;
  end if;
  perform game.settle_round(r.code);
  v_state := game.state(r.code);
  perform game.publish(r.code, 'hit', jsonb_build_object('by', v.id, 'target', t.id, 'out', v_out, 'damage', v.damage, 'was', t.role, 'state', v_state));
  return jsonb_build_object('ok', true, 'hit', true, 'out', v_out, 'state', v_state);
end $$;

-- Picks a weapon, between rounds.
create function public.set_weapon(p_player uuid, p_secret uuid, p_weapon text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  if p_weapon is null or p_weapon not in ('pulse', 'plasma', 'rail') then perform game.fail('bad'); end if;
  perform 1 from game.rooms where code = v.room for update;
  if exists (select 1 from game.rooms where code = v.room and starts_at is not null and ends_at > clock_timestamp()) then perform game.fail('playing'); end if;
  update game.players set weapon = p_weapon, last_seen = now() where id = v.id;
  if v.weapon <> p_weapon then perform game.publish(v.room, 'state', game.state(v.room)); end if;
  return game.state(v.room);
end $$;

-- Three or more friends in a random house: a Titan Hunt, or everyone for themselves.
create function public.set_free(p_player uuid, p_secret uuid, p_free boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  perform 1 from game.rooms where code = v.room for update;
  if p_free is null or exists (select 1 from game.rooms where code = v.room and (house is null or (starts_at is not null and ends_at > clock_timestamp()))) then
    perform game.fail('playing');
  end if;
  update game.rooms set free = p_free where code = v.room;
  update game.players set ready = false, last_seen = case when id = v.id then now() else last_seen end where room = v.room;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

revoke execute on all functions in schema game from public, anon, authenticated;
revoke execute on function public.set_weapon(uuid, uuid, text), public.set_free(uuid, uuid, boolean) from public, authenticated;
grant execute on function public.set_weapon(uuid, uuid, text), public.set_free(uuid, uuid, boolean) to anon;
