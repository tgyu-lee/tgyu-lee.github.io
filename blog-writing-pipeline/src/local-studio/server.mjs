#!/usr/bin/env node
/**
 * Local-only Blog Studio server.
 * Runs strictly on 127.0.0.1:4322 alongside `astro dev` on localhost:4321.
 * Production GitHub Pages build never includes any studio code.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBlogConfig } from '../config/index.mjs';
import { extractMxfile, renderDrawio, validateDiagram } from '../diagram-tool/index.mjs';
import {
  isValidSlug,
  knownSeriesName,
  listPosts,
  readPostPair,
  REPO_ROOT,
  SITE_DIR,
  writePost,
} from '../post-io/index.mjs';
import { GEMINI_MODEL, syncPostLanguage } from '../translate-post/index.mjs';
import { deleteSlug, publishSlug } from '../publish-post/index.mjs';
import { checkRemote, pullPosts } from '../remote-sync/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.join(__dirname, 'client');
const INDEX_PATH = path.join(CLIENT_DIR, 'index.html');
const SYNC_STATE_PATH = path.join(REPO_ROOT, 'temp/studio-sync-state.json');
const PULL_BACKUP_ROOT = path.join(REPO_ROOT, 'temp/pull-backups');

const blogConfig = loadBlogConfig();
const STUDIO_PORT = Number(process.env.STUDIO_PORT || 4322);
const ASTRO_PORT = Number(process.env.ASTRO_PORT || 4321);
const ASTRO_ORIGIN = `http://localhost:${ASTRO_PORT}`;
const ALLOWED_HOSTS = new Set([`127.0.0.1:${STUDIO_PORT}`, `localhost:${STUDIO_PORT}`]);
const ASSET_MIME = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

const escapeHtmlAttr = (str) =>
  String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');

// ── Translation sync state: hashes of the pair at the last successful sync ──

function readSyncState() {
  try {
    return JSON.parse(fs.readFileSync(SYNC_STATE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function updateSyncState(mutate) {
  const state = readSyncState();
  mutate(state);
  fs.mkdirSync(path.dirname(SYNC_STATE_PATH), { recursive: true });
  fs.writeFileSync(SYNC_STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function getPostPayload(slug) {
  const pair = readPostPair(slug);
  if (!pair.ko && !pair.en) throw new HttpError(404, `글이 없습니다: ${slug} (삭제되었을 수 있습니다)`);
  const saved = readSyncState()[slug];
  const syncNeeded = !pair.ko || !pair.en || !saved || saved.koHash !== pair.ko.hash || saved.enHash !== pair.en.hash;
  return { ...pair, syncNeeded, model: GEMINI_MODEL };
}

function recordSynced(slug) {
  const pair = readPostPair(slug);
  updateSyncState((state) => {
    state[slug] = { koHash: pair.ko?.hash ?? null, enHash: pair.en?.hash ?? null, syncedAt: new Date().toISOString() };
  });
}

// ── Request helpers ──

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
    throw new HttpError(415, 'Content-Type 은 application/json 이어야 합니다.');
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'JSON 본문을 읽을 수 없습니다.');
  }
}

/**
 * Only this studio's own page may call it. Blocks DNS rebinding (Host) and
 * cross-site requests from any other open tab (Origin), which could otherwise
 * write posts or push to GitHub.
 */
