-- The one place for game balance. Re-run this file after changing a number.
-- Times are in milliseconds. "charge" is the extra damage of one charged hit, "lavaShare" the part of full health
-- lava takes, never below "lavaFloor". Titan health is chosen by the number of players in the room.
-- "powers" lie about in the house of characters. In the last "rushMs" of a round there every hit counts double, in a hunt only against the Titan.
-- "party" is an evening of short rounds, "race" the rivals to take out in a race of weapons, "one" the pace when every hit is the last.
-- "huntShare" is the percentage of the hunters' damage that counts in a Titan Hunt in the house of characters: rooms are close there. "titanDamage" is the cannon there.
-- "arms" counts only in the house of characters: there each weapon has its own damage and pace. "minionPace" is a percentage.
create or replace function game.rules() returns jsonb language sql immutable set search_path = '' as $$
  select '{
    "maxPlayers": 6,
    "huntFrom": 3,
    "goneMs": 25000,
    "shirtGap": 32,
    "stations": { "firstMs": 15000, "everyMs": 30000, "openMs": 22000 },
    "events": { "fromMs": 55000, "toMs": 115000, "blackoutMs": 25000, "lavaMs": 20000, "lavaShare": 0.2, "lavaFloor": 10 },
    "arms": {
      "pulse":  { "damage": 20, "cooldownMs": 500 },
      "plasma": { "damage": 34, "cooldownMs": 900 },
      "rail":   { "damage": 50, "cooldownMs": 1500 },
      "minionPace": 160
    },
    "powers": { "count": 3, "firstMs": 8000, "againMs": 18000, "heal": 50, "boostMs": 10000, "near": 0.8, "goldMs": 25000, "darkMs": 15000, "rushMs": 30000, "crownMs": 5000 },
    "party": { "roundMs": 120000 },
    "race": { "steps": 6 },
    "one": { "cooldownMs": 900, "outMs": 2500 },
    "huntShare": 60, "titanDamage": 34,
    "duel": {
      "roundMs": 180000, "countdownMs": 4000, "outMs": 5000, "safeMs": 2000,
      "duelist": { "health": 100, "damage": 20, "cooldownMs": 500, "heal": 40, "charge": 20 }
    },
    "hunt": {
      "roundMs": 180000, "countdownMs": 10000, "outMs": 5000, "safeMs": 2000,
      "titanHealth": { "3": 400, "4": 540, "5": 660, "6": 760 },
      "titan":  { "damage": 50, "cooldownMs": 1200, "heal": 60, "charge": 25 },
      "hunter": { "health": 100, "damage": 20, "cooldownMs": 500, "heal": 40, "charge": 40 },
      "minion": { "health": 60, "damage": 20, "cooldownMs": 800, "heal": 30, "charge": 20 }
    }
  }'::jsonb
$$;
revoke execute on function game.rules() from public, anon, authenticated;
