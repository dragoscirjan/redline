import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Redline',
  description: 'Initiative 4.0 implementation, Git capture and remaining review-engine work.',
  base: process.env.DOCS_BASE ?? '/',
  themeConfig: {
    nav: [
      { text: 'Local command', link: '/' },
      { text: 'Install and Docker', link: '/cli-docker-candidate' },
      { text: 'Git capture', link: '/capture' },
      { text: 'MCP tools', link: '/mcp' },
      { text: 'OpenAI module', link: '/model-drivers' },
      { text: 'Conversations', link: '/conversations' },
      { text: 'Warmup diagnostics', link: '/warmup' },
      { text: 'Contributor quality', link: '/quality' },
      { text: 'Architecture', link: '/architecture' },
      { text: 'Conversation contract', link: '/runtime-contracts' },
      { text: 'Local review contract', link: '/local-review-contract' },
    ],
    sidebar: [
      { text: 'Local command', link: '/' },
      { text: 'Install and Docker candidate', link: '/cli-docker-candidate' },
      { text: 'Git capture', link: '/capture' },
      { text: 'MCP and captured-source tools', link: '/mcp' },
      { text: 'Native OpenAI driver module', link: '/model-drivers' },
      { text: 'Bounded model/tool conversations', link: '/conversations' },
      { text: 'Model-driven warmup diagnostics', link: '/warmup' },
      { text: 'Contributor quality checks', link: '/quality' },
      { text: 'Architecture and limits', link: '/architecture' },
      { text: 'Conversation contract and Pi Durable', link: '/runtime-contracts' },
      { text: 'Local review contract for #262', link: '/local-review-contract' },
      { text: 'Replay and GitHub publication contract', link: '/replay-publication-contract' },
    ],
  },
});
