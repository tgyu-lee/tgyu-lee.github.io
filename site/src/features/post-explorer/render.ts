/**
 * DOM-free explorer templates. Shared by PostExplorer.astro (first paint, server-rendered)
 * and controller.ts (every later re-render), so both always produce identical markup.
 */
import { ICONS } from '@features/icons';
import type { CategoryStat, PostSummary } from '@features/posts';

export type SortKey = 'newest' | 'oldest' | 'title';
export type ViewMode = 'list' | 'panel';

export interface ExplorerConfig {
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
    sortTitle: string;
    prevPage: string;
    nextPage: string;
  };
}

export interface ExplorerState {
  query: string;
  category: string;
  series: string | null;
  sort: SortKey;
  view: ViewMode;
  catsExpanded: boolean;
  page: number;
}

export interface ExplorerPage {
  visible: PostSummary[];
  page: number;
  totalPages: number;
}

/** Category chips shown before "+N": 3 on mobile, 4 from the sm breakpoint (640px). */
export const CATEGORY_CAP_MOBILE = 3;
export const CATEGORY_CAP_DESKTOP = 4;

const HOME_LIMIT = 5;
const PAGE_SIZE: Record<ViewMode, number> = { panel: 6, list: 8 };

export const esc = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function initialState(mode: ExplorerConfig['mode']): ExplorerState {
  return {
    query: '',
    category: 'all',
    series: null,
    sort: 'newest',
    view: mode === 'home' ? 'list' : 'panel',
    catsExpanded: false,
    page: 1,
  };
}

function filterPosts(config: ExplorerConfig, state: ExplorerState): PostSummary[] {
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
    return a.title.localeCompare(b.title);
  });
}

export function computePage(config: ExplorerConfig, state: ExplorerState): ExplorerPage {
  const filtered = filterPosts(config, state);
  if (config.mode === 'home') {
    return { visible: filtered.slice(0, HOME_LIMIT), page: 1, totalPages: 1 };
  }
  const pageSize = PAGE_SIZE[state.view];
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(state.page, totalPages);
  const start = (page - 1) * pageSize;
  return { visible: filtered.slice(start, start + pageSize), page, totalPages };
}

export function renderCategoryBar(config: ExplorerConfig, state: ExplorerState, cap: number): string {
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

  return [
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
}

const renderCard = (p: PostSummary): string => `
    <a href="${esc(p.url)}" class="tactile post-card text-left rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3">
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
        <h3 class="text-[0.9375rem] font-semibold tracking-[-0.02em] leading-snug c-fg balance">${esc(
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

export function renderResults(config: ExplorerConfig, state: ExplorerState, visible: PostSummary[]): string {
  if (visible.length === 0) {
    return `
        <div class="optic-panel rounded-2xl py-12 text-center space-y-2.5">
          <p class="text-xs c-muted">${esc(config.copy.noResults)}</p>
          <button type="button" data-reset-filters class="tactile text-xs px-3 py-1.5 rounded-full border c-border c-solid c-fg cursor-pointer">
            ${esc(config.copy.clear)}
          </button>
        </div>
      `;
  }

  if (state.view === 'panel') {
    return `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          ${visible.map(renderCard).join('')}
        </div>
      `;
  }

  if (config.mode === 'home') {
    return `
        <div data-row-wrap class="optic-panel relative rounded-2xl p-1">
          <div class="row-highlight" aria-hidden="true"></div>
          <div class="divide-y divide-[var(--c-border)]">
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
  }

  return `
        <div data-row-wrap="flat" class="relative">
          <div class="row-highlight" aria-hidden="true"></div>
          <div>
            ${visible
              .map(
                (p) => `
              <a href="${esc(p.url)}" data-row class="relative z-10 w-full text-left py-3.5 px-3 flex flex-col gap-1.5">
                <div class="flex items-baseline justify-between gap-3">
                  <h3 class="text-[0.9375rem] font-semibold tracking-[-0.015em] c-fg truncate">${esc(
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
        </div>
      `;
}

/** Empty string when everything fits on one page (the nav is then hidden). */
export function renderPagination(config: ExplorerConfig, { page, totalPages }: ExplorerPage): string {
  if (totalPages <= 1) return '';
  return `
          <button type="button" data-page-go="${page - 1}" ${
            page <= 1 ? 'disabled' : ''
          } aria-label="${esc(config.copy.prevPage)}" class="tactile w-8 h-8 rounded-full inline-flex items-center justify-center ${
            page <= 1
              ? 'opacity-30 cursor-not-allowed'
              : 'c-muted hover:c-fg hover:c-subtle cursor-pointer'
          }">${ICONS.chevronLeft}</button>
          ${Array.from({ length: totalPages }, (_, i) => i + 1)
            .map(
              (n) => `
            <button type="button" data-page-go="${n}" aria-current="${
              n === page ? 'page' : 'false'
            }" class="tactile w-8 h-8 rounded-full inline-flex items-center justify-center tnum cursor-pointer ${
              n === page
                ? 'optic-chip-selected font-semibold'
                : 'c-muted hover:c-fg hover:c-subtle'
            }">${n}</button>`,
            )
            .join('')}
          <button type="button" data-page-go="${page + 1}" ${
            page >= totalPages ? 'disabled' : ''
          } aria-label="${esc(config.copy.nextPage)}" class="tactile w-8 h-8 rounded-full inline-flex items-center justify-center ${
            page >= totalPages
              ? 'opacity-30 cursor-not-allowed'
              : 'c-muted hover:c-fg hover:c-subtle cursor-pointer'
          }">${ICONS.chevronRight}</button>
        `;
}
