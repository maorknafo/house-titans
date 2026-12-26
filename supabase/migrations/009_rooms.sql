-- Four more kinds of rooms: dining room, workshop, games room and garden room. Load the new supabase/house.sql together with this.
create or replace function game.design(p_no int) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  k jsonb := game.house_rules();
  a bigint := game.imul(p_no, 2654435761);
  v int;
  t text;
  others text[] := array['bedroom', 'kids', 'study', 'bath', 'dining', 'workshop', 'games', 'garden'];
  kinds text[];
  hall text;
  w float8 := (k #>> '{rooms,living_a,size,0}')::float8;
  d float8 := (k #>> '{rooms,living_a,size,1}')::float8;
  wall float8 := (k ->> 'wall')::float8;
  long float8; wide float8; north float8; deep float8;
  turned boolean;
  v_rooms jsonb := '[]';
begin
  for i in reverse array_length(others, 1)..2 loop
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
revoke execute on function game.design(int) from public, anon, authenticated;
