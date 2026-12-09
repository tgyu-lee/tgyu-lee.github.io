export const config = window.__STUDIO_CONFIG__;
export const FILTER_KEY = 'studio.explorer.v1';
export const $ = (id) => document.getElementById(id);
export const today = () => new Date().toISOString().slice(0, 10);

export const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const titleOf = (p) => p.titleKo || p.titleEn || p.slug;

export const state = {
  posts: [],
  slug: null,
  lang: 'ko',
  pair: null,
  model: '',
  dirty: false,
  busy: false,
  remote: null,
  filter: { q: '', status: 'all', category: '', sort: 'newest', ...JSON.parse(localStorage.getItem(FILTER_KEY) || '{}'), q: '' },
};

let toastTimer;
export function toast(msg, { error = false } = {}) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('error', error);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), error ? 6000 : 2800);
}

export async function api(urlPath, { method = 'GET', body } = {}) {
  const res = await fetch(urlPath, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `요청 실패 (${res.status})`), { status: res.status });
  return data;
}

const busyListeners = new Set();
export function onBusyChange(fn) {
  busyListeners.add(fn);
}

export function setBusy(flag) {
  state.busy = flag;
  const noPost = !state.slug;
  $('btn-save').disabled = flag || noPost;
  $('btn-publish').disabled = flag || noPost;
  $('btn-delete').disabled = flag || noPost;
  $('btn-pull').disabled = flag;
  $('btn-pull-one').disabled = flag;
  for (const fn of busyListeners) fn();
}

/** Runs one user action at a time; errors become a toast instead of an unhandled rejection. */
export async function run(fn) {
  if (state.busy) return;
  setBusy(true);
  try {
    await fn();
  } catch (err) {
    toast(err.message, { error: true });
  } finally {
    setBusy(false);
  }
}
