import { initRowHighlight, syncGlideGroup } from '@features/optical-glass/ui-motion';
import {
  CATEGORY_CAP_DESKTOP,
  CATEGORY_CAP_MOBILE,
  computePage,
  initialState,
  renderCategoryBar,
  renderPagination,
  renderResults,
  type ExplorerConfig,
  type SortKey,
  type ViewMode,
} from './render';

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
  const state = { ...initialState(config.mode), sortOpen: false };
  if (config.mode === 'blog') {
    state.query = params.get('q') ?? '';
    state.category = params.get('category') ?? 'all';
    state.series = params.get('series');
  }

  if (searchInput && state.query) {
    searchInput.value = state.query;
  }

  const sortLabels: Record<SortKey, string> = {
    newest: config.copy.sortNewest,
    oldest: config.copy.sortOldest,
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

  const wideQuery = window.matchMedia('(min-width: 640px)');
  const renderCatBar = (): void => {
    if (!catBar) return;
    const cap = wideQuery.matches ? CATEGORY_CAP_DESKTOP : CATEGORY_CAP_MOBILE;
    catBar.innerHTML = renderCategoryBar(config, state, cap);
  };

  const render = (): void => {
    syncSortUi();
    syncViewUi();
    renderCatBar();
    syncUrl();

    if (seriesChip && seriesChipLabel) {
      seriesChipLabel.textContent = state.series ?? '';
      seriesChip.classList.toggle('hidden', !state.series);
      seriesChip.classList.toggle('inline-flex', Boolean(state.series));
    }

    const pageInfo = computePage(config, state);
    state.page = pageInfo.page;
    resultsEl.innerHTML = renderResults(config, state, pageInfo.visible);
    const wrap = resultsEl.querySelector<HTMLElement>('[data-row-wrap]');
    if (wrap) initRowHighlight(wrap);

    if (paginationEl) {
      const html = renderPagination(config, pageInfo);
      paginationEl.innerHTML = html;
      paginationEl.classList.toggle('hidden', !html);
      paginationEl.classList.toggle('flex', Boolean(html));
    }

    delete root.dataset.pending;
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
      renderCatBar();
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

  wideQuery.addEventListener('change', renderCatBar);

  render();
}
