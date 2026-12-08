import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');
export const SITE_DIR = path.join(REPO_ROOT, 'site');
export const POSTS_ROOT = path.join(SITE_DIR, 'src/content/posts');
export const LANGS = ['ko', 'en'];
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const POST_EXT = /\.(md|mdx)$/i;

export function isValidSlug(slug) {
  return typeof slug === 'string' && slug.length <= 120 && SLUG_RE.test(slug);
}

export function hashText(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function readTextIfExists(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export function getPostFilePath(lang, slug) {
  const mdxPath = path.join(POSTS_ROOT, lang, `${slug}.mdx`);
  const mdPath = path.join(POSTS_ROOT, lang, `${slug}.md`);
  if (fs.existsSync(mdxPath)) return mdxPath;
  if (fs.existsSync(mdPath)) return mdPath;
  return mdxPath;
}

/** Every file that belongs to the slug (both languages, .md and .mdx). */
export function getPostFiles(slug) {
  return LANGS.flatMap((lang) =>
    ['mdx', 'md'].map((ext) => path.join(POSTS_ROOT, lang, `${slug}.${ext}`)),
  ).filter((filePath) => fs.existsSync(filePath));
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

/** Reads one language. `hash` is the raw file hash, used to detect outside edits. */
export function readPost(lang, slug) {
  const raw = readTextIfExists(getPostFilePath(lang, slug));
  if (raw === null) return null;
  return { ...parseMdx(raw), hash: hashText(raw) };
}

export function readPostPair(slug) {
  return { slug, ko: readPost('ko', slug), en: readPost('en', slug) };
}

export function writePost(lang, slug, frontmatter, body) {
  const filePath = getPostFilePath(lang, slug);
  const text = serializeMdx(frontmatter, body);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text, 'utf8');
  return { filePath, hash: hashText(text) };
}

/** Permanently deletes every file of the slug (both languages, .md and .mdx). */
export function deletePost(slug) {
  const files = getPostFiles(slug);
  for (const filePath of files) fs.rmSync(filePath);
  return files.map((filePath) => path.relative(POSTS_ROOT, filePath));
}

export function listPosts() {
  const slugs = new Set();
  for (const lang of LANGS) {
    const dir = path.join(POSTS_ROOT, lang);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && POST_EXT.test(entry.name)) slugs.add(entry.name.replace(POST_EXT, ''));
    }
  }

  return [...slugs]
    .map((slug) => {
      const pair = readPostPair(slug);
      const primary = (pair.ko ?? pair.en).frontmatter;
      const updatedAt = Math.max(
        ...LANGS.map((lang) => (pair[lang] ? fs.statSync(getPostFilePath(lang, slug)).mtimeMs : 0)),
      );
      return {
        slug,
        titleKo: pair.ko?.frontmatter.title || '',
        titleEn: pair.en?.frontmatter.title || '',
        summaryKo: pair.ko?.frontmatter.summary || '',
        summaryEn: pair.en?.frontmatter.summary || '',
        category: primary.category || '',
        seriesKo: pair.ko?.frontmatter.series || '',
        seriesEn: pair.en?.frontmatter.series || '',
        seriesOrder: primary.seriesOrder ?? null,
        tags: [...new Set([...(pair.ko?.frontmatter.tags ?? []), ...(pair.en?.frontmatter.tags ?? [])])],
        date: primary.date || '',
        draft: Boolean(pair.ko?.frontmatter.draft || pair.en?.frontmatter.draft || !pair.ko || !pair.en),
        hasKo: Boolean(pair.ko),
        hasEn: Boolean(pair.en),
        updatedAt,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}

/**
 * The established name of `series` in `toLang`, taken from another post that already
 * pairs them, so one series never splits into two names on the site. '' when unknown.
 */
export function knownSeriesName(series, fromLang, toLang, excludeSlug = null) {
  if (!series) return '';
  const from = fromLang === 'ko' ? 'seriesKo' : 'seriesEn';
  const to = toLang === 'ko' ? 'seriesKo' : 'seriesEn';
  return listPosts().find((p) => p.slug !== excludeSlug && p[from] === series && p[to])?.[to] ?? '';
}
