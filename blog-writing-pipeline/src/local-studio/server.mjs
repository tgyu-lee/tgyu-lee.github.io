#!/usr/bin/env node
/**
 * Local-only Blog Studio server (Option B).
 * Runs strictly on 127.0.0.1:4322 alongside `astro dev` on localhost:4321.
 * Production GitHub Pages build never includes any studio code.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getPostFilePath, listAllSlugs, readPostPair, REPO_ROOT, SITE_DIR, writePost } from '../post-io/index.mjs';
import { GEMINI_MODEL, syncPostLanguage } from '../translate-post/index.mjs';
import { publishSlug } from '../publish-post/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_PATH = path.join(__dirname, 'ui.html');
const SYNC_STATE_PATH = path.join(REPO_ROOT, 'temp/studio-sync-state.json');

function hashFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(filePath, 'utf8')).digest('hex');
}

function readSyncState() {
  try {
    if (!fs.existsSync(SYNC_STATE_PATH)) return {};
    return JSON.parse(fs.readFileSync(SYNC_STATE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function writeSyncState(state) {
  fs.mkdirSync(path.dirname(SYNC_STATE_PATH), { recursive: true });
  fs.writeFileSync(SYNC_STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function getPairHashes(slug) {
  return {
    koHash: hashFile(getPostFilePath('ko', slug)),
    enHash: hashFile(getPostFilePath('en', slug)),
  };
}

function recordSynced(slug) {
  const state = readSyncState();
  state[slug] = { ...getPairHashes(slug), syncedAt: new Date().toISOString() };
  writeSyncState(state);
}

function isSyncNeeded(slug) {
  const current = getPairHashes(slug);
  if (!current.koHash || !current.enHash) return true;
  const saved = readSyncState()[slug];
  if (!saved) return true;
  return current.koHash !== saved.koHash || current.enHash !== saved.enHash;
}

function getPostPayload(slug) {
  return { ...readPostPair(slug), syncNeeded: isSyncNeeded(slug), model: GEMINI_MODEL };
}

const STUDIO_PORT = Number(process.env.STUDIO_PORT || 4322);
const ASTRO_PORT = Number(process.env.ASTRO_PORT || 4321);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function assertValidSlug(slug) {
  if (!slug || !SLUG_RE.test(slug)) {
    throw new Error('Invalid slug. Use lowercase kebab-case (e.g. why-ai-slop).');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${STUDIO_PORT}`);

    if (req.method === 'GET' && url.pathname === '/') {
      const html = fs.readFileSync(UI_PATH, 'utf8').replaceAll('__ASTRO_PORT__', String(ASTRO_PORT));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/posts') {
      sendJson(res, 200, { posts: listAllSlugs(), astroPort: ASTRO_PORT, model: GEMINI_MODEL });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/post') {
      const slug = url.searchParams.get('slug') || '';
      assertValidSlug(slug);
      sendJson(res, 200, getPostPayload(slug));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/post') {
      const body = await readJsonBody(req);
      const { slug, lang, frontmatter, content, createPair } = body;
      assertValidSlug(slug);

      if (createPair) {
        if (fs.existsSync(getPostFilePath('ko', slug)) || fs.existsSync(getPostFilePath('en', slug))) {
          throw new Error(`이미 사용 중인 slug입니다: "${slug}". 다른 슬러그를 입력해 주세요.`);
        }
        const today = new Date().toISOString().slice(0, 10);
        const category = (frontmatter?.category || 'AI Workflow').trim();
        const base = {
          date: today,
          category,
          tags: [],
          series: (frontmatter?.series || '').trim(),
          seriesOrder: frontmatter?.seriesOrder ? Number(frontmatter.seriesOrder) : undefined,
          draft: true,
        };
        writePost('ko', slug, { ...base, title: frontmatter?.title || '새 글 제목', summary: '한 줄 요약을 입력하세요.' }, '');
        writePost('en', slug, { ...base, title: 'New Post Title', summary: 'One-line summary.' }, '');
        sendJson(res, 200, { ok: true, pair: getPostPayload(slug) });
        return;
      }

      if (lang !== 'ko' && lang !== 'en') throw new Error('lang must be "ko" or "en".');
      writePost(lang, slug, frontmatter, content ?? '');
      sendJson(res, 200, { ok: true, pair: getPostPayload(slug) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/sync-lang') {
      const body = await readJsonBody(req);
      const { slug, sourceLang, frontmatter, content } = body;
      assertValidSlug(slug);
      if (sourceLang !== 'ko' && sourceLang !== 'en') {
        throw new Error('sourceLang must be "ko" or "en".');
      }
      // Save latest editor state before translating so nothing is lost
      if (frontmatter) {
        writePost(sourceLang, slug, frontmatter, content ?? '');
      }
      const synced = await syncPostLanguage(slug, sourceLang);
      recordSynced(slug);
      sendJson(res, 200, { ok: true, targetLang: synced.targetLang, pair: getPostPayload(slug) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/upload-image') {
      const body = await readJsonBody(req);
      const { slug = 'img', filename = 'paste.png', dataUrl = '' } = body;
      const match = String(dataUrl).match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new Error('지원하지 않는 이미지 형식입니다 (png/jpg/webp/gif만 가능).');
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const safePrefix = String(slug).replace(/[^a-z0-9-]/gi, '').slice(0, 32) || 'img';
      const baseName = path.basename(filename, path.extname(filename)).replace(/[^a-z0-9-_]/gi, '').slice(0, 24);
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(2, 14);
      const outName = `${safePrefix}-${baseName && baseName !== 'image' ? `${baseName}-` : ''}${stamp}.${ext}`;
      const imagesDir = path.join(SITE_DIR, 'public/images');
      fs.mkdirSync(imagesDir, { recursive: true });
      fs.writeFileSync(path.join(imagesDir, outName), Buffer.from(match[2], 'base64'));
      sendJson(res, 200, { ok: true, url: `/images/${outName}` });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/publish') {
      const body = await readJsonBody(req);
      const { slug } = body;
      assertValidSlug(slug);
      const result = publishSlug(slug, { push: true });
      sendJson(res, 200, { ok: true, ...result, pair: getPostPayload(slug) });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 400, { error: err?.stderr?.toString() || err?.message || 'Unknown error' });
  }
});

let astroChild = null;
const startAstro = !process.argv.includes('--no-astro');

if (startAstro) {
  astroChild = spawn('npx', ['astro', 'dev', '--port', String(ASTRO_PORT)], {
    cwd: SITE_DIR,
    stdio: 'inherit',
  });
}

const shutdown = () => {
  if (astroChild && !astroChild.killed) astroChild.kill('SIGTERM');
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(STUDIO_PORT, '127.0.0.1', () => {
  console.log(`\nLocal Studio ready: http://127.0.0.1:${STUDIO_PORT}`);
  if (startAstro) {
    console.log(`Astro live preview: http://localhost:${ASTRO_PORT}\n`);
  }
});
