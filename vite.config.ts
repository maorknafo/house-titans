import { defineConfig } from 'vite';
// Relative base: the same build works at a domain root or under a sub-path.
export default defineConfig({ base: './', build: { target: ['es2021', 'safari15'] } });
