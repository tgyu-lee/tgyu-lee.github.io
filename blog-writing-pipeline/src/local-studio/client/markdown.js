import { $, api, state, toast } from './state.js';

export function initMarkdownEditor({ setDirty, updateStats }) {
  function insertTextUndoable(ta, text, selStartOffset, selEndOffset) {
    ta.focus();
    const start = ta.selectionStart;
    if (!document.execCommand('insertText', false, text)) {
      ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    }
    if (typeof selStartOffset === 'number') {
      ta.setSelectionRange(start + selStartOffset, start + (selEndOffset ?? selStartOffset));
    }
    setDirty(true);
    updateStats();
  }

  function wrapInline(ta, marker, placeholder) {
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const val = ta.value;
    const selected = val.slice(start, end);
    const mLen = marker.length;
    if (start >= mLen && val.slice(start - mLen, start) === marker && val.slice(end, end + mLen) === marker) {
      ta.setSelectionRange(start - mLen, end + mLen);
      insertTextUndoable(ta, selected, 0, selected.length);
      return;
    }
    const inner = selected || placeholder;
    insertTextUndoable(ta, `${marker}${inner}${marker}`, mLen, mLen + inner.length);
  }

  function selectedLines(ta) {
    const val = ta.value;
    const lineStart = val.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    const lineEndIdx = val.indexOf('\n', ta.selectionEnd);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    return { lineStart, lineEnd, block: val.slice(lineStart, lineEnd) };
  }

  function replaceLines(ta, mapLine) {
    const { lineStart, lineEnd, block } = selectedLines(ta);
    const updated = block.split('\n').map(mapLine).join('\n');
    ta.setSelectionRange(lineStart, lineEnd);
    insertTextUndoable(ta, updated, 0, updated.length);
  }

  const prefixLines = (ta, prefix) => replaceLines(ta, (l) => (l.startsWith(prefix) ? l.slice(prefix.length) : `${prefix}${l}`));

  function insertLink(ta) {
    const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (/^https?:\/\//i.test(selected.trim())) {
      insertTextUndoable(ta, `[링크 텍스트](${selected.trim()})`, 1, 7);
    } else {
      const label = selected || '텍스트';
      insertTextUndoable(ta, `[${label}](https://)`, label.length + 3, label.length + 11);
    }
  }

  async function uploadAsset(file) {
    if (!file || !state.slug) return;
    const isDiagram = /\.drawio(\.svg)?$/i.test(file.name || '') || file.type === 'image/svg+xml';
    toast(isDiagram ? 'Draw.io 다이어그램 처리 중…' : '이미지 업로드 중…');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('파일 읽기 실패'));
      reader.readAsDataURL(file);
    });
    const res = await api('/api/upload-image', {
      method: 'POST',
      body: { slug: state.slug, lang: state.lang, filename: file.name || 'paste.png', dataUrl },
    });
    const placeholder = res.kind === 'diagram' ? '다이어그램 설명' : '설명';
    insertTextUndoable($('f-body'), `![${placeholder}](${res.url})`, 2, 2 + placeholder.length);
    const warnText = res.warnings?.length ? `\n주의: ${res.warnings[0]}` : '';
    toast(`${res.kind === 'diagram' ? '다이어그램' : '이미지'} 저장 완료: ${res.url}${warnText}`);
  }

  const uploadSafely = (file) => uploadAsset(file).catch((err) => toast(err.message, { error: true }));

  function applyMdAction(action) {
    const ta = $('f-body');
    const sel = () => ta.value.slice(ta.selectionStart, ta.selectionEnd);
    switch (action) {
      case 'bold': return wrapInline(ta, '**', '굵은 텍스트');
      case 'italic': return wrapInline(ta, '*', '기울임');
      case 'code': return wrapInline(ta, '`', 'code');
      case 'link': return insertLink(ta);
      case 'h2': return prefixLines(ta, '## ');
      case 'h3': return prefixLines(ta, '### ');
      case 'quote': return prefixLines(ta, '> ');
      case 'codeblock': return insertTextUndoable(ta, `\`\`\`text\n${sel() || '코드를 입력하세요'}\n\`\`\``, 3, 7);
      case 'details': return insertTextUndoable(ta, `<details>\n<summary>원문 보기</summary>\n\n${sel() || '내용을 입력하세요'}\n\n</details>`, 19, 24);
      case 'compare':
        return insertTextUndoable(
          ta,
          `<div class="compare-grid">\n  <figure>\n    <figcaption>Before · 설명</figcaption>\n    <img src="/images/before.png" alt="Before" loading="lazy" />\n  </figure>\n  <figure>\n    <figcaption>After · 설명</figcaption>\n    <img src="/images/after.png" alt="After" loading="lazy" />\n  </figure>\n</div>`,
          43,
          55,
        );
      case 'image': return $('img-picker').click();
      case 'diagram': return $('diagram-picker').click();
    }
  }

  document.querySelector('.md-tools').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-md]');
    if (btn) applyMdAction(btn.dataset.md);
  });

  for (const pickerId of ['img-picker', 'diagram-picker']) {
    $(pickerId).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) await uploadSafely(file);
      e.target.value = '';
    });
  }

  $('f-body').addEventListener('paste', (e) => {
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
    const file = item?.getAsFile();
    if (!file) return;
    e.preventDefault();
    uploadSafely(file);
  });

  const bodyWrap = $('body-wrap');
  bodyWrap.addEventListener('dragover', (e) => {
    e.preventDefault();
    bodyWrap.classList.add('drag-over');
  });
  bodyWrap.addEventListener('dragleave', () => bodyWrap.classList.remove('drag-over'));
  bodyWrap.addEventListener('drop', (e) => {
    e.preventDefault();
    bodyWrap.classList.remove('drag-over');
    const file = [...(e.dataTransfer?.files || [])].find(
      (f) => f.type.startsWith('image/') || /\.drawio(\.svg)?$/i.test(f.name || ''),
    );
    if (file) uploadSafely(file);
  });

  $('f-body').addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const shortcut =
      mod &&
      (key === 'b'
        ? 'bold'
        : key === 'i'
          ? 'italic'
          : key === 'k'
            ? 'link'
            : key === 'e' || e.key === '`'
              ? 'code'
              : e.shiftKey && key === 'c'
                ? 'codeblock'
                : null);
    if (shortcut) {
      e.preventDefault();
      applyMdAction(shortcut);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.target;
      if (e.shiftKey) replaceLines(ta, (l) => l.replace(/^ {2}/, ''));
      else if (ta.selectionStart !== ta.selectionEnd) prefixLines(ta, '  ');
      else insertTextUndoable(ta, '  ', 2, 2);
    }
  });
}
