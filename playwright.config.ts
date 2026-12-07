import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  timeout: 120_000,
  use: { channel: 'chrome', baseURL: 'http://localhost:4173/minigrid/', viewport: { width: 1280, height: 800 } },
  webServer: {
    command: 'npx vite build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/minigrid/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
