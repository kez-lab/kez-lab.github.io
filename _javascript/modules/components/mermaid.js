/** Render each diagram independently with Editorial Lab theme tokens, keeping readable source on failure. */

function getMermaidConfig(isDark) {
  const fontFamily =
    '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, sans-serif';

  if (isDark) {
    return {
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'base',
      fontFamily,
      themeVariables: {
        fontSize: '15px',
        darkMode: true,
        background: '#161921',
        primaryColor: '#1e2636',
        primaryTextColor: '#f2f4f8',
        primaryBorderColor: '#4c78a8',
        secondaryColor: '#1a202c',
        secondaryTextColor: '#d2d7e2',
        secondaryBorderColor: '#3a4559',
        tertiaryColor: '#161921',
        tertiaryTextColor: '#d2d7e2',
        tertiaryBorderColor: '#2e3748',
        lineColor: '#7f93ad',
        textColor: '#d2d7e2',
        mainBkg: '#1e2636',
        nodeBorder: '#4c78a8',
        clusterBkg: '#13161d',
        clusterBorder: '#2e3748',
        titleColor: '#f2f4f8',
        edgeLabelBackground: '#161921',
        actorBkg: '#1e2636',
        actorBorder: '#4c78a8',
        actorTextColor: '#f2f4f8',
        signalColor: '#94a3b8',
        noteBkgColor: '#222938',
        noteBorderColor: '#3b4963',
        noteTextColor: '#e2e8f0'
      }
    };
  }

  return {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    fontFamily,
    themeVariables: {
      fontSize: '15px',
      darkMode: false,
      background: '#f6f8fb',
      primaryColor: '#eef4fc',
      primaryTextColor: '#11151d',
      primaryBorderColor: '#3b76c4',
      secondaryColor: '#f1f5f9',
      secondaryTextColor: '#242934',
      secondaryBorderColor: '#94a3b8',
      tertiaryColor: '#ffffff',
      tertiaryTextColor: '#242934',
      tertiaryBorderColor: '#cbd5e1',
      lineColor: '#526075',
      textColor: '#242934',
      mainBkg: '#eef4fc',
      nodeBorder: '#3b76c4',
      clusterBkg: '#ffffff',
      clusterBorder: '#cbd5e1',
      titleColor: '#11151d',
      edgeLabelBackground: '#f6f8fb',
      actorBkg: '#eef4fc',
      actorBorder: '#3b76c4',
      actorTextColor: '#11151d',
      signalColor: '#475569',
      noteBkgColor: '#fff8eb',
      noteBorderColor: '#e2c08d',
      noteTextColor: '#242934'
    }
  };
}

export function loadMermaid() {
  if (typeof mermaid === 'undefined' || typeof mermaid.render !== 'function') {
    return;
  }

  const diagrams = [...document.querySelectorAll('.language-mermaid')].map(
    (node) => {
      const source = node.textContent;
      const backup = node.closest('pre') || node;
      const figure = document.createElement('figure');
      figure.className = 'diagram-figure';
      figure.dataset.mermaidSource = source.trim();
      const canvas = document.createElement('div');
      canvas.className = 'mermaid';
      figure.appendChild(canvas);
      backup.after(figure);
      backup.hidden = true;
      return { source, figure, canvas };
    }
  );

  if (!diagrams.length) return;

  let sequence = Promise.resolve();
  let revision = 0;

  async function render() {
    document
      .querySelectorAll('.diagram-dialog[open]')
      .forEach((dialog) => dialog.close());
    const current = ++revision;
    const isDark = Theme.visualState === Theme.DARK;
    mermaid.initialize(getMermaidConfig(isDark));

    for (const [index, diagram] of diagrams.entries()) {
      const { source, figure, canvas } = diagram;
      figure
        .querySelectorAll('button, details, .diagram-toolbar')
        .forEach((node) => node.remove());

      try {
        const { svg, bindFunctions } = await mermaid.render(
          `diagram-${current}-${index}`,
          source
        );
        canvas.innerHTML = svg;
        bindFunctions?.(canvas);
        canvas.dataset.rendered = 'true';

        const svgEl = canvas.querySelector('svg');
        const vb = svgEl?.viewBox?.baseVal;
        if (svgEl && vb && vb.width > 760) {
          const readableMin = Math.min(Math.round(vb.width * 0.82), 1120);
          svgEl.style.minWidth = `${readableMin}px`;
        }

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
          dialog.addEventListener(
            'close',
            () => {
              canvas.appendChild(enlarged.firstElementChild);
              dialog.remove();
              button.focus({ preventScroll: true });
            },
            { once: true }
          );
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

  const enqueue = () => {
    sequence = sequence.then(render);
  };

  enqueue();

  if (Theme.switchable) {
    window.addEventListener('message', (event) => {
      if (event.source === window && event.data?.id === Theme.ID) {
        enqueue();
      }
    });
  }
}
