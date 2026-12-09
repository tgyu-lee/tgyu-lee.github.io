import { $, api, escapeHtml, FILTER_KEY, state, titleOf } from './state.js';

const STATUS_TABS = [
  ['all', '전체', () => true],
  ['draft', '초안', (p) => p.draft && p.hasKo && p.hasEn],
  ['live', '발행', (p) => !p.draft],
  ['missing', '짝 누락', (p) => !p.hasKo || !p.hasEn],
];

const SORTS = {
  newest: (a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt,
  oldest: (a, b) => a.date.localeCompare(b.date) || a.updatedAt - b.updatedAt,
  title: (a, b) => titleOf(a).localeCompare(titleOf(b), 'ko'),
  updated: (a, b) => b.updatedAt - a.updatedAt,
};

function saveFilter() {
  const { status, category, sort } = state.filter;
  localStorage.setItem(FILTER_KEY, JSON.stringify({ status, category, sort }));
}

export function visiblePosts() {
  const { q, status, category, sort } = state.filter;
  const tokens = q.toLowerCase().normalize('NFC').split(/\s+/).filter(Boolean);
  const statusTest = STATUS_TABS.find(([key]) => key === status)?.[2] ?? (() => true);
  return state.posts
    .filter((p) => statusTest(p) && (!category || p.category === category) && tokens.every((t) => p.haystack.includes(t)))
    .sort(SORTS[sort] ?? SORTS.newest);
}

export function renderExplorer() {
  const { status, category, q } = state.filter;
  $('status-seg').innerHTML = STATUS_TABS.map(([key, label, test]) =>
    `<button type="button" data-status="${key}" aria-pressed="${status === key}">${label} <span class="n mono">${state.posts.filter(test).length}</span></button>`,
  ).join('');

  const counts = new Map();
  for (const p of state.posts) if (p.category) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  const cats = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  $('category-chips').innerHTML =
    cats.length < 1
      ? ''
      : [
          `<button type="button" class="chip" data-category="" aria-pressed="${!category}">전체 주제</button>`,
          ...cats.map(
            ([name, n]) =>
              `<button type="button" class="chip" data-category="${escapeHtml(name)}" aria-pressed="${category === name}">${escapeHtml(name)} <span class="n mono">${n}</span></button>`,
          ),
        ].join('');
  $('sort').value = state.filter.sort;

  const posts = visiblePosts();
  $('list-count').textContent = posts.length === state.posts.length ? `${posts.length}` : `${posts.length}/${state.posts.length}`;
  const filtered = q || category || status !== 'all';
  $('filter-summary').innerHTML = filtered ? `<button type="button" class="btn btn-sm" data-clear-filters>필터 지우기</button>` : '';

  if (posts.length === 0) {
    $('post-list').innerHTML =
      state.posts.length === 0
        ? `<div class="list-empty">글이 없습니다</div>`
        : `<div class="list-empty">조건에 맞는 글이 없습니다<button type="button" class="btn btn-sm" data-clear-filters>필터 지우기</button></div>`;
    return;
  }

  $('post-list').innerHTML = posts
    .map((p) => {
      const missing = !p.hasKo ? 'KO 없음' : !p.hasEn ? 'EN 없음' : '';
      const series = p.seriesKo ? ` · ${p.seriesKo}${p.seriesOrder ? ` #${p.seriesOrder}` : ''}` : '';
      return `<button type="button" class="post-item" data-slug="${p.slug}" aria-current="${p.slug === state.slug}" title="${escapeHtml(titleOf(p))}">
        <span class="post-item-title">${escapeHtml(titleOf(p))}</span>
        <span class="post-item-slug mono">${p.slug}</span>
        <span class="post-item-meta mono">
          <span>${escapeHtml(p.date)} · ${escapeHtml(p.category || '-')}${escapeHtml(series)}</span>
          <span class="post-item-badges">${missing ? `<span class="badge warn">${missing}</span>` : ''}<span class="badge">${p.draft ? 'DRAFT' : 'LIVE'}</span></span>
        </span>
      </button>`;
    })
    .join('');
}

export function renderDatalists() {
  const uniq = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  const options = (values) => uniq(values).map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  $('dl-category').innerHTML = options(state.posts.map((p) => p.category));
  $('dl-series').innerHTML = options(state.posts.map((p) => (state.lang === 'ko' ? p.seriesKo : p.seriesEn)));
  $('dl-series-ko').innerHTML = options(state.posts.map((p) => p.seriesKo));
}

export async function loadList(onLoaded) {
  const data = await api('/api/posts');
  state.posts = data.posts.map((p) => ({
    ...p,
    haystack: [p.titleKo, p.titleEn, p.slug, p.summaryKo, p.summaryEn, p.category, p.seriesKo, p.seriesEn, ...p.tags]
      .join(' ')
      .toLowerCase()
      .normalize('NFC'),
  }));
  if (data.model) state.model = data.model;
  renderExplorer();
  renderDatalists();
  if (onLoaded) onLoaded();
}

export function initExplorer({ openPost }) {
  $('q').addEventListener('input', (e) => {
    state.filter.q = e.target.value;
    renderExplorer();
  });

  $('q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = visiblePosts()[0];
      if (first) openPost(first.slug);
    }
    if (e.key === 'Escape') {
      e.target.value = '';
      state.filter.q = '';
      renderExplorer();
    }
  });

  $('sort').addEventListener('change', (e) => {
    state.filter.sort = e.target.value;
    saveFilter();
    renderExplorer();
  });

  document.querySelector('.sidebar').addEventListener('click', (e) => {
    const t = e.target.closest('[data-status],[data-category],[data-slug],[data-clear-filters]');
    if (!t) return;
    if (t.dataset.slug) return openPost(t.dataset.slug);
    if ('clearFilters' in t.dataset) {
      state.filter = { ...state.filter, q: '', status: 'all', category: '' };
      $('q').value = '';
    } else if (t.dataset.status) {
      state.filter.status = t.dataset.status;
    } else {
      state.filter.category = state.filter.category === t.dataset.category ? '' : t.dataset.category;
    }
    saveFilter();
    renderExplorer();
  });
}
