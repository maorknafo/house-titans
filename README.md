# House Titans

Real-life PvP phone shooter played inside a house, with on-device person detection.

- `npm install`, `npm run dev`, `npm run build` (static output in `dist/`)
- Camera frames are processed only on the phone. The page may contact only its own site and the room server.
- Model: MediaPipe EfficientDet-Lite0 (float16), self-hosted in `public/models`.

## Rooms and match rules

- `supabase/migrations` holds the server: rooms, cooldown and scoring run in Postgres functions; phones get updates over private Realtime channels.
- The build needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` (the publishable key, which is meant to be public) in `.env`.
- Local test: load `tests/stub.sql` and the migrations into an empty Postgres, build with `VITE_SUPABASE_URL=http://localhost:4180`, run `DATABASE_URL=... node tests/server.mjs`, then `CAMS=<folder> node tests/duel.cjs`.
- `dev/preview.html` (with `npx vite`, `?bg=<image>`) steps through every weapon and effect without a match.

## Tests

- `node tests/shirt.mjs`: rival recognition by shirt colour across home lighting.
- `DATABASE_URL=... node tests/rules.mjs`: server rules on a throwaway local Postgres.
- `CAMS=... node tests/duel.cjs`: a full match between two browsers with a simulated camera.

Game balance lives in `supabase/rules.sql`.

## Highlight clips

Off until every player in the room agrees. Each phone keeps the last 13 seconds of its own view in memory (`src/clips.ts`),
cuts about 10 seconds around its best moment, and builds an MP4 on the phone (`src/movie.ts`). Nothing is uploaded, the
microphone is never opened, and unsaved clips are dropped at the next round. A phone that cannot keep up stops recording
and offers a results card instead. `VITE_SLOW_OK=1` lifts that limit for test builds only.

