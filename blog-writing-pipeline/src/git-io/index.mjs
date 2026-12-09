import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadBlogConfig } from '../config/index.mjs';
import { REPO_ROOT } from '../post-io/index.mjs';

const execFileAsync = promisify(execFile);
const { git: gitCfg } = loadBlogConfig();

export const REMOTE = gitCfg.remote;
export const BRANCH = gitCfg.branch;
export const REMOTE_REF = gitCfg.ref;

/** Runs git in the repo without ever prompting for credentials. Returns stdout. */
export async function git(args, { encoding = 'utf8', env = {} } = {}) {
  const { stdout } = await execFileAsync('git', args, {
    cwd: REPO_ROOT,
    encoding,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
  });
  return stdout;
}

export async function currentBranch() {
  return (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
}

/**
 * Commits `write` (files as they are in the working tree) and `remove` on top of the
 * latest origin/main and pushes it, without force and without touching local HEAD,
 * the index or the working tree first. Other people's (other PCs') commits stay, and
 * unpushed local commits are never sent along. Retries if origin/main moves meanwhile.
 * Returns the new commit, or null when origin/main already has exactly these files.
 */
export async function publishToRemote({ write = [], remove = [] }, message) {
  for (let attempt = 1; ; attempt += 1) {
    await git(['fetch', '--quiet', REMOTE, BRANCH]);
    const parent = (await git(['rev-parse', REMOTE_REF])).trim();
    const tree = await treeWithChanges(parent, write, remove);
    if (tree === (await git(['rev-parse', `${parent}^{tree}`])).trim()) return null;
    const commit = (await git(['commit-tree', tree, '-p', parent, '-m', message])).trim();
    try {
      await git(['push', '--quiet', REMOTE, `${commit}:refs/heads/${BRANCH}`]);
    } catch (err) {
      const detail = String(err.stderr || err.message);
      if (attempt < 3 && /fetch first|non-fast-forward|rejected/.test(detail)) continue;
      throw new Error(`push 에 실패했습니다: ${detail.trim()}`);
    }
    await git(['update-ref', `refs/remotes/${REMOTE_REF}`, commit]);
    await catchUpLocal(parent, commit, write, remove);
    return commit;
  }
}

async function treeWithChanges(parent, write, remove) {
  const indexFile = path.join(os.tmpdir(), `studio-index-${process.pid}-${Date.now()}`);
  const env = { GIT_INDEX_FILE: indexFile };
  try {
    await git(['read-tree', parent], { env });
    for (const file of write) {
      const blob = (await git(['hash-object', '-w', '--', file])).trim();
      await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${file}`], { env });
    }
    if (remove.length > 0) await git(['update-index', '--force-remove', '--', ...remove], { env });
    return (await git(['write-tree'], { env })).trim();
  } finally {
    fs.rmSync(indexFile, { force: true });
  }
}

/**
 * Stages the published paths on main so the index matches the pushed commit for them;
 * if local main was exactly at the old origin/main, it simply moves to the new commit.
 * Otherwise local main stays where it is and a later `git pull` fast-forwards.
 */
async function catchUpLocal(parent, commit, write, remove) {
  if ((await currentBranch()) !== BRANCH) return;
  if (write.length > 0) await git(['add', '--', ...write]);
  const tracked = remove.length > 0 ? (await git(['ls-files', '--', ...remove])).split('\n').filter(Boolean) : [];
  if (tracked.length > 0) await git(['rm', '--cached', '--quiet', '--ignore-unmatch', '--', ...tracked]);
  const head = (await git(['rev-parse', 'HEAD'])).trim();
  if (head === parent) await git(['update-ref', `refs/heads/${BRANCH}`, commit, parent]);
}
