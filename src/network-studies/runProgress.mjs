/**
 * How far a long run is, with a Cancel button, beside the button that started it. It shows only once a run takes longer
 * than a moment, so a short one doesn't flicker.
 *
 *   const work = showProgress(button, { onCancel });
 *   work.progress(done, total); ... work.end();
 */
const MOMENT_MS = 300;

/**
 * @param {any} button the run button
 * @param {{ onCancel: () => void }} options
 */
export function showProgress(button, { onCancel }) {
  const started = Date.now();
  /** @type {any} */
  let box = null;
  let told = 0;

  function open() {
    box = document.createElement('div');
    box.className = 'run-progress';
    box.setAttribute('data-study-lifecycle-ignore', '');
    box.innerHTML = '<progress max="100" value="0" aria-label="Progress of the run"></progress><span class="run-progress__words"></span><span class="visually-hidden" role="status"></span>';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', onCancel);
    box.appendChild(cancel);
    button.parentNode.insertBefore(box, button.nextSibling);
  }

  return {
    /** @param {number} done @param {number} total */
    progress(done, total) {
      if (!box && Date.now() - started < MOMENT_MS) return;
      if (!box) open();
      const share = Math.floor((done / total) * 100);
      const words = `${done.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} steps`;
      box.querySelector('progress').value = share;
      box.querySelector('.run-progress__words').textContent = words;
      // A screen reader hears every quarter, not every part.
      const quarter = Math.floor(share / 25);
      if (quarter > told) { told = quarter; box.querySelector('[role="status"]').textContent = `${quarter * 25}% done`; }
    },
    end() { box?.remove(); box = null; },
  };
}
