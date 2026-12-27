-- Rank and colours, chosen and kept on each phone. The server only shows them to the room: they change nothing in the game.
-- One number: rank * 100 + colour of the shots * 10 + colour of the weapon.
alter table game.players add column look int check (look between 100 and 1299);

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
    'powers', coalesce((select jsonb_agg(jsonb_build_object('n', w -> 'n', 'kind', w -> 'kind', 'x', w -> 'x', 'z', w -> 'z',
        'opensIn', (w ->> 'at')::int - game.elapsed(r.starts_at), 'closesIn', (w ->> 'until')::int - game.elapsed(r.starts_at)) order by (w ->> 'n')::int)
      from jsonb_array_elements(r.powers) w where r.starts_at is not null), '[]'::jsonb),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'slot', p.slot, 'name', p.name, 'tag', p.tag, 'title', p.title, 'weapon', p.weapon, 'look', p.look, 'ready', p.ready, 'hits', p.hits, 'elims', p.elims, 'shots', p.shots,
        'role', p.role, 'full', p.full_health, 'damage', p.damage + case when p.charged then game.role_rule(p.role, 'charge') else 0 end, 'charged', p.charged, 'clips', p.clips, 'grounded', p.grounded, 'cooldownMs', p.cooldown_ms, 'shirt', to_jsonb(p.shirt),
        'health', case when p.out_until > clock_timestamp() then 0 else p.health end,
        'outIn', coalesce(game.left(p.out_until), 0), 'safeIn', coalesce(game.left(p.safe_until), 0),
        'boost', case when p.boost_until > clock_timestamp() then p.boost end, 'boostIn', coalesce(game.left(p.boost_until), 0),
        'online', p.last_seen > now() - interval '25 seconds') order by p.slot)
      from game.players p where p.room = r.code), '[]'::jsonb))
  from game.rooms r where r.code = p_room
$$;

create function public.set_look(p_player uuid, p_secret uuid, p_look int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v game.players := game.auth(p_player, p_secret);
begin
  if p_look is null or p_look not between 100 and 1299 then perform game.fail('bad'); end if;
  perform 1 from game.rooms where code = v.room for update;
  update game.players set look = p_look, last_seen = now() where id = v.id;
  if v.look is distinct from p_look then perform game.publish(v.room, 'state', game.state(v.room)); end if;
  return game.state(v.room);
end $$;

revoke execute on all functions in schema game from public, anon, authenticated;
revoke execute on function public.set_look(uuid, uuid, int) from public, authenticated;
grant execute on function public.set_look(uuid, uuid, int) to anon;
