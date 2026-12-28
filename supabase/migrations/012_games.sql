-- More games in the house of characters, and an evening of them: five short rounds, a table that adds up, and a podium.
-- "wish" is what was picked in the lobby, "game" what is being played or was played last. Rooms with the camera know neither.
alter table game.rooms add column wish text not null default 'hunt' check (wish in ('free', 'hunt', 'crown', 'one', 'arms', 'dark')),
  add column game text, add column crown uuid, add column crown_at timestamptz,
  add column plan text[], add column night int not null default 0;
alter table game.players add column held int not null default 0, add column stars int not null default 0, add column gain int not null default 0;
update game.rooms set wish = 'free' where free;

-- What comes next. A hunt needs three.
create function game.next_game(r game.rooms) returns text language sql stable set search_path = '' as $$
  select case when g <> 'hunt' or (select count(*) from game.players p where p.room = r.code) >= (game.rules() ->> 'huntFrom')::int then g
    when r.plan is not null then 'dark' else 'free' end
  from (select case when r.plan is null then r.wish when r.night >= cardinality(r.plan) then r.plan[1] else r.plan[r.night + 1] end as g) q
$$;

create or replace function game.next_mode(r game.rooms) returns text language sql stable set search_path = '' as $$
  select case when case when r.house is null then (select count(*) from game.players p where p.room = r.code) >= (game.rules() ->> 'huntFrom')::int
    else game.next_game(r) = 'hunt' end then 'hunt' else 'duel' end
$$;

-- It opens with the game everybody knows and closes with the hunt.
create function game.evening() returns text[] language sql volatile set search_path = '' as $$
  select array['free'] || (select array_agg(g order by random()) from unnest(array['crown', 'one', 'arms']) g) || array['hunt']
$$;

-- What decides a round: seconds with the crown, or rivals taken out.
create function game.score(r game.rooms, p game.players) returns int language sql volatile set search_path = '' as $$
  select case when r.game = 'crown' then (p.held + case when r.crown = p.id then greatest(0, extract(epoch from least(clock_timestamp(), r.ends_at) - r.crown_at) * 1000)::int else 0 end) / 1000 else p.elims end
$$;
create function game.keep_crown(r game.rooms) returns void language sql set search_path = '' as $$
  update game.players set held = held + greatest(0, extract(epoch from least(clock_timestamp(), r.ends_at) - r.crown_at) * 1000)::int where id = r.crown
$$;
-- Whoever wore it has left: it lies somewhere else.
create function game.drop_crown(p_room text, p_player uuid) returns void language sql set search_path = '' as $$
  update game.rooms r set crown = null, powers = r.powers || jsonb_build_array(game.power_place(r.code, r.powers) || jsonb_build_object('n', 12, 'kind', 'crown', 'at', game.elapsed(r.starts_at), 'until', null))
    where r.code = p_room and r.crown = p_player and r.ends_at > clock_timestamp()
$$;

-- In a race of weapons every rival taken out brings the next one.
create function game.weapon_now(r game.rooms, p game.players) returns text language sql stable set search_path = '' as $$
  select case when r.game = 'arms' and r.ends_at > clock_timestamp() then (array['pulse', 'plasma', 'rail'])[p.elims % 3 + 1] else p.weapon end
