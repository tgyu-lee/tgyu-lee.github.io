import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LUCIDE_BASE = 'https://raw.githubusercontent.com/lucide-icons/lucide/main/icons';
const CACHE_DIR = path.join(os.tmpdir(), 'blog-diagram-lucide-cache');

// Matches image=lucide:<icon-name> or image=lucide:<icon-name>?color=0f172a inside Draw.io style strings
const LUCIDE_TOKEN_RE = /image=lucide:([a-z0-9-]+)(?:\?color=([0-9a-fA-F]{6}))?/g;

async function fetchLucideSvg(name) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cacheFile = path.join(CACHE_DIR, `${name}.svg`);
  if (fs.existsSync(cacheFile)) {
    return fs.readFileSync(cacheFile, 'utf8');
  }
  const url = `${LUCIDE_BASE}/${name}.svg`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Lucide icon "${name}" not found at ${url} (HTTP ${res.status})`);
  }
  const svg = await res.text();
  if (!svg.includes('<svg')) {
    throw new Error(`Invalid SVG payload for Lucide icon "${name}"`);
  }
  fs.writeFileSync(cacheFile, svg, 'utf8');
  return svg;
}

function colorizeSvg(svg, hexColor) {
  const color = `#${hexColor}`;
  return svg
    .replace(/stroke="currentColor"/g, `stroke="${color}"`)
    .replace(/fill="currentColor"/g, `fill="${color}"`)
    .replace(/\r?\n\s*/g, ' ')
    .trim();
}

/**
 * Replaces `image=lucide:<name>[?color=HEX]` placeholders inside a .drawio XML string
 * with embedded base64 data URIs fetched from official Lucide Icons (ISC license).
 */
export async function resolveLucideIcons(xmlText) {
  const matches = [...xmlText.matchAll(LUCIDE_TOKEN_RE)];
  if (matches.length === 0) {
    return { xml: xmlText, resolvedCount: 0, icons: [] };
  }

  const uniqueKeys = new Map();
  for (const m of matches) {
    const name = m[1];
    const hex = (m[2] || '0f172a').toLowerCase();
    const key = `${name}:${hex}`;
    if (!uniqueKeys.has(key)) {
      uniqueKeys.set(key, { name, hex });
    }
  }

  const uriMap = new Map();
  for (const [key, { name, hex }] of uniqueKeys) {
    const rawSvg = await fetchLucideSvg(name);
    const colored = colorizeSvg(rawSvg, hex);
    const b64 = Buffer.from(colored, 'utf8').toString('base64');
    uriMap.set(key, `image=data:image/svg+xml,${b64}`);
  }

  const resolvedXml = xmlText.replace(LUCIDE_TOKEN_RE, (_, name, color) => {
    const hex = (color || '0f172a').toLowerCase();
    return uriMap.get(`${name}:${hex}`);
  });

  return {
    xml: resolvedXml,
    resolvedCount: matches.length,
    icons: [...uniqueKeys.values()].map((i) => `${i.name}#${i.hex}`),
  };
}
