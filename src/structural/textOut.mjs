/** Copy a text or save it as a file. */
import { showAlertModal } from '../components/modal.js';

/** @param {string} text @returns {Promise<boolean>} true when it is on the clipboard */
export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    else {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.className = 'visually-hidden';
      document.body.append(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    return true;
  } catch (error) {
    console.error('Copy failed', error);
    showAlertModal('Copy failed', 'The text could not be copied. Select it on the page and copy it yourself.');
    return false;
  }
}

/** @param {string} filename @param {string} text @param {string} [type] */
export function saveTextFile(filename, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
