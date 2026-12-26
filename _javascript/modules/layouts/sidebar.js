export function initSidebar() {
  const sidebar = document.getElementById('sidebar');
  const trigger = document.getElementById('sidebar-trigger');
  const close = document.getElementById('sidebar-close');
  const mask = document.getElementById('mask');
  const main = document.getElementById('main-wrapper');

  if (!sidebar || !trigger || !close || !mask || !main) {
    return;
  }

  const desktop = matchMedia('(min-width: 768px)');
  let expanded = false;

  function setExpanded(open, restoreFocus = true) {
    expanded = open && !desktop.matches;
    document.body.toggleAttribute('sidebar-display', expanded);
    sidebar.classList.toggle('z-3', expanded);
    mask.classList.toggle('d-none', !expanded);
    sidebar.inert = !expanded;
    main.inert = expanded;
    trigger.setAttribute('aria-expanded', String(expanded));
    if (expanded) {
      close.focus();
    } else if (restoreFocus && !desktop.matches) {
      trigger.focus();
    }
  }

  trigger.setAttribute('aria-controls', 'sidebar');
  trigger.onclick = () => setExpanded(!expanded);
  close.onclick = mask.onclick = () => setExpanded(false);
  desktop.addEventListener('change', () => setExpanded(false, false));

  sidebar.addEventListener('keydown', (event) => {
    if (!expanded) return;
    if (event.key === 'Escape') {
      setExpanded(false);
    } else if (event.key === 'Tab') {
      const controls = [...sidebar.querySelectorAll('a[href], button')].filter(
        (node) => node.getClientRects().length
      );
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  setExpanded(false, false);
}
