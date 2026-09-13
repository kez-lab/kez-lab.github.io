/** Reading controls preserve the original code used by the copy button. */
export function initReading() {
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
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-wrap';
    button.textContent = '줄바꿈';
    button.setAttribute('aria-label', '코드 줄바꿈, 줄번호 숨김');
    button.setAttribute('aria-pressed', 'false');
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
