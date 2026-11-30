import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Redline',
  description: 'Initiative 4.0 implementation, Git capture and remaining review-engine work.',
  base: process.env.DOCS_BASE ?? '/',
  themeConfig: {
    nav: [
      { text: 'Local command', link: '/' },
      { text: 'Git capture', link: '/capture' },
      { text: 'MCP tools', link: '/mcp' },
      { text: 'Architecture', link: '/architecture' },
      { text: 'Conversation contract', link: '/runtime-contracts' },
    ],
    sidebar: [
      { text: 'Local command', link: '/' },
      { text: 'Git capture', link: '/capture' },
      { text: 'MCP and captured-source tools', link: '/mcp' },
      { text: 'Architecture and limits', link: '/architecture' },
      { text: 'Conversation contract and Pi Durable', link: '/runtime-contracts' },
    ],
  },
});