function assertSameOrigin(req) {
  if (!ALLOWED_HOSTS.has(req.headers.host)) throw new HttpError(403, 'Forbidden host');
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin && !ALLOWED_HOSTS.has(origin.replace(/^http:\/\//, ''))) {
    throw new HttpError(403, 'Forbidden origin');
  }
}

function requireSlug(slug) {
  if (!isValidSlug(slug)) throw new HttpError(400, 'slug 는 영문 소문자 kebab-case 여야 합니다 (예: why-ai-slop).');
  return slug;
}

function requireLang(lang) {
  if (lang !== 'ko' && lang !== 'en') throw new HttpError(400, 'lang 은 "ko" 또는 "en" 이어야 합니다.');
  return lang;
}

/** Optimistic concurrency: refuse to overwrite a file that changed since the editor loaded it. */
function assertUnchanged(slug, lang, baseHash) {
  const current = readPostPair(slug)[lang]?.hash ?? null;
  if (current !== (baseHash ?? null)) {
    throw new HttpError(409, `${lang.toUpperCase()} 파일이 스튜디오 밖에서 바뀌었습니다. 다시 불러온 뒤 저장해 주세요.`);
  }
}

// ── Routes ──

const routes = {
  'GET /': (req, res) => {
    const clientConfig = {
      astroOrigin: ASTRO_ORIGIN,
      siteName: blogConfig.siteName,
      siteUrl: blogConfig.siteUrl,
      siteHost: blogConfig.siteHost,
      defaultCategory: blogConfig.defaultCategory,
      gitRef: blogConfig.git.ref,
    };
    const safeJson = JSON.stringify(clientConfig).replace(/</g, '\\u003c');
    const html = fs
      .readFileSync(INDEX_PATH, 'utf8')
      .replaceAll('__ASTRO_ORIGIN__', escapeHtmlAttr(ASTRO_ORIGIN))
      .replaceAll('__SITE_NAME__', escapeHtmlAttr(blogConfig.siteName))
      .replaceAll('__SITE_HOST__', escapeHtmlAttr(blogConfig.siteHost))
      .replaceAll('__DEFAULT_CATEGORY__', escapeHtmlAttr(blogConfig.defaultCategory))
      .replaceAll('__GIT_REF__', escapeHtmlAttr(blogConfig.git.ref))
      .replace('__STUDIO_CONFIG_JSON__', safeJson);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  },

  'GET /api/posts': () => ({ posts: listPosts(), model: GEMINI_MODEL }),

  'GET /api/post': (req, res, url) => getPostPayload(requireSlug(url.searchParams.get('slug'))),

  'POST /api/posts': async (req) => {
    const { slug, title = '', category = '', series = '', seriesOrder } = await readJsonBody(req);
    requireSlug(slug);
    if (readPostPair(slug).ko || readPostPair(slug).en) throw new HttpError(409, `이미 사용 중인 slug 입니다: ${slug}`);
    const base = {
      date: new Date().toISOString().slice(0, 10),
      category: category.trim() || blogConfig.defaultCategory,
      tags: [],
      series: series.trim(),
      seriesOrder: Number(seriesOrder) || undefined,
      draft: true,
    };
    writePost('ko', slug, { ...base, title: title.trim() || '새 글 제목', summary: '한 줄 요약을 입력하세요.' }, '');
    // Until the first translation, the English file reuses the series' established English name.
    const seriesEn = knownSeriesName(base.series, 'ko', 'en') || base.series;
    writePost('en', slug, { ...base, series: seriesEn, title: 'New Post Title', summary: 'One-line summary.' }, '');
    return { pair: getPostPayload(slug) };
  },

  'PUT /api/post': async (req) => {
    const { slug, lang, frontmatter, content, baseHash } = await readJsonBody(req);
    requireSlug(slug);
    requireLang(lang);
    assertUnchanged(slug, lang, baseHash);
    writePost(lang, slug, frontmatter, content ?? '');
    return { pair: getPostPayload(slug) };
  },

  'DELETE /api/post': async (req) => {
    const { slug, confirm, unpublish = false } = await readJsonBody(req);
    requireSlug(slug);
    // The typed confirmation is enforced here too, not only in the dialog.
    if (confirm !== slug) throw new HttpError(400, '확인용 slug 가 일치하지 않습니다.');
    const result = await deleteSlug(slug, { unpublish: Boolean(unpublish) });
    updateSyncState((state) => delete state[slug]);
    return result;
  },

  'POST /api/sync-lang': async (req) => {
    const { slug, sourceLang, frontmatter, content, baseHash } = await readJsonBody(req);
    requireSlug(slug);
    requireLang(sourceLang);
    if (frontmatter) {
      // Save the editor state first so the translation uses exactly what is on screen.
      assertUnchanged(slug, sourceLang, baseHash);
      writePost(sourceLang, slug, frontmatter, content ?? '');
    }
    const synced = await syncPostLanguage(slug, sourceLang);
    recordSynced(slug);
    return { targetLang: synced.targetLang, translatedDiagrams: synced.translatedDiagrams ?? [], pair: getPostPayload(slug) };
  },

  'POST /api/upload-image': async (req) => {
    const { slug, lang = 'ko', filename = 'paste.png', dataUrl = '' } = await readJsonBody(req);
    requireSlug(slug);
    const langSuffix = lang === 'en' ? 'en' : 'ko';

    const rawDataUrl = String(dataUrl);
    const isDiagramFile = /\.drawio(\.svg)?$/i.test(filename) || rawDataUrl.startsWith('data:image/svg+xml;');
    if (isDiagramFile) {
      const b64Match = rawDataUrl.match(/^data:[^;]+;base64,([A-Za-z0-9+/=]+)$/);
      if (!b64Match) throw new HttpError(400, '다이어그램 파일 인코딩이 올바르지 않습니다.');
      const text = Buffer.from(b64Match[1], 'base64').toString('utf8');
      const extracted = extractMxfile(text);
      if (!extracted.graphModelXml) {
        throw new HttpError(400, 'Draw.io 원본 데이터(<mxfile>)가 없는 파일입니다. Draw.io에서 .drawio.svg 또는 .drawio로 내보내 주세요.');
      }

      const rawStem = path
        .basename(filename)
        .replace(/(\.(ko|en))?\.drawio(\.svg)?$/i, '')
        .replace(/\.svg$/i, '')
        .replace(/[^a-z0-9_-]/gi, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
      const stem = rawStem || `${slug.slice(0, 24)}-${stamp().slice(2)}`;
      const outName = `${stem}.${langSuffix}.drawio.svg`;
      const diagramsDir = path.join(SITE_DIR, 'public/images/diagrams');
      fs.mkdirSync(diagramsDir, { recursive: true });
      const outPath = path.join(diagramsDir, outName);

      if (extracted.isSvg) {
        fs.writeFileSync(outPath, text, 'utf8');
      } else {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-diagram-'));
        const tmpIn = path.join(tmpDir, 'input.drawio');
        fs.writeFileSync(tmpIn, text, 'utf8');
        try {
          renderDrawio(tmpIn, outPath);
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }

      const validation = validateDiagram(outPath);
      return {
        url: `/images/diagrams/${outName}`,
        kind: 'diagram',
        warnings: [...validation.errors, ...validation.warnings],
      };
    }

    const match = rawDataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw new HttpError(400, '지원하지 않는 파일 형식입니다 (png/jpg/webp/gif 또는 .drawio.svg/.drawio만 가능).');
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const baseName = path.basename(filename, path.extname(filename)).replace(/[^a-z0-9_-]/gi, '').slice(0, 24);
    const label = baseName && baseName !== 'image' ? `${baseName}-` : '';
    const outName = `${slug.slice(0, 32)}-${label}${stamp().slice(2)}.${ext}`;
    const imagesDir = path.join(SITE_DIR, 'public/images');
    fs.mkdirSync(imagesDir, { recursive: true });
    fs.writeFileSync(path.join(imagesDir, outName), Buffer.from(match[2], 'base64'));
    return { url: `/images/${outName}`, kind: 'image' };
  },

  'POST /api/publish': async (req) => {
    const { slug } = await readJsonBody(req);
    requireSlug(slug);
    const result = await publishSlug(slug, { push: true });
    return { ...result, pair: getPostPayload(slug) };
  },

  'GET /api/remote': async (req, res, url) => checkRemote({ fetch: url.searchParams.get('fetch') !== '0' }),

  'POST /api/remote/pull': async (req) => {
    const { slugs, expectSha } = await readJsonBody(req);
    if (!Array.isArray(slugs) || slugs.length === 0 || !slugs.every(isValidSlug)) {
      throw new HttpError(400, '가져올 글을 하나 이상 골라 주세요.');
    }
    const result = await pullPosts(slugs, { expectSha, backupDir: path.join(PULL_BACKUP_ROOT, stamp()) });
    // The remote pair was published together, so it counts as translated in sync.
    for (const slug of result.pulled) {
      const pair = readPostPair(slug);
      if (pair.ko && pair.en) recordSynced(slug);
    }
    return result;
  },
};

// Long git/build operations must not run twice at once (double click, two tabs).
const EXCLUSIVE = new Set(['POST /api/publish', 'DELETE /api/post', 'POST /api/remote/pull', 'POST /api/sync-lang']);
let exclusiveBusy = false;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${STUDIO_PORT}`);
  const key = `${req.method} ${url.pathname}`;
  let claimed = false;
  try {
    assertSameOrigin(req);
    if (req.method === 'GET' && url.pathname.startsWith('/assets/')) {
      const fileName = path.basename(url.pathname);
      const ext = path.extname(fileName);
      const mime = ASSET_MIME[ext];
      const filePath = path.join(CLIENT_DIR, fileName);
      if (!mime || url.pathname !== `/assets/${fileName}` || !fs.existsSync(filePath)) {
        throw new HttpError(404, 'Asset not found');
      }
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      res.end(fs.readFileSync(filePath));
      return;
    }
    const handler = routes[key];
    if (!handler) throw new HttpError(404, 'Not found');
    if (EXCLUSIVE.has(key)) {
      if (exclusiveBusy) throw new HttpError(409, '다른 작업이 진행 중입니다. 끝난 뒤 다시 시도해 주세요.');
      exclusiveBusy = claimed = true;
    }
    const data = await handler(req, res, url);
    if (!res.headersSent) sendJson(res, 200, data ?? {});
  } catch (err) {
    const status = err.status ?? 500;
    const detail = String(err.stderr || err.message || 'Unknown error').trim().slice(-2000);
    if (status >= 500) console.error(`[studio] ${key} failed:`, detail);
    if (!res.headersSent) sendJson(res, status, { error: detail });
  } finally {
    if (claimed) exclusiveBusy = false;
  }
});

let astroChild = null;
const startAstro = !process.argv.includes('--no-astro');

if (startAstro) {
  astroChild = spawn('npx', ['astro', 'dev', '--port', String(ASTRO_PORT)], {
    cwd: SITE_DIR,
    stdio: 'inherit',
    env: { ...process.env, BLOG_SITE_URL: blogConfig.siteUrl },
  });
}

const shutdown = () => {
  if (astroChild && !astroChild.killed) astroChild.kill('SIGTERM');
  server.closeAllConnections();
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(STUDIO_PORT, '127.0.0.1', () => {
  console.log(`\nLocal Studio ready: http://127.0.0.1:${STUDIO_PORT}`);
  if (startAstro) console.log(`Astro live preview: http://localhost:${ASTRO_PORT}\n`);
});
