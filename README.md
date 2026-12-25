# House Titans

Real-life PvP phone shooter played inside a house. Step 1: camera, crosshair and on-device person detection.

- `npm install`, `npm run dev`, `npm run build` (static output in `dist/`)
- Camera frames are processed only on the phone. The page's CSP blocks requests to any other origin.
- Model: MediaPipe EfficientDet-Lite0 (float16), self-hosted in `public/models`.
