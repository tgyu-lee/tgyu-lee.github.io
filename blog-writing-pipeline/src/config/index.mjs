import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../post-io/index.mjs';

const CONFIG_PATH = path.join(REPO_ROOT, 'blog.config.json');
const ENV_PATH = path.join(REPO_ROOT, '.env');

let envLoaded = false;

/**
 * Loads key=value pairs from repo-root `.env` into `process.env` without
 * overwriting variables already present in the shell environment.
 */
export function loadDotEnv(envPath = ENV_PATH) {
  if (envLoaded && envPath === ENV_PATH) return;
  if (envPath === ENV_PATH) envLoaded = true;
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Z_][A-Z0-9_]*$/i.test(key)) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function cliFlag(argv, name) {
  const exact = argv.find((arg) => arg.startsWith(`${name}=`));
  if (exact) return exact.slice(name.length + 1).trim();
  const idx = argv.indexOf(name);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('--')) {
    return argv[idx + 1].trim();
  }
  return '';
}

function parseHost(urlStr) {
  try {
    return new URL(urlStr).host;
  } catch {
    return urlStr.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  }
}

/**
 * Loads blog/studio settings in precedence order:
 * CLI flags > Environment variables > blog.config.json > built-in defaults.
 */
export function loadBlogConfig(argv = process.argv.slice(2), { configPath = CONFIG_PATH } = {}) {
  loadDotEnv();

  let fileCfg = {};
  if (fs.existsSync(configPath)) {
    fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  }

  const siteUrl = (
    cliFlag(argv, '--site-url') ||
    process.env.BLOG_SITE_URL?.trim() ||
    fileCfg.siteUrl ||
    'https://example.github.io'
  ).replace(/\/+$/, '');

  const siteName =
    cliFlag(argv, '--site-name') ||
    process.env.BLOG_SITE_NAME?.trim() ||
    fileCfg.siteName ||
    parseHost(siteUrl).split('.')[0] ||
    'blog';

  const defaultCategory =
    cliFlag(argv, '--default-category') ||
    process.env.BLOG_DEFAULT_CATEGORY?.trim() ||
    fileCfg.defaultCategory ||
    'General';

  const gitRemote =
    cliFlag(argv, '--git-remote') ||
    process.env.BLOG_GIT_REMOTE?.trim() ||
    fileCfg.git?.remote ||
    'origin';

  const gitBranch =
    cliFlag(argv, '--git-branch') ||
    process.env.BLOG_GIT_BRANCH?.trim() ||
    fileCfg.git?.branch ||
    'main';

  return {
    siteName,
    siteUrl,
    siteHost: parseHost(siteUrl),
    base: fileCfg.base || '/',
    defaultCategory,
    git: {
      remote: gitRemote,
      branch: gitBranch,
      ref: `${gitRemote}/${gitBranch}`,
    },
  };
}

/**
 * Loads Gemini API key strictly from standard env vars (`GEMINI_API_KEY` or `GEMINI_API_KEY_FILE`),
 * automatically reading repo-root `.env` first if present.
 */
export function loadGeminiApiKey() {
  loadDotEnv();

  const direct = process.env.GEMINI_API_KEY?.trim();
  if (direct) return direct;

  const keyFile = process.env.GEMINI_API_KEY_FILE?.trim();
  if (keyFile) {
    if (!fs.existsSync(keyFile)) {
      throw new Error(`GEMINI_API_KEY_FILE not found: ${keyFile}`);
    }
    const key = fs.readFileSync(keyFile, 'utf8').trim();
    if (!key) {
      throw new Error(`GEMINI_API_KEY_FILE is empty: ${keyFile}`);
    }
    return key;
  }

  throw new Error(
    'GEMINI_API_KEY 환경변수가 설정되지 않았습니다. 셸 환경변수 또는 루트 .env 파일에 GEMINI_API_KEY=... (또는 GEMINI_API_KEY_FILE=...)를 설정해 주세요.',
  );
}
