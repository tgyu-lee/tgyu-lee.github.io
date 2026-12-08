#!/usr/bin/env node
/**
 * Validates all Markdown/MDX posts under site/src/content/posts/{ko,en}:
 * - Required frontmatter fields: title, summary, date, category
 * - Optional seriesOrder must be a positive integer if present
 * - 1:1 KO/EN slug parity for all non-draft posts
 * Passes cleanly with 0 posts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const postsRoot = path.join(repoRoot, 'site/src/content/posts');

const POST_EXT = /\.(md|mdx)$/i;

function listPosts(lang) {
  const dir = path.join(postsRoot, lang);
  if (!fs.existsSync(dir)) return [];
  const results = [];

  const walk = (current, prefix = '') => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, prefix ? `${prefix}/${entry.name}` : entry.name);
      } else if (POST_EXT.test(entry.name)) {
        const slug = (prefix ? `${prefix}/${entry.name}` : entry.name).replace(POST_EXT, '');
        results.push({ slug, filePath: fullPath });
      }
    }
  };

  walk(dir);
  return results;
}

function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim();
    const rawVal = trimmed.slice(colon + 1).trim();
    data[key] = rawVal.replace(/^["']|["']$/g, '');
  }
  return data;
}

const errors = [];
const publishedByLang = { ko: new Set(), en: new Set() };
const publishedSeries = { ko: new Map(), en: new Map() }; // slug -> series name
let totalChecked = 0;

for (const lang of ['ko', 'en']) {
  const seenSlugs = new Set();
  for (const { slug, filePath } of listPosts(lang)) {
    totalChecked += 1;
    const rel = path.relative(repoRoot, filePath);
    if (seenSlugs.has(slug)) {
      errors.push(`${rel}: duplicate slug "${slug}" in ${lang}/ (check .md vs .mdx)`);
    }
    seenSlugs.add(slug);
    const content = fs.readFileSync(filePath, 'utf8');
    const fm = parseFrontmatter(content);

    if (!fm) {
      errors.push(`${rel}: missing YAML frontmatter block`);
      continue;
    }

    for (const req of ['title', 'summary', 'date', 'category']) {
      if (!fm[req]) errors.push(`${rel}: missing required field "${req}"`);
    }

    if (fm.date && Number.isNaN(Date.parse(fm.date))) {
      errors.push(`${rel}: invalid date "${fm.date}"`);
    }

    if (fm.seriesOrder !== undefined && fm.seriesOrder !== '') {
      const n = Number(fm.seriesOrder);
      if (!Number.isInteger(n) || n <= 0) {
        errors.push(`${rel}: seriesOrder must be a positive integer (got "${fm.seriesOrder}")`);
      }
    }

    if (fm.draft !== 'true') {
      publishedByLang[lang].add(slug);
      if (fm.series) publishedSeries[lang].set(slug, fm.series);
    }
  }
}

for (const slug of publishedByLang.ko) {
  if (!publishedByLang.en.has(slug)) {
    errors.push(`Bilingual parity mismatch: published ko/${slug} has no matching published en/${slug}`);
  }
}
for (const slug of publishedByLang.en) {
  if (!publishedByLang.ko.has(slug)) {
    errors.push(`Bilingual parity mismatch: published en/${slug} has no matching published ko/${slug}`);
  }
}

// One series name must map to exactly one name in the other language, or the site splits the series.
for (const [from, to] of [['ko', 'en'], ['en', 'ko']]) {
  const counterparts = new Map();
  for (const [slug, name] of publishedSeries[from]) {
    const other = publishedSeries[to].get(slug);
    if (!other) continue;
    if (!counterparts.has(name)) counterparts.set(name, new Map());
    counterparts.get(name).set(other, slug);
  }
  for (const [name, others] of counterparts) {
    if (others.size > 1) {
      const detail = [...others].map(([other, slug]) => `"${other}" (${slug})`).join(', ');
      errors.push(`Series name mismatch: ${from} "${name}" is paired with different ${to} names: ${detail}`);
    }
  }
}

if (errors.length > 0) {
  console.error('Post validation failed:');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(`Post validation passed (${totalChecked} files checked, ${publishedByLang.ko.size} published pairs).`);
