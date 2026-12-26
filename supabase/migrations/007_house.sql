-- The house of characters: people walk with a thumb stick, and the server judges every shot against the walls.
-- Load supabase/rules.sql and supabase/house.sql first.
alter table game.rooms
  -- Number of the random house. Null: the round is played in a real house, with the camera.
  add column house int check (house between 1 and 9999),
  -- The house of the round being played; "house" already names the next one when a round ends.
  add column played int;

-- The air of a house (rooms and doorways) and its furniture, while a round is played.
create unlogged table game.boxes (
  room text not null references game.rooms(code) on delete cascade,
  solid boolean not null,
  x0 float8 not null, x1 float8 not null, y0 float8 not null, y1 float8 not null, z0 float8 not null, z1 float8 not null
);
create index on game.boxes (room);
create unlogged table game.spots (
  room text not null references game.rooms(code) on delete cascade,
  place int not null, x float8 not null, z float8 not null, yaw float8 not null
);
create index on game.spots (room);

-- Where everyone is. The trail holds the last moments, because a shooter sees the others slightly late.
create unlogged table game.walkers (
  player uuid primary key references game.players(id) on delete cascade,
  x float8 not null default 0, z float8 not null default 0, yaw float8 not null default 0, pitch float8 not null default 0,
  at timestamptz not null default now(),
  -- Counts how often the server put this player somewhere else.
  jump int not null default 0,
  n int not null default 0,
  tx float8[] not null default '{}', tz float8[] not null default '{}', tt float8[] not null default '{}',
  -- Where the last shot ended, so the others can draw it.
  shot float8[]
);
-- Notes with which two phones set up a direct connection. Read once, then gone.
create unlogged table game.mail (
  id bigserial primary key,
  dest uuid not null references game.players(id) on delete cascade,
  sender uuid not null references game.players(id) on delete cascade,
  note jsonb not null
);
create index on game.mail (dest);
alter table game.boxes enable row level security;
alter table game.spots enable row level security;
alter table game.walkers enable row level security;
alter table game.mail enable row level security;

-- The same dice as src/house/layout.ts: whole numbers of 32 bits.
create function game.imul(a bigint, b bigint) returns bigint language sql immutable set search_path = '' as $$
  select ((a & 65535) * b + (((((a >> 16) & 65535) * (b & 65535)) & 65535) << 16)) & 4294967295
