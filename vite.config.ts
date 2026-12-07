import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  base: '/minigrid/',
  plugins: [vue()],
  server: { proxy: { '/minigrid/api': 'http://localhost:8080' } },
  test: {
    include: ['sim/**/*.test.ts', 'assistant/**/*.test.ts', 'server/**/*.test.ts', 'render/**/*.test.ts', 'ui/**/*.test.ts'],
  },
});
