// Self-host the MediaPipe runtime so the game never depends on a third-party CDN.
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('node_modules/@mediapipe/tasks-vision/package.json', 'utf8'));
rmSync('public/wasm', { recursive: true, force: true });
// The version is part of the address, so phones may keep the files for good.
mkdirSync(`public/wasm/${version}`, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'])
  cpSync(`node_modules/@mediapipe/tasks-vision/wasm/${f}`, `public/wasm/${version}/${f}`);
// AAC sound for clips on phones whose browser cannot encode it. A file of its own, because the CSP forbids blob workers.
cpSync('node_modules/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js', 'public/wasm/aac.worker.js');
