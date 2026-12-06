#!/usr/bin/env node
/**
 * Publishing gate & one-command publisher.
 * Modes:
 *   - --check-only: validates posts + runs Astro production build
 *   - --slug <slug> [--no-push]: marks ko & en draft=false -> validates -> builds -> git commit & push
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPostPair, REPO_ROOT, SITE_DIR, writePost } from '../post-io/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const validateScript = path.join(__dirname, '../validate-post/index.mjs');

export function runValidationAndBuild() {
  execFileSync(process.execPath, [validateScript], { stdio: 'pipe', cwd: REPO_ROOT });
  execFileSync('npm', ['run', 'build'], { stdio: 'pipe', cwd: SITE_DIR });
}

export function publishSlug(slug, { push = true } = {}) {
  const pair = readPostPair(slug);
  if (!pair.ko || !pair.en) {
    throw new Error(`Cannot publish "${slug}": both ko and en files must exist.`);
  }

  writePost('ko', slug, { ...pair.ko.frontmatter, draft: false }, pair.ko.body);
  writePost('en', slug, { ...pair.en.frontmatter, draft: false }, pair.en.body);

  runValidationAndBuild();

  const pathsToStage = ['site/src/content/posts'];
  if (fs.existsSync(path.join(REPO_ROOT, 'site/public'))) {
    pathsToStage.push('site/public');
  }
  execFileSync('git', ['add', ...pathsToStage], {
    stdio: 'pipe',
    cwd: REPO_ROOT,
  });

  const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
  }).trim();

  if (staged) {
    const title = pair.ko.frontmatter.title || slug;
    execFileSync('git', ['commit', '-m', `post: publish ${slug} (${title})`], {
      stdio: 'pipe',
      cwd: REPO_ROOT,
    });
  }

  if (push) {
    execFileSync('git', ['push', 'origin', 'main'], {
      stdio: 'pipe',
      cwd: REPO_ROOT,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  }

  return { slug, pushed: push };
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
      publishSlug(slug, { push: !noPush });
      console.log(`Published "${slug}"${noPush ? ' (local commit only)' : ' and pushed to origin/main'}.`);
    }
  } catch (err) {
    console.error(err.stderr?.toString() || err.message);
    process.exit(1);
  }
}
