/**
 * The window with the large picture of Tray Fill and Conduit Fill: copy it as SVG or PNG, print it, close it. The page has the elements
 * #overlay, #expandedSVG, #copyBtn, #copyPngBtn, #printBtn and #popupClose.
 */
import { showAlertModal } from '../components/modal.js';

const byId = id => document.getElementById(id);

/** The picture as a PNG on the clipboard. @param {SVGElement} svg */
function copyPng(svg) {
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' }));
  const image = new Image();
  const failed = error => { URL.revokeObjectURL(url); showAlertModal('Copy failed', `The picture could not be copied as PNG.${error ? ` ${error}` : ''}`); };
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = Number(svg.getAttribute('width'));
    canvas.height = Number(svg.getAttribute('height'));
    const context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0);
    canvas.toBlob(png => {
      if (!png) { failed(''); return; }
      navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
        .then(() => { URL.revokeObjectURL(url); showAlertModal('Copied', 'The picture is on the clipboard as PNG.'); })
        .catch(failed);
    }, 'image/png');
  };
  image.onerror = () => failed('');
  image.src = url;
}

/** @param {{ title: string, onUsed?: () => void }} options @returns {{ show: (svg: string) => void }} `onUsed` runs after a copy or a print */
export function mountPictureWindow({ title, onUsed = () => {} }) {
  const picture = () => byId('expandedSVG').querySelector('svg');
  byId('popupClose').addEventListener('click', () => { byId('overlay').style.display = 'none'; });
  byId('copyBtn').addEventListener('click', () => {
    navigator.clipboard.writeText(picture().outerHTML)
      .then(() => showAlertModal('Copied', 'The picture is on the clipboard as SVG.'))
      .catch(error => showAlertModal('Copy failed', `The picture could not be copied. ${error}`));
    onUsed();
  });
  byId('copyPngBtn').addEventListener('click', () => { copyPng(picture()); onUsed(); });
  byId('printBtn').addEventListener('click', () => {
    const page = window.open('', '_blank');
    if (!page) { showAlertModal('Print', 'The browser blocked the print window. Allow pop-ups for this site and try again.'); return; }
    page.document.write(`<!DOCTYPE html><html><head><title>${title}</title></head><body style="margin:0;">${picture().outerHTML}</body></html>`);
    page.document.close();
    page.focus();
    setTimeout(() => page.print(), 200);
    onUsed();
  });
  return {
    show(svg) {
      byId('expandedSVG').innerHTML = svg;
      byId('overlay').style.display = 'flex';
      byId('popupClose').focus();
    },
  };
}
