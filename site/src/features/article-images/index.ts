/**
 * Article images: authors keep referencing the original PNG/JPG under /images/.
 * - Pages load a WebP (q90) copy; the original stays published for the lightbox & download.
 * - Every article <img> gets intrinsic width/height so lazy images never shift the layout.
 * WebP copies are generated, never committed: on the fly in `astro dev`, into dist/ on build.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { AstroIntegration } from 'astro';

const PUBLIC_DIR = fileURLToPath(new URL('../../../public/', import.meta.url));
const SOURCE_RE = /^\/images\/[^?#]+\.(png|jpe?g)$/i;
const WEBP_QUALITY = 90;

const toWebpPath = (src: string): string => src.replace(/\.(png|jpe?g)$/i, '.webp');
const encodeWebp = (file: string): Promise<Buffer> =>
  sharp(file).webp({ quality: WEBP_QUALITY }).toBuffer();

/** Keyed by path + mtime, so an image replaced under the same name is re-read (dev server). */
const sizeCache = new Map<string, { width: number; height: number }>();

/** null = missing or unreadable: the caller leaves that <img> exactly as written. */
async function readSize(src: string) {
  const file = path.join(PUBLIC_DIR, src);
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  const key = `${file}:${stat.mtimeMs}`;
  if (!sizeCache.has(key)) {
    try {
      const { width, height } = await sharp(file).metadata();
      if (!width || !height) return null;
      sizeCache.set(key, { width, height });
    } catch {
      return null;
    }
  }
  return sizeCache.get(key) ?? null;
}

interface MdxAttribute {
  type: string;
  name?: string;
  value?: unknown;
}

interface HastLikeNode {
  type: string;
  tagName?: string;
  name?: string;
  properties?: Record<string, unknown>;
  attributes?: MdxAttribute[];
  children?: HastLikeNode[];
}

/** Handles both Markdown `![]()` (hast element) and raw `<img>` written inside MDX (JSX element). */
function imageAccessor(node: HastLikeNode) {
  if (node.type === 'element' && node.tagName === 'img' && node.properties) {
    const props = node.properties;
    return {
      get: (name: string) => props[name === 'data-full-src' ? 'dataFullSrc' : name],
      set: (name: string, value: string | number) => {
        props[name === 'data-full-src' ? 'dataFullSrc' : name] = value;
      },
    };
  }
  if ((node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') && node.name === 'img') {
    const attrs = (node.attributes ??= []);
    const find = (name: string) => attrs.find((a) => a.type === 'mdxJsxAttribute' && a.name === name);
    return {
      get: (name: string) => find(name)?.value,
      set: (name: string, value: string | number) => {
        const existing = find(name);
        if (existing) existing.value = String(value);
        else attrs.push({ type: 'mdxJsxAttribute', name, value: String(value) });
      },
    };
  }
  return null;
}

type ImageAccessor = NonNullable<ReturnType<typeof imageAccessor>>;

function collectImages(node: HastLikeNode, out: ImageAccessor[] = []): ImageAccessor[] {
  const img = imageAccessor(node);
  if (img) out.push(img);
  node.children?.forEach((child) => collectImages(child, out));
  return out;
}

export function rehypeArticleImages() {
  return async (tree: HastLikeNode) => {
    for (const img of collectImages(tree)) {
      const src = img.get('src');
      if (typeof src !== 'string' || !SOURCE_RE.test(src)) continue;
      const size = await readSize(src);
      if (!size) continue; // missing or unreadable file: leave the tag untouched

      if (img.get('width') == null && img.get('height') == null) {
        img.set('width', size.width);
        img.set('height', size.height);
      }
      img.set('data-full-src', src);
      img.set('src', toWebpPath(src));
    }
  };
}

function listSourceImages(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(png|jpe?g)$/i.test(f));
}

export function articleImages(): AstroIntegration {
  return {
    name: 'article-images',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use(async (req, res, next) => {
          const url = (req.url ?? '').split('?')[0];
          if (!url.startsWith('/images/') || !url.endsWith('.webp')) return next();
          const relative = decodeURIComponent(url).replace(/\.webp$/, '');
          const source = ['.png', '.jpg', '.jpeg']
            .map((ext) => path.join(PUBLIC_DIR, relative + ext))
            .find((file) => file.startsWith(PUBLIC_DIR) && fs.existsSync(file));
          if (!source) return next();
          try {
            const webp = await encodeWebp(source);
            res.setHeader('Content-Type', 'image/webp');
            res.setHeader('Cache-Control', 'no-cache');
            res.end(webp);
          } catch (err) {
            next(err);
          }
        });
      },
      'astro:build:done': async ({ dir, logger }) => {
        const imagesDir = path.join(fileURLToPath(dir), 'images');
        const files = listSourceImages(imagesDir);
        let encoded = 0;
        await Promise.all(
          files.map(async (file) => {
            const source = path.join(imagesDir, file);
            try {
              fs.writeFileSync(toWebpPath(source), await encodeWebp(source));
              encoded += 1;
            } catch (err) {
              // Pages referencing it kept the original src (readSize failed too), so skipping is safe.
              logger.warn(`skipped unreadable image ${file}: ${(err as Error).message}`);
            }
          }),
        );
        logger.info(`${encoded}/${files.length} article image(s) encoded to WebP q${WEBP_QUALITY}`);
      },
    },
  };
}
