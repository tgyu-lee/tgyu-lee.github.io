import { ICONS } from '@features/icons';
import { initRowHighlight, syncGlideGroup } from '@features/optical-glass/ui-motion';
import type { CategoryStat, PostSummary } from '@features/posts';

type SortKey = 'newest' | 'oldest' | 'read' | 'title';
type ViewMode = 'list' | 'panel';

interface ExplorerConfig {
  lang: 'ko' | 'en';
  mode: 'home' | 'blog';
  blogUrl: string;
  posts: PostSummary[];
  categories: CategoryStat[];
  copy: {
    all: string;
    more: string;
    less: string;
    clear: string;
    noResults: string;
    sortNewest: string;
    sortOldest: string;
    sortShortest: string;
    sortTitle: string;
    prevPage: string;
    nextPage: string;
  };
}

const PAGE_SIZE_PANEL = 6;
const PAGE_SIZE_LIST = 8;

const esc = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function mountPostExplorer(root: HTMLElement): void {
  const configEl = root.querySelector<HTMLScriptElement>('[data-explorer-config]');
  if (!configEl) return;

  const config: ExplorerConfig = JSON.parse(configEl.textContent || '{}');
  if (config.posts.length === 0) return;

  const searchInput = root.querySelector<HTMLInputElement>('[data-explorer-search]');
  const sortRoot = root.querySelector<HTMLElement>('[data-sort-root]');
  const sortTrigger = root.querySelector<HTMLButtonElement>('[data-sort-trigger]');
  const sortLabel = root.querySelector<HTMLElement>('[data-sort-label]');
  const sortChevron = root.querySelector<HTMLElement>('[data-sort-chevron]');
  const sortMenu = root.querySelector<HTMLElement>('[data-sort-menu]');
  const sortOptions = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-sort-option]'));
  const viewButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-view-btn]'));
  const viewGroup = viewButtons[0]?.closest<HTMLElement>('[data-glide-group]') ?? null;
  const catBar = root.querySelector<HTMLElement>('[data-cat-bar]');
  const seriesChip = root.querySelector<HTMLButtonElement>('[data-series-chip]');
  const seriesChipLabel = root.querySelector<HTMLElement>('[data-series-chip-label]');
  const resultsEl = root.querySelector<HTMLElement>('[data-explorer-results]');
  const paginationEl = root.querySelector<HTMLElement>('[data-explorer-pagination]');

  if (!resultsEl) return;

  const params = new URLSearchParams(window.location.search);
  const state = {
    query: config.mode === 'blog' ? params.get('q') ?? '' : '',
    category: config.mode === 'blog' ? params.get('category') ?? 'all' : 'all',
    series: config.mode === 'blog' ? params.get('series') : null,
    sort: 'newest' as SortKey,
    view: (config.mode === 'home' ? 'list' : 'panel') as ViewMode,
    catsExpanded: false,
    page: 1,
    sortOpen: false,
  };

  if (searchInput && state.query) {
    searchInput.value = state.query;
  }

  const sortLabels: Record<SortKey, string> = {
    newest: config.copy.sortNewest,
    oldest: config.copy.sortOldest,
    read: config.copy.sortShortest,
    title: config.copy.sortTitle,
  };

  const syncUrl = (): void => {
    if (config.mode !== 'blog') return;
    const next = new URLSearchParams();
    if (state.category !== 'all') next.set('category', state.category);
    if (state.series) next.set('series', state.series);
    if (state.query.trim()) next.set('q', state.query.trim());
    const qs = next.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, '', nextUrl);
  };

  const setSortOpen = (open: boolean): void => {
    state.sortOpen = open;
    sortMenu?.classList.toggle('hidden', !open);
    sortTrigger?.setAttribute('aria-expanded', String(open));
    sortChevron?.classList.toggle('rotate-180', open);
  };

  const syncSortUi = (): void => {
    if (sortLabel) sortLabel.textContent = sortLabels[state.sort];
    sortOptions.forEach((btn) => {
      const selected = btn.dataset.sortOption === state.sort;
      btn.setAttribute('aria-selected', String(selected));
      btn.classList.toggle('c-subtle', selected);
      btn.classList.toggle('c-fg', selected);
      btn.classList.toggle('font-medium', selected);
      btn.classList.toggle('c-muted', !selected);
      const check = btn.querySelector<HTMLElement>('[data-sort-check]');
      if (check) {
        check.classList.toggle('opacity-100', selected);
        check.classList.toggle('opacity-0', !selected);
      }
    });
  };

  const syncViewUi = (): void => {
    viewButtons.forEach((btn) => {
      const active = btn.dataset.viewBtn === state.view;
      btn.dataset.active = String(active);
      btn.style.color = active ? 'var(--c-pill-fg)' : 'var(--c-muted)';
    });
    if (viewGroup) syncGlideGroup(viewGroup);
  };

  const renderCategoryBar = (): void => {
    if (!catBar) return;
    const cap = window.innerWidth < 640 ? 3 : 4;
    let visible = state.catsExpanded ? config.categories : config.categories.slice(0, cap);

    if (
      !state.catsExpanded &&
      state.category !== 'all' &&
      !visible.some((c) => c.name === state.category)
    ) {
      const active = config.categories.find((c) => c.name === state.category);
      if (active) visible = [...visible.slice(0, Math.max(1, cap - 1)), active];
    }

    const hiddenCount = Math.max(0, config.categories.length - visible.length);

    catBar.innerHTML = [
      `<button type="button" data-cat-pick="all" class="tactile text-xs px-3 py-1.5 rounded-full cursor-pointer ${
        state.category === 'all'
          ? 'optic-chip-selected font-medium'
          : 'c-muted hover:c-fg hover:c-subtle'
      }">${esc(config.copy.all)} <span class="font-mono-ui text-[11px] opacity-60 tnum ml-0.5">${
        config.posts.length
      }</span></button>`,
      ...visible.map(
        (c) =>
          `<button type="button" data-cat-pick="${esc(
            c.name,
          )}" class="tactile text-xs px-3 py-1.5 rounded-full cursor-pointer ${
            state.category === c.name
              ? 'optic-chip-selected font-medium'
              : 'c-muted hover:c-fg hover:c-subtle'
          }">${esc(c.name)} <span class="font-mono-ui text-[11px] opacity-60 tnum ml-0.5">${
            c.count
          }</span></button>`,
      ),
      config.categories.length > cap
        ? `<button type="button" data-cat-expand class="tactile font-mono-ui text-[11px] px-2.5 py-1.5 rounded-full c-faint hover:c-fg hover:c-subtle cursor-pointer">${
            state.catsExpanded ? esc(config.copy.less) : `+${hiddenCount}`
          }</button>`
        : '',
    ].join('');
  };

  const renderCard = (p: PostSummary): string => `
    <a href="${esc(p.url)}" class="tactile text-left group rounded-2xl border c-border c-solid hover:border-[var(--c-border-hi)] p-4 sm:p-5 flex flex-col justify-between gap-3">
      <div class="space-y-1.5 min-w-0">
        <div class="flex items-center gap-2 font-mono-ui text-[11px] c-faint tnum truncate">
          <span class="c-muted">${esc(p.category)}</span>
          ${
            p.series
              ? `<span>·</span><span class="c-muted truncate">${esc(p.series)}${
                  p.seriesOrder ? ` #${p.seriesOrder}` : ''
                }</span>`
              : ''
          }
          <span>·</span>
          <span class="shrink-0">${esc(p.date)}</span>
        </div>
        <h3 class="text-[0.9375rem] font-semibold tracking-[-0.02em] leading-snug c-fg group-hover:opacity-75 transition-opacity balance">${esc(
          p.title,
        )}</h3>
        <p class="text-[0.8125rem] c-muted leading-relaxed line-clamp-2 pretty">${esc(
          p.summary,
        )}</p>
      </div>
      <div class="flex items-center justify-between gap-2 font-mono-ui text-[11px] c-faint pt-1">
        <div class="flex items-center gap-2 truncate">
          ${p.tags
            .slice(0, 3)
            .map((tg) => `<span>#${esc(tg)}</span>`)
            .join('')}
        </div>
        <span class="tnum shrink-0">${p.readMin}m</span>
      </div>
    </a>
  `;

  const filterPosts = (): PostSummary[] => {
    const q = state.query.trim().toLowerCase();
    const list = config.posts.filter((p) => {
      if (config.mode === 'blog' && state.category !== 'all' && p.category !== state.category) {
        return false;
      }
      if (config.mode === 'blog' && state.series && p.series !== state.series) {
        return false;
      }
      if (!q) return true;
      const hay = `${p.title} ${p.summary} ${p.category} ${p.tags.join(' ')} ${
        p.series ?? ''
      }`.toLowerCase();
      return hay.includes(q);
    });

    return [...list].sort((a, b) => {
      if (config.mode === 'blog' && state.series && state.sort === 'newest') {
        return (a.seriesOrder ?? 0) - (b.seriesOrder ?? 0);
      }
      if (state.sort === 'newest') return b.date.localeCompare(a.date);
      if (state.sort === 'oldest') return a.date.localeCompare(b.date);
      if (state.sort === 'read') return a.readMin - b.readMin;
      return a.title.localeCompare(b.title);
    });
  };

  const render = (): void => {
    syncSortUi();
    syncViewUi();
    renderCategoryBar();
    syncUrl();

    if (seriesChip && seriesChipLabel) {
      seriesChipLabel.textContent = state.series ?? '';
      seriesChip.classList.toggle('hidden', !state.series);
      seriesChip.classList.toggle('inline-flex', Boolean(state.series));
    }

    const filtered = filterPosts();
    let visible = filtered;
    let totalPages = 1;
    let safePage = 1;

    if (config.mode === 'home') {
      visible = filtered.slice(0, 5);
    } else {
      const pageSize = state.view === 'panel' ? PAGE_SIZE_PANEL : PAGE_SIZE_LIST;
      totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
      safePage = Math.min(state.page, totalPages);
      state.page = safePage;
      const start = (safePage - 1) * pageSize;
      visible = filtered.slice(start, start + pageSize);
    }

    if (visible.length === 0) {
      resultsEl.innerHTML = `
        <div class="optic-panel rounded-2xl py-12 text-center space-y-2.5">
          <p class="text-xs c-muted">${esc(config.copy.noResults)}</p>
          <button type="button" data-reset-filters class="tactile text-xs px-3 py-1.5 rounded-full border c-border c-solid c-fg cursor-pointer">
            ${esc(config.copy.clear)}
          </button>
        </div>
      `;
    } else if (state.view === 'panel') {
      resultsEl.innerHTML = `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          ${visible.map(renderCard).join('')}
        </div>
      `;
    } else if (config.mode === 'home') {
      resultsEl.innerHTML = `
        <div data-row-wrap class="optic-panel relative rounded-2xl p-1">
          <div class="row-highlight" aria-hidden="true"></div>
          <div class="divide-y c-border">
            ${visible
              .map(
                (p) => `
              <a href="${esc(p.url)}" data-row class="relative z-10 w-full text-left px-3.5 py-3 sm:py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3">
                <span class="text-[0.84375rem] font-medium tracking-[-0.015em] c-fg truncate">${esc(
                  p.title,
                )}</span>
                <div class="flex items-center gap-2.5 font-mono-ui text-[11px] c-faint tnum shrink-0">
                  <span class="c-muted">${esc(p.category)}</span>
                  <span>·</span>
                  <span>${p.readMin}m</span>
                  <span>·</span>
                  <span>${esc(p.date.slice(5))}</span>
                </div>
              </a>`,
              )
              .join('')}
          </div>
        </div>
      `;
      const wrap = resultsEl.querySelector<HTMLElement>('[data-row-wrap]');
      if (wrap) initRowHighlight(wrap);
    } else {
      resultsEl.innerHTML = `
        <div data-row-wrap class="relative divide-y c-border border-t border-b c-border">
          <div class="row-highlight" aria-hidden="true"></div>
          ${visible
            .map(
              (p) => `
            <a href="${esc(p.url)}" data-row class="relative z-10 w-full text-left py-3.5 px-2.5 flex flex-col gap-1.5 group">
              <div class="flex items-baseline justify-between gap-3">
                <h3 class="text-[0.9375rem] font-semibold tracking-[-0.015em] c-fg group-hover:opacity-75 transition-opacity truncate">${esc(
                  p.title,
                )}</h3>
                <span class="font-mono-ui text-[11.5px] c-faint tnum shrink-0">${esc(p.date)}</span>
              </div>
              <p class="text-[0.8125rem] c-muted leading-relaxed line-clamp-1">${esc(p.summary)}</p>
              <div class="flex items-center gap-2 font-mono-ui text-[11px] c-faint truncate">
                <span class="c-muted">${esc(p.category)}</span>
                ${
                  p.series
                    ? `<span>·</span><span class="c-muted truncate">${esc(p.series)}${
                        p.seriesOrder ? ` #${p.seriesOrder}` : ''
                      }</span>`
                    : ''
                }
                <span>·</span>
                <span class="tnum shrink-0">${p.readMin}m</span>
              </div>
            </a>`,
            )
            .join('')}
        </div>
      `;
      const wrap = resultsEl.querySelector<HTMLElement>('[data-row-wrap]');
      if (wrap) initRowHighlight(wrap);
    }

    if (paginationEl) {
      if (totalPages <= 1) {
        paginationEl.classList.add('hidden');
        paginationEl.classList.remove('flex');
        paginationEl.innerHTML = '';
      } else {
        paginationEl.classList.remove('hidden');
        paginationEl.classList.add('flex');
        paginationEl.innerHTML = `
          <button type="button" data-page-go="${safePage - 1}" ${
            safePage <= 1 ? 'disabled' : ''
          } aria-label="${esc(config.copy.prevPage)}" class="tactile w-8 h-8 rounded-full inline-flex items-center justify-center ${
            safePage <= 1
              ? 'opacity-30 cursor-not-allowed'
              : 'c-muted hover:c-fg hover:c-subtle cursor-pointer'
          }">${ICONS.chevronLeft}</button>
          ${Array.from({ length: totalPages }, (_, i) => i + 1)
            .map(
              (n) => `
            <button type="button" data-page-go="${n}" aria-current="${
              n === safePage ? 'page' : 'false'
            }" class="tactile w-8 h-8 rounded-full inline-flex items-center justify-center tnum cursor-pointer ${
              n === safePage
                ? 'optic-chip-selected font-semibold'
                : 'c-muted hover:c-fg hover:c-subtle'
            }">${n}</button>`,
            )
            .join('')}
          <button type="button" data-page-go="${safePage + 1}" ${
            safePage >= totalPages ? 'disabled' : ''
          } aria-label="${esc(config.copy.nextPage)}" class="tactile w-8 h-8 rounded-full inline-flex items-center justify-center ${
            safePage >= totalPages
              ? 'opacity-30 cursor-not-allowed'
              : 'c-muted hover:c-fg hover:c-subtle cursor-pointer'
          }">${ICONS.chevronRight}</button>
        `;
      }
    }
  };

  searchInput?.addEventListener('input', () => {
    state.query = searchInput.value;
    state.page = 1;
    render();
  });

  sortTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    setSortOpen(!state.sortOpen);
  });

  sortOptions.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sort = (btn.dataset.sortOption as SortKey) || 'newest';
      state.page = 1;
      setSortOpen(false);
      render();
    });
  });

  viewButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextView = btn.dataset.viewBtn as ViewMode;
      if (nextView && nextView !== state.view) {
        state.view = nextView;
        state.page = 1;
        render();
      }
    });
  });

  catBar?.addEventListener('click', (e) => {
    const pick = (e.target as HTMLElement).closest<HTMLElement>('[data-cat-pick]');
    if (pick) {
      state.category = pick.dataset.catPick ?? 'all';
      state.page = 1;
      render();
      return;
    }
    const expand = (e.target as HTMLElement).closest<HTMLElement>('[data-cat-expand]');
    if (expand) {
      state.catsExpanded = !state.catsExpanded;
      renderCategoryBar();
    }
  });

  seriesChip?.addEventListener('click', () => {
    state.series = null;
    state.page = 1;
    render();
  });

  resultsEl.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-reset-filters]')) {
      state.query = '';
      state.category = 'all';
      state.series = null;
      state.sort = 'newest';
      state.page = 1;
      if (searchInput) searchInput.value = '';
      render();
    }
  });

  paginationEl?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-page-go]');
    if (!btn || btn.disabled) return;
    state.page = Math.max(1, Number(btn.dataset.pageGo) || 1);
    render();
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.addEventListener('click', (e) => {
    if (state.sortOpen && sortRoot && !sortRoot.contains(e.target as Node)) {
      setSortOpen(false);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.sortOpen) {
      setSortOpen(false);
      sortTrigger?.focus();
    }
  });

  window.addEventListener(
    'resize',
    () => {
      if (catBar) renderCategoryBar();
    },
    { passive: true },
  );

  render();
}
