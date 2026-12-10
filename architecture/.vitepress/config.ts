import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Redline engineering',
  description: 'Source-backed architecture and execution of local Git reviews.',
  base: process.env.ENGINEERING_BASE ?? '/',
  vite: { server: { port: 5174 } },
  themeConfig: {
    nav: [
      { text: 'Start here', link: '/' },
      { text: 'Execution', link: '/walkthroughs/committed' },
      { text: 'Reference', link: '/reference/terms' },
    ],
    search: { provider: 'local' },
    outline: [2, 3],
    sidebar: [
      {
        text: 'Start here',
        items: [
          { text: 'Document catalog', link: '/' },
          { text: 'Local Git review', link: '/overview' },
        ],
      },
      {
        text: 'High-level designs',
        items: [
          { text: 'Application control', link: '/hld/application' },
          { text: 'Trust and evidence · pilot', link: '/hld/inputs' },
          { text: 'Tools and context', link: '/hld/context' },
          { text: 'Review execution', link: '/hld/review' },
          { text: 'Validated results', link: '/hld/results' },
        ],
      },
      {
        text: 'Low-level designs',
        items: [
          { text: 'Startup and configuration', link: '/lld/startup' },
          { text: 'Git capture', link: '/lld/capture' },
          { text: 'Eligibility and bundles', link: '/lld/bundle' },
          { text: 'Tool connections', link: '/lld/tools' },
          { text: 'Warmup and indexing', link: '/lld/warmup' },
          { text: 'Native conversations', link: '/lld/conversation' },
          { text: 'Per-file review', link: '/lld/file-review' },
          { text: 'Evidence validation', link: '/lld/validation' },
          { text: 'Persistence and presentation', link: '/lld/artifacts' },
          { text: 'Budgets and cancellation', link: '/lld/execution' },
        ],
      },
      {
        text: 'Walkthroughs',
        items: [
          { text: 'One committed review', link: '/walkthroughs/committed' },
          { text: 'Working-tree selection', link: '/walkthroughs/worktree' },
          { text: 'Failure paths', link: '/walkthroughs/failures' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Terms and contracts', link: '/reference/terms' },
          { text: 'Prompts and context', link: '/reference/prompts' },
          { text: 'Errors', link: '/reference/errors' },
          { text: 'Statuses and exits', link: '/reference/statuses' },
          { text: 'Artifact contracts', link: '/reference/artifacts' },
        ],
      },
    ],
    footer: {
      message:
        '<a href="https://github.com/dragoscirjan/redline/tree/main/docs">User documentation source</a> · <a href="https://github.com/dragoscirjan/redline/blob/main/ARCHITECTURE.md">Engineering policy</a>',
    },
  },
});
