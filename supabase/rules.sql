-- The one place for game balance. Re-run this file after changing a number.
-- Times are in milliseconds. Titan health is chosen by the number of players in the room.
create or replace function game.rules() returns jsonb language sql immutable set search_path = '' as $$
  select '{
    "maxPlayers": 6,
    "huntFrom": 3,
    "goneMs": 25000,
    "shirtGap": 32,
    "duel": {
      "roundMs": 180000, "countdownMs": 4000, "outMs": 5000, "safeMs": 2000,
      "duelist": { "health": 100, "damage": 20, "cooldownMs": 500 }
    },
    "hunt": {
      "roundMs": 180000, "countdownMs": 10000, "outMs": 5000, "safeMs": 2000,
      "titanHealth": { "3": 400, "4": 540, "5": 660, "6": 760 },
      "titan":  { "damage": 50, "cooldownMs": 1200 },
      "hunter": { "health": 100, "damage": 20, "cooldownMs": 500 },
      "minion": { "health": 60, "damage": 20, "cooldownMs": 800 }
    }
  }'::jsonb
$$;
revoke execute on function game.rules() from public, anon, authenticated;
