import { initExplorer, loadList, renderDatalists, renderExplorer, visiblePosts } from './explorer.js';
import { initMarkdownEditor } from './markdown.js';
import { initRemoteAndDelete, refreshRemote, updateRemoteButton } from './remote.js';
import { $, api, config, onBusyChange, run, setBusy, state, today, toast } from './state.js';

let selectSeq = 0;

function currentDoc() {
  return state.pair?.[state.lang] ?? null;
}

function readForm() {
  const order = $('f-order').value.trim();
  return {
    frontmatter: {
      title: $('f-title').value.trim(),
      summary: $('f-summary').value.trim(),
      category: $('f-category').value.trim(),
      date: $('f-date').value.trim(),
      series: $('f-series').value.trim(),
      seriesOrder: order ? Number(order) : undefined,
      tags: $('f-tags').value.split(',').map((s) => s.trim()).filter(Boolean),
      draft: currentDoc()?.frontmatter.draft ?? true,
    },
    content: $('f-body').value,
  };
}

function updateStats() {
  const text = $('f-body').value.replace(/```[\s\S]*?```/g, '').trim();
  const chars = text.replace(/\s+/g, '').length;
  $('md-stats').textContent = `${chars.toLocaleString()}자 · ${Math.max(1, Math.round(chars / 480))}m`;
}

function updateSyncButton() {
  const target = state.lang === 'ko' ? 'EN' : 'KO';
  const synced = Boolean(state.pair && state.pair.syncNeeded === false && !state.dirty);
  $('sync-label').textContent = synced ? `${target} 동기화됨` : `${target} 동기화`;
  $('sync-model').textContent = state.model || state.pair?.model || '';
  $('btn-sync').disabled = state.busy || !state.slug || synced;
}

function setDirty(flag) {
  state.dirty = flag;
  $('dirty-dot').hidden = !flag;
  updateSyncButton();
}

