import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSvgDimensions } from './mxfile.mjs';

const DRAWIO_CANDIDATES = [
  process.env.DRAWIO_BIN,
  '/opt/homebrew/bin/drawio',
  '/usr/local/bin/drawio',
  '/Applications/draw.io.app/Contents/MacOS/draw.io',
].filter(Boolean);

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter(Boolean);

export function findDrawioBin() {
  for (const candidate of DRAWIO_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function findChromeBin() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Exports a .drawio source file into a pre-rendered .drawio.svg using the official Draw.io CLI.
 */
export function renderDrawio(inputPath, outputPath, options = {}) {
  const bin = findDrawioBin();
  if (!bin) {
    throw new Error(
      'Official Draw.io CLI not found. Install it with `brew install --cask drawio` (or `brew bundle` in repo root).',
    );
  }
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input .drawio file not found: ${inputPath}`);
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const border = options.border ?? 16;
  const theme = options.theme ?? 'light';
  const args = [
    '--export',
    '--format',
    'svg',
    '--embed-diagram',
    '--uncompressed',
    '--normalize',
    '--embed-svg-images',
    '--theme',
    theme,
    '--border',
    String(border),
    ...(options.transparent ? ['--transparent'] : []),
    '-o',
    outputPath,
    inputPath,
  ];

  // Note: macOS Electron draw.io prints harmless MachPortRendezvousServer stderr lines on exit.
  execFileSync(bin, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: options.timeoutMs ?? 60_000,
  });

  if (!fs.existsSync(outputPath)) {
    throw new Error(`Draw.io CLI finished without writing ${outputPath}`);
  }

  const svgText = fs.readFileSync(outputPath, 'utf8');
  const dims = parseSvgDimensions(svgText);
  return {
    outputPath,
    bytes: Buffer.byteLength(svgText, 'utf8'),
    dims,
    bin,
  };
}

/**
 * Renders a .drawio.svg inside headless Chrome on a clean white card to visually verify typography and layout.
 */
export function captureDiagramPng(svgPath, pngPath, options = {}) {
  const chrome = findChromeBin();
  if (!chrome) {
    throw new Error('Google Chrome binary not found for visual preview capture.');
  }
  if (!fs.existsSync(svgPath)) {
    throw new Error(`SVG file not found: ${svgPath}`);
  }

  const svgText = fs.readFileSync(svgPath, 'utf8');
  const dims = parseSvgDimensions(svgText) ?? { width: 1000, height: 500 };
  const pad = options.padding ?? 24;
  const viewportW = Math.max(480, Math.min(1600, dims.width + pad * 2));
  const viewportH = Math.max(240, Math.min(1400, dims.height + pad * 2));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-preview-'));
  const htmlPath = path.join(tmpDir, 'preview.html');
  const svgUrl = pathToFileURL(path.resolve(svgPath)).href;

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 100vh;
  }
  img {
    display: block;
    max-width: calc(100vw - ${pad * 2}px);
    height: auto;
  }
</style>
</head>
<body>
  <img src="${svgUrl}" alt="diagram preview" />
</body>
</html>`;

  fs.mkdirSync(path.dirname(pngPath), { recursive: true });
  fs.writeFileSync(htmlPath, html, 'utf8');

  try {
    execFileSync(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=2',
        `--window-size=${viewportW},${viewportH}`,
        '--virtual-time-budget=2000',
        `--screenshot=${path.resolve(pngPath)}`,
        pathToFileURL(htmlPath).href,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { pngPath, viewport: { width: viewportW, height: viewportH } };
}
