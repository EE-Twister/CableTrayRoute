// @ts-check
/** What a study page works on, in one line. @param {unknown} name @param {number} count drawn components */
export function projectLine(name, count) {
  const project = String(name || '').trim();
  const drawn = count ? `${count} ${count === 1 ? 'component' : 'components'} on the One-Line` : 'nothing drawn on the One-Line yet';
  return `${project && project !== 'Untitled' ? `Project: ${project}` : 'No project open'}, ${drawn}.`;
}
