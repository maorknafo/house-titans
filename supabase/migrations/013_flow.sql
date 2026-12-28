-- An evening does not wait for a phone that was put away, being out is short when every hit takes a rival out,
-- and a hunt in the house of characters lasts longer. Needs the new numbers of rules.sql.
create or replace function game.arm(p_player uuid) returns void language sql set search_path = '' as $$
  update game.players p set
    damage = case when p.role = 'titan' then (game.rules() ->> 'titanDamage')::int when r.game = 'one' then p.full_health
      else (game.rules() #>> array['arms', w.now, 'damage'])::int * case when p.role = 'duelist' then 100 else (game.rules() ->> 'huntShare')::int end / 100 end,
    cooldown_ms = case when p.role = 'titan' then p.cooldown_ms when r.game = 'one' then (game.rules() -> 'one' ->> 'cooldownMs')::int else (game.rules() #>> array['arms', w.now, 'cooldownMs'])::int
      * case when p.role = 'minion' then (game.rules() #>> '{arms,minionPace}')::int else 100 end / 100 end
  from game.rooms r, lateral (select case when r.game = 'arms' then (array['pulse', 'plasma', 'rail'])[q.elims % 3 + 1] else q.weapon end as now from game.players q where q.id = p_player) w
  where p.id = p_player and r.code = p.room and r.house is not null
$$;

create function game.out_time(r game.rooms) returns interval language sql stable set search_path = '' as $$
  select case when r.game = 'one' then (game.rules() -> 'one' ->> 'outMs')::int * interval '1 millisecond' else game.ms(r.mode, 'outMs') end
$$;
-- A phone that was not heard from lately. Only in the house: with the camera everybody has to be there.
create function game.away(r game.rooms, p game.players) returns boolean language sql stable set search_path = '' as $$
  select r.house is not null and p.last_seen < now() - interval '25 seconds'
$$;

-- Small changes inside two long functions; each must match exactly as often as told.
do $do$
declare
  c record;
  v_code text;
begin
  for c in select * from (values
    (1, 'public.house_shoot(uuid,uuid,uuid,double precision,double precision,double precision[],double precision[],double precision[])', $a$game.ms(r.mode, 'outMs')$a$, 'game.out_time(r)', 2),
    (2, 'public.set_ready(uuid,uuid,boolean)', $a$if v_count >= 2 and (select bool_and(ready and (shirt is not null or v_mode = 'duel' or v_room.house is not null)) from game.players where room = v.room) then$a$,
      $a$if v_count >= 2 and (select bool_and(game.away(v_room, p) or (ready and (shirt is not null or v_mode = 'duel' or v_room.house is not null))) and count(*) filter (where not game.away(v_room, p)) >= 2 from game.players p where p.room = v.room) then$a$, 1),
    (3, 'public.set_ready(uuid,uuid,boolean)', $a$select id into v_titan from game.players where room = v.room and id is distinct from v_room.last_titan order by random() limit 1;$a$,
      $a$select id into v_titan from game.players p where room = v.room and id is distinct from v_room.last_titan order by game.away(v_room, p), random() limit 1;$a$, 1)
  ) q(n, fn, was, new, times) order by n loop
    v_code := pg_get_functiondef(c.fn::regprocedure);
    if (length(v_code) - length(replace(v_code, c.was, ''))) / length(c.was) <> c.times then raise exception 'change % does not fit', c.n; end if;
    execute replace(v_code, c.was, c.new);
  end loop;
end $do$;

revoke execute on all functions in schema game from public, anon, authenticated;
