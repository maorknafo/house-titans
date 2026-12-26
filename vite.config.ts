import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';

const { version } = JSON.parse(readFileSync('node_modules/@mediapipe/tasks-vision/package.json', 'utf8'));

export default defineConfig(({ mode }) => {
  const api = loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL ?? '';
  return {
    // Relative base: the same build works at a domain root or under a sub-path.
    base: './',
    define: { __VISION__: JSON.stringify(version) },
    build: {
      rollupOptions: { input: ['index.html', 'stations.html'] },
      target: ['es2021', 'safari15'], chunkSizeWarningLimit: 900 },
    // Classic worker: MediaPipe loads its runtime with importScripts.
    worker: { format: 'iife' },
    plugins: [{ name: 'csp-api', transformIndexHtml: (html) => html.replace('__API__', `${api} ${api.replace(/^http/, 'ws')}`) }],
  };
});
