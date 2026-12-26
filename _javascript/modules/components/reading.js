/** Reading controls preserve the original code used by the copy button & AI Markdown export. */

const EXPLICIT_ERROR_LANGS = [
  'language-error',
  'language-stderr',
  'language-logcat'
];
const DETECTABLE_LOG_LANGS = [
  'language-text',
  'language-plaintext',
  'language-log'
];
const LOGCAT_ERROR_RE = /^([EF])(\s+)([A-Za-z0-9_.-]+:)(\s*)(.*)$/;
const QUALIFIED_EXCEPTION_RE =
  /\b(?:[a-z][a-z0-9_]*\.){1,}[A-Z][A-Za-z0-9_]*(?:Exception|Error)\b:?/g;
const ERROR_MARKER_RE =
  /(?:^|\n)\s*(?:\[error\]|FATAL EXCEPTION|Caused by:|ERROR:|Exception in thread\b)/i;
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

function appendHighlightedText(
  parent,
  text,
  regex,
  className,
  breakAtDots = false
) {
  let lastIndex = 0;
  let match;
  regex.lastIndex = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(
        document.createTextNode(text.slice(lastIndex, match.index))
      );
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
      if (rest) {
        appendHighlightedText(
          lineSpan,
          rest,
          QUALIFIED_EXCEPTION_RE,
          'log-exception',
          true
        );
      }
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

    const markerMatch =
      /^(\s*)(\[error\]|FATAL EXCEPTION:?|Caused by:|ERROR:|Exception in thread\b)(.*)$/i.exec(
        line
      );
    if (markerMatch) {
      const [, indent, marker, rest] = markerMatch;
      const lineSpan = document.createElement('span');
      lineSpan.className = 'log-line log-line-head';
      if (indent) lineSpan.appendChild(document.createTextNode(indent));

      const badge = document.createElement('span');
      badge.className = 'log-level';
      badge.textContent = marker;
      lineSpan.appendChild(badge);

      if (rest) {
        appendHighlightedText(
          lineSpan,
          rest,
          QUALIFIED_EXCEPTION_RE,
          'log-exception',
          true
        );
      }
      frag.appendChild(lineSpan);
      return;
    }

    QUALIFIED_EXCEPTION_RE.lastIndex = 0;
    if (QUALIFIED_EXCEPTION_RE.test(line)) {
      const lineSpan = document.createElement('span');
      lineSpan.className = 'log-line log-line-head';
      appendHighlightedText(
        lineSpan,
        line,
        QUALIFIED_EXCEPTION_RE,
        'log-exception',
        true
      );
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
  document
    .querySelectorAll('.content div[class^="language-"]')
    .forEach((block) => {
      const isExplicit = EXPLICIT_ERROR_LANGS.some((cls) =>
        block.classList.contains(cls)
      );
      const isDetectable = DETECTABLE_LOG_LANGS.some((cls) =>
        block.classList.contains(cls)
      );
      if (!isExplicit && !isDetectable) return;

      const pre =
        block.querySelector('.rouge-code pre') ||
        block.querySelector('.highlight pre');
      if (!pre) return;

      const raw = pre.textContent;
      const isLogcatError =
        block.classList.contains('language-logcat') ||
        /^(?:E|F)\s+[A-Za-z0-9_.-]+:/m.test(raw);
      QUALIFIED_EXCEPTION_RE.lastIndex = 0;
      const hasException = QUALIFIED_EXCEPTION_RE.test(raw);
      const hasErrorMarker = ERROR_MARKER_RE.test(raw);

      if (!isExplicit && !isLogcatError && !hasException && !hasErrorMarker) {
        return;
      }

      block.classList.add('code-block-error', 'code-wrapped');
      block.setAttribute('data-error-log', 'true');

      const headerLabel = block.querySelector(
        '.code-header > span[data-label-text]'
      );
      if (headerLabel && !block.hasAttribute('file')) {
        headerLabel.setAttribute(
          'data-label-text',
          isLogcatError ? 'Logcat · Error' : 'Error Log'
        );
        const icon = headerLabel.querySelector('i');
        if (icon) {
          icon.className = 'fas fa-circle-exclamation fa-fw';
          icon.setAttribute('aria-hidden', 'true');
        }
      }

      formatErrorLogPre(pre);
    });
}

function serializeInline(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }
  const tag = node.tagName;
  if (tag === 'A') {
    if (node.classList.contains('anchor')) return '';
    const label = [...node.childNodes].map(serializeInline).join('').trim();
    const href = node.getAttribute('href') || '';
    if (!label) return '';
    return href ? `[${label}](${node.href || href})` : label;
  }
  if (tag === 'CODE') {
    return `\`${node.textContent}\``;
  }
  if (tag === 'STRONG' || tag === 'B') {
    return `**${[...node.childNodes].map(serializeInline).join('')}**`;
  }
  if (tag === 'EM' || tag === 'I') {
    const inner = [...node.childNodes].map(serializeInline).join('');
    return inner ? `*${inner}*` : '';
  }
  if (tag === 'BR') {
    return '\n';
  }
  if (tag === 'IMG') {
    const alt = node.getAttribute('alt') || 'image';
    const src = node.src || node.getAttribute('src') || '';
    return src ? `![${alt}](${src})` : '';
  }
  return [...node.childNodes].map(serializeInline).join('');
}

