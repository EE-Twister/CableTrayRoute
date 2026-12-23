/** The switch between what is typed on a page and what the project holds. */

/**
 * Two views of one page. Everything marked data-page-view="project" belongs to the project study.
 * @param {{ host: any, startQuick: boolean }} options
 */
export function mountViewSwitch({ host, startQuick }) {
  const switcher = document.getElementById('page-view-switch');
  const buttons = [...(switcher?.querySelectorAll('button[data-show-view]') || [])];
  const show = view => {
    host.hidden = view !== 'quick';
    // The lines about the saved result, which are drawn later, belong to the project study as well (quick.css).
    host.closest('main')?.classList.toggle('shows-quick-view', view === 'quick');
    document.querySelectorAll('[data-page-view="project"]').forEach(element => { element.classList.toggle('quick-view-hidden', view === 'quick'); });
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.showView === view)));
  };
  buttons.forEach(button => button.addEventListener('click', () => show(button.dataset.showView)));
  if (switcher) switcher.hidden = false;
  show(startQuick ? 'quick' : 'project');
  return { show };
}
