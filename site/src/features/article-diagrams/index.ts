import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_DIR = fileURLToPath(new URL('../../../public', import.meta.url));
const DIAGRAM_SRC_RE = /^\/images\/[^?#]+\.drawio\.svg$/i;

interface SvgDims {
  width: number;
  height: number;
}

const dimsCache = new Map<string, { mtimeMs: number; dims: SvgDims | null }>();

function readSvgDims(src: string): SvgDims | null {
  const fullPath = path.join(PUBLIC_DIR, src.slice(1));
  if (!fs.existsSync(fullPath)) return null;

  const stat = fs.statSync(fullPath);
  const cached = dimsCache.get(fullPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.dims;
  }

  // Draw.io embeds <mxfile> inside the opening <svg content="..."> tag, which can exceed 4KB.
  const text = fs.readFileSync(fullPath, 'utf8');

  let dims: SvgDims | null = null;
  const svgStart = text.search(/<svg\b/i);
  const svgEnd = svgStart >= 0 ? text.indexOf('>', svgStart) : -1;
  if (svgStart >= 0 && svgEnd > svgStart) {
    const attrs = text.slice(svgStart, svgEnd);
    const vbMatch = attrs.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
    if (vbMatch) {
      const parts = vbMatch[1].trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
        dims = { width: Math.round(parts[2]), height: Math.round(parts[3]) };
      }
    }
    if (!dims) {
      const wMatch = attrs.match(/\bwidth\s*=\s*["']([\d.]+)/i);
      const hMatch = attrs.match(/\bheight\s*=\s*["']([\d.]+)/i);
      if (wMatch && hMatch) {
        const w = Number(wMatch[1]);
        const h = Number(hMatch[1]);
        if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
          dims = { width: Math.round(w), height: Math.round(h) };
        }
      }
    }
  }

  dimsCache.set(fullPath, { mtimeMs: stat.mtimeMs, dims });
  return dims;
}

interface HastNode {
  type: string;
  tagName?: string;
  name?: string;
  value?: string;
  properties?: Record<string, unknown>;
  attributes?: Array<{ type: string; name: string; value: unknown }>;
  children?: HastNode[];
}

function getDiagramImgInfo(node: HastNode): { src: string; alt: string } | null {
  if (node.type === 'element' && node.tagName === 'img') {
    const src = typeof node.properties?.src === 'string' ? node.properties.src : '';
    if (!DIAGRAM_SRC_RE.test(src)) return null;
    const alt = typeof node.properties?.alt === 'string' ? node.properties.alt : '';
    return { src, alt };
  }
  return null;
}

function enrichImgProps(imgNode: HastNode, src: string, dims: SvgDims | null): void {
  const props = (imgNode.properties ??= {});
  if (dims) {
    props.width = dims.width;
    props.height = dims.height;
  }
  props.loading = props.loading ?? 'lazy';
  props.decoding = props.decoding ?? 'async';
  props['data-full-src'] = src;
  props['data-diagram-img'] = 'true';
}

function buildDiagramFigure(imgNode: HastNode, src: string, alt: string): HastNode {
  const fileName = path.basename(src);
  const downloadIcon: HastNode = {
    type: 'element',
    tagName: 'svg',
    properties: {
      width: 13,
      height: 13,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 2,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    children: [
      {
        type: 'element',
        tagName: 'path',
        properties: { d: 'M12 4v11m-5-5 5 5 5-5M5 20h14' },
        children: [],
      },
    ],
  };

  const captionSpan: HastNode = {
    type: 'element',
    tagName: 'span',
    properties: {
      className: ['diagram-caption'],
      'data-diagram-caption': 'true',
    },
    children: alt ? [{ type: 'text', value: alt }] : [],
  };

  const downloadLink: HastNode = {
    type: 'element',
    tagName: 'a',
    properties: {
      className: ['diagram-download', 'tactile'],
      href: src,
      download: fileName,
      'aria-label': `Download ${fileName} (editable in Draw.io)`,
      title: 'Draw.io에서 바로 편집 가능한 원본 SVG 다운로드',
    },
    children: [
      downloadIcon,
      { type: 'element', tagName: 'span', properties: {}, children: [{ type: 'text', value: '.drawio' }] },
    ],
  };

  return {
    type: 'element',
    tagName: 'figure',
    properties: { className: ['diagram-card'] },
    children: [
      {
        type: 'element',
        tagName: 'div',
        properties: { className: ['diagram-canvas'] },
        children: [imgNode],
      },
      {
        type: 'element',
        tagName: 'figcaption',
        properties: { className: ['diagram-bar'] },
        children: [captionSpan, downloadLink],
      },
    ],
  };
}

function enrichMdxJsxImg(node: HastNode): void {
  const attrs = node.attributes;
  if (!attrs) return;
  const srcAttr = attrs.find((a) => a.type === 'mdxJsxAttribute' && a.name === 'src');
  if (!srcAttr || typeof srcAttr.value !== 'string' || !DIAGRAM_SRC_RE.test(srcAttr.value)) return;
  const dims = readSvgDims(srcAttr.value);
  if (!dims) return;

  const setAttr = (name: string, value: string | number) => {
    const existing = attrs.find((a) => a.type === 'mdxJsxAttribute' && a.name === name);
    if (existing) existing.value = String(value);
    else attrs.push({ type: 'mdxJsxAttribute', name, value: String(value) });
  };
  setAttr('width', dims.width);
  setAttr('height', dims.height);
  setAttr('data-full-src', srcAttr.value);
}

/**
 * Rehype plugin that transforms standalone `![caption](/images/...drawio.svg)` images into
 * responsive light-canvas `.diagram-card` figures with intrinsic viewBox aspect-ratio
 * (zero CLS, responsive scaling) and a direct `.drawio` download button.
 */
export function rehypeArticleDiagrams() {
  return (tree: HastNode) => {
    const walk = (parent: HastNode): void => {
      if (!Array.isArray(parent.children)) return;
      for (let i = 0; i < parent.children.length; i++) {
        const node = parent.children[i];

        // Case 1: Markdown paragraph wrapping a single .drawio.svg image -> unwrap into <figure class="diagram-card">
        if (node.type === 'element' && node.tagName === 'p' && Array.isArray(node.children)) {
          const meaningful = node.children.filter(
            (child) => !(child.type === 'text' && (!child.value || !child.value.trim())),
          );
          if (meaningful.length === 1) {
            const info = getDiagramImgInfo(meaningful[0]);
            if (info) {
              const dims = readSvgDims(info.src);
              enrichImgProps(meaningful[0], info.src, dims);
              parent.children[i] = buildDiagramFigure(meaningful[0], info.src, info.alt);
              continue;
            }
          }
        }

        // Case 2: Standalone hast <img> inside custom layout
        const imgInfo = getDiagramImgInfo(node);
        if (imgInfo) {
          const dims = readSvgDims(imgInfo.src);
          enrichImgProps(node, imgInfo.src, dims);
          continue;
        }

        // Case 3: MDX JSX <img src="/images/...drawio.svg" />
        if ((node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') && node.name === 'img') {
          enrichMdxJsxImg(node);
          continue;
        }

        walk(node);
      }
    };
    walk(tree);
  };
}
