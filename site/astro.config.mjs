import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import expressiveCode from 'astro-expressive-code';
import tailwindcss from '@tailwindcss/vite';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { articleImages, rehypeArticleImages } from './src/features/article-images';
import { rehypeArticleDiagrams } from './src/features/article-diagrams';
import { remarkHasMath } from './src/features/post-reader/remark-has-math';

export default defineConfig({
  site: 'https://tgyu-lee.github.io',
  base: '/',
  i18n: {
    defaultLocale: 'ko',
    locales: ['ko', 'en'],
    routing: {
      prefixDefaultLocale: false,
    },
  },
  integrations: [
    expressiveCode({
      themes: ['github-light', 'github-dark-dimmed'],
      themeCssSelector: (theme) =>
        theme.name === 'github-dark-dimmed'
          ? '[data-theme="dark"]'
          : '[data-theme="light"]',
      styleOverrides: {
        borderRadius: '0.75rem',
        codeFontFamily:
          '"JetBrains Mono", "SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      },
    }),
    mdx(),
    sitemap(),
    articleImages(),
  ],
  markdown: {
    remarkPlugins: [remarkMath, remarkHasMath],
    rehypePlugins: [rehypeKatex, rehypeArticleImages, rehypeArticleDiagrams],
  },
  vite: {
    plugins: [tailwindcss()],
  },
});
