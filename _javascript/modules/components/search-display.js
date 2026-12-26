/**
 * Command-palette modal search (<dialog id="search-modal">)
 * Non-destructive overlay preserving reader scroll position and page DOM.
 */

function isEditableTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable
  );
}

export function displaySearch() {
  const dialog = document.getElementById('search-modal');
  const btnSearchTrigger = document.getElementById('search-trigger');
  const btnCancel = document.getElementById('search-cancel');
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  const hints = document.getElementById('search-hints');

  if (!dialog || !btnSearchTrigger || !input || !results || !hints) {
    return;
  }

  let selectedIndex = -1;

  function getResultArticles() {
    return [...results.querySelectorAll('article.search-result-item')];
  }

  function updateSelection(nextIndex) {
    const items = getResultArticles();
    if (!items.length) {
      selectedIndex = -1;
      return;
    }
    const bounded = ((nextIndex % items.length) + items.length) % items.length;
    selectedIndex = bounded;
    items.forEach((item, idx) => {
      item.classList.toggle('is-selected', idx === bounded);
    });
    items[bounded].scrollIntoView({ block: 'nearest' });
  }

  function syncBodyState() {
    const hasQuery = input.value.trim().length > 0;
    hints.hidden = hasQuery;
    results.hidden = !hasQuery;
    selectedIndex = -1;
  }

  function openSearch() {
    if (dialog.open) {
      input.focus();
      input.select();
      return;
    }
    syncBodyState();
    dialog.showModal();
    requestAnimationFrame(() => {
      input.focus();
    });
  }

  function closeSearch() {
    if (dialog.open) {
      dialog.close();
    }
  }

  btnSearchTrigger.addEventListener('click', () => {
    openSearch();
  });

  if (btnCancel) {
    btnCancel.addEventListener('click', () => {
      closeSearch();
    });
  }

  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
    input.value = '';
    results.innerHTML = '';
    syncBodyState();
  });

  // Fallback for browsers without declarative <dialog closedby="any">
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (event) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (event) => {
      pressedOutside = event.target === dialog && isOutside(event);
    });
    dialog.addEventListener('pointerup', (event) => {
      if (pressedOutside && event.target === dialog && isOutside(event)) {
        closeSearch();
      }
      pressedOutside = false;
    });
  }

  input.addEventListener('input', () => {
    syncBodyState();
    setTimeout(() => {
      if (input.value.trim().length > 0 && getResultArticles().length > 0) {
        updateSelection(0);
      }
    }, 30);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      const items = getResultArticles();
      if (items.length) {
        event.preventDefault();
        updateSelection(selectedIndex + 1);
      }
    } else if (event.key === 'ArrowUp') {
      const items = getResultArticles();
      if (items.length) {
        event.preventDefault();
        updateSelection(selectedIndex <= 0 ? items.length - 1 : selectedIndex - 1);
      }
    } else if (event.key === 'Enter') {
      const items = getResultArticles();
      if (items.length) {
        const targetItem = items[selectedIndex >= 0 ? selectedIndex : 0];
        const link = targetItem?.querySelector('a[href]');
        if (link) {
          event.preventDefault();
          window.location.href = link.href;
        }
      }
    }
  });

  // Close modal immediately if user clicks an in-page hash link inside hints
  dialog.addEventListener('click', (event) => {
    const anchor = event.target.closest('a[href]');
    if (anchor) {
      closeSearch();
    }
  });

  // Global keyboard shortcuts: Cmd/Ctrl + K or '/'
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog.open) {
        closeSearch();
      } else {
        openSearch();
      }
      return;
    }

    if (
      event.key === '/' &&
      !dialog.open &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !isEditableTarget(document.activeElement)
    ) {
      event.preventDefault();
      openSearch();
    }
  });

  syncBodyState();
}
