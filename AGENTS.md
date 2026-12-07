# tgyu-lee-tech-blog Workspace Guide

## Purpose
Bilingual (KO / EN) technical blog & automated publishing pipeline deployed to `https://tgyu-lee.github.io/` via GitHub Pages.

## Directory Structure
```text
tgyu-lee-tech-blog/
├── AGENTS.md                        # Workspace architecture & rules (keep up to date)
├── .gitignore                       # Ignores temp/*, node_modules, dist, .astro
├── .github/workflows/deploy.yml     # Validates posts, builds site/, deploys to GitHub Pages
├── site/                            # Astro 5 static web application (Optic Glass UI)
│   ├── astro.config.mjs
│   └── src/
│       ├── content.config.ts        # Zod schema (category required; series & seriesOrder optional)
│       ├── content/posts/
│       │   ├── ko/                  # Korean posts (<slug>.mdx or .md)
│       │   └── en/                  # English posts (<slug>.mdx or .md, matching slug)
│       ├── features/                # 1 Function = 1 Folder
│       │   ├── i18n/                # Language dictionary, path helpers
│       │   ├── icons/               # Pixel-aligned 15px SVG icon set
│       │   ├── posts/               # Collection queries, category/series stats, read time
│       │   ├── optical-glass/       # Zoom-immune gliding pills & GPU row highlighter
│       │   ├── theme/               # FOUC-free Light / Charcoal Dark toggle
│       │   ├── header/              # Floating optical capsule (tgyu-lee -> About, Home / Blog)
│       │   ├── command-palette/     # ⌘K keyboard search & quick actions
│       │   ├── topic-treemap/       # Desktop-only scalable proportional treemap + downward tooltip
│       │   ├── series-strip/        # Optional collapsible series grid
│       │   ├── post-explorer/       # Home Latest 5 + Blog paginated/filterable explorer + custom Optic Glass sort popover
│       │   ├── home-page/           # Home page composition
│       │   ├── blog-page/           # Blog page composition
│       │   ├── about-page/          # About page composition
│       │   ├── post-toc/            # Auto-generated 2-depth TOC (desktop sticky rail + mobile collapsible)
│       │   ├── image-lightbox/      # Click-to-zoom article image viewer with captions & keyboard/swipe nav
│       │   └── post-reader/         # Pretendard prose, 한국어|English toggle, lazy Mermaid
│       ├── layouts/
│       │   └── BaseLayout.astro
│       ├── pages/                   # / (KO default), /blog, /about, /posts/[slug], /en/*
│       └── styles/
│           └── global.css
├── blog-writing-pipeline/           # Content automation & local studio (project unit)
│   ├── package.json
│   └── src/                         # 1 Function = 1 Folder
│       ├── post-io/                 # Frontmatter & MDX read/write utilities
│       ├── scaffold-post/           # Generate paired KO + EN post templates
│       ├── validate-post/           # Validate frontmatter, KO/EN parity, required category
│       ├── translate-post/          # KO <-> EN sync via Gemini API Free Tier (gemini-4-hydrogen, HIGH)
│       ├── publish-post/            # Publish gate (draft=false -> validate -> build -> push)
│       └── local-studio/            # Local-only web editor + Astro live preview (127.0.0.1:4322)
└── temp/                            # Scratch files, drafts, debug output (gitignored)
```

## Working Rules
1. **Temp isolation**: Put all scratch files, draft tests, and temporary outputs under `temp/` only.
2. **1 Function = 1 Folder**: Add new site features under `site/src/features/<name>/` and new pipeline tools under `blog-writing-pipeline/src/<name>/`.
3. **Bilingual parity**: Every published post must have matching slugs in `site/src/content/posts/ko/<slug>.mdx` and `site/src/content/posts/en/<slug>.mdx`.
4. **Frontmatter contract**: `category` is required (powers the Topic Treemap and Blog filters); `series` and `seriesOrder` are optional.
5. **Pre-push verification**: Run `npm --prefix blog-writing-pipeline run publish-check` before pushing to `main`.
