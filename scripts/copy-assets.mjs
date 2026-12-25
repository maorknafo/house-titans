// Self-host the MediaPipe runtime so the game never depends on a third-party CDN.
import { cpSync, mkdirSync } from 'node:fs';
mkdirSync('public/wasm', { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'])
  cpSync(`node_modules/@mediapipe/tasks-vision/wasm/${f}`, `public/wasm/${f}`);