function serializeTable(wrapper) {
  const rows = [...wrapper.querySelectorAll('tr')];
  if (!rows.length) return '';
  const matrix = rows.map((tr) =>
    [...tr.querySelectorAll('th, td')].map((cell) =>
      serializeInline(cell).replace(/\s+/g, ' ').trim()
    )
  );
  const header = matrix[0];
  if (!header || !header.length) return '';
  const divider = header.map(() => '---');
  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${divider.join(' | ')} |`,
    ...matrix.slice(1).map((r) => `| ${r.join(' | ')} |`)
  ];
  return lines.join('\n');
}

function extractArticleMarkdown() {
  const article = document.querySelector('main > article');
  const content = article?.querySelector('.content');
  if (!article || !content) return '';

  const title =
    article.querySelector('header h1')?.textContent.trim() || document.title;
  const desc = article.querySelector('.post-desc')?.textContent.trim() || '';
  const out = [`# ${title}`, '', `> 출처: ${window.location.href}`];
  if (desc) {
    out.push(`> 요약: ${desc}`);
  }
  out.push('');

  [...content.children].forEach((el) => {
    if (el.hidden || el.classList.contains('scroll-hint')) return;
    const tag = el.tagName;

    if (/^H[2-5]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const text = [...el.childNodes].map(serializeInline).join('').trim();
      out.push(`${'#'.repeat(level)} ${text}`, '');
      return;
    }

    if (tag === 'P') {
      const text = serializeInline(el).trim();
      if (text) out.push(text, '');
      return;
    }

    if (tag === 'UL' || tag === 'OL') {
      const ordered = tag === 'OL';
      [...el.children].forEach((li, idx) => {
        const prefix = ordered ? `${idx + 1}. ` : '- ';
        const text = serializeInline(li).replace(/\n+/g, ' ').trim();
        if (text) out.push(`${prefix}${text}`);
      });
      out.push('');
      return;
    }

    if (tag === 'BLOCKQUOTE') {
      const text = el.innerText
        .trim()
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
      if (text) out.push(text, '');
      return;
    }

    if (el.classList.contains('table-wrapper')) {
      const mdTable = serializeTable(el);
      if (mdTable) out.push(mdTable, '');
      return;
    }

    if (el.classList.contains('diagram-figure')) {
      const src = el.dataset.mermaidSource;
      if (src) {
        out.push('```mermaid', src, '```', '');
      }
      return;
    }

    if (tag === 'PRE' && el.querySelector('.language-mermaid')) {
      return;
    }

    if (
      [...el.classList].some((c) => c.startsWith('language-')) ||
      el.classList.contains('highlighter-rouge')
    ) {
      const langClass =
        [...el.classList].find((c) => c.startsWith('language-')) || '';
      const lang = langClass
        .replace('language-', '')
        .replace('plaintext', 'text');
      const codeNode =
        el.querySelector('.rouge-code pre') ||
        el.querySelector('pre code') ||
        el.querySelector('pre');
      if (codeNode) {
        const fileAttr = el.getAttribute('file');
        const headerComment = fileAttr ? `// File: ${fileAttr}\n` : '';
        out.push(
          `\`\`\`${lang}`,
          `${headerComment}${codeNode.textContent.replace(/\n$/, '')}`,
          '```',
          ''
        );
      }
    }
  });

  return out.join('\n').trim() + '\n';
}

function legacyCopy(text) {
  const previousFocus = document.activeElement;
  const field = Object.assign(document.createElement('textarea'), {
    value: text
  });
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

function initCopyMarkdown() {
  const buttons = document.querySelectorAll('[data-copy-markdown]');
  if (!buttons.length) return;

  const timers = new WeakMap();
  let lastAnnouncement = '';

  function report(btn, ok) {
    const tip = btn.nextElementSibling;
    const icon = btn.querySelector('i');
    const labelSpan = btn.querySelector('span');
    clearTimeout(timers.get(btn));
    btn.removeAttribute('data-copied');
    btn.removeAttribute('data-failed');

    let message = ok ? 'Markdown 복사됨' : '복사 실패';
    if (message === lastAnnouncement) {
      message += '\u00A0';
    }
    lastAnnouncement = message;

    if (icon) {
      icon.className = ok ? 'fas fa-check' : 'fas fa-triangle-exclamation';
    }
    if (labelSpan) {
      labelSpan.textContent = ok ? '복사됨!' : '복사 실패';
    }
    if (tip) {
      tip.textContent = '';
      requestAnimationFrame(() => {
        tip.textContent = message;
      });
    }
    btn.setAttribute(ok ? 'data-copied' : 'data-failed', '');

    timers.set(
      btn,
      setTimeout(() => {
        btn.removeAttribute('data-copied');
        btn.removeAttribute('data-failed');
        if (icon) icon.className = 'far fa-copy';
        if (labelSpan) labelSpan.textContent = 'Markdown 복사';
        if (tip) tip.textContent = '';
      }, 2000)
    );
  }

  buttons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const md = extractArticleMarkdown();
      if (!md) return;
      try {
        await navigator.clipboard.writeText(md);
        report(btn, true);
      } catch {
        if (legacyCopy(md)) {
          report(btn, true);
        } else {
          report(btn, false);
        }
      }
    });
  });
}