function fillForm() {
  const other = state.pair?.[state.lang === 'ko' ? 'en' : 'ko']?.frontmatter ?? {};
  const doc = currentDoc() ?? {
    frontmatter: {
      title: '',
      summary: '',
      category: other.category || '',
      date: other.date || today(),
      series: '',
      seriesOrder: other.seriesOrder,
      tags: other.tags || [],
      draft: true,
    },
    body: '',
  };
  const fm = doc.frontmatter;
  $('f-title').value = fm.title || '';
  $('f-summary').value = fm.summary || '';
  $('f-category').value = fm.category || '';
  $('f-date').value = fm.date || '';
  $('f-series').value = fm.series || '';
  $('f-order').value = fm.seriesOrder || '';
  $('f-tags').value = (fm.tags || []).join(', ');
  $('f-body').value = doc.body || '';
  $('draft-pill').textContent = !currentDoc() ? 'NEW' : fm.draft ? 'DRAFT' : 'LIVE';
  document.querySelectorAll('.lang-tab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === state.lang)));
  setDirty(false);
  updateStats();
  updateSyncButton();
  renderDatalists();
}

function updatePreview(bust = false) {
  const route = !state.slug ? '/' : state.lang === 'ko' ? `/posts/${state.slug}/` : `/en/posts/${state.slug}/`;
  $('preview-url').textContent = `${config.astroOrigin}${route}`;
  $('preview-frame').src = `${config.astroOrigin}${route}${bust ? `?t=${Date.now()}` : ''}`;
}

function showEditor(slug, message) {
  state.slug = slug;
  $('status-slug').textContent = slug ?? '';
  $('editor-wrap').hidden = !slug;
  $('editor-empty').hidden = Boolean(slug);
  if (!slug) {
    state.pair = null;
    $('editor-empty').textContent = message || '좌측에서 글을 선택하거나 새 글을 만들어 시작하세요.';
    setDirty(false);
  }
  setBusy(state.busy);
  updateRemoteButton();
}

async function selectPost(slug) {
  const seq = ++selectSeq;
  const pair = await api(`/api/post?slug=${encodeURIComponent(slug)}`);
  if (seq !== selectSeq) return;
  state.pair = pair;
  showEditor(slug);
  fillForm();
  renderExplorer();
  updatePreview();
}

async function save({ silent = false } = {}) {
  if (!state.slug) return true;
  const { frontmatter, content } = readForm();
  try {
    const res = await api('/api/post', {
      method: 'PUT',
      body: { slug: state.slug, lang: state.lang, frontmatter, content, baseHash: currentDoc()?.hash ?? null },
    });
    state.pair = res.pair;
  } catch (err) {
    if (err.status !== 409) throw err;
    if (confirm(`${err.message}\n\n[확인] 내 변경을 버리고 파일에서 다시 불러오기\n[취소] 편집 내용을 그대로 두기`)) {
      await selectPost(state.slug);
    }
    return false;
  }
  setDirty(false);
  $('draft-pill').textContent = currentDoc()?.frontmatter.draft ? 'DRAFT' : 'LIVE';
  await reloadAll();
  updatePreview(true);
  if (!silent) toast(`${state.lang.toUpperCase()} 저장 완료`);
  return true;
}

function openPost(slug) {
  if (slug === state.slug) return;
  run(async () => {
    if (state.dirty && !(await save({ silent: true }))) return;
    await selectPost(slug);
  });
}

async function reloadAll() {
  await loadList(updateSyncButton);
}

async function syncOtherLanguage() {
  if (!state.slug) return;
  toast(`${state.model || 'Gemini'} 번역 동기화 중…`);
  const { frontmatter, content } = readForm();
  const res = await api('/api/sync-lang', {
    method: 'POST',
    body: { slug: state.slug, sourceLang: state.lang, frontmatter, content, baseHash: currentDoc()?.hash ?? null },
  });
  state.pair = res.pair;
  setDirty(false);
  await reloadAll();
  const diagCount = res.translatedDiagrams?.length ?? 0;
  toast(
    `${state.lang.toUpperCase()} → ${res.targetLang.toUpperCase()} 동기화 완료${diagCount ? ` (다이어그램 ${diagCount}개 번역 포함)` : ''}`,
  );
}

async function publishCurrent() {
  $('pub-dialog').close();
  if (state.dirty && !(await save({ silent: true }))) return;
  toast(`검증 · 빌드 · ${config.siteHost} 푸시 중…`);
  const res = await api('/api/publish', { method: 'POST', body: { slug: state.slug } });
  state.pair = res.pair;
  fillForm();
  await reloadAll();
  refreshRemote({ fetch: false });
  toast(res.committed ? `발행 및 푸시 완료! 곧 ${config.siteHost}에 반영됩니다.` : '원격과 내용이 같아 올릴 것이 없습니다.');
}

// ── Init submodules ──
onBusyChange(updateSyncButton);
initExplorer({ openPost });
initMarkdownEditor({ setDirty, updateStats });
initRemoteAndDelete({ save, reloadAll, selectPost, showEditor, updatePreview });

// ── Editor & Topbar wiring ──
document.querySelector('.editor-scroll').addEventListener('input', (e) => {
  if (!e.target.matches('input, textarea')) return;
  setDirty(true);
  if (e.target.id === 'f-body') updateStats();
});

$('f-series').addEventListener('change', () => {
  const name = $('f-series').value.trim();
  if (!name || $('f-order').value.trim()) return;
  const key = state.lang === 'ko' ? 'seriesKo' : 'seriesEn';
  const orders = state.posts.filter((p) => p.slug !== state.slug && p[key] === name).map((p) => p.seriesOrder || 0);
  if (orders.length) {
    $('f-order').value = Math.max(...orders) + 1;
    setDirty(true);
  }
});

document.querySelector('.lang-tabs').addEventListener('click', (e) => {
  const lang = e.target.closest('[data-lang]')?.dataset.lang;
  if (!lang || !state.slug || lang === state.lang) return;
  run(async () => {
    if (state.dirty && !(await save({ silent: true }))) return;
    state.lang = lang;
    fillForm();
    updatePreview();
  });
});

$('btn-save').addEventListener('click', () => run(() => save()));
$('btn-sync').addEventListener('click', () => run(syncOtherLanguage));
$('btn-publish').addEventListener('click', () => $('pub-dialog').showModal());
$('p-confirm').addEventListener('click', () => run(publishCurrent));
$('btn-reload').addEventListener('click', () => updatePreview(true));
$('btn-open-tab').addEventListener('click', () => window.open($('preview-url').textContent, '_blank', 'noopener'));
$('btn-theme').addEventListener('click', () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
});
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) e.target.closest('dialog')?.close();
});

