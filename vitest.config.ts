import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    coverage: {
      include: ['src/shared/**/*.ts', 'src/server/core/**/*.ts'],
      exclude: ['**/*.test.ts'],
    },
  },
});