Video files are written with [Mediabunny](https://mediabunny.dev) and its AAC encoder (MPL-2.0, built on FFmpeg).

## Speed

- `public/sw.js` keeps the model, the runtime and the built files on the phone, so later visits open fast. The page itself always comes from the network first, so an update is never missed.
- The game steps down through four quality levels when frames are slow (`watchSpeed` in `src/main.ts`) and tries one level better on the next visit. The last level also detects less often. The rules never change with quality.
- `tests/opening.cjs` checks the second visit, opening without a network, small screens and a phone on its side.

## The house of characters

A random house to walk through with a thumb stick, without the camera. One number from 1 to 9999 says everything about a house (`src/house/layout.ts`): two rooms on each side of a corridor (a living room, a kitchen and two of eight other kinds), each in one of two versions, mirrored to fit its corner, and the hour of the day. Every phone that has the number builds the same house; `#h=4821` at the end of the address opens it.

- `src/house/world.ts` puts the rooms in their places and draws them. Only rooms that can be seen through the openings are drawn.
- `src/house/body.ts` knows walls and furniture; `src/house/walk.ts` handles touch, keys (WASD) and the frame loop.
- The light of every room is calculated once in Blender, apart for sky, sun and lamps. When a house opens, the phone mixes the three for the hour (`TIMES` in `rooms.py`). While playing it calculates no lights or shadows.
- The finished files are in `public/house/4`. Raise the number when they change, here and in `BASE` in `world.ts`.

To rebuild, in an empty work folder (Python 3.13):

1. `python -m venv v && v/bin/pip install bpy==5.3.1 pillow scipy`
2. `v/bin/python tools/house/fetch.py .` downloads the furniture and materials.
3. `PYTHONHASHSEED=0 v/bin/python tools/house/build.py . kids_a look noon 14` checks one room and renders previews into `rooms/kids_a`.
4. For every room: `PYTHONHASHSEED=0 v/bin/python tools/house/build.py . kids_a bake 1024 .6`, then `... kids_a pano 64`. A room takes three to five minutes on four cores.
5. `v/bin/python tools/house/write.py . public/house/4`

`tools/house/rooms.py` holds the rooms and `parts.py` what they are made of. A new kind of room also goes into `OTHERS` in `layout.ts`, into `game.design` on the server (`supabase/migrations/009_rooms.sql`) and into the count in `tests/house.cjs`. All rooms have the same size and openings, so any room fits next to any other. Scanned furniture, materials and the garden outside are from [Poly Haven](https://polyhaven.com) (CC0). Sofas, beds, kitchens, the billiard and ping-pong tables, arcade machines, doors, windows and posters are made here. `tests/house.cjs` checks loading, touch, collisions and 240 houses.

### Friends and fighting

"Play with friends" inside a house opens a room with the usual code and link (`rooms.house` holds the number; null is a camera game). Up to six. Two players duel. From three on it is a Titan Hunt, unless they choose everyone for themselves in the lobby (`rooms.free`).

- The server builds the walls of every house itself (`supabase/migrations/007_house.sql`) and decides every shot: line of sight, distance from the target, pace. `supabase/house.sql` is made by `node tools/house/server.mjs`; run it again whenever `public/house/4/house.json` changes, and load it before the migrations.
- Weapons differ here, unlike in the camera game: damage and pace are in `rules.sql` (`arms`) and `ARMS` in `src/weapons/rig.ts`, and `tests/walls.mjs` checks that they agree. `supabase/migrations/008_weapons.sql` gives them out when a round starts. The Titan has its own cannon.
- In a hunt no shirts are scanned. A fallen hunter returns on the Titan's side; when the Titan or the last hunter falls, the round ends, and every phone shows the last blow before the results.
- `src/house/link.ts`: every phone reports its place with an ordinary request (`house_move`), and phones on the same network also talk directly (WebRTC, without STUN or any other outside server). Movement never goes through Realtime, whose free quota is small.
- `src/house/people.ts` animates and draws a person, `armour.ts` dresses the Titan and its side, `arena.ts` draws friends and shots, `match.ts` runs the round and its screens.
- People and their movements are from [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) (MIT, licence in `public/house/people`). `v/bin/python tools/house/people.py <checkout> public/house/people` makes the files.
- `tests/walls.mjs` compares phones and server in 9,999 houses and checks the rules. `tests/titan.cjs` plays a hunt. `tests/fight.cjs` plays with two browsers; `ROUTE=server` with `LAG=300` on `tests/server.mjs` is like two distant homes.

### Computer players

"Vs computer" plays a round on this phone alone; in a room of friends every phone can bring computer players along.

- `src/house/referee.ts` is a small server on the phone: the same calls, rules and numbers as the database (it reads `supabase/rules.sql` and `supabase/house.sql`). `Room` in `src/net.ts` talks to either one. Rooms of a house that were opened before also work without a connection.
- `src/house/bots.ts` is the player: ways through the house, eyes, ears, aim. It walks and shoots through the ordinary calls, so the server judges it like anyone else. Its tag begins with `b0700000`; phones show it as a computer, keep no rivalry with it and do not try to connect to it. The phone that brought it moves it, and takes it along when leaving.
- `tests/bots.mjs` plays about 120 rounds without a screen: nobody stuck, each level stronger than the last, a hunt either side can win. `tests/referee.mjs` compares the referee with the database shot by shot. `tests/solo.cjs` plays in the browser.

### The daily house

`src/house/daily.ts` turns the date on the phone into a house, a weapon and a seed for the referee, so everyone opens in the same places against the same four computer players (medium, two minutes). Points: 100 for everyone taken out and half of all damage. The best of the day is kept on the phone. A shared link (`#d=date.points.name`) opens the same challenge with that mark to beat; it is not proof, only a dare. `tests/daily.cjs` plays it.

### Powers and events

Three powers lie about in the house (health, double damage, shield, speed); walking there is enough, and another one comes elsewhere later. Twice a round something happens, in either order: a golden crate that everyone sees through the walls, and a power cut. The last half minute counts double, in a hunt only for the hunters. The Titan picks up nothing. The server decides all of it (`supabase/migrations/010_powers.sql`, numbers under `powers` in `rules.sql`), the referee does the same on the phone, and `src/house/powers.ts` draws it. `tests/powers.cjs` shows each of them.

### Ranks and missions

Every finished round pays points, also a lost one; three small missions at a time pay more, and any of them can be swapped for free. Twelve ranks open colours for the weapon and its shots. Nothing here makes a player stronger, nothing is lost by staying away, and all of it is kept on the phone (`src/progress.ts`, screens in `src/ranks.ts`). The server only shows the rank and colours to the room (`supabase/migrations/011_look.sql`). Checks: `node tests/progress.mjs`, `tests/ranks.cjs`.

### Games and game night

A random house has six games: free for all, the crown, one hit, weapon race, in the dark and Titan Hunt. A game night plays five short ones in a row, with a table of stars and a podium. The server decides everything (`supabase/migrations/012_games.sql`), and the referee on the phone does the same. Checks: `node tests/games.mjs` compares the two, `tests/games.cjs` plays them on the screen, and `node tests/bots.mjs` lets computer players play each one.

### Who is under the crosshair

With the camera, `src/tracker.ts` follows people from one look to the next. Someone who showed the scanned shirt keeps the name through a blurred or dark look, the colour is learned again in other light, and a tap that shakes the phone may count for the look a moment earlier. Someone else, or a clear miss, never counts. Checks: `node tests/tracker.mjs`, `node tests/shirt.mjs`.

### What must never stop an evening

- Pictures leave the phone's own memory once they are on the graphics chip (`freed` in `world.ts`); reliefs and gloss are kept at half size. When a phone takes the graphics back all the same, the house opens again in the same round.
- What a phone can draw is learned in one house and kept for the next (`held` and `tired` in `walk.ts`).
- Between the rounds of an evening the next one begins by itself, and a phone that was not heard from for 25 seconds is not waited for (`supabase/migrations/013_flow.sql`). Checks: `tests/flow.cjs`.
