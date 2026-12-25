-- The one place for game balance. Re-run this file after changing a number.
create or replace function game.rules() returns jsonb language sql immutable set search_path = '' as $$
  select '{
    "health": 100,
    "damage": 20,
    "cooldownMs": 500,
    "outMs": 5000,
    "safeMs": 2000,
    "roundMs": 180000,
    "countdownMs": 4000
  }'::jsonb
$$;
revoke execute on function game.rules() from public, anon, authenticated;
