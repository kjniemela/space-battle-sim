/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // 5173 is the turn-based game's port, so the two can run side by side.
  server: { port: 5183, strictPort: true },
  // Some tests fly whole matches.
  test: { testTimeout: 60_000 },
});
