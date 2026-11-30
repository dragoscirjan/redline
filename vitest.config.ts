import tempelVitest from '@tempel/vitest';

export default tempelVitest({
  globals: false,
  reporters: ['default'],
  include: ['**/*.test.ts'],
  exclude: [
    'archive/**',
    'src.pre-v4/**',
    '.agents/**',
    '.claude/**',
    '.git/**',
    '.pi/**',
    '**/node_modules/**',
    '**/dist/**',
    '**/coverage/**',
    '**/*.fixture.*',
  ],
  environment: 'node',
  testTimeout: 30_000,
  hookTimeout: 30_000,
  coverage: {
    provider: 'v8',
    enabled: true,
    include: ['src/**/*.ts'],
    exclude: ['**/*.test.ts', '**/*.fixture.*'],
    // Vitest 4 otherwise hides fully covered files when it detects an agent environment.
    reporter: [['text', { skipFull: false }], 'html'],
    reportsDirectory: 'coverage',
  },
});
