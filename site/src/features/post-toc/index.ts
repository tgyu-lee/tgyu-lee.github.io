import type { MarkdownHeading } from 'astro';

export type TocHeading = Pick<MarkdownHeading, 'depth' | 'slug' | 'text'>;

/**
 * Keep at most 2 heading depths (H2 as top level, H3 as nested sub-item)
 * for clean scannability.
 */
export function filterTocHeadings(headings: readonly MarkdownHeading[]): TocHeading[] {
  return headings
    .filter((h) => h.depth === 2 || h.depth === 3)
    .map(({ depth, slug, text }) => ({ depth, slug, text }));
}
