#!/usr/bin/env node
/**
 * Pre-publish gate: validates posts and verifies a clean Astro production build.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const siteDir = path.join(repoRoot, 'site');
const validateScript = path.join(__dirname, '../validate-post/index.mjs');

console.log('1/2 Running post validation...');
execFileSync(process.execPath, [validateScript], { stdio: 'inherit', cwd: repoRoot });

console.log('2/2 Running Astro production build...');
execFileSync('npm', ['run', 'build'], { stdio: 'inherit', cwd: siteDir });

console.log('Publish check passed. Safe to commit and push to main.');
