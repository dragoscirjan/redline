import { createEslintConfig } from '@tempel/eslint';

export default [
  ...createEslintConfig({
    ignores: [
      '**/node_modules/**',
      '.git/**',
      '.agents/**',
      '.claude/**',
      '.pi/**',
      'archive/**',
      'src.pre-v4/**',
      '**/dist/**',
      '**/coverage/**',
      'docs/.vitepress/cache/**',
      'docs/public/**',
      'docs/diagrams/**',
      'arch/.vitepress/cache/**',
      'arch/public/**',
      'arch/diagrams/**',
      'mise.lock',
      'pnpm-lock.yaml',
      'skills-lock.json',
    ],
  }),
  {
    files: ['**/*.{ts,mts,cts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
];
