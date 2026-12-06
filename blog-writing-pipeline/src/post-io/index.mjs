import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');
export const SITE_DIR = path.join(REPO_ROOT, 'site');
export const POSTS_ROOT = path.join(SITE_DIR, 'src/content/posts');

const POST_EXT = /\.(md|mdx)$/i;

export function getPostFilePath(lang, slug) {
  const mdxPath = path.join(POSTS_ROOT, lang, `${slug}.mdx`);
  const mdPath = path.join(POSTS_ROOT, lang, `${slug}.md`);
  if (fs.existsSync(mdxPath)) return mdxPath;
  if (fs.existsSync(mdPath)) return mdPath;
  return mdxPath;
}

export function parseMdx(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return {
      frontmatter: {
        title: '',
        summary: '',
        date: new Date().toISOString().slice(0, 10),
        category: '',
        tags: [],
        series: '',
        seriesOrder: undefined,
        draft: true,
      },
      body: raw,
    };
  }

  const fmBlock = match[1];
  const body = match[2];
  const fm = {
    title: '',
    summary: '',
    date: new Date().toISOString().slice(0, 10),
    category: '',
    tags: [],
    series: '',
    seriesOrder: undefined,
    draft: false,
  };

  for (const line of fmBlock.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim();
    const val = trimmed.slice(colon + 1).trim();

    if (key === 'tags') {
      const inner = val.replace(/^\[/, '').replace(/\]$/, '').trim();
      fm.tags = inner
        ? inner
            .split(',')
            .map((t) => unquote(t.trim()))
            .filter(Boolean)
        : [];
    } else if (key === 'draft') {
      fm.draft = val === 'true';
    } else if (key === 'seriesOrder') {
      const n = Number(val);
      fm.seriesOrder = Number.isInteger(n) && n > 0 ? n : undefined;
    } else if (key in fm) {
      fm[key] = unquote(val);
    }
  }

  return { frontmatter: fm, body };
}

function unquote(str) {
  if ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    return str.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return str;
}

function yamlStr(str) {
  const safe = String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
  return `"${safe}"`;
}

export function serializeMdx(frontmatter, body) {
  const tags = Array.isArray(frontmatter.tags)
    ? frontmatter.tags.map((t) => t.trim()).filter(Boolean)
    : [];

  const lines = [
    '---',
    `title: ${yamlStr(frontmatter.title)}`,
    `summary: ${yamlStr(frontmatter.summary)}`,
    `date: ${frontmatter.date || new Date().toISOString().slice(0, 10)}`,
    `category: ${yamlStr(frontmatter.category)}`,
    `tags: [${tags.map(yamlStr).join(', ')}]`,
  ];

  if (frontmatter.series && frontmatter.series.trim()) {
    lines.push(`series: ${yamlStr(frontmatter.series.trim())}`);
    const order = Number(frontmatter.seriesOrder);
    if (Number.isInteger(order) && order > 0) {
      lines.push(`seriesOrder: ${order}`);
    }
  }

  lines.push(`draft: ${frontmatter.draft ? 'true' : 'false'}`, '---', '');
  const cleanBody = String(body ?? '').replace(/^\r?\n+/, '');
  return `${lines.join('\n')}${cleanBody.endsWith('\n') || cleanBody === '' ? cleanBody : `${cleanBody}\n`}`;
}

export function readPostPair(slug) {
  const result = { slug, ko: null, en: null };
  for (const lang of ['ko', 'en']) {
    const filePath = getPostFilePath(lang, slug);
    if (fs.existsSync(filePath)) {
      result[lang] = parseMdx(fs.readFileSync(filePath, 'utf8'));
    }
  }
  return result;
}

export function writePost(lang, slug, frontmatter, body) {
  const dir = path.join(POSTS_ROOT, lang);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = getPostFilePath(lang, slug);
  fs.writeFileSync(filePath, serializeMdx(frontmatter, body), 'utf8');
  return filePath;
}

export function listAllSlugs() {
  const slugSet = new Set();
  for (const lang of ['ko', 'en']) {
    const dir = path.join(POSTS_ROOT, lang);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && POST_EXT.test(entry.name)) {
        slugSet.add(entry.name.replace(POST_EXT, ''));
      }
    }
  }

  return [...slugSet]
    .map((slug) => {
      const pair = readPostPair(slug);
      const primary = pair.ko ?? pair.en;
      return {
        slug,
        titleKo: pair.ko?.frontmatter.title || '',
        titleEn: pair.en?.frontmatter.title || '',
        category: primary?.frontmatter.category || '',
        series: primary?.frontmatter.series || '',
        date: primary?.frontmatter.date || '',
        draft: Boolean(pair.ko?.frontmatter.draft || pair.en?.frontmatter.draft || !pair.ko || !pair.en),
        hasKo: Boolean(pair.ko),
        hasEn: Boolean(pair.en),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}
