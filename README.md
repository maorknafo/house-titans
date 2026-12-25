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
