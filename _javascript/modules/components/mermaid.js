/** Render each diagram independently, keeping readable source on failure. */
export function loadMermaid() {
  if (typeof mermaid === 'undefined' || typeof mermaid.render !== 'function') return;
  const diagrams = [...document.querySelectorAll('.language-mermaid')].map((node) => {
    const source = node.textContent;
    const backup = node.closest('pre') || node;
    const figure = document.createElement('figure');
    figure.className = 'diagram-figure';
    const canvas = document.createElement('div');
    canvas.className = 'mermaid';
    figure.appendChild(canvas);
    backup.after(figure);
    backup.hidden = true;
    return { source, figure, canvas };
  });
  if (!diagrams.length) return;
  let sequence = Promise.resolve();
  let revision = 0;
  async function render() {
    document.querySelectorAll('.diagram-dialog[open]').forEach((dialog) => dialog.close());
    const current = ++revision;
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      theme: Theme.visualState === Theme.DARK ? 'dark' : 'default', fontFamily: 'system-ui, sans-serif' });
    for (const [index, diagram] of diagrams.entries()) {
      const { source, figure, canvas } = diagram;
      figure.querySelectorAll('button, details').forEach((node) => node.remove());
      try {
        const { svg, bindFunctions } = await mermaid.render(`diagram-${current}-${index}`, source);
        canvas.innerHTML = svg;
        bindFunctions?.(canvas);
        canvas.dataset.rendered = 'true';
        const button = document.createElement('button');
        button.className = 'diagram-expand';
        button.type = 'button';
        button.textContent = '다이어그램 크게 보기';
        button.addEventListener('click', () => {
          const dialog = document.createElement('dialog');
          dialog.className = 'diagram-dialog';
          dialog.setAttribute('aria-label', '다이어그램 확대');
          const close = document.createElement('button');
          close.type = 'button';
          close.textContent = '닫기';
          const enlarged = document.createElement('div');
          enlarged.className = 'diagram-enlarged';
          enlarged.appendChild(canvas.firstElementChild);
          dialog.append(close, enlarged);
          document.body.appendChild(dialog);
          close.addEventListener('click', () => dialog.close());
          dialog.addEventListener('close', () => {
            canvas.appendChild(enlarged.firstElementChild);
            dialog.remove();
            button.focus({ preventScroll: true });
          }, { once: true });
          dialog.showModal();
        });
        figure.appendChild(button);
      } catch {
        canvas.replaceChildren();
        canvas.dataset.rendered = 'false';
        const fallback = document.createElement('details');
        fallback.className = 'mermaid-source';
        fallback.open = true;
        const summary = document.createElement('summary');
        summary.textContent = '도표를 표시하지 못했습니다. 원문 보기';
        const code = document.createElement('pre');
        code.textContent = source;
        fallback.append(summary, code);
        figure.appendChild(fallback);
      }
    }
  }
  const enqueue = () => { sequence = sequence.then(render); };
  enqueue();
  if (Theme.switchable) {
    window.addEventListener('message', (event) => {
      if (event.source === window && event.data?.id === Theme.ID) enqueue();
    });
  }
}