function initReadingProgress() {
  const content = document.querySelector('.layout-post main > article .content');
  if (!content) return;

  const headings = [...content.querySelectorAll('h2[id]')];
  if (headings.length < 4) return;

  const storageKey = `kez-read-pos:${window.location.pathname}`;
  const getScrollRatio = () => {
    const rect = content.getBoundingClientRect();
    const total = Math.max(content.offsetHeight, 1);
    const read = Math.max(0, -rect.top);
    return read / total;
  };

  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
  } catch {
    saved = null;
  }

  if (
    saved &&
    saved.id &&
    saved.label &&
    window.scrollY < 120 &&
    !window.location.hash
  ) {
    const target = document.getElementById(saved.id);
    if (target) {
      const toast = document.createElement('aside');
      toast.className = 'resume-toast';
      toast.setAttribute('aria-label', '읽던 위치로 이동');

      const text = document.createElement('span');
      text.className = 'resume-toast-text';
      const strong = document.createElement('strong');
      strong.textContent = saved.label;
      text.append(
        document.createTextNode('지난번에 ‘'),
        strong,
        document.createTextNode('’까지 읽었습니다.')
      );

      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'resume-toast-go';
      goBtn.textContent = '이어서 읽기';
      goBtn.addEventListener('click', () => {
        const reduced = window.matchMedia(
          '(prefers-reduced-motion: reduce)'
        ).matches;
        target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
        toast.remove();
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'resume-toast-close';
      closeBtn.setAttribute('aria-label', '닫기');
      closeBtn.textContent = '✕';
      closeBtn.addEventListener('click', () => {
        try {
          localStorage.removeItem(storageKey);
        } catch {
          // ignore storage errors
        }
        toast.remove();
      });

      toast.append(text, goBtn, closeBtn);
      document.body.appendChild(toast);

      const dismissOnScroll = () => {
        if (window.scrollY > 360) {
          toast.remove();
          window.removeEventListener('scroll', dismissOnScroll);
        }
      };
      window.addEventListener('scroll', dismissOnScroll, { passive: true });
    }
  }

  let saveTimer = null;
  const persistProgress = () => {
    const ratio = getScrollRatio();
    if (ratio < 0.15 || ratio > 0.92) {
      if (ratio > 0.92) {
        try {
          localStorage.removeItem(storageKey);
        } catch {
          // ignore
        }
      }
      return;
    }

    let current = null;
    for (const h of headings) {
      if (h.getBoundingClientRect().top <= 160) {
        current = h;
      } else {
        break;
      }
    }
    if (!current) return;

    const label = current.textContent.replace(/#$/, '').trim();
    if (!label) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ id: current.id, label, ts: Date.now() })
      );
    } catch {
      // ignore storage quota errors
    }
  };

  window.addEventListener(
    'scroll',
    () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(persistProgress, 450);
    },
    { passive: true }
  );
}

export function initReading() {
  enhanceErrorLogs();
  initCopyMarkdown();
  initReadingProgress();

  const regions = document.querySelectorAll(
    '.content .table-wrapper, .content .highlight'
  );
  const hints = new Map();
  function update(region) {
    const hint = hints.get(region);
    if (!hint) return;
    const overflowing = region.scrollWidth > region.clientWidth + 1;
    hint.hidden = !overflowing;
    if (overflowing) {
      region.tabIndex = 0;
      region.setAttribute('role', 'region');
      region.setAttribute(
        'aria-label',
        region.classList.contains('highlight')
          ? '코드, 좌우로 스크롤'
          : '표, 좌우로 스크롤'
      );
    } else {
      region.removeAttribute('tabindex');
      region.removeAttribute('role');
      region.removeAttribute('aria-label');
    }
  }
  const observer = new ResizeObserver((entries) =>
    entries.forEach(({ target }) => update(target))
  );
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
      button.setAttribute(
        'aria-pressed',
        String(block.classList.toggle('code-wrapped'))
      );
      update(block.querySelector('.highlight'));
    });
    header.insertBefore(button, header.querySelector('button'));
  });
  document.querySelectorAll('a.anchor').forEach((anchor) => {
    anchor.setAttribute(
      'aria-label',
      `${anchor.parentElement.textContent.trim()} 링크`
    );
  });
}
