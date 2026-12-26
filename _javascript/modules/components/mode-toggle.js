/**
 * Add listener for all theme mode toggle buttons (header + mobile drawer)
 */

function syncToggleButtons() {
  const isDark = Theme.visualState === Theme.DARK;
  const label = isDark ? '라이트 모드로 전환' : '다크 모드로 전환';
  document.querySelectorAll('[data-mode-toggle], #mode-toggle').forEach((btn) => {
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', String(isDark));
  });
}

export function modeWatcher() {
  const toggles = document.querySelectorAll('[data-mode-toggle], #mode-toggle');
  if (!toggles.length) {
    return;
  }

  syncToggleButtons();

  toggles.forEach((btn) => {
    btn.addEventListener('click', () => {
      Theme.flip();
      syncToggleButtons();
    });
  });

  window.addEventListener('message', (event) => {
    if (event.source === window && event.data?.id === Theme.ID) {
      syncToggleButtons();
    }
  });
}