$$;
create function game.roll(inout a bigint, n int, out v int) language plpgsql immutable set search_path = '' as $$
declare t bigint;
begin
  a := (a + 1831565813) & 4294967295;
  t := game.imul(a # (a >> 15), a | 1);
  t := t # ((t + game.imul(t # (t >> 7), t | 61)) & 4294967295);
  v := ((t # (t >> 14)) % n)::int;
end $$;

-- Works out a house from its number, exactly as the phones do.
create function game.design(p_no int) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  k jsonb := game.house_rules();
  a bigint := game.imul(p_no, 2654435761);
  v int;
  t text;
  others text[] := array['bedroom', 'kids', 'study', 'bath'];
  kinds text[];
  hall text;
  w float8 := (k #>> '{rooms,living_a,size,0}')::float8;
  d float8 := (k #>> '{rooms,living_a,size,1}')::float8;
  wall float8 := (k ->> 'wall')::float8;
  long float8; wide float8; north float8; deep float8;
  turned boolean;
  v_rooms jsonb := '[]';
begin
  for i in reverse 4..2 loop
    select r.a, r.v into a, v from game.roll(a, i) r;
    t := others[i]; others[i] := others[v + 1]; others[v + 1] := t;
  end loop;
  kinds := array['living', 'kitchen', others[1], others[2]];
  for i in reverse 4..2 loop
    select r.a, r.v into a, v from game.roll(a, i) r;
    t := kinds[i]; kinds[i] := kinds[v + 1]; kinds[v + 1] := t;
  end loop;
  select r.a, r.v into a, v from game.roll(a, 2) r;
  hall := 'hall' || case when v > 0 then '_a' else '_b' end;
  long := (k #>> array['rooms', hall, 'size', '0'])::float8;
  wide := (k #>> array['rooms', hall, 'size', '1'])::float8;
  north := d * 2 + wide + wall * 2;
  deep := d + wall;
  select r.a, r.v into a, v from game.roll(a, 2) r;
  turned := v = 1;
  for i in 0..3 loop
    select r.a, r.v into a, v from game.roll(a, 2) r;
    v_rooms := v_rooms || jsonb_build_object('name', kinds[i + 1] || case when v > 0 then '_a' else '_b' end,
      'x', case when i % 2 = 1 then long else 0 end, 'z', case when i > 1 then -north else 0 end,
      'fx', case when i % 2 = 1 then -1 else 1 end, 'fz', case when i > 1 then -1 else 1 end,
      'area', jsonb_build_array(case when i % 2 = 1 then long - w else 0 end, case when i % 2 = 1 then long else w end,
        case when i > 1 then -north else -d end, case when i > 1 then d - north else 0 end));
  end loop;
  return jsonb_build_object('w', w, 'long', long, 'wide', wide, 'north', north, 'deep', deep, 'wall', wall, 'rooms', v_rooms || jsonb_build_object('name', hall,
    'x', case when turned then long else 0 end, 'z', -deep, 'fx', case when turned then -1 else 1 end, 'fz', 1,
    'area', jsonb_build_array(0, long, -deep - wide, -deep)));
end $$;

create function game.build_house(p_room text, p_no int) returns void language plpgsql set search_path = '' as $$
declare
  k jsonb := game.house_rules();
  h jsonb := game.design(p_no);
  way float8[] := array(select v::float8 from jsonb_array_elements_text(k -> 'way') v);
  side float8[] := array(select v::float8 from jsonb_array_elements_text(k -> 'side') v);
  w float8 := h ->> 'w'; long float8 := h ->> 'long'; wide float8 := h ->> 'wide'; north float8 := h ->> 'north';
  deep float8 := h ->> 'deep'; wall float8 := h ->> 'wall';
begin
  delete from game.boxes where room = p_room;
  delete from game.spots where room = p_room;
  insert into game.boxes select p_room, false, (r #>> '{area,0}')::float8, (r #>> '{area,1}')::float8, 0, 2.7, (r #>> '{area,2}')::float8, (r #>> '{area,3}')::float8
    from jsonb_array_elements(h -> 'rooms') r;
  insert into game.boxes select p_room, false, case when i % 2 = 1 then long - way[2] else way[1] end, case when i % 2 = 1 then long - way[1] else way[2] end, 0, way[3],
    case when i > 1 then -deep - wide - wall else -deep end, case when i > 1 then -deep - wide else -deep + wall end from generate_series(0, 3) i;
  insert into game.boxes values (p_room, false, w, long - w, 0, side[3], -side[2], -side[1]), (p_room, false, w, long - w, 0, side[3], side[1] - north, side[2] - north);
  insert into game.boxes
    select p_room, true, least(q.x0, q.x1), greatest(q.x0, q.x1), 0, q.h, least(q.z0, q.z1), greatest(q.z0, q.z1)
    from jsonb_array_elements(h -> 'rooms') r, jsonb_array_elements(k -> 'rooms' -> (r ->> 'name') -> 'blocks') b,
      lateral (select (r ->> 'x')::float8 + (r ->> 'fx')::int * (b ->> 0)::float8 as x0, (r ->> 'x')::float8 + (r ->> 'fx')::int * (b ->> 1)::float8 as x1,
        (r ->> 'z')::float8 + (r ->> 'fz')::int * (b ->> 2)::float8 as z0, (r ->> 'z')::float8 + (r ->> 'fz')::int * (b ->> 3)::float8 as z1, (b ->> 4)::float8 as h) q;
  -- Two places to start from in every room. Players begin facing the middle of the room.
  insert into game.spots select p_room, (r.n - 1)::int, s.x, s.z, atan2(s.x - (r.v ->> 'x')::float8 - (r.v ->> 'fx')::int * w / 2, s.z - (r.v ->> 'z')::float8 + (r.v ->> 'fz')::int * (deep - wall) / 2)
    from jsonb_array_elements(h -> 'rooms') with ordinality r(v, n), jsonb_array_elements(k -> 'rooms' -> (r.v ->> 'name') -> 'spots') p,
      lateral (select (r.v ->> 'x')::float8 + (r.v ->> 'fx')::int * (p ->> 0)::float8 as x, (r.v ->> 'z')::float8 + (r.v ->> 'fz')::int * (p ->> 1)::float8 as z) s;
end $$;

-- Puts a player on a spot. The phone follows when it sees the new jump number.
create function game.put(p_player uuid, p_x float8, p_z float8, p_yaw float8) returns void language sql set search_path = '' as $$
  insert into game.walkers as g (player, x, z, yaw, jump, at) values (p_player, p_x, p_z, p_yaw, 1, clock_timestamp())
  on conflict (player) do update set x = p_x, z = p_z, yaw = p_yaw, pitch = 0, jump = g.jump + 1, at = clock_timestamp(), tx = '{}', tz = '{}', tt = '{}', shot = null
$$;

-- Round start: everyone in a room of their own, as far as there are rooms.
create function game.scatter(p_room text) returns void language sql set search_path = '' as $$
  with place as (select place, (row_number() over (order by random()))::int - 1 as turn from (select distinct place from game.spots where room = p_room) q),
    s as (select x, z, yaw, row_number() over (order by nth, turn) as n from (
      select g.*, p.turn, row_number() over (partition by g.place order by random()) as nth from game.spots g join place p using (place) where g.room = p_room) q),
    p as (select id, row_number() over (order by random()) as n from game.players where room = p_room)
  select game.put(p.id, s.x, s.z, s.yaw) from p join s using (n)
$$;

-- The part of the way from a point, along a step, that lies inside a box. Null if it passes by.
create function game.within(b game.boxes, o float8[], s float8[], pad float8) returns numrange language plpgsql immutable set search_path = '' as $$
declare
  t0 float8 := 0; t1 float8 := 1; p float8; q float8;
  low float8[] := array[b.x0 - pad, b.y0 - pad, b.z0 - pad];
  high float8[] := array[b.x1 + pad, b.y1 + pad, b.z1 + pad];
begin
  for i in 1..3 loop
    if abs(s[i]) < 1e-9 then
      if o[i] < low[i] or o[i] > high[i] then return null; end if;
    else
      p := (low[i] - o[i]) / s[i]; q := (high[i] - o[i]) / s[i];
      t0 := greatest(t0, least(p, q)); t1 := least(t1, greatest(p, q));
      if t0 >= t1 then return null; end if;
    end if;
  end loop;
  return numrange(t0::numeric, t1::numeric, '[]');
end $$;

-- True if nothing stands between two points: every bit of the way is air, and no furniture is in it.
create function game.clear_line(p_room text, o float8[], e float8[]) returns boolean language sql stable set search_path = '' as $$
  with s as (select array[e[1] - o[1], e[2] - o[2], e[3] - o[3]] as v)
  select coalesce((select range_agg(game.within(b, o, s.v, 0.02)) @> numrange(0, 1, '[]') from game.boxes b, s where b.room = p_room and not b.solid), false)
    and not exists (select 1 from game.boxes b, s where b.room = p_room and b.solid and game.within(b, o, s.v, -0.03) is not null)
$$;

create function game.can_stand(p_room text, p_x float8, p_z float8) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from game.boxes where room = p_room and not solid and p_x between x0 and x1 and p_z between z0 and z1)
    and not exists (select 1 from game.boxes where room = p_room and solid and p_x between x0 and x1 and p_z between z0 and z1)
$$;

-- How far a player may have walked since the last report, in metres.
create function game.reach(p_at timestamptz) returns float8 language sql volatile set search_path = '' as $$
  select 0.9 + 3.4 * greatest(0, extract(epoch from clock_timestamp() - p_at))::float8
$$;

-- A phone says where its player is and hears where the others are. Called a few times a second.
create function public.house_move(p_player uuid, p_secret uuid, p_n int, p_jump int, p_x float8, p_z float8, p_yaw float8, p_pitch float8) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v game.players := game.auth(p_player, p_secret);
  r game.rooms;
  g game.walkers;
  v_live boolean;
  v_back boolean := false;
  v_mail jsonb;
begin
  if not coalesce(abs(p_x) < 100 and abs(p_z) < 100 and abs(p_yaw) < 1e6 and abs(p_pitch) < 2, false) then perform game.fail('bad'); end if;
  select * into r from game.rooms where code = v.room;
  if r.house is null then perform game.fail('house'); end if;
  if v.last_seen < now() - interval '3 seconds' then update game.players set last_seen = now() where id = v.id; end if;
  insert into game.walkers (player, x, z, yaw) values (v.id, p_x, p_z, p_yaw) on conflict do nothing;
  select * into g from game.walkers where player = v.id for update;
  v_live := coalesce(r.starts_at <= clock_timestamp() and r.ends_at > clock_timestamp(), false);
  if p_jump = g.jump and p_n > g.n and (r.starts_at is null or v_live or clock_timestamp() >= r.ends_at) and coalesce(v.out_until <= clock_timestamp(), true) then
    if v_live and (sqrt((p_x - g.x) ^ 2 + (p_z - g.z) ^ 2) > game.reach(g.at) or not game.can_stand(v.room, p_x, p_z)) then
      v_back := true;
      update game.walkers set jump = jump + 1, n = p_n where player = v.id returning * into g;
    else
      update game.walkers set x = p_x, z = p_z, yaw = p_yaw, pitch = p_pitch, n = p_n, at = clock_timestamp(),
        tx = (p_x || tx)[1:9], tz = (p_z || tz)[1:9], tt = (extract(epoch from clock_timestamp())::float8 || tt)[1:9]
        where player = v.id returning * into g;
    end if;
  end if;
  with d as (delete from game.mail where dest = v.id returning id, sender, note)
    select jsonb_agg(jsonb_build_object('from', sender, 'note', note) order by id) into v_mail from d;
  return jsonb_build_object('jump', g.jump, 'back', v_back, 'at', jsonb_build_array(round(g.x::numeric, 3), round(g.z::numeric, 3), round(g.yaw::numeric, 3)),
    'mail', v_mail,
    'others', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'at', jsonb_build_array(round(o.x::numeric, 3), round(o.z::numeric, 3), round(o.yaw::numeric, 3), round(o.pitch::numeric, 3)),
        'age', round(extract(epoch from clock_timestamp() - o.at) * 1000), 'jump', o.jump, 'shots', p.shots, 'shot', to_jsonb(o.shot))), '[]'::jsonb)
      from game.players p join game.walkers o on o.player = p.id where p.room = v.room and p.id <> v.id));
end $$;

-- A shot along a line. The phone says whom it saw; the walls, the trail and the clock decide.
create function public.house_shoot(p_player uuid, p_secret uuid, p_target uuid, p_x float8, p_z float8, p_dir float8[], p_end float8[], p_seen float8[] default null) returns jsonb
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
  else
    update game.players set health = full_health, out_until = v_now + game.ms(r.mode, 'outMs'),
      safe_until = v_now + game.ms(r.mode, 'outMs') + game.ms(r.mode, 'safeMs') where id = t.id;
    -- Back at the spot farthest from everyone who is still standing.
    perform game.put(t.id, q.x, q.z, q.yaw) from (
      select s.x, s.z, s.yaw from game.spots s where s.room = v.room order by (
        select coalesce(min((s.x - w.x) ^ 2 + (s.z - w.z) ^ 2), 0) from game.walkers w join game.players p on p.id = w.player where p.room = v.room and p.id <> t.id) desc limit 1) q;
  end if;
  v_state := game.state(r.code);
  perform game.publish(r.code, 'hit', jsonb_build_object('by', v.id, 'target', t.id, 'out', v_out, 'damage', v.damage, 'was', t.role, 'state', v_state));
  return jsonb_build_object('ok', true, 'hit', true, 'out', v_out, 'state', v_state);
end $$;

-- Another house, before a round begins.
create function public.set_house(p_player uuid, p_secret uuid, p_house int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  perform 1 from game.rooms where code = v.room for update;
  if exists (select 1 from game.rooms where code = v.room and (house is null or p_house is null or p_house not between 1 and 9999 or (starts_at is not null and ends_at > clock_timestamp()))) then
    perform game.fail('playing');
  end if;
  update game.rooms set house = p_house where code = v.room;
  update game.players set ready = false, last_seen = case when id = v.id then now() else last_seen end where room = v.room;
  perform game.publish(v.room, 'state', game.state(v.room));
  return game.state(v.room);
end $$;

-- Passes a note to one friend in the room, for a direct connection between two phones.
create function public.house_note(p_player uuid, p_secret uuid, p_to uuid, p_note jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  if p_note is null or length(p_note::text) > 12000 or not exists (select 1 from game.players where id = p_to and room = v.room and id <> v.id)
    or (select count(*) from game.mail where dest = p_to) >= 30 then perform game.fail('bad'); end if;
  insert into game.mail (dest, sender, note) values (p_to, v.id, p_note);
end $$;

create or replace function game.settle_round(p_room text) returns boolean language plpgsql set search_path = '' as $$
declare
  r game.rooms;
  v_loser uuid;
begin
  update game.rooms set settled = true where code = p_room and not settled and ends_at <= clock_timestamp() returning * into r;
  if not found then return false; end if;
  if r.mode = 'duel' then
    -- An equal score has no loser.
    select p.id into v_loser from game.players p where p.room = p_room
      and exists (select 1 from game.players q where q.room = p_room and q.elims > p.elims) order by p.elims, p.hits, random() limit 1;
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
    'mode', case when r.house is not null then 'duel' when r.starts_at is null then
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
        'role', p.role, 'full', p.full_health, 'damage', p.damage + case when p.charged then game.role_rule(p.role, 'charge') else 0 end, 'charged', p.charged, 'clips', p.clips, 'grounded', p.grounded, 'cooldownMs', p.cooldown_ms, 'shirt', to_jsonb(p.shirt),
        'health', case when p.out_until > clock_timestamp() then 0 else p.health end,
        'outIn', coalesce(game.left(p.out_until), 0), 'safeIn', coalesce(game.left(p.safe_until), 0),
        'online', p.last_seen > now() - interval '25 seconds') order by p.slot)
      from game.players p where p.room = r.code), '[]'::jsonb))
  from game.rooms r where r.code = p_room
