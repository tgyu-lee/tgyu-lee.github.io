/**
 * Zoom- & font-immune gliding pill positioner and GPU sliding row highlighter.
 * Uses ResizeObserver + fonts.ready so layout stays locked across 50%-200% zoom.
 */
export function syncGlideGroup(group: HTMLElement): void {
  const pill = group.querySelector<HTMLElement>('.glide-pill');
  const active = group.querySelector<HTMLElement>('[data-active="true"]');
  if (!pill || !active) {
    if (pill) pill.style.opacity = '0';
    return;
  }
  const left = active.offsetLeft;
  const width = active.offsetWidth;
  pill.style.opacity = '1';
  pill.style.width = `${width}px`;
  pill.style.transform = `translate3d(${left}px, 0, 0)`;
}

export function initAllGlideGroups(root: ParentNode = document): void {
  const groups = Array.from(root.querySelectorAll<HTMLElement>('[data-glide-group]'));
  const syncAll = () => groups.forEach(syncGlideGroup);

  syncAll();
  if ('fonts' in document) {
    document.fonts.ready.then(syncAll);
  }

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(syncAll);
    groups.forEach((g) => observer.observe(g));
  }
  window.addEventListener('resize', syncAll, { passive: true });
}

export function initRowHighlight(container: HTMLElement): void {
  const bg = container.querySelector<HTMLElement>('.row-highlight');
  if (!bg) return;

  container.addEventListener('pointermove', (event) => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-row]');
    if (!target || !container.contains(target)) return;
    bg.style.height = `${target.offsetHeight}px`;
    bg.style.transform = `translate3d(0, ${target.offsetTop}px, 0)`;
    bg.style.opacity = '1';
  });

  container.addEventListener('pointerleave', () => {
    bg.style.opacity = '0';
  });
}
