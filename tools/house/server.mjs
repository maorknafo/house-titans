// Writes supabase/house.sql: what the server must know about the rooms to judge shots through walls.
// Run after the rooms change: node tools/house/server.mjs
import fs from 'node:fs';
const f = JSON.parse(fs.readFileSync('public/house/3/house.json'));
const [w, d] = f.rooms.living_a.size;
const [a, b] = f.way;
const [c, e] = f.side;
const R = 0.27;
const rooms = {};
for (const [name, { size, blocks }] of Object.entries(f.rooms)) {
  rooms[name] = { size, blocks };
  if (name.startsWith('hall')) continue;
  // Places to start from: reachable, out of sight of the doors, far from each other.
  const free = (x, z, r) => x > r && x < w - r && z < -r && z > r - d && !blocks.some(([p, q, s, t]) => x > p - r && x < q + r && z > s - r && z < t + r);
  const K = 0.1;
  const key = (i, j) => `${i},${j}`;
  const door = [(a + b) / 2, 0.35 - d];
  const seen = new Set();
  const queue = [[Math.round(door[0] / K), Math.round(door[1] / K)]];
  while (queue.length) {
    const [i, j] = queue.pop();
    if (seen.has(key(i, j)) || !free(i * K, j * K, R)) continue;
    seen.add(key(i, j));
    queue.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  const spots = [...seen].map((k) => k.split(',').map((n) => n * K)).filter(([x, z]) => free(x, z, R + 0.08));
  const doors = [door, [w, -(c + e) / 2]];
  // In a straight line behind an opening a rival could see you at once.
  const hidden = ([x, z]) => (x > a - 0.4 && x < b + 0.4 ? 0 : 1.2) + (-z > c - 0.4 && -z < e + 0.4 ? 0 : 1.2);
  const score = (s, others) => Math.min(...doors.map((o) => Math.hypot(s[0] - o[0], s[1] - o[1])), ...others.map((o) => Math.hypot(s[0] - o[0], s[1] - o[1]) * 1.3)) + hidden(s);
  const chosen = [];
  for (let n = 0; n < 2; n++) chosen.push(spots.reduce((m, s) => (score(s, chosen) > score(m, chosen) ? s : m)));
  rooms[name].spots = chosen.map((s) => s.map((v) => Math.round(v * 100) / 100));
  console.log(name, seen.size, JSON.stringify(rooms[name].spots));
}
const data = { way: f.way, side: f.side, wall: f.wall, times: Object.keys(f.times).length, rooms };
fs.writeFileSync('supabase/house.sql', `-- Made by tools/house/server.mjs from the prepared rooms. Do not edit by hand.
create or replace function game.house_rules() returns jsonb language sql immutable set search_path = '' as $$
  select '${JSON.stringify(data)}'::jsonb
$$;
revoke execute on function game.house_rules() from public, anon, authenticated;
`);