// ── New Post dialog ──
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function slugProblem(slug) {
  if (!slug) return '슬러그를 입력해 주세요.';
  if (!SLUG_RE.test(slug)) return '영문 소문자, 숫자, 하이픈(-)만 쓸 수 있습니다.';
  if (state.posts.some((p) => p.slug === slug)) return '이미 사용 중인 슬러그입니다.';
  return '';
}

$('btn-new').addEventListener('click', () => {
  $('new-form').reset();
  $('n-slug-hint').textContent = '';
  $('new-dialog').showModal();
});
$('n-slug').addEventListener('input', (e) => {
  $('n-slug-hint').textContent = e.target.value ? slugProblem(e.target.value.trim()) : '';
});
$('new-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const slug = $('n-slug').value.trim();
  const problem = slugProblem(slug);
  if (problem) {
    $('n-slug-hint').textContent = problem;
    $('n-slug').focus();
    return;
  }
  const series = $('n-series').value.trim();
  const orders = state.posts.filter((p) => series && p.seriesKo === series).map((p) => p.seriesOrder || 0);
  run(async () => {
    if (state.dirty && !(await save({ silent: true }))) return;
    await api('/api/posts', {
      method: 'POST',
      body: {
        slug,
        title: $('n-title').value,
        category: $('n-category').value,
        series,
        seriesOrder: orders.length ? Math.max(...orders) + 1 : undefined,
      },
    });
    $('new-dialog').close();
    state.lang = 'ko';
    await reloadAll();
    await selectPost(slug);
    toast('한영 초안 생성 완료');
  });
});

// ── Global shortcuts & focus sync ──
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    run(() => save());
  } else if (e.key === '/' && !e.target.closest('input, textarea, select, dialog')) {
    e.preventDefault();
    $('q').focus();
  }
});

window.addEventListener('beforeunload', (e) => {
  if (state.dirty) e.preventDefault();
});

let refreshing = false;
window.addEventListener('focus', async () => {
  if (refreshing || state.busy || document.querySelector('dialog[open]')) return;
  refreshing = true;
  try {
    await reloadAll();
    const slug = state.slug;
    if (!slug || state.busy) return;
    if (!state.posts.some((p) => p.slug === slug)) {
      showEditor(null, `"${slug}" 파일이 스튜디오 밖에서 삭제되었습니다.`);
      updatePreview();
      return;
    }
    if (state.dirty) return;
    const fresh = await api(`/api/post?slug=${encodeURIComponent(slug)}`);
    const changed = fresh.ko?.hash !== state.pair?.ko?.hash || fresh.en?.hash !== state.pair?.en?.hash;
    if (changed && slug === state.slug && !state.dirty && !state.busy) {
      state.pair = fresh;
      fillForm();
    }
  } catch {
    // Background refresh: next user action reports real errors.
  } finally {
    refreshing = false;
  }
});

// Adapt macOS ⌘ labels to Ctrl+ on Windows/Linux
if (!/Mac|iPhone|iPad|iPod/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent)) {
  const saveKbd = $('btn-save')?.querySelector('.mono');
  if (saveKbd) saveKbd.textContent = 'Ctrl+S';
  document.querySelectorAll('[title*="⌘"]').forEach((el) => {
    el.title = el.title.replaceAll('⌘⇧', 'Ctrl+Shift+').replaceAll('⌘', 'Ctrl+');
  });
  const bodyEl = $('f-body');
  if (bodyEl?.placeholder) bodyEl.placeholder = bodyEl.placeholder.replaceAll('⌘', 'Ctrl+');
}

run(async () => {
  await reloadAll();
  const first = visiblePosts()[0] ?? state.posts[0];
  if (first) await selectPost(first.slug);
  else showEditor(null);
});
refreshRemote({ fetch: true });
