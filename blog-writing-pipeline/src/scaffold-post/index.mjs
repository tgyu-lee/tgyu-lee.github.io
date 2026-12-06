#!/usr/bin/env node
/**
 * Scaffolds paired Korean + English MDX post files with validated frontmatter.
 * Usage:
 *   node src/scaffold-post/index.mjs --slug my-post --category AWS [--series "AWS 실전" --series-en "Practical AWS" --order 1]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const postsRoot = path.join(repoRoot, 'site/src/content/posts');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = 'true';
      } else {
        args[key] = next;
        i += 1;
      }
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const slug = args.slug?.trim();
const category = args.category?.trim();

if (!slug || !category) {
  console.error(
    'Usage: npm run scaffold -- --slug <kebab-slug> --category <Category> [--series <ko> --series-en <en> --order <num>]',
  );
  process.exit(1);
}

if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
  console.error(`Invalid slug "${slug}". Use lowercase kebab-case (e.g. aws-vpc-routing).`);
  process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);
const seriesKo = args.series?.trim();
const seriesEn = args['series-en']?.trim() || seriesKo;
const order = args.order ? Number(args.order) : undefined;

const buildFrontmatter = (lang) => {
  const lines = [
    '---',
    `title: "${lang === 'ko' ? '제목을 입력하세요' : 'Post Title'}"`,
    `summary: "${lang === 'ko' ? '한 줄 요약을 입력하세요.' : 'One-line summary.'}"`,
    `date: ${today}`,
    `category: "${category}"`,
    'tags: []',
  ];
  const series = lang === 'ko' ? seriesKo : seriesEn;
  if (series) {
    lines.push(`series: "${series}"`);
    if (Number.isInteger(order) && order > 0) {
      lines.push(`seriesOrder: ${order}`);
    }
  }
  lines.push('draft: true', '---', '', '');
  return lines.join('\n');
};

for (const lang of ['ko', 'en']) {
  const dir = path.join(postsRoot, lang);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${slug}.mdx`);
  if (fs.existsSync(filePath)) {
    console.error(`Already exists: ${path.relative(repoRoot, filePath)}`);
    process.exit(1);
  }
  fs.writeFileSync(filePath, buildFrontmatter(lang), 'utf8');
  console.log(`Created ${path.relative(repoRoot, filePath)}`);
}
