import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['**/*.test.ts'],
    exclude: ['archive/**', 'src.pre-v4/**', '.agents/**', '.claude/**', '.git/**', '.pi/**',
      '**/node_modules/**', '**/dist/**', '**/coverage/**', '**/*.fixture.*'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      enabled: true,
      all: true,
      include: ['src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.fixture.*'],
      reporter: ['text', 'html'],
      reportsDirectory: 'coverage',
    },
  },
});
