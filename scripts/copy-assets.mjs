// Self-host the MediaPipe runtime so the game never depends on a third-party CDN.
import { cpSync, mkdirSync } from 'node:fs';
mkdirSync('public/wasm', { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'])
  cpSync(`node_modules/@mediapipe/tasks-vision/wasm/${f}`, `public/wasm/${f}`);
// AAC sound for clips on phones whose browser cannot encode it. A file of its own, because the CSP forbids blob workers.
cpSync('node_modules/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js', 'public/wasm/aac.worker.js');
