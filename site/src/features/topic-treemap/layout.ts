import type { CategoryStat } from '@features/posts';

export interface TreemapRect extends CategoryStat {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Recursive balanced binary treemap returning percentage coordinates (0..100).
 * Scales cleanly for any number of categories (1 to 20+) without brittle hardcoded spans.
 */
export function layoutTreemap(
  items: CategoryStat[],
  x = 0,
  y = 0,
  w = 100,
  h = 100,
  containerAspect = 3.5,
): TreemapRect[] {
  if (items.length === 0) return [];
  if (items.length === 1) return [{ ...items[0], x, y, w, h }];

  const total = items.reduce((sum, item) => sum + item.count, 0);
  let acc = 0;
  let splitIdx = 1;
  let bestDiff = Infinity;

  for (let i = 1; i < items.length; i += 1) {
    acc += items[i - 1].count;
    const diff = Math.abs(acc / total - 0.5);
    if (diff < bestDiff) {
      bestDiff = diff;
      splitIdx = i;
    }
  }

  const left = items.slice(0, splitIdx);
  const right = items.slice(splitIdx);
  const leftRatio = left.reduce((sum, item) => sum + item.count, 0) / total;

  const visualAspect = (w * containerAspect) / h;
  if (visualAspect >= 1) {
    const leftW = w * leftRatio;
    return [
      ...layoutTreemap(left, x, y, leftW, h, containerAspect),
      ...layoutTreemap(right, x + leftW, y, w - leftW, h, containerAspect),
    ];
  }

  const leftH = h * leftRatio;
  return [
    ...layoutTreemap(left, x, y, w, leftH, containerAspect),
    ...layoutTreemap(right, x, y + leftH, w, h - leftH, containerAspect),
  ];
}
