/**
 * Pull posts from origin/main into the working tree, one post at a time.
 *
 * Only post files (and the /images they reference) are touched; the rest of the
 * tree is never merged. Each file is classified three-way against the merge base
 * of HEAD and origin/main, so unpushed local edits are never silently replaced.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { git, REMOTE, BRANCH, REMOTE_REF } from '../git-io/index.mjs';
import { REPO_ROOT } from '../post-io/index.mjs';

const POSTS_DIR = 'site/src/content/posts';
const IMAGES_DIR = 'site/public/images';
const POST_PATH = /^site\/src\/content\/posts\/(ko|en)\/([a-z0-9]+(?:-[a-z0-9]+)*)\.mdx?$/;
const IMAGE_REF = /\/images\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|gif|svg)/g;

/** Same id git gives the file, so working-tree files compare directly with tree entries. */
function localBlobId(relPath) {
  let data;
  try {
    data = fs.readFileSync(path.join(REPO_ROOT, relPath));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  return crypto.createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}

async function treeBlobs(rev) {
  if (!rev) return new Map();
  const out = await git(['ls-tree', '-r', '-z', rev, '--', POSTS_DIR, IMAGES_DIR]);
  const blobs = new Map();
  for (const entry of out.split('\0')) {
    if (!entry) continue;
    const [meta, filePath] = entry.split('\t');
    blobs.set(filePath, meta.split(' ')[2]);
  }
  return blobs;
}

/**
 * update   : only the remote changed -> safe to take
 * conflict : both sides changed differently -> taken only when explicitly chosen
 * ahead    : only local changed (unpushed) -> never taken
 * same     : identical
 */
function classify(local, remote, base) {
  if (local === remote) return 'same';
  if (local === base) return 'update';
  if (remote === base) return 'ahead';
  return 'conflict';
}

async function snapshot() {
  const remoteSha = (await git(['rev-parse', REMOTE_REF])).trim();
  let baseSha = null;
  try {
    baseSha = (await git(['merge-base', 'HEAD', remoteSha])).trim();
  } catch {
    // Unrelated histories: every difference counts as a conflict.
  }
  const [remote, base] = await Promise.all([treeBlobs(remoteSha), treeBlobs(baseSha)]);
  return { remoteSha, remote, base };
}

function remotePosts({ remote, base }) {
  const posts = new Map();
  for (const [filePath, remoteBlob] of remote) {
    const match = filePath.match(POST_PATH);
    if (!match) continue;
    const [, lang, slug] = match;
    const local = localBlobId(filePath);
    const status = local === null && !base.has(filePath) ? 'update' : classify(local, remoteBlob, base.get(filePath) ?? null);
    if (!posts.has(slug)) posts.set(slug, { slug, files: [] });
    posts.get(slug).files.push({ path: filePath, lang, status, existsLocally: local !== null });
  }

  const rank = { conflict: 3, update: 2, ahead: 1, same: 0 };
  return [...posts.values()].map((post) => {
    const localOnly = !post.files.some((f) => f.existsLocally);
    const worst = post.files.reduce((a, f) => (rank[f.status] > rank[a] ? f.status : a), 'same');
    return { ...post, status: localOnly ? 'remote-only' : worst };
  });
}

/** Fetches (unless `fetch` is false) and reports every remote post with its status. */
export async function checkRemote({ fetch = true } = {}) {
  if (fetch) await git(['fetch', '--quiet', REMOTE, BRANCH]);
  const snap = await snapshot();
  return { remoteSha: snap.remoteSha, posts: remotePosts(snap) };
}

async function showBlob(sha, filePath) {
  return git(['show', `${sha}:${filePath}`], { encoding: 'buffer' });
}

/**
 * Writes the remote version of every file of the chosen slugs that differs from it.
 * Which slugs are chosen is the user's call (the UI never pre-selects conflict/ahead).
 * `expectSha` must match what the user reviewed, so a fetch in between cannot pull
 * content nobody looked at. Local edits that get replaced are backed up first.
 */
export async function pullPosts(slugs, { expectSha, backupDir }) {
  const snap = await snapshot();
  if (snap.remoteSha !== expectSha) {
    throw Object.assign(new Error('원격이 그 사이 바뀌었습니다. 목록을 다시 확인해 주세요.'), { status: 409 });
  }
  const wanted = new Set(slugs);
  const pulled = [];
  const backups = [];
  const written = [];
  const imageRefs = new Set();

  for (const post of remotePosts(snap)) {
    if (!wanted.has(post.slug)) continue;
    for (const file of post.files) {
      if (file.status === 'same') continue;
      const absPath = path.join(REPO_ROOT, file.path);
      if (file.existsLocally && file.status !== 'update') {
        const target = path.join(backupDir, file.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(absPath, target);
        backups.push(path.relative(REPO_ROOT, target));
      }
      const content = await showBlob(snap.remoteSha, file.path);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content);
      written.push(file.path);
      for (const ref of content.toString('utf8').match(IMAGE_REF) ?? []) imageRefs.add(ref);
    }
    pulled.push(post.slug);
  }

  // Images the pulled posts use: add missing ones, refresh ones not edited locally.
  let images = 0;
  for (const ref of imageRefs) {
    const filePath = `site/public${ref}`;
    const remoteBlob = snap.remote.get(filePath);
    const local = localBlobId(filePath);
    if (!remoteBlob || local === remoteBlob) continue;
    if (local !== null && classify(local, remoteBlob, snap.base.get(filePath) ?? null) !== 'update') continue;
    const absPath = path.join(REPO_ROOT, filePath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, await showBlob(snap.remoteSha, filePath));
    written.push(filePath);
    images += 1;
  }

  // Stage what was written: the index then matches origin/main for these paths,
  // so a later `git pull` fast-forwards instead of refusing over "local changes".
  if (written.length > 0) await git(['add', '--', ...written]);

  return { pulled, images, backups };
}
