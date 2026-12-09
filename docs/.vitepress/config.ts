import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Redline',
  description: 'Review local Git changes and read source-validated findings, coverage and reports.',
  base: process.env.DOCS_BASE ?? '/',
  themeConfig: {
    nav: [
      { text: 'Get started', link: '/get-started/' },
      { text: 'Guides', link: '/guides/' },
      { text: 'Reference', link: '/reference/' },
    ],
    search: { provider: 'local' },
    outline: [2, 3],
    sidebar: {
      '/contributing/': [
        { text: 'Contributors', link: '/contributing/' },
        {
          text: 'Development and evidence',
          items: [
            { text: 'Quality checks', link: '/contributing/quality' },
            { text: 'Package and Docker acceptance', link: '/contributing/cli-docker-candidate' },
            { text: 'Architecture', link: '/contributing/architecture' },
            { text: 'Roadmap', link: '/contributing/roadmap' },
          ],
        },
        {
          text: 'Implemented modules',
          items: [
            { text: 'Git capture', link: '/contributing/capture' },
            { text: 'MCP and captured-source tools', link: '/contributing/mcp' },
            { text: 'Native OpenAI drivers', link: '/contributing/model-drivers' },
            { text: 'Model/tool conversations', link: '/contributing/conversations' },
            { text: 'Warmup diagnostics', link: '/contributing/warmup' },
          ],
        },
        {
          text: 'Design records',
          items: [
            { text: 'Runtime proposals', link: '/contributing/design/runtime-contracts' },
            { text: 'Local review contract', link: '/contributing/design/local-review-contract' },
            { text: 'Replay and publication', link: '/contributing/design/replay-publication-contract' },
          ],
        },
      ],
      '/': [
        {
          text: 'Get started',
          items: [
            { text: 'Install Redline', link: '/get-started/' },
            { text: 'Connect a model', link: '/get-started/configuration' },
            { text: 'Run your first review', link: '/get-started/first-review' },
            { text: 'Read the results', link: '/guides/results' },
          ],
        },
        {
          text: 'Guides',
          items: [
            { text: 'Choose a task', link: '/guides/' },
            { text: 'Select changes', link: '/guides/select-changes' },
            { text: 'Models and budgets', link: '/guides/models-and-budgets' },
            { text: 'Connect MCP tools', link: '/guides/mcp' },
            { text: 'Run with Docker', link: '/guides/docker' },
            { text: 'Troubleshooting', link: '/guides/troubleshooting' },
          ],
        },
        {
          text: 'Reference',
          items: [
            { text: 'Lookup topics', link: '/reference/' },
            { text: 'CLI', link: '/reference/cli' },
            { text: 'Configuration', link: '/reference/configuration' },
            { text: 'Artifacts', link: '/reference/artifacts' },
            { text: 'Security', link: '/reference/security' },
            { text: 'Support and limits', link: '/reference/support' },
          ],
        },
      ],
    },
    footer: {
      message:
        '<a href="https://github.com/dragoscirjan/redline">Source</a> · <a href="' +
        (process.env.DOCS_BASE ?? '/') +
        'contributing/">Contributors</a> · <a href="https://github.com/dragoscirjan/redline/blob/main/architecture/index.md">Engineering source</a>',
    },
  },
});
