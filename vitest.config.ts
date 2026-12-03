import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tools/**/*.test.ts'],
    // Several comic tests process full-size PNGs with Sharp in each worker.
    maxWorkers: 6,
  },
});
