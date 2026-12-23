/** Reading controls preserve the original code used by the copy button. */

const EXPLICIT_ERROR_LANGS = ['language-error', 'language-stderr', 'language-logcat'];
const DETECTABLE_LOG_LANGS = ['language-text', 'language-plaintext', 'language-log'];
const LOGCAT_ERROR_RE = /^([EF])(\s+)([A-Za-z0-9_.-]+:)(\s*)(.*)$/;
const QUALIFIED_EXCEPTION_RE = /\b(?:[a-z][a-z0-9_]*\.){1,}[A-Z][A-Za-z0-9_]*(?:Exception|Error)\b:?/g;
const ERROR_MARKER_RE = /(?:^|\n)\s*(?:\[error\]|FATAL EXCEPTION|Caused by:|ERROR:|Exception in thread\b)/i;
const STACK_FRAME_RE = /^(\s*at\s+)(.*?)(\([^()]+\))?$/;
const INLINE_TOKEN_RE = /`[^`]+`/g;

function appendBreakableText(parent, text) {
  const parts = text.split('.');
  parts.forEach((part, idx) => {
    if (idx > 0) {
      parent.appendChild(document.createTextNode('.'));
      parent.appendChild(document.createElement('wbr'));
    }
    if (part) {
      parent.appendChild(document.createTextNode(part));
    }
  });
}

function appendHighlightedText(parent, text, regex, className, breakAtDots = false) {
  let lastIndex = 0;
  let match;
  regex.lastIndex = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const span = document.createElement('span');
    span.className = className;
    if (breakAtDots) {
      appendBreakableText(span, match[0]);
    } else {
      span.textContent = match[0];
    }
    parent.appendChild(span);
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function formatErrorLogPre(pre) {
  const raw = pre.textContent;
  const lines = raw.split('\n');
  const frag = document.createDocumentFragment();

  lines.forEach((line, idx) => {
    if (idx > 0) {
      frag.appendChild(document.createTextNode('\n'));
    }
    if (line.length === 0) return;

    const logcatMatch = LOGCAT_ERROR_RE.exec(line);
    if (logcatMatch) {
      const [, level, ws1, tag, ws2, rest] = logcatMatch;
      const lineSpan = document.createElement('span');
      lineSpan.className = 'log-line log-line-head';

      const levelSpan = document.createElement('span');
      levelSpan.className = 'log-level';
      levelSpan.textContent = level;
      lineSpan.appendChild(levelSpan);
      lineSpan.appendChild(document.createTextNode(ws1));

      const tagSpan = document.createElement('span');
      tagSpan.className = 'log-tag';
      tagSpan.textContent = tag;
      lineSpan.appendChild(tagSpan);

      if (ws2) lineSpan.appendChild(document.createTextNode(ws2));
      if (rest) appendHighlightedText(lineSpan, rest, QUALIFIED_EXCEPTION_RE, 'log-exception', true);
      frag.appendChild(lineSpan);
      return;
    }

    const stackMatch = STACK_FRAME_RE.exec(line);
    if (stackMatch) {
      const [, prefix, symbol, location] = stackMatch;
      const lineSpan = document.createElement('span');
      lineSpan.className = 'log-line log-line-stack';
      lineSpan.appendChild(document.createTextNode(prefix));
      appendBreakableText(lineSpan, symbol);
      if (location) {
        lineSpan.appendChild(document.createElement('wbr'));
        const locSpan = document.createElement('span');
        locSpan.className = 'log-location';
        locSpan.textContent = location;
        lineSpan.appendChild(locSpan);
      }
      frag.appendChild(lineSpan);
      return;
    }

    const markerMatch = /^(\s*)(\[error\]|FATAL EXCEPTION:?|Caused by:|ERROR:|Exception in thread\b)(.*)$/i.exec(line);
    if (markerMatch) {
      const [, indent, marker, rest] = markerMatch;
      const lineSpan = document.createElement('span');
      lineSpan.className = 'log-line log-line-head';
      if (indent) lineSpan.appendChild(document.createTextNode(indent));

      const badge = document.createElement('span');
      badge.className = 'log-level';
      badge.textContent = marker;
      lineSpan.appendChild(badge);

      if (rest) appendHighlightedText(lineSpan, rest, QUALIFIED_EXCEPTION_RE, 'log-exception', true);
      frag.appendChild(lineSpan);
      return;
    }

    QUALIFIED_EXCEPTION_RE.lastIndex = 0;
    if (QUALIFIED_EXCEPTION_RE.test(line)) {
      const lineSpan = document.createElement('span');
      lineSpan.className = 'log-line log-line-head';
      appendHighlightedText(lineSpan, line, QUALIFIED_EXCEPTION_RE, 'log-exception', true);
      frag.appendChild(lineSpan);
      return;
    }

    const lineSpan = document.createElement('span');
    lineSpan.className = 'log-line log-line-message';
    appendHighlightedText(lineSpan, line, INLINE_TOKEN_RE, 'log-token');
    frag.appendChild(lineSpan);
  });

  pre.replaceChildren(frag);
}

function enhanceErrorLogs() {
  document.querySelectorAll('.content div[class^="language-"]').forEach((block) => {
    const isExplicit = EXPLICIT_ERROR_LANGS.some((cls) => block.classList.contains(cls));
    const isDetectable = DETECTABLE_LOG_LANGS.some((cls) => block.classList.contains(cls));
    if (!isExplicit && !isDetectable) return;

    const pre = block.querySelector('.rouge-code pre') || block.querySelector('.highlight pre');
    if (!pre) return;

    const raw = pre.textContent;
    const isLogcatError = block.classList.contains('language-logcat') || /^(?:E|F)\s+[A-Za-z0-9_.-]+:/m.test(raw);
    QUALIFIED_EXCEPTION_RE.lastIndex = 0;
    const hasException = QUALIFIED_EXCEPTION_RE.test(raw);
    const hasErrorMarker = ERROR_MARKER_RE.test(raw);

    if (!isExplicit && !isLogcatError && !hasException && !hasErrorMarker) return;

    block.classList.add('code-block-error', 'code-wrapped');
    block.setAttribute('data-error-log', 'true');

    const headerLabel = block.querySelector('.code-header > span[data-label-text]');
    if (headerLabel && !block.hasAttribute('file')) {
      headerLabel.setAttribute('data-label-text', isLogcatError ? 'Logcat · Error' : 'Error Log');
      const icon = headerLabel.querySelector('i');
      if (icon) {
        icon.className = 'fas fa-circle-exclamation fa-fw';
        icon.setAttribute('aria-hidden', 'true');
      }
    }

    formatErrorLogPre(pre);
  });
}

export function initReading() {
  enhanceErrorLogs();

  const regions = document.querySelectorAll('.content .table-wrapper, .content .highlight');
  const hints = new Map();
  function update(region) {
    const hint = hints.get(region);
    if (!hint) return;
    const overflowing = region.scrollWidth > region.clientWidth + 1;
    hint.hidden = !overflowing;
    if (overflowing) {
      region.tabIndex = 0;
      region.setAttribute('role', 'region');
      region.setAttribute('aria-label', region.classList.contains('highlight') ? '코드, 좌우로 스크롤' : '표, 좌우로 스크롤');
    } else {
      region.removeAttribute('tabindex');
      region.removeAttribute('role');
      region.removeAttribute('aria-label');
    }
  }
  const observer = new ResizeObserver((entries) => entries.forEach(({ target }) => update(target)));
  regions.forEach((region) => {
    if (region.closest('.language-mermaid')) return;
    const hint = document.createElement('span');
    hint.className = 'scroll-hint';
    hint.textContent = '좌우로 스크롤해서 볼 수 있습니다 ↔';
    region.after(hint);
    hints.set(region, hint);
    observer.observe(region);
    update(region);
  });
  document.querySelectorAll('.code-header').forEach((header) => {
    const block = header.parentElement;
    if (block.classList.contains('language-mermaid')) return;
    const isWrapped = block.classList.contains('code-wrapped');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-wrap';
    button.textContent = '줄바꿈';
    button.setAttribute('aria-label', '코드 줄바꿈, 줄번호 숨김');
    button.setAttribute('aria-pressed', String(isWrapped));
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', String(block.classList.toggle('code-wrapped')));
      update(block.querySelector('.highlight'));
    });
    header.insertBefore(button, header.querySelector('button'));
  });
  document.querySelectorAll('a.anchor').forEach((anchor) => {
    anchor.setAttribute('aria-label', `${anchor.parentElement.textContent.trim()} 링크`);
  });
}
