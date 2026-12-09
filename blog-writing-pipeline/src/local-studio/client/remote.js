import { $, api, config, escapeHtml, onBusyChange, run, state, titleOf, toast } from './state.js';

const PULL_LABEL = {
  update: ['원격 변경', ''],
  'remote-only': ['원격에만 있음', ''],
  conflict: ['충돌', '로컬과 원격이 둘 다 바뀌었습니다. 가져오면 로컬본은 temp/pull-backups/ 에 백업됩니다.'],
  ahead: ['로컬이 최신', '아직 push 하지 않은 로컬 수정이 있습니다. 가져오면 로컬본은 temp/pull-backups/ 에 백업됩니다.'],
  same: ['원격과 같음', ''],
};

let pullOnly = null;

export function updateRemoteButton() {
  const remotePost = state.remote?.posts.find((p) => p.slug === state.slug);
  $('btn-pull-one').hidden = !remotePost;
}

export async function refreshRemote({ fetch = true } = {}) {
  try {
    state.remote = await api(`/api/remote?fetch=${fetch ? 1 : 0}`);
  } catch {
    state.remote = null;
  }
  updateRemoteButton();
  return state.remote;
}

function pullCandidates() {
  const posts = state.remote?.posts ?? [];
  return pullOnly ? posts.filter((p) => p.slug === pullOnly) : posts.filter((p) => p.status !== 'same' && p.status !== 'ahead');
}

function selectedPullSlugs() {
  return [...$('pull-list').querySelectorAll('input:checked')].map((i) => i.value);
}

export function updatePullSubmit() {
  const n = selectedPullSlugs().length;
  $('pull-submit').disabled = n === 0 || state.busy;
  $('pull-submit').textContent = n ? `${n}개 가져오기` : '가져오기';
}

function renderPullList(selectedSlugs) {
  const posts = pullCandidates();
  const titles = new Map(state.posts.map((p) => [p.slug, titleOf(p)]));
  $('pull-ref').textContent = state.remote ? `${config.gitRef} @ ${state.remote.remoteSha.slice(0, 7)}` : '';
  $('pull-bulk').hidden = Boolean(pullOnly);

  if (posts.length === 0) {
    $('pull-list').innerHTML = `<div class="list-empty">가져올 글이 없습니다. 원격과 로컬이 같습니다.</div>`;
  } else {
    $('pull-list').innerHTML = posts
      .map((p) => {
        const [label, note] = PULL_LABEL[p.status];
        const disabled = p.status === 'same';
        return `<label class="pull-row">
          <input type="checkbox" value="${p.slug}" ${selectedSlugs.has(p.slug) && !disabled ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
          <span><span class="t">${escapeHtml(titles.get(p.slug) ?? p.slug)}</span><br /><span class="s mono">${p.slug} · ${p.files.map((f) => f.lang.toUpperCase()).join('·')}</span>${note ? `<div class="note">${note}</div>` : ''}</span>
          <span class="badge ${p.status === 'conflict' || p.status === 'ahead' ? 'warn' : ''}">${label}</span>
        </label>`;
      })
      .join('');
  }

  const hidden = (state.remote?.posts.length ?? 0) - posts.length;
  $('pull-summary').textContent =
    !pullOnly && hidden > 0 ? `원격과 같거나 로컬이 더 최신인 글 ${hidden}개는 목록에서 뺐습니다.` : '';
  updatePullSubmit();
}

export function initRemoteAndDelete({ save, reloadAll, selectPost, showEditor, updatePreview }) {
  onBusyChange(updatePullSubmit);

  function openDelete() {
    if (!state.slug) return;
    const post = state.posts.find((p) => p.slug === state.slug);
    $('del-title').textContent = post ? titleOf(post) : state.slug;
    $('del-slug').textContent = state.slug;
    $('del-live').hidden = !post || post.draft;
    $('del-unpublish').checked = false;
    $('del-confirm').value = '';
    $('del-submit').disabled = true;
    $('del-dialog').showModal();
    $('del-confirm').focus();
  }

  $('del-confirm').addEventListener('input', (e) => {
    $('del-submit').disabled = e.target.value.trim() !== state.slug;
  });

  $('del-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const slug = state.slug;
    const typed = $('del-confirm').value.trim();
    if (typed !== slug) return;
    const unpublish = !$('del-live').hidden && $('del-unpublish').checked;
    run(async () => {
      const res = await api('/api/post', { method: 'DELETE', body: { slug, confirm: typed, unpublish } });
      $('del-dialog').close();
      showEditor(null, `"${slug}" 를 삭제했습니다.`);
      await reloadAll();
      updatePreview();
      refreshRemote({ fetch: false });
      toast(res.pushed ? `삭제하고 사이트에서 내렸습니다 (푸시 완료): ${slug}` : `삭제했습니다: ${slug}`);
    });
  });

  async function openPull(slug = null) {
    pullOnly = slug;
    run(async () => {
      if (state.dirty && !(await save({ silent: true }))) return;
      $('pull-list').innerHTML = `<div class="list-empty">${escapeHtml(config.gitRef)} 을 확인하는 중…</div>`;
      $('pull-summary').textContent = '';
      $('pull-submit').disabled = true;
      $('pull-dialog').showModal();
      await refreshRemote({ fetch: true });
      if (!state.remote) throw new Error('원격 저장소를 확인하지 못했습니다 (네트워크나 git 인증을 확인해 주세요).');
      const defaults = pullOnly
        ? new Set(state.remote.posts.filter((p) => p.slug === pullOnly && p.status !== 'same').map((p) => p.slug))
        : new Set(state.remote.posts.filter((p) => p.status === 'update').map((p) => p.slug));
      renderPullList(defaults);
    });
  }

  $('pull-list').addEventListener('change', updatePullSubmit);
  $('pull-bulk').addEventListener('click', (e) => {
    const mode = e.target.closest('[data-bulk]')?.dataset.bulk;
    if (!mode) return;
    const take = { both: ['update'], all: ['update', 'remote-only'], none: [] }[mode];
    const statusOf = new Map(pullCandidates().map((p) => [p.slug, p.status]));
    $('pull-list').querySelectorAll('input[type=checkbox]').forEach((input) => {
      input.checked = take.includes(statusOf.get(input.value));
    });
    updatePullSubmit();
  });

  $('pull-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const slugs = selectedPullSlugs();
    if (slugs.length === 0) return;
    run(async () => {
      const res = await api('/api/remote/pull', { method: 'POST', body: { slugs, expectSha: state.remote.remoteSha } });
      $('pull-dialog').close();
      await reloadAll();
      await refreshRemote({ fetch: false });
      if (state.slug && res.pulled.includes(state.slug)) await selectPost(state.slug);
      const backup = res.backups.length ? `\n로컬본 백업 ${res.backups.length}개: temp/pull-backups/` : '';
      toast(`${res.pulled.length}개 글을 원격 버전으로 가져왔습니다${res.images ? ` (이미지 ${res.images}개)` : ''}.${backup}`);
    });
  });

  $('btn-delete').addEventListener('click', openDelete);
  $('btn-pull').addEventListener('click', () => openPull());
  $('btn-pull-one').addEventListener('click', () => openPull(state.slug));
}
