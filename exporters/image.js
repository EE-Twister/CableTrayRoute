import { buildStudyAlerts } from '../src/one-line/studyAlertsModel.mjs';
import { buildReviewPackage, renderReviewHtml } from '../src/one-line/reviewPackageModel.mjs';
import { getProjectState } from '../projectStorage.js';
import { getStudies } from '../dataStore.mjs';
import { EDITING_AID_SELECTOR, INLINED_STYLE_PROPERTIES, exportFileName, exportFrame, pngScaleFor } from '../src/one-line/imageExportModel.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

async function fetchAsDataUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load resource ${url}`);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Failed to read image data'));
    reader.onloadend = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
}

async function inlineImages(svg) {
  const cache = new Map();
  await Promise.all(Array.from(svg.querySelectorAll('image')).map(async img => {
    const href = img.getAttributeNS(XLINK_NS, 'href') || img.getAttribute('href');
    if (!href || href.startsWith('data:')) return;
    try {
      if (!cache.has(href)) cache.set(href, fetchAsDataUrl(href));
      const dataUrl = await cache.get(href);
      img.setAttributeNS(XLINK_NS, 'href', dataUrl);
      img.setAttribute('href', dataUrl);
    } catch (err) {
      console.warn('Failed to inline image for image export', href, err);
    }
  }));
}

/** Copy each element's computed style onto its clone, pairing the two trees by position. */
function inlineComputedStyles(source, clone) {
  const sourceNodes = [source, ...source.querySelectorAll('*')];
  const cloneNodes = [clone, ...clone.querySelectorAll('*')];
  sourceNodes.forEach((node, index) => {
    const target = cloneNodes[index];
    if (!target || node.nodeType !== 1 || node.closest('defs')) return;
    const computed = getComputedStyle(node);
    const declarations = INLINED_STYLE_PROPERTIES
      .map(property => `${property}:${computed.getPropertyValue(property)}`)
      .join(';');
    target.setAttribute('style', `${target.getAttribute('style') || ''};${declarations}`);
  });
}

/**
 * The diagram as a standalone SVG document: content bounds as the frame, styles inlined,
 * images embedded, editing aids removed, on a white page with an optional review notice.
 *
 * @param {SVGSVGElement} svgEl the live diagram
 * @param {{ reviewNotice?: string }} [options]
 * @returns {Promise<{ markup: string, width: number, height: number }>}
 */
export async function buildStandaloneSvg(svgEl, { reviewNotice = '' } = {}) {
  const layer = svgEl.querySelector('g.oneline-render-layer') || svgEl;
  const box = layer.getBBox();
  const frame = exportFrame({ x: box.x, y: box.y, width: box.width, height: box.height }, { hasNotice: Boolean(reviewNotice) });
  const clone = svgEl.cloneNode(true);
  inlineComputedStyles(svgEl, clone);
  clone.querySelectorAll(EDITING_AID_SELECTOR).forEach(node => node.remove());
  clone.querySelector('#grid-bg')?.remove();
  clone.removeAttribute('class');
  clone.setAttribute('xmlns', SVG_NS);
  clone.setAttribute('xmlns:xlink', XLINK_NS);
  clone.setAttribute('viewBox', `${frame.x} ${frame.y} ${frame.width} ${frame.height}`);
  clone.setAttribute('width', String(Math.ceil(frame.width)));
  clone.setAttribute('height', String(Math.ceil(frame.height)));
  clone.setAttribute('style', 'background:#ffffff');
  const page = document.createElementNS(SVG_NS, 'rect');
  page.setAttribute('x', String(frame.x));
  page.setAttribute('y', String(frame.y));
  page.setAttribute('width', String(frame.width));
  page.setAttribute('height', String(frame.height));
  page.setAttribute('fill', '#ffffff');
  const defs = clone.querySelector('defs');
  if (defs && defs.nextSibling) clone.insertBefore(page, defs.nextSibling);
  else clone.insertBefore(page, clone.firstChild);
  if (reviewNotice) {
    const notice = document.createElementNS(SVG_NS, 'text');
    notice.setAttribute('x', String(frame.x + frame.width / 2));
    notice.setAttribute('y', String(frame.noticeY));
    notice.setAttribute('text-anchor', 'middle');
    notice.setAttribute('font-family', 'Arial, sans-serif');
    notice.setAttribute('font-size', '14');
    notice.setAttribute('fill', reviewNotice.startsWith('PRELIMINARY') ? '#b40000' : 'black');
    notice.textContent = reviewNotice;
    clone.appendChild(notice);
  }
  await inlineImages(clone);
  return { markup: new XMLSerializer().serializeToString(clone), width: frame.width, height: frame.height };
}

function download(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Download the current sheet as an SVG file. */
export async function exportSVG({ svgEl, sheetName = '', reviewNotice = '' }) {
  const { markup } = await buildStandaloneSvg(svgEl, { reviewNotice });
  download(new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${markup}`], { type: 'image/svg+xml;charset=utf-8' }), exportFileName(sheetName, 'svg'));
}

/** Download the current sheet in the given format: 'svg', 'png' or 'review' (a self-contained review package). */
export const exportImage = (format, options) => ({ svg: exportSVG, png: exportPNG, review: exportReview })[format](options);

/** Download the sheet, its study alerts and their calculations as a standalone HTML review package. */
export async function exportReview({ svgEl, sheetName = '', reviewNotice = '', components = [] }) {
  const { markup } = await buildStandaloneSvg(svgEl, { reviewNotice });
  const studies = getStudies();
  const pkg = await buildReviewPackage({ projectName: getProjectState()?.name || '', sheetName, svg: markup, alerts: buildStudyAlerts(components, studies), studies });
  download(new Blob([renderReviewHtml(pkg)], { type: 'text/html;charset=utf-8' }), exportFileName(`${sheetName || 'oneline'}-review`, 'html'));
}

/** Download the current sheet as a PNG file. */
export async function exportPNG({ svgEl, sheetName = '', reviewNotice = '' }) {
  const { markup, width, height } = await buildStandaloneSvg(svgEl, { reviewNotice });
  const scale = pngScaleFor(width, height);
  const image = new Image();
  const svgUrl = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('The diagram could not be drawn to an image.'));
      image.src = svgUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The image could not be encoded.');
    download(blob, exportFileName(sheetName, 'png'));
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
