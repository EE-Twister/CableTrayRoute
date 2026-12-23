/** Opens the Ductbank page with its data files, and a canvas that takes every drawing command and draws nothing. */
import fs from 'node:fs';
import { MiniElement } from './miniDom.mjs';
import { pageEntry } from './oneOffPageList.mjs';
import { openPage } from './sizingOpen.mjs';

const noDrawing = () => new Proxy({}, {
  get: (target, name) => (name === 'createImageData' ? (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }) : target[name] ?? (() => ({ width: 0 }))),
  set: (target, name, value) => { target[name] = value; return true; },
});

/** @param {(store: any) => void} [fill] */
export async function openDuctbank(fill = null) {
  MiniElement.prototype.getContext = noDrawing;
  const page = await openPage('ductbankroute', async store => {
    globalThis.fetch = async path => {
      const file = new URL(`../../${String(path).replace(/^https:\/\/app\.test\//, '').split('?')[0]}`, import.meta.url);
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
      return { ok: text !== null, status: text === null ? 404 : 200, text: async () => text ?? '', json: async () => JSON.parse(text ?? '{}') };
    };
    await fill?.(store);
  }, { scripts: ['dirtyTracker.js', ...pageEntry('ductbankroute').scripts], ...(fill ? {} : { project: '' }) });
  await page.wait(150);
  return Object.assign(page, {
    async thermal() {
      await page.run('#thermalBtn');
      for (let tries = 0; page.byId('thermalBtn').disabled && tries < 200; tries += 1) await page.wait(150);
      await page.wait(100);
    },
  });
}
