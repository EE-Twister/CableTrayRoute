// Shows one of the guides in this folder, guide.html?doc=<name>, as a page.
import { renderMarkdown } from './markdown.mjs';

/** Only a plain file name in this folder, or the README of the app. */
export function guideFile(search) {
  const name = new URLSearchParams(search).get('doc') || '';
  if (!/^[\w][\w.-]*$/.test(name) || name.includes('..')) return '';
  return name === 'README' ? '../README.md' : `${name}.md`;
}

async function showGuide() {
  const main = document.getElementById('main-content');
  const file = guideFile(location.search);
  try {
    if (!file) throw new Error('No guide was named.');
    const response = await fetch(file);
    if (!response.ok) throw new Error(`The server answered ${response.status}.`);
    main.innerHTML = renderMarkdown(await response.text(), { base: file.startsWith('../') ? '../' : '' });
    const title = main.querySelector('h1');
    if (title) {
      document.title = `${title.textContent} \u2014 CableTrayRoute`;
      document.getElementById('guide-title').textContent = title.textContent;
      title.remove();
    }
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  } catch (error) {
    console.error('Guide could not be shown', error);
    document.getElementById('guide-title').textContent = 'Guide not found';
    main.innerHTML = '<p>This guide could not be opened. <a href="index.html">See all guides</a>.</p>';
  }
  main.removeAttribute('aria-busy');
}

if (typeof document !== 'undefined' && document.getElementById('guide-title')) showGuide();
