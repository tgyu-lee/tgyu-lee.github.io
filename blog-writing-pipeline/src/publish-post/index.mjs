#!/usr/bin/env node
/**
 * Publishing gate & one-command publisher.
 * Modes:
 *   - --check-only: validates posts + runs Astro production build
 *   - --slug <slug> [--no-push]: marks ko & en draft=false -> validates -> builds -> commits only that post on top of origin/main -> pushes
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { BRANCH, REMOTE, publishToRemote } from '../git-io/index.mjs';
import { deletePost, getPostFiles, LANGS, POSTS_ROOT, readPostPair, REPO_ROOT, SITE_DIR, writePost } from '../post-io/index.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const validateScript = path.join(__dirname, '../validate-post/index.mjs');
const IMAGE_REF = /\/images\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|gif|svg)/g;

export async function runValidationAndBuild() {
  await execFileAsync(process.execPath, [validateScript], { cwd: REPO_ROOT });
  await execFileAsync('npm', ['run', 'build'], { cwd: SITE_DIR, maxBuffer: 32 * 1024 * 1024 });
}

/** `/images/foo.png` references in the bodies that exist under site/public. */
export function referencedImageFiles(bodies) {
  const refs = new Set(bodies.flatMap((body) => body.match(IMAGE_REF) ?? []));
  return [...refs]
    .map((ref) => path.join(SITE_DIR, 'public', ref))
    .filter((filePath) => fs.existsSync(filePath));
}

export async function publishSlug(slug, { push = true } = {}) {
  const pair = readPostPair(slug);
  if (!pair.ko || !pair.en) {
    throw new Error(`"${slug}" 는 한국어·영문 파일이 모두 있어야 발행할 수 있습니다.`);
  }

  const postFiles = getPostFiles(slug);
  const originals = postFiles.map((filePath) => [filePath, fs.readFileSync(filePath, 'utf8')]);
  try {
    writePost('ko', slug, { ...pair.ko.frontmatter, draft: false }, pair.ko.body);
    writePost('en', slug, { ...pair.en.frontmatter, draft: false }, pair.en.body);
    await runValidationAndBuild();
  } catch (err) {
    // A failed gate must not leave the post half-published (draft: false but never pushed).
    for (const [filePath, text] of originals) fs.writeFileSync(filePath, text, 'utf8');
    throw err;
  }

  if (!push) return { slug, committed: false, pushed: false };

  // Only this post and the images it uses go out, on top of the latest origin/main.
  const write = [...postFiles, ...referencedImageFiles([pair.ko.body, pair.en.body])].map((filePath) =>
    path.relative(REPO_ROOT, filePath),
  );
  const commit = await publishToRemote({ write }, `post: publish ${slug} (${pair.ko.frontmatter.title || slug})`);
  return { slug, committed: Boolean(commit), pushed: Boolean(commit) };
}

/**
 * Opposite of publish. With `unpublish`, first removes the post from origin/main
 * (so a failed push leaves everything as it was), then permanently deletes the local files.
 */
export async function deleteSlug(slug, { unpublish = false } = {}) {
  if (getPostFiles(slug).length === 0) {
    throw Object.assign(new Error(`글을 찾을 수 없습니다: ${slug}`), { status: 404 });
  }
  let pushed = false;
  if (unpublish) {
    const remove = LANGS.flatMap((lang) =>
      ['mdx', 'md'].map((ext) => path.relative(REPO_ROOT, path.join(POSTS_ROOT, lang, `${slug}.${ext}`))),
    );
    pushed = Boolean(await publishToRemote({ remove }, `post: unpublish ${slug}`));
  }
  const deleted = deletePost(slug);
  return { slug, deleted, pushed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check-only');
  const noPush = args.includes('--no-push');
  const slugIdx = args.indexOf('--slug');
  const slug = slugIdx >= 0 ? args[slugIdx + 1] : null;

  try {
    if (checkOnly || !slug) {
      console.log('1/2 Running post validation...');
      execFileSync(process.execPath, [validateScript], { stdio: 'inherit', cwd: REPO_ROOT });
      console.log('2/2 Running Astro production build...');
      execFileSync('npm', ['run', 'build'], { stdio: 'inherit', cwd: SITE_DIR });
      console.log('Publish check passed. Safe to commit and push to main.');
    } else {
      console.log(`Publishing "${slug}" (KO + EN)...`);
      await publishSlug(slug, { push: !noPush });
      console.log(`Published "${slug}"${noPush ? ' locally (draft: false, validated; nothing pushed)' : ` to ${REMOTE}/${BRANCH}`}.`);
    }
  } catch (err) {
    console.error(err.stderr?.toString() || err.message);
    process.exit(1);
  }
}