$$;

drop function public.create_room(text, uuid);
create or replace function public.create_room(p_name text, p_tag uuid default null, p_house int default null) returns jsonb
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
    insert into game.rooms (code, house) values (v_code, case when p_house between 1 and 9999 then p_house end) on conflict do nothing;
    exit when found;
  end loop;
  return game.enter(v_code, p_name, p_tag);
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
  v_mode := case when v_room.house is null and v_count >= (game.rules() ->> 'huntFrom')::int then 'hunt' else 'duel' end;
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
  -- In a house of characters only house_shoot counts: it checks the walls.
  if r.house is not null then perform game.fail('house'); end if;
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
  if (r.mode = 'hunt' or (r.house is not null and (select count(*) from game.players where room = v.room) >= 2)) and r.starts_at is not null and clock_timestamp() < r.ends_at then
    -- The hunt goes on without them, unless that decides it.
    perform game.tend(v.room);
  else
    perform game.to_lobby(v.room);
  end if;
  perform game.publish(v.room, 'state', game.state(v.room));
end $$;

revoke execute on all functions in schema game from public, anon, authenticated;
revoke execute on function public.create_room(text, uuid, int), public.set_house(uuid, uuid, int), public.house_note(uuid, uuid, uuid, jsonb),
  public.house_move(uuid, uuid, int, int, float8, float8, float8, float8), public.house_shoot(uuid, uuid, uuid, float8, float8, float8[], float8[], float8[]) from public, authenticated;
grant execute on function public.create_room(text, uuid, int), public.set_house(uuid, uuid, int), public.house_note(uuid, uuid, uuid, jsonb),
  public.house_move(uuid, uuid, int, int, float8, float8, float8, float8), public.house_shoot(uuid, uuid, uuid, float8, float8, float8[], float8[], float8[]) to anon;
