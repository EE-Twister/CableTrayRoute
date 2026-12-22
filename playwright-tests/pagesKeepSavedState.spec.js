/**
 * Opening a page is not an edit. Every page is opened in turn with a saved
 * sample project, and the header badge must still read "Saved" afterwards.
 * Before this, a page that stored its own view or defaults when it opened
 * marked the project "Unsaved changes", and opening another project then
 * asked to save changes nobody had made.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

test.use({ serviceWorkers: 'block' });

let server;
let base;
let dataDir;

test.beforeAll(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-pages-saved-'));
  const app = await createApp({ dataDir, staticRoot: process.cwd(), enforceHttps: false, rateLimit: { windowMs: 60_000, max: 100_000 } });
  server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir && path.basename(dataDir).startsWith('ctr-pages-saved-')) await fs.rm(dataDir, { recursive: true, force: true });
});

// Pages that show no project badge, or that only account holders can open.
const NO_PROJECT_BADGE = new Set([
  '404.html', '500.html', 'account.html', 'admin.html', 'forgot-password.html', 'library.html', 'login.html',
  'offline.html', 'oidc-relay.html', 'reset-password.html'
]);

const GROUPS = 6;

async function projectPages() {
  const files = await fs.readdir(process.cwd());
  return files.filter(file => file.endsWith('.html') && !NO_PROJECT_BADGE.has(file)).sort();
}

for (let group = 0; group < GROUPS; group += 1) {
  test(`opening a page leaves a saved project saved (${group + 1} of ${GROUPS})`, async ({ page }) => {
    test.setTimeout(240_000);
    page.on('dialog', dialog => dialog.accept());
    const badge = page.locator('#project-sync-status');
    const pages = (await projectPages()).filter((_, index) => index % GROUPS === group);
    expect(pages.length).toBeGreaterThan(5);

    await page.goto(`${base}/samplegallery.html`);
    await page.getByRole('button', { name: 'Start guided Project Workflow Core sample project' }).click();
    await expect(badge).toHaveText('Saved');

    const changedBy = [];
    for (const file of pages) {
      await page.goto(`${base}/${file}`);
      await expect(badge, file).not.toHaveText('', { timeout: 15_000 });
      await page.waitForTimeout(1200);
      // Asked directly: the badge follows a moment behind the last write.
      const state = await page.evaluate(() => window.dataStore.getProjectSaveState().state);
      if (state === 'saved') continue;
      const changed = await page.evaluate(() => {
        const name = window.currentProjectId;
        const saved = window.projectStorage?.readSavedProject(name) || {};
        const now = window.dataStore?.exportProject() || {};
        const differs = (left, right) => JSON.stringify(left) !== JSON.stringify(right);
        const keys = Object.keys(now).filter(key => key !== 'settings' && differs(now[key], saved[key]));
        new Set([...Object.keys(now.settings || {}), ...Object.keys(saved.settings || {})]).forEach(key => {
          if (differs(now.settings?.[key], saved.settings?.[key])) keys.push(`settings.${key}`);
        });
        // Save, so the next page starts from a saved project again.
        window.dataStore?.saveProject?.(name);
        return keys;
      });
      changedBy.push(`${file}: ${state} (${changed.join(', ')})`);
    }
    expect(changedBy).toEqual([]);
  });
}