$$;
create or replace function game.arm(p_player uuid) returns void language sql set search_path = '' as $$
  update game.players p set
    damage = case when r.game = 'one' then p.full_health else (game.rules() #>> array['arms', w.now, 'damage'])::int end,
    cooldown_ms = case when r.game = 'one' then (game.rules() -> 'one' ->> 'cooldownMs')::int else (game.rules() #>> array['arms', w.now, 'cooldownMs'])::int
      * case when p.role = 'minion' then (game.rules() #>> '{arms,minionPace}')::int else 100 end / 100 end
  from game.rooms r, lateral (select case when r.game = 'arms' then (array['pulse', 'plasma', 'rail'])[q.elims % 3 + 1] else q.weapon end as now from game.players q where q.id = p_player) w
  where p.id = p_player and r.code = p.room and r.house is not null and p.role <> 'titan'
$$;

create or replace function game.lay_powers(p_room text) returns void language plpgsql set search_path = '' as $$
declare
  k jsonb := game.rules() -> 'powers';
  r game.rooms;
  v_all jsonb := '[]';
  v_long int;
  v_gold int;
begin
  select * into r from game.rooms where code = p_room;
  v_long := round(extract(epoch from r.ends_at - r.starts_at) * 1000);
  -- Two events, in either order.
  v_gold := case when random() < 0.5 then 3 else 6 end;
  for i in 1 .. (k ->> 'count')::int loop
    v_all := v_all || jsonb_build_array(game.power_place(p_room, v_all) || jsonb_build_object('n', i, 'kind', case when r.game = 'one' then 'fast' else game.power_kind(v_all) end, 'at', (k ->> 'firstMs')::int, 'until', null));
  end loop;
  if r.game = 'crown' then
    v_all := v_all || jsonb_build_array(game.power_place(p_room, v_all) || jsonb_build_object('n', 12, 'kind', 'crown', 'at', (k ->> 'crownMs')::int, 'until', null));
  elsif r.game <> 'one' then
    v_all := v_all || jsonb_build_array(game.power_place(p_room, v_all) || jsonb_build_object('n', 10, 'kind', 'gold', 'at', v_long * v_gold / 10, 'until', v_long * v_gold / 10 + (k ->> 'goldMs')::int));
  end if;
  v_all := v_all || jsonb_build_array(case when r.game = 'dark' then jsonb_build_object('n', 11, 'kind', 'dark', 'at', 0, 'until', v_long)
    else jsonb_build_object('n', 11, 'kind', 'dark', 'at', v_long * (9 - v_gold) / 10, 'until', v_long * (9 - v_gold) / 10 + (k ->> 'darkMs')::int) end);
  update game.rooms set powers = v_all where code = p_room;
end $$;

create or replace function game.take_power(r game.rooms, v game.players, p_n int) returns jsonb language plpgsql set search_path = '' as $$
declare
  k jsonb := game.rules() -> 'powers';
  w jsonb;
  v_kind text;
  v_rest jsonb;
  v_state jsonb;
begin
  select e into w from jsonb_array_elements(r.powers) e where (e ->> 'n')::int = p_n;
  v_kind := w ->> 'kind';
  -- Medicine is left for someone who needs it.
  if v_kind = 'health' and v.health >= v.full_health then return null; end if;
  if v_kind = 'crown' then update game.rooms set crown = v.id, crown_at = clock_timestamp() where code = r.code;
  elsif v_kind = 'health' then update game.players set health = least(full_health, health + (k ->> 'heal')::int) where id = v.id;
  else
    update game.players set boost = v_kind, boost_until = clock_timestamp() + (k ->> 'boostMs')::int * interval '1 millisecond',
      health = case when v_kind = 'gold' then full_health else health end where id = v.id;
  end if;
  select coalesce(jsonb_agg(e), '[]') into v_rest from jsonb_array_elements(r.powers) e where (e ->> 'n')::int <> p_n;
  if v_kind not in ('gold', 'crown') then
    v_rest := v_rest || jsonb_build_array(game.power_place(r.code, r.powers) || jsonb_build_object('n', p_n, 'kind', case when r.game = 'one' then 'fast' else game.power_kind(r.powers) end, 'at', game.elapsed(r.starts_at) + (k ->> 'againMs')::int, 'until', null));
  end if;
  update game.rooms set powers = v_rest where code = r.code;
  v_state := game.state(r.code);
  perform game.publish(r.code, 'state', v_state);
  return v_state;
end $$;

create or replace function game.settle_round(p_room text) returns boolean language plpgsql set search_path = '' as $$
declare
  r game.rooms;
  v_loser uuid;
begin
  update game.rooms set settled = true where code = p_room and not settled and ends_at <= clock_timestamp() returning * into r;
  if not found then return false; end if;
  if r.crown is not null then perform game.keep_crown(r); update game.rooms set crown = null where code = p_room; end if;
  if r.plan is not null then
    update game.players p set gain = q.gain, stars = p.stars + q.gain from (
      select a.id, case
        -- As many as were beaten, and one for having scored at all.
        when r.mode = 'duel' then (select count(*) from game.players b where b.room = p_room and game.score(r, b) < game.score(r, a)) + (game.score(r, a) > 0)::int
        when a.role = 'hunter' then case when r.side = 'hunters' then n.all_ - 1 else 0 end
        when a.role = 'titan' then case when r.side = 'hunters' then n.fallen else n.all_ end
        else 1 end as gain
      from game.players a, (select count(*) as all_, count(*) filter (where role = 'minion') as fallen from game.players where room = p_room) n where a.room = p_room) q
    where p.id = q.id;
  end if;
  if r.mode = 'duel' then
    -- An equal score has no loser.
    select p.id into v_loser from game.players p where p.room = p_room
      and exists (select 1 from game.players q where q.room = p_room and game.score(r, q) > game.score(r, p)) order by game.score(r, p), p.hits, random() limit 1;
  elsif r.side = 'hunters' then
    select id into v_loser from game.players where room = p_room and role = 'titan';
  else
    select id into v_loser from game.players where room = p_room and role <> 'titan' order by hits, random() limit 1;
  end if;
  update game.players set title = floor(random() * 12)::int where id = v_loser;
  -- The next round is played in another house. Phones prepare it while the results are on screen.
  update game.rooms set house = 1 + floor(random() * 9999)::int where code = p_room and house is not null;
  return true;
end $$;

create or replace function game.state(p_room text) returns jsonb language sql volatile set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code,
    'phase', case when r.starts_at is null then 'lobby' when clock_timestamp() >= r.ends_at then 'over' else 'live' end,
    'house', r.house,
    'game', case when r.house is not null then case when r.starts_at is null then game.next_game(r) else r.game end end,
    'next', case when r.house is not null then game.next_game(r) end,
    'crown', r.crown,
    'party', case when r.plan is not null then jsonb_build_object('round', r.night, 'of', cardinality(r.plan)) end,
    'mode', case when r.starts_at is null then game.next_mode(r) else r.mode end, 'free', r.free,
    'startsIn', game.left(r.starts_at),
    'endsIn', game.left(r.ends_at),
    'at', round(extract(epoch from clock_timestamp()) * 1000),
    'maxPlayers', r.max_players, 'round', r.round,
    'outMs', (game.rules() -> r.mode ->> 'outMs')::int,
    -- Duel: most eliminations wins, equal scores are a draw.
    'winner', case when r.mode = 'duel' and clock_timestamp() >= r.ends_at then (
      select p.id from game.players p where p.room = r.code
        and not exists (select 1 from game.players q where q.room = r.code and q.id <> p.id and game.score(r, q) >= game.score(r, p))) end,
    -- Hunt: time running out is a Titan win.
    'side', case when r.mode = 'hunt' and clock_timestamp() >= r.ends_at then coalesce(r.side, 'titan') end,
    'stations', to_jsonb(r.stations),
    'beacons', coalesce((select jsonb_agg(jsonb_build_object('station', b -> 'station', 'prize', b -> 'prize', 'by', b -> 'by',
        'opensIn', (b ->> 'at')::int - game.elapsed(r.starts_at), 'closesIn', (b ->> 'until')::int - game.elapsed(r.starts_at)) order by (b ->> 'at')::int)
      from jsonb_array_elements(r.beacons) b where r.starts_at is not null), '[]'::jsonb),
    'event', case when r.starts_at is not null and r.event is not null then jsonb_build_object('kind', r.event,
      'startsIn', r.event_at - game.elapsed(r.starts_at),
      'endsIn', r.event_at + game.event_ms(r.event) - game.elapsed(r.starts_at)) end,
    'powers', coalesce((select jsonb_agg(jsonb_build_object('n', w -> 'n', 'kind', w -> 'kind', 'x', w -> 'x', 'z', w -> 'z',
        'opensIn', (w ->> 'at')::int - game.elapsed(r.starts_at), 'closesIn', (w ->> 'until')::int - game.elapsed(r.starts_at)) order by (w ->> 'n')::int)
      from jsonb_array_elements(r.powers) w where r.starts_at is not null), '[]'::jsonb),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'slot', p.slot, 'name', p.name, 'tag', p.tag, 'title', p.title, 'weapon', game.weapon_now(r, p), 'score', game.score(r, p), 'stars', p.stars, 'gain', p.gain, 'look', p.look, 'ready', p.ready, 'hits', p.hits, 'elims', p.elims, 'shots', p.shots,
        'role', p.role, 'full', p.full_health, 'damage', p.damage + case when p.charged then game.role_rule(p.role, 'charge') else 0 end, 'charged', p.charged, 'clips', p.clips, 'grounded', p.grounded, 'cooldownMs', p.cooldown_ms, 'shirt', to_jsonb(p.shirt),
        'health', case when p.out_until > clock_timestamp() then 0 else p.health end,
        'outIn', coalesce(game.left(p.out_until), 0), 'safeIn', coalesce(game.left(p.safe_until), 0),
        'boost', case when p.boost_until > clock_timestamp() then p.boost end, 'boostIn', coalesce(game.left(p.boost_until), 0),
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
  v_game text;
  v_long interval;
begin
  select * into v_room from game.rooms where code = v.room for update;
  if v_room.starts_at is not null and clock_timestamp() < v_room.ends_at then return game.state(v.room); end if;
  select count(*) into v_count from game.players where room = v.room;
  v_mode := game.next_mode(v_room);
  v_game := case when v_room.house is not null then game.next_game(v_room) end;
  if p_ready and v_mode = 'hunt' and v_room.house is null and exists (select 1 from game.players where id = v.id and shirt is null) then perform game.fail('no_shirt'); end if;
  update game.players set ready = p_ready, last_seen = now() where id = v.id;
  if v_count >= 2 and (select bool_and(ready and (shirt is not null or v_mode = 'duel' or v_room.house is not null)) from game.players where room = v.room) then
    if v_mode = 'hunt' then
      -- Random, but nobody is the Titan twice in a row.
      select id into v_titan from game.players where room = v.room and id is distinct from v_room.last_titan order by random() limit 1;
    end if;
    if v_room.plan is not null then
      -- A new evening begins where the last one ended.
      if v_room.night >= cardinality(v_room.plan) then
        update game.rooms set plan = game.evening(), night = 0 where code = v.room;
        update game.players set stars = 0 where room = v.room;
      end if;
      update game.rooms set night = night + 1 where code = v.room;
    end if;
    v_long := case when v_room.plan is not null then (game.rules() -> 'party' ->> 'roundMs')::int * interval '1 millisecond' else game.ms(v_mode, 'roundMs') end;
    update game.rooms set game = v_game, crown = null, crown_at = null where code = v.room;
    update game.players set elims = 0, held = 0, gain = 0 where room = v.room;
    perform game.cast_role(id, case when v_mode = 'duel' then 'duelist' when id = v_titan then 'titan' else 'hunter' end, v_count)
      from game.players where room = v.room;
    perform game.arm(id) from game.players where room = v.room;
    update game.players set ready = false, hits = 0, elims = 0, shots = 0, last_shot_at = null, out_until = null, safe_until = null, boost_until = null,
      charged = false, grounded = false, last_station = null, title = null where room = v.room;
    update game.rooms set mode = v_mode, side = null, settled = false, round = round + 1, last_titan = coalesce(v_titan, last_titan),
      starts_at = clock_timestamp() + game.ms(v_mode, 'countdownMs'),
      ends_at = clock_timestamp() + game.ms(v_mode, 'countdownMs') + v_long where code = v.room;
    if v_room.house is null then perform game.plan(v.room);
    else
      update game.rooms set beacons = '[]', event = null, played = house where code = v.room;
      perform game.build_house(v.room, v_room.house);
      perform game.scatter(v.room);
      perform game.lay_powers(v.room);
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
  v_damage int;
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
    when g.player is null or sqrt((p_x - g.x) ^ 2 + (p_z - g.z) ^ 2) > game.reach(g.at, v) or not game.can_stand(v.room, p_x, p_z) then 'moved' end;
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
      select p_seen[1], p_seen[2] where sqrt((p_seen[1] - h.x) ^ 2 + (p_seen[2] - h.z) ^ 2) < 0.35 + (case when t.boost = 'fast' and t.boost_until > v_now - interval '1 second' then 4.3 else 3 end) * least(0.8, extract(epoch from v_now - h.at)::float8)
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

  v_damage := v.damage;
  if coalesce(v.boost in ('double', 'gold') and v.boost_until > v_now, false)
    or (r.ends_at - v_now < (game.rules() -> 'powers' ->> 'rushMs')::int * interval '1 millisecond' and (r.mode = 'duel' or v.role = 'hunter')) then v_damage := v_damage * 2; end if;
  if coalesce(t.boost in ('shield', 'gold') and t.boost_until > v_now, false) then v_damage := ceil(v_damage / 2.0); end if;
  v_out := t.health <= v_damage;
  update game.players set hits = hits + 1, elims = elims + v_out::int where id = v.id;
  -- Another weapon after every rival, in a race of weapons.
  if v_out and r.game = 'arms' then perform game.arm(v.id); end if;
  if v_out and r.crown = t.id then
    perform game.keep_crown(r);
    update game.rooms set crown = v.id, crown_at = v_now where code = r.code;
  end if;
  if not v_out then update game.players set health = health - v_damage where id = t.id;
  elsif t.role = 'titan' then
    update game.players set health = 0 where id = t.id;
    update game.rooms set side = 'hunters', ends_at = v_now where code = r.code;
  else
    -- A fallen hunter comes back on the Titan's side.
    if t.role = 'hunter' then
      perform game.cast_role(t.id, 'minion', 0);
      perform game.arm(t.id);
    end if;
    update game.players set health = full_health, boost_until = null, out_until = v_now + game.ms(r.mode, 'outMs'),
      safe_until = v_now + game.ms(r.mode, 'outMs') + game.ms(r.mode, 'safeMs') where id = t.id;
    -- Back at the spot farthest from everyone who is still standing.
    perform game.put(t.id, q.x, q.z, q.yaw) from (
      select s.x, s.z, s.yaw from game.spots s where s.room = v.room order by (
        select coalesce(min((s.x - w.x) ^ 2 + (s.z - w.z) ^ 2), 0) from game.walkers w join game.players p on p.id = w.player where p.room = v.room and p.id <> t.id) desc limit 1) q;
    if t.role = 'hunter' and not exists (select 1 from game.players where room = r.code and role = 'hunter') then
      update game.rooms set side = 'titan', ends_at = v_now where code = r.code;
    end if;
  end if;
  if v_out and r.game = 'arms' and v.elims + 1 >= (game.rules() -> 'race' ->> 'steps')::int then update game.rooms set ends_at = v_now where code = r.code; end if;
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
  perform game.drop_crown(v.room, v.id);
  if not exists (select 1 from game.players where room = v.room) then
    delete from game.rooms where code = v.room;
    return;
  end if;
  if (r.mode = 'hunt' or (r.house is not null and (select count(*) from game.players where room = v.room) >= 2)) and r.starts_at is not null and clock_timestamp() < r.ends_at then
    -- The hunt goes on without them, unless that decides it.
    perform game.tend(v.room);
  else
    perform game.to_lobby(v.room);
  end if;
  perform game.publish(v.room, 'state', game.state(v.room));
end $$;

create or replace function public.set_free(p_player uuid, p_secret uuid, p_free boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  perform 1 from game.rooms where code = v.room for update;
  if p_free is null or exists (select 1 from game.rooms where code = v.room and (house is null or (starts_at is not null and ends_at > clock_timestamp()))) then
    perform game.fail('playing');
  end if;
  update game.rooms set free = p_free, wish = case when p_free then 'free' else 'hunt' end, plan = null where code = v.room;
  update game.players set ready = false, last_seen = case when id = v.id then now() else last_seen end where room = v.room;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

-- The next game, in a room of its own choice; it ends an evening.
create function public.set_game(p_player uuid, p_secret uuid, p_game text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  if p_game is null or p_game not in ('free', 'hunt', 'crown', 'one', 'arms', 'dark', 'party') then perform game.fail('bad'); end if;
  perform 1 from game.rooms where code = v.room for update;
  if exists (select 1 from game.rooms where code = v.room and (house is null or (starts_at is not null and ends_at > clock_timestamp()))) then perform game.fail('playing'); end if;
  if p_game = 'party' then update game.rooms set plan = game.evening(), night = 0 where code = v.room;
  else update game.rooms set wish = p_game, free = p_game <> 'hunt', plan = null where code = v.room; end if;
  update game.players set ready = false, stars = 0, last_seen = case when id = v.id then now() else last_seen end where room = v.room;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

revoke execute on all functions in schema game from public, anon, authenticated;
revoke execute on function public.set_game(uuid, uuid, text) from public, authenticated;
grant execute on function public.set_game(uuid, uuid, text) to anon;
